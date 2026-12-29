"""生意管家「导航类」指引的真值源（issue #5989 · P1）—— `功能 ⇄ 菜单路径 ⇄ 权限码 ⇄ 该角色可见性` + **默认拒绝**。

## 用户裁定（2026-10-02，逐字口径）

| 问题 | 裁定 |
|---|---|
| 真值源 | **C · 混合**：**结构性事实**（有哪些功能 / 在哪一页 / 你这角色能不能看）走**登记表**；**步骤/图文**留给知识卡片（**本包不做**） |
| 第一批范围 | **只做「导航类」**：只回答「**这个功能在哪一页 / 你这角色有没有权限**」；**不写操作步骤** |
| 问「怎么做」 | 给导航答案 + **如实说「我没有步骤级指引」**；**禁止 LLM 编步骤** |

## 病根（为什么必须有机械判据）

今天**没有任何**「功能 ↔ 页面 ↔ 角色可见性」的真值源：

- `app/context/page_registry.py`（族 4）只管「**你现在这一页**的数字/字段从哪来」，
  docstring 明写**不做知识库构建**、**不给操作步骤**；
- `knowledge_search` 的知识卡片是**面向顾客**的店务知识（faq/product/measure/aftersale/config），
  **不是**系统使用指引；
- 既有收口 #5454/#5457 只保证**话术里提到的菜单名是真的**（名字对），
  **不保证**「该功能在哪一页」「这个角色看不看得到」。

⇒ 没有真值源时，模型对「XX 在哪一页」只能**编**，而编出来的页面/权限无法被任何判据抓住。

## 三条纪律（缺一不可，逐条有判据）

1. **两层真值（混合口径的落点）**
   - **结构层**：`MENU_TREE` 是 `frontend/admin-web/src/config/menu.ts` 的**镜像**（节点 key /
     菜单名 / 路径 / 权限码），由判据**逐节点、逐字段、逐序**核（`ORDER_LOCKED`）；
     `menu.ts` 是菜单**单一源**，本文件**不解释**它、只镜像它。
   - **语义层（意图 → 功能）**：只能**显式登记**在 `NAV_FEATURES` 里。
     🔴 **不让 LLM 挑、不做自由匹配、不做近似匹配** —— 匹配是**确定性最长前缀**（`resolve_feature`），
     命中不了就 `None`。
2. **未登记 ⇒ 默认拒绝**（fail-closed）：`resolve_feature` 未命中 ⇒ 工具不返回任何路径/权限码，
   只说「我没有这条指引」。**不猜「可能在哪」**。
3. **角色裁剪**：可见性**只按服务端会话的 `permissions`** 判（`ToolContext.permissions`），
   **不读任何客户端递交的 role / roleName**（与 `page_registry.py` 同纪律）；
   无权 ⇒ **不把路径与权限码说出去**，但仍然 **citation 可溯**（引登记项 → 菜单节点）。

## 派生的机器可核部分（**不手抄第二份**）

- **路径 / 权限码 / 菜单名**：全部来自 `MENU_TREE`（= `menu.ts` 的镜像），
  `NAV_FEATURES` **只登记节点 key**，路径与码**派生** ⇒ 登记项引用不存在的节点即红；
- **权限码目录**：判据逐值核 `RegistrationService` / `PermissionService` 的权限目录
  （复用 `tests/unit_ci_workflows/test_agent_permission_parity.py` 的解析器，**不造第二套**）。

## 为 P2（主动新手引导）预留的接口

`visible_nodes(permissions)` / `nodes_for_feature()` / `resolve_feature()` 已经同时回答
「**这一页有什么**（节点 key + 菜单名 + 路径 + 码）」与「**哪些角色能看**（按会话权限现算）」——
P2 的推送面直接复用本模块，**不要另造第二份真值**（本包只提供接口，不做推送）。

## 明确不做（照实登记）

- **不做步骤/图文**：知识卡片的面（业务方维护），本模块结构上不含 steps 字段；
- **不做自由匹配 / 同义词推断 / 拼音纠错**：说法必须**接地**（与所属菜单名 / 本功能 `label`
  有包含关系）且**不被别的功能更长说法遮蔽**，判据逐条核（`problems_aliases_grounded` /
  `problems_shadowed_aliases`）—— 这一条把「说法表退化成同义词词典」的漂移堵在门外；
- **不查实体、不调 admin-api**：纯本地只读（无 HTTP 调用点 ⇒ 登记进 `LOCAL_ONLY_TOOLS`）。

## 类级判据（issue #6062：让「同类覆盖缺口」进不来）

| # | 判据 | 红 |
|---|---|---|
| ① | **每个菜单节点至少一条可命中的说法** | 某节点没有任何说法能命中 ⇒ 红（那个页面用户永远问不到） |
| ② | **没有空登记（死条目）** | 某条说法永远解不出它自己的功能 ⇒ 红（登记了但不生效） |
| ③ | **说法 ⇄ `menu.ts` 同步** | 说法与镜像漂移 ⇒ 红（页面增删/改名必须同批改登记表） |

判据的独立实现（**不 import 本模块**，纯静态）在
`tests/unit_ci_workflows/test_menu_navigator.py`；行为面在
`backend/ai-agent-service/tests/test_nav_guide.py`。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Dict, FrozenSet, Iterable, Optional, Sequence, Tuple

#: 菜单组（`menu.ts` 的 `menuGroups`）—— key 与组名逐字同源，顺序即渲染顺序。
#: 🔴 2026-11-06（用户裁定「生意管家菜单调整」）：仍为**八组**，但**组名与组内成员已重排** ——
#: 旧「交易管理」+「基础资料」合并为「订单/商品」、新增「财务」、「质量」正名「质量管理」、
#: 「仓储与物料」正名「仓储/物料」、入库单由供应链移入仓储/物料。
#: （#7087 起「工作台」组已整组撤销：经营概览升为最前席位一级项、每日简报菜单项删除。）
MENU_GROUPS: Tuple[Tuple[str, str], ...] = (
    ("customer-service", "客户服务"),
    # 订单/商品（2026-11-06 用户裁定）：旧「交易管理」+「基础资料」合并 —— 订单管理 / 商品管理 /
    # 价格本 / 客户列表（开单链：卖什么 → 什么价 → 卖给谁 → 成交）
    ("orders-products", "订单/商品"),
    ("production-center", "生产管理"),
    # 质量管理（2026-10-29 issue #8086 拆出、2026-11-06 用户正名）：质检记录 / 返工单
    ("quality", "质量管理"),
    # 仓储/物料（2026-11-06 用户正名；入库单由供应链移入）
    ("inventory-center", "仓储/物料"),
    # 财务（2026-11-06 用户裁定新建）：财务对账 / 计件工资
    ("finance-center", "财务"),
    ("supply-chain", "供应链"),
    ("org-center", "组织管理"),
)
#: 菜单组 key → **商家可见**的组名（上表的显示名一列）。
#: 🔴 上屏文案**只许用显示名**（issue #7324）：`trade-center` / `production-center` 这类内部 key
#: **不得**进商家可见面（`migao-dev-flow` §31 P3「不摆内部标识」）。
MENU_GROUP_LABELS: Dict[str, str] = dict(MENU_GROUPS)

#: 一级独立菜单项（`menu.ts` 的 `standaloneTopItems` / `standaloneItems`）的组归属哨兵。
#: 它们**不在任何组里** —— 用字面量而不是空串，避免「漏填」与「真的没有组」长得一样。
STANDALONE_GROUP = "(一级独立项)"


@dataclass(frozen=True)
class MenuNode:
    """`menu.ts` 的一个**导航型**节点（有 `path` 才有它）。

    **派生关系**：`group` / `label` / `path` / `permission_code` 四列全部来自 `menu.ts`，
    本文件不新增第五列（`MENU_TREE_ORDER_LOCKED` 逐节点逐字段核）。
    """

    group: str
    label: str
    path: str
    permission_code: str


#: `menu.ts` 的**全量导航节点**（现取 2026-12-26：**28 项** = 8 组 25 项 + 一级独立项 3
#: —— 经营报表 / 生产设置 / 通知中心；issue #8852 把经营概览 + 报表中心合成一个页面；
#: issue #10561 把「操作日志」挂进组织管理）。
#: 顺序 = `menu.ts` 的渲染顺序；判据按 `MENU_TREE_ORDER_LOCKED` 比对（**顺序也锁**）。
#: 🔴 2026-11-06（用户裁定）：组与组内顺序整体重排（客户服务 / 订单/商品 / 生产管理 / 质量管理 /
#: 仓储/物料 / 财务 / 供应链 / 组织管理）。本镜像**必须**与 `menu.ts` 同批（判据 =
#: tests/unit_ci_workflows/test_menu_navigator.py 的「MENU_TREE 的顺序与 menu.ts 的顺序不同」）。
MENU_TREE: Tuple[MenuNode, ...] = (
    # 最前席位一级项（issue #7087）：渲染在**所有分组之前**（登录落点 = 第一个可见菜单项）。
    MenuNode(STANDALONE_GROUP, "经营报表", "/dashboard", "dashboard:view"),
    # 客户服务（2026-11-06：组内顺序 = 在线接待 → 售后工单 → 知识库）
    MenuNode("customer-service", "在线接待", "/agent-workspace/human-sessions", "agent:session:view"),
    MenuNode("customer-service", "售后工单", "/after-sales", "after_sales:view"),
    MenuNode("customer-service", "知识库", "/knowledge", "knowledge:view"),
    # 订单/商品（2026-11-06 新组；组内顺序 = 用户逐字）
    MenuNode("orders-products", "订单管理", "/orders", "order:view"),
    MenuNode("orders-products", "商品管理", "/products", "product:view"),
    MenuNode("orders-products", "价格本", "/price-books", "order:list"),
    MenuNode("orders-products", "客户列表", "/customers", "customer:view"),
    # 生产管理（2026-11-06：计件工资移出 → 财务）
    MenuNode("production-center", "作业单", "/production", "production:view"),
    MenuNode("production-center", "批量派单", "/production/pool", "processing:view"),
    # 质量管理（issue #8086 拆出；2026-11-06 正名）
    MenuNode("quality", "质检记录", "/quality-inspections", "production:inspect"),
    MenuNode("quality", "返工单", "/rework-orders", "after_sales:view"),
    # 仓储/物料（2026-11-06：入库单移入并排第一；组名正名）
    MenuNode("inventory-center", "入库单", "/inbound-orders", "inbound:view"),
    MenuNode("inventory-center", "盘点单", "/stocktakes", "stock:view"),
    MenuNode("inventory-center", "出库单", "/outbound-orders", "stock:view"),
    MenuNode("inventory-center", "发货单", "/shipments", "order:list"),
    MenuNode("inventory-center", "库存明细", "/stock-ledger", "product:list"),
    MenuNode("inventory-center", "余料台账", "/production/remnants", "processing:manage"),
    MenuNode("inventory-center", "省料分析", "/production/saving-board", "product:list"),
    # 财务（2026-11-06 新组）：财务对账 / 计件工资
    MenuNode("finance-center", "财务对账", "/finance", "finance:view"),
    MenuNode("finance-center", "计件工资", "/production/piecework", "production:view"),
    # 供应链（2026-11-06：入库单移出；采购单 → 供应商）
    MenuNode("supply-chain", "采购单", "/purchase-orders", "purchase:view"),
    MenuNode("supply-chain", "供应商", "/suppliers", "supplier:view"),
    # 组织管理
    MenuNode("org-center", "员工管理", "/employees", "employee:view"),
    MenuNode("org-center", "岗位权限", "/roles", "system:view"),
    MenuNode("org-center", "操作日志", "/settings/audit-logs", "system:manage"),
    MenuNode("org-center", "企业资料", "/settings/enterprise", "system:manage"),
    # 尾席位一级项（`standaloneTopItems`）：本镜像的**声明顺序**与 `menu.ts` 一致
    # （`menu.ts` 里该数组声明在 `menuGroups` 之后 ⇒ 本节点排在组之后；渲染位另由
    # `STANDALONE_TOP_AFTER_GROUP_KEY` 表达 —— 判据 1b 比的是声明顺序，不是渲染位）。
    MenuNode(STANDALONE_GROUP, "生产设置", "/settings", "production:view"),
    MenuNode(STANDALONE_GROUP, "通知中心", "/notifications", ""),
)

#: 判据的**核对锚**（issue #5989）：与 `MENU_TREE` 逐节点逐字段比对的**有序**四元组序列。
#: 为什么另立一份而不是「直接读 MENU_TREE」：**注入式红证要能改一处而别的读法不变**
#: —— 判据读的是本锚，`MENU_TREE` 是被测对象；两者不一致 ⇒ 红（含顺序、含空码节点）。
MENU_TREE_ORDER_LOCKED: Tuple[Tuple[str, str, str, str], ...] = tuple(
    (n.group, n.label, n.path, n.permission_code) for n in MENU_TREE
)


@dataclass(frozen=True)
class NavFeature:
    """一条**显式登记**的「意图 → 功能 → 菜单节点」（语义层，**只能人登记**）。

    `node_keys` 里放的是 `MENU_TREE` 的 `(group, label)` —— **不是**路径、**不是**权限码：
    路径与码一律从 `MENU_TREE` 派生（这样 `menu.ts` 改了路径/码，本表不需要跟改，
    但会**当场判红**直到本表与镜像对齐）。
    """

    #: 登记项 id（citation 的可追溯锚：`登记项 #<id>`）
    feature_id: str
    #: 功能名（上屏用；建议逐字等于主菜单名）
    label: str
    #: 该功能落在哪些菜单节点（多节点 = 同一功能分布在多页，各自独立裁剪）
    node_keys: Tuple[Tuple[str, str], ...]
    #: **登记**的意图台词（可搜索键）—— 每条必须**接地**（见 `NAV_FEATURES` 上方的硬约束）：
    #: 与所属节点菜单名 / 本功能 `label`（含括注）有包含关系，且**不被别的功能更长说法遮蔽**
    aliases: Tuple[str, ...]


#: 意图 → 功能登记表（**第一批：只做导航类**；未登记 ⇒ 默认拒绝）。
#: 🔴 新增条目 = 显式改本表（语义判断必须人做），**不许**改成「模糊匹配 menu.ts 的菜单名」。
#:
#: ## 每个节点登记**两个可搜索键**（issue #6062：修「问不到」与「空登记」两类病）
#:
#: ① **菜单名**（逐字等于 `menu.ts` 的 `name`，**必须**登记）—— 用户问「XX 在哪」时
#:    `resolve_feature` 按最长命中拿到它；缺了它 ⇒ 那个页面**用户永远问不到**（判据
#:    `problems_nodes_without_hit_alias`）；
#: ② **常见说法 / 括注**（同义词表超集：口语、简称、行业叫法）—— 从 `menu.ts` 既有
#:    `keywords`、`.github/cases/**` 的 `user_inputs` 语料与真实评测失败样例里摘，
#:    **不是凭空造词**。没有合适说法的节点只登记菜单名（如「知识库」）。
#:
#: ## 括注承载两件事（**同一个字段，不新增第五列**）
#:
#: · **菜单名与口语的落差**（如「发货单（出库）」「生产设置（系统设置）」）；
#: · 🔴 **「无独立导航目标」的操作**：某功能**在菜单里确实没有可指的页面**（例：给员工开账号
#:   只在「员工管理」页内以按钮形式存在）⇒ **不许编一个不存在的菜单路径**，而是把它登记成
#:   **该页的括注**（「员工管理（员工开账号）」），指向**最近的可指页面**。实测来源：
#:   2026-10-02 B 端真实评测 `normal` 档 `nav_guide!nav_not_registered ×1`，用户输入
#:   「怎么给员工开账号」；同一说法也出现在本仓既有用例 `HR-009` 的 `user_inputs`。
#:
#: ## 硬约束（自检 + 判据双闸）
#:
#: 🔴 **接地**：每条说法必须与它所属节点的菜单名有包含关系，**或**与它所属功能的
#: `label`（含括注）有包含关系 —— 这一条把「说法表退化成同义词词典」的漂移堵在门外，
#: 同时给①/②留下落点（判据 `problems_aliases_grounded`）。
#: 🔴 **非空登记**：每条说法都必须**能自己赢**（作为整句问句解出自己）——被更长的说法遮蔽
#: 的短说法**永远不可能**命中（`resolve_feature` 取最长命中）⇒ 那是死条目（判据
#: `problems_shadowed_aliases`）。推论：同一功能**不得**登记 `("发货单", "发货单列表")`
#: 这种「短说法是长说法子串」的形态（旧的 `…页` / `…列表` **装饰性变体**即属此列，已清掉）。
NAV_FEATURES: Tuple[NavFeature, ...] = (
    # 🔴 2026-10-17（issue #7087）：「经营看板」现为**最前席位一级项**（不再属于 `workspace` 组，
    # 该组已撤销）⇒ 归属哨兵改 `STANDALONE_GROUP`；「每日简报」那条登记**同批删除**（菜单项已撤，
    # 登记项与菜单项必须一一对应 —— 判据 ①「每个菜单节点至少一条可命中的说法」/②「没有空登记」）。
    # ⚠️ 不登记「工作台」这类旧组名当说法：判据「接地」要求说法与所属节点菜单名 / 本功能 label
    # 有包含关系 —— 已不存在的组名既不接地、也会把「说到一个没有的页面」变成可命中路径。
    # 经营报表（issue #8852，用户 2026-11-09）：「经营概览」+「报表中心」合并为一个页面。
    # 说法的括注同时收两件旧叫法（经营概览 / 经营看板 / 经营数据）与原报表中心的四个分区词
    # （毛利 / 滞销 / 业绩 / 质量成本）+ 账龄 —— 合并后同一页仍能按业务词被问到。
    # ⚠️ 说法里必须**逐字**含菜单名「经营报表」（判据要求每个菜单节点都有一条能被问到的说法）。
    NavFeature("dashboard", "经营报表（经营概览 / 经营看板 / 经营数据 / 报表 / 毛利 / 滞销 / 业绩 / 质量成本 / 账龄）",
               ((STANDALONE_GROUP, "经营报表"),),
               ("经营报表", "经营概览", "经营看板", "经营数据", "报表", "毛利", "滞销", "业绩", "质量成本", "账龄")),
    # 价格本（issue #7375 段 3）：用户问「这个客户什么价 / 能不能便宜 / 阶梯价怎么设」时引导到这里。
    # ⚠️ 说法里必须**逐字**含菜单名「价格本」（判据要求每个菜单节点都有一条能被问到的说法）。
    NavFeature("price-books", "价格本（协议价 / 等级价 / 阶梯价）",
               (("orders-products", "价格本"),),
               ("价格本", "价格本协议价", "价格本等级价", "价格本阶梯价", "价格本改价")),
    NavFeature("human-sessions", "在线接待（人工接待）", (("customer-service", "在线接待"),), ("在线接待", "人工接待")),
    NavFeature("customers", "客户列表（客户）", (("orders-products", "客户列表"),), ("客户列表", "客户")),
    NavFeature("knowledge", "知识库", (("customer-service", "知识库"),), ("知识库",)),
    NavFeature("after-sales", "售后工单（退换货）", (("customer-service", "售后工单"),), ("售后工单", "退换货")),
    # 2026-10-20（issue #7354）：菜单正名「订单管理」；旧名「订单列表」保留为说法（老用户按旧叫法仍能命中）。
    NavFeature("orders", "订单管理（订单列表 / 订单）", (("orders-products", "订单管理"),), ("订单管理", "订单列表", "订单")),
    NavFeature("finance", "财务对账（对账）", (("finance-center", "财务对账"),), ("财务对账", "对账")),
    # 🔴 2026-10-24（issue #7593）：`NavFeature("approvals", …)` **同批删除** —— 判据 9 要求
    # 「登记项的主节点必须在 `menu.ts` 里」，节点撤除后留着它就是编出来的页面（判红）。
    # ⚠️ 用户问「审批」的**页面口径**也已失去（同批销账，见 issue #7593 的已知缺口），
    # 只是不再有「带你去那一页」的导航动作（顶栏入口不参与菜单接地判据，见 issue #7593 已知缺口）。
    # 2026-10-19（issue #7332）：菜单正名「作业看板」。登记名里保留「作业看板 / 加工单 / 原生产看板」三个旧说法：
    # 判据 6b（problems_aliases_grounded）要求说法与登记名有包含关系；菜单本身只叫「作业看板」。
    NavFeature("production-board", "作业单（原作业看板 / 加工单 / 生产看板）", (("production-center", "作业单"),), ("作业单", "作业看板", "加工单", "生产看板")),
    NavFeature("production-pool", "批量派单（派单）", (("production-center", "批量派单"),), ("批量派单", "派单")),
    # 🔴 2026-10-09（issue #6580）：「加工项管理」「工艺配置」两个菜单项已**移除**（功能体并入
    # 「生产设置」页内的配置域）⇒ 它们原来的两个登记项**同批删除**，不改成指向 `/settings`：
    # 判据 7/9 要求「逐字等于该页菜单名」的那条说法归属该页，而三处都指同一节点会让
    # `生产设置` 这条说法**互相遮蔽**（`problems_shadowed_aliases` 实测判红，见 issue #6062 的
    # 「说法不许与别家成子串」口径）—— 登记项与菜单项必须**一一对应**。
    NavFeature("piecework", "计件工资（计件）", (("finance-center", "计件工资"),), ("计件工资", "计件")),
    # 质检记录（issue #7140）：说法必须**逐字落在菜单名里**（判据「接地」）⇒ 只登记
    # 「质检记录」与它的子串「质检」；「合格判定」这类不在菜单名里的说法**不登记**
    #（它命中不了节点 = 不可达，登记了会变成空断言）。
    NavFeature("quality-inspection", "质检记录（质检判定）", (("quality", "质检记录"),), ("质检记录", "质检")),
    # 返工单（issue #7377）：说法必须**逐字落在菜单名里**（判据「接地」）⇒ 只登记「返工单」「返工」，
    # 「返修」这类不在菜单名里的**不作为别名**（命中不了节点 = 不可达，登记了会变成空断言）。
    NavFeature("rework-order", "返工单（售后返工）", (("quality", "返工单"),), ("返工单", "返工")),
    NavFeature("suppliers", "供应商档案", (("supply-chain", "供应商"),), ("供应商", "供应商档案")),
    # 采购单（issue #7369 段 4）：说法必须**逐字落在菜单名里**（「采购单」的子串），
    # 「采购」「下单」「到货」这类更宽的说法不登记 —— 命中不了节点就是空断言（判据「接地」）。
    NavFeature("purchase-orders", "采购单（采购与收货）", (("supply-chain", "采购单"),), ("采购单",)),
    NavFeature("inbound-orders", "入库单（入库）", (("inventory-center", "入库单"),), ("入库单", "入库")),
    NavFeature("shipments", "发货单（出库）", (("inventory-center", "发货单"),), ("发货单",)),
    # 出库单（V196 / issue #7750）：与入库单对称的出口单据（布料手工出库 + 成品发货出库同形）。
    # ⚠️ 泛词「出库」不再归 `shipments`（改登记「发货出库」）：否则「出库单」会被它抢先命中 ——
    # 「出库单」必须能解出**本页**（`_self_check` 会当场判红「命不中自己」）。
    NavFeature("outbound-orders", "出库单（布料 / 成品出库）", (("inventory-center", "出库单"),), ("出库单", "出库")),
    NavFeature("remnants", "余料台账（余料）", (("inventory-center", "余料台账"),), ("余料台账", "余料")),
    NavFeature("saving-board", "省料分析（原省料看板 / 省料）", (("inventory-center", "省料分析"),), ("省料分析", "省料看板", "省料")),
    NavFeature("stock-ledger", "库存明细（库存流水）", (("inventory-center", "库存明细"),), ("库存明细", "库存流水")),
    # 盘点单（issue #7373）：账实核对的落点 —— 用户问「盘亏怎么办 / 怎么对账」时引到这里。
    NavFeature("stocktakes", "盘点单（账实核对）",
               (("inventory-center", "盘点单"),),
               ("盘点单", "盘点", "账实核对")),
    NavFeature("employees", "员工管理（员工开账号）", (("org-center", "员工管理"),), ("员工管理", "员工开账号")),
    NavFeature("roles", "岗位权限（角色权限）", (("org-center", "岗位权限"),), ("岗位权限", "角色权限")),
    NavFeature("audit-logs", "操作日志（审计）", (("org-center", "操作日志"),), ("操作日志", "审计")),
    # 生产设置（原「企业基础信息」，issue #6580 改名 + 升为独立项）。
    # ⚠️ 旧名「企业基础信息」**不得**当别名 —— 判据 6b 只收「与登记菜单名 / 功能名有包含关系」
    # 的说法（防说法表退化成自由同义词词典），旧名与新名只差一个字、**无包含关系** ⇒
    # 登记它会让 `menu_navigator` 在 import 期直接抛 `MenuNavigatorError`（实测）。
    NavFeature("settings", "生产设置（系统设置）", ((STANDALONE_GROUP, "生产设置"),), ("生产设置", "系统设置")),
    NavFeature("enterprise-profile", "企业资料（企业信息 / 收款码）", (("org-center", "企业资料"),), ("企业资料", "企业信息", "收款码")),
    NavFeature("products", "商品管理（商品）", (("orders-products", "商品管理"),), ("商品管理", "商品")),
    # 🔴 2026-10-09（issue #6580）：「参数总览」一级项已撤掉（内容回到「生产设置」页内的
    # 配置域）⇒ 本表对应条目**随之删除**（登记项必须能指到 `MENU_TREE` 里真实存在的节点）。
    NavFeature("notifications", "通知中心（消息）", ((STANDALONE_GROUP, "通知中心"),), ("通知中心", "消息")),
)

#: 所有节点都**不需要**权限码时的哨兵（`通知中心` 是全员可见项）。
NO_PERMISSION_CODE = ""

#: 未登记 / 未命中时的**如实告知**（**常量**，不含任何路径、权限码或猜测）。
NAV_NOT_REGISTERED_NOTICE = (
    "⚠️ 这条问题没有命中登记在册的「功能 → 页面 → 权限」登记项 —— 我**不确定**它在哪一页，"
    "**没有**这条指引。请**如实**告知用户你不确定，"
    "并请他把功能名说清楚（或去「帮助 / 反馈」提一下）；"
    "**不要**猜测页面，**不要**按猜测的页面口径作答。"
)

#: 任何回答都必须带上的**步骤禁令**（用户裁定：禁止 LLM 编步骤）。
NO_STEPS_NOTICE = (
    "🔴 本轮只有**导航类**信息（功能在哪个页面 + 你这角色有没有权限）："
    "**不得**把它扩写成逐步指引、图文说明或操作顺序；"
    "用户问「怎么做」时，给导航答案 + **如实说「我没有步骤级指引」**。"
)


class MenuNavigatorError(ValueError):
    """登记表自检失败（导入期即抛 ⇒ 未登记/写错的条目**不生效**，不是被放行）。"""


# ── 登记表自检（导入期 fail-closed；判据另有独立实现，见 tests/test_menu_navigator.py）──


def _node_index() -> Dict[Tuple[str, str], MenuNode]:
    index: Dict[Tuple[str, str], MenuNode] = {}
    for node in MENU_TREE:
        key = (node.group, node.label)
        if key in index:
            raise MenuNavigatorError(f"MENU_TREE 里节点 key 重复：{key}")
        if not node.path.startswith("/"):
            raise MenuNavigatorError(f"MENU_TREE 节点 {key} 的 path 不是绝对路径：{node.path!r}")
        index[key] = node
    if not index:
        raise MenuNavigatorError("MENU_TREE 为空 ⇒ 一切查询都会退化成「未登记」（fail-closed 的空转）")
    return index


_NODES: Dict[Tuple[str, str], MenuNode] = _node_index()


def _self_check() -> None:
    """导入期自检：**结构层与语义层必须自洽**，不自洽 ⇒ 直接抛（不静默降级）。"""
    if tuple((n.group, n.label, n.path, n.permission_code) for n in MENU_TREE) != (
        MENU_TREE_ORDER_LOCKED
    ):
        raise MenuNavigatorError("MENU_TREE 与 MENU_TREE_ORDER_LOCKED 不一致（镜像漂移）")
    seen: set[str] = set()
    for feature in NAV_FEATURES:
        if feature.feature_id in seen:
            raise MenuNavigatorError(f"NAV_FEATURES 里 feature_id 重复：{feature.feature_id}")
        seen.add(feature.feature_id)
        if not feature.node_keys:
            raise MenuNavigatorError(f"{feature.feature_id}：node_keys 为空 ⇒ 无从回答「在哪一页」")
        for key in feature.node_keys:
            if key not in _NODES:
                raise MenuNavigatorError(
                    f"{feature.feature_id}：引用了 MENU_TREE 里不存在的节点 {key}（未登记即不生效）"
                )
        if not feature.aliases:
            raise MenuNavigatorError(f"{feature.feature_id}：aliases 为空 ⇒ 这条登记永远匹配不到")
        labels = {_NODES[k].label for k in feature.node_keys}
        for alias in feature.aliases:
            if not any(
                alias in label or label in alias for label in labels | {feature.label}
            ):
                raise MenuNavigatorError(
                    f"{feature.feature_id}：说法 {alias!r} 与登记菜单名 {sorted(labels)} /"
                    f" 功能名 {feature.label!r} 都无包含关系"
                    " ⇒ 说法表正在退化成同义词词典（禁止自由匹配）"
                )
    # ── 类级两条（issue #6062）：① 每个节点至少一条可命中的说法 ② 没有空登记（死条目）──
    declaring = {
        _NODES[k].label
        for feature in NAV_FEATURES
        for k in feature.node_keys
        if any(alias in _NODES[k].label for alias in feature.aliases)
    }
    no_alias = [node.label for node in MENU_TREE if node.label not in declaring]
    if no_alias:
        raise MenuNavigatorError(
            f"这些菜单节点**没有任何说法能命中**（用户永远问不到）：{no_alias}"
            " ⇒ 给它的登记项补一条**逐字等于菜单名**的说法（menu.ts 改了菜单名也要同批改）"
        )
    aliases = [(feature.feature_id, alias) for feature in NAV_FEATURES for alias in feature.aliases]
    # 有资格进 `has_prefix` 分支的 = 不在**同一功能**里被别的更长说法盖住的（见「可达性」推导）。
    maximal = [
        (owner, alias)
        for owner, alias in aliases
        if not any(
            other_owner == owner and alias in other_alias and alias != other_alias
            for other_owner, other_alias in aliases
        )
    ]
    for owner, alias in maximal:
        # 去掉这一条后，其功能还有没有别的说法能同样长度命中 `alias` 这句问句？
        siblings = [
            a for o, a in maximal if o == owner and a != alias
        ]
        if not any(a in alias for a in siblings) and any(
            other_owner != owner and other_alias in alias
            for other_owner, other_alias in maximal
        ):
            raise MenuNavigatorError(
                f"{owner} 的说法 {alias!r} 命不中自己：问「{alias}」时它会被"
                f"别的功能的更长说法抢先命中 ⇒ 这条说法永远解不出它自己的功能（属空登记）"
                " ⇒ 换一个不与别家成子串的说法，或删掉它"
            )


_self_check()


def menu_node(group: str, label: str) -> Optional[MenuNode]:
    """节点查询；未登记 ⇒ `None`（默认拒绝）。"""
    return _NODES.get((group, label))


def nodes_for_feature(feature_id: str) -> Tuple[MenuNode, ...]:
    """功能 id → 其登记的菜单节点；**未登记 ⇒ 空元组**（不猜）。"""
    for feature in NAV_FEATURES:
        if feature.feature_id == feature_id:
            return tuple(_NODES[k] for k in feature.node_keys)
    return ()


#: 与 `app/permission_aliases.LEGACY_PERMISSION_ALIASES` 同表（内联原因见 `has_permissions`）
_LEGACY_VIEW_ALIASES: dict = {
    "after_sales:manage": ("order:refund",),
    "after_sales:view": ("after_sales:manage",),
    "agent:session": ("agent:session:view", "agent:session:manage",),
    "agent:session:view": ("agent:session", "agent:session:manage",),
    "customer:create": ("customer:manage",),
    "customer:manage": ("customer:create",),
    "customer:view": ("customer:manage",),
    "employee:create": ("employee:manage",),
    "employee:list": ("employee:view", "employee:manage",),
    "employee:manage": ("employee:create",),
    "employee:view": ("employee:list", "employee:manage",),
    "finance:create": ("finance:manage",),
    "finance:manage": ("finance:create",),
    "finance:view": ("finance:manage",),
    "inbound:create": ("inbound:manage",),
    "inbound:manage": ("inbound:create",),
    "inbound:view": ("inbound:manage",),
    "order:create": ("order:manage",),
    "order:manage": ("order:create", "order:update", "order:refund",),
    "order:refund": ("order:manage",),
    "order:update": ("order:manage",),
    "order:view": ("order:list", "order:detail", "order:manage",),
    "processing:manage": ("processing:update",),
    "processing:update": ("processing:manage",),
    "processing:view": ("processing:manage",),
    "product:category": ("product:manage",),
    "product:category:view": ("product:view", "product:list", "product:manage",),
    "product:create": ("product:manage",),
    "product:list": ("product:view", "product:category:view", "product:manage",),
    "product:manage": ("product:create", "product:category",),
    "product:view": ("product:list", "product:category:view", "product:manage",),
    "production:execute": ("production:manage",),
    "production:manage": ("production:execute",),
    "production:view": ("production:manage",),
}


def has_permissions(required: Sequence[str], permissions: Any) -> bool:
    """权限判定 —— 与既有口径逐字同源（`menu-nav.hasPermission` / `base_tool.check_permission` /
    `page_registry.has_permissions`）：`*` = 通配全权限；无声明码 = 不设限。
    """
    codes = [c for c in required if c]
    if not codes:
        return True
    if not isinstance(permissions, (list, tuple, set, frozenset)):
        return False
    if "*" in permissions:
        return True
    # RBAC v2（issue #10023）：新码的旧码别名（存量快照不重写）。
    # 本模块被 CI 最小依赖 job 直接导入 ⇒ 禁止 import app.*（`test_proactive_onboarding` 钉住）
    # ⇒ 别名表内联一份，与 `app/permission_aliases.py` 同表（有判据对账）。
    return all(
        code in permissions
        or any(alias in permissions for alias in _LEGACY_VIEW_ALIASES.get(code, ()))
        for code in codes
    )


def visible_nodes(permissions: Any) -> Tuple[MenuNode, ...]:
    """**P2 预留接口**：这一份权限**能看见**的全部菜单节点（按 `MENU_TREE` 顺序）。

    `menu.ts` 的可见性口径 = 「无码节点全员可见 ∧ 有码节点需持该码」—— 与
    `frontend/admin-web/src/lib/menu-nav.ts` / `Sidebar.tsx` 的过滤口径同源。
    """
    return tuple(n for n in MENU_TREE if has_permissions((n.permission_code,), permissions))


def _match_length(text: str, feature: NavFeature) -> int:
    """该功能在 `text` 里按**登记别名**命中的**最长长度**；未命中 ⇒ 0。"""
    best = 0
    for alias in feature.aliases:
        if alias and alias in text:
            best = max(best, len(alias))
    return best


def resolve_feature(query: str) -> Optional[NavFeature]:
    """用户问题 → 登记的**功能**；**未登记 ⇒ `None`**（默认拒绝，不猜、不近似匹配）。

    匹配口径（**确定性、可复算**）：在**登记说法的并集**上取**最长命中**；同长度命中多条
    ⇒ `None`（歧义**不猜**，与 `base_skill` 的「歧义即 fail-closed 不并」同族）。
    说法必须**接地**（与所属节点菜单名 / 本功能 `label` 有包含关系，导入期自检），
    且**不被别的功能更长说法遮蔽**（否则 `has_prefix` 分支永远收不到它）⇒ 不存在「自由匹配」。
    """
    if not isinstance(query, str):
        return None
    text = query.strip()
    if not text:
        return None
    hits: list[Tuple[int, NavFeature]] = []
    for feature in NAV_FEATURES:
        length = _match_length(text, feature)
        if length:
            hits.append((length, feature))
    if not hits:
        return None
    longest = max(length for length, _ in hits)
    winners = [feature for length, feature in hits if length == longest]
    if len(winners) != 1:
        return None
    return winners[0]


@dataclass(frozen=True)
class NavigationAnswer:
    """一条导航答案（**结构上不含 steps**：只有页面 + 权限 + citation）。"""

    #: 登记项 id（citation 左端）
    feature_id: str
    #: 功能名
    label: str
    #: 该角色**能看**的节点（路径 + 需要的码）
    granted: Tuple[MenuNode, ...]
    #: 该功能登记、但该角色**看不到**的节点（**只出菜单名，不出路径/码**）
    denied: Tuple[MenuNode, ...]
    #: 未命中任何登记项 ⇒ `feature_id` 为空、`granted`/`denied` 皆空
    registered: bool = True

    @property
    def citation(self) -> str:
        """citation —— **登记项 → 菜单节点**（可追溯；未登记时如实说明未登记）。"""
        if not self.registered:
            return "登记项：（无）—— 未命中「功能 → 页面 → 权限」登记表"
        nodes = "、".join(
            f"{'菜单组' if n.group != STANDALONE_GROUP else '一级项'}「{n.label}」"
            for n in (*self.granted, *self.denied)
        )
        return f"登记项 #{self.feature_id} → 菜单节点 {nodes}"

    def to_data(self) -> Dict[str, Any]:
        """给模型的**结构化载荷**（键白名单：**没有** steps / 操作说明 / 图文）。"""
        return {
            "registered": self.registered,
            "featureId": self.feature_id,
            "label": self.label,
            "pages": [
                {
                    "menuGroup": n.group,
                    "menuName": n.label,
                    "path": n.path,
                    "requiredPermission": n.permission_code,
                }
                for n in self.granted
            ],
            # 无权节点：**只出菜单名**（连菜单名都不出的话用户没法去申请权限；
            # 但路径与码属于「看不到这一页的人不该拿到的结构事实」）
            "deniedMenuNames": [n.label for n in self.denied],
            "citation": self.citation,
        }

    def render(self) -> str:
        """给模型的**导航描述**（`message`）。**只描述页面与权限**，不含任何操作步骤。"""
        if not self.registered:
            return NAV_NOT_REGISTERED_NOTICE
        if not self.granted:
            names = "、".join(n.label for n in self.denied)
            return (
                f"「{self.label}」在菜单节点「{names}」下（{self.citation}）；"
                f"但你**这个角色没有权限**进入该页面 —— 请如实告知用户「你看不到这个页面」，"
                f"并提示他联系管理员开通对应权限。**不要**给出页面路径。"
            )
        parts = [
            f"「{n.label}」（菜单路径 `{n.path}`，需要的权限码 `{n.permission_code or '（无需权限码）'}`）"
            for n in self.granted
        ]
        lines = [f"「{self.label}」在：" + "；".join(parts) + f"。{self.citation}"]
        if self.denied:
            lines.append(
                "另有登记节点「" + "、".join(n.label for n in self.denied)
                + "」你这个角色看不到（**不要**给出其路径）。"
            )
        lines.append("（以上仅为导航信息；用户若要操作步骤，如实说没有步骤级指引。）")
        return "".join(lines)


def build_navigation_answer(query: str, permissions: Any) -> NavigationAnswer:
    """问题 + **服务端会话权限** → 导航答案（**任何一步不成立都 fail-closed**）。

    判据顺序：
    1. 未命中登记项 ⇒ `NavigationAnswer(registered=False)`（**不带任何路径/码**）；
    2. 逐节点按会话权限裁剪（`permissions` 只能来自 `ToolContext`，服务端会话）；
    3. 全部节点都无权 ⇒ `granted` 为空（调用方不得把路径说出去）。

    ⚠️ 本函数**不读 role**：角色→权限的映射是服务端的既有能力（`agent:session` claim），
    这里只看**已经取到的权限码**（与 `page_registry.build_page_context` 同纪律）。
    """
    feature = resolve_feature(query)
    if feature is None:
        return NavigationAnswer("", "", (), (), registered=False)
    granted: list[MenuNode] = []
    denied: list[MenuNode] = []
    for key in feature.node_keys:
        node = _NODES[key]
        (granted if has_permissions((node.permission_code,), permissions) else denied).append(node)
    return NavigationAnswer(
        feature_id=feature.feature_id,
        label=feature.label,
        granted=tuple(granted),
        denied=tuple(denied),
    )


def registered_feature_ids() -> FrozenSet[str]:
    """已登记的功能 id 集（判据与 P2 用；现算，不手抄）。"""
    return frozenset(f.feature_id for f in NAV_FEATURES)


def registered_aliases() -> Iterable[str]:
    """已登记的全部别名（判据用：核「别名不撞车」）。"""
    for feature in NAV_FEATURES:
        yield from feature.aliases

# ══════════════════════════════════════════════════════════════════════════════
# P2（主动新手引导，issue #5989 下半场）—— 推送面：**只推导航，不推步骤**
# ══════════════════════════════════════════════════════════════════════════════
#
# 用户裁定（2026-10-02）：**A** 形态 —— 「用户**首次进入某个已登记页面**时，生意管家在**对话区**
# 主动发一条**导航提示**」（每页每会话最多 1 次 · 只推该角色可见的 · 未登记页面不推 · 只给导航不给步骤）。
#
# 本段**不建任何推送基础设施**（无 SSE 主动推 / 无定时 / 无队列）：运输形态 = **客户端首次进页时
# 带 `page_context` 发一轮**（族 4 既有运输形态），服务端**只做判定**（发不发 / 发什么）。
# ⇒ 判定是**纯函数**（登记表 + 会话权限 + 已推集，三样都是入参或仓内真值）。

#: 推送判定的**不发**理由（枚举即契约；判据逐值核「四种都存在」，且**不推时理由必命中闭集**）。
PUSH_REASON_UNREGISTERED = "unregistered"        # 未登记页面 ⇒ 不推（默认拒绝）
PUSH_REASON_NOT_VISIBLE = "not_visible"          # 该角色看不到这一页 ⇒ 不推（越权面）
PUSH_REASON_ALREADY_PUSHED = "already_pushed"    # 本会话已推过这一页 ⇒ 不推（骚扰面）
PUSH_REASON_AMBIGUOUS_ROUTE = "ambiguous_route"  # route ↔ 功能不是一一对应 ⇒ 不推（不猜）

#: 不发理由的**闭集**（新增理由必须同批登记进本元组）。
PUSH_REASONS: Tuple[str, ...] = (
    PUSH_REASON_UNREGISTERED,
    PUSH_REASON_NOT_VISIBLE,
    PUSH_REASON_ALREADY_PUSHED,
    PUSH_REASON_AMBIGUOUS_ROUTE,
)

#: 存量旧行的**读侧签名**（issue #7324 之前，主动提示曾被落进会话历史）：整句里含这一句即可机械识别。
#: 只用于**读**侧消化（不回放、不进模型历史），**不回写数据库**（与 #7112 / #7236 同口径）。
LEGACY_PROACTIVE_TIP_MARK = "（只给导航："


def is_legacy_proactive_tip(content: Any) -> bool:
    """一条**历史消息文本**是不是 #7324 之前落库的主动导航提示（读侧消化用）。"""
    return isinstance(content, str) and LEGACY_PROACTIVE_TIP_MARK in content


