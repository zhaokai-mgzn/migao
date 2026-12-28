'use client'

import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { cn } from '@/lib/utils'

interface BackButtonProps {
  /** 无障碍名称：图标本身不承载文字，必须说清返回到哪里 */
  label?: string
  /** 固定落点用链接；需要拦截（如未保存确认）时用 onClick */
  href?: string
  onClick?: () => void
  className?: string
  /** 透传到根节点，保留页面既有 data-testid（例如 settings-back） */
  testId?: string
}

const BACK_BUTTON_STYLE =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-neutral-300 bg-white text-neutral-600 transition-colors hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2'

/**
 * 返回按钮（issue #10756）。
 *
 * 只负责「返回」这个控件本身，**不负责占一行**：页面必须把它并入已有的第一行内容
 * （首个卡片标题行 / 步骤条 / 已有头部行），禁止再写一个只放返回按钮的顶层行。
 * 旧页面里图标按钮、文字链接、`Button + ArrowLeft` 各有各的尺寸，统一收口到本原语。
 */
export default function BackButton({ label = '返回', href, onClick, className, testId }: BackButtonProps) {
  const classes = cn(BACK_BUTTON_STYLE, className)

  if (href) {
    return (
      <Link href={href} aria-label={label} title={label} data-testid={testId} className={classes}>
        <ArrowLeft className="h-4 w-4" aria-hidden />
      </Link>
    )
  }

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-testid={testId}
      onClick={onClick}
      className={classes}
    >
      <ArrowLeft className="h-4 w-4" aria-hidden />
    </button>
  )
}
