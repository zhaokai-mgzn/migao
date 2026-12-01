# case_ids: MC-099
"""时间基准注入（issue #9467）。

## 现场（2026-12-01 线上实测，不是推断）

| 读数 | 值 |
|---|---|
| 问米宝「今天是几月几号」 | 答 **2026 年 9 月 2 日** |
| 真实日期 | **2026-12-01**（差 3 个月） |
| 全仓 grep 日期注入 | `app/` 内**零命中** ⇒ 模型只能猜 |
| 评测 FN-001 | `get_transactions(start_date=2026-09-01, end_date=2026-09-30)` ⇒ `items=0`，而库里当天有 30 条流水 |

## 本文件锁什么

1. `_time_anchor()` 给出**真实今天**（按 Asia/Shanghai），含星期；
2. 它出现在 System Prompt 的**最顶层**（Layer 0，先于身份/原则）—— 位置错了等于没有约束力；
3. **每回合现算**：不同时刻调用得到不同日期（缓存跨天 = 「今天」永远是那天）；
4. 文案里明确写「不要编造日期」，否则模型仍可能忽略。
"""
from datetime import datetime
from zoneinfo import ZoneInfo

from app.graph.skills.base_skill import _build_system_prompt, _time_anchor


class TestTimeAnchor:
    def test_uses_real_today(self):
        """必须等于**现算**的本机日期（不是写死的字面量）。"""
        today = datetime.now(ZoneInfo("Asia/Shanghai")).strftime("%Y-%m-%d")
        text = _time_anchor()
        assert today in text, f"时间基准里没有今天的日期：{text!r}"
        assert any(w in text for w in ("星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"))

    def test_accepts_injected_now(self):
        """可注入时刻 ⇒ 判据可复现（不依赖跑测试的那一刻）。"""
        fixed = datetime(2026, 12, 1, 15, 30, tzinfo=ZoneInfo("Asia/Shanghai"))
        text = _time_anchor(fixed)
        assert "2026-12-01" in text
        assert "15:30" in text
        assert "星期二" in text  # 2026-12-01 是星期二

    def test_is_not_cached_across_calls(self):
        """两次不同时刻的调用必须给出不同日期 —— 缓存了就是缺陷。"""
        early = _time_anchor(datetime(2026, 12, 1, 9, 0, tzinfo=ZoneInfo("Asia/Shanghai")))
        later = _time_anchor(datetime(2026, 12, 2, 9, 0, tzinfo=ZoneInfo("Asia/Shanghai")))
        assert "2026-12-01" in early and "2026-12-02" in later
        assert early != later

    def test_forbids_fabrication_in_wording(self):
        """文案必须**明确禁止**编造日期 / 用猜测区间查数（只说"今天是X"不够）。"""
        text = _time_anchor()
        assert "绝不编造日期" in text
        assert "相对时间" in text

    def test_anchor_is_layer_zero_in_system_prompt(self):
        """注入位置：System Prompt 的**最顶层**（先于身份层）。"""
        prompt = _build_system_prompt("mibao")
        idx_anchor = prompt.find("## 时间基准")
        assert idx_anchor >= 0, "System Prompt 里没有时间基准层"
        # 最顶层：它前面只有空白
        assert prompt[:idx_anchor].strip() == "", "时间基准必须是最顶一层（前面不该有别的层）"