@dataclass(frozen=True)
class ProactivePush:
    """一条**已判定可发**的主动导航提示（结构上**不含** steps / 图文 / 操作顺序）。"""

    #: 登记项 id（citation 左端）
    feature_id: str
    #: 功能名（= 菜单名）
    label: str
    #: 当前页（**可行动性的那一半**：告诉用户「你在哪一页」）
    route: str
    #: 页面所属菜单组（`STANDALONE_GROUP` = 一级独立项）
    group: str
    #: 「这一页在哪儿」的自述（导航级：入口怎么走 —— **不含**操作顺序）
    capabilities: Tuple[str, ...]

    @property
    def citation(self) -> str:
        """追溯锚（**只进 `to_data` / 审计，不上屏**，issue #7324）：登记项 → 菜单节点。"""
        where = "一级项" if self.group == STANDALONE_GROUP else f"菜单组「{self.group}」"
        return f"登记项 #{self.feature_id} → {where}「{self.label}」"

    def to_data(self) -> Dict[str, Any]:
        """给模型的**结构化载荷**（键白名单：**没有** steps / 操作说明 / 图文）。"""
        return {
            "proactive": True,
            "featureId": self.feature_id,
            "label": self.label,
            "route": self.route,
            "capabilities": list(self.capabilities),
            "citation": self.citation,
        }

    def render(self) -> str:
        """上屏文案（**商家话术**）：先说「你在哪一页」，再说「入口怎么走」。

        🔴 **内部标识不上屏**（issue #7324；`migao-dev-flow` §31 P2/P3/P4）：登记项 id（`#orders`）、
        菜单组 key（`trade-center`）、route（`/orders`）与「只给导航…」这类元指令**一律不写** ——
        前两者是**追溯锚**（留在 `citation` / `to_data` 与审计里），后者是**研发口径**，都不是商家该读的话。
        **只给导航，不给步骤**（不写点击顺序，判据核受控步骤词）。
        """
        caps = "；".join(self.capabilities)
        return f"你在【{self.label}】。{caps}。想了解这一页怎么用，直接问我就行。"


