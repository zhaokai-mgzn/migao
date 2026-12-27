/**
 * B 端移动坐席服务（黄金策商家端，issue #2977）
 *
 * 复用 admin-api AgentSessionController 现成端点（与 PC 在线接待工作台**同一批数据**）：
 * - GET  /api/admin/agent-sessions/me — 当前登录人的坐席（首次访问懒开通，issue #9567）
 * - GET  /api/admin/agent-sessions?status=&page=&size= — 人工会话列表（waiting/active…）
 * - GET  /api/admin/agent-sessions/monitor — 队列统计
 * - GET  /api/admin/agent-sessions/{id} — 会话详情（含消息）
 * - POST /api/admin/agent-sessions/{id}/assign — 接管会话（body 必须带 employeeId）
 * - POST /api/admin/agent-sessions/{id}/messages — 发送回复
 * - POST /api/admin/agent-sessions/{id}/end — 结束会话
 * - GET  /api/admin/kf/media?key= — 图片消息二进制（KF 启用时才有）
 *
 * 🔴 issue #9759：接管此前发的是**空对象**，而后端 `AgentSessionAssignRequest.employeeId`
 * 是 `@NotBlank` ⇒ 一定被参数校验拒绝（注释写着「assign 给自己」，实际从没成功过）。
 * 现在先取 `/me` 拿坐席 id 再分配；失败原因一路带到页面（服务端文案优先）。
 */
import Taro from '@tarojs/taro'
import { get, post, put } from '../utils/request'
import { API_BASE_URL, STORAGE_KEYS } from '../utils/constants'
import type { KfSessionStatus } from '../utils/kfSessionStatus'
import type { ApiResponse, PageResponse } from '../types'

/** 坐席身份（首次 GET /me 时按 `(tenant_id, user_id)` 懒开通，status 默认 online）。 */
export interface AgentSeat {
  id: string
  name?: string | null
  status?: string | null
}

/**
 * 操作结果。
 *
 * **失败必须带可读原因**（服务端 `ApiResponse.error.message` 优先）——手机端没有开发者控制台，
 * 一句「操作失败」坐席就不知道该等窗口、该找管理员，还是该结束本段。
 */
export interface SeatActionResult {
  ok: boolean
  message?: string
}

/** `/api/admin/agent-sessions` 列表项 */
export interface AgentSessionItem extends KfSessionStatus {
  id: string
  customerId: string
  customerName: string | null
  employeeId: string | null
  employeeName: string | null
  aiSessionId: string | null
  status: 'waiting' | 'active' | 'ended' | 'transferred'
  priority: number | null
  reason: string | null
  queuePosition: number | null
  messageCount: number | null
  startedAt: string | null
  createdAt: string | null
}

/** 会话详情消息 */
export interface AgentSessionMessage {
  id: string
  senderType: 'customer' | 'agent' | 'system'
  senderName?: string
  /** `text` / `image`（图片时 content 是媒体 key，issue #9628） */
  contentType?: string | null
  content: string
  /** 内部备注：只给同事看，不发顾客 */
  isInternal?: boolean | null
  createdAt: string
}

/** `/api/admin/agent-sessions/{id}` 详情 */
export interface AgentSessionDetail extends KfSessionStatus {
  id: string
  customerId: string
  customerName: string | null
  employeeId: string | null
  employeeName: string | null
  aiSessionId: string | null
  status: string
  reason: string | null
  messages: AgentSessionMessage[]
  customerPhone?: string | null
  aiContextSummary?: string | null
  budgetWindowExpiresAt?: string | null
}

/** `/api/admin/agent-sessions/monitor` 队列统计 */
export interface AgentMonitor {
  waiting: number
  active: number
  todayHandled?: number
}

/** 服务端 `ApiResponse` 信封里的人类可读原因（`utils/request` 把响应体挂在 `error.data`）。 */
export function serverMessageOf(error: unknown, fallback: string): string {
  const data = (error as { data?: unknown } | null)?.data as
    | { error?: { message?: unknown }; message?: unknown }
    | undefined
  const message = data?.error?.message ?? data?.message
  return typeof message === 'string' && message.trim() ? message.trim() : fallback
}

