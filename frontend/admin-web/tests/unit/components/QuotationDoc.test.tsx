// case_ids: UI-053, OR-072, UI-234, UI-235, UI-237, UI-238, UI-241, UI-250
// @vitest-environment jsdom

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'

// 组件在未注入收款码时会自取 `GET /api/admin/settings/payment-qrcodes` ——
// 本文件多数用例用注入的 `paymentQrcodes` 覆盖该路径；这里把 API 打桩成「无码」，
// 避免 jsdom 真发 XHR（噪音）。「无码 ⇒ 整块不出现」的判据仍由组件行为决定。
const mockGetPaymentQrcodes = vi.fn()
// issue #7219：纸面表头企业名称（真 hook 读 settingsApi；这里直接给真值）
vi.mock('@/lib/use-company-name', () => ({ useCompanyName: () => '米高布艺' }))
vi.mock('@/lib/api', () => ({
  settingsApi: { getPaymentQrcodes: (...args: unknown[]) => mockGetPaymentQrcodes(...args) },
}))
// 裁边算法有自己的判据（tests/unit/lib/qr-image.test.ts）；这里桩成恒等，免得 jsdom 的
// 图片加载把收款码用例拖进 2s 超时（issue #7536）
vi.mock('@/lib/qr-image', () => ({ trimWhiteMargin: (url: string) => Promise.resolve(url) }))
// issue #10491：默认字段改为「平衡预选」；本文件专测单据渲染，统一给全字段替身，水洗唛等既有覆盖不降级
const printFieldOverride = vi.hoisted(() => ({ value: null as Set<string> | null }))
vi.mock('@/lib/print-fields-context', async () => {
  const { allFieldIds } = await import('@/lib/print-fields')
  return {
    usePrintFields: (doc: 'quotation' | 'sales' | 'processing') =>
      printFieldOverride.value ?? new Set(allFieldIds(doc)),
  }
})

import QuotationDoc, { QUOTATION_FOOTER_NOTICE } from '@/components/orders/QuotationDoc'
import { DocHeaderProvider } from '@/lib/doc-header-context'
import ProcessingDoc from '@/components/orders/ProcessingDoc'
import { __resetPaymentQrcodesCache } from '@/lib/use-payment-qrcodes'
import { dataTables, collectTableIntegrity } from '@/components/orders/doc-tables'
import {
  PAPER_MISSING,
  assertAggregateUnknownIsContagious,
  assertNoPaperZeroFill,
  paperNumberCells,
  paperNumericColumn,
  paperTextOf,
} from '@/lib/print-doc-paper'
import { paperLineSubtotal } from '@/lib/order-amount'
afterEach(() => {
  printFieldOverride.value = null
})
import type { Order, OrderItem, ProcessingOrder } from '@/types'
/**
 * 报价单（可打印纸质文档，issue #4965）—— 照真实报价单 A4 制式（亿家纺织 CSO260918-03182）。
 *
 * 断言的是**纸面内容**：表头（单号/货运/客户·电话·地址/备注）→ 每个商品行一段
 * （`第N套/共M套` + `本套金额` + 一张 9 列表）→ 汇总（本单总金额/优惠金额/本单应收）
 * → 页脚（温馨提示 + 扫码支付码）。
 *
 * 用户裁定（2026-09-21，勿自行改）：
 * ① 我们真没有的字段（上期余额/预存抵扣/账户余额/交付日期/制单人）**先不印** —— 缺值不渲染；
 * ② **每个商品行自成一套**（与洗水码「商品行 = 部位」同粒度），不做樘窗分组；
 * ③ 参照物把加工费并进面料单价，而我们 `unitPrice` / `processingFee` 是**两笔真实金额**
 *    ⇒ 必须**分别列示**（否则商家对不上账）。
 *
 * 展示真值：货号 / 颜色 / 门幅 走 `lib/order-item-sku.ts` 的 `orderItemSku()`。
 * 🔴 **品名列与工艺行已退场**（issue #7527，用户 2026-10-23 逐字「报价单不要品名列和工艺行」）：
 * 前者在面料行 / 加工费行**连印两遍**；后者是**生产侧**信息（加工类型 / 用料公式 / 算料）。
 * ⇒ 本文件的判据面因此**反向**：纸面**不得**出现商品名，也不得出现工艺 / 算料文案。
 *
 * 🔴 issue #6869（用户 2026-10-14）：「缺了商品 sku 的信息」+「报价单展示部位是啥意思」。
 * 夹具按**真 wire 形态**写（`skuCode` + `processingInfo.colorName/doorWidth`）——
 * 原夹具用的 `productCode` / `color` **都不在响应里**，正是纸面货号/颜色恒空的原因。
 *
 * 🔴 **加工项绑套**（issue #7891，用户 2026-10-27 逐字「销售单和报价单都缺了加工项」）：
 * issue #9981（用户 2026-12-16 截图 + 逐字「把帘种放到第一列,加工项作为一列展示，放置到尺寸后面」+
 * 同日补充「加工项里面的内容都加黑加粗，移除各6.3这种文字，只保留加工项名称」）：
 * 明细 9 列 = `帘种 | 货号 | 颜色 | 门幅 | 尺寸 | 加工项 | 用料(米) | 单价(元/米) | 小计`
 * （issue #10024 用户 2026-12-17「报价单和加工单上的数量改成用料」：数量(米) → 用料(米)）；
 * 「加工项」列在「尺寸」之后，内容 = `processingPaperColumn()`：只留**加工项名称**（不带数量），
 * 特殊选项同格但另起一行（`特殊选项：…`，issue #10004），整格**加粗**；文案**只**来自 `lib/processing-item-text.ts`；
 * 原加工项子行（`quotation-set-processing-*`）退场；布料行 / 无加工项的套 ⇒ 该格为空
 * （不印「加工项：—」占位）。判据见 describe「⑫ 加工项独立成列」；
 * 既有「加工费」行与金额判据**一条都不许变**。
 */

function buildItem(overrides: Partial<OrderItem> = {}): OrderItem {
  const merged: OrderItem = {
    id: 'item-1',
    productId: 'p-1',
    productName: '布艺遮光帘A',
    skuCode: '0012',
    quantity: 12.5,
    unitPrice: 100,
    amount: 1250,
    subtotal: 1250,
    processingFee: 0,
    width: 3.2,
    height: 2.6,
    processingInfo: {
      curtainType: '布帘',
      craft: '韩褶',
      cuttingMode: '定高买宽',
      openCount: 2,
      isShaped: true,
      formula: 'pleat',
      pleatCount: 36,
      perPanelPleats: 18,
      colorName: '米白',
      doorWidth: '2.8米',
      componentRole: '主布',
    },
    ...overrides,
  }
  // 夹具口径（issue #7724）：`amount`（面料金额 = 单价 × 数量）缺省与 `subtotal` 同源 ——
  // 只改 subtotal 的老用例不必逐个补 amount；要造「subtotal 已含加工费」的形态就**显式**给 amount。
  if (overrides.amount === undefined) merged.amount = merged.subtotal as number
  return merged
}

/**
 * issue #7716 的**真 wire 形态**夹具：报价单截图那张单的算术 —— 7.3 米面料 @30.80 = 224.84，
 * 加工费 = 组合价 7.00 元/米 × 7.3 米 = 51.10（`processingFee`），落库构成在
 * `processing_info.processingFeeDetail`（`unit_price` / `meters` / `amount` / `fee_source`）。
 */
function buildFeeItem(overrides: Partial<OrderItem> = {}): OrderItem {
  return buildItem({
    quantity: 7.3,
    unitPrice: 30.8,
    amount: 224.84,
    subtotal: 224.84,
    processingFee: 51.1,
    processingInfo: {
      curtainType: '布帘',
      colorName: '月落雾灰',
      doorWidth: '2.8米',
      componentRole: '主布',
      processingFeeDetail: {
        composition: '韩褶+定型+锁边',
        unit_price: 7,
        meters: 7.3,
        amount: 51.1,
        fee_source: 'matched',
      },
    },
    ...overrides,
  })
}

function buildOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-1',
    orderNo: 'CSO260918-03182',
    customerName: '张三',
    customerPhone: '13800138000',
    customerAddress: '浙江省杭州市余杭区某某路 1 号',
    totalAmount: 1500,
    actualAmount: 1400,
    discountAmount: 100,
    status: 'shipped',
    hasProcessing: false,
    createdAt: '2026-09-18T10:00:00+08:00',
    remark: '客户要求工作日送达',
    createdByName: '王五',
    requiredDeliveryDate: '2026-09-20',
    logisticsType: 'express',
    logisticsCompany: '顺丰速运',
    items: [buildItem()],
    ...overrides,
  }
}

const doc = () => document.querySelector('.quotation-print-area') as HTMLElement

/**
 * 单据现在发**两块** `<style>`（条件化的 `@page` + 主体 CSS，issue #5914）
 * ⇒ 要判打印主体就得取**含 `@media print` 的那一块**（`querySelector` 会拿到第一块）。
 */
const printStyleEl = (el: Element | null | undefined): HTMLStyleElement =>
  Array.from(el?.querySelectorAll('style') ?? []).find((s) =>
    (s.textContent || '').includes('@media print')
  ) as HTMLStyleElement
/** 单据内文本（限定在单据子树内查询，避免与测试外壳/页面其它节点歧义） */
const docText = () => doc()?.textContent || ''

/**
 * 「加工费」数据行的逐格文本（按 DOM 顺序；含 `colSpan=5` 的行标签格）。
 * 用途：单价格必须逐字等于**组合价**，而不是总额（issue #7716）。
 */
const rowCells = (index = 0): string[] =>
  Array.from(
    doc()!
      .querySelectorAll('.quotation-set tbody tr')
      [index]?.querySelectorAll('td') ?? []
  ).map((td) => td.textContent?.trim() ?? '')
const feeCellText = (index = 0): string => {
  const set = doc()!.querySelectorAll('.quotation-set')[index]
  const rows = Array.from(set?.querySelectorAll('tbody tr') ?? [])
  const cells = rows.map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent?.trim() ?? ''))
  return cells
    .map((row) => {
      const isFirst = row.length === 8
      const material = isFirst ? row[4] : row[0]
      const meters = isFirst ? row[5] : row[1]
      const price = isFirst ? row[6] : row[2]
      const subtotal = isFirst ? row[7] : row[3]
      if (!material) return subtotal
      if (meters && price && price !== '—' && subtotal && subtotal !== '—') {
        return `${meters} × ${price} = ${subtotal}`
      }
      return `${meters} ${subtotal}`
    })
    .filter((line) => line !== '')
    .join('\n')
}

