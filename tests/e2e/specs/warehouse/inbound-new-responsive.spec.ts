// case_ids: UI-161
/**
 * 新增入库单：1440×700 一屏完整展示 + 宽屏两栏铺满（issue #10170）
 *
 * 与 `orders-new-responsive.spec.ts` 同一口径：
 * - 1440×700 / 1280×720：默认态（0 行明细）整页不滚动；单据信息 + 入库明细 + 吸底条都在视口内、
 *   卡片与吸底条不重叠；SkuPicker 按自身容器宽度**上下堆叠**（issue #10551 —— 修前按视口
 *   `lg:` 断点强行并排，两栏各只剩 150~250px，商品名逐字换行、库存文字被挤断）；
 * - 1920×1080：根容器无固定 max-width，主栅格铺满 page-card 内宽且 ≥xl 两栏；
 *   SkuPicker 容器够宽（≥560px）才并排、每栏 ≥250px（issue #10551）；
 * - 始终无横向溢出。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'
import productsListFixture from '../../fixtures/products-list.json'
import productsDetailFixture from '../../fixtures/products-detail.json'

const jsonOk = (data: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ success: true, code: 200, data }),
})

async function mockInboundNewApis(page: Page) {
  await page.route('**/api/auth/refresh', (route) =>
    route.fulfill(jsonOk({ accessToken: 'e2e-token', refreshToken: 'e2e-refresh' })),
  )
  await page.route('**/api/admin/**', (route) => route.fulfill(jsonOk(null)))
  await page.route('**/api/admin/warehouses**', (route) =>
    route.fulfill(
      jsonOk([
        { id: 1, name: '主仓', warehouseType: 'material', isDefault: true },
        { id: 2, name: '成品仓', warehouseType: 'finished', isDefault: false },
      ]),
    ),
  )
  await page.route('**/api/admin/products**', (route) => {
    const url = route.request().url()
    if (/\/products\/[^/?]+/.test(url)) return route.fulfill(jsonOk((productsDetailFixture as any).data))
    return route.fulfill(jsonOk((productsListFixture as any).data))
  })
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
  panes: { product: Box | null; sku: Box | null }
}

async function readGeometry(page: Page): Promise<LayoutGeometry> {
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }
    const layout = document.querySelector('[data-testid="inbound-new-layout"]')
    const cards = layout
      ? Array.from(layout.children).filter((el) => el.classList.contains('shadow-card'))
      : []
    const root = layout?.parentElement ?? null
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      pageCard: box(document.querySelector('[data-testid="page-card"]')),
      root: box(root),
      rootMaxWidth: root ? getComputedStyle(root).maxWidth : null,
      layout: box(layout),
      bar: box(document.querySelector('[data-testid="inbound-create-summary-bar"]')),
      cards: cards.map((el) => ({
        title: el.querySelector('h2')?.textContent?.trim() ?? '',
        box: box(el),
      })),
      panes: {
        product: box(document.querySelector('[data-testid="inbound-product-pane"]')),
        sku: box(document.querySelector('[data-testid="inbound-sku-pane"]')),
      },
    }
  })
}

