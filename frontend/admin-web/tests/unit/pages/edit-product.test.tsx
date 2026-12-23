// case_ids: PR-010
// #4371：加工项与商品解耦 —— 编辑页不再由 processingItemConfigs 派生 supportsProcessing
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'

// ===== Mock useRouteId =====
const mockProductId = 'prod-123'
vi.mock('@/lib/use-route-id', () => ({
  useRouteId: () => mockProductId,
}))

// ===== Mock productApi =====
const mockGetProduct = vi.fn()
const mockUpdateProduct = vi.fn()

vi.mock('@/lib/api', () => ({
  productApi: {
    getProduct: (...args: any[]) => mockGetProduct(...args),
    updateProduct: (...args: any[]) => mockUpdateProduct(...args),
  },
}))

// ===== Mock next/navigation =====
// Use vi.hoisted to create a STABLE router object — prevents useEffect re-runs
const { mockPush, stableRouter } = vi.hoisted(() => {
  const mockPush = vi.fn()
  const stableRouter = {
    push: mockPush,
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }
  return { mockPush, stableRouter }
})

vi.mock('next/navigation', () => ({
  useRouter: () => stableRouter,
  usePathname: () => '/products/prod-123/edit',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: 'prod-123' }),
  redirect: vi.fn(),
  notFound: vi.fn(),
}))

// ===== Mock ProductForm =====
const mockProductFormProps = vi.fn()
vi.mock('@/components/products/ProductForm', () => ({
  default: (props: any) => {
    mockProductFormProps(props)
    return (
      <div data-testid="product-form">
        <h3>编辑商品</h3>
        <span data-testid="submit-text">{props.submitText}</span>
        {props.initialData && (
          <div data-testid="initial-data">
            <span data-testid="product-name">{props.initialData.name}</span>
            <span data-testid="product-sku">{props.initialData.sku}</span>
            <span data-testid="product-price">{props.initialData.price}</span>
            <span data-testid="product-stock-deduction">{props.initialData.stockDeductionMode}</span>
            <span data-testid="product-specs">{JSON.stringify(props.initialData.specifications || {})}</span>
          </div>
        )}
        <button
          data-testid="form-submit"
          onClick={() => props.onSubmit(props.initialData)}
        >
          提交
        </button>
      </div>
    )
  },
}))

// ===== Mock UI components =====
vi.mock('@/components/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    // issue #7007：**先摊开真原语，再覆盖**（`...actual` 在前 ⇒ 显式 mock 仍然赢）。
    // 此前这里是**整模块** mock 且不合并真值，只列被替身的几个原语 ⇒ 页面一旦用上
    // **当时不存在的原语**（本轮加了 PageHeader / PageCard / SearchPanel）就报
    // `No "PageHeader" export is defined on the "@/components/ui" mock` ——
    // 报错离病灶很远（本轮 144 条红的根因，与页面改动对错无关）。
    // 摊开真值后，新增原语不必再逐个补 mock。口径与同目录
    // `production-remnants-paging.test.tsx` 既有写法同源。
    ...actual,
  Loading: ({ text, size }: any) => (
    <div data-testid="loading" data-size={size}>
      {text}
    </div>
  ),
  }
})

import EditProductPage from '@/app/(dashboard)/products/[id]/edit/EditProduct'

const mockProduct = {
  id: 'prod-123',
  name: '遮光窗帘A',
  sku: 'SKU001',
  skuCode: 'SC001',
  brand: '生意管家',
  categoryId: 'cat-1',
  description: '高品质遮光窗帘',
  pricingType: 'fixed',
  price: 199,
  costPrice: 100,
  unit: '米',
  status: 'on_sale' as const,
  images: ['https://example.com/img1.jpg'],
  detailImages: [],
  specifications: { color: '灰色' },
  stockDeductionMode: 'on_order' as const,
  colors: [],
  sellingMethods: [],
  doorWidths: [],
  skus: [],
}

