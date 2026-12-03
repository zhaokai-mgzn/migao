'use client'

/**
 * 在线接待工作台
 *
 * 处理 C 端用户转人工后的会话：
 *   - 左侧：转人工会话列表（waiting/active）
 *   - 右侧：会话详情对话区（消息列表 + 客服回复）
 *   - 轮询刷新（POC 简单版，WebSocket 后置）
 *
 * 数据源：agentSessionApi（/api/admin/agent-sessions，人工客服会话）
 * 区别于「会话管理」页（AI 会话 /chat），本页是真正的人工客服接待。
 *
 * 🔴 三条口径（issue #6664，改前是缺陷）：
 *   ① **发送失败必须可见**：改前 catch 里只有 `console.error`，且 `res.data.success === false`
 *      时什么都不做 ⇒ 客服以为回了、其实没发出去。现在失败 ⇒ 显式提示 + **输入不丢** + 可重试。
 *   ② **失败态与空态分离**：改前列表/详情拉取失败都退化成空态（「暂无转人工会话」）
 *      ⇒ 把故障画成业务事实。现在失败 ⇒「加载失败」+ 重试出口。
 *   ③ **日期走唯一真值源** `common/DateTimeCell`（两行 YYYY-MM-DD + HH:mm）；
 *      改前只印 `HH:mm`，看不出是哪一天。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Bot, MessageSquare, Send } from 'lucide-react'
import { agentSessionApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { AI_ROLES } from '@/config/ai-roles'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'
import DateTimeCell from '@/components/common/DateTimeCell'
import KfReplyNotices from '@/components/kf/KfReplyNotices'
import type { AgentAiTurn, AgentMessageItem, AgentSession, AgentSessionDetail } from '@/lib/api'
import {
  KF_CHANNEL,
  isKfBudgetExhausted,
  kfBlockedReason,
  kfBudgetLabel,
  kfBudgetRemaining,
  kfCanReply,
  kfSendStatusLabel,
  kfWindowCountdown,
} from '@/lib/kf-session-status'
import { returnKfSessionToAi } from '@/lib/kf-session-recovery'
import {
  formatCount,
  formatRate,
  formatSeconds,
  handoffRate,
  kfStatsApi,
} from '@/lib/kf-stats'
import type { KfStats } from '@/lib/kf-stats'
import { KF_AI_BADGE, kfAiSessionApi, toAiRows } from '@/lib/kf-ai-sessions'
import type { KfAiMessage, KfAiRow } from '@/lib/kf-ai-sessions'

const STATUS_LABEL: Record<string, string> = {
  waiting: '待接待',
  active: '接待中',
  ended: '已结束',
  transferred: '已转接',
}

/** 未知状态**不裸奔英文原值**（issue #6664 第 5 条口径），落人话兜底 */
function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? '未知状态'
}

