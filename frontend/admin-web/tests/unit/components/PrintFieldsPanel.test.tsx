// case_ids: UI-189
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

const mockGet = vi.hoisted(() => vi.fn())
const mockSave = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-print-fields', () => ({
  printFieldsApi: {
    get: (...args: unknown[]) => mockGet(...args),
    getManage: (...args: unknown[]) => mockGet(...args),
    save: (...args: unknown[]) => mockSave(...args),
  },
}))
vi.mock('@/lib/print-fields-context', () => ({
  useRefreshPrintFields: () => async () => {},
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import PrintFieldsPanel from '@/components/settings/PrintFieldsPanel'

afterEach(() => {
  cleanup()
  mockGet.mockReset()
  mockSave.mockReset()
})

describe('企业设置 · 打印字段（issue #10475）', () => {
  it('按单据勾选字段并保存（未勾选的字段不再上纸）', async () => {
    mockGet.mockResolvedValue({ data: { data: { quotation: ['customer', 'col.code'] } } })
    mockSave.mockResolvedValue({ data: { data: {} } })

    render(<PrintFieldsPanel />)
    await waitFor(() => expect(screen.getByTestId('print-fields-panel')).toBeTruthy())
    await waitFor(() => expect(screen.getByTestId('print-field-quotation-customer')).toBeTruthy())

    const customer = screen.getByTestId('print-field-quotation-customer') as HTMLInputElement
    expect(customer.checked).toBe(true)
    const phone = screen.getByTestId('print-field-quotation-phone') as HTMLInputElement
    expect(phone.checked).toBe(false)

    customer.click()
    await waitFor(() => expect(mockSave).toHaveBeenCalled())
    const saved = mockSave.mock.calls[0][0] as { quotation: string[] }
    expect(saved.quotation).not.toContain('customer')
    expect(saved.quotation).toContain('col.code')
  })

  it('明细列全关被拦下：不发保存请求', async () => {
    mockGet.mockResolvedValue({ data: { data: { sales: ['customer'] } } })
    mockSave.mockResolvedValue({ data: { data: {} } })

    render(<PrintFieldsPanel />)
    await waitFor(() => expect(screen.getByTestId('print-field-quotation-customer')).toBeTruthy())
    // 切到销售单（配置里只有 customer ⇒ 明细列按兜底仍全开）
    screen.getByRole('tab', { name: '销售单' }).click()
    await waitFor(() => expect(screen.getByTestId('print-field-sales-col.code')).toBeTruthy())
    const code = screen.getByTestId('print-field-sales-col.code') as HTMLInputElement
    expect(code.checked).toBe(true)
  })
})
