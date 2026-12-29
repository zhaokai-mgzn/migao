// case_ids: BM-014, BM-015, BM-025, BM-057, BM-060, BM-078, BM-080, BM-081, BM-082, BM-086, BM-087, BM-083, BM-084, BM-085, BM-090, BM-091
/**
 * 工人**扫码报工页**判据（issue #7812 P2a；页面 = `src/pages/worker/report/index.tsx`）。
 *
 * 判据分两层：状态机的四条硬约束在 `tests/report-state.test.ts`（纯函数），本文件判**装配**——
 * 「同一份状态在屏幕上真的表现成那样」。每条都能单独变红：
 *
 * | # | 判据 | 红证 |
 * |---|---|---|
 * | ① | 未登录 ⇒ **没有报工按钮**，**就地**给工人登录表单（issue #8194：不再跳三角色登录页） | 把按钮渲染条件改成恒真 ⇒ 红；还原成「去登录工人身份」跳转 ⇒ 红 |
 * | ② | 工序未确定 ⇒ **没有报工按钮**（并说明为什么） | 同上 ⇒ 红 |
 * | ③ | 旧码 ⇒ 先出**套号清单**，不点就不出部位、也不出报工按钮；点第 2 套 ⇒ 才出部位 | 自动选第 1 套 ⇒ 红 |
 * | ④ | 报工后**只认回执**：显示服务端给的「下一道」，而不是自己猜 | 改成显示「下一道：定型」这类本地常量 ⇒ 红 |
 * | ⑤ | 401 ⇒ 引导登录（不当作"读不到/没工序"） | 把 401 渲染成一屏普通报工 ⇒ 红 |
 * | ⑥ | 提交在飞 ⇒ 按钮 disabled 且**只提交一次**（防连点记两笔计件） | 去掉 submitting 闸 ⇒ 红 |
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

jest.mock('@tarojs/taro', () => {
  const store: Record<string, any> = {}
  return {
    __esModule: true,
    default: {
      showToast: jest.fn(),
      pageScrollTo: jest.fn(),
      navigateTo: jest.fn(),
      scanCode: jest.fn(),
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

jest.mock('../src/services/workerService', () => ({
  fetchCurrentWorker: jest.fn(),
  fetchWorkerPages: jest.fn(),
  // issue #8194：未登录**就地**登录（表单组件负责调它；本文件的用例不提交登录，但导出处必须存在）
  workerLogin: jest.fn(),
}))

// 报工写面 = **单一实现**（`services/productionService.ts`，守卫 production-single-write-entry）
jest.mock('../src/services/productionService', () => ({
  scanResolve: jest.fn(),
  completeByScan: jest.fn(),
  handoverCandidates: jest.fn(),
  transferClaim: jest.fn(),
}))
jest.mock('../src/services/workerProductionBatchService', () => ({
  searchBatchCandidates: jest.fn(),
}))
jest.mock('../src/services/workerReworkService', () => ({
  reportRework: jest.fn(),
}))

// 成品入库标签（issue #8287）：送打印只经 `printRowsLabel`（行式标签通道）；
// 能力探测 / 通道选择用替身钉住「不可用不点」与调用参数。
jest.mock('../src/utils/inbound/terminalTransport', () => ({
  createPrintTransport: jest.fn(),
}))
jest.mock('../src/utils/inbound/labelPrint', () => ({
  printRowsLabel: jest.fn(),
}))
jest.mock('../src/utils/inbound/printCapability', () => ({
  probePrintCapability: jest.fn(() => ({
    ok: true,
    readyHint: '本机可打印：点「打印标签」选好打印机',
    hint: '',
  })),
  printFailureHint: jest.fn((reason: string) => `打印失败：${reason}`),
}))

import Taro from '@tarojs/taro'
import WorkerReportPage from '../src/pages/worker/report/index'
import { fetchCurrentWorker, fetchWorkerPages } from '../src/services/workerService'
import { completeByScan, handoverCandidates, scanResolve, transferClaim } from '../src/services/productionService'
import { searchBatchCandidates } from '../src/services/workerProductionBatchService'
import { reportRework } from '../src/services/workerReworkService'
import { printRowsLabel } from '../src/utils/inbound/labelPrint'
import { createPrintTransport } from '../src/utils/inbound/terminalTransport'
import { probePrintCapability } from '../src/utils/inbound/printCapability'
import { setWorkerSessionId } from '../src/utils/workerSession'
import type { ReportView } from '../src/utils/reportState'

const WORKER = { session_id: 's', worker_id: 'w-1', worker_no: 'G001', worker_name: '张三' }

const MAIN_VIEW: ReportView = {
  granularity: 'set_position',
  order_no: '1215-02374-3',
  customer_name: '小丽',
  processing_order_no: 'JG-20261009-0001',
  set_no: 2,
  position: { order_item_id: 'item-1', position_name: '布帘', position_kind: '布帘' },
  operation: { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米' },
  alternatives: [],
  needs_selection: [],
  set_progress: { done: 1, total: 3 },
}

const NO_OPERATION_VIEW: ReportView = { ...MAIN_VIEW, operation: null, completed: true }

/**
 * 旧码一屏 —— **服务端降级响应的真形态**（`needs_selection` 是 `['set','position']` 标记串，
 * 候选清单在 `selections`；见 `ProductionScanService#degradedView`）。
 * 夹具写错形态 = 线上旧码工人看不到套号按钮而单测全绿（issue #7813 P2b 链内修）。
 */
const LEGACY_VIEW: ReportView = {
  granularity: 'order',
  operation: null,
  needs_selection: ['piece'],
  piece_selections: [
    { order_item_id: 'item-1', set_id: 'set-1', set_no: 1, position_name: '布帘', position_kind: '布帘' },
    { order_item_id: 'item-3', set_id: 'set-2', set_no: 2, position_name: '纱帘', position_kind: '纱帘' },
  ],
  selections: [
    {
      set_id: 'set-1',
      set_no: 1,
      positions: [{ order_item_id: 'item-1', position_name: '布帘', position_kind: '布帘' }],
    },
    {
      set_id: 'set-2',
      set_no: 2,
      positions: [{ order_item_id: 'item-3', position_name: '纱帘', position_kind: '纱帘' }],
    },
  ],
}

const mockFetchWorker = fetchCurrentWorker as jest.Mock
const mockFetchPages = fetchWorkerPages as jest.Mock
const mockResolve = scanResolve as jest.Mock
const mockComplete = completeByScan as jest.Mock
const mockHandoverCandidates = handoverCandidates as jest.Mock
const mockTransferClaim = transferClaim as jest.Mock
const mockSearchBatch = searchBatchCandidates as jest.Mock
const mockReportRework = reportRework as jest.Mock
const mockPrintRows = printRowsLabel as jest.Mock
const mockCreateTransport = createPrintTransport as jest.Mock
const mockProbe = probePrintCapability as jest.Mock

/** 服务端随扫码 / 报工回执下发的成品入库块（`FinishedGoodsService#inboundView` 的形状）。 */
const FINISHED_INBOUND = {
  already: false,
  bin_code: 'A-01',
  inbound_no: 'RK-20261031-001',
  label: {
    rows: [
      { label: '品名', value: '遮光布' },
      { label: '色号', value: '米白' },
      { label: '数量', value: '3 米' },
    ],
  },
  quality: { result: 'rework', reason: '跳线' },
}

/**
 * 本套工序的**全量**展示面（issue #10022）：两个部位、三道工序，其中「车被」是工人绑定的那道。
 * 🔴 2026-10-28 的 #7965 曾让服务端只下发绑定那道；2026-12-17 用户改判 ⇒ 页面必须把「定型 / 精裁」
 * （别人那道）也显示出来，同时仍只给「我的报工」打标。
 */
