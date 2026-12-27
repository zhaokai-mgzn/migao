// case_ids: BM-014, BM-015, BM-025, MC-158
/**
 * 工人工作台**入口显隐**判据（issue #7812）—— 商家反馈「后台勾了菜单，工人端没变」。
 *
 * ## 判据（每条都能单独变红）
 *
 * | # | 判据 | 红证 |
 * |---|---|---|
 * | ① | 只开 `rework` ⇒ 出现「返工记录」、**不出现**「拍照发货」；拍照入库 / 补打入库标签（issue #8337 起**有键**）未勾 ⇒ **不出现**；勾上才出现 | 把入口写成无条件渲染（恒显示）⇒ 红 |
 * | ② | `pages` 空数组 ⇒ **fail-open 全开** | 空数组按「全关」⇒ 红 |
 * | ③ | 读不到（`unread`）⇒ 全开 + **一句显式提示** | 静默全开 / 静默全关 ⇒ 红 |
 * | ④ | 401 ⇒ 回未登录态、**不渲染任何功能卡** | 把 401 当「读不到」⇒ 卡片照旧出现 ⇒ 红 |
 *
 * ⑤ 「待出库单」只跟 **`to_ship`** 走（与「拍照发货」的 `shipment` **分开**，issue #7814）：
 *    只开 `shipment` ⇒ 不出现「待出库单」；开 `to_ship` ⇒ 出现。
 *
 * ⑥ 🔴 **`report` 键不再发射菜单入口**（issue #7920，2026-10-27 用户裁定「把工人菜单页面的扫码报工
 *    菜单移除掉」）：只开 `report` ⇒ 工人功能里**一个入口都不多**。
 *    🔴 2026-12-17（#10022）扫码回到**页面顶部常驻主按钮**（不是菜单行卡，也不受本菜单门控）⇒
 *    本判据只钉**菜单**，顶部扫码由 `worker-home-page.test.tsx` 钉。
 *
 * ⑦ 🔴 **「发货标签」入口已退场**（issue #8632，2026-11-04 用户逐字「发货标签和待发货单应该做成一个菜单」）：
 *    `shipment` 只发射「拍照发货」一条；打 50×70 那张纸的动作在「待出库单」每行里（`to_ship`）。
 *    把那张卡写回工作台 ⇒ 判据 ①反向 里的 `queryByText('发货标签') === null` 当场红。
 */
import React from 'react'
import { cleanup, render, screen, fireEvent, waitFor, act } from '@testing-library/react'

