// case_ids: UI-167
/**
 * 核心列表一屏自适应 Batch 3（issue #10229，父单 #10218）。
 *
 * 覆盖 /production（作业单）与 /shipments（发货单）：1440×700 页面框架一屏、
 * 数据区内部滚动；1920×1080 同一份数据下数据区更高、完整可见行更多；
 * 两页筛选入口默认收起。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20

function makeProcessingOrders(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `core-po-${i + 1}`,
    orderId: `core-order-${i + 1}`,
    orderNo: `MG20261220${String(i + 1).padStart(4, '0')}`,
    processingOrderNo: `JG-20261220-${String(i + 1).padStart(4, '0')}`,
    customerName: `客户${String(i + 1).padStart(2, '0')}`,
    status: 'in_processing',
    items: [{ productName: '布帘', colorName: '米白', quantity: 3, unit: '米' }],
  }))
}

function makeShipments(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `core-shipment-${i + 1}`,
    shipmentNo: `FH-20261220-${String(i + 1).padStart(4, '0')}`,
    orderId: `core-order-${i + 1}`,
    orderNo: `MG20261220${String(i + 1).padStart(4, '0')}`,
    customerName: `客户${String(i + 1).padStart(2, '0')}`,
    source: 'worker_photo',
    packedAt: '2026-12-20T10:00:00+08:00',
    shippedAt: '2026-12-20T12:00:00+08:00',
    shippedByWorkerName: '小王',
    trackingNo: 'SF1234567890',
    logisticsCompany: '顺丰',
    itemCount: 2,
    shippedTotals: { set_count: 2, roll_count: 0, by_unit: { 米: 12.5 } },
  }))
}

async function mockBatch3(page: Page) {
  await page.route('**/api/admin/processing-orders*', (route) => {
    if (route.request().method() !== 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null }) })
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeProcessingOrders() }),
    })
  })
  await page.route('**/api/admin/production/orders/*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data: null }),
  }))
  await page.route('**/api/admin/shipments*', (route) => {
    if (route.request().method() !== 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null }) })
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeShipments() }),
    })
  })
}

type Config = {
  key: string
  path: string
  heading: string
  rowCount: number
  scrollerSelector: string
  hasPagination: boolean
}

const CONFIGS: Config[] = [
  {
    key: 'production',
    path: '/production',
    heading: '作业单',
    rowCount: ROW_COUNT,
    scrollerSelector: '[data-testid="production-table-scroll"]',
    hasPagination: true,
  },
  {
    key: 'shipments',
    path: '/shipments',
    heading: '发货单',
    rowCount: ROW_COUNT,
    scrollerSelector: '[data-testid="shipments-table-scroll"]',
    hasPagination: false,
  },
]

async function openList(page: Page, c: Config) {
  await page.setViewportSize({ width: 1440, height: 700 })
  await page.goto(c.path)
  await expect(page.getByRole('heading', { name: c.heading })).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('table tbody tr')).toHaveCount(c.rowCount, { timeout: 20_000 })
  await page.evaluate(() => document.fonts.ready.then(() => null))
  await page.waitForTimeout(500)
  await page.evaluate(() => window.scrollTo(0, 0))
}