const OVERVIEW_VIEW: ReportView = {
  ...MAIN_VIEW,
  worker_operations: ['车被'],
  set_overview: {
    set_no: 2,
    positions: [
      {
        order_item_id: 'item-1',
        position_name: '布帘',
        operations: [
          { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'done', done_qty: 11, workers: ['张三'], reported_at: '2026-12-20T14:20:00+08:00' },
          { operation_id: 'op-2', logical_name: '定型', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
        ],
      },
      {
        order_item_id: 'item-2',
        position_name: '纱帘',
        operations: [
          { operation_id: 'op-3', logical_name: '精裁', qty: 2, unit: '片', status: 'pending', done_qty: 0 },
        ],
      },
    ],
  },
}

/** 报工成功后的**读面刷新**（服务端状态；「车被」已报 11 ⇒ 已报工）。 */
const FRESH_OVERVIEW: ReportView = {
  ...OVERVIEW_VIEW,
  set_overview: {
    set_no: 2,
    positions: [
      {
        order_item_id: 'item-1',
        position_name: '布帘',
        operations: [
          { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'done', done_qty: 11 },
          { operation_id: 'op-2', logical_name: '定型', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
        ],
      },
      {
        order_item_id: 'item-2',
        position_name: '纱帘',
        operations: [
          { operation_id: 'op-3', logical_name: '精裁', qty: 2, unit: '片', status: 'pending', done_qty: 0 },
        ],
      },
    ],
  },
}

/** 报工前的同一屏（三道都还「待报工」—— 用于钉「成功后刷新会把刚报那道翻成已报工」）。 */
const PENDING_OVERVIEW: ReportView = {
  ...OVERVIEW_VIEW,
  set_overview: {
    set_no: 2,
    positions: [
      {
        order_item_id: 'item-1',
        position_name: '布帘',
        operations: [
          { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
          { operation_id: 'op-2', logical_name: '定型', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
        ],
      },
      {
        order_item_id: 'item-2',
        position_name: '纱帘',
        operations: [
          { operation_id: 'op-3', logical_name: '精裁', qty: 2, unit: '片', status: 'pending', done_qty: 0 },
        ],
      },
    ],
  },
}

async function bootLoggedIn() {
  setWorkerSessionId(WORKER.session_id)
  mockFetchWorker.mockResolvedValue({ success: true, data: WORKER })
  render(<WorkerReportPage />)
  await screen.findByText(/当前工人/)
}

/** 手输码 → 解析（不依赖小程序扫码弹窗，测试里也能跑）。 */
async function scanByManual(code: string) {
  fireEvent.change(screen.getByTestId('worker-report-manual'), { target: { value: code } })
  fireEvent.click(screen.getByTestId('worker-report-manual-submit'))
  await waitFor(() => expect(mockResolve).toHaveBeenCalled())
}

describe('扫码报工页（issue #7812）', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    delete (window as any).migaoTerminal
    ;(Taro as any).__clearStorage()
    mockFetchPages.mockResolvedValue({ pages: ['report'], unread: false, unauthorized: false })
    mockSearchBatch.mockResolvedValue({ success: true, data: { batch_candidates: [] } })
    mockReportRework.mockResolvedValue({
      success: true,
      data: { rework_no: 'FG-0001', status: 'draft' },
    })
    mockCreateTransport.mockResolvedValue({
      id: 'fake-rows',
      label: '测试打印机',
      print: jest.fn(),
    })
    mockPrintRows.mockResolvedValue({ ok: true, transportId: 'fake-rows', transportLabel: '测试打印机' })
    mockProbe.mockReturnValue({
      ok: true,
      readyHint: '本机可打印：点「打印标签」选好打印机',
      hint: '',
    })
  })

  afterEach(() => {
    delete (window as any).migaoTerminal
  })

  it('⓪ 终端内不渲染手输码入口（报工页由终端扫一扫替代手输）', async () => {
    ;(window as any).migaoTerminal = {
      post: jest.fn(),
      capabilities: { 'scan.camera': true, 'scan.page': true },
    }
    await bootLoggedIn()
    expect(screen.queryByTestId('worker-report-manual')).toBeNull()
    expect(screen.queryByTestId('worker-report-scan')).toBeNull()
  })

  it('① 未登录 ⇒ 没有报工按钮；**就地**给工人登录表单（不跳三角色登录页、无页头）', async () => {
    ;(Taro as any).__clearStorage()
    render(<WorkerReportPage />)
    expect(await screen.findByTestId('worker-report-login-required')).toBeTruthy()
    expect(screen.queryByTestId('worker-report-submit')).toBeNull()
    // issue #8194：就地表单（与 `/w/` 同一份），**没有**「去登录工人身份」跳转按钮
    expect(screen.getByTestId('worker-login-form')).toBeTruthy()
    expect(screen.queryByText('去登录工人身份')).toBeNull()
    expect(Taro.navigateTo).not.toHaveBeenCalled()
    // 🔴 未登录**不渲染页头**（`/w/` 的登录屏只有一张卡片；两层标题会读成两个页面）
    expect(screen.queryByTestId('worker-report-header')).toBeNull()
    expect(screen.queryByText('扫码报工')).toBeNull()
  })

  it('② 工序未确定 ⇒ 没有报工按钮，并说明原因', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: NO_OPERATION_VIEW })
    await scanByManual('ab12cd34')

    expect(await screen.findByTestId('worker-report-no-operation')).toBeTruthy()
    expect(screen.queryByTestId('worker-report-submit')).toBeNull()
  })

  it('🔴 订单被修改过 ⇒ 扫码后页面显示服务端下发的提示（issue #10418）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...MAIN_VIEW,
        order_modified: true,
        order_modified_notice: '订单已被修改过：这张旧码已自动对应到修改后的加工单，请按下面显示的工序继续报工',
      },
    })
    await scanByManual('ab12cd34')

    expect((await screen.findByTestId('worker-report-order-modified')).textContent)
      .toContain('订单已被修改过')
  })

  it('#10162 类级守卫：两端报工详情都必须带订单信息（防止再退化成只剩工序列表）', () => {
    const fs = require('fs')
    const path = require('path')
    const bminiRoot = path.resolve(__dirname, '..')
    const bmini = fs.readFileSync(path.join(bminiRoot, 'src/pages/worker/report/index.tsx'), 'utf8')
    const h5 = fs.readFileSync(path.join(bminiRoot, 'report-h5/src/render.mjs'), 'utf8')
    for (const source of [bmini, h5]) {
      expect(source).toContain('order_no')
      expect(source).toContain('customer_name')
      expect(source).toContain('processing_order_no')
    }
    expect(bmini).toContain('worker-report-order')
    expect(h5).toContain('wh5-order-info')
  })

  it('#10162 报工详情带订单信息：订单号 / 客户 / 加工单号，且本套工序列表保留', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...MAIN_VIEW,
        set_overview: OVERVIEW_VIEW.set_overview,
      },
    })
    await scanByManual('ab12cd34')

    expect((await screen.findByTestId('worker-report-order')).textContent).toContain('订单号：1215-02374-3')
    expect(screen.getByTestId('worker-report-customer').textContent).toContain('客户：小丽')
    expect(screen.getByTestId('worker-report-processing-order-no').textContent)
      .toContain('加工单号：JG-20261009-0001')
    expect(screen.getByTestId('worker-report-overview')).toBeTruthy()
  })

  it('#10194 本部位生产信息：当前部位显示规格/加工项，本套工序里同一部位不重复', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...MAIN_VIEW,
        set_overview: {
          set_no: 2,
          positions: [
            {
              order_item_id: 'item-1',
              position_name: '布帘',
              product_name: '遮光窗帘',
              product_code: '2659',
              color_name: '米白',
              width: 3,
              height: 2.8,
              fee_combination_items: ['定型', '韩褶'],
              craft: '韩褶',
              special_options: ['余料带回-布'],
              operations: [
                { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
              ],
            },
            {
              order_item_id: 'item-2',
              position_name: '纱帘',
              product_name: '纱帘布',
              color_name: '白色',
              fee_combination_items: ['定型'],
              operations: [
                { operation_id: 'op-3', logical_name: '精裁', qty: 2, unit: '片', status: 'pending', done_qty: 0 },
              ],
            },
          ],
        },
      },
    })
    await scanByManual('ab12cd34')

    const current = await screen.findByTestId('worker-report-current-spec')
    expect(current.textContent).toContain('本部位生产信息')
    expect(current.textContent).toContain('商品名称')
    expect(current.textContent).toContain('遮光窗帘')
    expect(current.textContent).toContain('加工费组合')
    expect(current.textContent).toContain('定型、韩褶')
    expect(current.textContent).toContain('特殊选项')
    expect(current.textContent).toContain('余料带回')
    expect(current.textContent).not.toContain('帘种')

    // 当前部位已在主卡片显示 ⇒ 本套工序的同一部位不再重复摆一遍
    expect(screen.queryByTestId('worker-report-overview-spec-0')).toBeNull()
    const other = screen.getByTestId('worker-report-overview-spec-1')
    expect(other.textContent).toContain('本部位生产信息')
    expect(other.textContent).toContain('纱帘布')
    expect(other.textContent).toContain('白色')
  })

  it('#10194 缺规格字段 ⇒ 不渲染空的「本部位生产信息」，本套工序照常显示', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: { ...MAIN_VIEW, set_overview: OVERVIEW_VIEW.set_overview },
    })
    await scanByManual('ab12cd34')

    expect(await screen.findByTestId('worker-report-overview')).toBeTruthy()
    expect(screen.queryByTestId('worker-report-current-spec')).toBeNull()
    expect(screen.queryByTestId('worker-report-overview-spec-0')).toBeNull()
    expect(screen.queryByTestId('worker-report-overview-spec-1')).toBeNull()
  })

  it('②′ #9822 绑多道且都有活 ⇒ 显示「你的工序：A / B」+ **只列他绑定的**选择器，无报工按钮', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...MAIN_VIEW,
        operation: null,
        worker_operations: ['韩褶', '打孔'],
        worker_operation_state: 'select',
        alternatives: [
          { operation_id: 'op-2', logical_name: '韩褶' },
          { operation_id: 'op-3', logical_name: '打孔' },
        ],
      },
    })
    await scanByManual('ab12cd34')

    expect((await screen.findByTestId('worker-report-worker-operation')).textContent)
      .toContain('你的工序：韩褶 / 打孔')
    const picker = screen.getByTestId('worker-report-picker')
    expect(picker).toBeTruthy()
    expect(screen.getByTestId('worker-report-choice-0').textContent).toContain('韩褶')
    expect(screen.getByTestId('worker-report-choice-1').textContent).toContain('打孔')
    // 工序未定 ⇒ 不给报工按钮，也不谎报「没有可报的工序」
    expect(screen.queryByTestId('worker-report-submit')).toBeNull()
    expect(screen.queryByTestId('worker-report-no-operation')).toBeNull()
  })

  it('②″ #9822 恰好 1 道 ⇒ 与改前逐字一致：自动选中、不出选择器 / 不出「你的工序」一行', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: { ...MAIN_VIEW, worker_operations: ['车被'] },
    })
    await scanByManual('ab12cd34')

    expect((await screen.findByTestId('worker-report-operation')).textContent).toContain('车被')
    expect(screen.queryByTestId('worker-report-picker')).toBeNull()
    expect(screen.queryByTestId('worker-report-worker-operation')).toBeNull()
  })

  it('③ 旧码 ⇒ 一件一行；点一件就直接重新解析（不再先选套再选部位）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: LEGACY_VIEW })
    await scanByManual('LEGACY-1')

    expect(await screen.findByTestId('worker-report-pieces')).toBeTruthy()
    expect(screen.queryByTestId('worker-report-submit')).toBeNull()
    expect(screen.getByTestId('worker-report-piece-0').textContent).toContain('布帘')
    expect(screen.getByTestId('worker-report-piece-1').textContent).toContain('纱帘')
    expect(screen.queryByTestId('worker-report-sets')).toBeNull()

    mockResolve.mockResolvedValue({ success: true, data: MAIN_VIEW })
    fireEvent.click(screen.getByTestId('worker-report-piece-1'))
    await waitFor(() =>
      expect(mockResolve).toHaveBeenLastCalledWith('LEGACY-1', undefined, {
        setId: 'set-2',
        orderItemId: 'item-3',
      }),
    )
  })

  it('③-b 旧码候选里套号/帘种只随按钮展示；同一件不重复列出', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: LEGACY_VIEW })
    await scanByManual('LEGACY-1')

    expect(await screen.findByTestId('worker-report-pieces')).toBeTruthy()
    expect(screen.getByTestId('worker-report-piece-1').textContent).toContain('纱帘')
    expect(screen.getByTestId('worker-report-piece-1').textContent).toContain('第 2 套')
    expect(screen.queryByTestId('worker-report-positions')).toBeNull()
  })

  it('④ 报工 ⇒ 提交体正确，回执只显示服务端给的下一道', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: MAIN_VIEW })
    await scanByManual('ab12cd34')

    // 回执由**服务端**给（下面这道「定型」只存在于这一个 mock 里 —— 前端自己编不出来）
    mockComplete.mockResolvedValue({
      success: true,
      data: { next_operation: { operation_id: 'op-9', logical_name: '定型' }, set_completed: false },
    })
    fireEvent.click(await screen.findByTestId('worker-report-submit'))
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    expect(mockComplete).toHaveBeenCalledWith(
      'ab12cd34',
      'op-1',
      expect.any(String),
      expect.objectContaining({ qty: 11 }),
      null,
    )

    expect(await screen.findByTestId('worker-report-receipt')).toBeTruthy()
    expect(screen.getByTestId('worker-report-receipt').textContent).toContain('定型')
  })

  it('④b 裁剪工序：分配批次预填，工人不改输入框也随提交发送（issue #10137）', async () => {
    await bootLoggedIn()
    const cuttingView: ReportView = {
      ...MAIN_VIEW,
      operation: { operation_id: 'op-cut', logical_name: '裁剪', qty: 11, unit: '米' },
      batch_required: true,
      batch_no: 'PC-ASSIGNED',
    }
    mockResolve.mockResolvedValue({ success: true, data: cuttingView })
    await scanByManual('ab12cd34')

    expect(screen.getByTestId('worker-report-batch').textContent).toContain('PC-ASSIGNED')
    mockComplete.mockResolvedValue({ success: true, data: {} })
    fireEvent.click(await screen.findByTestId('worker-report-submit'))
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    expect(mockComplete.mock.calls[0][3]).toEqual(expect.objectContaining({ batch_no: 'PC-ASSIGNED' }))
  })

  it('④c 裁剪工序：改实际批次 ⇒ 提示与分配批次不一致，提交实际值（issue #10137）', async () => {
    await bootLoggedIn()
    const cuttingView: ReportView = {
      ...MAIN_VIEW,
      operation: { operation_id: 'op-cut', logical_name: '裁剪', qty: 11, unit: '米' },
      batch_required: true,
      batch_no: 'PC-ASSIGNED',
    }
    mockResolve.mockResolvedValue({ success: true, data: cuttingView })
    await scanByManual('ab12cd34')

    fireEvent.change(screen.getByTestId('worker-report-batch-input'), { target: { value: 'PC-ACTUAL' } })
    expect(screen.getByTestId('worker-report-batch-mismatch').textContent).toContain('PC-ACTUAL')
    mockComplete.mockResolvedValue({ success: true, data: {} })
    fireEvent.click(await screen.findByTestId('worker-report-submit'))
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    expect(mockComplete.mock.calls[0][3]).toEqual(expect.objectContaining({ batch_no: 'PC-ACTUAL' }))
  })

  it('④-d 报工失败后改批次 ⇒ 重试必须换新幂等键（同输入重试才复用）', async () => {
    await bootLoggedIn()
    const cuttingView: ReportView = {
      ...MAIN_VIEW,
      operation: { operation_id: 'op-cut', logical_name: '裁剪', qty: 11, unit: '米' },
      batch_required: true,
      batch_no: 'PC-ASSIGNED',
      batch_candidates: [{ batch_no: 'PC-ASSIGNED', remaining_meters: 20, enough: true }],
    }
    mockResolve.mockResolvedValue({ success: true, data: cuttingView })
    await scanByManual('ab12cd34')

    mockComplete.mockResolvedValueOnce({ success: false, message: '报工失败，请重试' })
    mockComplete.mockResolvedValueOnce({ success: true, data: {} })
    fireEvent.click(await screen.findByTestId('worker-report-submit'))
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('worker-report-submit')).toBeTruthy()

    fireEvent.change(screen.getByTestId('worker-report-batch-input'), { target: { value: 'PC-ACTUAL' } })
    fireEvent.click(screen.getByTestId('worker-report-submit'))
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(2))
    expect(mockComplete.mock.calls[1][2]).not.toBe(mockComplete.mock.calls[0][2])
    expect(mockComplete.mock.calls[1][3]).toEqual(expect.objectContaining({ batch_no: 'PC-ACTUAL' }))
  })

  it('⑤ 401 ⇒ 回登录引导（不当作「没工序」）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: false, statusCode: 401, message: '登录已失效' })
    await scanByManual('ab12cd34')

    expect(await screen.findByTestId('worker-report-login-required')).toBeTruthy()
    expect(screen.queryByTestId('worker-report-submit')).toBeNull()
  })

  it('⑥ 提交在飞 ⇒ 按钮 disabled，再点也不会提交第二次（防连点记两笔）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: MAIN_VIEW })
    await scanByManual('ab12cd34')

    let release: (v: any) => void = () => {}
    mockComplete.mockImplementation(
      () => new Promise((resolve) => {
        release = resolve
      }),
    )
    const button = await screen.findByTestId('worker-report-submit')
    fireEvent.click(button)
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))

    fireEvent.click(button) // 连点
    expect(mockComplete).toHaveBeenCalledTimes(1)
    expect((button as any).disabled).toBe(true)

    release({ success: false, message: '网络超时' })
    await waitFor(() => expect((button as any).disabled).toBe(false))
  })

  it('⑦ 成品入库卡 = 服务端字段原样；打印走 printRowsLabel（50×70 行式标签）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: { ...MAIN_VIEW, finished_inbound: FINISHED_INBOUND },
    })
    await scanByManual('ab12cd34')

    const card = await screen.findByTestId('worker-report-finished-inbound')
    expect(card.textContent).toContain('成品入库 · 仓位 A-01')
    expect(card.textContent).toContain('质检：已记做工返工（原因：跳线）')
    expect(card.textContent).toContain('入库单 RK-20261031-001')
    const rows = screen.getByTestId('worker-report-finished-rows').textContent ?? ''
    expect(rows).toContain('品名')
    expect(rows).toContain('遮光布')
    expect(rows).toContain('数量')
    expect(rows).toContain('3 米')
    // issue #8673：短码从卡片移除（只留在打印出来的标签纸尾）
    expect(screen.queryByTestId('worker-report-finished-code')).toBeNull()
    expect(card.textContent).not.toContain('ABCD2345')
    // 能力提示在动手前就上屏
    expect(card.textContent).toContain('点「打印标签」')

    fireEvent.click(screen.getByTestId('worker-report-finished-print'))
    await waitFor(() => expect(mockPrintRows).toHaveBeenCalledTimes(1))
    const deps = mockPrintRows.mock.calls[0][0]
    expect(deps.capability.ok).toBe(true)
    expect(typeof deps.render).toBe('function')
    expect(deps.transport.id).toBe('fake-rows')
    await waitFor(() =>
      expect(screen.getByTestId('worker-report-finished-label-notice').textContent).toContain('已送出打印'),
    )
  })

  it('⑦b 🔴 #10690 已发货件只渲染只读「已出库」卡：无成品入库标题/质检/标签行/打印按钮', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...MAIN_VIEW,
        completed: true,
        operation: null,
        finished_inbound: { ...FINISHED_INBOUND, shipped: true },
      },
    })
    await scanByManual('ab12cd34')

    const card = await screen.findByTestId('worker-report-finished-inbound')
    expect(card.textContent).toContain('已出库')
    expect(card.textContent).not.toContain('成品入库')
    expect(card.textContent).not.toContain('质检：')
    expect(card.textContent).not.toContain('入库单')
    expect(screen.queryByTestId('worker-report-finished-rows')).toBeNull()
    expect(screen.queryByTestId('worker-report-finished-print')).toBeNull()
    expect(mockPrintRows).not.toHaveBeenCalled()
  })

  it('⑧ 服务端没给 finished_inbound ⇒ 整卡不渲染（不印空卡）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: MAIN_VIEW })
    await scanByManual('ab12cd34')

    await screen.findByTestId('worker-report-card')
    expect(screen.queryByTestId('worker-report-finished-inbound')).toBeNull()
  })

  it('⑨ 本机不能打印 ⇒ 按钮 disabled 且先给可行动文案（不点了才失败）', async () => {
    mockProbe.mockReturnValueOnce({
      ok: false,
      reason: 'insecure-context',
      hint: '当前地址不是 HTTPS，手机不能直连打印机',
      readyHint: '',
    })
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: { ...MAIN_VIEW, finished_inbound: FINISHED_INBOUND },
    })
    await scanByManual('ab12cd34')

    const button = await screen.findByTestId('worker-report-finished-print')
    expect((button as any).disabled).toBe(true)
    expect(screen.getByTestId('worker-report-finished-label-hint').textContent).toContain('HTTPS')
    fireEvent.click(button)
    expect(mockPrintRows).not.toHaveBeenCalled()
  })

  it('⑩ 本套工序**全部**上屏（含别人那道 / 状态 / 我的报工标记）—— 不按绑定工序收窄', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: OVERVIEW_VIEW })
    await scanByManual('ab12cd34')

    const overview = await screen.findByTestId('worker-report-overview')
    const text = overview.textContent ?? ''
    // 全量：两个部位、三道工序都在
    expect(text).toContain('本套工序 · 共 3 道')
    expect(text).toContain('布帘')
    expect(text).toContain('纱帘')
    expect(text).toContain('车被')
    expect(text).toContain('定型') // 别人那道
    expect(text).toContain('精裁') // 另一个部位那道
    // 状态两态都在（已报 = 车被；待报 = 定型 / 精裁）
    expect(text).toContain('已报工')
    expect(text).toContain('待报工')
    // 「我的报工」只标在绑定的那道（服务端 worker_operations；issue #10258 文案改判，旧文案「我的工序」不得复现）
    expect(screen.getByTestId('worker-report-overview-mine-0-0').textContent).toContain('我的报工')
    expect(text).not.toContain('我的工序')
    expect(screen.queryByTestId('worker-report-overview-mine-0-1')).toBeNull()
    expect(screen.queryByTestId('worker-report-overview-mine-1-0')).toBeNull()
    // 报工人 / 报工时间（issue #10070 / #10247）：报工人直接显示名字（无「报工人：」前缀），
    // 与报工时间同在工序行下的整行 meta 行（不再挤进工序名单元格、不折叠）；没有的行整行不渲染
    const workers = screen.getByTestId('worker-report-overview-workers-0-0')
    expect(workers.textContent).toBe('张三')
    expect(workers.closest('.worker-report__overview-meta')?.textContent).toContain('张三')
    // 报工时间（issue #10247）：已报工行显示最近一次报工时间；待报工行不渲染
    expect(screen.getByTestId('worker-report-overview-time-0-0').textContent).toBe(
      '报工时间：2026-12-20 14:20',
    )
    expect(screen.queryByTestId('worker-report-overview-time-0-1')).toBeNull()
    expect(text).not.toContain('报工人：')
    expect(screen.queryByTestId('worker-report-overview-workers-0-1')).toBeNull()
    expect(screen.queryByTestId('worker-report-overview-workers-1-0')).toBeNull()
    // 工人报工页不展示计件单价（issue #10070）
    expect(text).not.toContain('元/')
    expect(text).not.toContain('未定价')
  })

  it('⑩′ 报工人多人完整上屏（不折叠）+ 报工时间（issue #10247）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...OVERVIEW_VIEW,
        set_overview: {
          set_no: 2,
          positions: [
            {
              order_item_id: 'item-1',
              position_name: '布帘',
              operations: [
                {
                  operation_id: 'op-1',
                  logical_name: '车被',
                  qty: 11,
                  unit: '米',
                  status: 'done',
                  done_qty: 11,
                  workers: ['张三', '李四', '王五', '赵六'],
                  reported_at: '2026-12-20T14:20:00+08:00',
                },
                { operation_id: 'op-2', logical_name: '定型', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
              ],
            },
          ],
        },
      },
    })
    await scanByManual('ab12cd34')

    // 全部名字都在 DOM 里（「折叠/截断」发生在版面层，由 mobile-layout-contract 钉住不再 ellipsis）
    expect(screen.getByTestId('worker-report-overview-workers-0-0').textContent).toBe('张三、李四、王五、赵六')
    const meta = screen.getByTestId('worker-report-overview-meta-0-0')
    expect(meta.textContent).toContain('报工时间：2026-12-20 14:20')
    expect(screen.queryByTestId('worker-report-overview-meta-0-1')).toBeNull()
  })

  it('⑪ 报工成功 ⇒ 大号成功卡：本笔是什么 / 记在谁名下；不再自造「下一道」', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: MAIN_VIEW })
    await scanByManual('ab12cd34')

    mockComplete.mockResolvedValue({
      success: true,
      data: { next_operation: { operation_id: 'op-9', logical_name: '定型' }, set_completed: false },
    })
    fireEvent.click(await screen.findByTestId('worker-report-submit'))

    const success = await screen.findByTestId('worker-report-success')
    const text = success.textContent ?? ''
    expect(text).toContain('报工成功')
    expect(text).toContain('车被')
    expect(text).toContain('11')
    expect(text).toContain('张三') // 记在谁名下（服务端身份）
    expect(text).not.toContain('下一道')
    expect(screen.queryByTestId('worker-report-success-next')).toBeNull()
    // 第二提示（toast）也说成功
    expect(Taro.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '报工成功' }))
  })

  it('⑪′ 报工失败 ⇒ 红块说清「这一笔没有记上」+ 服务端原因；没有成功卡', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: MAIN_VIEW })
    await scanByManual('ab12cd34')

    mockComplete.mockResolvedValue({ success: false, message: '网络超时' })
    fireEvent.click(await screen.findByTestId('worker-report-submit'))

    const failure = await screen.findByTestId('worker-report-failure')
    expect(failure.textContent).toContain('这一笔没有记上')
    expect(failure.textContent).toContain('网络超时')
    expect(screen.queryByTestId('worker-report-success')).toBeNull()
  })

  it('⑫ 报工成功后再读一次 ⇒ 本套工序把刚报那道标成「已报工」（不留与成功卡矛盾的「待报工」）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValueOnce({ success: true, data: PENDING_OVERVIEW })
    await scanByManual('ab12cd34')
    expect(screen.getByTestId('worker-report-overview-op-0-0').textContent).toContain('待报工')

    mockComplete.mockResolvedValue({
      success: true,
      data: { next_operation: { operation_id: 'op-2', logical_name: '定型' }, set_completed: false },
    })
    mockResolve.mockResolvedValueOnce({ success: true, data: FRESH_OVERVIEW })
    fireEvent.click(await screen.findByTestId('worker-report-submit'))

    expect(await screen.findByTestId('worker-report-success')).toBeTruthy()
    await waitFor(() =>
      expect(screen.getByTestId('worker-report-overview-op-0-0').textContent).toContain('已报工'),
    )
    // 成功卡的事实源是写回执：读面刷新不得把它清掉
    expect(screen.getByTestId('worker-report-success')).toBeTruthy()
  })

  it('⑬ 返工记录入口按 `rework` 页面键显隐；报返工在已定位到件时出现（issue #10139）', async () => {
    mockFetchPages.mockResolvedValue({ pages: ['report', 'rework'], unread: false, unauthorized: false })
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: { ...MAIN_VIEW, rework_records: [] } })
    await scanByManual('ab12cd34')

    const entry = await screen.findByTestId('worker-report-rework-entry')
    expect(entry.textContent).toContain('返工记录')
    fireEvent.click(entry)
    expect(Taro.navigateTo).toHaveBeenCalledWith({ url: '/pages/worker/rework/index' })
    expect(screen.getByTestId('worker-report-rework-action').textContent).toContain('报返工')
    expect(screen.getByTestId('worker-report-rework-empty').textContent).toContain('本件没有返工记录')
  })

  it('⑬′ 没有 `rework` 键 ⇒ 不显示返工记录入口；报返工仍可用（任一工序工人都能报）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: { ...MAIN_VIEW, rework_records: [] } })
    await scanByManual('ab12cd34')

    await screen.findByTestId('worker-report-card')
    expect(screen.queryByTestId('worker-report-rework-entry')).toBeNull()
    expect(screen.getByTestId('worker-report-rework-action')).toBeTruthy()
  })

  it('⑬″ 件级返工记录原样展示；有未完结返工单 ⇒ 只显示状态与处理中，不再给报返工', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...MAIN_VIEW,
        rework_records: [
          {
            rework_no: 'FG-0002',
            logical_name: '车被',
            qty: 2,
            reason: '布面污渍',
            status: 'draft',
            worker_name: '李四',
            created_at: '2026-12-19T09:30:00+08:00',
          },
        ],
      },
    })
    await scanByManual('ab12cd34')

    const records = await screen.findByTestId('worker-report-rework-records')
    expect(records.textContent).toContain('车被 ×2')
    expect(records.textContent).toContain('布面污渍')
    expect(records.textContent).toContain('返工单 FG-0002')
    expect(records.textContent).toContain('2026-12-19 09:30')
    expect(screen.getByTestId('worker-report-rework-state').textContent).toBe('待处理')
    expect(screen.getByTestId('worker-report-rework-blocked').textContent).toContain('返工处理中')
    expect(screen.queryByTestId('worker-report-rework-action')).toBeNull()
    expect(screen.getByTestId('worker-report-rework-open').textContent).toContain('返工单 FG-0002')
  })

  it('⑬‴ 报返工：说明必填；提交成功后重解析同一张码并显示返工已登记', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValueOnce({ success: true, data: { ...MAIN_VIEW, rework_records: [] } })
    await scanByManual('ab12cd34')

    fireEvent.click(await screen.findByTestId('worker-report-rework-action'))
    expect(Taro.pageScrollTo).toHaveBeenCalledWith(expect.objectContaining({
      selector: '#worker-report-rework-form',
    }))
    fireEvent.click(screen.getByTestId('worker-report-rework-submit'))
    expect(screen.getByTestId('worker-report-rework-error').textContent).toContain('要写明问题')
    expect(mockReportRework).not.toHaveBeenCalled()

    fireEvent.change(screen.getByTestId('worker-report-rework-reason'), {
      target: { value: '缝线开裂' },
    })
    mockResolve.mockResolvedValueOnce({
      success: true,
      data: {
        ...MAIN_VIEW,
        rework_records: [
          {
            rework_no: 'FG-0003',
            logical_name: '车被',
            qty: 11,
            reason: '缝线开裂',
            status: 'draft',
            worker_name: '张三',
            created_at: '2026-12-19T10:00:00+08:00',
          },
        ],
      },
    })
    fireEvent.click(screen.getByTestId('worker-report-rework-submit'))

    await waitFor(() => expect(mockReportRework).toHaveBeenCalledWith('ab12cd34', '缝线开裂'))
    const records = await screen.findByTestId('worker-report-rework-records')
    expect(records.textContent).toContain('缝线开裂')
    expect(screen.getByText('返工已登记')).toBeTruthy()
    expect(screen.queryByTestId('worker-report-rework-form')).toBeNull()
  })

  it('⑮ 报工页不再出现「正常/返工/报废」三态按钮；报工按默认正常提交（issue #10213）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: MAIN_VIEW })
    await scanByManual('ab12cd34')

    expect(screen.queryByTestId('worker-report-worktype')).toBeNull()
    expect(screen.queryByTestId('worker-report-worktype-normal')).toBeNull()
    expect(screen.queryByTestId('worker-report-worktype-rework')).toBeNull()
    expect(screen.queryByTestId('worker-report-worktype-scrap')).toBeNull()

    mockComplete.mockResolvedValue({
      success: true,
      data: { next_operation: null, next_alternatives: [], set_completed: true },
    })
    fireEvent.click(await screen.findByTestId('worker-report-submit'))
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    const payload = mockComplete.mock.calls[0][3]
    expect(payload).not.toHaveProperty('work_type')
    expect(payload).not.toHaveProperty('qualified_qty')
  })
})

