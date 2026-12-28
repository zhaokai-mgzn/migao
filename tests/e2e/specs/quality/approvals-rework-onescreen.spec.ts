// case_ids: UI-169, UI-210
/**
 * 审批中心 / 返工单列表一屏自适应 Batch 4（issue #10233，父单 #10218）。
 *
 * 覆盖 /approvals 与 /rework-orders：1440×700 页面框架一屏、数据区内部滚动；
 * 1920×1080 同一份数据下数据区更高、完整可见行更多；筛选、计数与操作列保持可达。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

const ROW_COUNT = 20

function makeApprovals(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `core-approval-${i + 1}`,
    objectType: 'price_change',
    objectRef: `SO-20261220-${String(i + 1).padStart(4, '0')}`,
    objectLabel: `审批对象 ${String(i + 1).padStart(2, '0')}`,
    amount: 1200 + i,
    payload: null,
    reason: '一屏自适应几何夹具',
    status: 'pending',
    requestedBy: 'u-other',
    requestedByName: '申请人',
    requestedAt: '2026-12-20T10:00:00+08:00',
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
    decisionNote: null,
    consumedAt: null,
    consumedRef: null,
  }))
}

function makeReworks(count = ROW_COUNT) {
  return Array.from({ length: count }, (_, i) => ({
    id: `core-rework-${i + 1}`,
    reworkNo: `FG-20261220-${String(i + 1).padStart(4, '0')}`,
    source: i % 2 ? 'worker' : 'after_sales',
    afterSalesTicketId: i % 2 ? '' : `013142cd18193723ce1e6b31ab2884${String(i % 10).padStart(2, '0')}`,
    afterSalesTicketNo: i % 2 ? null : `SH-20261220-${String(i + 1).padStart(4, '0')}`,
    orderId: null,
    orderNo: null,
    processingOrderId: 'po-1',
    processingOrderNo: 'JG-20261220-0001',
    operationName: '帘头拼缝',
    qty: 2,
    workerName: '李师傅',
    orderItemId: null,
    setId: null,
    setNo: null,
    positionName: '布帘',
    status: i % 2 ? 'in_progress' : 'draft',
    reason: '作废订单不应开返工，需要重新核对客户确认单与加工单（一屏自适应几何夹具）',
    createdByName: '王小美',
    startedAt: i % 2 ? '2026-12-20T09:10:00+08:00' : null,
    completedAt: null,
  }))
}

async function mockBatch4(page: Page) {
  await page.route('**/api/admin/approvals*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeApprovals() }),
    }),
  )
  await page.route('**/api/admin/rework-orders*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: makeReworks() }),
    }),
  )
}

type Config = {
  key: string
  path: string
  heading: string
  rowCount: number
  scrollerSelector: string
  tableSelector: string
  filterSelectors: string[]
}

const CONFIGS: Config[] = [
  {
    key: 'approvals',
    path: '/approvals',
    heading: '审批中心',
    rowCount: ROW_COUNT,
    scrollerSelector: '[data-testid="approvals-table-scroll"]',
    tableSelector: '[data-testid="approvals-table"]',
    filterSelectors: [
      '[data-testid="approvals-filter-type"]',
      '[data-testid="approvals-filter-status"]',
    ],
  },
  {
    key: 'rework',
    path: '/rework-orders',
    heading: '返工单',
    rowCount: ROW_COUNT,
    scrollerSelector: '[data-testid="rework-table-scroll"]',
    tableSelector: '[data-testid="rework-orders-table"]',
    filterSelectors: ['[data-testid="rework-filter-status"]'],
  },
]

async function openList(page: Page, c: Config) {
  await page.setViewportSize({ width: 1440, height: 700 })
  await page.goto(c.path)
  await expect(page.getByRole('heading', { name: c.heading })).toBeVisible({ timeout: 30_000 })
  await expect(page.locator(`${c.tableSelector} tbody tr`)).toHaveCount(c.rowCount, { timeout: 20_000 })
  await page.evaluate(() => document.fonts.ready.then(() => null))
  await page.waitForTimeout(500)
  await page.evaluate(() => window.scrollTo(0, 0))
}

