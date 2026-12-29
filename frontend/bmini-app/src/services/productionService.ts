/**
 * 加工单生产报工服务（issue #3997，M4-G-3）
 *
 * 消费 M4-G-2 冻结契约（字段名不可改）：
 * - GET  /api/admin/production/orders/:orderId/operations
 * - POST /api/admin/production/orders/:orderId/operations/:operationId/report
 *
 * 复用该小程序既有 request 封装（Token/重试/401 处理），不新造网络层。
 */

import { get, post } from '../utils/request'
import { API_BASE_URL } from '../utils/constants'
import { workerSessionHeaders } from '../utils/workerSession'
import type { FinishedInboundView } from '../utils/labels/finishedInbound'

/** 工序实例（契约 1：positions[].operations[]） */
export interface ProductionOperation {
  id: string
  /**
   * **快照/变体名**（如 `精裁-布`）—— `operationDisplayName(op)` 的兜底分支取的就是
   * `op.operation`（`logical_name` 缺 ⇒ 显示本字段原文）。
   *
   * ⚠️ issue #5003② 在此登记**同名不同义**：本仓 `operation` 这一个键名有**三处**语义，
   * 读代码时不得互相顶替 ——
   * ① 本字段 = **快照/变体名**（`ProductionOperation` 的元素；`positions[].operations[]` 下发）；
   * ② `WorkLogRow.operation_name` = 报工流水的**读面键名**（注意它**不叫** `operation`；
   *    消费点自己做了显式映射：`frontend/bmini-app/src/pages/production/index/index.tsx`
   *    里 `operation: row.operation_name`（该页已于 2026-10-14 随 issue #6868 实现包 D1 下架，
   *    这条映射留痕不改，仍适用于任何消费 `WorkLogRow` 的新页面））；
   * ③ `per_operation[].operation` = **逻辑名**（计件查找键；#4963 已修「拿快照名比逻辑名 ⇒
   *    累计计件静默消失」—— 显示名与查找键是**两件事**）。
   *
   * 已固化（issue #5003② 收口）：**helper 显式映射** —— 四份显示名实现
   * （含 `frontend/shared/operation-display.mjs`）的兜底分支**同时接受 `operation_name`**
   * 作为 `operation` 的同义键（两键同时在 ⇒ `operation` 优先），C7 逐值表已随之扩表；
   * 读面「工序名键」台账 + 「未登记即红 / 台账只许缩短」由
   * `tests/unit_ci_workflows/test_operation_display_name_guard.py` 的 C8 钉住
   * （新增一个 `operation*` 键而不登记 ⇒ 红）。
   */
  operation: string
  /**
   * 逻辑工序名（后端读时派生，如 `精裁`；issue #4621）。
   * ⚠️ **显示名不得自拼**（issue #4963）：走 `frontend/bmini-app/src/utils/operationDisplayName.ts`
   * 的 `operationDisplayName`（`logical_name` 缺 ⇒ 退回 `operation` 原文，有 `position` 时拼 `· 部位`）。
   * 它**也是**计件查找键（`per_operation[].operation` 给的就是逻辑名）。
   */
  logical_name?: string | null
  /** 部位（如 `布帘`；部位无关工序 / 老数据为空） */
  position?: string | null
  group: string
  unit: string
  qty: number
  unit_price: number
  // 计件系数（`factor`）**不再下发**（issue #4589）：计件工资 = 数量 × 计件单价，
  // 系数已从算法与读面退场（服务端不再返回该键 ⇒ 声明留着就是过期契约）。
  /**
   * 必完工序（缺这道工序不能打包）—— **读面契约键，保留**：后端读面照旧返回它
   * （`backend/admin-api/src/test/java/com/migao/admin/controller/ProductionControllerTest.java`
   * 断言 `positions[0].operations[*].is_must_finish`），且本仓 bmini 测试夹具仍在构造该键。
   * ⚠️ issue #4961 退场的是商家**写面与渲染点**（工人端从未渲染它），不是读面声明。
   */
  is_must_finish: boolean
  is_start_marker: boolean
  status: string
  done_qty: number
}

/**
 * 部位分组（布帘/纱帘/帘头…）+ **规格可见面**（issue #4347 §3.1）。
 *
 * <p>规格键**全部可选**：服务端在订单行取不到时**一个键都不加**（缺键就缺，不补默认值）——
 * 前端因此必须按「有没有这个键」渲染，不得给缺键编一个默认值显示出来（那就是冒充已知）。</p>
 */
