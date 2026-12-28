'use client'

/**
 * 订单域的**共享日期选择器**（issue #10563 F16 固定展示口径 + issue #10635 日期选择器）。
 *
 * 展示仍固定 `YYYY-MM-DD`（不随浏览器 locale 变），内部值仍是 ISO `YYYY-MM-DD`（与
 * `requiredDeliveryDate` 契约同形；空串 = 未指定），可键盘输入、可清空。
 *
 * 日期选择器（issue #10635）：
 * - 点击输入框 / 日历按钮打开日历面板，**每次打开默认定位到当天年月**（今天有标记）；
 * - 面板顶部可用年 / 月选择器切换月份，下方点日期选择「年月日」；
 * - 支持「今天」与「清空」；`min` 之前的日期不可选；
 * - 关闭方式：选中日期 / 今天 / 清空后关闭，Esc 或点击组件外部关闭。
 *
 * 非法输入策略（不编值、不静默改值）：
 * - 合法完整日期（且真实存在，如拒绝 `2026-02-30`）⇒ 立即 `onChange(iso)`；
 * - 空串 ⇒ `onChange('')`（清空 = 显式未指定）；
 * - 其它中间态/非法串 ⇒ 只留在本地输入框（标 `aria-invalid`），**不向下游传值**；
 *   `blur` / `Escape` 回到最近一次合法值 ⇒ 展示始终是 `YYYY-MM-DD`。
 */
import { businessNowParts } from '@/lib/timezone'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CalendarDays } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SELECT_CONTROL } from '@/components/ui/Select'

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

