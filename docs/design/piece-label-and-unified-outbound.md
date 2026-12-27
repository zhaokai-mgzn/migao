# 余料带回 / 绑带专属件码 + 成品仓按件出入库 + 统一打包（issue #10438）

> **状态**：已落码（V260 + 后端 / 管理员端 / 工人端 H5 / 小程序）。
> **用户口径（2026-12-22 逐字）**：「余料带回和绑带水洗唛上的二维码需要区别于本套的成品水洗唛上的二维码，现在工人扫码余料带回和绑带水洗唛上的二维码报工后，还需要打印成品仓的入库标签……出库的工人需要从仓位上把成品帘，余料带回和绑带出库后统一打包……另外当一个工人绑定了两个工序后，就不能自动报工了，而且也不让选择他已绑定的工序进行报工，很多漏洞」。

## 1. 件的定义

> 🔴 **2026-12-27 改判（V273 / issue #10643）**：件身份 = 商品行（`order_item_id`）+ 件类型；
> 成品帘 = `piece_kind=part`（唯一键 `(tenant_id, order_item_id)`），专属件 = `piece_kind=option`
> + `option_name`（唯一键 `(tenant_id, order_item_id, option_name)`）。套号/部位仍印在码面作展示，
> 但不再参与件唯一性 / 入库查重；在库唯一键与件码补码/撤销均按上述键（见
> `V273__piece_key_order_item.sql`）。下文「套 × 部位」为 2026-12-22 落码时的历史表述。

一套订单（套 × 部位）的成品件 = **成品帘** + 该部位勾选的 **余料带回 / 绑带**（套号/部位只作展示）。
每类专属件每套 1 件，与成品帘一样是**独立实物**：

| 字段 | 成品帘 | 专属件 |
|---|---|---|
| `piece_kind` | `part` | `option` |
| `option_name` | 空串 | `余料带回` / `绑带` 等语义名 |
| 码 | 一件一码（商品行） | 同一商品行 × 一个选项一码 |
| 入库行 | 一份 | 一份（同成品仓，独立仓位行） |

## 2. 专属码（`processing_set_part_tokens`）

- 实例化时（含对存量单重新实例化）按租户 `production_special_options.wash_label_print` 与加工单快照 `specialOptions[]` 生成：
  一个 `(order_item_id, option_name)` 一行（`set_id` 只作展示快照），独立 32 位 token + 8 位短码。
- 唯一性（V273 / #10643）：`uk_set_part_tokens_part (tenant_id, order_item_id) WHERE deleted=0 AND piece_kind='part'`；
  `uk_set_part_tokens_option (tenant_id, order_item_id, option_name) WHERE deleted=0 AND piece_kind='option'`
  （旧 `(tenant_id, set_id, order_item_id[, option_name])` 索引已由 V273 替换）。
- 已存在行不换码（`ON CONFLICT DO NOTHING`）；撤销 / 重新发码沿用既有语义，覆盖专属行；
  现有已打印的旧纸不失效。
- 读面 `positions[].option_codes[] = [{label, part_token, part_short_code, scan_url}]`。
  水洗唛打印专属唛只取对应 label 的码；后端明确给了 `option_codes` 但没有这条 label 时
  **留空占位，不共用成品帘码**。旧后端（无该键）保持旧行为兼容。

## 3. 扫码 / 报工

1. 解析顺序：成品部位 token → 专属 token → 短码（同一码空间，按 `piece_kind` 分流）。
2. 专属件扫码视图带 `piece_kind=option`、`option_name`、`piece_token_id`，共用部位级响应形状。
3. 确定工序：
   - `绑带` ⇒ 取本套同名待做工序（如 `绑带-布` / `绑带-纱`），照常计件；
   - `余料带回` / 同名工序已报完 ⇒ 下发**件级虚拟工序** `piece:<optionName>`，只登记这件入库，
     `unit_price=0`、不落计件流水；
   - 专属件本身确定这一件：`determined_by=piece`，工人端据此允许扫码后自动报工；
     若本套同名待做工序多道都有活，仍不自动猜，交由工人选。
4. 报工成功即调成品入库唯一入口 `receiveByScanReport`：
   - 专属件入库标签「品名」= 余料带回 / 绑带；成品仓库存行 `piece_kind=option`、`option_name` 同值；
   - 已入库重扫 / 重报 ⇒ 返回既有入库单、仓位、标签（幂等，不重复入库）。
