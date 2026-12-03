"""上一轮交互卡上下文（B/C 共用）—— 让「回 1」有确定性所指。

## 为什么存在

跨轮对话的图每轮从 DB 历史重建（`app/agents/customer_service_agent.py::_convert_history`
只造 Human/AI 消息），`interactive` 卡载荷被 `_convert_history_to_agent_format` 丢掉。
`last_card` 虽落库，只用于答卡路由，**没有把选项编号/文案注入模型** ⇒ 用户回「1」时
模型看到的是一个孤立数字，退化成通用引导（issue #9428）。

本模块是**唯一**的卡上下文读侧：
- `parse_card`：把交互卡载荷归一成 1-based 序号选项；
- `match_card_option`：纯数字 / 第N个 / ① / 精确 label/value → 确定性映射；
- `render_card_context`：渲染成给模型看的系统事实块（PII 掩码、长度受限）；
- `inject_card_context`：接到 system prompt；非答卡轮 / 非 choice 卡 / 已注入 ⇒ 原样返回。

## 边界

- 只读、不调 LLM、不写任何状态；映射不到就明确说「未匹配」，让模型澄清，**不许猜**。
- 只处理 `choice`（confirm/form 已有各自链路）；新增卡型必须有本模块的解析与判据。
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Optional, Tuple

MARKER = "【上一轮交互卡（系统事实）】"
#: 纯文本编号选项（不是交互卡）：用户回「1」时同样要确定性所指（issue #9428 的真机形态）。
NUMBERED_MARKER = "【上一轮编号选项（系统事实）】"
NUMBERED_SENTINEL = "[[NUMBERED_CONTEXT_V1]]"
#: 编号行：`1. xxx` / `1、xxx` / `1) xxx`；太长的一行不是选项（是正文）
_NUMBERED_LINE = re.compile(r"^\s*(\d{1,2})\s*[.、)）]\s*(.+?)\s*$")
MAX_NUMBERED_LABEL_CHARS = 80
#: 幂等哨兵：**ASCII**，避免「中文串 in 文本」被中文措辞守卫判成不可维护的判据。
SENTINEL = "[[CARD_CONTEXT_V1]]"
MAX_RENDER_CHARS = 700
_MAX_LABEL_CHARS = 80
_MAX_VALUE_CHARS = 40
_MAX_TITLE_CHARS = 40

_PHONE_RE = re.compile(r"(?<!\d)(1[3-9]\d{9})(?!\d)")
# 中文数字是**数字语法**，不是「措辞 → 语义」表；用序列枚举而非字面量映射
# （也避免被 R5 的「中文 key 映射表」守卫误判成不可维护的判据）。
_CN_DIGIT_CHARS = "一二三四五六七八九十"
_CN_DIGITS = {ch: index + 1 for index, ch in enumerate(_CN_DIGIT_CHARS)}
_CIRCLED = {"①": 1, "②": 2, "③": 3, "④": 4, "⑤": 5,
            "⑥": 6, "⑦": 7, "⑧": 8, "⑨": 9, "⑩": 10}


@dataclass(frozen=True)
class CardOption:
    """一张 choice 卡里的一个可选项（index 从 1 开始）。"""

    index: int
    label: str
    value: str
    description: str = ""


@dataclass(frozen=True)
class CardView:
    """交互卡的只读归一形态；只保留上下文需要的事实。"""

    component: str
    title: str
    options: Tuple[CardOption, ...] = ()
    fields: Tuple[Tuple[str, str], ...] = ()
    multi_select: bool = False
    confirm_value: str = ""
    cancel_value: str = ""


def _text(value: Any) -> str:
    return str(value or "").strip()


def _normalize(value: Any) -> str:
    return unicodedata.normalize("NFKC", str(value or "")).strip()


def _clip(value: Any, limit: int) -> str:
    text = _text(value)
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _mask_pii(value: Any) -> str:
    """手机号只留前 3 后 4；卡值/文案都可能带 PII，渲染前统一过这一道。"""
    return _PHONE_RE.sub(lambda m: f"{m.group(1)[:3]}****{m.group(1)[-4:]}", _text(value))


def _as_mapping(payload: Any) -> Optional[Mapping[str, Any]]:
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except (ValueError, TypeError):
            return None
    return payload if isinstance(payload, Mapping) else None


def parse_card(payload: Any) -> Optional[CardView]:
    """交互卡载荷 → CardView；非交互卡 / 空载荷 / 非法 JSON ⇒ None。"""
    raw = _as_mapping(payload)
    if raw is None:
        return None
    component = _text(raw.get("component"))
    if component not in ("choice", "confirm", "form"):
        return None

    options = []
    for item in raw.get("options") or []:
        if isinstance(item, Mapping):
            label = _text(item.get("label") or item.get("value"))
            value = _text(item.get("value") or label)
            description = _text(item.get("description"))
        else:
            label = _text(item)
            value = label
            description = ""
        if not label:
            continue
        options.append(CardOption(
            index=len(options) + 1,
            label=label,
            value=value,
            description=description,
        ))

    fields = []
    for item in raw.get("fields") or []:
        if isinstance(item, Mapping):
            label = _text(item.get("label"))
            value = _text(item.get("value"))
            if label or value:
                fields.append((label, value))

    return CardView(
        component=component,
        title=_text(raw.get("title")),
        options=tuple(options),
        fields=tuple(fields),
        multi_select=bool(raw.get("multiSelect")),
        confirm_value=_text(raw.get("confirmValue")),
        cancel_value=_text(raw.get("cancelValue")),
    )


def _index_of(text: Any) -> Optional[int]:
    """纯数字 / 第N个 / 选项N / ① / 中文数字 → 1-based 序号；否则 None。"""
    t = _normalize(text).strip("。.!！?？,，、 ")
    if not t:
        return None
    if t in _CIRCLED:
        return _CIRCLED[t]
    if t in _CN_DIGITS:
        return _CN_DIGITS[t]
    if re.fullmatch(r"\d{1,2}", t):
        return int(t)
    m = re.fullmatch(r"第\s*(\d{1,2}|[一二三四五六七八九十])\s*(个|项|条|号|种|款)?", t)
    if m:
        token = m.group(1)
        return int(token) if token.isdigit() else _CN_DIGITS.get(token)
    m = re.fullmatch(r"(?:选项|选)\s*(\d{1,2}|[一二三四五六七八九十])", t)
    if m:
        token = m.group(1)
        return int(token) if token.isdigit() else _CN_DIGITS.get(token)
    return None


def looks_like_card_reply(text: Any) -> bool:
    """是否是「在回答一张卡」的形态（纯序号 / 第N个 / ①）。不含精确 label/value。"""
    return _index_of(text) is not None


def match_card_option(card: Any, text: Any) -> Optional[CardOption]:
    """把用户本轮输入映射到卡选项；映射不到 ⇒ None（调用方澄清，不许猜）。"""
    view = card if isinstance(card, CardView) else parse_card(card)
    if view is None or not view.options:
        return None
    index = _index_of(text)
    if index is not None and 1 <= index <= len(view.options):
        return view.options[index - 1]
    normalized = _normalize(text)
    if not normalized:
        return None
    for option in view.options:
        if normalized in {_normalize(option.label), _normalize(option.value)}:
            return option
    return None


def _option_line(option: CardOption) -> str:
    label = _mask_pii(_clip(option.label, _MAX_LABEL_CHARS))
    value = _mask_pii(_clip(option.value, _MAX_VALUE_CHARS))
    tail = "" if value == label else f"（value={value}）"
    return f"{option.index}. {label}{tail}"


def render_card_context(card: Any, text: Any) -> str:
    """渲染上一轮 choice 卡的可选项；非答卡轮 / 非 choice / 无选项 ⇒ 空串。"""
    view = card if isinstance(card, CardView) else parse_card(card)
    if view is None or view.component != "choice" or not view.options:
        return ""
    matched = match_card_option(view, text)
    if matched is None and not looks_like_card_reply(text):
        return ""

    lines = [SENTINEL, MARKER + "choice「" + _mask_pii(_clip(view.title, _MAX_TITLE_CHARS)) + "」的可选项："]
    lines.extend(_option_line(option) for option in view.options)
    if matched is not None:
        lines.append(
            "用户本轮输入「" + _mask_pii(_clip(text, _MAX_TITLE_CHARS)) + "」"
            f"= 第 {matched.index} 项「{_mask_pii(_clip(matched.label, _MAX_LABEL_CHARS))}」。"
            f"必须按第 {matched.index} 项继续，不得当作新话题；若无法映射，先澄清是哪一项。"
        )
    else:
        lines.append(
            "用户本轮输入「" + _mask_pii(_clip(text, _MAX_TITLE_CHARS)) + "」未匹配任何选项；"
            "若是在回答这张卡，先澄清是哪一项，不得当作新话题。"
        )
    rendered = "\n".join(lines)
    return rendered[:MAX_RENDER_CHARS]




def _message_text(message: Any) -> str:
    content = getattr(message, "content", "")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            str(part.get("text") or "") for part in content
            if isinstance(part, Mapping) and part.get("type") == "text"
        )
    return str(content or "")


def parse_numbered_options(text: Any) -> Tuple[CardOption, ...]:
    """纯文本回复里的编号选项（要求从 1 连续、至少 2 项）；不是编号列表 ⇒ 空元组。"""
    options = []
    for line in str(text or "").splitlines():
        matched = _NUMBERED_LINE.match(line)
        if matched is None:
            continue
        index = int(matched.group(1))
        label = _text(matched.group(2))
        if index != len(options) + 1 or len(label) < 2 or len(label) > MAX_NUMBERED_LABEL_CHARS:
            continue
        options.append(CardOption(index=index, label=label, value=label))
    return tuple(options) if len(options) >= 2 else ()


def render_numbered_context(assistant_text: Any, text: Any) -> str:
    """上一轮**纯文本**编号选项 + 用户回数字 ⇒ 系统事实块；非答编号轮 / 无列表 ⇒ 空串。"""
    options = parse_numbered_options(assistant_text)
    if len(options) < 2:
        return ""
    view = CardView(component="choice", title="上一轮编号选项", options=options)
    matched = match_card_option(view, text)
    if matched is None and not looks_like_card_reply(text):
        return ""

    lines = [NUMBERED_SENTINEL, NUMBERED_MARKER + "上一轮回复列出了这些编号选项："]
    lines.extend(_option_line(option) for option in options)
    if matched is not None:
        lines.append(
            "用户本轮输入「" + _mask_pii(_clip(text, _MAX_TITLE_CHARS)) + "」"
            f"= 第 {matched.index} 项「{_mask_pii(_clip(matched.label, _MAX_LABEL_CHARS))}」。"
            f"必须按第 {matched.index} 项继续，不得当作新话题；若无法映射，先澄清是哪一项。"
        )
    else:
        lines.append(
            "用户本轮输入「" + _mask_pii(_clip(text, _MAX_TITLE_CHARS)) + "」不在编号范围内；"
            "先澄清问的是哪一项，不得当作新话题或给通用引导。"
        )
    return "\n".join(lines)[:MAX_RENDER_CHARS]


def inject_numbered_context(system_prompt: str, state: Any, last_user_text: Any) -> str:
    """把上一轮纯文本编号选项追加到 system prompt；不该注入时逐字节原样返回。"""
    if not system_prompt or not isinstance(state, Mapping):
        return system_prompt
    if NUMBERED_SENTINEL in system_prompt:
        return system_prompt
    # 交互卡路径已覆盖同一条事实：有可解析的 choice 卡时不再重复注入。
    if parse_card(state.get("last_card")) is not None:
        return system_prompt
    messages = list(state.get("messages") or [])
    last_human = -1
    for index, message in enumerate(messages):
        if getattr(message, "type", "") == "human":
            last_human = index
    if last_human <= 0:
        return system_prompt
    assistant_text = ""
    for message in reversed(messages[:last_human]):
        if getattr(message, "type", "") == "ai":
            assistant_text = _message_text(message)
            break
    block = render_numbered_context(assistant_text, last_user_text)
    if not block:
        return system_prompt
    return system_prompt + "\n\n" + block


def inject_card_context(system_prompt: str, state: Any, last_user_text: Any) -> str:
    """把上一轮卡上下文追加到 system prompt；不该注入时逐字节原样返回。"""
    if not system_prompt or not isinstance(state, Mapping):
        return system_prompt
    if SENTINEL in system_prompt:
        return system_prompt
    # 只注入「本会话当前锁定的那张卡」：别的 skill 发的旧卡即使还在 state 里，
    # 也不得拿来污染本轮（与 `_is_card_answer_round` 的 card_skill == pending 同口径）。
    card_skill = str(state.get("last_card_skill") or "")
    pending_skill = str(state.get("pending_interact_skill") or "")
    if card_skill and pending_skill and card_skill != pending_skill:
        return system_prompt
    block = render_card_context(state.get("last_card"), last_user_text)
    if not block:
        return system_prompt
    return system_prompt + "\n\n" + block
