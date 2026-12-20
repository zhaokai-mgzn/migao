// case_ids: BM-088
/**
 * 工人端「字体大小」设置的 H5 e2e 腿（issue #10256）。
 *
 * 判**真实渲染后的计算字号**（不是「标记在 bundle 里」）：
 * 1. 工人首页默认标准；点「字体大小」选「大」⇒ 根节点挂 `font-scale--large`、标题计算字号 = ×1.25、
 *    localStorage 写入、刷新后仍保留；
 * 2. 扫码报工页页头入口选「大 / 特大」⇒ 标题计算字号 = ×1.25 / ×1.5、无横向溢出；
 *    选回「标准」⇒ 移除缩放类、字号回到原值。
 *
 * 边界：后端用 `page.route` 垫固定响应（与 bmini-worker-scan-report.spec.ts 同口径）；
 * 小程序真机（微信原生 actionSheet）仍需真机；H5 的 Taro actionSheet 是本腿实际走的路径。
 */
import { test, expect, type Page } from '@playwright/test'

const HOME = '/#/pages/worker/home/index'
const REPORT = '/#/pages/worker/report/index?t=ab12cd34'

const WORKER = {
  session_id: 'sess-preview',
  worker_id: 'w-1',
  worker_no: 'yj001',
  worker_name: '裁布-娜娜',
}

/** 报工页一屏的最小服务端形状（与 bmini-worker-scan-report.spec.ts 的 SCAN_VIEW 同源）。 */
const SCAN_VIEW = {
  granularity: 'set_position',
  order_id: 'o-1',
  processing_order_no: 'JG-20261220-0001',
  set_no: 2,
  set_index: 14,
  position: { order_item_id: 'item-1', position_name: '布帘', position_kind: '布帘' },
  operation: { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米' },
  alternatives: [],
  needs_selection: [],
  completed: false,
  set_progress: { done: 1, total: 3 },
  worker_operations: ['车被'],
  set_overview: {
    set_no: 2,
    positions: [
      {
        order_item_id: 'item-1',
        position_name: '布帘',
        operations: [
          { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
          { operation_id: 'op-2', logical_name: '定型', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
        ],
      },
    ],
  },
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
  'content-type': 'application/json',
}

async function mockWorkerApi(page: Page): Promise<void> {
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS })
      return
    }
    const path = new URL(request.url()).pathname
    let body: any = { success: true, data: null }
    if (path.endsWith('/api/worker/production/current-worker')) {
      body = { success: true, data: WORKER }
    } else if (path.endsWith('/api/worker/me')) {
      body = {
        success: true,
        data: {
          pages: ['report', 'piecework', 'stock', 'rework', 'cut_calc', 'inspect', 'inbound', 'reprint', 'shipment', 'to_ship'],
        },
      }
    } else if (path.endsWith('/api/worker/shipment/orders')) {
      body = { success: true, data: { items: [] } }
    } else if (path.endsWith('/api/worker/production/rework-orders')) {
      body = { success: true, data: { orders: [] } }
    } else if (path.endsWith('/api/worker/production/scan')) {
      body = { success: true, data: SCAN_VIEW }
    }
    await route.fulfill({ status: 200, headers: CORS, body: JSON.stringify(body) })
  })
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // Taro H5 的 storage 形如 `{data: value}`（与 bmini-worker-scan-report.spec.ts 同口径）
    localStorage.setItem('worker_session_id', JSON.stringify({ data: 'sess-preview' }))
    localStorage.setItem(
      'worker_current',
      JSON.stringify({ data: { worker_id: 'w-1', worker_no: 'yj001', worker_name: '裁布-娜娜' } }),
    )
  })
  await mockWorkerApi(page)
})

/** 点开入口 → 在 Taro H5 actionSheet 的单元格里点精确文案（「大」不能误点「特大」）。 */
async function chooseScale(page: Page, testId: string, label: string): Promise<void> {
  await page.getByTestId(testId).last().click()
  const cell = page.locator('.taro-actionsheet__cell').filter({ hasText: new RegExp(`^${label}$`) }).last()
  await expect(cell).toBeVisible()
  await cell.click()
  // 等 actionSheet 真正收起（隐藏动画 200ms 后才 display:none；否则截图会拍到遮罩 + 选项面板，读图会误判版面）
  await page.waitForFunction(() => {
    const sheets = Array.from(document.querySelectorAll('.taro__actionSheet'))
    return sheets.every((el) => getComputedStyle(el).display === 'none')
  })
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
}

