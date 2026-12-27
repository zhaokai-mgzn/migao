// case_ids: BM-078, BM-081, BM-086, BM-087
/**
 * 工人端**全局悬浮「扫一扫」→ 报工页（全量工序 / 成功强提示）**的 H5 e2e 腿（issue #10022 → #10063）。
 *
 * ## 为什么这条腿跑 H5 产物
 *
 * 本仓的工人端是**一套源码两个编译目标**（小程序 + `/b/` H5）。小程序真机腿不在 CI（要人 + 真微信），
 * 而「悬浮扫码钮 / 全量工序 / 成功卡」都是**同一份 React 页面** ⇒ H5 产物可以钉住装配与动线：
 *
 * 1. 工人页右下角显示固定悬浮「扫一扫」（不是菜单行卡、不是顶部 sticky 条）；
 * 2. 点它 ⇒ `Taro.scanCode`（H5 走微信 JS-SDK，本腿用 `addInitScript` 垫一个 `wx.scanQRCode`
 *    返回纸上的 `/s/<短码>`）⇒ **端内**落到报工页（`?t=`），不是外跳浏览器；
 * 3. 报工页把 `set_overview` 的**全部**工序摆出来（含别人那道），只给绑定那道打「我的报工」；
 * 4. 点「报工」⇒ 绿色大号成功卡（本笔 / 工人）；#10203 起成功卡不再自造「下一道」提示；
 * 5. 本套工序显示报工时间，报工人整行完整显示（不折叠、不截断——issue #10247）。
 *
 * ## 边界（照实登记）
 *
 * - 后端用 `page.route` 垫固定响应（本腿判**页面装配**，不判服务端推断 / 记账；那些在 JUnit + jest）；
 * - 不做像素基线（与同目录 tabBar / input-center 两条腿同口径）：颜色 / 观感靠截图人工复核；
 * - 小程序真机（胶囊菜单 / 原生扫码弹窗）仍需人 + 真微信，不在本腿。
 */
import { test, expect, type Page } from '@playwright/test'

// 🔴 H5 的 `Taro.scanCode` 只在**微信内置浏览器**可用（`canUseNativeScan()` = UA 含 MicroMessenger
// 且 `window.wx.scanQRCode` 存在，见 frontend/bmini-app/src/utils/platform.ts）⇒ 本腿必须用微信 UA，
// 否则悬浮扫码钮会（正确地）不渲染，判据变成空跑。
test.use({
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ' +
    'Mobile/15E148 MicroMessenger/8.0.49(0x18003128) NetType/WIFI Language/zh_CN',
})

const HOME = '/#/pages/worker/home/index'
const REPORT = '/#/pages/worker/report/index?t=ab12cd34'

const WORKER = {
  session_id: 'sess-preview',
  worker_id: 'w-1',
  worker_no: 'yj001',
  worker_name: '裁布-娜娜',
}

/** 本套工序的**全量**总览：两个部位、三道工序（「车被」是绑定那道）。 */
const SET_OVERVIEW = {
  set_no: 2,
  positions: [
    {
      order_item_id: 'item-1',
      position_name: '布帘',
      operations: [
        // 已报工的那道排在最前（服务端按 reported_at 升序）：多名报工人 + 报工时间（issue #10247）
        {
          operation_id: 'op-4', logical_name: '量尺', qty: 11, unit: '米', status: 'done', done_qty: 11,
          workers: ['李师傅', '王师傅', '赵师傅'], reported_at: '2026-12-20T09:05:00+08:00',
        },
        { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
        { operation_id: 'op-2', logical_name: '定型', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
      ],
    },
    {
      order_item_id: 'item-2',
      position_name: '纱帘',
      operations: [
        { operation_id: 'op-3', logical_name: '精裁', qty: 2, unit: '片', status: 'pending', done_qty: 0 },
      ],
    },
  ],
}

const SCAN_VIEW = {
  granularity: 'set_position',
  order_id: 'o-1',
  processing_order_no: 'JG-20261217-0001',
  set_no: 2,
  set_index: 14,
  position: { order_item_id: 'item-1', position_name: '布帘', position_kind: '布帘' },
  operation: { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米' },
  alternatives: [],
  needs_selection: [],
  completed: false,
  set_progress: { done: 1, total: 3 },
  worker_operations: ['车被'],
  set_overview: SET_OVERVIEW,
}

const COMPLETE_VIEW = {
  next_operation: { operation_id: 'op-2', logical_name: '定型', qty: 11, unit: '米' },
  next_alternatives: [],
  set_completed: false,
  set_progress: { done: 2, total: 3 },
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
  'content-type': 'application/json',
}

/** 把工人端会用到的读写端点垫成固定响应（同源请求；见文件头边界）。 */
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
    } else if (path.endsWith('/api/worker/production/scan/complete')) {
      body = { success: true, data: COMPLETE_VIEW }
    }
    await route.fulfill({ status: 200, headers: CORS, body: JSON.stringify(body) })
  })
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // Taro H5 的 storage 形如 `{data: value}`（见 @tarojs/taro-h5 的 storage 实现）
    localStorage.setItem('worker_session_id', JSON.stringify({ data: 'sess-preview' }))
    localStorage.setItem(
      'worker_current',
      JSON.stringify({ data: { worker_id: 'w-1', worker_no: 'yj001', worker_name: '裁布-娜娜' } }),
    )
    // H5 的 Taro.scanCode 走微信 JS-SDK 通道（taro-h5 的 scanQRCode）；垫一个「扫到纸上短链」的回调。
    ;(window as any).wx = {
      scanQRCode: (options: any) => {
        setTimeout(() => {
          options.success({ errMsg: 'scanQRCode:ok', resultStr: 'https://app.cytda.com/s/ab12cd34' })
        }, 0)
      },
    }
  })
  await mockWorkerApi(page)
})

