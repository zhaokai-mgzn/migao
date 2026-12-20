'use client'

import { useCompanyName } from '@/lib/use-company-name'
import { cn } from '@/lib/utils'

/**
 * 纸面标题（issue #9972）—— **公司名称 + 单据名**，同一行。
 *
 * 用户 2026-12-16 逐字：「我们打印出来的title缺了公司logo，不如直接像第一张图别的erp系统的title，
 * 格式就用公司名称+单据名」。改前企业名单独占一行、单据名另起一行；改后与参照 ERP
 * （「亿家纺织报价单」）的抬头同形，也少占一行高度。
 *
 * 口径：
 * - 公司名来自 `useCompanyName()`（登录态 `tenantName` 优先，缺失才回落设置读面）；
 *   **缺值 ⇒ 只印单据名**（不印空行、不编值 —— 纸面是给客户看的）。
 * - 组合规则只此一处：报价单 / 加工单（含面料单）/ 销售单共用（类级守卫钉住「三份都别自拼」）。
 * - 字号由调用方 `className` 覆盖（A4 缺省 = text-2xl，销售单 = text-lg；issue #10107 随正文一起加大）；
 * - 公司名称与单据名同字重、同颜色（issue #10109：用户「title的公司名称也要加黑加粗，和单据名保持一样」
 *   ⇒ 不再单独写 `font-medium text-neutral-500`，继承标题的 `font-semibold` 与正文深色）；
 *   **字距固定正常**（issue #9995：用户截图报障「所有单据title字体中间不要留空格」⇒ 共享组件在
 *   className 之后强制 `tracking-normal`，调用方即使传了字距也会被 `cn`（tailwind-merge）压掉）；
 *   **对齐固定居中**（issue #9975：销售单曾为给右侧「单号 · 日期」让位传了 text-left，用户反馈
 *   「销售单的 title 为什么不居中，和报价单一样」⇒ 对齐不再交给调用方）。
 */
export function PaperDocTitle({ title, className }: { title: string; className?: string }) {
  const companyName = useCompanyName()
  return (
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
  )
}