async function measure(page: Page, c: Config) {
  return page.evaluate((cfg) => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const rows = Array.from(document.querySelectorAll(`${cfg.tableSelector} tbody tr`)).filter(
      (row) => row.querySelectorAll('td').length >= 2,
    )
    const scroller = document.querySelector(cfg.scrollerSelector)
    const scrollerRect = scroller ? scroller.getBoundingClientRect() : null
    const visibleRows = scrollerRect
      ? rows.filter((row) => {
          const r = row.getBoundingClientRect()
          return r.top >= scrollerRect.top - 1 && r.bottom <= scrollerRect.bottom + 1
        }).length
      : 0
    const actionBoxes = Array.from(document.querySelectorAll('[data-testid^="approval-actions-"], [data-testid^="rework-actions-"]'))
    const actionsVisible =
      !!scrollerRect &&
      actionBoxes.length > 0 &&
      actionBoxes.every((action) => {
        const r = action.getBoundingClientRect()
        return r.left >= scrollerRect.left - 1 && r.right <= scrollerRect.right + 1
      })
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollY: window.scrollY,
      title: box(document.querySelector('h1')),
      counts: box(document.querySelector('[data-testid$="-counts"]')),
      filters: cfg.filterSelectors.map((selector) => box(document.querySelector(selector))),
      tableHead: box(document.querySelector(`${cfg.tableSelector} thead`)),
      scroller: scroller
        ? {
            ...box(scroller),
            clientHeight: scroller.clientHeight,
            scrollHeight: scroller.scrollHeight,
            overflowY: getComputedStyle(scroller).overflowY,
          }
        : null,
      rows: rows.length,
      visibleRows,
      actionCount: actionBoxes.length,
      actionsVisible,
    }
  }, c)
}

async function stickyHeaderCheck(page: Page, c: Config) {
  return page.evaluate(async (cfg) => {
    const sc = document.querySelector(cfg.scrollerSelector)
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
  }, c)
}

