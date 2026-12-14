// case_ids: BM-014, BM-015, BM-025, BM-057, BM-060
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
  // issue #8194：未登录**就地**登录（表单组件负责调它；本文件的用例不提交登录，但导出处必须存在）
  workerLogin: jest.fn(),
}))

// 报工写面 = **单一实现**（`services/productionService.ts`，守卫 production-single-write-entry）
jest.mock('../src/services/productionService', () => ({
  scanResolve: jest.fn(),
  completeByScan: jest.fn(),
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
import { fetchCurrentWorker } from '../src/services/workerService'
import { completeByScan, scanResolve } from '../src/services/productionService'
import { printRowsLabel } from '../src/utils/inbound/labelPrint'
import { createPrintTransport } from '../src/utils/inbound/terminalTransport'
import { probePrintCapability } from '../src/utils/inbound/printCapability'
import { setWorkerSessionId } from '../src/utils/workerSession'
import type { ReportView } from '../src/utils/reportState'

const WORKER = { session_id: 's', worker_id: 'w-1', worker_no: 'G001', worker_name: '张三' }

const MAIN_VIEW: ReportView = {
  granularity: 'set_position',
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
  needs_selection: ['set', 'position'],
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
const mockResolve = scanResolve as jest.Mock
const mockComplete = completeByScan as jest.Mock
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
    ;(Taro as any).__clearStorage()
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

  it('③ 旧码 ⇒ 先出套号清单；点第 2 套才出部位，全程没有报工按钮', async () => {
    await bootLoggedIn()
    mockResolve.mockResolvedValue({ success: true, data: LEGACY_VIEW })
    await scanByManual('LEGACY-1')

    expect(await screen.findByTestId('worker-report-sets')).toBeTruthy()
    expect(screen.queryByTestId('worker-report-positions')).toBeNull()
    expect(screen.queryByTestId('worker-report-submit')).toBeNull()

    fireEvent.click(screen.getByTestId('worker-report-set-1')) // 第 2 套（index 1）
    expect(screen.getByTestId('worker-report-positions')).toBeTruthy()

    mockResolve.mockResolvedValue({ success: true, data: MAIN_VIEW })
    fireEvent.click(screen.getByTestId('worker-report-position-0'))
    await waitFor(() =>
      expect(mockResolve).toHaveBeenLastCalledWith('LEGACY-1', undefined, {
        setId: 'set-2',
        orderItemId: 'item-3',
      }),
    )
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
})
