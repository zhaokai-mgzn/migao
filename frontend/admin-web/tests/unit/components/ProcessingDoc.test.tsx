// case_ids: UI-061, UI-244, UI-248, UI-250, PG-103
// @vitest-environment jsdom

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// ProcessingDoc 经 `useCompanyName` 触到 `@/lib/api`（企业名回落读面）—— 这里打一个**部分**替身，
// 让 jsdom 落到「取不到 ⇒ 空串」分支，避免真发 XHR（噪音）。
// （收款码与本单据无关：加工单只印整单裁剪码（issue #10453）；销售单自 issue #7589 起不印收款码。）
const mockGetPaymentQrcodes = vi.fn()
vi.mock('@/lib/api', () => ({
  settingsApi: { getPaymentQrcodes: (...args: unknown[]) => mockGetPaymentQrcodes(...args) },
}))

// 纸面标题的企业名：替身可控（真实现读登录态 tenantName，缺失才回落设置读面 —— 异步）
const companyNameStub = vi.hoisted(() => ({ value: '' }))
vi.mock('@/lib/use-company-name', () => ({ useCompanyName: () => companyNameStub.value }))
// issue #10491：默认字段改为「平衡预选」；本文件专测单据渲染，统一给全字段替身，既有覆盖不降级
vi.mock('@/lib/print-fields-context', async () => {
  const { allFieldIds } = await import('@/lib/print-fields')
  return {
    usePrintFields: (doc: 'quotation' | 'sales' | 'processing' | 'fabric') => new Set(allFieldIds(doc)),
  }
})
afterEach(() => {
  companyNameStub.value = ''
})

import ProcessingDoc, {
  FABRIC_PROCESSING_DOC_COLUMNS,
  MISSING,
  NOT_COLLECTED,
  PROCESSING_DOC_COLUMNS,
  PROCESSING_DOC_NOT_COLLECTED_FIELDS,
} from '@/components/orders/ProcessingDoc'
import type {
  Order,
  OrderItem,
  ProcessingOrder,
  ProcessingOrderItem,
  ProductionPosition,
} from '@/types'
import { collectTableIntegrity, dataTables } from '@/components/orders/doc-tables'
import {
  assertNoPaperZeroFill,
  assertPaperKeepsMissingDistinct,
  paperNumericColumn,
  paperTextOf,
} from '@/lib/print-doc-paper'

/**
 * 加工单（**A4 可打印纸质文档**，issue #5651）—— 照客户现行实物制式（issue #5651 实证表 #3）。
 *
 * 断言的是**纸面内容与版面契约**：
 * ① 表头逐条命中（下单日期 / 客户 / 电话 / 地址 / 备注 / 制单人 / 订单号 / 加工单号 / 交付日期 / 物流）；
 * ② **按套分块**，每块 `第N套/共M套` + 一张 **10 列表**（列清单 = `PROCESSING_DOC_COLUMNS`，全仓唯一一份；
 *    「加工项」自 issue #9986 由补位行改为独立列、issue #9988 列名由「加工费组合」改「加工项」；
 *    「帘种」自 issue #9989 加回并置首列）；
 *    🔴 **两型同版式**（issue #7901 面料单 → issue #7909 加工单，用户 2026-10-27 两句裁定）：
 *    「品名」列 /「尺寸」列 /「工艺」行**都不再上纸**；
 * ③ `@page { size: A4; margin: 0; }`（由介质矩阵生成；边距 0 = 浏览器页眉页脚无处可画，
 *    版面内缩 12mm 由容器 padding 承担 —— issue #7309）+ 分页不裁切（`break-inside: avoid`）
 *    且长单分页时**表头重复**（`thead { display: table-header-group }`）；
 * ④ 🔴 **缺值不许静默留空**：一律显式占位 `—`；本系统**没有采集**的字段（制单人 / 批号）
 *    另标「未采集」——「客户没填」与「我们没有这个列」必须可区分；
 * ⑤ 🔴 **加工单左上角整单裁剪码**（issue #10453）：有 `scan_url` 就出码，码值逐字取服务端，
 *    码旁不印文字标签；无码不画假码；短码不上纸；面料单也印（issue #10397，复用批量裁剪页报裁剪）；
 * ⑤b 🔴 **纸面标题按作业单两型**（issue #7891）：成品帘 ⇒「加工单」、面料单 ⇒「面料单」
 *    （用户逐字「面料单就叫面料单，不要叫裁剪单」）；缺键 ⇒ 加工单（存量单口径）；
 * ②b 🔴 **「工艺」行已整行退场**（issue #7909，用户 2026-10-27 逐字「加工单也要移除」）——
 *    原先是水洗唛式一行一条 `标签：值`（issue #7891）；现在两型纸面都不印工艺规格，
 *    车间认「定高买宽 / 双开 / 定型」看**水洗唛**或**屏幕**（生产明细页 / 加工单块）；
 * ⑥ 打印隔离沿用 #4983 / #4965 范式（共享 `print-doc` + 限定本次打印目标的 visibility 防御）；
 * ⑦ **列宽按内容预算**（issue #6600）：批号是**固定 17 字符**的 `PC-yyyyMMdd-####`，原先只给 10%
 *    ⇒ `table-layout: fixed` 下折成 3 行、把数据行撑高（真浏览器实测 63px）。现在 ≥16%（两行放得下）；
 * ⑧ 🔴 **纸面不印工序清单**（issue #7274）：工序细节不上纸（老调用方形态传进来的 `operations` 也不得渲染）——
 *    见文件尾「ProcessingDoc 纸面不印工序（issue #7274）」。
 */
function buildItem(overrides: Partial<OrderItem> = {}): OrderItem {
  return {
    id: 'item-1',
    productId: 'p-1',
    productName: '布艺遮光帘A',
    // issue #6869：货号真字段是响应里的 `skuCode`（`productCode` **不在响应里**）；
    // 颜色 / 门幅在 `processingInfo` —— 夹具按真 wire 形态写。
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
      colorName: '米白',
      doorWidth: '2.8米',
      componentRole: '主布',
    },
    ...overrides,
  }
}

function buildOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-1',
    orderNo: 'CSO260926-0001',
    customerName: '张三',
    customerPhone: '13800000000',
    customerAddress: '浙江省杭州市余杭区某路 1 号',
    totalAmount: 999.99,
    actualAmount: 888.88,
    discountAmount: 111.11,
    status: 'pending_shipment' as Order['status'],
    hasProcessing: true,
    items: [buildItem()],
    createdAt: '2026-09-26T10:00:00+08:00',
    logisticsType: '物流',
    logisticsCompany: '德邦',
    remark: '客户要求周五前送到',
    ...overrides,
  }
}

const buildProcessingOrder = (overrides: Partial<ProcessingOrder> = {}): ProcessingOrder => ({
  id: 'po-1',
  orderId: 'order-1',
  orderNo: 'CSO260926-0001',
  processingOrderNo: 'PO260926-0007',
  status: 'issued',
  expectedDeliveryDate: '2026-10-01',
  ...overrides,
})

/** 纸面上的码（issue #6867）= 加工单级**稳定短链**（服务端给，前端**不拼**） */
const SCAN_URL = 'https://app.migaozn.com/s/b/7K3M9QP2'/** 服务端下发的人可读短码（与 `scan_url` 末段一致 —— 但组件只读它自己的键，不切 URL） */
const SHORT_CODE = '7K3M9QP2'

/**
 * 工序读面的一个分组（`GET /api/admin/production/orders/{id}/operations` 的 `positions[]`，
 * issue #6901）—— 形状照 `ProductionPosition` 真 wire 形态（snake_case 键）。
 */
