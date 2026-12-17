# RBAC v2：模块 × 两态（view / manage）权限模型

> 状态：**口径已裁定，待实施**
> 日期：2026-12-17
> 关联：#2969（快照式权限）· #5246（读写拆码）· #5988（岗位职责基线）· #5652（独立质检员）· #7276 / #7282（死码）· #9893（客服确认收款）· #10017 / #10020（员工页按人补授权）

## 0. 一句话

把现有 **35 个细粒度权限码（16 个模块）** 收敛成「模块 × 两态」：
`模块:view`（只读）/ `模块:manage`（该模块**全部**写操作，含删除、退款等破坏性动作）；
`manage` 隐含 `view`；**纯两态、无中间档**（原「销售只建单」已由 AI 重新裁定为 `order:manage`，见 R5）；
售后写面单列 `after_sales:manage` 归客服；存量员工快照不重写，新账号按新模型授予，端点级双判据保零回归。

## 1. 已裁定（人类，2026-12-17）

| # | 裁定 | 影响 |
|---|---|---|
| R1 | **客服默认需要 `order:manage`** | 客服新账号 = 能建单 / 改单 / 收款 / 退款 / 删单（取代今天的 `order:update` + `order:refund`） |
| R2 | **删除 / 退款等破坏性动作都并入 `manage`** | 不设通用第三档；护栏从权限层移到审批 / 二次确认 |
| R3 | **存量员工快照不重写，新模型只对新账号生效** | 必须有**端点级**兼容（§4），否则切码当天存量账号大面积 403 |
| R4 | **客服默认不给 `product:manage`** | 客服只给 `product:view`（建单选商品够用）；建品仍归运营 / 商品管理员 |
| R5 | ~~销售不扩权~~ → **AI 重裁：销售 = `order:manage`**（2026-12-17，用户授权「按最合理的裁定」） | 销售与客服同权：建 / 改 / 删 / 收款 / 退款；模型回到纯两态，`order:create` 只作为**旧码**存在于端点兼容表 |
| R6 | **售后写面归客服** | 新增 `after_sales:manage`（售后工单建单/改状态 + 退款），客服默认持有 |

> **审批口径（#10027 / #10044）**：退款 / 删单的裁决权 = **企业管理员岗位（`admin`）**。企业侧**没有** `super_admin`
> （那是平台身份：`platform_admins` 表 / `tenant_id=-1`，不在企业 `users` 表，也没有租户上下文）。
> **管理员本人发起**退款 / 删单时允许自批 —— 企业通常只有一名管理员，否则这两类动作会变成「谁都批不了」；
> 其余类型（含管理员自己发起的改价 / 超授信 / 盘点差异）仍禁止自批。

> **R5 重裁依据**（用户 2026-12-17 授权「按最合理的裁定」）：① 销售是订单第一责任人，改单（规格 / 地址 / 物流）本就是日常；
> ② 客服（R1）都已拿到全量，若销售不能删 / 退，会出现「接线员能删单、销售不能」的荒谬矩阵；
> ③ 纯两态让模型与判据都更简单，不必为一个岗位长期背第三档；④ 删除 / 退款由审批 / 二次确认兜底（R2 口径）。

## 2. 为什么要改（现状的三类成本）

1. **同域码太多、语义记不住**：订单域 5 个码（`order:list` / `order:detail` / `order:create` / `order:update` / `order:refund`），商品域 4 个。商家无法判断「新增订单」该勾哪个，客服现场 403 就是这套矩阵的直接产物。
2. **菜单节点码 ≠ 动作码**：菜单「销售订单」用 `order:list`（只读），页内动作要 `order:update` / `order:create`；「商品管理」节点是 `product:list`，写要 `product:create`。⇒ 典型症状是「菜单看得见、按钮消失、直达 403」。
3. **粗码会烂，细码会死**：`product:manage` 曾存在但零端点消费，2026-10-18 被裁定删除（#7282）；`order:detail` 长期可授予但零消费，直到 #7276 才接线。⇒ **码与端点的对应关系**才是要机械守的东西，码的粒度只是表象。

