// case_ids: ST-022
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PrintStationPicker from '@/components/orders/PrintStationPicker'
import { printStationApi } from '@/lib/api-print-stations'

vi.mock('@/lib/api-print-stations', () => ({
  printStationApi: { list: vi.fn(), createJob: vi.fn() },
}))

const mockedList = vi.mocked(printStationApi.list)
const mockedCreateJob = vi.mocked(printStationApi.createJob)

const onlineStation = {
  id: 5,
  name: '客服6电脑',
  platform: 'windows',
  agentVersion: '1.0.0',
  printers: [{ name: 'HP LaserJet Pro MFP M126a', isDefault: true }],
  online: true,
  lastSeenAt: null,
  createdAt: null,
}

describe('PrintStationPicker 打印站打印机选择（issue #9871）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('lists online station printers and sends a job with station/printer/target/order/media', async () => {
    mockedList.mockResolvedValue({ data: { data: [onlineStation] } } as never)
    mockedCreateJob.mockResolvedValue({ data: { data: { id: 77, status: 'dispatched' } } } as never)

    render(<PrintStationPicker docTarget="processing" orderId="order-1" mediaId="a4" />)

    // 默认收起：只露出「打印站打印」按钮，不摆下拉与发送（2026-12-16 界面简化）
    const toggle = await screen.findByTestId('print-station-toggle')
    expect(toggle).toHaveTextContent('打印站打印')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('print-station-select')).toBeNull()
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    await waitFor(() =>
      expect(screen.getByText('HP LaserJet Pro MFP M126a · 客服6电脑')).toBeInTheDocument(),
    )
    await userEvent.selectOptions(screen.getByTestId('print-station-select'), '5::HP LaserJet Pro MFP M126a')
    await userEvent.click(screen.getByTestId('print-station-send'))

    await waitFor(() =>
      expect(mockedCreateJob).toHaveBeenCalledWith({
        stationId: 5,
        printerName: 'HP LaserJet Pro MFP M126a',
        docTarget: 'processing',
        orderId: 'order-1',
        mediaId: 'a4',
      }),
    )
    expect(await screen.findByTestId('print-station-notice')).toHaveTextContent('任务 #77')
  })

  it('renders nothing when there is no online print station printer', async () => {
    mockedList.mockResolvedValue({ data: { data: [{ ...onlineStation, online: false }] } } as never)

    const { container } = render(
      <PrintStationPicker docTarget="sales" orderId="order-1" mediaId="a4" />,
    )

    await waitFor(() => expect(mockedList).toHaveBeenCalled())
    expect(screen.queryByTestId('print-station-picker')).toBeNull()
    expect(container).toBeEmptyDOMElement()
  })

  it('下发成功后回调 onSent（联合打印据此把当前这一张记为已出纸）', async () => {
    mockedList.mockResolvedValue({ data: { data: [onlineStation] } } as never)
    mockedCreateJob.mockResolvedValue({ data: { data: { id: 88, status: 'dispatched' } } } as never)
    const onSent = vi.fn()

    render(
      <PrintStationPicker docTarget="sales" orderId="order-1" mediaId="a4" onSent={onSent} />,
    )
    await userEvent.click(await screen.findByTestId('print-station-toggle'))
    await screen.findByTestId('print-station-send')
    await userEvent.selectOptions(
      screen.getByTestId('print-station-select'),
      '5::HP LaserJet Pro MFP M126a',
    )
    await userEvent.click(screen.getByTestId('print-station-send'))

    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1))
    expect(onSent.mock.calls[0][0]).toMatchObject({ id: 88, status: 'dispatched' })
  })

  it('在线可选打印站才回报 onAvailableChange(true)；离线回报 false（联合打印据此不自动弹浏览器对话框，issue #10147）', async () => {
    mockedList.mockResolvedValue({ data: { data: [onlineStation] } } as never)
    const onAvailableChange = vi.fn()
    const { unmount } = render(
      <PrintStationPicker
        docTarget="processing"
        orderId="order-1"
        mediaId="a4"
        onAvailableChange={onAvailableChange}
      />,
    )
    await waitFor(() => expect(onAvailableChange).toHaveBeenCalledWith(true))
    unmount()

    mockedList.mockResolvedValue({ data: { data: [{ ...onlineStation, online: false }] } } as never)
    render(
      <PrintStationPicker
        docTarget="processing"
        orderId="order-1"
        mediaId="a4"
        onAvailableChange={onAvailableChange}
      />,
    )
    await waitFor(() => expect(onAvailableChange).toHaveBeenLastCalledWith(false))
  })

  it('does not send without picking a printer', async () => {
    mockedList.mockResolvedValue({ data: { data: [onlineStation] } } as never)

    render(<PrintStationPicker docTarget="sales" orderId="order-1" mediaId="a4" />)
    await userEvent.click(await screen.findByTestId('print-station-toggle'))
    await screen.findByTestId('print-station-send')
    await userEvent.click(screen.getByTestId('print-station-send'))

    expect(mockedCreateJob).not.toHaveBeenCalled()
  })
})
