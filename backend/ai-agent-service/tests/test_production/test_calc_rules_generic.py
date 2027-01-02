# case_ids: OR-087, OR-089
"""通用算料规则（V280）：calc_rules → calc_extras，接高布带 / 按量加料由目录规则驱动。"""
import pytest

from app.tools import curtain_calc


def _join_band_rule(strip_height: float = 0.15):
    return {
        "key": "接高布带",
        "label": "接高布带",
        "source_kind": "processing",
        "type": "join_band",
        "params": {"strip_height": strip_height},
    }


def _extra_rule(threshold: float = 2.4, per_piece: float = 0.2, label: str = "新式绑带"):
    return {
        "key": label,
        "label": label,
        "source_kind": "special",
        "type": "extra_material",
        "params": {
            "condition": {"field": "height", "op": ">=", "value": threshold},
            "basis": "open_count",
            "meters_per_unit": per_piece,
        },
    }


def _quote(**kwargs):
    params = dict(
        window_width=6.6,
        window_height=2.5,
        mounting="s_hook",
        open_count=2,
        craft_tier="standard",
        fabric_width=3.2,
        config={"hem_margin": 0.3},
        derive_plan_config=True,
    )
    params.update(kwargs)
    return curtain_calc.build_quote(**params)


def test_join_band_rule_matches_legacy_flag():
    legacy = _quote(window_height=2.95, join_band_requested=True)
    generic = _quote(window_height=2.95, calc_rules=[_join_band_rule()])
    assert generic["fabric_meters"] == legacy["fabric_meters"] == 14.1
    assert generic["processing_meters"] == legacy["processing_meters"] == 13.3
    joined = [e for e in generic["calc_extras"] if e["type"] == "join_band"]
    assert len(joined) == 1
    assert joined[0]["extra_meters"] == pytest.approx(0.75)
    assert joined[0]["pieces"] == 5
    assert joined[0]["affects_plan"] is True


def test_selected_join_band_item_still_obeys_geometry_rule():
    """手动勾选接高布带同样受 `_join_band_ok` 约束：单幅装得下时不加额外用料（issue #10896）。

    2026-12-30 用户裁定：手动勾选也仍然受「窗高 − 门幅 ≤ 6cm 且成品高 > 门幅」规则约束。
    窗宽 2.8 / 窗高 2.6 / 门幅 2.8（定高买宽、韩褶 22 折）⇒ 成品高 ≤ 门幅 ⇒ 不计接高布带。
    """
    quote = curtain_calc.build_quote(
        window_width=2.8,
        window_height=2.6,
        mounting="s_hook",
        open_count=2,
        craft="韩褶",
        formula="pleat",
        pleat_count=22,
        fabric_width=2.8,
        cutting_mode="定高买宽",
        derive_plan_config=True,
        calc_rules=[_join_band_rule()],
        config={"hem_margin": 0.03},
    )
    assert quote["base_meters"] == pytest.approx(5.8)
    assert quote["fabric_meters"] == pytest.approx(5.8)
    assert quote["join_band_pieces"] is None
    joined = [e for e in quote["calc_extras"] if e["type"] == "join_band"]
    assert len(joined) == 1
    assert joined[0]["feasible"] is False
    assert joined[0]["pieces"] == 0
    assert joined[0]["extra_meters"] == 0
    assert "不满足接高布带条件" in joined[0]["reason"]


def test_join_band_forced_after_confirmation_adds_extra_material():
    """不满足几何条件但商家二次确认（join_band_force=true）⇒ 按门幅计片并计入额外用料。"""
    quote = curtain_calc.build_quote(
        window_width=2.8,
        window_height=2.6,
        mounting="s_hook",
        open_count=2,
        craft="韩褶",
        formula="pleat",
        pleat_count=22,
        fabric_width=2.8,
        cutting_mode="定高买宽",
        derive_plan_config=True,
        calc_rules=[_join_band_rule()],
        join_band_force=True,
        config={"hem_margin": 0.03},
    )
    assert quote["base_meters"] == pytest.approx(5.8)
    assert quote["processing_meters"] == pytest.approx(5.8)
    assert quote["fabric_meters"] == pytest.approx(6.3)
    assert quote["join_band_pieces"] == 3
    assert quote["join_band_extra_m"] == pytest.approx(0.45)
    joined = [e for e in quote["calc_extras"] if e["type"] == "join_band"]
    assert len(joined) == 1
    assert joined[0]["feasible"] is True
    assert joined[0]["forced"] is True
    assert joined[0]["pieces"] == 3
    assert joined[0]["extra_meters"] == pytest.approx(0.45)


