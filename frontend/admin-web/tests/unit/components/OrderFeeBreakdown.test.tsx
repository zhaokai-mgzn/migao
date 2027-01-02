// case_ids: UI-076, UI-151, OR-087, UI-251
// @vitest-environment jsdom
/**
 * 订单详情页「费用构成」组件（issue #5843）—— 组件级判据（页面级判据见
 * `frontend/admin-web/tests/unit/pages/order-detail.test.tsx`，构成判定见
 * `frontend/admin-web/tests/unit/lib/order-fee-display.test.ts`）。
 *
 * 本文件钉的是**渲染面**的硬口径（用户 2026-10-01 报障后的展示裁定）：
 * ① 等式在页面上看得见（商品合计 + 加工费 = 订单金额，逐值闭合）；
 * ② 未定价不渲染 `¥0.00` —— 那格写「未定价 · 组合名」；
 * ③ 布料单不出现加工费空行 / `¥0.00` 行（**费用明细面板仍在**：商品合计 / 订单金额 / 实收款）；
 * ④ 人工改价显式标出、差额非 0 有「其它构成」解释行。
 *
 * 2026-11-11 用户口径（issue #8896）：卡头「订单实收款」、费用构成、底部金额汇总三处重复
 * ⇒ 合并成**一张「费用明细」**：商品合计 → 加工费 → 其它构成 → 订单金额 → 优惠/已退款 → 实收款；
 * 优惠 / 已退款为 0 时不占行。
 */
import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import OrderFeeBreakdown from '@/components/orders/OrderFeeBreakdown'
import type { OrderItem } from '@/types'

/** 用户报障那一单的行形状：单价 ¥23.80 × 10.3 米 = 245.14；10.3 米 × ¥12.00/米 = 123.60 */
const makeItem = (overrides: Partial<OrderItem> = {}): OrderItem => ({
  id: 'item-1',
  productName: '全遮光雪尼尔',
  quantity: 10.3,
  unitPrice: 23.8,
  amount: 245.14,
  subtotal: 245.14,
  processingFee: 123.6,
  processingInfo: {
    processingFeeDetail: {
      composition: '韩褶 + 定型',
      unit_price: 12,
      meters: 10.3,
      fee_source: 'matched',
      amount: 123.6,
    },
  },
  ...overrides,
})