describe('QuotationDoc — 报价单纸面内容（issue #4965）', () => {
  // 类级固化（issue #6595）：本单据的每一张表逐行自洽（Σ(colSpan) = 表头列数）。
  it('表格列数不变量：逐行 Σ(colSpan) 与表头列数一致（issue #6595）', () => {
    render(<QuotationDoc order={buildOrder()} />)
    expect(dataTables(doc()).every((table) => collectTableIntegrity([table]).length === 1)).toBe(true) // 单据：报价单 QuotationDoc
  })

  describe('① 表头', () => {
    it('印标题「报价单」与单号（订单号前缀「订单号」）；不再印加工单号', () => {
      render(<QuotationDoc order={buildOrder()} />)
      expect(docText()).toContain('报价单')
      expect(docText()).toContain('CSO260918-03182')
      expect(screen.getByTestId('quotation-order-no').textContent).toBe('CSO260918-03182')
      expect(docText()).toContain('订单号')
      expect(docText()).not.toContain('加工单号')
      const module = screen.getByTestId('quotation-header-module')
      expect(module.textContent).toContain('张三')
      expect(module.textContent).toContain('13800138000')
      expect(module.textContent).toContain('浙江省杭州市余杭区某某路 1 号')
      expect(module.textContent).toContain('物流')
      expect(module.textContent).toContain('顺丰速运')
      expect(module.textContent).not.toContain('快递 · 顺丰速运')
      expect(module.textContent).toContain('制单人')
      expect(module.textContent).toContain('备注')
      expect(module.textContent).toContain('客户要求工作日送达')
    })

    it('制单人印 createdByName（缺值不印）；收款码下印「扫码支付」', () => {
      render(
        <QuotationDoc
          order={buildOrder({ createdByName: '李四' })}
          paymentQrcodes={{ wechat: { paymentType: 'wechat', imageUrl: '/qr.png', payeeName: '米高' } } as never}
        />
      )
      expect(screen.getByTestId('quotation-header-module').textContent).toContain('制单人')
      expect(screen.getByTestId('quotation-header-module').textContent).toContain('李四')
      expect(screen.getByTestId('quotation-payment-qr').textContent).toContain('扫码支付')
      cleanup()
      render(<QuotationDoc order={buildOrder({ createdByName: null })} />)
      // issue #10911：表头固定三行，制单人缺值仍保留字段标签、值留空
      const row3 = screen.getByTestId('quotation-header-row-3')
      expect(row3.textContent).toContain('制单人')
      expect(row3.textContent).not.toContain('李四')
    })

    it('表头固定三行（issue #10945 / #11058）：客户/电话/地址；下单日期/交付日期/物流；订单号/制单人/备注；收款码与表头顶对齐', () => {
      render(
        <QuotationDoc
          order={buildOrder()}
          paymentQrcodes={{ wechat: { paymentType: 'wechat', imageUrl: '/qr.png', payeeName: '米高' } } as never}
        />
      )
      const row1 = screen.getByTestId('quotation-header-row-1')
      const row2 = screen.getByTestId('quotation-header-row-2')
      const row3 = screen.getByTestId('quotation-header-row-3')
      expect(row1.textContent).toContain('客户张三')
      expect(row1.textContent).toContain('电话13800138000')
      expect(row1.textContent).toContain('地址浙江省杭州市余杭区某某路 1 号')
      expect(row2.textContent).toBe('下单日期2026-09-18交付日期2026-09-20物流顺丰速运')
      expect(row2.textContent).not.toContain('快递 ·')
      expect(row3.textContent).toBe('订单号CSO260918-03182制单人王五备注客户要求工作日送达')
      // 收款码下移与表头对齐：标题独立在上，表头模块与收款码同一 flex 顶部对齐
      const headerModule = screen.getByTestId('quotation-header-module')
      const qr = screen.getByTestId('quotation-payment-qr')
      expect(headerModule.parentElement?.parentElement).toBe(qr.parentElement)
      expect(qr.parentElement?.className).toContain('items-start')
      expect(screen.getByTestId('doc-title').compareDocumentPosition(headerModule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      // issue #10919：表头三行整体高度 = 收款码高度 20mm；issue #10961：行2/行3 六个信息框等宽
      expect(headerModule.style.height).toBe('20mm')
      expect(headerModule.className).toContain('flex-col')
      expect((screen.getByAltText('收款码') as HTMLImageElement).className).toContain('h-[20mm]')
      expect(row1.style.gridTemplateColumns).toContain('calc(33.3333%) max-content minmax(0px, 1fr)')
      expect(row2.style.gridTemplateColumns).toContain('repeat(3, minmax(0px, 1fr))')
      expect(row3.style.gridTemplateColumns).toContain('repeat(3, minmax(0px, 1fr))')
      // issue #10971：行2/行3 六个字段名称框统一为「交付日期」宽度；换行不溢出表头底线
      for (const row of [row2, row3]) {
        expect(row.className).toContain('overflow-hidden')
        expect(row.className).toContain('leading-none')
        const labels = Array.from(row.children).map((field) => field.querySelector('div'))
        expect(labels).toHaveLength(3)
        for (const label of labels) {
          expect(label?.className).toContain('w-[calc(4em+13px)]')
        }
      }
    })

    it('纸面标题 = 公司名称 + 单据名，同一行（issue #9972）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const title = screen.getByTestId('doc-title')
      expect(title.textContent).toBe('米高布艺报价单')
      // 企业名嵌在标题行内（改前它是独立的 text-sm 一行）
      expect(screen.getByTestId('doc-company-name').parentElement).toBe(title)
    })

    it('印客户 / 电话 / 地址', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const text = docText()
      expect(text).toContain('张三')
      expect(text).toContain('13800138000')
      expect(text).toContain('浙江省杭州市余杭区某某路 1 号')
    })

    it('印备注', () => {
      render(<QuotationDoc order={buildOrder()} />)
      expect(docText()).toContain('客户要求工作日送达')
    })

    it('issue #10919：物流栏只显示承运商名称（去掉「快递 / 物流」前缀与英文枚举）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const text = docText()
      expect(text).toContain('顺丰速运')
      expect(text).not.toContain('快递 · 顺丰速运')
      expect(text).not.toContain('express')
    })

    it('issue #10919：物流类型未登记/自定义 ⇒ 仍只显示承运商名称，不拼接类型前缀', () => {
      render(
        <QuotationDoc order={buildOrder({ logisticsType: '客户自送', logisticsCompany: '张三' })} />
      )
      expect(docText()).toContain('张三')
      expect(docText()).not.toContain('客户自送')
      expect(docText()).not.toContain('快递 · 张三')
    })

    it('货运缺值 ⇒ 不印该栏（不编值、不留空标签）', () => {
      render(
        <QuotationDoc
          order={buildOrder({ logisticsType: null, logisticsCompany: null, logistics: undefined })}
        />
      )
      const text = docText()
      expect(text).not.toContain('货运')
      expect(text).not.toContain('undefined')
      expect(text).not.toContain('null')
    })

    it('客户地址缺值 ⇒ 不印（不留「undefined」）', () => {
      render(<QuotationDoc order={buildOrder({ customerAddress: undefined })} />)
      expect(docText()).not.toContain('undefined')
      expect(docText()).not.toContain('null')
    })

    it('备注缺值 ⇒ 不印备注栏', () => {
      render(<QuotationDoc order={buildOrder({ remark: undefined })} />)
      expect(docText()).not.toContain('备注：')
    })
  })

  describe('② 正文：每个商品行自成一套（用户裁定 ②，不做樘窗分组）', () => {
    it('3 个商品行 ⇒ 3 套，段头为「第N套/共M套」', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({ id: 'a' }),
              buildItem({ id: 'b' }),
              buildItem({ id: 'c' }),
            ],
          })}
        />
      )
      const text = docText()
      expect(text).toContain('第1套/共3套')
      expect(text).toContain('第2套/共3套')
      expect(text).toContain('第3套/共3套')
    })

    it('8 列表头齐全且列序 = 帘种/宽*高/工艺加工/门幅货号/用料项目/用料数量/单价/小计（issue #11053）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const expected = ['帘种', '宽*高', '工艺加工', '门幅货号', '用料项目', '用料数量', '单价', '小计']
      for (const col of expected) {
        expect(screen.getAllByText(col).length).toBeGreaterThanOrEqual(1)
      }
      const head = doc()!.querySelector('.quotation-set thead tr') as HTMLElement
      expect(Array.from(head.querySelectorAll('th')).map((th) => th.textContent?.trim())).toEqual(expected)
      expect(head.querySelectorAll('th')).toHaveLength(8)
      expect(screen.queryByText('品名')).toBeNull()
      expect(screen.queryByText('部位')).toBeNull()
      expect(screen.queryByText('组件')).toBeNull()
      expect(screen.queryByText('货号')).toBeNull()
      expect(screen.queryByText('颜色')).toBeNull()
      expect(screen.queryByText('门幅')).toBeNull()
      expect(screen.queryByText('尺寸')).toBeNull()
      expect(screen.queryByText('褶法')).toBeNull()
      expect(screen.queryByText('加工项')).toBeNull()
      expect(screen.queryByText('规格货号')).toBeNull()
      expect(screen.queryByText('工艺+加工')).toBeNull()
      expect(screen.queryByText('用料(米)')).toBeNull()
      expect(screen.queryByText('单价(元/米)')).toBeNull()
    })

    it('面料行逐格：帘种 / 规格货号 / 宽*高 / 工艺+加工 / 费用 / 小计（issue #10903）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const text = docText()
      expect(text).not.toContain('布艺遮光帘A')
      const cells = rowCells()
      expect(cells).toHaveLength(8)
      expect(cells[0]).toBe('布帘')
      expect(cells[1]).toBe('3.2×2.6米')
      expect(cells[2]).not.toContain('制作工艺：')
      expect(cells[2]).not.toContain('加工项：')
      expect(cells[2]).toContain('定高买宽')
      expect(cells[2]).toContain('韩褶公式（36折）')
      expect(cells[2]).not.toContain('韩褶公式（褶数法）')
      expect(cells[2]).not.toContain('加工类型')
      expect(cells[3]).toBe('2.8米\n0012—米白')
      expect(cells[4]).toBe('主布')
      expect(cells[5]).toBe('12.5米')
      expect(cells[6]).toBe('100.00')
      expect(cells[7]).toBe('1,250.00元')
    })

    it('🔴 红证（issue #7527）：工艺行已退场 —— 纸面不出现「工艺」行、部位与算料文案', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const text = docText()
      // 修前形态 = 一行「工艺 | 工艺：韩褶；加工类型：定高买宽；… 算料：…」⇒ 下面三条当红
      expect(text).not.toContain('部位：布帘')
      expect(text).not.toContain('算料：')
      const craftRow = Array.from(doc()!.querySelectorAll('.quotation-set tbody tr')).find(
        (tr) => tr.querySelector('td')?.textContent?.trim() === '工艺'
      )
      expect(craftRow).toBeUndefined()
      // 每一行的帘种格（第 1 格，index 0，issue #9981）—— 面料行与加工费行同属一块帘 ⇒ 逐字相同
      const curtainCells = Array.from(doc()!.querySelectorAll('.quotation-set tbody tr'))
        .filter((tr) => tr.querySelectorAll('td').length > 3)
        .map((tr) => tr.querySelectorAll('td')[0]?.textContent?.trim())
      expect(curtainCells).toEqual(['布帘'])
    })

    it('帘种缺键 ⇒ 按布帘印（写侧口径「主帘缺省即布帘」，issue #4521 / #7625）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({
                processingInfo: { colorName: '米白' },
              }),
            ],
          })}
        />
      )
      expect(docText()).toContain('布帘')
    })

    it('帘种：显式 `curtainType=纱帘` ⇒ 印「纱帘」；布料单（无帘）⇒ 不冒充布帘', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({
                id: 'item-sheer',
                processingInfo: { curtainType: '纱帘', colorName: '象牙白', doorWidth: '3.0米' },
              }),
              buildItem({
                id: 'item-fabric',
                processingInfo: { colorName: '米白', saleForm: '布料' },
              }),
            ],
          })}
        />
      )
      // 第 1 套 = 纱帘；第 2 套 = 布料（无帘种 ⇒ 空着，不印「布帘」冒充）
      const blocks = Array.from(doc()!.querySelectorAll('.quotation-set'))
      const curtainOf = (block: Element): string =>
        block.querySelectorAll('tbody tr')[0]?.querySelectorAll('td')[0]?.textContent?.trim() ?? ''
      expect(curtainOf(blocks[0])).toBe('纱帘')
      expect(curtainOf(blocks[1])).toBe('')
    })

    it('尺寸 = width × height（米）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      expect(docText()).toContain('3.2×2.6米')
    })

    it('宽或高缺值 ⇒ 不印该栏（不印 0×0、不印 undefined）', () => {
      render(<QuotationDoc order={buildOrder({ items: [buildItem({ width: undefined })] })} />)
      expect(docText()).not.toContain('undefined')
      expect(docText()).not.toContain('×2.6')
    })

    it('制作工艺上纸（加工类型 / 打开方式 / 用料公式…）；不再有单独的工艺行', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const text = docText()
      expect(text).not.toContain('制作工艺：')
      expect(text).toContain('定高买宽')
      expect(text).toContain('双开')
      expect(text).toContain('韩褶公式（36折）')
      expect(text).not.toContain('韩褶公式（褶数法）')
      // issue #10911：不展示字段名，只展示所选内容
      expect(text).not.toContain('加工类型 定高买宽')
      expect(text).not.toContain('打开方式 双开')
      expect(text).not.toContain('用料公式 韩褶公式')
      expect(text).not.toContain('算料：')
      expect(text).not.toContain('部位：布帘')
      const craftRow = Array.from(doc()!.querySelectorAll('.quotation-set tbody tr')).find(
        (tr) => tr.querySelector('td')?.textContent?.trim() === '工艺'
      )
      expect(craftRow).toBeUndefined()
      expect(text).toContain('加工方式：韩褶 · 双开 · 定型')
    })

    it('issue #10935：是否对花=否 ⇒ 制作工艺不展示「否」、花距与对花信息', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({
                processingInfo: {
                  curtainType: '布帘',
                  colorName: '米白',
                  doorWidth: '2.8米',
                  cuttingMode: '定高买宽',
                  hasPattern: false,
                  patternRepeat: 0.5,
                },
              }),
            ],
          })}
        />
      )
      const text = docText()
      expect(text).toContain('定高买宽')
      expect(text).not.toContain('花距')
      expect(text).not.toContain('对花')
      expect(text).not.toContain('0.5米')
    })

    it('issue #10935：是否对花=是 ⇒ 制作工艺也不展示对花与花距信息', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({
                processingInfo: {
                  curtainType: '布帘',
                  colorName: '米白',
                  doorWidth: '2.8米',
                  cuttingMode: '定高买宽',
                  hasPattern: true,
                  patternRepeat: 0.5,
                },
              }),
            ],
          })}
        />
      )
      const text = docText()
      expect(text).toContain('定高买宽')
      expect(text).not.toContain('对花')
      expect(text).not.toContain('花距')
      expect(text).not.toContain('0.5米')
      expect(text).not.toContain('是否对花')
    })

    it('缺工艺键 ⇒ 纸面照旧只有数据行（工艺行已退场，不因缺值多出空行）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [buildItem({ processingInfo: { curtainType: '布帘' } })],
          })}
        />
      )
      const text = docText()
      expect(text).not.toContain('undefined')
      expect(text).not.toContain('null')
      expect(text).not.toContain('NaN')
      expect(text).not.toContain('否')
      expect(text).not.toContain('部位：布帘')
      // 无加工费/特殊选项/其他费用 ⇒ 只有 1 条主布行
      expect(doc()!.querySelectorAll('.quotation-set tbody tr')).toHaveLength(1)
    })

    it('费用框：加工费 > 0 展示在费用行内；小计 = 本套金额 = 面料 + 加工费', () => {
      render(
        <QuotationDoc
          order={buildOrder({ items: [buildItem({ processingFee: 250, subtotal: 1250 })] })}
        />
      )
      expect(feeCellText()).toContain('250.00元')
      expect(docText()).toContain('本套金额 1,500.00')
    })

    // 🔴 issue #7716（用户 2026-10-25 截图）：报价单加工费行「数量 7.3 / 单价 51.10 / 小计 51.10」
    // —— 单价格印的是**总额**。真单价 = 组合价 7.00 元/米（7.3 × 7.00 = 51.10），
    // 真值源 = 服务端落库快照 `processingFeeDetail.unit_price` / `.meters`
    // （屏幕面 `OrderItemList` 的算式 `feeFormula(detail)` 读的就是同一份，纸面不许另算）。
    it('🔴 费用框展示组合加工费（#7716 口径不回退）；不再另起附加子行', () => {
      render(<QuotationDoc order={buildOrder({ items: [buildFeeItem()] })} />)
      const fee = feeCellText()
      expect(fee).toContain('7.3米 × 30.80 = 224.84元')
      expect(fee).toContain('7.3米 × 7.00 = 51.10元')
      expect(doc()!.querySelectorAll('.quotation-set tbody tr')).toHaveLength(2)
      expect(doc()!.querySelector('[data-testid="quotation-set-detail-0"]')).toBeNull()
      expect(docText()).toContain('本套金额 275.94')
    })

    it('费用框：加工费按服务端金额展示（57.40），小计含加工费', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildFeeItem({
                processingFee: 57.4,
                processingInfo: {
                  ...buildFeeItem().processingInfo,
                  processingFeeDetail: {
                    unit_price: 7,
                    meters: 8.2,
                    amount: 57.4,
                    fee_source: 'matched',
                  },
                },
              }),
            ],
          })}
        />
      )
      expect(feeCellText()).toContain('8.2米 × 7.00 = 57.40元')
    })

    it('加工费缺 detail（存量单）⇒ 费用框按落库 processingFee 展示，不编单价', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [buildItem({ quantity: 12.5, processingFee: 250, subtotal: 1250 })],
          })}
        />
      )
      expect(feeCellText()).toContain('12.5米 × 100.00 = 1,250.00元')
      expect(feeCellText()).toContain('250.00元')
    })

    it('特殊选项按套收费时：费用框分开展示 加工费 与 特殊加工', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildFeeItem({
                processingFee: 63.1,
                processingInfo: {
                  ...buildFeeItem().processingInfo,
                  processingFeeDetail: {
                    unit_price: 7,
                    meters: 7.3,
                    amount: 51.1,
                    special_options_total: 12,
                    fee_source: 'matched',
                  },
                },
              }),
            ],
          })}
        />
      )
      const fee = feeCellText()
      expect(fee).toContain('7.3米 × 7.00 = 51.10元')
      expect(fee).toContain('12.00元')
    })

    // 🔴 issue #7724（同一张用户截图）：纸面同时印着「本套金额 327.04」与「本单应收 275.94」——
    // 「新增订单」页把加工费并进了 `order_items.subtotal`，而纸面又在它上面 + 加工费 ⇒ 双算。
    // 修法：面料行小计 / 本套金额都取服务端 `amount`（= 单价 × 数量）作为面料金额。
    it('🔴 行小计 = 面料 amount + processingFee：「subtotal 已含加工费」的单不双算（issue #7724）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [buildFeeItem({ subtotal: 275.94 })],
          })}
        />
      )
      const cells = rowCells()
      expect(feeCellText()).toContain('7.3米 × 30.80 = 224.84元')
      expect(feeCellText()).toContain('7.3米 × 7.00 = 51.10元')
      expect(docText()).toContain('本套金额 275.94')
      expect(docText()).not.toContain('327.04')
    })

    it('其他费用在费用框展示用户输入名称与金额，加工费扣掉不双算', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildFeeItem({
                processingFee: 151.1,
                processingInfo: {
                  ...buildFeeItem().processingInfo,
                  processingFeeDetail: {
                    composition: '韩褶+定型+锁边',
                    unit_price: 7,
                    meters: 7.3,
                    amount: 151.1,
                    fee_source: 'matched',
                    manual_fee_rows: [
                      { name: '安装费', unit_price: 50, unit: '套', quantity: 2, amount: 100 },
                    ],
                    manual_fee_total: 100,
                  },
                },
              }),
            ],
          })}
        />
      )
      const fee = feeCellText()
      expect(fee).toContain('7.3米 × 7.00 = 51.10元')
      expect(fee).toContain('2套 × 50.00 = 100.00元')
      expect(fee).not.toContain('自定义加工费')
      expect(docText()).not.toContain('1,251.10')
      expect(doc()!.querySelectorAll('.quotation-set table')).toHaveLength(1)
      expect(doc()!.querySelectorAll('.quotation-set tbody tr')).toHaveLength(3)
      expect(dataTables(doc()).every((table) => collectTableIntegrity([table]).length === 1)).toBe(true)
    })

    it('其他费用无 ⇒ 不出现其他费用汇总行', () => {
      render(<QuotationDoc order={buildOrder({ items: [buildFeeItem()] })} />)
      expect(feeCellText()).not.toContain('其他费用')
      expect(feeCellText()).not.toContain('自定义加工费')
    })

    it('processingFee = 0 ⇒ 费用框仍展示加工费 0.00（不另起行）', () => {
      render(<QuotationDoc order={buildOrder({ items: [buildItem({ processingFee: 0 })] })} />)
      expect(feeCellText()).toContain('12.5米 × 100.00 = 1,250.00元')
      expect(doc()!.querySelectorAll('.quotation-set tbody tr')).toHaveLength(1)
    })

    it('本套金额 = subtotal + processingFee（与 OrderItemList 行小计同一份口径，不各算一套）', () => {
      render(
        <QuotationDoc
          order={buildOrder({ items: [buildItem({ subtotal: 1250, processingFee: 250 })] })}
        />
      )
      expect(docText()).toContain('本套金额')
      expect(docText()).toContain('1,500.00')
    })

    it('无商品行 ⇒ 不崩、不印假套号', () => {
      render(<QuotationDoc order={buildOrder({ items: [] })} />)
      expect(docText()).not.toContain('第1套')
      expect(docText()).not.toContain('undefined')
    })
  })

  // ══════════════════════════════════════════════════════════════════════════════
  // ⑫ 加工项独立成列（issue #9981，用户 2026-12-16 截图 + 逐字「把帘种放到第一列,
  //    加工项作为一列展示，放置到尺寸后面」）⇒ 每套的加工项放进「加工项」列（尺寸之后），
  //    文案**只**来自 `lib/processing-item-text.ts`（与销售单 / 发货单 / 加工单同一份构建器）。
  //    ⚠️ 销售单（三联纸）仍走商品行下方子行，不在本单范围。
  // ══════════════════════════════════════════════════════════════════════════════
  describe('⑬ 尺寸改宽*高、褶法列退场、褶数/档位括号展示（issue #10903）', () => {
    it('🔴 宽*高列 = 3.2×2.6米；褶数（52折）展示在韩褶后；褶法列不再存在', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({
                processingInfo: {
                  curtainType: '布帘',
                  colorName: '米白',
                  doorWidth: '2.8米',
                  craft: '韩褶',
                  formulaText: '韩褶公式：窗宽×褶倍−余量',
                  pleat_count: 52,
                },
              }),
            ],
          })}
        />
      )
      const row = doc()!.querySelector('.quotation-set tbody tr') as HTMLElement
      const cells = Array.from(row.querySelectorAll('td')).map((td) => td.textContent?.trim())
      expect(cells[1]).toBe('3.2×2.6米')
      expect(cells[2]).toContain('韩褶公式（52折）')
      expect(cells[2]).not.toContain('韩褶（52折）')
      expect(cells[2]).not.toContain('褶法')
      const sizeCell = row.querySelectorAll('td')[1] as HTMLElement
      expect(sizeCell.className).toContain('whitespace-nowrap')
      const head = Array.from(doc()!.querySelectorAll('.quotation-set thead th')).map((th) =>
        th.textContent?.trim()
      )
      expect(head).toContain('宽*高')
      expect(head).not.toContain('尺寸')
      expect(head).not.toContain('褶法')
    })

    it('用料公式选「褶倍数」时：保留倍数法文案，加工项韩褶不带括号说明', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({
                processingInfo: {
                  curtainType: '布帘',
                  colorName: '米白',
                  doorWidth: '2.8米',
                  formula: 'fullness',
                  craftTier: 'standard',
                  processingItems: [{ name: '韩褶', quantity: 3.2 }],
                },
              }),
            ],
          })}
        />,
      )
      const cells = rowCells()
      expect(cells[2]).toContain('褶倍数公式')
      expect(cells[2]).not.toContain('标准工艺')
      expect(cells[2]).not.toContain('经济工艺')
      expect(cells[2]).not.toContain('档位')
      expect(cells[2]).toContain('韩褶')
      expect(cells[2]).not.toContain('韩褶（')
      expect(cells[2]).not.toMatch(/倍数公式（[0-9.]+倍）/)
    })

    it('🔴 缺宽高 ⇒ 宽*高格为空（不退回 0/undefined）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [buildItem({ width: undefined, height: undefined, processingInfo: { colorName: '米白', doorWidth: '2.8米' } })],
          })}
        />
      )
      const cells = rowCells()
      expect(cells[1]).toBe('')
      expect(cells[2]).toBe('')
      expect(docText()).not.toContain('undefined')
    })
  })

  describe('⑭ 水洗唛补充信息（加工方式 / 行级备注 / 布料批次）；加工单号已删除', () => {
    it('🔴 加工方式 / 行级备注 / 布料批次仍上纸（并入工艺+加工格）；不再印加工单号', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({
                processingInfo: {
                  colorName: '米白',
                  doorWidth: '2.8米',
                  craft: '韩褶',
                  openCount: 2,
                  isShaped: true,
                  processingItems: [{ name: '超高', quantity: 6.3 }],
                  specialOptions: ['余料带回-布'],
                  remark: '公式--48个折',
                },
              }),
            ],
          })}
          processingOrder={
            {
              id: 'po-1',
              orderId: 'order-1',
              processingOrderNo: 'JG-20261219-0001',
              status: 'issued',
              items: [{ itemId: 'item-1', batchNo: 'PC-20261219-0001' }],
            } as unknown as ProcessingOrder
          }
        />
      )
      const text = docText()
      expect(text).not.toContain('加工单号')
      expect(text).not.toContain('JG-20261219-0001')
      const cells = rowCells()
      expect(cells[2]).toContain('加工方式：韩褶 · 超高 · 双开 · 定型')
      expect(cells[2]).toContain('布料批次：PC-20261219-0001')
      // issue #10911：当套备注不再混入工艺加工格，改在当套整行下单独一行
      expect(cells[2]).not.toContain('备注：公式--48个折')
      expect(screen.getByTestId('quotation-set-remark-0').textContent).toBe('备注：公式--48个折')
      expect(screen.getByTestId('quotation-set-remark-0').querySelector('td')?.className.split(' ')).toContain('text-black')
      expect(cells[2]).not.toContain('特殊选项')
      expect(screen.getByTestId('quotation-set-special-options-0').textContent).toContain('余料带回')
    })

    it('缺值不印：无加工方式 / 行级备注 / 布料批次 ⇒ 不产生水洗补充文案', () => {
      render(
        <QuotationDoc
          order={buildOrder({ items: [buildItem({ processingInfo: { colorName: '米白' } })] })}
        />
      )
      expect(docText()).not.toContain('加工方式：')
      expect(docText()).not.toContain('布料批次：')
    })
  })

  describe('⑫ 工艺+加工列 & 单套一行整体展示（issue #10903）', () => {
    const setProcessing = (index: number): Element | null =>
      doc()
        .querySelectorAll('.quotation-set')
        [index]?.querySelector('tbody tr')
        ?.querySelectorAll('td')[2] ?? null

    it('每套一行：工艺加工格展示制作工艺与加工项；特殊加工固定展示在套标题右侧', () => {
      const info = {
        curtainType: '布帘',
        colorName: '米白',
        doorWidth: '2.8米',
        processingItems: [
          { name: '定型', quantity: 12.5 },
          { name: '韩褶', quantity: 12.5 },
        ],
        specialOptions: ['拼2次-布'],
      }
      render(<QuotationDoc order={buildOrder({ items: [buildItem({ processingInfo: info })] })} />)
      const cell = setProcessing(0)
      expect(cell?.textContent).toContain('定型、韩褶')
      expect(cell?.textContent).not.toContain('加工项：')
      expect(cell?.textContent).not.toContain('制作工艺：')
      expect(cell?.textContent).not.toContain('12.5')
      expect(cell?.textContent).not.toContain('特殊选项')
      expect(cell?.className).toContain('font-bold')
      expect(cell?.className).toContain('whitespace-pre-line')
      expect(screen.getByTestId('quotation-set-special-options-0').textContent).toBe(
        '特殊加工：拼2次-布'
      )
      const head = doc()!.querySelector('.quotation-set thead tr') as HTMLElement
      expect(Array.from(head.querySelectorAll('th')).map((th) => th.textContent?.trim())).toEqual([
        '帘种',
        '宽*高',
        '工艺加工',
        '门幅货号',
        '用料项目',
        '用料数量',
        '单价',
        '小计',
      ])
      expect(doc().querySelectorAll('[data-testid^="quotation-set-processing-"]')).toHaveLength(0)
      expect(dataTables(doc()).every((table) => collectTableIntegrity([table]).length === 1)).toBe(true)
    })

    it('工艺加工同时抓取制作工艺与加工项，且制作工艺不展示字段名（韩褶括号只出现一次）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({
                processingInfo: {
                  curtainType: '布帘',
                  colorName: '米白',
                  doorWidth: '2.8米',
                  craft: '韩褶',
                  cuttingMode: '定高买宽',
                  openCount: 2,
                  formula: 'pleat',
                  pleatCount: 36,
                  processingItems: [{ name: '韩褶', quantity: 12.5 }, { name: '定型', quantity: 12.5 }],
                },
              }),
            ],
          })}
        />
      )
      const cell = setProcessing(0)?.textContent ?? ''
      expect(cell).not.toContain('制作工艺：')
      expect(cell).not.toContain('加工项：')
      expect(cell).toContain('定高买宽')
      expect(cell).toContain('双开')
      expect(cell).toContain('韩褶公式（36折）')
      expect(cell).not.toContain('韩褶公式（褶数法）')
      expect(cell).not.toContain('加工类型')
      expect(cell).not.toContain('打开方式')
      expect(cell).not.toContain('用料公式')
      expect(cell).toContain('韩褶、定型')
      // 加工项的韩褶不带括号说明（具体折数只体现在「韩褶公式（折数）」里，且只出现一次）
      expect(cell).not.toContain('韩褶（36折）')
      expect(cell.match(/韩褶公式（36折）/g)?.length).toBe(1)
    })

    it('单套拆行：无费用时每套 1 行（主布）；4 套可同页展示', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({ id: 'a' }),
              buildItem({ id: 'b' }),
              buildItem({ id: 'c' }),
              buildItem({ id: 'd' }),
            ],
          })}
        />
      )
      expect(docText()).toContain('第4套/共4套')
      const blocks = Array.from(doc()!.querySelectorAll('.quotation-set'))
      expect(blocks).toHaveLength(4)
      for (const block of blocks) {
        expect(block.querySelectorAll('tbody tr')).toHaveLength(1)
      }
      // 紧凑排版：明细表字号/行高在内置 CSS 中收紧
      const style = printStyleEl(doc())?.textContent ?? ''
      expect(style).toContain('.quotation-set table { font-size: 0.85em; }')
    })

    it('两套各自绑定：第 1 套不出现第 2 套的加工项（不串套）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({
                id: 'a',
                skuCode: '0012',
                processingInfo: {
                  curtainType: '布帘',
                  processingItems: [{ name: '定型', quantity: 3 }],
                },
              }),
              buildItem({
                id: 'b',
                skuCode: '0013',
                quantity: 4,
                processingInfo: {
                  curtainType: '纱帘',
                  processingItems: [{ name: '打孔', quantity: 4 }],
                },
              }),
            ],
          })}
        />
      )
      expect(setProcessing(0)?.textContent).toContain('定型')
      expect(setProcessing(1)?.textContent).toContain('打孔')
      expect(setProcessing(0)?.textContent).not.toContain('打孔')
      expect(setProcessing(1)?.textContent).not.toContain('定型')
    })

    it('布料行 / 无加工项的套 ⇒ 工艺+加工格为空；安装位置与特殊加工空值显示「/」', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({ id: 'fabric', processingInfo: { colorName: '米白', saleForm: '布料' } }),
              buildItem({ id: 'legacy', skuCode: '0014', processingInfo: undefined }),
            ],
          })}
        />
      )
      expect(setProcessing(0)?.textContent?.trim() ?? '').toBe('')
      expect(setProcessing(1)?.textContent?.trim() ?? '').toBe('')
      expect(screen.getByTestId('quotation-set-install-room-0').textContent).toBe('安装位置：/')
      expect(screen.getByTestId('quotation-set-special-options-0').textContent).toBe('特殊加工：/')
      expect(docText()).not.toContain('加工项：—')
    })
  })

  it('issue #11003：加工单与报价单「工艺加工」格逐字一致（同一份取值/排版口）', async () => {
    const order = buildOrder({
      items: [
        buildItem({
          processingInfo: {
            curtainType: '布帘',
            craft: '韩褶',
            cuttingMode: '定高买宽',
            openCount: 2,
            isShaped: true,
            style: '单色',
            formula: 'pleat',
            pleatCount: 24,
            colorName: '月白',
            doorWidth: '2.8米',
            processingItems: [
              { name: '定型', quantity: 6.3 },
              { name: '韩褶', quantity: 6.3 },
            ],
          },
        }),
      ],
    })
    const processingOrder = {
      id: 'po-1',
      orderId: 'order-1',
      orderNo: order.orderNo,
      processingOrderNo: 'JG-1',
      status: 'issued',
    } as ProcessingOrder
    const { balancedFieldIds } = await import('@/lib/print-fields')
    // 默认打印字段（报价单水洗唛补充默认不上纸）下两单「工艺加工」格逐字一致
    printFieldOverride.value = new Set(balancedFieldIds('quotation'))
    try {
      render(<QuotationDoc order={order} processingOrder={processingOrder} />)
      const quotationCell =
        doc()!.querySelector('.quotation-set tbody tr td:nth-child(3)')?.textContent ?? ''
      cleanup()
      printFieldOverride.value = new Set(balancedFieldIds('processing'))
      render(<ProcessingDoc order={order} processingOrder={processingOrder} />)
      const processingCell =
        document.querySelector('[data-testid="processing-doc-combo"]')?.textContent ?? ''
      expect(processingCell).toBe(quotationCell)
      expect(processingCell).toBe(
        '定高买宽 · 双开 · 单色 · 韩褶公式（24折）\n定型、韩褶'
      )
    } finally {
      printFieldOverride.value = null
    }
  })

  it('issue #10923：门幅货号过长在格内换行（break-words + 保留两行结构），不溢出单元格', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          items: [
            buildItem({
              skuCode: 'EVAL-BLK-28-LONG-CODE-1234567890',
              processingInfo: {
                curtainType: '布帘',
                colorName: '超长颜色名称测试布料米白色',
                doorWidth: '2.8米',
              },
            }),
          ],
        })}
      />
    )
    const row = doc()!.querySelector('.quotation-set tbody tr') as HTMLElement
    const specCell = row.querySelectorAll('td')[3] as HTMLElement
    expect(specCell.className).toContain('whitespace-pre-line')
    expect(specCell.className).toContain('break-words')
    expect(specCell.className.split(' ')).not.toContain('whitespace-pre')
    expect(specCell.textContent).toContain('2.8米')
    expect(specCell.textContent).toContain('EVAL-BLK-28-LONG-CODE-1234567890—超长颜色名称测试布料米白色')
  })

  it('issue #10925：用料带「米」，金额与小计带「元」', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          items: [buildFeeItem()],
          totalAmount: 1500,
          actualAmount: 1400,
          discountAmount: 100,
        })}
      />
    )
    const cells = rowCells()
    expect(cells[4]).toBe('主布')
    expect(cells[5]).toBe('7.3米')
    expect(feeCellText()).toContain('7.3米 × 30.80 = 224.84元')
    expect(feeCellText()).toContain('7.3米 × 7.00 = 51.10元')
    const text = docText()
    expect(text).toContain('本套金额 275.94元')
    expect(text).toContain('本单总金额')
    expect(text).toContain('1,500.00元')
    expect(text).toContain('优惠金额')
    expect(text).toContain('100.00元')
    expect(text).toContain('本单应收')
    expect(text).toContain('1,400.00元')
  })

  // ===== 🔴 缺值不许在纸面上印成 0（issue #6720）=====
  // 可达性：后端 `OrderItemResponse.amount` = `unitPrice × quantity`，两者都为 null 时回落
  // `subtotal`；全局 Jackson `default-property-inclusion: non_null` ⇒ null 的键**整个缺席**，
  // 前端拿到的是 `undefined`（真形态）。判据两条一起钉：缺值印 `—`；**真 0 仍印 `0.00`**。
  it('红证：缺 amount / unitPrice / subtotal 的订单行 ⇒ 纸面**不得**出现 0.00（修前红在这里）', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          items: [
            buildItem({
              quantity: undefined as unknown as number,
              unitPrice: undefined as unknown as number,
              amount: undefined as unknown as number,
              subtotal: undefined as unknown as number,
              processingFee: undefined,
            }),
          ],
        })}
      />
    )
    // 判据面 = **缺值那一行**（整页子串判会把真值 `100.00` 里的 `0.00` 判成假 0 = 假红，
    // 正是 issue #6720 明令的「不许把真值 0 判红」反例）
    const missingRow = doc()!.querySelector('.quotation-set tbody tr') as HTMLElement
    const cells = Array.from(missingRow.querySelectorAll('td')).map((td) => td.textContent ?? '')
    // 用料项目 / 数量 / 费用：缺单价/用料 ⇒ 显式占位 `—`；小计栏 = `—`
    expect(cells[4]).toBe('主布')
    expect(cells[5]).toBe('—')
    expect(cells[6]).toBe('—')
    expect(paperTextOf(doc())).toContain('本套金额 —')
  })

  it('反向对照：**真 0 仍印 0**（0 元是明确读数，不是「未知」）', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          items: [buildItem({ quantity: 0, unitPrice: 0, amount: 0, subtotal: 0, processingFee: 0 })],
        })}
      />
    )
    expect(docText()).toContain('本套金额 0.00')
    // 反向对照：真 0 行**不许**出现缺值占位（把「真 0」误判成「未知」同样错）
    expect(paperNumberCells(doc())).not.toContain(PAPER_MISSING)
  })

  // ===== 🔴 段头「本套金额」必须与它自己那一行说同一句话（issue #6731）=====
  //
  // 可达性（源码链，逐字）：存量行 `order_items.subtotal` 可为 NULL ——
  // `backend/admin-api/src/main/resources/db/init/schema.sql` 的 `subtotal DECIMAL(12,2)` 无
  // NOT NULL / DEFAULT；2026-05-31 的 `e1f31f351`（"修复订单金额显示为0的问题"）之前
  // `OrderService.createOrder` 把请求里的 subtotal **原样落库**（diff 逐字：
  // `- item.setSubtotal(itemRequest.getSubtotal())`），而其提交说明写的就是「subtotal 为 null 时回退…」
  // ⇒ NULL 是**被观察到过的**形态；该提交**不带任何回填迁移**（`git show e1f31f351 --stat` 无 sql）
  // ⇒ 那些行至今仍是 NULL。而 `processingFee` **恒为 number**（`OrderService.convertToDetailResponse`：
  // `fee == null ⇒ BigDecimal.ZERO` 也照样 `set`）⇒ 前端拿到的是
  // **`subtotal` 键缺席（Jackson `non_null`）+ `processingFee: 0`（真 number）** 这一对。
  //
  // 修前：`lineSubtotal` 只在「两者都缺」时判不可知 ⇒ 返回 `0 + 0 = 0` ⇒ 段头印「本套金额 0.00」
  // 而**同一张纸**那一行的「小计」栏印 `—`（#6720 已修）= 自相矛盾（未知被印成确定值）。
  it('🔴 红证（issue #6731）：subtotal 缺席 + processingFee = 0（真 0）⇒ 段头印「本套金额 —」', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          items: [buildItem({ subtotal: undefined as unknown as number, processingFee: 0 })],
        })}
      />
    )
    // 判据两面都钉：**印了 `—`**，且**没有**印 `0.00`（只判后者会被「不印这一栏」蒙混）
    expect(paperTextOf(doc())).toContain('本套金额 —')
    expect(docText()).not.toContain('本套金额 0.00')
    // 同一张纸自洽：这一行的小计栏也是 `—`（#6720 的修复），段头不得比它更「确定」
  })

  it('🔴 红证（issue #6731）：subtotal 缺席 + processingFee > 0 ⇒ 仍是「不可知 + 已知 = 不可知」', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          items: [buildItem({ subtotal: undefined as unknown as number, processingFee: 250 })],
        })}
      />
    )
    // 「未知 + 0 = 未知」的加强形态：加数**非 0** 也不改变「和不可知」
    expect(paperTextOf(doc())).toContain('本套金额 —')
    expect(docText()).not.toContain('本套金额 250.00')
  })

  it('反向对照（issue #6731 要求 2）：两个加数都已知 ⇒ 照常印数值（真 0 不许改成 —）', () => {
    // `subtotal = 0, processingFee = 0`（真 0）⇒ `0.00`
    render(
      <QuotationDoc
        order={buildOrder({ items: [buildItem({ subtotal: 0, processingFee: 0, amount: 0, unitPrice: 0 })] })}
      />
    )
    expect(docText()).toContain('本套金额 0.00')
    cleanup()
    // `subtotal = 100, processingFee = 0` ⇒ `100.00`
    render(
      <QuotationDoc order={buildOrder({ items: [buildItem({ subtotal: 100, processingFee: 0 })] })} />
    )
    expect(docText()).toContain('本套金额 100.00')
    expect(docText()).not.toContain('本套金额 —')
  })

  it('类级不变量（issue #6720）：本单据纸面不得出现「未知 ⇒ 0」的回退形态', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          items: [buildItem({ subtotal: undefined as unknown as number, processingFee: undefined })],
          totalAmount: undefined as unknown as number,
          actualAmount: undefined as unknown as number,
          // 优惠金额同样缺 ⇒ 该行不印（否则 `100.00` 这种**真值**里的 `0.00` 会被判成假 0 = 假红）
          discountAmount: undefined as unknown as number,
        })}
      />
    )
    // 判据面 = 6 列表的**小计列**（index 5，唯一由「金额是否算得出」决定的那一格）
    // —— 不做整页子串判：汇总里的 `100.00` 是**真值**，整页判会把真值判红
    // （issue #6720 明令的反向对照失败形态）。
    // 单据：报价单 QuotationDoc
    assertNoPaperZeroFill(paperNumericColumn(doc()!.querySelector('.quotation-set'), { column: 6, rows: [1] }), {
      label: '报价单 QuotationDoc',
      presence: ['缺 subtotal/processingFee 的行（小计列）'],
    })
  })

  it('类级不变量（issue #6731）：段头聚合必须区分「未知」与「0」（任一加数不可知 ⇒ 不输出数值）', () => {
    // 这条钉的是**口径本身**（而不是某一次渲染）：把实现改回「两者都缺才判不可知」⇒ 当场红。
    // 单据：报价单 QuotationDoc
    expect(
      assertAggregateUnknownIsContagious(paperLineSubtotal, { label: '报价单 QuotationDoc' })
    ).toBeUndefined()
  })

  describe('③ 汇总：只读订单字段，不自己求和（用户裁定 ①）', () => {
    it('印本单总金额 / 优惠金额 / 本单应收（= totalAmount / discountAmount / actualAmount）', () => {
      render(
        <QuotationDoc
          order={buildOrder({ totalAmount: 1500, discountAmount: 100, actualAmount: 1400 })}
        />
      )
      const text = docText()
      expect(text).toContain('本单总金额')
      expect(text).toContain('1,500.00')
      expect(text).toContain('优惠金额')
      expect(text).toContain('100.00')
      expect(text).toContain('本单应收')
      expect(text).toContain('1,400.00')
    })

    it('汇总数字只读订单字段：与明细之和不一致时以订单字段为准（不自己求和）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            totalAmount: 9999,
            discountAmount: 0,
            actualAmount: 9999,
            items: [buildItem({ subtotal: 1250, processingFee: 0 })],
          })}
        />
      )
      expect(docText()).toContain('9,999.00')
    })

    it('上期余额 / 预存抵扣 / 账户余额 一律不印（issue #10911：表头已含下单日期/交付日期/制单人）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const text = docText()
      for (const absent of ['上期余额', '预存抵扣', '账户余额']) {
        expect(text).not.toContain(absent)
      }
    })

    it('discountAmount 缺值 ⇒ 不印优惠金额（不印 ¥0.00 假优惠）', () => {
      render(<QuotationDoc order={buildOrder({ discountAmount: undefined })} />)
      expect(docText()).not.toContain('优惠金额')
    })
  })

  describe('④ 页脚：温馨提示 + 扫码支付码', () => {
    it('印温馨提示常量（照参照物口径）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      expect(docText()).toContain(
        '温馨提示：收到货后先验货，若有质量问题务必在七天内联系客服，如已开剪不予退换！'
      )
    })

    it('有收款码 ⇒ 印图片 + 收款方；码下不印支付方式文字（2026-12-28 移除「微信支付」文案）', () => {
      render(
        <QuotationDoc
          order={buildOrder()}
          paymentQrcodes={{
            wechat: { imageUrl: 'https://oss.example.com/wx.png', payeeName: '亿家纺织' },
          }}
        />
      )
      const img = doc()?.querySelector('img') as HTMLImageElement
      expect(img).not.toBeNull()
      expect(img.getAttribute('src')).toContain('wx.png')
      expect(docText()).toContain('亿家纺织')
      expect(docText()).not.toContain('微信支付')
      expect(doc()?.querySelector('[data-testid="payment-qr-label-wechat"]')).toBeNull()
    })

    it('🔴 存量同时有微信/支付宝两张码 ⇒ 纸面只印一张（微信优先，issue #10730）', () => {
      render(
        <QuotationDoc
          order={buildOrder()}
          paymentQrcodes={{
            alipay: { imageUrl: 'https://oss.example.com/ali.png', payeeName: '支付宝主体' },
            wechat: { imageUrl: 'https://oss.example.com/wx.png', payeeName: '微信主体' },
          }}
        />
      )
      const imgs = doc()?.querySelectorAll('img') ?? []
      expect(imgs).toHaveLength(1)
      expect(imgs[0].getAttribute('src')).toContain('wx.png')
      expect(docText()).toContain('微信主体')
      expect(docText()).not.toContain('支付宝主体')
    })

    it('有 imageDataUrl ⇒ 纸面直接用内联图（issue #10169：截图不依赖 OSS CORS）', () => {
      render(
        <QuotationDoc
          order={buildOrder()}
          paymentQrcodes={{
            wechat: {
              imageUrl: 'https://oss.example.com/wx.png',
              imageDataUrl: 'data:image/png;base64,AAAA',
              payeeName: '亿家纺织',
            },
          }}
        />
      )
      expect(doc()?.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AAAA')
    })

    it('表头印企业名称；收款码在**右上角**而不是页脚（issue #7219）', () => {
      render(
        <QuotationDoc
          order={buildOrder()}
          paymentQrcodes={{ wechat: { imageUrl: 'https://oss.example.com/wx.png' } }}
        />
      )
      expect(screen.getByTestId('doc-company-name')).toHaveTextContent('米高布艺')
      const headerQr = screen.getByTestId('quotation-payment-qr')
      expect(headerQr.querySelector('img')?.getAttribute('src')).toContain('wx.png')
      // 只有这一处码：页脚不再印第二份
      expect(doc()?.querySelectorAll('img')).toHaveLength(1)
    })

    it('没有收款码 ⇒ 整块不出现、不画假码（不出现 img 占位）', () => {
      render(<QuotationDoc order={buildOrder()} paymentQrcodes={{}} />)
      expect(doc()?.querySelector('img')).toBeNull()
      expect(docText()).not.toContain('扫码支付')
    })

    it('收款码缺 imageUrl ⇒ 不画假码（只有 payeeName 也不出图）', () => {
      render(
        <QuotationDoc
          order={buildOrder()}
          paymentQrcodes={{ wechat: { payeeName: '亿家纺织' } }}
        />
      )
      expect(doc()?.querySelector('img')).toBeNull()
    })

    it('未注入收款码 ⇒ 不挂载即拉（常驻组件不该在每次打开订单详情页都发请求）', () => {
      mockGetPaymentQrcodes.mockClear()
      render(<QuotationDoc order={buildOrder()} />)
      expect(mockGetPaymentQrcodes).not.toHaveBeenCalled()
    })

    it('打印时（beforeprint）自取收款码并印出；拉取失败 ⇒ 仍不画假码', async () => {
      mockGetPaymentQrcodes.mockClear()
      mockGetPaymentQrcodes.mockResolvedValue({
        data: { data: { wechat: { imageUrl: 'https://oss.example.com/wx.png', payeeName: '亿家纺织' } } },
      })
      render(<QuotationDoc order={buildOrder()} />)
      await act(async () => {
        window.dispatchEvent(new Event('beforeprint'))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(mockGetPaymentQrcodes).toHaveBeenCalledTimes(1)
      expect(doc()?.querySelector('img')?.getAttribute('src')).toContain('wx.png')

      // 失败路径：抛错 ⇒ 按「无码」处理（整块不出现），不画假码
      mockGetPaymentQrcodes.mockReset()
      mockGetPaymentQrcodes.mockRejectedValue(new Error('403'))
      __resetPaymentQrcodesCache()
      cleanup()
      render(<QuotationDoc order={buildOrder()} />)
      await act(async () => {
        window.dispatchEvent(new Event('beforeprint'))
      })
      expect(doc()?.querySelector('img')).toBeNull()
    })

    it('🔴 红证（issue #7536）：预览层（inline）**挂载即**出码 —— 不等 beforeprint', async () => {
      mockGetPaymentQrcodes.mockClear()
      mockGetPaymentQrcodes.mockResolvedValue({
        data: { data: { wechat: { imageUrl: 'https://oss.example.com/wx.png', payeeName: '亿家纺织' } } },
      })
      __resetPaymentQrcodesCache()
      render(<QuotationDoc order={buildOrder()} inline />)
      // 修前形态 = 预览层里**永远**没有码（旧实现只挂 beforeprint，而预览层不派发该事件）
      expect(doc()?.querySelector('img')).toBeNull()
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(doc()?.querySelector('img')?.getAttribute('src')).toContain('wx.png')
      // 2026-12-28（用户截图要求）：码下「微信支付」文案移除（码与收款方保留），alt 只作无障碍说明。
      expect(docText()).not.toContain('微信支付')
      expect(doc()?.querySelector('[data-testid="payment-qr-label-wechat"]')).toBeNull()
      expect(doc()?.querySelector('img')?.getAttribute('alt')).toBe('收款码')
    })
  })

  describe('打印隔离（门户式单据的 6 条约束，勿随手改）', () => {
    it('portal 到 document.body 的直接子级 + 容器自身 class + 每页只挂一份 + 屏幕态 display:none', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const el = doc()
      expect(el).not.toBeNull()
      expect(el.parentElement).toBe(document.body)
      expect(document.querySelectorAll('.quotation-print-area')).toHaveLength(1)
      expect(getComputedStyle(el).display).toBe('none')
    })

    it('内置打印契约：A4 + @media print + body 级隔离选择器 + visibility 防御', () => {
      // 🔴 `@page` **只在本次打印目标为本单据时**发表（issue #5914）：它是文档级规则，
      //    同页多份并存时最后声明的那条赢（实测点「打印发货单」会按销售单的三联纸出纸）
      render(<QuotationDoc order={buildOrder()} printTarget="quotation" />)
      const style = Array.from(doc()?.querySelectorAll('style') ?? [])
        .map((el) => el.textContent || '')
        .join('\n')
      expect(style).toContain('@page')
      expect(style).toContain('size: A4')
      expect(style).toContain('@media print')
      expect(style).toMatch(/\.quotation-print-area\s*\{\s*display:\s*none/)
      // 🔴 隔离选择器必须排除**所有**打印单据（issue #4965 实测：写成
      // `body > *:not(.quotation-print-area)` 会把兄弟单据（加工单）也选进来 ⇒
      // `display:none !important` 把它整份藏掉，CI `Demo path specs` 的
      // `expect('.processing-print-area').toBeVisible()` 红）。
      expect(style).toMatch(/body > \*:not\(\.print-doc\)\s*\{\s*display:\s*none\s*!important/)
      expect(style).not.toMatch(/body > \*:not\(\.quotation-print-area\)/)
      // visibility 防御（订单详情页 ProcessingOrderBlock 残留的 body * { visibility: hidden }）
      // —— 形态见下一条：必须限定本次打印目标
      expect(style).toMatch(/\.quotation-print-area\[data-print-target='quotation'\]/)
      expect(style).toMatch(/visibility:\s*visible/)
      cleanup()
      // 反向：**不是**本次目标 ⇒ 一个 `@page` 都不许发（否则会顶掉兄弟单据的纸型）
      render(<QuotationDoc order={buildOrder()} />)
      const idle = Array.from(doc()?.querySelectorAll('style') ?? [])
        .map((el) => el.textContent || '')
        .join('\n')
      expect(idle).not.toContain('@page')
    })

    // 🔴 回归守卫（issue #4965 实测：CI `Demo path specs` 因这条判据缺失而红）：
    // 订单详情页**同时挂着**多份门户式单据—— 两个单据是 body 的兄弟节点，
    // 各自的 `visibility: visible` 打印防御**同特异性** ⇒ 后渲染者胜，报价单会把发货单
    // 重新藏掉（纸面空白）。故防御必须限定「本次打印目标」。
    it('visibility 防御限定本次打印目标（否则会把同页发货单藏掉）', () => {
      render(<QuotationDoc order={buildOrder()} printTarget="quotation" />)
      const el = doc()
      expect(el.getAttribute('data-print-target')).toBe('quotation')
      const styleEl = Array.from(el.querySelectorAll('style')).find((s) =>
        (s.textContent || '').includes('@media print')
      ) as HTMLStyleElement
      const css = styleEl.textContent || ''
      expect(css).toMatch(
        /\.quotation-print-area\[data-print-target='quotation'\],\s*\.quotation-print-area\[data-print-target='quotation'\] \*/
      )
      // 不加限定的旧形态必须**不存在**于**生效规则**里（它正是把发货单藏掉的那条）——
      // 只看 CSSOM 规则文本，不看原文（注释里会引到旧形态做说明，字符串匹配会误判）
      const printBlock = Array.from(styleEl.sheet!.cssRules).find(
        (r): r is CSSMediaRule => (r as CSSMediaRule).media?.mediaText?.includes('print') === true
      )
      expect(printBlock).toBeDefined()
      const effective = Array.from(printBlock!.cssRules).map((r) => r.cssText).join('\n')
      // jsdom 30 → 31 的 CSS 序列化把属性选择器的引号规范成**双引号**（`cssText` 里
      // `[data-print-target="quotation"]`）⇒ 只对**引号风格**不可知，结构不放宽：
      // `data-print-target=quotation` 仍必须出现在**生效规则**里（issue #4965 的护栏不变）。
      expect(effective).toMatch(/\[data-print-target=['"]quotation['"]\]/)
      expect(effective).not.toMatch(
        /(^|[\s,])\.quotation-print-area,\s*\.quotation-print-area \*\s*\{[^}]*visibility/
      )
    })

    it('未置位打印目标 ⇒ 不加 data-print-target（点「打印发货单」时报价单不参与显形）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      expect(doc()?.getAttribute('data-print-target')).toBeNull()
    })

    // 🔴 端到端回归复现（issue #4965 实测：CI `Demo path specs` 红在
    // `expect('.processing-print-area').toBeVisible()`）：订单详情页**同时挂着**两份单据，
    // 且页面上有 `ProcessingOrderBlock` 的遗留隔离 `@media print { body * { visibility: hidden } }`
    // —— 两份单据各自都写 `visibility: visible` 防御，**同特异性、后渲染者胜** ⇒
    // 后挂的报价单会把先挂的加工单重新藏掉（补打纸面空白）。
    // 这里按真实 DOM 顺序把三块 print 规则并到样式表末尾（jsdom 不解析媒体查询，故为等价仿真，
    // 同 TaskCardPrint.test.tsx 的 ② 手法），断言「点谁只显谁」。
    // 🔴 直接判据（比字符串匹配强）：把 print 块里 `body > *:not(...)` 的**选择器本体**取出，
    // 用 `element.matches()` 问「它会不会选中兄弟单据」。旧写法 `:not(.quotation-print-area)`
    // 会匹配 `.processing-print-area` ⇒ `display:none !important` 把发货单整份藏掉
    // （CI `Demo path specs` 实测红）；新写法 `:not(.print-doc)` 对两者都不匹配。
    it('隔离选择器不选中兄弟单据（body > *:not(...) 对兄弟单据（加工单）必须为 false）', () => {
      render(
        <>
          <ProcessingDoc order={buildOrder()} printTarget="processing" />
          <QuotationDoc order={buildOrder()} printTarget="quotation" />
        </>
      )
      const styleEl = printStyleEl(doc())
      const printBlock = Array.from(styleEl.sheet!.cssRules).find(
        (r): r is CSSMediaRule => (r as CSSMediaRule).media?.mediaText?.includes('print') === true
      )
      const isolation = Array.from(printBlock!.cssRules)
        .map((r) => (r as CSSStyleRule).selectorText || '')
        .find((t) => t.includes('body >'))
      expect(isolation).toBeTruthy()
      const shipment = document.querySelector('.processing-print-area') as HTMLElement
      const quotation = document.querySelector('.quotation-print-area') as HTMLElement
      expect(quotation.matches(isolation!)).toBe(false)
      expect(shipment.matches(isolation!)).toBe(false)
      // 而页面外壳（非打印单据）必须被选中（隔离本体不许失效）
      const shell = document.createElement('div')
      document.body.appendChild(shell)
      expect(shell.matches(isolation!)).toBe(true)
      shell.remove()
    })

    it('容器同时带 print-doc 标记类（隔离选择器据此排除所有打印单据）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      expect(doc()?.className).toContain('quotation-print-area')
      expect(doc()?.className).toContain('print-doc')
    })

    it('两单共存（含遗留 body * 隔离）：点谁只显谁，不把对方藏掉', () => {
      // 遗留隔离（订单详情页 ProcessingOrderBlock 的真实形态）—— 防抖动的靶子
      const legacy = document.createElement('style')
      legacy.textContent = '@media print { body * { visibility: hidden; } }'
      document.head.appendChild(legacy)

      const inlinePrintBlocks = () => {
        const els = [
          legacy,
          ...Array.from(
            document.querySelectorAll<HTMLStyleElement>(
              '.processing-print-area style, .quotation-print-area style'
            )
          ),
        ]
        // 按 DOM 顺序（legacy 在最前、两份单据按挂载顺序）把 print 块内规则并入样式表末尾
        for (const el of els) {
          const block = Array.from(el.sheet!.cssRules).find(
            (r): r is CSSMediaRule => (r as CSSMediaRule).media?.mediaText?.includes('print') === true
          )
          if (block) {
            el.textContent = `${el.textContent}\n${Array.from(block.cssRules)
              .map((r) => r.cssText)
              .join('\n')}`
          }
        }
      }
      const clear = () => {
        for (const el of Array.from(document.querySelectorAll('style'))) el.textContent = ''
      }

      // ── 场景 A：点「打印报价单」──
      let view = render(
        <>
          <ProcessingDoc order={buildOrder()} printTarget="quotation" />
          <QuotationDoc order={buildOrder()} printTarget="quotation" />
        </>
      )
      inlinePrintBlocks()
      const shipment = document.querySelector('.processing-print-area') as HTMLElement
      const quotation = document.querySelector('.quotation-print-area') as HTMLElement
      expect(getComputedStyle(quotation).visibility).toBe('visible')
      // 兄弟单据**不得**被报价单的防御带成 visible（这正是 CI 那条红的形态）
      expect(getComputedStyle(shipment).visibility).toBe('hidden')
      view.unmount()
      clear()

      // ── 场景 B：点「打印加工单」（反向：加工单显形、报价单保持 hidden）──
      // 遗留隔离复位（`clear()` 把它清空了；它必须与两份单据一起参与本次级联）
      legacy.textContent = '@media print { body * { visibility: hidden; } }'
      view = render(
        <>
          <ProcessingDoc order={buildOrder()} printTarget="processing" />
          <QuotationDoc order={buildOrder()} printTarget="processing" />
        </>
      )
      inlinePrintBlocks()
      const sibling2 = document.querySelector('.processing-print-area') as HTMLElement
      const quotation2 = document.querySelector('.quotation-print-area') as HTMLElement
      expect(getComputedStyle(sibling2).visibility).toBe('visible')
      expect(getComputedStyle(quotation2).visibility).toBe('hidden')

      view.unmount()
      clear()
      legacy.remove()
    })

    it('纸面绝不出现 undefined / null / NaN（整单缺值扫描）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            customerAddress: undefined,
            remark: undefined,
            logisticsType: null,
            logisticsCompany: null,
            discountAmount: undefined,
            items: [
              buildItem({
                skuCode: undefined,
                width: undefined,
                height: undefined,
                processingInfo: { curtainType: '布帘' },
              }),
            ],
          })}
        />
      )
      const text = docText()
      expect(text).not.toContain('undefined')
      expect(text).not.toContain('null')
      expect(text).not.toContain('NaN')
    })
  })

  // 反向护栏：删掉上面的 portal/隔离断言后，本判据必须仍能区分「单据真的挂上了」
  it('单据确实被渲染（护栏：上面的断言不是对着空 DOM 恒真）', () => {
    render(<QuotationDoc order={buildOrder()} />)
    expect(doc()).not.toBeNull()
    cleanup()
    expect(document.querySelector('.quotation-print-area')).toBeNull()
  })
})

