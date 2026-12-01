# case_ids: MC-099
"""Layer 0 时间基准（issue #9467）。

## 现场（2026-12-01 线上实测，不是推断）

| 读数 | 值 |
|---|---|
| 问米宝「今天是几月几号」 | 答 **2026 年 9 月 2 日** |
| 真实日期 | **2026-12-01**（差 3 个月） |
| `app/` 内日期注入 grep | **零命中** ⇒ 模型只能猜 |
| 评测 FN-001 | `get_transactions(2026-09-01~2026-09-30)` ⇒ `items=0`，而库里当天有 30 条流水 |

## 本文件锁什么

1. `time_anchor()` 给出**真实今天**（Asia/Shanghai），含星期；
2. `with_time_anchor()` 把它拼在**最顶层**（先于身份/原则）—— 位置错了等于没有约束力；
3. **每回合现算**：不同时刻调用得到不同日期（缓存跨天 = 「今天永远是那天」）；
4. 文案里明确写「绝不编造日期」，否则模型仍可能忽略；
5. 接线在位：`prepare_turn` 组装完 System Prompt 后确实走了 `with_time_anchor`（防止「函数写好了但没人调」）。
"""
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from app.graph.skills.time_anchor import HEADING, time_anchor, with_time_anchor

TZ = ZoneInfo("Asia/Shanghai")


class TestTimeAnchor:
    def test_uses_real_today(self):
        """必须等于**现算**的本机日期（不是写死的字面量）。"""
        today = datetime.now(TZ).strftime("%Y-%m-%d")
        text = time_anchor()
        assert today in text, f"时间基准里没有今天的日期：{text!r}"
        assert any(w in text for w in ("星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"))

    def test_accepts_injected_now(self):
        """可注入时刻 ⇒ 判据可复现（不依赖跑测试的那一刻）。"""
        text = time_anchor(datetime(2026, 12, 1, 15, 30, tzinfo=TZ))
        assert "2026-12-01" in text
        assert "15:30" in text
        assert "星期二" in text  # 2026-12-01 是星期二
        assert "Asia/Shanghai" in text

    def test_is_not_cached_across_calls(self):
        """两次不同时刻的调用必须给出不同日期 —— 缓存了就是缺陷。"""
        early = time_anchor(datetime(2026, 12, 1, 9, 0, tzinfo=TZ))
        later = time_anchor(datetime(2026, 12, 2, 9, 0, tzinfo=TZ))
        assert "2026-12-01" in early and "2026-12-02" in later
        assert early != later

    def test_forbids_fabrication_in_wording(self):
        """文案必须**明确禁止**编造日期 / 用猜测区间查数（只说"今天是X"不够）。"""
        text = time_anchor()
        assert "绝不编造日期" in text
        assert "相对时间" in text

    def test_with_time_anchor_puts_it_on_top(self):
        """拼接结果 = 时间基准在最顶，原 prompt 原样保留在后面（不改一个字）。"""
        merged = with_time_anchor("原有内容", datetime(2026, 12, 1, 15, 30, tzinfo=TZ))
        assert merged.startswith(HEADING), "时间基准必须是最顶一层（前面不该有别的层）"
        assert merged.endswith("原有内容"), "原 System Prompt 必须原样保留"

    def test_prepare_turn_actually_uses_it(self):
        """接线判据：`prepare_turn` 组装完 System Prompt 后必须调 `with_time_anchor`。

        防「函数写好了但没人调」—— 那是本次缺陷的同形（有 `_build_system_prompt` 却没日期）。
        """
        src = (Path(__file__).resolve().parents[1]
               / "app/graph/skills/execution/prepare_turn.py").read_text(encoding="utf-8")
        assert "with_time_anchor(" in src, "prepare_turn 没接线时间基准 ⇒ 模型仍然不知道今天几号"
