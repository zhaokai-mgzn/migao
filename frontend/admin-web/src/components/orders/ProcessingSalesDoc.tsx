'use client'

/**
 * 销售单（issue #11086 / #11098）—— **报价单版式**的针式连续纸销售单（加工类型 + 布料单）。
 *
 * 用户 2027-01-02 逐字：「加工类型的销售单先按报价单的格式改」「销售单 A4 版本可以移除…
 * 如果需要 A4 版本完全可直接打印报价单」「针式版保留商家地址/联系电话」「后面的不要起重复抬头」
 * 「单号 · 加工单号 · 日期 元信息保留」；同日「布料单的销售单还有点问题，1，仍然没有移除A4版面，
 * 2.布料单的销售单的列可以和报价单的完全一致」。
 *
 * ## 三条边界（勿越）
 * 1. **两种订单类型同一份纸面**：整单全部布料行（`isFabricOrder`，与报价单同一读点）走
 *    **布料单报价单同款 6 列**（售卖方式 | 门幅货号 | 用料项目 | 用料数量 | 单价 | 小计，
 *    共用 `FABRIC_QUOTATION_COLUMN_META`）；其余走加工类型报价单 8 列。列清单都不另抄一份。
 * 2. **只有针式一版**（`continuous-241x140`）：A4 场景直接打报价单；本组件不接 `media` prop，
 *    也不受本机「销售单 A4 偏好」影响（调用方一律按连续纸出纸）。
 * 3. **内容与报价单同源**：明细行 = `buildQuotationDetailRows`、工艺加工格 = `processingCraftCell` /
 *    `processingWashLines`、列清单 = `lib/quotation-columns.ts`、金额 = `paperLineSubtotal` /
 *    订单三数 —— 本组件不另拼一份字段映射。
 *
 * ## 续联（一联装不下）
 * 不再固定单联高度 + `overflow:hidden`（那是「不许跨联」的旧口径）：改为**按套自然续印**到下一联，
 * 每套整块不跨联（`break-inside: avoid`）。抬头（公司名 + 单据名 + 客户信息）只在文档流开头 ⇒
 * **第 2 联起不重复抬头**（用户逐字「后面的不要起重复抬头」）。
 * `data-print-flow="continuous"` 让纸面自检按「自然续印」读：内容超出一联 = 多联，不报「会被裁掉」。
 */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { installCommunityText, installRoomText } from '@/lib/install-info'
import { orderItemCurtainType, orderItemSku } from '@/lib/order-item-sku'
import { fabricSellingMethodOf, isFabricOrder } from '@/lib/fabric-order'
import { paperLineSubtotal } from '@/lib/order-amount'
import { specialOptionsTextOf } from '@/lib/processing-item-text'
import { buildQuotationDetailRows } from '@/lib/quotation-detail-rows'
import {
  FABRIC_QUOTATION_COLUMN_META,
  QUOTATION_COLUMN_META,
  type QuotationColumn,
} from '@/lib/quotation-columns'
import { processingCraftCell, processingWashLines } from '@/lib/processing-craft-cell'
import {
  washLabelBatchNo,
  washLabelRemark,
  washLabelSize,
  washLabelSnapshotIndex,
} from '@/lib/wash-label-content'
import { formatBusinessDate } from '@/lib/timezone'
import { PaperDocTitle, PaperDocMerchantContact } from './PaperDocTitle'
import { QUOTATION_DOC_MISSING, QUOTATION_FOOTER_NOTICE, formatAmount } from './QuotationDoc'
import { printBodyFontPt, printContentInsetCss, printPageRule } from '@/lib/print-media'
import { hasPrintField } from '@/lib/print-fields'
import { usePrintFields } from '@/lib/print-fields-context'
import { FONT_PX_11 } from '@/lib/design-tokens'
import { cn } from '@/lib/utils'
import type { PrintTarget } from './index'
import type { Order, OrderItem, ProcessingOrder, ProcessingOrderItem } from '@/types'

