import type { PaymentQrcode, PaymentQrcodeMap } from '@/types'

/**
 * 单码口径（issue #10730）：企业设置与报价单都只认**一个**收款码，不再区分微信/支付宝。
 * 存量库可能同时有 wechat / alipay 两行 ⇒ 固定 wechat 优先、其余取第一条；
 * 只返回带图的那条（缺图不成码）。设置页上传时写回同一 `type` 槽位，纸面只印这一条。
 */
export function primaryPaymentQrcode(
  qrcodes: PaymentQrcodeMap
): { type: string; qrcode: PaymentQrcode } | null {
  const entries = Object.entries(qrcodes).filter(([, qr]) => {
    const url = (qr?.imageDataUrl || qr?.imageUrl || '').trim()
    return url !== ''
  })
  const found = entries.find(([type]) => type === 'wechat') ?? entries[0]
  return found ? { type: found[0], qrcode: found[1] } : null
}

