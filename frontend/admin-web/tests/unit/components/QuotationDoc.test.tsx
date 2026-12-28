// case_ids: UI-053, OR-072
// @vitest-environment jsdom

import { describe, it, expect, vi } from 'vitest'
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
vi.mock('@/lib/print-fields-context', async () => {
  const { allFieldIds } = await import('@/lib/print-fields')
  return {
    usePrintFields: (doc: 'quotation' | 'sales' | 'processing') => new Set(allFieldIds(doc)),
  }
})

import QuotationDoc from '@/components/orders/QuotationDoc'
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
import { processingPaperColumn } from '@/lib/processing-item-text'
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
const feeText = (): string => {
  const span = doc()?.querySelector('[data-testid="quotation-set-processing-fee-0"]')
  if (!span) throw new Error('纸面上没有「加工费」数据 —— 单据没渲染或行被吞掉了')
  return span.textContent?.trim() ?? ''
}

describe('QuotationDoc — 报价单纸面内容（issue #4965）', () => {
  // 类级固化（issue #6595）：本单据的每一张表逐行自洽（Σ(colSpan) = 表头列数）。
  it('表格列数不变量：逐行 Σ(colSpan) 与表头列数一致（issue #6595）', () => {
    render(<QuotationDoc order={buildOrder()} />)
    expect(dataTables(doc()).every((table) => collectTableIntegrity([table]).length === 1)).toBe(true) // 单据：报价单 QuotationDoc
  })

  describe('① 表头', () => {
    it('印标题「报价单」与单号', () => {
      render(<QuotationDoc order={buildOrder()} />)
      expect(docText()).toContain('报价单')
      expect(docText()).toContain('CSO260918-03182')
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

    it('货运：物流方式 + 物流公司（issue #4874 字段）—— **枚举转中文**（issue #6869 用户逐字「不要用英文」）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const text = docText()
      expect(text).toContain('快递 · 顺丰速运')
      // 修前形态 = 原样拼后端枚举 ⇒ 纸面印 `express · 顺丰速运`；下面这条就是那条红证
      expect(text).not.toContain('express')
    })

    it('货运：未登记取值**原样回显**，不套「未知 ⇒ 快递」兜底（报价单是客户凭证，不编值）', () => {
      render(
        <QuotationDoc order={buildOrder({ logisticsType: '客户自送', logisticsCompany: '张三' })} />
      )
      expect(docText()).toContain('客户自送 · 张三')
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

    it('10 列表头齐全且列序 = 帘种/货号/颜色/门幅/尺寸/加工项/褶法/用料(米)/单价(元/米)/小计（issue #9981 / #10024 / #10166）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const expected = [
        '帘种',
        '货号',
        '颜色',
        '门幅',
        '尺寸',
        '加工项',
        '褶法',
        '用料(米)',
        '单价(元/米)',
        '小计',
      ]
      for (const col of expected) {
        expect(screen.getAllByText(col).length).toBeGreaterThanOrEqual(1)
      }
      // 列序逐格钉住（#9981：帘种置首列、加工项独立成列放在尺寸后）
      const head = doc()!.querySelector('.quotation-set thead tr') as HTMLElement
      expect(Array.from(head.querySelectorAll('th')).map((th) => th.textContent?.trim())).toEqual(expected)
      // 表头列数 = 10（品名 / 组件退出后各补一列「帘种」，加工项由子行改为一列，issue #10166 补褶法）
      expect(head.querySelectorAll('th')).toHaveLength(10)
      // 退场的列（按时间顺序）：部位（#4521 后对普通订单恒空）→ 品名（#7527，与加工费行重复）
      // → 组件（#7625，用户 2026-10-24「不要组件这一列」，改由「帘种」承载「这块布是布帘还是纱帘」）
      expect(screen.queryByText('品名')).toBeNull()
      expect(screen.queryByText('部位')).toBeNull()
      expect(screen.queryByText('部位信息')).toBeNull()
      expect(screen.queryByText('部位备注')).toBeNull()
      expect(screen.queryByText('组件')).toBeNull()
    })

    it('面料行逐格：帘种 / 货号 / 颜色 / 门幅 / 尺寸 / 加工项 / 用料(米) / 单价 / 小计（issue #9981 / #10024）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const text = docText()
      // 🔴 issue #7527：品名（`productName`）**不上纸** —— 把「品名」列加回来这条当场红
      expect(text).not.toContain('布艺遮光帘A')
      // 逐格顺序：帘种在首列、加工项（本夹具无加工项 ⇒ 空）在尺寸后、金额列仍在末尾
      const row = doc()!.querySelector('.quotation-set tbody tr') as HTMLElement
      expect(Array.from(row.querySelectorAll('td')).map((td) => td.textContent?.trim())).toEqual([
        '布帘',
        '0012',
        '米白',
        '2.8米',
        '3.2×2.6米',
        '',
        '',
        '12.5',
        '100.00',
        '1,250.00',
      ])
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
        .filter((tr) => tr.querySelectorAll('td').length > 1)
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

    it('旧「工艺」行/工艺规格文案仍不上纸；水洗唛同源的加工方式自 issue #10183 上纸', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const text = docText()
      // ⚠️ 只列**工艺专属词**：`36` / `18` 这类纯数字会撞单号（`CSO260918-03182` 含 `18`）⇒ 假红
      for (const absent of ['定高买宽', 'pleat', '加工类型', '打开方式', '是否定型', '算料', '部位：布帘']) {
        expect(text).not.toContain(absent)
      }
      // issue #10183：水洗唛的「加工方式」= 工艺 · 组合项 · 打开方式 · 定型（复用 washLabelCraftMode）
      expect(text).toContain('加工方式：韩褶 · 双开 · 定型')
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
      expect(doc()!.querySelectorAll('.quotation-set tbody tr')).toHaveLength(1)
    })

    it('加工费行：processingFee > 0 才出，帘种同行 = 布帘 / 小计 = processingFee', () => {
      render(
        <QuotationDoc
          order={buildOrder({ items: [buildItem({ processingFee: 250, subtotal: 1250 })] })}
        />
      )
      const text = docText()
      expect(text).toContain('加工费')
      expect(text).toContain('250.00')
    })

    // 🔴 issue #7716（用户 2026-10-25 截图）：报价单加工费行「数量 7.3 / 单价 51.10 / 小计 51.10」
    // —— 单价格印的是**总额**。真单价 = 组合价 7.00 元/米（7.3 × 7.00 = 51.10），
    // 真值源 = 服务端落库快照 `processingFeeDetail.unit_price` / `.meters`
    // （屏幕面 `OrderItemList` 的算式 `feeFormula(detail)` 读的就是同一份，纸面不许另算）。
    it('🔴 加工费行单价 = 组合价 元/米（7.00），不是总额（issue #7716）', () => {
      render(<QuotationDoc order={buildOrder({ items: [buildFeeItem()] })} />)
      // 修前这一行 = ['加工费', '', '7.3', '51.10', '51.10']（单价拿总额充数）⇒ 当场红
      expect(feeText()).toBe('加工费 7.3 米 × 7.00 = 51.10')
      // 附加信息合并为一条紧凑子行（issue #10475）：单格 colSpan = 当前可见列数
      const detail = doc()!.querySelector('[data-testid="quotation-set-detail-0"]')
      expect(detail?.querySelectorAll('td')).toHaveLength(1)
      expect(detail?.querySelector('td')?.getAttribute('colspan')).toBe(
        String(doc()!.querySelectorAll('.quotation-set thead th').length)
      )
      // 面料行不受影响（同一条据把「改错面料行」也挡住）
      expect(docText()).toContain('30.80')
    })

    it('加工费行数量 = 加工费米数（detail.meters），不是面料米数（两者可不同）', () => {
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
      // 单价 × 数量 = 小计 自洽：8.2 × 7.00 = 57.40
      expect(feeText()).toBe('加工费 8.2 米 × 7.00 = 57.40')
    })

    it('加工费行缺 detail（存量单）⇒ 单价印缺值占位「—」、数量回落面料米数、小计照印（不编价）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [buildItem({ quantity: 12.5, processingFee: 250, subtotal: 1250 })],
          })}
        />
      )
      expect(feeText()).toBe(`加工费 12.5 米 × ${PAPER_MISSING} = 250.00`)
    })

    it('加工费行有按套选项时：单价仍是组合价、小计仍是整笔加工费（不编「平均单价」）', () => {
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
      // 51.10（组合那半）+ 12.00（按套选项）= 63.10；单价不摊成 8.64（纸面从没有过这个价）
      expect(feeText()).toBe('加工费 7.3 米 × 7.00 = 63.10')
    })

    // 🔴 issue #7724（同一张用户截图）：纸面同时印着「本套金额 327.04」与「本单应收 275.94」——
    // 「新增订单」页把加工费并进了 `order_items.subtotal`，而纸面又在它上面 + 加工费 ⇒ 双算。
    // 修法：面料行小计 / 本套金额都取服务端 `amount`（= 单价 × 数量）作为面料金额。
    it('🔴 面料行小计 = amount（单价×数量）：「subtotal 已含加工费」的单不双算（issue #7724）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [buildFeeItem({ subtotal: 275.94 })], // amount 仍是 224.84
          })}
        />
      )
      const rows = Array.from(doc()!.querySelectorAll('.quotation-set tbody tr'))
      const fabricCells = Array.from(rows[0].querySelectorAll('td')).map((td) => td.textContent?.trim() ?? '')
      // 面料行：数量 7.3 / 单价 30.80 / 小计 224.84（修前印 subtotal = 275.94，加工费印了两遍）
      expect(fabricCells.slice(-3)).toEqual(['7.3', '30.80', '224.84'])
      // 本套金额 = 224.84 + 51.10 = 275.94（修前 327.04），与「本单应收」同源
      expect(docText()).toContain('本套金额 275.94')
      expect(docText()).not.toContain('327.04')
      // 加工费行仍是「单价 7.00 / 小计 51.10」（#7716 的口径不回退）
      expect(feeText()).toBe('加工费 7.3 米 × 7.00 = 51.10')
    })

    it('#9985 / #10006 自定义加工费并入主表逐行子行（不再单起 4 列表），主加工费行扣掉它（不双算）', () => {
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
      // 主「加工费」行只组合那半：51.10 + 自定义 100.00 = 151.10（行加工费，不双算）
      expect(feeText()).toBe('加工费 7.3 米 × 7.00 = 51.10')
      const manual = doc()!.querySelector('[data-testid="quotation-set-manual-fee-0-0"]')
      expect(manual?.textContent).toBe('自定义加工费：安装费 · 2 套 × ¥50.00/套 = ¥100.00')
      expect(docText()).not.toContain('1,251.10')
      // 报价单每套只有一张 9 列表；自定义加工费不再有独立 4 列表 / 独立标题（issue #10006）
      expect(doc()!.querySelectorAll('.quotation-set table')).toHaveLength(1)
      expect(doc()!.querySelector('[data-testid="quotation-set-manual-fees-0"]')).toBeNull()
      // 并入主表的子行同样遵守逐行 Σ(colSpan) = 表头列数（issue #6595 不变量）
      expect(dataTables(doc()).every((table) => collectTableIntegrity([table]).length === 1)).toBe(true)
    })

    it('processingFee = 0 / 缺省 ⇒ 不出现加工费行', () => {
      render(<QuotationDoc order={buildOrder({ items: [buildItem({ processingFee: 0 })] })} />)
      expect(docText()).not.toContain('加工费')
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
  describe('⑬ 水洗唛信息上单据：尺寸 / 褶法（issue #10166）', () => {
    it('🔴 尺寸 = 宽高（同水洗唛 `3.2×2.6米`）；褶法 = 订单侧 processingInfo 的公式 + 折数', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildItem({
                processingInfo: {
                  curtainType: '布帘',
                  colorName: '米白',
                  doorWidth: '2.8米',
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
      expect(cells[4]).toBe('3.2×2.6米')
      expect(cells[6]).toBe('韩褶公式 52折')
      const sizeCell = row.querySelectorAll('td')[4] as HTMLElement
      expect(sizeCell.className).toContain('whitespace-nowrap')
      const sizeHead = Array.from(doc()!.querySelectorAll('.quotation-set thead th')).find(
        (th) => th.textContent?.trim() === '尺寸'
      )
      const pct = Number((sizeHead?.className ?? '').match(/w-\[(\d+)%\]/)?.[1] ?? NaN)
      expect(pct).toBeGreaterThanOrEqual(12)
    })

    it('🔴 缺宽高 / 缺褶法 ⇒ 该格为空（报价单「缺值不印」口径不退回 0/undefined）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [buildItem({ width: undefined, height: undefined, processingInfo: { colorName: '米白', doorWidth: '2.8米' } })],
          })}
        />
      )
      const row = doc()!.querySelector('.quotation-set tbody tr') as HTMLElement
      const cells = Array.from(row.querySelectorAll('td')).map((td) => td.textContent?.trim())
      expect(cells[4]).toBe('')
      expect(cells[6]).toBe('')
      expect(docText()).not.toContain('undefined')
    })
  })

  describe('⑭ 水洗唛信息上单据：加工方式 / 行级备注 / 布料批次 / 加工单号（issue #10183）', () => {
    it('🔴 加工方式 / 行级备注 / 布料批次上纸；加工单号上抬头', () => {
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
      expect(docText()).toContain('加工单号 JG-20261219-0001')
      const wash = screen.getByTestId('quotation-set-wash-0')
      expect(wash.textContent).toContain('加工方式：韩褶 · 超高 · 双开 · 定型')
      expect(wash.textContent).toContain('备注：公式--48个折')
      expect(wash.textContent).toContain('布料批次：PC-20261219-0001')
      // 特殊选项仍只在加工项列（不重复）
      expect(screen.getByTestId('quotation-set-wash-0').textContent).not.toContain('特殊选项')
    })

    it('缺值不印：无加工方式 / 行级备注 / 布料批次 ⇒ 不产生水洗唛补充行', () => {
      render(
        <QuotationDoc
          order={buildOrder({ items: [buildItem({ processingInfo: { colorName: '米白' } })] })}
        />
      )
      expect(doc().querySelector('[data-testid="quotation-set-wash-0"]')).toBeNull()
    })
  })

  describe('⑫ 加工项独立成列：尺寸之后一列（issue #9981）', () => {
    /** 第 `index` 套面料行的加工项格（第 6 格，index 5；没有 ⇒ `null`） */
    const setProcessing = (index: number): Element | null =>
      doc()
        .querySelectorAll('.quotation-set')
        [index]?.querySelector('tbody tr')
        ?.querySelectorAll('td')[5] ?? null

    it('每套一列：只留加工项名称（不带数量）+ 特殊选项同格另起一行，整格加粗', () => {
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
      // 内容逐字（用户 2026-12-16 补充）：只留加工项名称 + 特殊选项同格另起一行；「各 6.3」这类数量文案移除
      expect(cell?.textContent?.trim()).toBe('定型、韩褶\n特殊选项：拼2次-布')
      expect(cell?.textContent).not.toContain('12.5')
      expect(cell?.textContent).not.toContain('各')
      expect(cell?.textContent).not.toContain('加工项：')
      // 整格加粗（用户逐字「加工项里面的内容都加黑加粗」）
      expect(cell?.className).toContain('font-bold')
      // 换行必须由 whitespace-pre-line 保留（少了它 HTML 会把两行折回一行，issue #10004）
      expect(cell?.className).toContain('whitespace-pre-line')
      // 文案**只**来自共享构建器（组件里另拼一份 ⇒ 与上面那条会在同一次改动里分叉）
      expect(cell?.textContent?.trim()).toBe(processingPaperColumn(info))
      // 位置：表头第 6 列 = 加工项（尺寸之后），面料行同 index；子行形态已退场
      const head = doc()!.querySelector('.quotation-set thead tr') as HTMLElement
      expect(Array.from(head.querySelectorAll('th')).map((th) => th.textContent?.trim())[5]).toBe('加工项')
      expect(Array.from(head.querySelectorAll('th')).map((th) => th.textContent?.trim())[4]).toBe('尺寸')
      expect(doc().querySelectorAll('[data-testid^="quotation-set-processing-"]')).toHaveLength(0)
      // 行/列自洽交给类级不变量：9 列表逐行 Σ(colSpan) = 9（issue #6595）
      expect(dataTables(doc()).every((table) => collectTableIntegrity([table]).length === 1)).toBe(true) // 单据：报价单 QuotationDoc
    })

    it('加工项列不扰动加工费行（#7716 的口径不回退）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              buildFeeItem({
                processingInfo: {
                  ...buildFeeItem().processingInfo,
                  processingItems: [{ name: '定型', quantity: 7.3 }],
                },
              }),
            ],
          })}
        />
      )
      const rows = Array.from(doc()!.querySelectorAll('.quotation-set tbody tr'))
      // 面料行 + 合并后的附加信息行（issue #10475：加工费/水洗唛同在一条紧凑子行）
      expect(rows).toHaveLength(2)
      expect(rows[0].querySelectorAll('td')[1]?.textContent?.trim()).toBe('0012')
      expect(doc()!.querySelector('[data-testid="quotation-set-detail-0"]')?.textContent).toContain(
        '加工费 7.3 米 × 7.00 = 51.10'
      )
      // 加工项落在面料行第 6 格（只留名称，不带 7.3）；既有「加工费」行的单价 / 数量 / 小计**逐字不变**
      expect(setProcessing(0)?.textContent?.trim()).toBe('定型')
      expect(feeText()).toBe('加工费 7.3 米 × 7.00 = 51.10')
      expect(docText()).toContain('本套金额 275.94')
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
      expect(setProcessing(0)?.textContent?.trim()).toBe('定型')
      expect(setProcessing(1)?.textContent?.trim()).toBe('打孔')
      // 反向：串套（把别人的活印到这一套纸上）当场红
      expect(setProcessing(0)?.textContent).not.toContain('打孔')
      expect(setProcessing(1)?.textContent).not.toContain('定型')
      expect(doc().querySelectorAll('[data-testid^="quotation-set-processing-"]')).toHaveLength(0)
    })

    it('布料行 / 无加工项的套 ⇒ 加工项格为空（不印占位、不出子行）', () => {
      render(
        <QuotationDoc
          order={buildOrder({
            items: [
              // 布料行：`processingInfo` 只有颜色 + saleForm，没有加工项数组
              buildItem({ id: 'fabric', processingInfo: { colorName: '米白', saleForm: '布料' } }),
              // 存量单：整行没有 `processingInfo` 键
              buildItem({ id: 'legacy', skuCode: '0014', processingInfo: undefined }),
              // 有加工项的成品帘套（对照：加工项只出现在它那一套的加工项列）
              buildItem({
                id: 'curtain',
                skuCode: '0015',
                processingInfo: { curtainType: '布帘', processingItems: [{ name: '定型', quantity: 6 }] },
              }),
            ],
          })}
        />
      )
      expect(setProcessing(0)?.textContent?.trim() ?? '').toBe('')
      expect(setProcessing(1)?.textContent?.trim() ?? '').toBe('')
      expect(setProcessing(2)?.textContent?.trim()).toBe('定型')
      // 每套只有面料行（1 行；加工项列不再起子行）
      const blocks = Array.from(doc()!.querySelectorAll('.quotation-set'))
      expect(blocks[0].querySelectorAll('tbody tr')).toHaveLength(1)
      expect(blocks[1].querySelectorAll('tbody tr')).toHaveLength(1)
      expect(docText()).not.toContain(`加工项：${PAPER_MISSING}`)
    })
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
    // 修前形态 = 价格/小计两栏印 `0.00` ⇒ 下面这条红；修后 = 显式占位 `—`
    expect(cells).not.toContain('0.00')
    expect(cells.filter((c) => c === '—')).toHaveLength(2)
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
    expect(paperNumericColumn(doc(), { column: 9 })).toEqual(['—'])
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
    // 判据面 = 10 列表的**小计列**（index 9，唯一由「金额是否算得出」决定的那一格）
    // —— 不做整页子串判：汇总里的 `100.00` 是**真值**，整页判会把真值判红
    // （issue #6720 明令的反向对照失败形态）。
    // 单据：报价单 QuotationDoc
    assertNoPaperZeroFill(paperNumericColumn(doc(), { column: 9 }), {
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

    it('上期余额 / 预存抵扣 / 账户余额 / 交付日期 / 制单人 一律不印（我们没有客户账本 —— 用户裁定 ①）', () => {
      render(<QuotationDoc order={buildOrder()} />)
      const text = docText()
      for (const absent of ['上期余额', '预存抵扣', '账户余额', '交付日期', '制单人']) {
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
        '收到货后先验货，若有质量问题务必在七天内联系客服，如已开剪不予退换！'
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
  it('表头印安装小区，每套印安装位置（与收货地址分开）', () => {
    render(
      <QuotationDoc
        order={buildOrder({
          installCommunity: ' 运河上城 ',
          items: [buildItem({ installRoom: ' 书房 ' })],
        })}
      />
    )
    expect(screen.getByTestId('quotation-install-community').textContent).toBe('运河上城')
    expect(screen.getByTestId('quotation-set-install-room-0').textContent).toContain(
      '安装位置：书房'
    )
    expect(docText()).toContain('安装小区')
  })

  it('缺值不印空行 / 不出现空标签', () => {
    render(<QuotationDoc order={buildOrder()} />)
    expect(screen.queryByTestId('quotation-install-community')).toBeNull()
    expect(screen.queryByTestId('quotation-set-install-room-0')).toBeNull()
    expect(docText()).not.toContain('安装小区')
    expect(docText()).not.toContain('安装位置')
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
    const communityRow = screen.getByTestId('quotation-install-community').closest('tr')
    expect(communityRow?.textContent).toContain('货运')
    expect(communityRow?.textContent).toContain('快递 · 顺丰速运')
    // 备注不再单独占一个带边框的块，而是收进表头表的最后一行
    expect(screen.getByTestId('quotation-remark').closest('table')).toBe(doc()!.querySelector('table'))
    expect(screen.getByTestId('quotation-summary').querySelectorAll('tbody tr')).toHaveLength(1)
  })
})
