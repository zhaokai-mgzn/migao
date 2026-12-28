// case_ids: UI-161
/**
 * 新增入库单：主区上下区块（单据信息 → 入库明细）+ 宽屏铺满（issue #10170 / #10739）
 *
 * 与 `orders-new-responsive.spec.ts` 同一口径：
 * - 2026-12-28 用户反馈（issue #10739，附小屏截图）：两栏时小屏 / 中等宽度下入库明细被挤到
 *   视口外、展示不全；直接上下排列即可。⇒ 主区始终单列，单据信息 → 入库明细上下同宽铺满；
 *   1440×700 / 1280×720 默认态：单据信息完整位于首屏（不被吸底条盖住），入库明细落到下方
 *   可纵向滚动；无横向溢出。入库明细全宽后 SkuPicker 按自身容器宽度（≥560px）并排，每栏 ≥250px。
 * - 1920×1080：根容器无固定 max-width，主栅格铺满 page-card 内宽；仍是上下区块、同宽全宽；
 *   SkuPicker 两栏并排且每栏 ≥250px。
 * - 始终无横向溢出。
 */
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'
import productsListFixture from '../../fixtures/products-list.json'
import productsDetailFixture from '../../fixtures/products-detail.json'

const jsonOk = (data: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ success: true, code: 200, data }),
})

async function mockInboundNewApis(page: Page) {
  await page.route('**/api/auth/refresh', (route) =>
    route.fulfill(jsonOk({ accessToken: 'e2e-token', refreshToken: 'e2e-refresh' })),
  )
  await page.route('**/api/admin/**', (route) => route.fulfill(jsonOk(null)))
  await page.route('**/api/admin/warehouses**', (route) =>
    route.fulfill(
      jsonOk([
        { id: 1, name: '主仓', warehouseType: 'material', isDefault: true },
        { id: 2, name: '成品仓', warehouseType: 'finished', isDefault: false },
      ]),
    ),
  )
  await page.route('**/api/admin/products**', (route) => {
    const url = route.request().url()
    if (/\/products\/[^/?]+/.test(url)) return route.fulfill(jsonOk((productsDetailFixture as any).data))
    return route.fulfill(jsonOk((productsListFixture as any).data))
  })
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
  panes: { product: Box | null; sku: Box | null }
  fields: {
    source: Box | null
    supplier: Box | null
    supplierCell: Box | null
    supplierLabel: Box | null
    supplierCreate: Box | null
    date: Box | null
    warehouse: Box | null
    remark: Box | null
  }
}

async function readGeometry(page: Page): Promise<LayoutGeometry> {
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }
    const layout = document.querySelector('[data-testid="inbound-new-layout"]')
    const cards = layout
      ? Array.from(layout.children).filter((el) => el.classList.contains('shadow-card'))
      : []
    const root = layout?.parentElement ?? null
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      pageCard: box(document.querySelector('[data-testid="page-card"]')),
      root: box(root),
      rootMaxWidth: root ? getComputedStyle(root).maxWidth : null,
      layout: box(layout),
      bar: box(document.querySelector('[data-testid="inbound-create-summary-bar"]')),
      cards: cards.map((el) => ({
        title: el.querySelector('h2')?.textContent?.trim() ?? '',
        box: box(el),
      })),
      panes: {
        product: box(document.querySelector('[data-testid="inbound-product-pane"]')),
        sku: box(document.querySelector('[data-testid="inbound-sku-pane"]')),
      },
      fields: {
        source: box(document.querySelector('[aria-label="单据来源"]')),
        supplier: box(document.querySelector('[aria-label="供应商"]')),
        supplierCell: box(document.querySelector('[data-testid="inbound-supplier-field"]')),
        supplierLabel: box(document.querySelector('label[for="inbound-supplier"]')),
        supplierCreate: box(document.querySelector('[data-testid="inbound-supplier-create"]')),
        date: box(document.querySelector('[data-testid="inbound-date-field"] input')),
        warehouse: box(document.querySelector('[aria-label="仓库 / 仓位"]')),
        remark: box(document.querySelector('#inbound-remark')),
      },
    }
  })
}

