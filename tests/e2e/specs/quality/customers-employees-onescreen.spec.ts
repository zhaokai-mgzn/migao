// case_ids: UI-166, UI-168, UI-174, UI-175
/**
 * 核心列表一屏自适应 Batch 2（issue #10227，父单 #10218）。
 *
 * 覆盖 /customers、/employees 的员工 Tab 与工人档案 Tab：1440×700 页面框架一屏、
 * 数据区内部滚动；1920×1080 同一份数据下数据区更高、完整可见行更多；
 * 客户/员工筛选入口默认收起，工人档案面板的列表不被整页高度链裁切。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const CUSTOMER_COUNT = 20
const EMPLOYEE_COUNT = 10
const WORKER_COUNT = 10

function makeCustomers(count = CUSTOMER_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `core-customer-${i + 1}`,
    name: `客户${String(i + 1).padStart(2, '0')}`,
    phone: `1380000${String(i + 1).padStart(4, '0')}`,
    channel: i % 2 === 0 ? 'wechat_mini' : 'order',
    vipLevel: i % 4,
    tags: [{ id: 't1', name: 'VIP', color: '#f59e0b' }],
    lastActiveAt: '2026-12-20T01:06:00Z',
  }))
}

function makeEmployees(count = EMPLOYEE_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    // 长姓名 / 长登录账号用于复现真实环境 1440×700 下表格宽于数据区（#10231）。
    name: `冒烟员工${179278234800 + i}`,
    phone: `1390000${String(i + 1).padStart(4, '0')}`,
    position: '客服',
    status: i % 2 === 0 ? 'active' : 'disabled',
    permissions: ['orders:view'],
    createdAt: '2026-12-20 09:00',
    employeeUsername: `smoke${782352300 + i}`,
  }))
}

function makeWorkers(count = WORKER_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `core-worker-${i + 1}`,
    workerNo: `W-${String(1001 + i)}`,
    name: `工人${String(i + 1).padStart(2, '0')}`,
    status: i % 2 === 0 ? 'active' : 'disabled',
    createdAt: '2026-12-20T01:06:00+08:00',
  }))
}

const MOCK_MENUS = [
  { id: 1, code: 'dashboard', name: '经营概览', children: [{ id: 11, code: 'dashboard:view', name: '查看数据看板', label: '查看数据看板' }] },
  { id: 2, code: 'employees', name: '员工管理', children: [{ id: 21, code: 'employee:create', name: '管理员工', label: '管理员工' }] },
]

const MOCK_POSITIONS = [
  { id: 'r-cs', name: '客服', code: 'customer_service', permissions: [], createdAt: '2026-06-01' },
]

async function mockBatch2(page: Page) {
  await page.route('**/api/admin/customers*', (route) => {
    if (route.request().method() !== 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null }) })
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { items: makeCustomers(), total: CUSTOMER_COUNT, page: 1, size: CUSTOMER_COUNT },
      }),
    })
  })
  await page.route('**/api/admin/customer-tags*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data: [{ id: 't1', name: 'VIP', color: '#f59e0b' }] }),
  }))
  await page.route('**/api/admin/users*', (route) => {
    if (route.request().method() !== 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null }) })
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { items: makeEmployees(), total: EMPLOYEE_COUNT, page: 1, size: EMPLOYEE_COUNT },
      }),
    })
  })
  await page.route('**/api/admin/menus*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data: MOCK_MENUS }),
  }))
  await page.route('**/api/admin/roles/all*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data: MOCK_POSITIONS }),
  }))
  await page.route('**/api/admin/permissions*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data: [] }),
  }))
  await page.route('**/api/admin/workers*', (route) => {
    if (route.request().method() !== 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null }) })
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { items: makeWorkers(), total: WORKER_COUNT, page: 1, size: WORKER_COUNT },
      }),
    })
  })
  await page.route('**/api/admin/worker-pages*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      success: true,
      data: { pages: [], default_pages: [], optional_pages: [], labels: {} },
    }),
  }))
}

type Config = {
  key: string
  path: string
  heading: string
  rowCount: number
  scrollerSelector: string
  hasTabs: boolean
  hasSearchPanel: boolean
  tab?: string
}

const CONFIGS: Config[] = [
  {
    key: 'customers',
    path: '/customers',
    heading: '客户管理',
    rowCount: CUSTOMER_COUNT,
    scrollerSelector: '[data-testid="customers-table-scroll"]',
    hasTabs: false,
    hasSearchPanel: true,
  },
  {
    key: 'employees',
    path: '/employees',
    heading: '员工管理',
    rowCount: EMPLOYEE_COUNT,
    scrollerSelector: '[data-testid="employees-table-scroll"]',
    hasTabs: true,
    hasSearchPanel: true,
  },
  {
    key: 'employees-workers',
    path: '/employees',
    heading: '员工管理',
    rowCount: WORKER_COUNT,
    scrollerSelector: '[data-testid="worker-profiles-table-scroll"]',
    hasTabs: true,
    hasSearchPanel: true,
    tab: '工人档案',
  },
]

