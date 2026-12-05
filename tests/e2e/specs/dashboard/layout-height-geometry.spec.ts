// case_ids: UI-033
/**
 * dashboard 布局**高度几何** —— 底部不再有空白带 / 浮球缩小且仍在安全区内（issue #9629）
 *
 * ## 病灶（用户截图 + 实测，2026-12-05）
 *
 * 在线接待 v2 页面底部空出**一整条约 100px 的白带**。归因是两套高度算法各算一次：
 * 页面根 `h-[calc(100vh-180px)]` 把「头部 + 上内边距 + **底部预留**」都扣掉，而那段底部预留
 * （layout `<main>` 的 `pb-24` = 96px）是画在**卡片外面**的 ⇒ 扣两次。
 * 1419×566 视口实测：卡片底边距视口底 **≈98px**。
 *
 * 而 `pb-24` 本身已经冗余：`<main>` 有 `pr-20`（80px 右侧安全区），浮球 `fixed right-6` 宽 40
 * ⇒ 浮球矩形**完全落在右侧安全区内**、与卡片水平不相交 ⇒ 底部不需要再让位。
 *
 * ## 判据（真实渲染的几何读数，jsdom 看不见这些）
 *
 * | # | 判据 | 回归时会怎么红 |
 * |---|---|---|
 * | 1 | 内容不足一屏时，主卡片（`data-testid="page-card"`）底边距视口底 **≤ 32px** | 把 `<main>` 的 `pb-24` 加回去 ⇒ 红（≈98px） |
 * | 2 | 页面根（`data-testid="kf-workbench"`）底边与卡片底边**对齐**（≤ 2px）⇒ 页面根 `flex-1` 真生效 | 页面根退回 `calc(100vh-180px)` ⇒ 红（矮 ≈100px） |
 * | 3 | 浮球宽 **40px**，且浮球矩形与卡片矩形**不相交**（`fab.left ≥ card.right`） | 球放大到与安全区相等/超出 ⇒ 红 |
 *
 * 判据 1/2 在两个视口（1440×900 / 1280×720）各测一次 —— 死数字（`calc(100vh-*px)`）只在某一个
 * 高度上"看着对"，换个窗口就偏；几何关系则与视口无关。
 *
 * ⚠️ 视口必须**在页面加载前**就定好（`test.use({ viewport })`），**不许**加载后再 `setViewportSize`
 * 再立刻量：layout 的列容器带 `transition-all duration-300`，而 `min-height: 100vh` **是可过渡属性**
 * ⇒ 改完视口的最初 ~300ms 内量到的是**过渡中的旧高度**（本单实测踩过：900 视口上量到 720 = 旧视口
 * 的值，误读成「卡片没撑满」，白追了一轮）。
 *
 * ## 边界（照实登记）
 *
 * - 本节跑在 fixture 模式（`E2E_MOCK_AUTH`）下，页面数据是 mock 的空列表 —— 判的是**版式几何**，
 *   不是数据正确性。每类端点必须给**它自己的形态**（列表 `[]` / 单对象 `null`）：把 `kf/stats`
 *   也回成 `{items:[]}` 会让页面渲染期抛错、落到全局「页面加载出错」（几何断言当场失去对象）。
 * - 只覆盖 `(dashboard)` 布局 + 在线接待一页；其它页共用同一条高度链（layout 是同一处）。
 */

import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

/** 两个视口各测一次：死数字只在某一个高度上"看起来对"，几何关系与视口无关 */
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
] as const

/** 卡片底边距视口底的**允许**上限（px）：留出 `pb-4 sm:pb-6`（16/24px）+ 边框的量 */
const MAX_BOTTOM_GAP_PX = 32
/** 页面根与卡片底边允许的偏差（px）：只允许亚像素/边框误差 */
const MAX_EDGE_DELTA_PX = 2
/** 球宽（px）：issue #9629 的口径（用户「参考阿里云的设计，把按钮设计小点」） */
const FAB_WIDTH_PX = 40

/**
 * 兜住本页所有读接口：判的是版式，不是数据。
 *
 * ⚠️ 每类端点必须给**它自己的形态**（列表 `[]` / 单对象 `null`），不能一律回 `{items:[]}` ——
 * 实测：把 `kf/stats` 也回成 `{items:[]}`，页面拿它当 KfStats 解构 ⇒ 渲染期抛错 ⇒ 全局
 * 「页面加载出错」错误边界。`null` = 页面自己支持的「无数据」出口（指标全 `—`）。
 */
