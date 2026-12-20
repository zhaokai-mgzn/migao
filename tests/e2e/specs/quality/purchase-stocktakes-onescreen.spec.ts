// case_ids: UI-171
/**
 * 采购单 / 盘点单列表一屏自适应 Batch 6（issue #10237，父单 #10218）。
 *
 * 覆盖 /purchase-orders 与 /stocktakes：1440×700 页面框架一屏、数据区内部滚动；
 * 1920×1080 同一份数据下可见行更多；盘点单选中明细后列表与明细双卡同屏、各自滚动。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20

function makeSuppliers() {
  return [{ id: 'sup-1', name: '杭州染整一厂', status: 'active' }]
}

function makePurchaseOrders(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `core-po-${i + 1}`,
    poNo: `CG-20261220-${String(i + 1).padStart(4, '0')}`,
    supplierId: 'sup-1',
    supplierName: '杭州染整一厂',
    orderDate: '2026-12-20',
    expectedDate: '2026-12-25',
    status: i % 3 === 0 ? 'partially_received' : i % 3 === 1 ? 'ordered' : 'received',
    totalAmount: 1000 + i,
    remark: null,
    closedAt: null,
    closedReason: null,
    items: [
      {
        id: `it-${i + 1}`,
        skuId: '2097126615461462018',
        productId: 'prod-1',
        quantity: 10,
        unitPrice: 100,
        amount: 1000,
        receivedQuantity: i % 2 ? 3 : 0,
        remainingQuantity: i % 2 ? 7 : 10,
        productName: '布帘',
        skuCode: 'SKU-1',
        colorName: '米白',
        doorWidth: '3.2',
      },
    ],
    receipts: [],
  }))
}

function makeWarehouses() {
  return [{ id: 7, code: 'WH01', name: '主仓' }]
}

function makeStocktakeHeads(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `core-stk-${i + 1}`,
    stocktakeNo: `PD-20261220-${String(i + 1).padStart(4, '0')}`,
    warehouseId: 7,
    warehouseCode: null,
    status: 'counting',
    note: null,
    completedAt: null,
    items: [],
  }))
}

function makeStocktakeDetail() {
  return {
    id: 'core-stk-1',
    stocktakeNo: 'PD-20261220-0001',
    warehouseId: 7,
    warehouseCode: null,
    status: 'counting',
    note: null,
    completedAt: null,
    items: Array.from({ length: ROW_COUNT }, (_, i) => ({
      batchId: 100 + i,
      batchNo: `PC-20261220-${String(i + 1).padStart(4, '0')}`,
      skuCode: `SKU-${String(i + 1).padStart(2, '0')}`,
      bookQty: 10,
      countedQty: i % 2 ? 8 : null,
      diffQty: i % 2 ? -2 : null,
    })),
  }
}

async function mockBatch6(page: Page) {
  await page.route('**/api/admin/purchase-orders**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makePurchaseOrders() }),
    }),
  )
  await page.route('**/api/admin/suppliers**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeSuppliers() }),
    }),
  )
  await page.route('**/api/admin/warehouses**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeWarehouses() }),
    }),
  )
  await page.route('**/api/admin/stocktakes**', (route) => {
    const url = new URL(route.request().url())
    if (/\/api\/admin\/stocktakes\/[^/]+$/.test(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: makeStocktakeDetail() }),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeStocktakeHeads() }),
    })
  })
}

function scrollerStats(page: Page, scrollerSelector: string, rowSelector: string) {
  return page.evaluate(({ scrollerSelector, rowSelector }) => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const rows = Array.from(document.querySelectorAll(rowSelector))
    const scroller = document.querySelector(scrollerSelector)
    const sr = scroller ? scroller.getBoundingClientRect() : null
    const visibleRows = sr
      ? rows.filter((row) => {
          const r = row.getBoundingClientRect()
          return r.top >= sr.top - 1 && r.bottom <= sr.bottom + 1
        }).length
      : 0
    return {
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
  }, { scrollerSelector, rowSelector })
}

async function measurePage(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollY: window.scrollY,
      title: box(document.querySelector('h1')),
    }
  })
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

function assertFrame(m: Awaited<ReturnType<typeof measurePage>>, height: number) {
  expect(m.scrollWidth).toBeLessThanOrEqual(m.viewport.width + 1)
  expect(m.scrollHeight).toBeLessThanOrEqual(height + 1)
  if (!m.title) throw new Error('标题未渲染')
  expect(m.title.top).toBeGreaterThanOrEqual(0)
  expect(m.title.bottom).toBeLessThanOrEqual(height + 1)
}