describe('OrderFeeBreakdown（订单详情页费用构成，issue #5843）', () => {
  it('三行读数 + 一行等式：¥245.14（商品合计） + ¥123.60（加工费） = ¥368.74（订单金额）', () => {
    render(<OrderFeeBreakdown items={[makeItem()]} goodsTotal={245.14} orderTotal={368.74} />)

    expect(screen.getByTestId('fee-breakdown-goods')).toHaveTextContent('¥245.14')
    expect(screen.getByTestId('fee-breakdown-processing')).toHaveTextContent('¥123.60')
    expect(screen.getByTestId('fee-breakdown-order-total')).toHaveTextContent('¥368.74')
    expect(screen.getByTestId('fee-breakdown-equation')).toHaveTextContent(
      '¥245.14（商品合计） + ¥123.60（加工费） = ¥368.74（订单金额）'
    )
  })

  it('多行：逐行给出算式（米数 × 单价/米 = 金额），加工费合计 = Σ 各行落库值', () => {
    render(
      <OrderFeeBreakdown
        items={[
          makeItem(),
          makeItem({
            id: 'item-2',
            productName: '遮光纱',
            processingFee: 76.4,
            processingInfo: {
              processingFeeDetail: {
                composition: '韩褶',
                unit_price: 8,
                meters: 9.55,
                fee_source: 'matched',
                amount: 76.4,
              },
            },
          }),
        ]}
        goodsTotal={600}
        orderTotal={800}
      />
    )

    const lines = screen.getAllByTestId('fee-breakdown-line')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toHaveTextContent('10.3 米 × ¥12.00/米 = ¥123.60')
    expect(lines[1]).toHaveTextContent('9.55 米 × ¥8.00/米 = ¥76.40')
    // 合计 = 123.60 + 76.40（原样相加的两个落库值，不按单价重算）
    expect(screen.getByTestId('fee-breakdown-processing')).toHaveTextContent('¥200.00')
    expect(screen.getByTestId('fee-breakdown-equation')).toHaveTextContent(
      '¥600.00（商品合计） + ¥200.00（加工费） = ¥800.00（订单金额）'
    )
  })

  it('布料单（无加工费 / 无未定价 / 无差额）：费用明细仍在，但无加工费行、无 ¥0.00 行', () => {
    const { container } = render(
      <OrderFeeBreakdown
        items={[makeItem({ processingFee: 0, processingInfo: undefined })]}
        goodsTotal={245.14}
        orderTotal={245.14}
        actualAmount={245.14}
      />
    )

    // issue #8896：费用明细是商品信息的**唯一**金额面 ⇒ 布料单也要能一眼看到商品合计 / 订单金额 / 实收款
    expect(screen.getByTestId('order-fee-breakdown')).toBeInTheDocument()
    expect(screen.getByText('费用明细')).toBeInTheDocument()
    expect(screen.getByTestId('fee-breakdown-goods')).toHaveTextContent('¥245.14')
    expect(screen.getByTestId('fee-breakdown-order-total')).toHaveTextContent('¥245.14')
    expect(screen.getByTestId('fee-breakdown-actual')).toHaveTextContent('¥245.14')
    // 没有加工是正常：不出现加工费行、不出现 ¥0.00、也不出现「0 = 0」的对账等式噪音
    expect(screen.queryByTestId('fee-breakdown-processing')).toBeNull()
    expect(screen.queryByTestId('fee-breakdown-equation')).toBeNull()
    expect(container.textContent).not.toContain('¥0.00')
  })

  it('一张费用明细：优惠 / 已退款列在订单金额之后，实收款最后一行；0 值不占行', () => {
    const { rerender } = render(
      <OrderFeeBreakdown
        items={[makeItem()]}
        goodsTotal={245.14}
        orderTotal={368.74}
        discountAmount={20}
        refundAmount={0}
        actualAmount={348.74}
      />
    )

    expect(screen.getByText('费用明细')).toBeInTheDocument()
    expect(screen.getByTestId('fee-breakdown-discount')).toHaveTextContent('-¥20.00')
    expect(screen.queryByTestId('fee-breakdown-refund')).toBeNull()
    expect(screen.getByTestId('fee-breakdown-actual')).toHaveTextContent('¥348.74')

    rerender(
      <OrderFeeBreakdown
        items={[makeItem()]}
        goodsTotal={245.14}
        orderTotal={368.74}
        discountAmount={0}
        refundAmount={50}
        refundAt="2026-06-21T10:00:00Z"
        actualAmount={318.74}
      />
    )
    expect(screen.queryByTestId('fee-breakdown-discount')).toBeNull()
    expect(screen.getByTestId('fee-breakdown-refund')).toHaveTextContent('¥50.00')
    expect(screen.getByTestId('fee-breakdown-refund')).toHaveTextContent('2026-06-21')
    expect(screen.getByTestId('fee-breakdown-actual')).toHaveTextContent('¥318.74')
  })

  it('未定价：那格写「未定价 · 组合名」，整块里不出现 ¥0.00', () => {
    const { container } = render(
      <OrderFeeBreakdown
        items={[
          makeItem({
            processingFee: 0,
            processingInfo: {
              processingFeeDetail: {
                composition: '韩褶 + 定型',
                items: ['韩褶', '定型'],
                fee_source: 'unpriced',
                amount: 0,
              },
            },
          }),
        ]}
        goodsTotal={245.14}
        orderTotal={245.14}
      />
    )

    expect(screen.getByTestId('fee-breakdown-line')).toHaveTextContent('未定价 · 韩褶 + 定型')
    expect(screen.getByTestId('fee-breakdown-unpriced')).toHaveTextContent(
      '有 1 行加工费未定价（韩褶 + 定型）'
    )
    // 未定价那半按 0 计 ⇒ 不渲染「加工费 ¥0.00」（那与「本来就不收」长得一样 = 静默改钱的外观）
    expect(screen.queryByTestId('fee-breakdown-processing')).toBeNull()
    expect(container.textContent).not.toContain('¥0.00')
    // 但整块必须还在（否则商家看不到「这一行没定价」）
    expect(screen.getByTestId('fee-breakdown-equation')).toHaveTextContent(
      '¥245.14（商品合计） = ¥245.14（订单金额），其中 1 行未定价（见下）'
    )
  })

  it('人工改价显式标出；差额非 0 ⇒ 「其它构成」解释行把差额报出来', () => {
    render(
      <OrderFeeBreakdown
        items={[
          makeItem({
            processingInfo: {
              processingFeeDetail: {
                unit_price: 9.99,
                meters: 10.3,
                fee_source: 'manual',
                amount: 123.6,
              },
            },
          }),
        ]}
        goodsTotal={245.14}
        orderTotal={373.74}
      />
    )

    // 落库值 123.60（不是 9.99 × 10.3 = 102.90）
    expect(screen.getByTestId('fee-breakdown-processing')).toHaveTextContent('¥123.60')
    expect(within(screen.getByTestId('order-fee-breakdown')).getByText('人工改价')).toHaveTextContent(
      '人工改价'
    )
    expect(screen.getByTestId('fee-breakdown-other')).toHaveTextContent('¥5.00')
    expect(screen.getByTestId('fee-breakdown-equation')).toHaveTextContent(
      '¥245.14（商品合计） + ¥123.60（加工费） + ¥5.00（其它构成） = ¥373.74（订单金额）'
    )
  })

  it('订单金额未取到（null）：不编差额、不渲染「其它构成」', () => {
    render(<OrderFeeBreakdown items={[makeItem()]} goodsTotal={245.14} orderTotal={null} />)

    expect(screen.queryByTestId('fee-breakdown-other')).toBeNull()
    expect(screen.getByTestId('fee-breakdown-order-total')).toHaveTextContent('—')
    expect(screen.getByTestId('fee-breakdown-equation')).toHaveTextContent('订单金额未取到')
  })

  it('本单手工加工费组合行：逐字显示名称 + 算式/金额，组合那半扣掉手工行（不双算）', () => {
    render(
      <OrderFeeBreakdown
        items={[
          makeItem({
            // 组合 10 × 13.3 = 133.00 + 手工 5 × 13.3 = 66.50 ⇒ 行加工费 199.50
            processingFee: 199.5,
            processingInfo: {
              processingFeeDetail: {
                composition: '韩褶 + 定型',
                unit_price: 10,
                meters: 13.3,
                fee_source: 'matched',
                amount: 199.5,
                manual_fee_rows: [
                  { name: '窗帘头', unit_price: 5, meters: 13.3, amount: 66.5 },
                ],
                manual_fee_total: 66.5,
              },
            },
          }),
        ]}
        goodsTotal={245.14}
        orderTotal={444.64}
      />
    )

    // 加工费合计 = 落库行金额（含手工行）逐字
    expect(screen.getByTestId('fee-breakdown-processing').textContent).toBe('¥199.50')
    // 手工行单列：名称 + `米数 × 单价/米 = 金额`
    expect(screen.getByTestId('fee-breakdown-manual-row').textContent).toBe(
      '窗帘头13.3 米 × ¥5.00/米 = ¥66.50'
    )
    // 主行算式把手工那一笔显式写出（13.3×10=133 + 66.50 = 199.50）
    expect(screen.getByTestId('fee-breakdown-line').textContent).toBe(
      '全遮光雪尼尔13.3 米 × ¥10.00/米 + 手工加工费 ¥66.50 = ¥199.50'
    )
  })

  it('#9985 非按米计费的自定义加工费：显示单位 / 数量，金额按服务端（不乘米数）', () => {
    render(
      <OrderFeeBreakdown
        items={[
          makeItem({
            // 组合 10 × 13.3 = 133.00 + 手工 50 × 2 套 = 100.00 ⇒ 行加工费 233.00
            processingFee: 233,
            processingInfo: {
              processingFeeDetail: {
                composition: '韩褶 + 定型',
                unit_price: 10,
                meters: 13.3,
                fee_source: 'matched',
                amount: 233,
                manual_fee_rows: [
                  { name: '安装费', unit_price: 50, unit: '套', quantity: 2, amount: 100 },
                ],
                manual_fee_total: 100,
              },
            },
          }),
        ]}
        goodsTotal={245.14}
        orderTotal={478.14}
      />
    )

    expect(screen.getByTestId('fee-breakdown-manual-row').textContent).toBe(
      '安装费2 套 × ¥50.00/套 = ¥100.00'
    )
    expect(screen.getByTestId('fee-breakdown-processing').textContent).toBe('¥233.00')
  })

  it('额外用料按套拆「其中」行，标已含在主布行且不参与合计（issue #10507）', () => {
    const base = makeItem()
    render(
      <OrderFeeBreakdown
        items={[
          makeItem({
            processingInfo: {
              ...(base.processingInfo as Record<string, unknown>),
              joinBand: { extraMeters: 0.75 },
              tieback: { style: '新式绑带', extraMeters: 0.4, materialMode: '加料' },
            },
          }),
        ]}
        goodsTotal={245.14}
        orderTotal={368.74}
      />
    )

    const rows = screen.getAllByTestId('fee-breakdown-extra-material')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('其中：接高布带料')
    expect(rows[0]).toHaveTextContent('已含在主布行')
    expect(rows[1]).toHaveTextContent('其中：新式绑带料（加 0.4 米）')
    expect(rows[1]).toHaveTextContent('0.4 米 × ¥23.80/米 = ¥9.52')
    // 订单等式仍只由商品合计 + 加工费构成，额外用料行不参与加总。
    expect(screen.getByTestId('fee-breakdown-equation')).toHaveTextContent(
      '¥245.14（商品合计） + ¥123.60（加工费） = ¥368.74（订单金额）'
    )
  })
})

