// case_ids: UI-161, UI-162, UI-163
/**
 * 新增订单：1440×700 首屏（收货信息 + 商品信息完整可见）+ 上下区块响应式铺满
 * （issue #10170；issue #10189 用户改判：收货信息置顶、不再左右分栏）
 *
 * 用户 2026-12-19 反馈：即使在非常大的屏幕上也要拖拉才能操作、浪费空间；
 * 本机 Apple M1 Retina 逻辑屏 1440×900，浏览器扣掉工具栏后内容区约 1440×700。
 * 同日再反馈「工艺规格和加工项可能会出现拥挤」，并建议「把收货信息放到顶端，
 * 还是按上下区块排列展示，不要用左右区块排列」；确认「只要收货信息+商品信息两个模块
 * 能一屏展示也可以」（加急 / 到货日可落到首屏下方，需滚动）。
 * 2026-12-19 再反馈「把备注信息放到最下面？」（issue #10192）：订单级「备注」从收货信息卡
 * 移到加急 / 到货日之后的独立「备注」卡，成为主区最后一个区块。
 *
 * 判据（真实渲染的几何读数，jsdom 看不见）：
 * 1. 1440×700 / 1280×720 / 1366×768 / 1440×900：默认态主区为**上下区块**（收货信息 →
 *    商品信息 → 加急 / 到货日 → 备注），四块同宽且不左右并排；**收货信息 + 商品信息**
 *    完整位于首屏且不被吸底汇总条盖住；无横向溢出。（整页可纵向滚动，加急可落到首屏下方。）
 * 2. 1920×1080：根容器计算 `max-width: none`；主栅格铺满 page-card 内宽
 *    （旧版会在 1280 就被截断）；仍是上下区块、不再左右分栏。
 * 3. 选中商品并展开「工艺规格 / 加工项」后，主区仍为全宽：工艺下拉有可用宽度、
 *    加工项列表不被压窄、标签不溢出（旧的两栏版式会把左列压到 ~650px ⇒ 红）。
 *
 * mock 数据复用 Record-Replay 夹具（products/processing/customers）；默认态不依赖真实后端。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'
import productsListFixture from '../../fixtures/products-list.json'
import productsDetailFixture from '../../fixtures/products-detail.json'
import processingListFixture from '../../fixtures/processing-list.json'
import customersListFixture from '../../fixtures/customers-list.json'

const jsonOk = (data: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ success: true, code: 200, data }),
})

async function mockOrderNewApis(page: Page) {
  await page.route('**/api/auth/refresh', (route) =>
    route.fulfill(jsonOk({ accessToken: 'e2e-token', refreshToken: 'e2e-refresh' })),
  )
  // 兜底先注册；后注册的具体端点优先（Playwright 路由后进先出）
  await page.route('**/api/admin/**', (route) => route.fulfill(jsonOk(null)))
  await page.route('**/api/admin/products**', (route) => {
    const url = route.request().url()
    if (/\/products\/[^/?]+/.test(url)) return route.fulfill(jsonOk((productsDetailFixture as any).data))
    return route.fulfill(jsonOk((productsListFixture as any).data))
  })
  await page.route('**/api/admin/processing-items**', (route) =>
    route.fulfill(jsonOk((processingListFixture as any).data)),
  )
  await page.route('**/api/admin/customers**', (route) =>
    route.fulfill(jsonOk((customersListFixture as any).data)),
  )
  await page.route('**/api/admin/production/craft-calc-config**', (route) =>
    route.fulfill(jsonOk({ source: 'default', config: { default_formula: 'pleat' } })),
  )
}

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number }
type LayoutGeometry = {
  viewport: { width: number; height: number }
  scrollHeight: number
  scrollWidth: number
  pageCard: Box | null
  root: Box | null
  rootMaxWidth: string | null
  layout: Box | null
  bar: Box | null
  cards: Array<{ title: string; box: Box | null }>
}

