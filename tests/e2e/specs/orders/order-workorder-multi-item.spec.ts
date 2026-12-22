// case_ids: UI-149, PG-019
/**
 * 订单详情「作业单」多商品展示（issue #10302）—— 宽屏主从 + 摘要 + 工艺规格多列。
 *
 * 用户 2026-12-20 反馈：一个商品一张竖排卡片、工艺字段一行一项 ⇒ 一个商品占满一屏，
 * 几十个商品要一直往下拉。判据：20 个商品时左列表一屏可见多行、右列固定在右侧且只有
 * 一份明细；窄屏明细出现在选中行之后（不是把全部明细堆在列表底部）；无横向溢出。
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ORDER_ID = 'o-multi'
const ITEM_COUNT = 20
const PENDING_INDEXES = new Set([0, 5, 9, 11, 14, 18])
const SHOT_DIR = path.resolve(process.cwd(), '../out/order-workorder-e2e')

const WEB_ORIGIN = new URL(
  process.env.BASE_URL || `http://localhost:${process.env.ADMIN_WEB_PORT || 3001}`,
).origin

const CORS = {
  'Access-Control-Allow-Origin': WEB_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
}

const items = Array.from({ length: ITEM_COUNT }, (_, i) => ({
  itemId: `item-${i}`,
  productName: `遮光帘 ${String(i + 1).padStart(2, '0')}`,
  colorName: ['米白', '灰蓝', '原木色', '香槟金'][i % 4],
  sku: `SKU-${String(i + 1).padStart(2, '0')}`,
  doorWidth: '2.8米',
  sellingMethod: 'per_meter',
  width: 2.36,
  height: 2.3,
  quantity: 4.8,
  unit: '米',
  craft: '韩褶',
  cuttingMode: '定高买宽',
  openCount: 2,
  isShaped: true,
  style: '单色',
  specialOptions: ['余料带回'],
  pleat_count: 18,
  per_panel_pleats: 9,
  panels: 2,
  fullness: 2,
  fullness_actual: 2.03,
  fabric_meters: 4.8,
  processingMeters: 4.8,
  formula_text: '韩褶公式：2.36×2−0.3 = 4.42 ÷ 0.25 = 17.68 → 18折 → 0.25×18+0.3 = 4.8米',
  hasPattern: false,
  plannedMeters: 4.8,
  formulaMeters: 5,
  savedMeters: 0.2,
  processingItems: [
    { id: `p-${i}-1`, name: '定型', quantity: 4.8, unit: '米' },
    { id: `p-${i}-2`, name: '韩褶', quantity: 4.8, unit: '米' },
  ],
}))

const processingOrder = {
  id: 'po-multi',
  orderId: ORDER_ID,
  orderNo: 'YK20261220001',
  customerName: '张三',
  processingOrderNo: 'JG-20261220-0001',
  status: 'in_processing',
  items,
}

const positions = items.map((item, i) => ({
  order_item_id: item.itemId,
  position_name: '布帘',
  operations: [
    { id: `ops-${i}-1`, operation: '出库-布', logical_name: '出库', unit: '卷', qty: 1, status: 'done' },
    { id: `ops-${i}-2`, operation: '质检-布', logical_name: '质检', unit: '套', qty: 1, status: 'done' },
    { id: `ops-${i}-3`, operation: '三边-布', logical_name: '三边', unit: '米', qty: 4.8, status: 'done' },
    { id: `ops-${i}-4`, operation: '裁高-布', logical_name: '裁高', unit: '米', qty: 4.8, status: 'done' },
    { id: `ops-${i}-5`, operation: '下料-布', logical_name: '下料', unit: '米', qty: 4.8, status: 'done' },
    {
      id: `ops-${i}-6`,
      operation: '上布带-布',
      logical_name: '上布带',
      unit: '米',
      qty: 4.8,
      status: PENDING_INDEXES.has(i) ? 'pending' : 'done',
    },
  ],
}))

async function mockOrderDetail(page: Page) {
  // 兜底：页面其它非本单读面（通知/设置等）不该因真实网络缺失弹 toast（不影响本单断言）。
  // Playwright 后注册优先 ⇒ 下面每条具体 mock 都覆盖这条兜底。
  await page.route('**/api/**', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ success: true, code: 200, data: null }),
    })
  })
  // 真实登录态：fixture 默认只给 admin 角色、不给权限码；补成真实 /me 形状，避免侧栏/模块被权限门挡掉。
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          id: '1',
          username: '13800138000',
          name: '管理员',
          roles: ['admin'],
          permissions: ['*'],
          menus: [],
          capabilities: { mibaoChat: true, aiService: true },
          tenantId: 1,
          tenantName: '测试企业',
        },
      }),
    })
  })
  await page.route('**/api/admin/notifications/unread-count', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { count: 0 } }),
    })
  })
  await page.route('**/api/admin/settings/payment-qrcodes**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: {} }),
    })
  })
  await page.route(`**/api/admin/orders/${ORDER_ID}/shipments`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({
        success: true,
        data: { order_id: ORDER_ID, order_no: 'YK20261220001', status: 'producing', shipments: [] },
      }),
    })
  })
  await page.route(`**/api/admin/orders/${ORDER_ID}`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({
        code: 200,
        data: {
          id: ORDER_ID,
          orderNo: 'YK20261220001',
          customerName: '张三',
          customerPhone: '13800138001',
          customerAddress: '浙江省杭州市西湖区文三路1号',
          totalAmount: 536,
          actualAmount: 536,
          status: 'producing',
          work_order_kind: 'processing',
          hasProcessing: true,
          items: items.map((it) => ({
            id: it.itemId,
            productName: it.productName,
            color: it.colorName,
            quantity: it.quantity,
            unit: it.unit,
            unitPrice: 23.8,
            amount: 114.24,
          })),
          processingItems: [{ id: 'pi-1', name: '韩褶', unitPrice: 25, quantity: 2, amount: 50 }],
          logistics: null,
          createdAt: '2026-12-20T10:30:00Z',
        },
      }),
    })
  })
}

