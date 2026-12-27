// case_ids: BM-034, BM-057, MC-158, BM-078
/**
 * 工人首页（issue #6467 切片 1，S2）：纯工人设备的落地页 —— **只**给工人面三件事，
 * 一件商家面东西都不出现。
 *
 * ## 为什么必须有这一页
 * 现场（2026-10-07 生产）：管理员账号在 H5 上用**商家**身份点「完成报工」⇒
 * `POST /api/worker/production/scan/complete` 401 + 请求层「登录已过期」把商家登录态清掉、
 * 踢回登录页 ⇒ 重登再点仍然如此。根因之一是**端侧没有工人身份的落点**：
 * 工人登录后只能落进商家的 tabBar（问黄金策/数据/坐席/我的），而工人零商家权限
 * （`/api/admin/**` 拒绝集合含 `worker`）⇒ 看见商家菜单只会 403 / 空页。
 *
 * ## 本文件锁四条（每条都有红证）
 * ① **身份卡读服务端**：工号 + 姓名来自 `fetchCurrentWorker()`（服务端 session），
 *    不是前端 state 拼的（页头显示的正是「这笔活会记到谁头上」= 计件工资的凭证）；
 * ② **三件工人功能入口**各自跳对路由（入库 / 补打 / 发货，均走 `utils/inbound/gaps.ts` 的路由常量
 *    —— 单一真值，不写字面量）；🔴 **全局悬浮「扫一扫」**（2026-12-18 / issue #10063）
 *    —— 扫码在小程序内落地；菜单里**没有**「扫码报工」行卡（2026-10-27 #7920 的菜单收窄仍成立）；
 * ③ **不出现任何商家面入口**（问黄金策 / 数据 / 坐席 / 管理面 4 项）；
 * ④ **退出工人身份**（身份条里的「退出」）= `workerLogout()` + 清本机工人态 + 回登录页的工人入口。
 *
 * ## 红证（每条判据的失败形态）
 * - 身份卡改读 `getCachedWorker()` 而不调 `fetchCurrentWorker()` ⇒ ①红（服务端真值不取）。
 * - 把「拍照入库」入口指向别处 / 删掉 ⇒ ②红。
 * - 把悬浮扫码按钮删掉 / 让点击不跳报工页 ⇒ ②红（issue #10063）。
 * - 往页面加一行「问黄金策」⇒ ③红。
 * - 退出只清本机不调 `workerLogout()`（服务端 session 还活着 ⇒ 下一个人扫码记到上一个人头上）⇒ ④红。
 */
import React from 'react'
import { cleanup, render, screen, fireEvent, act, waitFor } from '@testing-library/react'

jest.mock('@tarojs/taro', () => {
  // 真内存 storage：工人态的清除必须能被**读到**（`jest.fn()` 空实现会让「真的清了」与
  // 「没清」长得一样）。
  const store: Record<string, any> = {}
  return {
    __esModule: true,
    default: {
      showToast: jest.fn(),
      showModal: jest.fn(),
      navigateTo: jest.fn(),
      redirectTo: jest.fn(),
      // issue #10063：悬浮「扫一扫」调它（扫到码在端内跳报工页）
      scanCode: jest.fn(),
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
      __getStorage: () => ({ ...store }),
    },
    useDidShow: jest.fn(),
  }
})

jest.mock('../src/services/workerService', () => ({
  fetchCurrentWorker: jest.fn(),
  workerLogout: jest.fn(),
  // issue #7812：工作台入口按「工人端菜单」显隐 ⇒ 本页会读一次页面集。
  // 默认 = 读到了全集（issue #10605 M17 起 loading 期不再先全开）
  fetchWorkerPages: jest.fn(),
}))

// issue #7921：入口上的「待处理数」= 两个既有只读列表端点的行数（端侧不新增计数端点）
jest.mock('../src/services/workerShipmentOrdersService', () => ({
  listReadyShipmentOrders: jest.fn(),
}))
jest.mock('../src/services/workerReworkService', () => ({
  listWorkerReworkOrders: jest.fn(),
}))

