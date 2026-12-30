// case_ids: UI-189, UI-234, UI-235
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { toast } from 'sonner'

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
import { PRINT_FIELD_SCHEMA } from '@/lib/print-fields'

afterEach(() => {
  cleanup()
  mockGet.mockReset()
  mockSave.mockReset()
})

describe('打印设置 · 打印字段（issue #10475 / #10491）', () => {
  it('按单据勾选字段并保存（未勾选的字段不再上纸）', async () => {
    mockGet.mockResolvedValue({ data: { data: { quotation: ['customer', 'col.spec'] } } })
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
    expect(saved.quotation).toContain('col.spec')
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
    mockGet.mockResolvedValue({ data: { data: { quotation: ['customer', 'col.spec'] } } })
    mockSave.mockResolvedValue({ data: { data: {} } })

    render(<PrintFieldsPanel />)
    await waitFor(() => expect(screen.getByTestId('print-field-quotation-customer')).toBeTruthy())

    expect(screen.getByText(/当前：自定义/)).toBeTruthy()
    expect((screen.getByTestId('print-field-quotation-customer') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByTestId('print-field-quotation-installRoom') as HTMLInputElement).checked).toBe(false)
    expect(mockSave).not.toHaveBeenCalled()
  })

  it('「恢复推荐（平衡）」清除当前单据覆盖，回到未配置默认，其它单据配置保留', async () => {
    mockGet.mockResolvedValue({
      data: { data: { quotation: ['customer', 'col.spec'], sales: ['customer', 'col.code'] } },
    })
    mockSave.mockResolvedValue({ data: { data: {} } })

    render(<PrintFieldsPanel />)
    await waitFor(() => expect(screen.getByTestId('print-field-quotation-customer')).toBeTruthy())

    screen.getByTestId('print-fields-restore-balanced').click()
    await waitFor(() => expect(mockSave).toHaveBeenCalled())
    const saved = mockSave.mock.calls[0][0] as { quotation?: string[]; sales?: string[] }
    expect(saved.quotation).toBeUndefined()
    expect(saved.sales).toEqual(['customer', 'col.code'])
    await waitFor(() => expect(screen.getByText(/当前：推荐平衡/)).toBeTruthy())
  })

  it.each([
    ['销售单', 'sales'],
    ['加工单', 'processing'],
    ['面料单', 'fabric'],
  ])('「恢复推荐（平衡）」在%s标签也只清除当前单据覆盖', async (tab, doc) => {
    mockGet.mockResolvedValue({
      data: {
        data: {
          quotation: ['customer', 'col.spec'],
          sales: ['customer', 'col.code'],
          processing: ['customer', 'col.code'],
          fabric: ['customer', 'col.code'],
        },
      },
    })
    mockSave.mockResolvedValue({ data: { data: {} } })

    render(<PrintFieldsPanel />)
    await waitFor(() => expect(screen.getByTestId('print-field-quotation-customer')).toBeTruthy())
    screen.getByRole('tab', { name: tab }).click()
    await waitFor(() => expect(screen.getByTestId(`print-field-${doc}-customer`)).toBeTruthy())
    await waitFor(() => expect(screen.getByTestId('print-fields-restore-balanced')).toBeTruthy())

    screen.getByTestId('print-fields-restore-balanced').click()
    await waitFor(() => expect(mockSave).toHaveBeenCalled())
    const saved = mockSave.mock.calls[0][0] as {
      quotation?: string[]
      sales?: string[]
      processing?: string[]
      fabric?: string[]
    }
    expect(saved[doc as 'sales' | 'processing' | 'fabric']).toBeUndefined()
    for (const other of ['quotation', 'sales', 'processing', 'fabric'] as const) {
      if (other !== doc) expect(saved[other]).toEqual(other === 'quotation' ? ['customer', 'col.spec'] : ['customer', 'col.code'])
    }
  })

  it('加工单与面料单是各自独立的标签：改面料单字段不覆盖加工单配置（issue #10554）', async () => {
    mockGet.mockResolvedValue({
      data: { data: { processing: ['customer', 'col.code'], fabric: ['customer', 'col.code'] } },
    })
    mockSave.mockResolvedValue({ data: { data: {} } })

    render(<PrintFieldsPanel />)
    await waitFor(() => expect(screen.getByTestId('print-field-quotation-customer')).toBeTruthy())
    expect(screen.getByRole('tab', { name: '加工单' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: '面料单' })).toBeTruthy()
    expect(screen.queryByRole('tab', { name: '加工单 / 面料单' })).toBeNull()

    screen.getByRole('tab', { name: '面料单' }).click()
    await waitFor(() => expect(screen.getByTestId('print-field-fabric-phone')).toBeTruthy())
    ;(screen.getByTestId('print-field-fabric-phone') as HTMLInputElement).click()
    await waitFor(() => expect(mockSave).toHaveBeenCalled())
    const saved = mockSave.mock.calls[0][0] as { processing?: string[]; fabric?: string[] }
    expect(saved.fabric).toContain('phone')
    expect(saved.processing).toEqual(['customer', 'col.code'])

    screen.getByRole('tab', { name: '加工单' }).click()
    await waitFor(() => expect(screen.getByTestId('print-field-processing-phone')).toBeTruthy())
    expect((screen.getByTestId('print-field-processing-phone') as HTMLInputElement).checked).toBe(false)
  })

  it('设置面板放在「打印预览 → 打印设置」里，不再放到企业信息页（issue #10491）', () => {
    const root = process.cwd()
    const settingsPage = readFileSync(join(root, 'src/app/(dashboard)/settings/page.tsx'), 'utf8')
    const preview = readFileSync(join(root, 'src/components/orders/PrintDocPreview.tsx'), 'utf8')
    expect(settingsPage).not.toContain('PrintFieldsPanel')
    expect(preview).toContain('<PrintFieldsPanel embedded />')
  })

  it('明细列全关被拦下：不发保存请求', async () => {
    const columns = PRINT_FIELD_SCHEMA.sales
      .filter((field) => field.group === 'column')
      .map((field) => field.id)
    mockGet.mockResolvedValue({ data: { data: { sales: ['customer', ...columns] } } })
    mockSave.mockResolvedValue({ data: { data: {} } })

    render(<PrintFieldsPanel />)
    await waitFor(() => expect(screen.getByTestId('print-field-quotation-customer')).toBeTruthy())
    screen.getByRole('tab', { name: '销售单' }).click()
    await waitFor(() => expect(screen.getByTestId('print-field-sales-col.code')).toBeTruthy())

    for (const id of columns.slice(0, -1)) {
      const before = mockSave.mock.calls.length
      ;(screen.getByTestId(`print-field-sales-${id}`) as HTMLInputElement).click()
      await waitFor(() => expect(mockSave.mock.calls.length).toBe(before + 1))
    }
    mockSave.mockClear()
    const last = screen.getByTestId(`print-field-sales-${columns[columns.length - 1]}`) as HTMLInputElement
    last.click()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('明细列至少保留一列'))
    expect(mockSave).not.toHaveBeenCalled()
  })
})
