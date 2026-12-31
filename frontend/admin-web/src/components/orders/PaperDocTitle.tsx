'use client'

import { useCompanyName } from '@/lib/use-company-name'
import { useDocHeader } from '@/lib/doc-header-context'
import { docHeaderMeta } from '@/lib/doc-header'
import { cn } from '@/lib/utils'
import { FONT_PX_11 } from '@/lib/design-tokens'

/**
 * 纸面标题（issue #9972；issue #10373 加单据抬头）—— **公司名称 + 单据名**，同一行；
 * 抬头带地址 / 电话时，标题下方再印一行（缺值不印空行）。
 *
 * 用户 2026-12-16 逐字：「我们打印出来的title缺了公司logo，不如直接像第一张图别的erp系统的title，
 * 格式就用公司名称+单据名」。改前企业名单独占一行、单据名另起一行；改后与参照 ERP
 * （「亿家纺织报价单」）的抬头同形，也少占一行高度。
 *
 * 口径：
 * - 公司名来自当前「单据抬头」context（issue #10373：默认抬头 / 打印预览里切换的那条）；
 *   没有抬头 context 时回落 `useCompanyName()`（登录态 `tenantName` 优先，缺失才回落设置读面）；
 *   **缺值 ⇒ 只印单据名**（不印空行、不编值 —— 纸面是给客户看的）。
 * - 地址 / 电话只来自抬头；缺值 ⇒ 整段不渲染（不编「未设置」）。
 * - 组合规则只此一处：报价单 / 加工单（含面料单）/ 销售单共用（类级守卫钉住「三份都别自拼」）。
 * - 字号由调用方 `className` 覆盖（A4 缺省 = text-2xl，销售单 = text-lg；issue #10107 随正文一起加大）；
 * - 公司名称与单据名同字重、同颜色（issue #10109：用户「title的公司名称也要加黑加粗，和单据名保持一样」
 *   ⇒ 不再单独写 `font-medium text-neutral-500`，继承标题的 `font-semibold` 与正文深色）；
 *   **字距固定正常**（issue #9995：用户截图报障「所有单据title字体中间不要留空格」⇒ 共享组件在
 *   className 之后强制 `tracking-normal`，调用方即使传了字距也会被 `cn`（tailwind-merge）压掉）；
 *   **对齐固定居中**（issue #9975：销售单曾为给右侧「单号 · 日期」让位传了 text-left，用户反馈
 *   「销售单的 title 为什么不居中，和报价单一样」⇒ 对齐不再交给调用方）。
 */
export function PaperDocTitle({
  title,
  className,
  hideMeta = false,
}: {
  title: string
  className?: string
  /** issue #10946：报价单头部不印地址 / 电话，仅保留「公司名称 + 单据名」标题行 */
  hideMeta?: boolean
}) {
  const docHeader = useDocHeader()
  const loginCompanyName = useCompanyName()
  const companyName = (docHeader?.companyName || loginCompanyName).trim()
  const { address, phone } = docHeaderMeta(docHeader)
  return (
    <>
      <div
        data-testid="doc-title"
        className={cn('text-2xl font-semibold', className, 'tracking-normal text-center')}
      >
        {companyName && (
          <span data-testid="doc-company-name">
            {companyName}
          </span>
        )}
        <span className={cn(companyName && 'ml-1')}>{title}</span>
      </div>
      {!hideMeta && (address || phone) && (
        <div
          data-testid="doc-header-meta"
          className="text-center text-[0.8em] leading-snug text-neutral-600"
        >
          {address && <span data-testid="doc-header-address">地址：{address}</span>}
          {address && phone && <span className="mx-1">·</span>}
          {phone && <span data-testid="doc-header-phone">电话：{phone}</span>}
        </div>
      )}
    </>
  )
}

/**
 * 报价单底部「商家地址 / 联系电话」（issue #10911）—— 仍从单据抬头 context 读，
 * 单据组件不得自读 useDocHeader（单源守卫 paper-doc-title-guard 钉住）。
 */
export function PaperDocMerchantContact() {
  const docHeader = useDocHeader()
  const { address, phone } = docHeaderMeta(docHeader)
  if (!address && !phone) return null
  return (
    <div
      className={`flex flex-col gap-0.5 ${FONT_PX_11} text-neutral-600`}
      data-testid="quotation-merchant-contact"
    >
      {address && (
        <div data-testid="quotation-merchant-address">商家地址：{address}</div>
      )}
      {phone && <div data-testid="quotation-merchant-phone">联系电话：{phone}</div>}
    </div>
  )
}
