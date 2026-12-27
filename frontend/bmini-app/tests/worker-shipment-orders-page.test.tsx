// case_ids: BM-025, BM-034, BM-036, BM-051, BM-061, BM-066
/**
 * 工人**待出库单**列表页（issue #7806 P1a；页面 = `src/pages/worker/shipment-orders/index.tsx`）
 *
 * 数据源 = `GET /api/worker/shipment/orders`（#7764 上线）。它只回「**本单全部成品已打包入库** +
 * 可发货状态」的订单，**列表按订单粒度**一行；出库单预览的「成品帘详情」按件展示入库标签号与仓位号
 * （issue #10122）。筛选仍是后端的事，端侧只渲染。
 *
 * ## 判据（每条都能单独变红）
 *
 * | # | 判据 | 红证（怎么让它单独变红） |
 * |---|---|---|
 * | ① | 🔴 **前端不筛、不补算**：服务端给多行订单 ⇒ 每单一行渲染；套数只显示订单总套数，不展示各套完工进度 | 页面里加一行 `items.filter(...)` ⇒ 行消失，红；把 `3 套` 改印成 `1/3 套` / `全完工` ⇒ 红 |
 * | ② | **空态 = 可行动文案**（说清「怎么才会有单」），且有稳定 testID | 把空态文案换成空串 / 只写「暂无」⇒ 红 |
 * | ③ | 🔴 **读不到 ≠ 空态**：读面失败渲染「失败 + 重试」，**不得**出现空态；点「重试」会再读一次 | 把失败也渲染成空态 ⇒ 红 |
 * | ④ | **截断不静默**：`scan.truncated=true` ⇒ 出「还有更多单未列出」 | 忽略 `truncated` ⇒ 红 |
 * | ⑤ | 🔴 **401 单独一态**：无工人会话 / 会话失效 ⇒ 引导「去登录工人身份」（跳 `WORKER_LOGIN_ROUTE`），而不是空态 / 失败态 | 把 401 当空态 ⇒ 红；不引导登录 ⇒ 红 |
 * | ⑥ | **内部值不上屏**：物流方式只显示 `logistics_type_label`（`express` / `logistics` 这类内部值一个都不许出现）；缺值印 `—` | 改印 `logistics_type` ⇒ 红 |
 */
import React from 'react'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'

jest.mock('@tarojs/taro', () => {
  // 真内存 storage：工人会话的**清除**必须能被读到（空实现会让「清了」与「没清」长得一样）
  const store: Record<string, any> = {}
  return {
    __esModule: true,
    default: {
      showToast: jest.fn(),
      showModal: jest.fn(),
      navigateTo: jest.fn(),
      redirectTo: jest.fn(),
      getStorageSync: jest.fn((key: string) => (key in store ? store[key] : '')),
      setStorageSync: jest.fn((key: string, value: any) => {
        store[key] = value
      }),
      removeStorageSync: jest.fn((key: string) => {
        delete store[key]
      }),
      getCurrentInstance: jest.fn(() => ({ router: { params: {} } })),
      __clearStorage: () => {
        Object.keys(store).forEach((key) => delete store[key])
      },
    },
    useDidShow: jest.fn(),
  }
})

jest.mock('../src/services/workerShipmentOrdersService', () => ({
  listReadyShipmentOrders: jest.fn(),
  completeOutboundOrder: jest.fn(),
}))

jest.mock('../src/services/workerService', () => ({
  fetchCurrentWorker: jest.fn(),
}))

// 成品出库单（50×70）打印：只经 `printRowsLabel`；通道与能力用替身钉住「不可用不点」。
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

import Taro, { useDidShow } from '@tarojs/taro'
import WorkerShipmentOrdersPage, { EMPTY_HINT } from '../src/pages/worker/shipment-orders/index'
import { buildShipLabelRows } from '../src/utils/labels/shipLabel'
import { completeOutboundOrder, listReadyShipmentOrders } from '../src/services/workerShipmentOrdersService'
import { fetchCurrentWorker } from '../src/services/workerService'
import { printRowsLabel } from '../src/utils/inbound/labelPrint'
import { createPrintTransport } from '../src/utils/inbound/terminalTransport'
import { probePrintCapability } from '../src/utils/inbound/printCapability'
import { WORKER_LOGIN_ROUTE } from '../src/utils/inbound/gaps'
import { clearWorkerSession, getWorkerSessionId, setWorkerSessionId } from '../src/utils/workerSession'

