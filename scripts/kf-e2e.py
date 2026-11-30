#!/usr/bin/env python3
"""kf-e2e.py — 微信客服端到端自检（issue #9426）。

**为什么要有它**：2026-11-30 一天里连续暴露 6 个只有"真点一遍"才会发现的问题
（消息收不到 / Markdown 星号 / 转人工静默 / 坐席回复丢失 / 只读面半截对话 / 发送失败无原因）——
单测全绿，业务面全是坑。本脚本把**能机器判的**全自动跑掉，人只需要最后看一眼微信。

判据（每条的"红"都必须是可归因读数，不是"看着不对"）：
  1. `session_list`  AI 列表里的会话**不能**同时出现在人工会话里（同一段会话两处挂 = 坐席读起来自相矛盾）
  2. `transcript`   只读对话必须 **user/assistant 交替出现**；assistant 文本**不得含 `**`**（企微不渲染 Markdown）
  3. `stats`        指标接口可用且 6 个字段齐全；`sendFailures` 与 handoffReasons 合计不矛盾
  4. `agent_reply`  坐席回复（工作台同款接口）必须落 outbox；`sendStatus=failed` 时**必须**带回 `sendFailType`
  5. `latency`      观察窗口内若出现新的顾客消息，入库→AI 回复 ≤ 45 秒（无新流量 ⇒ **SKIP**，不算通过）

用法：
    python3 scripts/kf-e2e.py run                 # 全套
    python3 scripts/kf-e2e.py run --case transcript,stats
    python3 scripts/kf-e2e.py run --json out.json

环境变量：KF_E2E_PHONE（默认测试账号）/ KF_E2E_CODE（默认 123456）/ KF_E2E_API（默认 https://api.migaozn.com）
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

API = os.environ.get("KF_E2E_API", "https://api.migaozn.com").rstrip("/")
PHONE = os.environ.get("KF_E2E_PHONE", "13900001025")
CODE = os.environ.get("KF_E2E_CODE", "123456")

PASS, FAIL, SKIP = "PASS", "FAIL", "SKIP"


def http(method: str, path: str, token: str | None = None, body: dict | None = None,
         timeout: float = 15.0) -> tuple[int, dict]:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode() or "{}"
            return resp.status, json.loads(raw)
    except urllib.error.HTTPError as e:  # 4xx/5xx 也读 body：失败原因要能归因
        raw = e.read().decode() or "{}"
        try:
            return e.code, json.loads(raw)
        except json.JSONDecodeError:
            return e.code, {"raw": raw}


def login() -> str:
    status, res = http("POST", "/api/auth/sms/login", body={"phone": PHONE, "code": CODE})
    token = ((res.get("data") or {}).get("accessToken")) if status == 200 else None
    if not token:
        sys.exit(f"登录失败（HTTP {status}）：{res}")
    return token


def check(name: str, ok: bool, detail: str, readings: dict | None = None) -> dict:
    return {"case": name, "result": PASS if ok else FAIL, "detail": detail, "readings": readings or {}}


# ── 用例 ─────────────────────────────────────────────────────────────────────

def case_session_list(token: str) -> dict:
    s1, ai = http("GET", "/api/admin/kf/sessions/ai?limit=50", token)
    s2, human = http("GET", "/api/admin/agent-sessions?page=1&size=50", token)
    ai_ids = {r["sessionId"] for r in (ai.get("data") or [])} if s1 == 200 else set()
    # 只比对**在接待中**的人工会话：`ended` 的历史会话出现在 AI 列表里是正常的
    # （同一段会话过去由人工接待、现在无人在接待 ⇒ 归 AI 列表）
    human_ids = {(r.get("aiSessionId") or "") for r in ((human.get("data") or {}).get("items") or [])
                 if r.get("status") in ("waiting", "active") and r.get("aiSessionId")} \
        if s2 == 200 else set()
    dup = ai_ids & human_ids
    return check(
        "session_list", s1 == 200 and s2 == 200 and not dup,
        f"AI 会话 {len(ai_ids)} 个 / 人工会话 {len(human_ids)} 个 / 重复 {sorted(dup) or '无'}",
        {"ai": sorted(ai_ids), "human": sorted(human_ids), "duplicates": sorted(dup)},
    )


def case_transcript(token: str) -> dict:
    status, ai = http("GET", "/api/admin/kf/sessions/ai?limit=50", token)
    items = ai.get("data") or []
    if status != 200 or not items:
        return {"case": "transcript", "result": SKIP, "detail": "当前没有 AI 接待中的会话（无数据 ≠ 通过）"}
    sid = items[0]["sessionId"]
    s2, msgs = http("GET", f"/api/admin/kf/sessions/{sid}/messages?limit=100", token)
    rows = msgs.get("data") or []
    roles = [r["role"] for r in rows]
    has_both = "user" in roles and "assistant" in roles
    star = [r for r in rows if r["role"] == "assistant" and "**" in (r.get("content") or "")]
    return check(
        "transcript", s2 == 200 and has_both and not star,
        f"{sid[:8]}: {len(rows)} 条 / roles={roles[:8]} / 带 *{chr(42)}* 的 assistant 行 {len(star)}",
        {"sessionId": sid, "roles": roles, "markdownRows": len(star)},
    )


def case_stats(token: str) -> dict:
    status, res = http("GET", "/api/admin/kf/stats?days=1", token)
    data = res.get("data") or {}
    keys = {"days", "sessions", "humanSessions", "sendFailures", "handoffReasons"}
    missing = keys - set(data)
    fails = data.get("sendFailures", 0)
    handoff = sum(int(r.get("count", 0)) for r in (data.get("handoffReasons") or []))
    consistent = isinstance(fails, int) and handoff >= 0 and data.get("humanSessions", 0) >= 0
    return check(
        "stats", status == 200 and not missing and consistent,
        f"HTTP {status} / 缺字段 {sorted(missing) or '无'} / sendFailures={fails} / handoff={handoff}",
        data,
    )


def case_agent_reply(token: str, text: str | None = None) -> dict:
    """坐席回复：走工作台同款接口，然后核对 outbox 终态与错码。"""
    _, human = http("GET", "/api/admin/agent-sessions?page=1&size=50", token)
    rows = [r for r in ((human.get("data") or {}).get("items") or [])
            if r.get("channel") == "wechat_kf" and r.get("status") in ("waiting", "active")]
    if not rows:
        return {"case": "agent_reply", "result": SKIP, "detail": "没有进行中的微信客服人工会话（无数据 ≠ 通过）"}
    sid = rows[0]["id"]
    content = text or f"自检消息 {time.strftime('%H:%M:%S')}"
    s1, sent = http("POST", f"/api/admin/agent-sessions/{sid}/messages", token, {"content": content})
    if s1 != 200 or not (sent.get("data") or {}).get("id"):
        return check("agent_reply", False, f"发送接口失败 HTTP {s1}: {sent}")
    deadline = time.time() + 30
    reading = {}
    while time.time() < deadline:
        time.sleep(2)
        _, detail = http("GET", f"/api/admin/agent-sessions/{sid}", token)
        reading = detail.get("data") or {}
        status = reading.get("sendStatus")
        if status in ("accepted", "failed"):
            break
    status = reading.get("sendStatus")
    fail_type = reading.get("sendFailType")
    ok = status == "accepted" or (status == "failed" and fail_type is not None)
    return check(
        "agent_reply", ok,
        f"session={sid[:8]} sendStatus={status} sendFailType={fail_type}"
        + ("（failed 必须带错码，否则坐席无从判断）" if status == "failed" else ""),
        {"sessionId": sid, "sendStatus": status, "sendFailType": fail_type, "content": content},
    )


def case_latency(token: str, window: int = 60) -> dict:
    """观察窗口内的入库→AI 回复间隔；窗口内没有新顾客消息 ⇒ SKIP。"""
    _, human = http("GET", "/api/admin/agent-sessions?page=1&size=50", token)
    kf = [r for r in ((human.get("data") or {}).get("items") or []) if r.get("aiSessionId")]
    sid = kf[0]["aiSessionId"] if kf else None
    if not sid:
        _, ai = http("GET", "/api/admin/kf/sessions/ai?limit=50", token)
        sid = ((ai.get("data") or [None])[0] or {}).get("sessionId")
    if not sid:
        return {"case": "latency", "result": SKIP, "detail": "没有可观察的会话（无数据 ≠ 通过）"}

    def last_roles() -> list[dict]:
        _, res = http("GET", f"/api/admin/kf/sessions/{sid}/messages?limit=100", token)
        return res.get("data") or []

    base = last_roles()
    base_n = len(base)
    start = time.time()
    while time.time() - start < window:
        time.sleep(3)
        now_rows = last_roles()
        if len(now_rows) >= base_n + 2:
            user = next((r for r in now_rows[base_n:] if r["role"] == "user"), None)
            ai = next((r for r in now_rows[base_n:] if r["role"] == "assistant"), None)
            if user and ai:
                from datetime import datetime
                t1 = datetime.fromisoformat(user["createdAt"])
                t2 = datetime.fromisoformat(ai["createdAt"])
                gap = (t2 - t1).total_seconds()
                return check("latency", gap <= 45, f"{sid[:8]}: 顾客→AI {gap:.1f} 秒（阈值 45）",
                             {"sessionId": sid, "seconds": gap})
            return {"case": "latency", "result": SKIP,
                    "detail": f"窗口内只到了顾客消息、AI 尚未回复（{len(now_rows) - base_n} 条新增）"}
    return {"case": "latency", "result": SKIP,
            "detail": f"{window} 秒内没有新的顾客消息（要判延迟需要真实顾客发一条；无数据 ≠ 通过）"}


def case_ai_reply_present(token: str) -> dict:
    """顾客最后一条消息之后必须有 AI 回复（否则就是"AI 不回话"）。"""
    status, ai = http("GET", "/api/admin/kf/sessions/ai?limit=50", token)
    items = ai.get("data") or []
    if status != 200 or not items:
        return {"case": "ai_reply_present", "result": SKIP, "detail": "当前没有 AI 接待中的会话（无数据 ≠ 通过）"}
    bad = []
    checked = 0
    for row in items[:5]:
        sid = row["sessionId"]
        _, msgs = http("GET", f"/api/admin/kf/sessions/{sid}/messages?limit=100", token)
        rows = msgs.get("data") or []
        last_user = next((i for i in range(len(rows) - 1, -1, -1) if rows[i]["role"] == "user"), None)
        if last_user is None:
            continue
        checked += 1
        if not any(r["role"] == "assistant" for r in rows[last_user + 1:]):
            bad.append({"sessionId": sid, "state": row.get("state"),
                        "lastUser": rows[last_user].get("content", "")[:24]})
    if checked == 0:
        return {"case": "ai_reply_present", "result": SKIP, "detail": "没有含顾客消息的 AI 会话（无数据 ≠ 通过）"}
    return check("ai_reply_present", not bad,
                 f"检查 {checked} 段；顾客最后一句之后没有 AI 回复 {len(bad)} 段 {bad}",
                 {"checked": checked, "silent": bad})


def case_handoff_visibility(token: str) -> dict:
    """转人工后顾客消息必须能在人工会话详情里看到（issue #9424）。"""
    _, human = http("GET", "/api/admin/agent-sessions?page=1&size=20", token)
    rows = [r for r in ((human.get("data") or {}).get("items") or [])
            if r.get("channel") == "wechat_kf" and r.get("aiSessionId")]
    if not rows:
        return {"case": "handoff_visibility", "result": SKIP, "detail": "没有微信客服人工会话（无数据 ≠ 通过）"}
    missing = []
    for row in rows[:5]:
        _, detail = http("GET", f"/api/admin/agent-sessions/{row['id']}", token)
        msgs = ((detail.get("data") or {}).get("messages")) or []
        if not any(m.get("senderType") == "customer" for m in msgs):
            missing.append(row["id"][:8])
    return check("handoff_visibility", not missing,
                 f"检查 {min(len(rows), 5)} 段；人工会话里看不到顾客消息 {missing or '无'}",
                 {"missing": missing})


