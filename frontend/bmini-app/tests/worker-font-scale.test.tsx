// case_ids: BM-088, BM-034, BM-078
/**
 * 工人端字体大小设置：页面集成判据（issue #10256）。
 *
 * ## 锁什么
 * 1. **工人首页**：已保存档位 ⇒ 根节点挂对应缩放类、入口显示当前档；
 *    入口选「大」⇒ 本机持久化 + 根节点**即时**换成 `font-scale--large`（无需重进页面）；
 *    取消选择 ⇒ 不改档位、不写存储。
 * 2. **扫码报工页**（用户点名的那一页）：已保存「大」⇒ 根节点挂 `font-scale--large`；
 *    入口选回「标准」⇒ 移除缩放类、存储写回 `standard`。
 *
 * 红证：把入口的 `setFontScale(picked.value)` 删掉 ⇒ 选「大」后存储与根类都不变（红）；
 * 把页面根 className 的 `fontScaleClass(...)` 删掉 ⇒ 初始档位断言红。
 */
import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

jest.mock('../src/services/workerService', () => ({
  fetchCurrentWorker: jest.fn(),
  fetchWorkerPages: jest.fn(),
  workerLogout: jest.fn(),
  workerLogin: jest.fn(),
}))

jest.mock('../src/services/productionService', () => ({
  scanResolve: jest.fn(),
  completeByScan: jest.fn(),
}))

jest.mock('../src/services/workerReworkService', () => ({
  reportRework: jest.fn(),
  listWorkerReworkOrders: jest.fn(),
}))

jest.mock('../src/services/workerShipmentOrdersService', () => ({
  listReadyShipmentOrders: jest.fn(),
}))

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
import WorkerHomePage from '../src/pages/worker/home/index'
import WorkerReportPage from '../src/pages/worker/report/index'
import { fetchCurrentWorker, fetchWorkerPages } from '../src/services/workerService'
import { scanResolve } from '../src/services/productionService'
import { listReadyShipmentOrders } from '../src/services/workerShipmentOrdersService'
import { listWorkerReworkOrders } from '../src/services/workerReworkService'
import { setWorkerSessionId } from '../src/utils/workerSession'
import { STORAGE_KEYS } from '../src/utils/constants'

const WORKER = {
  session_id: 'sess-font-scale',
  worker_id: 'w-1',
  worker_no: 'G001',
  worker_name: '张三',
}

const mockFetchWorker = fetchCurrentWorker as jest.Mock
const mockFetchPages = fetchWorkerPages as jest.Mock
const mockResolve = scanResolve as jest.Mock
const mockShipmentOrders = listReadyShipmentOrders as jest.Mock
const mockReworkOrders = listWorkerReworkOrders as jest.Mock
const mockActionSheet = (Taro as any).showActionSheet as jest.Mock

function storedScale(): any {
  return (Taro as any).__getStorage()[STORAGE_KEYS.FONT_SCALE]
}

function rootOf(container: HTMLElement, pageClass: string): Element | null {
  return container.querySelector(`.${pageClass}`)
}

function prepareMocks(): void {
  mockFetchWorker.mockResolvedValue({ success: true, data: WORKER })
  mockFetchPages.mockResolvedValue({
    pages: ['report', 'piecework', 'to_ship', 'rework'],
    unread: false,
    unauthorized: false,
  })
  mockShipmentOrders.mockResolvedValue({ success: true, data: { items: [] }, message: '' })
  mockReworkOrders.mockResolvedValue({ success: true, data: { orders: [] }, message: '' })
  mockResolve.mockResolvedValue({ success: false, message: '本用例不解析码' })
}

async function renderHome(): Promise<ReturnType<typeof render>> {
  const utils = render(<WorkerHomePage />)
  await screen.findByText('工号 G001')
  await act(async () => {})
  return utils
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(Taro as any).__clearStorage()
  setWorkerSessionId(WORKER.session_id)
  prepareMocks()
  mockActionSheet.mockResolvedValue({ tapIndex: 0 })
})

describe('工人端字体大小设置（issue #10256）', () => {
  it('工人首页：已保存「特大」⇒ 根节点挂缩放类，入口显示当前档', async () => {
    Taro.setStorageSync(STORAGE_KEYS.FONT_SCALE, 'xlarge')
    const { container } = await renderHome()
    await waitFor(() => {
      expect(rootOf(container, 'worker-home')?.className).toContain('font-scale--xlarge')
    })
    expect(screen.getByTestId('worker-home-font-scale').textContent).toContain('字体大小：特大')
  })

  it('工人首页：选「大」⇒ 本机写入 + 根节点即时切换 + 入口文案更新', async () => {
    const { container } = await renderHome()
    mockActionSheet.mockResolvedValueOnce({ tapIndex: 1 })

    await act(async () => {
      fireEvent.click(screen.getByTestId('worker-home-font-scale'))
    })

    expect(mockActionSheet).toHaveBeenCalledWith({ itemList: ['标准', '大', '特大'] })
    expect(storedScale()).toBe('large')
    await waitFor(() => {
      expect(rootOf(container, 'worker-home')?.className).toContain('font-scale--large')
    })
    expect(screen.getByTestId('worker-home-font-scale').textContent).toContain('字体大小：大')
  })

  it('工人首页：取消选择不改档位、不写存储', async () => {
    const { container } = await renderHome()
    mockActionSheet.mockRejectedValueOnce(new Error('showActionSheet:fail cancel'))

    await act(async () => {
      fireEvent.click(screen.getByTestId('worker-home-font-scale'))
    })

    expect(storedScale()).toBeUndefined()
    expect(rootOf(container, 'worker-home')?.className).not.toContain('font-scale--')
  })

  it('报工页：已保存「大」⇒ 根节点挂缩放类；选回「标准」⇒ 移除缩放类并写回存储', async () => {
    Taro.setStorageSync(STORAGE_KEYS.FONT_SCALE, 'large')
    const { container } = render(<WorkerReportPage />)
    await screen.findByText(/当前工人/)
    await act(async () => {})

    expect(rootOf(container, 'worker-report')?.className).toContain('font-scale--large')
    expect(screen.getByTestId('worker-report-font-scale').textContent).toContain('字体大小：大')

    mockActionSheet.mockResolvedValueOnce({ tapIndex: 0 })
    await act(async () => {
      fireEvent.click(screen.getByTestId('worker-report-font-scale'))
    })

    expect(storedScale()).toBe('standard')
    await waitFor(() => {
      expect(rootOf(container, 'worker-report')?.className).not.toContain('font-scale--')
    })
    expect(screen.getByTestId('worker-report-font-scale').textContent).toContain('字体大小：标准')
  })
})
