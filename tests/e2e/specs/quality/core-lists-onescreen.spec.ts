// case_ids: UI-165, UI-175
/**
 * 核心列表一屏自适应（issue #10225，父单 #10218）。
 *
 * 覆盖 /orders 与 /products：1440×700 页面框架一屏、数据区内部滚动；
 * 1920×1080 同一份数据下数据区完整可见行数更多；筛选入口默认收起。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20

function makeOrders(count = ROW_COUNT) {
  const statuses = ['pending_payment', 'pending_shipment', 'shipped', 'completed']
  return Array.from({ length: count }, (_, i) => ({
    id: `core-order-${i + 1}`,
    orderNo: `20261220${String(i + 1).padStart(9, '0')}`,
    customerName: `客户${String(i + 1).padStart(2, '0')}`,
    customerPhone: '13900000000',
    customerAddress: '测试地址',
    totalAmount: 1000 + i,
    actualAmount: 1000 + i,
    status: statuses[i % statuses.length],
    createdAt: '2026-12-20T01:06:00Z',
    items: [{
      id: `item-${i + 1}`,
      productId: `product-${i + 1}`,
      productName: '测试商品',
      productCode: `CL-${String(i + 1).padStart(3, '0')}`,
      color: '灰色',
      specification: '门幅2.8米',
      quantity: 1,
      unitPrice: 1000,
      amount: 1000,
      subtotal: 1000,
    }],
    processingItems: [],
  }))
}

function makeProducts(count = ROW_COUNT) {
  const statuses = ['on_sale', 'off_sale']
  return Array.from({ length: count }, (_, i) => ({
    id: `core-product-${i + 1}`,
    name: `测试商品${String(i + 1).padStart(2, '0')}`,
    skuCode: `CL-${String(i + 1).padStart(3, '0')}`,
    images: [],
    colorCount: 1,
    stock: 100,
    salesCount: 10,
    salesAmount: 1000,
    status: statuses[i % statuses.length],
    createdAt: '2026-12-20T01:06:00Z',
    price: 199,
    unit: '米',
    categoryId: 'c1',
  }))
}

async function mockCoreLists(page: Page) {
  await page.route('**/api/admin/orders*', (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 200,
        data: { items: makeOrders(), total: ROW_COUNT, page: 1, size: ROW_COUNT },
      }),
    })
  })
  await page.route('**/api/admin/products*', (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 200,
        data: { items: makeProducts(), total: ROW_COUNT, page: 1, size: ROW_COUNT },
      }),
    })
  })
}

type Key = 'orders' | 'products'

const CONFIG: Record<Key, {
  path: string
  heading: string
  rowSelector: string
  scrollerSelector: string
  paginationSelector: string
  hasTabs: boolean
}> = {
  orders: {
    path: '/orders',
    heading: '销售订单',
    rowSelector: '[data-testid^="order-row-"]',
    scrollerSelector: '[data-testid="orders-table-scroll"]',
    paginationSelector: '[data-testid="orders-pagination"]',
    hasTabs: true,
  },
  products: {
    path: '/products?size=20',
    heading: '商品管理',
    rowSelector: 'tbody tr',
    scrollerSelector: '[data-testid="products-table-scroll"]',
    paginationSelector: '[data-testid="pagination-total"]',
    hasTabs: false,
  },
}

async function openList(page: Page, key: Key) {
  const c = CONFIG[key]
  await page.setViewportSize({ width: 1440, height: 700 })
  await page.goto(c.path)
  await expect(page.getByRole('heading', { name: c.heading })).toBeVisible({ timeout: 30_000 })
  await expect(page.locator(c.rowSelector)).toHaveCount(ROW_COUNT, { timeout: 20_000 })
  await page.evaluate(() => document.fonts.ready.then(() => null))
  await page.waitForTimeout(500)
  await page.evaluate(() => window.scrollTo(0, 0))
}

async function measure(page: Page, key: Key) {
  const c = CONFIG[key]
  return page.evaluate((cfg) => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const rows = Array.from(document.querySelectorAll(cfg.rowSelector))
    const scroller = document.querySelector(cfg.scrollerSelector)
    const scrollerRect = scroller ? scroller.getBoundingClientRect() : null
    const visibleRows = scrollerRect
      ? rows.filter((row) => {
          const r = row.getBoundingClientRect()
          return r.top >= scrollerRect.top - 1 && r.bottom <= scrollerRect.bottom + 1
        }).length
      : 0
    const toggle = document.querySelector('[data-testid="search-panel-toggle"]')
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollY: window.scrollY,
      title: box(document.querySelector('h1')),
      tabs: cfg.hasTabs
        ? box(Array.from(document.querySelectorAll('button')).find((b) => (b.innerText || '').trim() === '全部')?.parentElement || null)
        : null,
      searchToggle: box(toggle),
      searchToggleExpanded: toggle ? toggle.getAttribute('aria-expanded') : null,
      tableHead: box(document.querySelector('table thead')),
      pagination: box(document.querySelector(cfg.paginationSelector)),
      scroller: scroller
        ? {
            ...box(scroller),
            clientHeight: scroller.clientHeight,
            scrollHeight: scroller.scrollHeight,
            overflowY: getComputedStyle(scroller).overflowY,
          }
        : null,
      rows: rows.length,
      visibleRows,
    }
  }, c)
}

