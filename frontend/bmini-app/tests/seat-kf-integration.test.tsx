// case_ids: BM-071
/**
 * 移动坐席 × 微信客服通道联通（issue #9759）
 *
 * ## 治的形态
 *
 * PC 在线接待工作台早已接上微信客服（AI 接待 / 人工接管 / 出站 outbox），而商家小程序的坐席页
 * 还停在 #2977 时代：**接管必失败**（发空对象，后端 `employeeId` 是 `@NotBlank`）、
 * **手机端从不签注坐席**（`/me` 没人调 ⇒ #9604 自动分配轮不到纯手机坐席）、
 * **发不出去没有原因**（企微 2/3 态 / 48h 额度都只剩一句「发送失败，请重试」）、
 * **顾客图片显示成 `in/<media_id>`**、顾客没有昵称时显示「匿名客户」。
 *
 * ## 判据（每条都能单独变红）
 *
 * | # | 判据 | 红证（怎么让它单独变红） |
 * |---|---|---|
 * | 1 | 接管 = 先 `GET /me` 再 `POST /assign`，请求体逐字 `{employeeId}` | 退回空对象 / 不取坐席 ⇒ 红 |
 * | 2 | 接管失败 ⇒ 服务端 `error.message` 逐字上屏 | 吞成「接管失败，请重试」⇒ 红 |
 * | 3 | `kfState=2/3/4` ⇒ 不渲染输入区 + 横幅含「本平台发不出消息」 | 把 2/3 当可发 / 只弹 toast ⇒ 红 |
 * | 4 | 对照读数：`kfState=1` ⇒ 输入区在、可发送 | 恒拦 ⇒ 红 |
 * | 5 | 48h 额度用尽 ⇒ 输入区不渲染 + 额度读数；对照：未用尽可发 | 忽略 budget / 锁死普通会话 ⇒ 红 |
 * | 6 | 发送失败 ⇒ 服务端原因上屏（不是通用文案） | 只显示「发送失败，请重试」⇒ 红 |
 * | 7 | 图片消息 ⇒ `<Image src="data:image/...">`；接口失败 ⇒「［图片］（加载失败）」且**不出现媒体 key** | 渲染 `in/…` 文本 ⇒ 红 |
 * | 8 | KF 会话无昵称 ⇒「微信顾客 · 尾号」 | 显示「匿名客户」⇒ 红 |
 * | 9 | 纯函数口径：非 KF 会话不受预算影响（不锁死） | 把预算套在所有会话上 ⇒ 红 |
 */
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

jest.mock('@tarojs/taro', () => {
  const taro = {
    request: jest.fn(),
    showToast: jest.fn(),
    showModal: jest.fn(() => Promise.resolve({ confirm: true, cancel: false })),
    navigateBack: jest.fn(),
    getStorageSync: jest.fn(() => 'token-1'),
    setStorageSync: jest.fn(),
    removeStorageSync: jest.fn(),
    hideTabBar: jest.fn(),
    redirectTo: jest.fn(),
  }
  return {
    __esModule: true,
    default: taro,
    useRouter: () => ({ params: { id: 's1' } }),
    useDidShow: jest.fn(),
    useDidHide: jest.fn(),
  }
})

jest.mock('../src/utils/request', () => ({
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  del: jest.fn(),
}))

// 身份护栏与本判据无关（它自己有类级守卫：tests/role-guard.test.tsx）
jest.mock('../src/utils/roleGuard', () => ({
  useMerchantSurfaceGuard: () => undefined,
}))

import Taro from '@tarojs/taro'
import { get, post } from '../src/utils/request'
import SessionDetailPage from '../src/pages/sessions/detail/index'
import {
  arrayBufferToDataUrl,
  base64Of,
  serverMessageOf,
  type AgentSessionDetail,
} from '../src/services/agentSessionService'
import {
  customerDisplayName,
  isKfBudgetExhausted,
  isKfImageMessage,
  kfBlockedReason,
  kfCanReply,
} from '../src/utils/kfSessionStatus'

const mockGet = get as jest.MockedFunction<typeof get>
const mockPost = post as jest.MockedFunction<typeof post>
const mockRequest = Taro.request as jest.Mock

/** 一条已接管的人工会话（默认 KF 可发态 `kfState=1`）。 */
function detailOf(over: Partial<AgentSessionDetail> = {}): AgentSessionDetail {
  return {
    id: 's1',
    customerId: 'c1',
    customerName: '张三',
    employeeId: 'e1',
    employeeName: '客服A',
    aiSessionId: 'kf-1',
    status: 'active',
    reason: null,
    messages: [],
    ...over,
  }
}

/** 服务端失败的形态：`utils/request` 抛出的 Error 带 `statusCode` + `data`（ApiResponse 信封） */
function serverError(statusCode: number, message: string): Error {
  return Object.assign(new Error(`Request failed with status ${statusCode}`), {
    statusCode,
    data: { success: false, error: { message } },
  })
}

