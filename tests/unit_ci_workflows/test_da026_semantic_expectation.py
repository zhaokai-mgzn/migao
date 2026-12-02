# case_ids: DA-026
"""DA-026 的判据守卫：断「工具族 + R2 内容」，不再钉死 `status=confirmed`。

issue #9486 的实测（run 46898819714）：R2 按日报首条列出的 5 单逐单
`order_query(action=list, order_id=…)` —— 语义正确，却被 `status=confirmed`
参数判红。本守卫防止有人把死参数加回去（改回即红）。
"""

import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / ".github"))

from render_cases import load_case_dicts  # noqa: E402

CASES_DIR = REPO_ROOT / ".github" / "cases"


def _da026() -> dict:
    for case in load_case_dicts(str(CASES_DIR)):
        if case.get("id") == "DA-026":
            return case
    raise AssertionError("DA-026 不在用例库里（用例被删/改名 ⇒ 本守卫失去对象）")


def test_order_query_expectation_does_not_hardcode_status():
    case = _da026()
    order_expectations = [
        exp for exp in (case.get("expectations") or [])
        if isinstance(exp, dict) and "order_query" in str(exp.get("tool") or "")
    ]
    assert order_expectations, "DA-026 缺少 order_query 期望"
    for exp in order_expectations:
        assert "args" not in exp, (
            f"DA-026 又把 order_query 的参数钉死了：{exp!r} —— "
            "status=confirmed 与按首条 order_id 逐单查是同一语义的合法变体（issue #9486）"
        )


def test_r2_has_semantic_want_and_forbidden_text():
    case = _da026()
    want = [w for w in (case.get("want_text") or []) if isinstance(w, dict) and w.get("round") == 2]
    forbidden = [w for w in (case.get("forbidden_text") or [])
                 if isinstance(w, dict) and w.get("round") == 2]
    assert want, "DA-026 缺少 R2 的 want_text（必须接住第一条内容）"
    assert forbidden, "DA-026 缺少 R2 的 forbidden_text（不得退化成反问）"
    assert any("未发货" in str(w.get("any_of") or w.get("text") or "") for w in want)
    assert any("哪一单" in str(w.get("any_of") or w.get("text") or "") for w in forbidden)
