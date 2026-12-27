// case_ids: BM-054
/**
 * 工人**我的计件**页（issue #7934；issue #10162 起为计件明细）—— 工人菜单页的行卡：
 * `pages/worker/piecework/index`。
 *
 * ## 这一页回答什么
 *
 * 「今天 / 本月 / 上月，我报了哪些订单、哪些工序、多少米、多少套、多少工资」。
 * 数据源 = `GET /api/worker/piecework?range=today|this_month|last_month`
 * （实现 = `ProductionService.workerPieceworkLedger`）—— 与 H5
 * `/b/report/piecework.html` **同一个端点、同一份服务端聚合**。
 *
 * ## 六条纪律（口径 = docs/design/worker-home-menu.md §6.3）
 *
 * 1. 🔴 **单一真值**：金额**只**取服务端 `amount_total`、数量**只**取服务端 `qty_by_unit`，
 *    本页**不求和**（把 `records[].amount` 或 `lines[].amount` 加起来 = 第二份口径）。
 * 2. 🔴 **作用域只认会话**：请求只带期间（`readWorkerPiecework(range)`），页面**没有**任何入参能
 *    指定「看谁的计件」；`worker_id` 只由服务端从 `X-Worker-Session-Id` 解出。
 * 3. **期间**：今天 / 本月 / 上月；日期边界全部由服务端按业务时区算，端侧不推算。
 * 4. 🔴 **未定价**：`unpriced` 原样显式列出（未计入合计），**绝不**印 ¥0.00。
 * 5. **只读**：没有任何写动作（不确认 / 不锁定 / 不结算）。
 * 6. **口径风险同源**：已取消 / 返工 / 改价的扣减口径与商家端计件报表**同一份**聚合。
 *
 * ## 五种状态互斥、各有稳定 testID
 *
 * 读取中 / 读不到（可重试）/ 未登录（去登录）/ 读到了（空态或读数）—— 「读不到」与「没干活」
 * 是两个事实；读失败**不冒充**空态、不冒充 ¥0.00。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { Button, Text, View } from '@tarojs/components'
import {
  readWorkerPiecework,
  type PieceworkRange,
  type WorkerPieceworkLedger,
} from '../../../services/workerPieceworkService'
import { WORKER_LOGIN_ROUTE } from '../../../utils/inbound/gaps'
import { businessClockText } from '../../../utils/businessTime'
import { reportReturnUrl } from '../../../utils/reportEntry'
import { clearWorkerSession, hasWorkerSession } from '../../../utils/workerSession'
import { useFontScale } from '../../../hooks/useFontScale'
import { fontScaleClass } from '../../../utils/fontScale'
import { useWorkerReadyOnShow } from '../../../utils/useWorkerReadyOnShow'

const useDidShowSafe = typeof useDidShow === 'function' ? useDidShow : (_cb: () => void) => {}
import './index.scss'
import { WorkerBackLink } from '../../../components/WorkerBackLink'
import { WorkerScanBar } from '../../../components/WorkerScanBar'
import PrivacyPopup from '../../../components/privacy/PrivacyPopup'

/** 页面标题（与商家后台「计件工资」同一件事，工人这里叫「我的计件」）。 */
export const PIECEWORK_TITLE = '我的计件'

/** 缺值占位符（与同族工人页同口径：**不是** 0、不是「未知」）。 */
export const MISSING = '—'

/** 空月文案（读到了、这一期间确实没有计件 ⇒ 如实说，**不印 ¥0.00 充当读数**）。 */
export const EMPTY_HINT = '本月还没有计件：报工之后这里会出现每一笔明细'

/** 读不到时的兜底文案（技术原文留在请求层，屏上只出现人话）。 */
export const READ_FAILED_HINT = '读取失败，请重试'

/** 401：未登录 / 会话失效 ⇒ 引导去工人登录（不清商家态、不跳商家登录页）。 */
export const LOGIN_REQUIRED = '请先用工号 + PIN 登录工人身份，再查看计件（商家账号不能走这条路径）。'

/** 期间档位（按钮文案与请求值同源；日期边界只在服务端算）。 */
export const PIECEWORK_RANGES: ReadonlyArray<{ key: PieceworkRange; label: string }> = [
  { key: 'today', label: '今天' },
  { key: 'this_month', label: '本月' },
  { key: 'last_month', label: '上月' },
]

