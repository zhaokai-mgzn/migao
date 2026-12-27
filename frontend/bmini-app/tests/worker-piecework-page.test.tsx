// case_ids: BM-054
/**
 * 工人**我的计件 / 计件明细**页判据（issue #7934；issue #10162 起含每天明细）。
 * 页面 = `src/pages/worker/piecework/index.tsx`。
 *
 * 口径真值 = docs/design/worker-home-menu.md §6.3（2026-10-12 裁定「金额给工人看」）六条。
 * 本文件把其中会红的判据钉在渲染结果上（每条都能单独变红）：
 *
 * | # | 判据 | 红证（怎么让它单独变红） |
 * |---|---|---|
 * | ① | 🔴 **金额 = 服务端读数**：`合计` 逐值渲染服务端 `amount_total`，**不**把 `records[].amount` 或 `lines[].amount` 加起来 | 端侧自己求和 ⇒ 屏上出现「行的和」而不是 `amount_total` ⇒ 红 |
 * | ② | 🔴 **数量 = 服务端 `qty_by_unit`**：多少米、多少套由服务端给，端侧不按单位重新求 | 端侧自己按单位求和 ⇒ 红 |
 * | ③ | 🔴 **未定价显式列出且不进合计**；一整期间全未定价时只出未定价块、**绝不**印 ¥0.00 | 把未定价当 0 元 / 印 ¥0.00 ⇒ 红 |
 * | ④ | **空态 = 读了、真没有**（≠ 读不到）；按期间说人话 | 把读失败渲染成空态 ⇒ 红 |
 * | ⑤ | **读不到 / 形状不对** ⇒ 「读取失败，请重试」+ 重试，**不**冒充空态或 0 元 | 失败走空态 ⇒ 红 |
 * | ⑥ | 🔴 **作用域只认会话**：请求只带期间（`readWorkerPiecework(range)`），**绝不**带 worker_id / worker_name | 请求带身份参数 ⇒ 红 |
 * | ⑦ | **期间 = 今天 / 本月 / 上月**（服务端算日期边界）；401 ⇒ 引导登录 | 端侧自己算日期 / 401 当普通错误 ⇒ 红 |
 * | ⑧ | **每条明细显示订单号 / 客户 / 工序 / 数量 + 单位 / 金额**，可跳报工详情 | 只保留按工序聚合行（没有订单信息）⇒ 红 |
 * | ⑨ | **只读**：没有任何写动作 | 加「确认 / 保存 / 结算」按钮 ⇒ 红 |
 *
 * 数据源真值：`GET /api/worker/piecework?range=…`（后端 `ProductionService.workerPieceworkLedger`，
 * 与 H5 `/b/report/piecework.html` 同一个端点）⇒ 本页只格式化，不聚合。
 */
import React from 'react'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'

jest.mock('@tarojs/taro', () => {
  const store: Record<string, any> = {}
  return {
    __esModule: true,
    default: {
      navigateTo: jest.fn(),
      redirectTo: jest.fn(),
      getStorageSync: jest.fn((key: string) => (key in store ? store[key] : '')),
      setStorageSync: jest.fn((key: string, value: any) => {
        store[key] = value
      }),
      removeStorageSync: jest.fn((key: string) => {
        delete store[key]
      }),
      __clearStorage: () => {
        Object.keys(store).forEach((key) => delete store[key])
      },
    },
    useDidShow: jest.fn(),
  }
})

jest.mock('../src/services/workerPieceworkService', () => ({
  readWorkerPiecework: jest.fn(),
}))

import Taro, { useDidShow } from '@tarojs/taro'
import WorkerPieceworkPage, {
  EMPTY_HINT,
  LOGIN_REQUIRED,
  MISSING,
  READ_FAILED_HINT,
  emptyHint,
  formatQty,
  formatYuan,
  pieceworkModel,
  unpricedNotice,
} from '../src/pages/worker/piecework/index'
import { readWorkerPiecework } from '../src/services/workerPieceworkService'
import { WORKER_LOGIN_ROUTE } from '../src/utils/inbound/gaps'
import { REPORT_PAGE_ROUTE } from '../src/utils/inbound/gaps'
import {
  clearWorkerSession,
  getWorkerSessionId,
  setWorkerSessionId,
} from '../src/utils/workerSession'

const mockRead = readWorkerPiecework as jest.Mock