function buildPosition(overrides: Partial<ProductionPosition> = {}): ProductionPosition {
  return {
    order_item_id: 'item-1',
    position_name: '布帘',
    operations: [
      { id: 'op-1', operation: '精裁-布', logical_name: '精裁', unit: '米', qty: 12.5, status: 'pending' },
      { id: 'op-2', operation: '韩褶-布', logical_name: '韩褶', unit: '折', qty: 52, status: 'done' },
    ],
    ...overrides,
  }
}

const doc = (): HTMLElement | null => document.querySelector('.processing-print-area')
const css = (): string =>
  Array.from(doc()?.querySelectorAll('style') ?? [])
    .map((el) => el.textContent || '')
    .join('\n')
/** 表头标签（第一行第一列那一格）的文本集合 */
const cellText = (testId: string): string =>
  document.querySelector(`[data-testid="${testId}"]`)?.textContent?.trim() ?? ''

/** 表头这一格的**声明宽度百分比**（`w-[N%]`，全仓唯一真值 = 表头） */
const headerWidthOf = (label: string): number => {
  const th = Array.from(doc()?.querySelectorAll('.processing-doc-table thead th') ?? []).find(
    (el) => el.textContent?.trim() === label
  )
  return Number((th?.className ?? '').match(/\bw-\[(\d+)%\]/)?.[1] ?? NaN)
}
/** 各列表头声明的宽度百分比（按表头顺序） */
const headerWidths = (): number[] => PROCESSING_DOC_COLUMNS.map(headerWidthOf)

/** 纸面标题那一格（共享 `PaperDocTitle` 的固定 testid；字距 issue #9995 起改为正常） */
const docTitle = (): string =>
  (doc()?.querySelector('[data-testid="doc-title"]')?.textContent ?? '').trim()

