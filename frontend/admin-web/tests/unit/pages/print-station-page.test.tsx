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