export default function HumanAgentSessionsPage() {
  const [sessions, setSessions] = useState<AgentSession[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<AgentSessionDetail | null>(null)
  /**
   * 转人工前「顾客 + 智能客服」的对话（issue #9429）：KF 会话的历史在 `session_messages`，
   * 不在人工会话的 `agent_messages` 里 ⇒ 接管后必须**另拉一次**，否则坐席看到的是空会话。
   */
  const [kfHistory, setKfHistory] = useState<KfAiMessage[]>([])
  /** 历史读失败（与「没有历史」互斥）：失败要可见，不能把故障画成「转人工前没聊过」 */
  const [kfHistoryError, setKfHistoryError] = useState(false)
  /** 缓存（按 aiSessionId）：2 秒轮询详情时不能每轮都重拉整段历史；null = 上次失败 */
  const kfHistoryCache = useRef<Map<string, KfAiMessage[] | null>>(new Map())
  /** 当前详情对应的 aiSessionId：异步回包只允许写**当前**这一段（防快速切换串台） */
  const kfHistoryFor = useRef<string | null>(null)
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  /** 列表读失败（与「暂无会话」互斥，issue #6664 第 2 条） */
  const [sessionsError, setSessionsError] = useState(false)
  /** 详情读失败（与「未选中会话」互斥） */
  const [detailError, setDetailError] = useState(false)
  /** 发送失败的那条内容（null = 无失败）；可见 + 输入不丢 + 可重试（第 1 条） */
  const [failedContent, setFailedContent] = useState<string | null>(null)
  // 渲染期不许调 `Date.now()`（react-hooks/purity，CI 的 eslint 会红）：窗口倒计时取**挂载时**的
  // 一次性读数。工作台通常在同一屏只看几分钟，且切换会话会重新渲染 —— 不接受为此引入定时器
  // （定时器会让单测需要 act 包裹、并制造不必要的重渲染）。
  const [nowMs] = useState(() => Date.now())
  /**
   * 微信客服指标（issue #9376）。`null` = 未知（加载中 / 读取失败 / 服务端未启用 KF）——
   * 三种情况都画 `—`：这里**没有**「默认 0」兜底，0 会被当成经营事实。
   */
  const [kfStats, setKfStats] = useState<KfStats | null>(null)
  /** 指标读失败（issue #8066 的失败面）：数字仍画 `—`，但「失败」本身必须可见 + 可重试 */
  const [kfStatsError, setKfStatsError] = useState(false)
  /** AI 接待中的会话（issue #9414）：与人工会话**同页并列**，靠分组 + 徽标区分 */
  const [aiRows, setAiRows] = useState<KfAiRow[]>([])
  /** AI 列表读失败（失败 ≠ 没有 AI 会话，沿用 #6664 第 2 条口径） */
  const [aiError, setAiError] = useState(false)
  /** 选中的 AI 会话（与 selectedId 互斥：同一时刻只有一个详情面） */
  const [aiSelectedId, setAiSelectedId] = useState<string | null>(null)
  const [aiMessages, setAiMessages] = useState<KfAiMessage[]>([])
  const [aiDetailError, setAiDetailError] = useState(false)
  const [takingOver, setTakingOver] = useState(false)
  const [takeoverError, setTakeoverError] = useState<string | null>(null)
  /** 「结束本段」自身状态（issue #9494）：与 AI 接管的 `takeoverError` 分开，否则错误会画到另一半屏 */
  const [returning, setReturning] = useState(false)
  const [returnError, setReturnError] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  /** 加载指标（失败 ⇒ 回落 null ⇒ 顶部四个数字全部 `—`，不留上一次的旧读数冒充当前） */
  const loadKfStats = useCallback(async () => {
    try {
      const res = await kfStatsApi.getStats()
      setKfStats(res.data?.success ? (res.data.data ?? null) : null)
      // HTTP 200 但业务失败也不当成「没有数据」（与列表同口径）
      setKfStatsError(!res.data?.success)
    } catch (e) {
      console.error('加载微信客服指标失败:', e)
      setKfStats(null)
      setKfStatsError(true)
    }
  }, [])

  /** 加载会话列表 */
  const loadSessions = useCallback(async () => {
    try {
      const res = await agentSessionApi.getSessions({ page: 1, size: 50 })
      if (res.data?.success) {
        setSessions(res.data.data?.items ?? [])
        setSessionsError(false)
      } else {
        // HTTP 200 但业务失败：不能当成「没有会话」—— 保留上次成功值，标失败
        setSessionsError(true)
      }
    } catch (e) {
      console.error('加载会话列表失败:', e)
      setSessionsError(true)
    }
  }, [])

  /** KF 会话：拉「转人工前」的顾客/智能客服对话（只读；失败静默 ⇒ 不渲染该块，不编造） */
  const loadKfHistory = useCallback(async (aiSessionId: string) => {
    try {
      const res = await kfAiSessionApi.messages(aiSessionId)
      const list = res.data?.success ? (res.data.data ?? []) : []
      kfHistoryCache.current.set(aiSessionId, list)
      if (kfHistoryFor.current === aiSessionId) {
        setKfHistory(list)
        setKfHistoryError(false)
      }
    } catch (e) {
      console.error('加载微信客服转人工前对话失败:', e)
      kfHistoryCache.current.set(aiSessionId, null)
      if (kfHistoryFor.current === aiSessionId) {
        setKfHistory([])
        setKfHistoryError(true)
      }
    }
  }, [])

  /** 加载选中会话详情（含消息） */
  const loadDetail = useCallback(async (id: string) => {
    try {
      const res = await agentSessionApi.getSession(id)
      if (res.data?.success && res.data.data) {
        const data = res.data.data
        setDetail(data)
        setDetailError(false)
        if (data.channel === KF_CHANNEL && data.aiSessionId) {
          kfHistoryFor.current = data.aiSessionId
          const cached = kfHistoryCache.current.get(data.aiSessionId)
          if (cached !== undefined) {
            setKfHistory(cached ?? [])
            setKfHistoryError(cached === null)
          } else {
            void loadKfHistory(data.aiSessionId)
          }
        } else {
          kfHistoryFor.current = null
          setKfHistory([])
          setKfHistoryError(false)
        }
      } else {
        setDetailError(true)
      }
    } catch (e) {
      console.error('加载会话详情失败:', e)
      setDetailError(true)
    }
  }, [loadKfHistory])

  /** 加载 AI 接待中的会话（issue #9414） */
  const loadAiSessions = useCallback(async () => {
    try {
      const res = await kfAiSessionApi.list()
      if (res.data?.success) {
        setAiRows(toAiRows(res.data.data ?? []))
        setAiError(false)
      } else {
        setAiError(true)
      }
    } catch (e) {
      console.error('加载 AI 接待中会话失败:', e)
      setAiError(true)
    }
  }, [])

  /** 只读拉取 AI 会话的对话（坐席看 AI 答得对不对） */
  const loadAiMessages = useCallback(async (sessionId: string) => {
    try {
      const res = await kfAiSessionApi.messages(sessionId)
      if (res.data?.success) {
        setAiMessages(res.data.data ?? [])
        setAiDetailError(false)
      } else {
        setAiDetailError(true)
      }
    } catch (e) {
      console.error('加载 AI 会话对话失败:', e)
      setAiDetailError(true)
    }
  }, [])

  /** 选中 AI 会话（与人工会话详情互斥） */
  const handleSelectAi = useCallback(
    (id: string) => {
      setAiSelectedId(id)
      setSelectedId(null)
      setDetail(null)
      setDetailError(false)
      setAiMessages([])
      setTakeoverError(null)
      loadAiMessages(id)
    },
    [loadAiMessages],
  )

  /** 接管转人工：走与顾客「转人工」同一条链路，成功后两边列表都刷新 */
  const handleTakeover = useCallback(async () => {
    if (!aiSelectedId || takingOver) return
    setTakingOver(true)
    setTakeoverError(null)
    try {
      const res = await kfAiSessionApi.takeover(aiSelectedId)
      if (!res.data?.success) {
        setTakeoverError('接管失败，请稍后重试')
        return
      }
      setAiSelectedId(null)
      setAiMessages([])
      await loadSessions()
      await loadAiSessions()
    } catch (e) {
      console.error('接管 AI 会话失败:', e)
      // 服务端给的可读原因（如「会话当前段已结束」）优先上屏；拿不到才用兜底文案
      const reason = (e as { response?: { data?: { error?: { message?: string } } } })
        ?.response?.data?.error?.message
      setTakeoverError(reason || '接管失败，请稍后重试')
    } finally {
      setTakingOver(false)
    }
  }, [aiSelectedId, takingOver, loadSessions, loadAiSessions])

  /** 选中会话 */
  const handleSelect = useCallback(
    (id: string) => {
      setSelectedId(id)
      setAiSelectedId(null)
      setDetail(null)
      setDetailError(false)
      setFailedContent(null)
      setKfHistory([])
      setKfHistoryError(false)
      kfHistoryFor.current = null
      loadDetail(id)
    },
    [loadDetail],
  )

  /** 发送客服消息 —— 成功才清空输入；失败保留原文案并给重试出口 */
  const handleSend = useCallback(
    async (content?: string) => {
      const text = (content ?? input).trim()
      if (!text || !selectedId || loading) return
      setLoading(true)
      setFailedContent(null)
      try {
        const res = await agentSessionApi.sendMessage(selectedId, text)
        if (res.data?.success) {
          setInput('')
          setFailedContent(null)
          await loadDetail(selectedId)
          await loadSessions()
        } else {
          setFailedContent(text)
        }
      } catch (e) {
        console.error('发送消息失败:', e)
        // 内部错误细节（堆栈 / 状态码 / 字段名）不上屏
        setFailedContent(text)
      } finally {
        setLoading(false)
      }
    },
    [input, selectedId, loading, loadDetail, loadSessions],
  )

  // 列表：5 秒一轮（列表是聚合视图，刷太快只是白压库）
  useEffect(() => {
    loadSessions()
    loadAiSessions()
    const timer = setInterval(() => {
      loadSessions()
      loadAiSessions()
    }, 5000)
    return () => clearInterval(timer)
  }, [loadSessions, loadAiSessions])

  // 正在看的这段对话：2 秒一轮（issue #9443）
  // 5 秒一轮 + 入库延迟 ⇒ 坐席看到的对话比顾客那边慢十几秒，接待时像"卡住了"。
  // 只刷**当前打开**的一段，代价是 0.5 次/秒的读，不会把列表也拖快。
  useEffect(() => {
    if (!selectedId && !aiSelectedId) return
    const timer = setInterval(() => {
      if (selectedId) loadDetail(selectedId)
      if (aiSelectedId) loadAiMessages(aiSelectedId)
    }, 2000)
    return () => clearInterval(timer)
  }, [selectedId, aiSelectedId, loadDetail, loadAiMessages])

  // 指标单独一条腿、30s 刷一次（issue #9376）：它是聚合读数，跟着会话列表 5s 轮询
  // 只会把 6 条聚合 SQL × 12 次/分钟 白白压在库上，而这几个数字不会 5 秒变一次
  useEffect(() => {
    void loadKfStats()
    const timer = setInterval(() => void loadKfStats(), 30000)
    return () => clearInterval(timer)
  }, [loadKfStats])

  // 新消息自动滚动到底部
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [detail?.messages?.length])

  // 选中会话的 48h 额度（issue #9202）：额度用尽 ⇒ 微信侧发不出去，必须在输入区就拦住，
  // 不能让坐席写完一大段才看到失败
  const selectedSession = sessions.find(s => s.id === selectedId) ?? null
  // 历史展示源：KF 会话优先用「转人工前」真实对话；非 KF / 取不到时回落到转人工快照（老路径）
  const kfHistoryTurns: AgentAiTurn[] =
    detail?.channel === KF_CHANNEL
      ? kfHistory
          .filter(m => m.role === 'user' || m.role === 'assistant')
          .map(m => ({ role: m.role as 'user' | 'assistant', content: m.content }))
      : []
  const historyTurns = kfHistoryTurns.length > 0 ? kfHistoryTurns : (detail?.aiContext ?? [])
  const kfBudgetExhausted = isKfBudgetExhausted(selectedSession)
  /**
   * 企微侧接管（2 待接入池 / 3 由企微人工接待）⇒ 本平台发不出去（`kf/send_msg` 只允许 0/1）。
   * issue #9494：判据函数与「结束本段」回调 #9457 就加好了，但**从未接进界面** ——
   * 输入框当时只被额度拦 ⇒ 坐席写完才看到 95018，额度还白扣一条。
   */
  const kfBlockedText = kfBlockedReason(selectedSession)
  const inputDisabled = kfBlockedText !== null || kfBudgetExhausted

  /**
   * 「结束本段」：企微侧接管（2 待接入池 / 3 由企微人工接待）时本平台发不出消息（issue #9457）。
   * 结束本段后顾客下一条消息会开新段回到 AI 可接的状态；顺带把本地人工会话关掉。
   */
  const handleReturnToAi = async () => {
    if (!selectedId || returning) return
    setReturning(true)
    try {
      const res = await returnKfSessionToAi(selectedId)
      if (res?.ok === false) {
        setReturnError(res.error ?? '结束本段失败')
        return
      }
      setReturnError(null)
      await loadSessions()
      await loadDetail(selectedId)
    } catch (e) {
      // 服务端已给出可行动原因时用它的（`returnKfSessionToAi` 把 `ok:false` 的 error 带回来了）；
      // 传输层原文不外泄（`server-error-copy` 判据：`src/app` 里不得三元直接端 `e.message`）
      setReturnError('结束本段失败，请稍后重试')
    } finally {
      setReturning(false)
    }
  }

  return (
    <div className="h-[calc(100vh-180px)] flex flex-col">
      {/* 顶部 */}
      <div className="flex items-center justify-between flex-shrink-0 px-5 h-14 border-b border-neutral-200/80">
        <h1 className="text-base font-semibold text-neutral-900">在线接待工作台</h1>
        <div className="flex items-center gap-4 text-xs text-neutral-500">
          <span>待接待 {sessions.filter(s => s.status === 'waiting').length}</span>
          <span>接待中 {sessions.filter(s => s.status === 'active').length}</span>
          {/* 微信客服指标（issue #9376）：口径 = 近 1/7/30 天、按「有没有人工会话行」判定人工介入。
              加载中 / 读取失败 / 服务端未启用 KF ⇒ 全部 `—`（`kfStats` 为 null），**不显示 0 冒充** */}
          <span className="h-3 w-px bg-neutral-200" aria-hidden />
          <span
            className="flex items-center gap-4"
            title={`近 ${kfStats?.days ?? 7} 天微信客服会话`}
          >
            <span data-testid="kf-stats-sessions">会话数 {formatCount(kfStats?.sessions)}</span>
            <span data-testid="kf-stats-ai-resolved">
              AI 解决率 {formatRate(kfStats?.aiResolvedRate)}
            </span>
            <span data-testid="kf-stats-first-response">
              平均首响 {formatSeconds(kfStats?.avgFirstResponseSeconds)}
            </span>
            <span data-testid="kf-stats-handoff">
              转人工率 {formatRate(handoffRate(kfStats))}
            </span>
            {/* 读失败不能只体现在「—」上（`—` 也意味着「暂无数据」，两者在屏上长得一样）
                ⇒ 补一句可行动的失败面 + 重试出口（issue #8066 口径，判据见 read-failure-empty-state-guard） */}
            {kfStatsError && (
              // `role="status"`（不是 alert）：这是次要聚合读数，不该打断读屏器正在播报的接待动作；
              // 按钮文案也不叫「重试」——本页已有两个「重试」（列表 / 详情），同名会让
              // `getByRole('button', { name: /重试/ })` 命中多个（实测撞掉既有判据 3 条）。
              <span
                role="status"
                data-testid="kf-stats-load-failed"
                className="flex items-center gap-1 text-amber-600"
              >
                指标读取失败
                <button
                  type="button"
                  data-testid="kf-stats-load-failed-retry"
                  className="underline underline-offset-2 hover:text-amber-700"
                  onClick={() => void loadKfStats()}
                >
                  刷新指标
                </button>
              </span>
            )}
          </span>
        </div>
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* 左侧：会话列表 */}
        <div className="w-72 flex-shrink-0 border-r border-neutral-200/80 overflow-y-auto">
          {/* AI 接待中（issue #9414）：**独立分组 + 琥珀色竖条 + 徽标**，与下面「转人工」分组一眼可分。
              AI 会话只读（下面右侧不给输入框），要接手走「接管转人工」。 */}
          {aiRows.length > 0 && (
            <div data-testid="kf-ai-group" className="border-b border-neutral-200/80">
              <div className="px-4 pt-3 pb-1 text-[11px] font-medium text-amber-700 flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
                {KF_AI_BADGE} · {aiRows.length}
              </div>
              {aiRows.map((row) => (
                <button
                  key={row.id}
                  onClick={() => handleSelectAi(row.id)}
                  data-testid={`kf-ai-item-${row.id}`}
                  className={cn(
                    'w-full text-left pl-3 pr-4 py-2.5 border-l-2 border-amber-400 hover:bg-amber-50/60 transition-colors',
                    aiSelectedId === row.id && 'bg-amber-50',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-neutral-800 truncate">{row.title}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 shrink-0">
                      {row.badge}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-neutral-500 truncate">{row.hint}</div>
                  <div className="mt-0.5 text-[11px] text-neutral-400">
                    <DateTimeCell value={row.at} />
                  </div>
                </button>
              ))}
            </div>
          )}
          {aiError && (
            <div
              role="status"
              data-testid="kf-ai-load-failed"
              className="px-4 py-2 text-[11px] text-amber-600"
            >
              AI 接待中的会话读取失败
              <button
                type="button"
                className="ml-1 underline underline-offset-2 hover:text-amber-700"
                onClick={() => void loadAiSessions()}
              >
                刷新
              </button>
            </div>
          )}
          {sessionsError && (
            // 常驻失败锚点（issue #8062 补 `data-testid`）：机器核「失败态真的画出来了」靠它，
            // 而不是靠文案 —— 同时让 `read-failure-empty-state-scan` 认得出「本文件有失败面」。
            <div
              role="alert"
              data-testid="human-sessions-load-failed"
              className="p-4 text-center text-sm text-neutral-600 space-y-2"
            >
              <div>会话列表加载失败，请检查网络后重试</div>
              <Button
                variant="secondary"
                size="sm"
                data-testid="human-sessions-load-failed-retry"
                onClick={() => void loadSessions()}
              >
                重试
              </Button>
            </div>
          )}
          {!sessionsError && sessions.length === 0 && (
            // 空态说清「为什么空 / 从哪来」（issue #8062）：裸「暂无转人工会话」只说了「没有」，
            // 商家不知道是不是该等着、还是要去别处点一下。
            <EmptyState
              icon="inbox"
              testId="human-sessions-empty"
              title="暂无转人工会话"
              description="顾客在智能客服对话里点「转人工」后，会话会出现在这里。"
              className="py-6"
            />
          )}
          {sessions.map(s => (
            <button
              key={s.id}
              onClick={() => handleSelect(s.id)}
              className={cn(
                'w-full text-left px-4 py-3 border-b border-neutral-100 hover:bg-neutral-50 transition-colors',
                selectedId === s.id && 'bg-primary-50 hover:bg-primary-50',
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-neutral-800">
                  {s.customerName || '顾客'}
                </span>
                <span
                  className={cn(
                    'text-xs px-1.5 py-0.5 rounded',
                    s.status === 'waiting' && 'bg-amber-50 text-amber-600',
                    s.status === 'active' && 'bg-emerald-50 text-emerald-600',
                    s.status === 'ended' && 'bg-neutral-100 text-neutral-400',
                  )}
                >
                  {statusLabel(s.status)}
                </span>
              </div>
              <div className="mt-1 text-xs text-neutral-500 truncate">
                {s.reason || '客户请求转人工'}
              </div>
              <div className="mt-0.5 flex items-center gap-1 text-[11px] text-neutral-400">
                <DateTimeCell value={s.createdAt} />
                {s.messageCount ? <span>· {s.messageCount}条</span> : null}
              </div>
              {/* 微信客服状态（issue #9202）：只在服务端给了 channel 时出现 —— 普通人工会话
                  一个标识都不画（伪造渠道会让坐席等错地方） */}
              {s.channel === KF_CHANNEL && (
                <div
                  className="mt-1 flex items-center gap-1.5 text-[11px]"
                  data-testid={`kf-badge-${s.id}`}
                >
                  <span className="px-1 py-0.5 rounded bg-emerald-50 text-emerald-700">
                    微信客服
                  </span>
                  <span className="text-neutral-500" data-testid={`kf-send-status-${s.id}`}>
                    {kfSendStatusLabel(s.sendStatus, s.sendFailType)}
                  </span>
                  <span className="text-neutral-500" data-testid={`kf-budget-${s.id}`}>
                    额度 {kfBudgetLabel(s)}
                  </span>
                </div>
              )}
            </button>
          ))}
        </div>

        {/* 右侧：对话区 */}
        <div className="flex-1 flex flex-col min-w-0">
          {aiSelectedId ? (
            <>
              {/* AI 会话详情：**只读**（没有输入框 —— 插话会与 AI 抢答，另单做状态机） */}
              <div className="flex items-center justify-between flex-shrink-0 px-5 h-12 border-b border-neutral-200/80">
                <div className="flex items-center gap-2 text-sm font-medium text-neutral-800">
                  <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">
                    {KF_AI_BADGE}
                  </span>
                  <span>顾客 {aiSelectedId.slice(-4)}</span>
                </div>
                <Button
                  size="sm"
                  data-testid="kf-ai-takeover"
                  disabled={takingOver}
                  onClick={() => void handleTakeover()}
                >
                  {takingOver ? '接管中…' : '接管转人工'}
                </Button>
              </div>
              {takeoverError && (
                <div
                  role="alert"
                  data-testid="kf-ai-takeover-failed"
                  className="flex-shrink-0 px-5 py-1.5 text-[11px] text-red-600 bg-red-50 border-b border-red-100"
                >
                  {takeoverError}
                </div>
              )}
              {aiDetailError ? (
                <div
                  role="alert"
                  data-testid="kf-ai-detail-load-failed"
                  className="flex-1 flex flex-col items-center justify-center gap-2 text-sm text-neutral-600"
                >
                  对话加载失败，请稍后重试
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => aiSelectedId && void loadAiMessages(aiSelectedId)}
                  >
                    重试
                  </Button>
                </div>
              ) : aiMessages.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-sm text-neutral-400">
                  这段时间还没有对话内容
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 bg-neutral-50/50">
                  {aiMessages.map((m, i) => (
                    <div
                      key={`${m.createdAt ?? ''}-${i}`}
                      className={cn('flex', m.role === 'user' ? 'justify-start' : 'justify-end')}
                    >
                      <div
                        className={cn(
                          'max-w-[70%] rounded-xl px-3 py-2 text-sm whitespace-pre-wrap break-words',
                          m.role === 'user'
                            ? 'bg-white border border-neutral-200 text-neutral-800'
                            : 'bg-primary-50 text-neutral-800',
                        )}
                      >
                        {m.content}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex-shrink-0 px-5 py-2 text-[11px] text-neutral-400 border-t border-neutral-200/60">
                坐席只读：需要接手时点「接管转人工」，接管后会话移到左侧转人工分组
              </div>
            </>
          ) : detailError && !detail ? (
            <div
              role="alert"
              data-testid="human-session-detail-load-failed"
              className="flex-1 flex flex-col items-center justify-center gap-2 text-sm text-neutral-600"
            >
              <span>会话内容加载失败，请检查网络后重试</span>
              <Button
                variant="secondary"
                size="sm"
                data-testid="human-session-detail-load-failed-retry"
                onClick={() => selectedId && void loadDetail(selectedId)}
              >
                重试
              </Button>
            </div>
          ) : !detail ? (
            <div className="flex-1 flex items-center justify-center text-sm text-neutral-400">
              <MessageSquare className="w-5 h-5 mr-2" />
              选择左侧会话开始接待
            </div>
          ) : (
            <>
              {/* 会话头部 */}
              <div className="flex items-center justify-between flex-shrink-0 px-5 h-12 border-b border-neutral-200/80">
                <div className="text-sm font-medium text-neutral-800">
                  {detail.customerName || '顾客'}
                  {detail.customerPhone && (
                    <span className="ml-2 text-xs text-neutral-400">{detail.customerPhone}</span>
                  )}
                </div>
                <div className="text-xs text-neutral-400">{statusLabel(detail.status)}</div>
              </div>

              {/* 微信客服 48h 窗口（issue #9375）：坐席要**现在**看到还剩几条、窗口何时关，
                  而不是写完一大段才发现发不出去。倒计时用一次性 `Date.now()`（不挂定时器，
                  免得页面快照随秒抖动；5s 轮询本身会带来新的读数）。
                  普通人工会话没有 48h 窗口 ⇒ 这一行整个不画。 */}
              {detail.channel === KF_CHANNEL && (
                <div
                  data-testid="kf-detail-budget"
                  className="flex-shrink-0 px-5 py-1.5 text-[11px] text-neutral-500 bg-neutral-50 border-b border-neutral-200/60"
                >
                  本会话剩余可发 {kfBudgetRemaining(detail)} 条 ·{' '}
                  {kfWindowCountdown(detail.budgetWindowExpiresAt, nowMs)}
                  {/* 最近一条没投递出去时把企微错码摆到同一行（issue #9422）：
                      否则坐席看着蓝气泡以为发到了，顾客那边其实什么都没有 */}
                  {detail.sendStatus === 'failed' && (
                    <span className="ml-2 text-red-600" data-testid="kf-detail-send-failed">
                      · {kfSendStatusLabel(detail.sendStatus, detail.sendFailType)}
                    </span>
                  )}
                </div>
              )}

              {/* 消息区 */}
              <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-4 space-y-3 bg-neutral-50/50">
                {/* 历史读失败：可见 + 可重试（不把故障画成「转人工前没聊过」，issue #6713 类级口径） */}
                {detail.channel === KF_CHANNEL && kfHistoryError && (
                  <div
                    role="alert"
                    data-testid="kf-history-error"
                    className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700"
                  >
                    <span>转人工前的对话加载失败（不影响人工接待）</span>
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="kf-history-retry"
                      onClick={() => detail.aiSessionId && void loadKfHistory(detail.aiSessionId)}
                    >
                      重试
                    </Button>
                  </div>
                )}

                {/* GB-01（GB/T 47746-2026）：转人工前 AI 对话上下文——人工客服无需顾客重复复述 */}
                {(detail.aiContextSummary || historyTurns.length > 0) && (
                  <div className="rounded-xl border border-primary-200/70 bg-primary-50/60 p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-primary-700">
                      <Bot className="w-3.5 h-3.5" />
                      <span>顾客与智能客服的对话 · 转人工前</span>
                    </div>
                    {detail.aiContextSummary && (
                      <div className="text-xs text-neutral-600 bg-white/80 border border-primary-100 rounded-lg px-2.5 py-1.5">
                        📋 对话摘要：{detail.aiContextSummary}
                      </div>
                    )}
                    {historyTurns.map((turn, idx) => (
                      <div key={`ai-ctx-${idx}`} className="flex justify-start">
                        <div
                          className={cn(
                            'max-w-[85%] px-2.5 py-1.5 rounded-lg text-xs shadow-sm',
                            turn.role === 'assistant'
                              ? 'bg-accent-50 border border-accent-100 text-neutral-700'
                              : 'bg-white border border-neutral-200 text-neutral-700',
                          )}
                        >
                          <div
                            className={cn(
                              'mb-0.5 text-[10px] font-medium',
                              turn.role === 'assistant' ? 'text-accent-500' : 'text-neutral-400',
                            )}
                          >
                            {turn.role === 'assistant' ? AI_ROLES.xiaobu : '顾客'}
                          </div>
                          <div className="whitespace-pre-wrap break-words">{turn.content}</div>
                        </div>
                      </div>
                    ))}
                    <div className="text-center text-[10px] text-neutral-400 pt-0.5">
                      ———— 以下为人工接待记录 ————
                    </div>
                  </div>
                )}
                {detail.messages?.map(m => (
                  <div
                    key={m.id}
                    className={cn(
                      'flex',
                      m.senderType === 'agent' ? 'justify-end' : 'justify-start',
                    )}
                  >
                    <div
                      className={cn(
                        'max-w-[70%] px-3 py-2 rounded-lg text-sm shadow-sm',
                        m.senderType === 'agent' && 'bg-primary-500 text-white',
                        m.senderType === 'customer' && 'bg-white text-neutral-800 border border-neutral-200',
                        m.senderType === 'system' && 'bg-neutral-100 text-neutral-400 text-xs mx-auto',
                      )}
                    >
                      {m.senderType === 'system' && <div className="text-center">{m.content}</div>}
                      {m.senderType !== 'system' && (
                        <>
                          <div className="whitespace-pre-wrap break-words">{m.content}</div>
                          <div
                            className={cn(
                              'mt-1 flex items-center gap-1.5 text-[10px]',
                              m.senderType === 'agent' ? 'text-white/70' : 'text-neutral-400',
                            )}
                          >
                            <span>{m.senderType === 'agent' ? '客服' : '顾客'}</span>
                            <DateTimeCell value={m.createdAt} />
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* 输入区 */}
              <div className="flex-shrink-0 px-4 py-3 border-t border-neutral-200/80 bg-white">
                {/* 提示层（失败重试 / 2·3 态发不出去 / 结束本段失败 / 额度用尽）— issue #9494 起收进组件 */}
                <KfReplyNotices
                  failedContent={failedContent}
                  onRetry={() => void handleSend(failedContent ?? undefined)}
                  loading={loading}
                  blockedReason={kfBlockedText}
                  returning={returning}
                  onReturnToAi={() => void handleReturnToAi()}
                  returnError={returnError}
                  budgetExhausted={kfBudgetExhausted}
                  budgetLabel={kfBudgetLabel(selectedSession)}
                />
                <div className="flex items-center gap-2">
                  <textarea
                    className="flex-1 h-10 px-3 py-2 text-sm border border-neutral-200 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-primary-200"
                    placeholder={
                      kfBlockedText
                        ? '企微侧正在接待这条会话，本平台暂时发不出消息'
                        : kfBudgetExhausted
                          ? '微信客服 48 小时额度已用完，暂时无法发送'
                          : '输入回复内容，Enter 发送，Shift+Enter 换行'
                    }
                    value={input}
                    onChange={e => setInput(e.target.value)}
                    disabled={inputDisabled}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        handleSend()
                      }
                    }}
                  />
                  <button
                    onClick={() => handleSend()}
                    disabled={!input.trim() || loading || inputDisabled}
                    className="h-10 px-4 rounded-lg bg-primary-500 text-white text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
                  >
                    <Send className="w-4 h-4" />
                    发送
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
