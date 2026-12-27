# 返工单与质检单：两条独立的质量链，都定位到「一件成品帘」

> 状态：**设计 · 已裁定（2026-10-27）** ｜ 性质：docs-only（本文件不改代码、不改数据、不改契约）
> 审计基线：`origin/main` @ **2e17c1f7f**（2026-10-27；本地主工作区当时落后 68 个提交，本文一律以 `origin/main` 为准）
> 关联：#7377（质量成本与返工单前身）· #7860（任一工序报返工）· #7919（返工报工自动落质检）· #7197（P2 质检深度指标）
> 引用纪律：代码引用一律给**仓库相对全路径 + 符号名**，不写裸行号。
>
> 🔴 **2026-12-27 改判（V273 / issue #10643）**：件身份从「套号 × 部位」改为 **商品行（`order_item_id`）+ 件类型**
> （成品帘 `piece_kind=part`；专属件 `piece_kind=option` + `option_name`）。`set_no` / `position_kind` / `position_name`
> 只保留为**展示 / 历史快照**，不再参与唯一键、筛选、写面校验或统计折叠。`processing_order_sets` 仍作生产分组与
> 套级工序载体（「第 N 套」展示），本次不改套级工序 / 计费口径。下文 2026-10-27 的「套号 × 部位」表述保留为历史沿革，
> 现行口径以本块与 §3.2 / §10 为准。

---

## 0. 结论（先给答案）

1. **返工与质检不是同一件事**（用户 2026-10-27 逐字）：
   「返工是因为**布料有质量问题**，而质检是因为**加工厂做工有问题**，两者有区别」⇒
   **返工只记录返工单，不产生质检数据**；质检单也不得由返工自动生成。
2. **两单都必须定位到「一件」**（V273 / issue #10643 现行：件 = 商品行 `order_item_id` + 件类型；
   2026-10-27 曾裁定定位键 = 套号 × 部位，已被本改判取代）：
   件 = `order_items.id`（成品帘 `piece_kind=part`；专属件 `piece_kind=option` + `option_name`）。
   水洗唛 / 件码面仍印「单号 + 套号 + 部位」，但套号 / 部位只作展示快照，不再决定「是不是同一件」。
   历史现状（2026-10-27）两单都没完整落到件键上：
   - **质检单**只有 `order_item_id`（部位行），**丢套号** ⇒ 当时认为同一订单两樘窗的同一部位无法区分；
   - **返工单**只有 `operation_id`（件隐含在工序实例里），**读面/列表没有套号与部位** ⇒ 答不出「返的是哪一件」。
3. **同一件「返工」今天有两条写路径，各记一半**（这是「设计有点问题」的确切形态）：
   - 工人「报返工」块（#7860）→ **建返工单**，不改质检；
   - 报工三态选「返工」（#7919）→ 写报工 + **自动落一条质检记录**，**不建返工单**。
   ⇒ 车间报一次返工，系统里可能只有一张单、也可能只有另一张单；「返工单与质检单」从未真正成对出现。

---

## 1. 现状读数（`origin/main`，2026-10-27；历史；V273 改判见文首）

> 本节记录当时的落码现状（`set_id/set_no` 由 V202 补入）与问题清单，作为沿革保留；
> 其中「套号 × 部位」的件键已在 V273（issue #10643）被「商品行 + 件类型」取代。

### 1.1 三条写路径

| # | 入口 | 服务端 | 产出 | 件定位 |
|---|---|---|---|---|
| ① | 工人端报工页「这一件有问题，报返工」块（`frontend/bmini-app/report-h5` 的 `reworkBlock`） | `ProductionReworkService.report`（`POST /api/worker/production/rework`） | **返工单** `source='worker'`；同时把该工人最近一笔 `normal` 报工**改记为** `rework`、回退 `done_qty` 与计件 | 只存 `operation_id`；`order_item_id` / `set_no` **未落** |
| ② | 报工三态选择器选「返工」（`workTypePicker`） | `ProductionService.applyReport`（`POST /api/worker/scan/complete`，`work_type='rework'`） | 写一条返工报工；**并自动落一条质检记录**（#7919，`ProductionService.recordReworkQuality` → `QualityCheckService.recordReworkReport`） | 质检记录用 `op.order_item_id`（丢套号）；**不建返工单** |
| ③ | 生意管家「质检记录」页 / 工人质检端点 | `QualityCheckService.create`（`POST /api/admin/quality-inspections`） | **质检单**（`quality_inspections` 一行） | 只有 `order_item_id`；**丢套号** |