export interface ProductionPosition {
  position_name: string
  /** 行标识（V69 / #4388）：区分**同名**部位 */
  order_item_id?: string | null
  position_kind?: string | null
  /** 宽 / 高（订单行 V63 列；下单页必填） */
  width?: number | string | null
  height?: number | string | null
  /**
   * 商品身份（issue #6901 组 1）：服务端从订单行「商品 + 销售信息」透传到本部位。
   *
   * ⚠️ **键可能缺席**（存量行 / 服务端未透传该键）⇒ 前端按「没有这个键就不渲染该行」处理，
   * **不补默认值**（缺键 = 未携带，不是错值）。键名口径与加工单快照
   * （`ProcessingOrderService#buildSnapshot`）一致：`sku` / `colorName` / `doorWidth` /
   * `sellingMethod` / `unit`。
   */
  product_name?: string | null
  /** 货号（快照键 `sku`；`skuCode` 为历史别名） */
  sku?: string | null
  skuCode?: string | null
  /** 颜色（`processing_info.colorName`，下单时写入） */
  colorName?: string | null
  /** 门幅（SKU 原串，两种存量形态：`'2.8米'` / `'2.8'`）—— 展示走 `craftSpecRows` 的同一份解析 */
  doorWidth?: string | number | null
  /** 售卖方式（内部键 `bulk_cut` / `full_roll`；展示名走 `utils/selling-method.ts`） */
  sellingMethod?: string | null
  /** 计量单位（如 `米`） */
  unit?: string | null
  /** 部位级备注（`processing_info.remark`，issue #5685）—— 装「这个数字怎么来的」 */
  remark?: string | null
  /** 工艺规格（逐字取订单行） */
  craft?: string | null
  curtainType?: string | null
  openCount?: number | string | null
  cuttingMode?: string | null
  isShaped?: boolean | null
  fullness?: number | string | null
  /** 用料（算料输出，单一真值 = ai-agent 引擎；Java 侧不重算） */
  fabric_meters?: number | string | null
  processingMeters?: number | string | null
  /**
   * 批次指派（issue #5145 阶段 1）：生成加工单时文员指定批次 ⇒ 该行米数从该批次余量扣减，
   * 工人要能知道「**去哪个批次裁多少米**」。
   *
   * <p>这两键**服务端只在真的指派过批次时才下发**（只有一个键的情况不存在；未指派则两键都没有）
   * ⇒ **缺键 = 未指派，不是缺数据** —— 前端按「两键都在才显示」渲染，缺键不补默认值、不显示占位符。</p>
   */
  batch_no?: string | null
  /** 该行的裁剪米数（派工净额，可能带小数，如 `2.7`）—— 与 `batch_no` 同时下发 */
  batch_meters?: number | string | null
  /**
   * 本部位的**任务码**（一部位一码，issue #4946；行在 `processing_set_part_tokens`）。
   *
   * <p>键**恒在**、未知/已撤销 ⇒ `null`（不编造）。用途（issue #6598 起）：**扫码快捷定位**
   * —— 报工页对「有码的部位」走 `POST /api/worker/production/scan/complete`（服务端按码校验
   * 归属，跨部位 ⇒ 422）。🔴 <b>`null` 不再等于「不能报工」</b>：无码的部位走
   * `POST /api/worker/production/orders/:orderId/operations/:operationId/report`
   * （工人显式选工序；服务端仍校验同租户 + 未软删 + 属于本加工单），两条路共用**同一份**记账实现
   * —— 旧口径「无 `part_token` ⇒ 不提供写入口」（issue #5647 G10）已由 #6598 的用户裁定作废。</p>
   */
  part_token?: string | null
  operations: ProductionOperation[]
}

/** 生产进度（契约 1：progress） */
export interface ProductionProgress {
  total: number
  done: number
  percent: number
}

/**
 * 操作记录一行（issue #4347 §3.2）：**服务端**报工流水。
 *
 * <p>与 `productionOffline.WorkLogEntry`（本机缓存）的区别：这是**全单**流水
 * （含别人报的工序），换设备也在；本机那份只在离线时兜底。</p>
 */
export interface WorkLogRow {
  operation_name: string
  worker_name: string
  qualified_qty: number | string
  work_type?: string | null
  /** 落库时刻（ISO 串）—— 不是业务日期（补报会改业务日期，落库时刻不会） */
  created_at?: string | null
}

/**
 * 发货结果（issue #4483 = 母单 #4347 §二.2，发货下放到工人扫码端）。
 * 后端原子入口：记物流（含发货人）+ 流转 shipped，**一个动作一个入口**。
 */
/** GET .../operations 的 data */
export interface OrderOperations {
  order_id: string
  qr_token?: string
  positions: ProductionPosition[]
  progress: ProductionProgress
  /** 操作记录（服务端报工流水，最近在前）；缺省 = 服务端未提供（按本机兜底渲染） */
  work_logs?: WorkLogRow[]
}

/**
 * 报工请求体（work_type: normal 正常 / rework 返工 / scrap 报废）。
 *
 * <p>🔴 <b>身份不在这里</b>（issue #4733）：`worker_id`/`worker_name` **已从契约移除** ——
 * 报工身份由服务端从工人 session（`X-Worker-Session-Id`）解出，前端传什么都不影响归属。
 * 旧版本传 `worker_id: user?.id`（商家账号 id）是**计件记错人**的根因：工人扫码端今天
 * 走的是商家会话，谁都能改。</p>
 */
export interface ReportPayload {
  qty: number
  qualified_qty: number
  work_type: 'normal' | 'rework' | 'scrap'
}

/**
 * `scan/complete` 的可选请求字段（issue #7647：裁剪批次；issue #10197：小程序页此前把
 * `batch_no` 传进 payload 又被本函数丢掉 ⇒ 只加不改地补上）。
 */
export interface ScanCompletePayload {
  qty?: number
  qualified_qty?: number
  work_type?: 'normal' | 'rework' | 'scrap'
  batch_no?: string | null
}

