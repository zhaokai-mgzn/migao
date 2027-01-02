// case_ids: BM-089, PG-103
/**
 * 整单批量裁剪码 `/s/b/<加工单短码>` 的小程序批量页（issue #10453）。
 *
 * 这里锁住交互口径：列全部套、只报裁剪、默认勾可报项、扫码加载不写账、逐套取消、一次提交。
 */
import React from 'react'
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'

jest.mock('@tarojs/taro', () => {
  const store: Record<string, any> = {}
  return {
    __esModule: true,
    default: {
      showToast: jest.fn(),
      navigateTo: jest.fn(),
      redirectTo: jest.fn(),
      navigateBack: jest.fn(),
      scanCode: jest.fn(),
      getCurrentInstance: jest.fn(() => ({ router: { path: '/pages/worker/cut-batch/index', params: { t: '7K3M9QP2' } } })),
      getEnterOptionsSync: jest.fn(() => ({ query: {}, scene: 0 })),
      getStorageSync: jest.fn((key: string) => (key in store ? store[key] : '')),
      setStorageSync: jest.fn((key: string, value: any) => {
        store[key] = value
      }),
      removeStorageSync: jest.fn((key: string) => {
        delete store[key]
      }),
      __clearStorage: () => Object.keys(store).forEach((key) => delete store[key]),
    },
    useDidShow: jest.fn(),
  }
})

jest.mock('../src/components/WorkerScanBar', () => ({ WorkerScanBar: () => null }))
jest.mock('../src/components/WorkerBackLink', () => ({ WorkerBackLink: () => null }))
jest.mock('../src/components/privacy/PrivacyPopup', () => ({
  __esModule: true,
  default: () => null,
}))

jest.mock('../src/services/workerService', () => ({
  fetchCurrentWorker: jest.fn(),
  workerLogin: jest.fn(),
}))

jest.mock('../src/services/workerProductionBatchService', () => ({
  searchBatchCandidates: jest.fn(),
}))

jest.mock('../src/services/cutBatchService', () => {
  const actual = jest.requireActual('../src/services/cutBatchService')
  return {
    ...actual,
    fetchCutBatch: jest.fn(),
    reportCutBatch: jest.fn(),
    reportFullRollOutbound: jest.fn(),
  }
})

import Taro from '@tarojs/taro'
import WorkerCutBatchPage from '../src/pages/worker/cut-batch/index'
import { fetchCurrentWorker } from '../src/services/workerService'
import { fetchCutBatch, reportCutBatch, reportFullRollOutbound } from '../src/services/cutBatchService'
import { searchBatchCandidates } from '../src/services/workerProductionBatchService'
import { setWorkerSessionId, clearWorkerSession } from '../src/utils/workerSession'
import { resolveScanLanding } from '../src/utils/scanInput'

const mockFetchWorker = fetchCurrentWorker as jest.Mock
const mockFetchCutBatch = fetchCutBatch as jest.Mock
const mockReport = reportCutBatch as jest.Mock
const mockReportFullRoll = reportFullRollOutbound as jest.Mock
const mockSearchBatch = searchBatchCandidates as jest.Mock

const WORKER = {
  session_id: 'sess-1',
  worker_id: 'w-1',
  worker_no: 'G001',
  worker_name: '张三',
}

const DATA = {
  processing_order_id: 'po-1',
  processing_order_no: 'JG-20261223-0001',
  order_id: 'order-1',
  order_no: '261228-0002',
  customer_name: '验收-1228-成品帘10套-重建',
  created_by_name: '评测管理员',
  sets: [
    {
      set_id: 'set-1',
      set_no: 'JG-20261223-0001-001',
      set_index: 1,
      status: 'pending',
      selectable: true,
      pending_count: 1,
      eligible_count: 1,
      items: [
        {
          order_item_id: 'item-1',
          position_name: '遮光窗帘 米白',
          product_name: '遮光窗帘',
          product_code: 'EVAL-BLK-28',
          color_name: '米白',
          width: 1.5,
          height: 2.8,
          fee_combination_items: ['定型', '韩褶', '接高布带'],
          special_options: ['余料带回-布', '布绑带'],
          batch_no: 'PC-261227-002',
        },
      ],
      cut_operations: [
        {
          operation_id: 'op-1',
          logical_name: '裁剪',
          position_kind: '布帘',
          position: '布帘',
          order_item_id: 'item-1',
          qty: 10,
          done_qty: 0,
          unit: '米',
          eligible: true,
          worker_allowed: true,
          batch_required: true,
          batch_no: 'PC-1',
          batch_candidates: [],
        },
      ],
    },
    {
      set_id: 'set-2',
      set_no: 'JG-20261223-0001-002',
      set_index: 2,
      status: 'done',
      selectable: false,
      pending_count: 0,
      eligible_count: 0,
      cut_operations: [
        {
          operation_id: 'op-2',
          logical_name: '裁剪',
          position_kind: '窗帘',
          position: '纱帘',
          order_item_id: 'item-2',
          qty: 5,
          done_qty: 5,
          unit: '米',
          eligible: false,
          worker_allowed: true,
          batch_required: false,
        },
      ],
    },
  ],
  summary: {
    total_sets: 2,
    cut_sets: 2,
    pending_sets: 1,
    completed_sets: 1,
    selectable_sets: 1,
    eligible_operations: 1,
  },
  worker_operations: [],
}

