# case_ids: OR-041
"""「上下卷边」`hem_margin` 进**算料配置键** —— issue #4976 包 1b。

用户 2026-09-21 对 issue #4940 的两条路选了 **B**：**让上下卷边可配**（此前它是硬编码常量
`curtain_calc.HEM_MARGIN`，商家没有任何入口）。

## 为什么值得单独一包（而不是顺手加一列）

`HEM_MARGIN` 在引擎里有 **4 处**消费点，且分属**两条公式**：
- **定高可行性**（`成品高 + 卷边 ≤ 门幅`）—— 决定走定高买宽还是回落定宽买高（**米数会变**）；
- **定宽买高每幅长**（`每幅长 = 成品高 + 卷边`，+ 花距）；
- **折数法两支**（同样用每幅长）；
- **罗马帘**（`(宽 + 包边) × (高 + 卷边)`）。

🔴 **第 5 处消费点已退役**（**2026-09-22 改判，issue #5130**）：原判据 3 里那条
「**自动特征「超高」的判据**」（`成品高 + 卷边 > 门幅`，issue #4976 包 1a 新增）随用户裁定
**D3 = 替换判定公式**一并**离开判定面** —— 新的「超高」判据 = `净窗高 > oversize_height_threshold`
（**企业参数**，见 `test_auto_features.py`），**不读** `hem_margin`、也不读门幅。
⇒ 本文件判据 3 相应改判为「改 `hem_margin` **不改变**超高判定」（负向 + 几何层正向，见下）。

⇒ 「有的地方走配置、有的地方仍走常量」= 同一张单两套口径（本仓最忌的形态）。
本包的判据 4 就是钉这个：**全部消费点**都必须走 `cfg["hem_margin"]`。

## 判据（每条都能单独判红）

| # | 判据 | 红证 |
|---|---|---|
| 1 | 键进 `DEFAULT_CRAFT_CALC_CONFIG`，且默认值 == 模块常量 `HEM_MARGIN` | 默认值写成别的数 ⇒ 红 |
| 2 | **缺省逐值不变**：不传配置 ⇒ 与今天逐值相同（回归不变量） | 默认值改 0.4 ⇒ 红 |
| 3 | **配置生效**：改 `hem_margin` ⇒ 定高可行性 / 每幅长 / 罗马帘随之变；**判定面（超高）不再随它变**（#5130 改判） | 几何层任一处仍用常量 ⇒ 红；超高判定又读回它 ⇒ 红 |
| 4 | **四处消费点全部走 cfg**（静态：`HEM_MARGIN` 在函数体里只能出现在**默认值定义**处） | 留一处用常量 ⇒ 红 |
| 5 | 护栏：负数 / 非数 ⇒ `ValueError`（端点 400，**不静默回退默认值**）；issue #7548 起 `0` 合法（= 上下不留边） | 静默回退 ⇒ 红 |
| 6 | 键进 `_NON_NEGATIVE_CONFIG_KEYS`（与 Java `NON_NEGATIVE_KEYS` 同集合，跨源守卫钉住；issue #7548 起 0 合法） | 漏登记 ⇒ 红 |
| 7 | **两个企业阈值参数**（`oversize_width_threshold` / `oversize_height_threshold`，issue #5130）与 `hem_margin` **同款纪律**：进键集、默认值 == 模块常量、进 `_NON_NEGATIVE_CONFIG_KEYS`（0 合法） | 漏登记 / 默认值有第二落点 ⇒ 红 |

⚠️ **前端副本不动**：`frontend/admin-web/src/lib/craft-auto-features.ts` 仍持有一份 `HEM_MARGIN`
（下单页「超高」判定用它，跨语言守卫 `test_hem_margin_cross_language_drift.py` 钉住）。
本包让**引擎侧**可配 ⇒ 前端与租户配置之间出现**已知偏差**（商家改了卷边、下单页仍按默认判），
**由包 2（判定移到服务端）收口** —— 照实登记在 PR 描述里，不假装没有。
"""

import re
from pathlib import Path

import pytest

from app.tools import curtain_calc

