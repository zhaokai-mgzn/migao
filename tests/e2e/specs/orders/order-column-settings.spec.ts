// case_ids: UI-186
//
// 销售订单列表 · 列自定义（issue #10303）—— 真浏览器链路：
//   默认收货人信息第 3 列且在默认视口内 → 打开「显示列」→ 隐藏「制单人」→ 拖动「收货人信息」
//   到「加急」之后 → 截图 → 刷新后偏好保留 → 「恢复默认」回到 14 列默认序。
//
// 为什么要有这一条：jsdom 单测能判「状态 + 列偏好」但判不了「列真的在可视区里」「拖动在真浏览器
// 里能不能换序」「刷新后 localStorage 还在」。几何那半另由 key-columns-reachability.spec.ts 守。
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ok = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ success: true, data: body }),
})

/** 本页挂载后还会打若干非本判据接口（权限/菜单/简报…）⇒ 兜底 mock（认证 /api/auth/me 放行）。 */
async function stubOtherApis(page: Page) {
  await page.route('**/api/**', (route) =>
    route
      .request()
      .url()
      .includes('/api/auth/me')
      ? route.fallback()
      : route.fulfill(ok(null)),
  )
  await page.route('**/api/admin/orders**', (route) =>
    route.fulfill(ok({ items: ORDERS, total: ORDERS.length })),
  )
}

const ORDERS = [
  {
    id: 'o1',
    orderNo: 'MG202610110001',
    customerName: '张先生',
    customerPhone: '13800138000',
    customerAddress: '浙江省杭州市西湖区文三路 100 号',
    status: 'pending_payment',
    totalAmount: 1280.5,
    actualAmount: 0,
    isUrgent: false,
    createdAt: '2026-10-11T10:30:00+08:00',
    items: [
      {
        id: 'i1',
        productName: '北欧简约遮光窗帘',
        productCode: 'CL-GY-001',
        unitPrice: 256.1,
        quantity: 5,
        amount: 1280.5,
        subtotal: 1280.5,
      },
    ],
  },
]

test.describe.configure({ timeout: 180_000 })

test.describe('/orders 列自定义（issue #10303）', () => {
  test('默认收货人第 3 列 + 隐藏 / 拖动 / 刷新保留 / 恢复默认', async ({ page }, testInfo) => {
    // ⚠️ 不要 addInitScript(clear)：它在**每次导航**（含 reload）都执行 ⇒ 刷新会把偏好清掉，
    // 把「刷新保留」测成「刷新回默认」。Playwright 每个 test 自带全新 context ⇒ 初始 storage 本就是空的。
    await stubOtherApis(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/orders', { waitUntil: 'domcontentloaded', timeout: 120_000 })
    const row = page.getByTestId('order-row-o1')
    await expect(row, '/orders 没有渲染出数据行（冷编译超时 / 接口 mock 没命中）').toBeVisible({ timeout: 60_000 })

    const headers = page.locator('table thead th')
    await expect(headers).toHaveCount(14)
    await expect(headers.nth(0)).toHaveText('订单ID')
    await expect(headers.nth(1)).toHaveText('状态')
    await expect(headers.nth(2)).toHaveText('收货人信息')

    // 默认视口内（scrollLeft = 0）就能看到收货人信息列
    const container = page.getByTestId('orders-table-scroll')
    const geometry = await container.evaluate((el) => {
      const box = el.getBoundingClientRect()
      const customer = Array.from(el.querySelectorAll('thead th')).find((th) =>
        (th.textContent ?? '').includes('收货人信息'),
      )
      if (!customer) return null
      const r = customer.getBoundingClientRect()
      return { fully: r.left >= box.left - 0.5 && r.right <= box.right + 0.5, overflow: el.scrollWidth - el.clientWidth }
    })
    expect(geometry, '找不到「收货人信息」列').toBeTruthy()
    expect(
      geometry!.fully,
      `默认视口下「收货人信息」不在表格可视区内（横向溢出 ${geometry!.overflow}px）—— 用户反馈要一眼看到客户信息`,
    ).toBe(true)

    await page.getByTestId('order-column-settings-trigger').click()
    await expect(page.getByRole('dialog', { name: '显示列' })).toBeVisible()

    await page.getByTestId('order-column-toggle-creator').uncheck()
    await expect(headers).toHaveCount(13)
    await expect(page.getByRole('columnheader', { name: '制单人' })).toHaveCount(0)

    // 真实浏览器拖动：收货人信息 → 落到「加急」这一项（变成加急之后）
    await page.getByTestId('order-column-drag-customer').dragTo(page.getByTestId('order-column-item-urgent'))
    await expect(headers.nth(2)).toHaveText('加急')
    await expect(headers.nth(3)).toHaveText('收货人信息')
    await expect(page.getByTestId('order-column-item-urgent')).toBeVisible()

    await page.screenshot({ path: testInfo.outputPath('order-columns-settings.png'), fullPage: false })
    // 状态 Tab 里还有「已完成」⇒ 必须 exact（否则 strict mode 命中两个按钮）
    await page
      .getByRole('dialog', { name: '显示列' })
      .getByRole('button', { name: '完成', exact: true })
      .click()
    await expect(page.getByRole('dialog', { name: '显示列' })).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('order-columns-after.png'), fullPage: false })

    // 刷新后偏好保留（本机 localStorage）
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
    await expect(page.getByTestId('order-row-o1')).toBeVisible({ timeout: 60_000 })
    await expect(headers).toHaveCount(13)
    await expect(headers.nth(2)).toHaveText('加急')
    await expect(headers.nth(3)).toHaveText('收货人信息')

    // 恢复默认 ⇒ 14 列 + 默认序 + 全显
    await page.getByTestId('order-column-settings-trigger').click()
    await page.getByTestId('order-column-reset').click()
    await expect(headers).toHaveCount(14)
    await expect(headers.nth(2)).toHaveText('收货人信息')
    await expect(page.getByRole('columnheader', { name: '制单人' })).toBeVisible()
  })
})