### 1.2 问题清单

| # | 问题 | 证据（符号 / 路径） | 后果 |
|---|---|---|---|
| **B1** | 质检单丢套号 | `backend/admin-api/src/main/resources/db/init/schema.sql` 的 `quality_inspections` 无 `set_id/set_no`；`QualityCheckService.targets` 按快照 `items[]` 展开（一行 = 一个部位行，不是一樘） | 两樘窗的「布帘」共用一条当前判定 ⇒ **质检看起来是给订单行/整单记的**（用户原话的现场形态） |
| **B2** | 返工单没有件键 | `ReworkOrder` 只有 `operationId`；`ReworkOrderView` 无 `orderItemId/setNo`；`ReworkOrderService.createWorkerRework` 不接收件 | PC 返工列表只能显示「工序 / 数量 / 报工人」⇒ **哪一件返工了、返完没有**答不出 |
| **B3** | 两条返工路径各记一半 | ①`ProductionReworkService.report` 建单不落质检；②`ProductionService.recordReworkQuality` 落质检不建单 | 同一事实两套账；按「返工单数」与「质检记录数」统计会得到两个不同世界 |
| **B4** | #7919 的因果倒置 | `QualityCheckService.recordReworkReport` 用「返工报工」**自动生成质检判定** `rework`，原因合成「返工报工：<工序>」 | 把「材料问题」记成「做工判定」；质检单不再是独立检验事实，FPY/返工率口径被污染（用户 2026-10-27 裁定要撤销） |
| **B5** | 返工单没有验收/闭环 | `ReworkState` 四态 `draft → in_progress → done`；`complete` 无任何验收证据 | 返工（换布/重做）做没做、做得好不好，系统里没有答案（P1） |
| **B6** | 质检没有检验点 / 轮次 | `QualityCheck` 无 `inspection_type` / `inspection_point_operation_id` / `round_no` | 「做工问题出在哪道工序」「首检还是复检」说不清；多检验点一开，FPY 口径会立刻失真（P1） |
| **B7** | 原因自由文本 | `quality_inspections.reason VARCHAR(500)`；`rework_orders.reason VARCHAR(500)` | 缺陷 Top 分布无意义（#7197 ①） |
| **B8** | 返工工时归不到单 | `QualityCostPolicy.reworkCost` = 全部 `work_type='rework'` 报工；`production_work_logs` 无单据号（冻结契约） | 「这张返工单花了多少工时」答不出（P1，需旁路表） |
| **B9** | 返工单状态唯一性仍按售后单 | `uk_rework_orders_open_per_ticket`（V185）仍是 `(tenant_id, after_sales_ticket_id)`；车间来源无售后单 ⇒ 不受该索引约束 | 同一件可以并发开多张车间返工单；问「这件修完没有」会有多个答案 |
| **B10** | 返工写面权限错位 | `ReworkOrderController` 写面用 `order:refund` | 车间主管/质检员开不了返工；能开的人手上握着退款权限 |

### 1.3 不推翻的既有裁定（新设计必须保留）