async function openInboundNew(page: Page) {
  await mockInboundNewApis(page)
  await page.goto('/inbound-orders/new')
  await expect(page.getByRole('heading', { name: '新增入库单' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('heading', { name: '单据信息' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '入库明细' })).toBeVisible()
  await expect(page.getByTestId('inbound-new-layout')).toBeVisible()
  await expect(page.getByTestId('inbound-create-summary-bar')).toBeVisible()
  await page.evaluate(() => document.fonts.ready.then(() => null))
}

/** 卡片几何必须真的拿到（缺失时直接抛，避免把「元素没渲染」降级成「存在性断言」） */
function requireBox(card: { title: string; box: Box | null }): Box {
  if (!card.box) throw new Error(`${card.title} 卡片未渲染（geometry probe 找不到元素）`)
  return card.box
}

/** 字段几何必须真的拿到（缺失时直接抛） */
function requireField(name: string, box: Box | null): Box {
  if (!box) throw new Error(`${name} 未渲染（geometry probe 找不到元素）`)
  return box
}

const FIT_VIEWPORTS = [
  { width: 1440, height: 700 },
  { width: 1280, height: 720 },
] as const

for (const viewport of FIT_VIEWPORTS) {
  test.describe(`新增入库单默认态 @${viewport.width}×${viewport.height}（issue #10170 / #10739）`, () => {
    test.use({ viewport })
    test.setTimeout(180_000)

    test('主区上下排列同宽；单据信息完整在首屏；无横向溢出', async ({ page }) => {
      await openInboundNew(page)
      const g = await readGeometry(page)

      expect(g.rootMaxWidth, '根容器被固定 max-width 卡住（应无宽度上限）').toBe('none')
      expect(g.scrollWidth, '出现横向溢出').toBeLessThanOrEqual(g.viewport.width + 1)

      expect(g.cards.map((c) => c.title)).toEqual(['单据信息', '入库明细'])
      if (!g.layout) throw new Error('新增入库单主栅格未渲染（geometry probe 找不到 inbound-new-layout）')
      const layout = g.layout
      const [info, lines] = g.cards.map(requireBox)

      // 上下区块：两块左对齐、同宽铺满主栅格，不再左右并排
      for (const box of [info, lines]) {
        expect(Math.abs(box.left - layout.left), '区块没有左对齐（疑似左右分栏）').toBeLessThanOrEqual(1)
        expect(Math.abs(box.width - layout.width), '区块未铺满主栅格宽度（疑似左右分栏）').toBeLessThanOrEqual(1)
      }
      expect(info.bottom, '单据信息与入库明细上下重叠').toBeLessThanOrEqual(lines.top + 1)

      if (!g.bar) throw new Error('吸底汇总条未渲染（geometry probe 找不到 inbound-create-summary-bar）')
      const bar = g.bar
      // 单据信息完整在首屏且不被吸底条盖住；入库明细允许落到首屏下方（整页可纵向滚动）
      expect(info.top).toBeGreaterThanOrEqual(0)
      expect(info.bottom, '单据信息被顶出首屏').toBeLessThanOrEqual(g.viewport.height + 1)
      expect(
        info.bottom,
        `单据信息底部 ${info.bottom.toFixed(1)} 被吸底条顶部 ${bar.top.toFixed(1)} 盖住`,
      ).toBeLessThanOrEqual(bar.top + 1)
      expect(bar.bottom).toBeLessThanOrEqual(g.viewport.height + 1)

      // issue #10748：字段区重新排版 —— 供应商下拉铺满栅格单元（与同排「单据来源」等宽），
      // 「＋ 新增供应商」紧贴标签（不再被 justify-between 推到列右端漂到下一列旁）
      const source = requireField('单据来源', g.fields.source)
      const supplier = requireField('供应商下拉', g.fields.supplier)
      const supplierCell = requireField('供应商字段单元', g.fields.supplierCell)
      const supplierLabel = requireField('供应商标签', g.fields.supplierLabel)
      const supplierCreate = requireField('新增供应商按钮', g.fields.supplierCreate)
      expect(
        Math.abs(supplier.width - source.width),
        '供应商下拉未铺满栅格单元（与同排字段不等宽）',
      ).toBeLessThanOrEqual(1)
      expect(
        Math.abs(supplierCell.width - supplier.width),
        '供应商下拉宽度与字段单元不一致',
      ).toBeLessThanOrEqual(1)
      expect(
        supplierCreate.left - supplierLabel.right,
        '「＋ 新增供应商」没有紧贴标签（漂到了列间）',
      ).toBeLessThanOrEqual(20)
      expect(supplierCreate.left - supplierLabel.right, '按钮压到标签上').toBeGreaterThanOrEqual(-1)
      expect(supplierCreate.right).toBeLessThanOrEqual(supplierCell.right + 1)

      // 第二行：仓库 / 仓位 + 备注同排；备注在宽屏（4 列栅格）跨 3 列，中屏（2 列）占 1 列
      const warehouse = requireField('仓库 / 仓位', g.fields.warehouse)
      const remark = requireField('备注', g.fields.remark)
      expect(Math.abs(warehouse.top - remark.top), '仓库与备注未在同一行').toBeLessThanOrEqual(1)
      expect(remark.left, '备注与仓库重叠').toBeGreaterThanOrEqual(warehouse.right + 1)
      if (g.viewport.width >= 1400) {
        expect(remark.width, '宽屏下备注应跨 3 列').toBeGreaterThan(warehouse.width * 2)
      } else {
        expect(Math.abs(remark.width - warehouse.width), '中屏下备注应与仓库同宽').toBeLessThanOrEqual(1)
      }

      // issue #10551：入库明细全宽后容器 ≥560px ⇒ SkuPicker 两面板并排，每栏留有可读宽度
      if (!g.panes.product || !g.panes.sku) {
        throw new Error('SkuPicker 两面板未渲染（geometry probe 找不到 inbound-*-pane）')
      }
      const productPane = g.panes.product
      const skuPane = g.panes.sku
      expect(
        Math.abs(productPane.top - skuPane.top),
        '全宽容器下 SkuPicker 两面板未并排',
      ).toBeLessThanOrEqual(1)
      expect(productPane.right, 'SkuPicker 两面板发生重叠').toBeLessThanOrEqual(skuPane.left + 1)
      expect(productPane.width, 'SkuPicker 左栏被挤窄').toBeGreaterThanOrEqual(250)
      expect(skuPane.width, 'SkuPicker 右栏被挤窄').toBeGreaterThanOrEqual(250)

      // 入库明细允许滚动到下方，但不得横向溢出卡片
      expect(lines.right).toBeLessThanOrEqual(layout.right + 1)
      expect(lines.bottom).toBeGreaterThan(g.viewport.height)

      await expect(page.getByRole('button', { name: '确认入库' })).toBeVisible()
    })
  })
}

test.describe('新增入库单宽屏 @1920×1080（issue #10170 / #10739）', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })
  test.setTimeout(180_000)

  test('主区铺满可用宽度；上下区块同宽（不再固定 1280 居中、不再左右分栏）', async ({ page }) => {
    await openInboundNew(page)
    const g = await readGeometry(page)

    expect(g.rootMaxWidth).toBe('none')
    expect(g.scrollWidth).toBeLessThanOrEqual(g.viewport.width + 1)
    expect(g.cards.map((c) => c.title)).toEqual(['单据信息', '入库明细'])

    if (!g.pageCard) throw new Error('page-card 未渲染（geometry probe 找不到 page-card）')
    if (!g.layout) throw new Error('新增入库单主栅格未渲染（geometry probe 找不到 inbound-new-layout）')
    const pageCard = g.pageCard
    const layout = g.layout
    expect(layout.width, '宽屏下主区未铺满（旧版固定 1280 的回归）').toBeGreaterThan(1280)
    // page-card 边框 2px + 根容器内边距（2xl：p-5 = 20×2 = 40）⇒ 允许 ≤ 48
    expect(pageCard.width - layout.width, '主栅格与 page-card 内宽不一致').toBeLessThanOrEqual(48)

    const [info, lines] = g.cards.map(requireBox)
    for (const box of [info, lines]) {
      expect(Math.abs(box.left - layout.left), '宽屏下区块没有左对齐（疑似左右分栏）').toBeLessThanOrEqual(1)
      expect(Math.abs(box.width - layout.width), '宽屏下区块未铺满主栅格宽度（疑似左右分栏）').toBeLessThanOrEqual(1)
    }
    expect(info.bottom, '单据信息与入库明细上下重叠').toBeLessThanOrEqual(lines.top + 1)

    const source = requireField('单据来源', g.fields.source)
    const supplier = requireField('供应商下拉', g.fields.supplier)
    const supplierCell = requireField('供应商字段单元', g.fields.supplierCell)
    const supplierLabel = requireField('供应商标签', g.fields.supplierLabel)
    const supplierCreate = requireField('新增供应商按钮', g.fields.supplierCreate)
    expect(Math.abs(supplier.width - source.width), '宽屏下供应商下拉未铺满栅格单元').toBeLessThanOrEqual(1)
    expect(Math.abs(supplierCell.width - supplier.width)).toBeLessThanOrEqual(1)
    expect(supplierCreate.left - supplierLabel.right, '宽屏下新增供应商按钮漂离标签').toBeLessThanOrEqual(20)
    expect(supplierCreate.right).toBeLessThanOrEqual(supplierCell.right + 1)
    const warehouse = requireField('仓库 / 仓位', g.fields.warehouse)
    const remark = requireField('备注', g.fields.remark)
    expect(Math.abs(warehouse.top - remark.top), '宽屏下仓库与备注未在同一行').toBeLessThanOrEqual(1)
    expect(remark.width, '宽屏下备注应跨 3 列').toBeGreaterThan(warehouse.width * 2)

    if (!g.panes.product || !g.panes.sku) {
      throw new Error('SkuPicker 两面板未渲染（geometry probe 找不到 inbound-*-pane）')
    }
    const productPane = g.panes.product
    const skuPane = g.panes.sku
    expect(Math.abs(productPane.top - skuPane.top), '宽屏下 SkuPicker 两面板未并排').toBeLessThanOrEqual(1)
    expect(productPane.right, 'SkuPicker 两面板发生重叠').toBeLessThanOrEqual(skuPane.left + 1)
    expect(productPane.width, '宽屏下 SkuPicker 左栏被挤窄').toBeGreaterThanOrEqual(250)
    expect(skuPane.width, '宽屏下 SkuPicker 右栏被挤窄').toBeGreaterThanOrEqual(250)

    if (!g.bar) throw new Error('吸底汇总条未渲染（geometry probe 找不到 inbound-create-summary-bar）')
    expect(g.bar.bottom).toBeLessThanOrEqual(g.viewport.height + 1)
    expect(g.bar.bottom).toBeGreaterThan(g.viewport.height - 100)
  })
})