def test_selected_join_band_within_six_cm_adds_extra_material():
    """几何规则成立（窗高 2.85 / 门幅 2.8，净缺口 5cm ≤ 6cm 且单幅装不下）时计入额外用料。"""
    quote = curtain_calc.build_quote(
        window_width=2.8,
        window_height=2.85,
        mounting="s_hook",
        open_count=2,
        craft="韩褶",
        formula="pleat",
        pleat_count=22,
        fabric_width=2.8,
        cutting_mode="定高买宽",
        derive_plan_config=True,
        calc_rules=[_join_band_rule()],
        config={"hem_margin": 0.03},
    )
    assert quote["base_meters"] == pytest.approx(5.8)
    assert quote["join_band_pieces"] == 3
    assert quote["join_band_extra_m"] == pytest.approx(0.45)
    joined = [e for e in quote["calc_extras"] if e["type"] == "join_band"]
    assert len(joined) == 1
    assert joined[0]["pieces"] == 3
    assert joined[0]["extra_meters"] == pytest.approx(0.45)


def test_unselected_join_band_item_adds_no_extra_material():
    quote = curtain_calc.build_quote(
        window_width=2.8,
        window_height=2.6,
        mounting="s_hook",
        open_count=2,
        craft="韩褶",
        formula="pleat",
        pleat_count=22,
        fabric_width=2.8,
        cutting_mode="定高买宽",
        derive_plan_config=True,
        config={"hem_margin": 0.03},
    )
    assert quote["fabric_meters"] == pytest.approx(5.8)
    assert not [e for e in quote["calc_extras"] if e["type"] == "join_band"]


def test_join_band_strip_height_comes_from_rule_params():
    quote = _quote(window_height=2.95, calc_rules=[_join_band_rule(strip_height=0.2)])
    assert quote["fabric_meters"] == 14.3
    assert quote["calc_extras"][0]["extra_meters"] == pytest.approx(1.0)


def test_extra_material_rule_adds_meters_and_reports_mode():
    quote = _quote(calc_rules=[_extra_rule()])
    assert quote["processing_meters"] == pytest.approx(13.3)  # 主加工费 = 基础米数
    assert quote["fabric_meters"] == pytest.approx(13.7)      # 13.3 + 2 开 × 0.2
    extra = [e for e in quote["calc_extras"] if e["type"] == "extra_material"][0]
    assert extra["label"] == "新式绑带"
    assert extra["pieces"] == 2
    assert extra["extra_meters"] == pytest.approx(0.4)
    assert extra["mode"] == "加料"


def test_extra_material_below_height_threshold_is_zero():
    quote = curtain_calc.build_quote(
        window_width=6.6,
        window_height=2.3,
        mounting="s_hook",
        open_count=2,
        craft_tier="standard",
        fabric_width=3.2,
        config={"hem_margin": 0.3},
        calc_rules=[_extra_rule(threshold=2.4)],
    )
    extra = [e for e in quote["calc_extras"] if e["type"] == "extra_material"][0]
    assert extra["extra_meters"] == 0
    assert extra["mode"] == "余料"


def test_multiple_extra_material_rules_stack():
    quote = _quote(calc_rules=[_extra_rule(label="A"), _extra_rule(per_piece=0.3, label="B")])
    assert quote["fabric_meters"] == pytest.approx(14.3)  # 13.3 + 0.4 + 0.6
    assert {e["label"] for e in quote["calc_extras"]} == {"A", "B"}


def test_unknown_rule_type_fails_closed():
    with pytest.raises(ValueError):
        _quote(calc_rules=[{"key": "x", "type": "no_such_rule", "params": {}}])
    with pytest.raises(ValueError):
        _quote(calc_rules=[{"key": "x", "type": "extra_material", "params": {"condition": {"field": "width", "op": ">=", "value": 1}}}])


class _FakeAdminApi:
    def __init__(self):
        self.calls = []

    async def get(self, path, params=None, tenant_id=None, user_id=None, headers=None):
        self.calls.append((path, params))
        if "craft-calc-config" in path:
            return {
                "success": True,
                "data": {"source": "default", "config": dict(curtain_calc.DEFAULT_CRAFT_CALC_CONFIG)},
            }
        if "order-addons/calc-rules" in path:
            return {
                "success": True,
                "data": {"rules": [{
                    "key": "新式绑带", "label": "新式绑带", "source_kind": "special",
                    "type": "extra_material",
                    "params": {
                        "condition": {"field": "height", "op": ">=", "value": 2.4},
                        "basis": "open_count", "meters_per_unit": 0.2,
                    },
                }]},
            }
        return {"success": True, "data": {}}


async def test_tool_loads_catalog_rules_and_applies_them(monkeypatch):
    from app.tools.base import ToolContext

    api = _FakeAdminApi()
    import app.tools.addon_calc_rules as addon_calc_rules

    monkeypatch.setattr(addon_calc_rules, "get_admin_api_client", lambda: api)
    result = await curtain_calc.CurtainCalcTool().execute(
        ToolContext(tenant_id=1, user_id="u1", role="admin", permissions=["*"]),
        window_width=6.6,
        window_height=2.5,
        mounting="s_hook",
        craft_tier="standard",
        fabric_price=30.0,
        open_count=2,
        special_options=["新式绑带"],
    )
    assert result.success is True, result.message
    assert result.data["base_meters"] == pytest.approx(13.3)
    assert result.data["fabric_meters"] == pytest.approx(13.7)
    assert any("order-addons/calc-rules" in path for path, _ in api.calls)
