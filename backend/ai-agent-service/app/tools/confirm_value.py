"""确认卡 `confirmValue` 的**单一派生平**（issue #4054；源头是「关联 #4043」的 S1 条）。

为什么要单独立模块：这个值有**两个消费方**，此前**各写一份**派生逻辑 ——

  · `app/tools/interact.py` 的 confirm 分支 —— 顾客**看到**的那张卡、点击后原样回传的原文；
  · 门禁侧（`app/api/chat.py` 的补卡、`execution/finalize_turn.py` 的 8.3b 补卡、
    `base_skill._is_card_confirm_value` 的比对基准值）——
    判据是「用户消息**精确等于**最近一次确认卡的 `confirmValue`」。

任一侧改一行（前缀 / 分隔符 / 排序口径），门禁与卡值就漂移 ⇒ **顾客明明点了卡仍判「未确认」**
⇒ 确认死循环、写操作落不了库；而两侧各自自洽 ⇒ **没有任何测试会红**。

故：派生逻辑**只此一处**；`app/graph/skills/base_skill.py` 原样再导出同名符号
（既有 import 路径零改动）。算法**逐字搬迁**、未改口径 —— 逐字节等价证据见
`tests/test_tools_confirm_value.py`。

依赖方向：本模块顶层只依赖标准库 `json` + `loguru`（与 `app/tools/*` 同款日志），
`app.tools.*` / `app.graph.skills.*` 单向依赖它，不制造跨层反向 import。

merge 后新增（F19/F22 侧，issue #4037）：`confirm_card_fields` 末尾追加订单**金额字段**，
口径单点 = `order_create.order_facts_of`。该依赖是**同层**（`app.tools` → `app.tools`）、
**函数级**（调用期才 import，不参与模块导入）+ 失败非致命，故不改变上面的依赖方向，
也不触碰 `test_tools_layer_does_not_import_skill_layer`（只禁 `app.graph.*`）。
"""

import json
from decimal import Decimal, InvalidOperation

from loguru import logger

# 控制键：动作指令 / 路由元数据，不是"要执行的内容"，不进卡片回显。
_CONFIRM_CARD_CONTROL_KEYS = frozenset({
    "action", "operation", "op", "target_tool", "target_action",
    "params", "component", "title",
})

# B 端写参数 → 卡片字段的可读 label（未登记键回退原键名）
_CONFIRM_FIELD_LABELS = {
    "product_id": "商品ID",
    "item_id": "加工项ID",
    "category_id": "分类ID",
    "name": "名称",
    "price": "价格",
    "status": "状态",
    "description": "描述",
    "unit": "单位",
    "sku_code": "货号",
    "stock_quantity": "库存",
    # 改价预览（issue #5303 / A 档可逆写补回）：`before_price` 是**改前价声明**，
    # 卡片上必须与人话标签成对出现 —— 否则商家看到的只是一个孤零零的"价格"，
    # 「改前 → 改后」的"改前"整个缺失（= 没有预览就让人确认改钱）。
    "before_price": "改前价",
    # 批量上下架预览（issue #5314；**历史兼容**：B 端已按 2026-10-16 裁定移除 product_status）：
    # 与 `before_price` **同一形态的镜像** ——
    # 批量 `product_status` 的预览必须成对呈现「改前状态 → 改后状态」，
    # 而 `old_value` 同时是撤销（revert）的唯一依据 ⇒ 卡片上不能只出现改后状态。
    "before_status": "改前状态",
    # 批量库存调整预览（issue #5950）：与 `before_price` / `before_status` **同一形态的镜像**
    # —— 批量的「改前库存 → 改后库存」必须成对呈现，`oldValue` 同时是撤销的唯一依据。
    "before_stock": "改前库存",
    # 改后库存（issue #5950）：与 `before_stock` 成对。`stock` 这个键在**单条建品**
    # （`product_manage(stock_quantity=…)`）里也有 —— 那里用的是另一个键名
    # （`stock_quantity`），故给 `stock` 挂中文标签不会改动既有工具的卡片。
    "stock": "库存",
}