import Taro, { useDidShow } from '@tarojs/taro'
import WorkerHomePage from '../src/pages/worker/home/index'
import { fetchCurrentWorker, fetchWorkerPages, workerLogout } from '../src/services/workerService'
import { ADMIN_SURFACES } from '../src/utils/adminPermission'
import {
  INBOUND_PAGE_ROUTE,
  PIECEWORK_PAGE_ROUTE,
  REPRINT_PAGE_ROUTE,
  REPORT_PAGE_ROUTE,
  REWORK_PAGE_ROUTE,
  SHIPMENT_ORDERS_PAGE_ROUTE,
  SHIPMENT_PAGE_ROUTE,
  WORKER_LOGIN_ROUTE,
} from '../src/utils/inbound/gaps'
import { listReadyShipmentOrders } from '../src/services/workerShipmentOrdersService'
import { listWorkerReworkOrders } from '../src/services/workerReworkService'
import {
  clearWorkerSession,
  getWorkerSessionId,
  setWorkerSessionId,
} from '../src/utils/workerSession'

const WORKER = {
  session_id: 'sess-worker-1',
  worker_id: 'w-1',
  worker_no: 'G001',
  worker_name: '张三',
}

/** 后端默认页面集（不含 inspect）；默认桩 = 读到了这份全集（不是 loading，也不是 fail-open） */
const ALL_PAGES = [
  'report',
  'piecework',
  'order',
  'cut_calc',
  'shipment',
  'to_ship',
  'rework',
  'stock',
  'inbound',
  'reprint',
]

const mockFetch = fetchCurrentWorker as jest.Mock
const mockLogout = workerLogout as jest.Mock
const mockPages = fetchWorkerPages as jest.Mock
const mockShipmentOrders = listReadyShipmentOrders as jest.Mock
const mockReworkOrders = listWorkerReworkOrders as jest.Mock

/** 有工人身份 + 服务端认出当前工人 ⇒ 落在工人首页的**正跑**形态（默认读到全集） */
async function renderLoggedIn() {
  setWorkerSessionId(WORKER.session_id)
  mockFetch.mockResolvedValue({ success: true, data: WORKER })
  render(<WorkerHomePage />)
  await screen.findByText('工号 G001')
  // 冲刷「身份卡之后」的微任务（让页面上其它 then 有机会跑完）。
  // 🔴 它**不是**「菜单已应用」的信号（issue #7923）：`fetchWorkerPages().then(setPages)` 何时落地
  //    不由这一跳决定 ⇒ 要断言入口显隐，必须用下面的 `renderWithMenu()`。
  await act(async () => {})
}

/**
 * 带**收窄后**工人端菜单渲染（issue #7923）—— 菜单应用是**确定性事件**，不是「猜它已经好了」。
 *
 * ## 为什么必须有它
 * 本页是**两阶段渲染**：`pages === null`（loading）⇒ 先不渲染受键控制的入口（issue #10605 M17）；
 * `fetchWorkerPages()` resolve 之后 `.then(setPages)` 才按工人档案的页面集渲染（判据本体见
 * `frontend/bmini-app/src/utils/workerMenu.ts`）。
 * 身份卡（工号）在**第一阶段**就出现了 ⇒ 它不是菜单已应用的信号。旧形态的断言就跑在这个窗口里：
 * CI（run 40490058403 / PR #7922）实测 `queryByText('待出库单')` 拿到
 * `<span class="worker-home__entry-text">待出库单</span>` ⇒ 判红（同一 SHA 重跑又绿 ⇒ 被记成 flaky）。
 *
 * ## 怎么钉稳
 * promise 由测试持有，`release` 在 `act` 内调用 ⇒ React 在 `act` 返回前完成 state 更新与重渲染，
 * 后面的断言**一定**读到收窄之后的那一版。**不是** `waitFor` 碰运气、更不是 `sleep`。
 * 同范式的回归钉见 `frontend/bmini-app/tests/worker-home-menu.test.tsx` 的「⏱ 菜单开关晚到」用例。
 *
 * ## 红证（注入即红）
 * 把 `release` 挪到 `act` 之外 / 延迟到断言之后 ⇒ 本文件两条菜单判据必红，报错与上面那句 CI 读数逐字相同。
 */
async function renderWithMenu(pages: string[], unread = false) {
  let release: (value: any) => void = () => {}
  mockPages.mockReturnValue(
    new Promise((resolve) => {
      release = resolve
    }),
  )
  await renderLoggedIn()
  await act(async () => {
    release({ pages, unread, unauthorized: false })
  })
}

