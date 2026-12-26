# case_ids: CH-042, OR-032, OR-040
"""接高 / 接高布带的口径（2026-12-24 用户裁定，issue #10490）。

## 现行口径

| 工艺 | 是什么 | 触发 | 条数 / 片数 | 用料 |
|---|---|---|---|---|
| **接高** | **用户自定义**拼接高度，没有固定标准 | 人工特殊选项 / 人工 `join_height_m` | 人工输入多少就是多少 | 不参与算料（`meters = T`） |
| **接高布带** | 系统自动推导的固定 **15cm** 布带工艺 | 定高买宽且 `净窗高 − 最大门幅 ≤ 6cm`、几何上单幅装不下 | 高度 **1 条**；总片数 = `ceil(T / 门幅)` | 不参与算料（`meters = T`） |
| 倒幅 | 定宽买高 | 净缺口 > 6cm（或高度缺口超过一条布带） | 分幅 `ceil(T / 门幅)` | `panels × need_h` |

两条通路必须同口径：`derive_plan`（下单页 craft-calc）与 `resolve_fabric_plan`
（门幅规则 / `build_quote(fabric_widths=...)`）。

红证形态（本文件可复算）：
- 把 `_join_band_ok` 的 6cm 阈值去掉 / 改大 ⇒ 净缺口 0.1 的算例会误判接高布带 ⇒ 本条红；
- 把 `JOIN_BAND_HEIGHT_M` 从 0.15 改成 0.3 ⇒ 高度缺口 0.3 的算例会误判接高布带 ⇒ 本条红；
- 给人工接高加回 0.1 米上限 ⇒ 人工 0.2 米那条红。
"""
from __future__ import annotations

import pytest

from app.tools.curtain_calc import (
    CUTTING_MODE_FIXED_HEIGHT,
    CUTTING_MODE_FIXED_WIDTH,
    CUTTING_MODE_SPLICE,
    JOIN_BAND_HEIGHT_M,
    JOIN_BAND_MAX_GAP_M,
    MAX_JOIN_GAP_M,
    build_quote,
    derive_plan,
    resolve_fabric_plan,
)

T = 6.6
CANDIDATES = [2.8, 3.2]
CONFIG_03 = {"hem_margin": 0.3}


def _derive(**kwargs):
    base = dict(window_height=2.75, fixed_height_meters=T, door_width=2.8, config=CONFIG_03)
    return derive_plan(**{**base, **kwargs})


def _resolve(**kwargs):
    base = dict(window_height=2.75, fixed_height_meters=T, door_widths=CANDIDATES, config=CONFIG_03)
    return resolve_fabric_plan(**{**base, **kwargs})