const mockComplete = completeOutboundOrder as jest.Mock
const mockList = listReadyShipmentOrders as jest.Mock
const mockFetch = fetchCurrentWorker as jest.Mock
const mockPrintRows = printRowsLabel as jest.Mock
const mockCreateTransport = createPrintTransport as jest.Mock
const mockProbe = probePrintCapability as jest.Mock

const WORKER = {
  session_id: 'sess-worker-1',
  worker_id: 'w-1',
  worker_no: 'G001',
  worker_name: '张三',
}

/** 全完工行（服务端正常形态）。 */
const READY_ROW = {
  order_id: 'o-1',
  order_no: '0901-000084',
  status: 'producing',
  status_label: '生产中',
  created_at: '2026-09-01T10:00:00+08:00',
  customer_name: '肖风伟',
  customer_phone: '13849944707',
  customer_address: '洛阳市涧西区珠江路 18 号 3 单元 502',
  logistics_type: 'logistics',
  logistics_type_label: '物流专线',
  logistics_company: '四季安',
  total_sets: 3,
  completed_sets: 3,
  processing_order_no: 'JG-20260901-001',
  remark: '样品货款 600 元',
  // 随货标识（issue #7856，服务端已下发）：成品出库单的帘种 / 安装信息行
  curtain_types: '布帘/纱帘',
  install_community: '珠江路小区',
  install_rooms: '客厅\n主卧',
}

/** 半完工行：服务端**不该**给（给了也照实渲染、不许前端偷偷修好或丢掉）。 */
const HALF_ROW = {
  ...READY_ROW,
  order_id: 'o-2',
  order_no: '0901-000085',
  completed_sets: 1,
  logistics_type: 'express',
  logistics_type_label: '快递',
  logistics_company: '顺丰',
}

function okPage(items: any[], scan: any = { limit: 200, truncated: false }) {
  return { success: true, data: { total: items.length, items, scan } }
}

function renderPage() {
  return render(<WorkerShipmentOrdersPage />)
}