/** POST .../report 的 data（契约 2 + issue #4733 只加键） */
export interface ReportResult {
  operation_id: string
  done_qty: number
  status: string
  order_completed: boolean
  /** 本笔记到谁头上（**服务端解**，前端只展示） */
  worker_id?: string | null
  worker_name?: string | null
  /** server_session = 服务端解的身份；client_body = 无工人 session 的显式降级（商家侧） */
  identity_source?: 'server_session' | 'client_body'
  /** 服务端回放标记（issue #4116 §5-1）：true = 本次**没有**新落库（同幂等键重复到达） */
  replayed?: boolean
}

/**
 * 扫码解析结果（切片 ① 只读面 → 切片 ② 接线；设计 §2.3 / §2.6 / §3）。
 *
 * <p>与服务端 `ProductionScanService.resolve` 的响应**逐字同源**（商家端 `GET /api/admin/production/scan`
 * 与工人端 `GET /api/worker/production/scan` 是同一份实现 ⇒ 一个类型够用，不新造第二套形状）。</p>
 */
export interface ScanPositionView {
  order_item_id: string
  position_kind?: string | null
  position_name?: string | null
}

/** 一屏上的「这次报哪一道」（切片 ② 的 A 模式：唯一候选/工人绑定 + 显式选择）。 */
export interface ScanOperationView {
  operation_id: string
  logical_name?: string | null
  position?: string | null
  group_name?: string | null
  unit?: string | null
  /** 应做数量（**不是**剩余：剩余 = qty − 已报，由服务端在缺省时算） */
  qty: number
  /** null = **未定价**（≠ 0 元，issue #4696）：可照常完工，但不产生计件金额 */
  unit_price: number | null
  status?: string | null
  /** only = 只剩唯一一道待做；worker = 按工人绑定自动选中；picked = 工人显式选；piece = 专属件码确定 */
  determined_by?: 'only' | 'worker' | 'picked' | 'piece' | null
  /** true = 本部位已做完，系统换到了**套级**工序（打卷/装袋/发货） */
  rerouted?: boolean
  /** 套级回落时的承载部位（工人知道去哪做） */
  carrier?: ScanPositionView | null
}

/** 一键改的候选（与默认项同一层级） */
export interface ScanAlternativeView {
  operation_id: string
  logical_name?: string | null
  position?: string | null
  qty: number
  unit?: string | null
}

/** 本套工序明细里的一道工序（issue #4967 交付物 2；逐字照 `ProductionScanService#overviewOperationView`）。 */
export interface ScanOverviewOperationView {
  operation_id: string
  /** 逻辑名（读时派生，与一屏上的 `operation.logical_name` **同一份**映射） */
  logical_name?: string | null
  /** 显示用部位（逻辑名带部位时才有值，同 `ScanOperationView.position` 口径） */
  position?: string | null
  /** 应做数量 */
  qty: number
  unit?: string | null
  /** null = **未定价**（≠ 0 元，issue #4696）—— 明细里显式写「未定价」，不折 0 */
  unit_price: number | null
  /** pending 待领 / done 已领 */
  status?: string | null
  /** 已报（已领）数量 */
  done_qty: number
}

/** 本套的一个部位（含该部位的工序明细）。 */
export interface ScanOverviewPositionView {
  order_item_id?: string | null
  position_kind?: string | null
  position_name?: string | null
  operations: ScanOverviewOperationView[]
}

/**
 * 本套工序总览（issue #4967 交付物 2）：**本套 → 部位 → 工序明细**。
 *
 * <p>让工人扫一次就看到「这一套还有哪几道没做」。聚合**只有服务端那一份**
 * （`ProductionScanService#setOverview`，与推断/进度/卡点同源）—— 页面不自己聚合、
 * 也不另拉工序列表再按套重排（第二份口径）。</p>
 */
export interface ScanSetOverviewView {
  set_no?: string | null
  set_index?: number | null
  positions: ScanOverviewPositionView[]
}

export interface ScanResolveResult {
  /** set_position = 新码（件由码给出）；order = 旧码降级（**必须**选一件，V273 / #10643） */
  granularity: 'set_position' | 'order'
  order_id: string
  processing_order_no?: string | null
  set_no?: string | null
  set_index?: number | null
  position?: ScanPositionView | null
  /** 推断出的工序；null = 未确定（无待做 / 本套工序都已被领走）⇒ **服务端拒绝记账** */
  operation: ScanOperationView | null
  alternatives: ScanAlternativeView[]
  set_progress?: ProductionProgress | null
  /** 本套工序明细（issue #4967）；旧码降级形态**没有**这个键（判不出是哪一套 ⇒ 不猜） */
  set_overview?: ScanSetOverviewView | null
  /** null = **未知**（旧码降级判不出是哪一套），不是 false */
  completed?: boolean | null
  completed_at?: string | null
  /**
   * 旧码降级标记（V273 / #10643 起是 `["piece"]`；老后端是 `["set","position"]` —— 都只是标记）；
   * 非空 ⇒ 必须由工人选一件（绝不默认取第 1 件）。
   */
  needs_selection: string[]
  /** 旧码降级的**一件一行**候选清单（V273 / #10643；套号/帘种只随行展示） */
  piece_selections?: import('../utils/reportState').ReportPieceSelection[] | null
  /**
   * 旧码降级的**候选清单**（老后端形状：套 + 部位）；V273 起仅为旧后端兼容保留。
   * `needs_selection` 只是标记 —— 两份不是同一个键
   * （改前 bmini 把标记当候选，真实响应下套号清单渲染不出来，issue #7813 P2b 链内修）。
   */
  selections?: import('../utils/reportState').ReportSelectionSet[] | null
  /** 成品入库块（issue #8287；服务端 `ProductionScanService` 注入）—— 没有 = 本次扫码不涉及成品入库 */
  finished_inbound?: FinishedInboundView | null
  /** 本件返工记录（issue #7973 / #10139；对照组「返工记录（布料）」块） */
  rework_records?: import('../utils/reportState').ReworkRecord[] | null
}