ENGINE_SRC = Path(__file__).resolve().parents[2] / "app" / "tools" / "curtain_calc.py"
FIXED_HEIGHT = "定高买宽"


def _names(features):
    return [f["name"] for f in features]


class TestKeyRegistration:
    """判据 1 / 6：键登记与默认值。"""

    def test_default_equals_the_module_constant(self):
        # 注入：把默认值写成 0.4（而常量仍 0.3）⇒ 红（「默认值有两个落点」）
        assert curtain_calc.DEFAULT_CRAFT_CALC_CONFIG["hem_margin"] == curtain_calc.HEM_MARGIN

    def test_key_is_registered_as_non_negative_scalar(self):
        # 注入：漏登记 ⇒ 负数会被静默接受 ⇒ 红（issue #7548：0 合法，负数仍拒）
        assert "hem_margin" in curtain_calc._NON_NEGATIVE_CONFIG_KEYS

    def test_missing_config_row_still_gets_the_default(self):
        cfg = curtain_calc.resolve_craft_calc_config(None)
        assert cfg["hem_margin"] == curtain_calc.HEM_MARGIN


class TestDefaultPathUnchanged:
    """判据 2：缺省逐值不变（回归不变量）。"""

    def test_fixed_height_feasibility_unchanged(self):
        # 成品高 2.5 + 默认卷边 0.03（issue #9861）= 2.53 ≤ 门幅 2.8 ⇒ 仍走定高买宽；双开 ⇒ 余量 0.3
        quote = curtain_calc.build_quote(
            window_width=6.6, window_height=2.5, mounting="s_hook",
            craft_tier="standard", open_count=2, fabric_width=2.8,
        )
        assert quote["formula_used"] == "fixed_height_pleats"
        assert quote["fabric_meters"] == 13.3

    def test_over_height_verdict_moved_to_the_absolute_threshold(self):
        """🔴 **2026-09-22 改判（issue #5130）**：旧判据「`成品高 + 卷边 > 门幅` ⇒ 超高」**已退役**
        —— 新高 = `净窗高 > oversize_height_threshold`（企业参数）。

        旧断言（2.6 高 / 门幅 2.8 ⇒ 超高）在新判据下**必须为假**：2.6 ≤ 默认阈值 4 ⇒ 不判。
        红证：把门幅式判据加回 ⇒ 本断言红。
        """
        assert _names(curtain_calc.detect_auto_features(
            window_width=1.6, window_height=2.6, cutting_mode=FIXED_HEIGHT,
        )) == []


