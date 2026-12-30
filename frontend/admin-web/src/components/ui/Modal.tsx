'use client'

import { cn } from '@/lib/utils'
import { X } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import Button from './Button'
import { useFocusTrap } from '@/hooks/useFocusTrap'

interface ModalProps {
  open: boolean
  onClose: () => void
  title?: string
  children: React.ReactNode
  footer?: React.ReactNode
  width?: string | number
  closable?: boolean
  maskClosable?: boolean
  destroyOnClose?: boolean
}

const Modal = ({
  open,
  onClose,
  title,
  children,
  footer,
  width = 520,
  closable = true,
  maskClosable = true,
}: ModalProps) => {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()

  // F26（issue #10564）：初始焦点 / Tab 焦点陷阱 / 关闭后焦点返回 trigger
  useFocusTrap(dialogRef, open)

  // 处理 ESC 键关闭
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleEsc)
    return () => window.removeEventListener('keydown', handleEsc)
  }, [open, onClose])

  // 阻止背景滚动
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

  const widthStyle = typeof width === 'number' ? `${width}px` : width

  return (
    // issue #10856：外层 `space-y-*` 会给「非首个子元素」加 margin-top，而本层是 `position: fixed`
    // ⇒ 一旦 Modal 不是页面根的第一个子元素，遮罩/对话框会被整体下推（实测 16px：遮罩盖不住顶部 +
    // 对话框看起来「不居中」）。`!m-0` 让 Modal 外壳脱离父级 `space-y-*` 的间距规则。
    <div className="fixed inset-0 z-50 !m-0">
      {/* 遮罩层：可点关闭时是带可读名称的 button（不是裸 div onClick）；不可点关闭时纯装饰 */}
      {maskClosable ? (
        <button
          type="button"
          data-testid="modal-mask"
          aria-label="关闭对话框"
          tabIndex={-1}
          className="absolute inset-0 bg-black/45 transition-opacity"
          onClick={onClose}
        />
      ) : (
        <div
          data-testid="modal-mask"
          aria-hidden="true"
          className="absolute inset-0 bg-black/45 transition-opacity"
        />
      )}

      {/* 模态框：`migao-modal-center` 在 xl+ 按侧边栏状态让出左侧宽度（issue #10873），
          让对话框在「侧边栏右侧的主内容区」居中；遮罩仍铺满整个视口。 */}
      <div className="migao-modal-center absolute inset-0 flex items-center justify-center p-4 overflow-y-auto">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          // 有标题时用 aria-labelledby 指向标题（无标题保留既有兜底名）
          aria-labelledby={title ? titleId : undefined}
          aria-label={title ? undefined : '对话框'}
          tabIndex={-1}
          className="relative bg-white rounded-2xl shadow-modal w-full max-h-full flex flex-col animate-in fade-in zoom-in-95 duration-200"
          style={{ maxWidth: widthStyle }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* 头部（常驻一屏内，超高时不被顶出视口） */}
          {title && (
            <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200 shrink-0">
              <h3 id={titleId} className="text-lg font-semibold text-neutral-900">{title}</h3>
              {closable && (
                <button
                  type="button"
                  // 图标按钮的独立可读名（F26）；testid 让验收脚本能把 X 与 footer 的「关闭」按钮区分开
                  data-testid="modal-close"
                  aria-label="关闭"
                  onClick={onClose}
                  className="p-1 text-neutral-500 hover:text-neutral-700 hover:bg-neutral-100 rounded transition-colors"
                >
                  <X className="w-5 h-5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {/* 内容（超高时内部滚动，保证标题与底部按钮同屏可见） */}
          <div data-testid="modal-body" className="px-6 py-4 overflow-y-auto min-h-0 flex-1">{children}</div>

          {/* 底部（常驻一屏内） */}
          {footer !== undefined ? (
            <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-neutral-200 shrink-0">
              {footer}
            </div>
          ) : (
            <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-neutral-200 shrink-0">
              <Button variant="secondary" onClick={onClose}>
                取消
              </Button>
              <Button onClick={onClose}>确定</Button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default Modal