/** POST /scan/complete 的 data：既有报工结果 + 一屏闭环（套号/部位/进度/下一道） */
export interface ScanCompleteResult extends ReportResult {
  set_no?: string | null
  position?: ScanPositionView | null
  rerouted?: boolean
  set_progress?: ProductionProgress | null
  /** 本套工序明细（issue #4967）：与解析面**同一份**（原样透传，不在回执里另算一遍） */
  set_overview?: ScanSetOverviewView | null
  set_completed?: boolean | null
  /** 剩余待报的唯一工序；null = 无唯一候选（多道待选/已完成） */
  next_operation?: ScanOperationView | null
  /** 剩余待报的全部候选（issue #9851：多道时由工人显式选） */
  next_alternatives?: ScanAlternativeView[] | null
  /** 下一屏的批次判据（与终端 H5 `afterComplete` 同源；缺键按不需要处理） */
  next_batch_required?: boolean | null
  next_batch_no?: string | null
  next_batch_candidates?: Array<Record<string, unknown>> | null
  /** 成品入库块（issue #8287）：本套最后一道报工 ⇒ 服务端自动入库并随回执下发；缺 = 本笔不入库 */
  finished_inbound?: FinishedInboundView | null
}

/**
 * 后端业务响应：success=false 时 message 为可展示文案
 * （兼容 {message} 与 {error:{message}} 两种后端错误形态）
 */
/**
 * 旧码的具名选择（issue #7812）：`set_id` + `order_item_id`。
 *
 * 只由**工人报工页**在「旧码（`granularity:'order'`）选完套 + 部位」后传入；
 * 新码路径恒不传 ⇒ 请求体与改前逐字节一致。
 */
export interface ScanSelection {
  /** 展示 / 旧后端兼容；V273 / #10643 起件身份 = orderItemId（新后端允许不带 setId） */
  setId?: string | null
  orderItemId: string
}

export interface ProductionResponse<T> {
  success: boolean
  data?: T
  message?: string
  error?: { code?: string; message?: string }
  /**
   * **传输层**失败标记（issue #4206）：true = 请求没拿到 HTTP 状态码（断网/超时/DNS）。
   * 调用方据此决定是否进离线补传队列 —— 有状态码的失败是服务端**已经答复**
   * （422 数量超上限 / 404 非本部位 / 409 同键在飞），重发不会变好，且服务端在失败路径上
   * 已释放幂等键（`ClientRequestIdService.discard`）⇒ 换个时机重发会**真的再执行一次**。
   */
  offline?: boolean
  /**
   * HTTP 状态码（issue #7812）：失败时透出，调用方据此分辨 **401（会话失效 ⇒ 引导登录）**
   * 与「业务拒绝 / 传输层失败」。既有调用方（离线队列 / 发货页）不读它 ⇒ 行为不变。
   */
  statusCode?: number
}

/**
 * 幂等键（issue #4116 §5-1）：与服务端 `ClientRequestIdService.HEADER` 逐字同名。
 * 同键重复到达时服务端**不再执行**、直接回放首次结果 ⇒ 网络重试不会重复报工。
 */
export const CLIENT_REQUEST_ID_HEADER = 'X-Client-Request-Id'

/**
 * 生成本次报工动作的幂等键（一次**用户动作**一个键；重试沿用原键）。
 * 前缀 `report-` 便于在 `client_request_keys.endpoint` 旁一眼看出调用来源。
 */
export function newReportRequestId(): string {
  const nativeUuid = (globalThis as any)?.crypto?.randomUUID
  const suffix =
    typeof nativeUuid === 'function'
      ? nativeUuid.call((globalThis as any).crypto)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  return `report-${suffix}`
}

/**
 * 报工在飞锁（issue #4116 §5-1）——「同一时刻只允许一笔报工在飞」的**单一事实源**。
 *
 * 为什么需要它（以及为什么它是服务端幂等键**挡不住**的那一半）：工人手快连点两次
 * 「完成报工」会并发进入 `handleReport` 两次，各自生成一个**不同的**幂等键 ⇒ 服务端按
 * `(tenant_id, client_request_id)` 去重时两条都算「首执」⇒ 一次报工被记两遍
 * （`done_qty` 翻倍、计件虚高）。客户端必须在**动作层**只放一笔过去。
 *
 * 为什么抽成独立对象而不是页面里一个 `useState`：`<Button disabled>` 在时序上是**异步**的
 * （要等 React 重渲染），而真实连点在毫秒级；且 disabled 只是**可见面**，一旦它被改动
 * （换组件库 / 加 `loading` 态 / 事件重放）锁就静默消失。抽出来后锁可被单测**直接**证明
 * 「第二笔被拒」，不必依赖「disabled 恰好已生效」这种时序巧合 ——
 * 实测：靠 disabled 兜底时，把页面里的锁拔掉、连点断言**照样绿**（假绿）。
 */
