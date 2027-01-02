"""通用算料规则（V280）：目录项 calc_rule 的归一、读面与求值。

从 `curtain_calc.py` 拆出，避免算料主文件继续膨胀（LOC ratchet），同时让
加工项 / 特殊选项共用同一套规则求值。
"""
from __future__ import annotations

import re
from typing import Any, Callable, Dict, List, Optional, Tuple

from loguru import logger

from app.utils.http_client import get_admin_api_client

JOIN_BAND_HEIGHT_M = 0.15
JOIN_BAND_MAX_GAP_M = 0.06
_JOIN_EPS = 1e-9


# ── 特殊选项拼次 / 接缝选项（与 curtain_calc 共用；移动仅为控制主文件行数）──
_MIXED_TIMES_RE = re.compile(r"^拼(\d+)次$")
SPLICE_OPTION_BY_TIMES: Dict[int, str] = {1: "拼1次", 2: "拼2次", 3: "拼3次"}


def mixed_times(option: str) -> Optional[int]:
    """特殊选项名 → 拼次（数字）；不是「拼N次」形态 ⇒ None。"""
    m = _MIXED_TIMES_RE.fullmatch(option or "")
    return int(m.group(1)) if m else None


def splice_option_for(times: Optional[int]) -> Optional[str]:
    """拼次 → 特殊选项名（R5）：`1/2/3` ⇒ `拼1次/拼2次/拼3次`；其余 ⇒ `None`。

    **不发明「拼4次」**：`4` 及以上的选项名在工序库与纸表里都不存在。
    """
    return SPLICE_OPTION_BY_TIMES.get(times) if times is not None else None

def normalize_calc_rules(
    calc_rules: Optional[List[Dict[str, Any]]],
    join_band_requested: bool = False,
) -> Tuple[Optional[Dict[str, Any]], List[Dict[str, Any]], bool]:
    """把目录项上的通用算料规则归一成引擎可消费的形态（V280）。

    Returns:
        (join_band_rule, extra_material_rules, join_band_requested)

    - join_band：{key,label,source_kind,type,params:{strip_height}}；旧布尔入参仍兼容
      （自动补一条默认 15cm 规则）。
    - extra_material：窗前条件 + 按量加料；当前支持 `height >= X` + `basis`（`open_count` 按开 / `fixed_1` 按套）。
    - 未知规则类型 / 参数非法 ⇒ ValueError（fail-closed，不静默忽略）。
    """
    rules = calc_rules or []
    if not isinstance(rules, list):
        raise ValueError("calc_rules 必须是列表")
    join_band: Optional[Dict[str, Any]] = None
    extras: List[Dict[str, Any]] = []
    for raw in rules:
        if not isinstance(raw, dict):
            raise ValueError("calc_rules 的每一项必须是对象（{key,type,params}）")
        rtype = raw.get("type")
        params = raw.get("params") or {}
        if not isinstance(params, dict):
            raise ValueError(f"算料规则「{raw.get('key') or rtype}」的 params 必须是对象")
        if rtype == "join_band":
            strip_height = params.get("strip_height", JOIN_BAND_HEIGHT_M)
            try:
                strip_height = float(strip_height)
            except (TypeError, ValueError):
                raise ValueError("join_band.params.strip_height 必须是数字") from None
            if strip_height <= 0:
                raise ValueError("join_band.params.strip_height 必须大于 0")
            join_band = {
                "key": raw.get("key") or raw.get("label") or "接高布带",
                "label": raw.get("label") or raw.get("key") or "接高布带",
                "source_kind": raw.get("source_kind") or "processing",
                "type": "join_band",
                "strip_height": strip_height,
            }
            join_band_requested = True
        elif rtype == "extra_material":
            condition = params.get("condition") or {}
            if not isinstance(condition, dict):
                raise ValueError("extra_material.params.condition 必须是对象")
            if condition.get("field") != "height" or condition.get("op") != ">=":
                raise ValueError("extra_material 目前只支持「窗高(height) >= 门槛」条件")
            try:
                threshold = float(condition.get("value"))
            except (TypeError, ValueError):
                raise ValueError("extra_material.params.condition.value 必须是数字") from None
            if threshold < 0:
                raise ValueError("extra_material 的窗高门槛不能为负数")
            basis = params.get("basis", "open_count")
            if basis not in ("open_count", "fixed_1"):
                raise ValueError("extra_material 的 basis 只支持 open_count（按开）/ fixed_1（按套）")
            try:
                meters = float(params.get("meters_per_unit"))
            except (TypeError, ValueError):
                raise ValueError("extra_material.params.meters_per_unit 必须是数字") from None
            if meters < 0:
                raise ValueError("extra_material 的每只额外用料不能为负数")
            extras.append({
                "key": raw.get("key") or raw.get("label") or "加料",
                "label": raw.get("label") or raw.get("key") or "加料",
                "source_kind": raw.get("source_kind") or "special",
                "type": "extra_material",
                "threshold": threshold,
                "basis": basis,
                "meters_per_unit": meters,
            })
        else:
            raise ValueError(f"未知算料规则类型「{rtype}」（支持 join_band / extra_material）")
    if join_band_requested and join_band is None:
        join_band = {
            "key": "接高布带", "label": "接高布带", "source_kind": "processing",
            "type": "join_band", "strip_height": JOIN_BAND_HEIGHT_M,
        }
    return join_band, extras, join_band_requested