describe('EditProductPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Ensure getProduct resolves with valid data for most tests
    mockGetProduct.mockImplementation(() =>
      Promise.resolve({ data: { data: mockProduct } })
    )
  })

  // ── Product loaded (run first before any mock-changing tests) ──

  it('should fetch product on mount using route id', async () => {
    render(<EditProductPage />)
    await waitFor(() => {
      expect(mockGetProduct).toHaveBeenCalledWith('prod-123')
    })
  })

  it('should render ProductForm after product loads', async () => {
    render(<EditProductPage />)
    await waitFor(() => {
      expect(screen.getByTestId('product-form')).toBeInTheDocument()
    })
  })

  // ── Form submission ──

  it('should call updateProduct when form is submitted', async () => {
    render(<EditProductPage />)
    // Wait for the form to render fully
    await screen.findByTestId('product-form')
    // Set up the update mock after form is loaded
    mockUpdateProduct.mockImplementation(() =>
      Promise.resolve({ data: { data: mockProduct } })
    )
    // Submit the form
    const btn = screen.getByTestId('form-submit')
    btn.click()
    // Verify updateProduct was called
    await waitFor(() => {
      expect(mockUpdateProduct).toHaveBeenCalledWith('prod-123', expect.any(Object))
    })
  })

  // ── Loading state ──

  it('should show loading state initially', () => {
    mockGetProduct.mockImplementation(() => new Promise(() => {}))
    render(<EditProductPage />)
    expect(screen.getByTestId('loading')).toBeInTheDocument()
    expect(screen.getByText('加载中…')).toBeInTheDocument()
  })

  it('should show large loading spinner', () => {
    mockGetProduct.mockImplementation(() => new Promise(() => {}))
    render(<EditProductPage />)
    expect(screen.getByTestId('loading')).toHaveAttribute('data-size', 'lg')
  })

  it('should pass correct submitText to ProductForm', async () => {
    render(<EditProductPage />)
    await waitFor(() => {
      expect(screen.getByTestId('product-form')).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(screen.getByTestId('submit-text')).toHaveTextContent('保存修改')
    })
  })

  // ── Initial data mapping ──

  it('should pass name in initialData', async () => {
    render(<EditProductPage />)
    await waitFor(() => {
      expect(screen.getByTestId('product-name')).toHaveTextContent('遮光窗帘A')
    })
  })

  it('should pass sku in initialData', async () => {
    render(<EditProductPage />)
    await waitFor(() => {
      expect(screen.getByTestId('product-sku')).toHaveTextContent('SKU001')
    })
  })

  it('should pass price in initialData', async () => {
    render(<EditProductPage />)
    await waitFor(() => {
      expect(screen.getByTestId('product-price')).toHaveTextContent('199')
    })
  })

  it('should map stockDeductionMode on_order to on_place', async () => {
    render(<EditProductPage />)
    await waitFor(() => {
      expect(screen.getByTestId('product-stock-deduction')).toHaveTextContent('on_place')
    })
  })

  it('should map stockDeductionMode on_payment to on_pay', async () => {
    mockGetProduct.mockResolvedValue({
      data: {
        data: { ...mockProduct, stockDeductionMode: 'on_payment' },
      },
    })
    render(<EditProductPage />)
    await waitFor(() => {
      expect(screen.getByTestId('product-stock-deduction')).toHaveTextContent('on_pay')
    })
  })

  it('should convert Chinese spec keys to English in initialData (issue #3044)', async () => {
    // agent 建品以中文 key（克重/材质/...）落库 product_attributes，
    // 编辑页反显时必须映射为编辑表单内部的英文 key（weight/material/...），
    // 否则 agent 建的商品编辑时规格属性全部空白。
    mockGetProduct.mockResolvedValue({
      data: {
        data: {
          ...mockProduct,
          specifications: {
            克重: '200-300g',
            材质: '涤纶',
            功能: '遮光',
            工艺: '色织',
            风格: '现代简约',
            图案: '纯色',
          },
        },
      },
    })
    render(<EditProductPage />)
    await waitFor(() => {
      expect(screen.getByTestId('product-form')).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(JSON.parse(screen.getByTestId('product-specs').textContent || '{}')).toEqual({
        weight: '200-300g',
        material: '涤纶',
        function: '遮光',
        craft: '色织',
        style: '现代简约',
        pattern: '纯色',
      })
    })
  })

  // ── Error handling（issue #8057：失败 ≠ 空白页 ≠ 静默跳转）──

  it('读失败：常驻失败锚 + 重试出口，成功后表单回填（修前：`return null` 整页空白 + 静默跳回列表）', async () => {
    mockGetProduct.mockRejectedValueOnce(new Error('Network error'))
    render(<EditProductPage />)

    const anchor = await screen.findByTestId('edit-product-load-error')
    expect(anchor).toHaveTextContent('加载失败')
    // 修前形态 = 整页空白（页面一句话都不说，商家只能猜）
    expect(screen.queryByTestId('product-form')).toBeNull()

    fireEvent.click(screen.getByTestId('edit-product-load-error-retry'))
    await waitFor(() => expect(mockGetProduct).toHaveBeenCalledTimes(2))
    expect(await screen.findByTestId('product-form')).toBeInTheDocument()
  })

  // ── Null product state（真不存在 ≠ 读失败）──

  it('服务端明确返回空（真不存在）：说「商品不存在」并给返回出口，不报失败', async () => {
    mockGetProduct.mockResolvedValue({
      data: { data: null },
    })
    render(<EditProductPage />)

    expect(await screen.findByText('商品不存在或已被删除')).toBeInTheDocument()
    expect(screen.queryByTestId('edit-product-load-error')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /返回商品列表/ }))
    expect(mockPush).toHaveBeenCalledWith('/products')
  })
})