@dataclass(frozen=True)
class ProactiveVerdict:
    """推送判定结果。`push is None` ⇔ **不发**（此时 `reason` 必命中 `PUSH_REASONS`）。"""

    reason: str
    push: Optional[ProactivePush] = None

    @property
    def should_push(self) -> bool:
        """可行动性判据的入口：`True` ⇒ 一定带得出「你在哪一页 + 入口怎么走」。"""
        return self.push is not None


def page_capabilities(node: MenuNode) -> Tuple[str, ...]:
    """「这一页在哪儿」——**导航级**自述：入口在左侧菜单的哪个位置。

    🔴 **不是操作步骤**：不写点击顺序、不写字段名、不写「第一步」（判据核受控步骤词）。
    🔴 **不是内部标识**（issue #7324）：只写**显示名**（`交易管理`），不写菜单组 key（`trade-center`）——
    文案由**结构**生成（`MENU_GROUPS` 的显示名 + 菜单名）。
    组名未登记 ⇒ 返回空元组 ⇒ 调用方按「说不出可行动信息」**不发**（fail-closed）。
    """
    if node.group == STANDALONE_GROUP:
        # 一级独立项没有父组可指 ⇒ 只说「在左侧菜单」（再说一遍菜单名就是同屏重复，§31 P2）
        return ("入口在左侧菜单",)
    group_label = MENU_GROUP_LABELS.get(node.group, "")
    if not group_label:
        return ()
    return (f"入口在左侧菜单「{group_label}」→「{node.label}」",)