#: 算料配置的中文字段名（issue #7514）：工具参数形态 = `changes`（键 → 新值）/
#: `before`（键 → 改前值）两个扁平映射，确认卡必须**逐项**呈现「改前 → 改后」，
#: 且**不得**把内部键名摆给商家（§31 P3）。键集与 admin-api `CraftCalcConfig.toConfigMap()`
#: 逐字同名，跨源漂移由 `tests/unit_ci_workflows/test_craft_calc_config_contract.py` 对账。
CRAFT_CALC_CONFIG_FIELD_LABELS = {
    "per_fold_single": "单色每折吃布",
    "per_fold_mixed_times": "拼色配布长度",
    "margin_single": "单开余量",
    "margin_mixed_single": "拼色单开余量",
    "margin_mixed_multi": "拼色多开余量",
    "margin_multi": "多开余量",
    "min_fullness": "褶倍下限",
    "tiers": "工艺档位",
    "default_formula": "兜底用料公式",
    "hem_margin": "上下卷边合计",
    "meters_rounding_step": "进位步长",
    "oversize_width_threshold": "超宽阈值",
    "oversize_height_threshold": "超高阈值",
}

_CONFIRM_FIELD_LABELS.update(CRAFT_CALC_CONFIG_FIELD_LABELS)
#: 成对口径（与 `before_price` / `before_status` / `before_stock` 同款）：改前值必须与改后值
#: **成对**出现在卡上 —— 否则商家看到的是一个孤零零的「单开余量 = 0.25」，没有「改前」。
_CONFIRM_FIELD_LABELS.update({
    f"before_{_key}": f"改前{_label}"
    for _key, _label in CRAFT_CALC_CONFIG_FIELD_LABELS.items()
})

#: 改价预览里 `price` 的语义是**改后价**。仅在 `before_price` 在场时生效
#: （其余工具如 `product_manage` 的 `price` 仍是「价格」—— 口径只对改价这一对收窄）。
_PRICE_AFTER_LABEL = "改后价"

#: 同款镜像（issue #5314 的批量上下架；**历史兼容**，B 端已不再写 status）：`status` 在 `before_status` 在场时读作**改后状态**。
#: 判据必须在**本模块**（字段投影的单一源）里，否则批量预览就会另立第二份投影。
_STATUS_AFTER_LABEL = "改后状态"

#: 算料配置变更的**成对预览**入口（issue #7514）：工具参数 = `changes`（键 → 新值）+
#: `before`（键 → 改前值），两者都是扁平映射 ⇒ 卡面按上面那份标签表展开成
#: 「改前单开余量 / 改后单开余量」两行。其它工具的参数里没有这两个键 ⇒ 零影响。
CONFIG_CHANGES_KEY = "changes"
CONFIG_BEFORE_KEY = "before"


def config_key_label(key) -> str:
    """算料配置键 → 商家人话名（未登记的回退原键名 —— 调用方**不得**把内部键名展示给商家）。"""
    return CRAFT_CALC_CONFIG_FIELD_LABELS.get(str(key or ""), str(key or ""))


def _render_card_value(value) -> str:
    """卡片字段值 → 文本（结构化值按 JSON 回显，其余原样字符串化）。"""
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False, default=str)
    return str(value)


def _config_change_fields(a: dict) -> list:
    """`changes` × `before` → 逐键「改前 → 改后」（issue #7514 的卡面投影，P3：不摆内部键名）。

    只在两个键**都是**非空映射时生效；某个键缺 `before` 时退化成只展示「改后」
    （缺改前值的拦截不在这里，而在工具侧：`before_required` + 服务端逐键核对）。
    """
    changes = a.get(CONFIG_CHANGES_KEY)
    before = a.get(CONFIG_BEFORE_KEY)
    if not isinstance(changes, dict) or not isinstance(before, dict) or not changes:
        return []
    fields = []
    for key, new_value in changes.items():
        label = config_key_label(key)
        if key in before:
            fields.append({"label": f"改前{label}", "value": _render_card_value(before[key])})
        fields.append({"label": f"改后{label}", "value": _render_card_value(new_value)})
    return fields


def price_preview_missing(args: dict) -> str:
    """改价写调用的**预览前置**判据（单一源，issue #5303）：合规返回 ""，否则返回缺失原因。

    `price`（改后价）在场而 `before_price`（改前价）缺席 ⇒ 确认卡只能呈现"改后"，
    "改前 → 改后"从未被展示过 ⇒ 写工具 fail-closed（禁止无预览直接写）。

    两个消费方共用本函数，避免"两侧各写一份口径"漂移：
      · 写工具 `product_update` / `sku_update` 的执行前校验；
      · 门禁话术 `base_skill._confirm_card_fields_hint`（告诉模型下一步该补什么）。
    """
    a = args or {}
    if a.get("price") is None:
        return ""
    if a.get("before_price") is None:
        return "本次改价没有带 before_price（改前价）"
    return ""


