'use client'

/**
 * 订单域的**共享日期输入**（issue #10563 F16）。
 *
 * 为什么不用原生 `<input type="date">`：它的**展示**随浏览器 locale（`2027/01/01` /
 * `01/01/2027`），而订单时间戳全是 `YYYY-MM-DD HH:mm` ⇒ 同一屏两种日期形态、用户读错日期。
 * 本原语用文本框自己渲染 **固定 `YYYY-MM-DD`**，**内部值仍是 ISO `YYYY-MM-DD`**（与
 * `requiredDeliveryDate` 契约同形；空串 = 未指定），可键盘操作、可清空。
 *
 * 非法输入策略（不编值、不静默改值）：
 * - 合法完整日期（且真实存在，如拒绝 `2026-02-30`）⇒ 立即 `onChange(iso)`；
 * - 空串 ⇒ `onChange('')`（清空 = 显式未指定）；
 * - 其它中间态/非法串 ⇒ 只留在本地输入框（标 `aria-invalid`），**不向下游传值**；
 *   `blur` / `Escape` 回到最近一次合法值 ⇒ 展示始终是 `YYYY-MM-DD`。
 */
import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** 严格 `YYYY-MM-DD` 且是真实存在的日历日期（拒绝 `2026-02-30` / `2026-13-01`）。 */
export function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE_RE.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

interface DateFieldProps {
  /** 与外部 `<label htmlFor>` 关联的 id */
  id?: string
  /** ISO `YYYY-MM-DD`；空串 = 未指定 */
  value: string
  onChange: (value: string) => void
  className?: string
  disabled?: boolean
  placeholder?: string
  name?: string
  required?: boolean
  /** 可选日期下限（ISO `YYYY-MM-DD`，含当日）；早于该日期的输入不落值（issue #10594） */
  min?: string
  'aria-label'?: string
  'aria-describedby'?: string
  'data-testid'?: string
  children?: ReactNode
}

export default function DateField({
  id,
  value,
  onChange,
  className,
  disabled,
  placeholder = 'YYYY-MM-DD',
  name,
  required,
  min,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'data-testid': dataTestId,
}: DateFieldProps) {
  const [text, setText] = useState(value)
  const [invalid, setInvalid] = useState(false)
  const [tooEarly, setTooEarly] = useState(false)
  const minDate = min && isValidIsoDate(min) ? min : undefined

  // 外部值变化（服务端回填 / 保存后重置）⇒ 显示同步回 ISO 值
  useEffect(() => {
    setText(value)
    setInvalid(false)
    setTooEarly(false)
  }, [value])

  const handleChange = (next: string) => {
    setText(next)
    if (next === '') {
      setInvalid(false)
      setTooEarly(false)
      onChange('')
      return
    }
    if (isValidIsoDate(next)) {
      if (minDate && next < minDate) {
        // issue #10594：交付日期不得早于订单创建日期；只标错，不把越界值传给上层
        setInvalid(true)
        setTooEarly(true)
        return
      }
      setInvalid(false)
      setTooEarly(false)
      onChange(next)
      return
    }
    // 中间态 / 非法输入：只留本地、标错误，不把非法串传给上层
    setInvalid(true)
    setTooEarly(false)
  }

  const revert = () => {
    setText(value)
    setInvalid(false)
    setTooEarly(false)
  }

  return (
    <input
      type="text"
      id={id}
      name={name}
      value={text}
      onChange={(e) => handleChange(e.target.value)}
      onBlur={() => {
        if (invalid) revert()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') revert()
      }}
      disabled={disabled}
      required={required}
      placeholder={placeholder}
      inputMode="numeric"
      autoComplete="off"
      spellCheck={false}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      aria-invalid={invalid || undefined}
      data-testid={dataTestId}
      title={
        invalid
          ? tooEarly && minDate
            ? `日期不能早于 ${minDate}`
            : '日期格式应为 YYYY-MM-DD（真实日期）'
          : undefined
      }
      className={cn(
        'h-9 px-3 rounded border bg-white text-sm placeholder:text-neutral-600 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15',
        invalid ? 'border-red-500' : 'border-neutral-300',
        disabled && 'opacity-50',
        className
      )}
    />
  )
}
