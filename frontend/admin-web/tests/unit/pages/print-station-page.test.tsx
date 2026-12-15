// case_ids: ST-021
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import PrintPage from '@/app/print/[token]/page'

vi.mock('@/lib/use-route-id', () => ({ useRouteId: () => 'tok' }))
vi.mock('@/components/orders', () => ({
  QuotationDoc: () => <div data-testid="quotation-doc" />,
  SalesDoc: () => <div data-testid="sales-doc" />,
  ProcessingDoc: () => <div data-testid="processing-doc" />,
}))
vi.mock('@/components/production/TaskCardPrint', () => ({
  default: () => <div data-testid="labels-doc" />,
}))
vi.mock('@/lib/wash-label-content', () => ({ toWashLabelInputs: () => [] }))

function jsonBody(data: unknown) {
  return { ok: true, json: async () => ({ success: true, data }) }
}

function mockFetch(handlers: Record<string, unknown>) {
  const fn = vi.fn(async (url: string) => {
    const key = Object.keys(handlers).find((prefix) => String(url).startsWith(prefix))
    const value = key ? handlers[key] : null
    if (value === 'MISSING') {
      return { ok: false, status: 404, json: async () => ({ success: false }) }
    }
    return jsonBody(value)
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

describe('打印站打印页 /print/<token>（issue #9871）', () => {
  beforeEach(() => {
    ;(window as unknown as { __MIGAO_PRINT_READY__?: boolean }).__MIGAO_PRINT_READY__ = false
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('valid token: loads job + order with short-lived bearer token, renders the doc, signals ready', async () => {
    const fetchMock = mockFetch({
      '/api/print/pages/tok': {
        jobId: 77,
        docTarget: 'quotation',
        orderId: 'order-1',
        mediaId: 'a4',
        printerName: 'HP LaserJet Pro MFP M126a',
        accessToken: 'short-token',
      },
      '/api/auth/me': { user: { id: 'u-1', username: 'yjfz02', tenantName: '亿家纺织' }, roles: [], permissions: [] },
      '/api/admin/orders/order-1': { id: 'order-1', customerName: '赵凯' },
      '/api/admin/orders/order-1/shipments': null,
      '/api/admin/production/orders/order-1/operations': { positions: [] },
      '/api/admin/processing-orders/order-1': null,
    })

    render(<PrintPage />)

    await waitFor(() => expect(screen.getByTestId('quotation-doc')).toBeInTheDocument())
    const orderCall = fetchMock.mock.calls.find((call) => String(call[0]).startsWith('/api/admin/orders/order-1')) as
      | [string, RequestInit]
      | undefined
    expect(orderCall?.[1]?.headers).toMatchObject({ Authorization: 'Bearer short-token' })
    await waitFor(() =>
      expect((window as unknown as { __MIGAO_PRINT_READY__?: boolean }).__MIGAO_PRINT_READY__).toBe(true),
    )
  })

  it('calls the API through NEXT_PUBLIC_API_BASE_URL (print page is on merchant host where /api is not proxied)', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://api.example.com')
    // API_BASE 是**模块级常量**（构建期内联）⇒ 这里必须 reset 后动态 import 才能拿到新 env
    vi.resetModules()
    const { default: FreshPrintPage } = await import('@/app/print/[token]/page')
    const fetchMock = mockFetch({
      'https://api.example.com/api/print/pages/tok': {
        jobId: 77,
        docTarget: 'quotation',
        orderId: 'order-1',
        mediaId: 'a4',
        printerName: 'HP LaserJet Pro MFP M126a',
        accessToken: 'short-token',
      },
      'https://api.example.com/api/auth/me': { user: { id: 'u-1', username: 'yjfz02' }, roles: [], permissions: [] },
      'https://api.example.com/api/admin/orders/order-1': { id: 'order-1', customerName: '赵凯' },
      'https://api.example.com/api/admin/orders/order-1/shipments': null,
      'https://api.example.com/api/admin/production/orders/order-1/operations': { positions: [] },
      'https://api.example.com/api/admin/processing-orders/order-1': null,
    })

    render(<FreshPrintPage />)

    await waitFor(() => expect(screen.getByTestId('quotation-doc')).toBeInTheDocument())
    const urls = fetchMock.mock.calls.map((call) => String(call[0]))
    expect(urls[0]).toBe('https://api.example.com/api/print/pages/tok')
    expect(urls.every((url) => url.startsWith('https://api.example.com/api/'))).toBe(true)
  })

  it('invalid/expired token: shows an actionable error instead of a blank page', async () => {
    mockFetch({ '/api/print/pages/tok': 'MISSING' })

    render(<PrintPage />)

    await waitFor(() =>
      expect(screen.getByTestId('print-page-error')).toHaveTextContent('打印链接无效或已过期'),
    )
  })

  it('missing order data: shows read-failure message and does not signal ready', async () => {
    mockFetch({
      '/api/print/pages/tok': {
        jobId: 77,
        docTarget: 'sales',
        orderId: 'order-1',
        mediaId: 'a4',
        printerName: 'HP',
        accessToken: 'short-token',
      },
      '/api/auth/me': { user: { id: 'u-1', tenantName: '亿家纺织' } },
      '/api/admin/orders/order-1': 'MISSING',
    })

    render(<PrintPage />)

    await waitFor(() => expect(screen.getByTestId('print-page-error')).toHaveTextContent('读取单据失败'))
    expect((window as unknown as { __MIGAO_PRINT_READY__?: boolean }).__MIGAO_PRINT_READY__).toBe(false)
  })
})

/**
 * 判据：打印页取数必须走**配置的后端域名**（`NEXT_PUBLIC_API_BASE_URL`），不许写相对 `/api/...`。
 *
 * 实测形态（2026-12-15，测试环境）：打印页跑在 `merchant.migaozn.com`，而 `/api/**` 只在
 * `api.migaozn.com`；相对路径会被 Next 接走 ⇒ `merchant.migaozn.com/api/print/pages/<token>`
 * 回的是 **HTML 404** ⇒ 页面永远显示「打印链接无效或已过期」，真机就没法出纸。
 */
describe('打印站打印页 · 后端地址前缀', () => {
  it('fetch 的 URL 以 NEXT_PUBLIC_API_BASE_URL 开头（不是相对路径）', async () => {
    vi.resetModules()
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://api.example.test/')
    const fetchMock = vi.fn(async (url: string) => {
      expect(url.startsWith('https://api.example.test/')).toBe(true)
      if (url.includes('/api/print/pages/')) {
        return {
          ok: true,
          json: async () => ({
            data: { jobId: 1, docTarget: 'labels', orderId: 'o1', mediaId: 'label-50x140', printerName: 'XP-80C', accessToken: null },
          }),
        } as unknown as Response
      }
      return { ok: false, json: async () => ({}) } as unknown as Response
    })
    vi.stubGlobal('fetch', fetchMock)
    const { default: PrintPage } = await import('@/app/print/[token]/page')
    const { render, waitFor } = await import('@testing-library/react')
    render(<PrintPage />) // 需要 route id：本文件顶部已有 mock 提供 token
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(fetchMock.mock.calls.every((call) => String(call[0]).startsWith('https://api.example.test/'))).toBe(true)
    vi.unstubAllEnvs()
  })
})
