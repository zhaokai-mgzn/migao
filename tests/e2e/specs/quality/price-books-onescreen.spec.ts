// case_ids: UI-181
/**
 * 价格本一屏 + 10 行密度（Batch 13，issue #10272，父单 #10218）。
 *
 * 覆盖 /price-books：选中 SKU 后选品器收起为摘要，三层价格卡各自内部滚动；
 * 1440×700 框架一屏、1440×900 完整可见 ≥10 行、1920×1080 可见更多。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 30
const SKU_ID = '2097126615461462018'

function makeBook() {
  return {
    skuId: SKU_ID,
    protocol: Array.from({ length: ROW_COUNT }, (_, i) => ({
      id: `p-${i + 1}`,
      customer_id: `c-${i + 1}`,
      customer_name: `客户 ${String(i + 1).padStart(2, '0')}`,
      price: 80 + i,
    })),
    vipLevels: Array.from({ length: ROW_COUNT }, (_, i) => ({
      id: `v-${i + 1}`,
      vip_level: `vip${i + 1}`,
      price: 85 + i,
    })),
    tiers: Array.from({ length: ROW_COUNT }, (_, i) => ({
      id: `t-${i + 1}`,
      min_qty: (i + 1) * 10,
      max_qty: (i + 1) * 10 + 9,
      price: 75 + i,
    })),
  }
}

async function mockPriceBooks(page: Page) {
  await page.route('**/api/**', (route) => {
    const url = route.request().url()
    if (url.includes('/api/auth/me')) return route.fallback()
    if (url.includes('/api/admin/products/prod-1')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            id: 'prod-1',
            name: '遮光窗帘布',
            skus: [
              { id: SKU_ID, colorName: '米白', doorWidth: '3.2', stock: 86, price: 30, status: 'active' },
            ],
          },
        }),
      })
    }
    if (url.includes('/api/admin/products')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            items: [{ id: 'prod-1', name: '遮光窗帘布', skuCode: 'HH-01' }],
            total: 1,
            page: 1,
            size: 20,
          },
        }),
      })
    }
    if (url.includes('/api/admin/pricing/books')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: makeBook() }),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: null }),
    })
  })
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const scroller = document.querySelector('[data-testid="price-books-list-protocol"]')
    const sr = scroller ? scroller.getBoundingClientRect() : null
    const rows = scroller ? Array.from(scroller.querySelectorAll('li')) : []
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      title: box(document.querySelector('h1')),
      selected: box(document.querySelector('[data-testid="price-books-selected"]')),
      cards: {
        protocol: box(document.querySelector('[data-testid="price-books-list-protocol"]')),
        vip: box(document.querySelector('[data-testid="price-books-list-vip-level"]')),
        tier: box(document.querySelector('[data-testid="price-books-list-tier"]')),
      },
      scroller: scroller
        ? {
            ...box(scroller),
            clientHeight: scroller.clientHeight,
            scrollHeight: scroller.scrollHeight,
            overflowY: getComputedStyle(scroller).overflowY,
          }
        : null,
      rows: rows.length,
      visibleRows:
        sr === null
          ? 0
          : rows.filter((row) => {
              const r = row.getBoundingClientRect()
              return r.top >= sr.top - 1 && r.bottom <= sr.bottom + 1
            }).length,
    }
  })
}

async function headerStaysOnScroll(page: Page) {
  return page.evaluate(async () => {
    const ul = document.querySelector('[data-testid="price-books-list-protocol"]')
    const card = ul?.closest('.rounded-lg') ?? ul?.parentElement
    const h2 = card?.querySelector('h2')
    if (!ul || !h2) return null
    const before = h2.getBoundingClientRect().top
    ul.scrollTop = Math.min(200, Math.max(0, ul.scrollHeight - ul.clientHeight))
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const after = h2.getBoundingClientRect().top
    const scrolled = ul.scrollTop
    ul.scrollTop = 0
    return { scrolled, before, after }
  })
}

function expectFrame(m: Awaited<ReturnType<typeof measure>>, height: number) {
  expect(m.scrollWidth).toBeLessThanOrEqual(m.viewport.width + 1)
  expect(m.scrollHeight).toBeLessThanOrEqual(height + 1)
  for (const [name, value] of Object.entries({
    标题: m.title,
    已选摘要: m.selected,
    协议价: m.cards.protocol,
    等级价: m.cards.vip,
    阶梯价: m.cards.tier,
  })) {
    if (!value) throw new Error(`${name}未渲染，无法判定是否在首屏`)
    expect(value.top, `${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

test.describe('price-books 列表一屏自适应（issue #10272）', () => {
  test.use({ viewport: { width: 1440, height: 700 } })
  test.setTimeout(180_000)

  test('1440×700 框架一屏，1440×900 完整可见至少 10 行，1920×1080 更多', async ({ page }) => {
    await mockPriceBooks(page)
    await page.goto('/price-books')
    await expect(page.getByRole('heading', { name: '价格本' })).toBeVisible({ timeout: 30_000 })

    // 选品器：搜商品 → 点商品 → 单选 SKU（真实路径，不直接注入状态）
    await page.getByRole('button', { name: /遮光窗帘布/ }).click()
    await page.getByRole('radio').first().click()
    await expect(page.locator('[data-testid="price-books-list-protocol"] > li')).toHaveCount(ROW_COUNT, {
      timeout: 20_000,
    })
    await expect(page.locator('[data-testid="price-books-product-search-error"]')).toHaveCount(0)

    await page.evaluate(() => document.fonts.ready.then(() => null))
    await page.waitForTimeout(500)

    const m700 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('price-books-1440x700.png') })
    expectFrame(m700, 700)
    await expect(page.locator('[data-testid="price-books-change-sku"]')).toBeVisible()
    expect(m700.rows).toBe(ROW_COUNT)
    if (!m700.scroller) throw new Error('价格本没有数据区滚动容器')
    expect(m700.scroller.overflowY).toMatch(/auto|scroll/)
    expect(m700.scroller.scrollHeight).toBeGreaterThan(m700.scroller.clientHeight + 1)

    const header = await headerStaysOnScroll(page)
    if (!header) throw new Error('价格本找不到分层标题，无法判定标题固定')
    if (header.scrolled > 0) {
      expect(Math.abs(header.after - header.before)).toBeLessThanOrEqual(1)
    }

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m900 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('price-books-1440x900.png') })
    expectFrame(m900, 900)
    if (!m900.scroller) throw new Error('价格本没有数据区滚动容器')
    expect(m900.visibleRows, '1440×900 完整可见行不足 10 行').toBeGreaterThanOrEqual(10)

    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m1080 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('price-books-1920x1080.png') })
    expectFrame(m1080, 1080)
    expect(m1080.rows).toBe(m900.rows)
    expect(m1080.visibleRows).toBeGreaterThan(m900.visibleRows)
  })
})
