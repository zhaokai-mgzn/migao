#!/usr/bin/env python3
"""把线上学习工件导出成回归用例草稿（issue #9528，总账 #9515）。

用法（默认 dry-run，不写盘）：

    MIGAO_ADMIN_TOKEN=... python3 scripts/export_learning_cases.py \
        --base-url https://api.migaozn.com --out docs/quality/case-drafts
    # 确认清单后加 --write

也可离线复核：`--playbooks-json` / `--gaps-json` 传入已保存的 API 响应。

退出码：0 全部处置完毕；2 参数/取数失败；3 有**拒绝生成**的卡（人要看）。
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Tuple

REPO_ROOT = Path(__file__).resolve().parents[1]
AI_AGENT_ROOT = REPO_ROOT / "backend" / "ai-agent-service"
sys.path.insert(0, str(AI_AGENT_ROOT))

from app.playbook.export_cases import (  # noqa: E402
    draft_from_playbook,
    gap_draft,
    parse_existing_ids,
    write_drafts,
)


def _get_json(url: str, token: str, timeout: int = 20) -> Dict[str, Any]:
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310（只允许 http(s)）
        return json.loads(resp.read().decode("utf-8"))


def _fetch(url: str, token: str) -> Dict[str, Any]:
    try:
        payload = _get_json(url, token)
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise SystemExit(f"❌ 取数失败：{url} —— {exc}（退出码 2）")
    if not payload.get("success", True):
        raise SystemExit(f"❌ 接口返回失败：{url} —— {payload.get('message') or payload}（退出码 2）")
    return payload


def _playbook_rows(payload: Dict[str, Any]) -> List[Dict[str, Any]]:
    data = payload.get("data") or payload
    if isinstance(data, dict):
        return list(data.get("records") or [])
    return list(data or [])


def _gap_rows(payload: Dict[str, Any]) -> List[Dict[str, Any]]:
    data = payload.get("data") or payload
    if isinstance(data, dict):
        return list(data.get("records") or data.get("items") or [])
    return list(data or [])


def _load(path: str) -> Any:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def main(argv: List[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="线上学习工件 → 回归用例草稿（issue #9528）")
    parser.add_argument("--base-url", help="admin-api 基址，如 https://api.migaozn.com")
    parser.add_argument("--token", default=os.environ.get("MIGAO_ADMIN_TOKEN", ""), help="Bearer token（默认取 MIGAO_ADMIN_TOKEN）")
    parser.add_argument("--playbooks-json", help="离线：playbooks 接口响应 JSON 文件")
    parser.add_argument("--gaps-json", help="离线：knowledge/gaps 接口响应 JSON 文件")
    parser.add_argument("--out", default="docs/quality/case-drafts", help="草稿输出目录")
    parser.add_argument("--cases-dir", default=".github/cases", help="已登记用例目录（用于去重）")
    parser.add_argument("--min-gap-hits", type=int, default=3, help="缺口被问次数阈值")
    parser.add_argument("--write", action="store_true", help="真的写盘（默认 dry-run）")
    args = parser.parse_args(argv)

    if not args.playbooks_json and not args.base_url:
        print("❌ 需要 --base-url 或 --playbooks-json（退出码 2）", file=sys.stderr)
        return 2
    if args.base_url and not args.token:
        print("❌ 线上取数需要 token（--token 或 MIGAO_ADMIN_TOKEN，退出码 2）", file=sys.stderr)
        return 2

    payloads: Dict[str, Any] = {}
    if args.playbooks_json:
        payloads["playbooks"] = _load(args.playbooks_json)
    else:
        payloads["playbooks"] = _fetch(
            f"{args.base_url.rstrip('/')}/api/admin/playbooks?state=active&page=1&size=200",
            args.token,
        )
    if args.gaps_json:
        payloads["gaps"] = _load(args.gaps_json)
    elif args.base_url:
        payloads["gaps"] = _fetch(
            f"{args.base_url.rstrip('/')}/api/admin/knowledge/gaps?days=30&limit=200",
            args.token,
        )
    else:
        payloads["gaps"] = {"data": []}

    existing = parse_existing_ids(Path(args.cases_dir))
    cases: List[Dict[str, Any]] = []
    summary: Dict[str, Any] = {"generated": [], "skipped": [], "refused": []}

    for row in _playbook_rows(payloads["playbooks"]):
        draft, disposition = draft_from_playbook(row, existing)
        if draft is not None:
            cases.append(draft)
            summary["generated"].append(draft["id"])
        elif disposition.startswith("refused:"):
            summary["refused"].append({"id": row.get("id"), "reason": disposition})
        else:
            summary["skipped"].append({"id": row.get("id"), "reason": disposition})

    for gap in _gap_rows(payloads["gaps"]):
        draft, disposition = gap_draft(gap, existing, min_hits=args.min_gap_hits)
        if draft is not None:
            cases.append(draft)
            summary["generated"].append(draft["id"])
        else:
            summary["skipped"].append({"query": gap.get("queryText"), "reason": disposition})

    result = write_drafts(cases, Path(args.out), write=args.write)
    summary["written"] = result["written"]
    summary["unchanged"] = result["unchanged"]
    summary["out"] = args.out
    summary["dry_run"] = not args.write
    print(json.dumps(summary, ensure_ascii=False, indent=2))

    if summary["refused"]:
        print(
            "❌ 有口径卡**拒绝生成**（不可执行 ⇒ 不许降级成空用例），见 refused 清单（退出码 3）",
            file=sys.stderr,
        )
        return 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
