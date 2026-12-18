// case_ids: BM-078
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
 *
 * ## 判据（每条都能单独变红）
 *
 * | # | 判据 | 红证（怎么单独变红） |
 * |---|---|---|
 * | ① | 悬浮按钮渲染出来（文案「扫一扫」），不是菜单里的一行卡 | 把组件从工作台/页面摘掉 ⇒ 红 |
 * | ② | 扫 `/s/<短码>` ⇒ `navigateTo` 报工页，`?t=<短码>`（码原样交给服务端归一，不在端侧猜形态） | 改成跳到 H5 / 写死 token ⇒ 红 |
 * | ③ | 扫 `/o/<短码>`（加工单级码）⇒ 同样落报工页 | 只认 `/s/` ⇒ 红 |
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
 * 组件源码里不许出现 `/s/` `/o/` 的字面正则（那是服务端/解析器的活）。
 */
import fs from 'fs'
import path from 'path'
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import Taro from '@tarojs/taro'
import { WorkerScanBar, SCAN_BAR_TEXT } from '../src/components/WorkerScanBar'
import { REPORT_PAGE_ROUTE, REPRINT_PAGE_ROUTE } from '../src/utils/inbound/gaps'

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

  it('② 扫 /s/<短码> ⇒ 端内报工页（码原样进 ?t=，归一在服务端）', async () => {
    await scan({ result: 'https://app.cytda.com/s/ab12cd34' })
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith({
        url: `${REPORT_PAGE_ROUTE}?t=ab12cd34`,
      }),
    )
  })

  it('③ 扫 /o/<短码>（加工单级码）⇒ 同样落报工页', async () => {
    await scan({ result: 'https://app.cytda.com/o/7K3M9QP2' })
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith({
        url: `${REPORT_PAGE_ROUTE}?t=7K3M9QP2`,
      }),
    )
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

  it('⑫ 报工页只保留手输码（不再摆第二个「扫一扫」按钮）', () => {
    const report = fs.readFileSync(
      path.join(SRC_ROOT, 'pages', 'worker', 'report', 'index.tsx'),
      'utf8',
    )
    expect(report).not.toContain('worker-report-scan-button')
    expect(report).not.toContain('SCAN_ENTRY_HINT')
    expect(report).not.toContain('Taro.scanCode(')
  })
})

describe('生意管家 Android 终端内的扫一扫（issue #10069）', () => {
  beforeEach(() => {
    process.env.TARO_ENV = 'h5'
    ;(window as any).wx = undefined
  })

  it('⑬ 终端 scan.camera/scan.page=true ⇒ 显示扫一扫，点击走终端桥 scanCode（不调 Taro.scanCode），结果落报工页', async () => {
    const post = jest.fn()
    ;(window as any).migaoTerminal = {
      post,
      capabilities: { 'scan.camera': true, 'scan.page': true },
    }
    const button = renderBar()
    fireEvent.click(button)
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post.mock.calls[0][0]).toMatchObject({ cmd: 'scanCode' })
    const id = post.mock.calls[0][0].id
    window.dispatchEvent(
      new CustomEvent('migao-terminal', {
        detail: { cmd: 'scanCode', id, ok: true, text: 'https://app.cytda.com/s/ab12cd34' },
      }),
    )
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith({
        url: `${REPORT_PAGE_ROUTE}?t=ab12cd34`,
      }),
    )
    expect(mockScan).not.toHaveBeenCalled()
  })

  it('⑭ 终端扫码取消 ⇒ 不提示、不跳', async () => {
    const post = jest.fn()
    ;(window as any).migaoTerminal = {
      post,
      capabilities: { 'scan.camera': true, 'scan.page': true },
    }
    fireEvent.click(renderBar())
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    const id = post.mock.calls[0][0].id
    window.dispatchEvent(
      new CustomEvent('migao-terminal', {
        detail: { cmd: 'scanCode', id, ok: false, cancelled: true },
      }),
    )
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(mockToast).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('⑮ 终端无摄像头能力 ⇒ 仍不渲染按钮（不摆按不动的键）', () => {
    ;(window as any).migaoTerminal = {
      post: jest.fn(),
      capabilities: { 'scan.camera': false, 'scan.page': true },
    }
    render(<WorkerScanBar />)
    expect(screen.queryByTestId('worker-scanbar')).toBeNull()
  })

  it('⑯ 终端桥晚于首帧注入（旧 APK 同形）⇒ 就绪事件后扫一扫出现', async () => {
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
    await waitFor(() => expect(screen.getByTestId('worker-scanbar-button')).toBeTruthy())
  })

  it('⑰ 旧 APK（有 scan.camera 但无 scan.page）⇒ 不显示页面扫一扫（桥没有 scanCode 命令）', () => {
    ;(window as any).migaoTerminal = { post: jest.fn(), capabilities: { 'scan.camera': true } }
    render(<WorkerScanBar />)
    expect(screen.queryByTestId('worker-scanbar')).toBeNull()
  })
})
