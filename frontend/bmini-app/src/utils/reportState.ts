// case_ids: BM-014, BM-015, BM-025
/**
 * 扫码报工的**状态机 + 判据**（issue #7812 P2a）—— 纯函数，零 DOM、零 Taro，
 * `node`/`jest` 里可直接钉住。
 *
 * ## 为什么状态机单独一层
 *
 * 这一页动的是**车间每天用的报工面**，而报一笔 = 一笔计件工资。H5 `/w/` 的那四条硬约束
 * （`frontend/bmini-app/report-h5/src/render.mjs` 文件头）是在事故里长出来的，本次迁移**逐条搬过来**，
 * 并且**判据与页面分开**：判据在纯函数里（可被单测钉死），页面只负责渲染与装配。
 *
 * | # | 硬约束 | 本文件里的落点 |
 * |---|---|---|
 * | ① | 旧码（`granularity:"order"`）⇒ 进 select 态，**绝不默认取第 1 套** | {@link applyScan}（`needs_selection` 非空 ⇒ `mode='select'`，`selection` 恒清空） |
 * | ② | 工序未确定（`operation == null`）⇒ **不得出现报工按钮** | {@link canReport} |
 * | ③ | 未登录 ⇒ **不得出现报工按钮** | {@link canReport}（`state.worker` 为假即 false） |
 * | ④ | 回执 ⇒ 只认服务端给的「下一道 / 本套已完成」，**前端不猜** | {@link receiptLine} + {@link applyReceipt} |
 *
 * ## 不搬的东西（照实登记）
 *
 * 机台/裁高、质检区块属于 `/w/` 的其它面（P2b/P2c），本页**不渲染**；
 * 报工三态（正常/返工/报废）与裁剪批次（`batch_required`）**保留**——它们直接影响记账口径，
 * 少一个就会把返工记成正常、或让裁剪工序提交被服务端 422 拒。
 * **成品入库卡 + 入库标签打印**已随 issue #8287 搬到本页（数据 = 服务端随回执下发的
 * `finished_inbound`，端侧不拼字段；打印走 50×70 行式标签通道）。
 */

/** 缺值占位符（与纸面 / 其它工人面同口径：**不是** 0、不是空串）。 */
import { codeFromScanText } from './scanInput'
import { businessDateTimeText } from './businessTime'
import type { FinishedInboundView } from './labels/finishedInbound'

export const MISSING = '—'

/** 报工三态（与后端 `ProductionService.WORK_TYPES`、H5 `render.mjs` 的 `WORK_TYPES` 逐字同名）。 */
export const WORK_TYPES = ['normal', 'rework', 'scrap'] as const
export type WorkType = (typeof WORK_TYPES)[number]

/** 三态的中文（上屏只用这一份，别处不另写）。 */
export const WORK_TYPE_LABELS: Record<WorkType, string> = {
  normal: '正常',
  rework: '返工',
  scrap: '报废',
}

/** 默认 = 正常（与 H5 同口径：`normal` 时请求体里**没有** `work_type` 键）。 */
export const DEFAULT_WORK_TYPE: WorkType = 'normal'

/** 页面模式（互斥）。`unauthorized` = 本机没有工人身份。 */
export type ReportMode = 'unauthorized' | 'scan' | 'select' | 'main'

/** 工序（服务端下发的候选/当前工序）。字段名与后端逐字同名。 */
export interface ReportOperation {
  operation_id: string
  /**
   * 这道工序由谁确定（issue #7749）：`worker` = 工人档案绑定唯一确定，
   * 是「扫码即自动报工」（issue #7845）的准入条件之一。
   */
  determined_by?: string | null
  logical_name?: string | null
  /** 快照/变体名（`global_name` 缺失时的兜底显示名） */
  operation?: string | null
  qty?: number | string | null
  unit?: string | null
  unit_price?: number | string | null
  done_qty?: number | string | null
}

/** 部位（本屏所在的那一樘窗的某个部位）。 */
export interface ReportPosition {
  order_item_id?: string | null
  position_name?: string | null
  position_kind?: string | null
}

/** 旧码降级清单里的一套（含它下面的部位）。 */
export interface ReportSelectionSet {
  set_id: string
  set_no?: number | string | null
  positions?: Array<{
    order_item_id: string
    position_name?: string | null
    position_kind?: string | null
  }> | null
}

/**
 * 旧码候选「一件」（V273 / issue #10643）：件 = 商品行（`order_item_id`）+ 件类型；
 * 套号 / 帘种只随行展示（不再是件定位键）。
 */
