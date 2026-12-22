import { create } from 'zustand'
import { chatApi } from '@/lib/api'
import { useAuthStore } from '@/store/auth'
import type { ChatSession, ChatMessage, ChatToolCall, ChatCard, QuickAction, CardAnswer } from '@/types'
import { toast } from 'sonner'
import { SSEParser, type SSEEvent } from '@/lib/sse-parser'
// 同页填充（issue #5368 包 2）：SSE `page_fill` → **浏览器内存事件** → 当前页面表单。
// 依赖方向单向：快通道不引用本通道（判据 5，见 lib/agent-page-fill.ts 文件头）。
import { emitPageFill } from '@/lib/agent-page-fill'
// 页面上下文（issue #5371 族 4）：只把**路径 + 像 id 的段**作为 `page_context` 递上去，
// 「哪一页能注入 / 按角色怎么裁剪」由服务端登记表判定（未登记 ⇒ 不注入）。前端不做任何判定。
import { pageContextPayload } from '@/lib/page-context'

// 生成唯一 ID
const generateId = () => Math.random().toString(36).substring(2, 15) + Date.now().toString(36)

/** 当前页面路径（SSR / 测试环境无 window ⇒ 空串 ⇒ 不递交，退回普通问答） */
const currentPagePath = () => (typeof window === 'undefined' ? '' : window.location.pathname)

/**
 * 主动新手引导（issue #5989 · P2）：**最近一次「进页」的 route**（前端侧省流用）。
 *
 * 为什么前端也记一份（服务端**另有**权威上限）：服务端上限才是判据的承载体（不靠前端自觉）
 * —— 这里只是**省流 + 补发**：① 同一 route 反复经过（重渲染 / 前后端往返）不重复打接口；
 * ② 没有会话（面板还没开过）时把 route 留在这里，等**有会话后的下一次进页**再递
 * （用户没打开对话区之前无处可推，这正是「对话区推送」的形态，不是缺陷）。
 * 刷新后本变量清空 ⇒ 服务端 `session_states` 仍会挡住第二次推送。
 */
let pendingPageEntry: string | null = null

/** 在途流：AI 回复累计缓冲 + 该流的 abort 控制器（多会话并发，key = 归属 session_id） */
interface ActiveStream {
  aiMsg: ChatMessage
  abortController: AbortController
}

interface ChatState {
  // 状态
  sessions: ChatSession[]
  currentSessionId: string | null
  // 每会话消息存储（快照）：切换会话即时渲染缓存；历史以服务端为准，切换时刷新
  messageStore: Record<string, ChatMessage[]>
  // 每会话在途流（多会话并发）：等待动画/增量/停止互不干扰（issue #2906）
  streams: Record<string, ActiveStream>
  // ── 以下为「当前视图」投影：由 withView() 从 messageStore+streams 推导，
  //    保持既有组件/存量测试的 messages/isStreaming/abortController 契约不变 ──
  messages: ChatMessage[]
  isStreaming: boolean
  abortController: AbortController | null
  isLoadingSessions: boolean
  /**
   * 会话列表**读面失败**（issue #6713）：与「真的没有会话」互斥。
   *
   * 为什么必须是**状态**而不是 toast：`lib/request.ts` 拦截器的 toast ≈4s 后消失，
   * 商家回到屏幕只剩「暂无会话」——一句**事实性断言**，而真相是**读不到**。
   * 这里只记「这次读失败了」，画什么由消费方决定（`SessionList` 给常驻失败面 + 重试出口）。
   */
  sessionsLoadFailed: boolean
  isLoadingMessages: boolean
  /**
   * 会话**消息记录读面失败**（issue #8062）：与「这个会话真的还没有记录」互斥。
   *
   * 为什么必须有它：`selectSession` 的 `catch` 只 `console.error`（`getHistory` 失败时
   * `messageStore` 不落值）⇒ `messages` 仍是 `[]` ⇒ 右侧「会话简报」抽屉把**没读到**
   * 画成「本会话还没有记录」这句事实性断言。同一形态的姐妹条 = `sessionsLoadFailed`（#6713）。
   */
  messagesLoadFailed: boolean
  searchKeyword: string
  quickActions: QuickAction[]
  /** 工具类快捷入口（issue #7351：营销海报等「动作」入口，与六格问句分开渲染） */
  quickTools: QuickAction[]
  isLoadingQuickActions: boolean
  // choice 多选勾选（key = `${sessionId}:${tool}`，跨页保留）
  // 加工项选择场景：点击选项仅本地勾选累积，不触发 agent 回复，
  // 用户点「完成选择」后一次性提交；翻页后新卡片从 store 恢复已选（issue #2896）
  choiceSelections: Record<string, string[]>