describe('报价单安装信息（issue #10005）', () => {
  it('每套印安装位置（与收货地址分开）；表头按 issue #10911 固定三行不再印安装小区', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          installCommunity: ' 运河上城 ',
          items: [buildItem({ installRoom: ' 书房 ' })],
        })}
      />
    )
    expect(screen.queryByTestId('quotation-install-community')).toBeNull()
    expect(docText()).not.toContain('安装小区')
    expect(screen.getByTestId('quotation-set-install-room-0').textContent).toContain(
      '安装位置：书房'
    )
  })

  it('安装位置与特殊加工固定展示在套标题右侧，缺值显示「/」', () => {
    render(<QuotationDoc order={buildOrder()} />)
    expect(screen.queryByTestId('quotation-install-community')).toBeNull()
    expect(screen.getByTestId('quotation-set-install-room-0').textContent).toBe('安装位置：/')
    expect(screen.getByTestId('quotation-set-special-options-0').textContent).toBe('特殊加工：/')
    expect(docText()).not.toContain('安装小区')
  })
})

describe('报价单用料 / 费用拆行（issue #11039）', () => {
  it('按实际用料项拆行，费用明细按顺序一一对应；其余列 rowSpan 合并', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          items: [
            buildItem({
              quantity: 12.5,
              processingFee: 125,
              processingInfo: {
                curtainType: '布帘',
                colorName: '米白',
                doorWidth: '2.8',
                joinBand: { extraMeters: 0.8 },
                calcExtras: [{ type: 'extra_material', label: '布绑带', extra_meters: 0.4 }],
                processingFeeDetail: {
                  composition: '韩褶+定型',
                  unit_price: 10,
                  meters: 12.5,
                  amount: 125,
                  fee_source: 'matched',
                },
              },
            }),
          ],
        })}
      />
    )
    const rows = Array.from(doc()!.querySelectorAll('.quotation-set tbody tr'))
    expect(rows).toHaveLength(4)
    expect(Array.from(rows[0].querySelectorAll('td')).map((td) => td.textContent?.trim())).toEqual([
      '布帘',
      '3.2×2.6米',
      '接高布带: 0.8米 · 布绑带: 0.4米',
      '2.8米\n0012—米白',
      '主布',
      '11.3米',
      '100.00',
      '1,130.00元',
    ])
    expect(rows[0].querySelectorAll('td')[0]?.getAttribute('rowspan')).toBe('4')
    expect(rows[1].textContent).toContain('加工费')
    expect(feeCellText()).toContain('12.5米 × 10.00 = 125.00元')
    expect(rows[2].textContent).toContain('接高布带')
    expect(feeCellText()).toContain('0.8米 × 100.00 = 80.00元')
    expect(rows[3].textContent).toContain('布绑带')
    expect(feeCellText()).toContain('0.4米 × 100.00 = 40.00元')
  })
})

