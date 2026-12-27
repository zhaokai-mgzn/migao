import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, ScrollView, Input, Button, Image } from '@tarojs/components'
import Taro, { useRouter } from '@tarojs/taro'
import {
  getAgentSessionDetailResult,
  getKfAiMessages,
  type KfAiMessageItem,
  assignAgentSession,
  sendAgentReply,
  endAgentSession,
  returnKfSessionToAi,
  getSessionCustomerResult,
  listSessionCustomerCandidates,
  bindSessionCustomer,
  createSessionCustomer,
  type AgentSessionCustomerView,
  type KfCustomerCandidate,
  fetchKfImageDataUrl,
  type AgentSessionDetail,
  type AgentSessionMessage,
} from '../../../services/agentSessionService'
// 商家面身份护栏（issue #6567）：纯工人设备打开本页 ⇒ 送回工人工作台
import { useMerchantSurfaceGuard } from '../../../utils/roleGuard'
// 时间口径单一真值（issue #6666 判据 8）
import { formatMessageTime } from '../../../utils/datetime'
// 微信客服可发/额度/顾客标识口径（issue #9759，与 PC 工作台同源）
import {
  customerDisplayName,
  isKfBudgetExhausted,
  isKfImageMessage,
  kfBlockedReason,
  kfBudgetLabel,
} from '../../../utils/kfSessionStatus'
import { KF_QUICK_REPLIES } from '../../../utils/kfQuickReplies'
import './index.scss'

/**
 * 图片消息气泡（issue #9759）
 *
 * 顾客图片在人工会话里是 `contentType=image` + `content=in/<企微 media_id>`（issue #9628 镜像）。
 * 改前直接渲染 `content` ⇒ 坐席在手机上看到一串内部 id。这里按登录态取二进制转 data URL；
 * 取不到就说「［图片］」，**任何情况下都不把媒体 key 展示给人**。
 */
function KfImageMessage({ content }: { content: string }) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    setSrc(null)
    setFailed(false)
    fetchKfImageDataUrl(content).then((url) => {
      if (!alive) return
      if (url) setSrc(url)
      else setFailed(true)
    })
    return () => {
      alive = false
    }
  }, [content])

  return (
    <View className='msg__image-wrap'>
      {src ? (
        <Image
          className='msg__image'
          src={src}
          mode='widthFix'
          data-testid='kf-image'
        />
      ) : (
        <Text className='msg__image-fallback' data-testid='kf-image-fallback'>
          {failed ? '［图片］（加载失败）' : '［图片］'}
        </Text>
      )}
    </View>
  )
}

/**
 * 移动坐席会话详情（黄金策商家端，issue #2977；微信客服联通 issue #9759）
 *
 * 流程：待接管会话 → 「接管」绑定给自己（先 `/me` 拿坐席，再 assign）→ 查看消息 → 输入回复 → 结束会话。
 * 轮询 10s 拉取新消息（wx.request 轮询，简单可靠，P0够用）。
 *
 * 发不出去的三档（企微 2/3/4 态、48h 额度）**事前**说明并禁用输入：
 * 让坐席点了发送再看到「发送失败」，等于把平台限制伪装成产品 bug（与 PC `kfBlockedReason` 同口径）。
 */
