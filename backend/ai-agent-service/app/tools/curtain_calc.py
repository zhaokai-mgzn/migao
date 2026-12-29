"""
AI 智能客服系统 - 窗帘算料报价 Tool

面向米宝（C 端客服）的窗帘用布量计算与报价工具。
**纯计算**（确定性公式）+ 唯一一处外部读取：**本租户的算料口径**（issue #4922）——
`GET /api/admin/production/craft-calc-config`（缺行 ⇒ 不传 `config`；服务端答复了却读不通 ⇒
fail-closed；服务端不可达 ⇒ 显式降级 + 留痕，见 `load_tenant_craft_calc_config`）。
**口径零自造**：本模块不持有第二份算料参数默认值表（唯一默认值 = `DEFAULT_CRAFT_CALC_CONFIG`，
服务端缺行时由引擎自己用它，不从这里发过去）。

真值来源：docs/curtain-fabric-quote-rules.md（行业标准值 + 经验默认值）。

计价口径（issue #4118，以 #3005 为准）：加工费**按面料米数打包**计，罗马圈/四爪钩/S 钩等辅料成本
已含在按米单价里（如「打孔式 8 元/米」即含圈含工）⇒ **辅料数量不得由米数推导**（无「每米 N 个」密度）。
顾客显式要单独买辅料（如单独买罗马圈）时走 `accessories` **显式入参**，数量/单价必须由调用方给出。

核心公式：
- 定高布（买宽）：M = W × N    （W=窗宽, N=褶皱倍数 —— **不再另加左右覆盖余量**）
  ⚠️ 订单宽高 = **窗户宽高**（净窗宽/净窗高）⇒ 成品宽 = 净窗宽、成品高 = 净窗高
  （用户 2026-09-21 裁定，issue #5030；`SIDE_MARGIN` 与配置键 `side_margin` 一并退场）
- 定宽布（买高）：P = ceil(W×N/G)，M = P × (H + 上下卷边合计)   （G=门幅, H=窗高；卷边数值见常量表，不在散文里抄）
  ⚠️ 幅数的取整口径 = **毫米整数**（`_panels_for_door`，issue #5060）：浮点在「总用料恰为门幅
  整数倍」时多算 1 幅（`4.2 × 2 ÷ 2.8 = 3.0000000000000004` ⇒ 浮点 4 幅 / 真值 3 幅）。
- 罗马帘：M = (W + 包边余量) × (H + 上下卷边合计)
- 对花：定宽布每幅长加 1 个花距

**两种「用料计算方法」可选**（issue #4527，用户 2026-09-19 裁定）：
- `formula='pleat'`（**默认**，韩褶公式＝褶数法）：`总用料 = 每片用料 × 开数`，
  每片用料 = 每折吃布 × 每片褶数 + 每片余量；每片宽 = 成品宽 ÷ 开数；
- `formula='fullness'`（褶倍数公式＝倍数法）：`总用料 = 每片宽 × 褶倍 × 开数`（= 成品宽 × 褶倍，
  **线性、与开数无关** —— 双开不得把总宽再乘一遍，见下）；
- 用料米数**一律向上进位到 0.1**（`ceil(x*10)/10`，issue #4527 判据 3）；
- 公式参数（每折吃布/余量/下限/档位/默认公式/进位步长）一律从**配置对象**读，
  `config=None` ⇒ `DEFAULT_CRAFT_CALC_CONFIG`（默认值 = 既有常量逐值不变，商家可注入自定义口径）。

**ERP 实证锚点（不得违反，防口径漂移）**：加工单 `CSO260915-02615`（#4343 已取证）宽 5.5m / 高 2.69m /
工艺韩褶 / **双开** / 定高买宽 / 理论褶倍 **2.00**，操作记录每道工序 **11.00 米** ⇒ `5.5 × 2.00 = 11.00`
⇒ **双开不得把总宽再乘 2**（那会算成 22.00 米，与实证差一倍、直接进订单金额）。

工程陷阱：成品高 H + 上下卷边合计 > 门幅 G 时定高布超限，须改用定宽布并返回告警。
"""
from __future__ import annotations

import math
import re
from types import MappingProxyType
from typing import Any, Dict, List, Optional, Tuple

import httpx
from loguru import logger

from app.tools.base import BaseTool, ToolContext, ToolResult, admin_api_failure
from app.utils.http_client import get_admin_api_client


# ── 悬挂方式 → 褶皱倍数默认值（【标】行业标准）──
DEFAULT_FULLNESS: Dict[str, float] = {
    "eyelet": 2.0,   # 打孔帘（罗马圈/眼环）1.8~2 倍，默认 2
    "s_hook": 2.0,   # 韩式褶（S 钩/调节钩）2~2.5 倍，默认 2
    "hook": 2.0,     # 四爪钩/普通挂钩 1.5~2 倍，默认 2
    "roman": 1.0,    # 罗马帘/卷帘/百叶帘 1 倍（无褶皱）
}

# ── 悬挂方式 → 加工费默认单价（【默】经验默认，元/米）──
DEFAULT_PROCESSING_PRICE: Dict[str, float] = {
    "eyelet": 8.0,   # 打孔式
    "s_hook": 10.0,  # 韩式褶
    "hook": 5.0,     # 四爪钩/挂钩式
    "roman": 0.0,    # 硬质折叠无加工费
}

# ── 损耗/余量常量（【标】行业标准）──
HEM_MARGIN = 0.03       # 定宽布：上下卷边合计（脚位+止口；issue #9861 用户 2026-12-15 裁定 0.3 → 0.03）
ROMAN_SIDE = 0.2        # 罗马帘：包边余量
ROD_EXTENSION = 0.4     # 罗马杆两端各伸出 15~20cm，合计 0.3~0.4

# ── 辅料/安装默认单价（【默】经验默认，商家可配置）──
# ⚠️ 此处**不再有**「罗马圈 元/个」+「每米布 N 个」两个常量（issue #4118，口径以 #3005 为准）：
# 加工费按米打包已含圈，**由米数推导圈数 = 双算**（同一单既收 8 元/米又单列 60 元圈费）。
# 顾客显式要单独买圈 ⇒ 走 build_quote(accessories=[...]) 显式入参（数量由调用方给出）。
EYELET_TAPE_PRICE = 8.0       # 孔带 元/米
ROD_PRICE = 25.0              # 罗马杆 元/米
TIEBACK_PRICE = 15.0          # 绑带 元/对
INSTALL_PRICE = 18.0          # 安装 元/米（按杆长）

# ── 韩折褶数法常量（【标】2026-09 客户纸表/行业系统加工单实证）──
PLEAT_FABRIC_PER_FOLD = 0.25       # 每折吃布（米）——**单色**口径
MARGIN_SINGLE = 0.2                # 单开余量（两侧包边各 10cm）
MARGIN_MULTI = 0.3                 # 对开/四开余量（每片外侧包边 10cm + 内侧对缝 5cm）
MIN_FULLNESS = 1.5                 # 褶皱倍数下限（低于影响美观，行业红线）

# ── 自动特征「超高 / 超宽」的**企业参数**阈值（issue #5130，用户 2026-09-22 裁定）──────────
# 用户裁定 **D2**：`6 / 4`（**净窗宽 / 净窗高**，米）是**客户给的口径** ⇒ 做成**企业参数**；
# 裁定 **D3**：**替换**原判定公式（不再与门幅比）；裁定 **D7**：默认 `6 / 4`、**对所有租户立即生效**
# （用户已知会改存量租户的加工费组合键，明确接受）。
#
# 判据（**唯一实现** = `detect_auto_features`）：`净窗宽 > oversize_width_threshold` ⇒ 特征名 `超宽`；
# `净窗高 > oversize_height_threshold` ⇒ 特征名 `超高`。它们仍**进加工费组合键**（= 工艺分档，D1）。
#
# ⚠️ 与**几何层**的分工（不得混淆）：`HEM_MARGIN` / 门幅 / 褶倍管**用料与加工类型**
# （`resolve_fabric_plan` / `calculate_fabric_meters`），本阈值只管**特征名**。
# 2026-09-22 之前「超高 / 超宽」是**几何层**特征的推论（#4661 分流 / #4662 褶倍 / #4877 判定面门幅），
# 那三条判定随之**退役**（D10），留档见 `detect_auto_features` 的 docstring。
OVERSIZE_WIDTH_THRESHOLD = 6.0     # 超宽阈值（净窗宽，米）—— 配置键 oversize_width_threshold
OVERSIZE_HEIGHT_THRESHOLD = 4.0    # 超高阈值（净窗高，米）—— 配置键 oversize_height_threshold

# ── 拼色（款式）用料：**主布** 与 **配布** 是两段（用户 2026-10-23 裁定，issue #7560）──────────
# 纸质「韩折下料速查表」表头原文：「拼色下料 **1个折 0.65** ／ **2个折 1.2**」。
# 🔴 这两个数是**配布定长**（米/幅），**不是**米/折 —— 纸表同页四列（单开/对开 × 下料/主布拼色）
# 逐行精确复现出了这一支的口径（50 行残差全 0）：
#   · **主布**仍按 `PLEAT_FABRIC_PER_FOLD`（0.25 米/折）：四条列（含两条拼色列）斜率**同为 0.25**
#     ⇒ 拼色**不改每折吃布**。按米/折算会自相矛盾：52 折双开 = 34.1 米，而同页纸表
#     「主布拼色对开」52 折只写 **13.2 米**（旧口径 = 2026-09-19 的误读，本单改正）；
#   · 拼色**主布余量**是与单色**并列的两个独立参数**：`MARGIN_MIXED_SINGLE`（单开 0.15）
#     / `MARGIN_MIXED_MULTI`（对开 0.20）；四开与对开同键（与 `MARGIN_MULTI` 同口径）；
#   · 另配一段**定长**配布 `MIXED_COLOR_PATCH_METERS_BY_TIMES[拼次]`（0.65 / 1.2 米，整幅一次）。
# 复现读数（6.6m / 52 折双开）：单色 13.3 米；拼1次 13.2+0.65 = 13.85 → 进位 **13.9**；
# 拼2次 13.2+1.2 = **14.4** 米。（改前 34.1 / 62.7 = 按米/折乘 52 折，超量 2.4~4.4 倍。）
STYLE_MIXED = "拼色"                # 款式枚举取值（与 frontend order-craft-fields.ts 的 STYLE_OPTIONS 逐字一致）
# 拼次（**数字**）→ **配布长度**（米）。键刻意是数字：纸表给的是「1 个折 / 2 个折」这两个**档位**，
# 用中文选项名当键会把「措辞」变成判据（改一个字系数就静默失效 —— CI 判据 ②
# `tests/unit_ci_workflows/test_tool_input_contract_guards.py` 明令不得新增该类站点），
# 而**拼次本身是数字**。选项名只是**载体**（`拼N次` 里的 N 才是参数），见 `mixed_times`。
# ⚠️ 配置键名**仍是** `per_fold_mixed_times`（跨端冻结：DB 列 / Java 字段 / 前端类型逐字同名）——
# 改名 = 列迁移 + 三端同步，属独立包（登记在 issue #7560 的边界段）；键名与语义的错位在键注释里说明。
MIXED_COLOR_PATCH_METERS_BY_TIMES: Dict[int, float] = {1: 0.65, 2: 1.2}
#: 拼色**主布**余量（米）—— 与单开的 `MARGIN_SINGLE` / 多开的 `MARGIN_MULTI` **并列的独立参数**
#: （用户 2026-10-23 逐字：「单开和对开的参数不太一样，在参数上要体现出来」）。
#: 纸表读数：单开 0.15 / 对开 0.20（每幅比单色少 5cm：拼缝处不再重复留边）。
MARGIN_MIXED_SINGLE = 0.15
MARGIN_MIXED_MULTI = 0.20
# 选项名 → 拼次。选项名是**冻结的 join key**（与 `routing.SPECIAL_OPTION_ROUTINGS` /
# frontend `SPECIAL_OPTIONS` 逐字一致；改它就是少发工人钱），这里读的是**契约标识符**，
# 不是从散文里猜语义。
_MIXED_TIMES_RE = re.compile(r"^拼(\d+)次$")


def mixed_times(option: str) -> Optional[int]:
    """特殊选项名 → 拼次（数字）；不是「拼N次」形态 ⇒ None。"""
    m = _MIXED_TIMES_RE.fullmatch(option or "")
    return int(m.group(1)) if m else None


# ── 拼色**报价加价**（用户 2026-09-21 裁定；真值源 `docs/curtain-fabric-quote-rules.md` §10 / §11）──
# 逐字裁定（经 issue #4848）：「**拼色计价规则就是拼色款另加 2.4 元/米 先按这个算吧**」。
#
# ⚠️ **与上面的 `MIXED_COLOR_PATCH_METERS_BY_TIMES` 是两件事，别搅在一起**：
#   · 那张表 = 拼色**用料**（米/折，0.65 / 1.2）⇒ 改的是**米数**（已落码、正确，本包不动）；
#   · 本常量 = 拼色**计价**（元/米）⇒ 改的是**钱**（本包落码）。
#   旧措辞把纸表那一行记成「拼色**计价** = 按折加价（0.65 / 1.2 ≈ 0.6 元/折）」是**误记** ——
#   错的是**单位/形态**（把「米/折」记成了「元/折」），**不是**「拼色计价不存在」。
#
# 口径（本仓语境下的确切算法）：`款式=拼色` ⇒ **该款面料米数**（`build_quote` 的 `meters`，
# 含余量、已按拼次口径算出）× 本单价，**另立一行加价**（不改面料/加工/辅料单价 ⇒ 不双算）。
# 「按褶数折算」= 本单价是「每折加价」按**单色每折吃布**（`per_fold_single`）折算成元/米的形态：
#   `0.6 元/折 ÷ 0.25 米/折 = 2.4 元/米`（真值源 §10 的误记更正段 + issue #4341 第 1 项的换算）。
MIXED_COLOR_SURCHARGE_PER_METER = 2.4   # 拼色款报价加价（元/米；按该款面料米数计）

# ── 工艺档位（【默】商家可配；每档 = 名义倍数 → 褶数规则）──
DEFAULT_CRAFT_TIERS: Dict[str, Dict[str, Any]] = {
    "standard": {"fullness": 2.0, "label": "标准工艺"},
    "economy": {"fullness": 1.8, "label": "经济工艺"},
}

# ── 公式选择（issue #4527，用户 2026-09-19 裁定：「根据用户要求选择不同的计算公式，默认用韩折的」）──
FORMULA_PLEAT = "pleat"          # 韩褶公式（褶数法）
FORMULA_FULLNESS = "fullness"    # 褶倍数公式（倍数法）
FORMULA_LABELS: Dict[str, str] = {
    FORMULA_PLEAT: "韩褶公式",
    FORMULA_FULLNESS: "褶倍数公式",
}

# ── 工艺 → 用料公式 + 悬挂方式（**唯一口径**；用户 2026-09-19 追加裁定）──────────────────
# 逐字裁定：「**韩褶用韩褶公式算布料，打孔按倍数法算布料，默认选择 2 倍**」
# ⇒ 公式**由工艺推导**（不是自由选择）：韩褶 → 韩褶公式（褶数法）/ 打孔 → 褶倍数公式（倍数法）。
#
# ⚠️ **为什么是「一个入口函数」而不是「中文 key 的映射表」**：本仓的
# `tests/unit_ci_workflows/test_tool_input_contract_guards.py::TestNoNewChineseWordingJudgement`
# 把「含 ≥2 个中文 key 的 dict 字面量」与「`<中文串> in <表达式>`」都算作**中文措辞当判据**的站点，
# 而该基线**只许缩短**（`curtain_calc.py` 在基线里是 0 条）⇒ 新建中文映射表 = 新增豁免（R4 禁止）。
# 本仓的既有先例同族：`routing.SPECIAL_OPTION_ROUTINGS` 是**冻结的 join key**、判据读**契约标识符**，
# 不从散文里猜语义。故这里把「韩褶 / 打孔」两个**契约枚举值**写成显式分支（各自一处，改一个字即红）。
#
# 本函数是**唯一**的 `craft → (formula, mounting)` 判断（前端 `craft-calc-request.ts` 的那份是
# **有守卫的副本**，由 `frontend/admin-web/tests/unit/lib/craft-calc-formula-sync.test.ts`
# 逐值读本文件比对，漂移即红）；`formula` 入参**保留为显式覆盖**（显式 > 本表 > `default_formula` 兜底）。
# 未登记工艺（穿杆/平幔）⇒ `(None, None)` = 不推导（调用方按既有 fail-closed 处理）；
# （「四爪钩」自 issue #4365 起**不是工艺** —— 它是加工项/配件，已移出 craft 合法值域，故不在此列）
# `''`/`None` ⇒ 同样不推导 ⇒ 兜底默认（韩褶公式 + 调用方给的悬挂方式）。


#: 工艺契约枚举值（与 `CurtainCalcTool.parameters["craft"]["enum"]` **逐字一致**）
CRAFT_S_HOOK = "韩褶"
CRAFT_EYELET = "打孔"
#: 悬挂方式枚举（与 `DEFAULT_FULLNESS` 的键**逐字一致**）
MOUNTING_S_HOOK = "s_hook"
MOUNTING_EYELET = "eyelet"


def resolve_craft_rule(craft: Optional[str]) -> tuple:
    """工艺（契约枚举值）→ `(用料公式, 悬挂方式)`；未登记 ⇒ `(None, None)`。

    登记项（用户 2026-09-19 追加裁定逐字「**韩褶用韩褶公式算布料，打孔按倍数法算布料，默认选择 2 倍**」）：
      · 韩褶 ⇒ 韩褶公式（褶数法）+ `s_hook`；
      · 打孔 ⇒ 褶倍数公式（倍数法）+ `eyelet`（默认 **2 倍**，取自 `DEFAULT_FULLNESS["eyelet"]`，
        与 `DEFAULT_CRAFT_TIERS["standard"]["fullness"]` 同值 —— 不新造第二个 `2.0` 字面量）。
    """
    if craft == CRAFT_S_HOOK:
        return FORMULA_PLEAT, MOUNTING_S_HOOK
    if craft == CRAFT_EYELET:
        return FORMULA_FULLNESS, MOUNTING_EYELET
    return None, None


#: 「接高布带」工艺的固定布带高度（米）—— issue #10490，用户 2026-12-24 确认。
JOIN_BAND_HEIGHT_M = 0.15
#: 「接高布带」的**触发阈值**（米）：`净窗高 − 所选门幅 ≤ 0.06` 且几何上该门幅单幅装不下时触发。
#: ⚠️ 阈值比的是**净窗高**与**所选/当前 SKU 门幅**（不是最大门幅、也不是 `need_h = 窗高 + 卷边`）——
#: 用户 2026-12-24 更正：门幅有 2.8 / 3.2 / 3.4、窗高 2.8 时，选 2.8 也允许走接高布带。
JOIN_BAND_MAX_GAP_M = 0.06
#: 「接高布带」在加工项目录里的名字（进顾客侧加工费组合键的 join key）。
JOIN_BAND_ITEM_NAME = "接高布带"

# ── 算料公式配置（issue #4527，用户追加裁定：「可能得支持每个商家自定义配置」）──────────────
# 口径：**公式参数一律从这个配置对象读**，不得写死在公式体内。`config=None` ⇒ 本默认值。
# 默认值 = 既有模块常量**逐值不变** ⇒ 「不传配置 ⇒ 数值与改前一致」是本模块的回归不变量。
# 持久化 / 商家配置界面属**后续包**（本包不做）；本包只把公式参数做成「可注入 + 默认值」。
#
# ⚠️ 本对象是**只读常量**（`MappingProxyType`）：任何调用方都不得原地修改它
# （并发请求会互相污染）；要改口径请传自己的 config（`resolve_craft_calc_config` 会**深拷贝**嵌套字典）。
DEFAULT_CRAFT_CALC_CONFIG: MappingProxyType = MappingProxyType({
    "per_fold_single": PLEAT_FABRIC_PER_FOLD,                  # 单色每折吃布（米）
    # ⚠️ 键名 `per_fold_mixed_times` 是**历史名**（跨端冻结，issue #7560 边界）；值语义 = **配布长度**（米）
    "per_fold_mixed_times": dict(MIXED_COLOR_PATCH_METERS_BY_TIMES),
    "margin_single": MARGIN_SINGLE,                            # 单开余量（米）
    "margin_multi": MARGIN_MULTI,                              # 多开余量（米）
    "margin_mixed_single": MARGIN_MIXED_SINGLE,                # 拼色单开余量（米；与单开并列的独立参数）
    "margin_mixed_multi": MARGIN_MIXED_MULTI,                  # 拼色多开余量（米）
    "min_fullness": MIN_FULLNESS,                              # 褶倍下限（护栏）
    "tiers": {k: dict(v) for k, v in DEFAULT_CRAFT_TIERS.items()},
    "default_formula": FORMULA_PLEAT,                          # 默认公式 = 韩褶公式
    "hem_margin": HEM_MARGIN,                                  # 高方向上下卷边合计（脚位+止口，issue #4976 包 1b）
    "join_band_max_gap": JOIN_BAND_MAX_GAP_M,                  # 接高布带阈值（净窗高−门幅，米；issue #10490；可配）
    "meters_rounding_step": 0.1,                               # 用料米数**向上进位**步长（米）
    "oversize_width_threshold": OVERSIZE_WIDTH_THRESHOLD,      # 超宽阈值（净窗宽，米；issue #5130）
    "oversize_height_threshold": OVERSIZE_HEIGHT_THRESHOLD,    # 超高阈值（净窗高，米；issue #5130）
})

#: 配置里必须是**正数**的键（0/负数 ⇒ 显式报错，不静默回退默认值）。
#: 🔴 issue #7548（用户 2026-10-23 裁定「都允许设置为0」）后**只剩这一项**：0 米/折 ⇒ 用料 0 米
#: ⇒ 0 元报价，且 `derive_pleat_count` 要除以它（数学上也不成立）⇒ 有意不放开。
_POSITIVE_CONFIG_KEYS = ("per_fold_single",)

#: 配置里允许 **0** 的键（负数仍报错）—— 用户 2026-10-23 裁定（issue #7548）。
#: 每一项的 0 都有明确语义、且不会把用料算成 0：
#: 余量 / 上下卷边（0 = 不留边）、两个超阈（0 = 全部按超宽/超高）、
#: 褶倍下限（0 = **关闭**该护栏）、进位步长（0 = **不进位**，见 `ceil_to_step`）。
#: ⚠️ 与 Java 侧 `CraftCalcConfigService.NON_NEGATIVE_KEYS` 同集合（写面护栏同口径）。
_NON_NEGATIVE_CONFIG_KEYS = (
    "margin_single", "margin_multi", "margin_mixed_single", "margin_mixed_multi",
    "min_fullness", "hem_margin", "join_band_max_gap",
    "meters_rounding_step", "oversize_width_threshold", "oversize_height_threshold",
)