def _route_feature_ids() -> Dict[str, Tuple[str, ...]]:
    """菜单路径 → 登记它的功能 id（**从 `MENU_TREE` / `NAV_FEATURES` 现算**，不手抄第二份）。

    多个功能登记同一路径 ⇒ 记成**多元组** ⇒ 调用方按 `ambiguous_route` 不推（不猜）。
    """
    index: Dict[str, list] = {}
    for feature in NAV_FEATURES:
        for key in feature.node_keys:
            index.setdefault(_NODES[key].path, []).append(feature.feature_id)
    return {path: tuple(ids) for path, ids in index.items()}


_ROUTE_FEATURES: Dict[str, Tuple[str, ...]] = _route_feature_ids()


#: 路由形态：**只认路径**（与 `app/context/page_registry.py` 的 `_ROUTE_RE` / 前端
#: `frontend/admin-web/src/lib/page-context.ts` 的 `ROUTE_FORM` **逐字同源**）。
#: 为什么本模块**不 import** `page_registry.normalize_route`：那样会把 `app.tools.base`
#: （pydantic + 环境变量）拉进**只跑标准库**的静态判据环境 —— 实测 `tests/unit_ci_workflows/**`
#: 的解释器里直接 `ModuleNotFoundError: pydantic`，而 CI 只装 `pytest pyyaml`（见
#: `https://github.com/zhaokai-mgzn/migao/wiki/Change-Blast-Radius` 陷阱 1）。⇒ 语料一致性由判据核（两侧同语料判决必须一致），
#: **不是靠共享 import**。
_ROUTE_RE = re.compile(r"^/[A-Za-z0-9/_.\-]*$")
_ROUTE_MAX_LEN = 200