5. 已入库的专属件再扫：回显入库卡，虚拟工序不再下发，避免自动重复报工。

## 4. 成品仓按件在库（`finished_goods_stock`）

- 新增 `piece_kind / option_name`。
- 在库唯一索引拆成两条（V273 / #10643；`set_id` 只作展示，legacy `set_id IS NULL` 行仍由旧索引兜底）：
  - `uk_finished_goods_part_in_stock (tenant_id, order_item_id) WHERE status='in_stock' AND deleted=0 AND set_id IS NOT NULL AND piece_kind='part'`；
  - `uk_finished_goods_option_in_stock (tenant_id, order_item_id, option_name) WHERE status='in_stock' AND deleted=0 AND piece_kind='option'`。
- 入库占位走 `claimPieceInStock`，按 token 的行 id 定位；同套同部位成品帘与专属件互不冲突。
- 出库就绪 = 原有订单商品行（套）全部在库 **且** 本单所有专属件码都有匹配 `part_token_id` 的在库行。
  成品帘只能由 `piece_kind=part` 的在库行满足（专属件与成品帘共用 `order_item_id`，不能顶替成品帘）；出库详情的套数摘要同样按本套应有专属件逐件核对，缺件时该套显示未完成并列出缺失件（issue #10480）。
  旧订单没有专属件码 ⇒ 退回原判据，不新增要求。

## 5. 出库 / 统一打包

- 工人待出库列表仍一单一行；详情的 `finished_curtains[]` 现在同时包含成品帘、余料带回、绑带，
  每条带 `piece_kind / option_name / inbound_no / bin_code`。
- 员工端展示标题明确「含余料带回 / 绑带」，按套号 + 品名（缺 product_name 时取 option_name）列出。
- 整单出库沿既有 `markShippedByOrder` 一次把本单全部在库行（三类件）置为已发货，并生成一张整单出库单。
- 缺任一专属件 ⇒ 该单不进待出库列表 / 出库被拒；三种件齐了才能统一打包出库。

## 6. 绑定多工序的报工修复

- 工人绑定集合非空时，候选池从「本部位」扩到**本套全部**：`minePending = 本套里绑定名匹配的待做工序`
  （含跨部位、套级）。屏上选择器只列这些工序；选自己的任一绑定工序可正常报工。
- 显式指定越界工序仍 422 `OPERATION_NOT_BOUND_TO_WORKER` / `OPERATION_NOT_IN_SCAN_TARGET`。
- 自动报工判据：恰好一道绑定工序待做（或专属件本身唯一确定）才自动提交；多道都有活不猜。
- 工人端（小程序 + H5）自动报工判据同步接受 `determined_by=piece`。

## 7. 存量兼容与边界

- 新建订单在实例化时生成专属码；存量订单**重新实例化**即补码（幂等，不换已印出的码）。
- 未重新实例化的旧订单没有专属码：旧纸仍按成品部位码解析（旧流程），不会产生假码；
  但只有重新实例化后才能打印带独立专属码的新唛。
- 返工 / 报废的专属件报工不允许生成成品入库（与打包工序同一口径）；件级虚拟报工只接受 `normal`。
- 不新增历史库存回填；历史已入库的订单不追溯改变，靠重新实例化补码后的新件入库参与新判据。

## 8. 判据

- `ProductionSetAllocationWiringTest#instantiateCreatesOptionTokensForSpecialOptions`
- `ProductionScanServiceTest`（专属码解析 / 虚拟件级工序 / 绑带工序 / 多绑定跨部位 / 已入库回显）
- `ProductionScanCompleteServiceTest#optionPieceVirtualReportCreatesFinishedInboundOnly`
- `FinishedGoodsReadinessServiceTest#optionPieceInStockIsRequiredForOutbound`
- `FinishedGoodsServiceTest#finishedLabelForOptionPieceCarriesOptionName`
- `WorkerShipmentReadyServiceTest#orderDetailIncludesOptionPiecesForUnifiedPacking`
- `frontend/admin-web/tests/unit/lib/wash-label-content.test.ts`（三码不同 / 缺码不回落）
- `frontend/bmini-app/tests/report-state.test.ts`、`worker-report-auto-parity.test.ts`（`piece` 自动报）
- `frontend/bmini-app/report-h5/tests/worker-h5-shipment-ready.test.mjs`（专属件随详情列出）