# ── 自动推导：接高 / 接宽（issue #5201 = 母单 #5200 子单 A；用户 2026-09-22 裁定）──
#
# 用户裁定逐字留档：
#   5「**接高和接宽都只能最多接 0.1 米，且不参与算料**」
#   3「优先倒幅，如果倒幅后仍然无法满足，那么再重算是接高，还是接宽，还是倒幅后接宽接高，
#      可以多自动化推算出一个最优结果」
#   2「这里的**拼几次和拼色是不同的概念**，拼几次默认都按**单色**韩折公式或者倍数公式算」
#   1「如果出现要拼几次的情况，那只能单色」
#
# ✅ **旧口径已按用户 2026-09-23 裁定统一（「乙」+ 回落路线「B」，issue #5213）** ——
# 本模块另一处「接高」实现 `resolve_fabric_plan._splice()`（issue #5013/#5043 的通路，
# 服务 `/production/door-width-plan` 与 `build_quote(fabric_widths=...)`）**曾**是
# **「缺口多大都行」+「加高条按片宽另买布」**（`meters = T + 段数 × 片宽`）。用户裁定「乙 = 统一到新口径」
# ⇒ 裁定 5（缺口上限 `MAX_JOIN_GAP_M`、且**不参与算料**）**同时适用于那条通路**，两条通路**同一真值一份口径**：
#   · 缺口 ≤ `MAX_JOIN_GAP_M` ⇒ **接高**，`meters = T`（不另买加高条）、`splice_strips = 0`；
#   · 缺口 > `MAX_JOIN_GAP_M` ⇒ **回落倒幅**（B：与 auto 路径、与本节 `derive_plan` 的候选选择一致）。
#     ⚠️ **已知并接受**：显式要求「接高」而缺口超限 ⇒ 会被**静默改成倒幅**（B 的固有代价，用户已选）。
# 判定阈值**复用同一处**（`_join_gap_ok` / `MAX_JOIN_GAP_M`）—— 不得再各写一份 `0.1`。
#: 接宽缺口的**上限**（米）—— 裁定 5。缺口 > 上限 ⇒ 该候选**不可行**，不得判接宽。
#: ⚠️ **接高不再受这个上限约束**（2026-12-24 用户裁定：接高是用户自定义拼接高度、没有固定标准；
#: 人工输入多少就采用多少）。这里只留给「接宽」用；别再拿它去拦 `join_height_m`。
MAX_JOIN_GAP_M = 0.1

#: 拼次（数字）→ 特殊选项名。**值域恰为 {1,2,3}**（R5）——`0` 与 `≥4` ⇒ `None`。
#: 选项名是**冻结的 join key**（进工序与计件，`app/production/routing.py::SPECIAL_OPTION_ROUTINGS`），
#: 差一个字 ⇒ 拼次工序与计件**静默失效**（少发工人钱）⇒ 有守卫单测逐字比对。
#: ⚠️ **不得**在这里补「拼4次」：纸表与工序库都没有这一项，发明它就是发明口径（R5）。
SPLICE_OPTION_BY_TIMES: Dict[int, str] = {1: "拼1次", 2: "拼2次", 3: "拼3次"}

#: 候选表顺序（契约 §三 的表序）—— 也是选优的第 ④ 顺位（前三位全并列时按它取）。
_PLAN_CANDIDATE_KEYS = (
    "fixed_height",
    "fixed_height_join_band",
    "fixed_width",
    "fixed_width_join_width",
    "fixed_width_join_height",
)

#: 接高 / 接宽的浮点比较容差（米）。`0.3 − 0.2 = 0.09999999999999998` 这类二进制误差
#: 会让「恰好 0.1」被误判超限 ⇒ 用容差吸收，但**判定口径不变**（上限仍是 0.1 米）。
_JOIN_EPS = 1e-9


def _join_gap_ok(gap: float) -> bool:
    """**接宽**缺口是否在上限内（`0 < gap ≤ 0.1`）—— 接宽的唯一判定点。"""
    return _JOIN_EPS < gap <= MAX_JOIN_GAP_M + _JOIN_EPS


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
    - extra_material：窗前条件 + 按开数加料；当前只支持 `height >= X` + `open_count`。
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
            if params.get("basis", "open_count") != "open_count":
                raise ValueError("extra_material 目前只支持 basis=open_count（按开数）")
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


def derive_plan(
    *,
    window_height: float,
    fixed_height_meters: float,
    door_width: float,
    config: Optional[Dict[str, Any]] = None,
    cutting_mode: Optional[str] = None,
    splice_times: Optional[int] = None,
    join_height_m: Optional[float] = None,
    join_width_m: Optional[float] = None,
    join_band_requested: bool = False,
    style: Optional[str] = None,
    join_band_strip_height: float = JOIN_BAND_HEIGHT_M,
) -> Dict[str, Any]:
    """**自动推导工艺配置**（issue #5201 = 母单 #5200 子单 A，用户 2026-09-22 裁定）。

    规格书 = 母单 #5200 的**冻结契约 v1.1** §三（候选枚举表 / R1~R7 / 选优顺序）。
    三项输入（商品颜色 ⇒ 门幅 D、净窗宽、净窗高）⇒ **全部工艺配置**，且每一项都可人工改（裁定 6）。

    定义（逐字取自契约）：
        `T` = **单色**定高买宽单幅用料（米）= 现有单色公式值（调用方按选定用料公式算好传入）；
        `need_h` = `H + hem`；`P` = `ceil(T / D)`。

    **选优顺序**（用户 2026-09-22 裁定，契约 **v1.3** 订正段）：
    **① 拼接次数最少 → ② 用料最少 → ③ 接高/接宽最少 → ④ 候选表顺序**
    （v1.1 曾把「用料最少」放第 ①，**已按用户裁定对调** —— 见 `_rank` 的 docstring）。

    | # | key | 可行条件 | 用料 | 拼接 | 接高/接宽 |
    |---|---|---|---|---|---|
    | 1 | `fixed_height` | `need_h ≤ D` | `T` | 0 | — |
    | 2 | `fixed_height_join_band` | `净窗高 − D ≤ 0.06` 且 `0 < need_h − D ≤ 0.15` | `T` | 0 | 接高布带 1 条 / 片数见字段 |
    | 3 | `fixed_width` | 恒可行 | `P × need_h` | `P − 1` | — |
    | 4 | `fixed_width_join_width` | `T − (P−1)×D ≤ 0.1` 且 `P ≥ 2` | `(P−1) × need_h` | `P − 2` | 接宽 gap = `T − (P−1)×D` |
    | 5 | `fixed_width_join_height` | **恒不可行** | — | `P − 1` | — |

    Args:
        window_height: 净窗高（米）—— 成品高 = 净窗高（用户 2026-09-21 裁定 #5030）
        fixed_height_meters: **单色**定高买宽用料 `T`（米）—— 由调用方按选定用料公式算好（本函数**不改公式**）
        door_width: 所用门幅 `D`（米，来自所选颜色的 SKU `door_width`）
        config: 算料配置（读 `hem_margin`；**不新造第二份常量**）
        cutting_mode: **人工覆盖**加工类型（`定高买宽` / `定宽买高`）；给 ⇒ `auto=false`
        splice_times: **人工覆盖**拼次（0~3）；给 ⇒ `auto=false`
        join_height_m: **人工加**接高（用户自定义高度，`> 0` 即可、**无固定上限**）；
        join_width_m: **人工加**接宽（`0 < x ≤ 0.1`；超限 ⇒ ValueError）
        join_band_requested: 商家是否在加工项勾选「接高布带」——**只有勾选才推导**（默认不自动选）
        style: 款式（`拼色` 且出现拼接 ⇒ 冲突告知，R4；**不静默改款式**）

    Returns:
        契约 §四 的 `plan` 对象：`cutting_mode` / `door_width` / `panels` / `splice_times` /
        `splice_option` / `join_height_m` / `join_width_m` / `meters` / `auto` / `reason` /
        `candidates` / **`notices`（⚠️ 契约 §四 键清单之外的**新增键**）**。

        `notices`（list[str]）：R4（`style=拼色` 且出现拼接 ⇒ 冲突告知，不静默改款式）与
        R5（`N ≥ 4` ⇒ 无选项名、需人工处理）的**机器可读载体** —— 契约要求「显式告知」但未规定
        载体，散文 `reason` 不适合前端条件渲染，故单列此键。**前端不读它**（前端按自己的字段
        渲染告知），两侧不冲突；若母单裁定改名/并入 `reason`，改本函数一处即可。

    Raises:
        ValueError: 门幅非正 / 加工类型表外 / 人工拼次越界 / 人工接宽超 0.1 米上限
            或与加工类型矛盾（**fail-closed，不静默兜底**）
    """
    cfg = resolve_craft_calc_config(config)
    hem_margin = cfg["hem_margin"]
    join_band_max_gap = cfg["join_band_max_gap"]

    door = float(door_width)
    if not (door > 0):
        raise ValueError(f"门幅 door_width 必须大于 0（收到 {door_width!r}）—— 不按缺省门幅推算")
    total = float(fixed_height_meters)
    need_h = round(float(window_height) + hem_margin, 3)
    panels = _panels_for_door(total, door)
    notices: List[str] = []

    if cutting_mode not in (None, CUTTING_MODE_FIXED_HEIGHT, CUTTING_MODE_FIXED_WIDTH):
        raise ValueError(
            f"加工类型必须是 {CUTTING_MODE_FIXED_HEIGHT} / {CUTTING_MODE_FIXED_WIDTH} 之一"
            f"（收到 {cutting_mode!r}）—— 「接高」不是加工类型的取值（ERP 加工类型只有两项）"
        )

    def _fixed_height() -> Dict[str, Any]:
        feasible = need_h <= door + _JOIN_EPS
        return {
            "key": "fixed_height", "feasible": feasible,
            "meters": total if feasible else None, "splice_times": 0,
            "join_height_m": None, "join_width_m": None,
            "reason": (
                f"成品高 {window_height} + 上下卷边 {hem_margin} = {need_h} 米 ≤ 门幅 {door} 米"
                f" ⇒ 定高买宽单幅可做，用料 {round(total, 3)} 米（买宽订单，零拼接）"
                if feasible else
                f"成品高 {window_height} + 上下卷边 {hem_margin} = {need_h} 米 > 门幅 {door} 米"
                f" ⇒ 定高买宽单幅装不下（缺口 {round(need_h - door, 3)} 米）"
            ),
        }

    def _fixed_height_join_band() -> Dict[str, Any]:
        """「接高布带」（issue #10490）—— 固定 15cm 一条，高度只接 1 条。

        与原「接高」**不是同一工艺**：原接高 = 用户自定义拼接高度（人工输入、无固定标准）；
        这里 = 系统自动推导的固定 15cm 布带工艺，只在 `净窗高 − 门幅 ≤ 6cm` 且单幅装不下时触发。
        片数 = `ceil(T / D)`（沿宽度方向裁几段门幅宽的布带）；高度条数恒为 1。
        """
        feasible = join_band_requested and _join_band_ok(
            window_height, door, need_h, max_gap=join_band_max_gap)
        pieces = _panels_for_door(total, door) if feasible else None
        extra = round(pieces * join_band_strip_height, 3) if feasible else None
        height_gap = round(need_h - door, 3)
        net_gap = round(float(window_height) - door, 3)
        return {
            "key": "fixed_height_join_band", "feasible": feasible,
            # 接高布带的布带**另用面料**：每条片 15cm 高 × 门幅宽 ⇒ 另加 `片数 × 0.15` 米
            "meters": round(total + extra, 3) if feasible else None, "splice_times": 0,
            "join_height_m": None, "join_width_m": None,
            "join_band_strips": 1 if feasible else None,
            "join_band_pieces": pieces,
            "join_band_extra_m": extra,
            "join_band_base_m": total if feasible else None,
            "reason": (
                f"净窗高 {window_height} − 门幅 {door} = {net_gap} 米 ≤ {join_band_max_gap} 米；"
                f"成品高+卷边 {need_h} 米 > 门幅 {door} 米（缺口 {height_gap} 米）"
                f"⇒ 接高布带：高 1 条（{join_band_strip_height} 米）、共 {pieces} 片"
                f"（ceil(用料 T {round(total, 3)} 米 ÷ 门幅 {door} 米)），"
                f"布带另加 {extra} 米 ⇒ 总用料 {round(total + extra, 3)} 米"
                if feasible else
                f"净窗高 {window_height} − 门幅 {door} = {net_gap} 米，"
                f"成品高+卷边 {need_h} 米（缺口 {height_gap} 米）⇒ 不满足接高布带条件"
                f"（须在加工项勾选「接高布带」、净缺口 ≤ {join_band_max_gap} 米且单幅装不下）"
            ),
        }

    def _fixed_width() -> Dict[str, Any]:
        return {
            "key": "fixed_width", "feasible": True,
            "meters": panels * need_h, "splice_times": panels - 1,
            "join_height_m": None, "join_width_m": None,
            "reason": (
                f"倒幅（定宽买高）：用料 {round(total, 3)} 米 ÷ 门幅 {door} 米"
                f" ⇒ {panels} 幅 × 幅长 {need_h} 米 = {round(panels * need_h, 3)} 米，"
                f"拼接 {panels - 1} 次"
            ),
        }

    def _fixed_width_join_width() -> Dict[str, Any]:
        gap = round(total - (panels - 1) * door, 3)
        feasible = panels >= 2 and _join_gap_ok(gap)
        return {
            "key": "fixed_width_join_width", "feasible": feasible,
            # 接宽那条 ≤0.1 米的布条来自**边角料、不另买布** ⇒ 用料只算 P−1 幅（裁定 5）
            "meters": (panels - 1) * need_h if feasible else None,
            # `max(0, …)`：P=1 时该候选本就不可行，拼接数只作**可读信息** —— 不得给出负数
            # （负数会污染选优排序，也会让契约订正 v1.2 的不变量在不可行候选上看起来自相矛盾）。
            "splice_times": max(0, panels - 2),
            "join_height_m": None, "join_width_m": gap if feasible else None,
            "reason": (
                f"倒幅 + 接宽：最后需要的一幅只差 {gap} 米 ≤ 上限 {MAX_JOIN_GAP_M} 米（门幅 {door} 米）"
                f" ⇒ 用 {panels - 1} 整幅 + 一条接宽布条顶掉第 {panels} 幅"
                f" ⇒ 省一整幅，用料 {round((panels - 1) * need_h, 3)} 米"
                if feasible else
                "倒幅 + 接宽不可行："
                + ("幅数 P=1，无第 P 幅可省" if panels < 2 else
                   f"T − (P−1)×D = {round(total, 3)} − {panels - 1}×{door}"
                   f" = {gap} 米 > 上限 {MAX_JOIN_GAP_M} 米（裁定 5）")
            ),
        }

    def _fixed_width_join_height() -> Dict[str, Any]:
        # 契约订正 v1.1 ②：倒幅下每幅**幅长按米购买、不受门幅上限约束** ⇒ 高方向不存在缺口，
        # 既不需要也无法接高 ⇒ **恒不可行**（保留在候选表里，用户裁定 3 要求系统逐个再算一遍）。
        # **不得**给它编一个用料公式。
        return {
            "key": "fixed_width_join_height", "feasible": False, "meters": None,
            "splice_times": panels - 1, "join_height_m": None, "join_width_m": None,
            "reason": (
                "倒幅下每幅幅长按米购买、不受门幅上限约束 ⇒ 高方向无缺口，无需也不能接高"
                f"（对比：定高买宽受门幅 {door} 米约束才有缺口）"
            ),
        }

    candidates = [
        _fixed_height(), _fixed_height_join_band(), _fixed_width(),
        _fixed_width_join_width(), _fixed_width_join_height(),
    ]
    order = {key: i for i, key in enumerate(_PLAN_CANDIDATE_KEYS)}
    manual = any(v is not None for v in (cutting_mode, splice_times, join_height_m, join_width_m))
    join_h = join_w = None
    join_band_strips: Optional[int] = None
    join_band_pieces: Optional[int] = None
    join_band_extra_m: Optional[float] = None
    join_band_base_m: Optional[float] = None
    join_band_reason: Optional[str] = None
    win_panels: Optional[int] = None
    win_splice: Optional[int] = None
    win_key: Optional[str] = None

    def _rank(c: Dict[str, Any]):
        """选优排序键（**本函数是唯一一份** —— `_auto_mode()` 与下方选优都必须调它）。

        顺位（用户 2026-09-22 裁定，母单 #5200 **契约 v1.3** 订正段）：
        **① 拼接次数最少 → ② 用料最少 → ③ 接高/接宽最少 → ④ 候选表顺序**。

        ⚠️ v1.1 曾把「用料最少」放在第 ①（**已按用户裁定对调**）：那会让
        「定高买宽可行、但倒幅用料更少」的算例去选倒幅 —— 省 0.6 米布却多 3 道**可见**拼缝
        + 3 道工序/计件（实证 `economy / D=3.2 / 宽 6.6 双开 / need_h=2.8`：
        旧序 ⇒ 倒幅 11.2 米拼 3 次；新序 ⇒ 定高买宽 11.8 米**零拼接**）。
        用户裁定原话：「**无拼接优先：定高买宽可行就用它**（与仓库既有自动规则一致）」
        —— 与 `resolve_fabric_plan`（issue #5013「定高买宽可行 ⇒ 用它」）同口径。
        """
        joins = sum(1 for k in ("join_height_m", "join_width_m") if c[k] is not None)
        if c.get("join_band_strips"):
            joins += 1
        return (c["splice_times"], round(c["meters"], 3), joins, order[c["key"]])

    def _auto_mode() -> str:
        """自动推导的加工类型（没显式给加工类型时沿用它）—— 与选优**同一份** `_rank`。"""
        feasible = [c for c in candidates if c["feasible"]]
        if not feasible:
            raise ValueError("没有任何候选方案可行（fail-closed，不给估算值）")
        return (
            CUTTING_MODE_FIXED_HEIGHT
            if min(feasible, key=_rank)["key"].startswith("fixed_height")
            else CUTTING_MODE_FIXED_WIDTH
        )

    def _implied_mode() -> tuple[str, Optional[str]]:
        """没显式给加工类型时，人工值**蕴含**的加工类型 + 该蕴含的**披露语**。

        ① 人工接宽 ⇒ 倒幅（定高买宽按宽买米、宽方向无缺口）；
        ② 人工接高 ⇒ 定高买宽（倒幅幅长按米买、高方向无缺口）；
        ③ **人工拼次 ≥ 1 ⇒ 倒幅** —— 零拼接的定高买宽**根本拼不起来**（买宽订单是一整幅布），
           故拼次 ≥ 1 已把加工类型蕴含为倒幅（这是#5200 裁定 4「拼接也允许人工加」的落点，
           不是另立口径）。只在**真的拼得起来**时这么定；`splice_times=0` 仍走自动择路。

        返回 `(mode, note)`：`note` = 上面三支**各自**的披露语（**同族同模板**：每条都写成
        「人工加了什么 ⇒ 蕴含哪个加工类型（为什么）」）；`None` ⇒ 没有被任何人工值蕴含
        （走 `_auto_mode()` 或显式 `cutting_mode`）。

        🔴 **issue #5287 ①a**：接高 / 接宽这两支**曾漏了披露**（只有拼次那支有 ⇒ `S1` 帧里
        商家看到「加工类型按人工值「定高买宽」逐字采用」，而他从没点过加工类型）。
        把披露与蕴含**放在同一支里一起返回**是**有意**的：两者同源 ⇒ 结构上不可能再出现
        「蕴含了却没说」；也正因此**不许**在下游按 mode 再拼一份 if-else（那就是第二份归属逻辑）。
        """
        if join_width_m is not None:
            return CUTTING_MODE_FIXED_WIDTH, (
                f"人工加接宽 {round(float(join_width_m), 3)} 米 ⇒ 蕴含倒幅"
                f"（定高买宽按宽买米、宽方向无缺口）"
            )
        if join_height_m is not None:
            return CUTTING_MODE_FIXED_HEIGHT, (
                f"人工加接高 {round(float(join_height_m), 3)} 米 ⇒ 蕴含定高买宽"
                f"（倒幅幅长按米购买、高方向无缺口）"
            )
        if splice_times is not None and splice_times >= 1:
            return CUTTING_MODE_FIXED_WIDTH, (
                f"人工拼 {splice_times} 次 ⇒ 蕴含倒幅（零拼接的定高买宽拼不起来）"
            )
        return cutting_mode or _auto_mode(), None

    if manual:
        # ── R7 人工覆盖：**逐字采用**，不再自动改判（裁定 4/6）──────────────────
        # 人工加 = 恒可行，但仍受 R1 的 0.1 上限与 R2 的零用料约束。
        if join_height_m is not None and not _manual_join_height_ok(round(float(join_height_m), 3)):
            raise ValueError(f"人工接高 join_height_m = {join_height_m} 米必须大于 0（用户自定义高度）")
        if join_width_m is not None and not _join_gap_ok(round(float(join_width_m), 3)):
            raise ValueError(
                f"人工 join_width_m = {join_width_m} 米超出上限 {MAX_JOIN_GAP_M} 米"
                f"（裁定 5：接宽只能最多接 {MAX_JOIN_GAP_M} 米）"
            )
        if join_height_m is not None and cutting_mode == CUTTING_MODE_FIXED_WIDTH:
            raise ValueError(
                "人工接高（join_height_m）只适用于「定高买宽」—— 倒幅下幅长按米购买、高方向无缺口，"
                "定宽买高 + 接高 是矛盾输入（不静默丢弃）"
            )
        if join_width_m is not None and cutting_mode == CUTTING_MODE_FIXED_HEIGHT:
            raise ValueError(
                "人工接宽（join_width_m）只适用于「定宽买高」（倒幅）—— 定高买宽按宽买米、宽方向无缺口，"
                "定高买宽 + 接宽 是矛盾输入（不静默丢弃）"
            )
        # 生效加工类型 + **它的来源**（显式 / 被哪个人工值蕴含 / 自动择路）—— 一次取全，
        # 免得「算了归属却没告知」。`_implied_mode()` 的前两支与这里原先的 if-else 逐值等价
        # （接宽 > 接高 > 拼次 ≥ 1 的优先级就是它的实现），故这不是口径变更、是**去掉第二份优先级**。
        effective_mode, implied_note = _implied_mode()
        if effective_mode == CUTTING_MODE_FIXED_HEIGHT:
            if splice_times:
                raise ValueError(
                    f"加工类型「{CUTTING_MODE_FIXED_HEIGHT}」是买宽订单、零拼接 ⇒ 拼次只能是 0"
                    f"（收到 {splice_times}）"
                )
            win_splice = 0
            win_meters = total
            # 改单回填会带显式 cutting_mode；接高布带仍是加工项勾选的结果，不能因人工覆盖分支丢掉。
            if join_band_requested and join_height_m is None:
                band = next(c for c in candidates if c["key"] == "fixed_height_join_band")
                if band["feasible"]:
                    join_band_strips = band["join_band_strips"]
                    join_band_pieces = band["join_band_pieces"]
                    join_band_extra_m = band["join_band_extra_m"]
                    join_band_base_m = band["join_band_base_m"]
                    join_band_reason = band["reason"]
                    win_meters = band["meters"]
        else:
            if splice_times is not None and not 0 <= splice_times <= 3:
                raise ValueError(
                    f"人工拼次 splice_times 必须在 0~3 之间（收到 {splice_times}）"
                    "—— 工序库与纸表没有「拼4次」（R5，不发明口径）"
                )
            win_splice = panels - 1 if splice_times is None else int(splice_times)
            win_panels = win_splice + 1
            win_meters = win_panels * need_h
        join_h = None if join_height_m is None else round(float(join_height_m), 3)
        join_w = None if join_width_m is None else round(float(join_width_m), 3)
    else:
        # ── 选优：**① 拼接次数最少 → ② 用料最少 → ③ 接高/接宽最少 → ④ 候选表顺序**（v1.3）──
        feasible = [c for c in candidates if c["feasible"]]
        if not feasible:
            # R6：全部候选不可行 ⇒ fail-closed，不静默兜底、不给估算值
            return {
                "cutting_mode": None, "door_width": door, "panels": None, "splice_times": None,
                "splice_option": None, "join_height_m": None, "join_width_m": None,
                "join_band_strips": None, "join_band_pieces": None,
                "join_band_extra_m": None, "join_band_base_m": None, "join_band_reason": None,
                "meters": None, "auto": True,
                "reason": (
                    f"全部候选不可行（门幅 {door} 米 / 成品高 {need_h} 米 / 用料 T {round(total, 3)} 米）"
                    f" ⇒ fail-closed，不给估算值（裁定 5 / R6）"
                ),
                "candidates": candidates, "notices": notices,
            }

        win = min(feasible, key=_rank)
        win_key = win["key"]
        # `panels`（契约 §四）= 倒幅分幅数 P；定高买宽 ⇒ null。
        # `splice_times` = **实际拼接次数** = `panels − 1`（契约 §四 的顶格定义）；接宽方案少拼一次
        # （接宽那条布条顶掉了第 P 幅与前面几幅之间的**一次**拼接）⇒ `P − 2`。
        effective_mode, win_panels, win_splice = {
            "fixed_height": (CUTTING_MODE_FIXED_HEIGHT, None, 0),
            "fixed_height_join_band": (CUTTING_MODE_FIXED_HEIGHT, None, 0),
            "fixed_width": (CUTTING_MODE_FIXED_WIDTH, panels, panels - 1),
            # 契约订正 v1.2：`panels` **恒等于「实际买布幅数」** —— 接宽方案下第 P 幅被一条
            # ≤0.1 米的接宽布条顶掉 ⇒ 实际只买 `P − 1` 幅（不得写成几何 `P`：界面会显示「P 幅」
            # 而商家只为 `P−1` 幅付钱 = 同一件事两处口径）。
            # ⇒ 不变量：`splice_times == panels − 1` 对**任何**返回值都成立。
            "fixed_width_join_width": (CUTTING_MODE_FIXED_WIDTH, panels - 1, panels - 2),
        }[win_key]
        win_meters = win["meters"]
        join_h, join_w = win["join_height_m"], win["join_width_m"]
        join_band_strips = win.get("join_band_strips")
        join_band_pieces = win.get("join_band_pieces")
        join_band_extra_m = win.get("join_band_extra_m")
        join_band_base_m = win.get("join_band_base_m")
        join_band_reason = win.get("reason") if join_band_pieces is not None else None

    # ── 拼N次（R3/R5）：N = 实际拼接次数，**用单色公式**（调用方传进来的 T 本就是单色口径）──
    # ⚠️ `MIXED_COLOR_PATCH_METERS_BY_TIMES` 是**拼色款式**的每折吃布系数，与「拼N次」**是两件事**
    # （用户 2026-09-22 裁定 2 逐字区分）⇒ 这里**一个字都不加**。
    splice_option = splice_option_for(win_splice)
    if win_splice is not None and win_splice >= 4:
        notices.append(
            f"拼接 {win_splice} 次：工序库与纸表只登记到「拼3次」⇒ splice_option 为 null，"
            f"该单需人工处理（R5，不发明「拼{win_splice}次」）"
        )
    if style == STYLE_MIXED and (win_splice or 0) >= 1:
        # R4（裁定 1）：「如果出现要拼几次的情况，那只能单色」⇒ 显式冲突告知，**不静默改款式**。
        notices.append(
            f"款式为「{STYLE_MIXED}」但本次需要拼接 {win_splice} 次 —— 出现拼接时款式只能是单色"
            f"（用户 2026-09-22 裁定 1）⇒ 请人工裁定改款式或改门幅；系统不静默改款式（款式影响钱）。"
        )

    if manual:
        # 🔴 **归属必须与事实一致**（issue #5287 ①a / 判据 1、2）：`cutting_mode` 为空时
        # **不得**写出「加工类型按人工值「<推导值>」逐字采用」—— 那是把**引擎推导值**断言成
        # **人工值**（`S1` / `S4` 两帧的形态）。三态各写各的：
        # ① 显式给了 `cutting_mode` ⇒ 人工值就是它；② 未给、但被人工值蕴含 ⇒ 写清是**蕴含**的；
        # ③ 未给、也没被蕴含（如只人工指定 `splice_times=0`）⇒ 沿用自动择路。
        if cutting_mode is not None:
            mode_clause = f"加工类型按人工值「{cutting_mode}」逐字采用"
        elif implied_note is not None:
            mode_clause = f"加工类型未人工指定 ⇒ 由人工值蕴含为「{effective_mode}」"
        else:
            mode_clause = f"加工类型未人工指定 ⇒ 沿用系统推导的「{effective_mode}」"
        reason = (
            f"人工覆盖（裁定 4/6）：{mode_clause}"
            f"（门幅 {door} 米 / 成品高 {need_h} 米 / 用料 T {round(total, 3)} 米），系统不再自动改判"
        )
        if join_h is not None:
            reason += f"；人工加接高 {join_h} 米（用户自定义高度，不参与算料）"
        if join_band_pieces is not None:
            reason += f"；接高布带由加工项触发（另加 {join_band_extra_m} 米）"
        if join_w is not None:
            reason += (
                f"；人工加接宽 {join_w} 米（≤ 上限 {MAX_JOIN_GAP_M} 米，不参与算料）"
                f"—— ⚠️ 人工接宽不自动省幅（R7 逐字采用人工值）：本次用料 = "
                f"{win_panels} 幅 × 幅长 {need_h} 米；若要按「省一整幅」算，"
                f"请把拼次显式改为 {max(0, (win_panels or 0) - 1)} 次"
            )
        if cutting_mode == CUTTING_MODE_FIXED_WIDTH and splice_times is not None:
            reason += f"；人工指定拼 {win_splice} 次"
        # ── 「未显式给加工类型，但人工值蕴含了它」**必须显式披露**（issue #5287 ①a / 判据 1）──
        # 与上一支**同族同模板**：`未显式给加工类型，但<人工加了什么> ⇒ 蕴含<哪个加工类型>（为什么）`
        # （逐字先例 = `S3` 帧那条「…人工拼 2 次 ⇒ 蕴含**倒幅**…」）。
        # ⚠️ 只在**人工值真的决定了**加工类型时才说 —— `cutting_mode` 为空，或显式值**被蕴含值取代**
        # （后者 = `S4` 帧：显式「定高买宽」+ 拼 2 次 ⇒ 实际按「定宽买高」算，原文却写「按人工值
        # 「定宽买高」逐字采用」）。显式值恰好等于蕴含值时「人工值…」那句已经说清，不再重复。
        if implied_note is not None and (cutting_mode is None or effective_mode != cutting_mode):
            reason += (
                f"；未显式给加工类型，但{implied_note}"
                if cutting_mode is None
                else f"；{implied_note}"
            )
            if cutting_mode is not None:
                reason += (
                    f" ⇒ 人工加工类型「{cutting_mode}」被蕴含值取代，实际按「{effective_mode}」算"
                )
    else:
        reason = (
            "自动推导（候选按「拼接最少 → 用料最少 → 接高接宽最少 → 表序」选优）："
            f"选定 {win_key} —— "
            + next(c for c in candidates if c["key"] == win_key)["reason"]
        )

    return {
        "cutting_mode": effective_mode,
        "door_width": door,
        "panels": win_panels,
        "splice_times": win_splice,
        "splice_option": splice_option,
        "join_height_m": join_h,
        "join_width_m": join_w,
        "join_band_strips": join_band_strips,
        "join_band_pieces": join_band_pieces,
        "join_band_extra_m": join_band_extra_m,
        "join_band_base_m": join_band_base_m,
        "join_band_reason": join_band_reason,
        "meters": round(win_meters, 3) if win_meters is not None else None,
        "auto": not manual,
        "reason": reason,
        "candidates": candidates,
        "notices": notices,
    }