def confirm_card_fields(args: dict) -> list:
    """从**写调用参数**整理出确认卡字段（只回显、不新增事实）。

    单一源：既供门禁话术的"字段骨架"提示，也供代码兜底**真正发卡**（issue #3445）。

    通用兜底（issue #3882）：订单字段提取为空时（B 端写参数如
    `product_manage.action=toggle_status` / `processing_item_manage.action=delete_item`
    没有 items/customer_* 键），把 args 中**除控制键之外**的键值对转成字段 ——
    否则 B 端被拦写操作产空字段 ⇒ `build_confirm_interact_xml` 返回 ""，卡发不出去。
    """
    a = args or {}
    fields = []
    items = a.get("items") or []
    if isinstance(items, list) and items:
        names = [str((it or {}).get("product_name") or (it or {}).get("name") or "")
                 for it in items if isinstance(it, dict)]
        names = [n for n in names if n]
        if names:
            fields.append({"label": "商品", "value": "、".join(names[:3])})
        qtys = [str((it or {}).get("quantity")) for it in items
                if isinstance(it, dict) and (it or {}).get("quantity") is not None]
        if qtys:
            fields.append({"label": "数量", "value": "、".join(qtys[:3])})
    for key, label in (("customer_name", "收货人"), ("customer_phone", "手机号"),
                       ("customer_address", "地址")):
        if a.get(key):
            fields.append({"label": label, "value": str(a.get(key))})
    # 金额字段（issue #4037 / F22）**追加在末尾**：改前投影只有 商品/数量，卡上写多少钱
    # 全凭模型自由发挥 ⇒ "卡上的钱"没有机器可读的那一份，¥498 的卡配 ¥133.80 的落库
    # 无人发现。口径单点 = `order_create.order_facts_of`。
    # ⚠️ 只在**金额算得出来**时追加（每行都有数量与单价），否则会渲染出顾客可见的
    # 「小计 0 / 合计 0」假金额（R5：禁止新增静默失效形态）。
    try:
        from app.tools.order_create import order_facts_of
        _facts = json.loads(order_facts_of(a) or "{}")
        _fitems = _facts.get("items") or []
        if _fitems and all(isinstance(it.get("qty"), (int, float))
                           and isinstance(it.get("price"), (int, float)) for it in _fitems):
            for label, key in (("单价", "price"), ("小计", "subtotal")):
                vals = [f"{it[key]:g}" for it in _fitems]
                fields.append({"label": label, "value": "、".join(vals[:3])})
            fields.append({"label": "合计", "value": f"{_facts['total']:g}"})
    except Exception as e:
        logger.debug(f"[confirm-card] 金额字段渲染跳过（非致命）: {e}")
    # 算料配置成对预览（issue #7514）：必须在**通用兜底之前**展开 —— 通用兜底会把
    # `changes` / `before` 两个 dict 各自以 JSON 回显（内部键名直接上屏，§31 P3 违规）。
    if not fields:
        fields.extend(_config_change_fields(a))
    if not fields:
        # 控制键是动作指令/路由元数据，不是"要执行的内容"，不进卡片回显
        # （issue #3882：action/operation/op/target_tool/target_action/params/
        #   component/title 等）；label 优先给可读中文（_CONFIRM_FIELD_LABELS），
        # 未登记键回退原键名。改价（issue #5303）：`before_price` 在场 ⇒ `price`
        # 渲染成「改后价」，与「改前价」成对（单点口径，见 `_PRICE_AFTER_LABEL`）。
        _after_label = (_PRICE_AFTER_LABEL if a.get("before_price") is not None else None)
        _status_after_label = (_STATUS_AFTER_LABEL if a.get("before_status") is not None else None)
        for key, value in a.items():
            if key in _CONFIRM_CARD_CONTROL_KEYS or value is None:
                continue
            if isinstance(value, (dict, list)):
                rendered = _render_card_value(value)
            else:
                rendered = str(value)
            label = _CONFIRM_FIELD_LABELS.get(key, key)
            if key == "price" and _after_label:
                label = _after_label
            if key == "status" and _status_after_label:
                label = _status_after_label
            fields.append({"label": label, "value": rendered})
    return fields


def confirm_value_for_fields(fields: list) -> str:
    """由字段**确定性**派生 confirmValue（issue #3406：字段顺序不影响取值）。

    **全仓唯一**的派生实现（issue #4054）：门禁比对的就是这个值，`interact` 工具下发的
    卡值也由它产出 —— 口径只此一处，不存在"两侧必须一致"这种要靠人记的约定。
    """
    facts = []
    for f in (fields or []):
        if isinstance(f, dict):
            facts.append(f"{f.get('label') or ''}={f.get('value') or ''}")
        else:
            facts.append(str(f))
    return ("确认：" + "；".join(sorted(facts))) if facts else ""


