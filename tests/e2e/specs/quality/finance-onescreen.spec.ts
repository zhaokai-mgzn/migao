// case_ids: UI-178
/**
 * 财务对账列表一屏 + 10 行密度（Batch 10，issue #10261，父单 #10218）。
 *
 * 覆盖 /finance 的资金流水 / 应收对账两个列表视图：1440×700 框架一屏、数据区内部滚动、
 * 表头吸顶；1440×900 完整可见 ≥10 行；1920×1080 可见更多。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20

function makeSummary() {
  return {
    startDate: '2026-12-01',
    endDate: '2026-12-20',
    totalIncome: 20000,
    totalRefund: 1000,
    netIncome: 19000,
    incomeCount: 8,
    refundCount: 2,
    pendingReceivable: 500,
    byPaymentMethod: Array.from({ length: 20 }, (_, i) => ({
      paymentMethod: `pm-${i + 1}`,
      income: 1000 + i,
      refund: 100,
      net: 900 + i,
    })),
    dailyTrend: Array.from({ length: 20 }, (_, i) => ({
      date: `2026-12-${String(i + 1).padStart(2, '0')}`,
      income: 1000 + i,
      refund: 100,
      net: 900 + i,
    })),
  }
}

function makeTransactions(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `txn-${i + 1}`,
    transactionNo: `FIN-20261220-${String(i + 1).padStart(4, '0')}`,
    orderNo: `202612205204${String(i + 1).padStart(5, '0')}`,
    type: i % 2 === 0 ? 'income' : 'refund',
    amount: 1000 + i,
    paymentMethod: i % 3 === 0 ? 'wechat' : i % 3 === 1 ? 'alipay' : 'cash',
    status: 'success',
    operator: 'zhangsan',
    occurredAt: '2026-12-20T10:00:00+08:00',
    createdAt: '2026-12-20T10:00:00+08:00',
    remark: '测试流水',
  }))
}

function makeReconciliation(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    orderId: `order-${i + 1}`,
    orderNo: `202612205204${String(i + 1).padStart(5, '0')}`,
    customerName: `客户${String(i + 1).padStart(2, '0')}`,
    customerPhone: '13900000000',
    status: 'completed',
    receivableAmount: 1000 + i,
    receivedAmount: 1000 + i,
    refundAmount: 0,
    difference: 0,
    createdAt: '2026-12-20T10:00:00+08:00',
  }))
}

async function mockFinance(page: Page) {
  await page.route('**/api/**', (route) =>
    route.request().url().includes('/api/auth/me')
      ? route.fallback()
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null }) }),
  )
  await page.route('**/api/admin/finance/summary**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: makeSummary() }) }),
  )
  await page.route('**/api/admin/finance/transactions**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { items: makeTransactions(), total: ROW_COUNT, page: 1, size: ROW_COUNT } }),
    }),
  )
  await page.route('**/api/admin/finance/reconciliation**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { items: makeReconciliation(), total: ROW_COUNT, page: 1, size: ROW_COUNT } }),
    }),
  )
}

const CONFIGS = [
  {
    key: 'transactions',
    tabTestId: null,
    rowSelector: '[data-testid="finance-transactions-scroll"] tbody tr',
    scrollerSelector: '[data-testid="finance-transactions-scroll"]',
  },
  {
    key: 'reconciliation',
    tabTestId: 'finance-tab-reconciliation',
    rowSelector: '[data-testid="finance-reconciliation-scroll"] tbody tr',
    scrollerSelector: '[data-testid="finance-reconciliation-scroll"]',
  },
] as const

