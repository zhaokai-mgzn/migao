'use client'

import { cn } from '@/lib/utils'
import { InputHTMLAttributes, forwardRef, useId } from 'react'

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
}

const Input = forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      label,
      error,
      id,
      required,
      'aria-describedby': ariaDescribedBy,
      'aria-invalid': ariaInvalid,
      ...props
    },
    ref
  ) => {
    // F8（issue #10564）：label 用 htmlFor 绑定控件、错误用 aria-describedby/aria-invalid 关联
    //（未传 id 时 useId 生成稳定 id；调用方传入的 id / aria-describedby 原样保留并合并）
    const generatedId = useId()
    const inputId = id ?? `input-${generatedId}`
    const errorId = `${inputId}-error`
    const describedBy = [ariaDescribedBy, error ? errorId : null].filter(Boolean).join(' ') || undefined
    return (
      <div className="w-full">
        {label && (
          <label htmlFor={inputId} className="block text-sm font-medium text-neutral-700 mb-1.5">
            {label}
            {required && (
              <span aria-hidden="true" className="text-red-500 ml-1">
                *
              </span>
            )}
          </label>
        )}
        <input
          ref={ref}
          id={inputId}
          required={required}
          aria-invalid={error ? true : ariaInvalid}
          aria-describedby={describedBy}
          className={cn(
            'w-full h-9 px-3 rounded-lg border border-neutral-300 bg-white text-sm',
            // F9（issue #10564）：placeholder 是信息性文字 ⇒ ≥4.5:1（neutral-600，白底 4.89:1）
            'placeholder:text-neutral-600',
            'focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15',
            'disabled:bg-neutral-100 disabled:text-neutral-500 disabled:cursor-not-allowed',
            error && 'border-red-500 focus:border-red-500 focus:ring-red-500/15',
            className
          )}
          {...props}
        />
        {error && (
          <p id={errorId} className="mt-1 text-sm text-red-600">
            {error}
          </p>
        )}
      </div>
    )
  }
)

Input.displayName = 'Input'

export default Input
