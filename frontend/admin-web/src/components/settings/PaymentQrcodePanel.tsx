'use client'

/**
 * 收款码面板（issue #7219；issue #10828 随「企业资料」页迁移）：
 * 上传即落库（写端点 system:manage）；报价单右上角直接印这张码（缺码整块不出现，不画假码）。
 * 读面 `GET /api/admin/settings/payment-qrcodes` 由本面板自己发起（不进页面第一屏读码锚点）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { QrCode } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui'
import { settingsApi, uploadApi } from '@/lib/api'
import { trimWhiteMarginFile } from '@/lib/qr-image'
import { primaryPaymentQrcode } from '@/lib/payment-qrcode'
import type { PaymentQrcodeMap } from '@/types'

export default function PaymentQrcodePanel() {
  // 收款码（issue #7219；issue #10730：只维护一个码 —— 存量仍按 wechat/alipay 槽位存储，读取取主码）
  const [paymentQrcodes, setPaymentQrcodes] = useState<PaymentQrcodeMap>({})
  const [uploadingPaymentQr, setUploadingPaymentQr] = useState(false)
  const paymentQrInputRef = useRef<HTMLInputElement | null>(null)
  const paymentQr = primaryPaymentQrcode(paymentQrcodes)?.qrcode

  const loadPaymentQrcodes = useCallback(async () => {
    try {
      const res = await settingsApi.getPaymentQrcodes()
      setPaymentQrcodes((res.data?.data as PaymentQrcodeMap) ?? {})
    } catch {
      // 无 system:manage 的账号读不到（本域本身也不可见）⇒ 空表，不弹错、不画假码
      setPaymentQrcodes({})
    }
  }, [])

  const handlePaymentQrUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error('仅支持 JPG、PNG、WebP 格式')
      e.target.value = ''
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('图片大小不能超过 5MB')
      e.target.value = ''
      return
    }
    setUploadingPaymentQr(true)
    try {
      // 🔴 上传前先裁掉白边（issue #7536，用户裁定「直接改成上传时裁」）：
      //    输入是**本地文件**，没有跨域限制；裁失败 ⇒ 原文件照传（不因裁边失败而传不上去）
      const prepared = await trimWhiteMarginFile(file)
      const up = await uploadApi.uploadImage(prepared)
      const imageUrl = up.data.data.url
      // issue #10730：单码口径 —— 存量只存了支付宝就沿用该槽位覆盖，否则写默认 wechat 槽
      const existing = primaryPaymentQrcode(paymentQrcodes)
      const type = existing?.type === 'alipay' ? 'alipay' : 'wechat'
      await settingsApi.updatePaymentQrcode(type, { imageUrl })
      setPaymentQrcodes({ [type]: { ...(existing?.qrcode ?? {}), imageUrl } })
      toast.success('收款码已更新')
    } catch {
      toast.error('收款码上传失败')
    } finally {
      setUploadingPaymentQr(false)
      e.target.value = ''
    }
  }


  useEffect(() => {
    void loadPaymentQrcodes()
  }, [loadPaymentQrcodes])

  return (
    <>
          {/* 收款码（issue #7219）：企业信息域内上传；端点 system:manage ⇒ 仅管理员可改。
              报价单右上角直接印这张码（缺码整块不出现，不画假码）。 */}
          <div className="border-t border-neutral-100 pt-6" data-testid="settings-payment-qrcodes">
            <div className="flex items-start gap-3 mb-4">
              <div className="w-9 h-9 rounded-lg bg-primary-50 flex items-center justify-center flex-shrink-0">
                <QrCode className="w-5 h-5 text-primary-600" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-neutral-900">收款码</h3>
              </div>
            </div>
            <div className="max-w-sm rounded-lg border border-neutral-200 p-3" data-testid="payment-qrcode-card">
              <div className="flex items-center gap-3">
                <div className="w-20 h-20 bg-neutral-50 rounded-lg border border-neutral-200 flex items-center justify-center overflow-hidden">
                  {paymentQr?.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={paymentQr.imageUrl} alt="收款码" className="w-full h-full object-contain" />
                  ) : (
                    <QrCode className="w-8 h-8 text-neutral-300" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="mt-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => paymentQrInputRef.current?.click()}
                      loading={uploadingPaymentQr}
                    >
                      {paymentQr?.imageUrl ? '更换收款码' : '上传收款码'}
                    </Button>
                  </div>
                  <input
                    ref={paymentQrInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => void handlePaymentQrUpload(e)}
                  />
                </div>
              </div>
            </div>
          </div>

    </>
  )
}
