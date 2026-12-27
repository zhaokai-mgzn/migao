// case_ids: ST-027
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { fetchLocalPrintStation } from '@/lib/local-print-agent'
import { useLocalPrintStation } from '@/lib/use-local-print-station'

vi.mock('@/lib/local-print-agent', () => ({ fetchLocalPrintStation: vi.fn() }))
const mockedFetch = vi.mocked(fetchLocalPrintStation)

describe('useLocalPrintStation 本机打印站探测（issue #10665）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('未打开打印预览时不探测', () => {
    const { result } = renderHook(() => useLocalPrintStation(false))
    expect(result.current).toBeNull()
    expect(mockedFetch).not.toHaveBeenCalled()
  })

  it('打开预览时读取本机终端所属打印站', async () => {
    mockedFetch.mockResolvedValue({ stationId: 30, stationName: '客服5电脑' })
    const { result } = renderHook(() => useLocalPrintStation(true))
    await waitFor(() => expect(result.current).toEqual({ stationId: 30, stationName: '客服5电脑' }))
  })

  it('终端未开 / 读失败 ⇒ null，不阻塞页面', async () => {
    mockedFetch.mockResolvedValue(null)
    const { result } = renderHook(() => useLocalPrintStation(true))
    await waitFor(() => expect(mockedFetch).toHaveBeenCalledTimes(1))
    expect(result.current).toBeNull()
  })
})
