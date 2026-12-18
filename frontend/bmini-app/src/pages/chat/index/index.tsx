import { useEffect, useCallback, useRef, useState } from 'react'
import { View, Text } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import { useChatStore } from '../../../store/chatStore'
import { useAuthStore } from '../../../store/authStore'
import { buildBrandSubtitle, buildBotName } from '../../../utils/brand'
import { hasLandingIntent } from '../../../utils/inbound/deepLink'
import { isH5 } from '../../../utils/platform'
// 商家面身份护栏（issue #6567）：纯工人设备打开本页 ⇒ 送回工人工作台
import { isWorkerOnlyDevice, merchantEntryTarget, useMerchantSurfaceGuard } from '../../../utils/roleGuard'
import { consumeWorkerLanding } from '../../../utils/qrLogin'
import { WORKER_HOME_ROUTE } from '../../../utils/inbound/gaps'
import MessageList from '../../../components/chat/MessageList'
import ChatHeader, { nextHeaderCollapsed } from '../../../components/chat/ChatHeader'
import AiGeneratedNote from '../../../components/chat/AiGeneratedNote'
import MessageInput from '../../../components/chat/MessageInput'
import QuickActions from '../../../components/chat/QuickActions'
// 黄金策唤出授权门 + 能力位来源（issue #5642 功能⑤）
import MibaoAccessGate from '../../../components/chat/MibaoAccessGate'
// 底栏（issue #6574）：按岗位权限裁剪，端侧自绘 + 收起原生条
import MerchantTabBar from '../../../components/MerchantTabBar'
import PrivacyPopup from '../../../components/privacy/PrivacyPopup'
import { getUserInfo } from '../../../services/userService'
import './index.scss'

