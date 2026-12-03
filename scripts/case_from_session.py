#!/usr/bin/env python3
"""线上失败会话 → 回归用例**草稿**（issue #9551，总账 #9515）。

飞轮最后一段此前靠人传话：顾客/坐席说「AI 答错了」，研发要打开会话、手抄原话、翻工具调用、再写用例。
本命令把这一跳变成一条可复核动作：

    MIGAO_ADMIN_TOKEN=... python3 scripts/case_from_session.py \\
      --session-id sess_xxx --issue 9547 --out docs/quality/case-drafts --write

- 拉 `GET {ai-api}/api/chat/history/{session_id}`（真实历史，含 tool_calls/tool_results）；
- 取**指定轮次**（`--turn N`，缺省最后一轮）的用户消息 + 其后的助手回复，逐字生成 `FAIL-<session>-<turn>.yml`；
- `user_inputs` 里的 PII 先掩码（复用 ai-agent 的 `mask_pii`，单一来源）；
- 只产草稿：`data_checks` 里是**待补断言 + 红证要求**，不生成「不会红」的假断言；
- 没有可复现的 user→assistant 对 ⇒ 拒绝（exit 3），不产出半截草稿。

默认 dry-run；`--write` 才落盘；同输入两次写盘逐字节一致。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import yaml

REPO_ROOT = Path(__file__).resolve().parents[1]
AI_AGENT_ROOT = REPO_ROOT / "backend" / "ai-agent-service"


def _load_mask_pii():
    """按**文件路径**加载 `pii_mask`（单一来源），不走 `app` 包（会拉起 config/DB 依赖）。"""
    import importlib.util

    path = AI_AGENT_ROOT / "app" / "utils" / "pii_mask.py"
    spec = importlib.util.spec_from_file_location("migao_pii_mask", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)  # type: ignore[union-attr]
    return module.mask_pii


mask_pii = _load_mask_pii()

DRAFT_PREFIX = "FAIL-"
MAX_TITLE_CHARS = 40
MAX_REPLY_CHARS = 160


def _messages(history: Any) -> List[Dict[str, Any]]:
    data = history.get("data") if isinstance(history, dict) else history
    if isinstance(data, dict):
        return list(data.get("messages") or [])
    return list(data or [])


def _tool_call_text(call: Any) -> str:
    if not isinstance(call, dict):
        return str(call)
    name = call.get("tool") or call.get("name") or "?"
    args = call.get("args") if "args" in call else call.get("tool_input")
    try:
        rendered = json.dumps(args, ensure_ascii=False, sort_keys=True) if args is not None else "{}"
    except (TypeError, ValueError):
        rendered = str(args)
    return f"{name}({rendered})"


def build_case(
    history: Any, *, session_id: str, issue: Optional[int] = None,
    turn: Optional[int] = None,
) -> Tuple[Optional[Dict[str, Any]], str]:
    """→ `(草稿, 处置)`；处置 ∈ `generated` / `no_user_message` / `turn_out_of_range` / `no_assistant_reply`。

    `turn` = 1-based 用户轮次（缺省 = 最后一轮）：多轮失败里首错轮往往更早（issue #9558）。
    """
    messages = _messages(history)
    user_indexes = [
        index for index, message in enumerate(messages)
        if str(message.get("role") or "") == "user" and str(message.get("content") or "").strip()
    ]
    if not user_indexes:
        return None, "no_user_message"

    if turn is None:
        turn_number = len(user_indexes)
    elif turn < 1 or turn > len(user_indexes):
        return None, "turn_out_of_range"
    else:
        turn_number = turn
    user_index = user_indexes[turn_number - 1]
    user_message = messages[user_index]

    assistant = None
    for message in messages[user_index + 1:]:
        if str(message.get("role") or "") == "assistant":
            assistant = message
            break
    if assistant is None:
        return None, "no_assistant_reply"

    user_text = mask_pii(str(user_message.get("content") or "").strip())
    reply_text = mask_pii(str(assistant.get("content") or "").strip())
    tool_calls = [_tool_call_text(call) for call in (assistant.get("tool_calls") or [])]
    tool_results = assistant.get("tool_results") or []
    tool_lines = [
        f"{call['tool']}(success={call.get('success')}, error={call.get('error')})"
        for call in tool_results
        if isinstance(call, dict)
    ]

    digest = hashlib.sha1(session_id.encode("utf-8")).hexdigest()[:8]
    case_id = f"{DRAFT_PREFIX}{digest}-{turn_number}"

    checks = [
        f"**现场（逐字）**：用户说「{user_text}」 ⇒ 助手回复「{reply_text[:MAX_REPLY_CHARS]}」",
    ]
    if tool_calls:
        checks.append(f"**工具调用**：{'；'.join(tool_calls)}")
    if tool_lines:
        checks.append(f"**工具结果**：{'；'.join(tool_lines)}")
    checks.append(
        "**判据（待补，会红才算数）**：写出「期望行为」并给出红证（改坏哪一处会让本条变红）；"
        "当前是失败样本草稿，未补断言前禁止移入 `.github/cases/`。"
    )

    case = {
        "id": case_id,
        "legacy_id": "",
        "title": f"线上失败样本：{user_text[:MAX_TITLE_CHARS]}",
        "domains": ["agent", "regression"],
        "tier": "normal",
        "tags": ["failure-sample", "generated"] + ([f"issue:{issue}"] if issue else []),
        "truths_ref": [],
        "user_inputs": [user_text],
        "expectations": [{"tool": "direct_reply"}],
        "data_checks": checks,
        "skip_reason": "线上失败样本草稿：断言与红证待补，补全后再移入 .github/cases/",
        "merge_log": [
            f"由线上会话 {session_id} 第 {turn_number} 轮导出（issue #9551"
            + (f"，关联 #{issue}" if issue else "")
            + "）；生成物不入库 —— 断言必须人补红证"
        ],
        "traces": {},
    }
    return case, "generated"


def to_yaml(case: Dict[str, Any]) -> str:
    return yaml.safe_dump(case, allow_unicode=True, sort_keys=False, width=120)


def write_draft(case: Dict[str, Any], out_dir: Path, *, write: bool) -> Dict[str, Any]:
    path = out_dir / f"{case['id']}.yml"
    text = to_yaml(case)
    if path.exists() and path.read_text(encoding="utf-8") == text:
        return {"id": case["id"], "path": str(path), "changed": False}
    if write:
        out_dir.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return {"id": case["id"], "path": str(path), "changed": True}


def _fetch_history(base_url: str, token: str, session_id: str, timeout: int = 20) -> Dict[str, Any]:
    url = f"{base_url.rstrip('/')}/api/chat/history/{session_id}?limit=100"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310（只允许 http(s)）
        return json.loads(resp.read().decode("utf-8"))


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="线上失败会话 → 回归用例草稿（issue #9551）")
    parser.add_argument("--session-id", required=True)
    parser.add_argument("--history-json", help="离线：history 接口响应 JSON 文件（复核/测试用）")
    parser.add_argument("--base-url", default="https://ai-api.migaozn.com")
    parser.add_argument("--token", default=os.environ.get("MIGAO_ADMIN_TOKEN", ""))
    parser.add_argument("--issue", type=int, help="关联的 issue 号（可选）")
    parser.add_argument("--turn", type=int, help="1-based 用户轮次（缺省 = 最后一轮；多轮失败取首错轮）")
    parser.add_argument("--out", default="docs/quality/case-drafts")
    parser.add_argument("--write", action="store_true", help="真的写盘（默认 dry-run）")
    args = parser.parse_args(argv)

    if args.history_json:
        history = json.loads(Path(args.history_json).read_text(encoding="utf-8"))
    else:
        if not args.token:
            print("❌ 线上取数需要 token（--token 或 MIGAO_ADMIN_TOKEN，退出码 2）", file=sys.stderr)
            return 2
        try:
            history = _fetch_history(args.base_url, args.token, args.session_id)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            print(f"❌ 取会话历史失败：{exc}（退出码 2）", file=sys.stderr)
            return 2

    case, disposition = build_case(
        history, session_id=args.session_id, issue=args.issue, turn=args.turn
    )
    if case is None:
        print(f"❌ 无法生成草稿：{disposition}（退出码 3）", file=sys.stderr)
        return 3

    result = write_draft(case, Path(args.out), write=args.write)
    print(json.dumps({"disposition": disposition, "dry_run": not args.write, **result}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