async function openView(page: Page, cfg: (typeof CONFIGS)[number]) {
  await page.goto('/finance')
  await expect(page.getByRole('heading', { name: '财务对账' })).toBeVisible({ timeout: 30_000 })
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
      tabs: box(document.querySelector('[data-testid="finance-tab-transactions"]')?.parentElement ?? null),
      tableHead: box(document.querySelector(`${scrollerSelector} thead`)),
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
  for (const [name, value] of Object.entries({ 标题: m.title, 页签: m.tabs, 表头: m.tableHead, 分页: m.pagination })) {
    if (!value) throw new Error(`${name}未渲染，无法判定是否在首屏`)
    expect(value.top, `${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

test.describe('finance summary 页签一屏（issue #10261）', () => {
  test.use({ viewport: { width: 1440, height: 700 } })
  test.setTimeout(180_000)

  test('1440×700 框架一屏、汇总区内部滚动；1920×1080 汇总区更高', async ({ page }) => {
    await mockFinance(page)
    await page.goto('/finance')
    await expect(page.getByRole('heading', { name: '财务对账' })).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('finance-tab-summary').click()
    await expect(page.getByTestId('finance-summary-scroll')).toBeVisible({ timeout: 20_000 })
    await page.evaluate(() => document.fonts.ready.then(() => null))
    await page.waitForTimeout(500)

    const frame = async () =>
      page.evaluate(() => {
        const sc = document.querySelector('[data-testid="finance-summary-scroll"]')
        const r = sc?.getBoundingClientRect()
        return {
          viewport: { width: window.innerWidth, height: window.innerHeight },
          scrollHeight: document.documentElement.scrollHeight,
          scrollWidth: document.documentElement.scrollWidth,
          scroller: sc
            ? {
                top: r!.top,
                bottom: r!.bottom,
                clientHeight: sc.clientHeight,
                scrollHeight: sc.scrollHeight,
                overflowY: getComputedStyle(sc).overflowY,
              }
            : null,
        }
      })

    const m700 = await frame()
    await page.screenshot({ path: test.info().outputPath('finance-summary-1440x700.png') })
    expect(m700.scrollHeight).toBeLessThanOrEqual(701)
    expect(m700.scrollWidth).toBeLessThanOrEqual(m700.viewport.width + 1)
    if (!m700.scroller) throw new Error('财务汇总区没有滚动容器')
    expect(m700.scroller.overflowY).toMatch(/auto|scroll/)
    expect(m700.scroller.scrollHeight).toBeGreaterThan(m700.scroller.clientHeight + 1)

    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.waitForTimeout(600)
    const m1080 = await frame()
    await page.screenshot({ path: test.info().outputPath('finance-summary-1920x1080.png') })
    expect(m1080.scrollHeight).toBeLessThanOrEqual(1081)
    if (!m1080.scroller) throw new Error('财务汇总区没有滚动容器')
    expect(m1080.scroller.clientHeight).toBeGreaterThan(m700.scroller.clientHeight + 20)
  })
})

for (const cfg of CONFIGS) {
  test.describe(`finance ${cfg.key} 列表一屏自适应（issue #10261）`, () => {
    test.use({ viewport: { width: 1440, height: 700 } })
    test.setTimeout(180_000)

    test('1440×700 框架一屏，1440×900 完整可见至少 10 行，1920×1080 更多', async ({ page }) => {
      await mockFinance(page)
      await openView(page, cfg)

      const m700 = await measure(page, cfg)
      await page.screenshot({ path: test.info().outputPath(`finance-${cfg.key}-1440x700.png`) })
      expectFrame(m700, 700)
      expect(m700.rows).toBe(ROW_COUNT)
      if (!m700.scroller) throw new Error('财务页没有数据区滚动容器')
      expect(m700.scroller.overflowY).toMatch(/auto|scroll/)
      expect(m700.scroller.scrollHeight).toBeGreaterThan(m700.scroller.clientHeight + 1)

      const sticky = await stickyHeaderCheck(page, cfg)
      if (!sticky) throw new Error('财务页找不到表头，无法判定吸顶')
      if (sticky.scrolled > 0) {
        expect(sticky.headerVisible).toBe(true)
        expect(Math.abs(sticky.headerTop)).toBeLessThanOrEqual(2)
      }

      await page.setViewportSize({ width: 1440, height: 900 })
      await page.waitForTimeout(600)
      await page.evaluate(() => window.scrollTo(0, 0))
      const m900 = await measure(page, cfg)
      await page.screenshot({ path: test.info().outputPath(`finance-${cfg.key}-1440x900.png`) })
      expectFrame(m900, 900)
      if (!m900.scroller) throw new Error('财务页没有数据区滚动容器')
      expect(m900.visibleRows, '1440×900 完整可见行不足 10 行').toBeGreaterThanOrEqual(10)

      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.waitForTimeout(600)
      await page.evaluate(() => window.scrollTo(0, 0))
      const m1080 = await measure(page, cfg)
      await page.screenshot({ path: test.info().outputPath(`finance-${cfg.key}-1920x1080.png`) })
      expectFrame(m1080, 1080)
      expect(m1080.rows).toBe(m900.rows)
      expect(m1080.visibleRows).toBeGreaterThan(m900.visibleRows)
    })
  })
}
