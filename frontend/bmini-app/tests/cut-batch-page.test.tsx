// case_ids: BM-089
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

jest.mock('../src/services/cutBatchService', () => {
  const actual = jest.requireActual('../src/services/cutBatchService')
  return {
    ...actual,
    fetchCutBatch: jest.fn(),
    reportCutBatch: jest.fn(),
  }
})

import Taro from '@tarojs/taro'
import WorkerCutBatchPage from '../src/pages/worker/cut-batch/index'
import { fetchCurrentWorker } from '../src/services/workerService'
import { fetchCutBatch, reportCutBatch } from '../src/services/cutBatchService'
import { setWorkerSessionId, clearWorkerSession } from '../src/utils/workerSession'
import { resolveScanLanding } from '../src/utils/scanInput'

const mockFetchWorker = fetchCurrentWorker as jest.Mock
const mockFetchCutBatch = fetchCutBatch as jest.Mock
const mockReport = reportCutBatch as jest.Mock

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
  sets: [
    {
      set_id: 'set-1',
      set_no: 'JG-20261223-0001-001',
      set_index: 1,
      status: 'pending',
      selectable: true,
      pending_count: 1,
      eligible_count: 1,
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
      cut_plan: [{ order_item_id: 'item-1', panel_length_m: 2.42, panel_count: 2 }],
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
})