export interface ReportPieceSelection {
  order_item_id: string
  set_id?: string | null
  set_no?: number | string | null
  set_index?: number | null
  position_kind?: string | null
  position_name?: string | null
  piece_kind?: string | null
  option_name?: string | null
}

/**
 * 精裁清单一行（`set_overview.cut_plan[]`，issue #5693；字段名与后端
 * `ProcessingSetReadService#cutPlan` 逐字同名）。
 *
 * 🔴 米数 / 片数**全部来自服务端**（`CuttingPlanCalculator` 的同一份分解）——端侧不算法、
 * 不做单位换算；`panel_*` 任一为 `null` ⇒ 屏上 `—`（**不显示 0 / 1**）。
 */
export interface CutPlanRow {
  order_item_id?: string | null
  position_kind?: string | null
  position_name?: string | null
  component?: string | null
  panel_length_m?: number | string | null
  panel_count?: number | string | null
  fabric_meters?: number | string | null
  /** 派工指定批次（`null` = 未指派 ⇒ 这一格不渲染） */
  batch_no?: string | null
  batch_meters?: number | string | null
  missing_reason?: string | null
}

/**
 * 本套工序总览里的**一道工序**（`set_overview.positions[].operations[]`，issue #10022 起
 * 报工页把它**全量**摆出来；字段名与后端 `ProductionScanService#overviewOperationView` 逐字同名）。
 */
export interface ScanOverviewOperation {
  operation_id: string
  logical_name?: string | null
  /** 快照名（`logical_name` 缺失时的兜底显示名） */
  operation?: string | null
  qty?: number | string | null
  unit?: string | null
  /** `null` = 未定价（≠ 0 元；本页只读展示，不参与记账） */
  unit_price?: number | string | null
  /** `pending` 待报 / `done` 已报 */
  status?: string | null
  done_qty?: number | string | null
  /** 报工人（issue #10070；normal 报工去重、首次报工时间序；空 ⇒ 不渲染报工人行） */
  workers?: string[] | null
  /** 报工时间（issue #10247；最近一次 normal 报工的 ISO-8601 时间；无报工 ⇒ null / 缺键，不渲染） */
  reported_at?: string | null
}

/** 本套工序总览里的**一个部位**（`set_overview.positions[]`）。 */
export interface ScanOverviewPosition {
  order_item_id?: string | null
  position_kind?: string | null
  position_name?: string | null
  operations?: ScanOverviewOperation[] | null
}

/** 裁剪候选批次（`ProductionService#cuttingBatchView` 的 `batch_candidates[]`）。 */
export interface ReportBatchCandidate {
  batch_no?: string | null
  remaining_meters?: number | null
  enough?: boolean | null
}

/** 扫码解析的一屏（`GET /api/worker/production/scan` 的 `data`；只声明本页用到的键）。 */
export interface ReportView {
  granularity?: string | null
  /** 订单信息（issue #10162）：报工详情页此前只剩工序列表 —— 服务端随扫码/选择响应下发 */
  order_no?: string | null
  customer_name?: string | null
  processing_order_no?: string | null
  /** 交付日期与剩余状态（#10465；服务端按业务日算，页面只渲染） */
  delivery_date?: string | null
  delivery_days_left?: number | null
  delivery_state?: string | null
  set_no?: number | string | null
  position?: ReportPosition | null
  operation?: ReportOperation | null
  alternatives?: ReportOperation[] | null
  /**
   * 旧码降级标记（V273 / #10643 起是 `["piece"]`；老后端是 `["set","position"]`——都只作标记，
   * 不是候选对象）。非空 ⇒ 必须由工人选一件（绝不默认取第 1 件）。
   */
  needs_selection?: string[] | null
  /**
   * 旧码降级的**一件一行**候选清单（V273 / #10643；套号/帘种只随行展示）。老后端没有这个键时
   * 由 {@link legacyPieces} 从 `selections` 扁平化并去重（不造第二份口径）。
   */
  piece_selections?: ReportPieceSelection[] | null
  /**
   * 旧码降级的**候选清单**（老后端形状：套 + 部位）。V273 起只为旧后端兼容保留。
   * `needs_selection` 只是标记，两件事不是同一个键。
   */
  selections?: ReportSelectionSet[] | null
  /**
   * 本套工序明细（服务端下发；旧码降级形态没有这个键）。
   * `positions` = 报工页「本套工序」**全量**展示（issue #10022）；`cut_plan` = 精裁清单。
   */
  set_overview?: {
    set_no?: number | string | null
    positions?: ScanOverviewPosition[] | null
    cut_plan?: CutPlanRow[] | null
  } | null
  set_progress?: { done?: number | null; total?: number | null } | null
  completed?: boolean | null
  /**
   * 工人档案绑定的**逻辑工序集合**（V235 / issue #9822；真相源）。
   * 顺序 = 管理员勾选顺序；空数组 / 缺键 = 不设工序（扫码后自己选）。
   */
  worker_operations?: string[] | null
  /** 兼容期单值字段：**仅在恰好 1 道时**由服务端下发（旧客户端 / 旧缓存读它）。 */
  worker_operation?: string | null
  /** 绑定工人的状态：`done` 已做完 / `absent` 本件没有 / `select` 多道都有活（由工人屏上选）。 */
  worker_operation_state?: string | null
  /** 裁剪工序必须给批次（服务端 422 硬闸） */
  batch_required?: boolean | null
  batch_no?: string | null
  /** 裁剪工序的候选批次（服务端下发，带余量；issue #10219） */
  batch_candidates?: ReportBatchCandidate[] | null
  /** 报工回执带回来的剩余待报候选 /「本套是否已完成」（issue #9851：不再按顺序推下一道） */
  next_operation?: ReportOperation | null
  next_alternatives?: ReportOperation[] | null
  set_completed?: boolean | null
  /** 成品入库块（issue #8287；服务端注入，端侧只渲染） */
  finished_inbound?: FinishedInboundView | null
  /** 本件返工记录（issue #7973 / #10139；服务端 `rework_records`，键缺失 ⇒ 不渲染区块） */
  rework_records?: ReworkRecord[] | null
  /** 订单被修改过（issue #10418）：旧码已自动映射到新活跃加工单，页面给出提示 */
  order_modified?: boolean | null
  order_modified_notice?: string | null
}