| 裁定 | 保留方式 |
|---|---|
| 判定对象是**件**（2026-10-16） | 保留；V273 / #10643 起件 = **商品行 + 件类型**，套号/部位只作展示（2026-10-27 的「套号 × 部位」件键已改判） |
| 工人端不显示「合格」，只给「返工」（#7749/#7925） | 保留展示口径 |
| 报工是数量事实、质检是判定，互不覆盖；质检不参与计件（#7165/#7186） | 保留；本设计不改计件 |
| 报工明细「不可变」的唯一例外 = 车间报返工时的**改记**（用户 2026-10-26 选 B） | 保留，不动 `ProductionReworkService.report` 的改记与回退逻辑 |
| 未检 ≠ 合格；未知不填 0 | 保留 |

---

## 2. 行业怎么做

- **ISO 9001:2015 §8.7**：不合格输出的处置方式（纠正 / 隔离 / 告知顾客 / 让步接收授权），§8.7.2 要求记录
  **不合格性质、措施、让步、授权人**。
- **ISO 9000:2015 术语**：返工（rework）= 使不合格品**符合原要求**；返修（repair）= 使之**满足预期用途**；
  让步（concession）= 授权放行不合格品。
- **IATF 16949:2016 §8.7.1.4 / §8.7.1.5**：返工/返修必须有文件化过程，**返工/返修后放行前必须再检验**。
- **单件追溯**：V273 / #10643 现行口径 = 一件 = 商品行（`order_item_id`）+ 件类型；水洗唛码面
  （单号 + 套号 + 部位）与 `set_no` / `position_*` 只作展示快照（见本仓 `docs/design/set-code-and-scan-loop.md`）。
  质量记录必须挂在这一件上，否则「哪一件」不可追溯。
- **两类不合格来源要分开统计**（本仓业务口径）：**材料/布料**（供应商来料）vs **做工/加工**（加工厂）。
  两者的处置、责任与索赔对象完全不同 ⇒ 不能合成一个「返工率」。

⇒ 抽成四条本仓不变式：

| # | 不变式 |
|---|---|
| **I1** | 每一条质量事实都定位到**件** = 商品行（`order_item_id`）+ 件类型（`part` / `option` + `option_name`）；套号/部位只作展示快照（V273 / #10643） |
| **I2** | **返工单只记材料质量问题，质检单只记做工质量问题**；两者不互相自动生成 |
| **I3** | 已发生的报工/计件不回退，**除**车间报返工的既有改记口径（用户 2026-10-26 已裁） |
| **I4** | 缺件定位（无 `order_item_id`）的存量记录**不猜**：不折算到任一件，统计里单列「未定位」 |

---

## 3. 目标模型

### 3.1 两条链

```
材料质量问题（布料）：
  工人/车间发现 → 【返工单】（件 + 工序 + 数量 + 原因）→ 返工处理 →（P1：验收）→ 关闭

做工质量问题（加工）：
  质检员在检验点 → 【质检单】（件 + 判定 pass/nonconforming）→（P1：检验点/复检/轮次）→ 结论
```

两条链的**唯一交集是「件」**（`order_item_id` + 件类型），不互相造数据。

### 3.2 件定位键（V273 / issue #10643 现行）

```
件 = order_item_id + 件类型
  ├─ 成品帘（piece_kind=part）：唯一键 (tenant_id, order_item_id)
  └─ 专属件（piece_kind=option）：唯一键 (tenant_id, order_item_id, option_name)

件码表 processing_set_part_tokens、成品仓 finished_goods_stock、车间返工未完结唯一索引、
质检件级查询索引均按上述键；set_id / set_no / position_kind / position_name 只作展示快照。
```

- 旧件键 `(set_id, order_item_id)` 与 V202 的 `set_no` 唯一索引 / 查询已在 V273 删除（见
  `backend/admin-api/src/main/resources/db/migration/V273__piece_key_order_item.sql`）；
- 存量单：套号/部位可能为 NULL 只影响展示；**件身份不受影响**；无 `order_item_id` 的存量质量行
  仍按「未定位」处理（不猜、统计单列）；
- `processing_order_sets` 仍由 `ProcessingOrderSetAllocator` 分配作生产分组 / 套级工序（「第 N 套」展示），
  不参与件唯一性。

### 3.3 返工单（在 V185 + V199 上加法改造）

