"""线上学习工件 → 回归用例**草稿**（issue #9528，总账 #9515）。

## 这一层补的是哪一截

线上已经有两类学习工件：已生效口径卡（`playbooks`）与高频知识缺口（`knowledge_gaps`）。
它们此前只能人工抄进 `.github/cases/` —— 口径卡明明有 `casegen` 能生成**可执行**用例，
却没有入口把线上那批卡导出来。本模块把「线上工件 → 草稿」做成纯函数：

```
playbooks(active)  --casegen.generate_case-->  可执行用例草稿（traces.playbook）
knowledge_gaps(hot) --骨架-->                  检索回归草稿（断言留 TODO）
```

**只产草稿，不进用例库**：草稿必须人复核（补 truths_ref / 红证）后再挪进 `.github/cases/`，
避免自动生成一堆不会红的空断言。

## 三条边界

1. **不可执行就拒绝**：`casegen` 抛 `PlaybookNotExecutable` ⇒ 具名登记在 `refused`，绝不降级；
2. **幂等**：同一输入两次生成逐字节相同；`already_promoted` 的 id 直接跳过；
3. **不引 PII**：缺口走 `knowledge.gaps.normalize_query`（与采集侧同一口径），手机号/邮箱整条不导。
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

import yaml

from app.knowledge.gaps import normalize_query
from app.playbook.casegen import PlaybookNotExecutable, generate_case

#: 缺口草稿 id 前缀（与口径卡的 `PB-` 区分；人复核后换成正式用例 id）。
GAP_ID_PREFIX = "GAP-"

#: 缺口草稿的断言骨架：不写会红的断言，只标 TODO —— 由人补，避免假绿。
GAP_CHECK_TODO = (
    "**判据（待补，会红才算数）**：补卡后 `knowledge_search` 必须命中该卡/给出该答案；"
    "当前是草稿骨架（未带断言）⇒ 补红证后再移入 `.github/cases/`。"
)


def _condition(raw: Any) -> Optional[Dict[str, Any]]:
    """`triggerJson` / `counterJson` 是条件语言 JSON 字符串；也接受已解析的 dict。"""
    if raw is None or raw == "":
        return None
    if isinstance(raw, dict):
        return raw
    return json.loads(raw)


def card_from_row(row: Dict[str, Any]) -> Dict[str, Any]:
    """把 admin-api 的 `Playbook` 行映射成 `casegen` 认的卡（字段名一次性对齐）。"""
    return {
        "id": str(row.get("id") or ""),
        "tenant_id": row.get("tenantId"),
        "scope": row.get("scope"),
        "scope_role": row.get("scopeRole"),
        "trigger": _condition(row.get("triggerJson", row.get("trigger"))),
        "correct": row.get("correctText") or row.get("correct") or "",
        "counter": _condition(row.get("counterJson", row.get("counter"))),
        "source": {
            "session_id": row.get("sourceSessionId"),
            "turn": row.get("sourceTurn"),
        },
        "state": row.get("state"),
    }


def draft_from_playbook(
    row: Dict[str, Any], existing_ids: Iterable[str] = ()
) -> Tuple[Optional[Dict[str, Any]], str]:
    """→ `(草稿, 处置)`；处置 ∈ `generated` / `already_promoted` / `state_not_active` / `refused: …`。"""
    card = card_from_row(row)
    if card["state"] != "active":
        return None, "state_not_active"
    try:
        case = generate_case(card)
    except PlaybookNotExecutable as exc:
        return None, f"refused: {exc}"
    if case["id"] in set(existing_ids):
        return None, "already_promoted"
    return case, "generated"


def gap_draft(
    gap: Dict[str, Any], existing_ids: Iterable[str] = (), *, min_hits: int = 3
) -> Tuple[Optional[Dict[str, Any]], str]:
    """→ `(缺口草稿, 处置)`；处置 ∈ `generated` / `below_threshold` / `invalid_query` / `already_promoted`。"""
    if int(gap.get("hitCount") or 0) < min_hits:
        return None, "below_threshold"
    query = normalize_query(gap.get("queryText"))
    if query is None:
        return None, "invalid_query"
    case_id = GAP_ID_PREFIX + hashlib.sha1(query.encode("utf-8")).hexdigest()[:8]
    if case_id in set(existing_ids):
        return None, "already_promoted"
    category = gap.get("category")
    draft = {
        "id": case_id,
        "legacy_id": "",
        "title": f"知识缺口：顾客问「{query}」时智能客服应能答上"[:120],
        "domains": ["agent", "knowledge"],
        "tier": "normal",
        "tags": ["knowledge", "gap", "generated"] + ([f"category:{category}"] if category else []),
        "truths_ref": [],
        "user_inputs": [query],
        "expectations": [{"tool": "knowledge_search"}],
        "data_checks": [GAP_CHECK_TODO],
        "skip_reason": "",
        "merge_log": [
            f"由高频知识缺口自动导出草稿（issue #9528，总账 #9515）；被问 {int(gap.get('hitCount') or 0)} 次；"
            "生成物不入库 —— 补卡并补红证后再移入 `.github/cases/`"
        ],
        "traces": {},
    }
    return draft, "generated"


def parse_existing_ids(cases_dir: Path) -> set:
    """从 `.github/cases/*.yml` 取已登记 case id（只认 `- id:` 行，避免 YAML 解析依赖）。"""
    ids: set = set()
    if not cases_dir.exists():
        return ids
    for path in sorted(cases_dir.glob("*.yml")):
        for line in path.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if stripped.startswith("- id:"):
                ids.add(stripped.split(":", 1)[1].strip().strip("\"'"))
    return ids


def to_yaml(case: Dict[str, Any]) -> str:
    return yaml.safe_dump(case, allow_unicode=True, sort_keys=False, width=120)


def write_drafts(
    cases: Sequence[Dict[str, Any]], out_dir: Path, *, write: bool
) -> Dict[str, Any]:
    """写草稿；返回 `{written, unchanged, ids}`。`write=False` 只算不写（dry-run）。"""
    if write:
        out_dir.mkdir(parents=True, exist_ok=True)
    written: List[str] = []
    unchanged: List[str] = []
    for case in cases:
        path = out_dir / f"{case['id']}.yml"
        text = to_yaml(case)
        if path.exists() and path.read_text(encoding="utf-8") == text:
            unchanged.append(case["id"])
            continue
        written.append(case["id"])
        if write:
            path.write_text(text, encoding="utf-8")
    return {"written": written, "unchanged": unchanged, "ids": [c["id"] for c in cases]}