/**
 * 一件成品帘的返工记录（服务端 `ProductionReworkService#pieceRecords` 的字段；缺值不编造）。
 * 字段名与 H5 `render.mjs` 的 `reworkRecordView` 消费的是同一份响应。
 */
export interface ReworkRecord {
  rework_no?: string | null
  operation_name?: string | null
  logical_name?: string | null
  qty?: number | string | null
  reason?: string | null
  /** draft 待处理 / in_progress 处理中 / done 已完成 / cancelled 已取消 */
  status?: string | null
  worker_name?: string | null
  created_at?: string | null
  position_name?: string | null
}

/** 返工单状态的人话（与 H5 `REWORK_STATUS_LABELS` 逐字同名）。 */
export const REWORK_STATUS_LABELS: Record<string, string> = {
  draft: '待处理',
  in_progress: '处理中',
  done: '已完成',
  cancelled: '已取消',
}

/** 本件返工记录（服务端没给这个键 ⇒ 空数组，但页面用 `hasReworkRecords` 区分「没这个键」）。 */
export function reworkRecords(view: ReportView | null | undefined): ReworkRecord[] {
  return Array.isArray(view?.rework_records) ? (view?.rework_records ?? []) : []
}

/** 后端是否下发了 `rework_records` 键（旧后端 / 未接线 ⇒ 不摆空壳，不谎报「没有返工」）。 */
export function hasReworkRecords(view: ReportView | null | undefined): boolean {
  return Array.isArray(view?.rework_records)
}

/** 未完结返工单（draft / in_progress）：处理完之前不能再报返工（件级闭环，issue #7973）。 */
export function openReworkRecord(view: ReportView | null | undefined): ReworkRecord | null {
  return reworkRecords(view).find((row) => row?.status === 'draft' || row?.status === 'in_progress') ?? null
}

/** 这一屏是否定位到具体一件（水洗唛部位码 / 旧码选完套 + 部位）。 */
export function reworkLocated(view: ReportView | null | undefined): boolean {
  const itemId = view?.position?.order_item_id
  return typeof itemId === 'string' && itemId.trim() !== ''
}

/** 报返工入口能不能点：定位到一件 + 本件没有未完结返工单（任一工序工人可报，不看页面键）。 */
export function canReportRework(view: ReportView | null | undefined): boolean {
  return reworkLocated(view) && openReworkRecord(view) === null
}

export interface ReworkRecordRow {
  key: string
  title: string
  time: string
  reason: string | null
  meta: string | null
}

