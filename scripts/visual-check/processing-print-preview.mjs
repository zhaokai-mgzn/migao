import { chromium } from 'playwright'

// 订单详情「打印加工单」预览层的**视觉验收**脚本（issue #9986）。
//
// 用法（在 `frontend/admin-web` 先 `npm run build`）：
//   1) `npx next start -p 3128`
//   2) `node scripts/visual-check/processing-print-preview.mjs`（BASE 默认 3128）
// 产物：`/tmp/processing-print-preview.png`（预览层整帧）/ `/tmp/processing-print-paper.png`（纸框）。
//
// 为什么要它：「加工费组合」由补位行改为独立列后，列宽是否错位、长文案是否撑歪行高、
// 加粗是否真的生效，只能「看」出来。只读、mock 全部 API（免登录）。
//
// 判据（人 / AI 读图）：① 表头 = 帘种 / 货号 / 颜色 / 门幅 / 加工项 / 用料 / 批号 / 备注（8 列；issue #10024）；
// ② 「帘种」在第一列（布帘 / 纱帘）；「加工项」在门幅之后、用料之前（issue #9988 改名），
//    值只留名称（不带数量），整格加粗；③ 不再出现补位行；④ 不用横向滚动就能看全 8 列，表头不溢出。
const BASE = process.env.VISUAL_BASE || 'http://127.0.0.1:3128'
const ORDER_ID = 'order_processing_9986'

const ORDER = {
  id: ORDER_ID,
  orderNo: 'CSO202612160001',
  customerName: '回归客户-01',
  customerPhone: '13900003001',
  customerAddress: '杭州',
  totalAmount: 268.8,
  actualAmount: 268.8,
  discountAmount: 0,
  status: 'producing',
  hasProcessing: true,
  remark: '客户要求工作日送达',
  logisticsType: 'logistics',
  logisticsCompany: '顺丰速运',
  createdAt: '2026-12-16T09:00:00+08:00',
  items: [
    {
      id: 'item_001',
      productId: 'prod_001',
      productName: '奶油风纯色遮光窗帘 桂月白露系列',
      skuCode: '2659',
      quantity: 6,
      unitPrice: 30.8,
      amount: 184.8,
      subtotal: 184.8,
      width: 3,
      height: 2.6,
      processingInfo: {
        colorName: '2659-01 桂月白露',
        doorWidth: '2.8米',
        componentRole: '主布',
      },
      processingFee: 42,
    },
  ],
}

const PROCESSING_ORDER = {
  id: 'po_9986',
  orderId: ORDER_ID,
  orderNo: ORDER.orderNo,
  processingOrderNo: 'JG-20261216-0001',
  status: 'issued',
  expectedDeliveryDate: '2026-12-16',
  createdAt: '2026-12-16T09:00:00+08:00',
  customerName: ORDER.customerName,
  items: [
    {
      itemId: 'item_001',
      unit: '米',
      batchNo: 'PC-20261216-0001',
      processingItems: [
        { id: 'pi-1', name: '定型', quantity: 6 },
        { id: 'pi-2', name: '韩褶', quantity: 6 },
        { id: 'pi-3', name: '超宽', quantity: 6 },
      ],
    },
  ],
}

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 })
const page = await ctx.newPage()
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 160)) })

const json = (data) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, code: 200, data }) })

await page.route('**/api/**', (r) => r.fulfill(json([])))
await page.route('**/api/auth/refresh', (r) => r.fulfill(json({ accessToken: 'dev-token', expiresIn: 3600 })))
await page.route('**/api/auth/me', (r) => r.fulfill(json({
  id: 'u1', username: 'admin', name: '管理员', tenantId: 1,
  roles: ['admin'], permissions: ['*'], menus: [],
})))
await page.route('**/api/admin/user/info', (r) => r.fulfill(json({
  id: 'u1', username: 'admin', name: '管理员', tenantId: 1,
  roles: ['admin'], permissions: ['*'], menus: [],
})))
await page.route('**/api/admin/orders/*/shipments', (r) => r.fulfill(json({ order_id: ORDER_ID, order_no: ORDER.orderNo, status: ORDER.status, shipments: [] })))
await page.route('**/api/admin/production/orders/*/operations', (r) => r.fulfill(json({ positions: [] })))
await page.route(`**/api/admin/processing-orders/${ORDER_ID}`, (r) => r.fulfill(json(PROCESSING_ORDER)))
await page.route(`**/api/admin/orders/${ORDER_ID}`, (r) => r.fulfill(json(ORDER)))
await page.route('**/api/admin/settings/payment-qrcodes', (r) => r.fulfill(json({})))

await page.goto(`${BASE}/orders/${ORDER_ID}`, { waitUntil: 'domcontentloaded' })
await page.getByTestId('order-print-entry').click({ timeout: 45000 })
await page.getByTestId('print-preview-doc-processing').click({ timeout: 45000 })
await page.waitForSelector('[data-testid="print-preview-paper"]', { timeout: 45000 })
await page.waitForTimeout(800)

const probe = await page.evaluate(() => {
  const paper = document.querySelector('[data-testid="print-preview-paper"]')
  const area = paper?.querySelector('.processing-print-area')
  const heads = Array.from(area?.querySelectorAll('.processing-doc-table thead th') ?? []).map((el) => el.textContent?.trim() ?? '')
  const cells = Array.from(area?.querySelectorAll('.processing-doc-table tbody tr') ?? []).map((tr) =>
    Array.from(tr.querySelectorAll('td')).map((td) => td.textContent?.trim() ?? '')
  )
  const combo = area?.querySelector('[data-testid="processing-doc-combo"]')
  const headOverflow = Array.from(area?.querySelectorAll('.processing-doc-table thead th') ?? []).map((el) => ({
    text: el.textContent?.trim() ?? '',
    overflowPx: Math.round(el.scrollWidth - el.clientWidth),
    widthPx: Math.round(el.getBoundingClientRect().width),
  }))
  // 「用料」列名按行单位显示（`用料` / `用料(米)`，issue #10024）—— 第 6 列两种都接受
  const expectedHeads = ['帘种', '货号', '颜色', '门幅', '加工项', '', '批号', '备注']
  const curtain = area?.querySelector('[data-testid="processing-doc-curtain-type"]')
  return {
    headOverflow,
    heads,
    headsMatchExpected:
      expectedHeads.length === heads.length &&
      expectedHeads.every((h, i) => (h === '' ? /^用料(\(.+\))?$/.test(heads[i]) : heads[i] === h)),
    curtainColumnIndex: heads.indexOf('帘种'),
    curtainValue: curtain?.textContent?.trim() ?? '',
    comboColumnIndex: heads.indexOf('加工项'),
    comboValue: combo?.textContent?.trim() ?? '',
    comboCellWeight: combo ? getComputedStyle(combo).fontWeight : '',
    comboCellBold: combo ? Number(getComputedStyle(combo).fontWeight) >= 600 : false,
    comboCellClass: combo?.className ?? '',
    rowCells: cells.map((r) => r.length),
    hasComboRow: cells.some((r) => ['加工费组合', '加工项'].includes(r[0] ?? '')),
    scrollWidth: area?.scrollWidth ?? 0,
    clientWidth: area?.clientWidth ?? 0,
  }
})
console.log('probe:', JSON.stringify(probe))

await page.screenshot({ path: '/tmp/processing-print-preview.png', fullPage: true })
await page.locator('[data-testid="print-preview-paper"]').screenshot({ path: '/tmp/processing-print-paper.png' })
console.log('shot: /tmp/processing-print-preview.png + /tmp/processing-print-paper.png')

await browser.close()
