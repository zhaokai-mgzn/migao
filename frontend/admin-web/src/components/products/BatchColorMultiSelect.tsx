'use client'

import { useEffect, useRef, useState } from 'react'
import { SELECT_CONTROL } from '@/components/ui'
import type { ProductColor } from '@/types'
import { cn } from '@/lib/utils'

/**
 * 批量填写目标 —— 按商品色号的多选下拉（issue #10707）。
 *
 * 从 `SkuMatrix.tsx` 拆出（该文件受 LOC 棘轮 ≤800 行约束）：含「全部颜色」选项，
 * 可勾选多个色号；选中后按钮文案完整显示已选色号（不截断），下拉面板点击外部关闭。
 */
export default function ColorMultiSelect({
  colors,
  selectedIds,
  onChange,
}: {
  colors: ProductColor[]
  selectedIds: string[]
  onChange: (ids: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [open])

  const labelOf = (c: ProductColor) => c.colorName || '未命名颜色'
  const allIds = colors.map((c) => String(c.id))
  const allSelected =
    allIds.length > 0 && allIds.every((id) => selectedIds.includes(id))
  const text =
    selectedIds.length === 0
      ? '请选择'
      : allSelected
        ? '全部颜色'
        : colors
            .filter((c) => selectedIds.includes(String(c.id)))
            .map(labelOf)
            .join('、')

  const toggle = (id: string) => {
    onChange(
      selectedIds.includes(id)
        ? selectedIds.filter((v) => v !== id)
        : [...selectedIds, id]
    )
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="批量填写目标"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          SELECT_CONTROL,
          // 加宽且不截断：已选色号完整显示（长文本自动换行）
          'h-auto min-h-9 min-w-[16rem] max-w-full w-auto py-1.5 text-left whitespace-normal',
          selectedIds.length === 0 && 'text-neutral-400'
        )}
      >
        <span className="block break-words">{text}</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="选择批量填写目标"
          className="absolute left-0 top-full z-40 mt-1 max-h-56 w-64 overflow-y-auto rounded-lg border border-neutral-200 bg-white p-1 shadow-card-hover"
        >
          <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm text-neutral-700 hover:bg-neutral-50">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={() => onChange(allSelected ? [] : allIds)}
            />
            全部颜色
          </label>
          {colors.map((c) => (
            <label
              key={c.id}
              className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm text-neutral-700 hover:bg-neutral-50"
            >
              <input
                type="checkbox"
                checked={selectedIds.includes(String(c.id))}
                onChange={() => toggle(String(c.id))}
              />
              {labelOf(c)}
            </label>
          ))}
        </div>
      )}
    </div>
  )
}