describe('扫码即自动报工（issue #10197，对齐终端 H5 #7845）', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(Taro as any).__clearStorage()
    mockFetchPages.mockResolvedValue({ pages: ['report'], unread: false, unauthorized: false })
    mockSearchBatch.mockResolvedValue({ success: true, data: { batch_candidates: [] } })
    mockReportRework.mockResolvedValue({
      success: true,
      data: { rework_no: 'FG-0001', status: 'draft' },
    })
    mockCreateTransport.mockResolvedValue({
      id: 'fake-rows',
      label: '测试打印机',
      print: jest.fn(),
    })
    mockPrintRows.mockResolvedValue({ ok: true, transportId: 'fake-rows', transportLabel: '测试打印机' })
    mockProbe.mockReturnValue({
      ok: true,
      readyHint: '本机可打印：点「打印标签」选好打印机',
      hint: '',
    })
  })

  const BOUND_VIEW: ReportView = {
    ...MAIN_VIEW,
    operation: { ...MAIN_VIEW.operation!, determined_by: 'worker' },
  }
  const RECEIPT = {
    success: true,
    data: {
      next_operation: null,
      next_alternatives: [],
      set_completed: true,
      set_progress: null,
      finished_inbound: null,
    },
  }

  it('⑭ 绑定工序扫码 ⇒ 自动 POST 恰好一次，屏上说「已自动报工」且不再出报工按钮', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: BOUND_VIEW })
    mockComplete.mockResolvedValue(RECEIPT)
    await scanByManual('ab12cd34')

    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    expect(mockComplete).toHaveBeenCalledWith(
      'ab12cd34',
      'op-1',
      expect.any(String),
      expect.objectContaining({ qty: 11 }),
      null,
    )
    expect((await screen.findByTestId('worker-report-receipt')).textContent).toContain('已自动报工')
    expect((await screen.findByTestId('worker-report-success')).textContent).toContain('自动报工成功')
    expect(screen.queryByTestId('worker-report-submit')).toBeNull()
    expect(screen.queryByTestId('worker-report-worktype')).toBeNull()
    expect(Taro.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已自动报工' }))
  })

  it('⑭-a 未绑定工序 ⇒ 零自动写，保留【报工】按钮等工人手点', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: MAIN_VIEW })
    mockComplete.mockResolvedValue(RECEIPT)
    await scanByManual('ab12cd34')

    expect(await screen.findByTestId('worker-report-submit')).toBeTruthy()
    await waitFor(() => expect(mockComplete).not.toHaveBeenCalled())
  })

  it('⑭-b 已完成 / 已报过的码 ⇒ 零自动写（刷新 / 重复落地不重复计件）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: { ...BOUND_VIEW, operation: null, completed: true },
    })
    mockComplete.mockResolvedValue(RECEIPT)
    await scanByManual('ab12cd34')

    expect(await screen.findByTestId('worker-report-no-operation')).toBeTruthy()
    expect(mockComplete).not.toHaveBeenCalled()
    expect(screen.queryByTestId('worker-report-submit')).toBeNull()
  })

  it('⑭-e 绑定工序自动报工成功、无下一道 ⇒ 说「已经做完」，无报工按钮 / 无下一道提示', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...BOUND_VIEW,
        operation: { ...BOUND_VIEW.operation!, logical_name: '车被', determined_by: 'worker' },
        worker_operations: ['车被'],
        worker_operation_state: null,
      },
    })
    mockComplete.mockResolvedValue({
      success: true,
      data: {
        next_operation: null,
        next_alternatives: [],
        set_completed: false,
        set_progress: { done: 2, total: 3 },
      },
    })
    await scanByManual('ab12cd34')

    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    expect(await screen.findByTestId('worker-report-success')).toBeTruthy()
    const noop = screen.getByTestId('worker-report-no-operation').textContent ?? ''
    expect(noop).toContain('本件的这道已经做完')
    expect(noop).not.toContain('没有可报')
    expect(screen.queryByTestId('worker-report-submit')).toBeNull()
    expect(screen.queryByTestId('worker-report-success-next')).toBeNull()
  })

  it('⑭-f 自动报工成功、operation=null ⇒ 仍显示本部位生产信息（issue #10216）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...BOUND_VIEW,
        set_overview: {
          set_no: 2,
          positions: [
            {
              order_item_id: 'item-1',
              position_name: '布帘',
              product_name: '遮光窗帘',
              product_code: '2659',
              color_name: '米白',
              width: 3,
              height: 2.8,
              fee_combination_items: ['定型', '韩褶'],
              craft: '韩褶',
              operations: [
                { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
              ],
            },
          ],
        },
      },
    })
    mockComplete.mockResolvedValue({
      success: true,
      data: {
        next_operation: null,
        next_alternatives: [],
        set_completed: true,
        set_progress: { done: 2, total: 3 },
      },
    })
    await scanByManual('ab12cd34')

    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    expect(await screen.findByTestId('worker-report-success')).toBeTruthy()
    const spec = await screen.findByTestId('worker-report-current-spec')
    expect(spec.textContent).toContain('本部位生产信息')
    expect(spec.textContent).toContain('遮光窗帘')
    expect(spec.textContent).toContain('2659')
    expect(spec.textContent).toContain('定型、韩褶')
    expect(screen.queryByTestId('worker-report-submit')).toBeNull()
  })

  it('⑭-c 裁剪批次缺失 ⇒ 零自动写 + 按钮禁用；填上批次后可手点且请求体带 batch_no', async () => {
    await bootLoggedIn()
    const needBatch: ReportView = {
      ...BOUND_VIEW,
      operation: { ...BOUND_VIEW.operation!, logical_name: '裁剪' },
      batch_required: true,
      batch_no: null,
    }
    mockResolve.mockResolvedValue({ success: true, data: needBatch })
    mockComplete.mockResolvedValue(RECEIPT)
    await scanByManual('ab12cd34')

    const button = await screen.findByTestId('worker-report-submit')
    expect((button as any).disabled).toBe(true)
    expect(screen.getByTestId('worker-report-batch-gate').textContent).toContain('请先填批次号')
    expect(mockComplete).not.toHaveBeenCalled()

    fireEvent.change(screen.getByTestId('worker-report-batch-input'), {
      target: { value: 'PC-0009' },
    })
    await waitFor(() =>
      expect((screen.getByTestId('worker-report-submit') as any).disabled).not.toBe(true))
    fireEvent.click(screen.getByTestId('worker-report-submit'))
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    expect(mockComplete.mock.calls[0][3]).toEqual(expect.objectContaining({ batch_no: 'PC-0009' }))
  })

  it('⑭-d 派工预填批次 ⇒ 不自动报；必须核对后手点【报工】确认，提交预填 batch_no（issue #10219）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: { ...BOUND_VIEW, batch_required: true, batch_no: 'PC-PRE-1' },
    })
    mockComplete.mockResolvedValue(RECEIPT)
    await scanByManual('ab12cd34')

    expect(await screen.findByTestId('worker-report-batch')).toBeTruthy()
    expect(screen.getByTestId('worker-report-batch-input')).toBeTruthy()
    expect(mockComplete).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByTestId('worker-report-submit'))
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    expect(mockComplete.mock.calls[0][3]).toEqual(
      expect.objectContaining({ batch_no: 'PC-PRE-1' }),
    )
  })

  it('⑭-g 裁剪候选批次可点选实际批次；选中后仍等【报工】确认并提交实际 batch_no', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...BOUND_VIEW,
        operation: { ...BOUND_VIEW.operation!, logical_name: '裁剪' },
        batch_required: true,
        batch_no: 'PC-ASSIGNED',
        batch_candidates: [
          { batch_no: 'PC-ASSIGNED', remaining_meters: 12, enough: true },
          { batch_no: 'PC-OTHER', remaining_meters: 1.5, enough: false },
        ],
      },
    })
    mockComplete.mockResolvedValue(RECEIPT)
    await scanByManual('ab12cd34')

    // issue #10798：候选列表不再常驻 —— 未点击输入框时不出现
    await screen.findByTestId('worker-report-batch')
    expect(screen.queryByTestId('worker-report-batch-candidates')).toBeNull()
    mockSearchBatch.mockImplementation(async (_operationId: string, keyword: string) => ({
      success: true,
      data: {
        batch_candidates: [
          { batch_no: 'PC-ASSIGNED', remaining_meters: 12, enough: true },
          { batch_no: 'PC-OTHER', remaining_meters: 12, enough: true },
        ].filter((candidate) => candidate.batch_no.toLowerCase().includes(keyword.toLowerCase())),
      },
    }))
    // 点击输入框 ⇒ 先展示满足条件的批次（不输入关键词，空关键词 = 前 8 条）
    fireEvent.focus(screen.getByTestId('worker-report-batch-input'))
    await waitFor(() => expect(mockSearchBatch).toHaveBeenCalledWith('op-1', ''))
    expect((await screen.findByTestId('worker-report-batch-candidates')).textContent).toContain('PC-ASSIGNED')
    // 输入关键词 ⇒ 在满足条件的批次里模糊匹配（结果来自服务端）
    fireEvent.change(screen.getByTestId('worker-report-batch-input'), { target: { value: 'pc-o' } })
    await waitFor(() => expect(mockSearchBatch).toHaveBeenCalledWith('op-1', 'pc-o'))
    await waitFor(() =>
      expect(screen.getByTestId('worker-report-batch-candidates').textContent).toContain('PC-OTHER'))
    expect(screen.getByTestId('worker-report-batch-candidates').textContent).toContain('余 12.00 米')
    expect(screen.getByTestId('worker-report-batch-candidates').textContent).not.toContain('余量不足')
    expect(screen.getByTestId('worker-report-batch-candidates').textContent).not.toContain('PC-ASSIGNED')
    expect(mockComplete).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('worker-report-batch-candidate-0'))
    await waitFor(() =>
      expect((screen.getByTestId('worker-report-batch-input') as any).value).toBe('PC-OTHER'))
    expect(screen.getByTestId('worker-report-batch-mismatch').textContent).toContain('PC-OTHER')
    // 点选后候选列表收起
    expect(screen.queryByTestId('worker-report-batch-candidates')).toBeNull()
    expect(mockComplete).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('worker-report-submit'))
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    expect(mockComplete.mock.calls[0][3]).toEqual(
      expect.objectContaining({ batch_no: 'PC-OTHER' }),
    )
  })

  it('⑭-i 批次候选只在输入搜索后出现；无匹配给提示，清空即收起（issue #10798）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...BOUND_VIEW,
        operation: { ...BOUND_VIEW.operation!, logical_name: '裁剪' },
        batch_required: true,
        batch_no: 'PC-ASSIGNED',
        batch_candidates: [
          { batch_no: 'PC-ASSIGNED', remaining_meters: 12, enough: true },
          { batch_no: 'PC-OTHER', remaining_meters: 1.5, enough: false },
        ],
      },
    })
    mockSearchBatch.mockImplementation(async (_operationId: string, keyword: string) => ({
      success: true,
      data: {
        batch_candidates: [
          { batch_no: 'PC-ASSIGNED', remaining_meters: 12, enough: true },
          { batch_no: 'PC-OTHER', remaining_meters: 12, enough: true },
        ].filter((candidate) => candidate.batch_no.toLowerCase().includes(keyword.toLowerCase())),
      },
    }))
    await scanByManual('ab12cd34')
    await screen.findByTestId('worker-report-batch')
    // 预填了分配批次也不自动展开候选，且不触发搜索
    expect((screen.getByTestId('worker-report-batch-input') as any).value).toBe('PC-ASSIGNED')
    expect(screen.queryByTestId('worker-report-batch-candidates')).toBeNull()
    expect(mockSearchBatch).not.toHaveBeenCalled()

    // 点击输入框 ⇒ 先展示满足条件的批次（空关键词）
    fireEvent.focus(screen.getByTestId('worker-report-batch-input'))
    await waitFor(() => expect(mockSearchBatch).toHaveBeenCalledWith('op-1', ''))
    await waitFor(() =>
      expect(screen.getByTestId('worker-report-batch-candidates').textContent).toContain('PC-ASSIGNED'))

    // 输入关键词 ⇒ 模糊匹配；无匹配给提示
    fireEvent.change(screen.getByTestId('worker-report-batch-input'), { target: { value: 'ZZZ' } })
    await waitFor(() => expect(mockSearchBatch).toHaveBeenCalledWith('op-1', 'ZZZ'))
    await screen.findByTestId('worker-report-batch-no-match')
    expect(screen.getByTestId('worker-report-batch-no-match').textContent).toContain('没有匹配')
    expect(screen.queryByTestId('worker-report-batch-candidates')).toBeNull()

    fireEvent.change(screen.getByTestId('worker-report-batch-input'), { target: { value: 'other' } })
    await waitFor(() => expect(mockSearchBatch).toHaveBeenCalledWith('op-1', 'other'))
    await waitFor(() =>
      expect(screen.getByTestId('worker-report-batch-candidates').textContent).toContain('PC-OTHER'))
    expect(screen.queryByTestId('worker-report-batch-no-match')).toBeNull()

    // 清空关键词 ⇒ 回到满足条件的前 8 条
    fireEvent.change(screen.getByTestId('worker-report-batch-input'), { target: { value: '' } })
    await waitFor(() =>
      expect(screen.getByTestId('worker-report-batch-candidates').textContent).toContain('PC-ASSIGNED'))

    // 失焦 ⇒ 收起候选列表
    fireEvent.blur(screen.getByTestId('worker-report-batch-input'))
    await waitFor(() => expect(screen.queryByTestId('worker-report-batch-candidates')).toBeNull())
  })

  it('⑭-h 裁剪批次确认区块在「本部位生产信息」之前，工人第一屏可见（issue #10223）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...BOUND_VIEW,
        operation: { ...BOUND_VIEW.operation!, logical_name: '裁剪' },
        batch_required: true,
        batch_no: 'PC-ASSIGNED',
        batch_candidates: [{ batch_no: 'PC-ASSIGNED', remaining_meters: 10, enough: true }],
        set_overview: {
          set_no: 2,
          positions: [
            {
              order_item_id: 'item-1',
              position_name: '布帘',
              product_name: '遮光窗帘',
              color_name: '米白',
              operations: [
                { operation_id: 'op-1', logical_name: '裁剪', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
              ],
            },
          ],
        },
      },
    })
    await scanByManual('ab12cd34')
    const batch = await screen.findByTestId('worker-report-batch')
    const spec = await screen.findByTestId('worker-report-current-spec')
    // DOCUMENT_POSITION_FOLLOWING = 4：批次区块在前，规格块在后
    expect(batch.compareDocumentPosition(spec) & 4).toBe(4)
  })

  it('⑭-e 工人手动改工序（operationId）⇒ 不自动写，仍等工人确认【报工】', async () => {
    await bootLoggedIn()
    const pickView: ReportView = {
      ...MAIN_VIEW,
      operation: { ...MAIN_VIEW.operation!, determined_by: 'only' },
      alternatives: [{ operation_id: 'op-2', logical_name: '定型' }],
    }
    mockResolve.mockResolvedValueOnce({ success: true, data: pickView })
    await scanByManual('ab12cd34')

    mockResolve.mockResolvedValueOnce({
      success: true,
      data: {
        ...BOUND_VIEW,
        operation: { operation_id: 'op-2', logical_name: '定型', determined_by: 'picked', qty: 11 },
      },
    })
    mockComplete.mockResolvedValue(RECEIPT)
    fireEvent.click(await screen.findByTestId('worker-report-choice-1'))

    await waitFor(() => expect(mockResolve).toHaveBeenCalledTimes(2))
    expect(await screen.findByTestId('worker-report-submit')).toBeTruthy()
    expect(mockComplete).not.toHaveBeenCalled()
  })

  it('🔴 #10465 超期 ⇒ 页头红条「已超期 N 天」+ 交付日期，不阻断报工', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...MAIN_VIEW,
        delivery_state: 'overdue',
        delivery_date: '2026-12-22',
        delivery_days_left: -2,
      },
    })
    await scanByManual('ab12cd34')

    const banner = await screen.findByTestId('worker-report-delivery')
    expect(banner.getAttribute('data-tone')).toBe('overdue')
    expect(banner.textContent).toContain('已超期 2 天')
    expect(banner.textContent).toContain('2026-12-22')
    // 强提示不挡报工：报工按钮仍在
    expect(await screen.findByTestId('worker-report-submit')).toBeTruthy()
    expect(screen.getByTestId('worker-report-card')).toBeTruthy()
  })

  it('#10465 临近 / 今天 ⇒ 顶部提示条（还剩 N 天 / 今天交付）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...MAIN_VIEW,
        delivery_state: 'near',
        delivery_date: '2026-12-26',
        delivery_days_left: 2,
      },
    })
    await scanByManual('ab12cd34')
    const banner = await screen.findByTestId('worker-report-delivery')
    expect(banner.textContent).toContain('还剩 2 天交付')
  })

  it('#10465 正常 / 未设置 ⇒ 只给普通行，不出现强提示条', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: {
        ...MAIN_VIEW,
        delivery_state: 'normal',
        delivery_date: '2026-12-31',
        delivery_days_left: 7,
      },
    })
    await scanByManual('ab12cd34')
    const line = await screen.findByTestId('worker-report-delivery-line')
    expect(line.textContent).toContain('交付日期 2026-12-31 · 还有 7 天')
    expect(screen.queryByTestId('worker-report-delivery')).toBeNull()
  })

  it('#10465 已发货/已完成（closed）⇒ 不显示交付提示；旧后端无字段 ⇒ 同样不显示', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({
      success: true,
      data: { ...MAIN_VIEW, delivery_state: 'closed', delivery_date: '2026-12-01', delivery_days_left: -20 },
    })
    await scanByManual('ab12cd34')
    await screen.findByTestId('worker-report-card')
    expect(screen.queryByTestId('worker-report-delivery')).toBeNull()
    expect(screen.queryByTestId('worker-report-delivery-line')).toBeNull()
  })
  it('占工移交：报工成功后出现入口，选同工序工人直接移交（V279，issue #10813）', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: { ...MAIN_VIEW, order_id: 'order-1' } })
    await scanByManual('ab12cd34')
    mockComplete.mockResolvedValue({
      success: true,
      data: { operation_id: 'op-1', done_qty: 11, status: 'done', order_completed: true,
        set_completed: true, next_operation: null, next_alternatives: [] },
    })
    mockHandoverCandidates.mockResolvedValue({
      success: true,
      data: [{ worker_id: 'worker-li', worker_no: 'W-002', worker_name: '李四' }],
    })
    mockTransferClaim.mockResolvedValue({ success: true, data: { to_worker_id: 'worker-li' } })

    fireEvent.click(await screen.findByTestId('worker-report-submit'))
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    fireEvent.click(await screen.findByTestId('worker-report-handover-entry'))
    await waitFor(() => expect(mockHandoverCandidates).toHaveBeenCalledWith('op-1'))
    fireEvent.click(await screen.findByTestId('worker-report-handover-candidate-worker-li'))
    fireEvent.click(screen.getByTestId('worker-report-handover-confirm'))
    await waitFor(() => expect(mockTransferClaim).toHaveBeenCalledWith('order-1', 'op-1', 'worker-li'))
    expect((await screen.findByTestId('worker-report-handover-notice')).textContent).toContain('已移交给')
  })

})