describe('WorkerHomePage 工人首页（issue #6467 判据 2）', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(Taro as any).__clearStorage()
    mockFetch.mockResolvedValue({ success: true, data: WORKER })
    mockLogout.mockResolvedValue(undefined)
    ;(Taro.showModal as jest.Mock).mockResolvedValue({ confirm: true, cancel: false })
    mockPages.mockResolvedValue({ pages: ALL_PAGES, unread: false, unauthorized: false })
    mockShipmentOrders.mockResolvedValue({ success: true, data: { items: [] }, message: '' })
    mockReworkOrders.mockResolvedValue({ success: true, data: { orders: [] }, message: '' })
  })

  it('🔴 身份卡 = 服务端当前工人（工号 + 姓名），不是前端 state', async () => {
    await renderLoggedIn()

    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(screen.getByText('工号 G001')).toBeTruthy()
    expect(screen.getByText('张三')).toBeTruthy()
    // 红证：身份卡改读 `getCachedWorker()`（不调服务端）⇒ 本断言收到 0 次调用（红）
  })

  it('🔴 不渲染「工人功能」分组小标题（2026-11-01 用户逐字：小字可以移除）', async () => {
    await renderLoggedIn()
    expect(screen.queryByText('工人功能')).toBeNull()
    // 删的是标题，不是能力：入口照旧在（把入口一起删掉 ⇒ 本断言红）
    expect(screen.getByText('拍照入库')).toBeTruthy()
  })

  it('拍照发货首页说明与实际页内要求一致（issue #10627）', async () => {
    // issue #10638：M17 起菜单要等页面集落地；原来用 renderLoggedIn 会在这个 race 上偶发读不到文案。
    await renderWithMenu(ALL_PAGES)
    // 页内要求「成品出库单 + 物流面单」；首页不再说「运单 / 商品标签」这种不同的材料
    expect(screen.getByText('拍成品出库单 / 物流面单 ⇒ 生成发货单')).toBeTruthy()
    expect(screen.queryByText('拍运单 / 商品标签 ⇒ 生成发货单')).toBeNull()
  })

  it('工人功能入口各自跳对路由（都走 gaps.ts 的路由常量，不写字面量）', async () => {
    await renderLoggedIn()

    fireEvent.click(screen.getByText('拍照入库'))
    expect(Taro.navigateTo).toHaveBeenCalledWith({ url: INBOUND_PAGE_ROUTE })

    fireEvent.click(screen.getByText('补打入库标签'))
    expect(Taro.navigateTo).toHaveBeenCalledWith({ url: REPRINT_PAGE_ROUTE })

    // 第 4 条（issue #6761）：#5648 的后端早已就绪，缺的就是这个入口
    fireEvent.click(screen.getByText('拍照发货'))
    expect(Taro.navigateTo).toHaveBeenCalledWith({ url: SHIPMENT_PAGE_ROUTE })

    // 待出库单（issue #7806 P1a）与返工记录（issue #7921）都是**只读名单页**
    fireEvent.click(screen.getByText('待出库单'))
    expect(Taro.navigateTo).toHaveBeenCalledWith({ url: SHIPMENT_ORDERS_PAGE_ROUTE })

    fireEvent.click(screen.getByText('返工记录'))
    expect(Taro.navigateTo).toHaveBeenCalledWith({ url: REWORK_PAGE_ROUTE })

    // 我的计件（issue #7934）：入口从**报工详情页**页头搬到本页（工人菜单）
    fireEvent.click(screen.getByText('我的计件'))
    expect(Taro.navigateTo).toHaveBeenCalledWith({ url: PIECEWORK_PAGE_ROUTE })

    // 路由常量本身与 app.config 的登记逐字一致（守卫 page-entry-reachability / G0 另核）
    expect(INBOUND_PAGE_ROUTE).toBe('/pages/worker/inbound/index')
    expect(REPRINT_PAGE_ROUTE).toBe('/pages/worker/reprint/index')
    expect(SHIPMENT_PAGE_ROUTE).toBe('/pages/worker/shipment/index')
    expect(PIECEWORK_PAGE_ROUTE).toBe('/pages/worker/piecework/index')
  })

  it('🔴 #8337 车位工看不见「拍照入库 / 补打入库标签」（两个入口此前无键、恒显示）', async () => {
    // 车位工（收窄到 报工 + 计件）⇒ 两张物料页的入口**取不到**（不是 CSS 隐藏：queryByText 直接 null）
    await renderWithMenu(['report', 'piecework'])
    expect(screen.queryByText('拍照入库')).toBeNull()
    expect(screen.queryByText('补打入库标签')).toBeNull()

    // 仓管（收窄到 入库 + 补打 + 库存修正）⇒ 两个入口都在（判据 ② 的正面）
    cleanup()
    await renderWithMenu(['inbound', 'reprint', 'stock'])
    expect(screen.getByText('拍照入库')).toBeTruthy()
    expect(screen.getByText('补打入库标签')).toBeTruthy()
  })

  it('🔴 不出现任何商家面入口（问黄金策 / 数据 / 坐席 / 管理面 4 项 + 「我的」）', async () => {
    await renderLoggedIn()

    for (const merchantEntry of ['问黄金策', '数据', '坐席', '我的']) {
      expect({ merchantEntry, visible: screen.queryByText(merchantEntry) !== null }).toEqual({
        merchantEntry,
        visible: false,
      })
    }
    // 管理面 4 项的标签取自唯一真值（`ADMIN_SURFACES`），不手抄第二份名单
    for (const surface of ADMIN_SURFACES) {
      expect({ label: surface.label, visible: screen.queryByText(surface.label) !== null }).toEqual({
        label: surface.label,
        visible: false,
      })
    }
  })

  it('🔴 退出工人身份 ⇒ workerLogout() + 清本机工人态 + 回工人登录页', async () => {
    await renderLoggedIn()
    expect(getWorkerSessionId()).toBe(WORKER.session_id)

    await act(async () => {
      fireEvent.click(screen.getByText('退出'))
    })

    expect(Taro.showModal).toHaveBeenCalledWith(expect.objectContaining({ title: '退出工人身份' }))
    // 服务端 session 必须结束（只清本机 ⇒ 下一个人扫码记到上一个人头上）
    expect(mockLogout).toHaveBeenCalledTimes(1)
    expect(getWorkerSessionId()).toBeNull()
    // issue #8194：退出后回**工人登录页**（与 `/w/` 同一份表单），不再回三角色登录页
    expect(Taro.redirectTo).toHaveBeenCalledWith({ url: WORKER_LOGIN_ROUTE })
  })

  it('退出确认框点取消 ⇒ 不结束会话、不跳转（误触保护）', async () => {
    ;(Taro.showModal as jest.Mock).mockResolvedValueOnce({ confirm: false, cancel: true })
    await renderLoggedIn()
    await act(async () => {
      fireEvent.click(screen.getByText('退出'))
    })
    expect(mockLogout).not.toHaveBeenCalled()
    expect(getWorkerSessionId()).toBe(WORKER.session_id)
    expect(Taro.redirectTo).not.toHaveBeenCalled()
  })

  it('无工人身份 ⇒ 不给工人功能入口，渲染引导 + 「去登录工人身份」（落工人登录页）', async () => {
    clearWorkerSession()
    mockFetch.mockResolvedValue({ success: false, message: '未登录工人身份' })

    render(<WorkerHomePage />)

    expect(await screen.findByText(/请先用工号 \+ PIN 登录工人身份/)).toBeTruthy()
    expect(screen.queryByText('返工记录')).toBeNull()
    expect(screen.queryByText('拍照发货')).toBeNull()
    expect(screen.queryByText('退出')).toBeNull()

    fireEvent.click(screen.getByText('去登录工人身份'))
    // issue #8194：这一跳落到 `pages/worker/login/index`（重写成与 `/w/` 同一份共享表单）
    expect(Taro.navigateTo).toHaveBeenCalledWith({ url: WORKER_LOGIN_ROUTE })
  })

  it('服务端读不到当前工人（如 session 已失效）⇒ 回落成「未登录」而不是留着上一个人的名字', async () => {
    setWorkerSessionId('stale-session')
    mockFetch.mockResolvedValue({ success: false, message: '尚未登录工人身份或登录已失效' })

    render(<WorkerHomePage />)

    expect(await screen.findByText(/请先用工号 \+ PIN 登录工人身份/)).toBeTruthy()
    expect(screen.queryByText('张三')).toBeNull()
    expect(getWorkerSessionId()).toBeNull()
  })

  // ── issue #10022 → #10063（2026-12-18 用户裁定）：扫码入口 = 全局右下悬浮「扫一扫」 ──
  it('🔴 悬浮「扫一扫」：工人页可见，扫到码在端内跳报工页（不是让工人去用微信扫）', async () => {
    await renderLoggedIn()

    // ① 悬浮按钮在（固定定位 + safe-area 由 WorkerScanBar.scss 承担）
    expect(screen.getByTestId('worker-scanbar')).toBeTruthy()
    expect(screen.getByTestId('worker-scanbar-button').textContent).toBe('扫一扫')

    // ② 它**不是**菜单行卡：2026-10-27 的「扫码报工菜单移除」仍成立
    expect(screen.queryByText('扫码报工')).toBeNull()

    // ③ 点它 ⇒ Taro.scanCode ⇒ 端内报工页（码原样进 ?t=，归一在服务端）
    ;(Taro.scanCode as jest.Mock).mockResolvedValue({ result: 'https://app.cytda.com/s/ab12cd34' })
    fireEvent.click(screen.getByTestId('worker-scanbar-button'))
    await waitFor(() =>
      expect(Taro.navigateTo).toHaveBeenCalledWith({ url: `${REPORT_PAGE_ROUTE}?t=ab12cd34` }),
    )
  })

  // ── issue #7921：返工记录入口（工人档案的 `rework` 键） ──
  it('🔴 返工记录入口按工人档案的 `rework` 键显隐（勾了就出现）', async () => {
    await renderWithMenu(['report', 'rework'])

    expect(screen.getByText('返工记录')).toBeTruthy()
    // 同一份收窄集里没有 to_ship / shipment ⇒ 待出库单 / 拍照发货如实不出现（显隐按同一套口径）
    expect(screen.queryByText('待出库单')).toBeNull()
    expect(screen.queryByText('拍照发货')).toBeNull()
  })

  it('🔴 档案没勾 `rework` ⇒ 返工记录入口不出现（勾了才出现，不是恒显示）', async () => {
    await renderWithMenu(['report', 'to_ship'])

    expect(screen.queryByText('返工记录')).toBeNull()
    expect(screen.getByText('待出库单')).toBeTruthy()
    // 收窄是**整套**生效（`shipment` 没勾 ⇒ 「拍照发货」也不在），不是只藏了返工记录
    expect(screen.queryByText('拍照发货')).toBeNull()
  })

  // ── issue #7923 / #10605 M17：菜单晚到的**顺序**回归钉（loading 期不先全开） ──
  it('⏱ 菜单开关晚到：loading 期不渲染入口，读到 pages 后按收窄集渲染', async () => {
    let release: (value: any) => void = () => {}
    mockPages.mockReturnValue(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    await renderLoggedIn()

    // ① 页面集还没回来（loading）⇒ 不渲染入口（M17），但要给出加载态（F6）
    expect(screen.queryByText('待出库单')).toBeNull()
    expect(screen.queryByText('返工记录')).toBeNull()
    expect(screen.getByTestId('worker-home-loading')).toBeTruthy()

    // ② 读回 `['report','rework']` ⇒ 只渲染 rework 那一条（`to_ship` / `shipment` 不出现）
    await act(async () => {
      release({ pages: ['report', 'rework'], unread: false, unauthorized: false })
    })
    expect(screen.getByText('返工记录')).toBeTruthy()
    expect(screen.queryByText('待出库单')).toBeNull()
    expect(screen.queryByText('拍照发货')).toBeNull()
    expect(screen.queryByTestId('worker-home-loading')).toBeNull()
  })

  it('F6 读取工人身份期间显示加载态，不先显示「未登录」', async () => {
    setWorkerSessionId(WORKER.session_id)
    let releaseWorker: ((value: any) => void) | null = null
    mockFetch.mockReturnValue(
      new Promise((resolve) => {
        releaseWorker = resolve
      }),
    )
    render(<WorkerHomePage />)
    expect(screen.getByTestId('worker-home-loading')).toBeTruthy()
    expect(screen.queryByText('未登录工人身份')).toBeNull()

    await act(async () => {
      releaseWorker!({ success: true, data: WORKER })
    })
    expect(await screen.findByText('张三')).toBeTruthy()
    await waitFor(() => expect(screen.queryByTestId('worker-home-loading')).toBeNull())
  })

  it('F6 页面集与工人身份并行请求（不让菜单等工人请求回来）', async () => {
    setWorkerSessionId(WORKER.session_id)
    let releaseWorker: ((value: any) => void) | null = null
    mockFetch.mockReturnValue(
      new Promise((resolve) => {
        releaseWorker = resolve
      }),
    )
    mockPages.mockResolvedValue({ pages: ALL_PAGES, unread: false, unauthorized: false })
    render(<WorkerHomePage />)
    await waitFor(() => expect(mockPages).toHaveBeenCalledTimes(1))

    await act(async () => {
      releaseWorker!({ success: true, data: WORKER })
    })
    expect(await screen.findByText('张三')).toBeTruthy()
  })

  it('F6 首次计数读取期间显示加载占位，读到后替换为数字', async () => {
    let releaseShip: ((value: any) => void) | null = null
    let releaseRework: ((value: any) => void) | null = null
    mockShipmentOrders.mockReturnValue(
      new Promise((resolve) => {
        releaseShip = resolve
      }),
    )
    mockReworkOrders.mockReturnValue(
      new Promise((resolve) => {
        releaseRework = resolve
      }),
    )
    await renderWithMenu(['report', 'to_ship', 'rework'])

    expect(screen.getByTestId('worker-home-badge-to-ship-loading')).toBeTruthy()
    expect(screen.getByTestId('worker-home-badge-rework-loading')).toBeTruthy()

    await act(async () => {
      releaseShip!({ success: true, data: { items: [{}, {}] }, message: '' })
    })
    expect(await screen.findByTestId('worker-home-badge-to-ship')).toBeTruthy()
    expect(screen.getByTestId('worker-home-badge-to-ship').textContent).toBe('2')
    expect(screen.getByTestId('worker-home-badge-rework-loading')).toBeTruthy()

    await act(async () => {
      releaseRework!({ success: true, data: { orders: [{}, {}, {}] }, message: '' })
    })
    expect((await screen.findByTestId('worker-home-badge-rework')).textContent).toBe('3')
    expect(screen.queryByTestId('worker-home-badge-to-ship-loading')).toBeNull()
    expect(screen.queryByTestId('worker-home-badge-rework-loading')).toBeNull()
  })

  // ── issue #7921：两条只读名单入口上的「待处理数」（红色数字） ──
  it('🔴 待处理数 = 服务端列表行数（>0 才显示红色数字）', async () => {
    // 计数**等菜单落定**才取（真机读数 2026-11-01：fail-open 期按全开去请求 ⇒ 没有该页权限的工人吃 403）
    mockPages.mockResolvedValue({ pages: ['report', 'to_ship', 'rework'], unread: false, unauthorized: false })
    mockShipmentOrders.mockResolvedValue({ success: true, data: { items: [{}, {}] }, message: '' })
    mockReworkOrders.mockResolvedValue({
      success: true,
      data: { orders: [{}, {}, {}] },
      message: '',
    })
    await renderLoggedIn()

    expect((await screen.findByTestId('worker-home-badge-to-ship')).textContent).toBe('2')
    expect((await screen.findByTestId('worker-home-badge-rework')).textContent).toBe('3')
  })

  it('待出库列表被服务端截断 ⇒ 不显示偏小的精确数字（issue #10317）', async () => {
    mockPages.mockResolvedValue({ pages: ['report', 'to_ship'], unread: false, unauthorized: false })
    mockShipmentOrders.mockResolvedValue({ success: true, data: { items: [{}, {}], scan: { truncated: true } }, message: '' })
    await renderLoggedIn()
    await act(async () => {})
    expect(screen.queryByTestId('worker-home-badge-to-ship')).toBeNull()
  })

  it('🔴 从待出库单页返回首页（useDidShow）⇒ 重读待处理数，出库完成后红点随列表更新（issue #10289）', async () => {
    let onShow: (() => void) | null = null
    ;(useDidShow as jest.Mock).mockImplementation((cb: () => void) => {
      onShow = cb
    })
    mockPages.mockResolvedValue({ pages: ['report', 'to_ship', 'rework'], unread: false, unauthorized: false })
    mockShipmentOrders.mockResolvedValue({ success: true, data: { items: [{}, {}] }, message: '' })
    await renderLoggedIn()
    await act(async () => {})
    expect((await screen.findByTestId('worker-home-badge-to-ship')).textContent).toBe('2')

    // 工人在待出库单页点「出库完成」⇒ 返回首页时服务端列表已少一单/清空
    mockShipmentOrders.mockResolvedValue({ success: true, data: { items: [] }, message: '' })
    await act(async () => {
      onShow?.()
    })
    await waitFor(() => expect(screen.queryByTestId('worker-home-badge-to-ship')).toBeNull())
  })

  it('🔴 读不到 / 没有待处理 ⇒ 不显示数字（绝不冒充 0）', async () => {
    mockPages.mockResolvedValue({ pages: ['report', 'to_ship', 'rework'], unread: false, unauthorized: false })
    mockShipmentOrders.mockResolvedValue({ success: false, message: '网络抖了一下' })
    mockReworkOrders.mockResolvedValue({ success: false, message: '网络抖了一下' })
    await renderLoggedIn()
    await act(async () => {})

    expect(screen.queryByTestId('worker-home-badge-to-ship')).toBeNull()
    expect(screen.queryByTestId('worker-home-badge-rework')).toBeNull()
  })
})