async function measure(page: Page, c: Config) {
  return page.evaluate((cfg) => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const rows = Array.from(document.querySelectorAll('table tbody tr')).filter(
      (row) => row.querySelectorAll('td').length >= 2,
    )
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
      searchToggle: box(toggle),
      searchToggleExpanded: toggle ? toggle.getAttribute('aria-expanded') : null,
      tableHead: box(document.querySelector('table thead')),
      pagination: cfg.hasPagination ? box(document.querySelector('[data-testid="pagination-total"]')) : null,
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

async function stickyHeaderCheck(page: Page, c: Config) {
  return page.evaluate(async (cfg) => {
    const sc = document.querySelector(cfg.scrollerSelector)
    const th = sc?.querySelector('thead th')
    if (!sc || !th) return null
    sc.scrollTop = Math.min(220, Math.max(0, sc.scrollHeight - sc.clientHeight))
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const scRect = sc.getBoundingClientRect()
    const thRect = th.getBoundingClientRect()
    const result = {
      scrolled: sc.scrollTop,
      headerTop: thRect.top - scRect.top,
      headerVisible: thRect.top >= scRect.top - 1 && thRect.bottom <= scRect.bottom + 1,
    }
    sc.scrollTop = 0
    return result
  }, c)
}

function expectFrame(m: Awaited<ReturnType<typeof measure>>, height: number, c: Config) {
  expect(m.scrollWidth, `${c.key} 出现横向溢出`).toBeLessThanOrEqual(m.viewport.width + 1)
  expect(m.scrollHeight, `${c.key} 出现整页纵向滚动`).toBeLessThanOrEqual(height + 1)
  for (const [name, value] of Object.entries({
    标题: m.title,
    筛选入口: m.searchToggle,
    表头: m.tableHead,
    ...(c.hasPagination ? { 分页: m.pagination } : {}),
  })) {
    if (!value) throw new Error(`${c.key} ${name} 未渲染，无法判定是否在首屏`)
    expect(value.top, `${c.key} ${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${c.key} ${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

for (const c of CONFIGS) {
  test.describe(`${c.key} 列表一屏自适应（issue #10229）`, () => {
    test.use({ viewport: { width: 1440, height: 700 } })
    test.setTimeout(180_000)

    test('1440×700 框架一屏 + 数据区内部滚动，1920×1080 可见行更多', async ({ page }) => {
      await mockBatch3(page)
      await openList(page, c)

      const m1440 = await measure(page, c)
      await page.screenshot({ path: test.info().outputPath(`${c.key}-1440x700.png`) })
      expect(m1440.scrollY).toBe(0)
      expectFrame(m1440, 700, c)
      expect(m1440.rows, '没有渲染完整的行夹具').toBe(c.rowCount)
      expect(m1440.searchToggleExpanded, '筛选区应默认收起').toBe('false')
      if (!m1440.scroller) throw new Error(`${c.key} 找不到数据区滚动容器`)
      expect(m1440.scroller.overflowY, `${c.key} 数据区未纵向可滚`).toMatch(/auto|scroll/)
      if (m1440.rows > m1440.visibleRows) {
        expect(m1440.scroller.scrollHeight, `${c.key} 数据区没有发生内部滚动`).toBeGreaterThan(
          m1440.scroller.clientHeight + 1,
        )
      }
      expect(m1440.visibleRows).toBeGreaterThanOrEqual(2)

      const sticky = await stickyHeaderCheck(page, c)
      if (!sticky) throw new Error(`${c.key} 找不到表头，无法判定吸顶`)
      if (sticky.scrolled > 0) {
        expect(sticky.headerVisible, `${c.key} 滚动后表头不可见`).toBe(true)
        expect(Math.abs(sticky.headerTop), `${c.key} 表头未吸顶`).toBeLessThanOrEqual(2)
      }

      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.waitForTimeout(600)
      await page.evaluate(() => window.scrollTo(0, 0))
      const m1920 = await measure(page, c)
      await page.screenshot({ path: test.info().outputPath(`${c.key}-1920x1080.png`) })
      expectFrame(m1920, 1080, c)
      if (!m1920.scroller) throw new Error(`${c.key} 找不到数据区滚动容器`)
      expect(m1920.scroller.clientHeight, '1920 数据区未变高').toBeGreaterThan(
        m1440.scroller.clientHeight + 20,
      )
      expect(m1920.rows, '1920 不是同一份数据').toBe(m1440.rows)
      expect(m1920.visibleRows, '1920 完整可见行数没有更多').toBeGreaterThan(m1440.visibleRows)
    })
  })
}