| 列 | 变化 | 说明 |
|---|---|---|
| `order_item_id` | 新增 `VARCHAR(36)` | **件身份**：商品行（`order_items.id`），V273 起唯一确定一件（成品帘） |
| `set_id` / `set_no` | 新增 `VARCHAR(64)` | 套（樘）**展示快照**；V273 起不参与件身份 / 唯一键 |
| `position_name` | 新增 `VARCHAR(128)` | 部位展示名快照（读面不 join 猜） |
| `source` | 已有（V199） | `after_sales` / `worker`；**默认仍是售后，按来源显式写** |
| 状态机 | **不变**（P0） | `draft → in_progress → done / cancelled`；验收/复检放 P1 |
| 件级唯一性 | 新增部分唯一索引 | 同一件**最多一张未完结**车间返工单：`(tenant_id, order_item_id) WHERE source='worker' AND status IN ('draft','in_progress') AND deleted=0`（V273 起去掉 `set_no`） |

**写面**：`createWorkerRework` 增 `orderItemId / setId / setNo / positionName`（来自 `ProductionReworkService.report` 的 `op`），
**不再**产生任何 `quality_inspections` 行。

### 3.4 质检单（`quality_inspections` 加法改造）

| 列 | 变化 | 说明 |
|---|---|---|
| `set_id` / `set_no` | 新增 `VARCHAR(64)` | **展示快照**（V273 起不参与件身份/查询折叠）；存量行留空（不猜） |
| `inspection_type` / `inspection_point_operation_id` / `round_no` | **P1** | 检验点/首检/复检；P0 不加，避免半套口径 |
| `recordReworkReport` | **删除** | #7919 的「返工报工自动落质检」按用户裁定撤销 |

**写面（2026-10-27 追加裁定 + V273 / #10643 现行）**：质检判定**只在手机端**录入（质检员扫码 → 做工判定），
PC 不再提供录入口（用户逐字：「质检单的这个区域都可以移除了，应该从手机端去判定」）。
件身份 = 商品行 `order_item_id`；`set_no` 可继续随请求带，但只作展示快照 / 旧客户端兼容，**不再要求、不再因缺套号/多套 422**：
- 有 `order_item_id` 且属于该加工单 ⇒ 可落（跨件由件归属校验拒绝）；
- 缺 `order_item_id` ⇒ 422（「件」无法定位，不猜）。
无套（存量单）⇒ `set_no` 为 NULL。

**读面（V273 / #10643 现行）**：`targets` / `records` / `recent` / `latestForPiece` 的件级折叠全部按
`order_item_id`（件类型 part / option 各算一件）；`set_no` 只随展示快照下发、不再作为筛选或折叠键。
没有套的存量单照常按商品行读（展示缺套号，不 422）。`targets` 端点**保留**（后续手机端待检队列可复用），
但 PC 页面自 2026-10-27 起不再渲染它。

### 3.5 统计口径（区分两条链）

| 指标 | 口径 |
|---|---|
| 返工率（材料） | 返工单件数 ÷ 已产出件数；**不**把质检的 `rework` 判定算进来 |
| 质检不合格率（做工） | 质检非 pass 件数 ÷ 已检件数；**不**把返工单算进来 |
| 首检合格率 | 按件（商品行 + 件类型）折叠第一条记录（P0 不加检验类型；V273 / #10643 起不再按套号折叠） |
| 未定位 | 返工单 / 质检记录无 `order_item_id` ⇒ 单列「未定位」；不并入任一件（套号缺失只影响展示，不再导致未定位） |

### 3.6 权限

- 读：`after_sales:view`（返工列表，兼容）+ `production:inspect`（质检）；
- 车间报返工：工人 session（既有）；PC 上开/改返工单建议 `production:inspect` 或新码（P1 裁定），
  本批**不改**权限码（避免出现没人持有的新码 —— #4203 同族）。

---

## 4. 迁移与兼容

### 4.1 DDL（两份迁移：V202 为 2026-10-27 历史落码；V273 为 2026-12-27 现行改判）

