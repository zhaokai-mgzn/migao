// case_ids: UI-179
/**
 * 知识库列表一屏 + 10 行密度（Batch 11，issue #10263，父单 #10218）。
 *
 * 覆盖 /knowledge 知识卡片页签：1440×700 框架一屏、数据区内部滚动、表头吸顶；
 * 1440×900 完整可见 ≥10 行；1920×1080 可见更多。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20

function makeCards(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `card-${i + 1}`,
    title: `知识卡片 ${String(i + 1).padStart(2, '0')}`,
    category: 'faq',
    sourceType: 'manual',
    question: `问题 ${String(i + 1).padStart(2, '0')}`,
    answer: '知识卡片回答内容',
    status: 'published',
    version: 1,
    createdAt: '2026-12-20T10:00:00+08:00',
    updatedAt: '2026-12-20T10:00:00+08:00',
  }))
}

async function mockKnowledge(page: Page) {
  await page.route('**/api/**', (route) =>
    route.request().url().includes('/api/auth/me')
      ? route.fallback()
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null }) }),
  )
  await page.route('**/api/admin/knowledge/cards**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { items: makeCards(), total: ROW_COUNT, page: 1, size: ROW_COUNT },
      }),
    }),
  )
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const rows = Array.from(document.querySelectorAll('[data-testid="knowledge-table-scroll"] tbody tr')).filter(
      (row) => row.querySelectorAll('td').length >= 2,
    )
    const scroller = document.querySelector('[data-testid="knowledge-table-scroll"]')
    const sr = scroller ? scroller.getBoundingClientRect() : null
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollY: window.scrollY,
      title: box(document.querySelector('h1')),
      tabs: box(document.querySelector('[data-testid="knowledge-tab-cards"]')?.parentElement ?? null),
      tableHead: box(document.querySelector('[data-testid="knowledge-table-scroll"] thead')),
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
  })
}

async function stickyHeaderCheck(page: Page) {
  return page.evaluate(async () => {
    const sc = document.querySelector('[data-testid="knowledge-table-scroll"]')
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
  for (const [name, value] of Object.entries({ 标题: m.title, 页签: m.tabs, 表头: m.tableHead, 分页: m.pagination })) {
    if (!value) throw new Error(`${name}未渲染，无法判定是否在首屏`)
    expect(value.top, `${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

test.describe('knowledge 列表一屏自适应（issue #10263）', () => {
  test.use({ viewport: { width: 1440, height: 700 } })
  test.setTimeout(180_000)

  test('1440×700 框架一屏，1440×900 完整可见至少 10 行，1920×1080 更多', async ({ page }) => {
    await mockKnowledge(page)
    await page.goto('/knowledge')
    await expect(page.getByRole('heading', { name: '知识库' })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('[data-testid="knowledge-table-scroll"] tbody tr')).toHaveCount(ROW_COUNT, {
      timeout: 20_000,
    })
    await page.evaluate(() => document.fonts.ready.then(() => null))
    await page.waitForTimeout(500)

    const m700 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('knowledge-1440x700.png') })
    expectFrame(m700, 700)
    expect(m700.rows).toBe(ROW_COUNT)
    if (!m700.scroller) throw new Error('知识库没有数据区滚动容器')
    expect(m700.scroller.overflowY).toMatch(/auto|scroll/)
    expect(m700.scroller.scrollHeight).toBeGreaterThan(m700.scroller.clientHeight + 1)

    const sticky = await stickyHeaderCheck(page)
    if (!sticky) throw new Error('知识库找不到表头，无法判定吸顶')
    if (sticky.scrolled > 0) {
      expect(sticky.headerVisible).toBe(true)
      expect(Math.abs(sticky.headerTop)).toBeLessThanOrEqual(2)
    }

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m900 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('knowledge-1440x900.png') })
    expectFrame(m900, 900)
    if (!m900.scroller) throw new Error('知识库没有数据区滚动容器')
    expect(m900.visibleRows, '1440×900 完整可见行不足 10 行').toBeGreaterThanOrEqual(10)

    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m1080 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('knowledge-1920x1080.png') })
    expectFrame(m1080, 1080)
    expect(m1080.rows).toBe(m900.rows)
    expect(m1080.visibleRows).toBeGreaterThan(m900.visibleRows)
  })
})