class TestConfigTakesEffect:
    """判据 3：改 `hem_margin` ⇒ 三处结论随之变。"""

    def test_hem_margin_flips_fixed_height_feasibility(self):
        base = curtain_calc.build_quote(
            window_width=6.6, window_height=2.5, mounting="s_hook",
            craft_tier="standard", fabric_width=2.8,
        )
        # 卷边 0.5 ⇒ 2.5 + 0.5 = 3.0 > 2.8 ⇒ 回落定宽买高（**米数随之变**）
        tight = curtain_calc.build_quote(
            window_width=6.6, window_height=2.5, mounting="s_hook",
            craft_tier="standard", fabric_width=2.8, config={"hem_margin": 0.5},
        )
        # 注入：定高可行性仍用常量 ⇒ tight 与 base 同支 ⇒ 红
        assert base["formula_used"] == "fixed_height_pleats"
        assert tight["formula_used"] == "fixed_width_pleats"
        assert tight["fabric_meters"] != base["fabric_meters"]

    def test_hem_margin_changes_panel_length(self):
        # 定宽买高：每幅长 = 成品高 + 卷边 ⇒ 卷边变大 ⇒ 米数变大（其余不变）
        small = curtain_calc.build_quote(
            window_width=1.6, window_height=3.0, mounting="s_hook",
            craft_tier="standard", fabric_width=2.8, config={"hem_margin": 0.2},
        )
        big = curtain_calc.build_quote(
            window_width=1.6, window_height=3.0, mounting="s_hook",
            craft_tier="standard", fabric_width=2.8, config={"hem_margin": 0.6},
        )
        # 注入：每幅长仍用常量 ⇒ 两者相等 ⇒ 红
        assert big["fabric_meters"] > small["fabric_meters"]

    def test_hem_margin_no_longer_changes_the_over_height_verdict(self):
        """🔴 **改判（issue #5130）**：`hem_margin` 已**离开判定面**。

        旧判据：2.4 + 0.3 = 2.7 ≤ 2.8 ⇒ 不判；卷边 0.5 ⇒ 2.9 > 2.8 ⇒ 判超高。
        新判据：超高只看 `净窗高 > oversize_height_threshold` ⇒ **卷边取什么值都不影响它**
        （4.2 高：任何正卷边都判；3.8 高：任何卷边都不判）。

        红证：把 `window_height + cfg["hem_margin"] > fabric_width` 加回判定面 ⇒ 本断言红。
        ⚠️ 注意这是**改判后的负向断言**，与判据 3 的三条正向断言（几何层仍随卷边变）成对 ——
        不是「把断言删了」：卷边的**几何层**消费点由 `TestConfigTakesEffect` 三条正向钉住。
        """
        for height, expected in ((4.2, ["超高"]), (3.8, [])):
            assert _names(curtain_calc.detect_auto_features(
                window_width=1.6, window_height=height, cutting_mode=FIXED_HEIGHT,
                config={"hem_margin": 0.2},
            )) == expected
            assert _names(curtain_calc.detect_auto_features(
                window_width=1.6, window_height=height, cutting_mode=FIXED_HEIGHT,
                config={"hem_margin": 0.9},
            )) == expected, (
                "改 `hem_margin` 又改变了超高判定 —— 判定面已按 issue #5130 改为"
                "「净窗高 > 企业阈值参数」⇒ 卷边不再参与判定 ⇒ 红"
            )

    def test_hem_margin_changes_roman_panel(self):
        # 罗马帘：(宽 + 包边) × (高 + 卷边) —— 卷边必须走 cfg。
        # ⚠️ 直调 `calculate_fabric_meters`（`build_quote` 的罗马帘不走这条分支 ⇒ 经它测不到该消费点）
        small, _, _ = curtain_calc.calculate_fabric_meters(
            1.5, 2.0, 1.0, 2.8, mounting="roman",
            config=curtain_calc.resolve_craft_calc_config({"hem_margin": 0.2}),
        )
        big, _, _ = curtain_calc.calculate_fabric_meters(
            1.5, 2.0, 1.0, 2.8, mounting="roman",
            config=curtain_calc.resolve_craft_calc_config({"hem_margin": 0.6}),
        )
        # 注入：罗马帘那处仍用常量 ⇒ 两者相等 ⇒ 红
        assert big > small


class TestAllConsumptionPointsUseConfig:
    """判据 4：静态钉住「五处消费点全走 cfg」（防「改了三处、漏两处」）。"""

    def test_module_constant_is_only_used_as_the_default(self):
        src = ENGINE_SRC.read_text(encoding="utf-8")
        # 只看**代码**（去注释）：注释里引用常量名做说明是允许的
        code = re.sub(r"#[^\n]*", "", src)
        # 允许的两处：常量定义行 + 配置字典里那一行（**默认值的唯一落点**）
        allowed = re.compile(r'^\s*(HEM_MARGIN\s*=|"hem_margin":\s*HEM_MARGIN,)')
        uses = [
            line.strip()
            for line in code.split("\n")
            if "HEM_MARGIN" in line and not allowed.match(line)
        ]
        # 注入：把任一处消费点改回 `HEM_MARGIN` ⇒ 本断言红（列出违规行，便于定位）
        assert uses == [], (
            "`HEM_MARGIN` 只允许出现在**常量定义**与**配置字典那一行**（默认值唯一落点）；"
            f"以下位置仍在用它 ⇒ 同一张单两套口径：{uses}"
        )