# ══════════ 「被确认的值」的按值核对（issue #5414）══════════
# 病根：确认记录此前只记**工具名**（`confirmed_write_tool`）⇒ 门禁证明的是"确认过某个工具"，
# 不是"看过哪个价"：商家点了价 A 的卡，写失败（记录未清），下一轮模型改价 B 照样被放行。
# 口径**不另立**：跨语言的唯一实现是 Java 侧 `AgentWriteValues.sameValue`（#5317 建），
# 本模块是它在 Python 侧的同语义投影；两侧各自的测试跑**同一份语料**
# `backend/admin-api/src/test/resources/agent-write-values-corpus.json` 钉住一致性。

#: 涉钱面**值事实**的字段集：与 `base_skill._card_only_confirmation` 的入面口径同源 ——
#: 声明 `before_price` 的改价工具取价对（`before_price` + `price`）；声明
#: `card_only_actions` 的批量动作取 `batch_id`（钱在批次行里，参数里只有批号）。
CARD_ONLY_VALUE_FIELDS = ("price", "before_price", "batch_id")

#: **按值**比对（数字不比字符串写法）的字段词。工具参数用 `price` / `before_price`，
#: 线上字段用 `basePrice`（Java `FIELD_BASE_PRICE`）—— 词不同、语义必须同一。
#: `stock` / `before_stock`（issue #5950，批量库存调整）同属**十进制数量列**
#: （`NUMERIC(12,1)`）⇒ 与价对同一套按值比对（`10.0` == `10.00`）。
NUMERIC_FIELD_WORDS = frozenset({"price", "before_price", "basePrice", "stock", "before_stock"})

#: 兼容别名（旧名 = 价格面的历史叫法；**不得**再新增第二份口径）。
PRICE_FIELD_WORDS = NUMERIC_FIELD_WORDS


def same_value(field, given, current) -> bool:
    """两侧是否**同一个值** —— 语义与 Java `AgentWriteValues.sameValue` 逐条对齐。

    #: · 价格字段（`NUMERIC_FIELD_WORDS`）：按**值**比对（`10.0` 与 `10.00` 是同一个价/同一个库存）；
        非法数字 / 带空白 / 非有限数 ⇒ `False`（Java `BigDecimal` 同样直接抛 ⇒ 口径一致）；
      · 非价格字段：字面比对，**只 trim 左侧**（与 Java `given.trim().equals(current)` 一致）；
      · 任一侧缺失 ⇒ `False` —— **fail-closed**：绝不为"没法比对"放行。
    """
    if given is None or current is None:
        return False
    if field in NUMERIC_FIELD_WORDS:
        try:
            raw_left, raw_right = str(given), str(current)
            if any((ch.isspace() or ch == "_") for ch in raw_left + raw_right):
                # Java `BigDecimal(String)` 对空白/下划线**直接抛**；而 Python `Decimal`
                # 会**静默**吃掉它们（`Decimal(" 168") == Decimal("168")`）⇒ 不显式挡掉就是
                # 跨语言口径漂移（本单实测到的第一处，由共享语料当场抓到）。
                return False
            left, right = Decimal(raw_left), Decimal(raw_right)
        except (InvalidOperation, ValueError, TypeError):
            return False
        if not (left.is_finite() and right.is_finite()):
            return False
        return left == right
    return str(given).strip() == str(current)


def write_value_facts(args: dict) -> dict:
    """写调用参数 → 「本次要执行的值」清单（只取 `CARD_ONLY_VALUE_FIELDS` 里在场的字段）。

    缺字段**不进清单**（不是"记一个空值"）：是否构成不符由 `values_match` 判 ——
    判定权只在一处，避免"两个函数各有一套缺失语义"。
    """
    a = args or {}
    return {f: a[f] for f in CARD_ONLY_VALUE_FIELDS if a.get(f) is not None}


def values_match(prior: dict, now: dict) -> bool:
    """「被确认的值」×「本次调用的值」**逐值核对**（issue #5414，放行侧唯一判据）。

    只核**本次调用带的值**：
      · 本次带的值在记录里缺失或不等 ⇒ `False`（只记了工具名的旧形态记录 ⇒ 涉钱面调用
        一律要求新卡 = fail-closed，不把"没法比对"当"对得上"）；
      · 本次值面上什么都没有（改名/上下架等非涉钱面调用）⇒ 不构成不符，交回既有语义
        （本单只收窄"值"这一维，不回退 #5317 的其它形态）。
    """
    for field, value in (now or {}).items():
        if not same_value(field, (prior or {}).get(field), value):
            return False
    return True