const pad2 = (n: number): string => String(n).padStart(2, '0')
const isoOf = (year: number, month: number, day: number): string =>
  `${year}-${pad2(month)}-${pad2(day)}`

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

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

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
  const [open, setOpen] = useState(false)
  const [viewYear, setViewYear] = useState(0)
  const [viewMonth, setViewMonth] = useState(0)
  const [todayIso, setTodayIso] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const minDate = min && isValidIsoDate(min) ? min : undefined

  // 外部值变化（服务端回填 / 保存后重置）⇒ 显示同步回 ISO 值
  useEffect(() => {
    setText(value)
    setInvalid(false)
    setTooEarly(false)
  }, [value])

  // 打开时把「今天」固定下来（不在渲染期 new Date，遵守 React 纯度守卫）
  const openPicker = () => {
    const parts = businessNowParts()
    if (parts) {
      setTodayIso(`${parts.year}-${parts.month}-${parts.day}`)
      setViewYear(Number(parts.year))
      setViewMonth(Number(parts.month))
    } else {
      const now = new Date()
      setTodayIso(isoOf(now.getFullYear(), now.getMonth() + 1, now.getDate()))
      setViewYear(now.getFullYear())
      setViewMonth(now.getMonth() + 1)
    }
    setOpen(true)
  }

  // 点击组件外部关闭面板
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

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

  const selectDay = (dayIso: string) => {
    handleChange(dayIso)
    setOpen(false)
  }

  const todayYear = Number(todayIso.slice(0, 4)) || viewYear
  const yearSet = new Set<number>()
  for (let y = todayYear - 5; y <= todayYear + 10; y += 1) yearSet.add(y)
  if (viewYear > 0) yearSet.add(viewYear)
  if (value && isValidIsoDate(value)) yearSet.add(Number(value.slice(0, 4)))
  if (minDate) yearSet.add(Number(minDate.slice(0, 4)))
  const yearOptions = Array.from(yearSet).sort((a, b) => a - b)

  const firstWeekday = (new Date(viewYear, viewMonth - 1, 1).getDay() + 6) % 7
  const daysInMonth = new Date(viewYear, viewMonth, 0).getDate()
  const dayIsos = Array.from({ length: daysInMonth }, (_, i) =>
    isoOf(viewYear, viewMonth, i + 1),
  )

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && open) {
      e.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} className="relative inline-flex items-center" onKeyDown={handleKeyDown}>
      <input
        type="text"
        id={id}
        name={name}
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        onClick={() => {
          if (!open) openPicker()
        }}
        onBlur={() => {
          if (invalid) revert()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !open) revert()
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault()
            openPicker()
          }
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
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid={dataTestId}
        title={
          invalid
            ? tooEarly && minDate
              ? `日期不能早于 ${minDate}`
              : '日期格式应为 YYYY-MM-DD（真实日期）'
            : undefined
        }
        className={cn(
          'h-9 px-3 pr-9 rounded border bg-white text-sm placeholder:text-neutral-600 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15',
          invalid ? 'border-red-500' : 'border-neutral-300',
          disabled && 'opacity-50',
          className
        )}
      />
      <button
        type="button"
        aria-label="打开日期选择器"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (open) setOpen(false)
          else openPicker()
        }}
        className="absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded text-neutral-600 hover:bg-neutral-100 hover:text-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-50"
      >
        <CalendarDays className="h-4 w-4" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="选择日期"
          data-testid="date-picker-panel"
          className="absolute left-0 top-full z-50 mt-1 w-[272px] rounded-lg border border-neutral-200 bg-white p-3 shadow-lg"
        >
          <div className="mb-2 flex items-center gap-2">
            <select
              aria-label="年份"
              data-testid="date-picker-year"
              value={viewYear}
              onChange={(e) => setViewYear(Number(e.target.value))}
              className={cn(SELECT_CONTROL, 'h-8 flex-1')}
            >
              {yearOptions.map((year) => (
                <option key={year} value={year}>
                  {year}年
                </option>
              ))}
            </select>
            <select
              aria-label="月份"
              data-testid="date-picker-month"
              value={viewMonth}
              onChange={(e) => setViewMonth(Number(e.target.value))}
              className={cn(SELECT_CONTROL, 'h-8 flex-1')}
            >
              {Array.from({ length: 12 }, (_, i) => i + 1).map((month) => (
                <option key={month} value={month}>
                  {month}月
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-7 gap-0.5 text-center text-xs text-neutral-600">
            {WEEKDAYS.map((weekday) => (
              <span key={weekday} className="py-1">
                {weekday}
              </span>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-0.5">
            {Array.from({ length: firstWeekday }, (_, i) => (
              <span key={`empty-${i}`} />
            ))}
            {dayIsos.map((dayIso, index) => {
              const day = index + 1
              const disabledDay = Boolean(minDate && dayIso < minDate)
              const selected = value === dayIso
              const today = todayIso === dayIso
              return (
                <button
                  key={dayIso}
                  type="button"
                  data-testid={`date-picker-day-${dayIso}`}
                  data-date={dayIso}
                  data-today={today || undefined}
                  aria-pressed={selected}
                  aria-label={`${viewYear}年${viewMonth}月${day}日`}
                  disabled={disabledDay}
                  onClick={() => selectDay(dayIso)}
                  className={cn(
                    'h-8 rounded text-sm transition-colors',
                    selected
                      ? 'bg-primary-600 text-white'
                      : today
                        ? 'bg-primary-50 text-primary-700 ring-1 ring-primary-300'
                        : 'text-neutral-700 hover:bg-neutral-100',
                    disabledDay && 'cursor-not-allowed opacity-40'
                  )}
                >
                  {day}
                </button>
              )
            })}
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-neutral-100 pt-2">
            <button
              type="button"
              data-testid="date-picker-today"
              disabled={Boolean(minDate && todayIso && todayIso < minDate)}
              onClick={() => {
                if (todayIso) selectDay(todayIso)
              }}
              className="rounded px-2 py-1 text-xs text-primary-700 hover:bg-primary-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              今天
            </button>
            <button
              type="button"
              data-testid="date-picker-clear"
              onClick={() => {
                handleChange('')
                setOpen(false)
              }}
              className="rounded px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-100"
            >
              清空
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