async function openList(page: Page, c: Config) {
  await page.setViewportSize({ width: 1440, height: 700 })
  await page.goto(c.path)
  await expect(page.getByRole('heading', { name: c.heading })).toBeVisible({ timeout: 30_000 })
  if (c.tab) {
    await page.getByRole('button', { name: c.tab }).click()
  }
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
      tabs: cfg.hasTabs
        ? box(document.querySelector('[data-testid="employees-tabs"]') || null)
        : null,
      searchToggle: box(toggle),
      searchToggleExpanded: toggle ? toggle.getAttribute('aria-expanded') : null,
      tableHead: box(document.querySelector('table thead')),
      pagination: box(document.querySelector('[data-testid="pagination-total"]')),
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
    ...(c.hasTabs ? { 员工Tab: m.tabs } : {}),
    ...(c.hasSearchPanel ? { 筛选入口: m.searchToggle } : {}),
    表头: m.tableHead,
    分页: m.pagination,
  })) {
    if (!value) throw new Error(`${c.key} ${name} 未渲染，无法判定是否在首屏`)
    expect(value.top, `${c.key} ${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${c.key} ${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

for (const c of CONFIGS) {
  test.describe(`${c.key} 列表一屏自适应（issue #10227）`, () => {
    test.use({ viewport: { width: 1440, height: 700 } })
    test.setTimeout(180_000)

    test('1440×700 框架一屏 + 数据区内部滚动，1920×1080 可见行更多', async ({ page }) => {
      await mockBatch2(page)
      await openList(page, c)

      const m1440 = await measure(page, c)
      await page.screenshot({ path: test.info().outputPath(`${c.key}-1440x700.png`) })
      expect(m1440.scrollY).toBe(0)
      expectFrame(m1440, 700, c)
      expect(m1440.rows, '没有渲染完整的行夹具').toBe(c.rowCount)
      if (c.hasSearchPanel) {
        expect(m1440.searchToggleExpanded, '筛选区应默认收起').toBe('false')
      }
      if (!m1440.scroller) throw new Error(`${c.key} 找不到数据区滚动容器`)
      expect(m1440.scroller.overflowY, `${c.key} 数据区未纵向可滚`).toMatch(/auto|scroll/)
      if (m1440.rows > m1440.visibleRows) {
        expect(m1440.scroller.scrollHeight, `${c.key} 数据区没有发生内部滚动`).toBeGreaterThan(
          m1440.scroller.clientHeight + 1,
        )
      }
      expect(m1440.visibleRows).toBeGreaterThanOrEqual(2)
      if (c.key === 'employees-workers') {
        // issue #10245：工人档案筛选默认收起后，1440×700 至少露出 3 行（改前常驻筛选只露 2 行）。
        expect(m1440.visibleRows, '工人档案筛选收起后 1440 可见行仍只有 2 行').toBeGreaterThanOrEqual(3)
      }

      if (c.key === 'employees') {
        const action = await page.evaluate(() => {
          const sc = document.querySelector('[data-testid="employees-table-scroll"]') as HTMLElement | null
          const box = document.querySelector('[data-testid="employee-actions-1"]') as HTMLElement | null
          if (!sc || !box) return null
          const sr = sc.getBoundingClientRect()
          const br = box.getBoundingClientRect()
          return { left: br.left, right: br.right, scrollerLeft: sr.left, scrollerRight: sr.right }
        })
        if (!action) throw new Error('employees 行操作未渲染，无法判定操作列可见性')
        expect(action.left, 'employees 操作列左侧被表内裁切').toBeGreaterThanOrEqual(action.scrollerLeft - 1)
        expect(action.right, 'employees 操作列右侧被表内裁切').toBeLessThanOrEqual(action.scrollerRight + 1)
      }

      const sticky = await stickyHeaderCheck(page, c)
      if (!sticky) throw new Error(`${c.key} 找不到表头，无法判定吸顶`)
      if (sticky.scrolled > 0) {
        expect(sticky.headerVisible, `${c.key} 滚动后表头不可见`).toBe(true)
        expect(Math.abs(sticky.headerTop), `${c.key} 表头未吸顶`).toBeLessThanOrEqual(2)
      }

      // issue #10248：至少 10 行可见（1440×900）。改前客户/员工/工人均不足 10 行。
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.waitForTimeout(600)
      await page.evaluate(() => window.scrollTo(0, 0))
      const m900 = await measure(page, c)
      await page.screenshot({ path: test.info().outputPath(`${c.key}-1440x900.png`) })
      expect(m900.visibleRows, `${c.key} 1440×900 完整可见行不足 10 行`).toBeGreaterThanOrEqual(10)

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
