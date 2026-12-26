// case_ids: UI-066, UI-037, UI-122, UI-131, AU-003
/**
 * 类级元守卫（issue #10564）：壳层 / 共享原语的**可访问性契约**，
 * 与实例判据（Header/CommandPalette/Modal/Input/Select/login 的测试）成对。
 *
 * 钉的是「同一类缺陷不能再从别处长回来」的源码级契约：
 *   · F8 共享表单原语必须 label ⇄ 控件 ⇄ 错误 程序化关联（useId / htmlFor / aria-invalid /
 *     aria-describedby / 错误 id），placeholder ≥ neutral-600；
 *   · F21 登录页错误必须有 live region（role=alert）、字段错误关联、错误文字不再用 red-500；
 *   · F23 两个帮助入口（用户菜单 + 命令面板）都走既有 `openAssistant` —— 不新建帮助路由；
 *   · F26 两个浮层共用 `useFocusTrap`，且 Modal 关闭按钮有可读名、命令面板有 combobox/listbox
 *     与 aria-activedescendant、遮罩是 button。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(__dirname, '../../src')
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf-8')

const PRIMITIVES = [
  ['components/ui/Input.tsx', 'input'],
  ['components/ui/Select.tsx', 'select'],
] as const

describe('F8 类级：共享表单原语必须程序化关联 label / 错误 / invalid', () => {
  it.each(PRIMITIVES)('%s 具备 useId + htmlFor + aria-invalid + aria-describedby + 错误 id', (rel) => {
    const src = read(rel)
    for (const token of ['useId()', 'htmlFor={', 'aria-invalid={', 'aria-describedby={', 'id={errorId}']) {
      expect(src.includes(token), `${rel} 缺 ${token}`).toBe(true)
    }
  })

  it('placeholder 颜色不得回退到 neutral-400/500（Input / 登录页）', () => {
    for (const rel of ['components/ui/Input.tsx', 'app/login/page.tsx']) {
      const src = read(rel)
      expect(src, `${rel} 又出现低对比度 placeholder`).not.toMatch(/placeholder:text-neutral-(?:400|500)/)
      expect(src, `${rel} 缺 placeholder:text-neutral-600`).toContain('placeholder:text-neutral-600')
    }
  })
})

describe('F21 类级：登录页错误必须可感知（live region + 字段关联 + 焦点目标）', () => {
  const login = read('app/login/page.tsx')

  it('服务端错误 / 验证码发送失败都有 role=alert，并可聚焦', () => {
    expect(login.match(/role="alert"/g)?.length).toBeGreaterThanOrEqual(2)
    expect(login).toContain('id="login-error"')
    expect(login).toContain('id="sms-code-error"')
    expect(login).toContain('loginErrorRef.current?.focus()')
    expect(login).toContain('codeErrorRef.current?.focus()')
  })

  it('字段错误有稳定 id 并经 aria-invalid / aria-describedby 关联；错误文字不再用 red-500', () => {
    for (const field of ['identifier', 'password', 'phone', 'code']) {
      expect(login).toContain(`id="${field}-error"`)
      expect(login).toContain(`'${field}-error'`)
    }
    expect(login).not.toContain('text-red-500')
    expect(login).toContain('aria-invalid={errors.identifier ? true : undefined}')
  })
})

describe('F23 类级：帮助入口只打开既有生意管家助手（不新建帮助页 / 路由）', () => {
  it('Header 用户菜单与 CommandPalette 都调用既有 openAssistant', () => {
    expect(read('components/layout/Header.tsx')).toContain('useChatStore.getState().openAssistant()')
    expect(read('components/layout/CommandPalette.tsx')).toContain('useChatStore.getState().openAssistant()')
    expect(read('components/layout/Header.tsx')).toContain('使用帮助')
    expect(read('components/layout/CommandPalette.tsx')).toContain('使用帮助')
  })
})

describe('F9 收尾类级：侧边栏「待接待」角标必须用白字 + red-600（AA）', () => {
  it('WAITING_BADGE 常量含 bg-red-600 + text-white，不得回退 bg-red-500', () => {
    const sidebar = read('components/layout/Sidebar.tsx')
    const block = sidebar.slice(
      sidebar.indexOf('const WAITING_BADGE'),
      sidebar.indexOf('const WAITING_BADGE_POLL_MS'),
    )
    expect(block).toContain('bg-red-600')
    expect(block).toContain('text-white')
    expect(block).not.toContain('bg-red-500')
  })
})

describe('F26 类级：浮层焦点管理契约（Modal / CommandPalette 共用 useFocusTrap）', () => {
  it('两个浮层都走 useFocusTrap（初始焦点 / Tab 陷阱 / 关闭返回同一实现）', () => {
    for (const rel of ['components/ui/Modal.tsx', 'components/layout/CommandPalette.tsx']) {
      const src = read(rel)
      expect(src).toContain("from '@/hooks/useFocusTrap'")
      expect(src).toContain('useFocusTrap(')
    }
  })

  it('Modal：关闭按钮 aria-label="关闭"、X 图标 aria-hidden、遮罩是 button', () => {
    const modal = read('components/ui/Modal.tsx')
    expect(modal).toContain('aria-label="关闭"')
    expect(modal).toContain('aria-hidden="true"')
    expect(modal).toContain('<button')
    expect(modal).toContain('data-testid="modal-mask"')
    expect(modal).toContain('aria-labelledby={title ? titleId : undefined}')
  })

  it('CommandPalette：combobox + listbox + aria-activedescendant + role=status + button 遮罩 + focus-visible', () => {
    const palette = read('components/layout/CommandPalette.tsx')
    for (const token of [
      'role="combobox"',
      'role="listbox"',
      'aria-activedescendant={activeOptionId}',
      'role="status"',
      'aria-label="关闭搜索菜单"',
      'focus-visible:ring',
      'onKeyDown={handleKeyDown}',
    ]) {
      expect(palette.includes(token), `CommandPalette.tsx 缺 ${token}`).toBe(true)
    }
  })
})

describe('F23/F26 复核：命令面板必须位于助手面板之上（同 z 值时后渲染的助手会压住面板）', () => {
  const zOf = (src: string, re: RegExp, label: string): number => {
    const m = re.exec(src)
    if (!m) throw new Error(`找不到 ${label} 的 z-index（判据需同步更新）`)
    return Number(m[1])
  }

  it('CommandPalette 整层 z-index > FloatingAssistant 面板 z-index（两者都是 fixed 整层）', () => {
    const palette = read('components/layout/CommandPalette.tsx')
    const assistant = read('components/ai-assistant/FloatingAssistant.tsx')
    const paletteZ = zOf(
      palette,
      /data-testid="command-palette-dialog"[\s\S]{0,300}?className="fixed inset-0 z-\[(\d+)\]"/,
      'command-palette-dialog',
    )
    const assistantZ = zOf(assistant, /'fixed z-\[(\d+)\]'/, 'FloatingAssistant 面板')
    expect(paletteZ).toBeGreaterThan(assistantZ)
  })
})
