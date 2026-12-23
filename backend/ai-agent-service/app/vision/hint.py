"""商家「补充一句」的**唯一**围栏 / 长度口径（issue #9673）。

两个入口共用同一份：

- 识别提示词（`app.vision.recognizer.build_messages` —— vision 一次）；
- 一次性推理提示词（`app.vision.interpret.build_interpret_prompt` —— 主模型一次）。

围栏串与上限**只许定义在这里**（判据：
`tests/test_vision/test_recognizer.py::TestMerchantHintInVisionPrompt::test_fence_delimiters_have_exactly_one_definition`）
—— 两处各写一份必然漂移，正是本仓反复复发的「同一真值两处口径」形态。
"""
from typing import Any, Optional

#: 上限（字）：一句补充够用；再长就不是「提示」而是「下单指令」，且只会白烧 token。
HINT_MAX_CHARS = 200

#: 提示注入的第一道防线：内容被围栏 + 声明「只当上下文」。
HINT_DELIMITER_OPEN = "<<<商家补充<<<"
HINT_DELIMITER_CLOSE = ">>>商家补充>>>"


def clean_hint(hint: Any) -> Optional[str]:
    """校验并归一商家那句话：空 / 缺省 ⇒ `None`；超长 / 非字符串 ⇒ **显式拒绝**（不静默截断）。

    拒绝（而不是截断）是把「商家的要求被悄悄吃掉一半」变成可见的调用方 bug ——
    与 `recognize()` 对「未知 target / 无可用图片」的 fail-closed 口径一致。
    """
    if hint is None:
        return None
    if not isinstance(hint, str):
        raise ValueError("hint 必须是字符串（商家自己写的一句话要求）")
    text = hint.strip()
    if not text:
        return None
    if len(text) > HINT_MAX_CHARS:
        raise ValueError(
            f"hint 过长（{len(text)} 字 > {HINT_MAX_CHARS} 字）⇒ 请商家精简成一句话"
            "（本端点不静默截断：截断会把他写的要求悄悄吃掉）"
        )
    return text


__all__ = [
    "HINT_DELIMITER_CLOSE",
    "HINT_DELIMITER_OPEN",
    "HINT_MAX_CHARS",
    "clean_hint",
]