/** 返工记录 → 屏上每行（顺序 = 服务端下发顺序，最新在前；端侧不排序、不聚合）。 */
export function reworkRecordRows(records: ReworkRecord[] | null | undefined): ReworkRecordRow[] {
  return (Array.isArray(records) ? records : []).map((row, index) => {
    const name = (String(row?.logical_name ?? '').trim() || String(row?.operation_name ?? '').trim())
    const rawQty = row?.qty
    const qty = rawQty === null || rawQty === undefined || rawQty === ''
      ? ''
      : (Number.isFinite(Number(rawQty)) ? String(Number(rawQty)) : '')
    const time = businessDateTimeText(row?.created_at)
    const reason = String(row?.reason ?? '').trim()
    const no = String(row?.rework_no ?? '').trim()
    const who = String(row?.worker_name ?? '').trim()
    const status = REWORK_STATUS_LABELS[String(row?.status ?? '')] ?? ''
    const meta = [no ? `返工单 ${no}` : '', who, status].filter((part) => part !== '').join(' · ')
    return {
      key: `${String(row?.created_at ?? '')}-${index}`,
      title: name ? `${name}${qty ? ` ×${qty}` : ''}` : '返工',
      time,
      reason: reason === '' ? null : reason,
      meta: meta === '' ? null : meta,
    }
  })
}

/** 本页状态。 */
/**
 * 报工成功的**强提示**（issue #10022；用户逐字「让工人一眼能知道是否报工成功了」）。
 *
 * <p>每格的数据来源写死：本笔报了什么 = 提交时的那一屏（`submitted`）、谁 / 何时 = 本机与身份、
 * 「下一道 / 本套完成」= **服务端回执**（`next_operation` / `set_completed` / `next_alternatives`）
 * —— 前端不猜下一道。</p>
 */
export interface ReportSuccessInfo {
  /** 本笔是扫码自动报的（不是手点【报工】） */
  auto: boolean
  /** 本笔报的工序名（显示名） */
  operationName: string
  /** 本笔数量（缺值 `—`，不印 0） */
  qtyText: string
  /** 单位（可能为空串） */
  unit: string
  /** 正常 / 返工 / 报废（与请求体同一份闭词表） */
  workTypeLabel: string
  /** 记在谁名下（服务端当前工人；读不到则空串） */
  workerName: string
  /** 本机时刻 `HH:mm`（只做“刚报的”可见性，不参与记账） */
  reportedAt: string
  /** 本套是否已完成（回执） */
  setCompleted: boolean
}

export interface ReportState {
  /** 当前工人（**服务端**来源，蛇形键 = `GET /api/worker/production/current-worker` 的响应；`null` = 未登录 ⇒ 见 {@link canReport} ③） */
  worker: { worker_name?: string | null; worker_no?: string | null } | null
  view: ReportView | null
  /** 旧码的「套 + 部位」半截选择（新码恒空） */
  selection: { setId: string | null; orderItemId: string | null }
  mode: ReportMode
  notice: string | null
  error: string | null
  /** 提交在飞（涉计件正确性：置真期间按钮 disabled，防连点记两笔） */
  submitting: boolean
  workType: WorkType
  /** 工人**已经动过**批次输入框时的原样值；`null` = 用服务端预填 */
  batchNo: string | null
  /** 报工回执（只来自服务端；`null` = 本屏还没报过） */
  receipt: string | null
  /** 报工**提交**失败的原因（只由这一下写入；扫码失败不进这里 ⇒ 两条失败面不互相冒充） */
  submitError: string | null
  /** 最近一次报工成功的强提示（换一屏 / 再扫 ⇒ `null`） */
  lastSuccess: ReportSuccessInfo | null
  /** 成品入库块（service 下发；`null` = 本屏没有入库动作 ⇒ 整卡不渲染） */
  finishedInbound: FinishedInboundView | null
}

/** 初始态（未登录、待扫码）。 */
export function initialState(worker: ReportState['worker'] = null): ReportState {
  return {
    worker,
    view: null,
    selection: { setId: null, orderItemId: null },
    mode: worker ? 'scan' : 'unauthorized',
    notice: null,
    error: null,
    submitting: false,
    workType: DEFAULT_WORK_TYPE,
    batchNo: null,
    receipt: null,
    submitError: null,
    lastSuccess: null,
    finishedInbound: null,
  }
}

/** 登录成功 / 身份读到之后进入待扫码态。 */
export function signedIn(state: ReportState, worker: ReportState['worker']): ReportState {
  return { ...initialState(worker), notice: state.notice }
}

/** 旧码判据（**唯一**一份）：`granularity === 'order'` 或 `needs_selection` 非空。 */
export function isLegacyScan(view: ReportView | null | undefined): boolean {
  if (!view) return false
  if (Array.isArray(view.needs_selection) && view.needs_selection.length > 0) return true
  if (legacyPieces(view).length > 0) return true
  return view.granularity === 'order'
}