export default function ChatPage() {
  useMerchantSurfaceGuard()
  const {
    messages,
    isStreaming,
    currentSessionId,
    isLoadingMessages,
    error,
    handedOff,
    quickActions,
    quickTools,
    loadQuickActions,
    ensureLatestSession,
    createSession,
    sendMessage,
    stopStreaming,
  } = useChatStore()

  const { isLoggedIn, checkAuth, user } = useAuthStore()

  // 状态栏高度（自定义导航栏需要）+ 右上角胶囊让位（issue #10115 审计）
  const [statusBarHeight, setStatusBarHeight] = useState(20)
  const [menuInset, setMenuInset] = useState(0)

  // 黄金策唤出能力位（issue #5642 功能⑤）：**只**取服务端 `capabilities.mibaoChat`
  // —— 前端不判任何权限码（哪些码算管理员是服务端单一真值，改一处即 h5 与 admin-web 同步）。
  // `null` = 尚未取到 ⇒ 门不渲染任何一侧（避免把「还没拿到」误报成「没权限」）。
  const [mibaoAllowed, setMibaoAllowed] = useState<boolean | null>(null)

  // issue #7265：顶部品牌渐变层可折叠（用户逐字「应该允许向上折叠，增大对话文字显示空间」）。
  // 滚动联动：对话区向下滚过 24px 收起、回到 8px 以内展开；折叠键可手动切换。
  const [headerCollapsed, setHeaderCollapsed] = useState(false)
  const headerCollapsedRef = useRef(false)
  const applyHeaderCollapsed = useCallback((next: boolean) => {
    if (headerCollapsedRef.current === next) return
    headerCollapsedRef.current = next
    setHeaderCollapsed(next)
  }, [])
  const handleScrollOffset = useCallback(
    (scrollTop: number) => applyHeaderCollapsed(nextHeaderCollapsed(headerCollapsedRef.current, scrollTop)),
    [applyHeaderCollapsed],
  )
  const toggleHeader = useCallback(
    () => applyHeaderCollapsed(!headerCollapsedRef.current),
    [applyHeaderCollapsed],
  )

  useEffect(() => {
    try {
      const info = Taro.getSystemInfoSync()
      setStatusBarHeight(info.statusBarHeight || 20)
      const rect =
        !isH5() && typeof Taro.getMenuButtonBoundingClientRect === 'function'
          ? Taro.getMenuButtonBoundingClientRect()
          : null
      if (rect && rect.left && info.windowWidth) {
        setMenuInset(Math.max(0, info.windowWidth - rect.left + 8))
      }
    } catch {}
  }, [])

  /** 初始化：检查登录 + 续聊/新建会话（B 端：未登录引导去登录页，不做 C 端静默登录） */
  const initialize = useCallback(async () => {
    // 🔴 **落地页深链优先**（issue #5052 实现 PR）：URL 上带着 `?code=` 时**不抢路由** ——
    // 本页「未登录 ⇒ 600ms 后去商家登录页」的定时器**在页面卸载后照样触发**，
    // 会把工人从他的补打落地页一脚踢到商家登录页，而这一步**没有任何东西会变红**
    // （跳转成功、无异常、无日志 —— 正是本单要治的"静默失败"形态）。
    // 深链的接手方是 `src/app.tsx`（把码交给补打页）。
    // 🔴 判据收成一处（issue #7887）：`?code=` / `?t=` 任一在场都算落地 —— 商家面守卫
    //    （`useMerchantSurfaceGuard`）用的是**同一句**，谁都不许再各写一份条件、也谁都不许抢路由。
    if (hasLandingIntent()) return

    // 🔴 工人优先（issue #7878）：纯工人设备 / 工人扫码落地 ⇒ 直接进工人工作台。
    //    必须排在 `checkAuth()` **之前** —— 否则「未登录 ⇒ 600ms 后跳商家登录页」会先把工人踢走
    //    （他的工人 session 还在，只是这里没有商家凭据）。
    const workerLanding = consumeWorkerLanding()
    if (merchantEntryTarget({ workerOnly: isWorkerOnlyDevice(), workerLanding }) === 'worker-home') {
      Taro.redirectTo({ url: WORKER_HOME_ROUTE })
      return
    }

    // 检查登录状态（B 端首次登录需账号密码，无微信静默登录）
    // 🔴 `checkAuth` 是异步的（issue #7249）：exp 过期时它会先续期，续不到才判未登录
    if (!(await checkAuth())) {
      Taro.showToast({ title: '请先登录', icon: 'none' })
      setTimeout(() => Taro.redirectTo({ url: '/pages/auth/login/index' }), 600)
      return
    }

    // 🔴 黄金策唤出授权门前置（issue #5642 功能⑤）：未授权 ⇒ **不创建会话、不改路由**
    // （入口保持可见，页内由 `<MibaoAccessGate>` 给「需要管理员授权」+ 可行动引导
    //  —— 不是静默隐藏、不是 403 白屏）。
    let allowed = false
    try {
      const me = await getUserInfo()
      allowed = me?.capabilities?.mibaoChat === true
    } catch {
      // 取不到能力位 ⇒ fail-closed（**不**静默放行）
      allowed = false
    }
    setMibaoAllowed(allowed)
    if (!allowed) {
      return
    }

    // 无会话 UX：续聊最近一次，无则静默新建；
    // 同批拉空态快捷入口（issue #6468）：内容 = 服务端**单一真值**（`/api/chat/quick-actions`），
    // H5 不再自带一份（旧形态正是抄 C 端的硬编码六条）。
    await Promise.all([ensureLatestSession(), loadQuickActions()])
  }, [checkAuth, ensureLatestSession, loadQuickActions])

  useEffect(() => {
    initialize()
  }, [initialize])

  // 页面显示时刷新状态
  useDidShow(() => {
    if (!useChatStore.getState().currentSessionId) {
      initialize()
    }
    // 消费「我的」页订单/售后入口的待发提示（唤起对话追问进度）
    const pending = Taro.getStorageSync('pendingOrderPrompt') as string | ''
    if (pending) {
      Taro.removeStorageSync('pendingOrderPrompt')
      setTimeout(() => handleSend(pending), 300)
    }
  })

  /** 发送消息 */
  const handleSend = useCallback(
    async (content: string, images?: string[]) => {
      // 授权门兜底（授权缺失态下输入区本就不渲染；此处防「我的」页待发提示等旁路）
      if (mibaoAllowed !== true) {
        return
      }
      if (!currentSessionId) {
        await ensureLatestSession()
      }
      await sendMessage(content, images)
    },
    [currentSessionId, ensureLatestSession, sendMessage, mibaoAllowed],
  )

  /** 新对话（清空当前会话工作状态，不展示会话列表） */
  const handleNewChat = useCallback(async () => {
    // 导航栏的「新对话」在授权缺失态下仍可见（入口不隐藏）⇒ 这里兜底：未授权不发请求
    if (mibaoAllowed !== true) {
      return
    }
    await createSession()
  }, [createSession, mibaoAllowed])

  /** 快捷操作 */
  const handleQuickAction = useCallback(
    (prompt: string) => {
      handleSend(prompt)
    },
    [handleSend],
  )

  /** 停止流式 */
  const handleStop = useCallback(() => {
    stopStreaming()
  }, [stopStreaming])

  // 是否显示快捷菜单：消息为空且不在加载中
  const showQuickActions = messages.length === 0 && !isStreaming && !isLoadingMessages

  return (
    <View className='chat-page'>
      {/* 自定义导航栏：深蓝渐变品牌头（issue #7265 起可向上折叠，把空间让给对话正文） */}
      <ChatHeader
        botName={buildBotName(user?.botName)}
        subtitle={buildBrandSubtitle(user?.tenantName)}
        collapsed={headerCollapsed}
        onToggle={toggleHeader}
        onNewChat={handleNewChat}
        statusBarHeight={statusBarHeight}
        menuInset={menuInset}
      />

      {/* AI 生成内容常驻提示（微信「深度合成-AI问答」类目要求 + 《标识办法》2025-09-01） */}
      <AiGeneratedNote />

      {/* 🔴 黄金策唤出授权门（issue #5642 功能⑤）：未授权 ⇒ 明确「需要管理员授权」+ 可行动引导 */}
      <MibaoAccessGate allowed={mibaoAllowed}>
      {/* 错误提示 */}
      {error && (
        <View className='chat-page__error'>
          <Text className='chat-page__error-text'>{error}</Text>
        </View>
      )}

      {/* 已转人工横幅 */}
      {handedOff && (
        <View className='chat-page__handoff'>
          <Text className='chat-page__handoff-text'>👩‍💼 已为您转接人工客服，请稍候，可直接在这里和客服沟通</Text>
        </View>
      )}

      {/* 主体区域 */}
      <View className='chat-page__body'>
        {isLoadingMessages && messages.length === 0 ? (
          <View className='chat-page__loading'>
            <Text className='chat-page__loading-text'>加载中...</Text>
          </View>
        ) : (
          <>
            <MessageList
              messages={messages}
              isStreaming={isStreaming}
              onInteract={handleSend}
              onScrollOffset={handleScrollOffset}
            />
            {showQuickActions && (
              <QuickActions actions={quickActions} tools={quickTools} onAction={handleQuickAction} />
            )}
          </>
        )}
      </View>

      {/* 输入区域 */}
      <MessageInput
        onSend={handleSend}
        onStop={handleStop}
        isStreaming={isStreaming}
        disabled={!currentSessionId}
      />
      </MibaoAccessGate>

      {/* 底栏（issue #6574）：按岗位权限裁剪（服务端下发 `mobileTabs`），原生的静态 4 项被收起 */}
      <MerchantTabBar current='chat' />
      {/* 微信隐私授权弹窗：本页会（直接或经工具模块）触发隐私接口，弹窗挂在本页才显示得出来 */}
      <PrivacyPopup />
    </View>
  )
}
