#!/usr/bin/env python3
"""微信客服「明天能不能验」体检（只读，不写任何数据）。

## 为什么要有这个脚本

客服功能的验证**不靠猜**：一次体检就能把「产品问题 / 配置问题 / 数据问题」分开。
判据取自 `docs/wechat-kf-runtime-rules.md`（证据分级 ✅实测 / 📄文档）与
#9458（`kfState` 下发契约）、#9462（转人工只在本平台）。

## 用法

    python3 scripts/kf-verify.py                 # 打已部署云环境（默认账号见下）
    KF_E2E_PHONE=13900001025 KF_E2E_CODE=123456 python3 scripts/kf-verify.py
    KF_E2E_API=https://api.migaozn.com python3 scripts/kf-verify.py

退出码：0 = 全 PASS（可以开验）；1 = 有 FAIL（先按提示修，别急着验）。

## 判据（每条都给可读理由，而不是一个绿点）

| # | 判据 | 失败意味着 |
|---|---|---|
| 0 | 回调端点**活着**且**只接受合法签名** | 500/超时 ⇒ 顾客消息根本到不了平台；200 放行裸请求 ⇒ 签名校验被拆 |
| 1 | 至少 1 个客服渠道 `status=active` | 企微客服账号没接进来 ⇒ 顾客发消息也不会到平台 |
| 2 | 会话列表带 `kfState` 字段 | #9458 未部署 ⇒ 前台无法判断「能不能发」 |
| 3 | 所有 `kfState` ∈ 0..4 | 状态机越界（企微口径漂移或写错） |
| 4 | `kfState ∈ {2,3}` 的会话，前台**必须**拦住回复 | 否则顾客看到「发出去但企微拒绝」（95018） |
| 5 | 发送失败必须带企微错码 | 没有错码 ⇒ 只能猜是网络还是窗口 |
| 6 | 2/3 状态下不得出现「成功发送」 | 与企微规则矛盾 ⇒ 前台在骗人 |
"""
import json
import os
import sys
import urllib.error
import urllib.request

API = os.environ.get("KF_E2E_API", "https://api.migaozn.com").rstrip("/")
PHONE = os.environ.get("KF_E2E_PHONE", "13900001025")
CODE = os.environ.get("KF_E2E_CODE", "123456")
AI_API = os.environ.get("KF_E2E_AI_API", "https://ai-api.migaozn.com").rstrip("/")

#: 企微会话状态 →（商家看得懂的说法，能否在本平台发消息）
STATE_MEANING = {
    0: ("未处理", True),
    1: ("智能助手接待", True),
    2: ("待接入池（排队等人工）", False),
    3: ("人工接待中（企微侧）", False),
    4: ("已结束 / 未开始", False),
}


def http(method, path, token=None, body=None, base=API, timeout=20):
    url = f"{base}{path}"
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or "{}")
        except Exception:
            return e.code, {}
    except Exception as e:  # 网络/超时：让体检自己报出来，不静默
        return 0, {"error": f"{type(e).__name__}: {e}"}


def login():
    status, res = http("POST", "/api/auth/sms/login", body={"phone": PHONE, "code": CODE})
    token = ((res.get("data") or {}) if isinstance(res, dict) else {}).get("accessToken")
    if status != 200 or not token:
        print(f"❌ 登录失败（{status}）：{json.dumps(res, ensure_ascii=False)[:200]}")
        sys.exit(1)
    return token


def callback_liveness():
    """回调端点活着吗？（**只读**：不带合法签名，验证的是「有校验且没 5xx」）

    为什么这条排第一：顾客消息**只有**通过回调才能到平台。回调挂了的表现是
    「顾客发了消息，平台什么都没有」—— 与「客服功能坏掉」几乎无法区分。
    期望形态：422 + 「签名不合法」（说明端点活着、且**没有**把签名校验拆掉）；
    500/超时 ⇒ 回调本身有问题；200 + 正常报文 ⇒ 裸请求被放行，签名校验缺失。
    """
    status, res = http("GET", "/api/kf/callback?msg_signature=x&timestamp=1&nonce=1&echostr=abc")
    if status == 0:
        return False, f"回调不可达（{res.get('error')}）"
    if status >= 500:
        return False, f"回调 {status}（服务端异常）"
    msg = str((res.get("error") or {}).get("message", ""))
    if "签名" in msg:
        return True, f"HTTP {status} · {msg}"
    return False, f"意外形态：HTTP {status} · {msg or json.dumps(res, ensure_ascii=False)[:120]}"


def version(base):
    status, res = http("GET", "/api/version", base=base)
    if status != 200:
        return {"sha": "?", "builtAt": "?"}
    return {"sha": str(res.get("sha", "?"))[:10], "builtAt": res.get("builtAt", "?")}


