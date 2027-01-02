# case_ids: OR-087, OR-089
from app.tools.addon_calc_rules import (
    addon_calc_properties,
    evaluate_addon_calc_extras,
    normalize_calc_rules,
)


def test_normalize_and_schema():
    join_band, extras, requested = normalize_calc_rules([
        {"key": "接高布带", "type": "join_band", "params": {"strip_height": 0.2}},
        {"key": "加花边", "type": "extra_material", "params": {
            "condition": {"field": "height", "op": ">=", "value": 2.4},
            "basis": "open_count", "meters_per_unit": 0.2}},
    ])
    assert requested is True
    assert join_band["strip_height"] == 0.2
    assert extras[0]["key"] == "加花边"
    props = addon_calc_properties()
    assert "processing_items" in props and "special_options" in props


def test_normalize_and_evaluate_per_set_basis():
    _, extras, _ = normalize_calc_rules([
        {"key": "绑带", "type": "extra_material", "params": {
            "condition": {"field": "height", "op": ">=", "value": 2.4},
            "basis": "fixed_1", "meters_per_unit": 0.2}},
    ])
    assert extras[0]["basis"] == "fixed_1"
    base, final, calc_extras = evaluate_addon_calc_extras(
        meters=6.0, plan_state={}, formula_used="simple", cfg={"meters_rounding_step": 0.25},
        join_band_rule=None, extra_material_rules=extras,
        open_count=3, window_height=2.5, ceil_to_step_fn=lambda v, s: round(v / s) * s)
    assert base == 6.0 and final == 6.25
    assert calc_extras[0]["pieces"] == 1
    assert calc_extras[0]["extra_meters"] == 0.2


def test_evaluate_extras_and_threshold():
    base, final, extras = evaluate_addon_calc_extras(
        meters=6.0, plan_state={}, formula_used="simple", cfg={"meters_rounding_step": 0.25},
        join_band_rule=None,
        extra_material_rules=[{"key": "加花边", "label": "加花边", "source_kind": "special",
                               "threshold": 2.4, "meters_per_unit": 0.2}],
        open_count=2, window_height=2.5, ceil_to_step_fn=lambda v, s: round(v / s) * s)
    assert base == 6.0 and final == 6.5
    assert extras[0]["extra_meters"] == 0.4


def test_evaluate_join_band_without_plan_geometry_obeys_six_cm_rule():
    """没有几何推导结果时，join_band 仍按 `_join_band_ok` 判定：满足才计，不满足不计。"""
    rule = {"key": "接高布带", "label": "接高布带", "source_kind": "processing",
            "type": "join_band", "strip_height": 0.15}
    cfg = {"meters_rounding_step": 0.01, "hem_margin": 0.03, "join_band_max_gap": 0.06}
    base, final, extras = evaluate_addon_calc_extras(
        meters=5.8, plan_state={"door_width": 2.8}, formula_used="fixed_height",
        cfg=cfg, join_band_rule=rule, extra_material_rules=[], open_count=2,
        window_height=2.85, ceil_to_step_fn=lambda v, s: round(v / s) * s)
    assert base == 5.8 and final == 6.25
    assert extras[0]["type"] == "join_band"
    assert extras[0]["pieces"] == 3
    assert extras[0]["extra_meters"] == 0.45

    base2, final2, extras2 = evaluate_addon_calc_extras(
        meters=5.8, plan_state={"door_width": 2.8}, formula_used="fixed_height",
        cfg=cfg, join_band_rule=rule, extra_material_rules=[], open_count=2,
        window_height=2.6, ceil_to_step_fn=lambda v, s: round(v / s) * s)
    assert base2 == 5.8 and final2 == 5.8
    assert len(extras2) == 1
    assert extras2[0]["feasible"] is False and extras2[0]["extra_meters"] == 0

    base3, final3, extras3 = evaluate_addon_calc_extras(
        meters=5.8, plan_state={"door_width": 2.8}, formula_used="fixed_height",
        cfg=cfg, join_band_rule=rule, extra_material_rules=[], open_count=2,
        window_height=2.6, ceil_to_step_fn=lambda v, s: round(v / s) * s,
        join_band_force=True)
    assert base3 == 5.8 and final3 == 6.25
    assert extras3[0]["forced"] is True
    assert extras3[0]["pieces"] == 3 and extras3[0]["extra_meters"] == 0.45