/**
 * 扫码解析结果 → 新状态。
 *
 * 🔴 硬约束 ①：旧码 ⇒ `mode='select'` 且 **`selection` 清空**（绝不默认取第 1 套）。
 * 🔴 新一屏 = 新的一笔 ⇒ `submitting` / `receipt` / `batchNo` 一并归零
 * （上一屏的「提交中」把这一屏按钮禁死，是 H5 #6667 第 3 条踩过的形态）。
 */
export function applyScan(state: ReportState, view: ReportView | null): ReportState {
  if (!state.worker) {
    return { ...initialState(null), error: '尚未登录工人身份，请先用工号 + PIN 登录' }
  }
  const legacy = isLegacyScan(view)
  return {
    ...state,
    view,
    selection: { setId: null, orderItemId: null },
    mode: !view ? 'scan' : legacy ? 'select' : 'main',
    notice: legacy ? '这是一张旧码：请选择要报工的一件' : null,
    error: null,
    submitting: false,
    receipt: null,
    submitError: null,
    // 换一屏 = 换一笔：上一笔的成功提示不能留在新码上（否则工人会以为这张也报过了）
    lastSuccess: null,
    batchNo: null,
    finishedInbound: view?.finished_inbound ?? null,
  }
}

/**
 * 旧码的**候选套清单**（老后端形状；V273 / #10643 起界面改读 {@link legacyPieces}）。
 *
 * 🔴 2026-11-05（issue #7813 P2b 链内修）：改前这里读的是 `needs_selection`，而服务端给的是
 * `["set","position"]` 标记串 ⇒ 真实响应下套号清单**一个按钮都渲染不出来**（旧码工人卡死），
 * 而单测夹具用的是对象形态所以一直是绿的（夹具比真响应"好看" = 假绿）。
 * 判据 = `tests/report-state.test.ts` 的「服务端真响应形态」用例。
 */
export function legacySets(view: ReportView | null | undefined): ReportSelectionSet[] {
  return Array.isArray(view?.selections) ? view?.selections ?? [] : []
}

/**
 * 旧码候选「一件」清单（V273 / issue #10643）—— 页面唯一的候选来源。
 * 优先服务端 `piece_selections`（一件一行）；老后端只有 `selections` ⇒ 扁平化并按
 * `order_item_id` 去重（同一件不重复列出）。套号/帘种只随行展示，不再是件身份。
 */
export function legacyPieces(view: ReportView | null | undefined): ReportPieceSelection[] {
  const direct = view?.piece_selections
  if (Array.isArray(direct) && direct.length > 0) {
    return direct.filter((p): p is ReportPieceSelection => Boolean(p?.order_item_id))
  }
  const out: ReportPieceSelection[] = []
  const seen = new Set<string>()
  for (const set of legacySets(view)) {
    for (const position of set.positions ?? []) {
      const id = position?.order_item_id
      if (!id || seen.has(id)) continue
      seen.add(id)
      out.push({
        ...position,
        order_item_id: id,
        set_id: set.set_id ?? null,
        set_no: set.set_no ?? null,
      })
    }
  }
  return out
}

/** 旧码：选中一件（V273 / #10643；套号/帘种从候选行带入只作展示/旧后端兼容）。 */
export function pickPiece(state: ReportState, orderItemId: string): ReportState {
  const piece = legacyPieces(state.view).find((p) => p.order_item_id === orderItemId)
  const name = piece?.position_name ?? piece?.position_kind ?? ''
  const setLabel = piece?.set_no != null && piece.set_no !== '' ? ` · 第 ${piece.set_no} 套` : ''
  return {
    ...state,
    selection: { setId: piece?.set_id ?? null, orderItemId },
    notice: `已选：${name}${setLabel}`.trim(),
  }
}

/**
 * 旧码的完整选择（件 = 商品行；order_item_id 必须有，否则 `null`）。
 * set_id 有则带上（展示/旧后端兼容；新后端允许只带 order_item_id）。
 */
export function legacySelection(
  state: ReportState,
): { setId?: string; orderItemId: string } | null {
  const { setId, orderItemId } = state.selection
  if (!orderItemId) return null
  return setId ? { setId, orderItemId } : { orderItemId }
}

/** 「质检」工序（issue #7186：判定即报工 ⇒ 本页不出报工按钮，服务端同款判据）。 */
export function isQualityOperation(operation: ReportOperation | null | undefined): boolean {
  if (!operation) return false
  const name = `${operation.logical_name ?? ''}${operation.operation ?? ''}`
  return name.includes('质检')
}

/**
 * 🔴 **报工按钮能不能出现**（唯一判据；四条硬约束里的 ①②③）。
 *
 * 依次判：未登录 → 本屏已完成 → 旧码未选完 → 工序未确定 → 质检工序。
 * 任一条为真 ⇒ **不出按钮**（按钮与「提交」动作同生同灭，不做"按钮在但点了报错"）。
 */
