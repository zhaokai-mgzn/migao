// case_ids: UI-176
/**
 * 库存明细列表一屏 + 10 行密度（Batch 9，issue #10254，父单 #10218）。
 *
 * 覆盖 /stock-ledger 的库存流水 / 批次余量两个视图：1440×700 框架一屏、数据区内部滚动、
 * 表头吸顶；1440×900 完整可见 ≥10 行；1920×1080 可见更多。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20
const PAGE_SIZE = 20

function makeFlow(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    productId: 'prod-1',
    skuId: 12,
    skuCode: `HZ-${String(i + 1).padStart(3, '0')}-米白`,
    delta: i % 2 === 0 ? '67.0' : '-20.0',
    beforeQty: '0.0',
    afterQty: '67.0',
    reason: i % 2 === 0 ? 'inbound' : 'production',
    refNo: `RK-20261220-${String(i + 1).padStart(4, '0')}`,
    note: null,
    unitCost: '24.80',
    costAmount: '1661.60',
    avgCostBefore: null,
    avgCostAfter: '24.80',
    operator: 'zhangsan',
    createdAt: '2026-12-20T10:00:00+08:00',
  }))
}

function makeBatches(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    batchId: 11 + i,
    batchNo: `PC-20261220-${String(i + 1).padStart(4, '0')}`,
    productId: 'prod-1',
    skuId: 12,
    skuCode: `HZ-${String(i + 1).padStart(3, '0')}-米白`,
    inboundNo: `RK-20261220-${String(i + 1).padStart(4, '0')}`,
    dyeLot: `G-${String(i + 1).padStart(2, '0')}`,
    receivedDate: '2026-12-20',
    unitCost: '24.80',
    inboundMeters: '67.0',
    consumedMeters: '20.0',
    remainingMeters: '46.5',
  }))
}

const PRODUCTS = {
  success: true,
  data: { items: [{ id: 'prod-1', name: '遮光窗帘布料 米白' }], total: 1, page: 1, size: PAGE_SIZE },
}

async function mockLedger(page: Page) {
  const hits = { flow: 0, batchPage: 0 }
  await page.route('**/api/**', (route) =>
    route.request().url().includes('/api/auth/me')
      ? route.fallback()
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null }) }),
  )
  await page.route('**/api/admin/products**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PRODUCTS) }),
  )
  await page.route('**/api/admin/stock-ledger**', (route) => {
    hits.flow += 1
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { items: makeFlow(), total: ROW_COUNT, page: 1, size: PAGE_SIZE },
      }),
    })
  })
  await page.route('**/api/admin/batch-stock/batches**', (route) => {
    hits.batchPage += 1
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { items: makeBatches(), total: ROW_COUNT, page: 1, size: PAGE_SIZE },
      }),
    })
  })
  return hits
}

const CONFIGS = [
  {
    key: 'flow',
    tabTestId: null,
    rowSelector: '[data-testid="stock-ledger-row"]',
    scrollerSelector: '[data-testid="stock-ledger-flow-scroll"]',
    totalSelector: '[data-testid="ledger-total"]',
  },
  {
    key: 'batch',
    tabTestId: 'view-batch',
    rowSelector: '[data-testid="batch-row"]',
    scrollerSelector: '[data-testid="stock-ledger-batch-scroll"]',
    totalSelector: '[data-testid="batch-total"]',
  },
] as const

async function openView(page: Page, cfg: (typeof CONFIGS)[number]) {
  await page.goto('/stock-ledger')
  await expect(page.getByRole('heading', { name: /库存明细/ })).toBeVisible({ timeout: 30_000 })
  if (cfg.tabTestId) await page.getByTestId(cfg.tabTestId).click()
  await expect(page.locator(cfg.rowSelector)).toHaveCount(ROW_COUNT, { timeout: 20_000 })
  await page.evaluate(() => document.fonts.ready.then(() => null))
  await page.waitForTimeout(500)
  await page.evaluate(() => window.scrollTo(0, 0))
}

