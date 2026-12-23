# case_ids: MC-357
"""`UI Regression Check` 腿**不许全史克隆**（issue #9120 的成本追因）。

## 病

该 job 用 `fetch-depth: 0`（全史克隆，仓库 401 MiB / 1775 commits）⇒ **checkout 实测 16–20s**，
而它整腿的冻结预算是 **12s**、真正的判据步只有 **1s** —— 也就是说这条腿**光是拿代码就超预算**，
`ci_cost_ledger.py --measure` 因此一直拒绝写盘。

## 为什么可以只拿两个 tip

`check-ui-regression.sh` 只用两处 git 能力：`git show HEAD:<f>`（PR 侧）与
`git show origin/main:<f>`（基线侧），且它自己会 `git fetch origin main --quiet`（L54）。
⇒ 默认浅克隆（depth=1）+ 脚本里的那一次 fetch 就够了，**不需要**历史。

## 判据（两条）

1. `pr-check.yml` 的 `UI Regression Check` job 里**不得**出现 `fetch-depth: 0`；
2. `check-ui-regression.sh` **不得**引入需要历史的 git 命令（`log` / `rev-list` / `blame` /
   `describe` / `shortlog`）—— 一旦引入，浅克隆就会静默读不到 ⇒ 本判据当场红，
   逼改动方**显式**把 fetch-depth 加回并说明代价。
"""

from __future__ import annotations

import pathlib
import re

import yaml

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
WORKFLOW = REPO_ROOT / ".github" / "workflows" / "pr-check.yml"
SCRIPT = REPO_ROOT / "check-ui-regression.sh"
HISTORY_OPS = ("log", "rev-list", "blame", "describe", "shortlog")
UI_STEP_NEEDLE = "check-ui-regression.sh --head"


def _ui_regression_job() -> tuple[str, dict]:
    """找到跑 UI 回归判据的 job（issue #9922 合流后它不再是独立 job ⇒ 按步找）。"""
    doc = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8")) or {}
    for jid, job in (doc.get("jobs") or {}).items():
        for step in job.get("steps") or []:
            if UI_STEP_NEEDLE in str(step.get("run") or ""):
                return jid, job
    raise AssertionError(
        f"pr-check.yml 里找不到跑 `{UI_STEP_NEEDLE}` 的 job（约束类判据必须与被约束对象对齐）"
    )


def test_ui_regression_checkout_is_not_full_history():
    """全史克隆白花 10–14s（issue #9120）—— 除非同一个 job 里还有**真要历史**的腿。

    合流后（issue #9922）UI 回归步住在 `scan-guards`，该 job 同时跑 gitleaks（`--log-opts`
    要逐 commit 的 diff 内容）⇒ 全史是 gitleaks 的要求、不是 UI 步的；若未来 UI 步单独成 job
    或移出，本判据仍要求它保持浅克隆。
    """
    jid, job = _ui_regression_job()
    steps = [s for s in (job.get("steps") or []) if isinstance(s, dict)]
    body = "\n".join(str(s.get("run") or "") for s in steps)
    needs_history = "gitleaks detect" in body or "--log-opts" in body
    if needs_history:
        return
    checkouts = [s for s in steps if str(s.get("uses") or "").startswith("actions/checkout")]
    with_ = ((checkouts or [{}])[0].get("with") or {})
    assert str(with_.get("fetch-depth")) != "0", (
        f"`{jid}` 跑 UI 回归且没有需要历史的腿，却用了 `fetch-depth: 0` —— 白花 10–14s（issue #9120）。"
        "若真需要历史：请在这个 job 的注释里写明**哪条判据**需要、以及它对预算的影响。"
    )


def test_ui_regression_script_needs_no_history():
    """浅克隆的前提：脚本不引入需要历史的 git 命令。"""
    body = SCRIPT.read_text(encoding="utf-8")
    offenders = []
    for op in HISTORY_OPS:
        for m in re.finditer(rf"\bgit\s+{re.escape(op)}\b", body):
            offenders.append(f"git {op} @ 偏移 {m.start()}")
    assert not offenders, (
        "`check-ui-regression.sh` 用到了需要**历史**的 git 命令 ⇒ 浅克隆下会静默读不到：\n  "
        + "\n  ".join(offenders)
        + "\n要么改回 `git show <ref>:<path>`（只需两个 tip），要么把 `fetch-depth: 0` 加回去并说明代价。"
    )