export default function SessionDetailPage() {
  useMerchantSurfaceGuard()
  const router = useRouter()
  const sessionId = router.params.id || ''
  /** AI 档只读模式（issue #9760）：`kfId` 存在 ⇒ 不拉人工会话，只渲染只读对话。 */
  const kfId = router.params.kfId || ''
  const kfBand = router.params.band || 'ai'

  const [detail, setDetail] = useState<AgentSessionDetail | null>(null)
  /** 会话详情三态（issue #10605 M11）：失败 / 不存在不得渲染成「匿名客户 / 暂无消息」 */
  const [detailState, setDetailState] = useState<'loading' | 'ok' | 'not_found' | 'error'>('loading')
  const [replyText, setReplyText] = useState('')
  const [sending, setSending] = useState(false)
  const [operating, setOperating] = useState(false)
  /** 操作失败的可读原因（横幅，不自动消失：坐席常常低头再抬头） */
  const [actionError, setActionError] = useState<string | null>(null)
  /** 顾客档案（issue #9760）：stage=old 显示「老客户 · 姓名」；new 可关联 / 新建。 */
  const [customerView, setCustomerView] = useState<AgentSessionCustomerView | null>(null)
  /** 顾客档案状态（M11）：读取失败不得显示「新客户（未建档案）」 */
  const [customerState, setCustomerState] = useState<'loading' | 'ok' | 'error'>('loading')
  const [customerMode, setCustomerMode] = useState<'none' | 'bind' | 'create'>('none')
  const [customerKeyword, setCustomerKeyword] = useState('')
  const [customerCandidates, setCustomerCandidates] = useState<KfCustomerCandidate[]>([])
  const [customerNewName, setCustomerNewName] = useState('')
  const [customerNewPhone, setCustomerNewPhone] = useState('')
  const [customerBusy, setCustomerBusy] = useState(false)
  const scrollRef = useRef<any>(null)

  const loadDetail = useCallback(async (silent = false) => {
    if (!sessionId) return
    if (!silent) setDetailState('loading')
    const result = await getAgentSessionDetailResult(sessionId)
    if (result.status === 'ok') {
      setDetail(result.data)
      setDetailState('ok')
      return
    }
    setDetail(null)
    setDetailState(result.status === 'not_found' ? 'not_found' : 'error')
  }, [sessionId])

  const loadCustomer = useCallback(async (silent = false) => {
    if (!sessionId) return
    if (!silent) setCustomerState('loading')
    const result = await getSessionCustomerResult(sessionId)
    if (result.status === 'ok') {
      setCustomerView(result.data)
      setCustomerState('ok')
      return
    }
    setCustomerView(null)
    setCustomerState('error')
  }, [sessionId])

  const load = useCallback(async () => {
    if (!sessionId) return
    await Promise.all([loadDetail(true), loadCustomer(true)])
  }, [sessionId, loadDetail, loadCustomer])

  useEffect(() => {
    load()
    // 10s 轮询新消息（会话详情页存活期间）
    const timer = setInterval(load, 10000)
    return () => clearInterval(timer)
  }, [load])

  // 新消息滚动到底部
  useEffect(() => {
    if (detail?.messages?.length) {
      setTimeout(() => scrollRef.current?.scrollIntoView?.({ block: 'end' }), 100)
    }
  }, [detail?.messages?.length])

  /** 搜索可关联的已有顾客（必须有输入）。 */
  const handleSearchCustomer = useCallback(async () => {
    const kw = customerKeyword.trim()
    if (!kw || customerBusy || !sessionId) return
    setCustomerBusy(true)
    try {
      setCustomerCandidates(await listSessionCustomerCandidates(sessionId, kw))
    } finally {
      setCustomerBusy(false)
    }
  }, [customerKeyword, customerBusy, sessionId])

  /** 关联已有顾客（写）→ 成功后回读（列表标题随之变化 = 老客户 · 姓名）。 */
  const handleBindCustomer = useCallback(async (c: KfCustomerCandidate) => {
    const cid = c.customerId || c.id || ''
    if (!cid || customerBusy || !sessionId) return
    setCustomerBusy(true)
    const r = await bindSessionCustomer(sessionId, cid)
    setCustomerBusy(false)
    if (r.ok) {
      Taro.showToast({ title: '已关联顾客', icon: 'success' })
      setCustomerMode('none')
      setCustomerCandidates([])
      await load()
    } else {
      setActionError(r.message || '关联顾客失败，请重试')
    }
  }, [customerBusy, sessionId, load])

  /** 新建顾客档案并绑定（写）。 */
  const handleCreateCustomer = useCallback(async () => {
    const name = customerNewName.trim()
    if (!name || customerBusy || !sessionId) return
    setCustomerBusy(true)
    const r = await createSessionCustomer(sessionId, {
      name,
      ...(customerNewPhone.trim() ? { phone: customerNewPhone.trim() } : {}),
    })
    setCustomerBusy(false)
    if (r.ok) {
      Taro.showToast({ title: '已新建顾客档案', icon: 'success' })
      setCustomerMode('none')
      setCustomerNewName('')
      setCustomerNewPhone('')
      await load()
    } else {
      setActionError(r.message || '新建顾客档案失败，请重试')
    }
  }, [customerNewName, customerNewPhone, customerBusy, sessionId, load])

  // 接管会话：先取坐席身份（懒开通），再带 employeeId 分配给自己
  const handleAssign = useCallback(async () => {
    if (operating || !sessionId) return
    setOperating(true)
    setActionError(null)
    const result = await assignAgentSession(sessionId)
    setOperating(false)
    if (result.ok) {
      Taro.showToast({ title: '已接管', icon: 'success' })
      await load()
    } else {
      setActionError(result.message || '接管失败，可能已被其他客服接管')
    }
  }, [operating, sessionId, load])

  // 发送回复
  const handleSend = useCallback(async () => {
    const content = replyText.trim()
    if (!content || sending || !sessionId) return
    setSending(true)
    setActionError(null)
    const result = await sendAgentReply(sessionId, content)
    setSending(false)
    if (result.ok) {
      setReplyText('')
      await load()
    } else {
      setActionError(result.message || '发送失败，请重试')
    }
  }, [replyText, sending, sessionId, load])

  /** 交还智能客服（issue #9760）：参数是 KF 会话 id（`aiSessionId`），与 PC 同一端点、同一语义。 */
  const handleReturnToAi = useCallback(() => {
    const kfSessionId = detail?.aiSessionId
    if (operating || !kfSessionId) return
    Taro.showModal({
      title: '交还智能客服',
      content: '确认结束当前人工接待并交还给智能客服？',
      success: async (res) => {
        if (!res.confirm) return
        setOperating(true)
        setActionError(null)
        const result = await returnKfSessionToAi(kfSessionId)
        setOperating(false)
        if (result.ok) {
          Taro.showToast({ title: '已交还智能客服', icon: 'success' })
          setTimeout(() => Taro.navigateBack(), 800)
        } else {
          setActionError(result.message || '交还失败，请稍后重试')
        }
      },
    })
  }, [operating, detail?.aiSessionId])

  // 结束会话
  const handleEnd = useCallback(() => {
    if (operating || !sessionId) return
    Taro.showModal({
      title: '结束会话',
      content: '确认结束该会话？结束后将无法继续回复。',
      success: async (res) => {
        if (!res.confirm) return
        setOperating(true)
        setActionError(null)
        const result = await endAgentSession(sessionId)
        setOperating(false)
        if (result.ok) {
          Taro.showToast({ title: '已结束', icon: 'success' })
          setTimeout(() => Taro.navigateBack(), 800)
        } else {
          setActionError(result.message || '操作失败，请重试')
        }
      },
    })
  }, [operating, sessionId])

  const isAssigned = !!detail?.employeeId
  const status = detail?.status || ''
  const operable = !!detail && status !== 'ended'
  const blockedReason = operable ? kfBlockedReason(detail) : null
  const budgetExhausted = operable ? isKfBudgetExhausted(detail) : false
  /** 发不出去（企微 2/3/4 态）或 48h 额度用尽 ⇒ 不渲染输入区 */
  const inputDisabled = blockedReason !== null || budgetExhausted
  const canReply = operable && isAssigned && !inputDisabled
  const statusLabel = detail
    ? (detail.status === 'waiting' ? '待接管' : detail.status === 'active' ? '进行中' : detail.status === 'ended' ? '已结束' : '已转接')
    : ''

  // 渲染消息
  const renderMessage = (msg: AgentSessionMessage, idx: number) => {
    const isCustomer = msg.senderType === 'customer'
    const isSystem = msg.senderType === 'system'
    if (isSystem) {
      return (
        <View key={`${msg.id}-${idx}`} className='msg--system'>
          <Text className='msg--system__text'>{msg.content}</Text>
        </View>
      )
    }
    return (
      <View key={`${msg.id}-${idx}`} className={`msg ${isCustomer ? 'msg--customer' : 'msg--agent'}`}>
        <View className='msg__bubble'>
          {isKfImageMessage(msg) ? (
            <KfImageMessage content={msg.content} />
          ) : (
            <Text className='msg__text'>{msg.content}</Text>
          )}
          <Text className='msg__time'>{formatMessageTime(msg.createdAt)}</Text>
        </View>
      </View>
    )
  }

  if (kfId) {
    return <KfAiReadOnly sessionId={kfId} band={kfBand} />
  }

  return (
    <View className='detail-page'>
      {/* 会话头 */}
      <View className='detail-header'>
        <View className='detail-header__info'>
          <Text className='detail-header__name' data-testid='session-detail-name'>
            {detailState === 'loading'
              ? '加载会话中…'
              : detailState === 'not_found'
                ? '会话不存在'
                : detailState === 'error'
                  ? '会话详情读取失败'
                  : customerView?.stage === 'old' && customerView.name
                    ? customerView.name
                    : detail ? customerDisplayName(detail) : '会话详情'}
          </Text>
          {/* 🔴 模板串必须用**反引号**（issue #6666 判据 2）：写在单引号里 ⇒ 类名是字面量，
              `index.scss` 的 waiting/active/ended 三套配色**一次都不会生效**（且页面上看不出来）。 */}
          <Text className={`detail-header__status detail-header__status--${detail?.status}`}>
            {detailState === 'ok' ? statusLabel : ''}
          </Text>
          {detail?.reason && <Text className='detail-header__reason'>{detail.reason}</Text>}
        </View>

        {/* 未接管 → 接管按钮；已接管 → 结束按钮 */}
        {detail && !isAssigned && operable && (
          <Button className='detail-header__op' size='mini' type='primary' loading={operating} onClick={handleAssign}>
            接管
          </Button>
        )}
        {isAssigned && operable && (
          <Button className='detail-header__op detail-header__op--end' size='mini' loading={operating} onClick={handleEnd}>
            结束
          </Button>
        )}
        {operable && detail?.aiSessionId && (
          <Button
            className='detail-header__op'
            size='mini'
            data-testid='seat-return-to-ai'
            loading={operating}
            onClick={handleReturnToAi}
          >
            交还 AI
          </Button>
        )}
      </View>

      {/* 事前说明层（issue #9759）：企微 2/3/4 态 / 48h 额度 —— 不是失败后的解释 */}
      {blockedReason && (
        <View className='detail-notice detail-notice--blocked' data-testid='kf-blocked'>
          <Text className='detail-notice__text'>{blockedReason}</Text>
        </View>
      )}
      {!blockedReason && budgetExhausted && (
        <View className='detail-notice detail-notice--budget' data-testid='kf-budget-exhausted'>
          <Text className='detail-notice__text'>
            本段 48 小时内回复额度已用尽（{kfBudgetLabel(detail)}）；顾客再发消息后会重新计时。
          </Text>
        </View>
      )}
      {actionError && (
        <View className='detail-notice detail-notice--error' data-testid='seat-action-error'>
          <Text className='detail-notice__text'>{actionError}</Text>
        </View>
      )}

      {/* 顾客档案（issue #9760）：新客户 = 无档案；绑定后标题变「老客户 · 姓名」；
          读取失败不得说成「新客户」（issue #10605 M11）。 */}
      {detail && detailState === 'ok' && (
        <View className='detail-customer' data-testid='customer-bar'>
          <View className='detail-customer__row'>
            <Text className='detail-customer__label'>顾客档案</Text>
            <Text className='detail-customer__value' data-testid='customer-stage'>
              {customerState === 'loading'
                ? '读取中…'
                : customerState === 'error'
                  ? '读取失败'
                  : customerView?.stage === 'old'
                    ? `老客户 · ${customerView.name || '（未命名）'}`
                    : '新客户（未建档案）'}
            </Text>
            {customerState === 'error' ? (
              <View className='detail-customer__actions'>
                <Button
                  size='mini'
                  className='detail-customer__retry'
                  data-testid='customer-retry'
                  onClick={() => void loadCustomer(false)}
                >
                  重试
                </Button>
              </View>
            ) : customerState === 'ok' && customerView?.stage !== 'old' ? (
              <View className='detail-customer__actions'>
                <Button
                  size='mini'
                  data-testid='customer-open-bind'
                  onClick={() => { setCustomerMode('bind'); setCustomerCandidates([]) }}
                >
                  关联顾客
                </Button>
                <Button
                  size='mini'
                  data-testid='customer-open-create'
                  onClick={() => setCustomerMode('create')}
                >
                  新建顾客
                </Button>
              </View>
            ) : null}
          </View>

          {customerMode === 'bind' && (
            <View className='detail-customer__panel'>
              <Input
                className='detail-input__field'
                data-testid='customer-keyword'
                value={customerKeyword}
                onInput={e => setCustomerKeyword(e.detail.value)}
                placeholder='输入手机号或姓名搜索'
                confirmType='search'
                onConfirm={handleSearchCustomer}
              />
              <Button size='mini' loading={customerBusy} onClick={handleSearchCustomer}>搜索</Button>
              {customerCandidates.map((c, idx) => (
                <Button
                  key={(c.customerId || c.id || '') + idx}
                  size='mini'
                  data-testid={`customer-candidate-${idx}`}
                  onClick={() => handleBindCustomer(c)}
                >
                  {c.name || '未命名'} {c.phone || ''}
                </Button>
              ))}
              {customerCandidates.length === 0 && (
                <Text className='detail-customer__hint'>输入手机号或姓名后搜索，选一位关联</Text>
              )}
            </View>
          )}

          {customerMode === 'create' && (
            <View className='detail-customer__panel'>
              <Input
                className='detail-input__field'
                data-testid='customer-new-name'
                value={customerNewName}
                onInput={e => setCustomerNewName(e.detail.value)}
                placeholder='顾客姓名'
              />
              <Input
                className='detail-input__field'
                data-testid='customer-new-phone'
                value={customerNewPhone}
                onInput={e => setCustomerNewPhone(e.detail.value)}
                placeholder='手机号（可选）'
              />
              <Button size='mini' loading={customerBusy} disabled={!customerNewName.trim() ? true : undefined} onClick={handleCreateCustomer}>
                保存
              </Button>
            </View>
          )}
        </View>
      )}

      {/* 消息列表 */}
      <ScrollView scrollY className='detail-messages'>
        {detailState === 'loading' ? (
          <View className='detail-loading' data-testid='session-detail-loading'>
            <Text className='detail-loading__text'>加载会话中...</Text>
          </View>
        ) : detailState === 'not_found' ? (
          <View className='detail-loading' data-testid='session-detail-not-found'>
            <Text className='detail-loading__text'>没有找到这个会话（可能已结束或被删除）</Text>
          </View>
        ) : detailState === 'error' ? (
          <View className='detail-loading' data-testid='session-detail-error'>
            <Text className='detail-loading__text'>会话详情加载失败</Text>
            <Button
              className='detail-loading__retry'
              size='mini'
              data-testid='session-detail-retry'
              onClick={() => void loadDetail(false)}
            >
              重试
            </Button>
          </View>
        ) : !detail || detail.messages.length === 0 ? (
          <View className='detail-loading'><Text className='detail-loading__text'>暂无消息</Text></View>
        ) : (
          detail.messages.map(renderMessage)
        )}
      </ScrollView>

      {/* 快捷回复（issue #9760）：与 PC 同一套行业话术；点一下填进输入框（不直接发，可再改） */}
      {canReply && (
        <ScrollView scrollX className='detail-quick'>
          {KF_QUICK_REPLIES.map((q) => (
            <Button
              key={q.title}
              className='detail-quick__item'
              size='mini'
              data-testid={`quick-reply-${q.title}`}
              onClick={() => setReplyText(q.content)}
            >
              {q.title}
            </Button>
          ))}
        </ScrollView>
      )}

      {/* 输入区 */}
      {canReply && (
        <View className='detail-input'>
          <Input
            className='detail-input__field'
            value={replyText}
            onInput={e => setReplyText(e.detail.value)}
            placeholder='输入回复内容…'
            confirmType='send'
            onConfirm={handleSend}
          />
          <Button className='detail-input__send' size='mini' loading={sending} disabled={!replyText.trim() ? true : undefined} onClick={handleSend}>
            发送
          </Button>
        </View>
      )}
    </View>
  )
}