> **历史块（V202，2026-10-27，已改写）**：下面的 `set_no` 唯一/查询索引是当时的「套号 × 部位」件键；
> V273 / #10643 已把件身份改为 `order_item_id` + 件类型并替换这些索引（现行终态见
> `backend/admin-api/src/main/resources/db/migration/V273__piece_key_order_item.sql` 与
> `backend/admin-api/src/main/resources/db/init/schema.sql`）。历史行保留如下，供追溯。

```sql
ALTER TABLE rework_orders
  ADD COLUMN IF NOT EXISTS order_item_id VARCHAR(36),
  ADD COLUMN IF NOT EXISTS set_id VARCHAR(64),
  ADD COLUMN IF NOT EXISTS set_no VARCHAR(64),
  ADD COLUMN IF NOT EXISTS position_name VARCHAR(128);

CREATE UNIQUE INDEX IF NOT EXISTS uk_rework_orders_open_per_piece
  ON rework_orders (tenant_id, set_no, order_item_id)
  WHERE source = 'worker' AND status IN ('draft','in_progress') AND deleted = 0;

ALTER TABLE quality_inspections
  ADD COLUMN IF NOT EXISTS set_id VARCHAR(64),
  ADD COLUMN IF NOT EXISTS set_no VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_quality_inspections_piece
  ON quality_inspections (tenant_id, set_no, order_item_id, inspected_at) WHERE deleted = 0;
```

同步 `backend/admin-api/src/main/resources/db/init/schema.sql`（新建库不跑迁移链，V185/V199 已有此约定）。

### 4.2 存量

- 存量返工单：`order_item_id` 为空（或缺件类型）⇒ 读面显示「未定位到件」，**不补、不猜**；统计单列。
  `set_no` 缺失只影响展示（套号可缺，不再当未定位判据）。
- 存量的 #7919 自动质检记录：**保留**（已发生的事实），但读面可凭 `reason` 前缀
  「返工报工：」识别为「报工触发的记录」；不做数据清洗（清洗 = 改写历史）。
- 删除自动落库后，质量成本的「返工工时」仍走 `work_type='rework'`（不变）。

### 4.3 API 兼容

| 端点 | 策略 |
|---|---|
| `POST /api/worker/production/rework` | 响应带 `set_no` / `order_item_id` / `position_name`；写面不变（V273 起 `set_no` 只作展示） |
| `POST /api/admin/quality-inspections` | `set_no` 可选且只作展示快照/旧调用兼容；**缺套号 / 多套都不再 422**（V273 / #10643） |
| `GET /api/admin/quality-inspections/targets` | 行带 `set_no` / `set_id` / `piece_label`；件级折叠按 `order_item_id`（V273） |
| `GET /api/admin/rework-orders` | 行带 `order_item_id` / `set_no` / `position_name`；无套号也可有件 |
| `POST /api/admin/rework-orders`（售后开单） | 不变；件字段可空 |
| 旧客户端（仍传 `set_no` / `set_id`） | 服务端接受，只当展示快照，不改变件身份（V273 兼容） |

### 4.4 前端影响

1. `frontend/admin-web/src/app/(dashboard)/rework-orders/page.tsx`：列表按件展示（V273 / #10644 起
   「套号（展示）」+「件（帘种）」；套号/帘种只作展示，缺失显示 `—`）。
2. `frontend/admin-web/src/app/(dashboard)/quality-inspections/page.tsx`：**移除**「待检成品帘 + 录入判定」区
   （判定只在手机端），只留指标 + 质检流水；页面写明入口在手机端。
3. `frontend/admin-web/src/types/rework.ts` / `types/index.ts`：补字段（与后端 View 逐字对齐）。
4. `frontend/bmini-app/report-h5`：**恢复质检区块**（`inspect` 页面集可见，标题「质检（做工）」）；V273 / #10644 起
   件 = 商品行，`set_no` 可随判定带但只作展示 / 旧客户端兼容；旧码选一件（`piece_selections`），
   不再「先选套再选部位」；返工区块改文案「布料有问题，报返工」，两条链语义分开。

