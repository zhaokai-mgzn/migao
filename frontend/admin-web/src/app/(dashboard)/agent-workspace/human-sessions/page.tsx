'use client'

/**
 * 在线接待工作台 v2（issue #9567）。
 *
 * 形态：**分诊列表 / 对话 / 顾客与操作** 三栏。
 *   - 左：待接待 · 接待中 · AI 接待 · 已结束 四段，搜索、等待计时、接待人一眼可见；
 *   - 中：顾客身份 + 接待人 + 接案动作（认领/内部备注/交还 AI/结束）+ 对话 + 快捷话术；
 *   - 右：顾客与会话事实（窄屏隐藏；动作都在中栏头部，不因隐藏而丢）。
 *
 * 设计/审计依据：`docs/design/online-reception-workbench-v2.md`。
 *
 * 🔴 不可回退的既有口径（改前请先读对应 issue）：
 *   ① 发送失败必须可见 + 输入不丢 + 可重试（#6664 第 1 条）；
 *   ② 失败态与空态分离（#6664 第 2 条 / #8066）；
 *   ③ 日期走唯一真值源 `common/DateTimeCell`（#6664 第 7 条）；
 *   ④ 48h/5 条额度与窗口倒计时（#9202 / #9375）；
 *   ⑤ 转人工前 AI 上下文 + KF 真实历史（GB/T 47746-2026 / #2776 / #9429）；
 *   ⑥ 企微 2/3 态发不出去 ⇒ 事前拦截 + 结束本段（#9494 / #9457）；
 *   ⑦ AI 会话只读，要接手走「接管转人工」（#9414）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import {
  Bot,
  CheckCheck,
  ChevronDown,
  Clock,
  Headphones,
  MessageSquare,
  PanelRight,
  ImageUp,
  Search,
  Send,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react'
import { agentSessionApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { AI_ROLES } from '@/config/ai-roles'
import { KF_QUICK_REPLIES } from '@/config/kf-quick-replies'
import Button from '@/components/ui/Button'
import { SELECT_CONTROL } from '@/components/ui/Select'
import EmptyState from '@/components/ui/EmptyState'
import DateTimeCell from '@/components/common/DateTimeCell'
import KfReplyNotices from '@/components/kf/KfReplyNotices'
import KfImageMessage from '@/components/kf/KfImageMessage'
import { kfMediaApi } from '@/lib/kf-media-api'
import type { AgentAiTurn, AgentSession, AgentSessionDetail } from '@/lib/api'
import {
  KF_CHANNEL,
  isKfBudgetExhausted,
  kfBlockedReason,
  kfBudgetLabel,
  kfBudgetRemaining,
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
import {
  KF_AI_BADGE,
  KF_POOL_BADGE,
  KF_WECOM_HUMAN_BADGE,
  kfAiSessionApi,
  kfStateBand,
  toAiRows,
} from '@/lib/kf-ai-sessions'
import type { KfAiMessage, KfAiRow } from '@/lib/kf-ai-sessions'
import { kfSeatApi, SEAT_STATUS_LABEL } from '@/lib/kf-seat'
import { usePermission } from '@/lib/permission'
import { kfCustomerApi } from '@/lib/kf-customer-api'
import type { AgentSessionCustomer, KfCustomerCandidate } from '@/lib/kf-customer-api'
import type { AgentSeat, AgentSeatStatus } from '@/lib/kf-seat'
import {
  LANE_LABEL,
  WAIT_WARN_SECONDS,
  avatarText,
  customerLabel,
  defaultLane,
  externalRef,
  formatWait,
  laneCounts,
  laneOf,
  maskPhone,
  matchesQuery,
  ownerLabel,
  secondsSince,
  sortSessions,
} from '@/lib/kf-workbench'
import type { WorkbenchLane } from '@/lib/kf-workbench'
import { markWaitingSeen, publishWaiting } from '@/lib/kf-waiting-badge'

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

const END_REASONS = ['已解决', '顾客放弃', '已转售后', '误转/其他'] as const

/**
 * 左栏（分诊列表）宽度（issue #9793 用户 2026-12-09 要求「支持左右拉伸」）：
 * 拖动中间分隔条 / 聚焦后按 ←→ 调整，双击恢复默认；范围 240–560px，落 localStorage
 * （与「顾客信息抽屉」的展开状态同口径：跟人走，刷新后保持）。
 */
const LEFT_PANEL_WIDTH_KEY = 'kf_left_panel_width'
const LEFT_PANEL_MIN = 240
const LEFT_PANEL_MAX = 560
const LEFT_PANEL_DEFAULT = 320
const LEFT_PANEL_KEYBOARD_STEP = 16

/** 左栏宽度夹到合法范围（拖动 / 键盘 / 存储恢复共用这一份口径） */
function clampLeftPanelWidth(width: number): number {
  return Math.min(LEFT_PANEL_MAX, Math.max(LEFT_PANEL_MIN, Math.round(width)))
}

const LANE_ORDER: WorkbenchLane[] = ['waiting', 'active', 'ai', 'ended']

/** AI 段的三档（issue #9541）：0/1 = AI 接待中、2 = 企微待接入（发不出）、3 = 企微人工（发不出）。 */
const AI_BANDS: { key: 'ai' | 'pool' | 'wecom-human'; label: string; className: string; dot: string }[] = [
  { key: 'ai', label: KF_AI_BADGE, className: 'text-amber-700', dot: 'bg-amber-500' },
  { key: 'pool', label: `${KF_POOL_BADGE}（本平台发不出消息）`, className: 'text-red-700', dot: 'bg-red-500' },
  { key: 'wecom-human', label: KF_WECOM_HUMAN_BADGE, className: 'text-accent-600', dot: 'bg-accent-500' },
]