def normalize_route(raw: Any) -> str:
    """规范化 route：**只保留路径**（丢查询串/片段）；非法形态 ⇒ `""`（调用方按未登记处理）。

    与 `app/context/page_registry.py::normalize_route` **逐条同语义**（长度上限 / 只认路径字符集 /
    拒 `%` 与空格与非 ASCII / 拒路径穿越与 `//` / 去尾斜杠）。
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


def _feature_ids_for_route(route: Any) -> Optional[Tuple[str, ...]]:
    """路由 → 功能 id 元组。`None` = route 形态不合法/未登记；`()` = 歧义（被多条登记项覆盖）。"""
    normalized = normalize_route(route)
    if not normalized:
        return None
    return _ROUTE_FEATURES.get(normalized)


def feature_for_route(route: Any) -> Optional[str]:
    """路由 → 功能 id；**未登记 / 歧义 / 脏形态 ⇒ `None`**（默认拒绝，不猜）。"""
    ids = _feature_ids_for_route(route)
    if not ids or len(ids) != 1:
        return None
    return ids[0]


def route_feature_coverage_problems() -> Tuple[str, ...]:
    """自检：`MENU_TREE` 的每个导航节点必须**恰好**被一条登记项覆盖（现算，供判据与元守备用）。

    病根同 P1：新增菜单节点却没人登记功能 ⇒ 那一页**永远不推**，而没有任何东西会红。
    """
    problems: list = []
    for node in MENU_TREE:
        ids = _ROUTE_FEATURES.get(node.path, ())
        if not ids:
            problems.append(f"菜单节点「{node.label}」（{node.path}）没有被任何 NAV_FEATURES 登记")
        elif len(ids) > 1:
            problems.append(f"菜单路径 {node.path} 被多条登记项覆盖 {sorted(ids)} ⇒ 功能不唯一")
    return tuple(problems)


def build_proactive_push(
    raw_route: Any,
    permissions: Any,
    *,
    already_pushed: Iterable[str] = (),
) -> ProactiveVerdict:
    """**主动新手引导的判定本体**（纯函数：登记表 + 会话权限 + 已推集，全部是入参）。

    判定顺序（**每一步 fail-closed**，逐条对应 issue #5989 的必做判据）：

    1. route ↔ 功能**唯一**对应 —— 没登记 ⇒ `unregistered`；被多条覆盖 ⇒ `ambiguous_route`；
    2. 该节点在**当前会话权限**下可见 —— 看不到 ⇒ `not_visible`
       （推了就是让用户去看他看不到的页面，既越权又不可行动）；
    3. 本会话还没推过这一页（`already_pushed`）—— 推过 ⇒ `already_pushed`（每页每会话 ≤ 1 次）；
    4. 🔴 **可行动性**：文案必须能说出「**你在哪一页**」+「**入口怎么走**」
       —— 任一为空 ⇒ **不发**（`unregistered`，宁可静默）。

    ⚠️ `permissions` **只能来自服务端会话**（`ToolContext.permissions` / `UserIdentity.permissions`）；
    本函数签名里**没有 role** ⇒ 客户端递交的 role 结构上读不到（与 `build_navigation_answer` 同纪律）。
    """
    ids = _feature_ids_for_route(raw_route)
    if ids is None:
        return ProactiveVerdict(PUSH_REASON_UNREGISTERED)   # 未登记 / 脏形态
    if len(ids) != 1:
        return ProactiveVerdict(PUSH_REASON_AMBIGUOUS_ROUTE)  # 歧义 ⇒ 不猜
    feature_id = ids[0]
    node = _NODES[next(f for f in NAV_FEATURES if f.feature_id == feature_id).node_keys[0]]
    # 角色裁剪：**只按服务端会话权限**判（无权 ⇒ 不推：越权面 + 无处置入口）
    if not has_permissions((node.permission_code,), permissions):
        return ProactiveVerdict(PUSH_REASON_NOT_VISIBLE)
    if feature_id in set(already_pushed or ()):
        return ProactiveVerdict(PUSH_REASON_ALREADY_PUSHED)
    # 可行动性：说不出「你在哪一页」或「入口怎么走」⇒ 不发（宁可静默）
    # ⚠️ 判的是**即将上屏的那两个值**（`record`），不是登记表字段 —— 判登记表字段的话，
    # 构造时把 route/label 弄空也不会有东西红（实测：一条 `push.route in text` 的弱断言
    # 对空串恒真 ⇒ 红证 `⑥ 可行动性` **跑不红**）。本仓口径：**不会红的判据 = 空断言**。
    # 🔴 route 只做**判定入参**、不上屏（issue #7324）：可行动性看的是 "label + 入口文案"，不是 URL。
    capabilities = page_capabilities(node)
    record = ProactivePush(
        feature_id=feature_id, label=node.label, route=node.path,
        group=node.group, capabilities=capabilities,
    )
    if not record.route or not record.label or not record.capabilities:
        return ProactiveVerdict(PUSH_REASON_UNREGISTERED)
    return ProactiveVerdict(
        "",
        record,
    )
