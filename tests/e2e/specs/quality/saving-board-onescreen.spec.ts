// case_ids: UI-184
/**
 * 省料分析一屏 + 10 行密度（Batch 16，issue #10292，父单 #10218）。
 *
 * 覆盖 /production/saving-board：页头、指标卡、省料明细/口径折叠卡固定；批次趋势表内部滚动；
 * 1440×700 框架一屏、1440×900 完整可见 ≥10 行、1920×1080 可见更多。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20

function makeBoard() {
  return {
    granularity: 'month',
    timezone: 'Asia/Shanghai',
    cohorts: [
      {
        cohort: 'purchase',
        cohortLabel: '采购入库',
        opening: false,
        batchCount: 2,
        le0_2Count: 1,
        le0_2Share: 0.5,
        remainingMeters: 3,
        savedMeters: 1,
        savedAmount: 2,
        lineCount: 1,
        unknownCostLines: 0,
        buckets: [{ key: 'le_0_2', label: '≤9.9 米', batchCount: 1, share: 0.5, remainingMeters: null }],
      },
    ],
    batchGroups: [],
    savedGroups: [],
    total: {
      formulaMeters: 3,
      plannedMeters: 2,
      savedMeters: 1,
      savedAmount: 2,
      lineCount: 1,
      unknownCostLines: 0,
      batchCount: 2,
      le0_2Count: 1,
      le0_2Share: 0.5,
    },
    batchTrend: Array.from({ length: ROW_COUNT }, (_, i) => ({
      period: `2025-${String((i % 12) + 1).padStart(2, '0')}-${i + 1}`,
      batchCount: 5,
      le0_2Count: 2,
      le0_2Share: 0.4,
    })),
  }
}

async function mockSavingBoard(page: Page) {
  await page.route('**/api/**', (route) => {
    const url = route.request().url()
    if (url.includes('/api/auth/me')) return route.fallback()
    if (url.includes('/api/admin/batch-stock/saving-board')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: makeBoard() }) })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null }) })
  })
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const scroller = document.querySelector('[data-testid="saving-batch-trend-scroll"]')
    const sr = scroller ? scroller.getBoundingClientRect() : null
    const rows = Array.from(document.querySelectorAll('[data-testid="saving-batch-trend-scroll"] tbody tr'))
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      title: box(document.querySelector('h1')),
      metrics: box(document.querySelector('[data-testid="saving-metric-saved-meters"]')),
      footnotes: box(document.querySelector('[data-testid="saving-footnotes"]')),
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
    const sc = document.querySelector('[data-testid="saving-batch-trend-scroll"]')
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
  for (const [name, value] of Object.entries({ 标题: m.title, 指标: m.metrics, 口径: m.footnotes })) {
    if (!value) throw new Error(`${name}未渲染，无法判定是否在首屏`)
    expect(value.top, `${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

test.describe('saving-board 列表一屏自适应（issue #10292）', () => {
  test.use({ viewport: { width: 1440, height: 700 } })
  test.setTimeout(180_000)

  test('1440×700 框架一屏，1440×900 完整可见至少 10 行，1920×1080 更多', async ({ page }) => {
    await mockSavingBoard(page)
    await page.goto('/production/saving-board')
    await expect(page.getByRole('heading', { name: '省料分析' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('2025-01-1').first()).toBeVisible({ timeout: 20_000 })
    await page.evaluate(() => document.fonts.ready.then(() => null))
    await page.waitForTimeout(500)

    const m700 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('saving-board-1440x700.png') })
    expectFrame(m700, 700)
    await expect(page.locator('[data-testid="saving-batch-trend-scroll"] tbody tr')).toHaveCount(ROW_COUNT, {
      timeout: 20_000,
    })
    expect(m700.rows).toBe(ROW_COUNT)
    if (!m700.scroller) throw new Error('省料分析没有数据区滚动容器')
    expect(m700.scroller.overflowY).toMatch(/auto|scroll/)
    expect(m700.scroller.scrollHeight).toBeGreaterThan(m700.scroller.clientHeight + 1)

    const sticky = await stickyHeaderCheck(page)
    if (!sticky) throw new Error('省料分析找不到表头，无法判定吸顶')
    if (sticky.scrolled > 0) {
      expect(sticky.headerVisible).toBe(true)
      expect(Math.abs(sticky.headerTop)).toBeLessThanOrEqual(2)
    }

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m900 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('saving-board-1440x900.png') })
    expectFrame(m900, 900)
    if (!m900.scroller) throw new Error('省料分析没有数据区滚动容器')
    expect(m900.visibleRows, '1440×900 完整可见行不足 10 行').toBeGreaterThanOrEqual(10)

    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m1080 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('saving-board-1920x1080.png') })
    expectFrame(m1080, 1080)
    expect(m1080.rows).toBe(m900.rows)
    expect(m1080.visibleRows).toBeGreaterThan(m900.visibleRows)
  })
})
