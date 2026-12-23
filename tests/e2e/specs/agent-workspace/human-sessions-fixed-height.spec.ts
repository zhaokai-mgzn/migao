// case_ids: KF-063
/**
 * 在线接待：左栏可拉伸 + 会话区定高滚动、输入框固定（issue #9793）。
 *
 * ## 为什么必须真浏览器量几何
 *
 * jsdom 量不到版式。改前的真实形态（1440×900，30 条消息）：
 * `document.documentElement.scrollHeight = 2648`，输入框 `top = 2524` —— 整个窗口被会话内容撑高、
 * 输入框被顶到视口外（用户报的「会话框没有固定高度」）。根因是布局外壳用 `min-h-screen`（最小值），
 * flex 链解不出高度；页面内消息区缺 `min-h-0`，`min-height:auto` 让它按内容撑开。
 *
 * 本判据钉的是**几何关系**（与视口无关）：页面不出现纵向滚动；消息在会话区内滚动；
 * 滚消息前后输入框位置不变；左栏拖动真的改变宽度。
 */

import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
] as const

/** 输入框底边距视口底的下限（必须仍完整在视口内） */
const BOTTOM_GAP_MIN = 0
/** 页面纵向滚动的容差（只允许亚像素 / 1px 边框） */
const PAGE_SCROLL_TOLERANCE = 2
/** 拖动 100px 后左栏宽度的允许误差 */
const DRAG_TOLERANCE = 2

const SESSION_ID = 's-active-1'
const LIST_ITEM = {
  id: SESSION_ID,
  customerId: 'c-1',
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
  senderName: i % 2 === 0 ? '王女士' : '验收管理员',
  contentType: 'text',
  content: i % 2 === 0 ? `顾客追问 ${i + 1}：米白色那款的遮光率大概多少？` : `坐席回复 ${i + 1}：遮光率约 85%，白天拉上基本不透人影。`,
  isInternal: false,
  createdAt: `2026-12-09T17:${String(i).padStart(2, '0')}:00+08:00`,
}))

const ok = (data: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ success: true, code: 200, data }),
})

async function mockWorkbench(page: Page) {
  // ⚠️ Playwright：**后注册的路由优先** ⇒ 先兜底、再具体
  await page.route('**/api/admin/kf/stats**', (route) => route.fulfill(ok(null)))
  await page.route('**/api/admin/kf/sessions/ai**', (route) => route.fulfill(ok([])))
  await page.route(/\/api\/admin\/agent-sessions\?/, (route) =>
    route.fulfill(ok({ total: 1, page: 1, size: 100, items: [LIST_ITEM] })),
  )
  await page.route('**/api/admin/agent-sessions/me', (route) =>
    route.fulfill(ok({ id: 'e-1', name: '验收管理员', status: 'online', activeCount: 1, maxConcurrent: 5 })),
  )
  await page.route(`**/api/admin/agent-sessions/${SESSION_ID}`, (route) =>
    route.fulfill(ok({ ...LIST_ITEM, messages: MESSAGES })),
  )
}

type Rect = { top: number; bottom: number; left: number; right: number; width: number; height: number }
const inputRect = (page: Page): Promise<Rect> =>
  page.locator('textarea').first().evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
  })

for (const viewport of VIEWPORTS) {
  test.describe(`在线接待 · 定高滚动与左栏拉伸 @${viewport.width}×${viewport.height}（issue #9793）`, () => {
    // 视口必须在**加载前**固定（见 layout-height-geometry.spec.ts 的「过渡中的 min-height」）
    test.use({ viewport })
    test.setTimeout(180_000)

    test('消息很多时：页面不滚动、会话区内滚动、输入框固定在底部；左栏可拖动拉伸', async ({ page }) => {
      await mockWorkbench(page)
      await page.goto('/agent-workspace/human-sessions')
      await expect(page.getByTestId('kf-workbench')).toBeVisible({ timeout: 30_000 })

      // 打开「接待中」的会话（30 条消息）
      await page.getByTestId('kf-lane-active').click()
      await page.getByText('王女士', { exact: true }).first().click()
      await expect(page.getByTestId('kf-message-scroll')).toBeVisible()

      const scroller = page.getByTestId('kf-message-scroll')
      const metrics = await scroller.evaluate((el) => ({
        clientHeight: el.clientHeight,
        scrollHeight: el.scrollHeight,
      }))
      // 判据 1：消息确实超出会话区 ⇒ 内部滚动条该出现（否则下面「输入框固定」没有判别力）
      expect(
        metrics.scrollHeight,
        `消息区 scrollHeight ${metrics.scrollHeight} ≤ clientHeight ${metrics.clientHeight}：` +
          '夹具没有撑出滚动，本用例会退化成空断言',
      ).toBeGreaterThan(metrics.clientHeight + 50)

      // 判据 2：页面本身不出现纵向滚动（改前 = 2648px / 视口 900）
      const pageScrollHeight = await page.evaluate(() => document.documentElement.scrollHeight)
      expect(
        pageScrollHeight,
        `页面高 ${pageScrollHeight}px > 视口 ${viewport.height}px + ${PAGE_SCROLL_TOLERANCE}：` +
          '会话内容把整页撑高了（布局外壳又回到 min-h-screen / 消息区缺 min-h-0？）',
      ).toBeLessThanOrEqual(viewport.height + PAGE_SCROLL_TOLERANCE)

      // 判据 3：输入框完整落在视口内（改前 top≈2524，在视口外）
      const before = await inputRect(page)
      expect(before.top).toBeGreaterThanOrEqual(0)
      expect(
        viewport.height - before.bottom,
        `输入框底边距视口底 ${(viewport.height - before.bottom).toFixed(1)}px（应 ≥ ${BOTTOM_GAP_MIN}：不能被顶出视口）`,
      ).toBeGreaterThanOrEqual(BOTTOM_GAP_MIN)

      // 判据 4：在会话区内滚到底 ⇒ 输入框位置**不动**（输入框属于固定层，不随消息滚）
      await scroller.evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
      await expect
        .poll(async () => scroller.evaluate((el) => el.scrollTop))
        .toBeGreaterThan(0)
      const after = await inputRect(page)
      expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(1)

      // 判据 5：左栏可拖动拉伸（真实指针），双击恢复默认 320
      const list = page.getByTestId('kf-session-list')
      const startWidth = (await list.boundingBox())!.width
      expect(startWidth).toBe(320)
      const handle = page.getByTestId('kf-left-resizer')
      const box = (await handle.boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2, { steps: 8 })
      await page.mouse.up()
      const draggedWidth = (await list.boundingBox())!.width
      expect(
        Math.abs(draggedWidth - (startWidth + 100)),
        `拖动 100px 后左栏宽 ${draggedWidth}（期望 ${startWidth + 100}）`,
      ).toBeLessThanOrEqual(DRAG_TOLERANCE)
      // 拖拽不许把页面文字涂蓝（`body.user-select:none` 兜住；headless 里也能量到 Selection）
      expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('')

      await handle.dblclick()
      expect((await list.boundingBox())!.width).toBe(320)
    })
  })
}
