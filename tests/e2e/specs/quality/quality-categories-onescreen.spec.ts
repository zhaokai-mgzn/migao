// case_ids: UI-170
/**
 * 质检记录 / 分类管理列表一屏自适应 Batch 5（issue #10235，父单 #10218）。
 *
 * 覆盖 /quality-inspections 与 /categories：1440×700 页面框架一屏、数据区内部滚动；
 * 1920×1080 同一份数据下可见行更多；质检短屏收纳趋势/分组详情，长屏自动展示。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const QUALITY_ROWS = 20
const CATEGORY_ROWS = 30

function makeQualityRecords(count = QUALITY_ROWS) {
  return Array.from({ length: count }, (_, i) => ({
    id: `core-qi-${i + 1}`,
    order_item_id: `item-${i + 1}`,
    processing_order_id: `po-${i + 1}`,
    position_name: `成品帘 ${String(i + 1).padStart(2, '0')}`,
    result: i % 3 === 0 ? 'rework' : 'pass',
    result_label: i % 3 === 0 ? '返工' : '合格',
    reason_code: i % 3 === 0 ? 'wrinkle' : null,
    reason_label: i % 3 === 0 ? '褶皱' : null,
    reason: i % 3 === 0 ? '一屏自适应几何夹具' : null,
    inspector_name: '质检员',
    inspected_at: `2026-12-20T10:${String(i % 60).padStart(2, '0')}:00+08:00`,
  }))
}

function makeQualityStats() {
  return {
    window: { from: null, to: null, name: null },
    bucket: 'day',
    min_sample: 20,
    counts: { inspected: 20, first_pass: 15, current_pass: 18, rework: 2, scrap: 0 },
    rates: { first_pass_rate: 0.75, current_pass_rate: 0.9, rework_rate: 0.1, scrap_rate: 0 },
    trend: [
      { bucket: '2026-12-18', inspected: 5, first_pass: 4, first_pass_rate: 0.8 },
      { bucket: '2026-12-19', inspected: 5, first_pass: 3, first_pass_rate: 0.6 },
      { bucket: '2026-12-20', inspected: 10, first_pass: 8, first_pass_rate: 0.8 },
    ],
    by_processing_order: [
      { name: 'JG-20261220-0001', inspected: 6, first_pass: 5, first_pass_rate: 0.8333 },
    ],
    by_product: [{ name: '成品帘', inspected: 6, first_pass: 5, first_pass_rate: 0.8333 }],
    by_inspector: [{ name: '质检员', inspected: 6, first_pass: 5, first_pass_rate: 0.8333 }],
    backlog: {
      pending: 2,
      oldest_pending_hours: 1,
      approximate: true,
      approximate_from: 'processing_order.created_at',
    },
  }
}

function makeCategories(count = CATEGORY_ROWS) {
  return Array.from({ length: count }, (_, i) => ({
    id: `core-cat-${i + 1}`,
    name: `分类 ${String(i + 1).padStart(2, '0')}`,
    parentId: null,
    sort: i,
  }))
}

async function mockBatch5(page: Page) {
  await page.route('**/api/admin/quality-inspections**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/stats')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: makeQualityStats() }),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeQualityRecords() }),
    })
  })
  await page.route('**/api/admin/categories*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeCategories() }),
    }),
  )
}

type Config = {
  key: string
  path: string
  heading: string
  rowCount: number
  rowSelector: string
  scrollerSelector: string
  hasTableHead: boolean
  paginationSelector: string | null
  setPageSize?: number
  hasMetricsDetails?: boolean
}

const CONFIGS: Config[] = [
  {
    key: 'quality',
    path: '/quality-inspections',
    heading: '质检记录',
    rowCount: QUALITY_ROWS,
    rowSelector: '[data-testid="quality-table-scroll"] tbody tr',
    scrollerSelector: '[data-testid="quality-table-scroll"]',
    hasTableHead: true,
    paginationSelector: '[data-testid="pagination-total"]',
    setPageSize: 20,
    hasMetricsDetails: true,
  },
  {
    key: 'categories',
    path: '/categories',
    heading: '分类管理',
    rowCount: CATEGORY_ROWS,
    rowSelector: '[data-testid^="category-row-"]',
    scrollerSelector: '[data-testid="categories-scroll"]',
    hasTableHead: false,
    paginationSelector: null,
  },
]

async function openList(page: Page, c: Config) {
  await page.setViewportSize({ width: 1440, height: 700 })
  await page.goto(c.path)
  await expect(page.getByRole('heading', { name: c.heading })).toBeVisible({ timeout: 30_000 })
  if (c.setPageSize) {
    await expect(page.getByLabel('每页条数')).toBeVisible({ timeout: 20_000 })
    await page.getByLabel('每页条数').selectOption(String(c.setPageSize))
  }
  await expect(page.locator(c.rowSelector)).toHaveCount(c.rowCount, { timeout: 20_000 })
  if (c.hasMetricsDetails) {
    await expect(page.getByTestId('quality-metric-first-pass')).toBeVisible({ timeout: 20_000 })
  }
  await page.evaluate(() => document.fonts.ready.then(() => null))
  await page.waitForTimeout(600)
  await page.evaluate(() => window.scrollTo(0, 0))
}

