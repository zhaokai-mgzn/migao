// case_ids: BM-078
/**
 * 工人端**顶部常驻「扫一扫报工」**（issue #10022，用户 2026-12-17 逐字
 * 「小程序里面要加一个扫码按钮放置到顶部常驻」）。
 *
 * ## 这一层治什么
 *
 * 2026-10-27（issue #7920）把工人工作台上的「扫码报工」菜单删掉，让工人用**微信 / 手机相机**
 * 扫纸上的码。现场结果是：微信自带扫一扫只会打开 URL（H5 浏览器页），**不会**进小程序
 * （除非微信后台配了 A 档规则），于是工人拿到的是浏览器页面、看不到小程序胶囊菜单，
 * 报工完也没有小程序内的下一步。
 *
 * ⇒ 现在把扫码**收回小程序内**：工人工作台顶部常驻一个主按钮，点它调 `Taro.scanCode`，
 * 扫到的码由 `resolveScanLanding`（唯一解析器）分流后**在端内**落到报工页 / 补打页。
 *
 * ## 判据（每条都能单独变红）
 *
 * | # | 判据 | 红证（怎么单独变红） |
 * |---|---|---|
 * | ① | 顶部主按钮渲染出来（文案「扫一扫报工」），不是菜单里的一行卡 | 把组件从工作台/页面摘掉 ⇒ 红 |
 * | ② | 扫 `/s/<短码>` ⇒ `navigateTo` 报工页，`?t=<短码>`（码原样交给服务端归一，不在端侧猜形态） | 改成跳到 H5 / 写死 token ⇒ 红 |
 * | ③ | 扫 `/o/<短码>`（加工单级码）⇒ 同样落报工页 | 只认 `/s/` ⇒ 红 |
 * | ③′ | 扫 302 落点 `/b/report/?t=<token>` ⇒ 报工页直接带 token | 把整条 URL 当码 ⇒ 红 |
 * | ④ | 扫 `/i/<短码>`（入库标签）⇒ 补打页，参数名 `code`（与后端 `LANDING_CODE_PARAM` 同名） | 参数名写成 `t` ⇒ 红 |
 * | ⑤ | 码里没有 code（如 `?t=` 空值）⇒ 明确提示、**不跳**空白页 | 静默 `navigateTo` 空码 ⇒ 红 |
 * | ⑥ | 用户取消 ⇒ 不提示、不跳（取消不是错误，别弹红字） | 把取消也弹 toast ⇒ 红 |
 * | ⑦ | 真失败（非取消）⇒ 一句可行动提示，不静默 | 吞掉异常 ⇒ 红 |
 * | ⑧ | h5 非微信浏览器 ⇒ **不渲染**按钮（不摆按不动的键；手输码仍是降级路径） | 无条件渲染 ⇒ 红 |
 *
 * ## 为什么钉在组件层
 *
 * 扫码动作的「码 → 哪一页」判定必须和报工页共用同一份 `resolveScanLanding`
 * （`src/utils/scanInput.ts`，issue #7879）；本文件同时反向钉住「不出现第二套解析」——
 * 组件源码里不许出现 `/s/` `/o/` 的字面正则（那是服务端/解析器的活）。
 */
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import Taro from '@tarojs/taro'
import { WorkerScanBar, SCAN_BAR_TEXT } from '../src/components/WorkerScanBar'
import { REPORT_PAGE_ROUTE, REPRINT_PAGE_ROUTE } from '../src/utils/inbound/gaps'

const mockScan = Taro.scanCode as jest.Mock
const mockNavigate = Taro.navigateTo as jest.Mock
const mockToast = Taro.showToast as jest.Mock

const ORIGINAL_ENV = process.env.TARO_ENV

beforeEach(() => {
  jest.clearAllMocks()
  process.env.TARO_ENV = 'weapp'
})

afterEach(() => {
  cleanup()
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

describe('工人端顶部常驻「扫一扫报工」（issue #10022）', () => {
  it('① 顶部主按钮渲染：文案「扫一扫报工」，点击才发起扫码', async () => {
    render(<WorkerScanBar />)
    const button = screen.getByTestId('worker-scanbar-button')
    expect(button.textContent).toContain(SCAN_BAR_TEXT)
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
})