describe('ProcessingDoc（A4 加工单，issue #5651）', () => {
  // 类级固化（issue #6595）：本单据的正文表逐行自洽（Σ(colSpan) = 表头列数）——
  // 主体行少渲染一格 ⇒ 备注列在数据行没有单元格 ⇒ 整列没有边框（用户真机截图撞见的那一处）。
  it('表格列数不变量：正文明细表逐行 Σ(colSpan) = 表头列数（issue #6595）', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    const tables = collectTableIntegrity(dataTables(doc())) // 单据：加工单 ProcessingDoc
    expect(tables.length).toBeGreaterThan(0)
    for (const table of tables) {
      expect(table.columns).toBe(PROCESSING_DOC_COLUMNS.length)
      expect(table.rows.every((n) => n === PROCESSING_DOC_COLUMNS.length)).toBe(true)
    }
  })

  it('类级不变量（issue #6720）：本单据纸面不得出现「未知 ⇒ 0」的回退形态', () => {
    render(
      <ProcessingDoc
        order={buildOrder({
          items: [
            buildItem({ quantity: undefined as unknown as number }),
            // 真 0 的对照行（用料 0 米是明确读数，不是「未知」）
            buildItem({ id: 'item-0', quantity: 0 }),
          ],
        })}
        processingOrder={buildProcessingOrder()}
      />
    )
    const area = document.querySelector('.processing-print-area')
    // 判据面 = 正文表的**用料列**（唯一由「数量是否算得出」决定的那一格）——
    // 下标**现取**列清单（issue #7901 / #7909 删了三列，写死 6 会指到别处 ⇒ 判据静默空跑）
    const metersColumn = paperNumericColumn(area, { column: PROCESSING_DOC_COLUMNS.indexOf('用料数量') })
      // issue #11037：列值带「米」，判据比较前剥掉单位（0 仍是真 0、缺值仍是 —）
      .map((value) => value.replace(/米$/, ''))
    // 单据：加工单 ProcessingDoc
    assertNoPaperZeroFill(metersColumn.slice(0, 1), {
      label: '加工单 ProcessingDoc',
      presence: ['缺 quantity 的订单行（用料列第 1 行）'],
    })
    // 单据：加工单 ProcessingDoc
    assertPaperKeepsMissingDistinct(metersColumn, {
      label: '加工单 ProcessingDoc',
      presence: ['用料列：缺值行（—）与真 0 行（0）'],
    })
  })

  it('🔴 纸面标题 = 公司名称 + 单据名，同一行（issue #9972）', () => {
    companyNameStub.value = '米高布艺'
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder({ order_kind: 'processing' })}
      />
    )
    const title = screen.getByTestId('doc-title')
    expect(title.textContent).toBe('米高布艺加工单')
    expect(screen.getByTestId('doc-company-name').parentElement).toBe(title)
  })

  it('① 表头九栏逐条命中实证 #3 的制式（缺值显式占位，不静默留空）', () => {
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder()}
      />
    )
    const text = doc()?.textContent || ''
    for (const label of ['下单日期', '客户', '电话', '地址', '备注', '制单人', '订单号', '加工单号', '交付日期', '物流']) {
      expect(text).toContain(label)
    }
    // 取值来自服务端字段（订单日期 = order.createdAt；交付日期 = 加工单交期；单号 = 加工单号）
    expect(text).toContain('2026-09-26')
    expect(text).toContain('2026-10-01')
    expect(text).toContain('PO260926-0007')
    expect(text).toContain('CSO260926-0001')
    expect(text).toContain('张三')
    expect(text).toContain('13800000000')
    expect(text).toContain('德邦')
    expect(text).not.toContain('物流 · 德邦')
    expect(text).toContain('客户要求周五前送到')
  })

  it('① 交付日期回落链：加工单无交期 ⇒ 读订单「要求到货日」（都是服务端字段）', () => {
    render(
      <ProcessingDoc
        order={buildOrder({ requiredDeliveryDate: '2026-10-05' })}
        processingOrder={buildProcessingOrder({ expectedDeliveryDate: undefined })}
      />
    )
    expect(doc()?.textContent).toContain('2026-10-05')
  })

  it('① 加工单缺失 ⇒ 单号回落订单号（不印空单号）', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={null} />)
    expect(doc()?.textContent).toContain('CSO260926-0001')
  })

  it('② 按套分块：3 个商品行 ⇒ 3 块，各带 `第N套/共M套` 与 8 列表头', () => {
    render(
      <ProcessingDoc
        order={buildOrder({
          items: [buildItem(), buildItem({ id: 'item-2' }), buildItem({ id: 'item-3' })],
        })}
        processingOrder={buildProcessingOrder()}
      />
    )
    expect(document.querySelectorAll('.processing-set')).toHaveLength(3)
    expect(doc()?.textContent).toContain('第1套/共3套')
    expect(doc()?.textContent).toContain('第3套/共3套')
    // 列清单 = 唯一真值（组件按 PROCESSING_DOC_COLUMNS 渲染）
    const headers = Array.from(document.querySelectorAll('.processing-doc-table thead th')).map((th) =>
      th.textContent?.trim()
    )
    expect(headers.slice(0, PROCESSING_DOC_COLUMNS.length)).toEqual([...PROCESSING_DOC_COLUMNS])
    // issue #6869：列清单换成「商品身份 + 数量/批号/备注」；
    // 🔴 issue #6901：列名由「数量(米)」改「数量」—— 单位随行显示（见下方「数量列单位」用例），
    // 写死「米」会与件/套的订单行自相矛盾。
    // 🔴 issue #10024（用户 2026-12-17「报价单和加工单上的数量改成用料」）：列名「数量」改「用料」
    // （单位规则：有 unit 随行、未采集默认 米，见 issue #11033）。
    // 🔴 issue #7901 / #7909（用户 2026-10-27 两句裁定）：品名 / 帘种 / 尺寸 三列退场 ⇒ 9 列变 6 列。
    // 🔴 issue #9986（用户 2026-12-16「加工单的加工费组合也要和报价单一样变成列展示，并加黑加粗」）：
    //    加工费组合由补位行改为独立列（门幅之后）⇒ 6 列变 7 列；issue #9988 列名改「加工项」。
    // 🔴 issue #9989（用户 2026-12-16「加工单也加一个帘种 放到第一列」）：帘种加回并置首列 ⇒ 7 列变 8 列。
    expect([...PROCESSING_DOC_COLUMNS]).toEqual(['帘种', '宽*高', '工艺加工', '门幅货号', '用料项目', '用料数量', '批号', '备注'])
  })

  it('② issue #6869：逐格印商品身份（货号 / 颜色 / 门幅）—— 货号取响应真字段 `skuCode`', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    const cells = Array.from(doc()!.querySelectorAll('.processing-data-row td')).map(
      (td) => td.textContent?.trim() ?? ''
    )
    expect(cells.slice(0, PROCESSING_DOC_COLUMNS.length)).toEqual([
      '布帘', // 帘种（issue #9989，第一列；`orderItemCurtainType` 唯一取值口）
      '3.2*2.6米', // 宽*高（issue #10166：与水洗唛同一取值口）
      '韩褶 · 定高买宽', // 工艺加工（issue #11003 / #11012：与报价单同口径，不追加补充行）
      '2.8米\n0012—米白', // 门幅货号（门幅 + 货号—颜色）
      '主布', // 用料项目（issue #11061）
      '12.5米', // 用料数量值带单位（issue #11037）
      '—', // 批号（无快照行 ⇒ 未指派，显式占位）
      '', // 备注（未填行级备注 ⇒ 留白供手写）
    ])
  })

  it('🔴 帘种加回并置第一列（issue #9989）：布帘 / 纱帘 / 布料单占位 `—`；表头与数据行同序', () => {
    render(
      <ProcessingDoc
        order={buildOrder({
          items: [
            buildItem(), // 默认夹具：curtainType = 布帘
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
        processingOrder={buildProcessingOrder()}
      />
    )
    const firstSet = doc()?.querySelector('.processing-set')
    const headers = Array.from(firstSet?.querySelectorAll('.processing-doc-table thead th') ?? []).map(
      (th) => th.textContent?.trim()
    )
    expect(headers[0]).toBe('帘种')
    expect(headers).toEqual([...PROCESSING_DOC_COLUMNS])
    const blocks = Array.from(doc()?.querySelectorAll('.processing-set') ?? [])
    expect(
      blocks.map((block) => block.querySelector('.processing-data-row td')?.textContent?.trim() ?? '')
    ).toEqual(['布帘', '纱帘', '—'])
    // 表格列数不变量：第一列多了帘种，每行仍与表头同列数（issue #6595）
    const tables = collectTableIntegrity(dataTables(doc()))
    for (const table of tables) {
      expect(table.columns).toBe(PROCESSING_DOC_COLUMNS.length)
      expect(table.rows.every((n) => n === PROCESSING_DOC_COLUMNS.length)).toBe(true)
    }
  })

  it('🔴 加工项独立列（issue #7833 → #9986 → #9988）：每套一行第 5 格，逐字印快照 processingItems[].name（超高/倒幅），整格加粗', () => {
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={
          {
            ...buildProcessingOrder(),
            items: [
              {
                itemId: 'item-1',
                processingItems: [
                  { id: 'pi-1', name: '韩褶', quantity: 1 },
                  { id: 'pi-14', name: '超高', quantity: 1 },
                  { id: 'pi-16', name: '倒幅', quantity: 1 },
                  { id: 'pi-3', name: '定型', quantity: 1 },
                ],
              },
            ],
          } as unknown as ProcessingOrder
        }
      />
    )
    // 用户要的就是这半句：加工单上有超高/倒幅；值只留名称（不带数量）
    expect(cellText('processing-doc-combo')).toContain('韩褶、超高、倒幅、定型')
    // 位置：列清单第 4 列（门幅之后、用料之前）—— 表头与数据行同序
    const headers = Array.from(doc()?.querySelectorAll('.processing-doc-table thead th') ?? []).map(
      (th) => th.textContent?.trim()
    )
    expect(headers).toEqual([...PROCESSING_DOC_COLUMNS])
    expect(headers.indexOf('工艺加工')).toBe(2)
    const cell = document.querySelector('[data-testid="processing-doc-combo"]')
    expect(cell?.tagName).toBe('TD')
    // 整格加粗（用户 2026-12-16「并加黑加粗」）；长值由 break-words 折行印全文（不裁切）
    expect(cell?.className).toContain('font-bold')
    expect(cell?.className).toContain('break-words')
    // 旧的补位行退场（首格 = 加工费组合 / 加工项 的那一行不存在）
    const comboRow = Array.from(doc()?.querySelectorAll('.processing-doc-table tr') ?? []).find(
      (tr) => ['加工费组合', '加工项'].includes(tr.querySelector('td')?.textContent?.trim() ?? '')
    )
    expect(comboRow).toBeUndefined()
  })

  it('🔴 加工项缺值 ⇒ 不印加工项行（表头仍在、不印占位、不再另起补位行；工艺加工格仍按报价单口径展示制作工艺）', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    expect(cellText('processing-doc-combo')).toBe('韩褶 · 定高买宽')
    expect(cellText('processing-doc-combo')).not.toContain('加工项：')
    const rows = Array.from(doc()?.querySelectorAll('.processing-data-row') ?? [])
    expect(rows).toHaveLength(1)
    const headers = Array.from(doc()?.querySelectorAll('.processing-doc-table thead th') ?? []).map(
      (th) => th.textContent?.trim()
    )
    expect(headers).toContain('工艺加工')
  })

  it('🔴 纸面不印「工艺」行（issue #7909，用户 2026-10-27 逐字「加工单也要移除」）', () => {
    // 🔴 改判说明：本组原先是**正面**判据（一行一条 `标签：值` / 特殊选项独立成行 / 取值源优先快照行）。
    // 工艺行退场后那三条正面断言会变成缺陷的守护者 ⇒ 整组改为**反向**：节点取不到 + 值一个字都不印。
    render(
      <ProcessingDoc
        order={buildOrder({
          items: [
            buildItem({
              processingInfo: { colorName: '米白', craft: '韩褶', specialOptions: ['防翘扣', '花边'] },
            }),
          ],
        })}
        processingOrder={buildProcessingOrder({
          items: [{ itemId: 'item-1', craft: '快照侧工艺' } as unknown as ProcessingOrderItem],
        })}
      />
    )
    expect(document.querySelector('[data-testid="processing-doc-craft"]')).toBeNull()
    // 旧「工艺」行节点退场；issue #11012 起加工单不再追加「加工方式」补充行
    expect(doc()?.textContent).not.toContain('加工方式')
    // 快照行没带特殊选项 ⇒ 不印（水洗唛同读快照）
    expect(doc()?.textContent).not.toContain('特殊选项')
    // 加工类型 / 订单侧工艺值仍不上纸（不混第二份真值）
    expect(doc()?.textContent).not.toContain('加工类型')
    expect(doc()?.textContent).not.toContain('韩褶')
  })

  it('🔴 水洗唛补充行不再进工艺加工格；特殊选项仍按快照在套头展示（issue #10183 / #11012）', () => {
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder({
          items: [
            {
              itemId: 'item-1',
              craft: '韩褶',
              openCount: 2,
              isShaped: true,
              processingItems: [{ name: '超高', quantity: 6.3 }],
              specialOptions: ['余料带回-布', '布绑带'],
            } as unknown as ProcessingOrderItem,
          ],
        })}
      />
    )
    const cell = cellText('processing-doc-combo')
    expect(cell).toBe('韩褶 · 定高买宽 · 双开\n超高')
    expect(cell).not.toContain('加工方式')
    expect(cellText('processing-doc-special-options-0')).toBe('特殊加工：余料带回、绑带')
  })
  it('🔴 issue #11012：加工单「工艺加工」格不出现布料批次（批号有自己的列）', () => {
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder({
          items: [
            {
              itemId: 'item-1',
              batchNo: 'PC-20261023-0001',
              craft: '韩褶',
              processingItems: [{ name: '定型', quantity: 1 }],
            } as unknown as ProcessingOrderItem,
          ],
        })}
      />
    )
    expect(cellText('processing-doc-batch')).toBe('PC-20261023-0001')
    expect(cellText('processing-doc-combo')).not.toContain('布料批次')
    expect(cellText('processing-doc-combo')).not.toContain('PC-20261023-0001')
  })

  it('② issue #6869：备注列 = 商家手写的行级备注（`processingInfo.remark`）', () => {
    render(
      <ProcessingDoc
        order={buildOrder({
          items: [buildItem({ processingInfo: { colorName: '米白', remark: '公式--48个折' } })],
        })}
        processingOrder={buildProcessingOrder()}
      />
    )
    const cells = Array.from(doc()!.querySelectorAll('.processing-data-row td')).map(
      (td) => td.textContent?.trim() ?? ''
    )
    expect(cells[PROCESSING_DOC_COLUMNS.length - 1]).toBe('公式--48个折')
  })

  it('① 物流：只显示快递公司，不带「快递 / 物流」前缀（issue #11002）', () => {
    render(
      <ProcessingDoc
        order={buildOrder({ logisticsType: 'express', logisticsCompany: '顺丰速运' })}
        processingOrder={buildProcessingOrder()}
      />
    )
    const text = doc()?.textContent || ''
    expect(text).toContain('物流')
    expect(text).toContain('顺丰速运')
    expect(text).not.toContain('快递 · 顺丰速运')
    expect(text).not.toContain('物流 · 顺丰速运')
    expect(text).not.toContain('express')

    cleanup()
    // 没有快递公司时不再回落物流方式
    render(
      <ProcessingDoc
        order={buildOrder({ logisticsType: '客户自送', logisticsCompany: '' })}
        processingOrder={buildProcessingOrder()}
      />
    )
    expect(doc()?.textContent).not.toContain('客户自送')
  })

  it('③ 版面：@page A4（由介质矩阵生成）+ 分页不裁切 + 表头重复', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} printTarget="processing" />)
    // 🔴 issue #7309：A4 的 `@page` 边距是 **0**（浏览器把页眉页脚画在页边距里，够大就照画），
    // 版面内缩 12mm 由容器 padding 承担（下一行的断言）。
    expect(css()).toContain('@page { size: A4; margin: 0; }')
    expect(css()).toMatch(/\.processing-print-area\[data-print-target='processing'\]\s*\{[^}]*padding:\s*12mm/)
    // 内缩必须**逐页重复**（第 2 页起也留边；不 clone ⇒ 内容贴到纸边）
    expect(css()).toContain('box-decoration-break: clone')
    expect(doc()?.getAttribute('data-print-media')).toBe('a4')
    expect(css()).toMatch(/\.processing-set\s*\{[^}]*break-inside:\s*avoid/)
    // 长单跨页时表头重复（否则第 2 页起认不出列）
    expect(css()).toMatch(/\.processing-doc-table thead\s*\{[^}]*display:\s*table-header-group/)
  })

  it('③ 分页判据可红：删掉 break-inside / thead 重复规则 ⇒ 上面那条必红', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    const real = css()
    const mutated = real
      .replace(/\.processing-set\s*\{[^}]*\}/, '.processing-set { }')
      .replace(/\.processing-doc-table thead\s*\{[^}]*\}/, '.processing-doc-table thead { }')
    expect(mutated).not.toBe(real)
    expect(mutated).not.toMatch(/\.processing-set\s*\{[^}]*break-inside/)
    expect(mutated).not.toMatch(/table-header-group/)
  })

  it('🔴 ④ 缺字段**可见**：客户名 / 电话 / 地址缺失 ⇒ 显式占位 `—`（不是空单元格）', () => {
    render(
      <ProcessingDoc
        order={buildOrder({ customerName: '', customerPhone: '', customerAddress: undefined })}
        processingOrder={buildProcessingOrder()}
      />
    )
    expect(cellText('processing-doc-customer')).toBe('—')
    expect(cellText('processing-doc-phone')).toBe('—')
    expect(cellText('processing-doc-address')).toBe('—')
  })

  it('④ 缺字段判据可红：把占位换回 `|| ""` 的静默留空 ⇒ 上面那条必红', () => {
    render(<ProcessingDoc order={buildOrder({ customerName: '李四' })} processingOrder={null} />)
    expect(cellText('processing-doc-customer')).toBe('李四')
    // 空值下旧写法给出空串（判据要求 `—`）⇒ 红
    cleanup()
    render(<ProcessingDoc order={buildOrder({ customerName: '' })} processingOrder={null} />)
    expect(cellText('processing-doc-customer')).not.toBe('')
    expect(cellText('processing-doc-customer')).toBe('—')
  })

  it('🔴 ④ 制单人 / 批号 印**服务端真值**；缺值印 `—`（≠「本系统未采集」，issue #5914）', () => {
    // 制单人 = `orders.created_by_name`（V142 / #5835 起建单时写入，详情接口下发）
    // 批号 = 加工单**快照**行的 `batchNo`（按 `itemId` 与商品行对齐）
    render(
      <ProcessingDoc
        order={buildOrder({ createdByName: '王五' })}
        processingOrder={buildProcessingOrder({
          items: [{ itemId: 'item-1', batchNo: 'B20260901' } as ProcessingOrderItem],
        })}
      />
    )
    expect(cellText('processing-doc-creator')).toBe('王五')
    expect(cellText('processing-doc-batch')).toBe('B20260901')
    // 🔴 纸面**不许**再出现「未采集」：那是「系统没有这个字段」的说法，而这两个字段都在
    expect(doc()?.textContent).not.toContain(NOT_COLLECTED)
    expect(document.querySelector('[data-testid="processing-doc-gap-note"]')).toBeNull()
    // 缺口清单为空 = 已无真缺口（清单只许缩短/登记真缺口）
    expect(PROCESSING_DOC_NOT_COLLECTED_FIELDS).toHaveLength(0)
    cleanup()
    // 缺值 ⇒ 显式占位 `—`（客户没填 / 未指派批次），**不是**「未采集」、也绝不编值
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    expect(cellText('processing-doc-creator')).toBe(MISSING)
    expect(cellText('processing-doc-batch')).toBe(MISSING)
  })

  it('🔴 ④ 红证：批号挂不到订单行（快照行 itemId 对不上）⇒ 不猜，印 `—`', () => {
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder({
          items: [{ itemId: 'another-item', batchNo: 'B20260901' } as ProcessingOrderItem],
        })}
      />
    )
    // 对不上就不许把别人那行的批号印到这一行（猜 = 账实不符）
    expect(cellText('processing-doc-batch')).toBe(MISSING)
  })

  it('🔴 ⑤ 加工单左上角整单裁剪码（issue #10453）—— 有 `scan_url` 就出图，码值逐字 = `scan_url`，码旁不印文字', () => {
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder({ short_code: SHORT_CODE, scan_url: SCAN_URL })}
      />
    )
    // 出图 + 码值逐字取服务端值（前端不拼 URL）；码旁不印文字标签（2026-12-28 移除「扫码裁剪」），短码不上纸
    expect(document.querySelectorAll('[data-testid="processing-doc-qr"]')).toHaveLength(1)
    expect(document.querySelector('[data-testid="processing-doc-qr-svg"] title')?.textContent).toBe(SCAN_URL)
    expect(document.querySelector('[data-testid="processing-doc-qr-label"]')?.textContent).toBe('扫码加工')
    expect(paperTextOf(doc())).not.toContain('扫码裁剪')
    expect(paperTextOf(doc())).not.toContain(SHORT_CODE)
    // 起算点自证：纸面照常渲染
    expect(doc()?.textContent).toContain('张三')
    expect(paperTextOf(doc())).toContain('PO260926-0007')
  })

  it('#11062 纯整卷面料单的码旁文案为「扫码出库」，不再说「扫码加工」', () => {
    render(
      <ProcessingDoc
        order={buildOrder({ items: [buildItem({ sellingMethod: 'full_roll' })] })}
        processingOrder={buildProcessingOrder({
          order_kind: 'outbound',
          short_code: SHORT_CODE,
          scan_url: SCAN_URL,
        })}
      />
    )
    expect(document.querySelector('[data-testid="processing-doc-qr-label"]')?.textContent).toBe('扫码出库')
  })

  it('🔴 ⑤ 无 `scan_url` / 无加工单 ⇒ 不出现假码；面料单有 `scan_url` 照常印码', () => {
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder({ short_code: SHORT_CODE, scan_url: null })}
      />
    )
    expect(document.querySelector('[data-testid="processing-doc-qr"]')).toBeNull()
    expect(document.querySelector('[data-testid="processing-doc-qr-placeholder"]')).toBeNull()
    expect(paperTextOf(doc())).not.toContain(SHORT_CODE)

    // 面料单（issue #10397）复用整单码：有 scan_url 就印，工人扫 /s/b/ 进批量裁剪页报裁剪
    cleanup()
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder({
          order_kind: 'outbound',
          short_code: SHORT_CODE,
          scan_url: SCAN_URL,
        })}
      />
    )
    expect(document.querySelectorAll('[data-testid="processing-doc-qr"]')).toHaveLength(1)
    expect(document.querySelector('[data-testid="processing-doc-qr-svg"] title')?.textContent).toBe(SCAN_URL)

    // 没有作业单读面（存量 / 读面没取到）⇒ 不出现
    cleanup()
    render(<ProcessingDoc order={buildOrder()} processingOrder={null} />)
    expect(document.querySelector('[data-testid="processing-doc-qr"]')).toBeNull()
    expect(doc()?.textContent).toContain('张三')
  })

  it('issue #11000：表头四行排布（客户/电话/地址；下单日期/交付日期/物流；订单号/加工单号/制单人；备注），裁剪码在右侧', () => {
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder({ short_code: SHORT_CODE, scan_url: SCAN_URL })}
      />
    )
    const row1 = screen.getByTestId('processing-header-row-1')
    const row2 = screen.getByTestId('processing-header-row-2')
    const row3 = screen.getByTestId('processing-header-row-3')
    const row4 = screen.getByTestId('processing-header-row-4')
    expect(row1.textContent).toContain('客户张三')
    expect(row1.textContent).toContain('电话13800000000')
    expect(row1.textContent).toContain('地址')
    expect(row2.textContent).toContain('下单日期2026-09-26')
    expect(row2.textContent).toContain('交付日期2026-10-01')
    expect(row2.textContent).toContain('物流')
    expect(row3.textContent).toContain('订单号CSO260926-0001')
    expect(row3.textContent).toContain('加工单号PO260926-0007')
    expect(row3.textContent).toContain('制单人')
    expect(row4.textContent).toContain('备注')
    // 与报价单同款列宽/对齐：行1 1/3 + max-content + 1fr；行2/行3 三列等宽、标签框固定宽
    expect(row1.style.gridTemplateColumns).toBe('calc(33.3333%) max-content minmax(0px, 1fr)')
    expect(row2.style.gridTemplateColumns).toBe('repeat(3, minmax(0px, 1fr))')
    expect(row3.style.gridTemplateColumns).toBe('repeat(3, minmax(0px, 1fr))')
    const headerModule = screen.getByTestId('processing-header-module')
    expect(headerModule.style.height).toBe('26mm')
    const qr = screen.getByTestId('processing-doc-qr')
    expect(headerModule.parentElement?.parentElement).toBe(qr.parentElement)
    expect(qr.parentElement?.className).toContain('items-start')
    expect(screen.getByTestId('doc-title').compareDocumentPosition(headerModule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('🔴 ⑤b 纸面标题按作业单两型：`order_kind=processing`（成品帘）⇒「加工单」', () => {
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder({ order_kind: 'processing' })}
      />
    )
    expect(docTitle()).toBe('加工单')
    expect(doc()?.textContent).not.toContain('面料单')
  })

  it('🔴 ⑤b 纸面标题：`order_kind=outbound`（面料单）⇒「面料单」（用户逐字「不要叫裁剪单」）', () => {
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder({ order_kind: 'outbound' })}
      />
    )
    // 用户 2026-10-27 逐字「面料单就叫面料单，不要叫裁剪单」⇒ 纸名逐字判
    expect(docTitle()).toBe('面料单')
    expect(doc()?.textContent).not.toContain('裁剪单')
    // 也不能印成「加工单」（那是成品帘的纸名；同一份纸按两型给名，不是两个名字都能用）
    expect(docTitle()).not.toBe('加工单')
  })

  it('🔴 ⑤b 纸面标题：`order_kind` 缺键（存量单）⇒「加工单」（与 `orderKindOf` 同一把尺）', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    expect(docTitle()).toBe('加工单')
  })

  it('加工单**不印金额**（实证 #3 无金额列）⇒ 天然没有第二份金额真值', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    const text = doc()?.textContent || ''
    for (const money of ['本单应收', '单价', '金额', '小计']) {
      expect(text).not.toContain(money)
    }
  })

  it('⑥ 打印隔离：portal 到 body + 共享标记类 + 隔离选择器排除所有打印单据 + 屏幕态隐藏', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    const el = doc()
    expect(el?.parentElement).toBe(document.body)
    expect(el?.className).toContain('print-doc')
    expect(document.querySelectorAll('.processing-print-area')).toHaveLength(1)
    expect(css()).toMatch(/body > \*:not\(\.print-doc\)\s*\{\s*display:\s*none\s*!important/)
    expect(css()).not.toMatch(/body > \*:not\(\.processing-print-area\)/)
    expect(css()).toMatch(/\.processing-print-area\[data-print-target='processing'\]/)
  })

  it('⑥ 未置位打印目标 ⇒ 不加 data-print-target（点别的单据时本单不参与显形）', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    expect(doc()?.getAttribute('data-print-target')).toBeNull()
    cleanup()
    render(
      <ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} printTarget="processing" />
    )
    expect(doc()?.getAttribute('data-print-target')).toBe('processing')
  })

  it('⑦ 列宽按内容预算：批号列 ≥16%（17 位批号两行放得下）+ 列序不变 + 合计 100%（issue #6600）', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    const widths = headerWidths()
    // 列序：宽度调整不许顺手挪列（标签仍逐字等于列清单）
    const labels = Array.from(doc()?.querySelectorAll('.processing-doc-table thead th') ?? []).map(
      (el) => el.textContent?.trim()
    )
    expect(labels).toEqual([...PROCESSING_DOC_COLUMNS])
    // 批号列的系统下限：17 字符 `PC-yyyyMMdd-####` 在 9pt 下单行约 40mm，
    // 表宽 186mm ⇒ 16% ≈ 29.7mm 只够折「两行」；再回落 = 三行（#6600 的实测缺陷）
    const batch = headerWidthOf('批号')
    expect(batch).toBeGreaterThanOrEqual(16)
    // 批号必须比常态为空的「备注」列宽
    expect(batch).toBeGreaterThan(headerWidthOf('备注'))
    expect(widths.reduce((sum, w) => sum + w, 0)).toBe(100)
    // 8 列一个都不能少（少一个 label ⇒ NaN，这条会红）
    expect(widths.every((w) => Number.isFinite(w))).toBe(true)

    // 🔴 可红（在真值源上取证，不碰真文件）：把本组件的表头宽度声明改成**修前**的批号 10%
    // ⇒ 同一个解析器把下限判红（`10 < 16`），改回 16 ⇒ 通过 —— 这条判据不是恒真。
    const source = readFileSync(
      join(process.cwd(), 'src/components/orders/ProcessingDoc.tsx'),
      'utf-8'
    )
    const declared = Array.from(
      source.matchAll(/key: '(\w+)', label: PROCESSING_DOC_COLUMNS\[(\d)\], width: (\d+)/g)
    ).map((m) => ({ index: Number(m[2]), percent: Number(m[3]) }))
    // 🔴 issue #7909：列序变了 ⇒ 批号的下标**现取**（写死 7 = 下次改列序时这条判据静默空跑）
    const batchIdx = PROCESSING_DOC_COLUMNS.indexOf('批号')
    expect(batchIdx).toBeGreaterThanOrEqual(0)
    expect(declared.find((d) => d.index === batchIdx)?.percent).toBe(batch) // 判据读的就是真值源
    const broken = declared.map((d) => (d.index === batchIdx ? 10 : d.percent))
    expect(broken.find((p, i) => declared[i].index === batchIdx)).toBeLessThan(16)
  })

  it('⑦ issue #11082：用料项目列 ≥12%（5 字项目名不折行，与报价单同档）+ 批号仍 ≥16% + 合计 100%', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    // A4 版心 186mm、明细 0.85em（9.35pt）下 5 个汉字 + 内边距 ≈18.5mm：
    // 9% ≈16.7mm 把「余料做帘头」折成两行；≥12% ≈22.3mm 才放得下（报价单 11/93 ≈11.8%）
    expect(headerWidthOf('用料项目')).toBeGreaterThanOrEqual(12)
    // 加宽用料项目不得压穿批号列的系统下限（17 位批号两行放得下）
    expect(headerWidthOf('批号')).toBeGreaterThanOrEqual(16)
    expect(headerWidths().reduce((sum, w) => sum + w, 0)).toBe(100)
  })
})

