'use client'

import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronUp, GripVertical, SlidersHorizontal } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { cn } from '@/lib/utils'
import {
  customizableOrderColumnKeys,
  DEFAULT_ORDER_COLUMN_PREFS,
  FIXED_COLUMN_KEYS,
  FIXED_LEADING_COLUMN_KEYS,
  FIXED_TRAILING_COLUMN_KEYS,
  normalizeOrderColumnPrefs,
  ORDER_COLUMN_LABELS,
  readOrderColumnPrefs,
  writeOrderColumnPrefs,
  type OrderColumnKey,
  type OrderColumnPrefs,
} from './order-columns'

/**
 * 本机偏好 hook（issue #10303）：
 * - 首帧一律默认列序（与 SSR 一致），`localStorage` 只在 effect 里读；
 * - 每次变更归一化后落本机；存储不可用 / 数据损坏 ⇒ 默认，不阻断页面。
 */
export function useOrderColumnPrefs(): {
  prefs: OrderColumnPrefs
  setPrefs: (next: OrderColumnPrefs) => void
} {
  const [prefs, setPrefsState] = useState<OrderColumnPrefs>(() =>
    normalizeOrderColumnPrefs(DEFAULT_ORDER_COLUMN_PREFS),
  )
  useEffect(() => {
    const stored = readOrderColumnPrefs()
    setPrefsState((prev) => (JSON.stringify(prev) === JSON.stringify(stored) ? prev : stored))
  }, [])
  const setPrefs = useCallback((next: OrderColumnPrefs) => {
    const normalized = normalizeOrderColumnPrefs(next)
    setPrefsState(normalized)
    writeOrderColumnPrefs(normalized)
  }, [])
  return { prefs, setPrefs }
}

export interface OrderColumnSettingsProps {
  prefs: OrderColumnPrefs
  onChange: (next: OrderColumnPrefs) => void
}

/**
 * 销售订单列表「显示列」入口（issue #10303）—— 勾选显隐 + 拖动（或上移 / 下移）排序 + 恢复默认。
 *
 * 固定列（订单ID / 状态 / 操作）不参与配置：入口文案里明说，避免「为什么勾不掉」的疑问。
 * 变更立即生效并写回本机偏好（关掉弹窗不用再点保存）。
 */