  // 方法
  fetchSessions: () => Promise<void>
  createSession: () => Promise<void>
  selectSession: (id: string) => Promise<void>
  sendMessage: (content: string, images?: string[], cardAnswer?: CardAnswer) => Promise<void>
  notifyPageEnter: (pathname?: string) => Promise<void>
  closeSession: (id: string) => Promise<void>
  reopenSession: (id: string) => Promise<void>
  setSearchKeyword: (keyword: string) => void
  stopStreaming: () => void
  clearCurrentSession: () => void
  fetchQuickActions: () => Promise<void>
  toggleChoiceSelection: (sessionId: string, tool: string, label: string) => void
  clearChoiceSelections: (sessionId: string, tool: string) => void

  // 浮窗「问生意管家」入口（issue #8236）：日报卡片等**外部入口**打开浮窗并预置一个问题。
  // 为什么提到 store：浮窗开关原先是 FloatingAssistant 的本地 state，外部打不开它。
  assistantOpen: boolean
  assistantDraft: string | null
  openAssistant: (draft?: string) => void
  closeAssistant: () => void
  consumeAssistantDraft: () => string | null
}

const getToken = () => useAuthStore.getState().accessToken || ''

// 跨模式持久化：浮窗模式和全屏模式共享同一个 session ID
const PERSISTED_SESSION_KEY = 'mibao_current_session_id'

const persistSessionId = (id: string | null) => {
  try {
    if (id) localStorage.setItem(PERSISTED_SESSION_KEY, id)
    else localStorage.removeItem(PERSISTED_SESSION_KEY)
  } catch { /* ignore */ }
}

const restoreSessionId = (): string | null => {
  try { return localStorage.getItem(PERSISTED_SESSION_KEY) } catch { return null }
}

/** 检查是否有未完成的工具调用（阻断切换/新建，避免打断交互流程） */
function hasPendingTools(messages: ChatMessage[]): boolean {
  return messages.some(
    msg => msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.some(tc => tc.status === 'running')
  )
}

/** 某会话的「有效」消息 = messageStore 快照 + 该会话在途流占位（如正在流式） */
function storeMessages(state: ChatState, key: string | null): ChatMessage[] {
  if (!key) return []
  const base = state.messageStore[key] ?? []
  const stream = state.streams[key]
  return stream ? [...base, stream.aiMsg] : base
}

/** 由单一事实源（messageStore + streams + currentSessionId）重算「当前视图」投影 */
function projectView(state: ChatState): Partial<ChatState> {
  const cur = state.currentSessionId
  if (!cur) return { messages: [], isStreaming: false, abortController: null }
  const base = state.messageStore[cur] ?? []
  const stream = state.streams[cur]
  return {
    messages: stream ? [...base, stream.aiMsg] : base,
    isStreaming: !!stream,
    abortController: stream?.abortController ?? null,
  }
}

/** 合并 patch 并重算投影：组件/存量测试仍读 messages/isStreaming，永不与底层脱节 */
function withView(prev: ChatState, patch: Partial<ChatState>): Partial<ChatState> {
  const next = { ...prev, ...patch }
  return { ...patch, ...projectView(next) }
}

/** 按占位 id 找到归属流（对 session 轮换后的 key 变更免疫） */
function findStreamKey(state: ChatState, aiMsgId: string): string | null {
  const keys = Object.keys(state.streams)
  for (let i = 0; i < keys.length; i++) {
    if (state.streams[keys[i]].aiMsg.id === aiMsgId) return keys[i]
  }
  return null
}

/** 更新指定流的占位消息（只写 streams，视图由 withView 重算） */
function patchStream(
  state: ChatState,
  aiMsgId: string,
  update: (msg: ChatMessage) => ChatMessage
): Partial<ChatState> {
  const key = findStreamKey(state, aiMsgId)
  if (key === null) return {}
  const stream = state.streams[key]
  return { streams: { ...state.streams, [key]: { ...stream, aiMsg: update(stream.aiMsg) } } }
}

function omitStream(streams: Record<string, ActiveStream>, key: string): Record<string, ActiveStream> {
  const next = { ...streams }
  delete next[key]
  return next
}