export function canReport(state: ReportState, view: ReportView | null = state.view): boolean {
  if (!state.worker) return false // ③ 未登录不能报工
  if (!view || view.completed === true) return false
  if (isLegacyScan(view)) return false // ① 旧码未选定一件（V273 / #10643）
  if (!view.operation?.operation_id) return false // ② 工序未确定不得记账
  if (isQualityOperation(view.operation)) return false
  return true
}

/** 裁剪批次是否必须确认（唯一判据 = 服务端 `batch_required === true`，与 H5 同款）。 */
export function isBatchRequired(view: ReportView | null | undefined): boolean {
  return view?.batch_required === true
}

/** 派工预填批次（缺键 / 非字符串 / 空串 ⇒ `''`）。 */
export function assignedBatchNo(view: ReportView | null | undefined): string {
  const raw = view?.batch_no
  return typeof raw === 'string' ? raw.trim() : ''
}

/**
 * 工人当前生效的批次值（渲染 / 门禁 / 提交共用这一份，与 H5 `currentBatchNo` 同口径）：
 * 动过输入框 ⇒ 用输入值；否则用服务端预填的派工批次。
 */
export function currentBatchNo(
  state: Pick<ReportState, 'batchNo'>,
  view: ReportView | null | undefined,
): string {
  if (!isBatchRequired(view)) return ''
  if (typeof state.batchNo === 'string') return state.batchNo.trim()
  return assignedBatchNo(view)
}

/** 报工批次门禁：要批次却（trim 后）空着 ⇒ 按钮禁用 + 不自动报工。 */
export function batchBlocked(
  state: Pick<ReportState, 'batchNo'>,
  view: ReportView | null | undefined,
): boolean {
  return isBatchRequired(view) && currentBatchNo(state, view) === ''
}

/** 批次门禁提示（与 H5 `BATCH_GATE_HINT` 逐字同源）。 */
export const BATCH_GATE_HINT = '请先填批次号再报工（这次从哪一批裁，就填哪一批）。'

/**
 * **扫码即自动报工**的唯一判据（issue #7845；小程序页对齐终端 H5 的同一份口径，issue #10197）。
 *
 * 能报工 ≠ 能自动报：额外要求
 * ① 工序由服务端唯一确定：工人档案绑定唯一（`determined_by === 'worker'`），或
 *    本次扫的是专属件码、标签本身就确定了这一件（`determined_by === 'piece'`，V260 / #10438）。
 *    未绑定且服务端按顺序推断的那道未必是本次真正做的活，不自动写；
 * ② 裁剪（`batch_required`）必须由工人确认实际裁剪批次后手点【报工】——
 *    即使派工已预填分配批次也不自动写（issue #10219）。
 */
export function autoReportable(state: ReportState, view: ReportView | null = state.view): boolean {
  if (!canReport(state, view)) return false
  const determinedBy = view?.operation?.determined_by
  if (determinedBy !== 'worker' && determinedBy !== 'piece') return false
  // issue #10219：要确认实际裁剪批次的工序（裁剪）一律不自动写 ——
  // 即使派工已预填分配批次，也必须让工人先核对/修改实际批次、再点【报工】确认。
  if (isBatchRequired(view)) return false
  return true
}

/** 工序显示名（`logical_name` 优先，退化到快照名；都缺 ⇒ `—`）。 */
export function operationName(operation: ReportOperation | null | undefined): string {
  const name = (operation?.logical_name ?? '').trim() || (operation?.operation ?? '').trim()
  return name === '' ? MISSING : name
}

/** 数值 → 纸面文本（缺值 `—`，**不印 0**）。 */
export function qtyText(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return MISSING
  const n = Number(value)
  return Number.isFinite(n) ? String(n) : MISSING
}

/** 本套进度（`{done,total}`；缺任一侧 ⇒ `—`，不拿 0 冒充）。 */
export function progressText(view: ReportView | null | undefined): string {
  const done = view?.set_progress?.done
  const total = view?.set_progress?.total
  if (done === null || done === undefined || total === null || total === undefined) return MISSING
  return `${done}/${total} 道工序已报`
}

/** 帘种（部位种类；缺 ⇒ `—`）。 */
export function kindText(view: ReportView | null | undefined): string {
  const kind = (view?.position?.position_kind ?? '').trim()
  return kind === '' ? MISSING : kind
}

