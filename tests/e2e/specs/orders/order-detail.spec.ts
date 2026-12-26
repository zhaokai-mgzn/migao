// case_ids: OR-006, OR-007
import { test, expect } from '../../fixtures'

/**
 * 订单详情 E2E 测试
 *
 * 验证订单详情页面各区块渲染、状态操作按钮、弹窗交互等。
 */

const MOCK_ORDER_PENDING = {
  id: 'order_001',
  orderNo: 'ORD-20250101-0001',
  customerName: '张三',
  customerPhone: '13800138000',
  customerAddress: '浙江省杭州市西湖区文三路100号',
  totalAmount: 536.0,
  actualAmount: 536.0,
  status: 'pending_payment',
  hasProcessing: true,
  items: [
    {
      id: 'item_001',
      productId: 'prod_001',
      productName: '天鹅绒遮光窗帘',
      // issue #6869：纸面身份走响应真字段（`productCode` / `color` / `specification` 不在响应里）
      skuCode: 'SKU-001',
      quantity: 2,
      unitPrice: 168.0,
      amount: 336.0,
      subtotal: 336.0,
      processingInfo: { colorName: '灰色', doorWidth: '2.8米' },
    },
  ],
  processingItems: [
    { id: 'pi_001', name: '韩式打褶定型', unitPrice: 25.0, quantity: 2, amount: 50.0 },
  ],
  logistics: null,
  createdAt: '2025-01-15T10:30:00Z',
  paidAt: null,
  shippedAt: null,
  receivedAt: null,
}

const MOCK_ORDER_SHIPPED = {
  ...MOCK_ORDER_PENDING,
  id: 'order_002',
  status: 'shipped',
  paidAt: '2025-01-15T11:00:00Z',
  shippedAt: '2025-01-16T09:00:00Z',
  logistics: {
    company: '德邦快递',
    trackingNo: 'DB1234567890',
    shippingMethod: 'logistics',
  },
}

const MOCK_ORDER_COMPLETED = {
  ...MOCK_ORDER_PENDING,
  id: 'order_003',
  status: 'completed',
  paidAt: '2025-01-15T11:00:00Z',
  shippedAt: '2025-01-16T09:00:00Z',
  receivedAt: '2025-01-18T14:00:00Z',
  logistics: {
    company: '德邦快递',
    trackingNo: 'DB1234567890',
    shippingMethod: 'logistics',
  },
}

test.describe('订单详情 - 待付款状态', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/admin/orders/order_001', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ code: 200, data: MOCK_ORDER_PENDING }),
      })
    })

    await page.goto('/orders/order_001')
    await expect(page.getByRole('heading', { name: '订单详情' })).toBeVisible({ timeout: 10_000 })
  })

  test('应显示页面标题和面包屑', async ({ page }) => {
    await expect(page.getByRole('heading', { name: '订单详情' })).toBeVisible()
    // ⚠️ 角色契约：面包屑项渲染的是 <button>（OrderDetail.tsx 的面包屑用 router.push），
    //    不是 <a>/link ⇒ 断言 role=link 恒空（2026-09-15 归因，截图实证面包屑可见）。
    await expect(page.getByRole('button', { name: '销售订单' }).first()).toBeVisible()
  })

  test('待付款应显示"待买家付款"', async ({ page }) => {
    await expect(page.getByText('待买家付款')).toBeVisible()
  })

  // issue #7110：后端**没有**「支付截止」真值（`orders` 无列 / 无写入点 / 无「超时未付」规则）
  // ⇒ 倒计时已撤下。这里判**不渲染**：谁不先补真值源就把倒计时加回来，本断言会红。
  test('不再渲染支付倒计时（后端无该真值，issue #7110）', async ({ page }) => {
    await expect(page.getByText('待买家付款')).toBeVisible()
    await expect(page.getByText('支付倒计时')).toHaveCount(0)
  })

  // issue #10511：商品明细改为与作业单区块一致的版式（宽屏主从 / 单商品一张明细卡），
  // 不再用旧 8 列表格（旧「整表居中」判据随表格一起退场）。
  test('商品明细：单商品直接一张明细卡（无旧 8 列表格），身份 / 尺寸 / 价格可见（issue #10511）', async ({ page }) => {
    const detail = page.getByTestId('order-product-detail')
    await expect(detail).toBeVisible()
    await expect(detail).toContainText('天鹅绒遮光窗帘')
    await expect(detail).toContainText('货号 SKU-001')
    await expect(detail).toContainText('门幅 2.8米')
    await expect(detail).toContainText('¥168.00')
    await expect(page.getByRole('columnheader', { name: '商品合计' })).toHaveCount(0)

    // 留图供读图判定（§15.7）：`MIGAO_SHOT_DIR=/tmp/xxx npx playwright test ...`
    const shotDir = process.env.MIGAO_SHOT_DIR
    if (shotDir) await detail.screenshot({ path: `${shotDir}/order-detail-product-detail.png` })
  })

  test('应显示关闭订单和确认付款按钮', async ({ page }) => {
    await expect(page.getByRole('button', { name: '关闭订单' })).toBeVisible()
    await expect(page.getByRole('button', { name: /确认付款/ })).toBeVisible()
  })

  test('基础信息应显示订单编号', async ({ page }) => {
    await expect(page.getByText('订单编号')).toBeVisible()
    // ⚠️ strict-mode：订单号在 DOM 内出现 3 处（基础信息 / 打印联页眉 / 打印联明细）⇒ 必须 .first()
    await expect(page.getByText('ORD-20250101-0001').first()).toBeVisible()
  })

  test('商品信息应显示商品名和金额（商品明细 + 费用明细）', async ({ page }) => {
    await expect(page.getByText('商品信息')).toBeVisible()
    await expect(page.getByText('天鹅绒遮光窗帘').first()).toBeVisible()
    // 费用明细（#8896 改版后金额面 = 费用明细里的「实收款」行；旧卡头「订单实收款」已撤）
    await expect(page.getByTestId('fee-breakdown-actual')).toBeVisible()
  })

  // issue #4882：加工项表已从屏幕面整表退场；issue #10567 起销售单页级打印实例恢复挂载
  // （屏幕态 display:none，预览按需打开）⇒ 该夹具里的加工项名称仍不该出现在订单详情 DOM。
  test('加工项表已从订单详情退场（屏幕与常驻打印联都不再出现加工项名称）', async ({ page }) => {
    await expect(page.getByText('韩式打褶定型')).toHaveCount(0)
  })

  test('收货信息应显示收货人、电话、地址', async ({ page }) => {
    // ⚠️ strict-mode：「收货信息」有区块标题（h2）与打印联小节标题两份
    await expect(page.getByText('收货信息').first()).toBeVisible()
    // ⚠️ strict-mode：收货人/电话/地址同样有「屏幕版 + ShipmentDoc 打印联」两份（ShipmentDoc 常驻 DOM）
    await expect(page.getByText('张三').first()).toBeVisible()
    await expect(page.getByText('13800138000').first()).toBeVisible()
    await expect(page.getByText('浙江省杭州市西湖区文三路100号').first()).toBeVisible()
  })

  test('点击关闭订单应弹出确认对话框', async ({ page }) => {
    await page.getByRole('button', { name: '关闭订单' }).click()
    const closeModal = page.locator('.fixed.inset-0')
    await expect(closeModal.getByText('关闭订单').first()).toBeVisible()
    await expect(closeModal.getByText(/确定关闭当前订单/)).toBeVisible()
  })

  test('关闭订单对话框应显示预设原因', async ({ page }) => {
    await page.getByRole('button', { name: '关闭订单' }).click()
    const closeModal = page.locator('.fixed.inset-0')
    await expect(closeModal.getByText('缺货')).toBeVisible()
    await expect(closeModal.getByText('过期未付款')).toBeVisible()
    await expect(closeModal.getByText('协商一致')).toBeVisible()
    await expect(closeModal.getByText('备注其它原因')).toBeVisible()
  })

  test('点击确认付款应弹出确认对话框', async ({ page }) => {
    await page.getByRole('button', { name: /确认付款/ }).click()
    const confirmPaymentModal = page.locator('.fixed.inset-0')
    await expect(confirmPaymentModal.getByText('确认付款')).toBeVisible()
    await expect(confirmPaymentModal.getByText(/确认已收到付款/)).toBeVisible()
  })
})

