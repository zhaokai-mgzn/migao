// case_ids: ST-022
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PrintStationPicker from '@/components/orders/PrintStationPicker'
import type { PrintStationView } from '@/lib/api-print-stations'
import type { LocalPrinter } from '@/lib/local-print-agent'

const remoteStation: PrintStationView = {
  id: 7,
  name: '客服2电脑',
  platform: 'windows',
  agentVersion: '1.0.0',
  printers: [{ name: 'HP LaserJet M404', isDefault: true }],
  online: true,
  lastSeenAt: null,
  createdAt: null,
}

const localPrinters: LocalPrinter[] = [
  { name: 'TSC TTP-244 Pro', isDefault: true },
  { name: 'HP LaserJet Pro MFP M126a' },
]

describe('PrintStationPicker 出纸位置选择（issue #10157）', () => {
  it('按「本机（这台电脑）/ 远程打印站」分组：本机打印机自动列出，不需要配对', () => {
    render(
      <PrintStationPicker
        stations={[remoteStation]}
        localPrinters={localPrinters}
        value={{ kind: 'system' }}
        onChange={vi.fn()}
      />,
    )

    const select = screen.getByTestId('print-station-select')
    expect(Array.from(select.querySelectorAll('optgroup')).map((g) => g.getAttribute('label'))).toEqual([
      '本机（这台电脑）',
      '远程打印站',
    ])
    expect(screen.getByRole('option', { name: '系统打印…（弹出系统面板）' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /TSC TTP-244 Pro · 本机打印机/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /HP LaserJet M404 · 客服2电脑/ })).toBeInTheDocument()
  })

  it('选中本机打印机 ⇒ onChange 给出本机出纸位置', async () => {
    const onChange = vi.fn()
    render(
      <PrintStationPicker
        stations={[]}
        localPrinters={localPrinters}
        value={{ kind: 'system' }}
        onChange={onChange}
      />,
    )

    await userEvent.selectOptions(
      screen.getByTestId('print-station-select'),
      'local::TSC TTP-244 Pro',
    )
    expect(onChange).toHaveBeenCalledWith({ kind: 'local', printerName: 'TSC TTP-244 Pro' })
  })

  it('选中远程打印站打印机 ⇒ onChange 给出带站点名的出纸位置', async () => {
    const onChange = vi.fn()
    render(
      <PrintStationPicker
        stations={[remoteStation]}
        localPrinters={localPrinters}
        value={{ kind: 'system' }}
        onChange={onChange}
      />,
    )

    await userEvent.selectOptions(
      screen.getByTestId('print-station-select'),
      'station:7::HP LaserJet M404',
    )
    expect(onChange).toHaveBeenCalledWith({
      kind: 'station',
      stationId: 7,
      printerName: 'HP LaserJet M404',
      stationName: '客服2电脑',
    })
  })

  it('终端没开（本机打印机为空）⇒ 本机组只有系统打印；离线远程站置灰但仍列出', () => {
    render(
      <PrintStationPicker
        stations={[{ ...remoteStation, online: false }]}
        localPrinters={[]}
        value={{ kind: 'system' }}
        onChange={vi.fn()}
      />,
    )

    expect(screen.getByRole('option', { name: '系统打印…（弹出系统面板）' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /HP LaserJet M404 · 客服2电脑 · 离线/ })).toBeDisabled()
    expect(screen.queryByRole('option', { name: /本机打印机/ })).toBeNull()
  })

  it('没有本机打印机也没有远程打印站 ⇒ 不渲染', () => {
    const { container } = render(
      <PrintStationPicker
        stations={[]}
        localPrinters={[]}
        value={{ kind: 'system' }}
        onChange={vi.fn()}
      />,
    )

    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByTestId('print-station-select')).toBeNull()
  })

  it('记忆里的打印机已不可用 ⇒ 显示回退到系统打印，不摆一个选不中的空选项', () => {
    render(
      <PrintStationPicker
        stations={[remoteStation]}
        localPrinters={[]}
        value={{ kind: 'local', printerName: '已经拔掉的打印机' }}
        onChange={vi.fn()}
      />,
    )

    expect(screen.getByTestId('print-station-select')).toHaveValue('system')
  })
})