/** 本屏标题：`第 N 套 · 部位名`。 */
export function titleText(view: ReportView | null | undefined): string {
  if (!view) return '扫码报工'
  const setNo = view.set_no === null || view.set_no === undefined ? '?' : String(view.set_no)
  const position = (view.position?.position_name ?? '').trim()
  return `第 ${setNo} 套${position ? ` · ${position}` : ''}`
}

function workerOperationNames(view: ReportView | null | undefined): string[] {
  const list = (Array.isArray(view?.worker_operations) ? view.worker_operations : [])
    .map((name) => (typeof name === 'string' ? name.trim() : ''))
    .filter((name) => name !== '')
  if (list.length > 0) return list
  const single = (view?.worker_operation ?? '').trim()
  return single === '' ? [] : [single]
}

/**
 * 报工回执后的「绑定工序状态」——与终端 H5 `workerOperationStateAfterComplete` 同口径：
 * 报的正是自己的工序且回执没有下一道 ⇒ `done`；有下一道时保持中性 `null`（屏上走下一道）。
 */
export function workerOperationStateAfterComplete(
  view: ReportView | null | undefined,
  receipt: { nextOperation?: ReportOperation | null } = {},
): string | null {
  const names = workerOperationNames(view)
  if (names.length === 0) return view?.worker_operation_state ?? null
  if (receipt.nextOperation) return null
  if (view?.worker_operation_state === 'done') return 'done'
  const reported = (view?.operation?.logical_name ?? '').trim()
  return reported !== '' && names.includes(reported)
    ? 'done'
    : view?.worker_operation_state ?? null
}

/**
 * 🔴 硬约束 ④：回执文案**只**来自服务端（`next_operation` / `next_alternatives` / `set_completed`）。
 *
 * 前端**不推**待报工序 —— 猜错的代价是把下一笔计件记到错的工序上（H5 #4792）。
 */
export function receiptLine(
  receipt: {
    nextOperation?: ReportOperation | null
    nextAlternatives?: ReportOperation[] | null
    setCompleted?: boolean | null
    orderCompleted?: boolean | null
  },
  options: { auto?: boolean } = {},
): string {
  const base = options.auto === true ? '已自动报工' : '已报工'
  // 与终端 H5 `doneNoticeBase` 同顺序、同文案：本单完成 > 本套完成 > 待报工序 > 候选 > 仅记上。
  if (receipt?.orderCompleted === true) return `${base} · 本单工序都报完了`
  if (receipt?.setCompleted === true) return `${base} · 本套工序都报完了`
  const next = receipt?.nextOperation
  if (next?.operation_id) return `${base} · 待报工序：${operationName(next)}`
  if (Array.isArray(receipt?.nextAlternatives) && receipt.nextAlternatives.length > 0) {
    return `${base} · 请在屏上选接下来要报的工序`
  }
  return base
}

/** 本机时刻 `HH:mm`（强提示上的「刚报的」可见性；**不参与记账**） */
export function formatClock(ts: number | Date = Date.now()): string {
  const date = ts instanceof Date ? ts : new Date(ts)
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
}

/** 本笔要落进状态机的「刚提交了什么」（页面在调用 `completeByScan` 前就知道的东西） */
export interface SubmittedReport {
  /** 工序显示名（`operationName(operation)`） */
  name: string
  qty?: number | string | null
  unit?: string | null
  workType?: WorkType
  /** 扫码自动报工（回执与强提示据此写「已自动报工」，不让工人以为还要再点一下） */
  auto?: boolean
}

/**
 * 报工回执 → 新状态（**回执驱动**：屏上换成剩余待报候选 / 已完成）。
 *
 * @param view      回执里的 `next_operation` / `next_alternatives` / `set_completed`（不是重新扫码）
 * @param overrides 回执可能不带完整一屏（如 `set_completed`）⇒ 用原 view 打底
 * @param submitted 本笔**刚提交了什么**（issue #10022）：给了才生成强提示（`lastSuccess`）；
 *                  不给 ⇒ 保持 `null`（旧调用点零回归）
 * @param now       本机时刻（判据注入固定值；缺省 `Date.now()`）
 */
