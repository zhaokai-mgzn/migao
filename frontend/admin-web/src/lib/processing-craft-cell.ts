/**
 * 单据「工艺加工」格的**唯一**取值 / 排版口（issue #11003）。
 *
 * 用户 2026-12-31 截图（加工单打印预览 vs 报价单打印预览）逐字：
 * 「第一张图是加工单的打印预览，要求和报价单的展示方式完全一致，现在不太对」。
 * ⇒ 加工单与报价单的「工艺加工」格**必须逐字一致** ⇒ 两份单据都调这里，不在组件里各拼一份
 * （各拼一份 = 同一真值两处投影，改一处另一处不会红）。
 *
 * 口径（自报价单 issue #10903 / #10921 / #10935 的既有实现搬来）：
 * - 行1 = 制作工艺（工艺 / 加工类型 / 打开方式 / 款式 / 用料公式）以 ` · ` 连接：
 *   - 「工艺」值已在加工项里出现 ⇒ 不重复印；
 *   - 用料公式为韩褶公式 ⇒ 展示 `韩褶公式（N折）`（缺折数不编数）；倍数法保持原文案。
 * - 行2 = 加工项名称以 `、` 连接（去掉「加工项：」前缀）。
 * - 水洗唛补充行（加工方式 / 接高布带 / 选项额外用料 / 布料批次）以 ` · ` 连接，
 *   **是否上纸由各单据自己的打印字段决定**（报价单 `wash` / 加工单 `craft`），不在本模块判。
 *
 * 取值源：加工单**快照行**有值优先（issue #10183 快照同源），快照缺键回落订单行
 * —— 两单传同一份 (item, snapshot) ⇒ 同一格文案必然一致。
 */
import type { OrderItem, ProcessingOrderItem } from '@/types'
import { orderItemSku } from './order-item-sku'
import { processingItemsOf } from './processing-item-text'
import {
  washLabelBatchNo,
  washLabelCraftMode,
  washLabelJoinBandLine,
  washLabelOptionExtraLines,
} from './wash-label-content'

const CRAFT_FIELD_LABELS = ['工艺', '加工类型', '打开方式', '款式', '用料公式']

function isBlank(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string' && value.trim() === '') return true
  if (Array.isArray(value) && value.length === 0) return true
  return false
}

/** 订单行 + 加工单快照行合并视图：快照有值优先（#10183 快照同源），缺键回落订单行 */
function craftSourceInfo(
  item: OrderItem,
  snapshot?: ProcessingOrderItem | null,
): Record<string, unknown> {
  const orderInfo = (item.processingInfo ?? {}) as Record<string, unknown>
  if (!snapshot) return orderInfo
  const merged: Record<string, unknown> = { ...orderInfo }
  for (const [key, value] of Object.entries(snapshot as unknown as Record<string, unknown>)) {
    if (!isBlank(value)) merged[key] = value
  }
  return merged
}

/** 「工艺加工」格主体：制作工艺行 + 加工项行（两单同源同文案） */
export function processingCraftCell(
  item: OrderItem,
  snapshot?: ProcessingOrderItem | null,
): string {
  const info = craftSourceInfo(item, snapshot)
  const sku = orderItemSku({ ...item, processingInfo: info } as OrderItem)
  const processingNames = processingItemsOf(info)
    .map((entry) => (typeof entry.name === 'string' ? entry.name.trim() : ''))
    .filter((name) => name !== '')
  const rawPleatCount = info.pleatCount ?? info.pleat_count
  const pleatCount =
    typeof rawPleatCount === 'number' && Number.isFinite(rawPleatCount) && rawPleatCount > 0
      ? Math.floor(rawPleatCount)
      : typeof rawPleatCount === 'string' && /^\d+$/.test(rawPleatCount.trim())
        ? Number(rawPleatCount.trim())
        : null
  const formulaText =
    (typeof info.formulaText === 'string' ? info.formulaText : '') ||
    (typeof info.formula_text === 'string' ? info.formula_text : '')
  const formulaRow = sku.specRows.find((row) => row.label === '用料公式')
  const isFullnessFormula =
    info.formula === 'fullness' ||
    formulaText.startsWith('褶倍数') ||
    (formulaRow?.value ?? '').includes('褶倍数')
  const isPleatFormula =
    !isFullnessFormula &&
    (info.formula === 'pleat' ||
      formulaText.startsWith('韩褶') ||
      (formulaRow?.value ?? '').includes('韩褶'))
  // issue #10921：韩褶公式直接展示具体折数（缺折数时不编数）；倍数法保持原文案、不追加具体倍数
  const formulaDisplay = isPleatFormula
    ? `韩褶公式${pleatCount !== null ? `（${pleatCount}折）` : ''}`
    : null
  // issue #10935：工艺加工列不展示算料档位（标准/经济工艺）与对花信息
  const craftEntries = sku.specRows
    .filter((row) => CRAFT_FIELD_LABELS.includes(row.label))
    // 「工艺」值（如韩褶）若已在加工项里出现 ⇒ 不重复印
    .filter((row) => !(row.label === '工艺' && processingNames.includes(row.value.trim())))
    .map((row) => {
      if (row.label === '用料公式' && formulaDisplay !== null) {
        return { label: row.label, value: formulaDisplay }
      }
      return { label: row.label, value: row.value }
    })
    .filter((entry) => entry.value.trim() !== '')
  if (formulaDisplay !== null && !craftEntries.some((entry) => entry.label === '用料公式')) {
    craftEntries.push({ label: '用料公式', value: formulaDisplay })
  }
  return [
    craftEntries.length > 0 ? craftEntries.map((entry) => entry.value).join(' · ') : '',
    processingNames.join('、'),
  ]
    .filter((line) => line !== '')
    .join('\n')
}

/** 水洗唛补充行（加工方式 / 接高布带 / 选项额外用料 / 布料批次）；空 ⇒ 空串（整行不渲染） */
export function processingWashLines(
  item: OrderItem,
  snapshot?: ProcessingOrderItem | null,
): string {
  const info = craftSourceInfo(item, snapshot)
  const craftMode = washLabelCraftMode(info as never)
  const batchNo = washLabelBatchNo(snapshot)
  return [
    craftMode ? `加工方式：${craftMode}` : '',
    washLabelJoinBandLine(info as never),
    ...washLabelOptionExtraLines(info as never),
    batchNo ? `布料批次：${batchNo}` : '',
  ]
    .filter((line) => line !== '')
    .join(' · ')
}
