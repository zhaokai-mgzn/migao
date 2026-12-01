#!/usr/bin/env python3
"""微信客服「规则摸清」探针（issue #9459）—— 只读，不改任何会话状态。

## 它解决什么

我们关于微信客服的认知（状态机、发送限制、额度、回调语义）散落在注释、issue 与记忆里，
而且**至少错过两次**（`service_state` 语义、`95014` 要接待人员）。本探针把"当前环境里
实际观察到的读数"与"我们声称的规则"对齐，**只报矛盾，不假装证明**：

- 规则成立 ⇒ 探针沉默（没有读数支持 ≠ 证明，见下面的边界）；
- 观察到与文档矛盾的事实 ⇒ 探针**报红**（这才是有信息量的方向）。

## 用法

```
python3 scripts/kf-rules-probe.py            # 人读
python3 scripts/kf-rules-probe.py --json     # 机器读
```

环境变量同 `kf-e2e.py`：`KF_E2E_PHONE` / `KF_E2E_CODE` / `KF_E2E_API`。

## 边界（照实）

- **只读**：不发消息、不改状态、不打企微接口；
- 只覆盖本平台能观察到的那部分规则（企微侧的接待人员配置、排队策略看不到）；
- 空数据 ⇒ `SKIP` 且**不判绿**（沿用本仓「无数据 ≠ 通过」口径）。
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request

API = os.environ.get("KF_E2E_API", "https://api.migaozn.com").rstrip("/")
PHONE = os.environ.get("KF_E2E_PHONE", "13900001025")
CODE = os.environ.get("KF_E2E_CODE", "123456")

PASS, FAIL, SKIP = "PASS", "FAIL", "SKIP"

#: 企微客服会话状态（文档口径）
STATE_NAMES = {0: "未处理", 1: "由智能助手接待", 2: "待接入池", 3: "由人工接待", 4: "已结束/未开始"}
#: 我们**声称**能发消息的状态（企微文档：仅 0/1）
SENDABLE = {0, 1}


def http(method: str, path: str, token: str | None = None, body: dict | None = None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return resp.status, json.loads(resp.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or "{}")
        except Exception:
            return e.code, {}
    except Exception as e:  # 网络层
        return 0, {"error": str(e)}


def login() -> str:
    status, res = http("POST", "/api/auth/sms/login", body={"phone": PHONE, "code": CODE})
    token = ((res.get("data") or {}) if isinstance(res, dict) else {}).get("accessToken")
    if status != 200 or not token:
        raise SystemExit(f"登录失败: HTTP {status} {res}")
    return token


def check(name: str, ok: bool | None, detail: str, **extra) -> dict:
    result = SKIP if ok is None else (PASS if ok else FAIL)
    return {"rule": name, "result": result, "detail": detail, **extra}


def probe(token: str) -> list[dict]:
    findings: list[dict] = []
    _, human = http("GET", "/api/admin/agent-sessions?page=1&size=20", token)
    rows = [r for r in ((human.get("data") or {}).get("items") or [])
            if r.get("channel") == "wechat_kf"]
    _, ai = http("GET", "/api/admin/kf/sessions/ai?limit=50", token)
    ai_rows = (ai.get("data") or []) if isinstance(ai, dict) else []

    if not rows and not ai_rows:
        return [check("有可观测的微信客服会话", None, "当前没有微信客服会话（无数据 ≠ 通过）")]

    # ── 规则 1：发送失败必须带企微错码（否则屏上不可行动）────────────────────
    missing = [r["id"][:8] for r in rows
               if r.get("sendStatus") == "failed" and r.get("sendFailType") is None]
    findings.append(check("发送失败必须带企微错码", not missing,
                          f"人工会话 {len(rows)} 段；缺错码 {missing or '无'}", missing=missing))

    # ── 规则 2：企微只在 0/1 允许 send_msg ⇒ 2/3 状态下**不该**有 accepted ────
    by_ai = {r.get("aiSessionId"): r for r in rows if r.get("aiSessionId")}
    contradictions = []
    for row in ai_rows:
        state = row.get("state")
        human_row = by_ai.get(row.get("sessionId"))
        if human_row is None or state not in (2, 3):
            continue
        if human_row.get("sendStatus") == "accepted":
            contradictions.append({"session": row.get("sessionId", "")[:8], "state": state,
                                   "sendStatus": "accepted"})
    findings.append(check("2/3 状态下不得出现成功发送", not contradictions,
                          f"AI 会话 {len(ai_rows)} 段；与「仅 0/1 可发」矛盾的读数 {contradictions or '无'}",
                          contradictions=contradictions))

    # ── 规则 3：额度读数自洽（used ≤ limit，limit 恒 5）──────────────────────
    bad = [{"id": r["id"][:8], "used": r.get("budgetUsed"), "limit": r.get("budgetLimit")}
           for r in rows
           if (r.get("budgetLimit") or 0) != 5 or (r.get("budgetUsed") or 0) > (r.get("budgetLimit") or 0)]
    findings.append(check("48h 额度读数自洽", not bad, f"矛盾 {bad or '无'}", bad=bad))

    # ── 规则 4：状态取值必须落在文档的 0..4 ─────────────────────────────────
    states = sorted({r.get("state") for r in ai_rows if r.get("state") is not None})
    unknown = [s for s in states if s not in STATE_NAMES]
    findings.append(check("会话状态取值在 0..4 内",
                          not unknown,
                          f"观测到的状态 {[(s, STATE_NAMES.get(s)) for s in states]}；越界 {unknown or '无'}",
                          states=states))

    # ── 规则 5：AI 会话与人工会话不得同时「在接待中」（同一段落归一边）──────
    active_human = {r.get("aiSessionId") for r in rows
                    if r.get("status") in ("waiting", "active") and r.get("aiSessionId")}
    overlap = [r.get("sessionId", "")[:8] for r in ai_rows
               if r.get("sessionId") in active_human]
    findings.append(check("同一段落不同时归 AI 与人工", not overlap,
                          f"重叠 {overlap or '无'}（现状：人工接待中的会话会同时出现在 AI 列表是**已知**形态，"
                          f"以 `agent_sessions.status` 为准）", overlap=overlap))
    return findings


def main(argv: list[str]) -> int:
    token = login()
    findings = probe(token)
    if "--json" in argv:
        print(json.dumps(findings, ensure_ascii=False, indent=2))
    else:
        for f in findings:
            print(f"[{f['result']}] {f['rule']}: {f['detail']}")
        counted = {k: sum(1 for f in findings if f["result"] == k) for k in (PASS, FAIL, SKIP)}
        print(f"\n合计 {len(findings)}｜PASS {counted[PASS]}｜FAIL {counted[FAIL]}｜SKIP {counted[SKIP]}")
    return 1 if any(f["result"] == FAIL for f in findings) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