async function mockAdminApis(page: Page) {
  const ok = (data: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, code: 200, data }),
  })
  // 顺序要紧：Playwright 里**后注册的 route 优先** ⇒ 兜底先注册，具体端点后注册
  await page.route('**/api/admin/**', (route) => route.fulfill(ok(null)))
  await page.route('**/api/admin/kf/stats**', (route) => route.fulfill(ok(null)))
  await page.route('**/api/admin/kf/sessions**', (route) => route.fulfill(ok([])))
  await page.route('**/api/admin/agent-sessions**', (route) => route.fulfill(ok({ items: [], total: 0 })))
  await page.route('**/api/admin/agent-sessions/me', (route) => route.fulfill(ok(null)))
}

type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number }
type Geometry = {
  card: Rect
  workbench: Rect
  fab: Rect
  viewportHeight: number
}

async function readGeometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const rect = (selector: string) => {
      const el = document.querySelector(selector)
      if (!el) throw new Error(`找不到 ${selector}（判据需同步更新）`)
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    return {
      card: rect('[data-testid="page-card"]'),
      workbench: rect('[data-testid="kf-workbench"]'),
      fab: rect('[data-testid="float-fab-anchor"]'),
      viewportHeight: window.innerHeight,
    }
  })
}

for (const viewport of VIEWPORTS) {
  test.describe(`dashboard 布局高度几何 @${viewport.width}×${viewport.height}（issue #9629）`, () => {
    // 视口必须在**加载前**固定（见文件头「⚠️」：过渡中的 min-height 会给出旧读数）
    test.use({ viewport })
    test.setTimeout(180_000) // 首次进 `(dashboard)` 组要编译，本机负载高时实测 76~151s（同 auth.setup 口径）

    test('在线接待：撑满视口底部 + 浮球 40px 且与卡片不相交', async ({ page }) => {
      // **未捕获异常**要能被读出来（否则「元素没出现」永远只是一句 not found）
      const pageErrors: string[] = []
      page.on('pageerror', (e) => pageErrors.push(e.message))
      page.on('console', (m) => {
        // 资源加载噪声（mock 未覆盖的接口 4xx / aborted）不算页面缺陷，只留真异常
        if (m.type() === 'error' && !m.text().includes('Failed to load resource')) {
          pageErrors.push(m.text())
        }
      })

      await mockAdminApis(page)
      await page.goto('/agent-workspace/human-sessions')
      await expect(page.getByTestId('kf-workbench')).toBeVisible({ timeout: 15_000 })

      const geometry = await readGeometry(page)

      // 判据 1：卡片撑到视口底部（改前 ≈98px 白带）
      const bottomGap = geometry.viewportHeight - geometry.card.bottom
      expect(
        bottomGap,
        `卡片底边距视口底 ${bottomGap.toFixed(1)}px —— > ${MAX_BOTTOM_GAP_PX}px 说明底部又留了一条空白带` +
          '（<main> 的 pb 被改回去了？）',
      ).toBeLessThanOrEqual(MAX_BOTTOM_GAP_PX)
      expect(bottomGap).toBeGreaterThanOrEqual(0)

      // 判据 2：页面根与卡片同底（`h-full` 真生效；改前 `calc(100vh-180px)` 会矮 ≈100px）
      const edgeDelta = Math.abs(geometry.workbench.bottom - geometry.card.bottom)
      expect(
        edgeDelta,
        `页面根底边 ${geometry.workbench.bottom} / 卡片底边 ${geometry.card.bottom} 相差 ${edgeDelta.toFixed(1)}px ` +
          '—— 页面根没用 flex-1 撑满卡片（`h-full` 在非 definite 高度的卡片里解不出来）？',
      ).toBeLessThanOrEqual(MAX_EDGE_DELTA_PX)

      // 判据 3：浮球 40px 小圆钮，且整体落在右侧安全区里（与卡片不相交）
      expect(geometry.fab.width).toBe(FAB_WIDTH_PX)
      expect(geometry.fab.height).toBe(FAB_WIDTH_PX)
      expect(
        geometry.fab.left,
        `浮球左边界 ${geometry.fab.left.toFixed(1)} < 卡片右边界 ${geometry.card.right.toFixed(1)} ⇒ 压住了内容`,
      ).toBeGreaterThanOrEqual(geometry.card.right)

      // 几何全绿但页面在抛异常 ⇒ 假绿，同样判红
      expect(pageErrors, `页面报错：\n${pageErrors.join('\n')}`).toEqual([])
    })
  })
}
