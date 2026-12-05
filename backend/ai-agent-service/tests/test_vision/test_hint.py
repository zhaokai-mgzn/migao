# case_ids: PR-008, OR-048
"""商家「补充一句」的唯一围栏 / 长度口径（issue #9673）。

判据（每条都能单独变红）：

1. 空 / 缺省 / 纯空白 ⇒ `None`（「没补充」不等于「补充了空字符串」）；
2. 两侧空白被 strip（商家手滑多打的空格不改变语义）；
3. ≤200 字逐字放行；**>200 字显式拒绝**（不静默截断 —— 截断会把要求悄悄吃掉一半）；
4. 非字符串拒绝（与端点 400 同一口径）；
5. 围栏串格式固定（识别 / 解读两条提示词共用同一对标记）。

⚠️ 本文件**不连真实模型**：只测纯函数与常量，零 LLM 调用。
"""
import pytest

from app.vision.hint import (
    HINT_DELIMITER_CLOSE,
    HINT_DELIMITER_OPEN,
    HINT_MAX_CHARS,
    clean_hint,
)


class TestCleanHint:
    def test_none_and_blank_mean_no_hint(self):
        assert clean_hint(None) is None
        assert clean_hint('') is None
        assert clean_hint('   \n\t ') is None

    def test_surrounding_whitespace_is_stripped(self):
        assert clean_hint('  客厅用，韩褶  ') == '客厅用，韩褶'

    def test_hint_at_the_limit_is_kept_verbatim(self):
        hint = '遮' * HINT_MAX_CHARS
        assert clean_hint(hint) == hint

    def test_hint_over_the_limit_is_rejected_not_truncated(self):
        with pytest.raises(ValueError) as err:
            clean_hint('遮' * (HINT_MAX_CHARS + 1))
        assert '200' in str(err.value) or '长' in str(err.value)

    def test_non_string_is_rejected(self):
        for bad in (123, ['客厅'], {'a': 1}, True):
            with pytest.raises(ValueError):
                clean_hint(bad)

    def test_fence_delimiters_are_stable(self):
        # 两条提示词（识别 / 解读）都靠这两个串做围栏 —— 改字 = 改契约（判据在
        # `test_recognizer.py::TestMerchantHintInVisionPrompt` 的单一真值守卫里也钉了一次）。
        assert HINT_DELIMITER_OPEN == '<<<商家补充<<<'
        assert HINT_DELIMITER_CLOSE == '>>>商家补充>>>'
