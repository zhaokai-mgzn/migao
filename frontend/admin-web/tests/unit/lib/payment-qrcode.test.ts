// case_ids: UI-135
import { describe, it, expect } from 'vitest'
import { primaryPaymentQrcode } from '@/lib/payment-qrcode'

describe('primaryPaymentQrcode：单码口径（issue #10730）', () => {
  it('同时有 wechat / alipay ⇒ 固定微信优先，只返回一张', () => {
    const picked = primaryPaymentQrcode({
      alipay: { imageUrl: 'https://oss.example.com/ali.png', payeeName: '支付宝主体' },
      wechat: { imageUrl: 'https://oss.example.com/wx.png', payeeName: '微信主体' },
    })
    expect(picked?.type).toBe('wechat')
    expect(picked?.qrcode.imageUrl).toContain('wx.png')
  })

  it('只有 alipay ⇒ 返回支付宝那张（存量兼容）', () => {
    const picked = primaryPaymentQrcode({
      alipay: { imageUrl: 'https://oss.example.com/ali.png' },
    })
    expect(picked?.type).toBe('alipay')
    expect(picked?.qrcode.imageUrl).toContain('ali.png')
  })

  it('缺图不成码（只有 payeeName / imageDataUrl 优先）', () => {
    expect(primaryPaymentQrcode({ wechat: { payeeName: '只有主体' } })).toBeNull()
    const picked = primaryPaymentQrcode({
      wechat: { imageUrl: 'https://oss.example.com/wx.png', imageDataUrl: 'data:image/png;base64,AAA' },
    })
    expect(picked?.qrcode.imageDataUrl).toBe('data:image/png;base64,AAA')
  })

  it('空 map ⇒ null（不画假码）', () => {
    expect(primaryPaymentQrcode({})).toBeNull()
  })
})