async function measure(page: Page, c: Config) {
  return page.evaluate((cfg) => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const rows = Array.from(document.querySelectorAll(cfg.rowSelector)).filter(
      (row) => row.querySelectorAll('td').length >= 2 || (cfg.key === 'categories' && row.querySelectorAll('button').length > 0),
    )
    const scroller = document.querySelector(cfg.scrollerSelector)
    const scrollerRect = scroller ? scroller.getBoundingClientRect() : null
    const visibleRows = scrollerRect
      ? rows.filter((row) => {
          const r = row.getBoundingClientRect()
          return r.top >= scrollerRect.top - 1 && r.bottom <= scrollerRect.bottom + 1
        }).length
      : 0
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollY: window.scrollY,
      title: box(document.querySelector('h1')),
      metricsPanel: cfg.key === 'quality' ? box(document.querySelector('[data-testid="quality-metrics-panel"]')) : null,
      metricsDetails: cfg.key === 'quality' ? box(document.querySelector('[data-testid="quality-metrics-details"]')) : null,
      metricsToggle: cfg.key === 'quality' ? box(document.querySelector('[data-testid="quality-metrics-details-toggle"]')) : null,
      tableHead: cfg.hasTableHead ? box(document.querySelector('table thead')) : null,
      pagination: cfg.paginationSelector ? box(document.querySelector(cfg.paginationSelector)) : null,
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
  if (!c.hasTableHead) return null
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
  const nodes: Record<string, { top: number; bottom: number } | null> = {
    标题: m.title,
    ...(c.hasMetricsDetails || c.key === 'quality' ? { 指标面板: m.metricsPanel } : {}),
    ...(c.hasTableHead ? { 表头: m.tableHead } : {}),
    ...(c.paginationSelector ? { 分页: m.pagination } : {}),
  }
  for (const [name, value] of Object.entries(nodes)) {
    if (!value) throw new Error(`${c.key} ${name} 未渲染，无法判定是否在首屏`)
    expect(value.top, `${c.key} ${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${c.key} ${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

for (const c of CONFIGS) {
  test.describe(`${c.key} 列表一屏自适应（issue #10235）`, () => {
    test.use({ viewport: { width: 1440, height: 700 } })
    test.setTimeout(180_000)

    test('1440×700 框架一屏 + 数据区内部滚动，1920×1080 可见行更多', async ({ page }) => {
      await mockBatch5(page)
      await openList(page, c)

      const m1440 = await measure(page, c)
      await page.screenshot({ path: test.info().outputPath(`${c.key}-1440x700.png`) })
      expect(m1440.scrollY).toBe(0)
      expectFrame(m1440, 700, c)
      expect(m1440.rows, '没有渲染完整的行夹具').toBe(c.rowCount)
      if (!m1440.scroller) throw new Error(`${c.key} 找不到数据区滚动容器`)
      expect(m1440.scroller.overflowY, `${c.key} 数据区未纵向可滚`).toMatch(/auto|scroll/)
      if (m1440.rows > m1440.visibleRows) {
        expect(m1440.scroller.scrollHeight, `${c.key} 数据区没有发生内部滚动`).toBeGreaterThan(
          m1440.scroller.clientHeight + 1,
        )
      }
      expect(m1440.visibleRows).toBeGreaterThanOrEqual(2)

      if (c.hasMetricsDetails) {
        await expect(page.getByTestId('quality-metrics-details')).toBeHidden()
        await expect(page.getByTestId('quality-metrics-details-toggle')).toBeVisible()
        await page.getByTestId('quality-metrics-details-toggle').click()
        await expect(page.getByTestId('quality-metrics-details')).toBeVisible()
        await page.getByTestId('quality-metrics-details-toggle').click()
        await expect(page.getByTestId('quality-metrics-details')).toBeHidden()
      }

      const sticky = await stickyHeaderCheck(page, c)
      if (c.hasTableHead) {
        if (!sticky) throw new Error(`${c.key} 找不到表头，无法判定吸顶`)
        if (sticky.scrolled > 0) {
          expect(sticky.headerVisible, `${c.key} 滚动后表头不可见`).toBe(true)
          expect(Math.abs(sticky.headerTop), `${c.key} 表头未吸顶`).toBeLessThanOrEqual(2)
        }
      }

      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.waitForTimeout(800)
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
      if (c.hasMetricsDetails) {
        await expect(page.getByTestId('quality-metrics-details')).toBeVisible()
        await expect(page.getByTestId('quality-metrics-details-toggle')).toBeHidden()
      }
    })
  })
}
