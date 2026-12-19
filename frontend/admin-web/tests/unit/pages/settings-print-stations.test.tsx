// case_ids: ST-023
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PrintStationsPage from '@/app/(dashboard)/settings/print-stations/page'
import { printStationApi } from '@/lib/api-print-stations'
import { markPairingStarted } from '@/lib/print-station-local'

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
    localStorage.clear()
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

  it('🔴 文案用「生意管家」、空态引导顺序正确，且不出现旧英文名 MIGAO（issue #9949）', async () => {
    mockedList.mockResolvedValue({ data: { data: [] } } as never)

    render(<PrintStationsPage />)

    // 副标题：说清是装在电脑上的「生意管家终端」，不再叫「小程序」、不再写 MIGAO
    expect(
      screen.getByText('装在带打印机的那台电脑上的「生意管家终端」；配对后，打印预览里可直接选它的打印机出纸'),
    ).toBeInTheDocument()

    // 空态：先在本页生成配对码，再去终端输入（改前顺序反了）
    const empty = await screen.findByTestId('print-stations-empty')
    expect(empty).toHaveTextContent('在右侧生成 6 位配对码')
    expect(empty).toHaveTextContent('顶栏「打印站」里输入')
    expect(empty).not.toHaveTextContent('再回来生成配对码')

    // 类级口径由 scripts/user-copy-scan.mjs 的 R13 全量兜底；这里钉住这一页的可见文本
    expect(document.body.textContent).not.toContain('MIGAO')
  })

  it('🔴 读失败 ⇒ 常驻失败面 + 重试，不冒充空态（issue #8200）', async () => {
    mockedList.mockRejectedValue(new Error('network down'))

    render(<PrintStationsPage />)

    const error = await screen.findByTestId('print-stations-load-error')
    expect(error).toHaveTextContent('打印站列表没读到')
    expect(screen.queryByTestId('print-stations-empty')).toBeNull()
    expect(screen.getByTestId('print-stations-metric-total')).toHaveTextContent('—')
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

  it('配对后新出现的打印站自动记作这台电脑的打印站（issue #10157）', async () => {
    markPairingStarted([])
    mockedList.mockResolvedValue({ data: { data: [station] } } as never)

    render(<PrintStationsPage />)

    expect(await screen.findByTestId('print-station-local-badge-5')).toHaveTextContent('这台电脑')
    expect(localStorage.getItem('migao.print-station.local')).toBe('5')
  })

  it('本机打印站可手动设为这台电脑 / 取消标记（issue #10157）', async () => {
    mockedList.mockResolvedValue({ data: { data: [station] } } as never)

    render(<PrintStationsPage />)
    await userEvent.click(await screen.findByTestId('print-station-set-local-5'))
    expect(screen.getByTestId('print-station-local-badge-5')).toHaveTextContent('这台电脑')
    expect(localStorage.getItem('migao.print-station.local')).toBe('5')

    await userEvent.click(screen.getByTestId('print-station-clear-local-5'))
    expect(screen.queryByTestId('print-station-local-badge-5')).toBeNull()
    expect(localStorage.getItem('migao.print-station.local')).toBeNull()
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