/**
 * 服务端读数（**合计 2000 ≠ 两笔合计 1234.5、qty_by_unit 之和 12 ≠ qty_total 30** ——
 * 差值就是判据 ① / ② 的判别力：端侧自己求和 ⇒ 当场红）。
 */
const LEDGER = {
  worker_name: '张三',
  period: '2026-10',
  range: 'this_month',
  start_date: '2026-10-01',
  end_date: '2026-10-31',
  amount_total: 2000,
  qty_total: 30,
  qty_by_unit: [
    { unit: '米', qty: 10 },
    { unit: '套', qty: 2 },
  ],
  records: [
    {
      id: 'rec-1',
      date: '2026-10-09',
      created_at: '2026-10-09T09:30:00+08:00',
      order_no: '1215-02374-3',
      customer_name: '小丽',
      processing_order_no: 'JG-20261009-0001',
      logical_name: '精裁',
      operation: '精裁-布',
      position: '布帘',
      qty: 7.6,
      unit: '米',
      amount: 1000,
    },
    {
      id: 'rec-2',
      date: '2026-10-09',
      created_at: '2026-10-09T10:05:00+08:00',
      order_no: '1215-02374-4',
      customer_name: '王五',
      processing_order_no: 'JG-20261009-0002',
      logical_name: '打包',
      operation: '打包',
      position: '布帘',
      qty: 2,
      unit: '套',
      amount: 234.5,
    },
  ],
  lines: [
    { logical_name: '打褶', position: '布帘', qty: 10, amount: 1000 },
    { logical_name: '侧缝', position: '布帘', qty: 2, amount: 234.5 },
  ],
  unpriced: { qty: 0, operations: [] as any[] },
  prev_period: '2026-09',
  next_period: null,
  can_prev: true,
  can_next: false,
}

function loggedIn() {
  setWorkerSessionId('sess-piecework-1')
}

async function renderReady(data: any = LEDGER, waitTestId = 'worker-piecework-summary') {
  loggedIn()
  mockRead.mockResolvedValue({ success: true, data, message: '' })
  render(<WorkerPieceworkPage />)
  await screen.findByTestId(waitTestId)
  return screen
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(Taro as any).__clearStorage()
  mockRead.mockResolvedValue({ success: true, data: LEDGER, message: '' })
})