# ══════════ 卡值 ↔ 落库值的**覆盖面台账**（issue #4025 / F22 判据层收口）══════════
# F22 的病灶是「全系统无一处校验卡值与落库值一致」。判据**本体**已经存在
# （订单事实面 = `order_create.order_confirmation_verdict`；涉钱值面 = 上面的 `values_match`），
# 缺的是"**下一条落库路径**凭什么会被登记进这套比对" —— 没有面，新写路径默默落地、
# 零信号（本仓库反复批判的"未表态即静默"形态，同
# `tests/test_write_tool_confirm_gate_invariant.py` 的 `CONFIRM_GATE_EXEMPT_WRITE_TOOLS`）。
#
# 故：**每条会落库的写路径**必须在此显式表态 ——
#   ① `amount_guarded` / `value_guarded`：声明它归哪一套比对载体管辖；
#   ② `undecidable`：**结构上判不了**，必须带 `reason` + `issue` + `owner`（缺口不许匿名）。
# **未登记即红、陈旧条目即红、声明与源码不符即红** ——
# 判据 = `backend/ai-agent-service/tests/test_card_db_consistency_guard.py`。
#
# 名册**现取**（不写死条数）：`app/tools/*.py` 里 `read_only = False` 且有类属性 `name` 的文件。
# 复算：`python -m pytest tests/test_card_db_consistency_guard.py -q -s -k census`

#: 比对载体的两种谱系（值 = `stance` 的取值）。
AMOUNT_GUARDED = "amount_guarded"   # 订单事实串（手机号 + 逐行 名称/数量/单价/小计/加工费/合计）
VALUE_GUARDED = "value_guarded"     # 涉钱面**按值**比对（`CARD_ONLY_VALUE_FIELDS`）
UNDECIDABLE = "undecidable"         # 结构上无从比对（**显式登记**，不静默跳过）

#: 未登记进本台账的写路径在调用侧得到的判据 —— 与"一致"**绝不同形**（fail-loud）。
VERDICT_UNENROLLED = "unenrolled"