export function applyReceipt(
  state: ReportState,
  receipt: {
    nextOperation?: ReportOperation | null
    nextAlternatives?: ReportOperation[] | null
    setCompleted?: boolean | null
    orderCompleted?: boolean | null
    setNo?: number | string | null
    position?: ReportPosition | null
    setProgress?: any
    nextBatchRequired?: boolean | null
    nextBatchNo?: string | null
    nextBatchCandidates?: unknown[] | null
    /** 本笔的成品入库块（`null` / 缺省 ⇒ 保留上一屏的块，不因回执缺键而闪掉） */
    finishedInbound?: FinishedInboundView | null
  },
  message?: string,
  submitted?: SubmittedReport | null,
  now: number | Date = Date.now(),
): ReportState {
  const base: ReportView = { ...(state.view ?? {}) }
  const next = receipt?.nextOperation ?? null
  const alternatives = Array.isArray(receipt?.nextAlternatives) ? receipt.nextAlternatives : []
  const view: ReportView = {
    ...base,
    set_no: receipt?.setNo ?? base.set_no ?? null,
    position: receipt?.position ?? base.position ?? null,
    operation: next,
    alternatives,
    needs_selection: [],
    completed: receipt?.setCompleted === true,
    set_completed: receipt?.setCompleted === true,
    next_operation: next,
    next_alternatives: alternatives,
    set_progress: receipt?.setProgress ?? base.set_progress ?? null,
    worker_operation_state: workerOperationStateAfterComplete(base, { nextOperation: next }),
    batch_required: receipt?.nextBatchRequired === true,
    batch_no: typeof receipt?.nextBatchNo === 'string' ? receipt.nextBatchNo : null,
    batch_candidates: Array.isArray(receipt?.nextBatchCandidates)
      ? (receipt.nextBatchCandidates as ReportBatchCandidate[])
      : [],
  }
  const lastSuccess: ReportSuccessInfo | null = submitted
    ? {
      auto: submitted.auto === true,
      operationName: submitted.name,
      qtyText: qtyText(submitted.qty),
      unit: (submitted.unit ?? '').trim(),
      workTypeLabel: WORK_TYPE_LABELS[submitted.workType ?? DEFAULT_WORK_TYPE] ?? '',
      workerName: (state.worker?.worker_name ?? '').trim(),
      reportedAt: formatClock(now),
      setCompleted: receipt?.setCompleted === true,
    }
    : null
  return {
    ...state,
    view,
    selection: { setId: null, orderItemId: null },
    mode: 'main',
    submitting: false,
    receipt: receiptLine(
      {
        nextOperation: next,
        nextAlternatives: alternatives,
        setCompleted: receipt?.setCompleted,
        orderCompleted: receipt?.orderCompleted,
      },
      { auto: submitted?.auto === true },
    ),
    notice: message ?? null,
    error: null,
    submitError: null,
    lastSuccess: lastSuccess ?? state.lastSuccess,
    workType: DEFAULT_WORK_TYPE,
    batchNo: null,
    finishedInbound: receipt?.finishedInbound ?? state.finishedInbound,
  }
}

/**
 * 报工成功后的**只读刷新**（issue #10022）：把服务端最新的本套工序 / 进度合并进当前屏。
 *
 * 为什么需要：报工回执里的 `set_overview` 是**写入前**解析的那一份
 * （`ProductionScanCompleteService` 原样透传 `scan.get("set_overview")`）—— 若直接拿来上屏，
 * 刚报的那道仍显示「待报工」⇒ 成功卡说报上了、清单说没报，自相矛盾。
 * 页面在成功后**再读一次**（`GET /api/worker/production/scan`，只读、幂等）⇒ 清单与服务端一致。
 *
 * 🔴 只合并 `set_overview` / `set_progress` / `completed`：成功卡与回执的事实源仍是那一次**写回执**
 * （不被读面刷新清掉；读面失败也不把「已经报上了」变成失败）。
 */
export function applyOverviewRefresh(state: ReportState, view: ReportView | null): ReportState {
  if (!view || !state.view) return state
  return {
    ...state,
    view: {
      ...state.view,
      set_overview: view.set_overview ?? state.view.set_overview ?? null,
      set_progress: view.set_progress ?? state.view.set_progress ?? null,
      completed: view.completed ?? state.view.completed ?? null,
    },
  }
}

/**
 * 扫一扫的 `result` → token（**三种形态**都认；认不出就原样当短码/单号）。
 *
 * 🔴 **实现只有一份**（issue #7879）：本函数是 `utils/scanInput.ts` 的 `codeFromScanText` 的**转发**
 * —— h5 落地（`?t=`）、小程序扫一扫、小程序码（`scene`）、扫普通链接二维码（`q`）与页面参数
 * 全部收口到同一个解析器，禁止在这里另写一套。
 *
 * | 形态 | 例子 |
 * |---|---|
 * | 短链 | `https://app.migaozn.com/s/ab12cd34` |
 * | 带 t 参数 | `https://app.migaozn.com/b/?t=<token>`（#7879 前的旧落点 `/w/?t=` 同样认） |
 * | 裸短码 / 单号 | `ab12cd34` / `JG-20260901-001` |
 */
export function tokensFromScanResult(text: string | null | undefined): string {
  return codeFromScanText(text)
}
