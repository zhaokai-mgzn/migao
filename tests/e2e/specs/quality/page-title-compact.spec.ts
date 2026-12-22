// case_ids: UI-185
/**
 * 页面标题块移除（issue #10304，父单 #10218）。
 *
 * 顶栏面包屑已显示页面名；PageHeader 不再视觉渲染标题/副标题，只保留 sr-only 语义与动作区，
 * 把垂直空间让给列表。红证：改前 main 内容区 h1 占 ~36px 高、首张卡片被标题块下推。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

async function mockPriceBooks(page: Page) {
  await page.route('**/api/**', (route) => {
    const url = route.request().url()
    if (url.includes('/api/auth/me')) return route.fallback()
    if (url.includes('/api/admin/products/prod-1')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            id: 'prod-1',
            name: '遮光窗帘布',
            skus: [{ id: '2097126615461462018', colorName: '米白', doorWidth: '3.2', stock: 86, price: 30, status: 'active' }],
          },
        }),
      })
    }
    if (url.includes('/api/admin/products')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { items: [{ id: 'prod-1', name: '遮光窗帘布', skuCode: 'HH-01' }], total: 1, page: 1, size: 20 } }),
      })
    }
    if (url.includes('/api/admin/pricing/books')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { skuId: '2097126615461462018', protocol: [], vipLevels: [], tiers: [] } }) })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: null }) })
  })
}

test.describe('页面标题块移除（issue #10304）', () => {
  test.use({ viewport: { width: 1440, height: 900 } })
  test.setTimeout(120_000)

  test('主内容区 h1 仅保留 sr-only 语义，首张卡片不被标题块下推', async ({ page }) => {
    await mockPriceBooks(page)
    await page.goto('/price-books')
    await expect(page.getByRole('heading', { name: '价格本' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('只看这个客户（可选）')).toBeVisible({ timeout: 20_000 })

    const m = await page.evaluate(() => {
      const box = (el: Element | null) => {
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { top: r.top, bottom: r.bottom, height: r.height }
      }
      const main = document.querySelector('main')
      const h1 = main?.querySelector('h1') ?? null
      const srOnly = h1?.closest('div') ?? null
      const card = main?.querySelector('.shadow-card') ?? null
      const topbar = document.querySelector('header')
      return {
        h1: box(h1),
        srOnly: box(srOnly),
        h1ParentClass: srOnly ? srOnly.className : '',
        card: box(card),
        topbar: box(topbar),
      }
    })

    // 标题仍在 DOM（读屏/单测可查），但不占视觉高度
    if (!m.h1) throw new Error('主内容区找不到页面标题 h1')
    if (!m.srOnly) throw new Error('找不到页面标题的 sr-only 容器')
    expect(m.srOnly.height, '页面标题仍在占视觉高度').toBeLessThanOrEqual(2)
    expect(`${m.h1ParentClass}`).toContain('sr-only')
    // 首张卡片紧贴顶栏下方（标题块不再下推内容）
    if (!m.card || !m.topbar) throw new Error('找不到首张卡片或顶栏，无法判定空间释放')
    expect(m.card.top - m.topbar.bottom, '首张卡片被页面标题块下推').toBeLessThanOrEqual(80)
  })
})
