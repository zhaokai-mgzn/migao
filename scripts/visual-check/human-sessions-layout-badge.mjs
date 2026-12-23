/**
 * 在线接待 · 左栏拉伸 + 待接待红色数字 + 会话区定高滚动（issue #9793）视觉验收脚本。
 *
 * 为什么要有它：本单三条都是**看图才能判**的形态 ——
 *   ① 左栏宽度能不能拖动（320 → 480）；
 *   ② 会话区是否固定在视口内、消息在框内滚动、输入框贴底固定（改前 30 条消息把整页撑到 2648px，
 *      输入框被顶到视口外）；
 *   ③ 待接待红色数字：有 waiting 时「客户服务」「在线接待」各一枚，进「待接待」列表后消失，
 *      新来的 waiting 再点亮。
 * 几何判据在 `tests/e2e/specs/agent-workspace/human-sessions-fixed-height.spec.ts`；本脚本只出图给人/多模态判。
 *
 * 用法（与同目录其它脚本同口径，`frontend/admin-web` 先 `npm run build`）：
 *   1) `npx next start -p 3124`
 *   2) `node scripts/visual-check/human-sessions-layout-badge.mjs`（在**仓库根**跑；需可解析 `playwright`）
 * 产物（默认 1440×900）：
 *   /tmp/kf-layout-badge-<W>x<H>-1-dashboard.png   看板：两处红点「3」
 *   /tmp/kf-layout-badge-<W>x<H>-2-workbench.png   工作台：红点消失、分隔条在 320px
 *   /tmp/kf-layout-badge-<W>x<H>-3-conversation.png 30 条消息滚到底：输入框仍固定可见
 *   /tmp/kf-layout-badge-<W>x<H>-4-resized.png     左栏拖到 480px
 * 环境变量：`VISUAL_BASE` / `VISUAL_W` / `VISUAL_H`。
 */
import { chromium } from 'playwright'

const BASE = process.env.VISUAL_BASE || 'http://127.0.0.1:3124'
const W = Number(process.env.VISUAL_W || 1440)
const H = Number(process.env.VISUAL_H || 900)

const ME_USER = {
  id: 'u1',
  username: 'admin',
  name: '管理员',
  tenantId: 1,
  roles: ['admin'],
  permissions: ['*'],
  menus: [],
}

const WAITING = ['w-1', 'w-2', 'w-3'].map((id, i) => ({
  id,
  customerId: `c-${i + 1}`,
  customerName: ['张女士', '李先生', '王女士'][i],
  employeeId: null,
  employeeName: null,
  aiSessionId: null,
  status: 'waiting',
  priority: 1,
  reason: ['想咨询客厅窗帘的遮光款', '问 2.8 米门幅有没有现货', '售后：收到的布有一处色差'][i],
  queuePosition: i + 1,
  messageCount: 0,
  startedAt: `2026-12-09T17:${10 + i}:00+08:00`,
  createdAt: `2026-12-09T17:${10 + i}:00+08:00`,
  endedAt: null,
}))

const ACTIVE = {
  id: 's-active-1',
  customerId: 'c-3',
  customerName: '王女士',
  employeeId: 'e-1',
  employeeName: '验收管理员',
  aiSessionId: null,
  status: 'active',
  priority: 1,
  reason: '窗帘尺寸确认',
  queuePosition: 0,
  messageCount: 30,
  startedAt: '2026-12-09T16:58:00+08:00',
  createdAt: '2026-12-09T16:58:00+08:00',
  endedAt: null,
}

/** 30 条消息：足够把会话区撑出滚动（改前会把整页撑到 ~2600px） */
const MESSAGES = Array.from({ length: 30 }, (_, i) => ({
  id: `m-${i + 1}`,
  senderType: i % 2 === 0 ? 'customer' : 'agent',
  senderId: i % 2 === 0 ? 'wm-customer' : 'e-1',
  contentType: 'text',
  content:
    i % 2 === 0
      ? `顾客追问 ${i + 1}：米白色那款的遮光率大概多少？会不会透光？`
      : `坐席回复 ${i + 1}：这款遮光率约 85%，白天拉上基本不透人影；客厅用很合适。`,
  isInternal: false,
  createdAt: `2026-12-09T17:${String(i).padStart(2, '0')}:00+08:00`,
}))

