// case_ids: UI-172
/**
 * 入库单列表一屏自适应 Batch 7（issue #10241，父单 #10218）。
 *
 * 覆盖 /inbound-orders 的原料仓/成品仓两个视图：1440×700 框架一屏、数据区内部滚动；
 * 1920×1080 同一份数据下可见行更多；既有关键筛选与操作列保持可达。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20

function makeInboundOrders(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `core-inbound-${i + 1}`,
    inboundNo: `RK-20261220-${String(i + 1).padStart(4, '0')}`,
    inboundDate: '2026-12-20',
    supplier: '验收供应商',
    warehouse: '原料一号仓',
    status: i % 2 ? 'posted' : 'draft',
    totalAmount: 375 + i,
    itemCount: 2,
    totalQuantity: 30 + i,
    setCount: 2,
    batchNos: i % 2 ? `PC-20261220-${String(i + 1).padStart(4, '0')}` : '',
  }))
}

function makeWarehouses() {
  return [
    { id: 1, code: 'WH01', name: '原料一号仓', warehouseType: 'material' },
    { id: 2, code: 'WH02', name: '原料二号仓', warehouseType: 'store' },
    { id: 9, code: 'WH09', name: '成品仓', warehouseType: 'finished' },
  ]
}

async function mockInbound(page: Page) {
  await page.route('**/api/admin/inbound-orders**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeInboundOrders() }),
    }),
  )
  await page.route('**/api/admin/warehouses**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeWarehouses() }),
    }),
  )
}

async function openView(page: Page, tab: string | null) {
  await page.goto('/inbound-orders')
  await expect(page.getByRole('heading', { name: '入库单' })).toBeVisible({ timeout: 30_000 })
  if (tab) {
    await page.getByTestId(tab).click()
  }
  await expect(page.locator('[data-testid="inbound-table-scroll"] tbody tr')).toHaveCount(ROW_COUNT, {
    timeout: 20_000,
  })
  await page.evaluate(() => document.fonts.ready.then(() => null))
  await page.waitForTimeout(500)
  await page.evaluate(() => window.scrollTo(0, 0))
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const rows = Array.from(document.querySelectorAll('[data-testid="inbound-table-scroll"] tbody tr'))
    const scroller = document.querySelector('[data-testid="inbound-table-scroll"]')
    const sr = scroller ? scroller.getBoundingClientRect() : null
    const actions = Array.from(document.querySelectorAll('[data-testid^="inbound-detail-"]'))
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollY: window.scrollY,
      title: box(document.querySelector('h1')),
      tabs: box(document.querySelector('[data-testid="inbound-tabs"]')),
      filter: box(document.querySelector('[data-testid="inbound-filter-card"]')),
      tableHead: box(document.querySelector('[data-testid="inbound-table-scroll"] thead')),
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
      actionCount: actions.length,
      actionsVisible:
        !!sr &&
        actions.length > 0 &&
        actions.every((action) => {
          const r = action.getBoundingClientRect()
          return r.left >= sr.left - 1 && r.right <= sr.right + 1
        }),
    }
  })
}

async function stickyHeaderCheck(page: Page) {
  return page.evaluate(async () => {
    const sc = document.querySelector('[data-testid="inbound-table-scroll"]')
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
  })
}

function expectFrame(m: Awaited<ReturnType<typeof measure>>, height: number) {
  expect(m.scrollWidth).toBeLessThanOrEqual(m.viewport.width + 1)
  expect(m.scrollHeight).toBeLessThanOrEqual(height + 1)
  for (const [name, value] of Object.entries({
    标题: m.title,
    视图切换: m.tabs,
    筛选: m.filter,
    表头: m.tableHead,
  })) {
    if (!value) throw new Error(`${name}未渲染，无法判定是否在首屏`)
    expect(value.top, `${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

for (const view of [
  { key: 'fabric', tab: null },
  { key: 'finished', tab: 'inbound-tab-finished' },
] as const) {
  test.describe(`inbound ${view.key} 列表一屏自适应（issue #10241）`, () => {
    test.use({ viewport: { width: 1440, height: 700 } })
    test.setTimeout(180_000)

    test('1440×700 框架一屏 + 数据区内部滚动，1920×1080 可见行更多', async ({ page }) => {
      await mockInbound(page)
      await openView(page, view.tab)

      const m1440 = await measure(page)
      await page.screenshot({ path: test.info().outputPath(`inbound-${view.key}-1440x700.png`) })
      expectFrame(m1440, 700)
      expect(m1440.rows).toBe(ROW_COUNT)
      if (!m1440.scroller) throw new Error('入库单没有数据区滚动容器')
      expect(m1440.scroller.overflowY).toMatch(/auto|scroll/)
      expect(m1440.visibleRows).toBeGreaterThanOrEqual(2)
      expect(m1440.actionCount).toBe(ROW_COUNT)
      expect(m1440.actionsVisible, '入库单操作列被表内横向裁切').toBe(true)

      const sticky = await stickyHeaderCheck(page)
      if (sticky && sticky.scrolled > 0) {
        expect(sticky.headerVisible).toBe(true)
        expect(Math.abs(sticky.headerTop)).toBeLessThanOrEqual(2)
      }

      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.waitForTimeout(600)
      const m1920 = await measure(page)
      await page.screenshot({ path: test.info().outputPath(`inbound-${view.key}-1920x1080.png`) })
      expectFrame(m1920, 1080)
      if (!m1920.scroller) throw new Error('入库单没有数据区滚动容器')
      expect(m1920.scroller.clientHeight).toBeGreaterThan(m1440.scroller.clientHeight + 20)
      expect(m1920.rows).toBe(m1440.rows)
      expect(m1920.visibleRows).toBeGreaterThan(m1440.visibleRows)
    })
  })
}