def resolve_craft_calc_config(config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """配置对象 → 校验后的完整配置（缺省键回落到 `DEFAULT_CRAFT_CALC_CONFIG`）。

    **fail-closed**：配置来自商家（**不可信输入**）⇒ 非法值**显式报错**，
    **不得**静默回退默认值（静默 = 算错钱且无人知道）。校验项：

    - 数值键：`per_fold_single` 必须 > 0；其余（余量 / `min_fullness` / `hem_margin` / 进位步长 /
      两个超阈）允许 **0**（issue #7548：0 = 不留边 / 关闭护栏 / 不进位 / 全部按超额），负数仍拒；
    - `per_fold_mixed_times` 的键必须是**正整数**、值必须 > 0；
    - `tiers` 非空，且每档 `fullness` > 0；
    - `default_formula` 必须是已登记的公式名。

    返回的是**新字典**（嵌套字典也拷贝）⇒ 调用方改它不会污染模块级默认配置。
    """
    merged: Dict[str, Any] = {**DEFAULT_CRAFT_CALC_CONFIG, **(config or {})}
    for key in _POSITIVE_CONFIG_KEYS:
        value = merged.get(key)
        if not isinstance(value, (int, float)) or isinstance(value, bool) or value <= 0:
            raise ValueError(f"算料配置 {key} 必须是正数（收到 {value!r}）")
    for key in _NON_NEGATIVE_CONFIG_KEYS:
        value = merged.get(key)
        if not isinstance(value, (int, float)) or isinstance(value, bool) or value < 0:
            raise ValueError(f"算料配置 {key} 必须是非负数（0 允许、负数不行；收到 {value!r}）")
    mixed = merged.get("per_fold_mixed_times")
    if not isinstance(mixed, dict) or not mixed:
        raise ValueError(f"算料配置 per_fold_mixed_times 必须是非空映射（收到 {mixed!r}）")
    for times, per_fold in mixed.items():
        if not isinstance(times, int) or isinstance(times, bool) or times <= 0:
            raise ValueError(f"算料配置 per_fold_mixed_times 的拼次必须是正整数（收到 {times!r}）")
        if not isinstance(per_fold, (int, float)) or isinstance(per_fold, bool) or per_fold <= 0:
            raise ValueError(f"算料配置 per_fold_mixed_times[{times}] 必须是正数（收到 {per_fold!r}）")
    tiers = merged.get("tiers")
    if not isinstance(tiers, dict) or not tiers:
        raise ValueError(f"算料配置 tiers 必须是非空映射（收到 {tiers!r}）")
    for name, tier in tiers.items():
        fullness = (tier or {}).get("fullness") if isinstance(tier, dict) else None
        if not isinstance(fullness, (int, float)) or isinstance(fullness, bool) or fullness <= 0:
            raise ValueError(f"算料配置 tiers[{name}].fullness 必须是正数（收到 {fullness!r}）")
    formula = merged.get("default_formula")
    if formula not in FORMULA_LABELS:
        raise ValueError(
            f"算料配置 default_formula 必须是 {'/'.join(sorted(FORMULA_LABELS))} 之一（收到 {formula!r}）"
        )
    return {**merged, "per_fold_mixed_times": dict(mixed),
            "tiers": {k: dict(v) for k, v in tiers.items()}}


def ceil_to_step(value: float, step: float) -> float:
    """**向上进位**到 `step` 的整数倍（用料米数保留一位小数 = `ceil(x*10)/10`）。

    issue #4527 判据 3：截断 / 四舍五入 ⇒ 红（用料只许向上，不许抹零）。

    ⚠️ 二进制噪声：`2.3 * 10 == 22.999999999999996`、`13.3 * 10 == 133.00000000000003`
    —— 若直接 `ceil`，前者会被当成「要进位」（纸表 12.3 → 12.4）。故先用
    `round(..., 9)` 把 1e-9 级的表示误差吸掉，**再**进位（1e-9 米 = 1 纳米，物理上无意义）。

    🔴 `step == 0` ⇒ **不进位**（原值返回，同样只吸 1e-9 级噪声）—— 用户 2026-10-23 裁定
    「都允许设置为0」（issue #7548）：商家把「用料进位步长」设 0 就是「我不要求按 0.1 米进位」。
    负数仍是配置错误（写面已拒，引擎也 fail-closed）。
    """
    if step < 0:
        raise ValueError(f"进位步长不能为负数（收到 {step}）")
    if step == 0:
        return round(value, 9)
    units = round(value / step, 9)
    return round(math.ceil(units) * step, 9)


def margin_for_open_count(open_count: int = 1, config: Optional[Dict[str, Any]] = None) -> float:
    """打开方式开数 → 侧边余量（米）：单开 0.2 / 多开 0.3（**总**余量，非每片；见 `per_panel_margin`）。"""
    cfg = config or DEFAULT_CRAFT_CALC_CONFIG
    return cfg["margin_single"] if open_count <= 1 else cfg["margin_multi"]


def mixed_margin_for_open_count(
    open_count: int = 1,
    config: Optional[Dict[str, Any]] = None,
) -> float:
    """拼色**主布**的余量（米）：单开读 `margin_mixed_single`、多开读 `margin_mixed_multi`。

    🔴 **单开与多开是两套参数**（用户 2026-10-23 逐字：「单开和对开的参数不太一样，在参数上要体现出来」）——
    与 `margin_single` / `margin_multi` 并列、各自可改，**不是**从单色余量减一个固定值推导出来的。
    默认值 = 纸表读数（单开 0.15 / 对开 0.20；四开与对开同键，与单色的余量口径一致）。
    """
    cfg = config or DEFAULT_CRAFT_CALC_CONFIG
    return cfg["margin_mixed_single"] if open_count <= 1 else cfg["margin_mixed_multi"]


def per_panel_margin(
    open_count: int = 1,
    config: Optional[Dict[str, Any]] = None,
    margin_total: Optional[float] = None,
) -> float:
    """打开方式开数 → **每片**余量（米）= 总余量 ÷ 开数。

    逐片口径（issue #4527）要求 `总用料 = 每片用料 × 开数` 成立。余量是**整幅窗帘**的包边量
    （单开：两侧包边各 10cm；多开：每片外侧包边 10cm + 内侧对缝 5cm —— 真值源 §8），
    若**每片都加满**再乘开数，等于把包边量按开数翻倍（6.6m 双开 13.3 → 13.6 米，
    改钱且无依据）⇒ 每片余量取 `总余量 ÷ 开数`，使 `每片 × 开数` 与既有的总余量**逐值一致**。

    `margin_total` 非 None ⇒ 用调用方给的总余量（拼色主布 = `mixed_margin_for_open_count`，
    issue #7560）—— 除的仍是**开数**，逐片口径不变。
    """
    total = margin_for_open_count(open_count, config) if margin_total is None else margin_total
    return total / open_count


def mixed_patch_meters(
    style: Optional[str] = None,
    special_options: Optional[List[str]] = None,
    config: Optional[Dict[str, Any]] = None,
) -> float:
    """款式/拼次 → **配布长度**（米）；`0.0` = 这一单没有配布（非拼色 / 没给拼次 / 拼次未登记）。

    口径（用户 2026-10-23 裁定，issue #7560；纸表表头「拼色下料 1个折 0.65 / 2个折 1.2」）：
      · `style=拼色` 且特殊选项含**纸表已登记的拼次** `拼1次` / `拼2次` ⇒ 0.65 / 1.2 米（整幅一次）；
      · 其余 ⇒ 0.0（主布仍按单色每折公式走）。

    ⚠️ **纸表未登记的拼次**（如 `拼3次`）**不在此静默兜底** —— 本函数只负责「有登记就取它」，
    **缺口判定由调用方显式做**（`mixed_patch_gap`），以免把「未登记」与「单色」混成同一个数。
    """
    cfg = config or DEFAULT_CRAFT_CALC_CONFIG
    if style != STYLE_MIXED:
        return 0.0
    for option in special_options or []:
        times = mixed_times(option)
        if times in cfg["per_fold_mixed_times"]:
            return float(cfg["per_fold_mixed_times"][times])
    return 0.0


def mixed_patch_gap(
    special_options: Optional[List[str]] = None,
    config: Optional[Dict[str, Any]] = None,
) -> Optional[str]:
    """拼色下**未登记配布长度**的拼次（如 `拼3次`）→ 该选项名；无缺口 → None。

    判据与配布表**同源**：`mixed_times` 解析得出拼次 N，而 N 不在配置的
    `per_fold_mixed_times` 里 ⇒ 缺口。**没有**平行的「未登记清单」可漂移
    （改一处忘一处 = 将来加 `拼4次` 时静默退回单色口径 ⇒ 少算用料）。

    为什么不猜：纸表表头只有「1个折 0.65 / 2个折 1.2」两行，`拼3次` 是**表外**项
    ⇒ 插值（0.65→1.2 线性外推）或退回单色 0.25 都是**发明口径**。调用方据此 fail-closed。
    """
    cfg = config or DEFAULT_CRAFT_CALC_CONFIG
    for option in special_options or []:
        times = mixed_times(option)
        if times is not None and times not in cfg["per_fold_mixed_times"]:
            return option
    return None


def explicit_accessories(
    accessories: Optional[List[Dict[str, Any]]] = None,
) -> tuple[List[Dict[str, Any]], float]:
    """顾客**显式**选定的辅料 → (报价明细行, 合计金额)。

    口径（issue #4118，以 #3005 为准）：辅料**只认显式入参** —— 数量、单价必须由调用方给出；
    **不得**由面料米数推导（「每米布 6 个圈」这种密度已随 #3005 回滚，见
    docs/curtain-fabric-quote-rules.md §5：加工费按米打包、圈的成本已含在按米单价里）。

    这正是「允许偏离 vs 编造/推导」的分界（同 #4011 口径纪律）：顾客说「再单独买 40 个圈」
    ⇒ 如实计入；顾客没说 ⇒ 一个都不加，也不替他按米数推算。

    Args:
        accessories: [{"name": "罗马圈", "quantity": 40, "unit_price": 1.5, "unit": "个"}, ...]
                     （unit 可选，默认「个」）

    Returns:
        (明细行 list, 合计金额)

    Raises:
        ValueError: 缺名称 / 缺数量或单价 / 数量非正 / 单价为负（fail-closed：
                    既不猜默认值，也不静默丢弃顾客的显式选择）。
    """
    rows: List[Dict[str, Any]] = []
    total = 0.0
    for idx, item in enumerate(accessories or [], start=1):
        if not isinstance(item, dict):
            raise ValueError(f"第 {idx} 项辅料格式不对：应为对象（含 name/quantity/unit_price）")
        name = str(item.get("name") or "").strip()
        if not name:
            raise ValueError(f"第 {idx} 项辅料缺少名称（name）")
        try:
            quantity = float(item["quantity"])
            unit_price = float(item["unit_price"])
        except (KeyError, TypeError, ValueError):
            raise ValueError(
                f"辅料「{name}」必须同时给出 quantity（数量）与 unit_price（单价）——"
                "辅料数量由顾客显式给出，系统不按面料米数推导"
            ) from None
        if quantity <= 0:
            raise ValueError(f"辅料「{name}」数量须大于 0（收到 {quantity}）")
        if unit_price < 0:
            raise ValueError(f"辅料「{name}」单价不能为负（收到 {unit_price}）")
        unit = str(item.get("unit") or "个")
        cost = quantity * unit_price
        rows.append({
            "name": name,
            "detail": f"{quantity:g}{unit} × ¥{unit_price:g}/{unit}",
            "cost": round(cost, 2),
        })
        total += cost
    return rows, total


def _require_min_fullness(fullness: float, config: Dict[str, Any]) -> None:
    """褶倍**护栏**（唯一实现）：低于 `min_fullness` ⇒ fail-closed（可配但**不可关**）。

    倍数法（`build_quote` 的 `fullness` 分支，issue #7649）与褶数法（{@link derive_pleat_count}）
    **同一把尺子**：两处各写一份判定的后果 = 同一份 `tiers` 配置在两条公式下结论不一致
    （一条 400、一条静默放行）。
    """
    if fullness < config["min_fullness"]:
        raise ValueError(
            f"褶皱倍数 {fullness} 低于行业下限 {config['min_fullness']}，影响美观，请选择更高倍数档位"
        )


def derive_pleat_count(
    width: float,
    fullness: float,
    open_count: int = 1,
    config: Optional[Dict[str, Any]] = None,
    margin_total: Optional[float] = None,
) -> tuple[int, str]:
    """倍数意图 → 褶数实现（按开数取整：对开偶数 / 四开 4 的倍数）。

    褶数按**单色每折吃布**（`per_fold_single`，默认 0.25）反算 —— 这是既有口径（issue #4421），
    **本包不改**：拼色只改「每折吃布」这一项（`calculate_fabric_by_pleats` 的 `per_fold`），
    褶数仍是 52（改褶数 = 改既有的拼色数值 34.1 / 62.7 米，属改钱、不在本包）。

    红线：fullness < `min_fullness`（默认 1.5，护栏，可配但**不可关**）拒绝。
    Returns: (褶数, 告警) — 告警非空表示做过取整调整。
    """
    cfg = config or DEFAULT_CRAFT_CALC_CONFIG
    _require_min_fullness(fullness, cfg)
    # 余量：单色走 `margin_single` / `margin_multi`；拼色由调用方传 `margin_total`
    # （= `mixed_margin_for_open_count`）—— **算折数用的余量与算用料用的余量必须同一个**
    # （否则公式串里的推导链与末段用料对不上，issue #7560 实测：串里印 0.2、折数却按 0.3 反算）
    margin = margin_for_open_count(open_count, cfg) if margin_total is None else margin_total
    pleats = int(round((width * fullness - margin) / cfg["per_fold_single"]))
    pleats = max(pleats, open_count)
    if open_count > 1:
        adjusted = math.ceil(pleats / open_count) * open_count
    else:
        adjusted = pleats
    warning = (
        f"褶数 {pleats} 无法被开数 {open_count} 整除，已取最近可行 {adjusted} 折"
        if adjusted != pleats else ""
    )
    return adjusted, warning


def calculate_fabric_by_pleats(
    pleat_count: int,
    open_count: int = 1,
    source: str = "formula",
    width: Optional[float] = None,
    per_fold: Optional[float] = None,
    config: Optional[Dict[str, Any]] = None,
    patch_meters: float = 0.0,
    margin_total: Optional[float] = None,
) -> tuple[float, str, dict]:
    """褶数法算料（**逐片**口径，issue #4527）：总用料 = 每片用料 × 开数。

    每片用料 = `per_fold`（每折吃布，米）× 每片褶数 + `per_panel_margin`（每片余量，米）；
    每片褶数 = 总褶数 ÷ 开数。**每片余量 = 总余量 ÷ 开数** ⇒ `每片 × 开数` 与既有的
    「`per_fold × 总褶数 + 总余量`」**逐值一致**（不改钱；见 `per_panel_margin` 的口径说明）。

    `per_fold` = 每折吃布（米）：缺省 `per_fold_single`。**拼色不改每折吃布**（issue #7560：
    四列纸表斜率同为 0.25）—— 拼色改的是**余量**（`margin_total` 传
    `mixed_margin_for_open_count`）与另加的**配布**（`patch_meters` 传 `mixed_patch_meters`）。

    用料米数**向上进位**到 `meters_rounding_step`（默认 0.1，issue #4527 判据 3）——
    进位在**总用料**上做一次，**不得**先对每片进位再乘开数（那会多算 ≤ 0.2 米）。

    开数不可整除时自动取最近可行褶数并告警。
    Returns: (用料米数, 告警, 褶数信息 dict)
    """
    cfg = config or DEFAULT_CRAFT_CALC_CONFIG
    warning = ""
    if open_count > 1 and pleat_count % open_count != 0:
        adjusted = math.ceil(pleat_count / open_count) * open_count
        warning = f"褶数 {pleat_count} 无法被开数 {open_count} 整除，已取最近可行 {adjusted} 折"
        pleat_count = adjusted
    coefficient = cfg["per_fold_single"] if per_fold is None else per_fold
    margin = margin_for_open_count(open_count, cfg) if margin_total is None else margin_total
    per_panel_pleats = pleat_count // open_count if open_count > 1 else pleat_count
    margin_per_panel = per_panel_margin(open_count, cfg, margin_total=margin)
    per_panel_meters = coefficient * per_panel_pleats + margin_per_panel
    # 配布（拼色）是**整幅一次**的定长，不与开数相乘（纸表表头未按开数区分 —— issue #7560 边界）
    meters = ceil_to_step(per_panel_meters * open_count + patch_meters,
                          cfg["meters_rounding_step"])
    info = {
        "pleat_count": pleat_count,
        "per_panel_pleats": per_panel_pleats,
        "per_panel_meters": round(per_panel_meters, 4),
        "open_count": open_count,
        "margin": margin,
        "per_fold": coefficient,
        "patch_meters": round(patch_meters, 4),
        "source": source,
    }
    if width:
        info["fullness_actual"] = round(meters / width, 2)
    return meters, warning, info


def aggregate_by_fabric(positions: List[Dict[str, Any]]) -> Dict[str, float]:
    """按货号-色号汇总用料（采购/套裁视图）。

    Args:
        positions: [{fabric_code, meters}, ...]
    Returns: {fabric_code: 合计米数}
    """
    agg: Dict[str, float] = {}
    for p in positions:
        code = p.get("fabric_code") or "未指定"
        agg[code] = round(agg.get(code, 0.0) + float(p.get("meters", 0.0)), 2)
    return agg


# ── 自动特征（超高 / 超宽 / 倒幅）：**服务端判定**（issue #4976 包 1a）────────────────────
# 用户 2026-09-21 裁定 B：「**判定移到服务端**」（前端只展示服务端结论）——
# 前端本地判定实现 `detectAutoFeatures` 已随 issue #5035 删除 ⇒ 本函数是**唯一**真值源。
#
# 🔴 **2026-09-22 改判（issue #5130，用户裁定 D1 / D2 / D3 / D7 / D10 / D11）**：
# 判据由「与**门幅**比」（几何层）换成「与**企业阈值参数**比」：
#   `净窗宽 > oversize_width_threshold` ⇒ `超宽`；`净窗高 > oversize_height_threshold` ⇒ `超高`；
#   `倒幅` **不变**（加工类型 = `定宽买高`，唯一推导）。
# 三条既有裁定一并**退役**（D10，改判留档 —— 旧文字不删，让后人看得见口径变过）：
#   · **#4661「按加工类型分流」退役**：绝对阈值与加工类型无关，且两者**可同时为真**
#     ⇒ 旧口径「定高买宽 ⇒ 只判超高；定宽买高 ⇒ 只判超宽；缺省 / 表外 ⇒ 都不判」失效；
#     新口径：`超宽` / `超高` **一律照判**，`倒幅` 仍只在 `定宽买高` 时产出。
#   · **#4662「超宽须含褶倍」退役**：新判据不含褶倍（也不含任何宽方向余量）。
#   · **#4877「判定面：缺门幅不判」退役**：新判据**不读门幅** ⇒ 该 SKU 未维护门幅不再让它们判不了；
#     门幅仍是**几何层**输入（用料 / 加工类型 / 门幅规则面），那一层**一字未动**。
# ⇒ 入参据此**收窄**（D11）：退役 `fabric_width` 与 `fullness`（新判据不再读）；`cutting_mode` **保留**
#   —— 它是 `倒幅` 的**唯一**依据，而 `倒幅` 是加工费组合键成员（issue #4592：「倒幅是需要的」）。
#
# ⚠️ 宽方向的 `SIDE_MARGIN` / `side_margin` 已**整体退场**（用户 2026-09-21 裁定，issue #5030）
# —— 判据里不再有任何宽方向余量（订单宽 = 净窗宽，成品宽 = 净窗宽）。

#: 加工类型 `定高买宽` —— 几何层：**高**方向受门幅约束（特征面 `超高` 已改走绝对阈值）
CUTTING_MODE_FIXED_HEIGHT = "定高买宽"
#: 加工类型 `定宽买高` —— **宽**方向受门幅约束（分幅）⇒ 只判 `超宽`（+ `倒幅`）
CUTTING_MODE_FIXED_WIDTH = "定宽买高"


def _meters_for_reason(value: float, door_width: float) -> float:
    """提示文案里的米数：取整到毫米；**只有「取整把严格大于抹平了」**这一种情况才给全精度。

    与（已随 issue #5035 退场的）前端 `craft-auto-features.ts::metersForReason` 同款 ——
    否则商家看到的是「2.8 米 > 门幅 2.8 米」这种**自相矛盾的依据**（判据要能自证）。
    今天唯一的消费点 = `detect_auto_feature_notices` 的几何矛盾提示（issue #5130 后只剩它）。
    """
    rounded = round(value, 3)
    return rounded if (rounded > door_width or value <= door_width) else value


def detect_auto_features(
    window_width: Optional[float],
    window_height: Optional[float],
    cutting_mode: Optional[str] = None,
    config: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, str]]:
    """系统**自动推算**的特征（`超高` / `超宽` / `倒幅`）—— issue #4976 包 1a；**issue #5130 改判**。

    这三项会**进加工费组合键**（商家按「韩褶+超宽+定型」这类组合配价 —— 目录名 2026-09-28 由
    ERP 写法「韩折」统一为「韩褶」，见 db/migration/V139），所以判定必须唯一：
    本函数是**服务端**的判定实现（用户裁定 B），前端退场后它就是唯一真值源。

    🔴 **2026-09-22 改判（issue #5130，用户裁定 D1 / D2 / D3 / D7 / D10 / D11）**：
    判据由「与**门幅**比」换成「与**企业阈值参数**比」（`D3` = 替换）：

    - `超宽` ⟺ **净窗宽 > `oversize_width_threshold`**（默认 = 常量 `OVERSIZE_WIDTH_THRESHOLD`）；
    - `超高` ⟺ **净窗高 > `oversize_height_threshold`**（默认 = 常量 `OVERSIZE_HEIGHT_THRESHOLD`）；
    - `倒幅` ⟺ `cutting_mode == 定宽买高`（**不变** —— 它是本函数保留 `cutting_mode` 的唯一理由）。

    三条既有裁定随之**退役**（`D10`，改判留档）：

    - **#4661「按加工类型分流」退役** —— 绝对阈值与加工类型无关，且两者**可同时为真**
      ⇒ 旧口径「`定高买宽` ⇒ 只判超高 / `定宽买高` ⇒ 只判超宽 / **缺省 / 表外 ⇒ 都不判**」失效。
      新口径：`超宽` / `超高` **一律照判**（只看净窗宽 / 净窗高与阈值）；缺省 / 表外加工类型下
      结果为「超高 / 超宽 照判、无 `倒幅`」。
    - **#4662「超宽须含褶倍」退役** —— 新判据是 `净窗宽 > 阈值`，**不含褶倍**。
    - **#4877（**判定面**：门幅无缺省值 ⇒ 缺门幅不判）退役** —— 新判据**不读门幅**。
      门幅仍是**几何层**输入（`resolve_fabric_plan` / 用料 / 门幅规则面），**那一层一字未动**。

    Args:
        window_width: **净窗宽**（米）；`None` ⇒ **不判超宽**（不回落任何默认值）
        window_height: **净窗高**（米）；`None` ⇒ **不判超高**（不回落任何默认层高）
        cutting_mode: 加工类型（`定高买宽` / `定宽买高`）—— **只用于推导 `倒幅`**；
            缺省 / 表外 ⇒ 无 `倒幅`（`超宽` / `超高` 照判，见上）
        config: 租户级算料配置（两个阈值取自它；缺省 ⇒ 引擎默认值 = `6 / 4`，用户裁定 `D7`）

    Returns:
        `[{"name", "source", "reason"}, ...]`：顺序恒为 `超宽 → 超高 → 倒幅` 中命中的那些；
        **空列表 = 不判**（不是「没算」—— `build_quote` 的该键**恒在**）。

    ⚠️ **判据是客户口径 + 工艺分档，非 ERP 实证** ⇒ 一律标 `source="推算"`（与前端同口径）。
    ⚠️ **不读 `fabric_width` / `fullness`**（`D11` 签名收窄）：它们残留的消费点只在**几何层**，
    本函数连参数都不再收 —— 留着已无消费者的入参就是死参数（同族先例：issue #5030 的 `side_margin`）。
    """
    cfg = resolve_craft_calc_config(config)
    features: List[Dict[str, str]] = []
    # 🔴 判据 = **净窗宽 / 净窗高 与企业阈值参数比**（严格大于；等于阈值不判）——
    # 与门幅、褶倍、加工类型**全无关**（#4661 / #4662 / #4877 三条判定面裁定已退役，见 docstring）。
    # 顺序**恒为** 超宽 → 超高 → 倒幅（加工费组合键的归一化另在服务端做，但这里保持稳定顺序）。
    if window_width is not None and window_width > cfg["oversize_width_threshold"]:
        features.append({
            "name": "超宽",
            "source": "推算",
            "reason": (
                f"净窗宽 {window_width} 米 > "
                f"超宽阈值 {cfg['oversize_width_threshold']} 米"
            ),
        })
    if window_height is not None and window_height > cfg["oversize_height_threshold"]:
        features.append({
            "name": "超高",
            "source": "推算",
            "reason": (
                f"净窗高 {window_height} 米 > "
                f"超高阈值 {cfg['oversize_height_threshold']} 米"
            ),
        })
    if cutting_mode == CUTTING_MODE_FIXED_WIDTH:
        # 倒幅只取决于加工类型（与窗宽 / 窗高 / 门幅 / 褶倍都无关）——
        # 保留 `cutting_mode` 入参的**唯一**理由（#4592：「倒幅是需要的」，它进组合键）。
        features.append({
            "name": "倒幅",
            "source": "推算",
            "reason": f"加工类型 = {CUTTING_MODE_FIXED_WIDTH}",
        })
    return features