export default function OrderColumnSettings({ prefs, onChange }: OrderColumnSettingsProps) {
  const [open, setOpen] = useState(false)
  const [draggingKey, setDraggingKey] = useState<OrderColumnKey | null>(null)
  const middle = customizableOrderColumnKeys(prefs)

  /** 用新的「中间列」顺序组装偏好（固定列仍由归一化钉在首 / 末）。 */
  const applyOrder = (nextMiddle: OrderColumnKey[]) => {
    onChange(
      normalizeOrderColumnPrefs({
        order: [...FIXED_LEADING_COLUMN_KEYS, ...nextMiddle, ...FIXED_TRAILING_COLUMN_KEYS],
        hidden: prefs.hidden,
      }),
    )
  }

  const moveTo = (fromKey: OrderColumnKey, toKey: OrderColumnKey) => {
    if (fromKey === toKey) return
    const fromIndex = middle.indexOf(fromKey)
    const toIndex = middle.indexOf(toKey)
    if (fromIndex < 0 || toIndex < 0) return
    const next = [...middle]
    const [moved] = next.splice(fromIndex, 1)
    next.splice(toIndex, 0, moved)
    applyOrder(next)
  }

  const moveBy = (key: OrderColumnKey, delta: -1 | 1) => {
    const index = middle.indexOf(key)
    const target = index + delta
    if (index < 0 || target < 0 || target >= middle.length) return
    const next = [...middle]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    applyOrder(next)
  }

  const toggleVisible = (key: OrderColumnKey) => {
    const hidden = prefs.hidden.includes(key)
      ? prefs.hidden.filter((k) => k !== key)
      : [...prefs.hidden, key]
    onChange(normalizeOrderColumnPrefs({ order: prefs.order, hidden }))
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        icon={<SlidersHorizontal className="h-4 w-4" />}
        onClick={() => setOpen(true)}
        data-testid="order-column-settings-trigger"
      >
        显示列
      </Button>
      {/* 🔴 挂到 body（portal）：入口在 Tab 栏的 `sticky` 容器里，sticky 会新建层叠上下文 ⇒
          内联的 Modal（fixed z-50）会被表头的 sticky z-10 盖住（真机 e2e 实测：表头横穿弹窗、
          拖拽目标被拦截）。portal 后弹窗在 body 层叠上下文里，永远压住表格。 */}
      {open && typeof document !== 'undefined'
        ? createPortal(
            <Modal
              open={open}
              onClose={() => setOpen(false)}
              title="显示列"
              width={420}
              footer={
                <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                  完成
                </Button>
              }
            >
              <div className="space-y-3">
                <p className="text-xs leading-5 text-neutral-500">
                  拖动调整顺序，勾选控制显示。订单ID、状态、操作列固定显示；偏好仅在本机保存。
                </p>
                <ul
                  data-testid="order-column-list"
                  className="divide-y divide-neutral-100 rounded-lg border border-neutral-200"
                >
                  {middle.map((key, index) => {
                    const label = ORDER_COLUMN_LABELS[key]
                    const visible = !prefs.hidden.includes(key)
                    return (
                      <li
                        key={key}
                        data-testid={`order-column-item-${key}`}
                        className={cn(
                          'flex items-center gap-2 bg-white px-3 py-2',
                          draggingKey === key && 'opacity-50',
                        )}
                        onDragOver={(e) => {
                          if (draggingKey) e.preventDefault()
                        }}
                        onDrop={(e) => {
                          e.preventDefault()
                          const fromKey =
                            draggingKey ??
                            (e.dataTransfer?.getData('text/plain') as OrderColumnKey | undefined)
                          setDraggingKey(null)
                          if (fromKey) moveTo(fromKey, key)
                        }}
                      >
                        <span
                          draggable
                          aria-hidden="true"
                          title="拖动调整顺序"
                          data-testid={`order-column-drag-${key}`}
                          className="inline-flex shrink-0 cursor-grab items-center justify-center text-neutral-400 active:cursor-grabbing"
                          onDragStart={(e) => {
                            setDraggingKey(key)
                            e.dataTransfer?.setData('text/plain', key)
                            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
                          }}
                          onDragEnd={() => setDraggingKey(null)}
                        >
                          <GripVertical className="h-4 w-4" />
                        </span>
                        <input
                          id={`order-column-toggle-${key}`}
                          type="checkbox"
                          checked={visible}
                          onChange={() => toggleVisible(key)}
                          data-testid={`order-column-toggle-${key}`}
                          className="h-4 w-4 shrink-0 cursor-pointer accent-primary-600"
                        />
                        <label
                          htmlFor={`order-column-toggle-${key}`}
                          className="flex-1 cursor-pointer text-sm text-neutral-800"
                        >
                          {label}
                        </label>
                        <button
                          type="button"
                          aria-label={`上移 ${label}`}
                          disabled={index === 0}
                          onClick={() => moveBy(key, -1)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 disabled:cursor-not-allowed disabled:opacity-30"
                          data-testid={`order-column-up-${key}`}
                        >
                          <ChevronUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={`下移 ${label}`}
                          disabled={index === middle.length - 1}
                          onClick={() => moveBy(key, 1)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 disabled:cursor-not-allowed disabled:opacity-30"
                          data-testid={`order-column-down-${key}`}
                        >
                          <ChevronDown className="h-4 w-4" />
                        </button>
                      </li>
                    )
                  })}
                </ul>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-neutral-400">
                    固定列：{FIXED_COLUMN_KEYS.map((key) => ORDER_COLUMN_LABELS[key]).join(' / ')}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onChange(
                        normalizeOrderColumnPrefs({
                          order: DEFAULT_ORDER_COLUMN_PREFS.order,
                          hidden: DEFAULT_ORDER_COLUMN_PREFS.hidden,
                        }),
                      )
                    }
                    data-testid="order-column-reset"
                    className="shrink-0 text-sm text-primary-600 hover:underline"
                  >
                    恢复默认
                  </button>
                </div>
              </div>
            </Modal>,
            document.body,
          )
        : null}
    </>
  )
}
