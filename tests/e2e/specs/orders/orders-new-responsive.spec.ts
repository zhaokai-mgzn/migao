// case_ids: UI-161
/**
 * 新增订单：1440×700 一屏完整展示 + 宽屏响应式铺满（issue #10170）
 *
 * 用户 2026-12-19 反馈：即使在非常大的屏幕上也要拖拉才能操作、浪费空间；
 * 本机 Apple M1 Retina 逻辑屏 1440×900，浏览器扣掉工具栏后内容区约 1440×700。
 *
 * 判据（真实渲染的几何读数，jsdom 看不见）：
 * 1. 1440×700 / 1280×720 / 1366×768 / 1440×900：默认态（1 个空商品行、物流折叠、
 *    费用明细未展开）整页不滚动；商品信息 / 收货信息 / 加急到货日 / 合计提交条都在视口内，
 *    且卡片与吸底条不重叠。
 * 2. 1920×1080：根容器计算 `max-width: none`（不是旧的 `max-w-[1280px]`），
 *    `orders-new-layout` 铺满 page-card 内宽（旧版会在 1280 就被截断）；
 *    ≥xl 两栏：商品 + 加急在左，收货信息在右，左右列顶部对齐。
 * 3. 始终无横向溢出。
 *
 * mock 数据复用 Record-Replay 夹具（products/processing/customers）；默认态不依赖真实后端。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'
import productsListFixture from '../../fixtures/products-list.json'
import productsDetailFixture from '../../fixtures/products-detail.json'
import processingListFixture from '../../fixtures/processing-list.json'
import customersListFixture from '../../fixtures/customers-list.json'

const jsonOk = (data: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ success: true, code: 200, data }),
})

async function mockOrderNewApis(page: Page) {
  await page.route('**/api/auth/refresh', (route) =>
    route.fulfill(jsonOk({ accessToken: 'e2e-token', refreshToken: 'e2e-refresh' })),
  )
  // 兜底先注册；后注册的具体端点优先（Playwright 路由后进先出）
  await page.route('**/api/admin/**', (route) => route.fulfill(jsonOk(null)))
  await page.route('**/api/admin/products**', (route) => {
    const url = route.request().url()
    if (/\/products\/[^/?]+/.test(url)) return route.fulfill(jsonOk((productsDetailFixture as any).data))
    return route.fulfill(jsonOk((productsListFixture as any).data))
  })
  await page.route('**/api/admin/processing-items**', (route) =>
    route.fulfill(jsonOk((processingListFixture as any).data)),
  )
  await page.route('**/api/admin/customers**', (route) =>
    route.fulfill(jsonOk((customersListFixture as any).data)),
  )
  await page.route('**/api/admin/production/craft-calc-config**', (route) =>
    route.fulfill(jsonOk({ source: 'default', config: { default_formula: 'pleat' } })),
  )
}

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number }
type LayoutGeometry = {
  viewport: { width: number; height: number }
  scrollHeight: number
  scrollWidth: number
  pageCard: Box | null
  root: Box | null
  rootMaxWidth: string | null
  layout: Box | null
  bar: Box | null
  cards: Array<{ title: string; box: Box | null }>
}

async function readGeometry(page: Page): Promise<LayoutGeometry> {
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }
    const layout = document.querySelector('[data-testid="orders-new-layout"]')
    const cards = layout
      ? Array.from(layout.children).filter((el) => el.classList.contains('shadow-card'))
      : []
    const root = document.querySelector('[data-testid="orders-new-root"]')
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      pageCard: box(document.querySelector('[data-testid="page-card"]')),
      root: box(root),
      rootMaxWidth: root ? getComputedStyle(root).maxWidth : null,
      layout: box(layout),
      bar: box(document.querySelector('[data-testid="fee-summary-bar"]')),
      cards: cards.map((el) => ({
        title: el.querySelector('h2')?.textContent?.trim() ?? '',
        box: box(el),
      })),
    }
  })
}