---

## 5. 分期

| 期 | 范围 | 依赖 |
|---|---|---|
| **P0**（本单） | 撤销 #7919 自动落质检；两表加件键并落库；QC targets/stats 按件；返工列表加套号/部位；**PC 质检页移除录入区（判定迁到手机端并恢复质检区块）**；用例与 CHANGELOG | 本文裁定 |
| **P1** | 质检检验点/类型/轮次；缺陷字典（与 #7197 ① 合并）；返工工时旁路归集；返工验收；统一两条返工写路径（三态 vs 报返工） | P0；R2 已裁（不计件）。**2026-10-28 #7973 已先落「未完结阻塞 + 复检动作」**（见 §9），验收 / 轮次 / 检验点仍未做 |
| **P2** | 返修/让步/降级/退货入口 + 授权人；AQL 抽样；材料索赔与供应商维度 | 业务规模 |

---

## 6. 已裁定（2026-10-27 用户逐轮确认）

| # | 问题 | 裁定 |
|---|---|---|
| R1 | 返工单是否必须挂售后单 | **不挂钩**：「现在的返工单都是车间自检发现的…不需要和售后单挂钩」 |
| R2 | 返工工时是否计件 | **不计件**，只按返工明细归集成本工时（P1） |
| R3 | 「一件成品帘」的定位键 | ~~套号 × 部位~~（2026-10-27 当时裁定；**2026-12-27 V273 / #10643 改判：件 = 商品行 `order_item_id` + 件类型，套号/部位只作展示**） |
| R4 | 质检单与返工单的因果 | **返工只记录返工单，不产生质检数据**：「返工是因为布料有质量问题，而质检是因为加工厂做工有问题，两者有区别」 |
| R5 | 落地节奏 | 开 issue + 按推荐默认落 P0 |
| R6 | 质检判定在哪录 | **手机端**：「质检单的这个区域都可以移除了，应该从手机端去判定」⇒ PC 质检页撤掉待检清单 + 录入判定，工人端恢复质检（做工）区块 |

> R4 直接推翻 #7919 的「返工报工自动落质检记录」：该行为在 P0 撤销（不是藏起来）。

---

## 7. P0 判据（会红；2026-10-27 历史判据）

> 以下是当时（「套号 × 部位」件键）的 P0 判据，保留为沿革；其中 2/3/4/5/6/8 涉及 `set_no` 作为件键的
> 表述已由 V273 / #10643 改判 —— 现行判据见 §10。

1. **返工不再造质检**：走 `POST /api/worker/production/rework` 后，`quality_inspections` 行数**逐值不变**；
   走 `scan/complete` + `work_type='rework'` 同样**不新增**质检行（当前 #7919 会新增 ⇒ 改前必红）。
2. **件键落库**：车间返工单 `order_item_id` = 工序实例的 `order_item_id`，`set_no` = 工序实例的 `set_no`；
   注入一条缺 `set_no` 的工序实例 ⇒ 返工单 `set_no` 为 NULL（不猜），不是空串。
3. **件级唯一**：同一 `(set_no, order_item_id)` 并发开两张未完结车间返工单 ⇒ 唯一索引拒（可读文案，不是 5xx）。
4. **质检按件**：同一加工单两套、同一部位各录一次判定 ⇒ `targets` 出**两行**，两行的 `state` 互不影响；
   只录其中一件 ⇒ 另一件仍 `pending`（改前共用一个 `order_item_id` 会串）。
5. **多套未选套 ⇒ 422**：质检提交不带 `set_no` 且该单有多套 ⇒ 具名报错并列出候选；只有一套 ⇒ 自动取该套。
   手机端扫码面**总是带 `set_no`** ⇒ 正常路径不触发。