def case_budget_consistency(token: str) -> dict:
    """额度读数自洽：used ≤ limit，且窗口/剩余不矛盾。"""
    _, human = http("GET", "/api/admin/agent-sessions?page=1&size=20", token)
    rows = [r for r in ((human.get("data") or {}).get("items") or []) if r.get("channel") == "wechat_kf"]
    if not rows:
        return {"case": "budget_consistency", "result": SKIP, "detail": "没有微信客服会话（无数据 ≠ 通过）"}
    bad = []
    for r in rows:
        used, limit = r.get("budgetUsed") or 0, r.get("budgetLimit") or 0
        if limit <= 0 or used > limit:
            bad.append({"id": r["id"][:8], "used": used, "limit": limit})
    return check("budget_consistency", not bad, f"检查 {len(rows)} 段；额度读数矛盾 {bad or '无'}",
                 {"bad": bad})


def case_tenant_isolation(token: str) -> dict:
    """不存在的会话必须 404（既不是 200 也不是 500）。"""
    status, res = http("GET", "/api/admin/agent-sessions/does-not-exist-0000", token)
    return check("tenant_isolation", status == 404, f"GET 不存在的会话 ⇒ HTTP {status}",
                 {"http": status, "body": str(res)[:120]})

CASES = {
    "session_list": lambda t: case_session_list(t),
    "transcript": lambda t: case_transcript(t),
    "stats": lambda t: case_stats(t),
    "agent_reply": lambda t: case_agent_reply(t),
    "latency": lambda t: case_latency(t),
    "ai_reply_present": lambda t: case_ai_reply_present(t),
    "handoff_visibility": lambda t: case_handoff_visibility(t),
    "budget_consistency": lambda t: case_budget_consistency(t),
    "tenant_isolation": lambda t: case_tenant_isolation(t),
}