class TestJoinBandRule:
    def test_six_cm_threshold_is_the_only_height_rule(self):
        # H=2.75、门幅 2.8、卷边 0.3 ⇒ 净缺口 −0.05 ≤ 0.06 ⇒ 接高布带（不再另看高度缺口）
        p = _derive(window_height=2.75, join_band_requested=True)
        assert p["cutting_mode"] == CUTTING_MODE_FIXED_HEIGHT
        assert p["join_band_strips"] == 1
        assert p["join_band_pieces"] == 3

    def test_join_band_pieces_use_t_over_door(self):
        # H=3.0、门幅 3.2、卷边 0.3 ⇒ 净缺口 −0.2 ≤ 0.06；高度缺口 0.1 ≤ 0.15 ⇒ 接高布带
        p = _derive(window_height=3.0, door_width=3.2, join_band_requested=True)
        assert p["cutting_mode"] == CUTTING_MODE_FIXED_HEIGHT
        assert p["join_band_strips"] == 1
        assert p["join_band_pieces"] == 3, "ceil(6.6 / 3.2) = 3 片"
        assert p["join_band_base_m"] == pytest.approx(T), "加工费米数用基础定高用料 T"
        assert p["join_height_m"] is None

    def test_net_gap_over_six_cm_rotates(self):
        # H=3.3、门幅 3.2 ⇒ 净缺口 0.1 > 0.06 ⇒ 倒幅
        p = _derive(window_height=3.3, door_width=3.2)
        assert p["cutting_mode"] == CUTTING_MODE_FIXED_WIDTH
        assert p["join_band_pieces"] is None
        assert p["meters"] == pytest.approx(3 * 3.6)

    def test_one_strip_is_always_enough_within_six_cm(self):
        # 净缺口 0 ≤ 6cm ⇒ 接高布带；高度只接 1 条（不因含卷边缺口变大而改判）
        p = _derive(window_height=3.0, door_width=3.0, join_band_requested=True)
        assert p["cutting_mode"] == CUTTING_MODE_FIXED_HEIGHT
        assert p["join_band_strips"] == 1
        assert p["join_band_pieces"] == 3

    def test_join_band_adds_fabric_for_strips(self):
        p = _derive(window_height=3.0, door_width=3.2, join_band_requested=True)
        assert p["join_band_pieces"] == 3, "ceil(6.6 / 3.2) = 3 片"
        assert p["join_band_extra_m"] == pytest.approx(0.45), "3 片 × 0.15 米 = 0.45 米"
        assert p["join_band_base_m"] == pytest.approx(T), "基础 T 不随布带另加米数改变"
        assert p["meters"] == pytest.approx(6.6 + 0.45), "T + 布带面料"


class TestManualJoinHeight:
    def test_manual_height_has_no_fixed_cap(self):
        p = _derive(window_height=2.75, door_width=3.2, join_height_m=0.2)
        assert p["auto"] is False
        assert p["cutting_mode"] == CUTTING_MODE_FIXED_HEIGHT
        assert p["join_height_m"] == pytest.approx(0.2)
        assert p["join_band_pieces"] is None, "人工接高不派生接高布带"
        assert p["meters"] == pytest.approx(T)

    def test_manual_height_must_be_positive(self):
        with pytest.raises(ValueError):
            _derive(join_height_m=0)

    def test_manual_join_height_does_not_widen_join_width_cap(self):
        # 接宽仍保留 0.1 米上限（用户只取消了接高的上限）
        with pytest.raises(ValueError):
            _derive(window_height=2.75, door_width=3.2, join_width_m=0.2)


class TestResolveFabricPlan:
    def test_auto_within_six_cm_uses_join_band(self):
        p = _resolve(window_height=3.0, join_band_requested=True)
        assert p["cutting_mode"] == CUTTING_MODE_FIXED_HEIGHT
        assert p["splice"] is False
        assert p["join_band_strips"] == 1
        assert p["join_band_pieces"] == 3
        assert p["meters"] == pytest.approx(T + 0.45), "T 6.6 + 3 片 × 0.15 = 7.05 米"

    def test_auto_over_six_cm_rotates(self):
        p = _resolve(window_height=3.3)
        assert p["cutting_mode"] == CUTTING_MODE_FIXED_WIDTH
        assert p["join_band_pieces"] is None
        assert p["meters"] == pytest.approx(3 * 3.6)

    def test_explicit_splice_keeps_custom_height_without_cap(self):
        p = _resolve(window_height=3.9, cutting_mode=CUTTING_MODE_SPLICE)
        assert p["cutting_mode"] == CUTTING_MODE_FIXED_HEIGHT
        assert p["splice"] is True
        assert p["splice_gap"] == pytest.approx(1.0)
        assert p["meters"] == pytest.approx(T)
        assert p["join_band_pieces"] is None