describe('报价单费用项目逐行展示（issue #11044）', () => {
  it('加工组合 / 余料 / 特殊选项 / 手工费用逐行展示，不再印汇总行；无费用项目显示 0', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          items: [
            buildItem({
              quantity: 13.3,
              processingFee: 236,
              processingInfo: {
                curtainType: '布帘',
                colorName: '米白',
                doorWidth: '2.8',
                processingFeeDetail: {
                  composition: '定型+韩褶',
                  unit_price: 10,
                  meters: 13.3,
                  amount: 133,
                  special_options: [
                    { name: '余料带回-布', sets: 1, unit: '套', amount: 0, priced: false, billing: 'unpriced', quantity: 0 },
                    { name: '布绑带', sets: 1, unit: '套', amount: 3, priced: true, billing: 'per_set', quantity: 1, unit_price: 3 },
                  ],
                  special_options_total: 3,
                  manual_fee_rows: [
                    { name: '安装费', unit: '套', amount: 100, quantity: 2, unit_price: 50 },
                  ],
                  manual_fee_total: 100,
                  fee_source: 'matched',
                },
              },
            }),
          ],
        })}
      />
    )
    const rows = Array.from(doc()!.querySelectorAll('.quotation-set tbody tr'))
    expect(rows).toHaveLength(5)
    expect(rows[0].textContent).toContain('主布')
    expect(rows[1].textContent).toContain('加工费')
    expect(feeCellText()).toContain('13.3米 × 10.00 = 133.00元')
    expect(rows[2].textContent).toContain('布绑带')
    expect(feeCellText()).toContain('1套 × 3.00 = 3.00元')
    expect(rows[3].textContent).toContain('安装费')
    expect(feeCellText()).toContain('2套 × 50.00 = 100.00元')
    expect(rows[4].textContent).toContain('余料带回-布')
    expect(rows[4].textContent).toContain('1套')
    expect(rows[4].textContent).toContain('0.00元')
    const bodyText = doc()!.querySelector('.quotation-set tbody')?.textContent ?? ''
    expect(bodyText).not.toContain('加工费：')
    expect(bodyText).not.toContain('特殊加工：')
    expect(bodyText).not.toContain('其他费用：')
  })
})

