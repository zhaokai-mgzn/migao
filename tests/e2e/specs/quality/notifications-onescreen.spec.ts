// case_ids: UI-183
/**
 * 通知中心一屏 + 10 行密度（Batch 15，issue #10286，父单 #10218）。
 *
 * 覆盖 /notifications：页头、状态 Tab/筛选、分页固定；通知列表内部滚动；
 * 1440×700 框架一屏、1440×900 完整可见 ≥10 行、1920×1080 可见更多。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20

function makeNotifications(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `n-${i + 1}`,
    title: `通知 ${String(i + 1).padStart(2, '0')}`,
    content: `通知正文 ${String(i + 1).padStart(2, '0')} —— 订单、售后、入库单有进展时会自动发到这里`,
    channel: 'internal',
    status: i % 2 === 0 ? 'sent' : 'read',
    createdAt: '2026-12-20T10:00:00+08:00',
  }))
}

async function mockNotifications(page: Page) {
  await page.route('**/api/**', (route) => {
    const url = route.request().url()
    if (url.includes('/api/auth/me')) return route.fallback()
    if (url.includes('/api/admin/notifications/unread-count')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { count: 3 } }) })
    }
    if (url.includes('/api/admin/notifications')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { items: makeNotifications(), total: ROW_COUNT, page: 1, size: ROW_COUNT },
        }),
      })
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
    const scroller = document.querySelector('[data-testid="notifications-list-scroll"]')
    const sr = scroller ? scroller.getBoundingClientRect() : null
    const rows = Array.from(document.querySelectorAll('[data-testid="notifications-list-scroll"] [data-testid^="notification-item-"]'))
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      title: box(document.querySelector('h1')),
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

function expectFrame(m: Awaited<ReturnType<typeof measure>>, height: number) {
  expect(m.scrollWidth).toBeLessThanOrEqual(m.viewport.width + 1)
  expect(m.scrollHeight).toBeLessThanOrEqual(height + 1)
  for (const [name, value] of Object.entries({ 标题: m.title, 分页: m.pagination })) {
    if (!value) throw new Error(`${name}未渲染，无法判定是否在首屏`)
    expect(value.top, `${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

test.describe('notifications 列表一屏自适应（issue #10286）', () => {
  test.use({ viewport: { width: 1440, height: 700 } })
  test.setTimeout(180_000)

  test('1440×700 框架一屏，1440×900 完整可见至少 10 行，1920×1080 更多', async ({ page }) => {
    await mockNotifications(page)
    await page.goto('/notifications')
    await expect(page.getByRole('heading', { name: '通知中心' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('通知 01').first()).toBeVisible({ timeout: 20_000 })
    await page.evaluate(() => document.fonts.ready.then(() => null))
    await page.waitForTimeout(500)

    const m700 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('notifications-1440x700.png') })
    expectFrame(m700, 700)
    await expect(page.locator('[data-testid="notifications-list-scroll"] [data-testid^="notification-item-"]')).toHaveCount(ROW_COUNT, {
      timeout: 20_000,
    })
    expect(m700.rows).toBe(ROW_COUNT)
    if (!m700.scroller) throw new Error('通知列表没有数据区滚动容器')
    expect(m700.scroller.overflowY).toMatch(/auto|scroll/)
    expect(m700.scroller.scrollHeight).toBeGreaterThan(m700.scroller.clientHeight + 1)

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m900 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('notifications-1440x900.png') })
    expectFrame(m900, 900)
    if (!m900.scroller) throw new Error('通知列表没有数据区滚动容器')
    expect(m900.visibleRows, '1440×900 完整可见行不足 10 行').toBeGreaterThanOrEqual(10)

    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m1080 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('notifications-1920x1080.png') })
    expectFrame(m1080, 1080)
    expect(m1080.rows).toBe(m900.rows)
    expect(m1080.visibleRows).toBeGreaterThan(m900.visibleRows)
  })
})
