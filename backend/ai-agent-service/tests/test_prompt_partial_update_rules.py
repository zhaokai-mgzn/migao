# case_ids: PP-007
"""确认卡的「部分更新语义」两条铁律必须在共享 prompt 里（issue #9485 的类级固化）。

病（PP-007，2026-12-01 run 46657067286 实测）：用户要「把打孔的描述改成顶部打孔工艺」，
模型先查到「描述已经是这个值」，仍发确认卡；下一轮用户说「确认」，模型把**没有待执行动作**的
「确认」读成「启用」，`validate_input(params={item_id, status:"active"})` + 卡面「确认启用加工项」
⇒ 用户点头的对象 ≠ 系统将要执行的动作（确认门禁被形式化），写工具也从未被调用。

修法 = 把两条规则写进**共享层** `references/PROMPT-rules.md`（所有 B 端 skill 共用），
并由本文件钉住「规则还在、且写清了两个可判读的形态」—— 只改措辞可以，规则被删/被弱化成
"尽量" ⇒ 红。
"""
from pathlib import Path

SKILL = Path(__file__).resolve().parents[1] / "app/graph/skills/product_skill.py"
SHARED = Path(__file__).resolve().parents[1] / "app/graph/skills/references/PROMPT-rules.md"


def _text() -> str:
    return SKILL.read_text(encoding="utf8")


def test_partial_update_rule_is_present_and_names_the_anti_pattern():
    text = _text()
    assert "部分更新语义" in text, "缺「确认卡待执行动作必须等于用户点名那件事」铁律（PP-007）"
    assert "不得" in text and "status" in text, "规则必须点名「不得用 status 顶替」这个具体反例"
    assert "确认启用加工项" in text, "规则里要保留 PP-007 的现场形态（卡面写启用、用户要改描述）"


def test_already_equal_value_rule_forbids_entering_confirm_flow():
    text = _text()
    assert "已经相同" in text, "缺「目标值已相同 ⇒ 直接回答」铁律（PP-007 R1→R2 的引信）"
    assert "不进入确认流" in text, "必须明确禁止「已相同还发确认卡」"
    assert "不调写工具" in text, "必须明确禁止对「无需修改」执行写工具"


def test_rules_live_in_the_b_end_skill_not_the_shared_layer():
    """规则必须落在 **B 端独占** 的 skill 里，**不得**进共享层 —— 共享层会进 C 端 prompt，
    把 B 端铁律塞进去会无谓撑大消费者侧 prompt（实测：C 端 7 个 profile 越界）。"""
    assert SKILL.is_file(), f"skill 文件不存在：{SKILL}"
    assert "确认启用加工项" in _text()
    shared = SHARED.read_text(encoding="utf8")
    assert "确认启用加工项" not in shared, "共享层被塞进了 B 端确认卡铁律 ⇒ C 端 prompt 无谓变长"
    assert "已经相同" not in shared, "共享层被塞进了「值已相同」铁律 ⇒ 同上"
