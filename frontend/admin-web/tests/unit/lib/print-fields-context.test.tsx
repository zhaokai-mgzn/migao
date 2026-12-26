// case_ids: UI-189
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

const mockGet = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-print-fields', () => ({
  printFieldsApi: { get: mockGet, getManage: vi.fn(), save: vi.fn() },
}))

import {
  PrintFieldsProvider,
  usePrintFields,
  useRefreshPrintFields,
} from '@/lib/print-fields-context'
import { balancedFieldIds } from '@/lib/print-fields'

function Probe() {
  const fields = usePrintFields('sales')
  const refresh = useRefreshPrintFields()
  return (
    <div>
      <span data-testid="count">{fields.size}</span>
      <span data-testid="code">{String(fields.has('col.code'))}</span>
      <span data-testid="amount">{String(fields.has('col.amount'))}</span>
      <button type="button" onClick={() => void refresh()}>
        刷新
      </button>
    </div>
  )
}

afterEach(() => {
  cleanup()
  mockGet.mockReset()
})

describe('打印字段上下文（issue #10475）', () => {
  it('读失败 ⇒ 默认平衡字段（保留关键信息，不因 403 崩掉）', async () => {
    mockGet.mockRejectedValue(new Error('403'))
    render(
      <PrintFieldsProvider>
        <Probe />
      </PrintFieldsProvider>
    )
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('count').textContent).toBe(String(balancedFieldIds('sales').length))
    expect(screen.getByTestId('code').textContent).toBe('true')
  })

  it('读回配置 ⇒ 只保留勾选字段；refresh 重新取数', async () => {
    mockGet.mockResolvedValue({ data: { data: { sales: ['customer', 'col.code'] } } })
    render(
      <PrintFieldsProvider>
        <Probe />
      </PrintFieldsProvider>
    )
    await waitFor(() => expect(screen.getByTestId('count').textContent).toBe('2'))
    expect(screen.getByTestId('code').textContent).toBe('true')
    expect(screen.getByTestId('amount').textContent).toBe('false')

    mockGet.mockResolvedValue({ data: { data: { sales: ['customer'] } } })
    screen.getByRole('button', { name: '刷新' }).click()
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2))
    // 未给明细列 ⇒ 兜底全部列（不至于把表格打成没有列）
    await waitFor(() => expect(screen.getByTestId('amount').textContent).toBe('true'))
  })
})