async function openOrderNew(page: Page) {
  await mockOrderNewApis(page)
  await page.goto('/orders/new')
  await expect(page.getByRole('heading', { name: '新增订单' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('共 1 个商品')).toBeVisible()
  await expect(page.getByRole('heading', { name: '加急 / 到货日' })).toBeVisible()
  await expect(page.getByTestId('orders-new-layout')).toBeVisible()
  await expect(page.getByTestId('fee-summary-bar')).toBeVisible()
  await page.evaluate(() => document.fonts.ready.then(() => null))
}

/** 卡片几何必须真的拿到（缺失时直接抛，避免把「元素没渲染」降级成「存在性断言」） */
function requireBox(card: { title: string; box: Box | null }): Box {
  if (!card.box) throw new Error(`${card.title} 卡片未渲染（geometry probe 找不到元素）`)
  return card.box
}

const FIT_VIEWPORTS = [
  { width: 1440, height: 700 }, // 本机 1440×900 逻辑屏，扣浏览器 chrome 后的内容区
  { width: 1280, height: 720 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
] as const

for (const viewport of FIT_VIEWPORTS) {
  test.describe(`新增订单默认态 @${viewport.width}×${viewport.height}（issue #10170）`, () => {
    test.use({ viewport })
    test.setTimeout(180_000)

    test('整页不滚动；四块内容与吸底条都在视口内且不重叠', async ({ page }) => {
      await openOrderNew(page)
      const g = await readGeometry(page)

      expect(g.rootMaxWidth, '根容器被固定 max-width 卡住（应无宽度上限）').toBe('none')
      expect(g.scrollWidth, '出现横向溢出').toBeLessThanOrEqual(g.viewport.width + 1)
      expect(
        g.scrollHeight,
        `整页高 ${g.scrollHeight}px > 视口 ${g.viewport.height}px —— 默认态应一屏展示`,
      ).toBeLessThanOrEqual(g.viewport.height + 1)

      expect(g.cards.map((c) => c.title)).toEqual(['商品信息', '收货信息', '加急 / 到货日'])
      const cardBoxes = g.cards.map(requireBox)
      for (const [i, card] of g.cards.entries()) {
        const box = cardBoxes[i]
        expect(box.top).toBeGreaterThanOrEqual(0)
        expect(box.bottom, `${card.title} 被顶出视口`).toBeLessThanOrEqual(g.viewport.height + 1)
      }

      if (!g.bar) throw new Error('吸底汇总条未渲染（geometry probe 找不到 fee-summary-bar）')
      const bar = g.bar
      const maxCardBottom = Math.max(...cardBoxes.map((box) => box.bottom))
      expect(
        maxCardBottom,
        `卡片底部 ${maxCardBottom.toFixed(1)} 与吸底条顶部 ${bar.top.toFixed(1)} 重叠 —— 底部字段会被盖住`,
      ).toBeLessThanOrEqual(bar.top + 1)
      expect(bar.bottom).toBeLessThanOrEqual(g.viewport.height + 1)

      await expect(page.getByRole('button', { name: '提交订单' })).toBeVisible()
      await expect(page.getByRole('button', { name: '费用明细' })).toBeVisible()
    })
  })
}

test.describe('新增订单宽屏 @1920×1080（issue #10170）', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })
  test.setTimeout(180_000)

  test('主区铺满可用宽度；≥xl 两栏并排（不再固定 1280 居中）', async ({ page }) => {
    await openOrderNew(page)
    const g = await readGeometry(page)

    expect(g.rootMaxWidth, '根容器仍被固定 max-width 卡住').toBe('none')
    expect(g.scrollWidth).toBeLessThanOrEqual(g.viewport.width + 1)
    expect(g.scrollHeight).toBeLessThanOrEqual(g.viewport.height + 1)

    if (!g.pageCard) throw new Error('page-card 未渲染（geometry probe 找不到 page-card）')
    if (!g.layout) throw new Error('下单页主栅格未渲染（geometry probe 找不到 orders-new-layout）')
    const pageCard = g.pageCard
    const layout = g.layout
    // 旧版 `max-w-[1280px] mx-auto` 会把主栅格卡在 ≤1280；现在应大于 1280 并贴合 page-card 内宽
    expect(layout.width, '宽屏下主区未铺满（旧版固定 1280 的回归）').toBeGreaterThan(1280)
    // page-card 边框 2px + 根容器内边距（2xl：p-5 = 20×2 = 40）⇒ 允许 ≤ 48
    expect(pageCard.width - layout.width, '主栅格与 page-card 内宽不一致').toBeLessThanOrEqual(48)

    const [products, receiver, urgency] = g.cards
    const p = requireBox(products)
    const r = requireBox(receiver)
    const u = requireBox(urgency)
    // 左列：商品在上、加急在下；右列：收货信息；两列顶部对齐
    expect(Math.abs(p.left - u.left), '商品与加急不在同一列').toBeLessThanOrEqual(1)
    expect(Math.abs(p.top - r.top), '左右两栏顶部不对齐').toBeLessThanOrEqual(1)
    expect(p.right, '左右两栏发生重叠').toBeLessThanOrEqual(r.left + 1)
    expect(u.top, '加急卡覆盖商品卡').toBeGreaterThanOrEqual(p.bottom - 1)
    expect(r.width, '右栏应比左侧主列窄').toBeLessThan(p.width)

    // 宽屏下底部操作条仍停在视口底部
    if (!g.bar) throw new Error('吸底汇总条未渲染（geometry probe 找不到 fee-summary-bar）')
    expect(g.bar.bottom).toBeLessThanOrEqual(g.viewport.height + 1)
    expect(g.bar.bottom).toBeGreaterThan(g.viewport.height - 100)
  })
})