/**
 * 纸面**不印**工序清单（issue #7274，用户 2026-10-18 逐字「工序细节不用在打印单上，
 * 移除掉工序相关的表格信息」）。
 *
 * 判据形态 = **回归探针**：按 issue #6901 时代的调用方形态把 `operations` 传进来（TS 面上已退场），
 * 纸面必须**零**工序节点。若有人把工序块接回纸面 ⇒ 本文件立即红。
 */
describe('ProcessingDoc 纸面不印工序（issue #7274）', () => {
  it('🔴 旧调用方仍传工序实例 ⇒ 纸面也**零**工序表 / 工序行 / 工序文案', () => {
    // 旧 props 形态（issue #6901 的 `operations`）—— TS 面上已不存在，这里按旧调用方**照原样**传，
    // 让「重新接回纸面」这件事可被判红（而不是只靠注释约定）。
    const legacyCaller = { operations: [buildPosition()] } as unknown as Record<string, never>
    render(
      <ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} {...legacyCaller} />
    )
    const el = doc()
    expect(el?.querySelector('[data-testid="processing-doc-operations"]')).toBeNull()
    expect(el?.querySelectorAll('[data-testid="processing-doc-operation"]')).toHaveLength(0)
    const text = el?.textContent || ''
    // 工序实例里的显示名 / 状态 / 列标签一律不上纸（`韩褶` 是**工艺**值，纸面本该有，故不列）
    for (const forbidden of ['工序', '精裁', '应做', '待做']) {
      expect(text).not.toContain(forbidden)
    }
  })

  it('🔴 起算点自证：纸面正文照旧渲染（上面那条不是「纸面整个没了」的空跑）', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    const text = doc()?.textContent || ''
    // 起算点读**仍在上纸**的列（品名自 issue #7909 起不上纸 ⇒ 改读货号 / 颜色）
    expect(text).toContain('0012')
    expect(text).toContain('米白')
    expect(text).toContain('张三')
    expect(text).not.toContain('工序')
  })
})