6. **跨件拒**：`set_no` 与 `order_item_id` 不属于同一套 ⇒ 422，不落半行。
7. **不猜存量**：存量返工单（无件键）在列表里显示「未定位」，统计不并入任何一件。
8. **PC 不再录入**：质检记录页零调用 `targets`、无「待检成品帘 / 录入判定」，只留指标 + 流水；
   手机端 `inspect` 页面集才渲染质检（做工）区块，提交体带 `set_no`。
9. **反证（负控）**：`normal` / `scrap` 报工不产生返工单，也不产生质检记录；返工写路径不持有任何
   `QualityCheck*` 依赖（类级守卫，想接回质检先加依赖 ⇒ 红）。

---

## 8. 参考

- ISO 9001:2015 §8.7 / §8.7.2；ISO 9000:2015 术语（返工 / 返修 / 让步）。
- IATF 16949:2016 §8.7.1.4（返工）/ §8.7.1.5（返修）。
- 本仓：`docs/design/set-code-and-scan-loop.md`（套号 + 一部位一码 + 扫码闭环）；
  `docs/curtain-production-process-standard.md` §2.3（质检贯穿全过程；成品质检是检验点不是固定工序）。

---

## 9. P1 先行切片（2026-10-28，issue #7973）：记录可见 + 件级闭环

> 用户逐字：「报返工的操作记录没有体现在扫码报工页面上？」「当前的返工（布料）那个区域的文案看的人云里雾里，
> 改成显示返工记录」「报了返工单后仍然能继续报返工…需要和返工单记录进行逻辑闭环，还有质检单也一样」。

### 9.1 页面（工人端扫码屏）

| 区块 | 形态 |
|---|---|
| 返工记录（布料） | 本件返工单逐条：时间 · 工序 ×数量 · 原因 · 单号 · 状态（待处理 / 处理中 / 已完成 / 已取消）；空记录一行空态；记录列表封顶内滚 |
| 页头「报返工」 | 仅在本件**没有** `draft/in_progress` 返工单时可点；否则改摆不可点的「返工处理中」 |
| 质检记录（做工） | 本件判定逐条（判定 · 时间 · 原因 · 检验人）；状态「正常 / 待复检 / 已判报废」；`待复检` 只给【复检通过】/【复检仍有问题】 |
| 页头「质检」 | 仅在本件**没有**待复检判定时出现（初始录入的入口） |

### 9.2 服务端（权威闸门）

- 读（V273 / #10643 现行）：扫码读面追加 `rework_records`（按 `order_item_id`，`source='worker'`，上限 20）；
  质检读面追加 `records` + 可选 `set_no`（只作展示/旧客户端兼容；`latest` 与 `records[0]` 同源，按商品行折叠）。
- 写：
  - `POST /api/worker/production/rework`：件级已有未完结返工单 ⇒ 409 `REWORK_OPEN_EXISTS`（点名单号 + 状态），
    零写入；DB 部分唯一索引仍是最后一道。
  - `POST /api/worker/quality/inspections`：最新判定 = `rework` 且非复检 ⇒ 409 `QUALITY_REWORK_PENDING`；
    【复检通过】= `result=pass`、【复检仍有问题】= `recheck=true` + `result=rework`（显式新一轮）。
- 为什么 `recheck` 是客户端显式开关：服务端无法验证「实物真的复检过」，与录入判定同一信任级；
  它把「盲重复提交」与「复检后的新判定」在协议上分开，页面与审计都能区分。

### 9.3 边界

- 报工三态里的「返工」（数量归属）与「报返工」（返工单）仍是两条写路径，统一留 P1 后续；
- **V273 / #10643（2026-12-27）**：件身份统一为商品行 + 件类型；§9.1–§9.2 中按 `set_no` 过滤/折叠的
  历史实现已退场（`set_no` 仅展示）；现行判据见 §10；
- 存量无 `order_item_id` 的返工单 / 质检记录不进件级卡片（不猜、不回填）；仅有缺套号的不再视为未定位
  （V273 / #10643：套号只作展示）；PC 列表仍可见；
