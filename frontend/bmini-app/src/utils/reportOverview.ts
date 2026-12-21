/**
 * 报工页「本套工序」的**只读展示口径**（issue #10022）。
 *
 * ## 数据只认服务端
 *
 * 行 = 扫码解析响应 `set_overview.positions[].operations[]` **原样**（后端 `ProductionScanService`
 * 的唯一聚合，与商家端加工单详情同源）。本模块**不**按工人绑定收窄、**不**补算、
 * **不**改入参 —— 页面只是把它摆出来。
 *
 * ## 为什么单独一层
 *
 * 2026-10-28（#7965）曾让服务端把 `set_overview` 按工人绑定工序收窄；2026-12-17 用户改判
 * 「报工页面需要把所有工序都展示出来」⇒ 展示层回到全量，但**能不能报**仍由服务端
 * 的 `operation` / `alternatives` 决定（写路径不变）。本模块只做「形状归一 + 我的报工标记」，
 * 判据在 `tests/report-overview.test.ts`（纯函数，零 DOM）。
 */
import { MISSING, qtyText, type ReportView } from './reportState'
import { positionSpecRows, type PositionSpecRow } from './workerPositionInfo'

/** 一行工序（展示用；字段名与后端 `set_overview` 的工序行同名） */
export interface OverviewOperationRow {
  /** 稳定 key（`operation_id`） */
  key: string
  /** 工序名（`logical_name` 优先，退化到快照名；都缺 ⇒ `—`） */
  name: string
  /** 应做数量（缺值 `—`，**不印 0**） */
  qtyText: string
  /** 单位（可能为空串） */
  unit: string
  /** 已报数量（缺值 `—`） */
  doneQtyText: string
  /** `已报工` / `待报工`（只有两态；服务端 `status === 'done'` 为已报） */
  statusText: string
  /** `status === 'done'` */
  done: boolean
  /** 报工人（服务端 `workers`：normal 报工去重、首次报工时间序；空 ⇒ `''`，整行不渲染） */
  workersText: string
  /** 报工时间（服务端 `reported_at`：最近一次 normal 报工；ISO ⇒ `YYYY-MM-DD HH:mm`；缺值 ⇒ `''`） */
  reportedAtText: string
  /** 是不是工人档案上绑定的那道（由调用方传入服务端给的名字集合） */
  mine: boolean
}

/** 一个部位（含它的全部工序行） */
export interface OverviewPositionGroup {
  key: string
  name: string
  /** 该部位的「本部位生产信息」（issue #10194；旧 H5 报工屏迁移） */
  specs: PositionSpecRow[]
  operations: OverviewOperationRow[]
}

/** 文本化：`null` / 空串 / 纯空白 ⇒ `''`（缺值不编造） */
function text(value: unknown): string {
  return value == null ? '' : String(value).trim()
}

/** 报工时间：`2026-12-20T14:20:00+08:00` ⇒ `2026-12-20 14:20`（缺值 / 太短 ⇒ `''`）。
 *  带时区（`Z` / `±HH:MM`）的时间戳先换算到业务时区 Asia/Shanghai（issue #10345 F-06）；
 *  不带时区的老形态保持「只切不改」。 */
function reportTimeText(value: unknown): string {
  const raw = text(value)
  if (raw.length < 16) return ''
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const ms = Date.parse(raw)
    if (Number.isNaN(ms)) return ''
    return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ')
  }
  return raw.slice(0, 16).replace('T', ' ')
}

/** 工序行（缺 `operation_id` 的脏行 → `null`，整行不出） */
function operationRow(raw: any, mineNames: Set<string>): OverviewOperationRow | null {
  const key = text(raw?.operation_id)
  if (key === '') return null
  const logical = text(raw?.logical_name)
  const name = logical || text(raw?.operation) || MISSING
  const done = raw?.status === 'done'
  const workers = (Array.isArray(raw?.workers) ? raw.workers : [])
    .map((name) => text(name))
    .filter((name) => name !== '')
  return {
    key,
    name,
    qtyText: qtyText(raw?.qty),
    unit: text(raw?.unit),
    doneQtyText: qtyText(raw?.done_qty),
    statusText: done ? '已报工' : '待报工',
    done,
    workersText: workers.join('、'),
    reportedAtText: reportTimeText(raw?.reported_at),
    mine: logical !== '' && mineNames.has(logical),
  }
}

/**
 * `set_overview` ⇒ 本套 → 部位 → 全部工序（只读）。
 *
 * @param view      扫码解析的一屏（`set_overview` 缺失 / 旧码降级 ⇒ 返回空数组，整块不渲染）
 * @param mineNames 工人档案上绑定的工序名（`worker_operations` / 兼容期 `worker_operation`）；
 *                  空集合 = 不标注「我的报工」（不拿当前 `operation` 冒充“我的”）
 */
export function overviewGroups(
  view: ReportView | null | undefined,
  mineNames: Array<string | null | undefined>,
): OverviewPositionGroup[] {
  const positions = view?.set_overview?.positions
  if (!Array.isArray(positions) || positions.length === 0) return []
  const mine = new Set(
    mineNames.map((name) => text(name)).filter((name) => name !== ''),
  )
  const groups: OverviewPositionGroup[] = []
  positions.forEach((position, index) => {
    const rawOperations = Array.isArray(position?.operations) ? position.operations : []
    const operations = rawOperations
      .map((raw) => operationRow(raw, mine))
      .filter((row): row is OverviewOperationRow => row !== null)
    // 空部位整组不出（不摆空壳）；部位名缺 ⇒ `—`（工人看到空行会以为页面坏了）
    if (operations.length === 0) return
    const name = text(position?.position_name) || text(position?.position_kind) || MISSING
    groups.push({
      key: text(position?.order_item_id) || `position-${index}`,
      name,
      specs: positionSpecRows(position),
      operations,
    })
  })
  return groups
}

/** 本套一共几道工序（展示用；空 ⇒ 0，调用方据此决定整块渲染与否） */
export function overviewTotalCount(groups: OverviewPositionGroup[]): number {
  return groups.reduce((sum, group) => sum + group.operations.length, 0)
}