## 3. 目标模型

### 3.1 规则

| 规则 | 内容 |
|---|---|
| R-A | 码形固定 `模块:view` / `模块:manage`；`manage` **隐含** `view`，展开只在**一处**实现（后端 `PermissionInterceptor` + 前端 `usePermission` 共用同一份语义） |
| R-B | 端点级别按 HTTP 方法推导：`GET`/`HEAD` → `模块:view`；`POST`/`PUT`/`PATCH`/`DELETE` → `模块:manage`。例外（`production:inspect`、`agent:chat`）显式登记 |
| R-C | 每个 `/api/admin/**` 端点**必须**声明模块码；未声明即 CI 红（豁免台账只许缩短） |
| R-D | **只有存在写端点的模块**才建 `manage` 码（避免再造 `product:manage` 式死码）；可授予码必须至少被一个端点消费 |
| R-E | **不留中间档**：任何模块只有 `view` / `manage` 两个码。若将来出现「只能建单、不能改删」的真实需求，**单独裁定并登记台账**（判据 8，当前台账为**空集**）；不为假想场景预置第三档 |

### 3.2 模块清单与码

| 模块 | 只读码 | 管理码 | 旧码归属（仅用于归类，见 §4.5） |
|---|---|---|---|
| 订单 | `order:view` | `order:manage` | `list` / `detail` → view；`create` / `update` → manage（`create` 仅作旧码被兼容） |
| 商品 | `product:view` | `product:manage` | `list` / `category:view` → view；`create` / `category` → manage |
| 客户 | `customer:view` | `customer:manage` | `view` → view；`create` → manage |
| 入库 | `inbound:view` | `inbound:manage` | `view` → view；`create` → manage |
| 加工/派单 | `processing:view` | `processing:manage` | `view` → view；`update` / `manage` → manage |
| 生产 | `production:view` | `production:manage` | `view` → view；`execute` → manage |
| 财务 | `finance:view` | `finance:manage` | `view` → view；`create` → manage |
| 知识库 | `knowledge:view` | `knowledge:manage` | 已是两态，码不动 |
| 接待 | `agent:session:view` | `agent:session:manage` | `agent:session` → view；`agent:session:manage` → manage |
| 员工 | `employee:view` | `employee:manage` | `list` → view；`create` → manage |
| 系统/岗位 | `system:view` | `system:manage` | 已是两态，码不动 |
| 售后 | `after_sales:view` | `after_sales:manage`（R6，含退款） | `view` → view；`order:refund` → manage |
| 看板 | `dashboard:view` | —（无写端点） | 不变 |
| 采购 / 供应商 / 库存单证 | `purchase:view` / `supplier:view` / `stock:view` | —（当前无写端点） | 不变 |
| 例外 | `production:inspect`（独立质检员，#5652）· `agent:chat`（唤出，非模块操作） | — | 不变 |

码数：**35 → 30**。降幅不大，真正的收益是「每个模块固定两个位置、语义可预测」与可机械判定的推导规则。

### 3.3 岗位默认矩阵（只用于**新账号**；存量快照不动）

