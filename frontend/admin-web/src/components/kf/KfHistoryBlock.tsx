'use client'

import { Bot } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { KfAiMessage } from '@/lib/kf-ai-sessions'

/**
 * 「转人工前」的完整对话（issue #9429）。
 *
 * <p>接管 = **新建**一条人工会话，顾客与 AI 的历史留在 KF 侧（`session_messages` + `kf_outbox`），
 * 与人工会话的 `agent_messages` 互不相通。不读出来，坐席接手时面对的就是一个空会话
 * （2026-11-30 真机：点完「接管转人工」，顾客说过的话全"消失"了）。</p>
 *
 * <p>**只读展示**，取不到就不渲染（`messages` 为空 ⇒ `null`，不显示空壳）。</p>
 */
export default function KfHistoryBlock({ messages }: { messages: KfAiMessage[] }) {
  if (messages.length === 0) {
    return null
  }
  return (
    <div
      data-testid="kf-history"
      className="rounded-xl border border-primary-200/70 bg-primary-50/60 p-3 space-y-2"
    >
      <div className="flex items-center gap-1.5 text-xs font-semibold text-primary-700">
        <Bot className="w-3.5 h-3.5" />
        <span>转人工前的对话 · 顾客与智能客服</span>
      </div>
      <div className="space-y-1.5 max-h-64 overflow-y-auto">
        {messages.map((m, i) => (
          <div
            key={`${m.createdAt ?? ''}-${i}`}
            className={cn('flex', m.role === 'user' ? 'justify-start' : 'justify-end')}
          >
            <div
              className={cn(
                'max-w-[80%] rounded-lg px-2.5 py-1.5 text-xs whitespace-pre-wrap break-words',
                m.role === 'user'
                  ? 'bg-white border border-primary-100 text-neutral-700'
                  : 'bg-primary-100/70 text-neutral-700',
              )}
            >
              {m.content}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
