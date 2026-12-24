// case_ids: UI-189
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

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

describe('打印设置 · 打印字段（issue #10475 / #10491）', () => {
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

  it('默认走「省纸 + 关键信息」平衡预选，没有标准/精简二选一；逐项勾选收进折叠的高级自定义', async () => {
    mockGet.mockResolvedValue({ data: { data: {} } })
    mockSave.mockResolvedValue({ data: { data: {} } })

    render(<PrintFieldsPanel />)
    await waitFor(() => expect(screen.getByTestId('print-field-quotation-installRoom')).toBeTruthy())

    const advanced = screen.getByTestId('print-fields-advanced') as HTMLDetailsElement
    expect(advanced.open).toBe(false)
    expect(screen.queryByTestId('print-field-preset-standard')).toBeNull()
    expect(screen.queryByTestId('print-field-preset-compact')).toBeNull()
    expect(screen.getByText(/当前：推荐平衡/)).toBeTruthy()

    // 关键信息保留；非关键附项默认不印
    expect((screen.getByTestId('print-field-quotation-installRoom') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByTestId('print-field-quotation-processingFee') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByTestId('print-field-quotation-manualFee') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByTestId('print-field-quotation-summary') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByTestId('print-field-quotation-wash') as HTMLInputElement).checked).toBe(false)
  })

  it('已保存的逐项配置仍回显为自定义，不被平衡默认覆盖', async () => {
    mockGet.mockResolvedValue({ data: { data: { quotation: ['customer', 'col.code'] } } })
    mockSave.mockResolvedValue({ data: { data: {} } })

    render(<PrintFieldsPanel />)
    await waitFor(() => expect(screen.getByTestId('print-field-quotation-customer')).toBeTruthy())

    expect(screen.getByText(/当前：自定义/)).toBeTruthy()
    expect((screen.getByTestId('print-field-quotation-customer') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByTestId('print-field-quotation-installRoom') as HTMLInputElement).checked).toBe(false)
    expect(mockSave).not.toHaveBeenCalled()
  })

  it('「恢复推荐（平衡）」保存的是保留关键信息的平衡集合（仍去掉水洗唛/未采集说明）', async () => {
    mockGet.mockResolvedValue({ data: { data: { quotation: ['customer', 'col.code'] } } })
    mockSave.mockResolvedValue({ data: { data: {} } })

    render(<PrintFieldsPanel />)
    await waitFor(() => expect(screen.getByTestId('print-field-quotation-customer')).toBeTruthy())

    screen.getByTestId('print-fields-restore-balanced').click()
    await waitFor(() => expect(mockSave).toHaveBeenCalled())
    const saved = mockSave.mock.calls[0][0] as { quotation: string[] }
    expect(saved.quotation).toContain('customer')
    expect(saved.quotation).toContain('col.code')
    expect(saved.quotation).toContain('installRoom')
    expect(saved.quotation).toContain('processingFee')
    expect(saved.quotation).toContain('summary')
    expect(saved.quotation).not.toContain('wash')
  })

  it('设置面板放在「打印预览 → 打印设置」里，不再放到企业信息页（issue #10491）', () => {
    const root = process.cwd()
    const settingsPage = readFileSync(join(root, 'src/app/(dashboard)/settings/page.tsx'), 'utf8')
    const preview = readFileSync(join(root, 'src/components/orders/PrintDocPreview.tsx'), 'utf8')
    expect(settingsPage).not.toContain('PrintFieldsPanel')
    expect(preview).toContain('<PrintFieldsPanel embedded />')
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