#: 提示（notice）类别 —— ⚠️ **不是特征**：不进 `AUTO_FEATURE_NAMES`、不进加工费组合键。
#: 🔴 **issue #5130 改判：只剩这一条** —— `missing-door-width` 与 `missing-fullness` 已**退役**
#: （它们的文案在新判据下是**假话**：「未维护门幅 ⇒ 超高/超宽都判不了」/「缺褶倍 ⇒ 未判超宽」）；
#: 「门幅未维护」的告知改由**门幅规则面**（`door-width-plan` 端点 + 下单页徽标）承担。
NOTICE_CUTTING_MODE_CONFLICT = "cutting-mode-conflict"


def _num(value: float) -> str:
    """数字 → 与**前端模板串逐字一致**的文本（issue #5036 迁移期等价性）。

    JS `` `${2.0}` `` → ``2``，而 Python ``f"{2.0}"`` → ``2.0`` —— 直接用 f-string 会让
    「同一输入的提示文案」在迁移前后**字面不同**（`#4976` 复核时实测过这条漂移：包 1a 那句
    「与下单页同一句」**旧值从未相等**）。提示搬到服务端后商家看到的就是引擎这句 ⇒ 必须钉住。

    ⚠️ 只服务**提示文案**（`cutting-mode-conflict`）；`detect_auto_features` 的判定依据用
    **普通 f-string**（它的措辞本来就不同，且前端没有对应实现可逐字对齐 —— issue #5130 起
    判定依据写的是「净窗宽 … > 超宽阈值 …」，与旧的「… > 门幅 …」不是同一句）。
    """
    number = float(value)
    return str(int(number)) if number == int(number) else repr(number)


def detect_auto_feature_notices(
    window_height: Optional[float],
    fabric_width: Optional[float],
    cutting_mode: Optional[str] = None,
    config: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, str]]:
    """系统识别的**提示**（`cutting-mode-conflict`）—— issue #5036；**issue #5130 改判**。

    与 :func:`detect_auto_features` 是**兄弟函数**，职责不同：
    判定**进加工费组合键**（判定即钱）；提示**只说明**「系统实际会按哪种算」
    —— **不进组合键、不改判定**（用户 2026-09-20 裁定 C 的前半句「以商家选的为准」）。

    🔴 **2026-09-22 改判（issue #5130）：三条提示各有归属**（判据换成绝对阈值后逐一复核）：

    | 类别 | 处置 |
    |---|---|
    | `missing-door-width`（「未维护门幅 ⇒ 超高/超宽都判不了」） | **退役** —— 新判据不读门幅 ⇒ 文案成假话 |
    | `missing-fullness`（「缺褶倍 ⇒ 未判超宽」） | **退役** —— 新判据不含褶倍 ⇒ 文案成假话 |
    | `cutting-mode-conflict`（几何矛盾） | **保留** —— 它说的是**几何层**（成品高 + 卷边 vs 门幅 ⇒ 引擎实际按哪种算），仍然为真 |

    ⚠️ 因此**入参收窄**：`fullness` 随 `missing-fullness` 退役；`window_width` 的唯一消费者
    （`missing-fullness` 的依据文案）也随之消失 ⇒ 一并收窄（同族先例：issue #5030 的 `side_margin`）。
    **`fabric_width` 与 `hem_margin` 必须保留** —— 几何矛盾提示靠它们判。

    Args:
        window_height: 成品高（米）；缺 ⇒ 不提示「几何矛盾」（该判据依赖它）
        fabric_width: **该商品/SKU 的门幅**（米）；缺 ⇒ 无几何依据 ⇒ 不提示
            （**不回落任何缺省门幅**，issue #4877 在**几何层**仍然有效）
        cutting_mode: 加工类型；缺省 / 表外 ⇒ **一条都不提示**（没有可比对象）
        config: 租户级算料配置（读 `hem_margin`；缺省 ⇒ 引擎默认值）

    Returns:
        `[{"kind", "reason"}, ...]`；**空列表 = 无提示**。
    """
    notices: List[Dict[str, str]] = []
    if cutting_mode not in (CUTTING_MODE_FIXED_HEIGHT, CUTTING_MODE_FIXED_WIDTH):
        return notices  # 加工类型未知 ⇒ 「所选 vs 实际」没有可比对象

    cfg = resolve_craft_calc_config(config)
    hem_margin = cfg["hem_margin"]

    # 缺门幅 ⇒ **几何层**判不了（#4877 在几何层仍然有效）⇒ 矛盾提示没有依据（它要拿门幅比）。
    # ⚠️ 这里**不再**产出 `missing-door-width` 提示（该类别已按 issue #5130 退役：它的文案说的是
    # 「⇒ 超高/超宽都判不了」，而判定面已不看门幅）；门幅未维护的告知归**门幅规则面**。
    if fabric_width is None:
        return notices

    # 几何矛盾：引擎按「高 + 上下卷边 vs 门幅」**唯一**决定实际档位（`resolve_fabric_plan` 的几何分支）
    if window_height is not None:
        over_height = window_height + hem_margin > fabric_width
        actual_mode = CUTTING_MODE_FIXED_WIDTH if over_height else CUTTING_MODE_FIXED_HEIGHT
        if actual_mode != cutting_mode:
            notices.append({
                "kind": NOTICE_CUTTING_MODE_CONFLICT,
                "reason": (
                    f"加工类型选了「{cutting_mode}」，但成品高 {_num(window_height)} + 上下卷边 "
                    f"{_num(hem_margin)} = "
                    f"{_num(_meters_for_reason(window_height + hem_margin, fabric_width))} 米 "
                    f"{'超过' if over_height else '未超过'}本 SKU 门幅 {_num(fabric_width)} 米"
                    "（判据 = 算料引擎的几何分支「高 + 卷边 vs 门幅」，不读商家选的加工类型）"
                    f"⇒ 按本 SKU 门幅口径，系统实际会按{actual_mode}算"
                    "（⚠️ 引擎试算门幅尚未按本 SKU 门幅接线 —— #4746 / 待 #4652 ⇒ 引擎实际结果可能不同）"
                ),
            })

    return notices


#: 门幅规则的**四态裁决**（issue #5043 包 2b）—— 与前端 `door-width-plan.ts::judgeDoorWidthChoice`
#: **逐条对齐**（前端退场后这里是唯一实现）。
DOOR_WIDTH_VERDICT_OPTIMAL = "optimal"
DOOR_WIDTH_VERDICT_SUBOPTIMAL = "suboptimal"
DOOR_WIDTH_VERDICT_INFEASIBLE = "infeasible"
DOOR_WIDTH_VERDICT_UNKNOWN = "unknown"