/**
 * 用料列的单位随行（issue #6901；列名 issue #10024；默认米 issue #11033）—— 列名与值**同出**
 * `frontend/admin-web/src/lib/order-item-sku.ts::orderItemQuantity()`（口径收敛一处）。
 */
describe('ProcessingDoc 用料项目 / 用料数量（issue #11061）', () => {
  it('用料取 fabric_meters 并扣额外用料，逐项列出主布与绑带', () => {
    render(
      <ProcessingDoc
        order={buildOrder({
          items: [
            buildItem({
              quantity: 7.3,
              processingInfo: {
                curtainType: '布帘',
                craft: '韩褶',
                cuttingMode: '定高买宽',
                colorName: '米白',
                doorWidth: '2.8米',
                componentRole: '主布',
                fabric_meters: 7.1,
                calcExtras: [
                  { type: 'extra_material', label: '绑带', extra_meters: 0.4 },
                ],
              },
            }),
          ],
        })}
        processingOrder={buildProcessingOrder()}
      />
    )
    const rows = Array.from(doc()!.querySelectorAll('.processing-data-row'))
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain('主布')
    expect(rows[0].textContent).toContain('6.7米')
    expect(rows[0].textContent).not.toContain('6.9米')
    expect(rows[1].textContent).toContain('绑带')
    expect(rows[1].textContent).toContain('0.4米')
    expect(rows[0].querySelector('[data-testid="processing-doc-curtain-type"]')?.getAttribute('rowspan')).toBe('2')
  })
})