export class ReportInFlightLock {
  private inFlight = false

  /** 尝试开始一笔报工：true = 允许（并置为在飞）；false = 已有一笔在飞，本次必须丢弃 */
  tryAcquire(): boolean {
    if (this.inFlight) return false
    this.inFlight = true
    return true
  }

  /** 结束（成功/失败/抛错都必须调，否则锁永久占死、工人再也报不了工） */
  release(): void {
    this.inFlight = false
  }

  isInFlight(): boolean {
    return this.inFlight
  }
}

/** 报工在飞锁实例（页面级单例：报工页同时只服务一个加工单） */
export const reportInFlightLock = new ReportInFlightLock()

/**
 * 扫码解析 + 工序推断（**只读**，切片 ① 的实现；切片 ② 在工人端接线）。
 *
 * <p>🔴 新码优先：命中 {@code processing_set_part_tokens} ⇒ 返回（套，部位）+ 系统推断的下一道
 * 待做工序（部位由**码**给出，工人不选）；未命中只**回落**既有四形态（旧码 ⇒
 * {@code granularity="order"} + {@code needs_selection}，**绝不默认取第 1 套**）。</p>
 *
 * <p>工人路径：工人身份随 `X-Worker-Session-Id` 走（`/api/admin/**` 工人到不了）。</p>
 *
 * @param operationId 可选 = 工人「一键改」显式指定（必须属于本次扫码的部位/套，否则 422）
 */
export async function scanResolve(
  token: string,
  operationId?: string,
  selection?: ScanSelection | null,
): Promise<ProductionResponse<ScanResolveResult>> {
  try {
    const query = [
      operationId ? `&operation_id=${encodeURIComponent(operationId)}` : '',
      // V273 / #10643：件 = 商品行 —— 有 orderItemId 就带；setId 仅展示/旧后端兼容（可缺）
      selection?.orderItemId
        ? `${selection.setId ? `&set_id=${encodeURIComponent(selection.setId)}` : ''}&order_item_id=${encodeURIComponent(selection.orderItemId)}`
        : '',
    ].join('')
    const res = await get<ProductionResponse<ScanResolveResult>>(
      `/api/worker/production/scan?token=${encodeURIComponent(token)}${query}`,
      { baseURL: API_BASE_URL, headers: workerSessionHeaders() },
    )
    return toResponse(res, '无法识别该二维码，请手动输入单号')
  } catch (error: any) {
    return {
      success: false,
      message: error?.data?.error?.message || error?.data?.message || error?.message || '无法识别该二维码，请手动输入单号',
      offline: !error?.statusCode,
      // 🔴 401 必须可分辨（工人报工页据此引导登录，而不是当成「识别失败」）
      statusCode: error?.statusCode,
    }
  }
}

/**
 * 扫码**开工 / 领活**（切片 ② / 设计 §4 / §5）。
 *
 * <p>「做完扫一次 = 完工」：请求只带码 + 工序（系统推断或一键改），**不带数量**
 * —— 数量缺省由服务端取「剩余应做」（零额外交互）。</p>
 *
 * <p>🔴 <b>issue #6598（2026-10-09 用户裁定）改口径</b>：本函数<b>不再是报工的唯一写入口</b>
 * —— 用户逐字「<b>允许工人自由报工</b>」，开放范围 = <b>整张加工单内任选任意工序（不扫码也能自由报）</b>。
 * 有码的部位走本函数（<b>扫码保留为快捷定位</b>），无码的部位走
 * {@link reportOperationFree}。两条路都收口在服务端的<b>同一份</b>记账实现
 * （{@code ProductionService.applyReport}）上，差别只有「工序怎么定」。</p>
 *
 * <p>⚠️ <b>改口径前的旧纪律（issue #5647 G10，已由 #6598 取代，此处留痕）</b>：当时 bmini 的报工写面
 * **只有这一条路** —— 因为并存的 `.../orders/:orderId/operations/:operationId/report` 被认为
 * 「没有码、不校验部位归属、非事务、也不落 `done_at`」。**该判断与今日代码不符**：那条路走的是
 * 同一份 `applyReport`（`done_at` / CAS / 完工判定一处不差），归属校验走
 * `ProductionService#requireActiveOperation`（同租户 + 未软删 + 属于本加工单）。`#6598` 据此把它
 * 恢复为**无码部位的写入口**；「没有码就不提供写入口」这条判据**已作废**
 * （旧提示「本部位暂无任务码，无法报工」同批删除）。</p>
 *
 * <p>🔴 <b>不放宽的部分</b>：工序仍必须<b>显式确定</b>（issue #4694 硬约束）—— 缺 `operation_id`
 * 服务端 422，绝不猜「下一道」；身份仍只来自工人 session（body 里传 `worker_id` 无效）。
 * 本函数对 token 的<b>归属</b>校验（跨部位 ⇒ 422 `OPERATION_NOT_IN_SCAN_TARGET`）也保持不变。</p>
 *
 * <p>服务端一次事务做四件事：防呆 → 工序确定性校验（**未确定 ⇒ 拒绝记账**）→ 写报工明细（数量 ×
 * 快照单价 + 价态）→ CAS 推进 `done_qty`/`status` + `done_at`（A 模式完工时刻）→ 必完全绿则加工单完工。
 * 身份由服务端从工人 session 解（body 里传 `worker_id` 无效）。</p>
 *
 * <p>幂等：每次调用生成一个幂等键随请求头发出（重试复用同一个键 ⇒ 服务端不重复计件）；
 * **连点**由调用方的 {@link reportInFlightLock} 拦。</p>
 *
 * @param requestId 本次动作的幂等键（issue #4206）：**调用方生成并在重发时复用同一个键**。
 *   不传则内部生成 —— 离线补传队列必须传（复用入队时的键，否则服务端记两遍）。
 * @param payload   可选：数量三键（`qty` / `qualified_qty` / `work_type`）。不传 ⇒ 服务端取
 *   「剩余应做」——A 模式一屏【开工】走的就是这条（工人在屏上只确认，不心算数量）。
 *   传 ⇒ 逐道报工那条 UI 的工人确认数量。**只加不改**：服务端 `scan/complete` 早已接受这三键。
 */