jest.mock('@tarojs/taro', () => {
  const store: Record<string, any> = {}
  return {
    __esModule: true,
    default: {
      showToast: jest.fn(),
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

jest.mock('../src/services/workerService', () => ({
  fetchCurrentWorker: jest.fn(),
  fetchWorkerPages: jest.fn(),
  workerLogout: jest.fn(),
}))

// issue #7921：入口上的待处理数 = 两个既有只读列表端点的行数
jest.mock('../src/services/workerShipmentOrdersService', () => ({
  listReadyShipmentOrders: jest.fn(),
}))
jest.mock('../src/services/workerReworkService', () => ({
  listWorkerReworkOrders: jest.fn(),
}))

import Taro from '@tarojs/taro'
import WorkerHomePage from '../src/pages/worker/home/index'
import { fetchCurrentWorker, fetchWorkerPages, workerLogout } from '../src/services/workerService'
import { listReadyShipmentOrders } from '../src/services/workerShipmentOrdersService'
import { listWorkerReworkOrders } from '../src/services/workerReworkService'
import { setWorkerSessionId } from '../src/utils/workerSession'

const WORKER = {
  session_id: 'sess-worker-1',
  worker_id: 'w-1',
  worker_no: 'G001',
  worker_name: '张三',
}
const mockFetch = fetchCurrentWorker as jest.Mock
const mockPages = fetchWorkerPages as jest.Mock
const mockLogout = workerLogout as jest.Mock
const mockShipmentOrders = listReadyShipmentOrders as jest.Mock
const mockReworkOrders = listWorkerReworkOrders as jest.Mock

/**
 * 带**收窄后**菜单渲染 —— 菜单开关是异步读回的（issue #7923），断言必须等**收敛事件**。
 *
 * promise 由测试持有，`release` 在 `act` 内推进 ⇒ state 更新与重渲染在 `act` 返回前完成，
 * 断言读到的一定是收窄之后的那一版（不是 `waitFor` 碰运气，更不是 `sleep`）。
 * 本文件末尾「⏱ 菜单开关晚到」用例就是这个机制的行为面红钉（先 fail-open、读到后收敛）。
 */
async function renderWithPages(pages: string[] | null, unread = false) {
  setWorkerSessionId(WORKER.session_id)
  mockFetch.mockResolvedValue({ success: true, data: WORKER })
  let release: (value: any) => void = () => {}
  mockPages.mockReturnValue(
    new Promise((resolve) => {
      release = resolve
    }),
  )
  render(<WorkerHomePage />)
  await screen.findByText('工号 G001')
  await act(async () => {
    release({ pages, unread, unauthorized: false })
  })
  return screen
}

describe('工人工作台入口按「工人端菜单」显隐（issue #7812）', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(Taro as any).__clearStorage()
    mockLogout.mockResolvedValue(undefined)
    mockShipmentOrders.mockResolvedValue({ success: true, data: { items: [] }, message: '' })
    mockReworkOrders.mockResolvedValue({ success: true, data: { orders: [] }, message: '' })
  })

  it('① 只开 rework ⇒ 有「返工记录」，没有「拍照发货」；两个入库入口（issue #8337 起有键）未勾 ⇒ **不出现**', async () => {
    await renderWithPages(['rework'])

    expect(screen.getByText('返工记录')).toBeTruthy()
    expect(screen.queryByText('拍照发货')).toBeNull()
    // 🔴 issue #8337：`inbound` / `reprint` 已进闭词表，未勾 ⇒ 入口不渲染（改前是「无键、恒显示」，
    //    那正是车位工也看得见入库的原因）。把这两条写回无条件渲染 ⇒ 本断言当场红。
    expect(screen.queryByText('拍照入库')).toBeNull()
    expect(screen.queryByText('补打入库标签')).toBeNull()
  })

  it('①′ 勾上 `inbound` / `reprint` ⇒ 两个入库入口出现（判据 ① 的正面；仓管岗位默认就带这两项 + 库存修正）', async () => {
    await renderWithPages(['inbound', 'reprint', 'stock'])

    expect(screen.getByText('拍照入库')).toBeTruthy()
    expect(screen.getByText('补打入库标签')).toBeTruthy()
    // 没勾的仍不出现（不是「勾一条 ⇒ 全开」）
    expect(screen.queryByText('拍照发货')).toBeNull()
    expect(screen.queryByText('返工记录')).toBeNull()
  })

  it('①反向 全开（默认集合）⇒ 返工记录与拍照发货都在', async () => {
    await renderWithPages(['rework', 'shipment'])
    expect(screen.getByText('返工记录')).toBeTruthy()
    expect(screen.getByText('拍照发货')).toBeTruthy()
    // 🔴 issue #8632：`shipment` 只剩**一个**入口（拍照发货）—— 原「发货标签」那张卡已删除，
    //    它的能力（打 50×70 那张纸）就在「待出库单」每一行里。把那张卡写回来 ⇒ 本断言当场红。
    expect(screen.queryByText('发货标签')).toBeNull()
  })

  it('⑥ `report` 键不再发射入口（扫码报工菜单已移除，扫码由微信 / 手机相机承担）', async () => {
    await renderWithPages(['report'])

    expect(screen.queryByText('扫码报工')).toBeNull()
    // issue #8337：`inbound` / `reprint` 已是页面键 ⇒ 未勾就不出现（不再「无键恒显示」）
    expect(screen.queryByText('拍照入库')).toBeNull()
    expect(screen.queryByText('补打入库标签')).toBeNull()
    // 也不许退回成「全部入口」：受键控制的那几条都不在
    expect(screen.queryByText('拍照发货')).toBeNull()
    expect(screen.queryByText('待出库单')).toBeNull()
    expect(screen.queryByText('返工记录')).toBeNull()
    // issue #7934：我的计件由 `piecework` 键控制，`report` 开着不等于它开着
    expect(screen.queryByText('我的计件')).toBeNull()
  })

  it('⑤ 待出库单只跟 `to_ship` 走：只开 shipment 时**不出现**（两个能力分开勾）', async () => {
    await renderWithPages(['report', 'shipment'])
    expect(screen.getByText('拍照发货')).toBeTruthy()
    expect(screen.queryByText('待出库单')).toBeNull()
  })

  it('⑤反向 开 `to_ship` ⇒ 出现待出库单（默认集合里就有它）', async () => {
    await renderWithPages(['report', 'shipment', 'to_ship'])
    expect(screen.getByText('待出库单')).toBeTruthy()
  })

  it('⑧ P2b 两条读面各有入口，且各跟自己的页面键走（裁床 = `cut_calc`；质检 = `inspect`）', async () => {
    // 只开裁床键 ⇒ 只有裁高计算；精裁清单已随 #10633 从工人端移除；质检记录**不**出现（inspect 是另一档、逐人开）
    await renderWithPages(['cut_calc'])
    expect(screen.getByText('裁高计算')).toBeTruthy()
    expect(screen.queryByText('精裁清单')).toBeNull()
    expect(screen.queryByText('质检记录')).toBeNull()
    cleanup()

    // 只开质检键 ⇒ 只有质检记录；裁床入口不出现
    await renderWithPages(['inspect'])
    expect(screen.getByText('质检记录')).toBeTruthy()
    expect(screen.queryByText('裁高计算')).toBeNull()
    expect(screen.queryByText('精裁清单')).toBeNull()
  })

  it('⑧反向 两条读面入口都指向各自页面（入口可达性由 page-entry-reachability 的 L3 再核一遍）', async () => {
    await renderWithPages(['cut_calc', 'inspect'])
    for (const label of ['裁高计算', '质检记录']) {
      fireEvent.click(screen.getByText(label))
    }
    const urls = (Taro.navigateTo as jest.Mock).mock.calls.map((call) => call[0].url as string)
    expect(urls).toEqual([
      '/pages/worker/cut-calc/index',
      '/pages/worker/quality/index',
    ])
  })

  it('⑨ 终端壳里「裁高计算」进机台页（扫码枪只在机台页生效），非终端仍进只读页（issue #10431）', async () => {
    const { CUT_CALC_MACHINE_HREF } = await import('../src/utils/inbound/gaps')
    expect(CUT_CALC_MACHINE_HREF).toBe('./report/machine.html')

    await renderWithPages(['cut_calc'])
    // 终端壳标志：原生宿主对象在页面首帧就在（见 utils/platform.ts isTerminalShell）
    ;(window as any).MigaoHost = { postMessage: jest.fn() }
    try {
      fireEvent.click(screen.getByText('裁高计算'))
      expect(Taro.navigateTo).not.toHaveBeenCalledWith({ url: '/pages/worker/cut-calc/index' })
    } finally {
      delete (window as any).MigaoHost
    }
  })

  it('⑦ 我的计件只跟 `piecework` 走（issue #7934：入口从报工详情页搬到本菜单）', async () => {
    await renderWithPages(['piecework'])
    expect(screen.getByText('我的计件')).toBeTruthy()
    // 没开的照旧不出现（不是「一条开 ⇒ 全开」）
    expect(screen.queryByText('返工记录')).toBeNull()
    expect(screen.queryByText('拍照发货')).toBeNull()
    expect(screen.queryByText('待出库单')).toBeNull()
    // issue #8337：两个入库入口同样由页面键门控（未勾 ⇒ 不出现）
    expect(screen.queryByText('拍照入库')).toBeNull()
    expect(screen.queryByText('补打入库标签')).toBeNull()
  })

  it('② 空数组 ⇒ fail-open 全开（不能因为「一份空配置」把活挡掉）', async () => {
    await renderWithPages([])
    expect(screen.getByText('返工记录')).toBeTruthy()
    expect(screen.getByText('拍照发货')).toBeTruthy()
    expect(screen.getByText('待出库单')).toBeTruthy()
    expect(screen.getByText('拍照入库')).toBeTruthy()
    // 我的计件（issue #7934）在默认集合里 ⇒ fail-open 时也在
    expect(screen.getByText('我的计件')).toBeTruthy()
    // 空数组 = 全开，但**没有**「扫码报工」这条入口（它已从菜单移除，不是被收窄）
    expect(screen.queryByText('扫码报工')).toBeNull()
    // 🔴 issue #10139：质检是逐人授予的能力页（同时是服务端准入）⇒ fail-open **不包括**它
    expect(screen.queryByText('质检记录')).toBeNull()
  })

  it('③ 读不到 ⇒ 全开 + 一句显式提示（不说话的全开等于静默降级）', async () => {
    await renderWithPages(null, true)
    expect(screen.getByText('返工记录')).toBeTruthy()
    expect(screen.getByTestId('worker-home-pages-unread')).toBeTruthy()
    // 文案是人话：不摆内部键
    expect(screen.queryByText(/report|shipment|页面键/)).toBeNull()
    // 🔴 issue #10139：读不到页面集时也不能放出质检入口（否则没有质检权限的工人也看得到）
    expect(screen.queryByText('质检记录')).toBeNull()
  })

  it('④ 401 ⇒ 回未登录态，不渲染任何功能卡', async () => {
    setWorkerSessionId(WORKER.session_id)
    mockFetch.mockResolvedValue({ success: true, data: WORKER })
    // F6 起页面集与工人并行取：让页面集晚一点落地，先确认身份显示，再由 401 清回未登录，
    // 避免「401 先清会话」与「身份先上屏」两个微任务谁先谁后导致测试不稳定。
    let releasePages: ((value: any) => void) | null = null
    mockPages.mockReturnValue(
      new Promise((resolve) => {
        releasePages = resolve
      }),
    )
    render(<WorkerHomePage />)
    await screen.findByText('工号 G001')

    await act(async () => {
      releasePages!({ pages: null, unread: false, unauthorized: true })
    })
    await waitFor(() => {
      expect(screen.queryByText('返工记录')).toBeNull()
    })
    expect(await screen.findByText(/请先用工号 \+ PIN 登录工人身份/)).toBeTruthy()
  })

  it('入口点击跳自己的路由（静态字面锚点的行为面）', async () => {
    await renderWithPages(['rework', 'shipment'])
    fireEvent.click(screen.getByText('返工记录'))
    expect(Taro.navigateTo).toHaveBeenCalledWith({ url: '/pages/worker/rework/index' })
  })

  /**
   * ⏱ **菜单开关晚到**（回归钉）：issue #10605 M17 起，loading（还没读到）**不再**先全开 ——
   * 先不渲染入口，读到 pages 后才按实际集合渲染（真读不到 unread 才 fail-open）。
   */
  it('⏱ 菜单开关晚到：loading 期不渲染入口（不先全开），读到 pages 后按实际集合渲染', async () => {
    setWorkerSessionId(WORKER.session_id)
    mockFetch.mockResolvedValue({ success: true, data: WORKER })
    let release: (value: any) => void = () => {}
    mockPages.mockReturnValue(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    render(<WorkerHomePage />)
    await screen.findByText('工号 G001')

    // ① 还没读到（loading）⇒ 一个受键控制的入口都不先渲染（M17：不再「先全开、再收窄」）
    expect(screen.queryByText('返工记录')).toBeNull()
    expect(screen.queryByText('拍照发货')).toBeNull()
    expect(screen.queryByTestId('worker-home-pages-unread')).toBeNull()

    // ② 读到「只开 rework」⇒ 按实际集合渲染
    await act(async () => {
      release({ pages: ['rework'], unread: false, unauthorized: false })
    })
    await waitFor(() => expect(screen.getByText('返工记录')).toBeTruthy())
    expect(screen.queryByText('拍照发货')).toBeNull()
    expect(screen.queryByText('待出库单')).toBeNull()
  })
})