export default function HumanAgentSessionsPage() {
  // 顾客档案的写入口随权限显隐（issue #5983）：绑定/新建是 `agent:session:manage` 写码。
  const { has: hasPermission } = usePermission()
  const canWriteCustomer = hasPermission('agent:session:manage')
  /** 未结案（waiting + active，服务端 `status=open` 一次取回） */
  const [sessions, setSessions] = useState<AgentSession[]>([])
  /** 已结束（按需加载；默认不占轮询） */
  const [endedSessions, setEndedSessions] = useState<AgentSession[]>([])
  const [endedLoaded, setEndedLoaded] = useState(false)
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
  const [endedError, setEndedError] = useState(false)
  /** 详情读失败（与「未选中会话」互斥） */
  const [detailError, setDetailError] = useState(false)
  /** 发送失败的那条内容（null = 无失败）；可见 + 输入不丢 + 可重试（第 1 条） */
  const [failedContent, setFailedContent] = useState<string | null>(null)
  /** 内部备注模式：只落库给同事看，不进微信出站 */
  const [internalMode, setInternalMode] = useState(false)
  /** 图片上传（issue #9628）：上传中禁用入口；失败原因就地显示，不静默 */
  const [uploadingImage, setUploadingImage] = useState(false)
  const [imageError, setImageError] = useState<string | null>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  /**
   * 「顾客信息」抽屉（issue #9606，用户口径：右侧信息默认隐藏，参考生意管家对话框那种按需展开的布局）。
   * 改前是常驻第三栏 `w-72`：1280–1500 宽下把中栏挤到 ~330px，会话头动作组只能 3+1 换行。
   * 现在默认不占位，点「顾客信息」以浮层展开（不挤压对话区），Esc / ✕ 关闭。
   */
  const [infoOpen, setInfoOpen] = useState(false)
  /**
   * 顾客信息侧栏的**展开状态记忆**（主流客服工作台的通用行为：侧栏状态跟人走，别每次进页面都重开）。
   * 首屏一律先画「收起」——`localStorage` 只在 effect 里读，避免 SSR 水合不一致。
   */
  const infoPrefLoaded = useRef(false)
  /** 建档强引导条被「稍后再说」收起的会话（换会话要重新出现，见 handleSelect） */
  const [customerPromptDismissed, setCustomerPromptDismissed] = useState(false)
  /** 快捷话术面板 */
  const [quickOpen, setQuickOpen] = useState(false)
  /** 分诊段（null = 按数据自动选；用户点过即固定） */
  const [lane, setLane] = useState<WorkbenchLane | null>(null)
  const [query, setQuery] = useState('')
  // 等待计时：30s 一跳。渲染期不许调 Date.now()（react-hooks/purity），初值取挂载时读数。
  const [nowMs, setNowMs] = useState(() => Date.now())
  /** 微信客服指标（issue #9376）。null = 未知（加载中/失败/未启用）—— 不拿 0 冒充 */
  const [kfStats, setKfStats] = useState<KfStats | null>(null)
  const [kfStatsError, setKfStatsError] = useState(false)
  /** AI 接待中的会话（issue #9414）：与人工会话**同页不同段** */
  const [aiRows, setAiRows] = useState<KfAiRow[]>([])
  const [aiError, setAiError] = useState(false)
  const [aiSelectedId, setAiSelectedId] = useState<string | null>(null)
  const [aiMessages, setAiMessages] = useState<KfAiMessage[]>([])
  const [aiDetailError, setAiDetailError] = useState(false)
  const [takingOver, setTakingOver] = useState(false)
  const [takeoverError, setTakeoverError] = useState<string | null>(null)
  /** 「结束本段 / 交还智能客服」（issue #9457/#9494）：与 AI 接管的错误分开，否则会画到另一半屏 */
  const [returning, setReturning] = useState(false)
  const [returnError, setReturnError] = useState<string | null>(null)
  /** 当前坐席（懒开通，issue #9567） */
  const [me, setMe] = useState<AgentSeat | null>(null)
  const [meError, setMeError] = useState(false)
  const [statusSaving, setStatusSaving] = useState(false)
  const [seatError, setSeatError] = useState<string | null>(null)
  /** 认领 */
  const [claiming, setClaiming] = useState(false)
  const [claimError, setClaimError] = useState<string | null>(null)
  /** 结束会话弹层 */
  const [endOpen, setEndOpen] = useState(false)
  const [endReason, setEndReason] = useState<string>(END_REASONS[0])
  const [endNote, setEndNote] = useState('')
  const [ending, setEnding] = useState(false)
  const [endError, setEndError] = useState<string | null>(null)
  /** 顾客档案（issue #9574）：新客户 = 没有客户档案；绑定/新建后 stage=old */
  const [customerView, setCustomerView] = useState<AgentSessionCustomer | null>(null)
  const [customerLoading, setCustomerLoading] = useState(false)
  const [customerError, setCustomerError] = useState(false)
  const [customerModal, setCustomerModal] = useState<'create' | 'link' | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerKeyword, setCustomerKeyword] = useState('')
  const [customerCandidates, setCustomerCandidates] = useState<KfCustomerCandidate[]>([])
  const [customerSubmitting, setCustomerSubmitting] = useState(false)
  const [customerActionError, setCustomerActionError] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const atBottomRef = useRef(true)
  /**
   * 左栏宽度（issue #9793）：默认 320（与改前 `w-80` 等值，首屏不变），拖动 / 键盘 / 双击恢复；
   * 首帧一律先画默认值 —— `localStorage` 只在 effect 里读，避免 SSR 水合不一致。
   */
  const [leftPanelWidth, setLeftPanelWidth] = useState(LEFT_PANEL_DEFAULT)
  const leftPanelPrefLoaded = useRef(false)
  /** 拖动中的清理函数（卸载时也要摘 window 监听 + 恢复 body.user-select） */
  const leftPanelDragCleanup = useRef<(() => void) | null>(null)
  /** 拖动中：盖一层全屏 cursor，避免指针掠过其它元素时闪成普通箭头 */
  const [resizingLeftPanel, setResizingLeftPanel] = useState(false)

  /** 加载指标（失败 ⇒ 回落 null ⇒ 顶部四个数字全部 `—`） */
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

  /** 加载未结案会话（waiting + active，服务端口径） */
  const loadSessions = useCallback(async () => {
    try {
      const res = await agentSessionApi.getSessions({ page: 1, size: 100, status: 'open' })
      if (res.data?.success) {
        const items = res.data.data?.items ?? []
        setSessions(items)
        // 侧栏「客户服务 / 在线接待」红色数字的唯一数据源（issue #9793）：
        // 本页已经每 5 秒拉一次 open 列表 ⇒ 顺手发布 waiting id，侧边栏不必再单独轮询一次
        publishWaiting(items.filter(s => s.status === 'waiting').map(s => s.id))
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

  /** 已结束（按需） */
  const loadEnded = useCallback(async () => {
    try {
      const res = await agentSessionApi.getSessions({ page: 1, size: 50, status: 'ended' })
      if (res.data?.success) {
        setEndedSessions(res.data.data?.items ?? [])
        setEndedLoaded(true)
        setEndedError(false)
      } else {
        setEndedError(true)
      }
    } catch (e) {
      console.error('加载已结束会话失败:', e)
      setEndedError(true)
    }
  }, [])

  /** KF 会话：拉「转人工前」的顾客/智能客服对话（只读；失败可见 + 可重试） */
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

  /** 加载选中会话详情（含消息 + KF 转人工前历史） */
  const loadDetail = useCallback(
    async (id: string) => {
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
    },
    [loadKfHistory],
  )

  /** 顾客档案：新客户/老客户由后端判定（客户档案是否存在） */
  const loadCustomer = useCallback(async (id: string) => {
    setCustomerLoading(true)
    setCustomerError(false)
    try {
      const res = await kfCustomerApi.get(id)
      if (res.data?.success) {
        setCustomerView(res.data.data)
      } else {
        setCustomerError(true)
      }
    } catch (e) {
      console.error('加载顾客档案失败:', e)
      setCustomerError(true)
    } finally {
      setCustomerLoading(false)
    }
  }, [])

  const submitCreateCustomer = useCallback(async () => {
    if (!detail || customerSubmitting) return
    if (!customerName.trim()) {
      setCustomerActionError('请填写客户姓名')
      return
    }
    setCustomerSubmitting(true)
    setCustomerActionError(null)
    try {
      const res = await kfCustomerApi.create(detail.id, {
        name: customerName.trim(),
        phone: customerPhone.trim() || undefined,
      })
      if (!res.data?.success) {
        setCustomerActionError('保存失败，请稍后重试')
        return
      }
      setCustomerModal(null)
      setCustomerName('')
      setCustomerPhone('')
      await loadCustomer(detail.id)
      await loadDetail(detail.id)
      await loadSessions()
    } catch (e) {
      const reason = (e as { response?: { data?: { error?: { message?: string } } } })
        ?.response?.data?.error?.message
      setCustomerActionError(reason || '保存失败，请稍后重试')
    } finally {
      setCustomerSubmitting(false)
    }
  }, [detail, customerSubmitting, customerName, customerPhone, loadCustomer, loadDetail, loadSessions])

  const searchCustomerCandidates = useCallback(async () => {
    if (!detail || !customerKeyword.trim()) return
    setCustomerActionError(null)
    try {
      const res = await kfCustomerApi.candidates(detail.id, customerKeyword.trim())
      if (res.data?.success) {
        setCustomerCandidates(res.data.data ?? [])
        if (!res.data.data?.length) {
          setCustomerActionError('没有找到匹配的客户档案，可改用「新建客户档案」')
        }
      } else {
        setCustomerActionError('搜索失败，请稍后重试')
      }
    } catch {
      setCustomerActionError('搜索失败，请稍后重试')
    }
  }, [detail, customerKeyword])

  const bindCustomer = useCallback(async (customerId: string) => {
    if (!detail || customerSubmitting) return
    setCustomerSubmitting(true)
    setCustomerActionError(null)
    try {
      const res = await kfCustomerApi.bind(detail.id, customerId)
      if (!res.data?.success) {
        setCustomerActionError('关联失败，请稍后重试')
        return
      }
      setCustomerModal(null)
      await loadCustomer(detail.id)
      await loadDetail(detail.id)
      await loadSessions()
    } catch (e) {
      const reason = (e as { response?: { data?: { error?: { message?: string } } } })
        ?.response?.data?.error?.message
      setCustomerActionError(reason || '关联失败，请稍后重试')
    } finally {
      setCustomerSubmitting(false)
    }
  }, [detail, customerSubmitting, loadCustomer, loadDetail, loadSessions])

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

  /** 当前登录人的坐席（首次进入会开通；失败可见但**不叫「重试」**，避免撞既有判据） */
  const loadMe = useCallback(async () => {
    try {
      const res = await kfSeatApi.me()
      if (res.data?.success) {
        setMe(res.data.data ?? null)
        setMeError(false)
      } else {
        setMeError(true)
      }
    } catch (e) {
      console.error('加载坐席身份失败:', e)
      setMeError(true)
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
      await Promise.all([loadSessions(), loadAiSessions(), loadMe()])
    } catch (e) {
      console.error('接管 AI 会话失败:', e)
      // 服务端给的可读原因（如「会话当前段已结束」）优先上屏；拿不到才用兜底文案
      const reason = (e as { response?: { data?: { error?: { message?: string } } } })
        ?.response?.data?.error?.message
      setTakeoverError(reason || '接管失败，请稍后重试')
    } finally {
      setTakingOver(false)
    }
  }, [aiSelectedId, takingOver, loadSessions, loadAiSessions, loadMe])

  /**
   * 切段（issue #9567 截图验收发现）：跨「人工 ↔ AI」必须清掉另一侧的选中态 ——
   * 否则会出现「列表在 AI 段、中间还挂着上一条人工会话」的自相矛盾（选中态没有归属段）。
   */
  const handleLaneChange = useCallback(
    (next: WorkbenchLane) => {
      setLane(next)
      if (next === 'ai') {
        setSelectedId(null)
        setDetail(null)
        setDetailError(false)
        setFailedContent(null)
        setClaimError(null)
        setReturnError(null)
        setInternalMode(false)
        setKfHistory([])
        setKfHistoryError(false)
        kfHistoryFor.current = null
      } else if (aiSelectedId) {
        setAiSelectedId(null)
        setAiMessages([])
        setTakeoverError(null)
        setReturnError(null)
      }
    },
    [aiSelectedId],
  )

  /** 选中人工会话 */
  const handleSelect = useCallback(
    (id: string) => {
      setSelectedId(id)
      setAiSelectedId(null)
      setDetail(null)
      setDetailError(false)
      setFailedContent(null)
      setClaimError(null)
      setReturnError(null)
      setInternalMode(false)
      setCustomerPromptDismissed(false)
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
      // 未分配的会话：第一条回复顺手认领（best-effort，失败不挡发送）
      if (detail && !detail.employeeId && me) {
        try {
          await agentSessionApi.assignSession(selectedId, me.id)
          void loadMe()
        } catch (e) {
          console.warn('首回自动认领失败（不影响发送）:', e)
        }
      }
      try {
        const res = await agentSessionApi.sendMessage(selectedId, text, internalMode)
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
    [input, selectedId, loading, detail, me, internalMode, loadDetail, loadSessions, loadMe],
  )

  /** 认领：把自己登记为接待人（离线/忙碌/超上限由服务端拒绝） */
  const handleClaim = useCallback(async () => {
    if (!selectedId || !me || claiming) return
    setClaiming(true)
    setClaimError(null)
    try {
      const res = await agentSessionApi.assignSession(selectedId, me.id)
      if (!res.data?.success) {
        setClaimError('认领失败，请稍后重试')
        return
      }
      await Promise.all([loadDetail(selectedId), loadSessions(), loadMe()])
    } catch (e) {
      console.error('认领会话失败:', e)
      const reason = (e as { response?: { data?: { error?: { message?: string } } } })
        ?.response?.data?.error?.message
      setClaimError(reason || '认领失败，请稍后重试')
    } finally {
      setClaiming(false)
    }
  }, [selectedId, me, claiming, loadDetail, loadSessions, loadMe])

  /** 结束会话（必须选原因；原因写进系统消息留痕） */
  const handleEnd = useCallback(async () => {
    if (!selectedId || ending) return
    setEnding(true)
    setEndError(null)
    const reason = endNote.trim() ? `${endReason}：${endNote.trim()}` : endReason
    try {
      const res = await agentSessionApi.endSession(selectedId, reason)
      if (!res.data?.success) {
        setEndError('结束失败，请稍后重试')
        return
      }
      setEndOpen(false)
      setEndNote('')
      setSelectedId(null)
      setDetail(null)
      setEndedLoaded(false)
      await Promise.all([loadSessions(), loadEnded(), loadMe()])
    } catch (e) {
      console.error('结束会话失败:', e)
      const reasonText = (e as { response?: { data?: { error?: { message?: string } } } })
        ?.response?.data?.error?.message
      setEndError(reasonText || '结束失败，请稍后重试')
    } finally {
      setEnding(false)
    }
  }, [selectedId, ending, endNote, endReason, loadSessions, loadEnded, loadMe])

  /**
   * 「交还智能客服」（人工详情）：参数是 **KF 会话 id**（`detail.aiSessionId`），不是本地人工会话 id
   * —— 服务端 `KfSessionAdminService::returnToAi` 按 `kf_session_remote.session_id` 找会话（#9457/#9567）。
   */
  const handleReturnToAi = useCallback(async () => {
    const kfSessionId = detail?.aiSessionId
    if (!kfSessionId || returning) return
    setReturning(true)
    try {
      const res = await returnKfSessionToAi(kfSessionId)
      if (res?.ok === false) {
        setReturnError(res.error ?? '交还失败，请稍后重试')
        return
      }
      setReturnError(null)
      setSelectedId(null)
      setDetail(null)
      setLane('ai')
      setEndedLoaded(false)
      await Promise.all([loadSessions(), loadAiSessions(), loadMe()])
    } catch (e) {
      // 服务端已给出可行动原因时用它的（`returnKfSessionToAi` 把 `ok:false` 的 error 带回来了）；
      // 传输层原文不外泄（`server-error-copy` 判据：`src/app` 里不得三元直接端 `e.message`）
      console.warn('交还智能客服失败:', e)
      setReturnError('交还失败，请稍后重试')
    } finally {
      setReturning(false)
    }
  }, [detail, returning, loadSessions, loadAiSessions, loadMe])

  /**
   * AI 段里的「结束本段」：只给企微 2/3 态（本平台发不出消息，issue #9457/#9541）。
   * 参数同样是 **KF 会话 id**（AI 行的 id 就是 `kf_session_remote.session_id`）。
   */
  const handleReturnAiSession = useCallback(async () => {
    if (!aiSelectedId || returning) return
    setReturning(true)
    setReturnError(null)
    try {
      const res = await returnKfSessionToAi(aiSelectedId)
      if (res?.ok === false) {
        setReturnError(res.error ?? '结束本段失败，请稍后重试')
        return
      }
      setAiSelectedId(null)
      setAiMessages([])
      await Promise.all([loadAiSessions(), loadSessions(), loadMe()])
    } catch (e) {
      console.warn('结束本段失败:', e)
      setReturnError('结束本段失败，请稍后重试')
    } finally {
      setReturning(false)
    }
  }, [aiSelectedId, returning, loadAiSessions, loadSessions, loadMe])

  /** 切换本人值班状态（失败回滚，不把"已切换"画出来） */
  const handleSeatStatus = useCallback(
    async (status: AgentSeatStatus) => {
      if (!me || statusSaving) return
      const previous = me
      setMe({ ...me, status })
      setStatusSaving(true)
      setSeatError(null)
      try {
        const res = await kfSeatApi.updateStatus(status)
        if (!res.data?.success) {
          setMe(previous)
          setSeatError('状态切换失败')
          return
        }
        if (res.data.data) setMe(res.data.data)
      } catch (e) {
        console.error('切换值班状态失败:', e)
        setMe(previous)
        setSeatError('状态切换失败')
      } finally {
        setStatusSaving(false)
      }
    },
    [me, statusSaving],
  )

  /** 选图 → 校验 → 上传（后端落盘 + 入 outbox）→ 刷新详情。失败就地说明，不静默 */
  const handlePickImage = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0]
      e.target.value = ''
      if (!file || !selectedId || uploadingImage) return
      setImageError(null)
      if (!/^image\/(png|jpeg|jpg|gif|webp)$/i.test(file.type)) {
        setImageError('只支持 png / jpg / gif / webp 图片')
        return
      }
      if (file.size > 10 * 1024 * 1024) {
        setImageError('图片超过 10MB，微信客服发不出去')
        return
      }
      setUploadingImage(true)
      try {
        await kfMediaApi.sendImage(selectedId, file)
        await loadDetail(selectedId)
        await loadSessions()
      } catch (err) {
        const reason =
          (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
            ?.message || (err as Error)?.message || '图片发送失败，请稍后重试'
        setImageError(reason)
      } finally {
        setUploadingImage(false)
      }
    },
    [selectedId, uploadingImage, loadDetail, loadSessions],
  )

  /**
   * 左栏拉伸（issue #9793）：拖动过程只更新本地宽度（React 状态驱动重渲染），
   * 「宽度变化」effect 负责落 localStorage —— 键盘 / 双击恢复走同一条持久化路径。
   * 监听挂在 `window` 上：指针滑出 6px 的分隔条也照样跟随。
   */
  const handleLeftPanelResizeStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      // ⚠️ 不能 `e.preventDefault()`：取消 pointerdown 会连带吞掉后续 click / dblclick
      //（Chrome 实测）⇒ 「双击恢复默认」永远不触发。拖动时的文本选择交给全屏遮罩 + select-none。
      const startX = e.clientX
      const startWidth = leftPanelWidth
      let moved = false
      // 拖拽期间禁止选中文本（否则一路扫过去把消息时间戳涂蓝）。只改 body 的 user-select，
      // **不**能靠 pointerdown 的 preventDefault（会吞掉双击）。
      const previousUserSelect = document.body.style.userSelect
      document.body.style.userSelect = 'none'
      const onMove = (ev: PointerEvent) => {
        // 全屏遮罩**只在真的移动后**才挂：pointerdown 就挂会盖住双击的第二下（Chrome 实测 420px 不复位）
        if (!moved) {
          moved = true
          setResizingLeftPanel(true)
        }
        setLeftPanelWidth(clampLeftPanelWidth(startWidth + ev.clientX - startX))
      }
      const finish = () => {
        document.body.style.userSelect = previousUserSelect
        if (moved) setResizingLeftPanel(false)
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', finish)
        window.removeEventListener('pointercancel', finish)
        leftPanelDragCleanup.current = null
      }
      leftPanelDragCleanup.current = finish
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', finish)
      window.addEventListener('pointercancel', finish)
    },
    [leftPanelWidth],
  )

  /** 键盘出口（分隔条可聚焦）：←→ 每次 16px，Home 恢复默认（双击的键盘等价物） */
  const handleLeftPanelResizeKey = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setLeftPanelWidth(prev => clampLeftPanelWidth(prev - LEFT_PANEL_KEYBOARD_STEP))
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setLeftPanelWidth(prev => clampLeftPanelWidth(prev + LEFT_PANEL_KEYBOARD_STEP))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setLeftPanelWidth(LEFT_PANEL_DEFAULT)
    }
  }, [])

  // 拖动到一半切走 / 卸载：摘掉 window 监听并恢复 body.user-select（否则光标与选择行为会粘住）
  useEffect(() => () => leftPanelDragCleanup.current?.(), [])

  // 左栏宽度记忆（与顾客信息抽屉同口径：跟人走，刷新后保持）
  useEffect(() => {
    if (!leftPanelPrefLoaded.current) {
      leftPanelPrefLoaded.current = true
      try {
        const stored = Number(window.localStorage.getItem(LEFT_PANEL_WIDTH_KEY))
        if (Number.isFinite(stored) && stored >= LEFT_PANEL_MIN && stored <= LEFT_PANEL_MAX) {
          setLeftPanelWidth(clampLeftPanelWidth(stored))
        }
      } catch {
        /* 隐私模式 / 存储被禁：用默认宽度，不影响接待 */
      }
      return
    }
    try {
      window.localStorage.setItem(LEFT_PANEL_WIDTH_KEY, String(leftPanelWidth))
    } catch {
      /* 存不下就算了 */
    }
  }, [leftPanelWidth])

  // 未结案 + AI：5 秒一轮；页面不可见时不打库（后台标签页不白压）
  useEffect(() => {
    void loadSessions()
    void loadAiSessions()
    void loadMe()
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void loadSessions()
      void loadAiSessions()
      if (lane === 'ended') void loadEnded()
    }, 5000)
    return () => clearInterval(timer)
  }, [loadSessions, loadAiSessions, loadMe, lane, loadEnded])

  // 已结束：切到该段才取（默认不占轮询）
  useEffect(() => {
    if (lane === 'ended' && !endedLoaded) {
      void loadEnded()
    }
  }, [lane, endedLoaded, loadEnded])

  // 正在看的这段对话：2 秒一轮（issue #9443）；同上，不可见时停
  useEffect(() => {
    if (!selectedId && !aiSelectedId) return
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      if (selectedId) loadDetail(selectedId)
      if (aiSelectedId) loadAiMessages(aiSelectedId)
    }, 2000)
    return () => clearInterval(timer)
  }, [selectedId, aiSelectedId, loadDetail, loadAiMessages])

  // 顾客档案：打开某条 KF 会话就拉一次；切段/切 AI 时清掉
  useEffect(() => {
    if (detail?.channel === KF_CHANNEL) {
      void loadCustomer(detail.id)
    } else {
      setCustomerView(null)
      setCustomerError(false)
    }
  }, [detail?.id, detail?.channel, loadCustomer])

  // 指标单独一条腿、30s 刷一次（issue #9376）：聚合读数不跟 5s 轮询走
  useEffect(() => {
    void loadKfStats()
    const timer = setInterval(() => void loadKfStats(), 30000)
    return () => clearInterval(timer)
  }, [loadKfStats])

  // 等待计时（30s 一跳；只影响文案，不触发取数）
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])

  // 侧栏状态记忆：进页面按上次的选择恢复，之后每次切换都落盘
  useEffect(() => {
    if (!infoPrefLoaded.current) {
      infoPrefLoaded.current = true
      try {
        if (window.localStorage.getItem('kf_info_panel_open') === '1') setInfoOpen(true)
      } catch {
        /* 隐私模式 / 存储被禁：按默认收起，不影响接待 */
      }
      return
    }
    try {
      window.localStorage.setItem('kf_info_panel_open', infoOpen ? '1' : '0')
    } catch {
      /* 同上：存不下就算了，不打断接待 */
    }
  }, [infoOpen])

  // 顾客信息抽屉：Esc 关闭（浮层不挡操作，但不能没有键盘出口）
  useEffect(() => {
    if (!infoOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInfoOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [infoOpen])

  // 新消息自动滚动到底部 —— 但**用户往回翻历史时不许抢**（只有原本在底部才跟随）
  useEffect(() => {
    const el = scrollRef.current
    if (el && atBottomRef.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [detail?.messages?.length, aiMessages.length])

  const selectedSession =
    sessions.find(s => s.id === selectedId) ?? endedSessions.find(s => s.id === selectedId) ?? null
  /** 选中的 AI 行（用它的顾客尾号，**不拿 KF 会话 id 冒充顾客标识**） */
  const selectedAiRow = aiRows.find(r => r.id === aiSelectedId) ?? null
  /** 当前 AI 行属于企微哪一档（0/1 = AI；2 = 待接入；3 = 企微人工） */
  const aiBand = kfStateBand(selectedAiRow?.state ?? null)
  // 历史展示源：KF 会话优先用「转人工前」真实对话；非 KF / 取不到时回落到转人工快照（老路径）
  const kfHistoryTurns: AgentAiTurn[] =
    detail?.channel === KF_CHANNEL
      ? kfHistory
          .filter(m => m.role === 'user' || m.role === 'assistant')
          .map(m => ({ role: m.role as 'user' | 'assistant', content: m.content }))
      : []
  const historyTurns = kfHistoryTurns.length > 0 ? kfHistoryTurns : (detail?.aiContext ?? [])
  const kfBudgetExhausted = isKfBudgetExhausted(selectedSession)
  /** 企微侧接管（2/3）⇒ 本平台发不出去（`kf/send_msg` 只允许 0/1），必须**事前**拦 */
  const kfBlockedText = kfBlockedReason(selectedSession)
  const inputDisabled = kfBlockedText !== null || kfBudgetExhausted

  const counts = laneCounts(sessions)
  const currentLane: WorkbenchLane =
    lane ?? defaultLane({ waiting: counts.waiting, active: counts.active, ai: aiRows.length })
  const laneCount: Record<WorkbenchLane, number> = {
    waiting: counts.waiting,
    active: counts.active,
    ai: aiRows.length,
    ended: endedSessions.length,
  }

  /**
   * 用户正在看「待接待」段 ⇒ 这些会话已可见，清掉侧栏红色数字（issue #9793 第③条「点击待接待列表
   * 查看后数字消失」）。**只标记当前还挂着的 waiting id**：之后新来的会话不在已见集合里，
   * 角标会重新点亮。切到别的段（接待中 / AI / 已结束）不算查看，因此不标记。
   */
  useEffect(() => {
    if (currentLane !== 'waiting') return
    markWaitingSeen(sessions.filter(s => s.status === 'waiting').map(s => s.id))
  }, [currentLane, sessions])

  const humanList = sortSessions(
    currentLane === 'ended'
      ? endedSessions
      : sessions.filter(s => laneOf(s.status) === currentLane),
  )
  const filteredHuman = humanList.filter(s => matchesQuery(s, query))
  const filteredAi = aiRows.filter(row => {
    const q = query.trim().toLowerCase()
    return !q || `${row.title} ${row.hint}`.toLowerCase().includes(q)
  })
  const listError = currentLane === 'ended' ? endedError : sessionsError
  const waitingSeconds = detail
    ? secondsSince(detail.status === 'waiting' ? detail.createdAt : detail.startedAt, nowMs)
    : 0

  return (
    /* 高度 = 父卡片（layout 里 `flex-1 flex flex-col`）的剩余空间（issue #9629），**不是**
       `calc(100vh-*px)` 魔法数：改前页面按「头部 + 上内边距 + 底部预留」扣了 180px，而那段底部预留
       是画在卡片**外面**的 ⇒ 扣两次 ⇒ 底部白留约 100px。
       ⚠️ 这里必须用 `flex-1`（不是 `h-full`）：卡片的高度由 flex 分配而来、**不是** definite height
       ⇒ 百分比高在卡片里解不出来（实测 `h-full` 退化成内容高 314px，卡片 616px ⇒ 又留一条空白）。
       内部靠 `flex-1 min-h-0` 分区（列表 / 对话 / 输入区），所以根节点必须是 flex item。 */
    <div data-testid="kf-workbench" className="flex-1 min-h-0 flex flex-col">
      <div className="flex items-center justify-between flex-shrink-0 px-5 h-14 border-b border-neutral-200/80 gap-4">
        <div className="flex items-baseline gap-3 min-w-0">
          <h1 className="text-base font-semibold text-neutral-900 whitespace-nowrap">在线接待</h1>
          <span className="hidden lg:inline text-[11px] text-neutral-400 truncate">
            待接待 → 接待 → 结束；AI 搞不定才转人工
          </span>
        </div>
        <div className="flex items-center gap-4 text-xs text-neutral-500 shrink-0">
          <span
            className="hidden 2xl:flex items-center gap-3"
            title={`近 ${kfStats?.days ?? 7} 天微信客服会话`}
          >
            <span className="text-neutral-400">近 7 天</span>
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
            {kfStatsError && (
              // 按钮文案不叫「重试」——本页已有两个「重试」（列表 / 详情），同名会撞既有判据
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
          <span className="h-3 w-px bg-neutral-200" aria-hidden />
          {me ? (
            <span className="flex items-center gap-1.5">
              <Headphones className="w-3.5 h-3.5 text-neutral-400" />
              <select
                data-testid="kf-seat-status"
                aria-label="我的值班状态"
                value={me.status}
                disabled={statusSaving}
                onChange={e => void handleSeatStatus(e.target.value as AgentSeatStatus)}
                // 共享下拉铬（issue #7397）：业务面 `<select>` 不许自己拼控件铬
                className={SELECT_CONTROL}
              >
                <option value="online">{SEAT_STATUS_LABEL.online}</option>
                <option value="busy">{SEAT_STATUS_LABEL.busy}</option>
                <option value="offline">{SEAT_STATUS_LABEL.offline}</option>
              </select>
              <span data-testid="kf-seat-active" className="tabular-nums text-neutral-500">
                {me.activeCount}/{me.maxConcurrent}
              </span>
              {seatError && (
                <span role="status" className="text-[11px] text-amber-600">
                  {seatError}
                </span>
              )}
            </span>
          ) : meError ? (
            <button
              type="button"
              className="text-[11px] text-amber-600 underline underline-offset-2"
              onClick={() => void loadMe()}
            >
              坐席身份读取失败 · 刷新身份
            </button>
          ) : null}
        </div>
      </div>

      {/* 分诊条：四段 + 搜索 */}
      <div className="flex items-center gap-2 flex-shrink-0 px-4 h-11 border-b border-neutral-200/80">
        <div role="tablist" aria-label="会话分诊" className="flex items-center gap-1">
          {LANE_ORDER.map(key => {
            const active = currentLane === key
            return (
              <button
                key={key}
                role="tab"
                aria-selected={active}
                data-testid={`kf-lane-${key}`}
                onClick={() => handleLaneChange(key)}
                className={cn(
                  'flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs transition-colors',
                  active ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100',
                )}
              >
                {LANE_LABEL[key]}
                {laneCount[key] > 0 && (
                  <span className={cn('tabular-nums', active ? 'text-white/70' : 'text-neutral-400')}>
                    {laneCount[key]}
                  </span>
                )}
              </button>
            )
          })}
        </div>
        <div className="relative ml-auto w-56">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            data-testid="kf-search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="搜索本段：顾客 / 诉求 / 接待人"
            className="h-7 w-full rounded-md border border-neutral-200 pl-7 pr-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary-200"
          />
        </div>
      </div>

      <div className="relative flex-1 flex min-h-0 overflow-hidden">
        {/* 左：分诊列表（宽度可拖动拉伸，issue #9793） */}
        <div
          data-testid="kf-session-list"
          style={{ width: leftPanelWidth }}
          className="flex-shrink-0 overflow-y-auto"
        >
          {listError && (
            // 常驻失败锚点（issue #8062）：机器核「失败态真的画出来了」靠它，而不是靠文案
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
                onClick={() => (currentLane === 'ended' ? void loadEnded() : void loadSessions())}
              >
                重试
              </Button>
            </div>
          )}

          {!listError && currentLane === 'ai' && (
            <>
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
              {filteredAi.length === 0 && (
                <EmptyState
                  icon="inbox"
                  testId="kf-ai-empty"
                  title="暂无 AI 接待中的会话"
                  description="顾客在和智能客服对话、且没有要求人工时，会出现在这里。"
                  className="py-6"
                />
              )}
              <div data-testid="kf-ai-group">
                {AI_BANDS.map(band => {
                  const rows = filteredAi.filter(row => kfStateBand(row.state) === band.key)
                  if (rows.length === 0) {
                    return null
                  }
                  return (
                    <div key={band.key} data-testid={`kf-ai-band-${band.key}`}>
                      {/* 分档说明（issue #9541）：2/3 不是 AI 在接待，顾客还卡着 */}
                      <div
                        className={cn(
                          'px-3 pt-3 pb-1 text-[11px] font-medium flex items-center gap-1.5',
                          band.className,
                        )}
                      >
                        <span className={cn('h-1.5 w-1.5 rounded-full', band.dot)} aria-hidden />
                        {band.label} · {rows.length}
                      </div>
                      {rows.map(row => (
                        <button
                          key={row.id}
                          onClick={() => handleSelectAi(row.id)}
                          data-testid={`kf-ai-item-${row.id}`}
                          className={cn(
                            'w-full text-left px-3 py-2.5 border-b border-neutral-100 border-l-2 hover:bg-amber-50/60 transition-colors',
                            band.key === 'ai' ? 'border-l-amber-400' : 'border-l-red-300',
                            aiSelectedId === row.id && 'bg-amber-50',
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium text-neutral-800 truncate">
                              {row.title}
                            </span>
                            <span
                              className={cn(
                                'text-[11px] px-1.5 py-0.5 rounded shrink-0',
                                band.key === 'ai'
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-red-50 text-red-700',
                              )}
                            >
                              {row.badge}
                            </span>
                          </div>
                          <div className="mt-1 text-xs text-neutral-500 truncate">{row.hint}</div>
                          <div className="mt-0.5 text-[11px] text-neutral-400">
                            <DateTimeCell
                              value={row.at}
                              inline
                              className="text-[11px] text-neutral-400"
                            />
                          </div>
                        </button>
                      ))}
                    </div>
                  )
                })}
              </div>
            </>
          )}

          {!listError && currentLane !== 'ai' && filteredHuman.length === 0 && (
            <EmptyState
              icon="inbox"
              testId="human-sessions-empty"
              title={
                currentLane === 'waiting'
                  ? '暂无转人工会话'
                  : query.trim()
                    ? '没有匹配的会话'
                    : currentLane === 'active'
                      ? '暂无接待中的会话'
                      : '暂无已结束会话'
              }
              description={
                currentLane === 'waiting'
                  ? '顾客在智能客服对话里点「转人工」后，会话会出现在这里。'
                  : query.trim()
                    ? '换个关键词，或清空搜索看看当前分诊。'
                    : currentLane === 'active'
                      ? '认领会话后，它会出现在这里。'
                      : '结束的会话会移到这里，方便回看与复盘。'
              }
              className="py-6"
            />
          )}

          {!listError &&
            currentLane !== 'ai' &&
            filteredHuman.map(s => {
              const active = selectedId === s.id
              const waitingFor = secondsSince(s.createdAt, nowMs)
              const overdue = s.status === 'waiting' && waitingFor > WAIT_WARN_SECONDS
              return (
                <button
                  key={s.id}
                  data-testid={`kf-session-${s.id}`}
                  onClick={() => handleSelect(s.id)}
                  className={cn(
                    'w-full text-left px-3 py-2.5 border-b border-neutral-100 transition-colors',
                    active ? 'bg-primary-50' : 'hover:bg-neutral-50',
                  )}
                >
                  <div className="flex items-start gap-2">
                    <span
                      className={cn(
                        'mt-0.5 w-7 h-7 flex-shrink-0 rounded-full flex items-center justify-center text-[11px] font-medium',
                        s.status === 'waiting'
                          ? 'bg-amber-100 text-amber-700'
                          : s.status === 'active'
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-neutral-100 text-neutral-500',
                      )}
                      aria-hidden
                    >
                      {avatarText(s)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          data-testid={`kf-identity-${s.id}`}
                          className="text-sm font-medium text-neutral-800 truncate"
                        >
                          {customerLabel(s)}
                        </span>
                        <span
                          className={cn(
                            'text-[11px] px-1.5 py-0.5 rounded shrink-0',
                            s.status === 'waiting' && 'bg-amber-50 text-amber-600',
                            s.status === 'active' && 'bg-emerald-50 text-emerald-600',
                            (s.status === 'ended' || s.status === 'transferred') &&
                              'bg-neutral-100 text-neutral-400',
                          )}
                        >
                          {statusLabel(s.status)}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-neutral-500 truncate">
                        {s.reason || '客户请求转人工'}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-neutral-400 min-w-0">
                        <span
                          data-testid={`kf-owner-${s.id}`}
                          className={cn('shrink-0', s.employeeName ? 'text-neutral-500' : 'text-amber-600')}
                        >
                          {ownerLabel(s.employeeName)}
                        </span>
                        {s.channel === KF_CHANNEL && (
                          <span
                            data-testid={`kf-customer-stage-${s.id}`}
                            className="px-1 py-0.5 rounded bg-neutral-100 text-neutral-500 shrink-0"
                          >
                            {s.customerId ? '老客户' : '新客户'}
                          </span>
                        )}
                        {s.channel === KF_CHANNEL && (
                          <span className="flex items-center gap-1 shrink-0" data-testid={`kf-badge-${s.id}`}>
                            <span className="px-1 py-0.5 rounded bg-emerald-50 text-emerald-700">
                              微信客服
                            </span>
                            <span className="text-neutral-500" data-testid={`kf-send-status-${s.id}`}>
                              {kfSendStatusLabel(s.sendStatus, s.sendFailType)}
                            </span>
                            <span className="text-neutral-500" data-testid={`kf-budget-${s.id}`}>
                              额度 {kfBudgetLabel(s)}
                            </span>
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            'whitespace-nowrap text-[11px]',
                            overdue ? 'text-red-600 font-medium' : 'text-neutral-400',
                          )}
                        >
                          {s.status === 'waiting' && `已等 ${formatWait(waitingFor)}`}
                          {s.status === 'active' &&
                            `接待 ${formatWait(secondsSince(s.startedAt ?? s.createdAt, nowMs))}`}
                          {(s.status === 'ended' || s.status === 'transferred') &&
                            `结束于 ${formatWait(secondsSince(s.endedAt ?? s.createdAt, nowMs))}前`}
                        </span>
                        <DateTimeCell
                          value={s.endedAt ?? s.createdAt}
                          inline
                          className="text-[11px] text-neutral-400"
                        />
                      </div>
                    </div>
                  </div>
                </button>
              )
            })}
        </div>

        {/* 左右拉伸分隔条（issue #9793）：拖动 / 键盘 ←→ / 双击恢复默认。
            6px 可见条 + 两侧各 4px 的命中区（`before:` 伪元素），比 1px 边框好点中。 */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整会话列表宽度（左右拖动，双击恢复默认）"
          aria-valuemin={LEFT_PANEL_MIN}
          aria-valuemax={LEFT_PANEL_MAX}
          aria-valuenow={leftPanelWidth}
          tabIndex={0}
          data-testid="kf-left-resizer"
          title="左右拖动调整会话列表宽度，双击恢复默认"
          onPointerDown={handleLeftPanelResizeStart}
          onKeyDown={handleLeftPanelResizeKey}
          onDoubleClick={() => setLeftPanelWidth(LEFT_PANEL_DEFAULT)}
          className={cn(
            'group relative w-1.5 flex-shrink-0 cursor-col-resize border-r border-neutral-200/80',
            'before:absolute before:inset-y-0 before:-inset-x-1 before:content-[""]',
            'hover:bg-primary-200/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-300',
            resizingLeftPanel && 'bg-primary-300',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full transition-colors',
              resizingLeftPanel ? 'bg-primary-500' : 'bg-transparent group-hover:bg-primary-400',
            )}
          />
        </div>

        {/* 中：对话区 */}
        {/* 🔴 issue #9793：`min-h-0` 不能省 —— 消息一多，`flex-1 + overflow-y-auto` 的默认
            `min-height:auto` 会让消息区按内容撑高，把底部输入框顶出视口（用户报的「会话框没有固定高度」）。 */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {aiSelectedId ? (
            <>
              <div className="flex items-center justify-between flex-shrink-0 px-5 h-14 border-b border-neutral-200/80 gap-3">
                <div className="flex items-center gap-2 text-sm font-medium text-neutral-800 min-w-0">
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 text-[11px] shrink-0',
                      aiBand === 'ai' ? 'bg-amber-50 text-amber-700' : 'bg-red-50 text-red-700',
                    )}
                  >
                    {selectedAiRow?.badge ?? KF_AI_BADGE}
                  </span>
                  <span className="truncate">{selectedAiRow?.title ?? '顾客'}</span>
                  <span className="text-[11px] text-neutral-400 font-normal">
                    {aiBand === 'ai' ? '只读；要接手点右侧' : '本平台发不出消息；需结束本段'}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid="kf-info-toggle"
                    aria-expanded={infoOpen}
                    aria-controls="kf-info-panel"
                    onClick={() => setInfoOpen(v => !v)}
                    title="顾客与本次会话信息"
                  >
                    <PanelRight className="w-3.5 h-3.5" />
                    顾客信息
                  </Button>
                  {aiBand === 'ai' ? (
                    <Button
                      size="sm"
                      data-testid="kf-ai-takeover"
                      disabled={takingOver}
                      onClick={() => void handleTakeover()}
                    >
                      {takingOver ? '接管中…' : '接管转人工'}
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="kf-ai-return-ai"
                      disabled={returning}
                      onClick={() => void handleReturnAiSession()}
                    >
                      {returning ? '结束中…' : '结束本段'}
                    </Button>
                  )}
                </div>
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
              {returnError && aiBand !== 'ai' && (
                <div
                  role="alert"
                  data-testid="kf-ai-return-failed"
                  className="flex-shrink-0 px-5 py-1.5 text-[11px] text-red-600 bg-red-50 border-b border-red-100"
                >
                  {returnError}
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
                <div
                  data-testid="kf-ai-message-scroll"
                  className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3 bg-neutral-50/50"
                >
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
                {aiBand === 'ai'
                  ? '坐席只读：需要接手时点「接管转人工」，接管后会话移到「接待中」并归属到你名下。'
                  : '这条会话在企微那边（待接入 / 企微人工），本平台发不出消息；「结束本段」后顾客下一条消息会回到智能客服接待。'}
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
            <div className="flex-1 flex flex-col items-center justify-center text-sm text-neutral-400 gap-2">
              <MessageSquare className="w-5 h-5" />
              <span>选择左侧会话开始接待</span>
              <span className="text-[11px] text-neutral-300">
                待接待 → 认领 → 回复 → 结束；也可以直接接管 AI 会话
              </span>
            </div>
          ) : (
            <>
              {/* 会话头：身份 + 接待人 + 接案动作 */}
              <div className="flex-shrink-0 px-5 pt-2.5 pb-2 border-b border-neutral-200/80">
                {/* issue #9602：动作组**可换行**（`min-w-[13rem]` 保底身份区宽），
                    改前 1411 宽下 4 个按钮把身份区挤成 0 ⇒ 顾客名整块消失、元信息逐字折行 */}
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                  <div className="min-w-[13rem] flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-semibold text-neutral-900 truncate">
                        {customerLabel(detail)}
                      </span>
                      {detail.channel === KF_CHANNEL && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[11px] shrink-0">
                          微信客服
                        </span>
                      )}
                      <span className="text-[11px] text-neutral-400 shrink-0">
                        {statusLabel(detail.status)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-neutral-500">
                      <span className="whitespace-nowrap" data-testid="kf-detail-owner">
                        接待人：
                        <span className={detail.employeeName ? 'text-neutral-700' : 'text-amber-600'}>
                          {ownerLabel(detail.employeeName)}
                        </span>
                      </span>
                      {detail.status === 'waiting' && (
                        <span
                          className={cn(
                            'whitespace-nowrap',
                            waitingSeconds > WAIT_WARN_SECONDS && 'text-red-600',
                          )}
                        >
                          已等 {formatWait(waitingSeconds)}
                        </span>
                      )}
                      {detail.status === 'active' && (
                        <span className="whitespace-nowrap">
                          已接待 {formatWait(waitingSeconds)}
                        </span>
                      )}
                      {externalRef(detail.externalUserid) && (
                        <span className="whitespace-nowrap">
                          顾客标识 · {externalRef(detail.externalUserid)}
                        </span>
                      )}
                      {detail.customerPhone && (
                        <span className="whitespace-nowrap">{maskPhone(detail.customerPhone)}</span>
                      )}
                    </div>
                  </div>
                  <div
                    data-testid="kf-detail-actions"
                    className="ml-auto flex flex-wrap items-center justify-end gap-1.5"
                  >
                    {!detail.employeeId && me && detail.status === 'waiting' && (
                      <Button
                        size="sm"
                        data-testid="kf-claim"
                        disabled={claiming}
                        onClick={() => void handleClaim()}
                      >
                        {claiming ? '认领中…' : '认领'}
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="kf-internal-toggle"
                      aria-pressed={internalMode}
                      onClick={() => setInternalMode(v => !v)}
                      title="内部备注：只给同事看，顾客收不到"
                    >
                      内部备注
                    </Button>
                    {detail.channel === KF_CHANNEL && detail.aiSessionId && (
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid="kf-return-ai"
                        disabled={returning}
                        onClick={() => void handleReturnToAi()}
                        title="结束人工接待，把会话交回智能客服"
                      >
                        {returning ? '交还中…' : '交还智能客服'}
                      </Button>
                    )}
                    {(detail.status === 'waiting' || detail.status === 'active') && (
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid="kf-end"
                        onClick={() => {
                          setEndError(null)
                          setEndOpen(true)
                        }}
                      >
                        结束会话
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="kf-info-toggle"
                      aria-expanded={infoOpen}
                      aria-controls="kf-info-panel"
                      onClick={() => setInfoOpen(v => !v)}
                      title="顾客与本次会话信息"
                    >
                      <PanelRight className="w-3.5 h-3.5" />
                      顾客信息
                    </Button>
                  </div>
                </div>
                {claimError && (
                  <div role="alert" data-testid="kf-claim-failed" className="mt-1.5 text-[11px] text-red-600">
                    {claimError}
                  </div>
                )}
                {/* 非 2/3 态的交还错误在这里说；2/3 态由输入区的提示层统一说（不重复两遍） */}
                {returnError && !kfBlockedText && (
                  <div
                    role="alert"
                    data-testid="kf-return-ai-failed"
                    className="mt-1.5 text-[11px] text-red-600"
                  >
                    {returnError}
                  </div>
                )}
              </div>

              {/* 建档强引导（issue #9606，用户口径：需要给客户建档案时要给强引导的按钮/提示）：
                  右栏默认收起以后，「新建 / 关联客户档案」沉在抽屉里就没人点了 ⇒ 新顾客在对话区
                  顶部给一条**可操作**的引导（两个按钮 + 稍后再说），建完自动消失（stage 变 old）。
                  只对微信客服 + 有写权限 + 确实没有档案时出现；读失败不伪装成「没有档案」。 */}
              {detail.channel === KF_CHANNEL
                && canWriteCustomer
                && !customerLoading
                && !customerError
                && customerView?.stage === 'new'
                && !customerPromptDismissed
                // 侧栏开着时不再重复引导：建档动作就在侧栏里（提示 → 打开 → 操作，不叠两层 CTA）
                && !infoOpen && (
                  <div
                    data-testid="kf-customer-prompt"
                    className="flex-shrink-0 border-b border-primary-100 bg-primary-50/70 px-5 py-2"
                  >
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <UserPlus className="h-4 w-4 shrink-0 text-primary-600" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-neutral-800">
                          这位顾客还没有客户档案
                        </div>
                        <div className="mt-0.5 text-[11px] text-neutral-500">
                          建档后可直接带出历史订单与售后，下次来会认成老客户；不建档也能正常接待。
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          size="sm"
                          data-testid="kf-customer-prompt-create"
                          onClick={() => {
                            setCustomerModal('create')
                            setCustomerActionError(null)
                          }}
                        >
                          新建客户档案
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          data-testid="kf-customer-prompt-link"
                          onClick={() => {
                            setCustomerModal('link')
                            setCustomerKeyword('')
                            setCustomerCandidates([])
                            setCustomerActionError(null)
                          }}
                        >
                          关联已有客户
                        </Button>
                        <button
                          type="button"
                          data-testid="kf-customer-prompt-dismiss"
                          aria-label="稍后再说"
                          title="稍后再说"
                          onClick={() => setCustomerPromptDismissed(true)}
                          className="rounded p-1 text-neutral-400 transition-colors hover:bg-white hover:text-neutral-600"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}

              {/* 微信客服 48h 窗口（issue #9375）：坐席要**现在**看到还剩几条、窗口何时关 */}
              {detail.channel === KF_CHANNEL && (
                <div
                  data-testid="kf-detail-budget"
                  className="flex-shrink-0 px-5 py-1.5 text-[11px] text-neutral-500 bg-neutral-50 border-b border-neutral-200/60"
                >
                  本会话剩余可发 {kfBudgetRemaining(detail)} 条 ·{' '}
                  {kfWindowCountdown(detail.budgetWindowExpiresAt, nowMs)}
                  {/* 最近一条没投递出去时把企微错码摆到同一行（issue #9422） */}
                  {detail.sendStatus === 'failed' && (
                    <span className="ml-2 text-red-600" data-testid="kf-detail-send-failed">
                      · {kfSendStatusLabel(detail.sendStatus, detail.sendFailType)}
                    </span>
                  )}
                </div>
              )}

              {/* 消息区 */}
              <div
                ref={scrollRef}
                data-testid="kf-message-scroll"
                onScroll={e => {
                  const el = e.currentTarget
                  atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
                }}
                className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3 bg-neutral-50/50"
              >
                {/* 历史读失败：可见 + 可重试（不把故障画成「转人工前没聊过」，issue #9429/#6713） */}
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
                    className={cn('flex', m.senderType === 'agent' ? 'justify-end' : 'justify-start')}
                  >
                    <div
                      className={cn(
                        'max-w-[70%] px-3 py-2 rounded-lg text-sm shadow-sm',
                        m.senderType === 'agent' && !m.isInternal && 'bg-primary-500 text-white',
                        m.senderType === 'customer' &&
                          'bg-white text-neutral-800 border border-neutral-200',
                        m.senderType === 'system' &&
                          'bg-neutral-100 text-neutral-400 text-xs mx-auto',
                        m.isInternal && 'bg-amber-50 text-amber-900 border border-amber-200',
                      )}
                    >
                      {m.senderType === 'system' && <div className="text-center">{m.content}</div>}
                      {m.senderType !== 'system' && (
                        <>
                          {m.contentType === 'image' ? (
                            <KfImageMessage mediaKey={m.content} />
                          ) : (
                            <div className="whitespace-pre-wrap break-words">{m.content}</div>
                          )}
                          <div
                            data-testid={`kf-message-meta-${m.id}`}
                            className={cn(
                              'mt-1 flex items-center gap-1.5 whitespace-nowrap text-[10px]',
                              m.senderType === 'agent' && !m.isInternal
                                ? 'text-white/70'
                                : 'text-neutral-400',
                            )}
                          >
                            <span>
                              {m.isInternal
                                ? '内部备注 · 顾客不可见'
                                : m.senderType === 'agent'
                                  ? '客服'
                                  : '顾客'}
                            </span>
                            <DateTimeCell
                              value={m.createdAt}
                              inline
                              className={cn(
                                'text-[10px]',
                                m.senderType === 'agent' && !m.isInternal
                                  ? 'text-white/70'
                                  : 'text-neutral-400',
                              )}
                            />
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* 输入区（已结束 ⇒ 只读，不留一个点了会报错的输入框） */}
              {detail.status === 'ended' || detail.status === 'transferred' ? (
                <div
                  data-testid="kf-session-closed"
                  className="flex-shrink-0 px-5 py-3 border-t border-neutral-200/80 bg-neutral-50 text-xs text-neutral-500 flex items-center gap-2"
                >
                  <CheckCheck className="w-4 h-4 text-neutral-400" />
                  会话已结束
                  {detail.endedAt ? (
                    <>
                      {' · '}
                      <DateTimeCell
                        value={detail.endedAt}
                        inline
                        className="text-xs text-neutral-500"
                      />
                    </>
                  ) : null}
                  ；顾客再发消息会重新进入待接待。
                </div>
              ) : (
                <div className="flex-shrink-0 px-4 py-3 border-t border-neutral-200/80 bg-white">
                  {/* 提示层（失败重试 / 2·3 态发不出去 / 交还失败 / 额度用尽）— issue #9494 起收进组件 */}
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
                  {internalMode && (
                    <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-700">
                      内部备注模式：只给同事看，不会发给顾客，也不占 48h 额度。
                    </div>
                  )}
                  {imageError && (
                    <div
                      role="alert"
                      data-testid="kf-image-error"
                      className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
                    >
                      {imageError}
                    </div>
                  )}
                  <div className="flex items-end gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 mb-1">
                        <button
                          type="button"
                          data-testid="kf-quick-reply"
                          aria-expanded={quickOpen}
                          onClick={() => setQuickOpen(v => !v)}
                          className="flex shrink-0 items-center gap-1 h-6 px-2 rounded border border-neutral-200 text-[11px] whitespace-nowrap text-neutral-600 hover:bg-neutral-50"
                        >
                          <Sparkles className="w-3 h-3 text-neutral-400" />
                          快捷话术
                          <ChevronDown
                            className={cn('w-3 h-3 transition-transform', quickOpen && 'rotate-180')}
                          />
                        </button>
                        <button
                          type="button"
                          data-testid="kf-image-pick"
                          disabled={inputDisabled || uploadingImage}
                          onClick={() => imageInputRef.current?.click()}
                          aria-label="上传图片"
                          title="发送图片"
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-neutral-200 text-neutral-500 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ImageUp className="h-3.5 w-3.5" aria-hidden />
                        </button>
                        <input
                          ref={imageInputRef}
                          data-testid="kf-image-input"
                          type="file"
                          accept="image/png,image/jpeg,image/gif,image/webp"
                          className="hidden"
                          onChange={(e) => void handlePickImage(e)}
                        />
                        <span className="truncate text-[11px] text-neutral-400">
                          {uploadingImage ? '图片发送中…' : 'Enter 发送 · Shift+Enter 换行'}
                        </span>
                      </div>
                      {quickOpen && (
                        <div
                          data-testid="kf-quick-replies"
                          className="mb-2 max-h-56 overflow-y-auto rounded-lg border border-neutral-200 bg-white shadow-sm divide-y divide-neutral-100"
                        >
                          {KF_QUICK_REPLIES.map((q, index) => (
                            <button
                              key={`${q.group}-${q.title}`}
                              type="button"
                              data-testid={`kf-quick-reply-${index}`}
                              onClick={() => {
                                setInput(prev => (prev.trim() ? `${prev}\n${q.content}` : q.content))
                                setQuickOpen(false)
                              }}
                              className="w-full text-left px-3 py-2 hover:bg-neutral-50"
                            >
                              <div className="flex items-center gap-2">
                                <span className="text-[10px] px-1 py-0.5 rounded bg-neutral-100 text-neutral-500">
                                  {q.group}
                                </span>
                                <span className="text-xs font-medium text-neutral-800">{q.title}</span>
                              </div>
                              <div className="mt-0.5 text-[11px] text-neutral-500 line-clamp-1">
                                {q.content}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                      <textarea
                        className="w-full h-20 px-3 py-2 text-sm border border-neutral-200 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-primary-200"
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
                    </div>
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
              )}
            </>
          )}
        </div>

        {/* 顾客与会话事实：**默认隐藏的浮层抽屉**（issue #9606；用户口径 = 参考生意管家对话框，
            按需展开、不常驻占位）。改前是 `hidden xl:flex w-72` 常驻第三栏，1280–1500 宽把中栏挤坏。 */}
        {(detail || aiSelectedId) && infoOpen && (
          <div className="flex w-80 shrink-0 flex-col py-2 pl-0 pr-2">
          <aside
            id="kf-info-panel"
            data-testid="kf-right-panel"
            role="complementary"
            aria-label="顾客信息"
            className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-neutral-200/80 bg-white shadow-card"
          >
            <div className="flex items-start justify-between gap-2 border-b border-neutral-100 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-xs text-neutral-500">
                  {detail ? avatarText(detail) : selectedAiRow?.ref?.slice(0, 2).toUpperCase() ?? 'AI'}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-neutral-800">
                    {detail ? customerLabel(detail) : selectedAiRow?.title ?? '顾客'}
                  </div>
                  <div className="truncate text-[11px] text-neutral-400">
                    {detail?.channel === KF_CHANNEL ? '微信客服 · 外部联系人' : '平台内顾客'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                data-testid="kf-info-close"
                aria-label="关闭顾客信息"
                onClick={() => setInfoOpen(false)}
                className="rounded-md p-1 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
            <div className="px-4 py-3 border-b border-neutral-100">
              <div className="space-y-1.5 text-[11px] text-neutral-500">
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-400">顾客标识</span>
                  <span className="text-neutral-700">
                    {externalRef(detail?.externalUserid) ?? selectedAiRow?.ref ?? '—'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-400">手机号</span>
                  <span className="text-neutral-700">{maskPhone(detail?.customerPhone) ?? '未留'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-400">来源</span>
                  <span className="text-neutral-700">
                    {detail ? (detail.channel === KF_CHANNEL ? '微信客服' : '平台会话') : '微信客服'}
                  </span>
                </div>
              </div>

              {detail?.channel === KF_CHANNEL && (
                <div className="mt-3 pt-3 border-t border-neutral-100">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-neutral-400">客户档案</span>
                    {customerLoading ? (
                      <span className="text-[11px] text-neutral-400">读取中…</span>
                    ) : customerView?.stage === 'old' ? (
                      <span
                        data-testid="kf-customer-stage"
                        className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700"
                      >
                        老客户
                      </span>
                    ) : customerView?.stage === 'new' ? (
                      <span
                        data-testid="kf-customer-stage"
                        className="text-[11px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700"
                      >
                        新客户
                      </span>
                    ) : (
                      <span className="text-[11px] text-neutral-400">—</span>
                    )}
                  </div>

                  {customerError && (
                    <button
                      type="button"
                      data-testid="kf-customer-retry"
                      onClick={() => detail && void loadCustomer(detail.id)}
                      className="mt-2 text-[11px] text-primary-600 hover:underline"
                    >
                      读取失败，重试
                    </button>
                  )}

                  {!customerLoading && !customerError && customerView?.stage === 'new' && (
                    <div className="mt-2">
                      <p className="text-[11px] text-neutral-500">
                        还没有客户档案。新建或关联后即为老客户。
                      </p>
                      <div className="mt-2 flex gap-2">
                        {canWriteCustomer && (
                        <button
                          type="button"
                          data-testid="kf-customer-create-open"
                          onClick={() => {
                            setCustomerModal('create')
                            setCustomerActionError(null)
                          }}
                          className="h-7 px-2 rounded-md border border-primary-200 bg-primary-50 text-[11px] text-primary-700"
                        >
                          新建客户档案
                        </button>
                        )}
                        {canWriteCustomer && (
                        <button
                          type="button"
                          data-testid="kf-customer-link-open"
                          onClick={() => {
                            setCustomerModal('link')
                            setCustomerKeyword('')
                            setCustomerCandidates([])
                            setCustomerActionError(null)
                          }}
                          className="h-7 px-2 rounded-md border border-neutral-200 text-[11px] text-neutral-600 hover:bg-neutral-50"
                        >
                          关联已有客户
                        </button>
                        )}
                      </div>
                    </div>
                  )}

                  {!customerLoading && !customerError && customerView?.stage === 'old' && (
                    <div className="mt-2 space-y-1.5 text-[11px]">
                      <div className="flex justify-between gap-2">
                        <span className="text-neutral-400">负责人</span>
                        <span className="text-neutral-700">{customerView.ownerName || '未指派'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-neutral-400">累计订单</span>
                        <span className="text-neutral-700">{customerView.totalOrders ?? 0} 单</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-neutral-400">最近下单</span>
                        <DateTimeCell value={customerView.lastOrderAt} inline />
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-neutral-400">售后</span>
                        <span className="text-neutral-700">{customerView.afterSalesCount ?? 0} 单</span>
                      </div>
                      {customerView.recentOrders[0] && (
                        <div className="pt-1 text-neutral-500">
                          最近订单 {customerView.recentOrders[0].orderNo} · {customerView.recentOrders[0].orderStatus}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-4 py-3 border-b border-neutral-100">
              <div className="text-[11px] font-medium text-neutral-400">本次会话</div>
              <div className="mt-2 space-y-1.5 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-400">转入时间</span>
                  {detail?.createdAt ? (
                    <DateTimeCell
                      value={detail.createdAt}
                      inline
                      className="text-[11px] text-neutral-700"
                    />
                  ) : (
                    <span className="text-neutral-700">—</span>
                  )}
                </div>
                {detail?.reason && (
                  <div data-testid="kf-handoff-reason">
                    <div className="text-neutral-400">转人工原因</div>
                    <div className="mt-0.5 break-words leading-relaxed text-neutral-700">
                      {detail.reason}
                    </div>
                  </div>
                )}
              </div>
              {detail && !detail.employeeId && detail.status === 'waiting' && (
                <div className="mt-2 rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-700 leading-relaxed">
                  还没有人认领。认领后这位顾客的接待记录会归到你名下。
                </div>
              )}
            </div>

            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-neutral-400">下一步</div>
              <ul className="mt-2 space-y-1.5 text-[11px] text-neutral-500 leading-relaxed">
                <li className="flex items-start gap-1.5">
                  <Clock className="w-3 h-3 mt-0.5 text-neutral-300 shrink-0" />
                  先回复顾客，再结束会话；结束要选原因，方便复盘。
                </li>
                <li className="flex items-start gap-1.5">
                  <Sparkles className="w-3 h-3 mt-0.5 text-neutral-300 shrink-0" />
                  常用问题直接用「快捷话术」，比手打快。
                </li>
                <li className="flex items-start gap-1.5">
                  <Bot className="w-3 h-3 mt-0.5 text-neutral-300 shrink-0" />
                  AI 能接的问题点「交还智能客服」，人工只处理 AI 搞不定的。
                </li>
              </ul>
            </div>
            </div>
          </aside>
          </div>
        )}
      </div>

      {/* 结束会话弹层：原因必选（默认已解决），备注可选 */}
      {endOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30"
          role="dialog"
          aria-modal="true"
          aria-label="结束会话"
        >
          <div className="w-[440px] rounded-xl bg-white p-5 shadow-xl">
            <h3 className="text-sm font-semibold text-neutral-900">结束会话</h3>
            <p className="mt-1 text-xs text-neutral-500">
              结束后会话进入「已结束」；顾客再发消息会重新进入待接待。
            </p>
            <div className="mt-3 flex flex-wrap gap-2" data-testid="kf-end-reasons">
              {END_REASONS.map(reason => (
                <button
                  key={reason}
                  type="button"
                  aria-pressed={endReason === reason}
                  onClick={() => setEndReason(reason)}
                  className={cn(
                    'h-7 px-2.5 rounded-md border text-xs',
                    endReason === reason
                      ? 'border-primary-300 bg-primary-50 text-primary-700'
                      : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50',
                  )}
                >
                  {reason}
                </button>
              ))}
            </div>
            <textarea
              data-testid="kf-end-note"
              value={endNote}
              onChange={e => setEndNote(e.target.value)}
              placeholder="补充说明（可选）"
              className="mt-3 w-full h-16 px-3 py-2 text-sm border border-neutral-200 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-primary-200"
            />
            {endError && (
              <div role="alert" data-testid="kf-end-failed" className="mt-2 text-xs text-red-600">
                {endError}
              </div>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                data-testid="kf-end-cancel"
                onClick={() => setEndOpen(false)}
              >
                取消
              </Button>
              <Button
                size="sm"
                data-testid="kf-end-submit"
                disabled={ending}
                onClick={() => void handleEnd()}
              >
                {ending ? '结束中…' : '确认结束'}
              </Button>
            </div>
          </div>
        </div>
      )}
      {customerModal && detail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-[440px] rounded-xl bg-white p-5 shadow-xl" data-testid="kf-customer-modal">
            <h3 className="text-sm font-semibold text-neutral-900">
              {customerModal === 'create' ? '新建客户档案' : '关联已有客户'}
            </h3>
            {customerModal === 'create' ? (
              <div className="mt-3 space-y-2">
                <input
                  data-testid="kf-customer-name"
                  value={customerName}
                  onChange={e => setCustomerName(e.target.value)}
                  placeholder="客户姓名（必填）"
                  className="w-full h-9 px-3 text-sm border border-neutral-200 rounded-lg"
                />
                <input
                  data-testid="kf-customer-phone"
                  value={customerPhone}
                  onChange={e => setCustomerPhone(e.target.value)}
                  placeholder="手机号（可选；企微不提供，可由顾客留资）"
                  className="w-full h-9 px-3 text-sm border border-neutral-200 rounded-lg"
                />
              </div>
            ) : (
              <div className="mt-3">
                <div className="flex gap-2">
                  <input
                    data-testid="kf-customer-search"
                    value={customerKeyword}
                    onChange={e => setCustomerKeyword(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') void searchCustomerCandidates()
                    }}
                    placeholder="手机号 / 姓名"
                    className="flex-1 h-9 px-3 text-sm border border-neutral-200 rounded-lg"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    data-testid="kf-customer-search-submit"
                    onClick={() => void searchCustomerCandidates()}
                  >
                    搜索
                  </Button>
                </div>
                <div className="mt-2 max-h-56 overflow-y-auto">
                  {customerCandidates.map(c => (
                    <button
                      key={c.customerId}
                      type="button"
                      data-testid={`kf-customer-candidate-${c.customerId}`}
                      onClick={() => void bindCustomer(c.customerId)}
                      className="w-full text-left px-2 py-2 rounded-md hover:bg-neutral-50"
                    >
                      <div className="text-sm text-neutral-800">{c.name || '未命名客户'}</div>
                      <div className="text-[11px] text-neutral-400">
                        {maskPhone(c.phone) ?? '未留手机号'} · {c.totalOrders ?? 0} 单
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {customerActionError && (
              <div role="alert" data-testid="kf-customer-action-error" className="mt-2 text-xs text-red-600">
                {customerActionError}
              </div>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                data-testid="kf-customer-modal-cancel"
                onClick={() => setCustomerModal(null)}
              >
                取消
              </Button>
              {customerModal === 'create' && (
                <Button
                  size="sm"
                  data-testid="kf-customer-create-submit"
                  disabled={customerSubmitting}
                  onClick={() => void submitCreateCustomer()}
                >
                  {customerSubmitting ? '保存中…' : '保存并绑定'}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 拖动左栏时分隔条只有 6px：盖一层全屏命中面 + `cursor-col-resize`，指针掠过任何元素都不闪 */}
      {resizingLeftPanel && (
        <div
          data-testid="kf-left-resizing-overlay"
          aria-hidden
          className="fixed inset-0 z-[60] cursor-col-resize select-none"
        />
      )}
    </div>
  )
}