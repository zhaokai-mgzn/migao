// case_ids: ST-021
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import PrintPage from '@/app/print/[token]/page'
import { useAuthStore } from '@/store/auth'

const { mockedPeekPaymentQrcodes } = vi.hoisted(() => ({ mockedPeekPaymentQrcodes: vi.fn() }))

vi.mock('@/lib/use-payment-qrcodes', () => ({
  peekPaymentQrcodes: mockedPeekPaymentQrcodes,
  loadPaymentQrcodesOnce: vi.fn(async () => ({})),
}))

vi.mock('@/lib/use-route-id', () => ({ useRouteId: () => 'tok' }))
vi.mock('@/components/orders', async () => {
  const { useDocHeader } = await import('@/lib/doc-header-context')
  return {
    // 单据替身把生效抬头读出来（issue #10373：打印页必须按任务记录的抬头渲染）
    QuotationDoc: () => <div data-testid="quotation-doc" data-header={useDocHeader()?.companyName ?? ''} />,
    SalesDoc: ({ media }: { media?: string }) => (
      <div data-testid="sales-doc" data-media={media ?? ''} />
    ),
    ProcessingDoc: () => <div data-testid="processing-doc" />,
    // issue #11086：加工类型销售单（报价单版式、只保留针式一版）
    ProcessingSalesDoc: ({ printTarget }: { printTarget?: string }) => (
      <div
        data-testid="processing-sales-doc"
        data-media="continuous-241x140"
        data-print-target={printTarget ?? ''}
      />
    ),
  }
})
vi.mock('@/components/production/TaskCardPrint', async () => {
  const { useDocHeader } = await import('@/lib/doc-header-context')
  return {
    default: ({ washLabelTitle }: { washLabelTitle?: string }) => (
      <div
        data-testid="labels-doc"
        data-wash-label-title={washLabelTitle ?? ''}
        data-header={useDocHeader()?.companyName ?? ''}
      />
    ),
  }
})
vi.mock('@/lib/wash-label-content', () => ({
  toWashLabelInputs: () => [],
  // issue #10797：水洗唛抬头取值链（客户专属 → 单据抬头 → 企业名称）
  washLabelCompanyTitle: (...candidates: Array<string | null | undefined>) =>
    candidates.find((c) => typeof c === 'string' && c.trim() !== '')?.trim() ?? '',
  // issue #10393：专属唛配置读面未返回时的内置回落（option-catalog 会读这一份）
  WASH_LABEL_OPTION_GROUPS: [
    { label: '余料带回', options: ['余料带回-布', '余料带回-纱'] },
    { label: '绑带', options: ['布绑带', '纱绑带'] },
  ],
}))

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
    useAuthStore.setState({ accessToken: null, user: null })
    mockedPeekPaymentQrcodes.mockReturnValue(null)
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
    // issue #9983：短时效 token 必须进 axios 的登录态 —— 报价单收款码走 axios，否则 401 静默无码
    await waitFor(() => expect(useAuthStore.getState().accessToken).toBe('short-token'))
    await waitFor(() =>
      expect((window as unknown as { __MIGAO_PRINT_READY__?: boolean }).__MIGAO_PRINT_READY__).toBe(true),
    )
  })

  it('🔴 红证（issue #9983）：报价单收款码 Promise 未落地前不得置就绪', async () => {
    let resolveQrcodes: (value: Record<string, unknown>) => void = () => {}
    const pending = new Promise<Record<string, unknown>>((resolve) => {
      resolveQrcodes = resolve
    })
    mockedPeekPaymentQrcodes.mockReturnValue(pending)
    mockFetch({
      '/api/print/pages/tok': {
        jobId: 78,
        docTarget: 'quotation',
        orderId: 'order-1',
        mediaId: 'a4',
        printerName: 'HP',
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
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect((window as unknown as { __MIGAO_PRINT_READY__?: boolean }).__MIGAO_PRINT_READY__).toBe(false)

    resolveQrcodes({ wechat: { imageUrl: 'https://oss.example.com/wx.png' } })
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

  it.each([
    ['quotation', 'a4'],
    ['sales', 'a4'],
    ['processing', 'a4'],
    ['labels', 'label-50x140'],
  ])(
    '打印页容器必须带 print-doc（%s）：否则 @media print 的 body > *:not(.print-doc) 会把整页藏掉（空白纸）',
    async (docTarget, mediaId) => {
      // 红证（2026-12-16 真机）：水洗唛任务 succeeded 但纸面整页空白 ——
      // 各单据组件的打印隔离规则是 `@media print { body > *:not(.print-doc) { display:none !important } }`，
      // 而打印页把单据嵌在一个没有 print-doc 的容器里 ⇒ 打印媒体下容器被藏掉，单据本身 display:block 也没用。
      mockFetch({
        '/api/print/pages/tok': {
          jobId: 88,
          docTarget,
          orderId: 'order-1',
          mediaId,
          printerName: 'TSC TTP-244 Pro',
          accessToken: 'short-token',
        },
        '/api/auth/me': { user: { id: 'u-1', tenantName: '亿家纺织' }, roles: [], permissions: [] },
        '/api/admin/orders/order-1': { id: 'order-1', customerName: '赵凯' },
        '/api/admin/orders/order-1/shipments': null,
        '/api/admin/production/orders/order-1/operations': { positions: [] },
        '/api/admin/processing-orders/order-1': { processingOrderNo: 'JG-1', customerName: '赵凯', items: [] },
      })

      render(<PrintPage />)

      const wrapper = await screen.findByTestId('print-page')
      expect(wrapper).toHaveClass('print-doc')
    },
  )

  it('sales job（布料单）: 老任务带 A4 也落连续纸，走报价单版式处理（issue #11098）', async () => {
    mockFetch({
      '/api/print/pages/tok': {
        jobId: 78,
        docTarget: 'sales',
        orderId: 'order-1',
        mediaId: 'a4',
        printerName: 'HP LaserJet Pro MFP M126a',
        accessToken: 'short-token',
      },
      '/api/auth/me': { user: { id: 'u-1', tenantName: '亿家纺织' }, roles: [], permissions: [] },
      '/api/admin/orders/order-1': {
        id: 'order-1',
        customerName: '赵凯',
        items: [{ id: 'i1', processingInfo: { saleForm: '布料' } }],
      },
      '/api/admin/orders/order-1/shipments': null,
      '/api/admin/production/orders/order-1/operations': { positions: [] },
      '/api/admin/processing-orders/order-1': null,
    })

    render(<PrintPage />)

    await waitFor(() => expect(screen.getByTestId('processing-sales-doc')).toBeInTheDocument())
    expect(screen.getByTestId('processing-sales-doc')).toHaveAttribute(
      'data-media',
      'continuous-241x140'
    )
    expect(screen.queryByTestId('sales-doc')).toBeNull()
  })

  it('sales job（加工类型）: 老任务带 A4 也落连续纸，走报价单版式处理（issue #11086）', async () => {
    mockFetch({
      '/api/print/pages/tok': {
        jobId: 79,
        docTarget: 'sales',
        orderId: 'order-1',
        mediaId: 'a4',
        printerName: 'EPSON LQ-630K',
        accessToken: 'short-token',
      },
      '/api/auth/me': { user: { id: 'u-1', tenantName: '亿家纺织' }, roles: [], permissions: [] },
      '/api/admin/orders/order-1': { id: 'order-1', customerName: '赵凯', items: [] },
      '/api/admin/orders/order-1/shipments': null,
      '/api/admin/production/orders/order-1/operations': { positions: [] },
      '/api/admin/processing-orders/order-1': null,
    })

    render(<PrintPage />)

    await waitFor(() => expect(screen.getByTestId('processing-sales-doc')).toBeInTheDocument())
    expect(screen.getByTestId('processing-sales-doc')).toHaveAttribute(
      'data-media',
      'continuous-241x140'
    )
    expect(screen.queryByTestId('sales-doc')).toBeNull()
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
describe('打印站打印页 · 单据抬头（issue #10373）', () => {
  it('任务记录的 docHeaderId 决定打印页渲染哪条抬头（不是默认抬头）', async () => {
    const fetchMock = mockFetch({
      '/api/print/pages/tok': {
        jobId: 90,
        docTarget: 'quotation',
        orderId: 'order-1',
        mediaId: 'a4',
        printerName: 'HP',
        accessToken: 'short-token',
        docHeaderId: 2,
      },
      '/api/auth/me': { user: { id: 'u-1', tenantName: '亿家纺织' }, roles: [], permissions: [] },
      '/api/admin/orders/order-1': { id: 'order-1', customerName: '赵凯' },
      '/api/admin/orders/order-1/shipments': null,
      '/api/admin/production/orders/order-1/operations': { positions: [] },
      '/api/admin/processing-orders/order-1': null,
      '/api/admin/doc-headers': [
        { id: 1, companyName: '总店', address: '总店地址', phone: '0571-1', isDefault: true },
        { id: 2, companyName: '分店', address: '分店地址', phone: '0571-2', isDefault: false },
      ],
    })

    render(<PrintPage />)

    const doc = await screen.findByTestId('quotation-doc')
    expect(doc).toHaveAttribute('data-header', '分店')
    const headerCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).startsWith('/api/admin/doc-headers'),
    ) as [string, RequestInit] | undefined
    expect(headerCall?.[1]?.headers).toMatchObject({ Authorization: 'Bearer short-token' })
  })

  it('任务没记录抬头（存量任务）⇒ 回落默认抬头；读不到抬头 ⇒ 回落企业名称', async () => {
    mockFetch({
      '/api/print/pages/tok': {
        jobId: 91,
        docTarget: 'quotation',
        orderId: 'order-1',
        mediaId: 'a4',
        printerName: 'HP',
        accessToken: 'short-token',
      },
      '/api/auth/me': { user: { id: 'u-1', tenantName: '亿家纺织' }, roles: [], permissions: [] },
      '/api/admin/orders/order-1': { id: 'order-1', customerName: '赵凯' },
      '/api/admin/orders/order-1/shipments': null,
      '/api/admin/production/orders/order-1/operations': { positions: [] },
      '/api/admin/processing-orders/order-1': null,
      '/api/admin/doc-headers': [
        { id: 1, companyName: '总店', address: null, phone: null, isDefault: true },
        { id: 2, companyName: '分店', address: null, phone: null, isDefault: false },
      ],
    })
    render(<PrintPage />)
    expect(await screen.findByTestId('quotation-doc')).toHaveAttribute('data-header', '总店')
  })

  it('水洗唛显式选了公司抬头（issue #11017）：任务 docHeaderId 优先于客户定制 title', async () => {
    mockFetch({
      '/api/print/pages/tok': {
        jobId: 92,
        docTarget: 'labels',
        orderId: 'order-1',
        mediaId: 'label-50x140',
        printerName: 'TSC TTP-244 Pro',
        accessToken: 'short-token',
        docHeaderId: 2,
      },
      '/api/auth/me': { user: { id: 'u-1', tenantName: '亿家纺织' }, roles: [], permissions: [] },
      '/api/admin/orders/order-1': {
        id: 'order-1',
        customerName: '赵凯',
        washLabelTitle: '客户专属布艺',
      },
      '/api/admin/orders/order-1/shipments': null,
      '/api/admin/production/orders/order-1/operations': { positions: [] },
      '/api/admin/processing-orders/order-1': {
        processingOrderNo: 'JG-1',
        customerName: '赵凯',
        items: [],
      },
      '/api/admin/doc-headers': [
        { id: 1, companyName: '总店', address: null, phone: null, isDefault: true },
        { id: 2, companyName: '分店', address: null, phone: null, isDefault: false },
      ],
    })
    render(<PrintPage />)
    const doc = await screen.findByTestId('labels-doc')
    expect(doc).toHaveAttribute('data-header', '分店')
    expect(doc).toHaveAttribute('data-wash-label-title', '')
  })

  it('水洗唛默认按客户定制 title 出纸（issue #11017）：任务没记公司抬头 ⇒ 传客户定制 title', async () => {
    mockFetch({
      '/api/print/pages/tok': {
        jobId: 93,
        docTarget: 'labels',
        orderId: 'order-1',
        mediaId: 'label-50x140',
        printerName: 'TSC TTP-244 Pro',
        accessToken: 'short-token',
      },
      '/api/auth/me': { user: { id: 'u-1', tenantName: '亿家纺织' }, roles: [], permissions: [] },
      '/api/admin/orders/order-1': {
        id: 'order-1',
        customerName: '赵凯',
        washLabelTitle: '客户专属布艺',
      },
      '/api/admin/orders/order-1/shipments': null,
      '/api/admin/production/orders/order-1/operations': { positions: [] },
      '/api/admin/processing-orders/order-1': {
        processingOrderNo: 'JG-1',
        customerName: '赵凯',
        items: [],
      },
      '/api/admin/doc-headers': [
        { id: 1, companyName: '总店', address: null, phone: null, isDefault: true },
      ],
    })
    render(<PrintPage />)
    const doc = await screen.findByTestId('labels-doc')
    expect(doc).toHaveAttribute('data-wash-label-title', '客户专属布艺')
  })
})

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
