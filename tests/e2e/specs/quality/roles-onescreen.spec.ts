// case_ids: UI-182
/**
 * 岗位权限一屏 + 自适应密度（Batch 14，issue #10281，父单 #10218）。
 *
 * 覆盖 /roles：岗位卡片网格在 1440×700 保持框架一屏 + 内部滚动；
 * 1440×900 可见卡片数达标，1920×1080 可见卡片数严格更多；工人端只读卡固定首屏。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROLE_COUNT = 30

function makeRoles(count = ROLE_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `role-${i + 1}`,
    name: `岗位 ${String(i + 1).padStart(2, '0')}`,
    code: `role_${i + 1}`,
    description: `岗位 ${String(i + 1).padStart(2, '0')} 的职责说明`,
    permissions: [],
    createdAt: '2026-12-20T10:00:00+08:00',
  }))
}

async function mockRoles(page: Page) {
  await page.route('**/api/**', (route) => {
    const url = route.request().url()
    if (url.includes('/api/auth/me')) return route.fallback()
    if (url.includes('/api/admin/roles')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { items: makeRoles(), total: ROLE_COUNT } }),
      })
    }
    if (url.includes('/api/admin/permissions')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: [] }) })
    }
    if (url.includes('/api/admin/worker-pages')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            pages: ['report', 'piecework', 'order', 'cut_calc', 'shipment'],
            labels: { report: '报工', piecework: '计件工资报表', order: '订单', cut_calc: '裁高计算器', shipment: '发货' },
          },
        }),
      })
    }
    if (url.includes('/api/admin/menus')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: [] }) })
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
    const scroller = document.querySelector('[data-testid="roles-grid-scroll"]')
    const sr = scroller ? scroller.getBoundingClientRect() : null
    const cards = Array.from(document.querySelectorAll('[data-testid="roles-grid-scroll"] [data-testid^="role-card-"]'))
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      title: box(document.querySelector('h1')),
      workerCard: box(document.querySelector('[data-testid="worker-menu-card"]')),
      scroller: scroller
        ? {
            ...box(scroller),
            clientHeight: scroller.clientHeight,
            scrollHeight: scroller.scrollHeight,
            overflowY: getComputedStyle(scroller).overflowY,
          }
        : null,
      cards: cards.length,
      visibleCards:
        sr === null
          ? 0
          : cards.filter((card) => {
              const r = card.getBoundingClientRect()
              return r.top >= sr.top - 1 && r.bottom <= sr.bottom + 1
            }).length,
    }
  })
}

function expectFrame(m: Awaited<ReturnType<typeof measure>>, height: number) {
  expect(m.scrollWidth).toBeLessThanOrEqual(m.viewport.width + 1)
  expect(m.scrollHeight).toBeLessThanOrEqual(height + 1)
  for (const [name, value] of Object.entries({ 标题: m.title, 工人卡: m.workerCard })) {
    if (!value) throw new Error(`${name}未渲染，无法判定是否在首屏`)
    expect(value.top, `${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

test.describe('roles 列表一屏自适应（issue #10281）', () => {
  test.use({ viewport: { width: 1440, height: 700 } })
  test.setTimeout(180_000)

  test('1440×700 框架一屏，1440×900 可见卡片达标，1920×1080 更多', async ({ page }) => {
    await mockRoles(page)
    await page.goto('/roles')
    await expect(page.getByRole('heading', { name: '岗位权限' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('岗位 01').first()).toBeVisible({ timeout: 20_000 })
    await page.evaluate(() => document.fonts.ready.then(() => null))
    await page.waitForTimeout(500)

    const m700 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('roles-1440x700.png') })
    expectFrame(m700, 700)
    await expect(page.locator('[data-testid="roles-grid-scroll"] [data-testid^="role-card-"]')).toHaveCount(ROLE_COUNT, {
      timeout: 20_000,
    })
    expect(m700.cards).toBe(ROLE_COUNT)
    if (!m700.scroller) throw new Error('岗位权限没有数据区滚动容器')
    expect(m700.scroller.overflowY).toMatch(/auto|scroll/)
    expect(m700.scroller.scrollHeight).toBeGreaterThan(m700.scroller.clientHeight + 1)
    expect(m700.visibleCards, '1440×700 至少要完整看到一行岗位卡').toBeGreaterThanOrEqual(3)

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m900 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('roles-1440x900.png') })
    expectFrame(m900, 900)
    expect(m900.visibleCards, '1440×900 可见卡片不足两行（6 张）').toBeGreaterThanOrEqual(6)

    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.waitForTimeout(600)
    await page.evaluate(() => window.scrollTo(0, 0))
    const m1080 = await measure(page)
    await page.screenshot({ path: test.info().outputPath('roles-1920x1080.png') })
    expectFrame(m1080, 1080)
    expect(m1080.cards).toBe(m900.cards)
    expect(m1080.visibleCards).toBeGreaterThan(m900.visibleCards)
  })
})