/**
 * 等 Taro H5 的**页面切换动画落位**（新页从右侧滑入）。
 *
 * 判据本身不受影响，但截图若拍在滑入一半，会读成「内容右移/被裁」的布局缺陷（实测踩过：
 * 390 宽截图左半空白、内容挤在右缘）。⇒ 只等「最上层 `.taro_page` 的 left 归零」，
 * 不是定长 sleep。
 */
async function waitForPageSettled(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const pages = Array.from(document.querySelectorAll('.taro_page')) as HTMLElement[]
    const last = pages[pages.length - 1]
    if (!last) return false
    const rect = last.getBoundingClientRect()
    return Math.abs(rect.left) < 1 && rect.width > 0
  })
}

test('① 工作台全局悬浮「扫一扫」⇒ 端内落到报工页；报工页展示全部工序 + 我的报工', async ({ page }) => {
  await page.goto(HOME)

  const scanbar = page.getByTestId('worker-scanbar')
  await expect(scanbar).toBeVisible()
  await expect(page.getByTestId('worker-scanbar-button')).toHaveText('扫一扫')
  // 形态：右下角固定悬浮（position: fixed + safe-area 由 CSS 承担），不是页面顶部 sticky 条
  const geometry = await page.evaluate(() => {
    const fab = document.querySelector('[data-testid="worker-scanbar"]') as HTMLElement | null
    const button = document.querySelector('[data-testid="worker-scanbar-button"]') as HTMLElement | null
    if (!fab || !button) return null
    const rect = button.getBoundingClientRect()
    return {
      position: getComputedStyle(fab).position,
      right: window.innerWidth - rect.right,
      bottom: window.innerHeight - rect.bottom,
    }
  })
  // geometry 为 null（元素没找到）时下面的 position 断言当场判红，不再补一条弱断言
  expect(geometry?.position).toBe('fixed')
  // 悬浮在右下侧（在视口内、离右/下边缘都留了余量）
  expect(geometry!.right).toBeGreaterThanOrEqual(0)
  expect(geometry!.right).toBeLessThan(120)
  expect(geometry!.bottom).toBeGreaterThanOrEqual(0)
  expect(geometry!.bottom).toBeLessThan(160)
  // 工作台截图（悬浮扫码钮 + 身份卡 + 菜单；人工 / AI 读图复核）。
  // 🔴 不用 fullPage：全页截图会把页面滚到底，随后导航到报工页时截图会拍到空白区（实测踩过）。
  await page.screenshot({ path: 'test-results/bmini/worker-home-scanbar.png' })

  await page.getByTestId('worker-scanbar-button').click()
  await expect(page).toHaveURL(/#\/pages\/worker\/report\/index\?t=ab12cd34/)
  await waitForPageSettled(page)
  // Taro H5 把上一页留在 DOM 里（返回栈）⇒ 用 `last()` 指名当前页的那一个悬浮钮
  await expect(page.getByTestId('worker-scanbar').last()).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(page.getByTestId('worker-report-card')).toBeVisible()

  const overview = page.getByTestId('worker-report-overview')
  await expect(overview).toBeVisible()
  await expect(overview).toContainText('本套工序 · 共 4 道')
  await expect(overview).toContainText('定型') // 别人那道也在
  await expect(overview).toContainText('精裁')
  await expect(page.getByTestId('worker-report-overview-mine-0-1')).toContainText('我的报工')
  // issue #10247：报工时间 + 报工人完整显示（整行 meta、不折叠、不省略号截断）
  const workers = page.getByTestId('worker-report-overview-workers-0-0')
  await expect(workers).toHaveText('李师傅、王师傅、赵师傅')
  await expect(page.getByTestId('worker-report-overview-time-0-0')).toHaveText(
    '报工时间：2026-12-20 09:05',
  )
  const metaReadout = await page.getByTestId('worker-report-overview-meta-0-0').evaluate((el) => {
    const names = el.querySelector('[data-testid="worker-report-overview-workers-0-0"]') as HTMLElement | null
    const cs = names ? getComputedStyle(names) : null
    const meta = el.getBoundingClientRect()
    const row = el.parentElement?.getBoundingClientRect()
    return {
      whiteSpace: cs?.whiteSpace ?? '',
      textOverflow: cs?.textOverflow ?? '',
      overflow: cs?.overflow ?? '',
      scrollWidth: names?.scrollWidth ?? 0,
      clientWidth: names?.clientWidth ?? 0,
      metaWidth: meta.width,
      rowWidth: row?.width ?? 0,
    }
  })
  expect(metaReadout.whiteSpace).toBe('normal')
  expect(metaReadout.textOverflow).not.toBe('ellipsis')
  expect(metaReadout.overflow).not.toBe('hidden')
  expect(metaReadout.scrollWidth).toBeLessThanOrEqual(metaReadout.clientWidth + 1)
  // 报工人/报工时间独占工序行下方的整行（不是被挤在工序名单元格里）
  expect(metaReadout.metaWidth).toBeGreaterThan(metaReadout.rowWidth * 0.9)
  // issue #10081：报工页不再有与悬浮「扫一扫」重复的「再扫一张」按钮
  await expect(page.getByTestId('worker-report-rescan')).toHaveCount(0)
  // 截图（人工 / AI 读图复核观感；不做像素基线）
  await page.screenshot({ path: 'test-results/bmini/worker-report-overview.png', fullPage: true })
})

test('② 报工成功 ⇒ 大号成功卡（本笔 / 工人；不再自造「下一道」）', async ({ page }) => {
  await page.goto(REPORT)
  await expect(page.getByTestId('worker-report-submit')).toBeVisible()

  await page.getByTestId('worker-report-submit').click()
  const success = page.getByTestId('worker-report-success')
  await expect(success).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(success).toContainText('报工成功')
  await expect(success).toContainText('车被')
  await expect(success).toContainText('裁布-娜娜')
  await expect(page.getByTestId('worker-report-success-next')).toHaveCount(0)
  await expect(success).not.toContainText('下一道')
  await page.screenshot({ path: 'test-results/bmini/worker-report-success.png', fullPage: true })
})

test('③ 悬浮「扫一扫」更小、可拖拽且拖拽不误触发扫码（issue #10081）', async ({ page }) => {
  await page.goto(HOME)
  // 启动占位（#10650 起延迟 1s 才撤）是 fixed 全屏层；raw mouse 拖动不走 actionability，先等它隐藏。
  await expect(page.locator('#app-boot')).toBeHidden()
  const fab = page.getByTestId('worker-scanbar')
  const button = page.getByTestId('worker-scanbar-button')
  await expect(button).toBeVisible()

  // 更小：旧版 design 192×112（390 视口约 100×58 CSS px）⇒ 新尺寸应明显更小
  const size = await button.boundingBox()
  if (!size) throw new Error('worker-scanbar-button 不在视口内（boundingBox 为空）')
  expect(size.width).toBeLessThan(85)
  expect(size!.height).toBeLessThan(50)

  const before = await fab.boundingBox()
  await page.mouse.move(before!.x + before!.width / 2, before!.y + before!.height / 2)
  await page.mouse.down()
  await page.mouse.move(before!.x - 60, before!.y - 120, { steps: 8 })
  await page.mouse.up()
  const after = await fab.boundingBox()
  expect(after!.x).toBeLessThan(before!.x - 30)
  expect(after!.y).toBeLessThan(before!.y - 60)
  // 拖拽松手后不触发扫码（仍在工作台）
  await expect(page).not.toHaveURL(/#\/pages\/worker\/report\/index/)

  // 轻点仍正常扫码落地
  await button.click()
  await expect(page).toHaveURL(/#\/pages\/worker\/report\/index\?t=ab12cd34/)
})
