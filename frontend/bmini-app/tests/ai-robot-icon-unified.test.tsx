// case_ids: BM-030, BM-028, BM-007
/**
 * 问黄金策 AI 图标统一为新机器人（issue #10116，承接 #9994 / #9998）
 *
 * 微信端（bmini-app：小程序 + 商家 H5）问黄金策页的 AI 身份图标曾停在旧形态：
 * 底栏「问黄金策」= 对话气泡、顶部品牌栏 = 金色方块白点、空态品牌位 = 「布」字方块、
 * AI 消息来源标识 = 🤖 emoji。本文件把「四处统一取自同一份新机器人资产」钉成判据。
 *
 * 两层：
 * 1. 渲染层：ChatHeader / MessageList 空态 / MessageBubble(AI) 都渲染 `ai-robot-logo`；
 *    人工客服消息不带 AI 机器人图标；AI 标识文案仍含「AI生成」。
 * 2. 类级元守卫：AI 身份面组件必须引用共享的 `AiRobotLogo`；聊天面不得再出现 🤖 旧图标；
 *    底栏「问黄金策」必须指向 `assets/tabbar/robot-tab*.png`（旧的 `assets/tabbar/chat*.png` 已删）。
 */
import '@testing-library/jest-dom'
import fs from 'fs'
import path from 'path'
import { render, screen } from '@testing-library/react'

jest.mock('../src/store/authStore', () => ({
  useAuthStore: jest.fn((selector: any) =>
    typeof selector === 'function'
      ? selector({ user: { id: 'u1', nickname: '运营小王', tenantId: 1, tenantName: '词元通达', botName: null } })
      : { user: { id: 'u1', nickname: '运营小王', tenantId: 1, tenantName: '词元通达', botName: null } },
  ),
}))

import ChatHeader from '../src/components/chat/ChatHeader'
import MessageList from '../src/components/chat/MessageList'
import MessageBubble from '../src/components/chat/MessageBubble'

const SRC = path.resolve(__dirname, '../src')
const AI_MESSAGE = {
  id: 'm-ai',
  role: 'assistant',
  content: '您好，我是黄金策。',
  created_at: '2026-12-18T04:00:00Z',
}
const HUMAN_MESSAGE = { ...AI_MESSAGE, id: 'm-human', content: '人工客服接手了。', source: 'human' }

function read(rel: string): string {
  return fs.readFileSync(path.join(SRC, rel), 'utf-8')
}

describe('问黄金策 AI 图标统一为新机器人（issue #10116）', () => {
  it('顶部品牌栏 logo 渲染新机器人', () => {
    render(
      <ChatHeader
        botName='黄金策'
        subtitle='商家经营助手'
        collapsed={false}
        onToggle={jest.fn()}
        onNewChat={jest.fn()}
      />,
    )
    expect(screen.getAllByTestId('ai-robot-logo')).toHaveLength(1)
  })

  it('空态品牌位渲染新机器人，不再是「布」字方块', () => {
    const { container } = render(<MessageList messages={[]} isStreaming={false} />)
    expect(screen.getAllByTestId('ai-robot-logo')).toHaveLength(1)
    expect(container.querySelector('.message-list__empty-brand-text')).toBeNull()
    expect(container.querySelector('.message-list__empty')?.textContent).not.toContain('布')
  })

  it('AI 消息来源标识带新机器人、不再用 🤖，且仍含「AI生成」', () => {
    render(<MessageBubble message={AI_MESSAGE as any} />)
    expect(screen.getAllByTestId('ai-robot-logo')).toHaveLength(1)
    const label = screen.getByTestId('ai-generated-label')
    expect(label.textContent).toContain('AI生成')
    expect(label.textContent).not.toContain('🤖')
    expect(screen.queryByText(/🤖/)).toBeNull()
  })

  it('人工客服消息不带 AI 机器人图标（转人工不冒充 AI）', () => {
    render(<MessageBubble message={HUMAN_MESSAGE as any} />)
    expect(screen.queryByTestId('ai-robot-logo')).toBeNull()
  })

  it('类级：所有 AI 身份面组件都引用共享 AiRobotLogo，聊天面不再出现 🤖 旧图标', () => {
    const aiSurfaces = [
      'components/chat/ChatHeader.tsx',
      'components/chat/MessageList.tsx',
      'components/chat/MessageBubble.tsx',
    ]
    for (const rel of aiSurfaces) {
      const code = read(rel)
      expect({ file: rel, usesSharedRobot: code.includes('AiRobotLogo') }).toEqual({
        file: rel,
        usesSharedRobot: true,
      })
      expect({ file: rel, legacyEmoji: (code.match(/🤖/g) || []).length }).toEqual({
        file: rel,
        legacyEmoji: 0,
      })
    }
    expect(read('components/chat/AiRobotLogo.tsx')).toContain("assets/ai/robot.png")
  })

  it('类级：底栏「问黄金策」指向新机器人资产（assets/tabbar/robot-tab*.png），旧气泡资产已退场', () => {
    const config = read('app.config.ts')
    expect(config).toContain("iconPath: 'assets/tabbar/robot-tab.png'")
    expect(config).toContain("selectedIconPath: 'assets/tabbar/robot-tab-active.png'")
    expect(fs.existsSync(path.join(SRC, 'assets/tabbar/chat.png'))).toBe(false)
    expect(fs.existsSync(path.join(SRC, 'assets/tabbar/chat-active.png'))).toBe(false)
    const tabsSource = read('components/merchantTabs.ts')
    expect(tabsSource).toContain('assets/tabbar/robot-tab.png')
    expect(tabsSource).toContain('assets/tabbar/robot-tab-active.png')
  })
})
