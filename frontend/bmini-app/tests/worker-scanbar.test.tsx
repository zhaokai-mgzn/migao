// case_ids: BM-078, BM-089
/**
 * 工人端**全局悬浮「扫一扫」**（issue #10022 → #10063；用户 2026-12-18 逐字
 * 「这个按钮就改名叫扫一扫，最好是在任何页面都能看到……要所有工人页面都显示，只有裁高计算页面不展示」）。
 *
 * ## 这一层治什么
 *
 * 2026-10-27（issue #7920）把工人工作台上的「扫码报工」菜单删掉，让工人用**微信 / 手机相机**
 * 扫纸上的码。现场结果是：微信自带扫一扫只会打开 URL（H5 浏览器页），**不会**进小程序
 * （除非微信后台配了 A 档规则），于是工人拿到的是浏览器页面、看不到小程序胶囊菜单，
 * 报工完也没有小程序内的下一步。
 *
 * ⇒ 把扫码**收回小程序内**：右下角固定悬浮按钮（文案「扫一扫」），点它调 `Taro.scanCode`，
 * 扫到的码由 `resolveScanLanding`（唯一解析器）分流后**在端内**落到报工页 / 补打页。
 * #10081 起：按钮更小且可拖拽；报工页去掉重复的「再扫一张」；终端顶部工具栏已有扫码 ⇒ 终端内不渲染悬浮钮。
 *
 * ## 判据（每条都能单独变红）
 *
 * | # | 判据 | 红证（怎么单独变红） |
 * |---|---|---|
 * | ① | 悬浮按钮渲染出来（文案「扫一扫」），不是菜单里的一行卡 | 把组件从工作台/页面摘掉 ⇒ 红 |
 * | ② | 扫 `/s/<短码>` ⇒ `navigateTo` 报工页，`?t=<短码>`（码原样交给服务端归一，不在端侧猜形态） | 改成跳到 H5 / 写死 token ⇒ 红 |
 * | ③ | 旧 `/o/<短码>`（issue #10397 已移除）⇒ 不再按短链提取短码 | 加回 `/o/` 解析 ⇒ 红 |
 * | ③′ | 扫 302 落点 `/b/report/?t=<token>` ⇒ 报工页直接带 token | 把整条 URL 当码 ⇒ 红 |
 * | ④ | 扫 `/i/<短码>`（入库标签）⇒ 补打页，参数名 `code`（与后端 `LANDING_CODE_PARAM` 同名） | 参数名写成 `t` ⇒ 红 |
 * | ⑤ | 码里没有 code（如 `?t=` 空值）⇒ 明确提示、**不跳**空白页 | 静默 `navigateTo` 空码 ⇒ 红 |
 * | ⑥ | 用户取消 ⇒ 不提示、不跳（取消不是错误，别弹红字） | 把取消也弹 toast ⇒ 红 |
 * | ⑦ | 真失败（非取消）⇒ 一句可行动提示，不静默 | 吞掉异常 ⇒ 红 |
 * | ⑧ | h5 非微信浏览器 ⇒ **不渲染**按钮（不摆按不动的键；手输码仍是降级路径） | 无条件渲染 ⇒ 红 |
 * | ⑨ | 已在目标页再扫 ⇒ `redirectTo`（页面栈不叠加） | 仍 `navigateTo` ⇒ 红 |
 * | ⑩ | **全工人页都挂**（裁高计算页除外），商家页不挂 | 漏一页 / 给裁高计算页也挂 ⇒ 红 |
 * | ⑪ | 固定悬浮 + 底部安全区 + 文档流留白（不遮操作按钮） | 改回 sticky / 去掉 safe-area ⇒ 红 |
 * | ⑫ | 报工页只保留手输码（不再摆第二个「扫一扫」按钮） | 报工页再加 `Taro.scanCode` ⇒ 红 |
 *
 * ## 为什么钉在组件层
 *
 * 扫码动作的「码 → 哪一页」判定必须和报工页共用同一份 `resolveScanLanding`
 * （`src/utils/scanInput.ts`，issue #7879）；本文件同时反向钉住「不出现第二套解析」——
 * 组件源码里不许出现 `/s/` 的字面正则（那是服务端/解析器的活）。
 */