// ===== 390 窄屏可读（issue #10563 F2）=====
describe('费用明细 390 窄屏：标签与金额上下堆叠，金额只在 sm+ 单行（issue #10563 F2）', () => {
  /** 一行 = 标签 + 金额；`<sm` 上下堆叠（标签不再被右侧 nowrap 金额挤成一字一行） */
  function expectStacked(row: HTMLElement, label: string) {
    expect(row.className, `${label} 行在窄屏应上下堆叠`).toContain('flex-col')
    expect(row.className, `${label} 行在 sm+ 恢复左右`).toContain('sm:flex-row')
  }
  function tokensOf(el: HTMLElement): string[] {
    return el.className.split(/\s+/).filter(Boolean)
  }

  it('FeeRow / FeeLine / 手工加工费行 / 额外用料行：全部 flex-col + sm:flex-row；金额列只在 sm+ nowrap', () => {
    const base = makeItem()
    render(
      <OrderFeeBreakdown
        items={[
          makeItem({
            processingFee: 199.5,
            processingInfo: {
              ...(base.processingInfo as Record<string, unknown>),
              processingFeeDetail: {
                composition: '韩褶 + 定型',
                unit_price: 10,
                meters: 13.3,
                fee_source: 'matched',
                amount: 199.5,
                manual_fee_rows: [
                  { name: '窗帘头', unit_price: 5, meters: 13.3, amount: 66.5 },
                ],
                manual_fee_total: 66.5,
              },
              joinBand: { extraMeters: 0.75 },
              tieback: { style: '新式绑带', extraMeters: 0.4, materialMode: '加料' },
            },
          }),
        ]}
        goodsTotal={245.14}
        orderTotal={444.64}
        discountAmount={20}
        refundAmount={50}
        refundAt="2026-06-21T10:00:00Z"
        actualAmount={374.64}
      />
    )

    // ① 普通费用行（FeeRow）：标签 ↔ 金额
    for (const testId of [
      'fee-breakdown-goods',
      'fee-breakdown-processing',
      'fee-breakdown-order-total',
      'fee-breakdown-discount',
      'fee-breakdown-refund',
      'fee-breakdown-actual',
    ]) {
      const value = screen.getByTestId(testId)
      const row = value.parentElement as HTMLElement
      expectStacked(row, testId)
      expect(row.children.length, `${testId} 只应有标签 + 金额两列`).toBe(2)
      const tokens = tokensOf(value)
      expect(tokens, `${testId} 金额在窄屏不应 nowrap 撑挤标签`).toContain('sm:whitespace-nowrap')
      expect(tokens, `${testId} 不得保留无条件 nowrap`).not.toContain('whitespace-nowrap')
      expect(tokens, `${testId} 金额窄屏左对齐、sm+ 右对齐`).toContain('sm:text-right')
    }

    // ② 逐行加工费（FeeLine）：行本身即标签 + 算式
    const line = screen.getByTestId('fee-breakdown-line')
    expectStacked(line, 'fee-breakdown-line')
    const lineValue = line.children[line.children.length - 1] as HTMLElement
    expect(tokensOf(lineValue)).toContain('sm:whitespace-nowrap')
    expect(tokensOf(lineValue)).not.toContain('whitespace-nowrap')

    // ③ 手工加工费行
    const manual = screen.getByTestId('fee-breakdown-manual-row')
    expectStacked(manual, 'fee-breakdown-manual-row')
    const manualValue = manual.children[manual.children.length - 1] as HTMLElement
    expect(tokensOf(manualValue)).toContain('sm:whitespace-nowrap')

    // ④ 「其中」额外用料行
    for (const extra of screen.getAllByTestId('fee-breakdown-extra-material')) {
      expectStacked(extra, 'fee-breakdown-extra-material')
      const extraValue = extra.children[extra.children.length - 1] as HTMLElement
      expect(tokensOf(extraValue)).toContain('sm:whitespace-nowrap')
    }
  })
})


