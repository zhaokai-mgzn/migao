// case_ids: ST-022
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PrintStationPicker from '@/components/orders/PrintStationPicker'
import type { PrintStationView } from '@/lib/api-print-stations'

const localStation: PrintStationView = {
  id: 5,
  name: '客服6电脑',
  platform: 'windows',
  agentVersion: '1.0.0',
  printers: [{ name: 'HP LaserJet Pro MFP M126a', isDefault: true }],
  online: true,
  lastSeenAt: null,
  createdAt: null,
}

const remoteStation: PrintStationView = {
  id: 7,
  name: '客服2电脑',
  platform: 'windows',
  agentVersion: '1.0.0',
  printers: [{ name: 'TSC TTP-244 Pro', isDefault: true }],
  online: true,
  lastSeenAt: null,
  createdAt: null,
}

describe('PrintStationPicker 出纸位置选择（issue #10157）', () => {
  it('按「本机（这台电脑）/ 远程打印站」分组，本机组始终带系统打印兜底', () => {
    render(
      <PrintStationPicker
        stations={[localStation, remoteStation]}
        localStationId={5}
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
    expect(screen.getByRole('option', { name: /HP LaserJet Pro MFP M126a · 本机打印站/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /TSC TTP-244 Pro · 客服2电脑/ })).toBeInTheDocument()
  })

  it('选中打印站打印机 ⇒ onChange 给出带站点名的出纸位置', async () => {
    const onChange = vi.fn()
    render(
      <PrintStationPicker
        stations={[localStation, remoteStation]}
        localStationId={5}
        value={{ kind: 'system' }}
        onChange={onChange}
      />,
    )

    await userEvent.selectOptions(
      screen.getByTestId('print-station-select'),
      'station:5::HP LaserJet Pro MFP M126a',
    )
    expect(onChange).toHaveBeenCalledWith({
      kind: 'station',
      stationId: 5,
      printerName: 'HP LaserJet Pro MFP M126a',
      stationName: '客服6电脑',
    })
  })

  it('离线打印站仍然列出但置灰，不直接消失', () => {
    render(
      <PrintStationPicker
        stations={[localStation, { ...remoteStation, online: false }]}
        localStationId={5}
        value={{ kind: 'system' }}
        onChange={vi.fn()}
      />,
    )

    expect(screen.getByRole('option', { name: /TSC TTP-244 Pro · 客服2电脑 · 离线/ })).toBeDisabled()
  })

  it('判不出本机（localStationId=null）时只给系统打印 + 远程，不猜', () => {
    render(
      <PrintStationPicker
        stations={[remoteStation]}
        localStationId={null}
        value={{ kind: 'system' }}
        onChange={vi.fn()}
      />,
    )

    expect(screen.getByRole('option', { name: '系统打印…（弹出系统面板）' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /TSC TTP-244 Pro · 客服2电脑/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /本机打印站/ })).toBeNull()
  })

  it('没有打印站 / 没有任何打印机 ⇒ 不渲染', () => {
    const { container } = render(
      <PrintStationPicker
        stations={[{ ...localStation, printers: [] }]}
        localStationId={5}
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
        stations={[localStation]}
        localStationId={5}
        value={{ kind: 'station', stationId: 99, printerName: '已撤销的打印机' }}
        onChange={vi.fn()}
      />,
    )

    expect(screen.getByTestId('print-station-select')).toHaveValue('system')
  })
})
