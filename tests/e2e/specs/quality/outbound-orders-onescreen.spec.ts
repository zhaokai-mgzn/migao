// case_ids: UI-173
/**
 * 出库单列表一屏自适应 Batch 8（issue #10243，父单 #10218）。
 *
 * 覆盖 /outbound-orders 三个视图（出库单 / 成品库存 / 仓位管理）：1440×700 框架一屏、
 * 数据区内部滚动；1920×1080 同一份数据下可见行更多；表头吸顶。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20

function makeOutboundOrders(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `core-ck-${i + 1}`,
    outboundNo: `CK-20261220-${String(i + 1).padStart(4, '0')}`,
    bizCategory: 'fabric',
    source: 'manual',
    warehouse: '主仓',
    outboundDate: '2026-12-20',
    status: 'posted',
    totalAmount: 62.5 + i,
    orderId: null,
    orderNo: null,
    itemCount: 1,
    totalQuantity: 5 + i,
    items: [],
  }))
}

function makeFinishedGoods(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    binCode: `A-${String(i + 1).padStart(2, '0')}`,
    orderId: `order-${i + 1}`,
    orderNo: `DD-20261220-${String(i + 1).padStart(4, '0')}`,
    orderItemId: `item-${i + 1}`,
    productName: '遮光布帘',
    quantity: 1,
    unit: 'set',
    status: 'in_stock',
    inboundOrderId: '3f2a9c1e-5b44-4a77-9a0e-2b1f7c9d8e10',
    inboundNo: `RK-20261220-${String(i + 1).padStart(4, '0')}`,
  }))
}

function makeLocations(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: 11 + i,
    warehouseId: 9,
    zoneCode: 'A',
    zoneName: '成品区',
    binCode: `A-${String(i + 1).padStart(2, '0')}`,
    status: 'active',
    occupied: false,
    capacity: 10,
    inStockCount: 0,
    remark: null,
  }))
}

async function mockOutbound(page: Page) {
  await page.route('**/api/admin/outbound-orders**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeOutboundOrders() }),
    }),
  )
  await page.route('**/api/admin/finished-goods**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeFinishedGoods() }),
    }),
  )
  await page.route('**/api/admin/warehouse-locations**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeLocations() }),
    }),
  )
  await page.route('**/api/admin/warehouses**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: [{ id: 1, code: 'MAIN', name: '主仓' }] }),
    }),
  )
}

const CONFIGS = [
  {
    key: 'documents',
    tabTestId: null,
    rowSelector: '[data-testid="outbound-table-scroll"] tbody tr',
    scrollerSelector: '[data-testid="outbound-table-scroll"]',
  },
  {
    key: 'finished',
    tabTestId: 'outbound-tab-finished',
    rowSelector: '[data-testid="outbound-finished-table-scroll"] tbody tr',
    scrollerSelector: '[data-testid="outbound-finished-table-scroll"]',
  },
  {
    key: 'locations',
    tabTestId: 'outbound-tab-locations',
    rowSelector: '[data-testid="warehouse-locations-table-scroll"] tbody tr',
    scrollerSelector: '[data-testid="warehouse-locations-table-scroll"]',
  },
] as const

async function openView(page: Page, cfg: (typeof CONFIGS)[number]) {
  await page.goto('/outbound-orders')
  await expect(page.getByRole('heading', { name: '出库单' })).toBeVisible({ timeout: 30_000 })
  if (cfg.tabTestId) await page.getByTestId(cfg.tabTestId).click()
  await expect(page.locator(cfg.rowSelector)).toHaveCount(ROW_COUNT, { timeout: 20_000 })
  await page.evaluate(() => document.fonts.ready.then(() => null))
  await page.waitForTimeout(500)
  await page.evaluate(() => window.scrollTo(0, 0))
}

async function measure(page: Page, cfg: (typeof CONFIGS)[number]) {
  return page.evaluate(({ rowSelector, scrollerSelector }) => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const rows = Array.from(document.querySelectorAll(rowSelector))
    const scroller = document.querySelector(scrollerSelector)
    const sr = scroller ? scroller.getBoundingClientRect() : null
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollY: window.scrollY,
      title: box(document.querySelector('h1')),
      tabs: box(document.querySelector('[role="tablist"][aria-label="出库单视图"]')),
      tableHead: box(document.querySelector(`${scrollerSelector} thead`)),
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
  }, cfg)
}

async function stickyHeaderCheck(page: Page, scrollerSelector: string) {
  return page.evaluate(async (selector) => {
    const sc = document.querySelector(selector)
    const th = sc?.querySelector('thead th')
    if (!sc || !th) return null
    sc.scrollTop = Math.min(220, Math.max(0, sc.scrollHeight - sc.clientHeight))
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const sr = sc.getBoundingClientRect()
    const tr = th.getBoundingClientRect()
    const result = {
      scrolled: sc.scrollTop,
      headerTop: tr.top - sr.top,
      headerVisible: tr.top >= sr.top - 1 && tr.bottom <= sr.bottom + 1,
    }
    sc.scrollTop = 0
    return result
  }, scrollerSelector)
}

function expectFrame(m: Awaited<ReturnType<typeof measure>>, height: number) {
  expect(m.scrollWidth).toBeLessThanOrEqual(m.viewport.width + 1)
  expect(m.scrollHeight).toBeLessThanOrEqual(height + 1)
  for (const [name, value] of Object.entries({ 标题: m.title, 视图切换: m.tabs, 表头: m.tableHead })) {
    if (!value) throw new Error(`${name}未渲染，无法判定是否在首屏`)
    expect(value.top, `${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

for (const cfg of CONFIGS) {
  test.describe(`outbound ${cfg.key} 列表一屏自适应（issue #10243）`, () => {
    test.use({ viewport: { width: 1440, height: 700 } })
    test.setTimeout(180_000)

    test('1440×700 框架一屏 + 数据区内部滚动，1920×1080 可见行更多', async ({ page }) => {
      await mockOutbound(page)
      await openView(page, cfg)

      const m1440 = await measure(page, cfg)
      await page.screenshot({ path: test.info().outputPath(`outbound-${cfg.key}-1440x700.png`) })
      expectFrame(m1440, 700)
      expect(m1440.rows).toBe(ROW_COUNT)
      if (!m1440.scroller) throw new Error('出库单没有数据区滚动容器')
      expect(m1440.scroller.overflowY).toMatch(/auto|scroll/)
      expect(m1440.visibleRows).toBeGreaterThanOrEqual(2)

      const sticky = await stickyHeaderCheck(page, cfg.scrollerSelector)
      if (sticky && sticky.scrolled > 0) {
        expect(sticky.headerVisible).toBe(true)
        expect(Math.abs(sticky.headerTop)).toBeLessThanOrEqual(2)
      }

      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.waitForTimeout(600)
      const m1920 = await measure(page, cfg)
      await page.screenshot({ path: test.info().outputPath(`outbound-${cfg.key}-1920x1080.png`) })
      expectFrame(m1920, 1080)
      if (!m1920.scroller) throw new Error('出库单没有数据区滚动容器')
      expect(m1920.scroller.clientHeight).toBeGreaterThan(m1440.scroller.clientHeight + 20)
      expect(m1920.rows).toBe(m1440.rows)
      expect(m1920.visibleRows).toBeGreaterThan(m1440.visibleRows)
    })
  })
}