export async function completeByScan(
  token: string,
  operationId: string,
  requestId?: string,
  payload?: ScanCompletePayload,
  selection?: ScanSelection | null,
): Promise<ProductionResponse<ScanCompleteResult>> {
  const body: Record<string, unknown> = { token, operation_id: operationId }
  if (payload) {
    body.qty = payload.qty
    body.qualified_qty = payload.qualified_qty
    body.work_type = payload.work_type
    // 裁剪批次（issue #7647）：只在工人 / 派工确认到批次时带；其余工序一个字节都不多
    if (typeof payload.batch_no === 'string' && payload.batch_no.trim() !== '') {
      body.batch_no = payload.batch_no.trim()
    }
  }
  // 旧码收口（#7812，与 H5 `api.mjs::completeByScan` 同口径）；V273 / #10643：件 = 商品行
  // （order_item_id 必须有；set_id 仅展示/旧后端兼容）
  if (selection?.orderItemId) {
    if (selection.setId) body.set_id = selection.setId
    body.order_item_id = selection.orderItemId
  }
  try {
    const res = await post<ProductionResponse<ScanCompleteResult>>(
      '/api/worker/production/scan/complete',
      body,
      {
        baseURL: API_BASE_URL,
        headers: {
          [CLIENT_REQUEST_ID_HEADER]: requestId || newReportRequestId(),
          ...workerSessionHeaders(),
        },
      },
    )
    return toResponse(res, '报工失败，请重试')
  } catch (error: any) {
    return {
      success: false,
      message: error?.data?.error?.message || error?.data?.message || error?.message || '报工失败，请重试',
      // 无 HTTP 状态码 = 传输层失败（断网/超时）；有状态码 = 服务端已答复（业务拒绝）
      offline: !error?.statusCode,
      // 🔴 401 可分辨（工人报工页据此引导登录；离线队列不看这个字段，不受影响）
      statusCode: error?.statusCode,
    }
  }
}

/**
 * 工人**无码自由报工**（issue #6598：工人显式选定的工序，不扫码）。
 *
 * <p>🔴 <b>2026-10-09 用户裁定（逐字）</b>：「当前工人报工只能按固定顺序报工，这个设计是不对的，
 * <b>允许工人自由报工</b>」；开放范围当场选定 = <b>整张加工单内任选任意工序（不扫码也能自由报）</b>。</p>
 *
 * <p>与服务端既有工人端点
 * {@code POST /api/worker/production/orders/:orderId/operations/:operationId/report}
 * 对接（issue #4733 早已存在、且已满足本单全部口径）—— 本函数<b>不新造第二份记账实现</b>：</p>
 * <ul>
 *   <li><b>工序必须显式确定</b>（issue #4694 硬约束，<b>不放宽</b>）：{@code operationId} 由工人
 *       在界面上选（走 URL 路径），服务端缺它直接 422 —— <b>绝不</b>让服务端或客户端猜「下一道」；</li>
 *   <li>服务端仍校验「该工序属于本加工单 + 未软删 + 同租户」（跨单 / 跨租户 / 已软删 ⇒ 拒绝，零写入）；</li>
 *   <li>🔴 身份<b>不在请求体里</b>（issue #4733）：{@code X-Worker-Session-Id} 由
 *       {@link workerSessionHeaders} 带，计件归属由服务端从 session 解；</li>
 *   <li>记账走<b>同一份</b> {@code ProductionService.applyReport}（与 {@link completeByScan} 同款：
 *       CAS 推进 + {@code done_at} + 完工判定）⇒ 两条路的 {@code done_at} / 完工读数逐值一致
 *       （判据 = {@code ProductionWorkerFreeReportTest.freePathAndScanPathProduceIdenticalAccounting}）。</li>
 * </ul>
 *
 * <p>放宽的<b>只是</b>「本次报工必须落在本次扫码的码内」这一条 —— 不是「允许客户端猜工序」，
 * 也不是「没有工人身份也能报」。</p>
 *
 * @param orderId   本加工单（读面 {@code OrderOperations.order_id}，服务端下发的唯一真值）
 * @param requestId 本次动作的幂等键（**调用方生成并在重发时复用同一个键**）——
 *                  离线补传必须复用，否则同一次报工被服务端当成两次首执（重复计件）
 * @param payload   数量三键（{@code qty} / {@code qualified_qty} / {@code work_type}）
 */
