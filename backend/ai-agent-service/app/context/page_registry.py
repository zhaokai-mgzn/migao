"""页面上下文解释与教学（issue #5371 · B 端能力地图族 4）—— route → 真值源登记表 + 默认拒绝的注入面。

## 为什么需要机械判据（病根）

B 端最贵的成本是**培训成本**（「这个字段什么意思」「这单为什么是这个价」「这个报错怎么解决」），
而知识已经在库里 —— 缺的只是「用户在哪一页」这个入口。浮动面板（`FloatingAssistant.tsx`）
与生意管家同屏 ⇒ 前端**能**直接读到 route 与当前实体。

⚠️ **但它的失效模式是「让人更烦」**：**猜错页面比不猜更烦** ——
用户明明在商品页，生意管家却拿订单页的口径解释，这比「我不知道你在哪一页」糟糕得多。
⇒ 本模块的三条纪律（缺一不可，逐条有判据）：

1. **注入面按角色裁剪**（上下文注入是**新的越权面**）：只传 `route` + 实体 `id`，
   **绝不传实体快照**；实体 id 还要过该页登记的**对象读码**（缺码 ⇒ 该字段根本不出现）。
   角色**只从服务端会话取**（客户端递交的 `role` 一律不读）。
   *运输形态*：`ChatSendRequest.page_context` 一个**可选结构化字段**
   （`{"route": …, "entityId": …}`）—— 不复用 `message` 前缀协议：页面上下文是**元数据**，
   不是用户说的话（`__FORM__` 的表单值本身是内容，才需要成为消息）。
2. **`route → 真值源` 显式登记**（`TRUTH_SOURCES` + `PAGE_REGISTRY`）—— **不让 LLM 挑**：
   答案必须引登记的真值源（`citation`），不是 LLM 编的解释。
3. 🔴 **未登记的 route ⇒ 不注入**（**默认拒绝，不是默认放行**）：退回普通问答 +
   如实说「我不确定你现在在哪一页」。与「**没有处置入口的推送不发**」同源：**宁可不说，也不要猜错**。

## 登记表本身受判据约束（未登记即**不生效**，不是放行）

- `PAGE_REGISTRY` 引用未登记的 `truth_source` ⇒ `build_page_context` **不注入**（fail-closed）；
- `PAGE_REGISTRY` 的权限码必须是**真存在的码**（判据对 `RegistrationService`/`PermissionService` 的
  权限目录逐值核，见 `tests/unit_ci_workflows/test_page_context_registry.py`）；
- 真值源 `path` 必须真实存在（不存在 ⇒ 判据红 ⇒ 不许把「编的解释」伪装成真值源）。

## 明确定位（不做的事）

- **不做实体内容读取**：本模块只带 `id` 引用；实体内容由服务端既有读取面（工具/端点）
  **按该角色权限**再取一次。**复用既有读取面，不新开**。
- **不做知识库构建**（`knowledge_search` 已有）、**不做跨页面/跨实体追问**（属族 5 与对话层）。

## 登记面的覆盖面受元守卫约束（issue #6215）

登记表从 #5371 的 6 条扩到 10 条时，**覆盖面本身成了会红的东西**（在此之前漏登记是**沉默**的）：

- **双向相等**：`frontend/admin-web/src/config/menu.ts` 的每个菜单 route ⇄
  `PAGE_REGISTRY ∪ 豁免台账` —— 漏登记 / 多登记（悬挂）/ 两边都有 ⇒ 逐条判红；
- **豁免台账** = `tests/unit_ci_workflows/page_context_exemptions_ledger.json`
  （每条带 `reason` + **具名**重启条件；**只许缩短**：存量冻结 + 新增即红）；
- **登记项自证**：`truth_source` 必须在册、真值源 `path` 必须真实存在、权限码必须在
  admin-api 权限目录里（复用既有解析器）；真值源**没有**登记项引用 ⇒ 也判红（死条目）；
- 判据 = `tests/unit_ci_workflows/test_page_context_registry_coverage.py`（用例 MC-075，
  **纯静态、零 ai-agent 依赖**）。

🔴 **不许编口径**：确证不了「这份文件就是这一页的口径」的页面 ⇒ **进豁免台账，不进登记表**
（宁可少登记，也不许让 LLM 拿一份不相关的文档解释这一页）。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, fields
from typing import Any, Dict, Optional, Tuple

# C 端硬闸复用既有单点口径（`app/tools/base.py`，与 ToolContext.ticket_source 同源）——
# 页面上下文是**商户员工**的面：C 端顾客不进 B 端页面上下文（不新造第二套身份判定）。
from app.tools.base import CUSTOMER_ONLY_ROLES

#: 路径字符集：**只认路径**。查询串 / 片段在 `normalize_route` 里被丢弃（防 PII 进日志）；
#: `%` / 空格 / 非 ASCII 一律**拒绝**（URL 编码夹带 PII 的形态进不来）。
_ROUTE_RE = re.compile(r"^/[A-Za-z0-9/_.\-]*$")
_ROUTE_MAX_LEN = 200

#: 实体 id 形态：**必须含数字**（把 `new` / `edit` / `routings` / `production` 这类**路由词**挡在外面
#: —— 它们不是对象 id，当成 id 注入就是「猜错页面」的同族错误）。
#: 前端 `page-context.ts` 用**同一条**形态（语料一致性守卫：两侧对同一组样本判决必须一致）。
ENTITY_ID_RE = re.compile(r"^(?=.*[0-9])[A-Za-z0-9_\-]{2,64}$")

#: 上下文字段白名单（**静态契约**：`PageContext` 不得长出第四个字面量字段 ——
#: 新增字段必须同批登记进本元组，否则判据红。这是「不含实体快照 / 敏感字段」的机械形态）。
CONTEXT_FIELDS: Tuple[str, ...] = ("route", "truth_source", "entity_id")

#: 注入信封的**结构锚**（渲染与「读回剥离」共用同一组常量 —— 各写一份必然漂移，
#: 见 `strip_page_context_envelope`）。🔴 它们**不是**给用户看的：信封只属于「本轮送给 LLM 的文本」，
#: **不落库**（issue #7112：信封被当成用户消息落库 ⇒ 切回会话时整段内部提示上屏）。
PAGE_CONTEXT_ENVELOPE_OPEN = "（生意管家正在用户当前页面上："
PAGE_CONTEXT_ENVELOPE_TAIL = "仅当用户的问题与当前页面或本页口径有关时才使用本提示；否则照常回答。"
PAGE_CONTEXT_ENTITY_LINE_PREFIX = "用户当前正在看的对象 id："
PAGE_CONTEXT_ENVELOPE_CLOSE = "）"

#: 用户可见的降级提示（**常量**：不含 route、不含 id —— 未登记页面的路径绝不进 LLM 上下文）。
PAGE_CONTEXT_UNKNOWN_NOTICE = (
    "（提示：本次没有可用的页面上下文 —— 无法确认用户当前在哪一页。"
    "若用户的问题依赖「他在哪一页」，请**如实说明你不确定**并请他说明页面名称；"
    "不要猜测页面，也不要按猜测的页面口径解释。）"
)


@dataclass(frozen=True)
class TruthSource:
    """一个**登记在册**的真值源（解释的唯一依据）。"""

    #: 用户可见的中文来源名（上屏用；不含仓库路径等技术字面量）
    label: str
    #: 用户可见的来源标注（回复里必须写出它 ⇒ 解释可**追溯**到登记的源）
    citation: str
    #: 仓库相对路径（机器可核的追溯锚点；判据逐条核它**真实存在**）
    path: str


#: 真值源登记表。**未登记的真值源 id ⇒ 那条 route 不生效**（fail-closed，见 `build_page_context`）。
TRUTH_SOURCES: Dict[str, TruthSource] = {
    # 供应商档案（issue #7369，P0-1 段 1）：口径写在服务层 javadoc（账期三态 / 状态域 / 与单据快照的区别），
    # 不编第二份说明文档。
    # 采购单（issue #7369 段 4）：状态派生 / 不许超收 / 关单须写原因的**全部口径**都在服务层 javadoc，
    # 不在别处再写一份（两份口径必然漂）。
    "purchase-order-lifecycle": TruthSource(
        label="采购单与收货（下单 / 分次收货 / 关闭）",
        citation="依据：采购单状态与收货口径（服务层说明）",
        path="backend/admin-api/src/main/java/com/migao/admin/service/PurchaseOrderService.java",
    ),
    # 价格本（issue #7375 段 3）：优先级链（协议 > 等级 > 阶梯 > 标准）/ 价必须 > 0 /
    # 低于成本要审批 —— 全部口径写在服务层 javadoc。
    "price-books": TruthSource(
        label="价格本（协议价 / 等级价 / 阶梯价）",
        citation="依据：价格本与改价口径说明（优先级与审批）",
        path="backend/admin-api/src/main/java/com/migao/admin/service/PriceBookService.java",
    ),
    # 经营报表（issue #8852）：原「经营概览」+「报表中心」合并为一页 ⇒ 页面上下文也收敛成**一个**真值源，
    # 口径说明写在设计文档里（看板卡片口径 + 报表四条展示纪律 + 区间作用面），不再分别挂两份。
    "business-reports": TruthSource(
        label="经营报表（今日经营 / 趋势 / 毛利 / 滞销 / 业绩 / 质量成本 / 账龄）",
        citation="依据：经营报表页口径说明（看板卡片口径 + 报表合计可复算 / 空数据留空 / 未知不填 0）",
        path="docs/design/business-reports-page.md",
    ),
    # 盘点（issue #7373）：账面快照 / 差异必须经审批 / 只改数量不动成本 —— 全部口径在服务层 javadoc。
    "stocktake-counting": TruthSource(
        label="盘点（账面快照 · 实盘 · 差异审批）",
        citation="依据：盘点口径说明（账面是出任务当刻的快照；有差异须先经审批；只调数量不动成本）",
        path="backend/admin-api/src/main/java/com/migao/admin/service/StocktakeService.java",
    ),
    # 返工（issue #7377）：状态机（待开工/返工中/已完成/已取消）+ 完工回写售后 + 成本口径
    # （返工成本 = 返工报工计件金额，返工单本身不产生金额）—— 全部口径在服务层 javadoc。
    "rework-order-lifecycle": TruthSource(
        label="返工单口径（状态机 · 完工回写售后 · 成本走返工报工）",
        citation="依据：返工单口径说明（同一售后单同时只能有一张未完结返工单；完工才回写售后状态；本单不产生金额）",
        path="backend/admin-api/src/main/java/com/migao/admin/service/ReworkOrderService.java",
    ),
    # 🔴 2026-10-24（issue #7593）：`approval-decision` **真值源已删** —— 它唯一的引用者 =
    # `/approvals` 的 PageEntry，该页撤出侧边栏后登记被销账 ⇒ 留着就是「死条目」
    # （判据 `truth_sources_are_registered` 会红：没有任何登记项引用的真值源）。
    # ⚠️ 代价如实登记：生意管家**不再持有「审批四态 / 批一次用一次 / 不能自批」的口径引用**。
    # 重启条件见 issue #7593：给「顶栏入口页」这一类节点一个登记位后，把本真值源与 PageEntry 一起恢复。
    "supplier-master-data": TruthSource(
        label="供应商档案（供应商主数据）",
        citation="依据：供应商档案口径（服务层说明）",
        path="backend/admin-api/src/main/java/com/migao/admin/service/SupplierService.java",
    ),
    "curtain-fabric-quote-rules": TruthSource(
        label="窗帘布料算料与计价口径",
        citation="依据：本店算料与计价口径说明",
        path="docs/curtain-fabric-quote-rules.md",
    ),
    "craft-calc-glossary": TruthSource(
        label="算料口径与术语说明（算料口径 · 算料配置）",
        citation="依据：算料口径与术语说明",
        path="frontend/admin-web/src/lib/craft-calc-glossary.ts",
    ),
    "curtain-production-process-standard": TruthSource(
        label="窗帘加工工序与工艺路线标准",
        citation="依据：本店加工工序与工艺路线标准",
        path="docs/curtain-production-process-standard.md",
    ),
    # ── issue #6215 扩面新增（登记面 6 → 10 条）：每条都指到「**确为该页口径**」的文件 ──
    "curtain-production-rules": TruthSource(
        label="窗帘生产与计件规则清单（生产 · 工序 · 计件）",
        citation="依据：本店生产与计件规则清单",
        path="docs/curtain-production-rules.md",
    ),
    "sales-shipment": TruthSource(
        label="发货数量口径（下单数量 vs 实发数量，各归其 owner）",
        citation="依据：本店发货数量口径说明",
        path="frontend/admin-web/src/lib/sales-shipment.ts",
    ),
    # issue #6404：库存明细页的口径 = 「变动前 → 变动后」逐行解释 + 原因枚举 +
    # **成本 NULL 显示「未知」不伪造 ¥0.00**（真值源就是该页唯一的展示口径模块）
    "stock-ledger-display": TruthSource(
        label="库存流水口径（变动前 → 变动后 · 原因枚举 · 成本未知不伪造）",
        citation="依据：本店库存流水口径说明",
        path="frontend/admin-web/src/lib/stock-ledger.ts",
    ),
    # issue #7140（= #5652 的商家面）：质检记录的展示口径 —— 一条 = **一件成品帘**、
    # 判定三态（合格 / 返工 / 报废）、**未检 ≠ 合格**、缺值印「—」不折 0。
    # 真值源 = 该口径的**唯一实现模块**（质检记录页与作业单质检区都从它取值）。
    # 操作日志（issue #10561）：字段与业务化表述、权限与保留口径在专门的设计文档里。
    # 企业资料（issue #10828）：从「生产设置」目录摘出为「组织管理」二级菜单；
    # 口径 = 企业设置重设计文档（企业名称 / 编码 / Logo / 单据抬头 / 收款码）。
    "enterprise-profile": TruthSource(
        label="企业资料（企业名称 / 企业编码 / Logo / 单据抬头 / 收款码）",
        citation="依据：企业设置页口径说明（企业资料与收款码）",
        path="docs/design/enterprise-settings-redesign.md",
    ),
    "operations-audit-log": TruthSource(
        label="操作日志（时间 / 操作人 / 动作 / 结果 / 操作详情 / IP）",
        citation="依据：操作日志页口径说明（业务化表述 · 权限 system:manage · 租户隔离）",
        path="docs/design/operations-audit-log.md",
    ),
    # 出库单（V196 / issue #7750）：问「出库单为什么没有草稿 / 库存怎么扣的 / 成品仓位怎么释放」
    # ⇒ 引服务层口径（建单即过账 = 一次请求内扣库存 + 落台账；成品出库只随发货并释放仓位）。
    "outbound-order-lifecycle": TruthSource(
        label="出库单口径（建单即过账 · 布料扣米数库存 · 成品释放仓位）",
        citation="依据：本店出库单口径说明",
        path="backend/admin-api/src/main/java/com/migao/admin/service/OutboundOrderService.java",
    ),
    "quality-inspection-display": TruthSource(
        label="质检记录口径（一件成品帘一条 · 合格/返工/报废 · 未检不折成合格）",
        citation="依据：本店质检记录口径说明",
        path="frontend/admin-web/src/lib/quality-check.ts",
    ),
}


@dataclass(frozen=True)
class PageEntry:
    """一条**显式登记**的 route → 真值源（登记表的条目形态）。"""

    #: 路由（`/orders/new` 精确；`/orders/*` 前缀通配）
    route: str
    #: 真值源 id（必须 ∈ `TRUTH_SOURCES`，否则本条目**不生效**）
    truth_source: str
    #: **页面级**读码：缺 ⇒ 整块不注入（页面都看不到，凭什么给它页面口径）
    page_permissions: Tuple[str, ...]
    #: **对象级**读码：缺 ⇒ `entity_id` 字段**不出现**（其余仍在）——「注入面按角色裁剪」的落点
    entity_permissions: Tuple[str, ...]


#: route → 真值源登记表（**未登记即不注入**；本表是「哪一页能注入」的唯一真值）。
PAGE_REGISTRY: Tuple[PageEntry, ...] = (
    # 采购单（issue #7369 段 4）：问「为什么还是部分收货 / 能不能改数量 / 关单干嘛用」⇒ 引服务层口径。
    PageEntry(
        route="/purchase-orders",
        truth_source="purchase-order-lifecycle",
        page_permissions=("inbound:view",),
        entity_permissions=(),
    ),
    # 价格本（issue #7375 段 3）：问「为什么按这个价 / 怎么加协议价 / 为什么保存被拒」⇒ 引服务层口径。
    PageEntry(
        route="/price-books",
        truth_source="price-books",
        page_permissions=("order:list",),
        entity_permissions=(),
    ),
    # 🔴 2026-11-09（issue #8852）：「报表中心」并入「经营报表」/ `/dashboard` ⇒ 本 route 的 PageEntry
    # **销账**（`/reports` 只剩重定向薄壳、没有菜单节点；留着就是「登记了不存在的页面」）。
    # 原报表口径由 `/dashboard` 的 `business-reports` 真值源承载（合并页仍在同一页问同一批口径）。
    # 盘点单（issue #7373）：问「差异为什么没批 / 盘亏怎么调账 / 账面数会不会变」⇒ 引服务层口径。
    PageEntry(
        route="/stocktakes",
        truth_source="stocktake-counting",
        page_permissions=("inbound:view",),
        entity_permissions=(),
    ),
    # 出库单（V196 / issue #7750）：与入库单对称的出口单据（布料手工出库 + 成品发货出库同形）。
    PageEntry(
        route="/outbound-orders",
        truth_source="outbound-order-lifecycle",
        page_permissions=("inbound:view",),
        entity_permissions=(),
    ),
    # 返工单（issue #7377）：问「为什么开不了返工 / 完工后售后怎么变 / 返工花了多少钱」⇒ 引服务层口径。
    PageEntry(
        route="/rework-orders",
        truth_source="rework-order-lifecycle",
        page_permissions=("after_sales:view",),
        entity_permissions=(),
    ),
    # 🔴 2026-10-24（issue #7593）：`/approvals` 的 **PageEntry 已删** —— 该页撤出侧边栏（入口改顶栏
    # `ApprovalBell`）⇒ 判据 2「登记表里有、挂不到任何菜单项 = 悬挂登记」会红，而豁免台账 `exemptions`
    # **只许缩短**（不能把新页塞进豁免）⇒ 只能销账。
    # ⚠️ 代价如实登记：生意管家**不再在审批页注入该页口径**，且 `approval-decision` 真值源因无人引用
    # 已同批删除（「死亡条目」判据会红）⇒ **审批口径问答也随之失去**（不只「导航」）。
    # 重启条件与修法见 issue #7593 的「已知缺口」节（与「AI 导航缺口」同一张单：
    # 需要给「顶栏入口页」这一类节点一个登记位，恢复 PageEntry + 真值源）。
    # 供应商档案（issue #7369）：页面上问「账期怎么算 / 停用是什么意思」⇒ 引服务层口径。
    PageEntry(
        route="/suppliers",
        truth_source="supplier-master-data",
        page_permissions=("inbound:view",),
        entity_permissions=(),
    ),
    PageEntry(
        route="/orders/new",
        truth_source="curtain-fabric-quote-rules",
        page_permissions=("order:create",),
        entity_permissions=("order:detail",),
    ),
    PageEntry(
        route="/orders/*",
        truth_source="curtain-fabric-quote-rules",
        page_permissions=("order:list",),
        entity_permissions=("order:detail",),
    ),
    PageEntry(
        route="/products/*",
        truth_source="craft-calc-glossary",
        page_permissions=("product:list",),
        entity_permissions=("product:list",),
    ),
    # 🔴 2026-10-09（issue #6580）：原 `/settings/params`（「参数总览」一级项）已**撤掉** ——
    # 它的内容并回 `/settings`（生产设置）的「算料口径」域，该路由现在只是**重定向**。
    # ⇒ 本登记随之删除（陈旧登记 = 让助手在一个只做跳转的页面上编口径）。
    # 算料口径的真值源仍由 `/settings` 与 `/production/routings` 两条 PageEntry 承载。
    PageEntry(
        route="/production/routings",
        truth_source="craft-calc-glossary",
        # issue #5291：生产域读码（页面节点 / 读端点 / 只读工具同码）。
        page_permissions=("production:view",),
        entity_permissions=("production:view",),
    ),
    PageEntry(
        route="/production/processing",
        truth_source="craft-calc-glossary",
        page_permissions=("production:view",),
        entity_permissions=("production:view",),
    ),
    PageEntry(
        route="/production/pool",
        truth_source="curtain-production-process-standard",
        page_permissions=("processing:manage",),
        entity_permissions=("processing:manage",),
    ),
    # ── issue #6215 扩面（6 → 10 条）：只登记「真值源**确为该页口径**」的页；确证不了的进豁免台账
    #    `tests/unit_ci_workflows/page_context_exemptions_ledger.json`（**只许缩短**），绝不硬塞 ──
    # ⚠️ 上面的 `/orders/*` 是**通配整族**：登记面把它读作「`/orders` 这一族」（含列表页本身，
    #    与既有的 `/products/*` 同式）；`/orders/new`（上面的精确条目）**优先于**它被命中。
    PageEntry(
        # 经营报表（issue #8852：原经营看板 + 报表中心合并）：看板卡片口径与显隐规则（能力位 gating）、
        # 五张报表的展示纪律与区间作用面 —— 同一页的口径由同一份设计文档承载。
        route="/dashboard",
        truth_source="business-reports",
        page_permissions=("dashboard:view",),
        entity_permissions=(),
    ),
    PageEntry(
        # 作业看板（= 作业单唯一入口，issue #4357）：订单 → 加工单的形态与粒度
        route="/production",
        truth_source="curtain-production-rules",
        page_permissions=("production:view",),
        entity_permissions=(),
    ),
    PageEntry(
        # 计件工资：计件口径与「个 / 件」数量兜底
        route="/production/piecework",
        truth_source="curtain-production-rules",
        page_permissions=("production:view",),
        entity_permissions=(),
    ),
    PageEntry(
        # 发货单（issue #5939）：数量口径（实发 vs 下单数量，各自 owner；「没这个数」不印 0）
        route="/shipments",
        truth_source="sales-shipment",
        page_permissions=("order:list",),
        entity_permissions=(),
    ),
    PageEntry(
        # 库存明细（issue #6404）：一行 = 一次 SKU 级库存变更（变动前 → 变动后）；
        # 页面读码 `product:list` = 端点方法级注解逐字同码
        route="/stock-ledger",
        truth_source="stock-ledger-display",
        page_permissions=("product:list",),
        entity_permissions=(),
    ),
    PageEntry(
        # 质检记录（issue #7140 = #5652 的商家面）：页面读码 / 守卫码 / 菜单节点码三处同码
        # `production:inspect`（该码只授质检员 + 管理员 —— 用户 2026-10-17 裁定保持现状）
        route="/quality-inspections",
        truth_source="quality-inspection-display",
        page_permissions=("production:inspect",),
        entity_permissions=(),
    ),
    PageEntry(
        # 企业资料（issue #10828）：从设置页内摘出为组织管理二级菜单；收款码并入本页。
        # 页面读码 / 菜单节点码 / 路由守卫码同码 = system:manage（仅管理员）。
        route="/settings/enterprise",
        truth_source="enterprise-profile",
        page_permissions=("system:manage",),
        entity_permissions=(),
    ),
    PageEntry(
        # 操作日志（issue #10561）：从设置页内摘出为组织管理二级菜单；
        # 页面读码 / 菜单节点码 / 路由守卫码同码 = system:manage（仅管理员）。
        route="/settings/audit-logs",
        truth_source="operations-audit-log",
        page_permissions=("system:manage",),
        entity_permissions=(),
    ),
)


@dataclass(frozen=True)
class PageContext:
    """注入面本身 = 三个字面量字段（**结构上装不下实体快照**）。

    `entity_id` 为 `None` = 该字段**被角色裁剪掉**（不是空串、不是占位符）。
    """

    route: str
    truth_source: str
    entity_id: Optional[str] = None

    def to_payload(self) -> Dict[str, str]:
        """序列化为**白名单键**的载荷（`None` 字段不出现 —— 裁剪 = 键缺席）。"""
        out: Dict[str, str] = {"route": self.route, "truthSource": self.truth_source}
        if self.entity_id is not None:
            out["entityId"] = self.entity_id
        return out


def normalize_route(raw: Any) -> str:
    """规范化 route：**只保留路径** —— 查询串 / 片段一律丢弃（防 PII 进日志）。

    非法形态（不以 `/` 开头 / 含 `%`、空格、非 ASCII / 过长 / 路径穿越）⇒ 返回 `""`
    ⇒ 调用方按「未登记」处理（**默认拒绝**，不是把脏数据放行）。
    """
    if not isinstance(raw, str):
        return ""
    s = raw.strip()
    if not s or len(s) > _ROUTE_MAX_LEN:
        return ""
    for sep in ("?", "#"):
        s = s.split(sep, 1)[0]
    if not s.startswith("/") or not _ROUTE_RE.match(s):
        return ""
    if ".." in s or "//" in s:
        return ""
    if len(s) > 1:
        s = s.rstrip("/") or "/"
    return s


def normalize_entity_id(raw: Any) -> Optional[str]:
    """实体 id 形态校验：不合形态 ⇒ `None`（**宁可少传，也不传一个不是 id 的东西**）。"""
    if not isinstance(raw, str):
        return None
    s = raw.strip()
    return s if ENTITY_ID_RE.match(s) else None


def resolve_truth_source(truth_source_id: Any) -> Optional[TruthSource]:
    """真值源 id → 登记项；**未登记 ⇒ None**（调用方据此不注入）。"""
    if not isinstance(truth_source_id, str):
        return None
    return TRUTH_SOURCES.get(truth_source_id)


def resolve_page_entry(route: Any) -> Optional[PageEntry]:
    """route → 登记项：**先精确、后最长前缀通配**；未登记 ⇒ `None`（默认拒绝）。"""
    normalized = normalize_route(route)
    if not normalized:
        return None
    for entry in PAGE_REGISTRY:
        if entry.route == normalized:
            return entry
    best: Optional[PageEntry] = None
    for entry in PAGE_REGISTRY:
        if not entry.route.endswith("/*"):
            continue
        prefix = entry.route[:-1]  # `/orders/*` → `/orders/`
        if normalized.startswith(prefix) and (best is None or len(entry.route) > len(best.route)):
            best = entry
    return best


def has_permissions(required: Tuple[str, ...], permissions: Any) -> bool:
    """权限判定 —— 与既有口径逐字同源（`menu-nav.hasPermission` / `BaseTool.check_permission`）：

    `*` = 通配全权限；无声明码 = 不设限。
    """
    if not required:
        return True
    granted = permissions or []
    if not isinstance(granted, (list, tuple, set, frozenset)):
        return False
    if "*" in granted:
        return True
    return all(code in granted for code in required)


def build_page_context(
    raw_route: Any,
    raw_entity_id: Any = None,
    *,
    role: str = "",
    permissions: Any = None,
) -> Optional[PageContext]:
    """构造本轮注入的页面上下文；**任何一步不成立都返回 `None`（默认拒绝）**。

    判据顺序（每一步都是 fail-closed）：
    1. route 规范化失败（脏形态 / 查询串夹带）⇒ `None`；
    2. **未登记的 route ⇒ `None`**（族 4 最重要的安全默认）；
    3. 真值源**未登记 ⇒ `None`**（登记表未登记即**不生效**，不是放行）；
    4. C 端角色（`CUSTOMER_ONLY_ROLES`，复用既有单点口径）⇒ `None`；
    5. 缺**页面级**读码 ⇒ `None`；
    6. 缺**对象级**读码 ⇒ `entity_id` 键**不出现**（其余字段仍在，页面口径仍可解释）。
    """
    route = normalize_route(raw_route)
    if not route:
        return None
    entry = resolve_page_entry(route)
    if entry is None:
        return None
    if resolve_truth_source(entry.truth_source) is None:
        return None
    if role in CUSTOMER_ONLY_ROLES:
        return None
    if not has_permissions(entry.page_permissions, permissions):
        return None
    entity_id = normalize_entity_id(raw_entity_id)
    if entity_id is not None and not has_permissions(entry.entity_permissions, permissions):
        entity_id = None
    return PageContext(route=route, truth_source=entry.truth_source, entity_id=entity_id)


def render_page_context(question: str, context: Optional[PageContext]) -> str:
    """把上下文渲染成本轮注入文本（LLM 无感协议，与 `__FORM__` 同族）。

    - 有上下文 ⇒ 页面 + **真值源登记信息**（`label` / `path` / 必须写出的 `citation`）；
    - 无上下文（含未登记 route）⇒ **常量降级提示**（route / id **一个字都不进**）。
    """
    if context is None:
        return PAGE_CONTEXT_UNKNOWN_NOTICE + question
    source = resolve_truth_source(context.truth_source)
    if source is None:  # pragma: no cover - 与 build_page_context 同步的纵深防御
        return PAGE_CONTEXT_UNKNOWN_NOTICE + question
    lines = [
        f"{PAGE_CONTEXT_ENVELOPE_OPEN}{context.route}",
        f"本页的口径说明以《{source.label}》为唯一真值源（{source.path}）；"
        f"解释本页字段/口径/价格时必须基于该真值源，并在答案里写明「{source.citation}」；"
        f"真值源没写到的内容不要替它编。",
        PAGE_CONTEXT_ENVELOPE_TAIL,
    ]
    if context.entity_id is not None:
        lines.append(f"{PAGE_CONTEXT_ENTITY_LINE_PREFIX}{context.entity_id}。")
    lines.append(PAGE_CONTEXT_ENVELOPE_CLOSE)
    return "".join(lines) + question


def strip_page_context_envelope(text: str) -> str:
    """从**会话历史里读出来的用户消息**剥掉页面上下文信封（issue #7112）。

    两个目的：
    1. **展示面**：切走再切回（`GET /history`）不该把内部提示当用户说的话上屏；
    2. **LLM 历史**：旧行里的 route 是**当时**那一页 —— 之后每一轮都带着它，正是
       「猜错页面比不猜更烦」的同族（过期上下文）。

    - 只认**开头**：以 `PAGE_CONTEXT_ENVELOPE_OPEN` 起头的才可能是我们渲染的信封；
      降级形态（`PAGE_CONTEXT_UNKNOWN_NOTICE`）同一条口径；
    - 结构锚取**渲染侧同一组常量** ⇒ 渲染改了而这里没跟上，
      `tests/test_page_context_persistence.py::test_strip_is_inverse_of_render_for_every_route` 当场红；
    - **形态不完整一律原样返回**（宁可比用户多显示一段，也**不吞用户的话**）。
    """
    if text.startswith(PAGE_CONTEXT_UNKNOWN_NOTICE):
        return text[len(PAGE_CONTEXT_UNKNOWN_NOTICE):]
    if not text.startswith(PAGE_CONTEXT_ENVELOPE_OPEN):
        return text
    tail_at = text.find(PAGE_CONTEXT_ENVELOPE_TAIL)
    if tail_at < 0:
        return text
    pos = tail_at + len(PAGE_CONTEXT_ENVELOPE_TAIL)
    if text.startswith(PAGE_CONTEXT_ENTITY_LINE_PREFIX, pos):
        line_end = text.find("。", pos)
        if line_end < 0:
            return text
        pos = line_end + 1
    if not text.startswith(PAGE_CONTEXT_ENVELOPE_CLOSE, pos):
        return text
    return text[pos + len(PAGE_CONTEXT_ENVELOPE_CLOSE):]


def context_field_names() -> Tuple[str, ...]:
    """`PageContext` 的字段名（供判据核「上下文装不下第四样东西」）。"""
    return tuple(f.name for f in fields(PageContext))