/** 空态文案按期间说人话。 */
export function emptyHint(range?: string): string {
  if (range === 'today') return '今天还没有计件：报工之后这里会出现每一笔明细'
  if (range === 'last_month') return '上月没有计件'
  return EMPTY_HINT
}

/** 未定价那一条的显式说明（**绝不** ¥0.00）：几道 / 未计入合计。 */
export function unpricedNotice(count: number): string {
  return `${count} 道未定价（未计入合计）`
}

/**
 * 金额渲染：两位小数 + 千分位；`null` / 非数 ⇒ `—`（**绝不**回落成 ¥0.00）。
 *
 * 只做格式化 —— 数字本身从服务端来，本函数**不做**任何求和 / 取整口径。
 */
export function formatYuan(value: unknown): string {
  if (value === null || value === undefined || value === '') return MISSING
  const num = Number(value)
  if (!Number.isFinite(num)) return MISSING
  const sign = num < 0 ? '-' : ''
  const [int, frac] = Math.abs(num).toFixed(2).split('.')
  return `${sign}¥${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`
}

/** 数量渲染：缺值 / 坏值 ⇒ `—`（**不印 0**）。 */
export function formatQty(value: unknown): string {
  if (value === null || value === undefined || value === '') return MISSING
  const num = Number(value)
  return Number.isFinite(num) ? String(num) : MISSING
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

/** ISO 时间 → 业务时区 `HH:mm`（`…Z` 换算到 Asia/Shanghai；统一走 businessTime，issue #10439）。 */
function formatTime(value: unknown): string {
  return businessClockText(value)
}

/** 工序显示名：逻辑名 · 部位（服务端读时派生）；缺逻辑名 ⇒ 用快照名原文。 */
function operationName(row: {
  logical_name?: string | null
  operation?: string | null
  position?: string | null
}): string {
  const logical = text(row?.logical_name) || text(row?.operation)
  const position = text(row?.position)
  if (logical === '' && position === '') return '未命名工序'
  return position === '' ? logical : `${logical} · ${position}`
}

/** 一行的展示模型（兼容旧后端：没有 records 时退回按工序聚合行）。 */
export interface PieceworkLineModel {
  key: string
  name: string
  qtyText: string
  amountText: string
}

/** 未定价工序的展示模型。 */
export interface PieceworkUnpricedModel {
  key: string
  name: string
  qtyText: string
}

/** 一条报工明细的展示模型。 */
export interface PieceworkRecordModel {
  key: string
  date: string
  timeText: string
  orderNo: string
  customerName: string
  processName: string
  qtyText: string
  unit: string
  amountText: string
  /** 跳到报工详情用的码：优先加工单号，缺则订单号。 */
  detailCode: string
}

/** 按天分组（只分组、不汇总 —— 汇总数字只认服务端）。 */
export interface PieceworkDayModel {
  key: string
  label: string
  records: PieceworkRecordModel[]
}

/** 整页的展示模型（**唯一**读取点；渲染不另算）。 */
export interface PieceworkModel {
  workerName: string
  period: string
  range: string
  rangeText: string
  totalText: string
  qtyText: string
  records: PieceworkRecordModel[]
  days: PieceworkDayModel[]
  lines: PieceworkLineModel[]
  /** 有定价行 ⇒ 才出「合计」块（全是未定价时**不**出，避免印成 ¥0.00） */
  hasPriced: boolean
  unpricedCount: number
  unpricedNoticeText: string
  unpricedRows: PieceworkUnpricedModel[]
  hasUnpriced: boolean
  /** 这一期间一条活都没有（既无定价行、也无未定价行） */
  isEmpty: boolean
}

function qtySummary(data: WorkerPieceworkLedger): string {
  const units = Array.isArray(data.qty_by_unit) ? data.qty_by_unit : []
  if (units.length > 0) {
    const parts = units.map((row) => {
      const qty = formatQty(row?.qty)
      const unit = text(row?.unit)
      return unit ? `${qty} ${unit}` : qty
    })
    return `共 ${parts.join('、')}`
  }
  if (data.qty_total !== null && data.qty_total !== undefined) {
    return `共 ${formatQty(data.qty_total)} 件`
  }
  return ''
}

/**
 * 读数 → 展示模型（**唯一**读取点）。
 *
 * 🔴 形状不对（不是对象 / 连 `amount_total` 都没有）⇒ 返回 `null`，由页面按「读不到」呈现。
 * 涉钱面上「静默当 0」会让人以为自己白干了 —— 宁可说「没读到」。
 */
export function pieceworkModel(data: WorkerPieceworkLedger | null | undefined): PieceworkModel | null {
  if (!data || typeof data !== 'object') return null
  if (data.amount_total === undefined || data.amount_total === null) return null

  const lines = (Array.isArray(data.lines) ? data.lines : []).map((line, index) => ({
    key: `line-${index}`,
    name: operationName(line ?? {}),
    qtyText: formatQty(line?.qty),
    amountText: formatYuan(line?.amount),
  }))
  const records = (Array.isArray(data.records) ? data.records : []).map((record, index) => ({
    key: text(record?.id) || `record-${index}`,
    date: text(record?.date),
    timeText: formatTime(record?.created_at),
    orderNo: text(record?.order_no),
    customerName: text(record?.customer_name),
    processName: operationName(record ?? {}),
    qtyText: formatQty(record?.qty),
    unit: text(record?.unit),
    amountText: formatYuan(record?.amount),
    detailCode: text(record?.processing_order_no) || text(record?.order_no),
  }))
  const days: PieceworkDayModel[] = []
  records.forEach((record) => {
    const key = record.date || 'unknown'
    const last = days[days.length - 1]
    if (last && last.key === key) {
      last.records.push(record)
    } else {
      days.push({ key, label: record.date || '日期未知', records: [record] })
    }
  })

  const operations = Array.isArray(data.unpriced?.operations) ? data.unpriced!.operations : []
  const unpricedRows = operations.map((op, index) => ({
    key: `unpriced-${index}`,
    name: operationName(op ?? {}),
    qtyText: formatQty(op?.qty),
  }))
  const hasPriced = records.length > 0 || lines.length > 0
  const hasUnpriced = unpricedRows.length > 0 || Number(data.unpriced?.qty ?? 0) > 0
  const period = typeof data.period === 'string' ? data.period : ''
  const start = text(data.start_date)
  const end = text(data.end_date)
  const rangeText = start ? (end !== '' && end !== start ? `${start} ~ ${end}` : start) : period

  return {
    workerName: typeof data.worker_name === 'string' ? data.worker_name : '',
    period,
    range: typeof data.range === 'string' ? data.range : '',
    rangeText,
    totalText: formatYuan(data.amount_total),
    qtyText: qtySummary(data),
    records,
    days,
    lines,
    hasPriced,
    unpricedCount: unpricedRows.length,
    unpricedNoticeText: unpricedNotice(unpricedRows.length),
    unpricedRows,
    hasUnpriced,
    isEmpty: !hasPriced && !hasUnpriced,
  }
}

/** 页面的四种状态（互斥）。 */
export type PieceworkPhase = 'loading' | 'error' | 'unauthorized' | 'ready'

export default function WorkerPieceworkPage() {
  const fontScale = useFontScale()
  useWorkerReadyOnShow()
  const workerReady = hasWorkerSession()
  /** 当前请求的期间（`''` = 服务端按本月）；切换期间只改它，请求由它带出 */
  const [range, setRange] = useState<PieceworkRange | ''>('')
  const [phase, setPhase] = useState<PieceworkPhase>(workerReady ? 'loading' : 'unauthorized')
  const [model, setModel] = useState<PieceworkModel | null>(null)
  const [message, setMessage] = useState('')
  /** 请求去重 + 乱序丢弃（issue #10605 M24） */
  const loadingRef = useRef(false)
  const seqRef = useRef(0)

  const load = useCallback(async (silent = false) => {
    if (!workerReady) {
      setPhase('unauthorized')
      return
    }
    // 静默重读撞上在飞请求 ⇒ 不重复发（首屏 effect + useDidShow 只发一次）
    if (silent && loadingRef.current) return
    const seq = ++seqRef.current
    loadingRef.current = true
    // 重入保留旧列表、不闪「正在读取计件…」；切换期间 / 显式刷新才走 loading
    if (!silent) setPhase('loading')
    setMessage('')
    try {
      const res = await readWorkerPiecework(range || undefined)
      if (seq !== seqRef.current) return
      if (res.success) {
        const next = pieceworkModel(res.data)
        if (next) {
          setModel(next)
          setPhase('ready')
          return
        }
        // 读数形状不对 = 读不到（**不**把它当成 0 元 / 空月）
        setMessage(READ_FAILED_HINT)
        setPhase('error')
        return
      }
      // 🔴 401 = 未登录 / 会话失效 ⇒ 只清本机工人身份并引导登录
      if (res.statusCode === 401) {
        clearWorkerSession()
        setPhase('unauthorized')
        return
      }
      setMessage(res.message || READ_FAILED_HINT)
      setPhase('error')
    } finally {
      if (seq === seqRef.current) loadingRef.current = false
    }
  }, [range, workerReady])

  useEffect(() => {
    void load()
  }, [load])

  // 从其它页面发货 / 报工 / 报返工后返回本页时重读（weapp 页面栈不重挂）。
  useDidShowSafe(useCallback(() => {
    if (workerReady) void load(true)
  }, [workerReady, load]))

  const goWorkerLogin = useCallback(() => {
    Taro.navigateTo({ url: WORKER_LOGIN_ROUTE })
  }, [])

  const activeRange = range || (model?.range === 'month' ? '' : model?.range) || 'this_month'

  return (
    <View className={`worker-piecework ${fontScaleClass(fontScale)}`}>
      <View className='worker-piecework__header'>
        <WorkerBackLink />
        <View className='worker-piecework__heading'>
          <Text className='worker-piecework__title'>{PIECEWORK_TITLE}</Text>
          {phase === 'ready' && model && model.workerName !== '' ? (
            <Text className='worker-piecework__worker' data-testid='worker-piecework-worker'>
              当前工人：{model.workerName}
            </Text>
          ) : null}
          {phase === 'ready' && model && (model.rangeText || model.period) !== '' ? (
            <Text className='worker-piecework__period' data-testid='worker-piecework-period'>
              {model.rangeText || model.period}
            </Text>
          ) : null}
        </View>
        <Button
          className='worker-piecework__refresh'
          data-testid='worker-piecework-refresh'
          onClick={() => {
            void load()
          }}
        >
          刷新
        </Button>
      </View>

      {phase !== 'unauthorized' ? (
        <View className='worker-piecework__ranges' data-testid='worker-piecework-ranges'>
          {PIECEWORK_RANGES.map((item) => (
            <Button
              key={item.key}
              className={
                activeRange === item.key
                  ? 'worker-piecework__range is-on'
                  : 'worker-piecework__range'
              }
              data-testid={`worker-piecework-range-${item.key}`}
              onClick={() => setRange(item.key)}
            >
              {item.label}
            </Button>
          ))}
        </View>
      ) : null}

      {phase === 'loading' ? (
        <View className='worker-piecework__notice' data-testid='worker-piecework-loading'>
          <Text className='worker-piecework__notice-text'>正在读取计件…</Text>
        </View>
      ) : null}

      {phase === 'unauthorized' ? (
        <View className='worker-piecework__gate' data-testid='worker-piecework-login-required'>
          <Text className='worker-piecework__gate-text'>{LOGIN_REQUIRED}</Text>
          <Button
            className='worker-piecework__login'
            data-testid='worker-piecework-login'
            onClick={goWorkerLogin}
          >
            去登录工人身份
          </Button>
        </View>
      ) : null}

      {phase === 'error' ? (
        <View className='worker-piecework__notice' data-testid='worker-piecework-error'>
          <Text className='worker-piecework__notice-text'>{message || READ_FAILED_HINT}</Text>
          <Button
            className='worker-piecework__retry'
            data-testid='worker-piecework-retry'
            onClick={() => {
              void load()
            }}
          >
            重试
          </Button>
        </View>
      ) : null}

      {phase === 'ready' && model ? (
        <View className='worker-piecework__body'>
          {/* 合计：**只**印服务端给的 amount_total / qty_by_unit（本页不求和不补算） */}
          {model.hasPriced ? (
            <View className='worker-piecework__summary' data-testid='worker-piecework-summary'>
              <Text className='worker-piecework__total' data-testid='worker-piecework-total'>
                合计 {model.totalText}
              </Text>
              {model.qtyText !== '' ? (
                <Text className='worker-piecework__qty' data-testid='worker-piecework-qty'>
                  {model.qtyText}
                </Text>
              ) : null}
            </View>
          ) : null}

          {model.isEmpty ? (
            <View className='worker-piecework__notice' data-testid='worker-piecework-empty'>
              <Text className='worker-piecework__notice-text'>{emptyHint(model.range)}</Text>
            </View>
          ) : null}

          {model.records.length > 0 ? (
            <View className='worker-piecework__days' data-testid='worker-piecework-records'>
              {model.days.map((day, dayIndex) => (
                <View className='worker-piecework__day' key={day.key}>
                  <Text className='worker-piecework__day-title'>{day.label}</Text>
                  {day.records.map((record, recordIndex) => (
                    <View
                      className='worker-piecework__record'
                      key={record.key}
                      data-testid={`worker-piecework-record-${dayIndex}-${recordIndex}`}
                    >
                      <View className='worker-piecework__record-head'>
                        <Text className='worker-piecework__record-order'>
                          订单号 {record.orderNo || MISSING}
                        </Text>
                        {record.customerName !== '' ? (
                          <Text className='worker-piecework__record-customer'>
                            客户 {record.customerName}
                          </Text>
                        ) : null}
                      </View>
                      <View className='worker-piecework__record-main'>
                        <Text className='worker-piecework__record-process'>{record.processName}</Text>
                        <Text className='worker-piecework__record-qty'>
                          {record.qtyText}
                          {record.unit !== '' ? ` ${record.unit}` : ''}
                        </Text>
                        <Text className='worker-piecework__record-amount'>{record.amountText}</Text>
                      </View>
                      {record.timeText !== '' ? (
                        <Text className='worker-piecework__record-time'>
                          {day.label} {record.timeText}
                        </Text>
                      ) : null}
                      {record.detailCode !== '' ? (
                        <Button
                          className='worker-piecework__record-detail'
                          data-testid={`worker-piecework-detail-${dayIndex}-${recordIndex}`}
                          onClick={() =>
                            Taro.navigateTo({ url: reportReturnUrl(record.detailCode) })
                          }
                        >
                          查看报工详情
                        </Button>
                      ) : null}
                    </View>
                  ))}
                </View>
              ))}
            </View>
          ) : model.lines.length > 0 ? (
            // 兼容旧后端（没有 records）：保留按工序聚合行，不假装「没有明细」
            <View className='worker-piecework__list' data-testid='worker-piecework-lines'>
              {model.lines.map((line, index) => (
                <View
                  className='worker-piecework__row'
                  key={line.key}
                  data-testid={`worker-piecework-line-${index}`}
                >
                  <Text className='worker-piecework__row-name'>{line.name}</Text>
                  <Text className='worker-piecework__row-qty'>{line.qtyText}</Text>
                  <Text className='worker-piecework__row-amount'>{line.amountText}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {/* 🔴 未定价：显式可见（几道 / 未计入合计）+ 逐条工序名；**绝不** ¥0.00 */}
          {model.hasUnpriced ? (
            <View className='worker-piecework__unpriced' data-testid='worker-piecework-unpriced'>
              <Text className='worker-piecework__unpriced-title' data-testid='worker-piecework-unpriced-count'>
                {model.unpricedNoticeText}
              </Text>
              <Text className='worker-piecework__unpriced-detail'>
                这几道活还没定价，所以没有算进上面的合计 —— 请联系管理员定价。
              </Text>
              {model.unpricedRows.map((row) => (
                <Text className='worker-piecework__unpriced-row' key={row.key}>
                  {row.name} · {row.qtyText}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
      {/* 全局悬浮「扫一扫」（issue #10063） */}
      <WorkerScanBar />
      {/* 本页扫码会触发隐私接口（摄像头）⇒ 弹窗必须挂在本页 */}
      <PrivacyPopup />
    </View>
  )
}