async function readGeometry(page: Page): Promise<LayoutGeometry> {
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }
    const layout = document.querySelector('[data-testid="orders-new-layout"]')
    const cards = layout
      ? Array.from(layout.children).filter((el) => el.classList.contains('shadow-card'))
      : []
    const root = document.querySelector('[data-testid="orders-new-root"]')
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      pageCard: box(document.querySelector('[data-testid="page-card"]')),
      root: box(root),
      rootMaxWidth: root ? getComputedStyle(root).maxWidth : null,
      layout: box(layout),
      bar: box(document.querySelector('[data-testid="fee-summary-bar"]')),
      cards: cards.map((el) => ({
        title: el.querySelector('h2')?.textContent?.trim() ?? '',
        box: box(el),
      })),
    }
  })
}

async function openOrderNew(page: Page) {
  await mockOrderNewApis(page)
  await page.goto('/orders/new')
  await expect(page.getByRole('heading', { name: '新增订单' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('共 1 个商品')).toBeVisible()
  await expect(page.getByRole('heading', { name: '加急 / 到货日' })).toBeVisible()
  await expect(page.getByTestId('orders-new-layout')).toBeVisible()
  await expect(page.getByTestId('fee-summary-bar')).toBeVisible()
  await page.evaluate(() => document.fonts.ready.then(() => null))
}

/** 卡片几何必须真的拿到（缺失时直接抛，避免把「元素没渲染」降级成「存在性断言」） */
function requireBox(card: { title: string; box: Box | null }): Box {
  if (!card.box) throw new Error(`${card.title} 卡片未渲染（geometry probe 找不到元素）`)
  return card.box
}

const FIRST_PRODUCT_NAME = (productsListFixture as any).data?.items?.[0]?.name as string

/** 选第一个商品，等组内的「用料与规格」步骤出现 */
async function selectFirstProduct(page: Page) {
  await page.getByText('点击搜索并选择商品').click()
  const modal = page.locator('.fixed.inset-0.z-50').last()
  await expect(modal).toBeVisible()
  if (!FIRST_PRODUCT_NAME) throw new Error('fixture product name missing')
  await modal.getByText(FIRST_PRODUCT_NAME).first().click()
  await expect(page.getByTestId('wizard-step-1')).toBeVisible({ timeout: 15_000 })
}

const FIT_VIEWPORTS = [
  { width: 1440, height: 700 }, // 本机 1440×900 逻辑屏，扣浏览器 chrome 后的内容区
  { width: 1280, height: 720 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
] as const

for (const viewport of FIT_VIEWPORTS) {
  test.describe(`新增订单默认态 @${viewport.width}×${viewport.height}（issue #10170 / #10189）`, () => {
    test.use({ viewport })
    test.setTimeout(180_000)

    test('收货信息+商品信息在首屏完整可见；主区上下排列、不左右分栏', async ({ page }) => {
      await openOrderNew(page)
      const g = await readGeometry(page)

      expect(g.rootMaxWidth, '根容器被固定 max-width 卡住（应无宽度上限）').toBe('none')
      expect(g.scrollWidth, '出现横向溢出').toBeLessThanOrEqual(g.viewport.width + 1)

      expect(
        g.cards.map((c) => c.title),
        '主区应为上下区块：收货信息 → 商品信息 → 加急 / 到货日 → 备注',
      ).toEqual(['收货信息', '商品信息', '加急 / 到货日', '备注'])
      if (!g.layout) throw new Error('下单页主栅格未渲染（geometry probe 找不到 orders-new-layout）')
      const layout = g.layout
      const [receiver, products, urgency, remark] = g.cards.map(requireBox)

      // 四个区块都是单列全宽（不再 1.5fr / 1fr 左右并排）
      for (const box of [receiver, products, urgency, remark]) {
        expect(Math.abs(box.left - receiver.left), '区块没有左对齐（疑似左右分栏）').toBeLessThanOrEqual(1)
        expect(Math.abs(box.width - layout.width), '区块未铺满主栅格宽度').toBeLessThanOrEqual(1)
      }
      expect(receiver.bottom, '收货信息与商品信息上下重叠').toBeLessThanOrEqual(products.top)
      expect(products.bottom, '商品信息与加急卡上下重叠').toBeLessThanOrEqual(urgency.top)
      expect(urgency.bottom, '加急卡与备注卡上下重叠').toBeLessThanOrEqual(remark.top)

      if (!g.bar) throw new Error('吸底汇总条未渲染（geometry probe 找不到 fee-summary-bar）')
      const bar = g.bar
      // 用户 2026-12-19 折中口径：只要「收货信息 + 商品信息」两个模块一屏完整展示；
      // 加急 / 到货日允许落到首屏下方（需要滚动）。
      expect(receiver.top).toBeGreaterThanOrEqual(0)
      expect(products.bottom, '商品信息被顶出首屏').toBeLessThanOrEqual(g.viewport.height + 1)
      expect(
        products.bottom,
        `商品信息底部 ${products.bottom.toFixed(1)} 被吸底条顶部 ${bar.top.toFixed(1)} 盖住`,
      ).toBeLessThanOrEqual(bar.top)
      expect(bar.bottom).toBeLessThanOrEqual(g.viewport.height + 1)

      await expect(page.getByRole('button', { name: '提交订单' })).toBeVisible()
      await expect(page.getByRole('button', { name: '费用明细' })).toBeVisible()
    })
  })
}

test.describe('新增订单宽屏 @1920×1080（issue #10170 / #10189）', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })
  test.setTimeout(180_000)

  test('主区铺满可用宽度；上下区块（不再固定 1280 居中、不再左右分栏）', async ({ page }) => {
    await openOrderNew(page)
    const g = await readGeometry(page)

    expect(g.rootMaxWidth, '根容器仍被固定 max-width 卡住').toBe('none')
    expect(g.scrollWidth).toBeLessThanOrEqual(g.viewport.width + 1)
    expect(g.cards.map((c) => c.title)).toEqual(['收货信息', '商品信息', '加急 / 到货日', '备注'])

    if (!g.pageCard) throw new Error('page-card 未渲染（geometry probe 找不到 page-card）')
    if (!g.layout) throw new Error('下单页主栅格未渲染（geometry probe 找不到 orders-new-layout）')
    const pageCard = g.pageCard
    const layout = g.layout
    // 旧版 `max-w-[1280px] mx-auto` 会把主栅格卡在 ≤1280；现在应大于 1280 并贴合 page-card 内宽
    expect(layout.width, '宽屏下主区未铺满（旧版固定 1280 的回归）').toBeGreaterThan(1280)
    // page-card 边框 2px + 根容器内边距（2xl：p-5 = 20×2 = 40）⇒ 允许 ≤ 48
    expect(pageCard.width - layout.width, '主栅格与 page-card 内宽不一致').toBeLessThanOrEqual(48)

    const [receiver, products, urgency, remark] = g.cards.map(requireBox)
    for (const box of [receiver, products, urgency, remark]) {
      expect(Math.abs(box.left - receiver.left), '宽屏下区块没有左对齐（疑似左右分栏）').toBeLessThanOrEqual(1)
      expect(Math.abs(box.width - layout.width), '宽屏下区块未铺满主栅格宽度').toBeLessThanOrEqual(1)
    }
    expect(receiver.bottom).toBeLessThanOrEqual(products.top)
    expect(products.bottom).toBeLessThanOrEqual(urgency.top)
    expect(urgency.bottom).toBeLessThanOrEqual(remark.top)

    if (!g.bar) throw new Error('吸底汇总条未渲染（geometry probe 找不到 fee-summary-bar）')
    expect(products.bottom, '宽屏下商品信息被顶出视口').toBeLessThanOrEqual(g.viewport.height + 1)
    expect(products.bottom, '宽屏下商品信息被吸底条盖住').toBeLessThanOrEqual(g.bar.top)
    // 宽屏下底部操作条仍停在视口底部
    expect(g.bar.bottom).toBeLessThanOrEqual(g.viewport.height + 1)
    expect(g.bar.bottom).toBeGreaterThan(g.viewport.height - 100)
  })
})

