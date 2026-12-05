/**
 * 在线接待工作台（/agent-workspace/human-sessions）视觉验收脚本（issue #9602）。
 *
 * 为什么要有它：#9568 的 v2 三栏工作台在 **1411×640** 视口下被用户判「布局都不正常」——
 *   ① 消息/列表的元信息把两行 `DateTimeCell` 塞进 `items-center` 单行 ⇒ 「顾客」悬在两行之间；
 *   ② 右栏长值右对齐、贴到卡片边缘；
 *   ③ 中栏没有顾客身份。
 * 这三条都**断言不出来**（文本都在、单测全绿），只能"看"。所以按既有 `scripts/visual-check/*.mjs`
 * 的形状加一份：mock 掉全部 `/api/**`（不碰真库、不需要登录），出图给人/多模态 AI 判。
 *
 * 用法（在 `frontend/admin-web` 先 `npm run build`）：
 *   1) `npx next start -p 3124`
 *   2) `node scripts/visual-check/human-sessions-workbench.mjs`（在**仓库根**跑）
 * 产物：`/tmp/kf-workbench-<宽>x<高>.png`（默认 1411×640，= 用户截图那个视口）。
 * 环境变量：`VISUAL_BASE`（默认 http://127.0.0.1:3124）/ `VISUAL_W` / `VISUAL_H`。
 */
import { chromium } from 'playwright'

const BASE = process.env.VISUAL_BASE || 'http://127.0.0.1:3124'
const W = Number(process.env.VISUAL_W || 1411)
const H = Number(process.env.VISUAL_H || 640)

const SESSION = {
  id: 's-1',
  customerId: null,
  customerName: '赵小佩',
  externalUserid: 'wmAbCdEfGhIj1aEw',
  openKfid: 'kf-1',
  employeeId: null,
  employeeName: null,
  aiSessionId: 'ai-1',
  status: 'waiting',
  priority: 0,
  reason: 'AI 回复不可投递（生成失败/空文本/中间过程/无授权承诺/无工具支撑的数值）',
  queuePosition: 1,
  messageCount: 1,
  channel: 'wechat_kf',
  sendStatus: 'accepted',
  sendFailType: null,
  budgetUsed: 0,
  budgetLimit: 5,
  budgetWindowExpiresAt: '2026-12-06T15:47:00+08:00',
  startedAt: null,
  endedAt: null,
  createdAt: '2026-12-03T20:51:35+08:00',
}

const DETAIL = {
  ...SESSION,
  messages: [
    {
      id: 'm-1',
      senderType: 'customer',
      senderId: 'c-1',
      contentType: 'text',
      content: '你现在可以听语音了吗。',
      isInternal: false,
      createdAt: '2026-12-04T15:47:00+08:00',
    },
  ],
  aiContextSummary: null,
  aiContext: null,
}

const AI_ROWS = [
  {
    sessionId: 'ai-1',
    openKfid: 'kf-1',
    externalUserid: 'wmAbCdEfGhIj1aEw',
    externalName: '赵小佩',
    state: 1,
    lastMsgAt: '2026-12-04T15:47:00+08:00',
  },
]

const ME = { id: 'seat-1', name: '李客服', status: 'online', activeCount: 0, maxConcurrent: 5 }

const STATS = {
  days: 7,
  sessions: 128,
  humanSessions: 23,
  aiResolvedRate: 0.82,
  avgFirstResponseSeconds: 41,
  avgTurns: 3.2,
  sendFailures: 2,
  handoffReasons: [{ reason: 'AI 回复不可投递', count: 6 }],
}

const CUSTOMER = {
  customerId: null,
  name: null,
  phone: null,
  tags: null,
  ownerName: null,
  stage: 'new',
  totalOrders: null,
  lastOrderAt: null,
  afterSalesCount: null,
  recentOrders: [],
  boundAt: null,
}

const ME_USER = {
  id: 'u1',
  username: 'admin',
  name: '管理员',
  tenantId: 1,
  roles: ['admin'],
  permissions: ['*'],
  menus: [],
}

/** 按 pathname 分发（顺序敏感：`/agent-sessions` 既是列表又是详情前缀）。 */
function payloadFor(pathname) {
  if (pathname.endsWith('/agent-sessions/me')) return ME
  if (pathname.endsWith('/agent-sessions/s-1/customer')) return CUSTOMER
  if (pathname.endsWith('/agent-sessions/s-1')) return DETAIL
  if (pathname.endsWith('/agent-sessions')) return { items: [SESSION], total: 1, page: 1, size: 50 }
  if (pathname.endsWith('/kf/sessions/ai')) return AI_ROWS
  if (pathname.endsWith('/kf/stats')) return STATS
  if (pathname.endsWith('/auth/me')) return ME_USER
  if (pathname.endsWith('/user/info')) return ME_USER
  return []
}

// 本地 chromium 与 playwright 版本不匹配时用 `VISUAL_CHROME=<可执行文件>` 指路（CI 不需要）
const browser = await chromium.launch(
  process.env.VISUAL_CHROME ? { executablePath: process.env.VISUAL_CHROME } : {},
)
const ctx = await browser.newContext({
  viewport: { width: W, height: H },
  deviceScaleFactor: 2,
})
const page = await ctx.newPage()
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[console]', m.text().slice(0, 200))
})

await page.route('**/api/**', (route) => {
  const { pathname } = new URL(route.request().url())
  if (pathname.endsWith('/auth/refresh')) {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { accessToken: 'dev-token', expiresIn: 3600 } }),
    })
  }
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data: payloadFor(pathname) }),
  })
})

await page.goto(`${BASE}/agent-workspace/human-sessions`, { waitUntil: 'networkidle' })
// 默认段 = 待接待；点开第一条会话（详情才出现右栏与消息气泡）
await page.getByTestId('kf-session-s-1').click()
await page.getByText('你现在可以听语音了吗。').waitFor({ timeout: 10000 })
await page.waitForTimeout(600)

const out = `/tmp/kf-workbench-${W}x${H}.png`
await page.screenshot({ path: out, fullPage: false })

// issue #9606：顾客信息**默认收起**，点「顾客信息」以浮层展开（不挤压对话区）——两张图都要有，
// 否则「默认收起」这件事在证据里是看不见的。
await page.getByTestId('kf-info-toggle').click()
await page.getByTestId('kf-right-panel').waitFor({ timeout: 5000 })
await page.waitForTimeout(300)
const outInfo = `/tmp/kf-workbench-${W}x${H}-info.png`
await page.screenshot({ path: outInfo, fullPage: false })
console.log('shot:', out, outInfo)

await browser.close()