/**
 * 查询人工会话列表（status=waiting 为待接管队列）
 *
 * 🔴 2026-10-18：改前这里把**任何失败**吞成「空清单」⇒ 没有 `agent:session` 的员工
 * 拿到 403 也被画成「队列空闲，AI 正在处理中」= **把「看不到」说成「没有」**
 * （用户同日裁定「底栏 4 项一律可见」之后，这条路径第一次会被无权限的岗位走到）。
 * 现在失败**上抛**（403 的 `statusCode` 一路带到页面），由页面分三态显示：
 * `forbidden` ⇒「没有移动坐席权限」，`error` ⇒「加载失败，点此重试」。
 */
export async function getAgentSessions(
  status: 'waiting' | 'active' | 'ended' | 'transferred' | '',
  page = 1,
  size = 20,
): Promise<PageResponse<AgentSessionItem>> {
  const res = await get<ApiResponse<PageResponse<AgentSessionItem>>>(
    '/api/admin/agent-sessions',
    {
      baseURL: API_BASE_URL,
      params: { page, size, ...(status ? { status } : {}) },
    },
  )
  if (!res.success || !res.data) {
    throw new Error('获取人工会话列表失败')
  }
  return res.data
}

/**
 * 获取会话详情（含消息）
 */
/** 会话详情读取结果（issue #10605 M11）：**失败 ≠ 空**——404/410 ⇒ not_found；其余失败 ⇒ error。 */
export type AgentSessionDetailResult =
  | { status: 'ok'; data: AgentSessionDetail }
  | { status: 'not_found' }
  | { status: 'error' }

export async function getAgentSessionDetailResult(id: string): Promise<AgentSessionDetailResult> {
  try {
    const res = await get<ApiResponse<AgentSessionDetail>>(
      `/api/admin/agent-sessions/${id}`,
      { baseURL: API_BASE_URL },
    )
    if (!res.success || !res.data) return { status: 'error' }
    return { status: 'ok', data: res.data }
  } catch (e: any) {
    if (e?.statusCode === 404 || e?.statusCode === 410) return { status: 'not_found' }
    console.error('获取会话详情失败:', e)
    return { status: 'error' }
  }
}

/** 兼容旧调用（data | null）；页面必须用 `getAgentSessionDetailResult` 区分失败与空。 */
export async function getAgentSessionDetail(id: string): Promise<AgentSessionDetail | null> {
  const result = await getAgentSessionDetailResult(id)
  return result.status === 'ok' ? result.data : null
}

/**
 * 当前登录人的坐席（issue #9567 懒开通）。
 *
 * 手机端此前**从不调**它 ⇒ 纯手机坐席在 `agent_employees` 里根本没有行，
 * #9604 的「按负载自动分配在线坐席」永远轮不到他们。
 */
export async function getMySeat(): Promise<AgentSeat | null> {
  const res = await get<ApiResponse<AgentSeat>>('/api/admin/agent-sessions/me', {
    baseURL: API_BASE_URL,
  })
  if (!res.success || !res.data) return null
  return res.data
}

/**
 * 接管会话（assign 给**自己**）：先取坐席身份，再把 `employeeId` 带进分配请求。
 *
 * 空对象请求会 400（后端 `@NotBlank`）——这正是 #9759 的断点，**不要再退回去**。
 */
/** AI 接待中的一条微信客服会话（issue #9760；服务端字段与 PC `KfAiSessionRow` 一致）。 */
export interface KfAiSessionItem {
  sessionId: string
  openKfid?: string | null
  externalUserid?: string | null
  externalName?: string | null
  state?: number | null
  lastMsgAt?: string | null
}

/** 只读对话的一行（role = user / assistant / system / tool）。 */
export interface KfAiMessageItem {
  role: string
  content: string
  createdAt?: string | null
}

/**
 * AI 接待三档的会话列表（issue #9760）：端点与 PC 工作台**同一个**
 * `GET /api/admin/kf/sessions/ai`，不另造接口；手机端只做投影。
 */
