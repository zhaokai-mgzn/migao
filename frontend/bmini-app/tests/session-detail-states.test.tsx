// case_ids: BM-071, BM-076, BM-047
/**
 * 会话详情 / 顾客档案的**失败 ≠ 空**（issue #10605 M11）
 *
 * | # | 判据 | 红证 |
 * |---|---|---|
 * | ① | 会话详情 404（会话不存在）⇒ 明确说「没有找到这个会话」，**不**渲染「匿名客户 / 暂无消息」 | 把 404 当空 ⇒ 红 |
 * | ② | 会话详情 500（读取失败）⇒ 失败文案 + 「重试」按钮；点它重拉，成功后恢复消息 | 失败画成空 / 无重试 ⇒ 红 |
 * | ③ | 顾客档案读取失败 ⇒ 显示「读取失败」，**不**显示「新客户（未建档案）」；点重试后正常显示 | 失败当新客户 ⇒ 红 |
 * | ④ | 加载中不渲染「匿名客户 / 暂无消息」 | loading 当空 ⇒ 红 |
 */
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

jest.mock('@tarojs/taro', () => {
  const taro = {
    showToast: jest.fn(),
    showModal: jest.fn(() => Promise.resolve({ confirm: true, cancel: false })),
    navigateBack: jest.fn(),
    getStorageSync: jest.fn(() => 'token-1'),
    setStorageSync: jest.fn(),
    removeStorageSync: jest.fn(),
    redirectTo: jest.fn(),
  }
  return {
    __esModule: true,
    default: taro,
    useRouter: () => ({ params: { id: 's1' } }),
    useDidShow: jest.fn(),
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

import { get } from '../src/utils/request'
import SessionDetailPage from '../src/pages/sessions/detail/index'

const mockGet = get as jest.MockedFunction<typeof get>

const DETAIL = {
  id: 's1',
  customerId: 'c1',
  customerName: '张三',
  employeeId: 'e1',
  employeeName: '客服A',
  status: 'active',
  reason: null,
  messages: [
    { id: 'm1', senderType: 'customer', content: '你好，想问一下窗帘', createdAt: '2026-12-27T10:00:00+08:00' },
  ],
}

function serverError(statusCode: number, message: string): Error {
  return Object.assign(new Error(`Request failed with status ${statusCode}`), {
    statusCode,
    data: { success: false, error: { message } },
  })
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe('会话详情三态（issue #10605 M11）', () => {
  it('① 404 ⇒ 「没有找到这个会话」，不渲染匿名客户 / 暂无消息', async () => {
    mockGet.mockImplementation((url: string) => {
      if (String(url).endsWith('/customer')) {
        return Promise.resolve({ success: true, data: { stage: 'new' } } as never)
      }
      return Promise.reject(serverError(404, '会话不存在'))
    })
    render(<SessionDetailPage />)

    expect(await screen.findByTestId('session-detail-not-found')).toBeTruthy()
    expect(screen.getByText('没有找到这个会话（可能已结束或被删除）')).toBeTruthy()
    expect(screen.queryByText('匿名客户')).toBeNull()
    expect(screen.queryByText('暂无消息')).toBeNull()
    // 没有详情就不渲染顾客档案条（不能凭空说「新客户」）
    expect(screen.queryByTestId('customer-bar')).toBeNull()
  })

  it('② 读取失败 ⇒ 失败文案 + 重试；点重试成功后恢复消息', async () => {
    let detailCalls = 0
    mockGet.mockImplementation((url: string) => {
      if (String(url).endsWith('/customer')) {
        return Promise.resolve({ success: true, data: { stage: 'new' } } as never)
      }
      detailCalls += 1
      if (detailCalls === 1) return Promise.reject(serverError(500, '服务暂时不可用'))
      return Promise.resolve({ success: true, data: DETAIL } as never)
    })
    render(<SessionDetailPage />)

    expect(await screen.findByTestId('session-detail-error')).toBeTruthy()
    expect(screen.getByText('会话详情加载失败')).toBeTruthy()
    expect(screen.queryByText('暂无消息')).toBeNull()
    expect(screen.queryByText('匿名客户')).toBeNull()

    fireEvent.click(screen.getByTestId('session-detail-retry'))
    await waitFor(() => expect(detailCalls).toBe(2))
    expect(await screen.findByText('你好，想问一下窗帘')).toBeTruthy()
    expect(screen.queryByTestId('session-detail-error')).toBeNull()
  })

  it('③ 顾客档案读取失败 ⇒ 「读取失败」而不是「新客户（未建档案）」；重试后恢复', async () => {
    let customerCalls = 0
    mockGet.mockImplementation((url: string) => {
      if (String(url).endsWith('/customer')) {
        customerCalls += 1
        if (customerCalls === 1) return Promise.reject(serverError(500, '客户服务异常'))
        return Promise.resolve({ success: true, data: { stage: 'old', name: '李四' } } as never)
      }
      return Promise.resolve({ success: true, data: DETAIL } as never)
    })
    render(<SessionDetailPage />)

    await screen.findByTestId('customer-bar')
    await waitFor(() =>
      expect(screen.getByTestId('customer-stage').textContent).toBe('读取失败'),
    )
    expect(screen.queryByText('新客户（未建档案）')).toBeNull()
    // 读取失败期间不给「关联顾客 / 新建顾客」（避免按错误认知写数据）
    expect(screen.queryByTestId('customer-open-create')).toBeNull()

    fireEvent.click(screen.getByTestId('customer-retry'))
    await waitFor(() => expect(customerCalls).toBe(2))
    expect(await screen.findByText('老客户 · 李四')).toBeTruthy()
  })

  it('④ 加载中不渲染「匿名客户 / 暂无消息」', async () => {
    let release: (value: any) => void = () => {}
    mockGet.mockReturnValue(new Promise((resolve) => { release = resolve }) as never)
    render(<SessionDetailPage />)

    expect(screen.getByTestId('session-detail-loading')).toBeTruthy()
    expect(screen.queryByText('匿名客户')).toBeNull()
    expect(screen.queryByText('暂无消息')).toBeNull()
    release({ success: true, data: DETAIL })
    await screen.findByText('你好，想问一下窗帘')
  })
})