describe('报价单主布用料取 fabric_meters（issue #11056）', () => {
  it('数量与 fabric_meters 不一致时，主布用料以 fabric_meters 扣额外用料为准，与加工费米数一致', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          items: [
            buildItem({
              quantity: 7.3,
              unitPrice: 100,
              amount: 710,
              subtotal: 710,
              processingFee: 46.9,
              processingInfo: {
                curtainType: '布帘',
                colorName: '米白',
                doorWidth: '2.8',
                fabric_meters: 7.1,
                calcExtras: [
                  { type: 'extra_material', label: '绑带', extra_meters: 0.4 },
                ],
                processingFeeDetail: {
                  composition: '定型+韩褶',
                  unit_price: 7,
                  meters: 6.7,
                  amount: 46.9,
                  special_options: [],
                  special_options_total: 0,
                  manual_fee_rows: [],
                  manual_fee_total: 0,
                  fee_source: 'matched',
                },
              },
            }),
          ],
        })}
      />
    )
    const rows = Array.from(doc()!.querySelectorAll('.quotation-set tbody tr'))
    expect(rows).toHaveLength(3)
    expect(rows[0].textContent).toContain('主布')
    expect(rows[0].textContent).toContain('6.7米')
    expect(rows[0].textContent).not.toContain('6.9米')
    expect(rows[1].textContent).toContain('加工费')
    expect(rows[1].textContent).toContain('6.7米')
    expect(rows[2].textContent).toContain('绑带')
    expect(rows[2].textContent).toContain('0.4米')
  })
})

