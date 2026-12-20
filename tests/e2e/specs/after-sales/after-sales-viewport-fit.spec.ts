// case_ids: UI-164
/**
 * 售后列表一屏自适应（issue #10218，承接 #10170）。
 *
 * 用户口径：
 * - 「本机操作时，页面都尽量一屏幕能展示全」；
 * - 「屏幕越大要保证展示的信息越多」。
 *
 * 判据（真实渲染几何，jsdom 看不见）：
 * 1. 1440×700：整页不出现窗口纵向滚动；页头、Tab、筛选、表头、分页都在首屏；
 *    列表数据区自己滚动（`after-sales-table-scroll`），不是把窗口撑高；
 * 2. 1920×1080：同一份数据下表体区域显著变高，完整可见的行数严格多于 1440×700；
 * 3. 两种视口下均无横向溢出；关键短文本（工单号/操作）不折行。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20

/** 20 条数据放在同一页（pageSize=20），让两个视口看到的是同一份数据。 */
function makeTickets(count = ROW_COUNT) {
  const statuses = ['pending', 'processing', 'resolved', 'rejected', 'closed']
  const types = ['return', 'exchange', 'repair', 'refund', 'complaint', 'other']
  const priorities = ['normal', 'urgent', 'critical']
  return Array.from({ length: count }, (_, i) => ({
    id: `as-fit-${i + 1}`,
    ticketNo: `AS-20261220-${String(i + 1).padStart(4, '0')}`,
    orderId: `ord-fit-${i + 1}`,
    orderNo: `202612206302500${String(i + 1).padStart(2, '0')}`,
    customerId: `cust-fit-${i + 1}`,
    customerName: `客户${String(i + 1).padStart(2, '0')}`,
    customerPhone: '13900000000',
    ticketType: types[i % types.length],
    status: statuses[i % statuses.length],
    description: '一屏自适应夹具',
    priority: priorities[i % priorities.length],
    createdAt: '2026-12-20 01:06',
    updatedAt: '2026-12-20 01:06',
  }))
}

type Box = { top: number; bottom: number; left: number; right: number; width: number; height: number }

async function measureList(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null): Box | null => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const table = document.querySelector('table')
    const scroller = document.querySelector('[data-testid="after-sales-table-scroll"]')
    const rows = table?.querySelectorAll('tbody tr') ?? []
    const scrollerRect = scroller?.getBoundingClientRect() ?? null
    const visibleRows = scrollerRect
      ? Array.from(rows).filter((row) => {
          const r = row.getBoundingClientRect()
          return r.top >= scrollerRect.top - 1 && r.bottom <= scrollerRect.bottom + 1
        }).length
      : 0
    const ticketNoSpans = Array.from(table?.querySelectorAll('tbody tr:first-child td:first-child span') ?? []).slice(0, 1)
    const getLineCount = (el: Element | null): number | null => {
      if (!el) return null
      const style = getComputedStyle(el)
      const lineHeight = Number.parseFloat(style.lineHeight)
      if (!lineHeight) return null
      return Math.round(el.getBoundingClientRect().height / lineHeight)
    }
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollY: window.scrollY,
      title: box(document.querySelector('h1')),
      tabs: box(document.querySelector('[role="tablist"]') || Array.from(document.querySelectorAll('button')).find((b) => (b.innerText || '').trim() === '全部')?.parentElement || null),
      search: box(document.querySelector('[data-testid="search-area"]')),
      searchToggle: box(document.querySelector('[data-testid="search-panel-toggle"]')),
      searchToggleExpanded: document.querySelector('[data-testid="search-panel-toggle"]')?.getAttribute('aria-expanded') ?? null,
      searchInputs: document.querySelector('[data-testid="search-area"]')?.querySelectorAll('input, select').length ?? 0,
      table: box(table),
      tableHead: box(table?.querySelector('thead') ?? null),
      paginationTotal: box(document.querySelector('[data-testid="pagination-total"]')),
      scroller: scroller ? {
        ...box(scroller),
        clientHeight: scroller.clientHeight,
        scrollHeight: scroller.scrollHeight,
        overflowY: getComputedStyle(scroller).overflowY,
      } : null,
      rows: rows.length,
      visibleRows,
      ticketNoLines: getLineCount(ticketNoSpans[0] ?? null),
    }
  })
}

type MeasuredList = Awaited<ReturnType<typeof measureList>>

/** 当前视口下，页面框架必须完整留在首屏内（issue #10218 / #10170 的边界）。 */
function expectFrameWithinViewport(m: MeasuredList, height: number) {
  const boxes: Array<[string, Box | null]> = [
    ['标题', m.title],
    ['状态Tab', m.tabs],
    ['筛选区', m.search],
    ['筛选入口', m.searchToggle],
    ['表头', m.tableHead],
    ['分页', m.paginationTotal],
  ]
  for (const [name, value] of boxes) {
    if (!value) throw new Error(`${name} 未渲染，无法判定是否在首屏内`)
    expect(value.top, `${name} 顶部被顶出 ${height}px 首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${name} 底部被顶出 ${height}px 首屏`).toBeLessThanOrEqual(height + 1)
  }
}