async def load_addon_calc_rules(
    tenant_id: Optional[int],
    user_id: Optional[str],
    processing_items: Optional[List[str]],
    special_options: Optional[List[str]],
) -> List[Dict[str, Any]]:
    """按选中项从租户目录解析通用算料规则（calc_rules）。

    读不到（服务不可达 / 响应形状不对）⇒ 返回空列表（不阻断算料；调用方按无规则口径估算，
    与历史行为一致）。规则类型/参数校验仍由引擎 normalize_calc_rules 负责。
    """
    items = [str(x) for x in (processing_items or []) if str(x).strip()]
    options = [str(x) for x in (special_options or []) if str(x).strip()]
    if not items and not options:
        return []
    api = get_admin_api_client()
    try:
        response = await api.get(
            "/api/admin/production/order-addons/calc-rules",
            params={
                "processing_items": ",".join(items),
                "special_options": ",".join(options),
            },
            tenant_id=tenant_id,
            user_id=user_id,
        )
    except Exception as e:
        logger.warning(f"[curtain-calc] 读取通用算料规则失败，按无规则估算: {e}")
        return []
    if not isinstance(response, dict) or not response.get("success"):
        logger.warning("[curtain-calc] 读取通用算料规则返回失败，按无规则估算")
        return []
    data = response.get("data") if isinstance(response.get("data"), dict) else {}
    rules = data.get("rules") if isinstance(data.get("rules"), list) else []
    return [r for r in rules if isinstance(r, dict)]


PROCESSING_ITEMS_PARAM_SCHEMA = {
    "type": "array",
    "items": {"type": "string"},
    "description": (
        "下单勾选的**加工项**名称（如 布带 / 花边 / 打孔）；会按租户目录的算料规则"
        "（calc_rule）自动带入额外用料。"
    ),
}

SPECIAL_OPTIONS_PARAM_SCHEMA = {
    "type": "array",
    "items": {"type": "string"},
    "description": (
        "下单勾选的**特殊选项**（部位级，19 项枚举，如 拼1次/加铅块/加花边/抱枕/布绑带）。"
        "按租户目录的算料规则（calc_rule）自动带入额外用料（如绑带按开数加料）；"
        "拼色用料系数由 拼1次/拼2次 决定，其余随报价单展示与订单落库透传"
    ),
}


def addon_calc_properties() -> Dict[str, Any]:
    """CurtainCalcTool 的加工项 / 特殊选项入参 schema（V280）。"""
    return {
        "processing_items": PROCESSING_ITEMS_PARAM_SCHEMA,
        "special_options": SPECIAL_OPTIONS_PARAM_SCHEMA,
    }