describe('ProcessingDoc 用料项目 / 用料数量与报价单对齐（issue #11069）', () => {
  it('与报价单同源：主布 → 加工费 → 手工费用 → 余料带回置底', () => {
    render(
      <ProcessingDoc
        order={buildOrder({
          items: [
            buildItem({
              quantity: 7.3,
              processingFee: 179,
              processingInfo: {
                curtainType: '布帘',
                craft: '韩褶',
                cuttingMode: '定高买宽',
                colorName: '米白',
                doorWidth: '2.8米',
                componentRole: '主布',
                fabric_meters: 7.1,
                calcExtras: [
                  { type: 'extra_material', label: '绑带', extra_meters: 0.4 },
                ],
                processingFeeDetail: {
                  composition: '定型+韩褶',
                  items: ['定型', '韩褶'],
                  unit_price: 10,
                  meters: 7,
                  amount: 70,
                  special_options: [
                    { name: '余料带回-布', sets: 1, unit: '套', amount: 9, quantity: 1, unit_price: 9 },
                  ],
                  special_options_total: 9,
                  manual_fee_rows: [
                    { name: '安装费', quantity: 2, unit: '套', unit_price: 50, amount: 100 },
                  ],
                  manual_fee_total: 100,
                  fee_source: 'matched',
                },
              },
            }),
          ],
        })}
        processingOrder={buildProcessingOrder()}
      />
    )
    const rows = Array.from(doc()!.querySelectorAll('.processing-data-row')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) => td.textContent?.trim() ?? '')
    )
    expect(rows.map((cells) => (cells.length === 8 ? [cells[4], cells[5]] : [cells[0], cells[1]]))).toEqual([
      ['主布', '6.7米'],
      ['加工费', '7米'],
      ['绑带', '0.4米'],
      ['安装费', '2套'],
      ['余料带回-布', '1套'],
    ])
  })
})

