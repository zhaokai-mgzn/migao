// case_ids: ST-023
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PrintStationsPage from '@/app/(dashboard)/settings/print-stations/page'
import { printStationApi } from '@/lib/api-print-stations'

vi.mock('@/lib/api-print-stations', () => ({
  printStationApi: { list: vi.fn(), createPairCode: vi.fn(), revoke: vi.fn() },
}))

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}))

const mockedList = vi.mocked(printStationApi.list)
const mockedCreatePairCode = vi.mocked(printStationApi.createPairCode)
const mockedRevoke = vi.mocked(printStationApi.revoke)

const station = {
  id: 5,
  name: '客服6电脑',
  platform: 'windows',
  agentVersion: '1.0.0',
  printers: [{ name: 'HP LaserJet Pro MFP M126a', isDefault: true }],
  online: true,
  lastSeenAt: null,
  createdAt: null,
}

describe('设置 → 打印站（issue #9871）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('lists stations with printers and online state; empty state explains what to do', async () => {
    mockedList.mockResolvedValue({ data: { data: [station] } } as never)

    render(<PrintStationsPage />)

    await waitFor(() => expect(screen.getByText('客服6电脑')).toBeInTheDocument())
    expect(screen.getByText('HP LaserJet Pro MFP M126a')).toBeInTheDocument()
    expect(screen.getByText('在线')).toBeInTheDocument()
    expect(screen.getByTestId('print-station-revoke-5')).toBeInTheDocument()
  })

  it('empty list shows a next-step explanation instead of a blank box', async () => {
    mockedList.mockResolvedValue({ data: { data: [] } } as never)

    render(<PrintStationsPage />)

    await waitFor(() =>
      expect(screen.getByTestId('print-stations-empty')).toHaveTextContent('还没有打印站'),
    )
    expect(screen.getByTestId('print-stations-empty')).toHaveTextContent('生意管家终端')
    expect(screen.getByTestId('print-stations-empty')).not.toHaveTextContent('独立')
  })

  it('generates a one-time pairing code and shows it', async () => {
    mockedList.mockResolvedValue({ data: { data: [] } } as never)
    mockedCreatePairCode.mockResolvedValue({
      data: { data: { code: 'ABC234', expiresAt: new Date().toISOString() } },
    } as never)

    render(<PrintStationsPage />)
    await screen.findByTestId('print-stations-empty')
    await userEvent.click(screen.getByTestId('print-station-create-code'))

    await waitFor(() => expect(screen.getByTestId('print-station-pair-code')).toHaveTextContent('ABC234'))
    expect(screen.getByTestId('print-station-pair-code')).toHaveTextContent('10 分钟内有效')
  })

  it('revoke calls the API with the station id and reloads the list', async () => {
    mockedList.mockResolvedValue({ data: { data: [station] } } as never)
    mockedRevoke.mockResolvedValue({ data: {} } as never)

    render(<PrintStationsPage />)
    await screen.findByTestId('print-station-revoke-5')
    await userEvent.click(screen.getByTestId('print-station-revoke-5'))

    await waitFor(() => expect(mockedRevoke).toHaveBeenCalledWith(5))
    await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(2))
  })
})