export async function reportOperationFree(
  orderId: string,
  operationId: string,
  requestId?: string,
  payload?: ReportPayload,
): Promise<ProductionResponse<ReportResult>> {
  // 🔴 工序必须显式确定（客户端侧同样 fail-closed）：不带 id 就发 = 让服务端猜「下一道」
  if (!operationId) {
    return { success: false, message: '报工必须指定工序，请重新选择后再报' }
  }
  const body: Record<string, unknown> = {}
  if (payload) {
    body.qty = payload.qty
    body.qualified_qty = payload.qualified_qty
    body.work_type = payload.work_type
  }
  try {
    // 🔴 端点写成**两段字符串拼接**（不是模板串）：本仓有一族 TS 静态判据用 Python 的词法
    // 分析器剥注释（`tests/unit_ci_workflows/_source_parsing.py` 的 `code_without_comments`），
    // 它会把模板串里的 `${…}` 读成「未闭合括号」⇒ 整文件解析失配、判据判红（实测
    // `test_operation_display_name_guard.py` 的 C8 两条）。端点值一字不差，只换中性写法。
    const res = await post<ProductionResponse<ReportResult>>(
      '/api/worker/production/orders/' + encodeURIComponent(orderId)
        + '/operations/' + encodeURIComponent(operationId) + '/report',
      body,
      {
        baseURL: API_BASE_URL,
        headers: {
          [CLIENT_REQUEST_ID_HEADER]: requestId || newReportRequestId(),
          ...workerSessionHeaders(),
        },
      },
    )
    return toResponse(res, '报工失败，请重试')
  } catch (error: any) {
    return {
      success: false,
      message: error?.data?.error?.message || error?.data?.message || error?.message || '报工失败，请重试',
      // 无 HTTP 状态码 = 传输层失败（断网/超时）⇒ 可入队补传；有状态码 = 服务端已答复（业务拒绝）
      offline: !error?.statusCode,
    }
  }
}

/** 归一化后端业务响应（HTTP 200 但 success=false 的失败文案要能透出到页面） */
function toResponse<T>(res: ProductionResponse<T> | undefined, fallback: string): ProductionResponse<T> {
  const message = res?.message || res?.error?.message || fallback
  return {
    success: !!res?.success && !!res?.data,
    data: res?.data,
    message,
  }
}

/**
 * 拉取加工单工序列表 + 进度（**工人路径**，扫码/手输单号后调用）。
 *
 * <p>与 {@link getOrderOperations}（商家路径）读的是**同一份服务端读面**
 * （`ProductionService.getOperations`）⇒ 响应形状逐字同源，不新造第二套。</p>
 */
export async function getWorkerOrderOperations(
  orderId: string,
): Promise<ProductionResponse<OrderOperations>> {
  try {
    const res = await get<ProductionResponse<OrderOperations>>(
      `/api/worker/production/orders/${encodeURIComponent(orderId)}/operations`,
      { baseURL: API_BASE_URL, headers: workerSessionHeaders() },
    )
    return toResponse(res, '未找到该加工单，请确认单号')
  } catch (error: any) {
    return {
      success: false,
      message: error?.data?.message || error?.message || '加载工序失败，请重试',
      offline: !error?.statusCode,
    }
  }
}

/**
 * 拉取加工单工序列表 + 进度（**商家路径**；管理后台/既有调用方使用）
 */
export async function getOrderOperations(
  orderId: string,
): Promise<ProductionResponse<OrderOperations>> {
  try {
    const res = await get<ProductionResponse<OrderOperations>>(
      `/api/admin/production/orders/${encodeURIComponent(orderId)}/operations`,
      { baseURL: API_BASE_URL },
    )
    return toResponse(res, '未找到该加工单，请确认单号')
  } catch (error: any) {
    return {
      success: false,
      message: error?.data?.message || error?.message || '加载工序失败，请重试',
      offline: !error?.statusCode,
    }
  }
}

/**
 * 加工单**抬头**（issue #6567）：`GET /api/admin/processing-orders/{id}`（id 可为 UUID / 加工单号 / 订单号）。
 *
 * <p>为什么单独要这一趟：工序读面（{@link getOrderOperations}）只给 `order_id`，不给加工单号 /
 * 订单号 / 客户 / 交期 —— 而「加工单详情」页页头要的正是这几个**给人看的**字段
 * （把 UUID 印在页头 = 让商家去读内部标识）。</p>
 *
 * <p>两种「不是加载失败」的返回：`data === null` = 这笔订单**还没有加工单**（服务端口径，issue #3887）；
 * `forbidden` = 无 `production:view` ⇒ 页面必须显式说权限，**不许**把它渲染成「没有数据」。</p>
 */