describe('报价单用料列左对齐（issue #10945）', () => {
  it('「用料项目」「用料数量」表头与单元格内容在框内左对齐（不是右对齐）', () => {
    render(<QuotationDoc order={buildOrder()} />)
    const headers = Array.from(document.querySelectorAll('th'))
    const materialIndex = headers.findIndex((th) => th.textContent === '用料项目')
    const quantityIndex = headers.findIndex((th) => th.textContent === '用料数量')
    expect(materialIndex).toBeGreaterThanOrEqual(0)
    expect(quantityIndex).toBeGreaterThanOrEqual(0)
    expect(headers[materialIndex].className.split(' ')).toContain('text-left')
    expect(headers[quantityIndex].className.split(' ')).toContain('text-left')
    const rows = screen.getAllByTestId(/^quotation-set-row-\d+$/)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      for (const index of [materialIndex, quantityIndex]) {
        const cell = row.querySelectorAll('td')[index]
        expect(cell.className.split(' ')).toContain('text-left')
        expect(cell.className.split(' ')).not.toContain('text-right')
      }
    }
  })

  it('报价单抬头整体上移（issue #10945）', () => {
    render(<QuotationDoc order={buildOrder()} />)
    expect(screen.getByTestId('doc-title').className).toContain('-mt-2')
  })
})