export async function listKfAiSessions(limit = 50): Promise<KfAiSessionItem[]> {
  try {
    const res = await get<ApiResponse<KfAiSessionItem[]>>('/api/admin/kf/sessions/ai', {
      baseURL: API_BASE_URL,
      params: { limit },
    })
    return res?.success && res.data ? res.data : []
  } catch (e) {
    console.error('加载 AI 接待会话失败:', e)
    return []
  }
}

/** AI 会话的只读消息（issue #9760），端点与 PC 同一：`GET /api/admin/kf/sessions/{id}/messages`。 */
export async function getKfAiMessages(sessionId: string, limit = 100): Promise<KfAiMessageItem[]> {
  try {
    const res = await get<ApiResponse<KfAiMessageItem[]>>(
      `/api/admin/kf/sessions/${encodeURIComponent(sessionId)}/messages`,
      { baseURL: API_BASE_URL, params: { limit } },
    )
    return res?.success && res.data ? res.data : []
  } catch (e) {
    console.error('加载 AI 会话消息失败:', e)
    return []
  }
}

/**
 * 切换本人值班状态（issue #9760）：online（在线）/ busy（忙碌）/ offline（离线）。
 *
 * <p>PC 在线接待工作台早就有这条能力，手机坐席此前没有入口 ⇒ 客服离开电脑前就把自己
 * 设成「忙碌」这件事做不到。端点与 PC **同一个**（`PUT /api/admin/agent-sessions/me/status`），
 * 不另造语义；失败原因按既有口径上屏（服务端文案优先）。</p>
 */
export async function updateMySeatStatus(status: 'online' | 'busy' | 'offline'): Promise<SeatActionResult> {
  const fallback = '切换值班状态失败，请重试'
  try {
    const res = await put<ApiResponse<AgentSeat>>(
      '/api/admin/agent-sessions/me/status',
      { status },
      { baseURL: API_BASE_URL },
    )
    if (!res?.success) return { ok: false, message: res?.error?.message || fallback }
    return { ok: true }
  } catch (e) {
    console.error('切换值班状态失败:', e)
    return { ok: false, message: serverMessageOf(e, fallback) }
  }
}

/**
 * 交还智能客服（issue #9760）：参数是 **KF 会话 id**（详情里的 `aiSessionId`），不是本地人工会话 id。
 *
 * <p>端点与 PC 工作台同一个：`POST /api/admin/kf/sessions/{id}/return-to-ai`。服务端把失败做成
 * 200 + `ok=false` + `error`（企微错码原样带回）⇒ 这里必须读 `ok` 而不是只看 HTTP 状态。</p>
 */
export async function returnKfSessionToAi(sessionId: string): Promise<SeatActionResult> {
  const fallback = '交还失败，请稍后重试'
  try {
    const res = await post<ApiResponse<{ ok: boolean; error?: string }>>(
      `/api/admin/kf/sessions/${encodeURIComponent(sessionId)}/return-to-ai`,
      {},
      { baseURL: API_BASE_URL },
    )
    if (!res?.success) return { ok: false, message: res?.error?.message || fallback }
    if (res.data && res.data.ok === false) {
      return { ok: false, message: res.data.error || fallback }
    }
    return { ok: true }
  } catch (e) {
    console.error('交还智能客服失败:', e)
    return { ok: false, message: serverMessageOf(e, fallback) }
  }
}

/** 工作台「顾客档案」（issue #9760）：stage new（没档案）/ old（已绑定）。 */
export interface AgentSessionCustomerView {
  customerId?: string | null
  name?: string | null
  phone?: string | null
  stage?: string | null
  totalOrders?: number | null
  ownerName?: string | null
}

/** 可关联的已有客户候选。 */
export interface KfCustomerCandidate {
  customerId?: string | null
  id?: string | null
  name?: string | null
  phone?: string | null
}

/** 顾客档案读取结果（issue #10605 M11）：失败不得被画成「新客户（未建档案）」。 */
export type SessionCustomerResult =
  | { status: 'ok'; data: AgentSessionCustomerView | null }
  | { status: 'error' }