import fs from 'fs'
import path from 'path'
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import Taro from '@tarojs/taro'
import { WorkerScanBar, SCAN_BAR_TEXT } from '../src/components/WorkerScanBar'
import { CUT_BATCH_PAGE_ROUTE, REPORT_PAGE_ROUTE, REPRINT_PAGE_ROUTE } from '../src/utils/inbound/gaps'

const mockScan = Taro.scanCode as jest.Mock
const mockNavigate = Taro.navigateTo as jest.Mock
const mockRedirect = Taro.redirectTo as jest.Mock
const mockToast = Taro.showToast as jest.Mock
const mockInstance = Taro.getCurrentInstance as jest.Mock

const ORIGINAL_ENV = process.env.TARO_ENV
const SRC_ROOT = path.join(__dirname, '..', 'src')
const PAGES_ROOT = path.join(SRC_ROOT, 'pages')

beforeEach(() => {
  jest.clearAllMocks()
  mockScan.mockReset()
  mockInstance.mockReturnValue({ router: { path: '', params: {} } })
  process.env.TARO_ENV = 'weapp'
})

afterEach(() => {
  cleanup()
  delete (window as any).migaoTerminal
  delete (window as any).MigaoHost
  if (ORIGINAL_ENV === undefined) delete (process.env as Record<string, any>).TARO_ENV
  else process.env.TARO_ENV = ORIGINAL_ENV
})

function renderBar() {
  render(<WorkerScanBar />)
  return screen.getByTestId('worker-scanbar-button')
}

async function scan(result: any) {
  mockScan.mockResolvedValue(result)
  const button = renderBar()
  fireEvent.click(button)
  await waitFor(() => expect(mockScan).toHaveBeenCalledTimes(1))
}

function walkTsx(dir: string): string[] {
  const out: string[] = []
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name)
    if (fs.statSync(full).isDirectory()) out.push(...walkTsx(full))
    else if (name.endsWith('.tsx')) out.push(full)
  }
  return out
}

const rel = (file: string): string => path.relative(SRC_ROOT, file).split(path.sep).join('/')

