# case_ids: CH-058, CH-033
"""C 端**不可自助取消订单**（2026-12-08 用户裁定）。

口径原文：「顾客下单后不能取消，如果需要取消就走售后转人工取消」。
落地形态 = **从能力面消除**（模型不可达），而不是「绑着但拒绝」——后者模型仍会反复调用，
失败后还可能谎称「已取消」（CH-033/CH-058 两次判定档实测）。

四条判据（都能红）：
1. `customer_order_cancel` 不在 C 端订单 skill 的工具集里；
2. 它不在微信客服写工具白名单里（KF 通道双保险）；
3. `validate_input` 不再保留它的校验规则（否则形成「能校验、执行不了」的死角，A5 判据红）；
4. 订单 skill 的提示词把取消导向**售后/人工**，且明确禁止「已取消」类话术。
"""

from pathlib import Path

from app.graph.skills.customer_order_skill import CUSTOMER_ORDER_TOOLS
from app.tools.base import KF_WRITE_ALLOWLIST
from app.tools.validate_input import _VALIDATION_RULES  # noqa: PLC2701 判据要读真值源

SKILL_PATH = (Path(__file__).resolve().parents[1]
              / "app" / "graph" / "skills" / "customer_order_skill.py")


def test_cancel_tool_not_bound_to_c_end_skill():
    assert "customer_order_cancel" not in CUSTOMER_ORDER_TOOLS, (
        "顾客不能自助取消：取消工具必须从 C 端工具集摘除（模型不可达），"
        "只拒绝不摘绑 ⇒ 模型会反复去调并可能谎称已取消")


def test_cancel_tool_not_in_kf_write_allowlist():
    assert "customer_order_cancel" not in KF_WRITE_ALLOWLIST


def test_cancel_tool_has_no_validation_rule():
    assert "customer_order_cancel" not in _VALIDATION_RULES, (
        "已摘绑的工具不得再留校验规则 —— 否则 validate_input 能校验一个本 skill 执行不了的写工具"
        "（A5 死角），模型会被引导去做一件注定失败的事")


def test_prompt_routes_cancel_to_aftersale_and_forbids_fake_cancel():
    text = SKILL_PATH.read_text(encoding="utf-8")
    assert "售后" in text, "取消口径必须导向售后"
    assert "人工" in text, "取消口径必须提供转人工路径"
    for claim in ("已为您取消", "已经取消"):
        assert claim in text, f"提示词必须显式把「{claim}」列为禁止话术"