describe('工人「我的计件明细」页（issue #10162）', () => {
  it('① 🔴 合计 = 服务端 amount_total；数量 = 服务端 qty_by_unit（端侧不求和）', async () => {
    await renderReady()
    expect(screen.getByText('合计 ¥2,000.00')).toBeTruthy()
    // 两笔之和 = 1234.5、qty_total = 30 —— 端侧自己求和就会印出这些值
    expect(screen.queryByText(/¥1,234\.50/)).toBeNull()
    expect(screen.getByTestId('worker-piecework-qty').textContent).toBe('共 10 米、2 套')
    expect(document.body.textContent ?? '').not.toContain('共 30 件')
  })

  it('⑧ 明细逐笔显示订单号 / 客户 / 工序 / 数量 + 单位 / 金额，并按天分组', async () => {
    await renderReady()
    const first = screen.getByTestId('worker-piecework-record-0-0').textContent ?? ''
    expect(first).toContain('订单号 1215-02374-3')
    expect(first).toContain('客户 小丽')
    expect(first).toContain('精裁 · 布帘')
    expect(first).toContain('7.6 米')
    expect(first).toContain('¥1,000.00')
    const second = screen.getByTestId('worker-piecework-record-0-1').textContent ?? ''
    expect(second).toContain('订单号 1215-02374-4')
    expect(second).toContain('2 套')
    expect(second).toContain('¥234.50')
    expect(screen.getByTestId('worker-piecework-records').textContent).toContain('2026-10-09')
  })

  it('⑧-b 🔴 报工时间按业务时区 Asia/Shanghai 显示（UTC …Z 不直接截串，issue #10439）', async () => {
    await renderReady({
      ...LEDGER,
      records: [{ ...LEDGER.records[0], date: '2026-12-21', created_at: '2026-12-21T05:09:00Z' }],
    })
    const row = screen.getByTestId('worker-piecework-record-0-0').textContent ?? ''
    expect(row).toContain('2026-12-21 13:09')
    expect(row).not.toContain('05:09')
  })

  it('⑧ 点「查看报工详情」⇒ 跳报工详情页（入参 = 加工单号）', async () => {
    await renderReady()
    fireEvent.click(screen.getByTestId('worker-piecework-detail-0-0'))
    expect(Taro.navigateTo).toHaveBeenCalledWith({
      url: `${REPORT_PAGE_ROUTE}?t=JG-20261009-0001`,
    })
  })

  it('⑦ 期间按钮：今天 / 本月 / 上月，请求只带 range（首屏不带参数）', async () => {
    await renderReady()
    expect(mockRead.mock.calls[0]).toEqual([undefined])
    fireEvent.click(screen.getByTestId('worker-piecework-range-today'))
    await waitFor(() => expect(mockRead).toHaveBeenLastCalledWith('today'))
    fireEvent.click(screen.getByTestId('worker-piecework-range-last_month'))
    await waitFor(() => expect(mockRead).toHaveBeenLastCalledWith('last_month'))
    fireEvent.click(screen.getByTestId('worker-piecework-range-this_month'))
    await waitFor(() => expect(mockRead).toHaveBeenLastCalledWith('this_month'))
    for (const call of mockRead.mock.calls) {
      expect(call.length).toBeLessThanOrEqual(1)
    }
  })

  it('③ 🔴 未定价显式列出、且不进合计（合计仍是服务端的值）', async () => {
    await renderReady({
      ...LEDGER,
      amount_total: 200,
      lines: [{ logical_name: '打褶', position: '布帘', qty: 10, amount: 200 }],
      records: [{ ...LEDGER.records[0], amount: 200 }],
      unpriced: { qty: 3, operations: [{ logical_name: '卷边', qty: 3 }] },
    })
    expect(screen.getByTestId('worker-piecework-unpriced-count').textContent).toBe(
      unpricedNotice(1),
    )
    expect(screen.getByTestId('worker-piecework-unpriced').textContent).toContain('卷边 · 3')
    expect(screen.getByText('合计 ¥200.00')).toBeTruthy()
  })

  it('③ 🔴 一整期间都是未定价 ⇒ 只出未定价块，**绝不**印 ¥0.00', async () => {
    await renderReady({
      ...LEDGER,
      amount_total: 0,
      qty_total: 0,
      qty_by_unit: [],
      records: [],
      lines: [],
      unpriced: { qty: 6, operations: [{ logical_name: '卷边', qty: 6 }] },
    }, 'worker-piecework-unpriced')
    const body = document.body.textContent ?? ''
    expect(body).not.toContain('¥0.00')
    expect(screen.queryByTestId('worker-piecework-summary')).toBeNull()
    expect(screen.getByTestId('worker-piecework-unpriced-count').textContent).toBe(unpricedNotice(1))
    // 也不是「这一期间没干活」
    expect(screen.queryByTestId('worker-piecework-empty')).toBeNull()
  })

  it('④ 空态 = 读了、真没有（按期间说人话，不印 0 元）', async () => {
    await renderReady(
      {
        ...LEDGER,
        range: 'today',
        start_date: '2026-10-16',
        end_date: '2026-10-16',
        amount_total: 0,
        qty_total: 0,
        qty_by_unit: [],
        records: [],
        lines: [],
        unpriced: { qty: 0, operations: [] },
      },
      'worker-piecework-empty',
    )
    expect(screen.getByTestId('worker-piecework-empty').textContent).toBe(emptyHint('today'))
    expect(screen.queryByTestId('worker-piecework-summary')).toBeNull()
    expect(document.body.textContent ?? '').not.toContain('¥0.00')
  })

  it('⑤ 🔴 读不到 ⇒ 「读取失败，请重试」+ 重试（不冒充空态 / 不冒充 0 元）', async () => {
    loggedIn()
    mockRead.mockResolvedValueOnce({ success: false, message: '', statusCode: 500 })
    render(<WorkerPieceworkPage />)
    await screen.findByTestId('worker-piecework-error')
    expect(screen.getByTestId('worker-piecework-error').textContent).toContain(READ_FAILED_HINT)
    expect(screen.queryByTestId('worker-piecework-empty')).toBeNull()
    expect(document.body.textContent ?? '').not.toContain('¥0.00')

    mockRead.mockResolvedValueOnce({ success: true, data: LEDGER, message: '' })
    fireEvent.click(screen.getByTestId('worker-piecework-retry'))
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(2))
    await screen.findByTestId('worker-piecework-summary')
  })

  it('⑤ 读数形状不对（成功但没有 amount_total）⇒ 也按「读不到」呈现', async () => {
    loggedIn()
    mockRead.mockResolvedValueOnce({ success: true, data: { period: '2026-10' }, message: '' })
    render(<WorkerPieceworkPage />)
    expect((await screen.findByTestId('worker-piecework-error')).textContent).toContain(READ_FAILED_HINT)
    expect(screen.queryByTestId('worker-piecework-empty')).toBeNull()
  })

  it('⑦ 401 ⇒ 引导登录（清本机工人身份，跳工人登录入口）', async () => {
    loggedIn()
    mockRead.mockResolvedValueOnce({ success: false, message: '未登录', statusCode: 401 })
    render(<WorkerPieceworkPage />)
    expect((await screen.findByTestId('worker-piecework-login-required')).textContent).toContain(
      LOGIN_REQUIRED,
    )
    expect(getWorkerSessionId()).toBeNull()
    fireEvent.click(screen.getByTestId('worker-piecework-login'))
    expect(Taro.navigateTo).toHaveBeenCalledWith({ url: WORKER_LOGIN_ROUTE })
  })

  it('⑨ 只读：屏上只有 刷新 / 今天 / 本月 / 上月 / 查看报工详情 / 扫一扫（没有任何写动作）', async () => {
    await renderReady()
    const buttons = screen.getAllByRole('button').map((node) => (node.textContent ?? '').trim())
    expect(new Set(buttons)).toEqual(new Set(['刷新', '今天', '本月', '上月', '查看报工详情', '扫一扫']))
    expect(document.body.textContent ?? '').not.toMatch(/确认|保存|提交|结算|锁定/)
  })

  it('展示函数：金额 / 数量缺值 ⇒ —（**绝不**回落成 ¥0.00 / 0）', () => {
    expect(formatYuan(1234.5)).toBe('¥1,234.50')
    expect(formatYuan('2000')).toBe('¥2,000.00')
    expect(formatYuan(null)).toBe(MISSING)
    expect(formatYuan(undefined)).toBe(MISSING)
    expect(formatQty(null)).toBe(MISSING)
    expect(formatQty(3)).toBe('3')
    // 形状不对 ⇒ 模型返回 null（页面据此走「读不到」）
    expect(pieceworkModel(null)).toBeNull()
    expect(pieceworkModel({ period: '2026-10' } as any)).toBeNull()
    // 旧后端没有 records ⇒ 仍按 lines 回退（不把「有活」误判成空）
    const legacy = pieceworkModel({
      amount_total: 1.2,
      lines: [{ logical_name: '精裁', qty: 1, amount: 1.2 }],
    } as any)
    expect(legacy?.lines).toHaveLength(1)
    expect(legacy?.hasPriced).toBe(true)
    expect(legacy?.isEmpty).toBe(false)
  })

  it('EMPTY_HINT 仍可用（默认本月文案）', () => {
    expect(EMPTY_HINT).toBe('本月还没有计件：报工之后这里会出现每一笔明细')
  })

  it('M24 首屏只发一次请求（useDidShow 与 mount 并发去重）；返回本页静默重读、不闪 loading', async () => {
    let onShow: (() => void) | null = null
    ;(useDidShow as jest.Mock).mockImplementation((cb: () => void) => { onShow = cb })
    loggedIn()
    let releaseFirst: (value: any) => void = () => {}
    mockRead.mockReturnValue(new Promise((resolve) => { releaseFirst = resolve }))
    render(<WorkerPieceworkPage />)
    await act(async () => {})
    await act(async () => { onShow?.() })
    expect(mockRead).toHaveBeenCalledTimes(1)
    await act(async () => { releaseFirst({ success: true, data: LEDGER, message: '' }) })
    await screen.findByTestId('worker-piecework-summary')

    let releaseSecond: (value: any) => void = () => {}
    mockRead.mockReturnValue(new Promise((resolve) => { releaseSecond = resolve }))
    await act(async () => { onShow?.() })
    expect(screen.queryByTestId('worker-piecework-loading')).toBeNull()
    expect(screen.getByTestId('worker-piecework-summary')).toBeTruthy()
    await act(async () => { releaseSecond({ success: true, data: LEDGER, message: '' }) })
    expect(mockRead).toHaveBeenCalledTimes(2)
  })

  afterAll(() => {
    clearWorkerSession()
  })
})