async function mockWorkOrder(page: Page) {
  await page.route('**/api/admin/processing-orders**', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS })
    }
    const url = new URL(route.request().url())
    const key = decodeURIComponent(url.pathname.split('/').pop() ?? '')
    const hit = key === ORDER_ID || key === processingOrder.id || key === processingOrder.processingOrderNo
    await route.fulfill({
      status: hit ? 200 : 404,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ code: hit ? 200 : 404, data: hit ? processingOrder : null }),
    })
  })
  await page.route('**/api/admin/production/orders/**', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS })
    }
    const pathname = new URL(route.request().url()).pathname
    if (pathname.endsWith('/operations')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ code: 200, data: { positions } }),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ code: 200, data: {} }),
    })
  })
}

async function openWorkOrder(page: Page) {
  fs.mkdirSync(SHOT_DIR, { recursive: true })
  await mockOrderDetail(page)
  await mockWorkOrder(page)
  await page.goto(`/orders/${ORDER_ID}`)
  const region = page.getByTestId('order-work-order-region')
  await expect(region).toBeVisible({ timeout: 120_000 })
  await expect(page.getByTestId('po-item-master-detail')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-testid^="po-item-row-"]')).toHaveCount(ITEM_COUNT)
  // 滚到作业单区顶部（短屏整页截图时公告条会盖住首行，留出头部高度）
  await region.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.evaluate(() => window.scrollBy(0, -72))
  return region
}

test.describe.configure({ timeout: 240_000 })