- 质检「合格」仍不作为按钮出现在默认态（保留 2026-10-25 裁定）；复检动作只在已有返工记录时出现；
- 🔴 **不要把这轮读成 B5/B6 已解**：本轮只做「未完结返工单阻塞重复报」+「复检两动作」；
  **返工验收**（验收人 / 结果 / 工时）与 `round_no` / 检验点字段**仍未加** —— 复检以两条独立记录体现，
  不做轮次折叠、不算首检/复检率（那些仍是 P1 的 B5/B6）。

---

## 10. V273 / issue #10643 改判后的现行判据（2026-12-27）

- **件身份**：`order_item_id` + 件类型（成品帘 `part`；专属件 `option` + `option_name`）。
  `set_no` / `set_id` / `position_kind` / `position_name` 只作展示 / 历史快照。
- **DB**：`processing_set_part_tokens` 唯一键 = `(tenant_id, order_item_id)` / `(tenant_id, order_item_id, option_name)`；
  `finished_goods_stock` 在库唯一键按件（part / option）+ 保留 `set_id IS NULL` 的 legacy 索引；
  `rework_orders` 车间未完结唯一 = `(tenant_id, order_item_id)`；`quality_inspections` 件级查询复用
  `idx_quality_inspections_item (tenant_id, order_item_id, inspected_at)`。迁移 = `V273__piece_key_order_item.sql`，
  幂等 + 终态断言；建库 `schema.sql` 同步终态。
- **后端行为**：
  - 质检 `create` / `latestForPiece` / `records` / `recent` / `targets` / `stats` 全部按 `order_item_id`；
    缺套号 / 多套**都不再 422**；旧请求仍可带 `set_no`（只作展示快照）。
  - 返工件级记录与未完结返工唯一判据按 `order_item_id`；`set_no` 仅展示。
  - 扫码旧码：`needs_selection = ["piece"]` + 新增 `piece_selections`（一件一行）；
    只带 `order_item_id`（不带 `set_id`）也能解析；旧 `selections` 保留兼容老客户端。
  - 件码补码 / 撤销 / 入库查重按件（`order_item_id` + 件类型）；成品仓唯一按件。
- **旧客户端兼容**：仍带 `set_id` / `set_no` 的请求照常成功，但服务端不再用它们区分件；
  缺套号 / 多套场景不再 422。
- **前端（issue #10644）**：工人端旧码改一步选一件（消费 `piece_selections`，老后端回落 `selections` 扁平化）；
  质检 / 返工不再以 `set_no` 作件键/入参（可继续带只作展示）；商家端返工单 / 入库 / 计件 / 精裁清单
  按件展示（套号/帘种注明「展示」）；订单侧「部位」「部位备注」改「帘种」「备注」。
- **机械判据**：
  - `tests/unit_ci_workflows/test_piece_key_order_item_v273.py`（V273 迁移 + schema 终态 + 台账登记）；
  - `backend/admin-api/src/test/java/com/migao/admin/service/QualityCheckServiceTest.java`（多套/缺套号不 422）、
    `ProductionScanServiceTest.java`（`piece_selections` / 只带 `order_item_id`）、
    `ProductionReworkServiceTest.java`、`ProductionScanCompleteServiceTest.java`、`MigrationRunnerLiveChainRealDbTest.java`；
  - 前端：`frontend/bmini-app/report-h5/tests/worker-h5-legacy-code.test.mjs`、
    `frontend/bmini-app/tests/worker-report-page.test.tsx`、`worker-quality-page.test.tsx`、
    `frontend/admin-web/tests/unit/pages/rework-orders.test.tsx` 等（具体清单见 PR #10643 / #10644 / #10645）。
- **边界（照实登记）**：`processing_order_sets` 套分组与套级工序 / 计费口径**不在本次改判**；存量
  `finished_goods_stock` 的 legacy 行（`set_id IS NULL`）继续由旧索引兜底；历史 V202 / V197 / V270 迁移文件
  不改写。