describe('报价单底部商家地址 / 联系电话（issue #10911）', () => {
  it('温馨提示文字上方展示单据抬头里的商家地址与联系电话', () => {
    render(
      <DocHeaderProvider
        header={{
          id: 1,
          companyName: '米高智能',
          address: '杭州市西湖区验收路 1 号',
          phone: '0571-88886666',
          isDefault: true,
        }}
      >
        <QuotationDoc order={buildOrder()} />
      </DocHeaderProvider>
    )
    const contact = screen.getByTestId('quotation-merchant-contact')
    // issue #11006：地址 / 联系电话分两行展示
    expect(contact.children).toHaveLength(2)
    expect(contact.children[0].textContent).toBe('商家地址：杭州市西湖区验收路 1 号')
    expect(contact.children[1].textContent).toBe('联系电话：0571-88886666')
    // issue #11010：底部商家信息与温馨提示字号统一调小一号（12px → 11px）
    expect(contact.className.split(' ')).toContain('text-[11px]')
    const notice = screen.getByText(`温馨提示：${QUOTATION_FOOTER_NOTICE}`)
    expect(notice.className.split(' ')).toContain('text-[11px]')
    expect(
      contact.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('issue #10946：报价单头部不显示地址 / 电话，仅显示公司名称（底部商家联系方式仍保留）', () => {
    render(
      <DocHeaderProvider
        header={{
          id: 1,
          companyName: '米高智能',
          address: '杭州市西湖区验收路 1 号',
          phone: '0571-88886666',
          isDefault: true,
        }}
      >
        <QuotationDoc order={buildOrder()} />
      </DocHeaderProvider>
    )
    expect(screen.getByTestId('doc-title').textContent).toBe('米高智能报价单')
    expect(screen.queryByTestId('doc-header-meta')).toBeNull()
    expect(screen.getByTestId('quotation-merchant-contact')).toHaveTextContent(
      '商家地址：杭州市西湖区验收路 1 号'
    )
  })

  it('无单据抬头地址/电话 ⇒ 底部不印空行', () => {
    render(<QuotationDoc order={buildOrder()} />)
    expect(screen.queryByTestId('quotation-merchant-contact')).toBeNull()
  })
})

describe('报价单信息规整（issue #10006）', () => {
  it('表头：安装小区与货运同排、备注收进表头；汇总压成一行', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          installCommunity: '运河上城',
          logisticsType: 'express',
          logisticsCompany: '顺丰速运',
        })}
      />
    )
    const header = screen.getByTestId('quotation-header-module')
    expect(header.textContent).toContain('物流')
    expect(header.textContent).toContain('顺丰速运')
    expect(header.textContent).not.toContain('快递 · 顺丰速运')
    expect(header.textContent).toContain('备注')
    expect(header.textContent).toContain('制单人')
    expect(header.contains(screen.getByTestId('quotation-remark'))).toBe(true)
    expect(screen.getByTestId('quotation-summary').querySelectorAll('tbody tr')).toHaveLength(1)
  })
})