test.describe('订单详情 - 待发货状态', () => {
  test.beforeEach(async ({ page }) => {
    const pendingShipOrder = { ...MOCK_ORDER_PENDING, id: 'order_pending_ship', status: 'pending_shipment', paidAt: '2025-01-15T11:00:00Z' }
    await page.route('**/api/admin/orders/order_pending_ship', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ code: 200, data: pendingShipOrder }),
      })
    })
    await page.goto('/orders/order_pending_ship')
    await expect(page.getByRole('heading', { name: '订单详情' })).toBeVisible({ timeout: 10_000 })
  })

  test('待发货应显示发货按钮', async ({ page }) => {
    await expect(page.getByRole('button', { name: /发货/ })).toBeVisible()
  })

  test('点击发货应跳转到发货页面', async ({ page }) => {
    await page.getByRole('button', { name: /发货/ }).click()
    await page.waitForURL(/\/orders\/order_pending_ship\/ship/)
  })
})

test.describe('订单详情 - 已发货状态', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/admin/orders/order_002', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ code: 200, data: MOCK_ORDER_SHIPPED }),
      })
    })

    await page.goto('/orders/order_002')
    await expect(page.getByRole('heading', { name: '订单详情' })).toBeVisible({ timeout: 10_000 })
  })

  test('已发货应显示编辑物流和确认收货按钮', async ({ page }) => {
    await expect(page.getByRole('button', { name: '编辑物流' })).toBeVisible()
    await expect(page.getByRole('button', { name: /确认收货/ })).toBeVisible()
  })

  test('点击确认收货应弹出确认对话框', async ({ page }) => {
    await page.getByRole('button', { name: /确认收货/ }).click()
    const receiveModal = page.locator('.fixed.inset-0')
    await expect(receiveModal.getByText('确认收货')).toBeVisible()
    await expect(receiveModal.getByText(/确认客户已收到货物/)).toBeVisible()
  })
})

test.describe('订单详情 - 已完成状态', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/admin/orders/order_003', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ code: 200, data: MOCK_ORDER_COMPLETED }),
      })
    })

    await page.goto('/orders/order_003')
    await expect(page.getByRole('heading', { name: '订单详情' })).toBeVisible({ timeout: 10_000 })
  })

  test('已完成状态不应显示操作按钮', async ({ page }) => {
    await expect(page.getByRole('button', { name: '关闭订单' })).toBeHidden()
    // ⚠️ 子串误匹配：`{ name: '发货' }` 默认按**子串**匹配 —— 页面上的「打印」入口、
    //    「编辑物流」等非动作键都可能被误命中（改前 completed 态还渲染过「打印发货单」，其
    //    accessible name 含「发货」，正是这条 exact 的来历）。仍用 exact 收窄到真正的「发货」动作键。
    await expect(page.getByRole('button', { name: '发货', exact: true })).toBeHidden()
  })

  test('面包屑应可点击返回订单列表', async ({ page }) => {
    await page.getByRole('button', { name: '销售订单' }).first().click()
    await page.waitForURL(/\/orders/)
  })
})
