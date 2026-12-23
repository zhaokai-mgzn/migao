/**
 * 移动坐席页多模态验收用的**本地桩 API**（只服务验收取证，不是产品代码）
 *
 * 真值来源 = 合并到 main 的服务端契约（`KfSessionStatusProvider` 下发的
 * channel/kfState/budgetUsed/budgetLimit/externalUserid + `AgentMessageResponse` 的 contentType）。
 * 它**不替代** L1 判据：状态与文案仍是 `tests/seat-kf-integration.test.tsx` 逐条判的；
 * 这里只回答「坐席在手机屏幕上到底看见什么」。
 */
import http from 'node:http'
import zlib from 'node:zlib'

const PORT = Number(process.env.PORT || 8080)

/** 证据图（棋盘格 320×200，运行时生成：**不往仓库里塞二进制**） */
const PNG = (() => {
  const w = 320, h = 200
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y += 1) {
    const off = y * (w * 3 + 1)
    raw[off] = 0
    for (let x = 0; x < w; x += 1) {
      const v = (Math.floor(x / 20) + Math.floor(y / 20)) % 2 === 0 ? 210 : 120
      raw[off + 1 + x * 3] = v; raw[off + 2 + x * 3] = v; raw[off + 3 + x * 3] = v
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0)
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ])
})()

const user = {
  id: 'u-1', nickname: '客服小美', avatar: null, tenantName: '生意管家布艺', botName: '生意管家',
  phone: '13800138000', role: 'admin', roles: ['admin'], mustChangePassword: false,
  tenantId: 1, channel: 'sms',
  // 🔴 身份 mock 必须**忠实于真响应**（守卫：tests/unit_ci_workflows/test_mibao_chat_gate.py 判据 ⑧）：
  // 管理员身份不带 `capabilities.mibaoChat` ⇒ 端侧读 `undefined` ⇒ 授权门落「需要管理员授权」（页面无面板）。
  capabilities: { mibaoChat: true },
}
const tabs = ['chat', 'dashboard', 'sessions', 'profile'].map((key) => ({
  key, title: { chat: '问生意管家', dashboard: '数据', sessions: '坐席', profile: '我的' }[key],
  route: `/pages/${key === 'chat' ? 'chat/index' : key + '/index'}/index`,
}))

/** 被测会话：微信客服 state=2（企微待接入）+ 顾客发来一张图 —— 两个新行为同屏 */
const session = {
  id: 's-1', customerId: 'c-1', customerName: null, employeeId: 'e-1', employeeName: '客服小美',
  aiSessionId: 'kf-1', status: 'active', priority: 0, reason: '顾客在微信里问「这款窗帘还有货吗」',
  queuePosition: null, messageCount: 3, startedAt: '2026-12-08T09:00:00+08:00',
  createdAt: '2026-12-08T08:58:00+08:00', endedAt: null,
  channel: 'wechat_kf', kfState: 2, sendStatus: 'accepted', sendFailType: null,
  budgetUsed: 2, budgetLimit: 5, externalUserid: 'wmABC1234', customerPhone: null, aiContextSummary: null,
  messages: [
    { id: 'm1', senderType: 'customer', senderId: 'wmABC1234', contentType: 'text',
      content: '这款窗帘还有货吗？', isInternal: false, createdAt: '2026-12-08T09:00:10+08:00' },
    { id: 'm2', senderType: 'agent', senderId: 'u-1', contentType: 'text',
      content: '有的，米白色还剩 12 米。', isInternal: false, createdAt: '2026-12-08T09:01:00+08:00' },
    { id: 'm3', senderType: 'customer', senderId: 'wmABC1234', contentType: 'image',
      content: 'in/media-abc-123', isInternal: false, createdAt: '2026-12-08T09:02:00+08:00' },
  ],
}

const json = (res, body, code = 200) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' })
  res.end(JSON.stringify(body))
}
const ok = (res, data) => json(res, { success: true, data })

http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`)
  const p = url.pathname
  console.log(`[stub] ${req.method} ${p}${url.search}`)
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': '*',
    })
    return res.end()
  }
  if (p === '/api/auth/sms/send') return ok(res, null)
  if (p === '/api/auth/sms/login' || p === '/api/auth/employee/login') {
    return ok(res, { accessToken: 'stub-access-token', user })
  }
  // 会话续期（前端 boot 与 401 都会调它；桩里恒发新 token，否则会被判「会话过期」清态跳登录）
  if (p === '/api/auth/refresh') return ok(res, { accessToken: 'stub-access-token' })
  if (p === '/api/auth/me') {
    return ok(res, { ...user, permissions: ['agent:session', 'agent:session:manage'], mobileTabs: tabs, mobileSurfaces: tabs })
  }
  if (p === '/api/admin/agent-sessions/me') return ok(res, { id: 'e-1', name: '客服小美', status: 'online' })
  if (p === '/api/admin/agent-sessions/monitor') return ok(res, { waiting: 1, active: 1, todayHandled: 6 })
  if (p === '/api/admin/agent-sessions') return ok(res, { items: [session], total: 1, page: 1, size: 20 })
  if (p === '/api/admin/agent-sessions/s-1') return ok(res, session)
  // 对照态：AI 可发（kfState=1，额度 2/5）与额度用尽（5/5）
  if (p === '/api/admin/agent-sessions/s-2') return ok(res, { ...session, id: 's-2', kfState: 1, budgetUsed: 2 })
  if (p === '/api/admin/agent-sessions/s-3') return ok(res, { ...session, id: 's-3', kfState: 1, budgetUsed: 5 })
  if (p === '/api/admin/agent-sessions/s-2/messages' && req.method === 'POST') {
    return json(res, { success: false, error: { code: 'VALIDATION', message: '会话正由企微侧人工客服接待（state=3），本平台发不出消息' } }, 422)
  }
  if (p === '/api/admin/kf/media') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' })
    return res.end(PNG)
  }
  if (p === '/api/chat/quick-actions') return ok(res, { actions: [], tools: [] })
  return json(res, { success: false, error: { code: 'NOT_FOUND', message: `stub: ${p}` } }, 404)
}).listen(PORT, () => console.log(`[stub] listening :${PORT}`))
