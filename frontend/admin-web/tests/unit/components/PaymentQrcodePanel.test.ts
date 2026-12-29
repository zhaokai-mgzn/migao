// case_ids: UI-217
/**
 * 收款码面板（issue #7219 / #10730 / #10828）：随「企业资料」页迁移后仍只维护**一个**主码。
 *
 * - 读面 `settingsApi.getPaymentQrcodes()` 由面板自己发起；成功 ⇒ 展示主码（微信优先，存量仅支付宝则展示支付宝）；
 * - 上传先裁白边（#7536），再 `uploadApi.uploadImage`，最后按现有槽位 `updatePaymentQrcode`（存量支付宝沿用 alipay 槽，否则 wechat）；
 * - 读失败 ⇒ 不画假码、不抛错（无 system:manage 账号读不到时也如此）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react'
import { createElement } from 'react'
import PaymentQrcodePanel from '@/components/settings/PaymentQrcodePanel'

const mockGetPaymentQrcodes = vi.fn()
const mockUpdatePaymentQrcode = vi.fn()
const mockUploadImage = vi.fn()
const mockTrimWhiteMarginFile = vi.fn()
const { mockToast } = vi.hoisted(() => ({ mockToast: vi.fn() }))
vi.mock('sonner', () => ({ toast: Object.assign(mockToast, { error: mockToast, success: mockToast }) }))
vi.mock('@/lib/api', () => ({
  settingsApi: {
    getPaymentQrcodes: (...a: any[]) => mockGetPaymentQrcodes(...a),
    updatePaymentQrcode: (...a: any[]) => mockUpdatePaymentQrcode(...a),
  },
  uploadApi: { uploadImage: (...a: any[]) => mockUploadImage(...a) },
}))
vi.mock('@/lib/qr-image', () => ({
  trimWhiteMarginFile: (...a: any[]) => mockTrimWhiteMarginFile(...a),
}))

beforeEach(() => {
  vi.clearAllMocks()
  cleanup()
})

describe('PaymentQrcodePanel（issue #10828）', () => {
  it('只有一个收款码：微信优先展示；按钮为「更换收款码」', async () => {
    mockGetPaymentQrcodes.mockResolvedValue({
      data: {
        data: {
          alipay: { imageUrl: 'https://oss.example.com/ali.png' },
          wechat: { imageUrl: 'https://oss.example.com/wx.png' },
        },
      },
    })
    render(createElement(PaymentQrcodePanel))
    expect(await screen.findByAltText('收款码')).toHaveAttribute('src', 'https://oss.example.com/wx.png')
    expect(screen.getAllByAltText('收款码')).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: /更换收款码/ })).toHaveLength(1)
  })

  it('存量只有支付宝码 ⇒ 仍展示这一张，重新上传覆盖 alipay 槽位', async () => {
    mockGetPaymentQrcodes.mockResolvedValue({
      data: { data: { alipay: { imageUrl: 'https://oss.example.com/ali.png' } } },
    })
    mockTrimWhiteMarginFile.mockImplementationOnce(async (file: File) => file)
    mockUploadImage.mockResolvedValue({ data: { data: { url: 'https://oss.example.com/new.png' } } })
    mockUpdatePaymentQrcode.mockResolvedValue({ data: { data: {} } })
    render(createElement(PaymentQrcodePanel))
    expect(await screen.findByAltText('收款码')).toHaveAttribute('src', 'https://oss.example.com/ali.png')
    const panel = await screen.findByTestId('settings-payment-qrcodes')
    const input = panel.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'qr.png', { type: 'image/png' })] } })
    await waitFor(() =>
      expect(mockUpdatePaymentQrcode).toHaveBeenCalledWith('alipay', {
        imageUrl: 'https://oss.example.com/new.png',
      })
    )
  })

  it('上传前先裁白边：上传的是裁后的文件', async () => {
    mockGetPaymentQrcodes.mockResolvedValue({ data: { data: {} } })
    const original = new File(['original'], 'qr-with-margin.png', { type: 'image/png' })
    const trimmed = new File(['trimmed'], 'qr-with-margin.png', { type: 'image/png' })
    mockTrimWhiteMarginFile.mockResolvedValue(trimmed)
    mockUploadImage.mockResolvedValue({ data: { data: { url: 'https://oss.example.com/wx-trimmed.png' } } })
    mockUpdatePaymentQrcode.mockResolvedValue({ data: { data: {} } })
    render(createElement(PaymentQrcodePanel))
    const panel = await screen.findByTestId('settings-payment-qrcodes')
    const input = panel.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [original] } })
    await waitFor(() => expect(mockUploadImage).toHaveBeenCalledTimes(1))
    expect(mockUploadImage.mock.calls[0][0]).toBe(trimmed)
    await waitFor(() =>
      expect(mockUpdatePaymentQrcode).toHaveBeenCalledWith('wechat', {
        imageUrl: 'https://oss.example.com/wx-trimmed.png',
      })
    )
  })

  it('读面失败 ⇒ 不画假码（只显示上传入口，不抛错）', async () => {
    mockGetPaymentQrcodes.mockRejectedValue(new Error('403'))
    render(createElement(PaymentQrcodePanel))
    expect(await screen.findByRole('button', { name: /上传收款码/ })).toBeInTheDocument()
    expect(screen.queryByAltText('收款码')).toBeNull()
  })
})