/**
 * AI 档只读对话（issue #9760）：手机坐席此前完全看不到 state=2/3 的会话。
 *
 * <p>只读 — 顾客 / AI / 系统消息按角色上屏；**不渲染输入区**（本平台在 2/3 态本来就发不出）。
 * 端点与 PC 工作台同一个（`/api/admin/kf/sessions/{id}/messages`）。</p>
 */
function KfAiReadOnly({ sessionId, band }: { sessionId: string; band: string }) {
  const [messages, setMessages] = useState<KfAiMessageItem[]>([])
  const [loading, setLoading] = useState(true)
  const scrollRef = useRef<any>(null)

  const load = useCallback(async () => {
    const list = await getKfAiMessages(sessionId)
    setMessages(list)
    setLoading(false)
  }, [sessionId])

  useEffect(() => {
    load()
    const timer = setInterval(load, 10000)
    return () => clearInterval(timer)
  }, [load])

  useEffect(() => {
    if (messages.length) {
      setTimeout(() => scrollRef.current?.scrollIntoView?.({ block: 'end' }), 100)
    }
  }, [messages.length])

  const badge = band === 'pool' ? '企微待接入' : band === 'wecom-human' ? '企微人工' : 'AI 接待中'

  const roleLabel = (role: string) =>
    role === 'user' ? '顾客' : role === 'assistant' ? 'AI' : role === 'system' ? '系统' : ''

  return (
    <View className='detail-page'>
      <View className='detail-header'>
        <View className='detail-header__info'>
          <Text className='detail-header__name' data-testid='kf-ai-detail-name'>
            会话 · {(sessionId || '').slice(-6)}
          </Text>
          <Text className='detail-header__status' data-testid='kf-ai-detail-band'>
            {badge} · 只读
          </Text>
        </View>
      </View>

      <View className='detail-notice'>
        <Text className='detail-notice__text'>
          这轮由系统接待，手机端仅供查看；要接管或交还，请到电脑端在线接待工作台操作。
        </Text>
      </View>

      <ScrollView scrollY className='detail-messages'>
        {loading ? (
          <View className='detail-loading'><Text className='detail-loading__text'>加载会话中...</Text></View>
        ) : messages.length === 0 ? (
          <View className='detail-loading'><Text className='detail-loading__text'>暂无消息</Text></View>
        ) : (
          messages.map((m, idx) => (
            <View
              key={`kf-${idx}`}
              className={`msg ${m.role === 'user' ? 'msg--customer' : 'msg--agent'}`}
              data-testid={`kf-ai-msg-${m.role}`}
            >
              <View className='msg__bubble'>
                {roleLabel(m.role) ? <Text className='msg__role'>{roleLabel(m.role)}</Text> : null}
                <Text className='msg__text'>{m.content}</Text>
                <Text className='msg__time'>{formatMessageTime(m.createdAt || '')}</Text>
              </View>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  )
}