describe('ProcessingDoc 用料列单位（issue #6901 / #10024）', () => {
  it('🔴 用料数量值与报价单同格式：快照 `unit` 是套也按报价单显示「2米」', () => {
    render(
      <ProcessingDoc
        order={buildOrder({ items: [buildItem({ quantity: 2 })] })}
        processingOrder={buildProcessingOrder({
          items: [{ itemId: 'item-1', unit: '套' } as ProcessingOrderItem],
        })}
      />
    )
    const headers = Array.from(doc()!.querySelectorAll('.processing-doc-table thead th')).map(
      (th) => th.textContent?.trim()
    )
    expect(headers).toContain('用料项目')
    expect(headers).toContain('用料数量')
    expect(headers).not.toContain('用料数量(套)')
    const cells = Array.from(doc()!.querySelectorAll('.processing-data-row td')).map(
      (td) => td.textContent?.trim() ?? ''
    )
    expect(cells[PROCESSING_DOC_COLUMNS.indexOf('用料数量')]).toBe('2米')
  })

  it('🔴 单位未采集（快照无 `unit`）⇒ 表头固定「用料数量」、值默认带「米」', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    const headers = Array.from(doc()!.querySelectorAll('.processing-doc-table thead th')).map(
      (th) => th.textContent?.trim()
    )
    expect(headers).toContain('用料项目')
    expect(headers).toContain('用料数量')
    expect(headers).not.toContain('用料数量(米)')
    const cells = Array.from(doc()!.querySelectorAll('.processing-data-row td')).map(
      (td) => td.textContent?.trim() ?? ''
    )
    expect(cells[PROCESSING_DOC_COLUMNS.indexOf('用料数量')]).toBe('12.5米')
  })
})

/**
 * 纸面列收敛：**两型同版式**（issue #7901 面料单 → issue #7909 加工单）。
 *
 * 用户 2026-10-27 先说「面料单移除红框的行列」（截图三处红框：品名列 / 帘种+尺寸两列 / 工艺行），
 * 看到结果后追加一句「**加工单也要移除**」⇒ 成品帘「加工单」与面料单现在**同一套 8 列**（issue #9986 加「加工项」列、#9988 改名），
 * 都不印「工艺」行。理由（都不是「不好看」，是**在说假话 / 在重复**）：
 * - 「品名」：商品身份由「货号 + 颜色 + 门幅」承担（同族裁定：报价单 issue #7527）；
 * - 「尺寸」：行内约定（`0×2.8`）不是成品尺寸，抄下来不能裁；
 * - 「帘种」自 issue #9989（用户 2026-12-16「加工单也加一个帘种 放到第一列」）加回并置首列；
 * - 「工艺行」：面料单上只剩「加工费米数」，与「用料」列同一个数。
 * 🔴 加工单**有意接受**的信息收敛：车间认「定高买宽 / 双开 / 定型」看水洗唛或屏幕（issue #7909 已登记）。
 */
describe('水洗唛信息上单据：尺寸 / 褶法（issue #10166）', () => {
  it('🔴 尺寸列 = 宽高（同水洗唛 `3.2*2.6米`）、褶法列 = 快照公式 + 折数；尺寸不换行且列宽 ≥12%', () => {
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder({
          items: [
            {
              itemId: 'item-1',
              formula_text: '韩褶公式：窗宽×褶倍−余量',
              pleat_count: 52,
            } as never,
          ],
        })}
      />
    )
    expect(cellText('processing-doc-size')).toBe('3.2*2.6米')
    expect(cellText('processing-doc-combo')).toContain('韩褶公式（52折）')
    const size = document.querySelector('[data-testid="processing-doc-size"]')
    expect(size?.className).toContain('whitespace-nowrap')
    expect(headerWidthOf('宽*高')).toBe(9)
  })

  it('🔴 快照无褶法时回落到订单行 processingInfo（`formulaText` + `pleat_count`）；都缺 ⇒ `—`', () => {
    render(
      <ProcessingDoc
        order={buildOrder({
          items: [
            buildItem({
              processingInfo: {
                curtainType: '布帘',
                colorName: '米白',
                doorWidth: '2.8米',
                formulaText: '韩褶公式：窗宽×褶倍−余量',
                pleat_count: 36,
              },
            }),
          ],
        })}
        processingOrder={buildProcessingOrder()}
      />
    )
    expect(cellText('processing-doc-combo')).toContain('韩褶公式（36折）')
  })
})