interface ProcessingSalesDocProps {
  order: Order
  /** 本次打印目标（`'sales'` = 本单据上纸）；预览实例不传 ⇒ 屏幕可见、打印不上纸 */
  printTarget?: PrintTarget | null
  /** 原地渲染（打印预览层用）；缺省 false = portal 到 body（页级打印实例） */
  inline?: boolean
  className?: string
  /** 加工单：取加工单号（元信息行）与水洗唛快照（布料批次） */
  processingOrder?: ProcessingOrder | null
}

/** 缺值占位（与报价单 / 销售单同一字符） */
const MISSING = QUOTATION_DOC_MISSING

function moneyWithUnit(amount?: number | null): string {
  const text = formatAmount(amount)
  return text === MISSING ? text : `${text}元`
}

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

export default function ProcessingSalesDoc({
  order,
  printTarget,
  inline,
  className,
  processingOrder,
}: ProcessingSalesDocProps) {
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  // 表头 / 汇总 / 页脚走「销售单」字段配置；正文列与套头走「报价单」字段配置（版式同源）。
  const salesFields = usePrintFields('sales')
  const bodyFields = usePrintFields('quotation')
  if (!mounted) return null

  const items = order.items || []
  const fabric = isFabricOrder(items)
  const snapshots = washLabelSnapshotIndex(processingOrder?.items)
  const processingNo = (processingOrder?.processingOrderNo ?? '').trim()
  const docNo = textOrNull(order.orderNo) ?? MISSING
  const date = formatBusinessDate(order.createdAt).trim()
  const installCommunity = installCommunityText(order.installCommunity)

  // 明细列：与报价单同一份列清单（布料单用布料报价单列），按报价单字段配置过滤；全关 ⇒ 回落全部列
  const columnMeta = fabric ? FABRIC_QUOTATION_COLUMN_META : QUOTATION_COLUMN_META
  const filteredColumns = columnMeta.filter((column) => bodyFields.has(`col.${column.key}`))
  const visibleColumns = filteredColumns.length > 0 ? filteredColumns : columnMeta
  const totalWeight = visibleColumns.reduce((sum, column) => sum + column.width, 0) || 1
  const columns: QuotationColumn[] = visibleColumns.map((column) => ({
    ...column,
    pct: (column.width / totalWeight) * 100,
  }))

  const showMeta = hasPrintField(salesFields, 'docNo') || hasPrintField(salesFields, 'date')
  const hasDiscount = typeof order.discountAmount === 'number'

  const doc = (
    <div
      className={cn('processing-sales-print-area print-doc text-neutral-900', className)}
      data-testid="processing-sales-doc"
      data-print-sheet
      data-print-flow="continuous"
      data-print-media="continuous-241x140"
      {...(printTarget === 'sales' ? { 'data-print-target': 'sales' } : {})}
    >
      {printTarget === 'sales' && <style>{printPageRule('continuous-241x140')}</style>}
      <style>{`
        .processing-sales-print-area { display: none; }
        .processing-sales-print-area table { font-size: 0.85em; }
        .processing-sales-print-area th,
        .processing-sales-print-area td { padding: 0.5px 2px; line-height: 1.15; }
        .processing-sales-print-area .processing-sales-header { font-size: 0.9em; }
        .processing-sales-print-area .processing-sales-header td { line-height: 1.25; }
        .processing-sales-print-area .processing-sales-set-title { font-size: 0.9em; line-height: 1.25; }
        .processing-sales-print-area .processing-sales-summary { font-size: 0.9em; }
        @media print {
          body > *:not(.print-doc) { display: none !important; }
          .processing-sales-print-area[data-print-target='sales'] {
            display: block;
            position: static;
            width: 100%;
            padding: ${printContentInsetCss('continuous-241x140')};
            -webkit-box-decoration-break: clone;
            box-decoration-break: clone;
            font-size: ${printBodyFontPt('continuous-241x140')}pt;
          }
          .processing-sales-print-area[data-print-target='sales'],
          .processing-sales-print-area[data-print-target='sales'] * { visibility: visible; }
          /* 续联：每套整块不跨联；表头行重复只属列头，不是「抬头」 */
          .processing-sales-set { break-inside: avoid; page-break-inside: avoid; }
          .processing-sales-doc-table thead { display: table-header-group; }
          .processing-sales-doc-table tr { break-inside: avoid; page-break-inside: avoid; }
        }
      `}</style>

      {/* ===== ① 抬头：只在第一联（续联不重复） ===== */}
      <div className="processing-sales-head mb-1">
        <PaperDocTitle title="销售单" className="mb-0.5 text-lg" hideMeta />
        {showMeta && (
          <div className="border-b border-neutral-400 pb-0.5 text-center text-[0.9em] text-neutral-600">
            {hasPrintField(salesFields, 'docNo') && <>单号 {docNo}</>}
            {hasPrintField(salesFields, 'processingNo') && processingNo
              ? ` · 加工单号 ${processingNo}`
              : ''}
            {hasPrintField(salesFields, 'date') && date ? ` · ${date}` : ''}
          </div>
        )}
      </div>

      <table className="processing-sales-header w-full border-collapse mb-1">
        <tbody>
          {(hasPrintField(salesFields, 'customer') || hasPrintField(salesFields, 'phone')) && (
            <tr>
              {hasPrintField(salesFields, 'customer') && (
                <DocCell label="客户" value={order.customerName} testId="processing-sales-customer" />
              )}
              {hasPrintField(salesFields, 'phone') && (
                <DocCell label="电话" value={order.customerPhone} testId="processing-sales-phone" />
              )}
            </tr>
          )}
          {hasPrintField(salesFields, 'address') && (
            <tr>
              <DocCell
                label="地址"
                value={order.customerAddress}
                colSpan={3}
                testId="processing-sales-address"
              />
            </tr>
          )}
          {(hasPrintField(salesFields, 'freight') ||
            (!fabric && hasPrintField(salesFields, 'installCommunity') && installCommunity !== '')) && (
            <tr>
              {!fabric && hasPrintField(salesFields, 'installCommunity') && installCommunity !== '' && (
                <DocCell
                  label="安装小区"
                  value={installCommunity}
                  testId="processing-sales-install-community"
                />
              )}
              {hasPrintField(salesFields, 'freight') && (
                <DocCell
                  label="货运"
                  value={order.logisticsCompany}
                  colSpan={
                    !fabric && hasPrintField(salesFields, 'installCommunity') && installCommunity !== ''
                      ? 1
                      : 3
                  }
                  testId="processing-sales-freight"
                />
              )}
            </tr>
          )}
        </tbody>
      </table>

      {/* ===== ② 正文：每套一段（与报价单同构）；一联装不下自然续到下一联 ===== */}
      {items.length === 0 ? (
        <div className="py-2 text-center text-neutral-500">该订单暂无商品明细</div>
      ) : (
        items.map((item: OrderItem, idx: number) => (
          <SetBlock
            key={item.id || idx}
            item={item}
            index={idx}
            total={items.length}
            snapshot={item.id ? snapshots.get(item.id) : undefined}
            fields={bodyFields}
            columns={columns}
            fabric={fabric}
          />
        ))
      )}

      {/* ===== ③ 汇总（读订单字段，不自己求和） ===== */}
      {hasPrintField(salesFields, 'summary') && (
        <table
          className="processing-sales-summary w-full border-collapse"
          data-testid="processing-sales-summary"
        >
          <tbody>
            <tr>
              <td className="w-24 border border-neutral-400 px-1.5 py-0.5 text-neutral-500">
                本单总金额
              </td>
              <td className="border border-neutral-400 px-1.5 py-0.5 text-right">
                {moneyWithUnit(order.totalAmount)}
              </td>
              {hasDiscount && (
                <>
                  <td className="w-24 border border-neutral-400 px-1.5 py-0.5 text-neutral-500">
                    优惠金额
                  </td>
                  <td className="border border-neutral-400 px-1.5 py-0.5 text-right">
                    {moneyWithUnit(order.discountAmount)}
                  </td>
                </>
              )}
              <td className="w-24 border border-neutral-400 px-1.5 py-0.5 text-neutral-500">
                本单应收
              </td>
              <td className="border border-neutral-400 px-1.5 py-0.5 text-right font-semibold">
                {moneyWithUnit(order.actualAmount)}
              </td>
            </tr>
          </tbody>
        </table>
      )}

      {/* ===== ④ 页脚：商家地址 / 联系电话（用户要保留）+ 温馨提示 ===== */}
      {hasPrintField(salesFields, 'footer') && (
        <div className="processing-sales-footer border-t border-neutral-300 pt-1" data-testid="processing-sales-footer">
          <PaperDocMerchantContact />
          <div className={`${FONT_PX_11} text-neutral-600`}>{`温馨提示：${QUOTATION_FOOTER_NOTICE}`}</div>
        </div>
      )}
    </div>
  )

  return inline ? doc : createPortal(doc, document.body)
}