def judge_door_width_choice(
    plan: Dict[str, Any],
    *,
    window_height: Optional[float] = None,
    selected_door_width: Optional[float] = None,
    selected_panels: Optional[int] = None,
    allowance: float = 0.0,
    config: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """客服所选门幅 ⇒ 相对**规则解**的判定与建议（issue #5043 包 2b）。

    三条边界（与前端同款，**一字不放宽**）：
    ① **未选 ⇒ `unknown`**（不提示「最优」—— 没有可比对象）；
    ② **所选门幅不可行 ⇒ `infeasible`**（比「非最优」更强：先告警「需接高」，再给规则解）；
    ③ **并列最优不提示**：定宽买高下**分幅数相同 = 米数相同** ⇒ 判 `optimal`（挑哪个门幅是
       库存/单价的事，系统不 nag）。

    Args:
        plan: `build_quote(..., fabric_widths=[...])` 的返回值（含 `door_width` / `cutting_mode` /
            `splice` / `panels`）—— **规则解由它给**，本函数**不重算规则**。
        window_height: 成品高（米）；定高买宽下判「所选门幅单幅做不做得出」用
        selected_door_width: 客服所选门幅（米）；缺 / 非正 ⇒ `unknown`
        selected_panels: **所选门幅**的分幅数（由调用方用**同一份口径**算出；定宽买高裁决用）
        allowance: 门幅有效余量（米）
        config: 算料配置（读 `hem_margin`；**不新造第二份常量**）

    Returns:
        `{"verdict": <四态之一>, "suggestion": <可执行建议 | None>}`
    """
    cfg = resolve_craft_calc_config(config)
    hem_margin = cfg["hem_margin"]
    join_band_max_gap = cfg["join_band_max_gap"]
    selected = (
        float(selected_door_width)
        if isinstance(selected_door_width, (int, float))
        and not isinstance(selected_door_width, bool)
        and selected_door_width > 0
        else None
    )
    if selected is None:
        return {"verdict": DOOR_WIDTH_VERDICT_UNKNOWN, "suggestion": None}

    allow = max(float(allowance or 0.0), 0.0)
    selected_eff = round(selected - allow, 3)
    door_width = plan.get("door_width")

    if plan.get("splice"):
        return {
            "verdict": DOOR_WIDTH_VERDICT_INFEASIBLE,
            "suggestion": (
                f"所选 {_num(selected)} 米门幅单幅做不出成品高 —— 本单没有任何门幅能单幅做成"
                "（规则解同此结论，需接高）"
            ),
        }
    if door_width == selected:
        return {"verdict": DOOR_WIDTH_VERDICT_OPTIMAL, "suggestion": None}

    if plan.get("cutting_mode") == CUTTING_MODE_FIXED_HEIGHT:
        if window_height is None:
            return {"verdict": DOOR_WIDTH_VERDICT_UNKNOWN, "suggestion": None}
        need_height = round(float(window_height) + hem_margin, 3)
        if need_height > selected_eff:
            if _join_band_ok(window_height, selected, need_height, selected_eff,
                             max_gap=join_band_max_gap):
                # 选**较窄**门幅也可以成立：走接高布带（不是「不可行」）；规则解（更宽门幅）仍提示
                return {
                    "verdict": DOOR_WIDTH_VERDICT_SUBOPTIMAL,
                    "suggestion": (
                        f"所选 {_num(selected)} 米门幅可走接高布带"
                        f"（净窗高 {_num(window_height)} − 门幅 {_num(selected)} = "
                        f"{_num(round(float(window_height) - selected, 3))} 米 ≤ "
                        f"{_num(join_band_max_gap)} 米，1 条 15cm）；"
                        f"规则解 = {_num(door_width)} 米门幅可单幅做成"
                    ),
                }
            return {
                "verdict": DOOR_WIDTH_VERDICT_INFEASIBLE,
                "suggestion": (
                    f"所选 {_num(selected)} 米门幅单幅做不出（成品高 {_num(window_height)} + 上下卷边 "
                    f"{_num(hem_margin)} = {_num(need_height)} 米，缺口 "
                    f"{_num(round(need_height - selected_eff, 3))} 米 ⇒ 需接高）；"
                    f"规则解 = {_num(door_width)} 米门幅"
                ),
            }
        return {
            "verdict": DOOR_WIDTH_VERDICT_SUBOPTIMAL,
            "suggestion": (
                f"规则解是 {_num(door_width)} 米门幅（可行集里最小：成品高 {_num(window_height)} + "
                f"上下卷边 {_num(hem_margin)} = {_num(need_height)} 米 ≤ {_num(door_width)} 米）"
                "—— 换它可少占宽幅布（宽幅布留给真正超高的窗）"
            ),
        }

    rule_panels = plan.get("panels")
    if not isinstance(rule_panels, int) or not isinstance(selected_panels, int):
        return {"verdict": DOOR_WIDTH_VERDICT_UNKNOWN, "suggestion": None}
    if selected_panels <= rule_panels:
        return {"verdict": DOOR_WIDTH_VERDICT_OPTIMAL, "suggestion": None}
    per_panel = round((float(window_height) if window_height is not None else 0.0) + hem_margin, 3)
    return {
        "verdict": DOOR_WIDTH_VERDICT_SUBOPTIMAL,
        "suggestion": (
            f"所选 {_num(selected)} 米门幅要 {selected_panels} 幅；规则解 {_num(door_width)} 米只要 "
            f"{rule_panels} 幅（少 {selected_panels - rule_panels} 幅 × 每幅 {_num(per_panel)} 米用料）"
        ),
    }


#: **人工覆盖**值：接高 —— ⚠️ 它**不是** `cuttingMode` 的取值（ERP 加工类型只有上面两项）：
#: 它 = 「定高买宽 + 接高工序」。故本值只作 `resolve_fabric_plan` 的**入参**；
#: 返回值里 `cutting_mode` 恒为前两者之一，另带 `splice` 布尔 —— 不发明第三个加工类型值。
CUTTING_MODE_SPLICE = "接高"

#: 门幅 / 用料计算的**领域精度**（毫米）。为什么用整数：`math.floor(3.2 / 0.1)` 在二进制浮点下
#: 可能是 31 而非 32（`0.1` 不可精确表示）⇒ 并排条数**少算一条**、接高料凭空变贵，且没有任何东西会红。
_MM = 1000


def _mm(value: float) -> int:
    """米 → 整数毫米（四舍五入）。"""
    return int(round(float(value) * _MM))


def _panels_for_door(total: float, door: float) -> int:
    """分幅数 `P = ceil(T / D)` —— **全模块唯一**实现，**毫米整数**向上取整（issue #5060）。

    为什么必须**唯一**：本模块曾有两条分幅路径（候选集路径用毫米整数、单一门幅路径用浮点
    `ceil`）⇒ 同一组边界输入给出**两个**幅数：

        `W=4.2` / 2 倍褶 / 门幅 `2.8` ⇒ `T = 8.4`，而 `8.4 ÷ 2.8 = 3.0000000000000004`（浮点）
        ⇒ 浮点 `ceil` **4 幅** / 毫米整数 **3 幅**（真值 3）。

    幅数进 `M = P × (H + 卷边)` ⇒ 差 1 幅 = **整整一幅长**的面料费与加工费（**涉钱**）。
    领域精度是**毫米**（`_MM`）：宽按厘米报、褶倍一位小数 ⇒ `value × 1000` 恒为整数
    ⇒ 本式是**精确**的十进制除法，不引入新的近似。

    调用点（必须全部走本函数）：`derive_plan` / `resolve_fabric_plan`（候选集路径）、
    `_resolve_plan` 的既有单一门幅分支、`calculate_fabric_meters`（定宽买高米数）、
    `build_quote`（报价卡幅数复算）。
    """
    return -(-_mm(total) // max(1, _mm(door)))


def resolve_fabric_plan(
    *,
    window_height: float,
    fixed_height_meters: float,
    door_widths: List[float],
    has_pattern: bool = False,
    pattern_repeat: float = 0.0,
    allowance: float = 0.0,
    open_count: int = 1,
    cutting_mode: Optional[str] = None,
    join_band_requested: bool = False,
    config: Optional[Dict[str, Any]] = None,
    join_band_strip_height: float = JOIN_BAND_HEIGHT_M,
) -> Dict[str, Any]:
    """**门幅与加工类型的自动选择**（issue #5013，用户 2026-09-21 裁定）。

    口径真值源 = `docs/design/door-width-auto-selection.md`（判据表 = 该文档 §4）。
    自动规则 = **行业口径**：定高买宽（可行）> 倒幅；**接高不参与自动比较**（接高是**上下拼接、
    横缝可见**，而行业实践是超高窗走倒幅把**竖缝藏进褶皱**）⇒ 接高退为**人工覆盖项**。

    Args:
        window_height: 成品高（米）—— 顾客给的尺寸**直接就是成品高**（不做离地/轨道换算）
        fixed_height_meters: **定高买宽用料 T**（米）—— 由调用方按选定用料公式算好（本函数**不改公式**）。
            倒幅分幅数与接高片宽**都由它派生** ⇒ 两者同源，不会各算一份。
        door_widths: 候选门幅（米，来自该颜色的 SKU）；非法值**剔除**，不默认成任何值
        has_pattern / pattern_repeat: 对花 —— 倒幅「每幅 +1 花距」（**接高侧已退场**：加高条不再另买布，
            见 `_splice()` 的「对花不进判定」）
        allowance: 门幅**有效余量**（米：缩水/边损/对花回）；缺省 `0`（= 与标称同值）
        open_count: 开数 —— ⚠️ **接高口径统一后本函数不再读它**（issue #5213：旧口径用它算
            「加高条片宽 / 段数」，那笔另买布已随「接高不参与算料」退场）。入参**保留**是因为
            删签名会波及既有调用方（`build_quote` / `door-width-plan` 端点）—— 不是遗漏。
        cutting_mode: `None` ⇒ **自动**；也可显式传 `定高买宽` / `定宽买高` / `接高`（人工覆盖）。
            显式 `定高买宽` / `接高` 而高度超限 ⇒ 缺口 ≤ `MAX_JOIN_GAP_M` 时**接高**，否则**回落倒幅**
            （#4877 的「超限即接高」旧语义已按用户 2026-09-23 裁定收敛，issue #5213）。
        config: 算料配置（读 `hem_margin`；**不新造第二份常量**）

    Returns:
        `cutting_mode`（**恒为** `定高买宽`/`定宽买高` 之一）/ `door_width` / `effective_door_width` /
        `panels`（定宽买高 ⇒ 分幅数；其余 ⇒ `None`）/ `splice` / `splice_gap` / `splice_strips` /
        `meters`（**未进位** —— 进位由 `build_quote` 单点负责）/ `auto` / `reason`

    Raises:
        ValueError: 加工类型表外 / 候选门幅全无效（**fail-closed，不静默回退缺省门幅**）
    """
    cfg = resolve_craft_calc_config(config)
    hem_margin = cfg["hem_margin"]
    join_band_max_gap = cfg["join_band_max_gap"]

    if cutting_mode not in (
        None, CUTTING_MODE_FIXED_HEIGHT, CUTTING_MODE_FIXED_WIDTH, CUTTING_MODE_SPLICE
    ):
        raise ValueError(
            f"加工类型必须是 {CUTTING_MODE_FIXED_HEIGHT} / {CUTTING_MODE_FIXED_WIDTH} / "
            f"{CUTTING_MODE_SPLICE} 之一，或留空走自动（收到 {cutting_mode!r}）"
        )

    allow = max(float(allowance or 0.0), 0.0)
    candidates = sorted({
        (float(g), round(float(g) - allow, 3))
        for g in (door_widths or [])
        if isinstance(g, (int, float)) and not isinstance(g, bool) and float(g) > allow
    })
    if not candidates:
        raise ValueError("候选门幅为空或全部无效 —— 不按缺省门幅推算（fail-closed）")

    total = float(fixed_height_meters)
    repeat = float(pattern_repeat) if has_pattern else 0.0
    need_height = round(float(window_height) + hem_margin, 3)
    feasible = [(g, ge) for g, ge in candidates if need_height <= ge]
    widest_width, widest_eff = candidates[-1]
    auto = cutting_mode is None

    def _fixed_height() -> Dict[str, Any]:
        width, eff = feasible[0]  # candidates 升序 ⇒ 可行集里**最小**门幅
        return {
            "cutting_mode": CUTTING_MODE_FIXED_HEIGHT,
            "door_width": width,
            "effective_door_width": eff,
            "panels": None,
            "splice": False,
            "splice_gap": 0.0,
            "splice_strips": 0,
            "join_band_strips": None,
            "join_band_pieces": None,
            "join_band_extra_m": None,
            "join_band_base_m": None,
            "join_band_reason": None,
            "meters": total,
            "auto": auto,
            "reason": (
                f"成品高 {window_height} + 上下卷边 {hem_margin} = {need_height} 米 ≤ "
                f"门幅 {width} 米（有效 {eff} 米）⇒ 定高买宽单幅可做，取可行集里最小门幅"
                f"（用料 {round(total, 3)} 米与门幅无关 ⇒ 取小 = 不占宽幅布）"
            ),
        }

    def _join_band() -> Dict[str, Any]:
        """「接高布带」候选方案（issue #10490，用户 2026-12-24 口径）。

        触发：**所选/候选门幅**装不下（`need_height > 有效门幅`），且 `净窗高 − 该门幅 ≤ 6cm`。
        注意：**不是**拿最大门幅来比 —— 门幅 2.8/3.2/3.4、窗高 2.8 时选 2.8 也可以走接高布带。
        高 1 条 15cm；总片数 = `ceil(T / 门幅)`；面料米数另加 `片数 × 0.15`。
        """
        band_candidates = [
            (g, ge) for g, ge in candidates
            if join_band_requested and _join_band_ok(
                window_height, g, need_height, max_gap=join_band_max_gap)
        ]
        if not band_candidates:
            width, eff = widest_width, widest_eff
            pieces = extra = None
            net_gap = round(float(window_height) - width, 3)
            height_gap = round(need_height - eff, 3)
            return {
                "cutting_mode": CUTTING_MODE_FIXED_HEIGHT,
                "door_width": width,
                "effective_door_width": eff,
                "panels": None,
                "splice": False,
                "splice_gap": 0.0,
                "splice_strips": 0,
                "join_band_strips": None,
                "join_band_pieces": None,
                "join_band_extra_m": None,
                "join_band_base_m": None,
                "join_band_reason": (
                    f"接高布带不成立：净窗高 {window_height} − 所选门幅 = {net_gap} 米，"
                    f"成品高+卷边−门幅 = {height_gap} 米"
                ),
                "meters": None,
                "auto": auto,
                "reason": "",
            }
        # 可行集里取**最小门幅**（与既有「不占宽幅布」偏好一致；不是最大门幅）
        width, eff = band_candidates[0]
        pieces = _panels_for_door(total, width)
        extra = round(pieces * join_band_strip_height, 3)
        net_gap = round(float(window_height) - width, 3)
        height_gap = round(need_height - eff, 3)
        return {
            "cutting_mode": CUTTING_MODE_FIXED_HEIGHT,
            "door_width": width,
            "effective_door_width": eff,
            "panels": None,
            "splice": False,
            "splice_gap": 0.0,
            "splice_strips": 0,
            "join_band_strips": 1,
            "join_band_pieces": pieces,
            "join_band_extra_m": extra,
            "join_band_base_m": total,
            "join_band_reason": (
                f"净窗高 {window_height} − 所选门幅 {width} = {net_gap} 米 ≤ "
                f"{join_band_max_gap} 米；成品高+卷边 {need_height} 米 > 门幅 {eff} 米"
                f"（缺口 {height_gap} 米）⇒ 接高布带："
                f"高 1 条（{join_band_strip_height} 米）、共 {pieces} 片（ceil(用料 {round(total, 3)} 米 ÷ 门幅 {eff} 米)），"
                f"布带另加 {extra} 米 ⇒ 总用料 {round(total + extra, 3)} 米"
            ),
            "meters": round(total + extra, 3),
            "auto": auto,
            "reason": "",
        }

    def _height_fallback() -> Dict[str, Any]:
        """装不下时的回落：**只有勾选「接高布带」**才看接高布带（≤6cm），否则倒幅。"""
        if join_band_requested:
            band = _join_band()
            if band["join_band_pieces"] is not None:
                band["reason"] = band["join_band_reason"]
                return band
        return _fixed_width()

    def _splice() -> Dict[str, Any]:
        """**人工**「接高」—— 用户自定义拼接高度，无固定上限（2026-12-24 用户裁定）。

        auto 模式不再自动选它（auto 只在「接高布带 ≤6cm」与倒幅之间选）；只有显式
        `cutting_mode="接高"` 才走这里。缺口只作为展示/校验信息，`meters` 仍为 `T`（不参与算料）。
        """
        gap = round(need_height - widest_eff, 3)
        return {
            "cutting_mode": CUTTING_MODE_FIXED_HEIGHT,
            "door_width": widest_width,
            "effective_door_width": widest_eff,
            "panels": None,
            "splice": True,
            "splice_gap": gap,
            "splice_strips": 0,
            "join_band_strips": None,
            "join_band_pieces": None,
            "join_band_extra_m": None,
            "join_band_reason": None,
            "meters": total,
            "auto": auto,
            "reason": (
                f"人工接高（用户自定义高度，无固定上限）：成品高 {window_height} + 上下卷边 "
                f"{hem_margin} = {need_height} 米 > 最宽门幅 {widest_width} 米"
                f"（有效 {widest_eff} 米，缺口 {gap} 米）⇒ 接高；不参与算料（用料仍 "
                f"{round(total, 3)} 米）"
            ),
        }

    def _fixed_width() -> Dict[str, Any]:
        ranked = sorted(
            ((_panels_for_door(total, ge), ge, g) for g, ge in candidates),
            key=lambda item: (item[0], item[1]),
        )
        panels, eff, width = ranked[0]
        return {
            "cutting_mode": CUTTING_MODE_FIXED_WIDTH,
            "door_width": width,
            "effective_door_width": eff,
            "panels": panels,
            "splice": False,
            "splice_gap": 0.0,
            "splice_strips": 0,
            "join_band_strips": None,
            "join_band_pieces": None,
            "join_band_extra_m": None,
            "join_band_reason": None,
            "meters": panels * (need_height + repeat),
            "auto": auto,
            "reason": (
                f"成品高 {window_height} + 上下卷边 {hem_margin} = {need_height} 米 > 所有候选门幅"
                f"（最宽 {widest_width} 米，有效 {widest_eff} 米）⇒ 倒幅（定宽买高，"
                f"竖缝藏进褶皱）：用料 {round(total, 3)} 米 ÷ 门幅 {width} 米 ⇒ {panels} 幅"
                f"（取分幅最少；并列取较小门幅）"
            ),
        }

    if cutting_mode == CUTTING_MODE_FIXED_WIDTH:
        return _fixed_width()
    if cutting_mode == CUTTING_MODE_SPLICE:
        # 人工接高（自定义高度）⇒ 可行时单幅，否则走人工接高（无固定上限）
        return _fixed_height() if feasible else _splice()
    if cutting_mode == CUTTING_MODE_FIXED_HEIGHT:
        return _fixed_height() if feasible else _height_fallback()
    # 自动：商家勾选「接高布带」⇒ 先取最小可接高布带门幅；否则定高买宽可行取最小门幅，装不下倒幅。
    if join_band_requested:
        band = _join_band()
        if band["join_band_pieces"] is not None:
            band["reason"] = band["join_band_reason"]
            return band
    return _fixed_height() if feasible else _height_fallback()


def calculate_fabric_meters(
    window_width: float,
    window_height: float,
    fullness: float,
    fabric_width: float,
    mounting: str = "eyelet",
    has_pattern: bool = False,
    pattern_repeat: float = 0.0,
    config: Optional[Dict[str, Any]] = None,
) -> tuple[float, str, str]:
    """计算窗帘面料用量（米）—— **倍数法**（`formula='fullness'` / 非褶数法悬挂方式）。

    Args:
        window_width: 窗宽（米）
        window_height: 净窗高（米）—— **成品高 = 净窗高**（用户 2026-09-21 裁定，issue #5030）
        fullness: 褶皱倍数
        fabric_width: 面料门幅（米）
        mounting: 悬挂方式（eyelet/s_hook/hook/roman）
        has_pattern: 是否需要对花
        pattern_repeat: 花距（米），对花时有效
        config: 算料配置（issue #4527）；None ⇒ `DEFAULT_CRAFT_CALC_CONFIG`

    Returns:
        (meters, formula_used, warning)
        formula_used: fixed_height（定高买宽）/ fixed_width（定宽买高）/ roman_panel（罗马帘）
        warning: 非空字符串表示存在工程告警（如窗高超定高上限）
    """
    cfg = config or DEFAULT_CRAFT_CALC_CONFIG
    # 罗马帘：无褶皱倍率，按包边计算
    if mounting == "roman":
        meters = (window_width + ROMAN_SIDE) * (window_height + cfg["hem_margin"])
        return meters, "roman_panel", ""

    # 定高布可用条件：成品高 + 卷边 ≤ 门幅（2.8m 定高上限成品高约 2.5m）
    if window_height + cfg["hem_margin"] <= fabric_width:
        # 定高买宽：M = W × N（逐片表达同值：每片宽 × N × 开数 —— 与开数无关，issue #4527 判据 5）
        meters = window_width * fullness
        return meters, "fixed_height", ""

    # 定宽买高：幅数向上取整（**毫米整数** —— 与候选路径同一实现，issue #5060），
    # 每幅长 = 窗高 + 卷边（+ 对花花距）
    panels = _panels_for_door(window_width * fullness, fabric_width)
    panel_length = window_height + cfg["hem_margin"]
    if has_pattern:
        panel_length += pattern_repeat
    meters = panels * panel_length
    warning = (
        f"成品高 {window_height:.2f}m 超过门幅 {fabric_width:.2f}m 的定高上限，"
        f"已按定宽布（买高）计算，幅数 {panels} 幅。"
    )
    return meters, "fixed_width", warning


def _per_panel_fullness_meters(
    window_width: float, open_count: int, fullness: float, config: Dict[str, Any],
) -> tuple[float, float, float]:
    """褶倍数公式（倍数法）的**逐片**表达 → (总用料米数, 每片用料, 每片宽)。

    每片宽 = 成品宽 ÷ 开数；每片用料 = 每片宽 × 褶倍；总用料 = 每片用料 × 开数
    （**数值恒等于「成品宽 × 褶倍」** —— 线性，与开数无关）。

    ⚠️ 这正是 issue #4527 判据 5 的落点：「总宽再 × 开数」（甲口径）会让双开算成 22.00 米，
    与 ERP 实证锚点（`CSO260915-02615`：5.5m 双开 2.00 倍 ⇒ 11.00 米）差一倍 ⇒ 已被用户否决。
    """
    per_panel_width = window_width / open_count
    per_panel_meters = per_panel_width * fullness
    total = ceil_to_step(per_panel_meters * open_count, config["meters_rounding_step"])
    return total, per_panel_meters, per_panel_width


def _formula_text(
    formula: str,
    window_width: float,
    margin: float,
    fullness: float,
    pleat_count: int,
    open_count: int,
    meters: float,
    per_fold: float,
    patch_meters: float = 0.0,
) -> str:
    """可读公式串 —— **后端产出**，与数值同源（issue #4421 交付物 1 / issue #4527 判据 4）。

    必须**明确写出所用公式**（`韩褶公式：` / `褶倍数公式：`）—— 静默走另一支 = 红。

    - 韩褶公式（褶数法）：`韩褶公式：6.6×2−0.3 = 12.9 ÷ 0.25 = 51.6 → 52折 → 0.25×52+0.3 = 13.3米`
      （推导链 = **纸表口径**：`折数 = (窗宽×褶倍 − 余量) ÷ 每折吃布`，再 `用料 = 每折吃布×折数 + 余量`；
      🔴 改前写的是 `(窗宽+余量)×褶倍` —— 余量被**加到窗宽上再乘褶倍**，与右边的结果算不通
      （3m/2 倍实测：左边 6.4、右边 5.95），issue #7560 用户截图指出）；
    - 褶倍数公式（倍数法）：`褶倍数公式：(5.5÷2)×2 → 每片 2.75×2=5.5米 ×2片 = 11米`。

    数字全部取自**同一次算料** ⇒ 公式串不可能与米数不一致；前端**不得**自拼。
    """
    label = FORMULA_LABELS.get(formula, formula)
    if formula == FORMULA_FULLNESS:
        per_panel_width = window_width / open_count
        per_panel_meters = per_panel_width * fullness
        return (
            f"{label}：({window_width:g}÷{open_count:g})×{fullness:g} → "
            f"每片 {per_panel_width:g}×{fullness:g}={per_panel_meters:g}米 ×{open_count:g}片 = {meters:.1f}米"
        )
    # 折数的**真实推导链**（纸表口径）：先 `窗宽×褶倍`，再**减**余量，除以每折吃布后取整
    after_margin = window_width * fullness - margin
    raw_pleats = (after_margin / per_fold) if per_fold else 0.0
    # 主布米数（**进位前**的原始和）—— 进位另起一段说明，不让「= 6米」冒充 5.95 的算式结果
    main_meters = per_fold * pleat_count + margin
    text = (
        f"{label}：{window_width:g}×{fullness:g}−{margin:g} = {after_margin:g} ÷ {per_fold:g} = {raw_pleats:g}"
        f" → {pleat_count:g}折 → {per_fold:g}×{pleat_count:g}+{margin:g} = {main_meters:g}米"
    )
    raw_total = main_meters
    if patch_meters:
        raw_total += patch_meters
        text += f" + 配布{patch_meters:g}米 = {raw_total:g}米"
    # 用料一律**向上进位到 meters_rounding_step**（默认 0.1）：进位真的发生时写明，
    # 否则串尾的米数与前面算式的和不一致（截图里 `(3+0.2)×2 → 23折 → … = 5.95米` 那类「算不通」）。
    # ⚠️ 只在**进位级**差异（≤ 进位步长）时写「进位」：差值更大说明米数被**分幅/倒幅**改过
    # （`_resolve_plan` 换了做法），那不是进位 —— 本串按真值源 §8 只表达**单幅推导链**，
    # 不把分幅结果伪装成进位（分幅数由响应 `panels` 承担，前端不复算公式）。
    step = DEFAULT_CRAFT_CALC_CONFIG["meters_rounding_step"]
    if 1e-9 < (meters - raw_total) <= step + 1e-9:
        text += f" → 进位 {meters:g}米"
    elif abs(meters - raw_total) > step + 1e-9:
        # 米数被**分幅/倒幅**改过（`_resolve_plan` 换了做法）：如实写出最终米数，
        # 不伪装成进位，也不让串尾与响应 `fabric_meters` 分叉。
        text += f" → 分幅后 = {meters:g}米"
    return text


def build_quote(
    window_width: float,
    window_height: float,
    mounting: str = "eyelet",
    fullness: Optional[float] = None,
    fabric_width: float = 2.8,
    fabric_price: float = 30.0,
    has_pattern: bool = False,
    pattern_repeat: float = 0.0,
    open_count: int = 1,
    pleat_count: Optional[int] = None,
    source: str = "formula",
    craft_tier: Optional[str] = None,
    accessories: Optional[List[Dict[str, Any]]] = None,
    curtain_type: Optional[str] = None,
    craft: Optional[str] = None,
    is_shaped: Optional[bool] = None,
    style: Optional[str] = None,
    special_options: Optional[List[str]] = None,
    formula: Optional[str] = None,
    config: Optional[Dict[str, Any]] = None,
    cutting_mode: Optional[str] = None,
    fabric_widths: Optional[List[float]] = None,
    splice_times: Optional[int] = None,
    join_height_m: Optional[float] = None,
    join_width_m: Optional[float] = None,
    join_band_requested: bool = False,
    derive_plan_config: bool = False,
    calc_rules: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """构建完整报价单。

    Args:
        window_width: 窗宽（米）
        window_height: 窗高（米）
        mounting: 悬挂方式（默认 eyelet）
        fullness: 褶皱倍数（None 时按悬挂方式默认值）
        fabric_width: 面料门幅（默认 2.8 米）
        fabric_price: 面料单价（元/米）
        has_pattern: 是否对花
        pattern_repeat: 花距（米）
        open_count: 打开方式开数（**正整数** 1 单开 / 2 双开 / 3 三开 / 4 四开 …；默认 1）
        pleat_count: 褶数（韩褶褶数法；给定时按「每折吃布 × 褶数 + 余量」算料，issue #3982）
        source: 褶数/用料取值来源（formula / manual / customer_quoted）
        craft_tier: 工艺档位（standard / economy；与 pleat_count 二选一）
        accessories: **顾客显式**要单独买的辅料（如罗马圈）：[{"name","quantity","unit_price"}...]。
                     不给 ⇒ 一个都不加（**不按米数推导**，issue #4118 / #3005）
        style: 款式（**单色/拼色**，真值源 §10）。传 `拼色` ⇒ 报价**另加**拼色加价
               （`MIXED_COLOR_SURCHARGE_PER_METER` 元/米 × 该款面料米数，用户 2026-09-21 裁定）；
               不传 ⇒ **不判断款式、不计该加价**（既有调用逐值不变）。本函数**不从别处猜款式**。
        formula: 用料**计算方法**（issue #4527，用户 2026-09-19 裁定）：`'pleat'`（韩褶公式＝褶数法，
                 **默认**）｜`'fullness'`（褶倍数公式＝倍数法）。缺省 ⇒ 配置的 `default_formula`。
        config: 算料公式配置（商家可自定义；issue #4527）。None ⇒ `DEFAULT_CRAFT_CALC_CONFIG`
                （默认值 = 既有常量逐值不变）。本函数**不修改**传入的配置。

    Returns:
        报价字典：fabric_meters / processing_meters / fabric_cost / processing_cost /
        accessory_cost / install_cost / mixed_color_surcharge / total / breakdown / formula /
        formula_used / formula_text / warning / fullness
        （褶数法时另含 pleat_count / per_panel_pleats / open_count / margin / per_fold /
        source / craft_tier 以及 fullness_actual）
        （**仅定宽买高**时另含 `panels` 幅数：定高买宽按宽买米、幅数无定义 ⇒ **键缺席**，
        不补 0/1 —— issue #4374 交付物 3）

    语义分工（issue #4118 ④）：
        `fullness` = **理论**倍数（档位名义值 / 款式默认值），随档位走；
        `fullness_actual` = **实际**倍数（褶数法用料 ÷ 窗宽，仅褶数法给出），随用料走。
        顾客自报褶数时二者不等（如 48 折 → 理论 2.0 / 实际 1.86）⇒ 展示必须取实际值。

    默认档告警（issue #4118 ⑤-B）：
        `mounting=s_hook` 且未传 `craft_tier`/`pleat_count` ⇒ 仍走倍数法（**数值一字不变**），
        但 `warning` 里**显式**说明「本次按倍数法计价、非标准档褶数法」——此前这句是缺失的
        （静默回落）。告警只治静默，不改口径。
    """
    cfg = resolve_craft_calc_config(config)
    join_band_rule, extra_material_rules, join_band_requested = normalize_calc_rules(
        calc_rules, join_band_requested)
    join_band_strip_height = (
        join_band_rule["strip_height"] if join_band_rule is not None else JOIN_BAND_HEIGHT_M)
    # 公式选择（issue #4527 + 2026-09-19 追加裁定「韩褶用韩褶公式算布料，打孔按倍数法算布料」）：
    # ① 显式 `formula` 入参**优先**（显式覆盖）；② 否则按**工艺推导**（`resolve_craft_rule`，唯一口径）；
    # ③ 否则用配置的 `default_formula`（= **推导表缺失时的兜底**，默认韩褶公式）。
    # ⚠️ 显式 `formula` **不得**被 `craft_tier` / `pleat_count`（褶数法的触发条件）遮蔽 ——
    # 那正是「新入参静默失效」的形态（判据见 tests/test_craft_calc_formula.py）。
    craft_formula, craft_mounting = resolve_craft_rule(craft)
    if formula is not None:
        selected_formula = formula
    elif craft_formula is not None:
        selected_formula = craft_formula
    else:
        selected_formula = cfg["default_formula"]
    if selected_formula not in FORMULA_LABELS:
        raise ValueError(
            f"用料公式 formula 必须是 {'/'.join(sorted(FORMULA_LABELS))} 之一"
            f"（韩褶公式={FORMULA_PLEAT} / 褶倍数公式={FORMULA_FULLNESS}），收到 {selected_formula!r}"
        )

    # 工艺 → 悬挂方式（用户 2026-09-19 追加裁定：韩褶→s_hook / 打孔→eyelet）：
    # 调用方未显式给 `mounting`（仍是默认值 "eyelet"）而 `craft` 能推导时，按 `craft` 走 ——
    # 否则「打孔按倍数法算布料」拿不到 eyelet 的默认褶倍 2.0（`DEFAULT_FULLNESS['eyelet'] == 2.0`，
    # 与 `DEFAULT_CRAFT_TIERS['standard'].fullness` **同一个 2.0**，不新造第二个字面量）。
    # ⚠️ 显式传的 `mounting`（非默认值）**优先**，不被 craft 改写。
    if craft_mounting is not None and mounting == MOUNTING_EYELET:
        mounting = craft_mounting

    # 褶皱倍数默认值
    # 🔴 档位 ⇒ 倍数（issue #7649；用户 2026-10-24 逐字「切换倍数法的档位没有再去算用料米数」）：
    # 真值源 `docs/design/order-craft-spec-design.md` 写明 `craft_tier`「**倍数 `fullness` 与褶数
    # 都由它推出**」，下单页也只在**倍数法**下摆档位 chips ⇒ 倍数法必须按档位取倍数。
    # 此前 `craft_tier → cfg["tiers"]` 的解析**只写在褶数法分支**（下面的 `elif pleat_mode:`）里，
    # 倍数法只把档位**回显**成 `craft_tier` ⇒ 商家切档位，用料米数一动不动（静默）。
    # 优先级：显式 `fullness` 入参 > 档位倍数 > `DEFAULT_FULLNESS[mounting]`
    # （未传档位的既有调用方逐值不变；未知档位键 ⇒ 标准档，与褶数法同一回落）。
    if fullness is not None:
        N = fullness
    elif craft_tier is not None:
        tier_row = cfg["tiers"].get(craft_tier) or cfg["tiers"]["standard"]
        # 护栏与褶数法**同一把尺子**（同一份 tiers 配置在两条公式下判定必须一致）
        _require_min_fullness(tier_row["fullness"], cfg)
        N = tier_row["fullness"]
    else:
        N = DEFAULT_FULLNESS.get(mounting, 2.0)

    # 韩褶褶数法（工艺档位或客户自报褶数触发）：用料 = 每折吃布 × 褶数 + 余量
    pleat_mode = (
        selected_formula == FORMULA_PLEAT
        and mounting == "s_hook"
        and (pleat_count is not None or craft_tier is not None)
    )
    pleat_fields: Dict[str, Any] = {}
    # 幅数（`panels`）：**只在真的算了幅数的分支**（定宽买高）才有值 —— 定高买宽按宽买米，
    # 幅数无定义 ⇒ 键缺席（不发明数字：既不补 0，也不补 1 冒充「1 幅」）。
    panels: Optional[int] = None

    # ── 门幅与加工类型的**自动选择**（issue #5013）──────────────────────────────
    # ⚠️ **`fabric_widths` 是这条通路的唯一开关**（新入参 ⇒ 既有调用一个字都不变）：
    #    给了候选集 ⇒ 由 `resolve_fabric_plan` 在候选集内选门幅、并自动推导加工类型
    #    （显式 `cutting_mode` 则作为**人工覆盖**生效）；没给 ⇒ 走下方既有单一门幅口径。
    # 口径真值源 = `docs/design/door-width-auto-selection.md`。
    plan_state: Dict[str, Any] = {
        "door_width": fabric_width, "cutting_mode": None, "splice": False, "reason": "",
        "plan": None,
        "join_band_strips": None, "join_band_pieces": None,
        "join_band_extra_m": None, "join_band_base_m": None, "join_band_reason": None,
    }
    # ⚠️ **三项输入自动推导（issue #5201）是另一条通路**，且它有一个**显式开关** —— 不能拿
    # `fabric_width is not None` 当开关：端点为了「缺省 ⇒ 既有常量 `_FABRIC_WIDTH`」（契约 §四）
    # 会**总是**把 `fabric_width` 传下来，函数内**分不清**「调用方真传了」与「端点补的常量」
    # ⇒ 用 `fabric_width is not None` 当开关会把**存量调用方**的报价一起改掉（实测：经济档
    # 11.8 → 11.2 米，那是改钱且无人知道）。故由**调用方显式声明**：
    # `derive_plan_config=True` = 走三项输入自动推导；默认 `False` = 既有口径逐值不变。
    # ⚠️ `cutting_mode` **不进开关**（实测核定）：下单页今天就在传它（自动特征提示位 #4976），
    # 把它当开关会让现有调用改变结果 ⇒ 人工覆盖加工类型需与 `derive_plan_config` 同开。
    _plan_inputs = bool(derive_plan_config) and any(
        v is not None for v in (fabric_width, splice_times, join_height_m, join_width_m)
    )
    # ⚠️ **拼色款式把推导关掉**（`style=拼色`）：它的每折吃布是**另一套系数**
    # （`MIXED_COLOR_PATCH_METERS_BY_TIMES`，纸表表头，用户 2026-09-19 裁定），塞进单色候选表会改已裁定的
    # 拼色米数（**改钱**）。而契约 R4（裁定 1）本来就规定「出现拼接时款式只能是单色」⇒
    # 拼色行的正确处置是**告知冲突 + 不自动推导**（下面按 `fabric_meters` 回填结构化 `plan`，
    # `auto=False` + R4 告知），**不是**静默按单色重算。
    _plan_inputs_asked = bool(derive_plan_config) and any(
        v is not None for v in (fabric_width, splice_times, join_height_m, join_width_m)
    )
    _plan_inputs = _plan_inputs_asked and style != STYLE_MIXED

    def _resolve_plan(meters_fixed_height: float, suffix: str):
        """定高买宽用料 T ⇒（幅数, 最终米数, formula_used, 超限/规则告警）；并写 `plan_state`。"""
        nonlocal fabric_width
        if _plan_inputs and not fabric_widths:
            # ── 三项输入 ⇒ **自动推导**（issue #5201 = 母单 #5200 子单 A）────────────
            # 优先级（写死在一处，别处不再判）：`fabric_widths`（复数候选集，既有通路，自己选门幅）
            # **优先** ⇒ 否则 `_plan_inputs`（门幅已定）⇒ 否则**既有单门幅口径**（逐值不变）。
            # 口径真值源 = `derive_plan`（契约 §三 候选枚举表 + 选优顺序 + R1~R7）。
            # ⚠️ `T` 就是上方按**选定用料公式 + 单色口径**算出的 `meters_fixed_height`
            # （R3：拼N次 ≠ 拼色 ⇒ 这里**不加** `MIXED_COLOR_PATCH_METERS_BY_TIMES` 的任何系数）——
            # 候选表与最终米数**同源同一变量** ⇒ `plan.meters` 与 `fabric_meters` 不可能分叉。
            # ⚠️ **拼色款式不走这里**（见下方 `_effective_plan_inputs`）：拼色的每折吃布系数是
            # **另一套用料**（纸表表头，用户 2026-09-19 裁定），把它当单色 `T` 塞进候选表会
            # **静默改已裁定的拼色米数**（实测 34.1 → 30.8 米，那是改钱）。
            plan = derive_plan(
                window_height=window_height,
                fixed_height_meters=meters_fixed_height,
                door_width=fabric_width,
                config=cfg,
                cutting_mode=cutting_mode,
                splice_times=splice_times,
                join_height_m=join_height_m,
                join_width_m=join_width_m,
                join_band_requested=join_band_requested,
                style=style,
                join_band_strip_height=join_band_strip_height,
            )
            plan_state.update(
                plan=plan,
                join_band_strips=plan.get("join_band_strips"),
                join_band_pieces=plan.get("join_band_pieces"),
                join_band_extra_m=plan.get("join_band_extra_m"),
                join_band_base_m=plan.get("join_band_base_m"),
                join_band_reason=plan.get("join_band_reason"),
            )
            tail = "width" if plan["cutting_mode"] == CUTTING_MODE_FIXED_WIDTH else "height"
            # 只有「真的换了做法」（倒幅 / 接高 / 接宽）才告警 —— 定高买宽单幅是**正常路径**，不 nag。
            over = plan["reason"] if (plan["cutting_mode"] == CUTTING_MODE_FIXED_WIDTH
                                      or plan["join_height_m"] is not None
                                      or plan["join_band_pieces"] is not None) else ""
            return plan["panels"], plan["meters"], f"fixed_{tail}{suffix}", over
        if fabric_widths:
            plan = resolve_fabric_plan(
                window_height=window_height,
                fixed_height_meters=meters_fixed_height,
                door_widths=fabric_widths,
                has_pattern=has_pattern,
                pattern_repeat=pattern_repeat,
                open_count=open_count,
                cutting_mode=cutting_mode,
                join_band_requested=join_band_requested,
                config=cfg,
                join_band_strip_height=join_band_strip_height,
            )
            fabric_width = plan["door_width"]
            plan_state.update(
                door_width=plan["door_width"],
                cutting_mode=plan["cutting_mode"],
                splice=plan["splice"],
                reason=plan["reason"],
                join_band_strips=plan.get("join_band_strips"),
                join_band_pieces=plan.get("join_band_pieces"),
                join_band_extra_m=plan.get("join_band_extra_m"),
                join_band_base_m=plan.get("join_band_base_m"),
                join_band_reason=plan.get("join_band_reason"),
            )
            tail = "width" if plan["cutting_mode"] == CUTTING_MODE_FIXED_WIDTH else "height"
            # 只有「真的换了做法」（倒幅 / 接高）才告警 —— 定高买宽单幅是**正常路径**，不 nag。
            over = plan["reason"] if (plan["splice"] or tail == "width") else ""
            return plan["panels"], plan["meters"], f"fixed_{tail}{suffix}", over
        # ── 既有路径（单一门幅）：**幅数取整口径**已按 issue #5060 与候选路径统一（涉钱改动，
        #    影响面 = 「总用料恰为门幅整数倍」的边界输入，前后逐值对比见 PR）；其余口径一字未动 ──
        if window_height + cfg["hem_margin"] > fabric_width:
            # 幅数取整口径与候选路径、与定宽买高米数**同源同一函数**（issue #5060）
            count = _panels_for_door(meters_fixed_height, fabric_width)
            plan_state.update(cutting_mode=CUTTING_MODE_FIXED_WIDTH)
            return (
                count,
                count * (window_height + cfg["hem_margin"] + (pattern_repeat if has_pattern else 0.0)),
                f"fixed_width{suffix}",
                f"成品高 {window_height:.2f}m 超过门幅 {fabric_width:.2f}m 的定高上限，"
                f"已按定宽布（买高）计算，幅数 {count} 幅。",
            )
        plan_state.update(cutting_mode=CUTTING_MODE_FIXED_HEIGHT)
        return None, meters_fixed_height, f"fixed_height{suffix}", ""

    #: 本次算料的**单色**用料估算（米）—— 只给拼色行的结构化 `plan` 用（见下方回填段）。
    #: 拼色的每折吃布是**另一套系数**（纸表表头），要塞进「单色候选表」就得先按单色口径算一遍；
    #: 这里**只算一次**、且**不回写**任何金额字段（真正的用料永远是 `meters` 那一支）。
    estimate: Dict[str, Any] = {"single_color_meters": None}

    if selected_formula == FORMULA_FULLNESS:
        # 褶倍数公式（倍数法，issue #4527）：逐片表达，数值 = 成品宽 × 褶倍（**与开数无关**）
        meters, _pp_meters, _pp_width = _per_panel_fullness_meters(
            window_width, open_count, N, cfg)
        panels, meters, formula_used, warning = _resolve_plan(meters, "_fullness")
        # 取值来源/档位**如实回显**（与褶数法同一契约：用料必须带来源 —— 真值源 §8）
        pleat_fields = {"source": source, "craft_tier": craft_tier}
    elif pleat_mode:
        # 拼色用料（用户 2026-10-23 裁定，issue #7560；纸表四列逐行反解）：
        #   · 主布 = 0.25 米/折（**与单色同一系数**）× 折数 + 拼色余量（单开 0.15 / 多开 0.20）；
        #   · 配布 = 定长 0.65（拼1次）/ 1.2（拼2次）米，**整幅一次**；
        # ⇒ 52 折双开：单色 13.3 / 拼1次 13.2+0.65 = 13.9 / 拼2次 14.4 米（改前 34.1 / 62.7）。
        # ⚠️ 先定余量再定折数：拼色的折数也用**拼色余量**反算（同一个数只出现一次来源）。
        patch_meters = mixed_patch_meters(style, special_options, cfg)
        margin_total = mixed_margin_for_open_count(open_count, cfg) if patch_meters else None
        if pleat_count is None:
            tier = cfg["tiers"].get(craft_tier or "standard", cfg["tiers"]["standard"])
            pleat_count, tier_warning = derive_pleat_count(
                window_width, tier["fullness"], open_count, cfg, margin_total=margin_total)
            N = tier["fullness"]
        else:
            tier_warning = ""
        per_fold = cfg["per_fold_single"]
        # 单色口径的同一批褶数/余量 ⇒ 单色用料（**只读**计算，不进任何金额字段）：
        # 拼色行的结构化 `plan` 需要「若按单色算会是多少」来做候选可行性判断（见回填段）。
        estimate["single_color_meters"] = (
            cfg["per_fold_single"] * pleat_count + margin_for_open_count(open_count, cfg)
        )
        meters, pleat_warning, info = calculate_fabric_by_pleats(
            pleat_count, open_count, source=source, width=window_width,
            per_fold=per_fold, config=cfg,
            patch_meters=patch_meters, margin_total=margin_total,
        )
        warning = " ".join(w for w in [tier_warning, pleat_warning] if w)
        # 「拼色但没给拼次」不得静默：无配布依据时如实告警（本单不发明口径，按单色算但说出来）。
        if style == STYLE_MIXED and not patch_meters:
            gap = mixed_patch_gap(special_options, cfg)
            warning = (warning + " " if warning else "") + (
                f"款式为拼色但未给出纸表已登记的拼次（{'/'.join(f'拼{n}次' for n in sorted(cfg['per_fold_mixed_times']))}），"
                f"本次按单色每折 {cfg['per_fold_single']:g} 米计算，未加配布。"
            )
            if gap:
                warning += f"（{gap} 的配布长度纸表未登记，需先裁定）"
        _plan_panels, meters, formula_used, _plan_over = _resolve_plan(meters, "_pleats")
        panels = _plan_panels
        if _plan_over:
            warning = (warning + " " if warning else "") + _plan_over
        pleat_fields = {
            "pleat_count": info["pleat_count"],
            "per_panel_pleats": info["per_panel_pleats"],
            "open_count": open_count,
            "margin": info["margin"],
            "per_fold": info["per_fold"],
            "patch_meters": info["patch_meters"],
            "source": source,
            "craft_tier": craft_tier,
        }
        if "fullness_actual" in info:
            # 实际褶倍（= 实际用料 ÷ 窗宽）与上面的 `fullness`（档位/款式**理论**倍数）**语义不同**：
            # 理论值随档位走（standard 2.0 / economy 1.8），实际值随用料走（48 折 → 12.3÷6.6 = 1.86）。
            # 顾客自报褶数时二者必然不等，卡片必须两个都能读到（issue #4118 ④：算了就丢 = 只能拿理论值骗顾客）。
            # ⚠️ 只透传，**不改** `fullness` 的既有含义（那会动既有契约）。
            pleat_fields["fullness_actual"] = info["fullness_actual"]
    else:
        # 给了候选门幅 ⇒ 先用**无限门幅**取「定高买宽用料 T」（该函数的分支只由 `H + 卷边 ≤ 门幅` 决定），
        # 再由门幅规则决定门幅/加工类型；罗马帘没有「定高/定宽」之分 ⇒ 不走门幅规则。
        _t, _fu, _w = calculate_fabric_meters(
            window_width=window_width,
            window_height=window_height,
            fullness=N,
            fabric_width=math.inf if fabric_widths else fabric_width,
            mounting=mounting,
            has_pattern=has_pattern,
            pattern_repeat=pattern_repeat, config=cfg,  # issue #9861：漏传 ⇒ 卷边按引擎默认算、改过的值静默不生效
        )
        if _plan_inputs and not fabric_widths:
            plan = derive_plan(
                window_height=window_height,
                fixed_height_meters=_t,
                door_width=fabric_width,
                config=cfg,
                cutting_mode=cutting_mode,
                splice_times=splice_times,
                join_height_m=join_height_m,
                join_width_m=join_width_m,
                join_band_requested=join_band_requested,
                style=style,
                join_band_strip_height=join_band_strip_height,
            )
            plan_state.update(
                cutting_mode=plan["cutting_mode"], plan=plan,
                join_band_strips=plan.get("join_band_strips"),
                join_band_pieces=plan.get("join_band_pieces"),
                join_band_extra_m=plan.get("join_band_extra_m"),
                join_band_base_m=plan.get("join_band_base_m"),
                join_band_reason=plan.get("join_band_reason"),
            )
            panels, meters, formula_used = (
                plan["panels"],
                plan["meters"],
                # `formula_used` 的词表是**既有契约**（`fixed_height` / `fixed_width` 前缀 +
                # 用料公式后缀）：三条算料路径共用它。自动推导不新造取值，照既有词表给。
                f"fixed_{'width' if plan['cutting_mode'] == CUTTING_MODE_FIXED_WIDTH else 'height'}",
            )
            warning = plan["reason"] if (
                plan["cutting_mode"] == CUTTING_MODE_FIXED_WIDTH
                or plan["join_height_m"] is not None
                or plan["join_band_pieces"] is not None
            ) else ""
        elif fabric_widths and _fu != "roman_panel":
            panels, meters, formula_used, warning = _resolve_plan(_t, "")
        else:
            meters, formula_used, warning = _t, _fu, _w
            if formula_used == "fixed_width":
                # 定宽买高：幅数在 `calculate_fabric_meters` 内算出（局部变量 `panels`）却没进返回值
                # ⇒ 报价卡「幅数」行永不出现（issue #4374 交付物 3）。此处按**同一公式**
                # （`ceil(W × N / G)`，与 `calculate_fabric_meters` 的定宽分支**同源同一函数**）
                # 复算暴露它 —— **入参一字未动 ⇒ 米数/金额逐值不变**；issue #5060 起取整口径
                # 也随之与米数同源（改前此处与米数各写一遍浮点 `ceil` ⇒ 边界上显示会与计价分叉）。
                panels = _panels_for_door(window_width * N, fabric_width)
            # 新键（issue #5013）也要**如实**：罗马帘没有「定高/定宽」之分 ⇒ `None`
            # （不发明第三个加工类型值）。
            plan_state["cutting_mode"] = {
                "fixed_height": CUTTING_MODE_FIXED_HEIGHT,
                "fixed_width": CUTTING_MODE_FIXED_WIDTH,
            }.get(formula_used)
        if _plan_inputs_asked and not _plan_inputs and style == STYLE_MIXED:
            # ── 拼色行的结构化 `plan`（issue #5201）────────────────────────────────
            # ⚠️ **米数一个字不动**（走上面的既有拼色口径）：这里是**回填**，不是重算。
            # 为什么不能复用上面自动推导那条分支：`derive_plan` 的 `T` 是**单色**口径
            # （每折 0.25 / 0.65 那套是**拼色款式**的系数，用户 2026-09-19 裁定）——
            # 把拼色的米数当成单色 `T` 塞进候选表会**改已裁定的拼色用料**
            # （实测 `拼1次` 34.1 → 30.8 米，那是改钱）。
            # `auto=False`：它不是系统推导出来的，且契约 R4（裁定 1「出现拼接时款式只能是单色」）
            # 本就要求人工裁定 ⇒ 附上告知。
            # ⚠️ 判据 10 仍由**下面唯一那个进位出口**保证：`plan.meters` 回填的就是同一个 `meters`。
            _mode = plan_state["cutting_mode"] or cutting_mode or CUTTING_MODE_FIXED_HEIGHT
            _p = derive_plan(
                window_height=window_height,
                fixed_height_meters=estimate["single_color_meters"],
                door_width=fabric_width,
                config=cfg,
                style=style,
            )
            _splice = (
                0 if _mode == CUTTING_MODE_FIXED_HEIGHT
                else max(0, (panels if panels is not None else _p["panels"] or 1) - 1)
            )
            plan_state["plan"] = {
                **_p,
                "cutting_mode": _mode,
                "panels": None if _mode == CUTTING_MODE_FIXED_HEIGHT else _splice + 1,
                "splice_times": _splice,
                "splice_option": splice_option_for(_splice),
                "join_height_m": None,
                "join_width_m": None,
                "meters": None,   # ← 由下面唯一那个进位出口回填（与 `fabric_meters` 同源同一变量）
                "auto": False,    # 拼色行：系统**没有**自动推导（款式与拼接冲突，需人工裁定）
                "reason": (
                    f"款式为「{STYLE_MIXED}」⇒ 本次用料按拼色每折吃布系数算"
                    f"（纸表表头，用户 2026-09-19 裁定），未走单色自动推导；"
                    f"按契约 R4（用户 2026-09-22 裁定 1「出现拼接时款式只能是单色」）"
                    f"需人工裁定款式或门幅 —— 系统不静默改款式（款式影响钱）。"
                ),
                "notices": [
                    *_p["notices"],
                    f"款式为「{STYLE_MIXED}」：系统不静默改款式（款式影响钱）——"
                    f"若确认要做拼接，请把款式改为单色后重算（R4）。",
                ],
            }
        if mounting == "s_hook":
            # issue #4118 ⑤-B：韩褶（s_hook）的**标准档口径是褶数法**，但褶数法只在显式传
            # `craft_tier` / `pleat_count` 时触发（`pleat_mode` 判据）⇒ 两者都缺时这里**静默**
            # 走了倍数法：实测同一单（6.6m 窗 / 2.6m 高 / 双开 / 3.2m 门幅）倍数法 13.2 米，
            # 而标准档褶数法 13.3 米（52 折），差 0.1 米却**零告警**。
            # 治法 = **只补显式告警、不动一个数值**（把默认档接成标准档 = 改既有报价口径 = 改钱，
            # 需客户裁定，不在本包）。
            warning = (warning + " " if warning else "") + (
                "未指定工艺档位（craft_tier）或褶数（pleat_count），"
                f"本次按倍数法计价（{N:g} 倍），非标准档褶数法；"
                "如需标准档请传 craft_tier 或 pleat_count。"
            )

    # ── 用料米数进位：**唯一出口**（issue #5084）──────────────────────────────────
    # 声明口径 = docs/curtain-fabric-quote-rules.md §8「用料米数**一律向上进位到 0.1**
    # （`ceil(x*10)/10`）—— 截断 / 四舍五入即违约；进位只在**总用料**上做一次」。
    # 改前：只有「褶数法」与「显式 formula='fullness'」两支各自进位，其余支（倍数法回落、
    # 定宽买高、门幅规则 `resolve_fabric_plan` 回落式）**都不过它**，出口只做 `round(meters, 2)`
    # （四舍五入）⇒ 违约，且「明细写 3.83 米 × ¥100/米、金额却是 383.4」**同一份报价内部不自洽**
    # （实测基线：`build_quote(2.13, 2.4, craft='韩褶', fullness=1.8, fabric_price=100)`）。
    # 治法 = 建**这一个**出口：三条算料路径的米数都在此收敛（各自已进位的支**幂等**、逐值不变），
    # 且进位在**算价之前** ⇒ `fabric_cost` / `processing_cost` / 拼色加价 / 孔带与 `fabric_meters`
    # **同源同一变量**（先进位、再乘价）。步长读 `cfg['meters_rounding_step']`（商家可注入）。
    # ⚠️ 罗马帘**不进位**：issue #5084 明确剔除（用户裁定「无实际业务」）⇒ 该路径逐值不变，
    #    由 tests 的值级锚点守卫（有意保留的口径缺口，非静默回落）。
    if formula_used != "roman_panel":
        meters = ceil_to_step(meters, cfg["meters_rounding_step"])

    # ── 通用算料规则（V280）：基础米数 + 每条规则的额外用料 ─────────────────────────
    # join_band 的额外米数此前已经并入 `meters`（plan 路径）—— 先还原基础米数 T 再各自列示，
    # 保证 `fabric_meters = base_meters + Σ calc_extras[].extra_meters` 口径统一、可逐项核对。
    join_extra = float(plan_state.get("join_band_extra_m") or 0.0)
    if plan_state.get("join_band_base_m") is not None:
        # plan 路径：join_band 的 T 记录在 join_band_base_m（进位前的基础米数）
        base_meters = float(plan_state["join_band_base_m"])
        if formula_used != "roman_panel":
            base_meters = ceil_to_step(base_meters, cfg["meters_rounding_step"])
    else:
        base_meters = meters
    calc_extras: List[Dict[str, Any]] = []
    if join_band_rule is not None and plan_state.get("join_band_pieces") is not None:
        calc_extras.append({
            "key": join_band_rule["key"],
            "label": join_band_rule["label"],
            "source_kind": join_band_rule["source_kind"],
            "type": "join_band",
            "base_meters": round(base_meters, 3),
            "pieces": plan_state.get("join_band_pieces"),
            "extra_meters": round(join_extra, 3),
            "affects_plan": True,
            "door_width": plan_state.get("door_width"),
            "reason": plan_state.get("join_band_reason"),
        })
    extra_total = join_extra
    for rule in extra_material_rules:
        pieces = max(1, int(open_count or 1))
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
            "auto_extra_meters": extra,
        })
    if calc_extras:
        meters = base_meters + extra_total
        if formula_used != "roman_panel":
            meters = ceil_to_step(meters, cfg["meters_rounding_step"])
    else:
        meters = base_meters

    # ── 自动推导的 `plan`（issue #5201）：**米数单点** ──────────────────────────────
    # 契约判据 10：`data.plan.meters` **必须等于** `data.fabric_meters`。
    # 治法不是「两处各算一份再比对」（那正是判据要红的形态），而是**让它就是同一个变量** ——
    # `plan.meters` 由上面**唯一那个进位出口**之后的值回填，`fabric_meters` 直接读它。
    if plan_state["plan"] is not None:
        plan_state["plan"]["meters"] = round(meters, 2)

    # 拼色**报价加价**（用户 2026-09-21 裁定，真值源 §10/§11）：`款式=拼色` ⇒ 该款**面料米数** × 单价。
    # ⚠️ 只在 `style == 拼色` 时计（**显式入参触发**）⇒ 不传 `style` 的既有调用/历史报价**逐值不变**
    # （这正是「不追溯」的机制：新规则只对裁定生效后**新产生**的计算生效）。
    # ⚠️ 加价**另立一行**，不改面料/加工/辅料任一单价（改单价 = 双算 + 动既有契约）。
    mixed_color_surcharge = (
        meters * MIXED_COLOR_SURCHARGE_PER_METER if style == STYLE_MIXED else 0.0
    )

    # 面料费
    fabric_cost = meters * fabric_price

    # 加工费（按款式单价 × 面料米数）
    processing_price = DEFAULT_PROCESSING_PRICE.get(mounting, 0.0)
    # 主加工费按**基础米数**（不含额外用料）计 —— 与订单侧 processingMeters 同口径
    processing_cost = base_meters * processing_price

    # 辅料费（打孔帘默认：孔带 + 罗马杆 + 绑带 —— 罗马圈**不在**默认项里，见下方口径）
    rod_length = window_width + ROD_EXTENSION
    accessory_breakdown: List[Dict[str, Any]] = []
    accessory_cost = 0.0

    if mounting == "eyelet":
        tape_cost = meters * EYELET_TAPE_PRICE
        rod_cost = rod_length * ROD_PRICE
        accessory_breakdown = [
            {"name": "孔带", "detail": f"{meters:.2f}米 × ¥{EYELET_TAPE_PRICE}/米", "cost": round(tape_cost, 2)},
            {"name": "罗马杆", "detail": f"{rod_length:.2f}米 × ¥{ROD_PRICE}/米", "cost": round(rod_cost, 2)},
            {"name": "绑带", "detail": "1对", "cost": TIEBACK_PRICE},
        ]
        accessory_cost = tape_cost + rod_cost + TIEBACK_PRICE

    # 顾客**显式**声明的辅料（如单独买罗马圈）：只按给定数量/单价计入，绝不从米数推导（#4118/#3005）
    extra_rows, extra_cost = explicit_accessories(accessories)
    accessory_breakdown.extend(extra_rows)
    accessory_cost += extra_cost

    # 安装费（按杆长）
    install_cost = rod_length * INSTALL_PRICE

    total = fabric_cost + processing_cost + accessory_cost + install_cost + mixed_color_surcharge

    breakdown = [
        {"name": "面料", "detail": f"{meters:.2f}米 × ¥{fabric_price}/米", "cost": round(fabric_cost, 2)},
        {"name": "加工费", "detail": f"{meters:.2f}米 × ¥{processing_price}/米", "cost": round(processing_cost, 2)},
        # 拼色加价行：**单色款不出现在 breakdown 里**（单色报价单逐值不变 ⇒ 回归不变量）
        *([{
            "name": "拼色加价",
            "detail": f"{meters:.2f}米 × ¥{MIXED_COLOR_SURCHARGE_PER_METER}/米",
            "cost": round(mixed_color_surcharge, 2),
        }] if mixed_color_surcharge else []),
        *accessory_breakdown,
        {"name": "安装费", "detail": f"{rod_length:.2f}米 × ¥{INSTALL_PRICE}/米", "cost": round(install_cost, 2)},
    ]

    # 可读公式串（issue #4527 判据 4）：**明确写出所用公式**，数字与上面回传的**同一份**数值同源。
    formula_text = _formula_text(
        selected_formula,
        window_width,
        pleat_fields.get("margin", margin_for_open_count(open_count, cfg)),
        N,
        pleat_fields.get("pleat_count", 0),
        open_count,
        round(meters, 2),
        pleat_fields.get("per_fold", cfg["per_fold_single"]),
        pleat_fields.get("patch_meters", 0.0),
    )

    quote = {
        "fabric_meters": round(meters, 2),
        # 基础米数 T（= 主加工费口径；V280 起额外用料单独列在 calc_extras）
        "base_meters": round(base_meters, 2),
        # §6.1（issue #4346，用户已裁定）：米数**拆两个字段** ——
        # `processing_meters` = **主布行**米数（加工费口径）；`fabric_meters` = Σ 面料行米数。
        # 无额外用料时两值恒等；有额外用料时 processing_meters = base_meters。
        "processing_meters": round(base_meters, 2),
        # 通用算料规则逐项结果（V280）：fabric_meters = base_meters + Σ extra_meters
        "calc_extras": calc_extras,
        "fabric_cost": round(fabric_cost, 2),
        "processing_cost": round(processing_cost, 2),
        "accessory_cost": round(accessory_cost, 2),
        "install_cost": round(install_cost, 2),
        # 拼色加价（用户 2026-09-21 裁定）：**键恒在**，单色款 = 0.0（不发明数字：0 = 本单没有这一笔）。
        "mixed_color_surcharge": round(mixed_color_surcharge, 2),
        "total": round(total, 2),
        "breakdown": breakdown,
        # ── 公式选择与可读公式串（issue #4527）──────────────────────────────────
        # `formula` = 本次**实际所用**的用料计算方法（pleat 韩褶公式 / fullness 褶倍数公式）；
        # `formula_text` = 可读公式串，**由本模块（算料引擎）产出** —— Java / TS 侧自拼 = 第二份算料逻辑。
        "formula": selected_formula,
        "formula_used": formula_used,
        "formula_text": formula_text,
        "fullness": N,
        "warning": warning,
        **pleat_fields,
        # 幅数（`panels`，issue #4374 交付物 3）：**只在真的算了幅数时才有该键** ——
        # 定高买宽按宽买米，幅数无定义 ⇒ 键缺席（不发明数字）。加工单快照的 `panels` 读的就是它。
        **({"panels": panels} if panels is not None else {}),
        # ── 工艺规格回显（设计文档 §4.9：报价单与订单落库「同源」）──────────────────
        # **原样透传**，不推导、不补默认值：不传 ⇒ `None`（键恒在，便于前端判空与契约测试）。
        # 为什么不让本工具去猜：`craft` 必须与工序库枚举（韩褶/打孔/穿杆/平幔）**逐字一致**，
        # 与 `mounting`（eyelet/s_hook/hook/roman）是**两层**，互相推导会静默给错工序。
        "curtain_type": curtain_type,
        "craft": craft,
        "is_shaped": is_shaped,
        "style": style,
        "special_options": special_options,
        # ── 自动特征（issue #4976 包 1a）：**键恒在** ──────────────────────────────
        # 空列表 = **不判**（净窗宽 / 净窗高都未超过各自的企业阈值），**不是**「没算」——
        # 调用方据此区分「系统没判」与「系统判了但没有」。
        # 🔴 issue #5130：判定面已改为与**企业阈值参数**比（与门幅 / 褶倍**无关**）⇒ 本调用
        # **不再传** `fabric_width` / `fullness`（D11 签名收窄）；只保留 `cutting_mode`
        # —— 它是 `倒幅` 的唯一依据。
        # 门幅与加工类型（issue #5013）：`fabric_widths` 未给 ⇒ `door_width` = 入参门幅、
        # `splice` 恒 False，`auto_features` 仍吃**入参** `cutting_mode` ⇒ 既有调用读到的键值逐值不变。
        "door_width": plan_state["door_width"],
        "cutting_mode": plan_state["cutting_mode"] or cutting_mode,
        "splice": plan_state["splice"],
        "door_width_reason": plan_state["reason"],
        "join_band_strips": plan_state["join_band_strips"],
        "join_band_pieces": plan_state["join_band_pieces"],
        "join_band_extra_m": plan_state["join_band_extra_m"],
        "join_band_base_m": plan_state["join_band_base_m"],
        "join_band_reason": plan_state["join_band_reason"],
        # ── 自动推导的工艺配置（issue #5201 = 母单 #5200 子单 A）：**键恒在** ──────────
        # `None` = 本次调用**没走**三项输入通路（未接线口径逐值不变 ⇒ 回归不变量）；
        # 非空时它是一个完整对象（契约 §四）：`cutting_mode` / `door_width` / `panels` /
        # `splice_times` / `splice_option` / `join_height_m` / `join_width_m` / `meters` /
        # `auto` / `reason` / `candidates` / `notices`。
        "plan": plan_state["plan"],
        "auto_features": detect_auto_features(
            window_width=window_width,
            window_height=window_height,
            cutting_mode=(plan_state["cutting_mode"] or cutting_mode) if fabric_widths else cutting_mode,
            config=config,
        ),
    }
    # 幅数（issue #5043 包 2b，**加性**）：**只在真有幅数时**才出键 ——
    # 定高买宽「按宽买米，**幅数无定义**」⇒ **键缺席**（既有口径：**既不补 0，也不补 1
    # 冒充「1 幅」**；守卫 = 契约测试「定高买宽不得造幅数」）。既有键**逐值不变**。
    if panels is not None:
        quote["panels"] = panels
    return quote


def calculate_multi_position(positions: List[Dict[str, Any]]) -> Dict[str, Any]:
    """多部位批量算料：逐部位 build_quote + 总用料 + 按货号-色号汇总。

    Args:
        positions: [build_quote 参数 + fabric_code, ...]
    Returns: {positions: [quote...], total_meters, by_fabric}
    """
    results: List[Dict[str, Any]] = []
    for p in positions:
        q = build_quote(
            window_width=p["window_width"],
            window_height=p["window_height"],
            mounting=p.get("mounting", "s_hook"),
            fullness=p.get("fullness"),
            fabric_width=p.get("fabric_width", 2.8),
            fabric_price=p.get("fabric_price", 30.0),
            has_pattern=p.get("has_pattern", False),
            pattern_repeat=p.get("pattern_repeat", 0.0),
            open_count=p.get("open_count", 1),
            pleat_count=p.get("pleat_count"),
            source=p.get("source", "formula"),
            craft_tier=p.get("craft_tier"),
            accessories=p.get("accessories"),
        )
        q["fabric_code"] = p.get("fabric_code") or "未指定"
        results.append(q)
    by_fabric = aggregate_by_fabric(
        [{"fabric_code": r["fabric_code"], "meters": r["fabric_meters"]} for r in results]
    )
    return {
        "positions": results,
        "total_meters": round(sum(r["fabric_meters"] for r in results), 2),
        "by_fabric": by_fabric,
    }


# ── 本租户算料口径的取用（issue #4922）──────────────────────────────────────────
# 真值源 = `craft_calc_configs`（商家在「企业基础设置 → 算料口径」改），读面 =
# admin-api `GET /api/admin/production/craft-calc-config`（**同一份实现**：默认值/校验的唯一出处
# 仍是本模块的 `DEFAULT_CRAFT_CALC_CONFIG` 与 `resolve_craft_calc_config`）。
#
# 口径**零自造**（硬红线）：本模块只有这一处取配置，取值只可能来自
#   ① 服务端返回的**本租户**配置；② 缺行 / 服务端不可达 ⇒ **不传 config**
#      （引擎用 `DEFAULT_CRAFT_CALC_CONFIG`；不可达那一族另挂显式 warning + `config_source` 留痕）。
# 与服务端下单路径 `CraftCalcClient#withTenantConfig`（`selectActiveByTenant` → 非空才加 `config` 键）
# 逐字同口径 —— 两条入口必须是同一个米数，否则就是本单要消灭的「同一张单两个答案」。
#: admin-api 的租户算料配置读面（`CraftCalcConfigController` 的 GET，**方法级** `@RequirePermission("production:view")`
#: —— issue #5291 生产域读码；C 端无权限码、走 `ServiceTokenFilter` 的 service 权威，故本工具不受影响）。
TENANT_CRAFT_CALC_CONFIG_PATH = "/api/admin/production/craft-calc-config"
#: 通用算料规则解析读面（V280）：选中加工项 / 特殊选项名称 → 目录 calc_rule 解析结果。
ORDER_ADDON_CALC_RULES_PATH = "/api/admin/production/order-addons/calc-rules"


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
            ORDER_ADDON_CALC_RULES_PATH,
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
#: 服务端 `data.source` 的两个取值（`CraftCalcConfigService.SOURCE_STORED` / `SOURCE_DEFAULT`）。
_SERVER_SOURCE_STORED = "stored"
_SERVER_SOURCE_DEFAULT = "default"
#: `ToolResult.data.config_source` 取值：**取配置这件事必须可观测**（不留痕 = 静默回落默认值）。
CONFIG_SOURCE_TENANT = "tenant"                    # 用了本租户配置行
CONFIG_SOURCE_DEFAULT_NO_ROW = "default(no_row)"   # 服务端明确回答：本租户没有配置行
#: 服务端**没答复**（不可达 / 熔断）⇒ 只能用引擎默认口径 —— 必须配 `warning` 显式告知，不许静默。
CONFIG_SOURCE_DEFAULT_FETCH_FAILED = "default(fetch_failed)"
#: 降级时随报价单回给模型/商家的**显式**告知（同 `OrderCraftFields` 的「算料配置未加载」amber 提示口径）。
CONFIG_FETCH_FAILED_NOTE = (
    "未能读取本租户的算料口径（算料配置服务不可达）——本次按引擎默认口径试算，"
    "米数可能与下单页/服务端不一致；请稍后重试后再以本租户口径为准。"
)
#: `AdminApiClient` 熔断时的错误码（连调用都不发 ⇒ 与「不可达」同族）。
_CIRCUIT_OPEN_CODE = "CIRCUIT_OPEN"


class CraftCalcConfigUnavailable(RuntimeError):
    """**服务端答复了**但口径读不通（失败信封 / 5xx / 形状漂移 / 配置不可归一）—— fail-closed。

    「服务端**没答复**」（`httpx.TransportError` / 熔断）**不**走这里：那条路是显式降级 + 留痕
    （见 `load_tenant_craft_calc_config`），因为此刻 admin-api 整体不可用 ⇒ 服务端下单路径同样不可用
    （`CraftCalcClient` 对端不可达是 422 fail-closed）⇒ 不存在「生意管家一个数、落库另一个数」的窗口。

    `response` 非空 = 服务端给了**失败信封**（`success != true`，如 403/422，由 `AdminApiClient`
    整份透传）⇒ 调用方交给 `admin_api_failure`（**唯一映射点**）：权限拒绝据此拿到
    `PERMISSION_DENIED`（∈ 非重试集合）+ 可行动话术 = **终态**，不会被 `_self_correct_retry`
    拿去换参数重放（issue #4103 的 P0 形态）。形状漂移（`success=true` 但内容不对）**不**走它 ——
    那种响应里没有 `error.code` 可映射，按通用 fail-closed 处理。
    """

    def __init__(self, reason: str, *, response: Optional[Dict[str, Any]] = None):
        super().__init__(reason)
        self.response = response


def _normalize_server_config(config: Dict[str, Any]) -> Dict[str, Any]:
    """线上配置（JSON ⇒ `per_fold_mixed_times` 的键恒为**字符串**）→ 引擎入参。

    **复用唯一实现**：`app/api/internal.py` 的 `_normalize_craft_calc_config`（服务端经
    `CraftCalcClient` 走的正是它）。在本模块再写一份 = 第二份规范化口径，两边漂移时
    「商家改了拼色系数却算不出料 / 少算用料」不会有任何东西变红。
    延迟导入：`app.api.internal` 在模块级 import 本模块 ⇒ 模块级反向 import 成环。
    """
    from app.api.internal import _normalize_craft_calc_config  # 延迟导入避环（单一实现）
    return dict(_normalize_craft_calc_config(config) or {})


async def load_tenant_craft_calc_config(
    tenant_id: int, user_id: Optional[str] = None,
) -> tuple[Optional[Dict[str, Any]], str]:
    """读本租户算料口径 → `(config, config_source)`；**本租户没有配置行 ⇒ `(None, 'default(no_row)')`**。

    Args:
        tenant_id: 租户 id（`ToolContext.tenant_id`）。
        user_id: 调用方用户 id。**照传**（与 `processing_item_query` 等同族工具同形）：
            admin-api 的 `ServiceTokenFilter` 据此把**本租户商户员工**挂真实角色
            （`service` 旁路失效 ⇒ `@RequirePermission` 真正生效）；C 端顾客 / 查不到的用户行
            / 跨租户一律回退内部服务身份（既有行为，逐字不变）。

    Returns:
        `(config, config_source)`：`config=None` ⇒ 调用方**不得**传 `config` 给引擎。
        `config_source` 三态：`tenant`（本租户配置行）/ `default(no_row)`（服务端明确说没有行）/
        `default(fetch_failed)`（服务端没答 ⇒ 用引擎默认口径，**必须**配显式告警）。

    Raises:
        CraftCalcConfigUnavailable: **服务端答复了**却读不通（失败信封 / 5xx / 形状漂移 / 配置不可归一）
            ⇒ **fail-closed**：绝不按默认口径算钱（那正是 #4922 要消灭的形态）。
            ⚠️ 「服务端没答」（`httpx.TransportError` / 熔断）**不**抛 —— 显式降级 + 留痕（理由见函数内注释）。
    """
    api = get_admin_api_client()
    try:
        response = await api.get(
            TENANT_CRAFT_CALC_CONFIG_PATH, tenant_id=tenant_id, user_id=user_id)
    except httpx.TransportError as e:
        # 服务端**没答复**（DNS / 连接被拒 / 超时）⇒ 显式降级 + 留痕（`execute` 会挂显式 warning）。
        # 为什么这里不 fail-closed：此刻 admin-api 整体不可用 ⇒ 服务端下单路径同样不可用
        # （`CraftCalcClient` 对端不可达 = 422 fail-closed）⇒「生意管家一个数、落库另一个数」不可能落地；
        # 而把纯计算工具整条拦下，只会让商家/顾客连估算都拿不到（且离线/单测环境 admin-api 恒不可达）。
        logger.error(
            f"[curtain-calc] 算料口径端点不可达，降级用引擎默认口径: tenant={tenant_id} err={e}")
        return None, CONFIG_SOURCE_DEFAULT_FETCH_FAILED
    except Exception as e:  # 服务端答复了但读不通（5xx = HTTPStatusError / 响应非 JSON）⇒ fail-closed
        raise CraftCalcConfigUnavailable(
            f"算料配置端点答复不可用（{type(e).__name__}: {e}）") from e
    error_info = response.get("error") if isinstance(response, dict) else None
    if isinstance(error_info, dict) and error_info.get("code") == _CIRCUIT_OPEN_CODE:
        # 熔断 = `AdminApiClient` 已判定该端点不可用（连调用都不发）⇒ 与「不可达」同族（降级 + 留痕）
        logger.error(f"[curtain-calc] 算料口径端点熔断，降级用引擎默认口径: tenant={tenant_id}")
        return None, CONFIG_SOURCE_DEFAULT_FETCH_FAILED
    if not isinstance(response, dict) or not response.get("success"):
        raise CraftCalcConfigUnavailable("算料配置端点返回失败（success != true）", response=response)
    data = response.get("data") if isinstance(response.get("data"), dict) else {}
    source = data.get("source")
    # 缺行：服务端**明确**回答「本租户没有配置行」⇒ 不传 config（零回归，与 CraftCalcClient 同口径）。
    # ⚠️ 不消费此时响应里的 `config`（那是引擎默认值）——把默认值显式发过去 = 在 Python 侧锚死一份会漂的默认值。
    if source == _SERVER_SOURCE_DEFAULT:
        return None, CONFIG_SOURCE_DEFAULT_NO_ROW
    config = data.get("config")
    if source != _SERVER_SOURCE_STORED or not isinstance(config, dict) or not config:
        # 形状漂移（`success=true` 但内容不对）⇒ 通用 fail-closed：这类响应里没有 `error.code`，
        # 交给 `admin_api_failure` 只会得到一份没有码/没有出路的失败（= 模型原地重试）。
        raise CraftCalcConfigUnavailable(
            f"算料配置端点响应形状不对（source={source!r} / config={type(config).__name__}）")
    try:
        return _normalize_server_config(config), CONFIG_SOURCE_TENANT
    except ValueError as e:  # 服务端配置不可用（键不可归一）⇒ 同样 fail-closed，不静默回退默认值
        raise CraftCalcConfigUnavailable(f"算料配置不可用：{e}") from e


class CurtainCalcTool(BaseTool):
    """窗帘算料报价 Tool

    根据窗户尺寸 + 悬挂方式 + 面料信息，计算用布量与报价。
    纯计算（read_only），不修改任何数据；**唯一外部读取** = 本租户算料口径
    （issue #4922：`GET /api/admin/production/craft-calc-config`，缺行 ⇒ 不传 `config`）。
    """

    name = "curtain_calc"
    description = (
        "【触发】用户问'窗帘需要多少布''多少钱''怎么算料'且给的是**窗户尺寸**（窗宽/窗高）时调用。"
        "【参数】需要窗宽(米)、窗高(米)；面料单价可通过 product_detail 查询得到。"
        "【门幅】顾客**没指定**门幅时，把 product_detail 的 SKU 列表里的门幅**去重**后传 "
        "fabric_widths（如 [2.8,3.2]）—— 系统会自动选门幅、并自动决定定高买宽/定宽买高"
        "（无需你判断朝向）；顾客**明确指定**了门幅才传 fabric_width。"
        "【褶数法·韩褶】mounting=s_hook 时可用褶数法：用料 = 0.25×褶数 + 余量（单开0.2/多开0.3）。"
        "顾客自报褶数或自报用料时：把褶数传 pleat_count；或传 craft_tier=economy 出省料档对比。"
        "开数传 open_count（1/2/4），对开褶数须偶数、四开能被 4 整除。"
        "取值来源传 source（formula/manual/customer_quoted）——客户自报的用料必须标记，"
        "与商家确认的档位分开（商家裁定后以确认值为准）。"
        "【辅料口径】加工费按面料米数打包、罗马圈/四爪钩等辅料成本已含在按米单价里，"
        "**不要**按米数替顾客推算辅料个数；顾客**显式**要单独买某项辅料（如「再单独买 40 个罗马圈」）"
        "时才传 accessories（数量/单价按顾客所说明说）。"
        "【反例】查面料价格/库存用 product_detail，不要用它算料；下单用 order_create。"
        "【反例·重要】顾客**直接说了要买多少米布**（如「要 3 米」「买 3 米布」「3 米，散剪」）时，"
        "那已经是**购买数量**，**不要**调用本工具 —— 把米数当窗宽再乘褶皱倍数会算出 3 倍布量、"
        "顾客被多收 2~3 倍钱（issue #3395 实证：3 米→9 米）。"
        "只有顾客给的是**窗户尺寸**（窗宽/窗高）且要问「需要多少布/多少钱」时才调用；"
        "尺寸不全时先问齐（本工具必须同时有窗宽与窗高）。"
        "【标注】READONLY"
    )
    read_only = True
    destructive = False
    idempotent = True
    allowed_roles = ["customer", "admin", "agent", "tenant_admin"]
    # 无权限码：纯本地算料工具（不调 admin-api，只读算料口径）且**双端都要用** ——
    # C 端 JWT 没有 permissions claim（加码会让米宝全量失效）⇒ 保留角色层把关。
    required_permissions = []

    parameters = {
        "type": "object",
        "properties": {
            "window_width": {
                "type": "number",
                "description": "窗宽（米），必填。如 3 米宽窗传 3.0",
            },
            "window_height": {
                "type": "number",
                "description": "窗高（米，成品窗帘高度），必填。如 2.7 米高窗传 2.7",
            },
            "mounting": {
                "type": "string",
                "description": "悬挂方式：eyelet(打孔帘)/s_hook(韩式褶)/hook(四爪钩)/roman(罗马帘)。默认 eyelet",
                "enum": ["eyelet", "s_hook", "hook", "roman"],
            },
            "fullness": {
                "type": "number",
                "description": "褶皱倍数（可选，不传则按悬挂方式默认：打孔/韩式褶/四爪钩=2，罗马帘=1）",
            },
            "fabric_width": {
                "type": "number",
                "description": (
                    "面料门幅（米），默认 2.8。窄幅布为 1.4。"
                    "⚠️ **顾客明确指定了门幅**时用本参数；没指定 ⇒ 改用 `fabric_widths`（候选集），"
                    "本参数被忽略"
                ),
            },
            "fabric_widths": {
                "type": "array",
                "items": {"type": "number"},
                "description": (
                    "**该商品可选的门幅集**（米，如 [2.8, 3.2]）—— 由 `product_detail` 的 SKU 列表里"
                    "**去重**得到（同一商品常同时有 2.8 / 3.2 两种门幅）。"
                    "【推荐】顾客只给了窗宽/窗高、**没指定门幅**时传本参数：系统会在候选集里"
                    "**自动选门幅**，并**自动决定用「定高买宽」还是「定宽买高」**"
                    "（规则：定高买宽做得下 ⇒ 取可行集里最小门幅；做不下 ⇒ 倒幅）。"
                    "传了本参数 ⇒ `fabric_width` 被忽略。"
                    "顾客**明确指定**了门幅 ⇒ 只传 `fabric_width`，不要传本参数。"
                ),
            },
            "fabric_price": {
                "type": "number",
                "description": "面料单价（元/米），必填。可从 product_detail 查询得到",
            },
            "has_pattern": {
                "type": "boolean",
                "description": "是否需要对花（大花型面料），默认 false",
            },
            "pattern_repeat": {
                "type": "number",
                "description": "花距（米），对花时有效，常见 0.3~0.6",
            },
            "open_count": {
                "type": "integer",
                "description": "打开方式开数：**正整数** 1 单开 / 2 双开 / 3 三开 / 4 四开 …（默认 1；不是固定枚举，issue #4430）。对开总褶数必须偶数、四开能被 4 整除",
            },
            "pleat_count": {
                "type": "integer",
                "description": "褶数（韩褶褶数法，mounting=s_hook 时有效）。客户自报褶数/用料时传此值；用料 = 0.25×褶数 + 余量（单开0.2/多开0.3）",
            },
            "source": {
                "type": "string",
                "description": "褶数/用料取值来源：formula 公式计算 / manual 人工指定 / customer_quoted 客户自报（默认 formula）",
                "enum": ["formula", "manual", "customer_quoted"],
            },
            "craft_tier": {
                "type": "string",
                "description": "工艺档位：standard 标准工艺（默认，倍数 2.0）/ economy 经济工艺（倍数 1.8，省料）。顾客要省钱或自报用料时用 economy 档对比；与 pleat_count 二选一",
                "enum": ["standard", "economy"],
            },
            "accessories": {
                "type": "array",
                "description": (
                    "顾客**显式**要求单独购买的辅料（如罗马圈）——每项 "
                    '{"name":"罗马圈","quantity":40,"unit_price":1.5}（unit 可选，默认「个」）。'
                    "【红线】数量必须来自顾客明说；**不要**按面料米数替他推导个数"
                    "（加工费按米打包、圈的成本已含在按米单价里，见 docs/curtain-fabric-quote-rules.md §5）。"
                    "顾客没提单独买辅料 ⇒ 不要传本参数"
                ),
                "items": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string", "description": "辅料名称，如「罗马圈」"},
                        "quantity": {"type": "number", "description": "数量（顾客明说，如 40）"},
                        "unit_price": {"type": "number", "description": "单价（元/单位，如 1.5）"},
                        "unit": {"type": "string", "description": "单位，默认「个」（如 米/对/个）"},
                    },
                    "required": ["name", "quantity", "unit_price"],
                },
            },
            # ── 工艺规格透传（issue #4346 / 设计文档 §4.9）──────────────────────────
            # 这些字段**不参与算料**，只随报价单展示并被 order_create **原样落库**，
            # 使「报价单展示的工艺参数 === 订单落库值」（一致性硬约束）。
            # 【红线】值一律来自引导清单/顾客勾选；**不传就不传**，不要猜、不要补默认。
            "curtain_type": {
                "type": "string",
                "description": (
                    "部位/帘种（引导清单已采集）：布帘/纱帘/帘头。"
                    "**不要猜**——顾客没说就不传；传错会让加工单取到错误工序路线"
                ),
                "enum": ["布帘", "纱帘", "帘头"],
            },
            "craft": {
                "type": "string",
                "description": (
                    "安装工艺（引导清单已采集，须与工序库枚举逐字一致）：韩褶/打孔/穿杆/平幔。"
                    "注意与 mounting 是**两层**（mounting 是悬挂方式英文枚举），**不要互相推导**。"
                    "「四爪钩」不是工艺（是加工项/配件，issue #4365 起不可传）"
                ),
                "enum": ["韩褶", "打孔", "穿杆", "平幔"],
            },
            "is_shaped": {
                "type": "boolean",
                "description": (
                    "是否定型（引导清单已采集：布帘/帘头默认是、纱帘默认否）。"
                    "不传则报价单不展示该行"
                ),
            },
            "style": {
                "type": "string",
                "description": (
                    "款式（引导清单/顾客选择）：单色/拼色。"
                    "传「拼色」时报价**另加拼色加价**（用户 2026-09-21 裁定，真值源 §10：元/米 × 该款面料米数）"
                    "—— 加价由本工具算进 `total` 并单列 `mixed_color_surcharge`/`breakdown`，"
                    "**不要**自己心算或另加一笔（重复加价 = 多收钱）"
                ),
                "enum": ["单色", "拼色"],
            },
            "processing_items": {
                "type": "array",
                "items": {"type": "string"},
                "description": (
                    "下单勾选的**加工项**名称（如 接高布带 / 花边 / 打孔）；会按租户目录的算料规则"
                    "（calc_rule）自动带入额外用料（如接高布带 15cm/片）。"
                ),
            },
            "special_options": {
                "type": "array",
                "items": {"type": "string"},
                "description": (
                    "下单勾选的**特殊选项**（部位级，19 项枚举，如 拼1次/加铅块/加花边/抱枕/布绑带）。"
                    "按租户目录的算料规则（calc_rule）自动带入额外用料（如绑带按开数加料）；"
                    "拼色用料系数由 拼1次/拼2次 决定，其余随报价单展示与订单落库透传"
                ),
            },
        },
        "required": ["window_width", "window_height"],
    }

    async def execute(
        self,
        context: ToolContext,
        window_width: float,
        window_height: float,
        mounting: str = "eyelet",
        fullness: Optional[float] = None,
        fabric_width: float = 2.8,
        fabric_widths: Optional[List[float]] = None,
        fabric_price: Optional[float] = None,
        has_pattern: bool = False,
        pattern_repeat: float = 0.0,
        open_count: int = 1,
        pleat_count: Optional[int] = None,
        source: str = "formula",
        craft_tier: Optional[str] = None,
        accessories: Optional[List[Dict[str, Any]]] = None,
        curtain_type: Optional[str] = None,
        craft: Optional[str] = None,
        is_shaped: Optional[bool] = None,
        style: Optional[str] = None,
        special_options: Optional[List[str]] = None,
        processing_items: Optional[List[str]] = None,
    ) -> ToolResult:
        """执行算料报价"""
        if not self.check_permission(context):
            return ToolResult(
                success=False,
                error="权限不足",
                message="您没有权限使用算料功能",
                suggestion="请联系管理员",
            )

        # 参数校验
        if not window_width or window_width <= 0:
            return ToolResult(
                success=False,
                error="缺少窗宽",
                message="请提供窗户宽度（米）",
                suggestion="请告诉客户窗户的宽度，例如「窗宽3米」",
            )
        if not window_height or window_height <= 0:
            return ToolResult(
                success=False,
                error="缺少窗高",
                message="请提供窗户高度（米）",
                suggestion="请告诉客户窗户的高度，例如「窗高2.7米」",
            )
        if mounting not in DEFAULT_FULLNESS:
            return ToolResult(
                success=False,
                error="不支持的悬挂方式",
                message=f"悬挂方式 {mounting} 不支持",
                suggestion="悬挂方式仅支持：打孔(eyelet)/韩式褶(s_hook)/四爪钩(hook)/罗马帘(roman)",
            )

        # GB/T 47746-2026 承诺边界：面料单价缺失时禁止按默认 30 元/米兜底报价
        # （默认价可能与真实售价不符，属编造报价承诺）。必须先查商品拿到真实单价再报价。
        if fabric_price is None:
            return ToolResult(
                success=False,
                error="缺少面料单价",
                message="缺少面料单价，请先查商品信息再报价",
                suggestion="请先调用 product_detail 或 product_search 查询该商品的面料单价（元/米），拿到真实单价后再重新计算报价",
            )

        # 本租户算料口径（issue #4922）：口径**零自造** —— 只来自服务端返回值。
        # 三条口径（与服务端下单路径 `CraftCalcClient` 同族）：
        #   ① 缺行 ⇒ 不传 config（引擎默认，逐字同口径 = 零回归）；
        #   ② **服务端答复了**却读不通（4xx/5xx/形状漂移）⇒ **fail-closed**（不算料 + 可行动话术）；
        #   ③ **服务端没答**（不可达/熔断）⇒ 显式降级 + 留痕（`config_source` + 报价单 warning 明说）。
        try:
            config, config_source = await load_tenant_craft_calc_config(
                context.tenant_id, context.user_id)
        except CraftCalcConfigUnavailable as e:
            logger.error(
                f"[curtain-calc] 算料口径不可用: tenant={context.tenant_id} err={e}")
            if e.response is not None:
                # 服务端给了失败响应（4xx）⇒ 走唯一映射点：权限拒绝 = 终态 + 可行动话术（issue #4103）
                return admin_api_failure(
                    e.response,
                    error="算料口径不可用",
                    message="读取本租户的算料口径失败，为避免按错误口径报价，本次不报价",
                    suggestion=(
                        "请稍后重试；若持续失败，请让管理员在「角色管理 → 岗位权限」"
                        "为该账号开通「加工管理」权限（本租户算料口径的读面权限）后重新报价"),
                )
            return ToolResult(
                success=False,
                error="算料口径不可用",
                error_code="CRAFT_CALC_CONFIG_UNAVAILABLE",
                message="读取本租户的算料口径失败，为避免按错误口径报价，本次不报价",
                suggestion=(
                    "请确认 admin-api 服务正常后重试。本工具必须按本租户"
                    "「企业基础设置 → 算料口径」的口径算料，系统不会用引擎默认口径顶替。"),
            )

        calc_rules = await load_addon_calc_rules(
            context.tenant_id, context.user_id, processing_items, special_options)

        try:
            quote = build_quote(
                window_width=float(window_width),
                window_height=float(window_height),
                mounting=mounting,
                fullness=fullness,
                fabric_width=float(fabric_width),
                # 候选门幅集（issue #5016）：给了 ⇒ 由 `resolve_fabric_plan` 自动选门幅 + 自动定
                # 加工类型（`fabric_width` 被忽略）；没给 ⇒ 既有单一门幅口径逐值不变。
                fabric_widths=fabric_widths,
                fabric_price=float(fabric_price),
                has_pattern=has_pattern,
                pattern_repeat=pattern_repeat,
                open_count=int(open_count),
                pleat_count=int(pleat_count) if pleat_count is not None else None,
                source=source,
                craft_tier=craft_tier,
                accessories=accessories,
                curtain_type=curtain_type,
                craft=craft,
                is_shaped=is_shaped,
                style=style,
                special_options=special_options,
                config=config,
                calc_rules=calc_rules,
            )

            logger.info(
                f"[curtain-calc] quote: W={window_width} H={window_height} "
                f"mounting={mounting} fullness={quote['fullness']} "
                f"meters={quote['fabric_meters']} total={quote['total']} "
                f"formula={quote['formula_used']} config_source={config_source} "
                f"| tenant={context.tenant_id}"
            )

            # `config_source` = 本次用的是哪一份口径（`tenant` / `default(no_row)` /
            # `default(fetch_failed)`）—— 留痕，不静默。
            data = {**quote, "config_source": config_source}
            if config_source == CONFIG_SOURCE_DEFAULT_FETCH_FAILED:
                # 显式降级：**明说**本次不是本租户口径（不静默回落 —— 同 `OrderCraftFields` 的 amber 提示）
                data["warning"] = " ".join(w for w in [quote["warning"], CONFIG_FETCH_FAILED_NOTE] if w)

            return ToolResult(
                success=True,
                data=data,
                summary=(
                    f"算料结果：{quote['fabric_meters']}米，总价¥{quote['total']} "
                    f"（面料¥{quote['fabric_cost']}+加工¥{quote['processing_cost']}"
                    f"+辅料¥{quote['accessory_cost']}+安装¥{quote['install_cost']}"
                    # 拼色加价：**只在真的收了这一笔时**才进括号（单色款 summary 一字不变）
                    + (f"+拼色加价¥{quote['mixed_color_surcharge']}"
                       if quote["mixed_color_surcharge"] else "")
                    + "）"
                ),
                message=(
                    f"算料完成：共需面料 {quote['fabric_meters']} 米，总价 ¥{quote['total']}"
                    "（以上为 AI 按您提供尺寸的预估报价，最终以实际测量/确认为准）"
                ),
            )
        except ValueError as e:
            # 参数类拒绝（显式辅料不合法 / 褶皱倍数低于红线）→ 把原因回给模型让它自纠，
            # 不与「算料失败」混成一个笼统错误（fail-closed：不猜默认值、不静默丢弃）
            logger.warning(f"[curtain-calc] rejected: {e}")
            return ToolResult(
                success=False,
                error="参数不合法",
                message=str(e),
                suggestion=(
                    "请核对该参数后重试；辅料（如罗马圈）必须由顾客显式给出数量与单价，"
                    "不得按面料米数推导"
                ),
            )
        except Exception as e:
            logger.error(f"[curtain-calc] Failed: {type(e).__name__}: {e}")
            return ToolResult(
                success=False,
                error="tool_execution_failed",
                message="算料失败，请稍后重试",
                suggestion="请检查窗宽窗高是否正确，确认后重试",
            )