class TestGuardRails:
    """判据 5：非法值 fail-closed（**不静默回退默认值**）。"""

    # issue #7548：`hem_margin = 0` 已合法（= 上下不留边），负数与非数仍拒
    @pytest.mark.parametrize("bad", [-0.1, "abc"])
    def test_invalid_hem_margin_is_rejected(self, bad):
        with pytest.raises(ValueError):
            curtain_calc.build_quote(
                window_width=6.6, window_height=2.5, mounting="s_hook",
                craft_tier="standard", config={"hem_margin": bad},
            )


class TestOversizeThresholdKeys:
    """判据 7（issue #5130 新增）：两个**企业阈值参数**与 `hem_margin` 同款纪律。

    判据形态与 `TestKeyRegistration` 逐条对应（同一个键集的三条纪律）：
    ① 默认值 == 模块常量（**默认值只有一个落点**）；② 进 `_NON_NEGATIVE_CONFIG_KEYS`（负数 ⇒ 报错；
    issue #7548 起 **0 合法** = 全部按超额）；
    ③ 缺省行回落到引擎默认值（缺行 = 用引擎默认值，不做开租播种）。

    红证：任一处漏登记 ⇒ 对应断言红；把默认值写成第二个字面量 ⇒ 第一条红。
    """

    @pytest.mark.parametrize("key,const", [
        ("oversize_width_threshold", "OVERSIZE_WIDTH_THRESHOLD"),
        ("oversize_height_threshold", "OVERSIZE_HEIGHT_THRESHOLD"),
    ])
    def test_default_equals_the_module_constant(self, key, const):
        assert curtain_calc.DEFAULT_CRAFT_CALC_CONFIG[key] == getattr(curtain_calc, const)

    @pytest.mark.parametrize("key", ["oversize_width_threshold", "oversize_height_threshold"])
    def test_key_is_registered_as_non_negative_scalar(self, key):
        assert key in curtain_calc._NON_NEGATIVE_CONFIG_KEYS

    @pytest.mark.parametrize("key,const", [
        ("oversize_width_threshold", "OVERSIZE_WIDTH_THRESHOLD"),
        ("oversize_height_threshold", "OVERSIZE_HEIGHT_THRESHOLD"),
    ])
    def test_missing_config_row_still_gets_the_default(self, key, const):
        # 缺行 = 用引擎默认值（不在库里播种第二份默认值 —— V80 的既有口径）
        assert curtain_calc.resolve_craft_calc_config(None)[key] == getattr(curtain_calc, const)

    @pytest.mark.parametrize("key", ["oversize_width_threshold", "oversize_height_threshold"])
    # issue #7548：0 已合法（= 全部按超额），负数与非数仍拒
    @pytest.mark.parametrize("bad", [-0.1, "abc"])
    def test_invalid_threshold_is_rejected(self, key, bad):
        with pytest.raises(ValueError):
            curtain_calc.resolve_craft_calc_config({key: bad})