describe('布料订单的报价单版式（issue #11051）', () => {
  const fabricItem = (overrides: Partial<OrderItem> = {}): OrderItem =>
    buildItem({
      id: 'fabric-1',
      skuCode: '2659',
      quantity: 40,
      unitPrice: 12.5,
      amount: 500,
      subtotal: 500,
      width: undefined,
      height: undefined,
      processingInfo: {
        saleForm: '布料',
        sellingMethod: 'bulk_cut',
        colorName: '半糖蛋奶',
        doorWidth: '2.8米',
      },
      ...overrides,
    })

  it('列头 = 售卖方式/门幅货号/用料项目/用料数量/单价/小计；无帘种/宽*高/工艺加工', () => {
    render(<QuotationDoc order={buildOrder({ items: [fabricItem()] })} />)
    const head = Array.from(doc().querySelectorAll('.quotation-set thead tr th')).map((th) =>
      th.textContent?.trim()
    )
    expect(head).toEqual(['售卖方式', '门幅货号', '用料项目', '用料数量', '单价', '小计'])
    expect(head).not.toContain('帘种')
    expect(head).not.toContain('宽*高')
    expect(head).not.toContain('工艺加工')
    const text = docText()
    expect(text).toContain('散剪')
    expect(text).toContain('面料')
    expect(text).toContain('40米')
    expect(text).toContain('12.50')
    expect(text).toContain('500.00元')
    expect(text).toContain('第1项/共1项')
    expect(text).not.toContain('加工费')
    expect(text).not.toContain('安装位置')
    expect(text).not.toContain('特殊加工')
  })

  it('整卷行：用料数量带卷数 × 卷长（不编米数）', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          items: [
            fabricItem({
              quantity: 140,
              unitPrice: 10,
              amount: 1400,
              subtotal: 1400,
              rollCount: 2,
              rollLengthM: 70,
              processingInfo: {
                saleForm: '布料',
                sellingMethod: 'full_roll',
                colorName: '半糖蛋奶',
                doorWidth: '2.8米',
              },
            }),
          ],
        })}
      />
    )
    expect(docText()).toContain('整卷')
    expect(docText()).toContain('140米（整卷 2 卷 × 70 米）')
  })

  it('混合单（含成品帘行）仍按成品帘版式：不把两种行硬塞进同一套列头', () => {
    render(<QuotationDoc order={buildOrder({ items: [buildItem(), fabricItem()] })} />)
    const firstSet = doc().querySelector('.quotation-set thead tr')
    const head = Array.from(firstSet?.querySelectorAll('th') ?? []).map((th) =>
      th.textContent?.trim()
    )
    expect(head).toEqual(['帘种', '宽*高', '工艺加工', '门幅货号', '用料项目', '用料数量', '单价', '小计'])
  })
})
