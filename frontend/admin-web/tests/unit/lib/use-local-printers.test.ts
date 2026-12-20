// case_ids: ST-025
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { fetchLocalPrinters } from '@/lib/local-print-agent'
import { useLocalPrinters } from '@/lib/use-local-printers'

vi.mock('@/lib/local-print-agent', () => ({ fetchLocalPrinters: vi.fn() }))
const mockedFetch = vi.mocked(fetchLocalPrinters)

describe('useLocalPrinters 本机打印机自动发现（issue #10157）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('预览打开时探测本机打印服务并列出打印机（不需要配对）', async () => {
    mockedFetch.mockResolvedValue([{ name: 'TSC TTP-244 Pro', isDefault: true }])
    const { result } = renderHook(() => useLocalPrinters(true))
    await waitFor(() => expect(result.current.printers).toHaveLength(1))
    expect(result.current.printers[0].name).toBe('TSC TTP-244 Pro')
  })

  it('预览未打开时不探测；终端没开 ⇒ 空数组', async () => {
    mockedFetch.mockResolvedValue([])
    const { result } = renderHook(() => useLocalPrinters(false))
    expect(mockedFetch).not.toHaveBeenCalled()
    expect(result.current.printers).toEqual([])
  })

  it('ensurePrinters 可重新探测（终端刚被打开）', async () => {
    mockedFetch.mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'TSC TTP-244 Pro' }])
    const { result } = renderHook(() => useLocalPrinters(true))
    await waitFor(() => expect(mockedFetch).toHaveBeenCalledTimes(1))
    await result.current.ensurePrinters()
    await waitFor(() =>
      expect(result.current.printers).toEqual([{ name: 'TSC TTP-244 Pro' }]),
    )
  })
})