/** 读这条会话的顾客档案（端点与 PC 同一个：`GET /api/admin/agent-sessions/{id}/customer`）。 */
export async function getSessionCustomerResult(sessionId: string): Promise<SessionCustomerResult> {
  try {
    const res = await get<ApiResponse<AgentSessionCustomerView>>(
      `/api/admin/agent-sessions/${encodeURIComponent(sessionId)}/customer`,
      { baseURL: API_BASE_URL },
    )
    if (!res?.success) return { status: 'error' }
    return { status: 'ok', data: res.data ?? null }
  } catch (e) {
    console.error('读取顾客档案失败:', e)
    return { status: 'error' }
  }
}

/** 兼容旧调用（data | null）；页面必须用 `getSessionCustomerResult` 区分失败与「未建档案」。 */
export async function getSessionCustomer(sessionId: string): Promise<AgentSessionCustomerView | null> {
  const result = await getSessionCustomerResult(sessionId)
  return result.status === 'ok' ? result.data : null
}

/** 关联已有顾客的候选（手机号精确 / 姓名或手机号模糊；必须人工确认）。 */
export async function listSessionCustomerCandidates(
  sessionId: string,
  keyword: string,
): Promise<KfCustomerCandidate[]> {
  try {
    const res = await get<ApiResponse<KfCustomerCandidate[]>>(
      `/api/admin/agent-sessions/${encodeURIComponent(sessionId)}/customer/candidates`,
      { baseURL: API_BASE_URL, params: { keyword } },
    )
    return res?.success && res.data ? res.data : []
  } catch (e) {
    console.error('搜索顾客候选失败:', e)
    return []
  }
}

/** 关联已有客户档案（写）。 */
export async function bindSessionCustomer(sessionId: string, customerId: string): Promise<SeatActionResult> {
  const fallback = '关联顾客失败，请重试'
  try {
    const res = await post<ApiResponse<AgentSessionCustomerView>>(
      `/api/admin/agent-sessions/${encodeURIComponent(sessionId)}/customer/bind`,
      { customerId },
      { baseURL: API_BASE_URL },
    )
    if (!res?.success) return { ok: false, message: res?.error?.message || fallback }
    return { ok: true }
  } catch (e) {
    console.error('关联顾客失败:', e)
    return { ok: false, message: serverMessageOf(e, fallback) }
  }
}

/** 新建客户档案并绑定（新客户的唯一入口，写）。 */
export async function createSessionCustomer(
  sessionId: string,
  payload: { name: string; phone?: string },
): Promise<SeatActionResult> {
  const fallback = '新建顾客档案失败，请重试'
  try {
    const res = await post<ApiResponse<AgentSessionCustomerView>>(
      `/api/admin/agent-sessions/${encodeURIComponent(sessionId)}/customer/create`,
      payload,
      { baseURL: API_BASE_URL },
    )
    if (!res?.success) return { ok: false, message: res?.error?.message || fallback }
    return { ok: true }
  } catch (e) {
    console.error('新建顾客档案失败:', e)
    return { ok: false, message: serverMessageOf(e, fallback) }
  }
}

export async function assignAgentSession(id: string): Promise<SeatActionResult> {
  const fallback = '接管失败，可能已被其他客服接管'
  try {
    const seat = await getMySeat()
    if (!seat?.id) {
      return { ok: false, message: '尚未开通坐席身份，请联系管理员在「员工管理」中为你开通「移动坐席」' }
    }
    const res = await post<ApiResponse<void>>(
      `/api/admin/agent-sessions/${id}/assign`,
      { employeeId: seat.id },
      { baseURL: API_BASE_URL },
    )
    if (!res?.success) {
      return { ok: false, message: res?.error?.message || fallback }
    }
    return { ok: true }
  } catch (e) {
    console.error('接管会话失败:', e)
    return { ok: false, message: serverMessageOf(e, fallback) }
  }
}

/**
 * 向会话发送回复消息（失败原因上屏：KF 2/3 态、48h 额度、权限）。
 */
export async function sendAgentReply(id: string, content: string): Promise<SeatActionResult> {
  const fallback = '发送失败，请重试'
  try {
    const res = await post<ApiResponse<void>>(
      `/api/admin/agent-sessions/${id}/messages`,
      { content },
      { baseURL: API_BASE_URL },
    )
    if (!res?.success) return { ok: false, message: res?.error?.message || fallback }
    return { ok: true }
  } catch (e) {
    console.error('发送回复失败:', e)
    return { ok: false, message: serverMessageOf(e, fallback) }
  }
}