test.describe('订单详情作业单多商品（issue #10302）', () => {
  test('宽屏 1440×700：左列表一屏可见多行、右列主从、汇总筛选可用、无横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 700 })
    await openWorkOrder(page)

    // 摘要行高度紧凑：1440×700 视口内能看到 6 个商品摘要（改前 1 个商品占满一屏）
    const visibleRows = await page.locator('[data-testid^="po-item-row-"]').evaluateAll((els) =>
      els.filter((el) => {
        const r = el.getBoundingClientRect()
        return r.bottom > 0 && r.top < window.innerHeight
      }).length,
    )
    expect(visibleRows).toBeGreaterThanOrEqual(6)

    // 宽屏 = 左列表 / 右明细两列；明细始终只有一份 DOM
    const listBox = await page.getByTestId('po-item-list').boundingBox()
    const detailBox = await page.getByTestId('po-item-detail').boundingBox()
    expect(listBox && detailBox).toBeTruthy()
    expect(detailBox!.x).toBeGreaterThan(listBox!.x + listBox!.width - 1)
    await expect(page.locator('[data-testid="po-item-detail"]')).toHaveCount(1)
    await expect(page.locator('[data-testid="po-item-craft-spec"]')).toHaveCount(1)

    // 汇总：20 项里 6 项工序待做（各 1 道待做）
    const toolbar = page.getByTestId('po-item-toolbar')
    await expect(toolbar).toContainText('共 20 项')
    await expect(toolbar).toContainText('工序待做 6 项')

    // 点第 6 项 ⇒ 右列切到该项
    await page.getByTestId('po-item-row-5').getByRole('button').click()
    await expect(page.getByTestId('po-item-detail')).toHaveAttribute('data-item-index', '5')
    await expect(page.getByTestId('po-item-detail')).toContainText('遮光帘 06')

    // 工艺规格多列（一行多格）——网格至少 2 列
    const specCols = await page
      .getByTestId('po-item-craft-spec')
      .locator('dl')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
    expect(specCols).toBeGreaterThanOrEqual(2)

    await page.screenshot({ path: path.join(SHOT_DIR, 'workorder-1440x700.png'), fullPage: false })

    // 筛选「工序待做」⇒ 只剩 6 项；被筛掉的当前项（第 6 项待做？5 在待做里）仍在
    await page.getByTestId('po-item-filter-todo').click()
    await expect(page.locator('[data-testid^="po-item-row-"]')).toHaveCount(6)

    // 主从区无横向溢出
    const mdOverflow = await page.getByTestId('po-item-master-detail').evaluate((el) => ({
      sw: el.scrollWidth,
      cw: el.clientWidth,
    }))
    expect(mdOverflow.sw).toBeLessThanOrEqual(mdOverflow.cw + 1)
  })

  test('窄屏 390×844：明细紧跟在选中摘要行之后，只有一份 DOM，可切换', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openWorkOrder(page)

    const detail = page.getByTestId('po-item-detail')
    await expect(detail).toHaveCount(1)
    const row0 = await page.getByTestId('po-item-row-0').boundingBox()
    const row1 = await page.getByTestId('po-item-row-1').boundingBox()
    const detailBox = await detail.boundingBox()
    expect(row0 && row1 && detailBox).toBeTruthy()
    // 明细在选中行（item 0 有工序待做，默认选中）之后、在下一行之前
    expect(detailBox!.y).toBeGreaterThanOrEqual(row0!.y + row0!.height - 1)
    expect(detailBox!.y).toBeLessThan(row1!.y)

    const mdOverflow = await page.getByTestId('po-item-master-detail').evaluate((el) => ({
      sw: el.scrollWidth,
      cw: el.clientWidth,
    }))
    expect(mdOverflow.sw).toBeLessThanOrEqual(mdOverflow.cw + 1)

    await page.screenshot({ path: path.join(SHOT_DIR, 'workorder-390x844.png'), fullPage: false })

    await page.getByTestId('po-item-row-1').getByRole('button').click()
    await expect(detail).toHaveAttribute('data-item-index', '1')
  })
})