function renderDetail(detail: AgentSessionDetail) {
  mockGet.mockImplementation((path: string) => {
    if (path === '/api/admin/agent-sessions/me') {
      return Promise.resolve({ success: true, data: { id: 'seat-9', name: '客服A', status: 'online' } } as never)
    }
    return Promise.resolve({ success: true, data: detail } as never)
  })
  return render(<SessionDetailPage />)
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).buffer

beforeEach(() => {
  jest.clearAllMocks()
  mockRequest.mockResolvedValue({ statusCode: 200, data: PNG })
})

describe('判据 1/2 — 接管：先签注坐席，再带 employeeId 分配', () => {
  it('接管请求体逐字 {employeeId}，且 /me 先于 assign（空对象 = #9759 的原缺陷）', async () => {
    renderDetail(detailOf({ employeeId: null, status: 'waiting' }))
    const assign = await screen.findByText('接管')
    fireEvent.click(assign)

    await waitFor(() => expect(mockPost).toHaveBeenCalled())
    const [path, body] = mockPost.mock.calls[0]
    expect(path).toBe('/api/admin/agent-sessions/s1/assign')
    // 🔴 红证：改回 `{}` 这一行就红（后端 @NotBlank 必拒）
    expect(body).toEqual({ employeeId: 'seat-9' })

    const meCalls = mockGet.mock.calls.filter(([p]) => p === '/api/admin/agent-sessions/me')
    expect(meCalls.length).toBe(1)
  })

  it('接管失败 ⇒ 服务端原因逐字上屏（不是「接管失败，请重试」）', async () => {
    mockPost.mockRejectedValue(
      serverError(422, '该员工已达到最大并发会话数: 5'),
    )
    renderDetail(detailOf({ employeeId: null, status: 'waiting' }))
    fireEvent.click(await screen.findByText('接管'))

    await waitFor(() => expect(screen.getByTestId('seat-action-error')).toBeTruthy())
    expect(screen.getByText('该员工已达到最大并发会话数: 5')).toBeTruthy()
  })
})

describe('判据 3/4 — 企微状态决定能不能发（事前说明）', () => {
  it.each([2, 3, 4])('kfState=%s ⇒ 不渲染输入区 + 逐字说明「本平台发不出消息」', async (state) => {
    renderDetail(detailOf({ channel: 'wechat_kf', kfState: state }))
    await waitFor(() => expect(screen.getByTestId('kf-blocked')).toBeTruthy())
    expect(screen.getByTestId('kf-blocked').textContent).toContain('本平台发不出消息')
    expect(screen.queryByPlaceholderText('输入回复内容…')).toBeNull()
  })

  it('对照读数：kfState=1 ⇒ 输入区在（不恒拦）', async () => {
    renderDetail(detailOf({ channel: 'wechat_kf', kfState: 1 }))
    await waitFor(() => expect(screen.getByPlaceholderText('输入回复内容…')).toBeTruthy())
    expect(screen.queryByTestId('kf-blocked')).toBeNull()
  })
})

describe('判据 5/9 — 48h 额度只对微信客服会话生效', () => {
  it('额度用尽 ⇒ 不渲染输入区 + 「额度已用尽」读数', async () => {
    renderDetail(detailOf({ channel: 'wechat_kf', kfState: 1, budgetUsed: 5, budgetLimit: 5 }))
    await waitFor(() => expect(screen.getByTestId('kf-budget-exhausted')).toBeTruthy())
    expect(screen.getByTestId('kf-budget-exhausted').textContent).toContain('5/5')
    expect(screen.queryByPlaceholderText('输入回复内容…')).toBeNull()
  })

  it('对照读数：额度未用尽 ⇒ 可发', async () => {
    renderDetail(detailOf({ channel: 'wechat_kf', kfState: 1, budgetUsed: 1, budgetLimit: 5 }))
    await waitFor(() => expect(screen.getByPlaceholderText('输入回复内容…')).toBeTruthy())
    expect(screen.queryByTestId('kf-budget-exhausted')).toBeNull()
  })
})

describe('判据 6 — 发送失败把服务端原因带给坐席', () => {
  it('服务端 error.message 逐字上屏', async () => {
    mockPost.mockRejectedValue(
      serverError(422, '会话正由企微侧人工客服接待（state=3），本平台发不出消息'),
    )
    renderDetail(detailOf({ channel: 'wechat_kf', kfState: 1 }))
    const input = await screen.findByPlaceholderText('输入回复内容…')
    fireEvent.change(input, { target: { value: '您好' } })
    fireEvent.click(screen.getByText('发送'))

    await waitFor(() => expect(screen.getByTestId('seat-action-error')).toBeTruthy())
    expect(screen.getByText('会话正由企微侧人工客服接待（state=3），本平台发不出消息')).toBeTruthy()
  })
})

