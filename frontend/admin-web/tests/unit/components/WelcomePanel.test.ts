// case_ids: UI-082
/**
 * WelcomePanel 组件测试 — B 端 agent 称呼改名（issue #6525）
 *
 * 为什么补这条（而不是当作"顺手改了一句文案"）：
 * B 端面板固定用「欢迎使用**生意管家**」，C 端旧称呼与 B 端旧称呼（小布）都不得混入；
 * 这是**用户可见的称呼变更**，而
 * Growth Gate 的规则（`.github/tech-stack.yml`：`frontend/admin-web/src/components/**\/*.tsx`
 * ⇒ `tests/unit/components/{组件名}.test.ts`）要求这类改动带同名单测 —— 该组件**此前没有测试文件**
 * ⇒ 「改了没人管」。本文件给「标题 = B 端称呼」与「旧称呼 / C 端称呼不得出现在 B 端面板」各一个会红的判据。
 *
 * 红证（可复算，在 `frontend/admin-web` 目录下跑 `npx vitest run --dir tests/unit/components WelcomePanel`）：
 *   把 `src/components/chat/WelcomePanel.tsx` 的标题换成 C 端旧称呼 ⇒ 本文件当场红
 *   （`getByRole('heading', …)` 找不到 + 下方 `queryByText` 那条负断言非空）。
 */
import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { render, screen } from '@testing-library/react'

import WelcomePanel from '@/components/chat/WelcomePanel'

const mockChatStore = {
  sendMessage: vi.fn(),
  createSession: vi.fn().mockResolvedValue(undefined),
  currentSessionId: null as string | null,
}

vi.mock('@/store/chat', () => ({
  useChatStore: Object.assign(
    (selector?: (state: unknown) => unknown) =>
      typeof selector === 'function' ? selector(mockChatStore) : mockChatStore,
    { getState: () => mockChatStore },
  ),
}))

describe('WelcomePanel 品牌称呼（issue #6525）', () => {
  it('标题用 B 端称呼「生意管家」', () => {
    render(createElement(WelcomePanel))
    expect(screen.getByRole('heading', { name: /欢迎使用生意管家/ })).toBeInTheDocument()
  })

  it('B 端旧称呼（小布）与 C 端旧称呼都不得出现在 B 端面板', () => {
    render(createElement(WelcomePanel))
    expect(screen.queryByText(/米宝|小布/)).toBeNull()
  })

  it('欢迎面板使用生意管家品牌机器人 MibaoLogo，不再出现 🤖 emoji', () => {
    const { container } = render(createElement(WelcomePanel))
    expect(screen.getByTestId('mibao-logo')).toBeInTheDocument()
    expect(container.textContent).not.toContain('🤖')
  })
})