describe('WorkerShipmentOrdersPage 待出库单列表（issue #7806 P1a）', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(Taro as any).__clearStorage()
    setWorkerSessionId(WORKER.session_id)
    mockFetch.mockResolvedValue({ success: true, data: WORKER })
    mockList.mockResolvedValue(okPage([READY_ROW]))
    mockComplete.mockResolvedValue({ success: true, data: { status: 'shipped' } })
    ;(Taro.showModal as jest.Mock).mockResolvedValue({ confirm: true, cancel: false })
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
    clearWorkerSession()
  })

  it('① 列表照服务端给的行渲染：每单一行，套数只显示订单套数（不显示各套完工进度）', async () => {
    mockList.mockResolvedValue(okPage([READY_ROW, HALF_ROW]))
    renderPage()

    await screen.findByTestId('shipment-orders-list')

    // 两行都在（前端不筛 —— 筛选是服务端按「全部成品在库」判定的事）
    expect(screen.getByTestId('shipment-orders-row-0')).toBeTruthy()
    expect(screen.getByTestId('shipment-orders-row-1')).toBeTruthy()
    expect(screen.getByTestId('shipment-orders-no-1').textContent).toContain('0901-000085')

    // 订单粒度：只显示总套数，不展示各套完工进度
    expect(screen.getByTestId('shipment-orders-sets-0').textContent).toContain('3 套')
    expect(screen.getByTestId('shipment-orders-sets-1').textContent).toContain('3 套')
    expect(screen.getByTestId('shipment-orders-sets-0').textContent).not.toContain('全完工')
    expect(screen.getByTestId('shipment-orders-sets-1').textContent).not.toContain('1/3')

    // 收货信息与物流类型：`物流类型标签 · 公司`
    expect(screen.getByTestId('shipment-orders-consignee-0').textContent).toContain('肖风伟')
    expect(screen.getByTestId('shipment-orders-consignee-0').textContent).toContain('13849944707')
    expect(screen.getByTestId('shipment-orders-address-0').textContent).toContain('洛阳市涧西区珠江路')
    expect(screen.getByTestId('shipment-orders-logistics-0').textContent).toContain('物流专线 · 四季安')
    expect(screen.getByTestId('shipment-orders-logistics-1').textContent).toContain('快递 · 顺丰')
  })

  it('F2 长收货人姓名：电话标签与号码成组，不被拆到两行（issue #10625）', async () => {
    mockList.mockResolvedValue(
      okPage([
        {
          ...READY_ROW,
          order_id: 'o-long-name',
          order_no: '0901-000099',
          customer_name: '验收-1225-V270选项优先-82989',
          customer_phone: '13900002636',
        },
      ]),
    )
    renderPage()

    await screen.findByTestId('shipment-orders-list')
    expect(screen.getByTestId('shipment-orders-consignee-0').textContent).toContain(
      '验收-1225-V270选项优先-82989',
    )
    expect(screen.getByTestId('shipment-orders-consignee-0').textContent).toContain('13900002636')

    // 电话标签和号码必须在同一个不可拆分的独立节点里；否则长姓名会把「电话：」留在上一行
    const phone = screen.getByTestId('shipment-orders-contact-phone-0')
    expect(phone.textContent).toContain('电话：13900002636')
    expect(phone.textContent).not.toContain('收货人')
    const name = screen.getByTestId('shipment-orders-contact-name-0')
    expect(name.textContent).toContain('收货人：验收-1225-V270选项优先-82989')
  })

  it('⓪ 计数行只说「待出库 N 单」——不再声称「全部套已完工」（#10071）', async () => {
    mockList.mockResolvedValue(okPage([]))
    renderPage()

    await screen.findByTestId('shipment-orders-empty')
    const count = screen.getByTestId('shipment-orders-count').textContent ?? ''
    expect(count).toContain('待出库 0 单')
    expect(count).not.toContain('全部套已完工')
    mockList.mockResolvedValue(okPage([READY_ROW]))
    renderPage()
    await screen.findByTestId('shipment-orders-list')
    const withRows = screen.getAllByTestId('shipment-orders-count')[1].textContent ?? ''
    expect(withRows).toContain('待出库 1 单')
    expect(withRows).not.toContain('全部套已完工')
  })

  it('⑥ 内部值不上屏 + 缺值印 —（不印 0 / 不猜「快递」）', async () => {
    mockList.mockResolvedValue(
      okPage([
        {
          ...READY_ROW,
          logistics_type: 'logistics',
          logistics_type_label: null,
          logistics_company: null,
          customer_name: '',
          customer_phone: null,
          customer_address: '   ',
        },
      ]),
    )
    renderPage()

    await screen.findByTestId('shipment-orders-list')
    const logistics = screen.getByTestId('shipment-orders-logistics-0').textContent ?? ''
    expect(logistics).toContain('—')
    expect(logistics).not.toContain('logistics')
    expect(logistics).not.toContain('express')
    expect(logistics).not.toContain('快递')

    expect(screen.getByTestId('shipment-orders-consignee-0').textContent).toContain('—')
    expect(screen.getByTestId('shipment-orders-address-0').textContent).toContain('—')
  })

  it('② 空态 = 可行动文案（说清怎么才会有单）', async () => {
    mockList.mockResolvedValue(okPage([]))
    renderPage()

    const empty = await screen.findByTestId('shipment-orders-empty')
    expect(empty.textContent).toContain(EMPTY_HINT)
    expect(EMPTY_HINT).toContain('全部成品打包入库后')
    expect(screen.queryByTestId('shipment-orders-list')).toBeNull()
  })

  it('③ 读不到 ≠ 空态：失败态出「重试」，点它再读一次', async () => {
    mockList.mockResolvedValueOnce({ success: false, message: '网络超时，请再按一次' })
    renderPage()

    const error = await screen.findByTestId('shipment-orders-error')
    expect(error.textContent).toContain('网络超时')
    // 🔴 失败**不得**渲染成空态（「没有单」与「读不到」是两个事实）
    expect(screen.queryByTestId('shipment-orders-empty')).toBeNull()

    mockList.mockResolvedValueOnce(okPage([READY_ROW]))
    fireEvent.click(screen.getByTestId('shipment-orders-retry'))
    await screen.findByTestId('shipment-orders-list')
    expect(mockList).toHaveBeenCalledTimes(2)
  })

  it('④ 截断不静默：truncated=true ⇒ 出「还有更多单未列出」', async () => {
    mockList.mockResolvedValue(okPage([READY_ROW], { limit: 200, truncated: true }))
    renderPage()

    const hint = await screen.findByTestId('shipment-orders-truncated')
    expect(hint.textContent).toContain('还有更多单未列出')
  })

  it('⑤ 未登录（本机无工人会话）⇒ 只渲染引导 + 「去登录工人身份」，不读列表', async () => {
    clearWorkerSession()
    renderPage()

    expect(await screen.findByTestId('shipment-orders-login-required')).toBeTruthy()
    expect(screen.queryByTestId('shipment-orders-list')).toBeNull()
    expect(screen.queryByTestId('shipment-orders-empty')).toBeNull()
    // 没有工人会话就不该打读面（省一次必 401 的请求）
    expect(mockList).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('shipment-orders-login'))
    expect(Taro.navigateTo).toHaveBeenCalledWith({ url: WORKER_LOGIN_ROUTE })
  })

  it('⑤ 读面回 401（会话失效）⇒ 清本机工人身份 + 引导登录，而不是空态 / 失败态', async () => {
    mockList.mockResolvedValue({ success: false, message: '尚未登录工人身份', statusCode: 401 })
    renderPage()

    expect(await screen.findByTestId('shipment-orders-login-required')).toBeTruthy()
    expect(screen.queryByTestId('shipment-orders-empty')).toBeNull()
    expect(screen.queryByTestId('shipment-orders-error')).toBeNull()
    expect(getWorkerSessionId()).toBeNull()

    fireEvent.click(screen.getByTestId('shipment-orders-login'))
    expect(Taro.navigateTo).toHaveBeenCalledWith({ url: WORKER_LOGIN_ROUTE })
  })

  it('页头：显示当前工人（取自服务端）+ 点「刷新」会再读一次', async () => {
    renderPage()

    await screen.findByTestId('shipment-orders-list')
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('shipment-orders-worker').textContent).toContain('张三')

    fireEvent.click(screen.getByTestId('shipment-orders-refresh'))
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2))
  })

  it('从子页返回自动重读列表（useDidShow，issue #10317）', async () => {
    let onShow: (() => void) | null = null
    ;(useDidShow as jest.Mock).mockImplementation((cb: () => void) => { onShow = cb })
    mockList.mockResolvedValueOnce(okPage([READY_ROW])).mockResolvedValueOnce(okPage([HALF_ROW]))
    renderPage()
    await screen.findByTestId('shipment-orders-list')
    await act(async () => { onShow?.() })
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2))
    expect(await screen.findByTestId('shipment-orders-row-0')).toBeTruthy()
  })

  it('⑦b 预览紧贴选中行（issue #10311）：点第一行插在 row-0 与 row-1 之间，点第二行移到 row-1 之后', async () => {
    mockList.mockResolvedValue(okPage([READY_ROW, HALF_ROW]))
    renderPage()
    await screen.findByTestId('shipment-orders-list')
    const list = screen.getByTestId('shipment-orders-list')

    fireEvent.click(screen.getByTestId('shipment-orders-label-0'))
    await screen.findByTestId('shipment-orders-label-preview')
    let html = list.innerHTML
    const i0 = html.indexOf('shipment-orders-row-0')
    const ip = html.indexOf('shipment-orders-label-preview')
    const i1 = html.indexOf('shipment-orders-row-1')
    expect(i0).toBeGreaterThanOrEqual(0)
    expect(ip).toBeGreaterThan(i0)
    expect(ip).toBeLessThan(i1)

    fireEvent.click(screen.getByTestId('shipment-orders-label-1'))
    await waitFor(() => {
      html = list.innerHTML
      expect(html.indexOf('shipment-orders-label-preview')).toBeGreaterThan(html.indexOf('shipment-orders-row-1'))
    })
    expect((html.match(/shipment-orders-label-preview/g) || []).length).toBe(1)
  })

  it('⑦ 成品出库单：预览 = /w/ 同一份行清单（含随货标识），打印走 printRowsLabel（50×70）', async () => {
    renderPage()
    await screen.findByTestId('shipment-orders-list')

    fireEvent.click(screen.getByTestId('shipment-orders-label-0'))
    const preview = await screen.findByTestId('shipment-orders-label-preview')
    expect(preview.textContent).toContain('成品出库单 · 0901-000084')
    // issue #8632：行内动作 / 打印按钮按**出库**口径命名（旧名「发货联」退场）
    expect(screen.getByTestId('shipment-orders-label-0').textContent).toContain('出库单')
    expect(screen.getByTestId('shipment-orders-label-print').textContent).toContain('打印成品出库单（50×70）')
    expect(preview.textContent).not.toContain('发货联')

    const rows = screen.getByTestId('shipment-orders-label-rows').textContent ?? ''
    for (const label of [
      '订单号',
      '收货人',
      '电话',
      '地址',
      '帘种',
      '安装小区',
      '安装位置',
      '物流类型',
      '物流公司',
      '下单日期',
      '套数',
      '备注',
    ]) {
      expect(rows).toContain(label)
    }
    expect(rows).toContain('布帘/纱帘')
    expect(rows).toContain('珠江路小区')
    expect(rows).toContain('物流专线')
    expect(rows).toContain('四季安')
    expect(rows).toContain('3 套')
    expect(rows).toContain('2026-09-01')

    fireEvent.click(screen.getByTestId('shipment-orders-label-print'))
    await waitFor(() => expect(mockPrintRows).toHaveBeenCalledTimes(1))
    const deps = mockPrintRows.mock.calls[0][0]
    expect(deps.capability.ok).toBe(true)
    expect(typeof deps.render).toBe('function')
    await waitFor(() =>
      expect(screen.getByTestId('shipment-orders-label-notice').textContent).toContain('已送出打印'),
    )
  })

  it('⑪ 出库完成按钮：点击调用整单出库端点 → 收起预览并重读列表（该单消失）', async () => {
    mockList.mockResolvedValueOnce(okPage([READY_ROW])).mockResolvedValueOnce(okPage([]))
    renderPage()
    await screen.findByTestId('shipment-orders-list')
    fireEvent.click(screen.getByTestId('shipment-orders-label-0'))
    await screen.findByTestId('shipment-orders-label-preview')

    const button = screen.getByTestId('shipment-orders-label-complete')
    expect(button.textContent).toContain('出库完成')
    fireEvent.click(button)

    await waitFor(() => expect(mockComplete).toHaveBeenCalledWith('o-1', expect.any(String)))
    expect(Taro.showModal).toHaveBeenCalledWith(expect.objectContaining({
      title: '确认出库完成',
      content: expect.stringContaining('0901-000084'),
    }))
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2))
    await screen.findByTestId('shipment-orders-empty')
    expect(screen.queryByTestId('shipment-orders-label-preview')).toBeNull()
  })

  it('⑪ 出库完成失败：留在预览并显示服务端原因（不冒充成功）', async () => {
    mockComplete.mockResolvedValueOnce({ success: false, message: '成品还没全部入库', statusCode: 422 })
    renderPage()
    await screen.findByTestId('shipment-orders-list')
    fireEvent.click(screen.getByTestId('shipment-orders-label-0'))
    await screen.findByTestId('shipment-orders-label-preview')

    fireEvent.click(screen.getByTestId('shipment-orders-label-complete'))
    await waitFor(() =>
      expect(screen.getByTestId('shipment-orders-label-notice').textContent).toContain('成品还没全部入库'),
    )
    expect(screen.getByTestId('shipment-orders-label-preview')).toBeTruthy()
    expect(mockList).toHaveBeenCalledTimes(1)
  })

  it('⑪-a 出库完成确认框点取消 ⇒ 零请求、预览仍在', async () => {
    ;(Taro.showModal as jest.Mock).mockResolvedValueOnce({ confirm: false, cancel: true })
    renderPage()
    await screen.findByTestId('shipment-orders-list')
    fireEvent.click(screen.getByTestId('shipment-orders-label-0'))
    await screen.findByTestId('shipment-orders-label-preview')

    fireEvent.click(screen.getByTestId('shipment-orders-label-complete'))
    await waitFor(() => expect(Taro.showModal).toHaveBeenCalled())
    expect(mockComplete).not.toHaveBeenCalled()
    expect(screen.getByTestId('shipment-orders-label-preview')).toBeTruthy()
  })

  it('⑪-b 出库完成失败后重试 ⇒ 同一单复用同一个幂等键（服务端回放，不重复出库）', async () => {
    mockComplete.mockResolvedValueOnce({ success: false, message: '出库失败，请重试' })
    mockComplete.mockResolvedValueOnce({ success: true, data: { status: 'shipped' } })
    mockList.mockResolvedValueOnce(okPage([READY_ROW])).mockResolvedValueOnce(okPage([]))
    renderPage()
    await screen.findByTestId('shipment-orders-list')
    fireEvent.click(screen.getByTestId('shipment-orders-label-0'))
    await screen.findByTestId('shipment-orders-label-preview')

    fireEvent.click(screen.getByTestId('shipment-orders-label-complete'))
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('shipment-orders-label-preview')).toBeTruthy()
    expect((Taro.showModal as jest.Mock).mock.calls.length).toBeGreaterThanOrEqual(1)

    fireEvent.click(screen.getByTestId('shipment-orders-label-complete'))
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(2))
    const firstKey = mockComplete.mock.calls[0][1]
    const secondKey = mockComplete.mock.calls[1][1]
    expect(firstKey).toBeTruthy()
    expect(secondKey).toBe(firstKey)
  })

  it('⑪-c 出库完成确认框失联 ⇒ 明确说没提交、零请求（不静默）', async () => {
    ;(Taro.showModal as jest.Mock).mockRejectedValueOnce(new Error('modal unavailable'))
    renderPage()
    await screen.findByTestId('shipment-orders-list')
    fireEvent.click(screen.getByTestId('shipment-orders-label-0'))
    await screen.findByTestId('shipment-orders-label-preview')

    fireEvent.click(screen.getByTestId('shipment-orders-label-complete'))
    await waitFor(() =>
      expect(screen.getByTestId('shipment-orders-label-notice').textContent).toContain('确认框没能弹出来'),
    )
    expect(mockComplete).not.toHaveBeenCalled()
    expect(screen.getByTestId('shipment-orders-label-preview')).toBeTruthy()
  })

  it('⑧ 成品出库单下单日期按 Asia/Shanghai 取日（16:30Z ⇒ 次日，不按 UTC 切）', async () => {
    mockList.mockResolvedValue(
      okPage([{ ...READY_ROW, created_at: '2026-09-01T16:30:00Z' }]),
    )
    renderPage()
    await screen.findByTestId('shipment-orders-list')
    fireEvent.click(screen.getByTestId('shipment-orders-label-0'))

    await screen.findByTestId('shipment-orders-label-preview')
    const rows = screen.getByTestId('shipment-orders-label-rows').textContent ?? ''
    expect(rows).toContain('2026-09-02')
    expect(rows).not.toContain('2026-09-01')
  })

  it('⑨ 可选附注缺值 ⇒ 成品出库单整行不印（不拿「帘种 —」白吃 50mm 版心）', async () => {
    mockList.mockResolvedValue(
      okPage([
        {
          ...READY_ROW,
          curtain_types: null,
          install_community: '  ',
          install_rooms: '',
          remark: '',
        },
      ]),
    )
    renderPage()
    await screen.findByTestId('shipment-orders-list')
    fireEvent.click(screen.getByTestId('shipment-orders-label-0'))

    await screen.findByTestId('shipment-orders-label-preview')
    const rows = screen.getByTestId('shipment-orders-label-rows').textContent ?? ''
    for (const optional of ['帘种', '安装小区', '安装位置', '备注']) {
      expect(rows).not.toContain(optional)
    }
  })

  it('⑩ 本机不能打印 ⇒ 成品出库单打印按钮 disabled + 先给可行动文案（不点了才失败）', async () => {
    mockProbe.mockReturnValueOnce({
      ok: false,
      reason: 'insecure-context',
      hint: '当前地址不是 HTTPS，手机不能直连打印机',
      readyHint: '',
    })
    renderPage()
    await screen.findByTestId('shipment-orders-list')
    fireEvent.click(screen.getByTestId('shipment-orders-label-0'))

    const button = await screen.findByTestId('shipment-orders-label-print')
    expect((button as any).disabled).toBe(true)
    expect(screen.getByTestId('shipment-orders-label-capability').textContent).toContain('HTTPS')
    fireEvent.click(button)
    expect(mockPrintRows).not.toHaveBeenCalled()
  })
  // ── 出库单预览：详情按件展示本单全部成品帘；列表与打印纸面仍订单粒度 ───────────────

  const CURTAIN_ROW = {
    ...READY_ROW,
    finished_curtains: [
      {
        set_no: '1',
        set_index: 1,
        product_name: '布帘',
        inbound_no: 'RK-20261218-0001',
        bin_code: 'A-01-03',
      },
      {
        set_no: '2',
        set_index: 2,
        product_name: '纱帘',
        inbound_no: null,
        bin_code: 'B-02-01',
      },
    ],
  }

  it('⑫ 出库单预览展示成品帘详情：全部成品帘的入库标签号与仓位号（缺值印 —）', async () => {
    mockList.mockResolvedValueOnce(okPage([CURTAIN_ROW]))
    renderPage()
    await screen.findByTestId('shipment-orders-list')

    fireEvent.click(screen.getByTestId('shipment-orders-label-0'))
    await screen.findByTestId('shipment-orders-label-preview')
    expect(screen.getByTestId('shipment-orders-label-curtains').textContent).toContain('成品帘详情')
    const first = screen.getByTestId('shipment-orders-curtain-0').textContent ?? ''
    expect(first).toContain('第 1 套 · 布帘')
    expect(first).toContain('入库标签号：RK-20261218-0001')
    expect(first).toContain('仓位号：A-01-03')
    const second = screen.getByTestId('shipment-orders-curtain-1').textContent ?? ''
    expect(second).toContain('第 2 套 · 纱帘')
    expect(second).toContain('入库标签号：—')
    expect(second).toContain('仓位号：B-02-01')
    // 列表行仍是订单粒度：明细只在选中行下方的预览里（issue #10311）
    expect(screen.getByTestId('shipment-orders-row-0').textContent).not.toContain('RK-20261218-0001')
  })

  it('⑬ 打印纸面仍不出现成品帘明细（入库标签号 / 仓位号 / 套号）', () => {
    const rows = buildShipLabelRows(CURTAIN_ROW)
    expect(rows.map((row) => row.label)).not.toContain('入库标签号')
    expect(rows.map((row) => row.label)).not.toContain('仓位号')
    expect(JSON.stringify(rows)).not.toContain('RK-20261218-0001')
    expect(JSON.stringify(rows)).not.toContain('A-01-03')
  })


  it('M24 首屏只发一次请求（useDidShow 与 mount 并发去重）；返回本页保留旧列表静默重读', async () => {
    let onShow: (() => void) | null = null
    ;(useDidShow as jest.Mock).mockImplementation((cb: () => void) => { onShow = cb })
    let releaseFirst: (value: any) => void = () => {}
    mockList.mockReturnValue(new Promise((resolve) => { releaseFirst = resolve }))
    renderPage()
    await act(async () => {})
    await act(async () => { onShow?.() })
    expect(mockList).toHaveBeenCalledTimes(1)
    await act(async () => { releaseFirst(okPage([READY_ROW])) })
    await screen.findByTestId('shipment-orders-list')

    let releaseSecond: (value: any) => void = () => {}
    mockList.mockReturnValue(new Promise((resolve) => { releaseSecond = resolve }))
    await act(async () => { onShow?.() })
    // 返回本页：loading 不出现、旧列表还在
    expect(screen.queryByTestId('shipment-orders-loading')).toBeNull()
    expect(screen.getByTestId('shipment-orders-list')).toBeTruthy()
    await act(async () => { releaseSecond(okPage([HALF_ROW])) })
    await waitFor(() =>
      expect(screen.getByTestId('shipment-orders-no-0').textContent).toContain('0901-000085'),
    )
    expect(mockList).toHaveBeenCalledTimes(2)
  })
})