class TestDefaultValueIsThreeCentimetres:
    """判据 8（issue #9861，用户 2026-12-15 裁定「上下卷边的默认值改成0.03」）。

    默认值有**两条**生效路径，这里各钉一条：
    ① 缺行 ⇒ 引擎默认值（`resolve_craft_calc_config(None)`）—— 决定「未配置租户」的算料；
    ② 库里的列默认值 —— 决定「新建配置行」的初值（迁移链尾，判据在
       `tests/unit_ci_workflows/test_craft_calc_default_value_chain.py`，本文件不重复）。

    红证：把 `HEM_MARGIN` 改回 0.3 ⇒ 第一条红；只改列默认值不改引擎 ⇒ 第一条红（反之亦然）。
    """

    #: 用户裁定的新默认值（米）= 3cm（页面上那一条「上下卷边」）
    EXPECTED = 0.03

    def test_engine_default_is_three_centimetres(self):
        assert curtain_calc.HEM_MARGIN == self.EXPECTED
        assert curtain_calc.DEFAULT_CRAFT_CALC_CONFIG["hem_margin"] == self.EXPECTED
        assert curtain_calc.resolve_craft_calc_config(None)["hem_margin"] == self.EXPECTED

    @pytest.mark.parametrize("height,expected", [(2.77, "fixed_height"), (2.78, "fixed_width")])
    def test_default_hem_margin_geometry_boundary(self, height, expected):
        """默认卷边真的进几何：门幅 2.8 ⇒ `2.77 + 0.03 = 2.80`（可行）/ `2.78 + 0.03 = 2.81`（超限）。"""
        meters, formula, _warning = curtain_calc.calculate_fabric_meters(
            window_width=3.0, window_height=height, fullness=2.0, fabric_width=2.8,
        )
        assert formula == expected, (
            f"门幅 2.8 / 窗高 {height} + 默认卷边 {self.EXPECTED} ⇒ 应走 {expected}，实际 {formula}"
            f"（米数 {meters}）—— 默认值没进几何层，或仍按旧默认 0.3 判"
        )

    def test_build_quote_honours_the_configured_hem(self):
        """`build_quote` 的 `_t` 支必须透传租户配置（issue #9861 顺带修）。

        改前：该支调 `calculate_fabric_meters` 时**漏传** `config` ⇒ 卷边按引擎默认算，
        而 `else` 分支直接把 `_t` 当最终米数 ⇒ **商家改过的卷边在这条路径上静默不生效**。
        红证：把那一行 `config=cfg` 删掉 ⇒ 两次调用的米数相同（都会被算成引擎默认）⇒ 本断言红。
        """
        kwargs = dict(window_width=3.0, window_height=3.0, fabric_width=2.8, formula="fullness",
                      fullness=2.0)
        base = curtain_calc.build_quote(**kwargs)
        wide = curtain_calc.build_quote(**kwargs, config={"hem_margin": 0.5})
        assert base["fabric_meters"] == pytest.approx(9.1), (
            f"默认卷边 0.03 ⇒ 3 幅 × 3.03 = 9.09 ⇒ 进位 9.1，实际 {base['fabric_meters']}")
        assert wide["fabric_meters"] == pytest.approx(10.5), (
            f"卷边 0.5 ⇒ 3 幅 × 3.5 = 10.5，实际 {wide['fabric_meters']}"
            " —— 配置没传进 `_t` 支（改前漏传）")
        assert wide["fabric_meters"] > base["fabric_meters"]

    def test_roman_shade_uses_the_new_default_too(self):
        """**罗马帘也是同一个常量**（`M = (W + ROMAN_SIDE) × (H + hem_margin)`）—— 涉钱面必须钉住。

        为什么单列一条：`#9861` 之前那批罗马帘算例都是按**显式** `hem_margin = 0.3` 写的（算例锚），
        若没有本条，**默认卷边下罗马帘的米数/金额**就一个判据都没有（独立盲审 #9873 指出的缺口）。
        2.0 × 2.0 罗马帘：`(2 + 0.2) × (2 + 0.03) = 4.466 ⇒ 展示 4.47 米 / 计费 ¥446.6`（单价 100 元/米；
        罗马帘**不进** 0.1 进位出口，见 `test_curtain_calc.py` 的范围守卫）。

        红证：把 `HEM_MARGIN` 改回 0.3 ⇒ 5.06 米 / ¥506 ⇒ 本条红。
        """
        quote = curtain_calc.build_quote(
            window_width=2.0, window_height=2.0, mounting="roman", fullness=1.0,
            fabric_price=100.0,
        )
        assert quote["formula_used"] == "roman_panel"
        assert quote["fabric_meters"] == pytest.approx(4.47), (
            f"默认卷边 {self.EXPECTED} ⇒ (2 + 0.2) × (2 + {self.EXPECTED}) = 4.466 ⇒ 出口 `round(…, 2)` = 4.47 米，"
            f"实际 {quote['fabric_meters']} —— 罗马帘没跟着默认值走（或仍读旧默认 0.3 的 5.06）")
        # ⚠️ 照实登记一处**已知分叉**（不是本单引入）：罗马帘不进 `ceil_to_step` 出口（#5084 的范围守卫），
        # 展示米数走 `round(…, 2)` = 4.47，而金额吃**未进位**的 4.466 ⇒ 446.6。
        assert quote["fabric_cost"] == pytest.approx(446.6)