def evaluate_addon_calc_extras(
    *,
    meters: float,
    plan_state: Dict[str, Any],
    formula_used: Optional[str],
    cfg: Dict[str, Any],
    join_band_rule: Optional[Dict[str, Any]],
    extra_material_rules: List[Dict[str, Any]],
    open_count: Optional[int],
    window_height: float,
    ceil_to_step_fn: Callable[[float, float], float],
    panels_for_door_fn: Optional[Callable[[float, float], int]] = None,
    join_band_force: bool = False,
) -> Tuple[float, float, List[Dict[str, Any]]]:
    """把规则作用到基础米数上，返回 `(base_meters, final_meters, calc_extras)`。

    `join_band` 的额外米数此前已经并入 `meters`（plan 路径）—— 先还原基础米数 T 再各自列示，
    保证 `fabric_meters = base_meters + Σ calc_extras[].extra_meters` 口径统一、可逐项核对。
    """
    join_extra = float(plan_state.get("join_band_extra_m") or 0.0)
    if plan_state.get("join_band_base_m") is not None:
        base_meters = float(plan_state["join_band_base_m"])
        if formula_used != "roman_panel":
            base_meters = ceil_to_step_fn(base_meters, cfg["meters_rounding_step"])
    else:
        base_meters = meters
    calc_extras: List[Dict[str, Any]] = []
    join_pieces = plan_state.get("join_band_pieces")
    join_feasible = join_pieces is not None
    join_forced = False
    # 商家勾选带 join_band 算料规则的加工项（如「接高布带」）时，同样受既有 `_join_band_ok`
    # 几何规则约束（净窗高 − 门幅 ≤ join_band_max_gap 且成品高 > 门幅）；不满足时输出一条
    # `feasible=false` 的条目供前端显眼提示 + 二次确认；确认后 `join_band_force=True` 才计入。
    if join_band_rule is not None and join_pieces is None and base_meters > 0:
        door = float(plan_state.get("door_width") or 0)
        need_height = float(window_height) + float(cfg.get("hem_margin", 0) or 0)
        max_gap = float(cfg.get("join_band_max_gap", JOIN_BAND_MAX_GAP_M))
        feasible = door > 0 and _join_band_ok(
            window_height, door, need_height, max_gap=max_gap)
        if feasible or (join_band_force and door > 0):
            if panels_for_door_fn is not None:
                join_pieces = panels_for_door_fn(base_meters, door)
            else:
                join_pieces = -(-int(round(base_meters * 1000)) // max(1, int(round(door * 1000))))
            join_extra = round(join_pieces * float(join_band_rule["strip_height"]), 3)
            join_feasible = True
            join_forced = not feasible
            plan_state["join_band_pieces"] = join_pieces
            plan_state["join_band_extra_m"] = join_extra
            plan_state["join_band_base_m"] = base_meters
            plan_state["join_band_strips"] = plan_state.get("join_band_strips") or 1
            plan_state["join_band_reason"] = (
                f"已选加工项「{join_band_rule['label']}」参与额外算料："
                f"{join_pieces} 片 × 每片 {float(join_band_rule['strip_height'])} 米 = {join_extra} 米"
                + ("（不满足几何条件，已由商家二次确认仍计入）" if join_forced else ""))
            plan = plan_state.get("plan")
            if isinstance(plan, dict):
                plan.update({
                    "join_band_pieces": join_pieces,
                    "join_band_extra_m": join_extra,
                    "join_band_base_m": base_meters,
                    "join_band_strips": plan_state["join_band_strips"],
                    "join_band_reason": plan_state["join_band_reason"],
                })
        else:
            net_gap = round(float(window_height) - door, 3)
            height_gap = round(need_height - door, 3)
            calc_extras.append({
                "key": join_band_rule["key"],
                "label": join_band_rule["label"],
                "source_kind": join_band_rule["source_kind"],
                "type": "join_band",
                "base_meters": round(base_meters, 3),
                "pieces": 0,
                "extra_meters": 0,
                "affects_plan": False,
                "door_width": plan_state.get("door_width"),
                "feasible": False,
                "forced": False,
                "reason": (
                    f"不满足接高布带条件：净窗高 {window_height} − 门幅 {door} = {net_gap} 米"
                    f"（须 ≤ {max_gap} 米，且成品高 {round(need_height, 3)} 米 > 门幅 {door} 米，"
                    f"当前缺口 {height_gap} 米）⇒ 未计入额外用料"),
            })
    if join_band_rule is not None and join_pieces is not None:
        calc_extras.append({
            "key": join_band_rule["key"],
            "label": join_band_rule["label"],
            "source_kind": join_band_rule["source_kind"],
            "type": "join_band",
            "base_meters": round(base_meters, 3),
            "pieces": join_pieces,
            "extra_meters": round(join_extra, 3),
            "affects_plan": True,
            "door_width": plan_state.get("door_width"),
            "feasible": join_feasible,
            "forced": join_forced,
            "reason": plan_state.get("join_band_reason"),
        })
    extra_total = join_extra
    for rule in extra_material_rules:
        pieces = 1 if rule.get("basis") == "fixed_1" else max(1, int(open_count or 1))
        hit = float(window_height) >= float(rule["threshold"]) - _JOIN_EPS
        extra = round(pieces * rule["meters_per_unit"], 3) if hit else 0.0
        extra_total += extra
        calc_extras.append({
            "key": rule["key"],
            "label": rule["label"],
            "source_kind": rule["source_kind"],
            "type": "extra_material",
            "base_meters": round(base_meters, 3),
            "pieces": pieces,
            "extra_meters": extra,
            "mode": "加料" if extra > 0 else "余料",
            "threshold": rule["threshold"],
            "basis": rule.get("basis", "open_count"),
            "auto_extra_meters": extra,
        })
    if calc_extras:
        final_meters = base_meters + extra_total
        if formula_used != "roman_panel":
            final_meters = ceil_to_step_fn(final_meters, cfg["meters_rounding_step"])
    else:
        final_meters = base_meters
    return base_meters, final_meters, calc_extras


def _manual_join_height_ok(value: float) -> bool:
    """**人工**接高是否合法 —— 用户自定义拼接高度，**没有固定上限**（只要 > 0）。"""
    return value > _JOIN_EPS


def _join_band_ok(
    window_height: float, door_width: float, need_height: float,
    effective_door_width: Optional[float] = None,
    max_gap: float = JOIN_BAND_MAX_GAP_M,
) -> bool:
    """「接高布带」是否成立（唯一判定点）。

    两条同时成立（用户 2026-12-24 口径）：
    ① 净窗高 − 门幅 ≤ 6cm（阈值比**净窗高**，不看卷边）—— 此阈值下 1 条 15cm 布带就能补齐高度缺口，
       不再另设第二条「高度缺口 ≤ 15cm」的判据（用户明确：那两句是重复的）；
    ② 几何上单幅装不下（`need_height > 门幅`，否则本来就是普通定高买宽）。
    """
    net_gap = float(window_height) - float(door_width)
    height_gap = float(need_height) - float(effective_door_width or door_width)
    return (
        net_gap <= max_gap + _JOIN_EPS
        and height_gap > _JOIN_EPS
    )


