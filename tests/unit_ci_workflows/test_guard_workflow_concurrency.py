# case_ids: MC-012
# （沿用 tests/unit_ci_workflows/** 的既有惯例：CI / 流程结构类 L0 不变式统一挂 MC-012）
"""守卫 workflow 的限流降载：并发去抖的 L0 守卫（issue #9909）。

## 病（2026-12-15 实测）

同一账号 PAT 在并发高时反复撞 GitHub 403（secondary rate limit）：`QA Growth Gate` /
`External Authorship Guard` / `Contribution Gate` / `Flaky Ledger Reconcile` /
`ci workflow helper unit tests` 的取号判据**同时假红**，每次靠「等窗口 → rerun」恢复，PR 拖 30–90 min。
触发源 = **并发 CI 量**（同时挂多个 PR × 每 PR 十几二十个 job）× 守卫共用同一账号 PAT。

## 本文件锁什么（补的是「事件去抖」这一半：同一 PR 的连发事件不再各跑一轮）

| # | 判据 | 红法 |
|---|---|---|
| 1 | `automerge.yml` 有顶层 `concurrency`，group 按 PR 号，`cancel-in-progress: true`（arm 幂等、`if:` 读当前状态 ⇒ 重跑不丢动作） | 删掉 / 去掉 PR 号 / 改成 false ⇒ 红 |
| 2 | `close-linked-issues.yml` 有顶层 `concurrency`，group 按 PR 号，`cancel-in-progress: false`（关单是写操作，不许 mid-flight 取消） | 删掉 / 改成 true ⇒ 红 |
| 2′ | `contribution-gate.yml` 的 `cancel-in-progress` 为 true（只读 gate：旧轮取消无副作用，最新事件带最新 head） | 改成 false ⇒ 红 |
| 3 | 反转红证：删掉 concurrency / 改错 cancel 标志 / 写死 group ⇒ 判据**逐个能红** | 谓词恒真 ⇒ 红 |

## 边界（照实登记）

- 本文件只管**这两个**高发 workflow 的去抖接线；限流路径的退避/缓存、少跑 job 的其它选项**不在本文件**；
- 不判「限流时守卫该红还是该 3」—— 那是门禁语义的口径（issue #9909 待裁定项），本文件不改任何门禁。
"""

from __future__ import annotations

import copy
from pathlib import Path

import yaml

REPO = Path(__file__).resolve().parents[2]
AUTOMERGE = REPO / ".github" / "workflows" / "automerge.yml"
CLOSE_LINKED = REPO / ".github" / "workflows" / "close-linked-issues.yml"
CONTRIBUTION = REPO / ".github" / "workflows" / "contribution-gate.yml"


def _doc(path: Path) -> dict:
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def _problems(doc: dict, *, cancel: bool) -> list[str]:
    """唯一判定实现（真用例与注入红证共用，避免两套口径）。"""
    bad: list[str] = []
    concurrency = doc.get("concurrency")
    if not isinstance(concurrency, dict):
        return ["缺顶层 `concurrency` —— 同一 PR 的连发事件会各跑一轮（限流突发）"]
    group = str(concurrency.get("group") or "")
    if "github.event.pull_request.number" not in group:
        bad.append(f"group 没按 PR 号分组（实际 {group!r}）—— 多 PR 会互相取消/串行")
    if concurrency.get("cancel-in-progress") is not cancel:
        bad.append(f"`cancel-in-progress` 必须为 {cancel}（实际 {concurrency.get('cancel-in-progress')!r}）")
    return bad


def test_automerge_dedupes_pr_events() -> None:
    assert _problems(_doc(AUTOMERGE), cancel=True) == []


def test_close_linked_issues_serializes_never_cancels() -> None:
    assert _problems(_doc(CLOSE_LINKED), cancel=False) == []


def test_contribution_gate_cancels_superseded_runs() -> None:
    """只读 gate ⇒ 取消在飞的旧轮（新事件带的是最新 head ⇒ 最后一次判定仍落在最新 head 上）。"""
    assert _problems(_doc(CONTRIBUTION), cancel=True) == []


def test_red_proofs_each_mutation_is_caught() -> None:
    """注入红证：三种改法各能单独让判据变红（谓词不是恒真）。"""
    base = _doc(AUTOMERGE)
    missing = copy.deepcopy(base)
    missing.pop("concurrency")
    assert _problems(missing, cancel=True), "删掉 concurrency 必须红"
    wrong_cancel = copy.deepcopy(base)
    wrong_cancel["concurrency"]["cancel-in-progress"] = False
    assert _problems(wrong_cancel, cancel=True), "cancel-in-progress 改错必须红"
    no_pr_key = copy.deepcopy(base)
    no_pr_key["concurrency"]["group"] = "automerge-main"
    assert _problems(no_pr_key, cancel=True), "group 不按 PR 号必须红"

    close = _doc(CLOSE_LINKED)
    assert _problems(close, cancel=False) == []
    too_aggressive = copy.deepcopy(close)
    too_aggressive["concurrency"]["cancel-in-progress"] = True
    assert _problems(too_aggressive, cancel=False), "关单腿改成 cancel-in-progress: true 必须红"