// ===== 特殊选项 / 拼色加价逐行可见（issue #11035）=====
describe('费用明细逐行补齐特殊选项 / 拼色加价（issue #11035）', () => {
  const bandingOption = {
    name: '布绑带',
    unit_price: 10,
    sets: 1,
    amount: 10,
    priced: true,
    billing: 'per_set',
    unit: '套',
    quantity: 1,
    mixed_color_included: false,
  }

  it('报障单：加工费 66.70 = 组合 56.70 + 布绑带 10.00，逐行之和 === 加工费合计', () => {
    render(
      <OrderFeeBreakdown
        items={[
          makeItem({
            productName: '奶油风纯色遮光窗帘 桂月白露系列',
            processingFee: 66.7,
            processingInfo: {
              processingFeeDetail: {
                composition: '韩褶',
                unit_price: 9,
                meters: 6.3,
                fee_source: 'manual',
                amount: 56.7,
                special_options: [bandingOption],
                special_options_total: 10,
              },
            },
          }),
        ]}
        goodsTotal={214.06}
        orderTotal={280.76}
        actualAmount={280.76}
      />
    )

    expect(screen.getByTestId('fee-breakdown-processing')).toHaveTextContent('¥66.70')
    expect(screen.getByTestId('fee-breakdown-line')).toHaveTextContent(
      '6.3 米 × ¥9.00/米 = ¥56.70'
    )
    const optionRow = screen.getByTestId('fee-breakdown-special-option-row')
    expect(optionRow.textContent).toBe('布绑带¥10.00/套 × 1 套 = ¥10.00')
    expect(screen.getByTestId('fee-breakdown-equation')).toHaveTextContent(
      '¥214.06（商品合计） + ¥66.70（加工费） = ¥280.76（订单金额）'
    )
    // 390 窄屏：与手工行同款上下堆叠（金额只在 sm+ 单行）
    expect(optionRow.className).toContain('flex-col')
    expect(optionRow.className).toContain('sm:flex-row')
  })

  it('拼色加价单独成行（米数 × 单价/米 = 金额），与特殊选项行并列', () => {
    render(
      <OrderFeeBreakdown
        items={[
          makeItem({
            processingFee: 70,
            processingInfo: {
              processingFeeDetail: {
                unit_price: 9,
                meters: 6.3,
                fee_source: 'manual',
                amount: 56.7,
                special_options: [bandingOption],
                special_options_total: 10,
                mixed_color_surcharge: 3.3,
                mixed_color_surcharge_per_meter: 2.4,
                mixed_color_meters: 1.375,
              },
            },
          }),
        ]}
        goodsTotal={214.06}
        orderTotal={284.06}
      />
    )

    expect(screen.getByTestId('fee-breakdown-mixed-color-row').textContent).toBe(
      '拼色加价1.375 米 × ¥2.40/米 = ¥3.30'
    )
    expect(screen.getByTestId('fee-breakdown-processing')).toHaveTextContent('¥70.00')
  })

  it('未定价特殊选项：写「未定价（按 0 计）」，不写 ¥0.00', () => {
    const { container } = render(
      <OrderFeeBreakdown
        items={[
          makeItem({
            processingFee: 56.7,
            processingInfo: {
              processingFeeDetail: {
                unit_price: 9,
                meters: 6.3,
                fee_source: 'manual',
                amount: 56.7,
                special_options: [
                  { ...bandingOption, unit_price: null, priced: false, amount: 0 },
                ],
                special_options_total: 0,
              },
            },
          }),
        ]}
        goodsTotal={214.06}
        orderTotal={270.76}
      />
    )

    expect(screen.getByTestId('fee-breakdown-special-option-row').textContent).toBe(
      '布绑带未定价（按 0 计）'
    )
    expect(container.textContent).not.toContain('¥0.00')
  })
})