class TestPriority:
    def test_default_prefers_a_fitting_door_width(self):
        # 门幅 2.8/3.2/3.4、窗高 2.8、卷边 0.03：默认取可行集里最小门幅 3.2，不自动接高布带
        p = resolve_fabric_plan(
            window_height=2.8, fixed_height_meters=6.6,
            door_widths=[2.8, 3.2, 3.4], config={"hem_margin": 0.03},
        )
        assert p["door_width"] == 3.2
        assert p["cutting_mode"] == CUTTING_MODE_FIXED_HEIGHT
        assert p["join_band_pieces"] is None

    def test_requested_switches_to_smallest_join_band_door_width(self):
        # 勾选接高布带 ⇒ 取满足 H−D≤6cm 的最小门幅 2.8（不是最大 3.4）
        p = resolve_fabric_plan(
            window_height=2.8, fixed_height_meters=6.6,
            door_widths=[2.8, 3.2, 3.4], config={"hem_margin": 0.03},
            join_band_requested=True,
        )
        assert p["door_width"] == 2.8
        assert p["cutting_mode"] == CUTTING_MODE_FIXED_HEIGHT
        assert p["join_band_strips"] == 1
        assert p["join_band_pieces"] == 3, "ceil(6.6 / 2.8) = 3 片"
        assert p["join_band_extra_m"] == pytest.approx(0.45)
        assert p["meters"] == pytest.approx(6.6 + 0.45)


    def test_threshold_is_configurable(self):
        # 默认 6cm（0.06）：H=2.85、门幅 2.8 ⇒ 净缺口 0.05，走接高布带
        loose = resolve_fabric_plan(
            window_height=2.85, fixed_height_meters=6.6,
            door_widths=[2.8, 3.2], config={"hem_margin": 0.03, "join_band_max_gap": 0.06},
            join_band_requested=True,
        )
        assert loose["door_width"] == 2.8 and loose["join_band_pieces"] is not None
        # 把算料口径阈值收到 0.04：2.8 不再成立 ⇒ 回到合适门幅 3.2、不接高布带
        strict = resolve_fabric_plan(
            window_height=2.85, fixed_height_meters=6.6,
            door_widths=[2.8, 3.2], config={"hem_margin": 0.03, "join_band_max_gap": 0.04},
            join_band_requested=True,
        )
        assert strict["door_width"] == 3.2
        assert strict["join_band_pieces"] is None


class TestBuildQuoteWiring:
    def test_single_width_within_six_cm_derives_join_band(self):
        q = build_quote(
            window_width=3.0, window_height=3.0, fullness=2, fabric_price=98,
            fabric_width=3.2, config=CONFIG_03, derive_plan_config=True,
            join_band_requested=True,
        )
        assert q["cutting_mode"] == CUTTING_MODE_FIXED_HEIGHT
        assert q["join_band_strips"] == 1
        assert q["join_band_pieces"] == 3, "ceil(6.6 / 3.2) = 3 片（默认褶数法用料 T=6.6）"
        assert q["join_band_extra_m"] == pytest.approx(0.45)
        assert q["fabric_meters"] == pytest.approx(7.1), "T 6.6 + 0.45 = 7.05 → 进位到 7.1 米"

    def test_candidate_widths_within_six_cm_derive_join_band(self):
        q = build_quote(
            window_width=3.0, window_height=3.0, fullness=2, fabric_price=98,
            fabric_widths=[2.8, 3.2], config=CONFIG_03, join_band_requested=True,
        )
        assert q["cutting_mode"] == CUTTING_MODE_FIXED_HEIGHT
        assert q["door_width"] == 3.2, "H=3.0 时 2.8 的净缺口 0.2>6cm；可选里只有 3.2 能接高布带"
        assert q["join_band_strips"] == 1
        assert q["join_band_pieces"] == 2, "ceil(6.0 / 3.2) = 2 片"


def test_threshold_constant_is_six_cm():
    assert JOIN_BAND_MAX_GAP_M == pytest.approx(0.06)
    assert JOIN_BAND_HEIGHT_M == pytest.approx(0.15)
    assert MAX_JOIN_GAP_M == pytest.approx(0.1), "接宽上限保持 0.1（接高已不共用）"