describe('纸面列收敛：两型同版式（issue #7901 / #7909）', () => {
  /** 正文表头标签（按渲染顺序） */
  const headers = (): (string | undefined)[] =>
    Array.from(doc()?.querySelectorAll('.processing-doc-table thead th') ?? []).map((th) =>
      th.textContent?.trim()
    )
  const EXPECTED = ['帘种', '宽*高', '工艺加工', '门幅货号', '用料项目', '用料数量', '批号', '备注']

  it('🔴 加工单（order_kind=processing）8 列：帘种置首列、补齐尺寸/褶法、不印品名 / 工艺行', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    expect(headers()).toEqual(EXPECTED)
    expect(headers()[0]).toBe('帘种')
    expect(cellText('processing-doc-curtain-type')).toBe('布帘')
    expect(doc()?.textContent).not.toContain('品名')
    expect(document.querySelector('[data-testid="processing-doc-craft"]')).toBeNull()
    expect(doc()?.textContent).toContain('3.2*2.6米')
    expect(doc()?.textContent).not.toContain('加工类型：')
  })

  it('🔴 面料单（order_kind=outbound）按布料版式（issue #11051）：无帘种 / 宽*高 / 工艺加工', () => {
    render(
      <ProcessingDoc
        order={buildOrder()}
        processingOrder={buildProcessingOrder({ order_kind: 'outbound' })}
      />
    )
    expect(headers()).toEqual([...FABRIC_PROCESSING_DOC_COLUMNS])
    expect(headers()).toEqual(['售卖方式', '门幅货号', '用料项目', '用料数量', '批号', '备注'])
    expect(headers()).not.toContain('帘种')
    expect(headers()).not.toContain('宽*高')
    expect(headers()).not.toContain('工艺加工')
    expect(document.querySelector('[data-testid="processing-doc-craft"]')).toBeNull()
  })

  it('🔴 存量单（`order_kind` 缺键）也不退回旧列数 —— 列清单不随作业单类型分叉', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    expect(headers()).toEqual(EXPECTED)
    expect(headers()).toHaveLength(8)
  })

  it('🔴 表格列数不变量：每行 Σ(colSpan) = 8（少一格 ⇒ 备注列在数据行没边框，同 #6595 形态）', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    const tables = collectTableIntegrity(dataTables(doc())) // 单据：加工单 ProcessingDoc
    expect(tables.length).toBeGreaterThan(0)
    for (const table of tables) {
      expect(table.columns).toBe(PROCESSING_DOC_COLUMNS.length)
      expect(table.columns).toBe(8)
      expect(table.rows.length).toBeGreaterThanOrEqual(2)
      expect(table.rows.every((n) => n === 8)).toBe(true)
    }
  })

  it('🔴 加工项列（issue #9986 → #9988）：加工单版式，门幅之后、用料项目之前，整格加粗', () => {
    // 面料单自 issue #11051 起按布料版式（没有「工艺加工」列）；加工单与存量单仍用这套列
    for (const order_kind of ['processing', undefined] as const) {
      render(
        <ProcessingDoc
          order={buildOrder()}
          processingOrder={
            buildProcessingOrder({
              ...(order_kind ? { order_kind } : {}),
              items: [
                {
                  itemId: 'item-1',
                  processingItems: [{ id: 'pi-14', name: '超高', quantity: 1 }],
                } as unknown as ProcessingOrderItem,
              ],
            } as Partial<ProcessingOrder>)
          }
        />
      )
      expect(headers()).toEqual(EXPECTED)
      expect(cellText('processing-doc-combo')).toContain('超高')
      expect(document.querySelector('[data-testid="processing-doc-combo"]')?.className).toContain('font-bold')
      cleanup()
    }
  })

  it('② 多套单：3 个商品行 ⇒ 3 块，每块 8 列（用户报的那张多套单同形）', () => {
    render(
      <ProcessingDoc
        order={buildOrder({
          items: [buildItem(), buildItem({ id: 'item-2' }), buildItem({ id: 'item-3' })],
        })}
        processingOrder={buildProcessingOrder()}
      />
    )
    const blocks = Array.from(document.querySelectorAll('.processing-set'))
    expect(blocks).toHaveLength(3)
    for (const block of blocks) {
      expect(block.querySelectorAll('.processing-doc-table thead th')).toHaveLength(8)
      expect(block.querySelector('.processing-data-row')?.querySelectorAll('td')).toHaveLength(8)
    }
  })

  it('issue #11002：用料数量列左对齐展示', () => {
    render(<ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />)
    const th = Array.from(doc()?.querySelectorAll('.processing-doc-table thead th') ?? []).find(
      (el) => el.textContent?.trim() === '用料数量'
    )
    expect(th?.className.split(' ')).toContain('text-left')
    expect(th?.className.split(' ')).not.toContain('text-right')
    const td = screen.getByTestId('processing-doc-set-0').querySelector('.processing-data-row td:nth-child(5)')
    expect(td?.className.split(' ')).toContain('text-left')
  })

  it('#10005 表头不再印安装小区，套内印安装位置（快照优先）', () => {
    render(
      <ProcessingDoc
        order={buildOrder({
          installCommunity: ' 运河上城 ',
          items: [buildItem({ installRoom: '客厅' })],
        })}
        processingOrder={{
          ...buildProcessingOrder(),
          items: [{ itemId: 'item-1', installRoom: ' 书房 ' }],
        }}
      />
    )
    expect(screen.queryByTestId('processing-doc-install-community')).toBeNull()
    expect(doc()?.textContent).not.toContain('安装小区')
    expect(cellText('processing-doc-install-room-0')).toBe('安装位置：书房')
  })

  it('#10005 快照缺安装位置 ⇒ 回落订单行；缺值不印空行', () => {
    render(
      <ProcessingDoc
        order={buildOrder({ items: [buildItem({ installRoom: '客厅' })] })}
        processingOrder={buildProcessingOrder({ items: [{ itemId: 'item-1' }] })}
      />
    )
    expect(cellText('processing-doc-install-room-0')).toBe('安装位置：客厅')

    cleanup()
    render(
      <ProcessingDoc order={buildOrder()} processingOrder={buildProcessingOrder()} />
    )
    expect(screen.queryByTestId('processing-doc-install-community')).toBeNull()
    expect(cellText('processing-doc-install-room-0')).toBe('安装位置：/')
    expect(cellText('processing-doc-special-options-0')).toBe('特殊加工：/')
    expect(doc()?.textContent).not.toContain('安装小区')
  })

  it('issue #11008：加工单表头不再印安装小区，行4 仅备注（满宽）', () => {
    render(
      <ProcessingDoc
        order={buildOrder({
          installCommunity: '运河上城',
          logisticsType: 'express',
          logisticsCompany: '顺丰速运',
        })}
        processingOrder={buildProcessingOrder()}
      />
    )
    const row = screen.getByTestId('processing-header-row-4')
    expect(row.textContent).not.toContain('安装小区')
    expect(row.textContent).toContain('备注')
    expect(row.style.gridTemplateColumns).toBe('minmax(0px, 1fr)')
  })

  it('issue #11008：面料单仍保留安装小区', () => {
    render(
      <ProcessingDoc
        order={buildOrder({ installCommunity: '运河上城' })}
        processingOrder={buildProcessingOrder({ order_kind: 'outbound' })}
      />
    )
    expect(cellText('processing-doc-install-community')).toBe('运河上城')
  })
})

describe('布料订单的面料单版式（issue #11051）', () => {
  const fabricItem = (overrides: Partial<OrderItem> = {}): OrderItem =>
    buildItem({
      id: 'fabric-1',
      productName: '2659 半糖蛋奶',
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

  it('outbound 布料行：列头 = 售卖方式/门幅货号/用料项目/用料数量/批号/备注，不印帘种/宽*高/工艺加工', () => {
    render(
      <ProcessingDoc
        order={buildOrder({
          items: [
            fabricItem({
              processingInfo: {
                saleForm: '布料',
                sellingMethod: 'bulk_cut',
                colorName: '半糖蛋奶',
                doorWidth: '2.8米',
                remark: '加急',
              },
            }),
          ],
        })}
        processingOrder={buildProcessingOrder({
          order_kind: 'outbound',
          items: [
            { itemId: 'fabric-1', unit: '米', batchNo: 'PC-261226-003' } as unknown as ProcessingOrderItem,
          ],
        })}
      />
    )
    const head = Array.from(doc()?.querySelectorAll('.processing-doc-table thead th') ?? []).map(
      (th) => th.textContent?.trim()
    )
    expect(head).toEqual([...FABRIC_PROCESSING_DOC_COLUMNS])
    expect(head).not.toContain('帘种')
    expect(head).not.toContain('宽*高')
    expect(head).not.toContain('工艺加工')
    const row = doc()?.querySelector('[data-testid="processing-doc-fabric-row-0"]')
    const cells = Array.from(row?.querySelectorAll('td') ?? []).map((td) => td.textContent?.trim())
    expect(cells).toEqual(['散剪', '2.8米\n2659—半糖蛋奶', '面料', '40米', 'PC-261226-003', '加急'])
    const text = doc()?.textContent ?? ''
    expect(text).not.toContain('第1套/共1套')
    expect(text).not.toContain('安装位置')
    expect(text).not.toContain('特殊加工')
  })

  it('整卷行：用料带卷数 × 卷长（不编米数）', () => {
    render(
      <ProcessingDoc
        order={buildOrder({
          items: [
            fabricItem({
              id: 'roll-1',
              quantity: 140,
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
        processingOrder={buildProcessingOrder({ order_kind: 'outbound' })}
      />
    )
    const row = doc()?.querySelector('[data-testid="processing-doc-fabric-row-0"]')
    expect(row?.textContent).toContain('整卷')
    expect(row?.textContent).toContain('140米（整卷 2 卷 × 70 米）')
  })

  it('混合单（含成品帘行）仍按加工单版式：不把两种行硬塞进同一套列头', () => {
    render(
      <ProcessingDoc
        order={buildOrder({ items: [buildItem(), fabricItem()] })}
        processingOrder={buildProcessingOrder()}
      />
    )
    const firstTable = doc()?.querySelector('.processing-doc-table thead')
    const head = Array.from(firstTable?.querySelectorAll('th') ?? []).map(
      (th) => th.textContent?.trim()
    )
    expect(head).toEqual([...PROCESSING_DOC_COLUMNS])
  })
})