/**
 * 结束会话
 */
export async function endAgentSession(id: string): Promise<SeatActionResult> {
  const fallback = '操作失败，请重试'
  try {
    const res = await post<ApiResponse<void>>(
      `/api/admin/agent-sessions/${id}/end`,
      {},
      { baseURL: API_BASE_URL },
    )
    if (!res?.success) return { ok: false, message: res?.error?.message || fallback }
    return { ok: true }
  } catch (e) {
    console.error('结束会话失败:', e)
    return { ok: false, message: serverMessageOf(e, fallback) }
  }
}

/**
 * 获取坐席队列统计（monitor）
 */
export async function getAgentMonitor(): Promise<AgentMonitor | null> {
  try {
    const res = await get<ApiResponse<AgentMonitor>>('/api/admin/agent-sessions/monitor', {
      baseURL: API_BASE_URL,
    })
    if (!res.success || !res.data) return null
    return res.data
  } catch (e) {
    console.error('获取坐席队列统计失败:', e)
    return null
  }
}

// ── 图片消息（issue #9628 / 手机端回读 issue #9759）────────────────────────────
//
// 🔴 媒体接口按登录态鉴权（JWT 在 header），`<Image src>` 带不上 token
// ⇒ 先 `responseType: 'arraybuffer'` 取回二进制，再转 data URL。
// 微信小程序没有 `btoa`、H5 的 `Taro.request` 也不保证给 Buffer ⇒ 自带 base64 编码。
const IMAGE_TIMEOUT_MS = 15000
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function toBytes(input: unknown): Uint8Array | null {
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) {
    const view = input as ArrayBufferView
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
  }
  return null
}

/** 按魔数猜 MIME（企微原图常见 png/jpg；猜错只影响浏览器解码提示，不改内容）。 */
function sniffMime(bytes: Uint8Array): string {
  const at = (i: number) => bytes[i] ?? 0
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 'image/png'
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg'
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return 'image/gif'
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46
    && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'image/webp'
  return 'image/jpeg'
}

export function base64Of(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0
    const b1 = bytes[i + 1] ?? 0
    const b2 = bytes[i + 2] ?? 0
    out += B64.charAt(b0 >> 2)
    out += B64.charAt(((b0 & 3) << 4) | (b1 >> 4))
    out += i + 1 < bytes.length ? B64.charAt(((b1 & 15) << 2) | (b2 >> 6)) : '='
    out += i + 2 < bytes.length ? B64.charAt(b2 & 63) : '='
  }
  return out
}

/** ArrayBuffer / TypedArray → data URL（取不到字节 ⇒ null，不编造空图）。 */
export function arrayBufferToDataUrl(input: unknown): string | null {
  const bytes = toBytes(input)
  if (!bytes || bytes.length === 0) return null
  return `data:${sniffMime(bytes)};base64,${base64Of(bytes)}`
}

/**
 * 取一张会话图片（key = `in/<企微 media_id>` 或 `out/<文件名>`）。
 *
 * 失败一律 `null`（页面回落「［图片］」）—— 图片不是主链路，不能把整页打挂。
 */
export async function fetchKfImageDataUrl(key: string): Promise<string | null> {
  const trimmed = (key || '').trim()
  if (!trimmed) return null
  try {
    const token = Taro.getStorageSync(STORAGE_KEYS.TOKEN)
    const res: any = await Taro.request({
      url: `${API_BASE_URL}/api/admin/kf/media?key=${encodeURIComponent(trimmed)}`,
      method: 'GET',
      header: token ? { Authorization: `Bearer ${token}` } : {},
      responseType: 'arraybuffer',
      timeout: IMAGE_TIMEOUT_MS,
    })
    if (!res || res.statusCode !== 200) return null
    return arrayBufferToDataUrl(res.data)
  } catch (e) {
    console.error('加载会话图片失败:', e)
    return null
  }
}

export default {
  getAgentSessions,
  getAgentSessionDetail,
  getMySeat,
  assignAgentSession,
  sendAgentReply,
  endAgentSession,
  getAgentMonitor,
  fetchKfImageDataUrl,
}