// ── 真机读数 2026-11-01：首页给没有该页权限的工人打 403 → 弹「无权限访问」 ──────────────
// 王建国 W2005（菜单 = 报工 + 计件）一进首页就有 `GET /api/worker/production/rework-orders` 403：
// 菜单还没读回来时 `menuVisible` 是 fail-open（全开）⇒ 计数 effect 按「全开」发请求，
// 而服务端的 `rework` 准入是真的 ⇒ 403 ⇒ `request.ts` 弹「无权限访问」。
// 计数只是补充信息：等菜单落定再取，不是把入口挡掉。
test('菜单还没读回来时，首页不得按 fail-open 去打会 403 的计数端点', async () => {
  jest.clearAllMocks()
  ;(Taro as any).__clearStorage()
  let resolvePages: ((v: any) => void) | null = null
  mockPages.mockReturnValue(new Promise((resolve) => { resolvePages = resolve }))
  mockReworkOrders.mockResolvedValue({ success: true, data: { orders: [] } })
  mockShipmentOrders.mockResolvedValue({ success: true, data: { items: [] } })
  setWorkerSessionId(WORKER.session_id)
  mockFetch.mockResolvedValue({ success: true, data: WORKER })

  render(<WorkerHomePage />)
  await screen.findByText('工号 G001')
  await act(async () => {})

  expect(mockReworkOrders).not.toHaveBeenCalled()
  expect(mockShipmentOrders).not.toHaveBeenCalled()

  // 菜单落定：这一位没有 rework / to_ship ⇒ 仍然不该打（打了就是 403）
  await act(async () => {
    resolvePages!({ pages: ['report', 'piecework'], unread: false })
  })
  expect(mockReworkOrders).not.toHaveBeenCalled()
  expect(mockShipmentOrders).not.toHaveBeenCalled()
})

test('菜单里真开了该页 ⇒ 计数照旧要取（不是把功能关掉）', async () => {
  jest.clearAllMocks()
  ;(Taro as any).__clearStorage()
  mockPages.mockResolvedValue({ pages: ['report', 'rework'], unread: false })
  mockReworkOrders.mockResolvedValue({ success: true, data: { orders: [{}, {}] } })
  mockShipmentOrders.mockResolvedValue({ success: true, data: { items: [] } })
  setWorkerSessionId(WORKER.session_id)
  mockFetch.mockResolvedValue({ success: true, data: WORKER })

  render(<WorkerHomePage />)
  await screen.findByText('工号 G001')
  await act(async () => {})
  await waitFor(() => expect(mockReworkOrders).toHaveBeenCalledTimes(1))
  expect(mockShipmentOrders).not.toHaveBeenCalled()
})