async function measure(page: Page, cfg: (typeof CONFIGS)[number]) {
  return page.evaluate(({ rowSelector, scrollerSelector, totalSelector }) => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const rows = Array.from(document.querySelectorAll(rowSelector)).filter(
      (row) => row.querySelectorAll('td').length >= 2,
    )
    const scroller = document.querySelector(scrollerSelector)
    const sr = scroller ? scroller.getBoundingClientRect() : null
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollY: window.scrollY,
      title: box(document.querySelector('h1')),
      tabs: box(document.querySelector('[role="tablist"][aria-label="库存明细视图"]')),
      filter: box(document.querySelector('[aria-label="搜索商品"]')),
      tableHead: box(document.querySelector(`${scrollerSelector} thead`)),
      total: box(document.querySelector(totalSelector)),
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

async function stickyHeaderCheck(page: Page, cfg: (typeof CONFIGS)[number]) {
  return page.evaluate(async (selector) => {
    const sc = document.querySelector(selector)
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
  }, cfg.scrollerSelector)
}

function expectFrame(m: Awaited<ReturnType<typeof measure>>, height: number) {
  expect(m.scrollWidth).toBeLessThanOrEqual(m.viewport.width + 1)
  expect(m.scrollHeight).toBeLessThanOrEqual(height + 1)
  for (const [name, value] of Object.entries({ 标题: m.title, 视图切换: m.tabs, 筛选: m.filter, 表头: m.tableHead, 分页: m.total })) {
    if (!value) throw new Error(`${name}未渲染，无法判定是否在首屏`)
    expect(value.top, `${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

for (const cfg of CONFIGS) {
  test.describe(`stock-ledger ${cfg.key} 列表一屏自适应（issue #10254）`, () => {
    test.use({ viewport: { width: 1440, height: 700 } })
    test.setTimeout(180_000)

    test('1440×700 框架一屏，1440×900 完整可见至少 10 行，1920×1080 更多', async ({ page }) => {
      await mockLedger(page)
      await openView(page, cfg)

      const m700 = await measure(page, cfg)
      await page.screenshot({ path: test.info().outputPath(`stock-ledger-${cfg.key}-1440x700.png`) })
      expectFrame(m700, 700)
      expect(m700.rows).toBe(ROW_COUNT)
      if (!m700.scroller) throw new Error('库存明细没有数据区滚动容器')
      expect(m700.scroller.overflowY).toMatch(/auto|scroll/)
      expect(m700.scroller.scrollHeight).toBeGreaterThan(m700.scroller.clientHeight + 1)

      const sticky = await stickyHeaderCheck(page, cfg)
      if (!sticky) throw new Error('库存明细找不到表头，无法判定吸顶')
      if (sticky.scrolled > 0) {
        expect(sticky.headerVisible).toBe(true)
        expect(Math.abs(sticky.headerTop)).toBeLessThanOrEqual(2)
      }

      await page.setViewportSize({ width: 1440, height: 900 })
      await page.waitForTimeout(600)
      await page.evaluate(() => window.scrollTo(0, 0))
      const m900 = await measure(page, cfg)
      await page.screenshot({ path: test.info().outputPath(`stock-ledger-${cfg.key}-1440x900.png`) })
      expectFrame(m900, 900)
      if (!m900.scroller) throw new Error('库存明细没有数据区滚动容器')
      expect(m900.visibleRows, '1440×900 完整可见行不足 10 行').toBeGreaterThanOrEqual(10)

      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.waitForTimeout(600)
      await page.evaluate(() => window.scrollTo(0, 0))
      const m1080 = await measure(page, cfg)
      await page.screenshot({ path: test.info().outputPath(`stock-ledger-${cfg.key}-1920x1080.png`) })
      expectFrame(m1080, 1080)
      expect(m1080.rows).toBe(m900.rows)
      expect(m1080.visibleRows).toBeGreaterThan(m900.visibleRows)
    })
  })
}