function response<T>(data: T) {
  return { success: true, data }
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(Taro as any).__clearStorage?.()
  mockFetchWorker.mockResolvedValue(response(WORKER))
  mockFetchCutBatch.mockResolvedValue(response(DATA))
  mockReport.mockResolvedValue(response({ reported_sets: 1, reported_operations: 1, items: [] }))
  mockReportFullRoll.mockResolvedValue(
    response({ outbound_no: 'CK-270102-001', registered_rolls: 2, batches: [] }),
  )
  mockSearchBatch.mockResolvedValue({ success: true, data: { batch_candidates: [] } })
})

afterEach(() => {
  cleanup()
  clearWorkerSession()
})

describe('整单批量裁剪页（issue #10453）', () => {
  it('扫码入口：/s/b/<短码> 识别为整单批量码，不误当部位码', () => {
    expect(resolveScanLanding({ q: encodeURIComponent('https://app.cytda.com/s/b/7K3M9QP2') })).toEqual({
      kind: 'cut_batch',
      code: '7K3M9QP2',
      from: 'link-qr-batch',
    })
    expect(resolveScanLanding({ text: 'https://app.cytda.com/s/b/7K3M9QP2' }).kind).toBe('cut_batch')
    expect(resolveScanLanding({ text: 'https://app.cytda.com/s/7K3M9QP2' }).kind).toBe('report')
  })

  it('#10700 通用整单报工：展示客户/订单号/制单人，套行展示商品/尺寸/加工项/特殊选项/布料批次号', async () => {
    setWorkerSessionId('sess-1')
    render(<WorkerCutBatchPage />)

    await waitFor(() => expect(screen.getByTestId('cut-batch-summary')).toBeTruthy())
    expect(screen.getByTestId('cut-batch-page').textContent).toContain('整单报工')
    expect(screen.getByTestId('cut-batch-page').textContent).not.toContain('本单裁剪')
    expect(screen.getByTestId('cut-batch-page').textContent).not.toContain('要报工的裁剪')
    expect(screen.getByTestId('cut-batch-page').textContent).not.toContain('读取裁剪清单失败')
    expect(screen.getByTestId('cut-batch-page').textContent).not.toContain('实际裁剪批次')
    expect(screen.getByTestId('cut-batch-order-info').textContent).toContain('261228-0002')
    expect(screen.getByTestId('cut-batch-order-info').textContent).toContain('验收-1228-成品帘10套-重建')
    expect(screen.getByTestId('cut-batch-order-info').textContent).toContain('评测管理员')
    const item = screen.getByTestId('cut-batch-item-1-item-1').textContent
    expect(item).toContain('遮光窗帘 米白')
    expect(item).toContain('1.5 × 2.8 米')
    expect(item).toContain('定型、韩褶、接高布带')
    expect(item).toContain('余料带回-布、布绑带')
    expect(item).toContain('PC-261227-002')
  })

  it('已登录：列全部套，只把可报项默认勾上；加载不写账；逐套调整后一次批量提交', async () => {
    setWorkerSessionId('sess-1')
    render(<WorkerCutBatchPage />)

    await waitFor(() => expect(screen.getByTestId('cut-batch-summary')).toBeTruthy())
    expect(mockFetchCutBatch).toHaveBeenCalledWith('7K3M9QP2')
    expect(mockReport).not.toHaveBeenCalled()
    expect(screen.getByTestId('cut-batch-selected-count').textContent).toContain('已选 1 套 / 1 项')
    expect((screen.getByTestId('cut-batch-set-toggle-2') as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(screen.getByTestId('cut-batch-set-toggle-1'))
    expect(screen.getByTestId('cut-batch-selected-count').textContent).toContain('已选 0 套 / 0 项')
    expect((screen.getByTestId('cut-batch-submit') as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(screen.getByTestId('cut-batch-set-toggle-1'))
    fireEvent.click(screen.getByTestId('cut-batch-submit'))
    await waitFor(() => expect(mockReport).toHaveBeenCalledTimes(1))
    expect(mockReport).toHaveBeenCalledWith(
      '7K3M9QP2',
      ['set-1'],
      { 'op-1': 'PC-1' },
      expect.any(String),
    )
    expect(await screen.findByTestId('cut-batch-success')).toBeTruthy()
  })

  it('批次必填未确认 ⇒ 提交禁用；输入实际批次后才可提交', async () => {
    setWorkerSessionId('sess-1')
    const missing = JSON.parse(JSON.stringify(DATA))
    missing.sets[0].cut_operations[0].batch_no = ''
    mockFetchCutBatch.mockResolvedValue(response(missing))
    render(<WorkerCutBatchPage />)

    await waitFor(() => expect(screen.getByTestId('cut-batch-submit')).toBeTruthy())
    expect((screen.getByTestId('cut-batch-submit') as HTMLButtonElement).disabled).toBe(true)

    fireEvent.change(screen.getByTestId('cut-batch-batch-input-op-1'), {
      target: { value: 'PC-actual' },
    })
    expect((screen.getByTestId('cut-batch-submit') as HTMLButtonElement).disabled).toBe(false)
  })

  it('批次候选只在输入搜索后出现（服务端同 SKU 模糊找），点选填入后收起（issue #10798）', async () => {
    setWorkerSessionId('sess-1')
    const withCandidates = JSON.parse(JSON.stringify(DATA))
    withCandidates.sets[0].cut_operations[0].batch_candidates = [
      { batch_no: 'PC-1', remaining_meters: 12, enough: true },
      { batch_no: 'PC-OTHER', remaining_meters: 1.5, enough: false },
    ]
    mockFetchCutBatch.mockResolvedValue(response(withCandidates))
    mockSearchBatch.mockImplementation(async (_operationId: string, keyword: string) => ({
      success: true,
      data: {
        batch_candidates: [
          { batch_no: 'PC-1', remaining_meters: 12, enough: true },
          { batch_no: 'PC-OTHER', remaining_meters: 12, enough: true },
        ].filter((candidate) => candidate.batch_no.toLowerCase().includes(keyword.toLowerCase())),
      },
    }))
    render(<WorkerCutBatchPage />)

    await waitFor(() => expect(screen.getByTestId('cut-batch-batch-input-op-1')).toBeTruthy())
    // 未点击输入框 ⇒ 不展示候选，也不触发搜索
    expect(screen.queryByTestId('cut-batch-batch-candidates-op-1')).toBeNull()
    expect(mockSearchBatch).not.toHaveBeenCalled()

    // 点击输入框 ⇒ 先展示满足条件的批次（空关键词 = 前 8 条）
    fireEvent.focus(screen.getByTestId('cut-batch-batch-input-op-1'))
    await waitFor(() => expect(mockSearchBatch).toHaveBeenCalledWith('op-1', ''))
    expect((await screen.findByTestId('cut-batch-batch-candidates-op-1')).textContent).toContain('PC-1')

    fireEvent.change(screen.getByTestId('cut-batch-batch-input-op-1'), { target: { value: 'ZZZ' } })
    await waitFor(() => expect(mockSearchBatch).toHaveBeenCalledWith('op-1', 'ZZZ'))
    await screen.findByTestId('cut-batch-batch-no-match-op-1')
    expect(screen.getByTestId('cut-batch-batch-no-match-op-1').textContent).toContain('没有匹配')
    expect(screen.queryByTestId('cut-batch-batch-candidates-op-1')).toBeNull()

    fireEvent.change(screen.getByTestId('cut-batch-batch-input-op-1'), { target: { value: 'other' } })
    await waitFor(() => expect(mockSearchBatch).toHaveBeenCalledWith('op-1', 'other'))
    const list = await screen.findByTestId('cut-batch-batch-candidates-op-1')
    expect(list.textContent).toContain('PC-OTHER')
    expect(list.textContent).not.toContain('PC-1 ')

    fireEvent.click(screen.getByTestId('cut-batch-batch-candidate-op-1-0'))
    expect((screen.getByTestId('cut-batch-batch-input-op-1') as any).value).toBe('PC-OTHER')
    expect(screen.queryByTestId('cut-batch-batch-candidates-op-1')).toBeNull()

    // 再点输入框 ⇒ 重新展示候选；失焦 ⇒ 收起
    fireEvent.focus(screen.getByTestId('cut-batch-batch-input-op-1'))
    expect((await screen.findByTestId('cut-batch-batch-candidates-op-1')).textContent).toContain('PC-1')
    fireEvent.blur(screen.getByTestId('cut-batch-batch-input-op-1'))
    await waitFor(() =>
      expect(screen.queryByTestId('cut-batch-batch-candidates-op-1')).toBeNull())
  })

  it('F12 没读到整单码不假设微信（issue #10631）', async () => {
    ;(Taro.getCurrentInstance as jest.Mock).mockReturnValueOnce({
      router: { path: '/pages/worker/cut-batch/index', params: {} },
    })
    setWorkerSessionId('sess-1')
    render(<WorkerCutBatchPage />)
    const error = await screen.findByTestId('cut-batch-error')
    expect(error.textContent).toContain('请重新扫加工单上的二维码')
    expect(error.textContent).not.toContain('微信')
  })

  it('失效 / 不匹配的整单码（404）⇒ 中文可行动文案 + 重试，不是 raw Request failed with status 404', async () => {
    const { CUT_BATCH_NOT_FOUND_HINT } = jest.requireActual('../src/services/cutBatchService')
    setWorkerSessionId('sess-1')
    mockFetchCutBatch.mockResolvedValue({
      success: false,
      statusCode: 404,
      message: CUT_BATCH_NOT_FOUND_HINT,
    })
    render(<WorkerCutBatchPage />)

    const error = await screen.findByTestId('cut-batch-error')
    expect(error.textContent).toContain('没找到这张加工单')
    expect(error.textContent).not.toContain('Request failed')
    expect(error.textContent).not.toMatch(/status 404/)
    expect(screen.getByText('重试')).toBeTruthy()
  })

  it('#11062 整卷单：复用整单码页，逐卷选批次后登记出库；不出现裁剪/计件报工', async () => {
    setWorkerSessionId('sess-1')
    mockFetchCutBatch.mockResolvedValue(response({
      processing_order_id: 'po-roll',
      processing_order_no: 'JG-20270102-0001',
      order_id: 'order-roll',
      order_no: '270102-0001',
      customer_name: '整卷客户',
      created_by_name: '文员',
      order_kind: 'outbound',
      mode: 'full_roll',
      sets: [],
      summary: { total_sets: 0, pending_sets: 0, completed_sets: 0 },
      full_roll_items: [
        {
          order_item_id: 'item-roll-1',
          product_name: '遮光布',
          sku: 'BLK-01',
          quantity: 140,
          roll_count: 2,
          roll_length_m: 70,
          candidates: [
            { batch_no: 'PC-1', remaining_meters: 200, roll_length_m: 70 },
            { batch_no: 'PC-2', remaining_meters: 80, roll_length_m: 70 },
          ],
          outbound_batches: [],
        },
      ],
      outbound_registered: false,
    }))
    render(<WorkerCutBatchPage />)

    const submit = await screen.findByTestId('full-roll-submit')
    expect((submit as any).disabled).toBe(true)
    expect(screen.getByTestId('full-roll-order-no').textContent).toContain('面料单 JG-20270102-0001')
    expect(screen.getByTestId('cut-batch-page').textContent).not.toContain('批量报工')
    expect(screen.getByTestId('cut-batch-page').textContent).not.toContain('裁剪')

    fireEvent.change(screen.getByTestId('full-roll-batch-input-item-roll-1-0'), { target: { value: 'PC-1' } })
    fireEvent.change(screen.getByTestId('full-roll-batch-input-item-roll-1-1'), { target: { value: 'PC-2' } })
    expect((screen.getByTestId('full-roll-submit') as any).disabled).toBe(false)
    fireEvent.click(screen.getByTestId('full-roll-submit'))

    await waitFor(() => expect(mockReportFullRoll).toHaveBeenCalledWith('7K3M9QP2', [
      { order_item_id: 'item-roll-1', batch_no: 'PC-1' },
      { order_item_id: 'item-roll-1', batch_no: 'PC-2' },
    ]))
    expect((await screen.findByTestId('full-roll-success')).textContent).toContain('CK-270102-001')
  })

  it('#11062 混合单：同一张面料单同时展示散剪裁剪与整卷批次出库', async () => {
    setWorkerSessionId('sess-1')
    mockFetchCutBatch.mockResolvedValue(response({
      ...DATA,
      mode: 'mixed',
      full_roll_items: [
        {
          order_item_id: 'item-roll-1',
          product_name: '整卷遮光布',
          sku: 'BLK-RO',
          quantity: 70,
          roll_count: 1,
          roll_length_m: 70,
          candidates: [{ batch_no: 'PC-RO', remaining_meters: 100, roll_length_m: 70 }],
        },
      ],
      outbound_registered: false,
    }))
    render(<WorkerCutBatchPage />)

    expect(await screen.findByTestId('full-roll-summary')).toBeTruthy()
    expect(screen.getByTestId('cut-batch-summary')).toBeTruthy()
    expect(screen.getByTestId('cut-batch-op-op-1')).toBeTruthy()
    expect(screen.getByTestId('full-roll-batch-input-item-roll-1-0')).toBeTruthy()
  })
})