const ME_SEAT = { id: 'e-1', name: '验收管理员', status: 'online', activeCount: 1, maxConcurrent: 5 }

/** 按 pathname + search 分发（顺序敏感：`/agent-sessions` 既是列表又是详情前缀）。 */
function payloadFor(url) {
  const pathname = url.pathname
  if (pathname.endsWith('/agent-sessions/me')) return ME_SEAT
  if (pathname.endsWith('/agent-sessions/s-active-1')) return { ...ACTIVE, messages: MESSAGES }
  if (pathname.endsWith('/agent-sessions')) {
    return url.searchParams.get('status') === 'waiting'
      ? { items: WAITING, total: WAITING.length, page: 1, size: 100 }
      : { items: [...WAITING, ACTIVE], total: 4, page: 1, size: 100 }
  }
  if (pathname.endsWith('/kf/sessions/ai')) return []
  if (pathname.endsWith('/kf/stats')) return null
  if (pathname.endsWith('/auth/me')) return ME_USER
  if (pathname.endsWith('/user/info')) return ME_USER
  return null
}

const browser = await chromium.launch(
  process.env.VISUAL_CHROME ? { executablePath: process.env.VISUAL_CHROME } : {},
)
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })
const page = await ctx.newPage()
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[console]', m.text().slice(0, 200))
})

await page.route('**/api/**', (route) => {
  const url = new URL(route.request().url())
  if (url.pathname.endsWith('/auth/refresh')) {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { accessToken: 'dev-token', expiresIn: 3600 } }),
    })
  }
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data: payloadFor(url) }),
  })
})

const slot = (n, name) => `/tmp/kf-layout-badge-${W}x${H}-${n}-${name}.png`
const out = []

// ① 看板：侧栏轮询到 3 条 waiting ⇒「客户服务」+「在线接待」各一枚红色数字
await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle' })
await page.getByTestId('sidebar-waiting-badge-group').waitFor({ timeout: 15000 })
await page.getByTestId('sidebar-group-toggle-customer-service').click()
await page.waitForTimeout(400)
out.push(slot(1, 'dashboard'))
await page.screenshot({ path: out[0], fullPage: false })

// ② 进入在线接待（默认待接待段被看到）⇒ 红色数字消失，分隔条默认 320
await page.goto(`${BASE}/agent-workspace/human-sessions`, { waitUntil: 'networkidle' })
await page.getByTestId('kf-workbench').waitFor({ timeout: 15000 })
await page.waitForTimeout(800)
out.push(slot(2, 'workbench'))
await page.screenshot({ path: out[1], fullPage: false })

// ③ 打开接待中会话（30 条消息），消息在会话区内滚到底 ⇒ 输入框仍固定可见
await page.getByTestId('kf-lane-active').click()
await page.getByText('王女士', { exact: true }).first().click()
await page.getByTestId('kf-message-scroll').waitFor({ timeout: 8000 })
await page.getByTestId('kf-message-scroll').evaluate((el) => {
  el.scrollTop = el.scrollHeight
})
await page.waitForTimeout(400)
out.push(slot(3, 'conversation'))
await page.screenshot({ path: out[2], fullPage: false })

// ④ 真实指针拖动左栏 320 → 480
const handle = page.getByTestId('kf-left-resizer')
const box = await handle.boundingBox()
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
await page.mouse.down()
await page.mouse.move(box.x + box.width / 2 + 160, box.y + box.height / 2, { steps: 10 })
await page.mouse.up()
await page.mouse.move(W / 2, 200)
await page.waitForTimeout(300)
out.push(slot(4, 'resized'))
await page.screenshot({ path: out[3], fullPage: false })

const readings = await page.evaluate(() => {
  const list = document.querySelector('[data-testid="kf-session-list"]')
  const scroller = document.querySelector('[data-testid="kf-message-scroll"]')
  const input = document.querySelector('textarea')
  return {
    pageScrollHeight: document.documentElement.scrollHeight,
    viewportHeight: innerHeight,
    leftWidth: list?.getBoundingClientRect().width,
    messageScroller: scroller
      ? { clientHeight: scroller.clientHeight, scrollHeight: scroller.scrollHeight }
      : null,
    inputBottom: input?.getBoundingClientRect().bottom,
  }
})
console.log('shot:', out.join(' '))
console.log('readings:', JSON.stringify(readings))
await browser.close()
