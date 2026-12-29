// case_ids: HR-002
// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import Modal from '@/components/ui/Modal'

describe('Modal Component', () => {
  it('renders when open is true', () => {
    render(<Modal open onClose={vi.fn()}>Content</Modal>)
    expect(screen.getByText('Content')).toBeInTheDocument()
  })

  it('does not render when open is false', () => {
    render(<Modal open={false} onClose={vi.fn()}>Content</Modal>)
    expect(screen.queryByText('Content')).not.toBeInTheDocument()
  })

  it('renders title', () => {
    render(<Modal open onClose={vi.fn()} title="Modal Title">Content</Modal>)
    expect(screen.getByText('Modal Title')).toBeInTheDocument()
  })

  it('does not render title when not provided', () => {
    render(<Modal open onClose={vi.fn()}>Content</Modal>)
    expect(screen.queryByText('Modal Title')).not.toBeInTheDocument()
  })

  it('renders footer when provided', () => {
    render(<Modal open onClose={vi.fn()} footer={<button>Save</button>}>Content</Modal>)
    expect(screen.getByText('Save')).toBeInTheDocument()
  })

  it('renders default footer with 取消 and 确定 buttons when footer not provided', () => {
    render(<Modal open onClose={vi.fn()}>Content</Modal>)
    expect(screen.getByText('取消')).toBeInTheDocument()
    expect(screen.getByText('确定')).toBeInTheDocument()
  })

  it('calls onClose when X button is clicked', () => {
    const onClose = vi.fn()
    render(<Modal open onClose={onClose} title="Title">Content</Modal>)
    // X icon is mocked as span[data-testid="icon-x"]
    fireEvent.click(screen.getByTestId('icon-x'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('calls onClose when mask is clicked (maskClosable=true)', () => {
    const onClose = vi.fn()
    render(<Modal open onClose={onClose} maskClosable>Content</Modal>)
    // First div is the mask layer (bg-black/45)
    const mask = document.querySelector('.bg-black\\/45')
    fireEvent.click(mask!)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does NOT call onClose when mask is clicked and maskClosable=false', () => {
    const onClose = vi.fn()
    render(<Modal open onClose={onClose} maskClosable={false}>Content</Modal>)
    const mask = document.querySelector('.bg-black\\/45')
    fireEvent.click(mask!)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('calls onClose on ESC key', () => {
    const onClose = vi.fn()
    render(<Modal open onClose={onClose}>Content</Modal>)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does NOT show X button when closable=false', () => {
    render(<Modal open onClose={vi.fn()} title="Title" closable={false}>Content</Modal>)
    expect(screen.queryByTestId('icon-x')).not.toBeInTheDocument()
  })

  it('sets body overflow hidden on mount when open', () => {
    render(<Modal open onClose={vi.fn()}>Content</Modal>)
    expect(document.body.style.overflow).toBe('hidden')
  })

  it('resets body overflow on unmount', () => {
    const { unmount } = render(<Modal open onClose={vi.fn()}>Content</Modal>)
    unmount()
    expect(document.body.style.overflow).toBe('')
  })

  it('#2907: 内容超高时弹窗高度受限，标题与底部按钮一屏可见（内容区内部滚动）', () => {
    render(
      <Modal open onClose={vi.fn()} title="弹窗标题" footer={<button>保存</button>}>
        <div className="h-[2000px]" />
      </Modal>
    )
    const dialog = screen.getByRole('dialog')
    // 弹窗整体受视口高度约束（max-h-full + flex-col），标题/底部按钮常驻一屏内
    expect(dialog.className).toContain('max-h-full')
    expect(dialog.className).toContain('flex-col')
    // 内容区超高时内部滚动（overflow-y-auto）
    const body = within(dialog).getByTestId('modal-body')
    expect(body.className).toContain('overflow-y-auto')
    // 标题与底部按钮仍在 DOM 中可见
    expect(within(dialog).getByRole('heading', { name: '弹窗标题' })).toBeInTheDocument()
    expect(within(dialog).getByText('保存')).toBeInTheDocument()
  })

  it('issue #10856：外壳清掉 margin（!m-0）——父级 space-y-* 不许把 fixed 遮罩/对话框下推', () => {
    render(<Modal open onClose={vi.fn()} title="弹窗标题">Content</Modal>)
    const dialog = screen.getByRole('dialog')
    const wrapper = dialog.closest('.fixed') as HTMLElement
    expect(wrapper).toBeInstanceOf(HTMLElement)
    // 红证：去掉 `!m-0` ⇒ 本断言红；页面上 `space-y-4 > :not([hidden]) ~ :not([hidden])`
    // 会把非首个子元素的 margin-top 加在本层上（实测下推 16px = 遮罩盖不到顶 + 不居中）
    expect(wrapper?.className).toContain('!m-0')
  })

  // ── F26（issue #10564）：对话框焦点管理与关闭按钮可访问名 ──

  it('F26：关闭按钮（data-testid=modal-close）有独立可读名「关闭」，X 图标对辅助技术隐藏', () => {
    render(<Modal open onClose={vi.fn()} title="弹窗标题">Content</Modal>)
    const close = screen.getByTestId('modal-close')
    // 独立可读名 = aria-label「关闭」（不是靠图标/标题继承）；且就是角色按钮
    expect(close).toBe(screen.getByRole('button', { name: '关闭' }))
    expect(close).toHaveAttribute('aria-label', '关闭')
    expect(close.tagName).toBe('BUTTON')
    expect(close).toHaveAttribute('type', 'button')
    expect(screen.getByTestId('icon-x')).toHaveAttribute('aria-hidden', 'true')
  })

  it('F26：有标题时对话框用 aria-labelledby 指向标题（标题有 id）', () => {
    render(<Modal open onClose={vi.fn()} title="弹窗标题">Content</Modal>)
    const dialog = screen.getByRole('dialog')
    const heading = within(dialog).getByRole('heading', { name: '弹窗标题' })
    expect(heading.id.length).toBeGreaterThan(0)
    expect(dialog.getAttribute('aria-labelledby')).toBe(heading.id)
  })

  it('F26：遮罩是带可读名称的 button（不是裸 div onClick）', () => {
    const onClose = vi.fn()
    render(<Modal open onClose={onClose} title="弹窗标题">Content</Modal>)
    const mask = screen.getByTestId('modal-mask')
    expect(mask.tagName).toBe('BUTTON')
    expect(mask).toHaveAttribute('aria-label', '关闭对话框')
    fireEvent.click(mask)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('F26：打开后初始焦点在对话框内；Tab 在对话框内循环不逃逸；关闭后焦点回到触发元素', () => {
    const { rerender } = render(
      <>
        <button data-testid="trigger">打开弹窗</button>
        <Modal open={false} onClose={vi.fn()}>Content</Modal>
      </>
    )
    const trigger = screen.getByTestId('trigger')
    trigger.focus()
    expect(document.activeElement).toBe(trigger)

    rerender(
      <>
        <button data-testid="trigger">打开弹窗</button>
        <Modal open onClose={vi.fn()} title="弹窗标题">Content</Modal>
      </>
    )
    const dialog = screen.getByRole('dialog')
    expect(dialog.contains(document.activeElement)).toBe(true)
    // 初始焦点 = 对话框内首个可聚焦控件（关闭按钮）
    const close = screen.getByRole('button', { name: '关闭' })
    expect(document.activeElement).toBe(close)

    const focusables = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled])'))
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    expect(last).toBe(screen.getByText('确定'))
    // 末个控件 Tab ⇒ 回到首个（不逃到背景）
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    // 首个控件 Shift+Tab ⇒ 回到末个
    first.focus()
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)

    rerender(
      <>
        <button data-testid="trigger">打开弹窗</button>
        <Modal open={false} onClose={vi.fn()}>Content</Modal>
      </>
    )
    expect(document.activeElement).toBe(trigger)
  })
})