#: 写路径 → 表态。键集必须与源码面名册**双向相等**（缺一个 / 多一个都红）。
CARD_DB_CONSISTENCY_LEDGER: dict = {
    # ── ① 有比对载体 ─────────────────────────────────────────────────────────
    "order_create": {
        "stance": AMOUNT_GUARDED,
        "guard": "app.tools.order_create.order_confirmation_verdict",
        "anchor": "#4037",
        "note": "订单事实串与确认卡投影同口径；不一致 ⇒ 落库前拦截（拦截点 react_turn）",
    },
    "product_update": {
        "stance": VALUE_GUARDED,
        "guard": "app.tools.confirm_value.values_match",
        "anchor": "#5414",
        "note": "价对（before_price → price）按值比对；改价另受 #5303「改前→改后」预览前置约束",
    },
    "sku_update": {
        "stance": VALUE_GUARDED,
        "guard": "app.tools.confirm_value.values_match",
        "anchor": "#5414",
        "note": "声明 before_price ⇒ 与 product_update 同一套价对比对",
    },
    "product_batch_update": {
        "stance": VALUE_GUARDED,
        "guard": "app.tools.confirm_value.values_match",
        "anchor": "#5314",
        "note": "钱在批次行里、参数只带 batch_id ⇒ 按值比对的对象就是 batch_id（与 #5414 同口径）",
    },
    "product_manage": {
        "stance": VALUE_GUARDED,
        "guard": "app.tools.confirm_value.values_match",
        "anchor": "#5414",
        "note": "`price` 属 CARD_ONLY_VALUE_FIELDS ⇒ 建品调用带该字段即入按值比对（该比对与工具无关）",
    },
    # ── ② 结构上不可判定（逐条给理由，**不静默跳过**）──────────────────────────
    # 🔴 issue #8618（2026-11-04，B 端工具缺口接回）：`customer_manage.update` /
    # `category_manage.create` 接回后重新成为**写路径** ⇒ 必须在本台账表态（未登记即红）。
    # 两者参数面都**没有** `CARD_ONLY_VALUE_FIELDS` 里的涉钱字段（price / before_price /
    # batch_id）⇒ 没有「卡值 ↔ 落库值」的比对载体：卡上写的是字段新值，落库由 admin-api 的
    # 实体校验承担，机器侧没有可与之核对的那一份独立真值。故登记为「结构上无从比对」，
    # 而不是静默跳过（VALD 口径同 `scheduled_task_manage` / `notification_manage`）。
    "customer_manage": {
        "stance": UNDECIDABLE,
        "anchor": "#8618",
        "issue": "#8618",
        "owner": "客户域写路径 owner（customer_manage）",
        "reason": "写面只有一个 action `update`，参数面是 `customer_id` + `data`（客户档案字段白名单："
                  "wechatNickname / phone / remark / vipLevel / 收货信息…），**无金额、无数量、无价**"
                  "⇒ 没有卡值比对载体；落库是「部分更新」（只下发 data 里给出的键），一致性由"
                  "admin-api 的实体校验 + 回读承担 —— 是「结构上无从比对」，不是「没登记」。"
                  "写前门禁 = 确认卡（`base_skill._requires_confirmation`），由 "
                  "`tests/test_bend_write_tools_8618.py` 判据 3/4 钉住。",
    },
    "category_manage": {
        "stance": UNDECIDABLE,
        "anchor": "#8618",
        "issue": "#8618",
        "owner": "商品分类域写路径 owner（category_manage）",
        "reason": "写面只有一个 action `create`，参数面是 `name`（分类名；扁平结构、无父分类、无金额）"
                  "⇒ 没有卡值比对载体；落库是「新建一行分类」，业务账在该域不存在 —— "
                  "是「结构上无从比对」，不是「没登记」。写前门禁 = 确认卡，同上。",
    },
    "scheduled_task_manage": {
        "stance": UNDECIDABLE,
        "anchor": "#6486",
        "issue": "#6486",
        "owner": "定时提醒域写路径 owner（scheduled_task_manage）",
        "reason": "参数面（fire_at / task_type / criterion / action_label / action_url）**无金额字段** ⇒ "
                  "没有卡值比对载体；且它落库的是**待办计划**（到点只投站内通知、不执行业务写），"
                  "业务账在该域不存在 —— 是「结构上无从比对」，不是「没登记」。",
    },
    "notification_manage": {
        "stance": UNDECIDABLE,
        "anchor": "#7040",
        "issue": "#7040",
        "owner": "通知中心域写路径 owner（notification_manage）",
        "reason": "变更面只有 `mark_read`（单条已读）/ `read_all`（全部已读）两个 action，"
                  "参数面只有 `notification_id`（无金额、无数量、无价格字段）⇒ 没有卡值比对载体；"
                  "落库改的是**通知的已读状态**（幂等的状态置位），业务账在该域不存在 —— "
                  "是「结构上无从比对」，不是「没登记」。",
    },
    # issue #11079：AI 记忆对话式自助。clear 清空的是本人 `user_memories`（偏好记忆），
    # 参数只有 action，无金额 / 数量 / 价格 ⇒ 没有卡值比对载体；写前门禁 = 确认门禁
    # （requires_confirmation=True + interact 确认卡），由 tests/test_tools_memory_manage.py 钉住。
    "memory_manage": {
        "stance": UNDECIDABLE,
        "anchor": "#11079",
        "issue": "#11079",
        "owner": "AI 记忆自助 owner（memory_manage）",
        "reason": "清空本人 AI 偏好记忆：参数只有 action，无金额 / 数量 / 价格字段 ⇒ 没有卡值"
                  "比对载体；落库对象是 user_memories（DELETE，isolation = tenant+user+agent_type），"
                  "「删了几条」由工具结果回传、无需与卡值比对两项独立真值 —— 是「结构上无从比对」，"
                  "不是「没登记」。写前门禁 = 确认门禁（requires_confirmation -> interact 确认卡）。",
    },
    "craft_calc_config_update": {
        "stance": UNDECIDABLE,
        "anchor": "#7514",
        "issue": "#7514",
        "owner": "算料配置域写路径 owner（craft_calc_config_update）",
        "reason": "参数面只有 `changes` / `before` 两个**算料配置键值映射**（每折吃布 / 余量 / "
                  "档位…），没有 CARD_ONLY_VALUE_FIELDS 里的涉钱面字段（price / before_price / "
                  "batch_id）⇒ 没有卡值比对载体；卡值与落库值的一致性由**服务端逐键核对**承担"
                  "（`before` ↔ GET 当前真值逐键比对，不符即零写入），不在本台账的比对载体射程内 ——"
                  " 是「结构上无从比对」，不是「没登记」。",
    },
    "customer_order_cancel": {
        "stance": UNDECIDABLE,
        "anchor": "#9755",
        "issue": "#9755",
        "owner": "C 端订单取消（已按 2026-12-08 用户裁定退场）",
        "reason": "工具已退场：不再绑定 C 端 skill、退出 KF 白名单、不再注册进默认注册表 ⇒ 模型不可达；"
                  "本条目仅作**台账登记**（F22 元守卫要求每条落库写路径表态），"
                  "无卡值↔落库比对载体；工具类文件保留（直测类单测仍跑）。"
                  "反回退判据：backend/ai-agent-service/tests/test_c_end_no_self_cancel.py",
    },
    "order_manage": {
        "stance": UNDECIDABLE,
        "anchor": "#4025",
        "issue": "#4025",
        "owner": "订单域写路径 owner（order_manage）",
        "reason": "退款走 `refund_amount`，**不在** CARD_ONLY_VALUE_FIELDS（price/before_price/"
                  "batch_id）里 ⇒ 没有卡值比对载体：卡上的退款金额由模型自由书写，"
                  "机器侧没有可与之核对的那一份",
    },
    "aftersale_create": {
        "stance": UNDECIDABLE,
        "anchor": "#4025",
        "issue": "#4025",
        "owner": "售后域写路径 owner（aftersale_create）",
        "reason": "同上（`refund_amount` 无按值核对载体）；该工具的建单金额由服务端按订单实收派生",
    },
    "processing_item_manage": {
        "stance": UNDECIDABLE,
        "anchor": "#4882",
        "issue": "#4025",
        "owner": "加工域写路径 owner（processing_item_manage）",
        "reason": "参数面已无金额字段（加工项单价 / 计价方式随 #4882 整体移除，"
                  "快照键族收缩为 id/name/quantity/unit）⇒ 无值可比；加工费只在订单面有载体",
    },
    "processing_order_generate": {
        "stance": UNDECIDABLE,
        "anchor": "#4025",
        "issue": "#4025",
        "owner": "加工域写路径 owner（processing_order_generate）",
        "reason": "批量生成加工单：参数只有 `order_ids`，金额（加工费）在订单行里；"
                  "且该动作由**已确认流程派生**（订单 confirmed → producing）⇒ 无卡值可核对",
    },
    "processing_order_update": {
        "stance": UNDECIDABLE,
        "anchor": "#4025",
        "issue": "#4025",
        "owner": "加工域写路径 owner（processing_order_update）",
        "reason": "参数面（id/action/processor/expected_delivery_date/reason）无金额字段"
                  "⇒ 无值可比对",
    },
    "employee_manage": {
        "stance": UNDECIDABLE,
        "anchor": "#7050",
        "issue": "#7050",
        "owner": "人事域写路径 owner（employee_manage，issue #7050 接回 create/update）",
        "reason": "参数面 `name` / `phone` / `password` / `role_ids` / `avatar` **不在** "
                  "CARD_ONLY_VALUE_FIELDS（price / before_price / batch_id）里 ⇒ 现有「卡值 ↔ 本次调用值」"
                  "比对（`confirmed_write_release` → `values_match`）对它**没有比对对象** —— 是「结构上"
                  "无从比对」，不是「对得上」（与 order_manage 的 `refund_amount` 同一族）。"
                  "⚠️ 与 order_create **本质不同**的点已核：订单卡的金额会被**服务端重算**（两条独立事实，"
                  "故必须比对）；员工的姓名 / 手机号 / 岗位**不经服务端重算** —— `_create_user` / "
                  "`_update_user` 把同一份 args 逐字段送进 `POST /api/admin/users` / `PUT …/{id}`，"
                  "不补默认值、不做二次计算 ⇒ 「卡上显示什么」与「落库写什么」不是两条会分叉的事实；"
                  "真正缺的那条判据是「卡面是否照抄了这几个值」= **行为面**（真实 LLM 评测，"
                  "按 migao-dev-flow §13 默认不跑）。当下由 prompt 强约束 + schema description 承担"
                  "（`references/prompts/staff.md` 规则 2 / `EXAMPLES-staff.md` 例 2 逐字要求卡面含"
                  "姓名 + 手机号 + 岗位）。后续项（已登记在 issue #7050）：若要机器强制，需把 "
                  "`name` / `phone` 纳入卡值比对口径 —— 那会动共享的 `CARD_ONLY_VALUE_FIELDS`"
                  "（product 面也带 `name`），超出本包射程。",
    },
    "human_handoff": {
        "stance": UNDECIDABLE,
        "anchor": "#5247",
        "issue": "#5247",
        "owner": "客服域写路径 owner（human_handoff）",
        "reason": "工具已退场（deprecated、不在 create_default_registry、不在任何 skill 工具集）"
                  "⇒ 无活着的落库路径；条目保留以对齐**源码面**名册口径"
                  "（与 tests/test_write_audit_action_semantics.py 的 WRITE_TOOL_INVENTORY 同口径）",
    },
}