export const useChatStore = create<ChatState>()((set, get) => ({
  sessions: [],
  currentSessionId: null,
  messageStore: {},
  streams: {},
  messages: [],
  isStreaming: false,
  abortController: null,
  isLoadingSessions: false,
  sessionsLoadFailed: false,
  isLoadingMessages: false,
  messagesLoadFailed: false,
  searchKeyword: '',
  assistantOpen: false,
  assistantDraft: null,
  quickActions: [],
  quickTools: [],
  isLoadingQuickActions: false,
  choiceSelections: {},

  setSearchKeyword: (keyword: string) => set({ searchKeyword: keyword }),

  // 浮窗外部入口（issue #8236）：`draft` 非空时，浮窗打开后会自动发送这一句
  openAssistant: (draft?: string) => set({ assistantOpen: true, assistantDraft: draft ?? null }),
  closeAssistant: () => set({ assistantOpen: false }),
  // 取出并清空草稿：取一次即消费（防 React 严格模式/重渲染导致重复发送）
  consumeAssistantDraft: () => {
    const draft = get().assistantDraft
    if (draft) set({ assistantDraft: null })
    return draft
  },

  clearCurrentSession: () => set(state => withView(state, {
    currentSessionId: null,
    messagesLoadFailed: false,
    choiceSelections: {},
  })),

  toggleChoiceSelection: (sessionId: string, tool: string, label: string) => {
    const key = `${sessionId}:${tool}`
    set(state => {
      const current = state.choiceSelections[key] || []
      const next = current.includes(label)
        ? current.filter(l => l !== label)
        : [...current, label]
      return { choiceSelections: { ...state.choiceSelections, [key]: next } }
    })
  },

  clearChoiceSelections: (sessionId: string, tool: string) => {
    const key = `${sessionId}:${tool}`
    set(state => {
      const next = { ...state.choiceSelections }
      delete next[key]
      return { choiceSelections: next }
    })
  },

  fetchQuickActions: async () => {
    set({ isLoadingQuickActions: true })
    try {
      const token = getToken()
      const AI_SERVICE_URL = chatApi.AI_SERVICE_URL
      const res = await fetch(`${AI_SERVICE_URL}/api/chat/quick-actions`, {
        // P0-3 补齐：credentials include — 整页刷新后内存 token 丢失，
        // 需携带 HttpOnly cookie（.migaozn.com）让 ai-agent 恢复真实身份
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
      })
      if (!res.ok) throw new Error('获取快捷操作失败')
      const data = await res.json()
      const actions = data?.data?.actions || []
      // 工具类快捷入口（issue #7351）：与六格问句分开下发/渲染，旧服务端没有该字段 ⇒ 空数组
      const tools = data?.data?.tools || []
      set({ quickActions: actions, quickTools: tools })
    } catch (e) {
      // ai-agent 未启动时静默失败，页面已有空状态提示
    } finally {
      set({ isLoadingQuickActions: false })
    }
  },

  stopStreaming: () => {
    const { currentSessionId, streams } = get()
    if (!currentSessionId) return
    const stream = streams[currentSessionId]
    if (!stream) return
    // 只停当前会话这一条流；其他会话的并发流不受影响（issue #2906）
    stream.abortController.abort()
    const abortedMsg: ChatMessage = { ...stream.aiMsg, isStreaming: false, wasAborted: true }
    set(state => withView(state, {
      streams: omitStream(state.streams, currentSessionId),
      messageStore: {
        ...state.messageStore,
        [currentSessionId]: [...(state.messageStore[currentSessionId] ?? []), abortedMsg],
      },
    }))
  },

  fetchSessions: async () => {
    set({ isLoadingSessions: true })
    try {
      const data = await chatApi.getSessions(getToken())
      const items = data?.data?.items || data?.data?.sessions || data?.sessions || []
      const sessions: ChatSession[] = items.map((s: any) => ({
        session_id: s.id || s.session_id,
        title: s.title || '新对话',
        status: s.status || 'active',
        customer_name: s.customer_name || undefined,
        last_message: s.last_message || undefined,
        message_count: s.message_count || 0,
        created_at: s.created_at || new Date().toISOString(),
        updated_at: s.updated_at || s.created_at || new Date().toISOString(),
      }))
      // 如果当前有选中会话但服务端列表里没有（刚新建的），补到最前面
      const currentId = get().currentSessionId
      let finalSessions = sessions
      if (currentId && !sessions.find(s => s.session_id === currentId)) {
        const currentSession = get().sessions.find(s => s.session_id === currentId)
        if (currentSession) {
          finalSessions = [currentSession, ...sessions]
        }
      }

      set({ sessions: finalSessions, sessionsLoadFailed: false })

      // 如果没有选中会话且无未完成交互，自动选中第一个
      if (!get().currentSessionId && sessions.length > 0 && !hasPendingTools(get().messages)) {
        get().selectSession(sessions[0].session_id)
      }
    } catch (error) {
      // 不弹 toast 刷屏：拦截器已展示后端错误（`lib/api-error`）。
      // 🔴 issue #6664 第 2 条：改前这里 `set({ error: message })` 写进一个**全仓无消费点**的字段
      //（注释写着「在页面上友好提示」，而没有任何组件读它）—— 那是**假承诺**，已整字段删除。
      // 🔴 issue #6713：删掉假承诺不等于不用表达失败 —— 这里补上**有消费点**的常驻读数
      //（消费点 = `components/chat/SessionList.tsx` 的常驻失败面 + 重试出口）。
      // 失败**不清零**（保留上次成功值）：故障 ≠ 空。
      set({ sessionsLoadFailed: true })
      console.error('获取会话列表失败:', error)
    } finally {
      set({ isLoadingSessions: false })
    }
  },

  createSession: async () => {
    // 检查是否有未完成的交互组件（form/choice/confirm 等待用户操作）
    if (hasPendingTools(get().messages)) {
      toast.warning('当前有未完成的交互操作，请先完成后再创建新对话')
      return
    }

    try {
      const data = await chatApi.createSession(getToken())
      const sessionData = data?.data || data
      const newSession: ChatSession = {
        session_id: sessionData.id || sessionData.session_id,
        title: sessionData.title || '新对话',
        status: 'active',
        created_at: sessionData.created_at || new Date().toISOString(),
        updated_at: sessionData.updated_at || new Date().toISOString(),
      }
      // 支持多会话并存，不再自动关闭其他活跃会话
      set(state => withView(state, {
        sessions: [newSession, ...state.sessions],
        currentSessionId: newSession.session_id,
        messagesLoadFailed: false,
        messageStore: { ...state.messageStore, [newSession.session_id]: [] },
      }))
      persistSessionId(newSession.session_id)
    } catch (error) {
      console.error('创建会话失败:', error)
      toast.error('创建会话失败，请稍后重试')
    }
  },

  selectSession: async (id: string) => {
    const { currentSessionId } = get()
    // 同一会话：常态直接返回（不重复拉取）；但**读失败后必须允许重试**
    // （issue #8062：否则简报抽屉的「重试」是死胡同 —— 同一个 id 永远进不来）。
    if (id === currentSessionId && !get().messagesLoadFailed) return

    // 检查是否有未完成的交互组件，避免中断交互流程
    if (hasPendingTools(get().messages)) {
      toast.warning('当前有未完成的交互操作，请先完成后再切换会话')
      return
    }

    const requestId = generateId() // 请求去重标记
    // 先切视图：已缓存会话即时渲染（messageStore 快照 + 该会话在途流占位），再拉最新历史
    set(state => withView(state, { currentSessionId: id, isLoadingMessages: true, messagesLoadFailed: false, choiceSelections: {} }))
    persistSessionId(id)

    try {
      const data = await chatApi.getHistory(id, getToken())
      // 请求返回时确认未切到其他 session
      if (get().currentSessionId !== id) return
      const rawMessages = data?.data?.messages || data?.messages || []
      const messages: ChatMessage[] = rawMessages.map((msg: any) => ({
        id: msg.id || generateId(),
        session_id: id,
        role: msg.role,
        content: msg.content,
        content_type: msg.content_type,
        images: msg.images,
        tool_calls: msg.tool_calls,
        // 历史回放透传交互组件与已答标记（issue #3036 / UI-031）：
        // 已答卡片渲染只读变体而非消失；未答卡片仍可交互
        interactive: msg.interactive,
        interactiveAnswered: msg.interactive_answered,
        created_at: msg.created_at,
      }))
      // 仅当用户没有切换到其他会话时更新（历史为新会话权威，覆盖缓存快照；
      // 在途流在 streams 中独立持有，不受覆盖影响 —— issue #2906）
      if (get().currentSessionId === id) {
        set(state => withView(state, {
          messageStore: { ...state.messageStore, [id]: messages },
        }))
      }
    } catch (error) {
      console.error('获取历史消息失败:', error)
      // 读失败 ≠ 会话没有记录（issue #8062）：把失败读数交出去，由消费方画常驻失败面 + 重试。
      set({ messagesLoadFailed: true })
    } finally {
      set({ isLoadingMessages: false })
    }
  },

  closeSession: async (id: string) => {
    // 关闭的是当前会话时，检查是否有未完成的交互组件
    if (id === get().currentSessionId && hasPendingTools(get().messages)) {
      toast.warning('当前有未完成的交互操作，请先完成后再关闭会话')
      return
    }
    try {
      await chatApi.closeSession(id, getToken())
      // 仅更新状态为 closed，保留会话与历史消息
      set(state => ({
        sessions: state.sessions.map(s =>
          s.session_id === id ? { ...s, status: 'closed' as const } : s
        ),
      }))
      toast.success('会话已结束')
    } catch (error) {
      console.error('结束会话失败:', error)
      toast.error('结束会话失败')
    }
  },

  reopenSession: async (id: string) => {
    try {
      await chatApi.reopenSession(id, getToken())
      set(state => ({
        sessions: state.sessions.map(s =>
          s.session_id === id ? { ...s, status: 'active' as const } : s
        ),
      }))
      toast.success('会话已重新打开')
    } catch (error) {
      console.error('重新打开会话失败:', error)
      toast.error('重新打开会话失败')
    }
  },

  // 校验会话是否仍然活跃（浮窗/全屏模式切换时使用）
  validateSessionStatus: async (id: string): Promise<'active' | 'closed' | 'not_found'> => {
    try {
      // 先检查本地 sessions 列表
      const local = get().sessions.find(s => s.session_id === id)
      if (local) return local.status === 'active' ? 'active' : 'closed'
      // 不在本地列表中，刷新列表再查
      await get().fetchSessions()
      const refreshed = get().sessions.find(s => s.session_id === id)
      if (refreshed) return refreshed.status === 'active' ? 'active' : 'closed'
      return 'not_found'
    } catch {
      return 'not_found'
    }
  },

  sendMessage: async (content: string, images?: string[], cardAnswer?: CardAnswer) => {
    const { currentSessionId, isStreaming, sessions } = get()
    // 只挡当前会话正在回复；其他会话的并发流不受影响（issue #2906）
    // 纯图片消息（无文字）可发送：MessageInput 对纯图发送传 content=' ' 占位
    // （对照 C 端 chatStore：`!hasText && !hasImages` 才早退，issue #3908）
    if (!currentSessionId || isStreaming || (!content.trim() && (!images || images.length === 0))) return

    // 拒绝向已关闭会话发送消息
    const currentSession = sessions.find(s => s.session_id === currentSessionId)
    if (currentSession?.status === 'closed') {
      toast.error('会话已结束，请创建新对话')
      return
    }

    const abortController = new AbortController()

    // 添加用户消息
    const userMsg: ChatMessage = {
      id: generateId(),
      role: 'user',
      content: content.trim(),
      ...(images && images.length > 0 ? { content_type: 'mixed' as const, images } : {}),
      created_at: new Date().toISOString(),
    }

    // 把最后一条交互组件未答复消息标记为 interactiveAnswered（issue #3036）：
    // 用户发出新消息（含点击 choice/confirm/form 按钮产生的消息）后，上一条
    // 交互即视为答复，本地即时锁死卡片 —— 防 FAB 重开/会话切换后「复活」重复提交
    set(state => withView(state, {
      messageStore: {
        ...state.messageStore,
        [currentSessionId]: (state.messageStore[currentSessionId] ?? []).map(msg => {
          // 有 interactive 且未答复且非流式 → 标记已答复（用户本轮已回应）
          if (msg.role === 'assistant' && msg.interactive && !msg.interactiveAnswered && !msg.isStreaming) {
            return { ...msg, interactiveAnswered: true }
          }
          return msg
        }),
      },
    }))

    // 添加空 AI 消息占位（存于本会话 streams，不入 messageStore）
    const aiMsgId = generateId()
    const aiMsg: ChatMessage = {
      id: aiMsgId,
      role: 'assistant',
      content: '',
      isStreaming: true,
      created_at: new Date().toISOString(),
    }

    set(state => withView(state, {
      messageStore: {
        ...state.messageStore,
        [currentSessionId]: [...(state.messageStore[currentSessionId] ?? []), userMsg],
      },
      streams: { ...state.streams, [currentSessionId]: { aiMsg, abortController } },
    }))

    try {
      const token = getToken()
      const AI_SERVICE_URL = chatApi.AI_SERVICE_URL
      // 页面上下文（元数据，**不是**消息内容）：挂在独立字段上 —— message 仍是用户原话
      const pageContext = pageContextPayload(currentPagePath())

      const response = await fetch(`${AI_SERVICE_URL}/api/chat/send`, {
        method: 'POST',
        // P0-3 补齐：credentials include — 整页刷新后内存 token 丢失，
        // 需携带 HttpOnly cookie 让 ai-agent 恢复真实租户身份（否则空 Bearer → 401）
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          session_id: currentSessionId,
          message: content.trim(),
          // 结构化答卡（issue #5949）：B 端交互卡的「本卡取值」——
          // 与 `message` 并存：`card_answer` 走答卡链路，`message` 只是可读回显/降级载体
          ...(cardAnswer ? { card_answer: cardAnswer } : {}),
          ...(pageContext ? { page_context: pageContext } : {}),
          ...(images && images.length > 0 ? { images } : {}),
        }),
        signal: abortController.signal,
      })

      if (!response.ok) {
        // 非 2xx 响应：解析错误信息
        let errorMsg = '请求失败'
        try {
          const errData = await response.json()
          errorMsg = errData?.detail?.error?.message || errData?.detail?.message || errorMsg
        } catch (e) { console.error("chat.ts", e); }
        throw { status: response.status, message: errorMsg, isSessionClosed: response.status === 409 }
      }

      if (!response.body) {
        throw new Error('No response body')
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()

      // 创建 SSE 解析器
      const parser = new SSEParser((event: SSEEvent) => {
        handleSSEEvent(event.event, event.data, aiMsgId, set, get)
      })

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        const text = decoder.decode(value, { stream: true })
        parser.parse(text)
      }
    } catch (error: any) {
      if (error.name === 'AbortError') return
      console.error('发送消息失败:', error)

      // 检查是否是 409 SESSION_CLOSED
      const isSessionClosed = error?.isSessionClosed === true || error?.status === 409

      if (isSessionClosed) {
        // 会话已被后端关闭，提示用户手动创建新对话
        set(state => withView(state, {
          ...patchStream(state, aiMsgId, msg => ({
            ...msg,
            content: '会话已结束，请点击"新建对话"开始新会话。',
            isStreaming: false,
          })),
        }))
        toast.error('会话已结束，请创建新对话')
        return
      }

      set(state => withView(state, {
        ...patchStream(state, aiMsgId, msg => ({
          ...msg,
          content: '抱歉，发送消息时出现错误，请稍后重试。',
          isStreaming: false,
        })),
      }))
    } finally {
      // 流结束：终态消息落库到归属会话，删除该流（多会话互不影响，issue #2906）
      const aborted = abortController.signal.aborted
      const streamKey = findStreamKey(get(), aiMsgId)
      if (streamKey !== null) {
        const stream = get().streams[streamKey]
        const finalMsg: ChatMessage = { ...stream.aiMsg, isStreaming: false, wasAborted: aborted }
        set(state => withView(state, {
          streams: omitStream(state.streams, streamKey),
          messageStore: {
            ...state.messageStore,
            [streamKey]: [...(state.messageStore[streamKey] ?? []), finalMsg],
          },
        }))
      } else {
        // 已被 stopStreaming 提前落库（aborted 消息已在 messageStore）——仅重算投影
        set(state => withView(state, {}))
      }

      // 刷新会话列表以更新标题/最后消息
      get().fetchSessions()
    }
  },

  /**
   * 主动新手引导（issue #5989 · P2）：**首次进入某个已登记页面**时递一轮「进页」事件，
   * 服务端判定后回的主动导航提示渲染进对话区（无用户气泡 —— 不是用户说的话）。
   *
   * 服务端可能回**静默流**（未登记页面 / 无权 / 本会话已推过 / 拿不到可行动信息）——
   * 此时什么都不渲染，**不弹错、不空转**。
   *
   * ⚠️ 这里**不做任何判定**（哪一页能推、推什么、推几次，唯一真值在服务端
   * `backend/ai-agent-service/app/context/menu_navigator.py` + `app/api/chat.py`）。
   */
  notifyPageEnter: async (pathname?: string) => {
    const route = pageContextPayload(pathname ?? currentPagePath())?.route
    if (!route) return
    // 省流（非判据）：同一次浏览器会话里同一 route 只递一次（服务端另有权威上限）
    if (pendingPageEntry === route) return
    const { currentSessionId, isStreaming, sessions } = get()
    // 没有会话 ⇒ 没有对话区可推（首次打开生意管家面板时会建会话）；正在回复 ⇒ 不打断本轮。
    // 🔴 **此时不记 `pendingPageEntry`**：否则这一页的引导会**永久丢掉**（用户下次再进这一页
    // 就被省流挡掉）。不记 ⇒ 会话建好后 / 本轮结束后的下一次进页会重试。
    if (!currentSessionId || isStreaming) return
    const currentSession = sessions.find(s => s.session_id === currentSessionId)
    if (currentSession?.status === 'closed') return
    pendingPageEntry = route

    const abortController = new AbortController()
    const aiMsgId = generateId()
    const aiMsg: ChatMessage = {
      id: aiMsgId,
      role: 'assistant',
      content: '',
      isStreaming: true,
      created_at: new Date().toISOString(),
    }
    set(state => withView(state, {
      streams: { ...state.streams, [currentSessionId]: { aiMsg, abortController } },
    }))

    try {
      const response = await fetch(`${chatApi.AI_SERVICE_URL}/api/chat/send`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${getToken()}`,
        },
        body: JSON.stringify({
          session_id: currentSessionId,
          message: `__PAGE_ENTER__|${JSON.stringify({ route })}`,
        }),
        signal: abortController.signal,
      })
      if (response.ok && response.body) {
        const parser = new SSEParser((event: SSEEvent) => {
          handleSSEEvent(event.event, event.data, aiMsgId, set, get)
        })
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          parser.parse(new TextDecoder().decode(chunk, { stream: true }))
        }
      }
    } catch {
      // 主动引导是**尽力而为**：断网 / 会话竞态都不该打扰用户（服务端拿不到就是不发）
    } finally {
      const streamKey = findStreamKey(get(), aiMsgId)
      if (streamKey !== null) {
        const stream = get().streams[streamKey]
        set(state => withView(state, {
          streams: omitStream(state.streams, streamKey),
          messageStore: {
            ...state.messageStore,
            [streamKey]: stream.aiMsg.content
              ? [...(state.messageStore[streamKey] ?? []), { ...stream.aiMsg, isStreaming: false }]
              : (state.messageStore[streamKey] ?? []),
          },
        }))
      } else {
        set(state => withView(state, {}))
      }
    }
  },
}))

/** 处理 SSE 事件（写归属流的缓冲，视图由 withView 重算） */
function handleSSEEvent(
  eventType: string,
  data: any,
  aiMsgId: string,
  set: (fn: (state: ChatState) => Partial<ChatState>) => void,
  get: () => ChatState
) {
  try {
    // 如果 data 是字符串（非 JSON），尝试解析
    const parsedData = typeof data === 'string' ? JSON.parse(data) : data

    switch (eventType) {
      case 'message_start':
        // 消息开始，不需特殊处理
        break

      case 'text_delta':
      case 'text':
        // 逐字追加内容（写归属流，issue #2906 多会话并发互不串流）
        set(state => withView(state, patchStream(state, aiMsgId, msg => ({
          ...msg,
          content: msg.content + (parsedData.content || parsedData.delta || ''),
        }))))
        break

      case 'loading':
        // 加载状态，不追加到内容
        break

      case 'tool_call':
      case 'tool_start': {
        const toolCall: ChatToolCall = {
          name: parsedData.tool_name || parsedData.tool || parsedData.name || '工具调用',
          input: parsedData.input || parsedData.args,
          status: 'running',
        }
        set(state => withView(state, patchStream(state, aiMsgId, msg => ({
          ...msg,
          tool_calls: [...(msg.tool_calls || []), toolCall],
        }))))
        break
      }

      case 'tool_result': {
        set(state => withView(state, patchStream(state, aiMsgId, msg => {
          const toolName = parsedData.tool_name || parsedData.tool || parsedData.name
          const toolCalls = (msg.tool_calls || []).map(tc =>
            tc.name === toolName && tc.status === 'running'
              ? { ...tc, result: parsedData.result, status: 'completed' as const }
              : tc
          )
          return { ...msg, tool_calls: toolCalls }
        })))
        break
      }

      case 'card': {
        // 卡片事件：将卡片数据附加到 AI 消息
        const card: ChatCard = {
          type: parsedData.type,
          data: parsedData.data || {},
        }
        set(state => withView(state, patchStream(state, aiMsgId, msg => ({
          ...msg,
          cards: [...(msg.cards || []), card],
        }))))
        break
      }

      case 'message_end':
      case 'done':
        set(state => {
          // 后端可能因空闲超时轮换到新 session_id，需同步前端状态
          // 但如果有未完成的交互组件，不执行轮换（防止打断交互流程）
          const newSessionId =
            typeof parsedData?.session_id === 'string' ? parsedData.session_id : null
          const key = findStreamKey(state, aiMsgId)
          // 交互守卫：正在看该会话时以投影（含在途 tool_calls）为准，否则用该会话 store
          const pendingT = key !== null
            ? hasPendingTools(key === state.currentSessionId ? state.messages : storeMessages(state, key))
            : false
          const shouldRotate = !!newSessionId && newSessionId !== key && !pendingT
          const patch = key !== null
            ? patchStream(state, aiMsgId, msg => ({ ...msg, isStreaming: false }))
            : {}
          if (shouldRotate && key !== null) {
            persistSessionId(newSessionId)
            // 流与消息快照随会话迁移到新 id（后端续聊轮换）；仅当用户正看该会话时切换视图
            return withView(state, {
              ...patch,
              streams: {
                ...omitStream(state.streams, key),
                [newSessionId]: state.streams[key],
              },
              messageStore: {
                ...state.messageStore,
                [newSessionId]: [...(state.messageStore[newSessionId] ?? []), ...(state.messageStore[key] ?? [])],
              },
              ...(state.currentSessionId === key ? { currentSessionId: newSessionId } : {}),
            })
          }
          return withView(state, patch)
        })
        break

      case 'error':
        set(state => withView(state, {
          ...patchStream(state, aiMsgId, msg => ({
            ...msg,
            content: `错误: ${parsedData.message || '未知错误'}`,
            isStreaming: false,
          })),
        }))
        break

      case 'message':
        // 兼容 { type: "text", content: "..." } 格式
        if (parsedData.type === 'text' || parsedData.content) {
          set(state => withView(state, patchStream(state, aiMsgId, msg => ({
            ...msg,
            content: msg.content + (parsedData.content || parsedData.delta || ''),
          }))))
        } else if (parsedData.type === 'loading') {
          // loading 状态，不追加到内容
        } else if (parsedData.type === 'error') {
          set(state => withView(state, {
            ...patchStream(state, aiMsgId, msg => ({
              ...msg,
              content: `错误: ${parsedData.message || '未知错误'}`,
              isStreaming: false,
            })),
          }))
        }
        break

      case 'interactive':
        if (parsedData.type && parsedData.component) {
          set(state => withView(state, patchStream(state, aiMsgId, msg => ({
            ...msg,
            interactive: {
              type: parsedData.type,
              component: parsedData.component,
              title: parsedData.title || '',
              options: parsedData.options,
              fields: parsedData.fields,
              formFields: parsedData.formFields,
              submitLabel: parsedData.submitLabel,
              // 完整透传 confirm/form/分页字段：confirmValue 携带上下文
              // （后端依赖其路由后续消息），pageMeta 驱动 ChoiceCard 翻页，
              // multiSelect 驱动多选不锁死（加工项选择，issue #2894）
              confirmLabel: parsedData.confirmLabel,
              confirmValue: parsedData.confirmValue,
              cancelLabel: parsedData.cancelLabel,
              cancelValue: parsedData.cancelValue,
              pageMeta: parsedData.pageMeta,
              multiSelect: parsedData.multiSelect,
              // #3032：多选提交文案后端驱动（色号/规格卡不再硬编码加工项语义）
              multiSelectSubmitPrefix: parsedData.multiSelectSubmitPrefix,
              multiSelectSubmitLabel: parsedData.multiSelectSubmitLabel,
              multiSelectSkipLabel: parsedData.multiSelectSkipLabel,
            },
          }))))
        }
        break

      case 'page_fill':
        // Agent 深通道的同页填充（issue #5368 包 2）：识别结果推给**商家当前页面**的表单。
        // 🔴 只走**浏览器内存事件**（`emitPageFill` → `CustomEvent`）：
        //   不进 URL（access log / Referer）、不进历史、不进 localStorage、不写 console ——
        //   载荷里有订单侧收货信息，落盘即 PII 泄露。
        // ⚠️ 本分支**不改任何 message 状态**（它不是聊天消息的一部分：刷新即消失）。
        emitPageFill(parsedData)
        break

      default:
        // 未知事件类型，尝试作为文本处理
        if (parsedData.content || parsedData.delta) {
          set(state => withView(state, patchStream(state, aiMsgId, msg => ({
            ...msg,
            content: msg.content + (parsedData.content || parsedData.delta || ''),
          }))))
        }
        break;
    }
  } catch (e) {
    // 解析失败，如果是字符串直接追加
    if (typeof data === 'string' && data.trim()) {
      set(state => withView(state, patchStream(state, aiMsgId, msg => ({
        ...msg,
        content: msg.content + data,
      }))))
    }
  }
}

export default useChatStore