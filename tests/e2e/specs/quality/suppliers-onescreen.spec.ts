// case_ids: UI-180
/**
 * 供应商列表一屏 + 10 行密度（Batch 12，issue #10266，父单 #10218）。
 *
 * 覆盖 /suppliers：待指派卡 + 应付对账卡 + 供应商档案主列表；1440×700 框架一屏、
 * 数据区内部滚动、表头吸顶；1440×900 完整可见 ≥10 行；1920×1080 可见更多。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20

function makeSuppliers(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `sup-${i + 1}`,
    name: `供应商 ${String(i + 1).padStart(2, '0')}`,
    contactName: '张厂长',
    contactPhone: '13900000000',
    paymentTermsDays: 30,
    status: 'active',
    type: 'material',
    remark: null,
  }))
}

function makeUnassigned() {
  return Array.from({ length: 3 }, (_, i) => ({
    supplierName: `待建档厂 ${i + 1}`,
    orderCount: 3,
    lastInboundDate: '2026-12-20',
  }))
}

function makePayables() {
  return {
    suppliers: Array.from({ length: 5 }, (_, i) => ({
      supplierId: `sup-${i + 1}`,
      supplierName: `供应商 ${String(i + 1).padStart(2, '0')}`,
      status: 'active',
      receivedAmount: 12500.4 + i,
      orderCount: 4,
      firstInboundDate: '2026-09-01',
      lastInboundDate: '2026-12-20',
      paidAmount: 0,
      paymentsRecorded: false,
      outstanding: 12500.4 + i,
    })),
    totalReceived: 62500,
    totalOutstanding: 62500,
    paymentsRecorded: false,
  }
}

async function mockSuppliers(page: Page) {
  await page.route('**/api/**', (route) =>
    route.request().url().includes('/api/auth/me')
      ? route.fallback()
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null }) }),
  )
  await page.route('**/api/admin/suppliers**', (route) => {
    const url = route.request().url()
    if (url.includes('/unassigned-inbound')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: makeUnassigned() }) })
    }
    if (url.includes('/payables')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: makePayables() }) })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: makeSuppliers() }) })
  })
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const rows = Array.from(document.querySelectorAll('[data-testid="suppliers-table-scroll"] tbody tr')).filter(
      (row) => row.querySelectorAll('td').length >= 2,
    )
    const scroller = document.querySelector('[data-testid="suppliers-table-scroll"]')
    const sr = scroller ? scroller.getBoundingClientRect() : null
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollY: window.scrollY,
      title: box(document.querySelector('h1')),
      tableHead: box(document.querySelector('[data-testid="suppliers-table-scroll"] thead')),
      unassigned: box(document.querySelector('[data-testid="supplier-unassigned"]')),
      payables: box(document.querySelector('[data-testid="supplier-payables"]')),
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
  })
}

async function stickyHeaderCheck(page: Page) {
  return page.evaluate(async () => {
    const sc = document.querySelector('[data-testid="suppliers-table-scroll"]')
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
  })
}

function expectFrame(m: Awaited<ReturnType<typeof measure>>, height: number) {
  expect(m.scrollWidth).toBeLessThanOrEqual(m.viewport.width + 1)
  expect(m.scrollHeight).toBeLessThanOrEqual(height + 1)
  for (const [name, value] of Object.entries({ 标题: m.title, 待指派: m.unassigned, 应付对账: m.payables, 表头: m.tableHead })) {
    if (!value) throw new Error(`${name}未渲染，无法判定是否在首屏`)
    expect(value.top, `${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

test.describe('suppliers 列表一屏自适应（issue #10266）', () => {
  test.use({ viewport: { width: 1440, height: 700 } })
  test.setTimeout(180_000)

  test('1440×700 框架一屏，1440×900 完整可见至少 10 行，1920×1080 更多', async ({ page }) => {
    await mockSuppliers(page)
    await page.goto('/suppliers')
    await expect(page.getByRole('heading', { name: '供应商' })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('[data-testid="suppliers-table-scroll"] tbody tr')).toHaveCount(ROW_COUNT, {
      timeout: 20_000,
    })
    await page.evaluate(() => document.fonts.ready.then(() => null))
    await page.waitForTimeout(500)

    const m700 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('suppliers-1440x700.png') })
    expectFrame(m700, 700)
    expect(m700.rows).toBe(ROW_COUNT)
    if (!m700.scroller) throw new Error('供应商列表没有数据区滚动容器')
    expect(m700.scroller.overflowY).toMatch(/auto|scroll/)
    expect(m700.scroller.scrollHeight).toBeGreaterThan(m700.scroller.clientHeight + 1)

    const sticky = await stickyHeaderCheck(page)
    if (!sticky) throw new Error('供应商列表找不到表头，无法判定吸顶')
    if (sticky.scrolled > 0) {
      expect(sticky.headerVisible).toBe(true)
      expect(Math.abs(sticky.headerTop)).toBeLessThanOrEqual(2)
    }

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m900 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('suppliers-1440x900.png') })
    expectFrame(m900, 900)
    if (!m900.scroller) throw new Error('供应商列表没有数据区滚动容器')
    expect(m900.visibleRows, '1440×900 完整可见行不足 10 行').toBeGreaterThanOrEqual(10)

    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m1080 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('suppliers-1920x1080.png') })
    expectFrame(m1080, 1080)
    expect(m1080.rows).toBe(m900.rows)
    expect(m1080.visibleRows).toBeGreaterThan(m900.visibleRows)
  })
})