| 岗位 | 新默认（相对现状的变化） |
|---|---|
| 管理员 | `*`（不变） |
| 客服 | `dashboard:view`、**`order:manage`**（R1）、`product:view`（R4）、**`after_sales:manage`**（R6）、`customer:view`、`agent:session:view`、`agent:session:manage`、`processing:view`、`production:manage`、`inbound:view`、`knowledge:view` |
| 运营 | 订单 / 商品 / 客户 / 入库 / 加工 / 生产 / 售后 = `manage`；`finance:view`、`knowledge:view`、`agent:session:view` / `manage`、`employee:view`、`stock:view` / `purchase:view` / `supplier:view`、`dashboard:view`（逐值等价：订单 `manage` 与售后 `manage` 分别覆盖今天的 `create` / `update` 与 `refund`） |
| 销售 | **`order:manage`**（R5 重裁：与客服同权，建 / 改 / 删 / 收款 / 退款）、`product:view`、`customer:view`、`inbound:view`、`processing:view`、`production:manage`、`dashboard:view`（相对今天**扩权**：新增改单 / 退款 / 删单） |
| 财务 | `order:view`、`finance:manage`、`customer:view`、`inbound:view`、`processing:view`、`production:manage`、`dashboard:view`（逐值等价） |
| 商品管理员 | `product:manage`、`processing:manage`、`production:view`、`dashboard:view`（逐值等价） |
| 知识编辑 | `knowledge:manage`、`product:view`、`dashboard:view`（逐值等价） |
| 质检员 | `production:inspect`、`production:view`（不变） |

## 4. 兼容策略（R3 的落地）

> 🔴 **关键口径**：**不做**「旧码 → 新码」的等价映射。那种映射会把只持 `order:update` 的客服
> 瞬间升级成「能建单 / 能删单」（`manage` 是单一码，命中即全放行）—— 与「新模型只对新账号生效」相悖，
> 是**静默扩权**。兼容必须落在**端点级**。

1. **端点双判据**：切码后的每个端点同时接受「新码」与「该端点今天生效的旧码集合」。
   旧码集合由现状 `@RequirePermission` **机器提取**、逐端点登记在清单里（不手写）：
   - `POST /api/admin/orders` = `order:manage` **或** `order:create`
   - `DELETE /api/admin/orders/{id}` = `order:manage` **或** `order:update`
   - `PUT /api/admin/orders/{id}/payment` = `order:manage` **或** `order:update`
   - `PUT /api/admin/orders/{id}/refund` = `after_sales:manage` **或** `order:refund`
   - ⇒ 旧快照持有者的放行结果**逐端点不变**（判据 6）
> **实现载体（P1b，已落地）**：`@RequirePermission(value, legacy = {...})` + `PermissionMatcher`。
> 放行 = 持新码 ∨ 命中**本端点**旧码集 ∨（`value` 是 `X:view` 且持 `X:manage`）。
> `legacy` 必须**逐端点**填写（不是整模块粗集合），否则「只持 create 的人」会顺带获得删单权。
> 判据 = `PermissionMatcherTest`（三条口径各自正反例）+ `PermissionInterceptorTest` 的两格（旧码放行 / 逐端点不放行）。

2. **新账号只写两态码**：种子 / 员工创建预填 / 岗位权限页只产出新码；旧码永不进入新快照。
3. **JWT 过渡期**：access token 2h、refresh 7 天，已签发 token 里是旧码 ⇒ 端点级兼容必须**长期**保留
   （≥1 个 token 周期；删旧码是独立决定，不在本次范围）。
4. **旧码在 UI 隐藏**：老人老账号仍可用，但「岗位权限 / 员工管理」不再展示旧码，避免回流。
5. **§3.2 的「旧码归属」列**：只用于模块归属 / UI 分组 / 文案，**不是**授权等价关系。

## 5. 判据（新增 / 改造的守卫）

| # | 判据 | 红时说明 |
|---|---|---|
| 1 | 端点清单完整性：每个 `/api/admin/**` 端点声明「新码 + 旧码集合」，二者缺一即红 | 新端点忘授权 / 切码漏端点 |
| 2 | 旧码集合与该端点**切换前**的注解逐值一致（切换后冻结为快照，只许缩短） | 切码时悄悄改了存量放行面 |
| 3 | 每个旧码至少被一个端点消费，且归属唯一模块 | 死码 / 一号两域 |
| 4 | `manage` 隐含 `view` 只有一处实现且被覆盖 | 第二份展开逻辑 |
| 5 | 菜单三源同构：节点码 ∈ `:view`，按钮码 ∈ `:manage` | 菜单/动作语义再次错位 |
| 6 | 存量等价性：对**任一**旧码组合，切换前后每个端点的放行结果逐位相等 | 存量账号被静默收权/扩权 |
| 7 | 新授予不得写入旧码（UI + API 双面） | 两套口径长期并存 |
| 8 | **无中间档**：全仓不存在「介于 view 与 manage 之间」的可授予码；新增即红（台账为空集，只许保持空） | 模型悄悄长出第三档 |