async function mockAfterSales(page: Page) {
  await page.route('**/api/admin/after-sales*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { total: ROW_COUNT, page: 1, size: 20, items: makeTickets() },
      }),
    }),
  )
}

async function openList(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.goto('/after-sales')
  await expect(page.getByRole('heading', { name: '售后管理' })).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('tbody tr')).toHaveCount(ROW_COUNT, { timeout: 15_000 })
  await page.evaluate(() => document.fonts.ready.then(() => null))
  await page.waitForTimeout(500)
  await page.evaluate(() => window.scrollTo(0, 0))
}

test.describe('售后列表按视口高度自适应（issue #10218）', () => {
  test.use({ viewport: { width: 1440, height: 700 } })
  test.setTimeout(180_000)

  test('1440×700 框架一屏、数据区内部滚动；1920×1080 可见行数更多', async ({ page }) => {
    await mockAfterSales(page)
    await openList(page, 1440, 700)

    const m1440 = await measureList(page)
    await page.screenshot({ path: test.info().outputPath('after-sales-1440x700.png') })
    expect(m1440.scrollWidth, '1440×700 出现横向溢出').toBeLessThanOrEqual(1440 + 1)
    expect(m1440.scrollY, '1440×700 首屏不应处于滚动位置').toBe(0)
    expect(
      m1440.scrollHeight,
      '1440×700 仍出现整页纵向滚动（应改为数据区内部滚动）',
    ).toBeLessThanOrEqual(700 + 1)
    expect(m1440.rows, '没有渲染完整的 20 行夹具').toBe(ROW_COUNT)
    expect(m1440.searchToggleExpanded, '筛选区应默认收起（issue #10218）').toBe('false')
    expect(m1440.searchInputs, '筛选区默认收起时字段不应留在 DOM').toBe(0)
    expectFrameWithinViewport(m1440, 700)

    if (!m1440.scroller) throw new Error('找不到 after-sales-table-scroll 数据区滚动容器')
    expect(m1440.scroller.scrollHeight, '1440×700 数据区没有发生内部滚动').toBeGreaterThan(m1440.scroller.clientHeight + 1)
    expect(m1440.scroller.overflowY, '数据区未声明纵向滚动').toMatch(/auto|scroll/)
    expect(m1440.visibleRows, '1440×700 数据区完整可见行数不合理').toBeGreaterThanOrEqual(2)
    expect(m1440.ticketNoLines, '工单号列在 1440×700 被折成多行').toBe(1)

    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m1920 = await measureList(page)
    await page.screenshot({ path: test.info().outputPath('after-sales-1920x1080.png') })

    expect(m1920.scrollWidth, '1920×1080 出现横向溢出').toBeLessThanOrEqual(1920 + 1)
    expect(m1920.scrollHeight, '1920×1080 出现整页纵向滚动').toBeLessThanOrEqual(1080 + 1)
    if (!m1920.scroller) throw new Error('找不到 after-sales-table-scroll 数据区滚动容器')
    expect(
      m1920.scroller.clientHeight,
      '1920×1080 数据区没有比 1440×700 变高（屏幕越大展示空间没增加）',
    ).toBeGreaterThan(m1440.scroller.clientHeight + 20)
    expect(
      m1920.visibleRows,
      '1920×1080 完整可见行数没有多于 1440×700（屏幕越大没展示更多信息）',
    ).toBeGreaterThan(m1440.visibleRows)
    expectFrameWithinViewport(m1920, 1080)
  })

  test('1440×700 筛选入口默认收起，展开后页面框架仍一屏', async ({ page }) => {
    await mockAfterSales(page)
    await openList(page, 1440, 700)

    const toggle = page.getByTestId('search-panel-toggle')
    await expect(toggle).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('[data-testid="search-area"] input')).toHaveCount(0)

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByPlaceholder('工单号、订单号、客户名')).toBeVisible()
    await page.evaluate(() => document.fonts.ready.then(() => null))
    await page.waitForTimeout(300)

    const m = await measureList(page)
    await page.screenshot({ path: test.info().outputPath('after-sales-1440x700-filters-expanded.png') })
    expect(m.scrollHeight, '展开筛选后 1440×700 出现整页滚动').toBeLessThanOrEqual(700 + 1)
    expect(m.scrollWidth, '展开筛选后 1440×700 出现横向溢出').toBeLessThanOrEqual(1440 + 1)
    expect(m.searchToggleExpanded).toBe('true')
    expectFrameWithinViewport(m, 700)
    if (!m.scroller) throw new Error('找不到 after-sales-table-scroll 数据区滚动容器')
    expect(m.scroller.clientHeight).toBeGreaterThan(0)
    expect(m.scroller.scrollHeight).toBeGreaterThan(m.scroller.clientHeight + 1)

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('[data-testid="search-area"] input')).toHaveCount(0)
  })
})