test.describe('新增订单商品展开：工艺规格 / 加工项不拥挤 @1440×700（issue #10189）', () => {
  test.use({ viewport: { width: 1440, height: 700 } })
  test.setTimeout(180_000)

  test('全宽主区下，工艺下拉有可用宽度、加工项 chips 不溢出', async ({ page }) => {
    await openOrderNew(page)
    await selectFirstProduct(page)

    // 步骤 1 默认展开；先确保「改工艺参数」展开（plan 未返回时也可能默认展开）
    const step1 = page.getByTestId('wizard-step-1')
    const step1Toggle = step1.getByRole('button').first()
    if ((await step1Toggle.getAttribute('aria-expanded')) === 'false') {
      await step1Toggle.click()
    }
    const craftEdit = page.getByTestId('craft-plan-edit')
    await expect(craftEdit).toBeVisible({ timeout: 15_000 })
    if ((await craftEdit.getAttribute('aria-expanded')) === 'false') {
      await craftEdit.click()
    }
    await expect(page.getByTestId('craft-select-cutting-mode')).toBeVisible({ timeout: 10_000 })

    const craft = await page.evaluate(() => {
      const grid = document
        .querySelector('[data-testid="craft-select-cutting-mode"]')
        ?.closest('.grid') as HTMLElement | null
      const selects = Array.from(document.querySelectorAll('[data-testid^="craft-select-"]')) as HTMLElement[]
      return {
        gridWidth: grid?.getBoundingClientRect().width ?? 0,
        selectWidths: selects.map((el) => el.getBoundingClientRect().width),
        overflowSelects: selects
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.getAttribute('data-testid')),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }
    })

    // 5 个工艺下拉（加工类型 / 打开方式 / 款式 / 用料公式 / 是否对花）；旧两栏版式下左列仅 ~650px
    // ⇒ 每个下拉约 110px，下面 160px 的下限会直接判红。
    if (craft.selectWidths.length === 0) throw new Error('工艺规格下拉未渲染，无法判定宽度')
    expect(craft.selectWidths).toHaveLength(5)
    expect(Math.min(...craft.selectWidths), '工艺规格下拉被压窄（两栏版式回归）').toBeGreaterThanOrEqual(160)
    expect(craft.overflowSelects, '工艺规格下拉出现横向文字溢出').toEqual([])
    expect(craft.scrollWidth, '展开工艺规格后出现横向溢出').toBeLessThanOrEqual(craft.innerWidth + 1)

    // 步骤 2：打开「加工项」，确认 chips 列表仍是全宽（不被左栏压窄）、标签不溢出
    const step2 = page.getByTestId('wizard-step-2')
    const step2Toggle = step2.getByRole('button').first()
    if ((await step2Toggle.getAttribute('aria-expanded')) === 'false') {
      await step2Toggle.click()
    }
    await expect(page.getByTestId('processing-item-list')).toBeVisible({ timeout: 15_000 })

    const processing = await page.evaluate(() => {
      const list = document.querySelector('[data-testid="processing-item-list"]') as HTMLElement | null
      const labels = list ? Array.from(list.querySelectorAll('label')) : []
      return {
        listWidth: list?.getBoundingClientRect().width ?? 0,
        labelCount: labels.length,
        overflowLabels: labels
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.textContent?.trim().slice(0, 20)),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }
    })
    if (processing.labelCount === 0) throw new Error('加工项列表为空，无法判定拥挤')
    expect(processing.listWidth, '加工项列表被压窄（两栏版式回归）').toBeGreaterThanOrEqual(900)
    expect(processing.overflowLabels, '加工项标签出现横向文字溢出').toEqual([])
    expect(processing.scrollWidth, '展开加工项后出现横向溢出').toBeLessThanOrEqual(processing.innerWidth + 1)
  })
})
