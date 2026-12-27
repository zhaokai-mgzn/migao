'use client'

import { useEffect, useState } from 'react'
import { X, AlertTriangle } from 'lucide-react'
import { cn } from '@/lib/utils'
import Button from '@/components/ui/Button'

export interface VoidOrderModalProps {
  open: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
  loading?: boolean
}

/**
 * 订单关闭确认弹层（issue #10182，管理员专用；原作废）。
 *
 * <p>关闭会取消订单，并把加工单、报工（计件工资）、质检、返工、计件结算等衍生数据一起打上
 * 关闭标记（只标记、不删除）。关闭原因必填，留痕要答得出「为什么关闭」。</p>
 */
export default function VoidOrderModal({ open, onClose, onConfirm, loading }: VoidOrderModalProps) {
  const [reason, setReason] = useState('')

  useEffect(() => {
    if (open) setReason('')
  }, [open])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open && !loading) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, loading])

  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [open])

  if (!open) return null

  const trimmed = reason.trim()

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="关闭订单">
      <div
        className="absolute inset-0 bg-black/45 transition-opacity"
        onClick={loading ? undefined : onClose}
      />
      <div className="absolute inset-0 flex items-center justify-center p-4 overflow-y-auto">
        <div
          className="relative bg-white rounded-lg shadow-xl w-full max-w-[520px] animate-in fade-in zoom-in-95 duration-200"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200">
            <h3 className="text-lg font-semibold text-neutral-900">关闭订单</h3>
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="p-1 text-neutral-400 hover:text-neutral-600 hover:bg-neutral-100 rounded transition-colors disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="px-6 pt-5">
            <div className="flex items-start gap-2 mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5 flex-shrink-0" />
              <p className="text-sm text-amber-800 leading-relaxed">
                关闭后订单将取消，且关联的加工单、计件工资等衍生数据会一并打上关闭标记（不删除）。
                关闭数据仅可查看，不参与任何统计与业务计算，且不可恢复。
              </p>
            </div>

            <label className="block text-sm text-neutral-700 mb-2" htmlFor="void-order-reason">
              关闭原因（必填）
            </label>
            <textarea
              id="void-order-reason"
              data-testid="void-order-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder="请填写关闭原因"
              disabled={loading}
              className={cn(
                'w-full px-3 py-2 text-sm rounded border border-neutral-300 bg-white',
                'focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15',
                'resize-none'
              )}
            />
            <div className="mt-1 text-right text-xs text-neutral-400">{trimmed.length}/500</div>
          </div>

          <div className="flex items-center justify-end gap-3 px-6 py-4 mt-2 border-t border-neutral-200">
            <Button variant="secondary" onClick={onClose} disabled={loading}>
              取消
            </Button>
            <Button
              data-testid="void-order-confirm"
              onClick={() => onConfirm(trimmed)}
              loading={loading}
              disabled={!trimmed}
            >
              确认关闭
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