describe('判据 7 — 顾客图片：渲染图片，绝不展示 media_id', () => {
  it('contentType=image + in/<media_id> ⇒ data URL 的 <Image>', async () => {
    renderDetail(detailOf({
      messages: [{
        id: 'm1', senderType: 'customer', contentType: 'image',
        content: 'in/media-1', createdAt: '2026-12-08T00:00:00+08:00',
      }],
    }))
    const image = await screen.findByTestId('kf-image')
    expect(String(image.getAttribute('src'))).toMatch(/^data:image\/png;base64,/)
    expect(screen.queryByText('in/media-1')).toBeNull()
    expect(mockRequest).toHaveBeenCalledWith(expect.objectContaining({
      responseType: 'arraybuffer',
      url: expect.stringContaining('/api/admin/kf/media?key=in%2Fmedia-1'),
    }))
  })

  it('取不到图片 ⇒「［图片］（加载失败）」，仍然不出现媒体 key', async () => {
    mockRequest.mockResolvedValue({ statusCode: 404, data: '' })
    renderDetail(detailOf({
      messages: [{
        id: 'm2', senderType: 'customer', contentType: 'image',
        content: 'in/media-2', createdAt: '2026-12-08T00:00:00+08:00',
      }],
    }))
    // 先「［图片］」（加载中）再落失败态：等失败文案出现，而不是等元素出现（后者是加载态就会命中）
    await waitFor(() => expect(screen.getByText('［图片］（加载失败）')).toBeTruthy())
    expect(screen.getByTestId('kf-image-fallback').textContent).toContain('［图片］（加载失败）')
    expect(document.body.textContent || '').not.toContain('in/media-2')
  })
})

describe('判据 8 — 顾客标识与纯函数口径', () => {
  it('KF 会话无昵称 ⇒「微信顾客 · 尾号」（与 PC 同口径）', async () => {
    renderDetail(detailOf({ customerName: null, externalUserid: 'wmABC1234' }))
    await waitFor(() => expect(screen.getByText('微信顾客 · 1234')).toBeTruthy())
  })

  it('kfBlockedReason / kfCanReply / isKfBudgetExhausted / customerDisplayName 逐条口径', () => {
    expect(kfCanReply({ kfState: null })).toBe(true)
    expect(kfCanReply({ kfState: 0 })).toBe(true)
    expect(kfCanReply({ kfState: 2 })).toBe(false)
    expect(kfBlockedReason({ kfState: 1 })).toBeNull()
    expect(kfBlockedReason({ kfState: 2 })).toContain('本平台发不出消息')
    expect(kfBlockedReason({ kfState: 4 })).toContain('本段会话已结束')

    // 🔴 非 KF 会话不受 48h 预算影响（不能因为服务端漏字段就把普通会话锁死）
    expect(isKfBudgetExhausted({ channel: null, budgetUsed: 9, budgetLimit: 5 })).toBe(false)
    expect(isKfBudgetExhausted({ channel: 'wechat_kf', budgetUsed: 5, budgetLimit: 5 })).toBe(true)

    expect(customerDisplayName({ customerName: '李四' })).toBe('李四')
    expect(customerDisplayName({ customerName: null, externalUserid: 'wmXYZ9876' })).toBe('微信顾客 · 9876')
    expect(customerDisplayName({})).toBe('匿名客户')

    expect(isKfImageMessage({ contentType: 'image', content: 'out/a.png' })).toBe(true)
    expect(isKfImageMessage({ contentType: 'image', content: 'https://x/y.png' })).toBe(false)
    expect(isKfImageMessage({ contentType: 'text', content: 'in/media-1' })).toBe(false)
  })
})

describe('服务端原因提取与图片编码（纯函数）', () => {
  it('serverMessageOf 读 ApiResponse 信封；读不到用兜底', () => {
    expect(serverMessageOf({ data: { error: { message: ' 原因 A ' } } }, '兜底')).toBe('原因 A')
    expect(serverMessageOf({ data: { message: '原因 B' } }, '兜底')).toBe('原因 B')
    expect(serverMessageOf(new Error('boom'), '兜底')).toBe('兜底')
  })

  it('base64 / data URL：PNG 魔数被识别，空字节返回 null', () => {
    expect(arrayBufferToDataUrl(PNG)).toBe(`data:image/png;base64,${base64Of(new Uint8Array(PNG))}`)
    expect(base64Of(new Uint8Array([0x66]))).toBe('Zg==')
    expect(arrayBufferToDataUrl(new ArrayBuffer(0))).toBeNull()
    expect(arrayBufferToDataUrl(null)).toBeNull()
  })
})