function expectFrame(m: Awaited<ReturnType<typeof measure>>, height: number, c: Config) {
  expect(m.scrollWidth, `${c.key} 出现横向溢出`).toBeLessThanOrEqual(m.viewport.width + 1)
  expect(m.scrollHeight, `${c.key} 出现整页纵向滚动`).toBeLessThanOrEqual(height + 1)
  for (const [name, value] of Object.entries({
    标题: m.title,
    计数或筛选区: m.counts,
    表头: m.tableHead,
  })) {
    if (!value) throw new Error(`${c.key} ${name} 未渲染，无法判定是否在首屏`)
    expect(value.top, `${c.key} ${name} 顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(value.bottom, `${c.key} ${name} 底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
  for (const [index, filter] of m.filters.entries()) {
    if (!filter) throw new Error(`${c.key} 第 ${index + 1} 个筛选器未渲染`)
    expect(filter.top, `${c.key} 筛选器顶部被顶出首屏`).toBeGreaterThanOrEqual(0)
    expect(filter.bottom, `${c.key} 筛选器底部被顶出首屏`).toBeLessThanOrEqual(height + 1)
  }
}

for (const c of CONFIGS) {
  test.describe(`${c.key} 列表一屏自适应（issue #10233）`, () => {
    test.use({ viewport: { width: 1440, height: 700 } })
    test.setTimeout(180_000)

    test('1440×700 框架一屏 + 数据区内部滚动，1920×1080 可见行更多', async ({ page }) => {
      await mockBatch4(page)
      await openList(page, c)

      const m1440 = await measure(page, c)
      await page.screenshot({ path: test.info().outputPath(`${c.key}-1440x700.png`) })
      expect(m1440.scrollY).toBe(0)
      expectFrame(m1440, 700, c)
      expect(m1440.rows, '没有渲染完整的行夹具').toBe(c.rowCount)
      if (!m1440.scroller) throw new Error(`${c.key} 找不到数据区滚动容器`)
      expect(m1440.scroller.overflowY, `${c.key} 数据区未纵向可滚`).toMatch(/auto|scroll/)
      expect(m1440.actionCount, `${c.key} 没有渲染行动作容器`).toBeGreaterThan(0)
      expect(m1440.actionsVisible, `${c.key} 操作列被表内横向裁切`).toBe(true)
      if (m1440.rows > m1440.visibleRows) {
        expect(m1440.scroller.scrollHeight, `${c.key} 数据区没有发生内部滚动`).toBeGreaterThan(
          m1440.scroller.clientHeight + 1,
        )
      }
      expect(m1440.visibleRows).toBeGreaterThanOrEqual(2)

      const sticky = await stickyHeaderCheck(page, c)
      if (!sticky) throw new Error(`${c.key} 找不到表头，无法判定吸顶`)
      if (sticky.scrolled > 0) {
        expect(sticky.headerVisible, `${c.key} 滚动后表头不可见`).toBe(true)
        expect(Math.abs(sticky.headerTop), `${c.key} 表头未吸顶`).toBeLessThanOrEqual(2)
      }

      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.waitForTimeout(600)
      await page.evaluate(() => window.scrollTo(0, 0))
      const m1920 = await measure(page, c)
      await page.screenshot({ path: test.info().outputPath(`${c.key}-1920x1080.png`) })
      expectFrame(m1920, 1080, c)
      if (!m1920.scroller) throw new Error(`${c.key} 找不到数据区滚动容器`)
      expect(m1920.scroller.clientHeight, '1920 数据区未变高').toBeGreaterThan(
        m1440.scroller.clientHeight + 20,
      )
      expect(m1920.rows, '1920 不是同一份数据').toBe(m1440.rows)
      expect(m1920.visibleRows, '1920 完整可见行数没有更多').toBeGreaterThan(m1440.visibleRows)
    })

    if (c.key === 'rework') {
      test('返工单数据格不竖排折行 + 业务单号上屏（issue #10788）', async ({ page }) => {
        await mockBatch4(page)
        await openList(page, c)
        // 数据格不竖排折行（原因 / 状态药丸 / 发起人 / 单号均为单行），业务单号上屏、内部 id 不上屏
        const multiLineCells = await page.evaluate(() => {
          const table = document.querySelector('[data-testid="rework-orders-table"]')
          if (!table) return ['no-table']
          const bad: string[] = []
          for (const td of Array.from(table.querySelectorAll('tbody td'))) {
            if (td.querySelector('[data-testid^="rework-actions-"]')) continue
            const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT)
            const tops = new Set<number>()
            let node: Node | null
            while ((node = walker.nextNode())) {
              if (!node.textContent?.trim()) continue
              const range = document.createRange()
              range.selectNodeContents(node)
              for (const rect of Array.from(range.getClientRects())) {
                if (rect.width > 0 && rect.height > 0) tops.add(Math.round(rect.top))
              }
            }
            if (tops.size > 1) bad.push(`${td.getAttribute('data-testid') || td.textContent?.slice(0, 12)}:${tops.size}行`)
          }
          return bad
        })
        expect(multiLineCells, '返工单数据格被压成多行（竖排）').toEqual([])
        await expect(page.getByTestId('rework-ticket-core-rework-1')).toContainText('SH-20261220-0001')
        await expect(page.getByTestId('rework-ticket-core-rework-1')).not.toContainText('013142cd')
        // 首屏（1440×700）主信息仍在：状态与原因列在操作列左侧可见
        await expect(page.getByRole('columnheader', { name: '状态' })).toBeVisible()
        await page.screenshot({ path: test.info().outputPath('rework-10788-1440x700.png') })
      })
    }
  })
}
