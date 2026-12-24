// case_ids: OR-085
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

const mockList = vi.fn()

vi.mock('@/lib/remnant-scrap-api', () => ({
  remnantScrapApi: { list: (...a: unknown[]) => mockList(...a) },
}))

vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const stub = (name: string) => (props: Record<string, unknown>) =>
    React.createElement('span', { 'data-testid': `icon-${name}`, ...props })
  return { ...actual, AlertCircle: stub('alert-circle'), Loader2: stub('loader-2') }
})

import RemnantScrapSection from '@/components/production/RemnantScrapSection'

describe('RemnantScrapSection（issue #10469 报废原料分区）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockList.mockResolvedValue({
      data: {
        data: {
          total: 1,
          page: 1,
          size: 100,
          items: [
            {
              id: 9,
              sourceOrderNo: 'ORD-1',
              sourceProcessingOrderNo: 'JG-1',
              batchNo: 'PC-1',
              dyeLot: 'L1',
              productId: 'prod-1',
              productName: '布艺遮光帘A',
              skuCode: 'SKU-1',
              scrapMeters: 2.7,
              scrapReason: '订单终止，已裁剪原料不可回库',
              createdBy: 'admin',
              createdAt: '2026-12-24T02:00:00Z',
            },
          ],
        },
      },
    })
  })

  it('加载并显示来源订单、批次、米数与原因（不新增菜单，作为余料台账页分区）', async () => {
    render(<RemnantScrapSection />)

    const row = await screen.findByTestId('raw-scrap-row-9')
    expect(row.textContent).toContain('ORD-1')
    expect(row.textContent).toContain('PC-1')
    expect(row.textContent).toContain('2.70 米')
    expect(row.textContent).toContain('订单终止，已裁剪原料不可回库')
    await waitFor(() => expect(mockList).toHaveBeenCalledWith({ page: 1, size: 100 }))
  })

  it('空结果只显示空态，不把失败/加载态当空态', async () => {
    mockList.mockResolvedValue({ data: { data: { total: 0, page: 1, size: 100, items: [] } } })
    render(<RemnantScrapSection />)

    expect(await screen.findByTestId('raw-scrap-empty')).toBeTruthy()
    expect(screen.queryByTestId('raw-scrap-load-failed')).toBeNull()
  })
})