def _undecidable_verdict(tool_name: str, stance: str, reason: str) -> dict:
    """不可判定形态的统一构造（`confirmed` / `actual` 留空 = 两侧都没得比）。"""
    return {"tool": tool_name, "stance": stance, "verdict": UNDECIDABLE,
            "reason": reason, "confirmed": "", "actual": ""}


def card_db_verdict(tool_name: str, *, args: dict = None,
                    prior_order_facts: str = "",
                    prior_values: dict = None) -> dict:
    """「卡上给用户看的值」× 「真正要落库的值」——**逐路径判据分发**（issue #4025 / F22）。

    Returns:
        dict: `{"tool", "stance", "verdict", "reason", "confirmed", "actual"}`；
        `verdict` 取 match / mismatch / undecidable / **unenrolled**。

    • 未登记进台账的写路径 ⇒ `unenrolled`（**绝不**返回 match）：台账漏登记的路径
      在**调用侧**也拿不到"绿"，与判据侧的"未登记即红"两侧同时兜住。
    • 分发**不另立口径**：`amount_guarded` 走 `order_create.order_confirmation_verdict`，
      `value_guarded` 走本模块的 `values_match`（与放行侧同一实现）。
    """
    entry = CARD_DB_CONSISTENCY_LEDGER.get(str(tool_name or ""))
    if entry is None:
        return {
            "tool": str(tool_name or ""), "stance": "", "verdict": VERDICT_UNENROLLED,
            "reason": (f"写落库路径 {tool_name} 未登记进卡值↔落库比对台账（F22 类级元守卫）"
                       f"⇒ 判为**未覆盖**，不视为一致；请登记比对载体或登记为不可判定"),
            "confirmed": "", "actual": "",
        }
    stance = entry.get("stance")
    if stance == AMOUNT_GUARDED:
        from app.tools.order_create import order_confirmation_verdict
        return {"tool": tool_name, "stance": stance,
                **order_confirmation_verdict(args or {}, prior_order_facts)}
    if stance == VALUE_GUARDED:
        from app.tools.order_create import (
            ORDER_VERDICT_MATCH, ORDER_VERDICT_MISMATCH, ORDER_VERDICT_UNDECIDABLE,
        )
        now = write_value_facts(args or {})
        if not now:
            return _undecidable_verdict(
                tool_name, stance,
                f"本次调用不带涉钱面值字段（CARD_ONLY_VALUE_FIELDS={CARD_ONLY_VALUE_FIELDS}）"
                f"⇒ 本次没有可比对的值")
        prior = {k: v for k, v in (prior_values or {}).items() if k in now}
        if not prior:
            return _undecidable_verdict(
                tool_name, stance,
                "会话里没有这张卡的**值**快照（旧形态记录 / 未点卡）⇒ 无从比对")
        if values_match(prior, now):
            return {"tool": tool_name, "stance": stance, "verdict": ORDER_VERDICT_MATCH,
                    "reason": f"本次要落库的值与顾客点过的卡上的值逐项一致：{now}",
                    "confirmed": json.dumps(prior, ensure_ascii=False, sort_keys=True),
                    "actual": json.dumps(now, ensure_ascii=False, sort_keys=True)}
        return {"tool": tool_name, "stance": stance, "verdict": ORDER_VERDICT_MISMATCH,
                "reason": (f"涉钱面被拦截：本次要落库的值与顾客点过的**卡上的值**不一致。"
                           f"卡上是 {json.dumps(prior, ensure_ascii=False, sort_keys=True)}，"
                           f"本次是 {json.dumps(now, ensure_ascii=False, sort_keys=True)}。"
                           f"（价面字段按**值**比对，10.0 与 10.00 是同一个价。）"
                           f"确实要改，就**重新发一张确认卡**让顾客再点一次。"),
                "confirmed": json.dumps(prior, ensure_ascii=False, sort_keys=True),
                "actual": json.dumps(now, ensure_ascii=False, sort_keys=True)}
    if stance == UNDECIDABLE:
        return _undecidable_verdict(
            tool_name, stance,
            str(entry.get("reason") or "已登记为不可判定（台账未写理由 ⇒ 由判据判红）"))
    # 台账里出现了未定义的 stance ⇒ 不静默（判据侧同样会红）
    return _undecidable_verdict(
        tool_name, str(stance or ""),
        f"台账条目 {tool_name} 的 stance 不认识：{stance!r} ⇒ 判为不可判定")