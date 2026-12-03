# case_ids: CH-003, CH-013, CH-014, CH-055, AG-019
"""上一轮交互卡上下文（B/C 共用）：编号解析 + 渲染 + 注入。

缺陷现场（issue #9428）：AI 上一轮列了 1/2 两个选项，用户回「1」，模型却退化成
「请问您想了解什么」。根因不是模型不会映射，而是**选项从未进入模型上下文**：
`_convert_history_to_agent_format` 只保留 role/content/images，交互卡载荷被丢掉；
`last_card` 虽落库，只用于答卡路由。

本模块钉住三条不变量：
1. choice 卡的每个 option 都有 1-based 序号，且「1 / 第1个 / 第一个 / ①」都能确定性映射；
2. 渲染只给模型看，PII（手机号）必须掩码，且注入是幂等的；
3. 非答卡轮（如「你好」）不得被上一轮卡污染。
"""

from app.context.card_context import (
    CardOption,
    CardView,
    inject_card_context,
    inject_numbered_context,
    looks_like_card_reply,
    match_card_option,
    parse_numbered_options,
    render_numbered_context,
    parse_card,
    render_card_context,
)

CHOICE_CARD = {
    "component": "choice",
    "title": "您想先办哪个？",
    "options": [
        {"label": "我帮您看看店里其他有货的纱帘", "value": "alt"},
        {"label": "您留个大致需求（窗户宽高、想要的颜色）", "value": "leave"},
    ],
}

PII_CARD = {
    "component": "choice",
    "title": "请确认联系方式",
    "options": [
        {"label": "联系 13800138000", "value": "phone-13800138000"},
        {"label": "换一个号码", "value": "change"},
    ],
}


def test_parse_choice_card_assigns_one_based_indices():
    card = parse_card(CHOICE_CARD)
    assert isinstance(card, CardView)
    assert card.component == "choice"
    assert [o.index for o in card.options] == [1, 2]
    assert card.options[0].label.startswith("我帮您看看")


def test_numeric_and_ordinal_replies_map_to_the_same_option():
    card = parse_card(CHOICE_CARD)
    for reply in ("1", "第1个", "第一个", "①", "选项1", "选 1"):
        got = match_card_option(card, reply)
        assert isinstance(got, CardOption), reply
        assert got.index == 1, reply
    for reply in ("2", "第2个", "第二个", "②"):
        got = match_card_option(card, reply)
        assert isinstance(got, CardOption), reply
        assert got.index == 2, reply


def test_out_of_range_index_does_not_match():
    card = parse_card(CHOICE_CARD)
    assert match_card_option(card, "3") is None
    assert match_card_option(card, "第9个") is None


def test_exact_label_or_value_still_matches():
    card = parse_card(CHOICE_CARD)
    assert match_card_option(card, "我帮您看看店里其他有货的纱帘").index == 1
    assert match_card_option(card, "leave").index == 2


def test_render_includes_index_and_label_and_masks_phone():
    card = parse_card(PII_CARD)
    text = render_card_context(card, "1")
    assert "第 1 项" in text
    assert "联系 138****8000" in text
    assert "13800138000" not in text


def test_card_from_other_skill_is_not_injected():
    """卡是别的 skill 发的 ⇒ 不注入（与答卡轮判据同口径，防旧卡污染新话题）。"""
    state = {
        "last_card": CHOICE_CARD,
        "last_card_skill": "product",
        "pending_interact_skill": "order",
    }
    assert inject_card_context("SYS", state, "1") == "SYS"


def test_inject_only_on_card_reply_and_is_idempotent():
    state = {"last_card": CHOICE_CARD}
    assert inject_card_context("SYS", state, "你好") == "SYS"
    once = inject_card_context("SYS", state, "1")
    assert "【上一轮交互卡" in once
    twice = inject_card_context(once, state, "1")
    assert twice.count("【上一轮交互卡") == 1


def test_looks_like_card_reply_is_narrow():
    assert looks_like_card_reply("1") is True
    assert looks_like_card_reply("第2个") is True
    assert looks_like_card_reply("你好") is False
    assert looks_like_card_reply("我想看窗帘") is False


def test_prepare_turn_wires_the_injection():
    """接线守卫：`prepare_turn` 必须调用注入函数；删掉接线 ⇒ 本判据红。

    这不是「测源码字符串」的凑数断言 —— 它是**接线唯一性**判据：卡上下文的渲染逻辑
    已有独立行为测试，但「渲染出来却没人调」是这类跨轮修复最容易复发的形态
    （同族：`_inject_*` 家族曾在重构中被搬掉）。
    """
    import inspect

    from app.graph.skills.execution import prepare_turn

    source = inspect.getsource(prepare_turn)
    assert "inject_card_context(system_prompt, state, _confirm_msg)" in source

# ── 纯文本编号选项（issue #9428 真机形态）────────────────────────────────────


class _Msg:
    def __init__(self, type_: str, content: str):
        self.type = type_
        self.content = content


NUMBERED_REPLY = """这款目前暂时缺货，不过要先跟您说清楚。您看是：
1. 我帮您看看店里其他有货的纱帘
2. 您留个大致需求（窗户宽高、想要的颜色），我按尺寸帮您算用量
您想先办哪个？"""


class TestPlainNumberedOptions:
    """AI 用纯文本「1. … 2. …」列选项时，用户回数字也必须确定性所指。"""

    def test_parse_requires_two_sequential_items(self):
        options = parse_numbered_options(NUMBERED_REPLY)
        assert [o.index for o in options] == [1, 2]
        assert options[0].label.startswith("我帮您看看")
        assert parse_numbered_options("只有一句话 1. 不是列表") == ()

    def test_numeric_reply_maps_to_the_listed_option(self):
        block = render_numbered_context(NUMBERED_REPLY, "1")
        assert "第 1 项" in block
        assert "其他有货的纱帘" in block
        assert "第 2 项" not in block

    def test_second_option_and_out_of_range(self):
        assert "第 2 项" in render_numbered_context(NUMBERED_REPLY, "2")
        out = render_numbered_context(NUMBERED_REPLY, "3")
        assert "不在编号范围内" in out

    def test_non_numeric_reply_gets_no_injection(self):
        assert render_numbered_context(NUMBERED_REPLY, "我想问别的") == ""

    def test_inject_scans_last_ai_before_current_human(self):
        state = {"messages": [_Msg("human", "有货吗"), _Msg("ai", NUMBERED_REPLY), _Msg("human", "1")]}
        prompt = inject_numbered_context("BASE", state, "1")
        assert "其他有货的纱帘" in prompt
        assert prompt.startswith("BASE")

    def test_inject_is_idempotent_and_skips_when_card_present(self):
        state = {"messages": [_Msg("human", "有货吗"), _Msg("ai", NUMBERED_REPLY), _Msg("human", "1")]}
        once = inject_numbered_context("BASE", state, "1")
        assert inject_numbered_context(once, state, "1") == once

        card_state = {"last_card": CHOICE_CARD, "messages": state["messages"]}
        assert inject_numbered_context("BASE", card_state, "1") == "BASE"