// ========== 每套（= 每个商品行）一段（与报价单同构） ==========

function SetBlock({
  item,
  index,
  total,
  snapshot,
  fields,
  columns,
  fabric,
}: {
  item: OrderItem
  index: number
  total: number
  snapshot?: ProcessingOrderItem
  fields: ReadonlySet<string>
  columns: QuotationColumn[]
  /** 布料单（整单布料行）：列 / 明细行 / 套头都用布料报价单口径，不印安装位置 / 特殊加工 / 水洗补充 */
  fabric: boolean
}) {
  const sku = orderItemSku(item)
  const curtainType = orderItemCurtainType(item)
  const size = washLabelSize(item.width, item.height).replaceAll('×', '*')
  const itemRemark = washLabelRemark(item.processingInfo as never)
  const batchNo = washLabelBatchNo(snapshot)
  const washLines = fabric
    ? ''
    : [processingWashLines(item, snapshot), batchNo ? `布料批次：${batchNo}` : '']
        .filter((line) => line !== '')
        .join(' · ')
  const processingCell = processingCraftCell(item, snapshot)
  const specLines = [
    sku.doorWidth.trim(),
    [sku.code.trim(), sku.color.trim()].filter((part) => part !== '').join('—'),
  ]
    .filter((line) => line !== '')
    .join('\n')
  const installRoom = installRoomText(item.installRoom) || '/'
  const specialOptionsText = specialOptionsTextOf(item.processingInfo) || '/'
  const detailRows = buildQuotationDetailRows(item, { fabric })
  const setSubtotal = paperLineSubtotal(item)
  const showSetLabel = hasPrintField(fields, 'setLabel')
  const showWash = washLines !== '' && hasPrintField(fields, 'wash')
  const colCount = columns.length

  const valueOf = (key: string): React.ReactNode => {
    switch (key) {
      case 'curtainType':
        return curtainType
      case 'sellingMethod':
        return fabricSellingMethodOf(item) || MISSING
      case 'size':
        return size
      case 'spec':
        return specLines
      case 'processing':
        return showWash
          ? [processingCell, washLines].filter((part) => part !== '').join('\n')
          : processingCell
      default:
        return null
    }
  }

  return (
    <div className="processing-sales-set mb-1">
      {showSetLabel && (
        <div className="processing-sales-set-title flex items-center justify-between gap-2 font-semibold leading-tight">
          <span className="whitespace-nowrap">
            第{index + 1}
            {fabric ? '项' : '套'}/共{total}
            {fabric ? '项' : '套'}
          </span>
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 font-normal text-neutral-600">
            {!fabric && (
              <>
                <span className="whitespace-nowrap" data-testid={`processing-sales-set-${index}`}>
                  安装位置：{installRoom}
                </span>
                <span
                  className="break-words"
                  data-testid={`processing-sales-special-options-${index}`}
                >
                  特殊加工：{specialOptionsText}
                </span>
              </>
            )}
          </span>
          <span className="whitespace-nowrap">
            {fabric ? '本项金额' : '本套金额'} {moneyWithUnit(setSubtotal)}
          </span>
        </div>
      )}
      <table className="processing-sales-doc-table w-full border-collapse" style={{ tableLayout: 'fixed' }}>
        <colgroup>
          {columns.map((column) => (
            <col key={column.key} style={{ width: `${column.pct}%` }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((column) => (
              <DocTh key={column.key} align={column.align} className={`w-[${Math.round(column.pct)}%]`}>
                {column.label}
              </DocTh>
            ))}
          </tr>
        </thead>
        <tbody>
          {detailRows.map((detail, rowIndex) => (
            <tr
              key={rowIndex}
              data-testid={
                rowIndex === 0
                  ? `processing-sales-row-${index}`
                  : `processing-sales-row-${index}-${rowIndex}`
              }
            >
              {columns.map((column) => {
                if (
                  column.key === 'material' ||
                  column.key === 'meters' ||
                  column.key === 'unitPrice' ||
                  column.key === 'subtotal'
                ) {
                  return (
                    <DocTd
                      key={column.key}
                      align={column.align}
                      nowrap={column.nowrap}
                      className={column.bold ? 'font-bold' : undefined}
                    >
                      {column.key === 'material'
                        ? detail.label
                        : column.key === 'meters'
                          ? detail.text
                          : column.key === 'unitPrice'
                            ? detail.price === null
                              ? MISSING
                              : formatAmount(detail.price)
                            : detail.amount === null || detail.amount === 0
                              ? MISSING
                              : moneyWithUnit(detail.amount)}
                    </DocTd>
                  )
                }
                if (rowIndex > 0) return null
                return (
                  <DocTd
                    key={column.key}
                    align={column.align}
                    nowrap={column.nowrap}
                    rowSpan={detailRows.length}
                    className={column.bold ? 'font-bold whitespace-pre-line' : undefined}
                  >
                    {valueOf(column.key)}
                  </DocTd>
                )
              })}
            </tr>
          ))}
          {itemRemark !== '' && (
            <tr data-testid={`processing-sales-remark-${index}`}>
              <DocTd colSpan={colCount} className="text-[0.9em] text-black">
                备注：{itemRemark}
              </DocTd>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

// ========== 表格原子（纯边框、无底色，打印不丢背景） ==========

function DocCell({
  label,
  value,
  colSpan = 1,
  testId,
}: {
  label: string
  value?: string | null
  colSpan?: number
  testId?: string
}) {
  const text = textOrNull(value)
  return (
    <>
      <td className="w-16 border border-neutral-400 px-1.5 py-0.5 whitespace-nowrap text-neutral-500">
        {label}
      </td>
      <td
        colSpan={colSpan}
        data-testid={testId}
        className="border border-neutral-400 px-1.5 py-0.5 break-words"
      >
        {text ?? MISSING}
      </td>
    </>
  )
}

function DocTh({
  children,
  align = 'left',
  className,
}: {
  children: React.ReactNode
  align?: 'left' | 'right'
  className?: string
}) {
  return (
    <th
      className={cn(
        'border border-neutral-400 px-1.5 py-0.5 font-semibold whitespace-nowrap',
        align === 'right' ? 'text-right' : 'text-left',
        className
      )}
    >
      {children}
    </th>
  )
}

function DocTd({
  children,
  align = 'left',
  colSpan,
  rowSpan,
  className,
  nowrap = false,
}: {
  children: React.ReactNode
  align?: 'left' | 'right'
  colSpan?: number
  rowSpan?: number
  className?: string
  nowrap?: boolean
}) {
  return (
    <td
      colSpan={colSpan}
      rowSpan={rowSpan}
      className={cn(
        'border border-neutral-400 px-1.5 py-0.5 align-top',
        nowrap ? 'whitespace-nowrap' : 'break-words whitespace-pre-line',
        align === 'right' ? 'text-right' : 'text-left',
        className
      )}
    >
      {children}
    </td>
  )
}