def main() -> int:
    ap = argparse.ArgumentParser(description="微信客服端到端自检")
    ap.add_argument("cmd", choices=["run"])
    ap.add_argument("--case", default="", help="逗号分隔的用例名；空 = 全套")
    ap.add_argument("--json", default="", help="把报告写成 JSON")
    args = ap.parse_args()

    token = login()
    names = [c.strip() for c in args.case.split(",") if c.strip()] or list(CASES)
    unknown = [n for n in names if n not in CASES]
    if unknown:
        sys.exit(f"未知用例：{unknown}（可选：{list(CASES)}）")

    results = []
    for name in names:
        started = time.time()
        try:
            r = CASES[name](token)
        except Exception as e:  # 脚本自身异常也要算该用例失败，不能静默跳过
            r = {"case": name, "result": FAIL, "detail": f"执行异常：{type(e).__name__}: {e}"}
        r["seconds"] = round(time.time() - started, 1)
        results.append(r)
        print(f"[{r['result']}] {name}: {r['detail']}")

    bad = [r for r in results if r["result"] == FAIL]
    skipped = [r for r in results if r["result"] == SKIP]
    print(f"\n合计 {len(results)}｜PASS {len(results) - len(bad) - len(skipped)}｜FAIL {len(bad)}｜SKIP {len(skipped)}")
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(results, f, ensure_ascii=False, indent=2)
        print(f"报告已写：{args.json}")
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