现有守卫（`test_agent_permission_parity` / `test_menu_three_sources_are_isomorphic` / `test_rbac_derived_pages` / `test_position_default_permissions` / `test_rbac_single_source_manifest`）改造后承载 5、6、7。

## 6. 发布计划（按模块推进，不一次性大改）

| 阶段 | 内容 | 行为变化 |
|---|---|---|
| P1 | 目录新增两态码 + 端点兼容表（旧码集合机器提取）+ 展开函数 + 判据 1~4、8 | 无（旧码全保留） |
| P2 | 岗位权限页 / 员工管理页按两态展示（新授予只产新码；旧码只读不展示） | 仅 UI |
| P3 | 端点逐模块切两态：订单 → 售后 → 商品 → 客户 → …（375 处 `@RequirePermission`，100 个文件） | 逐模块 |
| P4 | 岗位种子 / 回退表切两态；回退表改由清单生成（消灭逐码注释漂移） | 仅新账号 |
| P5 | 旧码从 UI 隐藏；删旧码另立决定 | 无 |

P3 是主要工作量：后端 375 处注解（100 个文件）+ 51 个 AI 工具文件的 `required_permissions` + 前端 9 个页面的按钮判定。

## 7. 影响面清单

- `backend/admin-api`：375 处 `@RequirePermission`（100 个文件）；`RoleService` 回退 switch、`RegistrationService` 种子、`PermissionInterceptor`、`MenuController` 权限树。
- `frontend/admin-web`：`config/menu.ts` 节点码、`(dashboard)/layout.tsx` 的 `ROUTE_PERMISSION_MAP`、订单 / 商品 / 售后 / 员工等页面的 `has()` 判定。
- `backend/ai-agent-service`：51 个工具文件的 `required_permissions`、`check_permission` 的拒绝码。
- `rbac/`：`manifest.json`（codes / roles / menus）、`readings.json` 重生成。
- 迁移：岗位默认权限（role_permissions）+ 新账号种子；**不回填** `users.permissions`（R3）。
- 文档：wiki RBAC.md 的岗位表与权限码矩阵（与 `roles.seed` 由既有判据对账）。

## 8. 风险

1. **破坏性动作并入 manage**（R2）：一次误勾 = 可删单 / 可退款。⇒ 必须配审批流或二次确认；权限层不再是护栏。
2. **客服扩权**（R1）：客服从「改单 + 退款」扩到「建单 + 删单」；**售后扩权**（R6）同理。需在 CHANGELOG 与岗位说明里显式写明。
3. **销售扩权**（R5 重裁）：销售与客服同权，含删单 / 退款。若现场真需要「只能建单」的角色，按判据 8 单独裁定加档——**不要靠「不给 manage」来限权**（那会把建单一起砍掉）。
4. **兼容表长期共存**：两套码并存是长期口径成本，靠判据 2、7 防止漂移与回流。
5. **迁移期 403 风险**：任何一处端点先切码、兼容表却没覆盖 ⇒ 存量账号立刻 403。⇒ P3 必须逐模块切 + 判据 2 先红后绿。

## 9. 不做的事

- 不改数据范围（本人 / 本组 / 全部）——与权限码正交，沿用现有 `DataScope`。
- 不改审批流本身（只把破坏性动作的护栏指望它）。
- 不动 C 端（`customer` / `agent` 无 `permissions` claim，按角色层放行，零影响）。
- 不在本次删除旧码（端点级兼容长期保留，删除另立决定）。