/** 取元素计算字号（px，小数）。 */
async function fontSizeOf(page: Page, selector: string): Promise<number> {
  return page.locator(selector).last().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
}

test('① 工人首页：默认标准；选「大」即刻放大并本机记忆（刷新后仍在）', async ({ page }) => {
  await page.goto(HOME)
  const root = page.locator('.worker-home').last()
  await expect(root).toBeVisible()
  await expect(page.getByTestId('worker-home-font-scale').last()).toContainText('字体大小：标准')
  const base = await fontSizeOf(page, '.worker-home__worker-name')

  await chooseScale(page, 'worker-home-font-scale', '大')
  await expect(root).toHaveClass(/font-scale--large/)
  await expect(page.getByTestId('worker-home-font-scale').last()).toContainText('字体大小：大')
  const large = await fontSizeOf(page, '.worker-home__worker-name')
  expect(large / base).toBeCloseTo(1.25, 1)
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('ui_font_scale') || '{}').data)
  expect(stored).toBe('large')
  await page.screenshot({ path: 'test-results/bmini/worker-font-scale-home-large.png' })

  // 本机记忆：刷新后仍是「大」
  await page.reload()
  await expect(page.locator('.worker-home').last()).toHaveClass(/font-scale--large/)
  await expect(page.getByTestId('worker-home-font-scale').last()).toContainText('字体大小：大')

  // 特大档：身份卡上的「字体大小 / 退出」与菜单卡不横向溢出
  await chooseScale(page, 'worker-home-font-scale', '特大')
  await expect(page.locator('.worker-home').last()).toHaveClass(/font-scale--xlarge/)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.screenshot({ path: 'test-results/bmini/worker-font-scale-home-xlarge.png' })
})

test('② 报工页：页头可调「大 / 特大」，字号逐档放大且无横向溢出；选回标准恢复', async ({ page }) => {
  await page.goto(REPORT)
  const root = page.locator('.worker-report').last()
  await expect(root).toBeVisible()
  await expect(page.locator('.worker-report__title').last()).toBeVisible()
  await expect(page.getByTestId('worker-report-font-scale').last()).toContainText('字体大小：标准')
  const base = await fontSizeOf(page, '.worker-report__title')

  await chooseScale(page, 'worker-report-font-scale', '大')
  await expect(root).toHaveClass(/font-scale--large/)
  const large = await fontSizeOf(page, '.worker-report__title')
  expect(large / base).toBeCloseTo(1.25, 1)
  await page.screenshot({ path: 'test-results/bmini/worker-font-scale-report-large.png', fullPage: true })

  await chooseScale(page, 'worker-report-font-scale', '特大')
  await expect(root).toHaveClass(/font-scale--xlarge/)
  const xlarge = await fontSizeOf(page, '.worker-report__title')
  expect(xlarge / base).toBeCloseTo(1.5, 1)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  // 特大档下「本套工序」行：工序名不能被三个数字列挤成 0 宽（390 宽实测过名称与「我的工序」重叠）
  const op = await page.locator('.worker-report__overview-op').last().boundingBox()
  const mine = await page.locator('.worker-report__overview-mine').last().boundingBox()
  expect(op?.width ?? 0).toBeGreaterThanOrEqual(25)
  expect(mine?.x ?? 0).toBeGreaterThanOrEqual((op?.x ?? 0) + (op?.width ?? 0) - 1)
  await page.screenshot({ path: 'test-results/bmini/worker-font-scale-report-xlarge.png', fullPage: true })

  await chooseScale(page, 'worker-report-font-scale', '标准')
  await expect(root).not.toHaveClass(/font-scale--/)
  const restored = await fontSizeOf(page, '.worker-report__title')
  expect(restored).toBeCloseTo(base, 1)
  await page.screenshot({ path: 'test-results/bmini/worker-font-scale-report-standard.png', fullPage: true })
})