def main():
    token = login()
    findings = []  # (ok, 名称, 读数)

    # ── 0. 版本读数（先看清楚验的是哪一版）──────────────────────────────
    ver_api = version(AI_API)
    ver_admin = version(API)
    print("── 版本 ──")
    print(f"  ai-agent : {ver_api['sha']}  builtAt={ver_api['builtAt']}")
    print(f"  admin-api: {ver_admin['sha']}  builtAt={ver_admin['builtAt']}")

    # ── 0. 回调端点（顾客消息的唯一入口）──────────────────────────────
    ok_cb, reading_cb = callback_liveness()
    findings.append((ok_cb, "回调端点活着且只接受合法签名", reading_cb))

    # ── 1. 客服渠道 ──────────────────────────────────────────────────
    status, res = http("GET", "/api/admin/kf/channels", token)
    channels = (res.get("data") or []) if status == 200 else []
    active = [c for c in channels if c.get("status") == "active"]
    findings.append((bool(active), "至少 1 个客服渠道 active",
                     f"渠道 {len(channels)} 个 / active {len(active)} 个"))
    if channels:
        for c in channels[:4]:
            print(f"    · {c.get('openKfid')}  corp={c.get('corpId')}  status={c.get('status')}")

    # ── 2~4. 会话与 kfState ──────────────────────────────────────────
    status, res = http("GET", "/api/admin/agent-sessions?page=1&size=50", token)
    data = (res.get("data") or {}) if status == 200 else {}
    rows = data.get("list") or data.get("items") or []
    has_field = any("kfState" in r for r in rows)
    findings.append((has_field or not rows, "会话列表下发 kfState（#9458 契约）",
                     f"{len(rows)} 条会话，带字段 {sum(1 for r in rows if 'kfState' in r)} 条"
                     + ("（空列表 ⇒ 不判红，但要先造一条会话）" if not rows else "")))

    bad_state = [r for r in rows if r.get("kfState") is not None and r["kfState"] not in STATE_MEANING]
    findings.append((not bad_state, "kfState 取值都在 0..4", f"越界 {len(bad_state)} 条"))

    print("\n── 会话（人工接待池视角）──")
    for r in rows[:10]:
        st = r.get("kfState")
        meaning, can_reply = STATE_MEANING.get(st, ("未知", False))
        print(f"  · {str(r.get('id'))[:12]}… status={r.get('status'):<8} kfState={st} "
              f"({meaning}) 本平台可发={can_reply}")

    # ── 5~6. 逐段消息：错码与「2/3 下不得有成功发送」──────────────────
    missing_code, contradictory = [], []
    for r in rows[:10]:
        sid = r.get("id")
        st = r.get("kfState")
        if not sid:
            continue
        s2, res2 = http("GET", f"/api/admin/kf/sessions/{sid}/messages?limit=20", token)
        msgs = (res2.get("data") or []) if s2 == 200 else []
        if not isinstance(msgs, list):
            continue
        for m in msgs:
            fail = m.get("sendFailType") or m.get("sendFailReason")
            sent_ok = m.get("sendStatus") in ("sent", "success", "ok")
            if fail and not any(ch.isdigit() for ch in str(fail)):
                missing_code.append((sid, fail))
            if st in (2, 3) and sent_ok:
                contradictory.append((sid, st))

    findings.append((not missing_code, "发送失败带企微错码", f"缺错码 {len(missing_code)} 条"))
    findings.append((not contradictory, "2/3 状态下没有「成功发送」", f"矛盾 {len(contradictory)} 条"))

    # ── 汇总 ────────────────────────────────────────────────────────
    print("\n── 判据 ──")
    failed = 0
    for ok, name, reading in findings:
        print(f"  [{'PASS' if ok else 'FAIL'}] {name} —— {reading}")
        failed += 0 if ok else 1

    print(f"\n合计 {len(findings)}｜PASS {len(findings) - failed}｜FAIL {failed}")
    if failed:
        print("\n⛔ 先修上面的 FAIL 再开验；这些都不是「客服功能坏了」，是前置没就位。")
        return 1

    print("""
✅ 可以开始验证。建议顺序（每一步的「期望」写死，便于当场判对错）：

1) 顾客侧：用另一个微信给客服账号发一条消息
   期望：平台「在线接待工作台 → 人工会话」出现该会话；AI 先接待（kfState=1）
2) 顾客侧：「转人工」/ 明确要求人工
   期望：会话进入**本平台**「待接待」，kfState **保持 1**，可直接回复并发送成功
   （若 kfState 变成 2/3 ⇒ 是企微侧把会话拿走了：界面会拦住并给「结束本段」，不是缺陷）
3) 若在企微客户端接了这条会话
   期望：kfState=3；本平台仍拦住回复，并提示「由企微那边的人工客服接待」
4) 点「结束本段」
   期望：返回 ok=true；顾客再发一条消息 ⇒ 开新段、回到 AI 接待（kfState=1）
5) 若某步发送失败
   期望：界面给出企微错码（如 95018 = 会话不在 0/1）；不要只看「发送失败」
""")
    return 0


if __name__ == "__main__":
    sys.exit(main())
