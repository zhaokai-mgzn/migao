// case_ids: ST-025
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { printStationApi } from '@/lib/api-print-stations'
import { usePrintStations } from '@/lib/use-print-stations'

vi.mock('@/lib/api-print-stations', () => ({ printStationApi: { list: vi.fn() } }))
const mockedList = vi.mocked(printStationApi.list)

const station = {
  id: 7,
  name: '客服2电脑',
  platform: 'windows',
  agentVersion: '1.0.0',
  printers: [{ name: 'HP LaserJet M404', isDefault: true }],
  online: true,
  lastSeenAt: null,
  createdAt: null,
}

describe('usePrintStations 远程打印站列表（issue #10157）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('启用时读取远程打印站列表', async () => {
    mockedList.mockResolvedValue({ data: { data: [station] } } as never)
    const { result } = renderHook(() => usePrintStations(true))
    await waitFor(() => expect(result.current.stations).toEqual([station]))
  })

  it('未启用（无权限）时不请求，列表为空', async () => {
    const { result } = renderHook(() => usePrintStations(false))
    expect(mockedList).not.toHaveBeenCalled()
    expect(await result.current.ensureStations()).toEqual([])
  })

  it('读失败 ⇒ 当作没有远程打印站，不抛', async () => {
    mockedList.mockRejectedValue(new Error('network'))
    const { result } = renderHook(() => usePrintStations(true))
    await waitFor(() => expect(result.current.stations).toEqual([]))
  })
})