export interface ProcessingOrderBrief {
  id: string
  orderId: string
  orderNo?: string | null
  processingOrderNo?: string | null
  customerName?: string | null
  expectedDeliveryDate?: string | null
}

export interface ProcessingOrderBriefResult {
  success: boolean
  data?: ProcessingOrderBrief | null
  message?: string
  /** 403（无 `production:view`）—— 与「加载失败」是两件事，页面分别有文案 */
  forbidden: boolean
}

export async function getProcessingOrderBrief(orderId: string): Promise<ProcessingOrderBriefResult> {
  try {
    const res = await get<ProductionResponse<ProcessingOrderBrief | null>>(
      `/api/admin/processing-orders/${encodeURIComponent(orderId)}`,
      { baseURL: API_BASE_URL },
    )
    if (!res?.success) {
      return { success: false, forbidden: false, message: res?.message || '加载加工单失败，请重试' }
    }
    // 服务端在「订单还没有加工单」时返回 `success + data:null`（issue #3887）—— 那不是失败
    return { success: true, forbidden: false, data: res.data ?? null }
  } catch (error: any) {
    return {
      success: false,
      forbidden: error?.statusCode === 403,
      message: error?.data?.message || error?.message || '加载加工单失败，请重试',
    }
  }
}

/**
 * 🔴 **本文件里「只服务小程序报工页」的那一族导出已随该页下架**（2026-10-14，issue #6868 实现包 D1）。
 *
 * **历史沿革（不删）**：这里曾有四个只服务那一页的导出面 ——
 * `getOrderPiecework`（计件汇总读面）、`shipOrder`（商家发货端点）、
 * `shipWorkerOrder` + `workerShipItems`（工人发货端点，issue #6472 的「按身份选端点」）、
 * 以及它们共用的 `PieceworkSummary` / `ShipResult` / `WorkerShipItem` 三个类型。
 * 它们**唯一**的调用页是 `src/pages/production/index/index.tsx`（工人扫码报工页）——
 * 该页按用户裁定（「**没有用处的页面就直接删了**」）整页删除 ⇒ 这些导出失去全部消费点。
 *
 * **为什么必须一并删**（不是顺手削覆盖面）：留存它们会让
 * `frontend/bmini-app/tests/worker-action-endpoint-ledger.test.ts` 的两条判据同时无法满足 ——
 * ① 判据 1「未登记即红」（`productionService` 仍被**身份感知页面**
 * `src/pages/worker/shipment/index.tsx` import ⇒ 现扫仍命中这些 admin 端点函数）；
 * ② 判据 2「条目必须活着」（登记了却没有任何页面调用 ⇒ 条目已死）。台账**只许缩短**、
 * 不许新增豁免 ⇒ 唯一的诚实出路是把失去消费点的导出删掉。
 *
 * **发货面并未消失**：工人拍照发货 = `src/pages/worker/shipment/index.tsx`
 * （走 `/api/worker/shipment/**`，判据 = BM-050 / `tests/worker-shipment-page.test.tsx`），
 * 纯逻辑与 H5 面 = `frontend/bmini-app/report-h5/src/shipment.mjs`。
 * 计件读面的现役消费方在电脑端（`frontend/admin-web`）与后端，不靠本文件这一支。
 */

/** 占工移交候选工人（V279，issue #10813）。 */
export interface HandoverCandidate {
  worker_id: string
  worker_no?: string | null
  worker_name?: string | null
}

/** 可接手的同工序权限工人（V279，issue #10813）。 */
export async function handoverCandidates(
  operationId: string,
): Promise<ProductionResponse<HandoverCandidate[]>> {
  try {
    const res = await get<ProductionResponse<HandoverCandidate[]>>(
      `/api/worker/production/handover-candidates?operation_id=${encodeURIComponent(operationId)}`,
      { baseURL: API_BASE_URL, headers: workerSessionHeaders() },
    )
    return toResponse(res, '读取可接手工人失败，请重试')
  } catch (error: any) {
    return {
      success: false,
      message: error?.data?.error?.message || error?.data?.message || error?.message || '读取可接手工人失败，请重试',
      offline: !error?.statusCode,
      statusCode: error?.statusCode,
    }
  }
}

/** 占工移交（V279，issue #10813）：把整道工序的占工流水交给同工序权限的工人。 */
export async function transferClaim(
  orderId: string,
  operationId: string,
  toWorkerId: string,
  reason?: string,
): Promise<ProductionResponse<Record<string, unknown>>> {
  try {
    const res = await post<ProductionResponse<Record<string, unknown>>>(
      '/api/worker/production/handover',
      { order_id: orderId, operation_id: operationId, to_worker_id: toWorkerId, reason: reason ?? '' },
      { baseURL: API_BASE_URL, headers: workerSessionHeaders() },
    )
    return toResponse(res, '移交失败，请重试')
  } catch (error: any) {
    return {
      success: false,
      message: error?.data?.error?.message || error?.data?.message || error?.message || '移交失败，请重试',
      offline: !error?.statusCode,
      statusCode: error?.statusCode,
    }
  }
}

export default { getOrderOperations, getWorkerOrderOperations, scanResolve, completeByScan, reportOperationFree, handoverCandidates, transferClaim }