function expectFrame(m: Awaited<ReturnType<typeof measure>>, height: number, key: Key) {
  expect(m.scrollWidth, `${key} 出现横向溢出`).toBeLessThanOrEqual(m.viewport.width + 1)
  expect(m.scrollHeight, `${key} 出现整页纵向滚动`).toBeLessThanOrEqual(height + 1)
  for (const [name, value] of Object.entries({
    标题: m.title,
    筛选入口: m.searchToggle,
    表头: m.tableHead,
    分页: m.pagination,
    ...(CONFIG[key].hasTabs ? { 状态Tab: m.tabs } : {}),
  })) {
    if (!value) throw new Error(`${key} ${name} 未渲染，无法判定是否在首屏`)
    expect(value.top, `${key} ${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${key} ${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

for (const key of ['orders', 'products'] as const) {
  test.describe(`${key} 列表一屏自适应（issue #10225）`, () => {
    test.use({ viewport: { width: 1440, height: 700 } })
    test.setTimeout(180_000)

    test('1440×700 框架一屏 + 数据区内部滚动，1920×1080 可见行更多', async ({ page }) => {
      await mockCoreLists(page)
      await openList(page, key)

      const m1440 = await measure(page, key)
      await page.screenshot({ path: test.info().outputPath(`${key}-1440x700.png`) })
      expect(m1440.scrollY).toBe(0)
      expectFrame(m1440, 700, key)
      expect(m1440.rows, '没有渲染完整的 20 行夹具').toBe(ROW_COUNT)
      expect(m1440.searchToggleExpanded, '筛选区应默认收起').toBe('false')
      if (!m1440.scroller) throw new Error(`${key} 找不到数据区滚动容器`)
      expect(m1440.scroller.overflowY, `${key} 数据区未纵向可滚`).toMatch(/auto|scroll/)
      expect(m1440.scroller.scrollHeight, `${key} 数据区没有发生内部滚动`).toBeGreaterThan(
        m1440.scroller.clientHeight + 1,
      )
      expect(m1440.visibleRows).toBeGreaterThanOrEqual(2)

      // 数据区滚动后表头仍吸顶（issue #10225）
      const sticky = await page.evaluate(async (selector) => {
        const sc = document.querySelector(selector)
        const th = sc?.querySelector('thead th')
        if (!sc || !th) return null
        sc.scrollTop = 220
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
        const scRect = sc.getBoundingClientRect()
        const thRect = th.getBoundingClientRect()
        const result = {
          after: sc.scrollTop,
          headerTop: thRect.top - scRect.top,
          headerVisible: thRect.top >= scRect.top - 1 && thRect.bottom <= scRect.bottom + 1,
        }
        sc.scrollTop = 0
        return result
      }, CONFIG[key].scrollerSelector)
      if (!sticky) throw new Error(`${key} 找不到表头，无法判定吸顶`)
      expect(sticky.after, `${key} 数据区未滚动`).toBeGreaterThan(0)
      expect(sticky.headerVisible, `${key} 滚动后表头不可见`).toBe(true)
      expect(Math.abs(sticky.headerTop), `${key} 表头未吸顶`).toBeLessThanOrEqual(2)

      // issue #10248：至少 10 行可见（1440×900 常用笔记本高度）。改前订单约 3 行、商品按密集度重测。
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.waitForTimeout(600)
      await page.evaluate(() => window.scrollTo(0, 0))
      const m900 = await measure(page, key)
      await page.screenshot({ path: test.info().outputPath(`${key}-1440x900.png`) })
      expect(m900.visibleRows, `${key} 1440×900 完整可见行不足 10 行`).toBeGreaterThanOrEqual(10)

      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.waitForTimeout(600)
      await page.evaluate(() => window.scrollTo(0, 0))
      const m1920 = await measure(page, key)
      await page.screenshot({ path: test.info().outputPath(`${key}-1920x1080.png`) })
      expectFrame(m1920, 1080, key)
      if (!m1920.scroller) throw new Error(`${key} 找不到数据区滚动容器`)
      expect(m1920.scroller.clientHeight, '1920 数据区未变高').toBeGreaterThan(
        m1440.scroller.clientHeight + 20,
      )
      expect(m1920.rows, '1920 不是同一份数据').toBe(m1440.rows)
      expect(m1920.visibleRows, '1920 完整可见行数没有更多').toBeGreaterThan(m1440.visibleRows)
    })
  })
}