async function openInboundNew(page: Page) {
  await mockInboundNewApis(page)
  await page.goto('/inbound-orders/new')
  await expect(page.getByRole('heading', { name: '新增入库单' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('heading', { name: '单据信息' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '入库明细' })).toBeVisible()
  await expect(page.getByTestId('inbound-new-layout')).toBeVisible()
  await expect(page.getByTestId('inbound-create-summary-bar')).toBeVisible()
  await page.evaluate(() => document.fonts.ready.then(() => null))
}

/** 卡片几何必须真的拿到（缺失时直接抛，避免把「元素没渲染」降级成「存在性断言」） */
function requireBox(card: { title: string; box: Box | null }): Box {
  if (!card.box) throw new Error(`${card.title} 卡片未渲染（geometry probe 找不到元素）`)
  return card.box
}

const FIT_VIEWPORTS = [
  { width: 1440, height: 700 },
  { width: 1280, height: 720 },
] as const

for (const viewport of FIT_VIEWPORTS) {
  test.describe(`新增入库单默认态 @${viewport.width}×${viewport.height}（issue #10170）`, () => {
    test.use({ viewport })
    test.setTimeout(180_000)

    test('整页不滚动；单据信息 / 入库明细 / 吸底条都在视口内且不重叠', async ({ page }) => {
      await openInboundNew(page)
      const g = await readGeometry(page)

      expect(g.rootMaxWidth, '根容器被固定 max-width 卡住（应无宽度上限）').toBe('none')
      expect(g.scrollWidth, '出现横向溢出').toBeLessThanOrEqual(g.viewport.width + 1)

      expect(g.cards.map((c) => c.title)).toEqual(['单据信息', '入库明细'])
      const cardBoxes = g.cards.map(requireBox)
      for (const [i, card] of g.cards.entries()) {
        const box = cardBoxes[i]
        expect(box.top).toBeGreaterThanOrEqual(0)
        expect(box.bottom, `${card.title} 被顶出视口`).toBeLessThanOrEqual(g.viewport.height + 1)
      }

      if (!g.bar) throw new Error('吸底汇总条未渲染（geometry probe 找不到 inbound-create-summary-bar）')
      const bar = g.bar
      const maxCardBottom = Math.max(...cardBoxes.map((box) => box.bottom))
      expect(
        maxCardBottom,
        `卡片底部 ${maxCardBottom.toFixed(1)} 与吸底条顶部 ${bar.top.toFixed(1)} 重叠`,
      ).toBeLessThanOrEqual(bar.top + 1)
      expect(bar.bottom).toBeLessThanOrEqual(g.viewport.height + 1)

      // issue #10551：1280~1800px 视口下右栏只有 320~520px，SkuPicker 必须按容器宽度
      // **上下堆叠**（不是视口断点)，堆叠后每块面板占满右栏卡片内宽、不再被挤成过窄双栏。
      if (!g.panes.product || !g.panes.sku) {
        throw new Error('SkuPicker 两面板未渲染（geometry probe 找不到 inbound-*-pane）')
      }
      const productPane = g.panes.product
      const skuPane = g.panes.sku
      expect(
        skuPane.top,
        '窄容器下「搜索商品 / 勾 SKU」仍并排 ⇒ 两栏被挤窄（issue #10551）',
      ).toBeGreaterThanOrEqual(productPane.bottom - 1)
      expect(
        Math.abs(productPane.width - skuPane.width),
        '堆叠后的两个面板宽度不一致',
      ).toBeLessThanOrEqual(1)
      expect(productPane.width, '堆叠后每个面板应占满右栏卡片内宽').toBeGreaterThan(300)
      const linesCard = cardBoxes[1]
      expect(productPane.left).toBeGreaterThanOrEqual(linesCard.left)
      expect(skuPane.right).toBeLessThanOrEqual(linesCard.right + 1)

      // 一屏断言放在后面：1280×720 的 17px 溢出是 #10392 引入的存量回归（另单 #10552），
      // 它红时不应挡住上面 #10551 的几何判据（新判据要能在 1280 下执行到）。
      expect(
        g.scrollHeight,
        `整页高 ${g.scrollHeight}px > 视口 ${g.viewport.height}px —— 默认态应一屏展示`,
      ).toBeLessThanOrEqual(g.viewport.height + 1)

      await expect(page.getByRole('button', { name: '确认入库' })).toBeVisible()
    })
  })
}

test.describe('新增入库单宽屏 @1920×1080（issue #10170）', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })
  test.setTimeout(180_000)

  test('主区铺满可用宽度；≥xl 两栏并排（不再固定 1280 居中）', async ({ page }) => {
    await openInboundNew(page)
    const g = await readGeometry(page)

    expect(g.rootMaxWidth).toBe('none')
    expect(g.scrollWidth).toBeLessThanOrEqual(g.viewport.width + 1)
    expect(g.scrollHeight).toBeLessThanOrEqual(g.viewport.height + 1)

    if (!g.pageCard) throw new Error('page-card 未渲染（geometry probe 找不到 page-card）')
    if (!g.layout) throw new Error('新增入库单主栅格未渲染（geometry probe 找不到 inbound-new-layout）')
    const pageCard = g.pageCard
    const layout = g.layout
    expect(layout.width, '宽屏下主区未铺满（旧版固定 1280 的回归）').toBeGreaterThan(1280)
    // page-card 边框 2px + 根容器内边距（2xl：p-5 = 20×2 = 40）⇒ 允许 ≤ 48
    expect(pageCard.width - layout.width, '主栅格与 page-card 内宽不一致').toBeLessThanOrEqual(48)

    const [info, lines] = g.cards
    const i = requireBox(info)
    const l = requireBox(lines)
    expect(Math.abs(i.top - l.top), '左右两栏顶部不对齐').toBeLessThanOrEqual(1)
    expect(i.right, '左右两栏发生重叠').toBeLessThanOrEqual(l.left + 1)
    expect(i.width, '左栏应比右栏宽（单据信息 3 列字段）').toBeGreaterThan(l.width)

    // issue #10551：宽屏容器够宽（≥560px）⇒ SkuPicker 两面板并排，且每栏留有可读宽度
    if (!g.panes.product || !g.panes.sku) {
      throw new Error('SkuPicker 两面板未渲染（geometry probe 找不到 inbound-*-pane）')
    }
    const productPane = g.panes.product
    const skuPane = g.panes.sku
    expect(Math.abs(productPane.top - skuPane.top), '宽屏下 SkuPicker 两面板未并排').toBeLessThanOrEqual(1)
    expect(productPane.right, 'SkuPicker 两面板发生重叠').toBeLessThanOrEqual(skuPane.left + 1)
    expect(productPane.width, '宽屏下 SkuPicker 左栏被挤窄').toBeGreaterThanOrEqual(250)
    expect(skuPane.width, '宽屏下 SkuPicker 右栏被挤窄').toBeGreaterThanOrEqual(250)

    if (!g.bar) throw new Error('吸底汇总条未渲染（geometry probe 找不到 inbound-create-summary-bar）')
    expect(g.bar.bottom).toBeLessThanOrEqual(g.viewport.height + 1)
    expect(g.bar.bottom).toBeGreaterThan(g.viewport.height - 100)
  })
})