for (const pageName of ['purchase', 'stocktakes'] as const) {
  test.describe(`${pageName} 列表一屏自适应（issue #10237）`, () => {
    test.use({ viewport: { width: 1440, height: 700 } })
    test.setTimeout(180_000)

    test('1440×700 框架一屏 + 数据区内部滚动，1920×1080 可见行更多', async ({ page }) => {
      await mockBatch6(page)
      if (pageName === 'purchase') {
        await page.goto('/purchase-orders')
        await expect(page.getByRole('heading', { name: '采购单' })).toBeVisible({ timeout: 30_000 })
        await expect(page.locator('[data-testid="purchase-table-scroll"] tbody tr')).toHaveCount(ROW_COUNT, {
          timeout: 20_000,
        })
        await page.evaluate(() => document.fonts.ready.then(() => null))
        await page.waitForTimeout(500)

        const measure = async () => ({
          ...(await measurePage(page)),
          ...(await scrollerStats(
            page,
            '[data-testid="purchase-table-scroll"]',
            '[data-testid="purchase-table-scroll"] tbody tr',
          )),
          head: await page.locator('[data-testid="purchase-table-scroll"] thead').boundingBox(),
        })

        const m1440 = await measure()
        await page.screenshot({ path: test.info().outputPath('purchase-1440x700.png') })
        assertFrame(m1440, 700)
        expect(m1440.rows).toBe(ROW_COUNT)
        if (!m1440.scroller) throw new Error('采购单没有数据区滚动容器')
        expect(m1440.scroller.overflowY).toMatch(/auto|scroll/)
        expect(m1440.visibleRows).toBeGreaterThanOrEqual(2)
        if (!m1440.head) throw new Error('采购单表头未渲染，无法判定吸顶')
        expect(m1440.head.y).toBeGreaterThanOrEqual(0)
        expect(m1440.head!.y + m1440.head!.height).toBeLessThanOrEqual(700 + 1)

        const sticky = await stickyHeaderCheck(page, '[data-testid="purchase-table-scroll"]')
        if (sticky && sticky.scrolled > 0) {
          expect(sticky.headerVisible).toBe(true)
          expect(Math.abs(sticky.headerTop)).toBeLessThanOrEqual(2)
        }
        await page.setViewportSize({ width: 1920, height: 1080 })
        await page.waitForTimeout(600)
        const m1920 = await measure()
        await page.screenshot({ path: test.info().outputPath('purchase-1920x1080.png') })
        assertFrame(m1920, 1080)
        if (!m1920.scroller) throw new Error('采购单没有数据区滚动容器')
        expect(m1920.scroller.clientHeight).toBeGreaterThan(m1440.scroller.clientHeight + 20)
        expect(m1920.rows).toBe(m1440.rows)
        expect(m1920.visibleRows).toBeGreaterThan(m1440.visibleRows)
        return
      }

      await page.goto('/stocktakes')
      await expect(page.getByRole('heading', { name: '盘点单' })).toBeVisible({ timeout: 30_000 })
      await expect(page.locator('[data-testid="stocktakes-table-scroll"] tbody tr')).toHaveCount(ROW_COUNT, {
        timeout: 20_000,
      })
      await page.evaluate(() => document.fonts.ready.then(() => null))
      await page.waitForTimeout(500)

      const measureTwo = async () => ({
        ...(await measurePage(page)),
        list: await scrollerStats(
          page,
          '[data-testid="stocktakes-table-scroll"]',
          '[data-testid="stocktakes-table-scroll"] tbody tr',
        ),
        detail: await scrollerStats(
          page,
          '[data-testid="stocktake-lines-scroll"]',
          '[data-testid="stocktake-lines-scroll"] tbody tr',
        ),
        listHead: await page.locator('[data-testid="stocktakes-table-scroll"] thead').boundingBox(),
        detailHead:
          (await page.locator('[data-testid="stocktake-lines-scroll"] thead').count()) > 0
            ? await page.locator('[data-testid="stocktake-lines-scroll"] thead').boundingBox()
            : null,
      })

      const m1440List = await measureTwo()
      await page.screenshot({ path: test.info().outputPath('stocktakes-list-1440x700.png') })
      assertFrame(m1440List, 700)
      expect(m1440List.list.rows).toBe(ROW_COUNT)
      expect(m1440List.list.visibleRows).toBeGreaterThanOrEqual(2)
      if (!m1440List.list.scroller) throw new Error('盘点单列表没有数据区滚动容器')

      await page.getByTestId('stocktake-open-detail-core-stk-1').click()
      await expect(page.locator('[data-testid="stocktake-lines-scroll"] tbody tr')).toHaveCount(ROW_COUNT, {
        timeout: 20_000,
      })
      await page.waitForTimeout(500)
      const m1440 = await measureTwo()
      await page.screenshot({ path: test.info().outputPath('stocktakes-detail-1440x700.png') })
      assertFrame(m1440, 700)
      expect(m1440.detail.rows).toBe(ROW_COUNT)
      expect(m1440.list.visibleRows).toBeGreaterThanOrEqual(2)
      expect(m1440.detail.visibleRows).toBeGreaterThanOrEqual(2)
      if (!m1440.detail.scroller) throw new Error('盘点明细没有数据区滚动容器')
      expect(m1440.detail.scroller.overflowY).toMatch(/auto|scroll/)

      for (const [selector, head] of [
        ['[data-testid="stocktakes-table-scroll"]', m1440.listHead],
        ['[data-testid="stocktake-lines-scroll"]', m1440.detailHead],
      ] as const) {
        if (!head) throw new Error(`盘点表头未渲染：${selector}`)
        expect(head.y).toBeGreaterThanOrEqual(0)
        expect(head.y + head.height).toBeLessThanOrEqual(700 + 1)
        const sticky = await stickyHeaderCheck(page, selector)
        if (sticky && sticky.scrolled > 0) {
          expect(sticky.headerVisible).toBe(true)
          expect(Math.abs(sticky.headerTop)).toBeLessThanOrEqual(2)
        }
      }

      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.waitForTimeout(600)
      const m1920 = await measureTwo()
      await page.screenshot({ path: test.info().outputPath('stocktakes-detail-1920x1080.png') })
      assertFrame(m1920, 1080)
      if (!m1920.list.scroller || !m1920.detail.scroller) throw new Error('盘点双区滚动容器缺失')
      expect(m1920.list.scroller.clientHeight).toBeGreaterThan(m1440.list.scroller.clientHeight + 20)
      expect(m1920.detail.scroller.clientHeight).toBeGreaterThan(m1440.detail.scroller.clientHeight + 20)
      expect(m1920.list.visibleRows).toBeGreaterThan(m1440.list.visibleRows)
      expect(m1920.detail.visibleRows).toBeGreaterThan(m1440.detail.visibleRows)
    })
  })
}