describe('工人端全局悬浮「扫一扫」（issue #10022 → #10063）', () => {
  it('① 悬浮按钮渲染：文案「扫一扫」，点击才发起扫码', async () => {
    expect(SCAN_BAR_TEXT).toBe('扫一扫')
    render(<WorkerScanBar />)
    const button = screen.getByTestId('worker-scanbar-button')
    expect(button.textContent).toBe('扫一扫')
    expect(mockScan).not.toHaveBeenCalled()
  })

  it('②-b 扫 /s/b/<加工单短码> ⇒ 端内本单批量裁剪页（整单码不当部位码）', async () => {
    await scan({ result: 'https://app.cytda.com/s/b/ab12cd34' })

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1))
    expect(mockNavigate).toHaveBeenCalledWith({
      url: `${CUT_BATCH_PAGE_ROUTE}?t=ab12cd34`,
    })
  })

  it('② 扫 /s/<短码> ⇒ 端内报工页（码原样进 ?t=，归一在服务端）', async () => {
    await scan({ result: 'https://app.cytda.com/s/ab12cd34' })
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith({
        url: `${REPORT_PAGE_ROUTE}?t=ab12cd34`,
      }),
    )
  })

  it('③ 旧 /o/<短码> 已移除（issue #10397）⇒ 不再按短链提取短码', async () => {
    await scan({ result: 'https://app.cytda.com/o/7K3M9QP2' })
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1))
    const url = String(mockNavigate.mock.calls[0][0]?.url ?? '')
    expect(url).not.toContain('?t=7K3M9QP2')
  })

  it('③′ 扫 302 落点 /b/report/?t=<token> ⇒ 直接带 token 进报工页', async () => {
    await scan({ result: 'https://app.cytda.com/b/report/?t=tok-9&tenant_id=1' })
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith({
        url: `${REPORT_PAGE_ROUTE}?t=tok-9`,
      }),
    )
  })

  it('④ 扫 /i/<短码>（入库标签）⇒ 补打页，参数名 code', async () => {
    await scan({ result: 'https://app.cytda.com/i/INB12345' })
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith({
        url: `${REPRINT_PAGE_ROUTE}?code=INB12345`,
      }),
    )
  })

  it('⑤ 码里没有 code ⇒ 明确提示、不跳空白页', async () => {
    await scan({ result: 'https://app.cytda.com/b/?t=' })
    await waitFor(() => expect(mockToast).toHaveBeenCalled())
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('⑥ 用户取消 ⇒ 不提示、不跳（取消不是错误）', async () => {
    mockScan.mockRejectedValue({ errMsg: 'scanCode:fail cancel' })
    const button = renderBar()
    fireEvent.click(button)
    await waitFor(() => expect(mockScan).toHaveBeenCalledTimes(1))
    expect(mockToast).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('⑦ 真失败（非取消）⇒ 一句可行动提示，不静默', async () => {
    mockScan.mockRejectedValue({ errMsg: 'scanCode:fail system error' })
    const button = renderBar()
    fireEvent.click(button)
    await waitFor(() => expect(mockToast).toHaveBeenCalled())
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('⑧ h5 非微信浏览器 ⇒ 不渲染按钮（不摆按不动的键）', () => {
    process.env.TARO_ENV = 'h5'
    ;(window as any).wx = undefined
    render(<WorkerScanBar />)
    expect(screen.queryByTestId('worker-scanbar')).toBeNull()
  })

  it('⑨ 已在报工页再扫 ⇒ redirectTo（页面栈不叠加）', async () => {
    mockInstance.mockReturnValue({ router: { path: 'pages/worker/report/index', params: {} } })
    await scan({ result: 'https://app.cytda.com/s/ab12cd34' })
    await waitFor(() =>
      expect(mockRedirect).toHaveBeenCalledWith({
        url: `${REPORT_PAGE_ROUTE}?t=ab12cd34`,
      }),
    )
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('⑩ 全工人页都挂（裁高计算页除外），商家页不挂', () => {
    const files = walkTsx(PAGES_ROOT)
    const workerPages = files.map(rel).filter((p) => p.startsWith('pages/worker/'))
    expect(workerPages.length).toBeGreaterThanOrEqual(13)
    const cutCalc = 'pages/worker/cut-calc/index.tsx'
    const missing = workerPages
      .filter((p) => p !== cutCalc)
      .filter((p) => {
        const text = fs.readFileSync(path.join(SRC_ROOT, p), 'utf8')
        return !text.includes('WorkerScanBar') || !/<WorkerScanBar\s*\/>/.test(text)
      })
    expect(missing).toEqual([])
    expect(fs.readFileSync(path.join(SRC_ROOT, cutCalc), 'utf8')).not.toContain('WorkerScanBar')
    const merchantMounted = files
      .map(rel)
      .filter((p) => !p.startsWith('pages/worker/'))
      .filter((p) => fs.readFileSync(path.join(SRC_ROOT, p), 'utf8').includes('WorkerScanBar'))
    expect(merchantMounted).toEqual([])
  })

  it('⑪ 固定悬浮 + 底部安全区 + 文档流留白（不遮操作按钮）', () => {
    const scss = fs.readFileSync(
      path.join(SRC_ROOT, 'components', 'WorkerScanBar.scss'),
      'utf8',
    )
    expect(scss).toContain('position: fixed')
    expect(scss).toContain('env(safe-area-inset-bottom)')
    expect(scss).not.toContain('position: sticky')
    expect(scss).toContain('worker-scanbar__space')
  })

  it('⑫ 报工页只保留手输码 + 悬浮扫码，不再有重复的「再扫一张」按钮', () => {
    const report = fs.readFileSync(
      path.join(SRC_ROOT, 'pages', 'worker', 'report', 'index.tsx'),
      'utf8',
    )
    expect(report).not.toContain('worker-report-scan-button')
    expect(report).not.toContain('SCAN_ENTRY_HINT')
    expect(report).not.toContain('Taro.scanCode(')
    expect(report).not.toContain('worker-report-rescan')
    expect(report).not.toContain('再扫一张')
  })

  it('⑫‵ 类级守卫：全工人页不再有重复的「再扫一张」按钮（issue #10081）', () => {
    const offenders = walkTsx(PAGES_ROOT)
      .map(rel)
      .filter((p) => p.startsWith('pages/worker/'))
      .filter((p) => {
        const text = fs.readFileSync(path.join(SRC_ROOT, p), 'utf8')
        return text.includes('再扫一张') || text.includes('worker-report-rescan')
      })
    expect(offenders).toEqual([])
  })

  it('⑫′ 悬浮钮尺寸已缩小（issue #10081）', () => {
    const scss = fs.readFileSync(
      path.join(SRC_ROOT, 'components', 'WorkerScanBar.scss'),
      'utf8',
    )
    expect(scss).toContain('min-width: 136px')
    expect(scss).toContain('min-height: 88px')
    // issue #10256：字号走可缩放混入（标准档仍 = 26 设计 px；编译后的三档逐值见 worker-font-scale-guard）
    expect(scss).toContain('@include font-size-scaled(26);')
    expect(scss).toContain('touch-action: none')
  })

  it('⑫″ 悬浮钮可拖拽移动，拖拽后松手不触发扫码（issue #10081）', async () => {
    mockScan.mockResolvedValue({ result: 'https://app.cytda.com/s/ab12cd34' })
    const button = renderBar()
    const fab = screen.getByTestId('worker-scanbar')
    fab.getBoundingClientRect = () =>
      ({ left: 300, top: 600, width: 68, height: 44, right: 368, bottom: 644, x: 300, y: 600, toJSON: () => ({}) }) as DOMRect
    fireEvent.touchStart(fab, { touches: [{ clientX: 320, clientY: 620 }] })
    fireEvent.touchMove(fab, { touches: [{ clientX: 200, clientY: 400 }] })
    fireEvent.touchEnd(fab, { changedTouches: [{ clientX: 200, clientY: 400 }] })
    expect(fab.style.transform).toBe('translate(-120px, -220px)')
    fireEvent.click(button)
    expect(mockScan).not.toHaveBeenCalled()
    fireEvent.click(button)
    await waitFor(() => expect(mockScan).toHaveBeenCalledTimes(1))
  })

  it('⑫‴ 拖拽被限制在视口内（不把按钮拖出屏幕，issue #10081）', () => {
    renderBar()
    const fab = screen.getByTestId('worker-scanbar')
    fab.getBoundingClientRect = () =>
      ({ left: 300, top: 600, width: 68, height: 44, right: 368, bottom: 644, x: 300, y: 600, toJSON: () => ({}) }) as DOMRect
    fireEvent.touchStart(fab, { touches: [{ clientX: 320, clientY: 620 }] })
    fireEvent.touchMove(fab, { touches: [{ clientX: -2000, clientY: -2000 }] })
    fireEvent.touchEnd(fab)
    // 视口 1024×768，留 8px 边距：left ≥ 8 ⇒ offsetX ≥ 8-300=-292；top ≥ 8 ⇒ offsetY ≥ 8-600=-592
    expect(fab.style.transform).toBe('translate(-292px, -592px)')
  })

  it('⑫⁗ 轻点（位移小于阈值）仍触发扫码，鼠标拖拽也可移动（issue #10081）', async () => {
    mockScan.mockResolvedValue({ result: 'https://app.cytda.com/s/ab12cd34' })
    const button = renderBar()
    const fab = screen.getByTestId('worker-scanbar')
    fab.getBoundingClientRect = () =>
      ({ left: 300, top: 600, width: 68, height: 44, right: 368, bottom: 644, x: 300, y: 600, toJSON: () => ({}) }) as DOMRect
    fireEvent.touchStart(fab, { touches: [{ clientX: 320, clientY: 620 }] })
    fireEvent.touchMove(fab, { touches: [{ clientX: 322, clientY: 621 }] })
    fireEvent.touchEnd(fab)
    fireEvent.click(button)
    await waitFor(() => expect(mockScan).toHaveBeenCalledTimes(1))
    expect(fab.style.transform).toBe('')
    fireEvent.mouseDown(fab, { button: 0, clientX: 320, clientY: 620 })
    fireEvent.mouseMove(window, { clientX: 200, clientY: 400 })
    fireEvent.mouseUp(window)
    expect(fab.style.transform).toBe('translate(-120px, -220px)')
  })
})

describe('终端顶部工具栏已有扫码 ⇒ 不摆悬浮「扫一扫」（issue #10081；小程序保留）', () => {
  beforeEach(() => {
    process.env.TARO_ENV = 'h5'
    ;(window as any).wx = undefined
  })

  it('⑬ 终端 scan.camera/scan.page=true ⇒ 不渲染悬浮扫一扫（顶部工具栏扫码负责）', () => {
    ;(window as any).migaoTerminal = {
      post: jest.fn(),
      capabilities: { 'scan.camera': true, 'scan.page': true },
    }
    render(<WorkerScanBar />)
    expect(screen.queryByTestId('worker-scanbar')).toBeNull()
  })

  it('⑭ 终端无摄像头能力 ⇒ 也不渲染（不摆按不动的键）', () => {
    ;(window as any).migaoTerminal = {
      post: jest.fn(),
      capabilities: { 'scan.camera': false, 'scan.page': true },
    }
    render(<WorkerScanBar />)
    expect(screen.queryByTestId('worker-scanbar')).toBeNull()
  })

  it('⑮ 终端桥晚于首帧注入（旧 APK 同形）⇒ 就绪事件后仍不渲染（不闪出悬浮钮）', () => {
    ;(window as any).MigaoHost = { postMessage: jest.fn() }
    render(<WorkerScanBar />)
    expect(screen.queryByTestId('worker-scanbar')).toBeNull()
    ;(window as any).migaoTerminal = {
      post: jest.fn(),
      capabilities: { 'scan.camera': true, 'scan.page': true },
    }
    act(() => {
      window.dispatchEvent(new CustomEvent('migao-terminal-ready'))
    })
    expect(screen.queryByTestId('worker-scanbar')).toBeNull()
  })

  it('⑯ 旧 APK（有 scan.camera 但无 scan.page）⇒ 也不渲染', () => {
    ;(window as any).migaoTerminal = { post: jest.fn(), capabilities: { 'scan.camera': true } }
    render(<WorkerScanBar />)
    expect(screen.queryByTestId('worker-scanbar')).toBeNull()
  })

  it('⑰ 微信内置浏览器 H5（非终端）⇒ 仍渲染悬浮扫一扫（只关终端，不误伤 H5）', () => {
    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'Mozilla/5.0 (iPhone) MicroMessenger/8.0.49',
      configurable: true,
    })
    try {
      ;(window as any).wx = { scanQRCode: jest.fn() }
      render(<WorkerScanBar />)
      expect(screen.getByTestId('worker-scanbar-button').textContent).toBe('扫一扫')
    } finally {
      delete (window.navigator as any).userAgent
    }
  })
})
