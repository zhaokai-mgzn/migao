/**
 * 水洗唛**纸面内容**的单一真值（issue #6656）。
 *
 * ## 为什么要有这个模块（根因，实测）
 *
 * 同一条加工单的水洗唛有**两条打印通道**：系统打印（`components/production/TaskCardPrint.tsx`，
 * HTML/CSS + `@page`，用户看到的那张预览）与免驱动直连（`lib/label-print/*`，canvas 位图）。
 * 改动前两边**各写了一份纸面字段**：
 *
 * | 通道 | 字段来源 | 纸面 |
 * |---|---|---|
 * | 系统打印 | 组件内联派生（单号 / 客户 / 套序 / 部位 / 货号 / 门幅 / 用料 / 宽高 / 加工方式 / 褶法 / 特殊选项 / 备注） | 预览那张 |
 * | 直连打印 | `toWashLabelInputs` 只映射 4 个键（码 / 短码 / 件名 / 部位） | 只有二维码 + 短码 + 一行件名 |
 *
 * 用户 2026-10-10 逐字：「**直连打印机打印的样式和水洗唛预览打印的样式完全不一样，能不能做成一样的**」
 * ⇒ 两条通道改读**同一份有序行清单**（本模块）。版式差异只允许剩下**纸的物理宽度**：
 * 预览印在 50mm 纸上，而标签机打印头只有 384 点 = 48mm（登记在 `lib/print-media.json` 的
 * `label-50x140.dotGeometry`：「右侧约 2mm 打不到」）。
 *
 * ## 边界（照实登记，不粉饰）
 *
 * - 本模块只管**内容**（印什么、什么顺序、取什么值），不管**排版**：CSS 与 canvas 是两套排版引擎，
 *   折行规则各由渲染器决定。🔴 **本模块不再带「行数预算」（issue #7833）**：行只给**逐字文本**，
 *   没有任何 `maxLines` —— 有预算就有省略号，而用户 2026-10-26 逐字裁定「文字缩写…自动去换行打印」。
 * - 取值口径**一律复用**既有单一真值：工艺规格走 `lib/craft-display.ts` 的 `craftSpecRows`、
 *   套序走 `components/production/ProductionProgressTable.tsx` 的 `groupBySet` —— 本模块不另写推导
 *   （另写一份 = 又一个「同一真值两处投影」，改一处另一处不会红）。
 */
import { craftSpecRows, type CraftSpecRow } from './craft-display'
import { processingComboNames } from './processing-combo'
// 特殊选项的**展示名**归一（issue #8007 的全系统展示归一）：纸面不能与界面不一致 ——
// `余料带回-布` ⇒ `余料带回`。映射只在 `order-craft-fields.ts` 一处，本模块不另写一份。
import { specialOptionDisplayOptions } from './order-craft-fields'
import { readAutoRuleSnapshots, tiebackDisplayName } from './tieback-auto-fee'
// 纸型 id 的**类型**（取值由介质矩阵给，`lib/print-media.json`；本模块不写第二份纸型字面量）
import type { PrintMediaId } from './print-media'
import { groupBySet } from '@/components/production/ProductionProgressTable'
import type { ProcessingOrderItem, ProductionPosition } from '@/types'

/**
 * 水洗唛取数用的商品行（issue #10437）：加工单快照 + 从订单明细补的 `productCode`。
 * 快照本身尚未落该键（不把它塞进冻结的 `types/index.ts`）；缺值仍不渲染货号行。
 */
export type WashLabelItemWithProductCode = ProcessingOrderItem & { productCode?: string }

/** 纸面上的**一行**（有序清单的元素） */
export interface WashLabelRow {
  /** 行标识（渲染器据此映射 CSS class / `data-testid`；**不参与纸面内容**） */
  key: WashLabelRowKey
  /**
   * 纸面**逐字**文本（`标签 + 空格 + 值`，已按取值口径格式化）。
   * 🔴 两条通道渲染它，**不得**各自再拼一次前缀（拼第二遍就是第二份真值）。
   */
  text: string
}

export type WashLabelRowKey =
  | 'docNo'
  | 'customer'
  | 'setNo'
  /** 商品货号（`products.sku_code`，如 `2659`；issue #10437 起仅专属唛的「货号」行使用） */
  | 'productCode'
  /** 颜色（`colorName`；常规唛文案仍为「货号」，专属唛为「颜色」） */
  | 'color'
  | 'positionKind'
  /** 安装小区（订单级，随加工单快照逐行固化；只印，不参与算料/计价/派工） */
  | 'installCommunity'
  /** 安装位置（件级：这一扇窗装在哪；只印） */
  | 'installRoom'
  | 'doorWidth'
  | 'meters'
  | 'size'
  | 'craft'
  | 'pleats'
  | 'specialOptions'
  | 'remark'
  /** 布料批次（快照键 `batchNo`；纸面**末行**，issue #7872） */
  | 'batchNo'

/**
 * 纸面行的**行序**（照真实工单：亿家纺织「成品定制」58mm 竖排小票的信息顺序）。
 *
 * 🔴 **2026-10-25 用户裁定（issue #7776）退场两行**，勿"顺手加回"：
 *   ① **商品名称（件名）** —— 逐字「移除商品名称展示」；
 *   ② **算料公式（褶倍公式）** —— 逐字「移除褶倍公式字段展示」（它是算料引擎的**内部推导**，
 *      车间按纸面裁布用不到；印出来只会占纸面、挤出可读字号）。
 *   同时保留「货号 / 门幅 + 其余工艺信息」（用户逐字）。
 * 🔴 **2026-10-26 再改判**（issue #7833，用户逐字「把颜色改成货号，格式都改成 A: B，现在是缺了中间的：」）：
 *   纸面**不印颜色**、改印 **货号**（快照键 `sku` = `products.sku_code`；缺值 ⇒ 该行不渲染，
 *   **不拿 SKU 组合码冒充货号**，issue #7636 的口径不变）；所有带标签的行一律 `标签: 值`。
 */
export const WASH_LABEL_ROW_KEYS: readonly WashLabelRowKey[] = [
  // 🔴 **单号第一行**（2026-10-26 用户逐字「把订单号放到第一行，客户那一行上面」；
  // **issue #7833 改判**：同一位置改印**加工单号**、17 位订单号退出纸面 ——
  // 用户逐字「订单号是否可以短一些，能否参考别人的做法」+ 选定「只留加工单号，删掉订单行」。
  // 加工单号 `JG-YYYYMMDD-NNNN` 是**结构化**单据号（日期 + 当日序号），系统里可按它检索、
  // 也是这叠纸对应的那张加工单的主标识；订单号仍可在系统里查。
  'docNo',
  'customer',
  // 安装去向（小区 = 订单级 / 位置 = 件级）：只编入纸面，不参与任何计算。
  // 🔴 **2026-10-28（issue #7986）用户逐字「把安装小区和安装位置放置到客户那一行下面」**
  //    ⇒ 这两行紧跟在「客户」之后（安装位置紧跟安装小区）；其余行的相对顺序一字不动。
  //    改回「帘种之后」⇒ 判据（`wash-label-content.test.ts` 的绝对位次断言）必红。
  'installCommunity',
  'installRoom',
  'setNo',
  // 常规唛的「货号」行**保持原样**（2026-12-22 用户裁定：成品帘水洗唛已是最优解，不要动）：
  // 行键仍是 `color`、文案「货号」、值仍是 `colorName`（issue #7872 口径）。
  // 商品货号行只属于专属唛（issue #10437），不进常规行集合。
  'color',
  'positionKind',
  'doorWidth',
  'meters',
  'size',
  'craft',
  'pleats',
  'specialOptions',
  'remark',
  // 🔴 布料批次 = **纸面末行**（issue #7872，用户 2026-10-26 逐字「再加一个布料批次号，放在最下面，
  // 布料批次：xxx」）—— 位置就是用户给的「最下面」，排到别处（例如紧跟货号）不算做到。
  'batchNo',
]

/**
 * **特殊选项专属唛**的纸面行集合（issue #8107，用户 2026-10-29 逐字）：
 *
 * > 「余料带回和绑带的水洗唛打印功能中，用户反馈打印的信息太多了，可以适当删减，
 * >   保留货号，门幅，宽高，工艺和特殊选项 + 二维码即可」「把长度再缩减一些，能放下以上信息即可」
 *
 * 顺序即纸面顺序。2026-12-22（issue #10437）用户要求补充「客户信息，套信息，安装小区/位置，
 * 货号，颜色，门幅」且行序与成品帘水洗唛保持一致 ⇒ 专属唛从 5 行扩到 **10 行**：
 * **客户 / 安装小区 / 安装位置 / 套序 / 货号 / 颜色 / 门幅 / 宽高 / 工艺 / 特殊选项** + 底部二维码；
 * 抬头保留（它是「这张纸属于哪个特殊选项」的标记）。
 *
 * 🔴 常规唛的 `WASH_LABEL_ROW_KEYS` **一字不改**（15 行；货号行仍印 `colorName`，2026-12-22 用户裁定），
 * 专属唛只是它的子集 + 自己的「货号（商品货号）」与「颜色」两行；取值仍走同一条 `push()` 链。
 * 退场行 = 单号 / 帘种 / 用料 / 褶法 / 备注 / 布料批次。
 */
export const WASH_LABEL_OPTION_ROW_KEYS: readonly WashLabelRowKey[] = [
  'customer',
  'installCommunity',
  'installRoom',
  'setNo',
  'productCode',
  'color',
  'doorWidth',
  'size',
  'craft',
  'specialOptions',
]

/** 纸面变体：`regular` = 常规唛（全字段）；`option` = 特殊选项专属唛（{@link WASH_LABEL_OPTION_ROW_KEYS}） */
export type WashLabelVariant = 'regular' | 'option'

/**
 * 纸面单号 = 加工单号**去掉 `JG-` 前缀**（用户 2026-10-26 逐字「加工单号不要带 JG- 了，简约点」）。
 *
 * 🔴 **只改纸面显示，不改编号规则**：系统里的加工单号仍是 `JG-YYYYMMDD-NNNN`
 * （DB 唯一约束 / 按单号检索 / 扫码短链 / A4 加工单表头一律按原样）—— 去前缀是**排版取舍**，
 * 不是新编号。只剥**开头**那一个 `JG-`（大小写不敏感），其余形态原样返回
 * （空值由调用方按「缺值 ⇒ `—`」处理）。
 */
export function washLabelDocNo(processingOrderNo?: string | null): string {
  const raw = (processingOrderNo ?? '').trim()
  return raw.replace(/^JG-/i, '')
}

/** 主布用料 = 加工费米数（= 主布行米数，`processingMeters`）；面料米数仅作无额外用料时的回落 */
const METERS_LABELS = ['加工费米数', '面料米数']

/** 取工艺规格行的值（只按标签取，不重算 —— 格式化真值在 `craft-display`） */
function specValue(rows: CraftSpecRow[], ...labels: string[]): string {
  for (const label of labels) {
    const hit = rows.find((row) => row.label === label)
    if (hit) return hit.value
  }
  return ''
}

/** 宽高（= 窗宽 × 窗高；两边都必须是有限数才出 —— 半个尺寸没有意义）⇒ `3×2.75米` */
export function washLabelSize(width?: number | null, height?: number | null): string {
  const ok = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
  return ok(width) && ok(height) ? `${width}×${height}米` : ''
}

/**
 * 加工方式 = 工艺 · **加工费组合项** · 打开方式 · 定型（**值**一律取自 `craft-display` 的
 * 同一份格式化 + `processing-combo` 的同一份组合项，不重算）。
 *
 * ## 2026-10-26 用户裁定（issue #7833）—— 两条改动
 *
 * ① 「**把定高买宽和定宽买高的工艺规格信息不要展示在洗水唛上**」⇒ 不再印「加工类型」；
 * ② 「**打印的洗水唛中也需要体现加工费组合中的信息**」「加工单有超高倒幅…都没有体现出来」
 *    ⇒ 把 `processingItems[].name`（= 加工费组合键：韩褶 / 超高 / 超宽 / 倒幅 / 定型 …）
 *    **并入本行**，与工艺 / 打开方式 / 定型**同一行**印全 —— 不另起一行（纸上不重复同一名字，
 *    也省一行 11pt × 4.66mm 的高度）。
 *
 * 重名**只印一次**（`工艺=韩褶` 且组合项也有「韩褶」时）—— 顺序 = 「工艺 → 组合项 →
 * 打开方式 → 定型」，纸面读作 `韩褶 · 超高 · 倒幅 · 双开 · 定型`
 * （与参考工单「双开-韩褶-定型」同序可读）。
 *
 * 其中「是否定型」在纸面上按**行业措辞**收成「定型 / 不定型」—— 真实工单就是这么写的；
 * 单印一个「是」在纸面上读不出是哪个字段的「是」。**只映射展示形态，不改值本身**。
 *
 * 🔴 **定型的去重口径**（别改成"两处都印"）：开数 / 组合项里常同时带「定型」（它是加工费组合键的一项），
 * 而「是否定型」是工艺字段 —— 两者是**同一件事实的两个载体**。规则：
 * - 工艺字段**有值**（是/否）⇒ 组合项里的「定型 / 不定型」**不再重复印**，统一由末尾那个词表达
 *   （否则纸上会出现「定型 … 不定型」两个相反的词，恰恰来自同一张单的脏数据）；
 * - 工艺字段**缺值**（存量单）⇒ 组合项里的「定型」**照印**（它是被计价的加工项，不能因为工艺键缺失就吞掉）。
 */
export function washLabelCraftMode(item?: ProcessingOrderItem | null): string {
  const rows = craftSpecRows(item)
  const shaped = specValue(rows, '是否定型')
  const shapeWord = shaped === '是' ? '定型' : shaped === '否' ? '不定型' : ''
  // 加工费组合项（超高 / 超宽 / 倒幅 / 定型 …）：工艺字段已表达定型时，不重复印同义项
  const combos = processingComboNames(item).filter(
    (name) => !(shapeWord !== '' && (name === '定型' || name === '不定型')),
  )
  const parts = [specValue(rows, '工艺'), ...combos, specValue(rows, '打开方式'), shapeWord]
  const unique: string[] = []
  for (const part of parts) {
    const text = part.trim()
    if (text === '' || unique.includes(text)) continue
    unique.push(text)
  }
  return unique.join(' · ')
}

/** 接高布带另加面料米数（米，数字文本）；缺键 / 非正 ⇒ 空串 */
export function washLabelJoinBandExtra(item?: ProcessingOrderItem | null): string {
  const raw = (item ?? {}) as Record<string, unknown>
  const band = (raw.joinBand ?? raw.join_band) as Record<string, unknown> | undefined
  if (!band || typeof band !== 'object') return ''
  const extra = Number(band.extraMeters ?? band.extra_meters)
  return Number.isFinite(extra) && extra > 0 ? String(Number(extra.toFixed(3))) : ''
}

/** 单据附加信息行：`接高布带: 0.75米`（无接高布带 ⇒ 空串） */
export function washLabelJoinBandLine(item?: ProcessingOrderItem | null): string {
  const extra = washLabelJoinBandExtra(item)
  return extra === '' ? '' : `接高布带: ${extra}米`
}

/** 选项额外用料条目（V280：读通用快照，兼容旧 tieback）。 */
export function washLabelOptionExtraEntries(
  item?: ProcessingOrderItem | null,
): Array<{ label: string; extra: string }> {
  return readAutoRuleSnapshots(item)
    .map((snapshot) => {
      const extra = snapshot.extraMeters
      return {
        label: snapshot.style ?? '',
        extra:
          typeof extra === 'number' && Number.isFinite(extra) && extra > 0
            ? String(Number(extra.toFixed(3)))
            : '',
      }
    })
    .filter((entry) => entry.extra !== '' && entry.label !== '')
}

/** 绑带另加面料米数（第一条，旧调用兼容）；缺键 / 非正 ⇒ 空串 */
export function washLabelTiebackExtra(item?: ProcessingOrderItem | null): string {
  return washLabelOptionExtraEntries(item)[0]?.extra ?? ''
}

/** 单据附加信息行（旧调用兼容）：第一条 `选项: 0.4米` */
export function washLabelTiebackLine(item?: ProcessingOrderItem | null): string {
  const first = washLabelOptionExtraEntries(item)[0]
  return first ? `${first.label}: ${first.extra}米` : ''
}

/** 单据附加信息行（V280）：每个有额外用料的选项一行 `${label}: 0.4米` */
export function washLabelOptionExtraLines(item?: ProcessingOrderItem | null): string[] {
  return washLabelOptionExtraEntries(item).map((entry) => `${entry.label}: ${entry.extra}米`)
}

/**
 * 水洗唛「用料」= **只印主布用料**（2027-01-01 用户逐字「水洗唛上面不能展示总用料，
 * 只需要展示主布用料，额外用料都不要体现出来」，issue #11020）。
 *
 * 取值优先级（都取既有快照键，不重算米数）：
 * 1. `加工费米数`（`processingMeters` / `processing_meters` = 主布行米数 / 基础 T）—— 订单页写侧真值；
 * 2. 额外用料快照里的 `baseMeters`（接高布带 `joinBand.baseMeters` / 绑带等 `calcExtras[].base_meters`）
 *    —— 同一基础 T 的另一个载体，供缺 `processingMeters` 的存量快照；
 * 3. `面料米数`（`fabric_meters`）—— 仅当快照没有额外用料（此时总用料 = 主布用料）。
 *
 * 🔴 **不得再拼 `（布带…+绑带…）`**：额外用料不上水洗唛。额外用料仍由
 * `washLabelJoinBandLine` / `washLabelOptionExtraLines` 供单据附加行使用，本函数不读它们。
 */
export function washLabelMeters(item?: ProcessingOrderItem | null): string {
  const rows = craftSpecRows(item)
  const main = specValue(rows, '加工费米数')
  if (main !== '') return main
  const raw = (item ?? {}) as Record<string, unknown>
  const band = (raw.joinBand ?? raw.join_band) as Record<string, unknown> | undefined
  const bandBase = Number(band?.baseMeters ?? band?.base_meters)
  if (Number.isFinite(bandBase) && bandBase > 0) return `${Number(bandBase.toFixed(3))}米`
  for (const snapshot of readAutoRuleSnapshots(item)) {
    const base = snapshot.baseMeters
    if (typeof base === 'number' && Number.isFinite(base) && base > 0) {
      return `${Number(base.toFixed(3))}米`
    }
  }
  return specValue(rows, '面料米数')
}

/**
 * 特殊选项（真实工单的「加logo条 / 防翘扣 / 花边」那一类，如参考工单的
 * 「加logo条,防翘扣」）—— 单独成行，**不再**与备注合并（用户 2026-10-25 逐字
 * 「把特殊选项，备注也加上」：两者是不同来源的两种事实，合并后纸上分不出哪句是哪类）。
 */
export function washLabelSpecialOptions(item?: ProcessingOrderItem | null): string {
  // 🔴 纸面印**展示名**、不印落库键（issue #8007：展示归一「适用于全系统」）——
  // `余料带回-布` ⇒ `余料带回`；映射只在 `order-craft-fields.ts::specialOptionDisplayName` 一处，
  // 纸面与界面因此永远同一个词（各写一份归一 ⇒ 改一处另一处不会红）。
  return specialOptionDisplayOptions(washLabelSpecialOptionNames(item))
    .map((name) => tiebackDisplayName(name, item))
    .join('、')
}

/**
 * 快照里的特殊选项原文（camelCase 优先，兼容 snake_case；非字符串 / 空串剔除）。
 *
 * 🔴 纸面「特殊选项」行与**专属唛触发**读**同一条取值链**（issue #8002）：各写一份 ⇒
 * 纸上印着 `余料带回-布`、却不出余料唛（或反过来），而两边都不会红。
 */
export function washLabelSpecialOptionNames(item?: ProcessingOrderItem | null): string[] {
  const record = item as (ProcessingOrderItem & { special_options?: unknown }) | null | undefined
  const value = record?.specialOptions ?? record?.special_options
  if (!Array.isArray(value)) return []
  return value
    .filter((option): option is string => typeof option === 'string')
    .map((option) => option.trim())
    .filter((option) => option !== '')
}

/**
 * **特殊选项专属水洗唛**的类别（issue #8002，用户 2026-10-28 裁定）。
 *
 * 余料带回 / 绑带是**套级**要交还客户的实物（余料袋 / 绑带），而常规唛按部位出纸 ⇒
 * 这两样东西没有纸面身份。规则：**每套每个类别出 1 张**（不乘开数），抬头第二行标清
 * 属于哪个选项（副标题只印语义名 `余料带回` / `绑带`，2026-10-29 用户逐字「移除前面的成品定制」）。
 *
 * 用户 2026-10-28 逐字：「当成品帘选择这两个特殊选项时还需要额外打印水洗唛，每套成品帘打印一张，
 * 格式以我们系统中的位置，图中给你参考，只是需要标记清楚这个水洗唛是用于某个特殊选项的」
 * 「一套要么布要么纱，不会都勾，一套一张水洗唛」。
 *
 * 🔴 **选项名逐字对齐 ERP**（`SPECIAL_OPTIONS` / `routing.py` 的 join key）：差一个字 ⇒
 * 该选项永远不出专属唛，而**不会有任何东西变红**。`余料做绑带` / `余料做帘头` **不在册**
 * —— 它们不产生「要交还客户的那袋东西」。
 */
export interface WashLabelOptionGroup {
  /** 抬头副标题 = 语义名（余料带回 / 绑带 / 用户配置的其他选项名） */
  label: string
  /** 命中的落库 join key（布/纱派生族可为两个；非族成员为一个） */
  options: readonly string[]
}

export const WASH_LABEL_OPTION_GROUPS: readonly WashLabelOptionGroup[] = [
  { label: '余料带回', options: ['余料带回-布', '余料带回-纱'] },
  { label: '绑带', options: ['布绑带', '纱绑带'] },
]

export type WashLabelOptionLabel = string

/**
 * 该部位命中的专属唛类别（按给定类别顺序，0~N 个）。
 *
 * `optionGroups` 缺省 = 内置口径（余料带回 / 绑带）；生产设置里的
 * 「专属水洗唛」开关由调用方从租户目录读出后传入（issue #10393）。
 *
 * 同一个部位**可以同时**勾「余料带回-布」与「布绑带」（参考工单就是）⇒ 返回 2 个类别 = 2 张纸。
 */
export function washLabelOptionGroupsOf(
  item?: ProcessingOrderItem | null,
  optionGroups: readonly WashLabelOptionGroup[] = WASH_LABEL_OPTION_GROUPS,
): { label: WashLabelOptionLabel; options: string[] }[] {
  const names = washLabelSpecialOptionNames(item)
  const groups: { label: WashLabelOptionLabel; options: string[] }[] = []
  for (const group of optionGroups) {
    const hit = group.options.filter((option) => names.includes(option))
    if (hit.length > 0) {
      groups.push({ label: group.label, options: hit })
      continue
    }
    // 🔴 **额外认语义名**（`余料带回` / `绑带`，issue #8107）：落库键才是 join key，但 AI / 其它
    // 写入口可能直接写语义名 ⇒ 只认落库键会让那种数据**永远不出专属唛且没有任何东西变红**。
    if (names.includes(group.label)) groups.push({ label: group.label, options: [group.label] })
  }
  return groups
}

/**
 * 纸面抬头副标题：普通唛 = `成品定制`；专属唛 = **只印语义名** `余料带回` / `绑带`（2026-10-29 去前缀）
 * （用户 2026-10-28 选定：保留单据类型 + 一句话标清这张纸属于哪个特殊选项）。
 */
export function washLabelSubtitle(optionLabel?: string | null): string {
  const label = (optionLabel ?? '').trim()
  // 🔴 2026-10-29 追加口径（issue #8107，用户逐字「洗水唛的副标题 成品定制.余料带回 改成余料带回，
  // 移除前面的成品定制，余料带回 /绑带字体再加大加粗」）⇒ 专属唛副标题**只印语义名**
  // （`余料带回` / `绑带`）：那个词本身就是「这张纸是给哪个特殊选项的」标记，
  // `成品定制` 前缀只是重复身份、还白占字高。常规唛仍是 `成品定制`（一字未改）。
  return label === '' ? WASH_LABEL_COMPANY_SUBTITLE : label
}

/** 备注 = 快照备注（`processing_info.remark`，自由文本；缺值不渲染） */
export function washLabelRemark(item?: ProcessingOrderItem | null): string {
  return typeof item?.remark === 'string' ? item.remark.trim() : ''
}

/** 布料批次（快照键 `batchNo`；issue #10183 起三份单据也用它）—— 缺值 ⇒ 空串，占位由单据决定 */
export function washLabelBatchNo(item?: { batchNo?: unknown } | null): string {
  return typeof item?.batchNo === 'string' ? item.batchNo.trim() : ''
}

/**
 * 加工单快照行按 `itemId` 索引（= `order_items.id`）—— 三份单据 + 水洗唛**同一份**对齐逻辑。
 * 对不上 / 无快照 ⇒ 调用方按各单据缺值口径处理（不猜、不编造）。
 */
export function washLabelSnapshotIndex(
  items?: readonly ProcessingOrderItem[] | null,
): Map<string, ProcessingOrderItem> {
  const index = new Map<string, ProcessingOrderItem>()
  for (const row of items ?? []) {
    const id = (row as ProcessingOrderItem & { itemId?: string }).itemId
    if (id) index.set(id, row)
  }
  return index
}

/**
 * **褶法** = 是否采用韩褶公式 + 韩褶的折数（**一个字段**，用户 2026-10-26 逐字
 * 「要体现出是否采用的韩褶公式以及韩褶的折数，用一个字段表示即可」）。
 *
 * 取值（**只读既有键、不重算**）：
 * - `韩褶公式`（褶数法，`calc` 侧产 `pleat_count`）⇒ `韩褶公式 52折`；折数缺失 ⇒ `韩褶公式`（**不编数**）
 *   🔴 2026-10-26 用户逐字「打印的褶法中的韩褶改成韩褶公式+折数，现在是缺了公式这两个字」⇒ 值里
 *   **必须带「公式」二字**（改前只印「韩褶 52折」—— 读不出这是「用了韩褶公式」还是「这道帘叫韩褶」）。
 * - `褶倍数公式`（倍数法）⇒ `倍数法`
 * - 两者都判不出来（老快照缺 `formula_text` 且无 `pleat_count`）⇒ **空串**（该行不印，不猜）
 *
 * 🔴 **为什么按 `formula_text` 前缀判**：加工单快照的算料输出键族（`ProcessingOrderService` 的
 * `CALC_OUTPUT_SNAPSHOT_KEYS`）里**没有** `formula`（`pleat|fullness`）这个键，只有
 * `formula_text` + `pleat_count`。而 `formula_text` 本身是算料引擎产出的**可读公式串**
 * （`韩褶公式：…` / `褶倍数公式：…`），纸面原本就印它 ⇒ 判它没有引入第二份真值。
 * `pleat_count` 只在褶数法产出（倍数法无褶数）⇒ 拿它兜底，老快照也能判出「韩褶」。
 *
 * 字段名为何叫「褶法」：它既不是纯折数（还有「是否韩褶公式」这一层），
 * 也不是纯算法名（纸上要给车间看折数）⇒ 取「褶的做法」这一层语义，纸面上读作
 * `褶法 韩褶公式 52折` / `褶法 倍数法`。
 */
/** 正整数读取口（容忍 JSON 里以字符串承载的数字；与 `craft-display` 的 `numeric()` 同口径） */
function positiveInt(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null
}

/**
 * 褶法的**取值源**（issue #10166）：水洗唛读加工单快照（`formula_text` / `pleat_count`），
 * 销售单 / 报价单只有订单行 `processingInfo`（`formulaText` / `pleat_count`）⇒ 两个键名
 * 都登记，调用方不各自翻译（第二处翻译 = 改一处另一处静默不一致）。
 */
export interface WashLabelPleatSource {
  formula_text?: unknown
  formulaText?: unknown
  pleat_count?: unknown
}

export function washLabelPleats(item?: WashLabelPleatSource | null): string {
  const formulaText =
    (typeof item?.formula_text === 'string' ? item.formula_text.trim() : '') ||
    (typeof item?.formulaText === 'string' ? item.formulaText.trim() : '')
  const count = positiveInt(item?.pleat_count)
  if (formulaText.startsWith('褶倍数')) return '倍数法'
  if (formulaText.startsWith('韩褶') || count !== null) {
    // 「公式」二字不可省（用户 2026-10-26）：它说的是**用了哪种算料公式**，不是帘的品种名
    return count !== null ? `韩褶公式 ${count}折` : '韩褶公式'
  }
  return ''
}

/**
 * 一张水洗唛**印几份** = 该商品的「打开方式」开数（`openCount`：1 单开 / 2 双开 / 3 三开 / 4 四开）。
 *
 * 用户 2026-10-26 逐字：「如果订单是双开的要打印两份，单开的要打印1份，三开打印3份，4开打印4份，
 * 这个都要在打印预览中默认设置好」。
 *
 * 🔴 **份数口径只有这一处**：系统打印（`TaskCardPrint` 逐张展开）与蓝牙直连
 * （`toWashLabelInputs` 展开）都读它 —— 各写一份 ⇒ 两条通道出纸张数会不一样。
 * 开数是**正整数**不是固定枚举（issue #4387）⇒ 表外开数如实 N 份；缺值 / 非法值 ⇒ 1 份。
 */
export function washLabelCopies(item?: ProcessingOrderItem | null): number {
  // 开数在订单侧是数字；存量/透传也可能以字符串承载（与 `craft-display` 的数字容忍同口径）
  return positiveInt(item?.openCount) ?? 1
}

/**
 * 纸面**抬头**：企业名 + 副标题（用户 2026-10-25 裁定照参考工单的
 * 「亿家纺织 / 成品定制」形态加抬头）。企业名缺值 ⇒ **整块不渲染**（不印空行、
 * 不印「未设置」—— 纸面是给客户看的）。
 */
export const WASH_LABEL_COMPANY_SUBTITLE = '成品定制'

export function washLabelCompanyName(companyName?: string | null): string {
  return typeof companyName === 'string' ? companyName.trim() : ''
}

/**
 * 水洗唛抬头取值链（issue #10797）：**客户专属 title → 当前单据抬头 → 企业名称**。
 * 空值跳过（不印空行、不编造）；纸面只印最终那一行，不出现任何「客户专属」提示或标注。
 * 三条打印通道（系统打印 / 蓝牙直连 / 打印站）共用这一处口径。
 */
export function washLabelCompanyTitle(...candidates: Array<string | null | undefined>): string {
  for (const candidate of candidates) {
    const name = washLabelCompanyName(candidate)
    if (name !== '') return name
  }
  return ''
}

export interface WashLabelRowsInput {
  /** 部位（= 商品行）；`null` ⇒ 不出任何行（调用方另出占位，不在这里编造） */
  position?: ProductionPosition | null
  /** 与 `position.order_item_id` 对齐的加工单快照行 */
  item?: WashLabelItemWithProductCode | null
  /** 套序（1 起）：走 `groupBySet`，**与进度表同一份**口径 */
  setNo?: number
  setCount?: number
  /** 加工单公共属性（**每张**标签都呈现） */
  customerName?: string | null
  /** 纸面抬头：企业名（缺值 ⇒ 抬头块整块不渲染） */
  companyName?: string | null
  /** 加工单号（纸面第一行的「单号」；issue #7833 起取代 17 位订单号） */
  processingOrderNo?: string | null
  /**
   * 纸面变体（issue #8107，缺省 `regular`）：
   * - `regular` = 常规唛 ⇒ 全部行（{@link WASH_LABEL_ROW_KEYS}）；
   * - `option` = 特殊选项专属唛（余料带回 / 绑带）⇒ **只保留** {@link WASH_LABEL_OPTION_ROW_KEYS}
   *   （客户 / 安装小区 / 安装位置 / 套序 / 货号 / 颜色 / 门幅 / 宽高 / 工艺 / 特殊选项 = 10 行 + 底部二维码）。
   *
   * 🔴 **取值仍走下面同一套 `push()` 链**：变体只决定「印哪几行」，不另写推导
   * （另写一份 = 同一字段两处口径，改一处另一处不会红）。
   */
  variant?: WashLabelVariant
}

/**
 * 部位 ⇒ 纸面**有序行清单**（两条打印通道的唯一内容真值）。
 *
 * 缺值不渲染：没有对应快照行 / 没有该键 ⇒ 该行**不出现**（纸面不出现 `undefined` / `null` / `NaN`）。
 * 例外两类，**都必须带上语义**、不许并成一句「缺值就不印」：
 * - **单号**：它是「这张纸是给谁的」的最小可读集合，缺值如实出 `—`（不编造）；
 * - **布料批次**（issue #7872）：只有**快照行在**时才谈得上「这一行没被指派批次」⇒ 如实出 `—`
 *   （`undefined` = 未指派 ≠「本系统没有这个字段」）；**没有快照行**时整行不出现 ——
 *   否则会把「读不到这一行」冒充成「未指派」。
 */
export function washLabelRows(input: WashLabelRowsInput): WashLabelRow[] {
  const position = input.position ?? null
  if (!position) return []

  const rows: WashLabelRow[] = []
  /**
   * 🔴 判空看的是**值**、不是拼好的整行 —— 只有「整行 trim 后为空」才算缺值，会把
   * `宽高 ` / `用料 ` 这种**只剩前缀**的空壳行印到纸面上（缺值不渲染是硬口径）。
   */
  const push = (key: WashLabelRowKey, value: string, prefix = '') => {
    const trimmed = (value ?? '').trim()
    if (trimmed === '') return
    // 🔴 行格式 = `A: B`（用户 2026-10-26 逐字「格式都改成 A: B，现在是缺了中间的：」）——
    // 前缀与值之间必须有冒号；无前缀行（加工方式 = 值本身）原样印，不凭空造一个标签。
    rows.push({ key, text: prefix === '' ? trimmed : `${prefix}: ${trimmed}` })
  }

  // 🔴 单号 = **第一行**（2026-10-26 用户逐字「把订单号放到第一行，客户那一行上面」；
  // issue #7833 起印**加工单号**：17 位订单号退出纸面，用户选定「只留加工单号，删掉订单行」）。
  // 缺值如实出 `—`（它是「这张纸是给谁的」的最小可读集合之一，不编造、也不留空行）。
  // issue #7839：纸面**去 `JG-` 前缀**（`JG-20261026-8172` ⇒ `20261026-8172`，用户「简约点」）。
  push('docNo', washLabelDocNo(input.processingOrderNo) || '—', '单号')

  push('customer', input.customerName ?? '', '客户')

  const setNo = Number.isFinite(input.setNo) ? Number(input.setNo) : 1
  const setCount = Number.isFinite(input.setCount) ? Number(input.setCount) : 1
  push('setNo', `第 ${setNo} 套 / 共 ${setCount} 套`)

  // 🔴 纸面标签 = 「帘种」（用户 2026-10-26 逐字「再加个帘种，放到货号下面」）：值仍取
  // `position_kind`（服务端由快照 `curtainType` 派生，见 `ProcessingOrderService`）——
  // 缺值时回落到快照 `curtainType`（同一条取值链，不另做推导）。
  push('positionKind', position.position_kind || (input.item?.curtainType ?? ''), '帘种')

  // 🔴 商品名称（件名）**已退场**（issue #7776，用户 2026-10-25 逐字「移除商品名称展示」）。
  // 🔴 常规唛「货号」行保持 #7872 口径不变（2026-12-22 用户裁定成品帘水洗唛已是最优解，不要动）：
  //    行键 `color`、文案「货号」、值仍是 `colorName`。
  // 专属唛（issue #10437）才把两件事拆开：`货号` = 商品货号 `productCode`（`products.sku_code`；
  //    不是 SKU 组合码 `item.sku`，issue #7636 口径不变），`颜色` = `colorName`（如 `米白`）。
  const isOption = input.variant === 'option'
  const productCodeValue = input.item?.productCode
  const productCode = typeof productCodeValue === 'string' ? productCodeValue.trim() : ''
  if (isOption) push('productCode', productCode, '货号')
  const colorName = typeof input.item?.colorName === 'string' ? input.item.colorName.trim() : ''
  push('color', colorName, isOption ? '颜色' : '货号')

  // 安装去向（用户 2026-10-26：水洗唛 / 成品出库单 / 入库标签都要有）—— 只印，不参与算料/计价/派工。
  push('installCommunity', input.item?.installCommunity ?? '', '安装小区')
  push('installRoom', input.item?.installRoom ?? '', '安装位置')

  // 门幅：快照落的是 SKU 原串（`2.8米` / `2.8` 两种形态都有）⇒ 只补单位、不改数值（缺值不渲染）
  const doorWidth = typeof input.item?.doorWidth === 'string' ? input.item.doorWidth.trim() : ''
  push('doorWidth', /^[0-9.]+$/.test(doorWidth) ? `${doorWidth}米` : doorWidth, '门幅')

  push('meters', washLabelMeters(input.item), '用料')
  push('size', washLabelSize(position.width, position.height), '宽高')
  // 🔴 「加工方式」前缀已退场（2026-10-26 用户逐字「加工方式这几个字可以移除」）——
  // 只印值（`韩褶 · 超高 · 倒幅 · 双开 · 定型`），形态同参考工单的「双开-韩褶-定型」。
  push('craft', washLabelCraftMode(input.item))
  // 褶法 = 是否韩褶公式 + 折数（同一个字段；2026-10-26 用户裁定）
  // 🔴 2026-10-26 用户逐字「褶法：去掉，只保留后面的文字，和工艺一样，一行展开内容即可」
  // ⇒ 不印「褶法」前缀（形态同上一条「加工方式」），值整行展开、不折叠。
  push('pleats', washLabelPleats(input.item))

  // 🔴 交期行**已退场**（2026-10-26 用户逐字「移除交期字段」）。
  push('specialOptions', washLabelSpecialOptions(input.item), '特殊选项')
  push('remark', washLabelRemark(input.item), '备注')

  // 🔴 布料批次 = **末行**（issue #7872，用户 2026-10-26 逐字「再加一个布料批次号，放在最下面，
  // 布料批次：xxx」）：值 = 快照键 `batchNo`（`stampAssignedBatches` 派工指派批次时写入；
  // 与加工单 A4 纸面「批号」列**同一份真值**，本模块不另算）。
  // 缺值口径分两种（不是一回事，别合并）：
  // - **快照行在、`batchNo` 缺** = 该行**未指派批次** ⇒ 如实印 `—`
  //   （`frontend/admin-web/src/types/index.ts` 的 `ProcessingOrderItem.batchNo` 已登记该口径）；
  // - **没有快照行**（`item` 为 null / 对不上 `itemId`）⇒ 整行**不出现**（与其它快照派生行同一条
  //   「对不上就不猜」契约；印 `—` 会把「读不到」冒充成「未指派」）。
  if (input.item) {
    const batchNo = typeof input.item.batchNo === 'string' ? input.item.batchNo.trim() : ''
    push('batchNo', batchNo === '' ? '—' : batchNo, '布料批次')
  }

  // 🔴 算料公式（褶倍公式）**已退场**（issue #7776，用户 2026-10-25 逐字「移除褶倍公式字段展示」）。

  // 行序是纸面契约：即使某几行缺席，剩下的也必须按 `WASH_LABEL_ROW_KEYS` 排。
  // 🔴 issue #8107 / #10437：专属唛只保留 `WASH_LABEL_OPTION_ROW_KEYS`（客户 / 安装小区 / 安装位置 /
  //    套序 / 货号 / 颜色 / 门幅 / 宽高 / 工艺 / 特殊选项）——
  //    判定点在本模块（渲染器自己挑行 = 第二份行集合口径）。
  const kept = isOption ? new Set<WashLabelRowKey>(WASH_LABEL_OPTION_ROW_KEYS) : null
  const order = new Map(
    (isOption ? WASH_LABEL_OPTION_ROW_KEYS : WASH_LABEL_ROW_KEYS).map((key, index) => [key, index]),
  )
  return rows
    .filter((row) => kept === null || kept.has(row.key))
    .sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0))
}

/** 直连通道一张标签要打的东西（= 有序行 + 底部二维码） */
export interface WashLabelInput {
  /** 二维码内容（该部位自己的 `scan_url ?? part_token`）；`null` ⇒ **不画假码**（出占位框） */
  qrValue: string | null
  /** 纸面抬头：企业名（缺值 ⇒ 抬头块整块不渲染；副标题见 {@link washLabelSubtitle}） */
  companyName?: string
  /** 专属唛标记（`余料带回` / `绑带`）；缺省 / `null` = 普通唛（副标题 = `成品定制`） */
  optionLabel?: WashLabelOptionLabel | null
  /**
   * 该张的**纸型**（issue #8107：两种纸长 = 两种标签纸）——
   * 常规唛 {@link WASH_LABEL_REGULAR_MEDIA}（50×150）、专属唛 {@link WASH_LABEL_OPTION_MEDIA}（50×120）。
   * 缺省 = 常规唛那张（位图通道据此取纸高，不再一律读常量）。
   */
  media?: PrintMediaId
  /** 正文行（有序，来自 {@link washLabelRows}） */
  rows?: WashLabelRow[]
  /** 缺码时的占位文案（默认「待生成」） */
  qrPlaceholderHint?: string
}

/**
 * 常规唛的纸型（真值源 = 介质矩阵 `label-50x140`）—— 两条通道同读这一份。
 */
export const WASH_LABEL_REGULAR_MEDIA: PrintMediaId = 'label-50x140'

/**
 * **专属唛**（余料带回 / 绑带）的纸型：`label-50x110-option`
 * （issue #8107 立 50×100 → #8163 收到 50×80 → **#10437 补字段后收到 50×110；#10534 底部 +1cm 后 50×120**）。
 *
 * 2026-12-22（issue #10437）：补充客户 / 套序 / 安装小区 / 安装位置 / 货号 / 颜色后
 * 共 10 行 + 二维码 ⇒ 50×80 装不下（内容 81.44mm > 可用 64mm）⇒ 纸长回到 **110mm**
 * （#10437 留白 8/8、可用 94mm；#10534 后为 50×120、留白 8/18、可用 94mm）；常规唛 #10534 后为 50×150。两种纸长 = 两种标签纸。
 */
export const WASH_LABEL_OPTION_MEDIA: PrintMediaId = 'label-50x110-option'

/**
 * 水洗唛的**出纸身份**（issue #8002）—— 两条打印通道（系统打印 / 免驱动直连）都读它：
 * 普通唛 = 部位 × 开数；专属唛 = **每套每类别 1 张**（不乘开数），紧跟本套常规唛之后
 * （issue #8074：每套连续，不整体追加到最后）。
 *
 * 🔴 **张数 / 张序 / 副标题只有这一处**：`TaskCardPrint` 与 `toWashLabelInputs` 各算一份 ⇒
 * 两条通道出纸张数不一样（#6656 的老病），而没有任何判据会因此变红。
 */
export interface WashLabelSheet {
  /** 部位（= 商品行）；`null` 只出现在系统打印的空态占位纸上 */
  position: ProductionPosition | null
  /** 与 `position.order_item_id` 对齐的快照行 */
  item?: WashLabelItemWithProductCode
  setNo: number
  setCount: number
  /** 专属唛类别；普通唛 = `null` */
  optionLabel: WashLabelOptionLabel | null
  /** 纸面变体（issue #8107）：常规唛 = `regular`、专属唛 = `option`（渲染器据此挑行，不自己判） */
  variant: WashLabelVariant
  /** 该张的**纸型**（issue #8107）：常规唛 50×150、专属唛 50×120 —— 两条通道同读这一份 */
  media: PrintMediaId
  /** 抬头副标题（普通唛 = `成品定制`；专属唛 = 语义名本身 `余料带回` / `绑带`） */
  subtitle: string
  /** 码 = `scan_url ?? part_token`；两者都没有 ⇒ `null`（不画假码） */
  qrValue: string | null
}

/** 订单明细里水洗唛只取的两个键（`OrderItem` 详情响应同时满足） */
export interface WashLabelOrderItemIdentity {
  /** `order_items.id` —— 与快照行 `itemId` / 部位 `order_item_id` 对齐 */
  id?: string
  /** 商品货号（`products.sku_code`；不是 SKU 组合码） */
  skuCode?: string
}

/**
 * 给加工单快照行补「商品货号」（issue #10437）：快照目前不落 `productCode` ⇒
 * 按 `itemId` 从订单详情的 `OrderItem.skuCode` 读取时补齐（存量 / 新单同一口径，
 * 与工人屏「货号」同源，issue #7636）；已有 `productCode` 的行原样保留，
 * 找不到对应订单行 ⇒ 不补、不猜（不拿 `item.sku` 组合码冒充）。
 */
export function washLabelItemsWithProductCodes(
  items: readonly WashLabelItemWithProductCode[] | null | undefined,
  orderItems: readonly WashLabelOrderItemIdentity[] | null | undefined,
): WashLabelItemWithProductCode[] {
  const codeByItemId = new Map<string, string>()
  for (const orderItem of orderItems ?? []) {
    const id = typeof orderItem.id === 'string' ? orderItem.id.trim() : ''
    const code = typeof orderItem.skuCode === 'string' ? orderItem.skuCode.trim() : ''
    if (id !== '' && code !== '') codeByItemId.set(id, code)
  }
  return (items ?? []).map((item) => {
    if (typeof item.productCode === 'string' && item.productCode.trim() !== '') return item
    const itemId = typeof item.itemId === 'string' ? item.itemId.trim() : ''
    const code = itemId === '' ? undefined : codeByItemId.get(itemId)
    return code ? { ...item, productCode: code } : item
  })
}

export interface WashLabelSheetsInput {
  positions?: ProductionPosition[] | null
  items?: WashLabelItemWithProductCode[] | null
  /** 订单明细：按 `itemId → skuCode` 补齐快照行缺的 `productCode`（issue #10437；可缺省） */
  orderItems?: readonly WashLabelOrderItemIdentity[] | null
  /** 租户级专属唛类别（生产设置 → 特殊选项）；缺省 = 内置口径 */
  optionGroups?: readonly WashLabelOptionGroup[] | null
}

/**
 * 加工单 ⇒ **逐张出纸清单**（单一处映射：系统打印与免驱动直连都走它）。
 *
 * - 常规唛：每个部位 × 开数（{@link washLabelCopies}，2026-10-26 用户裁定「双开打两份」）；
 * - 专属唛（{@link WASH_LABEL_OPTION_GROUPS}）：每个命中部位 × 每个类别 **1 张**
 *   —— 用户 2026-10-28「每套成品帘打印一张」；一套只会勾布或纱之一 ⇒ 常规情形 = 每套每类别 1 张，
 *   同一套两类都勾（参考工单）= 2 张。数据里两个部位都勾了同一类别 ⇒ 出 2 张（不合并、不静默丢）；
 * - 张序 = **每套连续**（issue #8074，用户 2026-10-29 逐字「每套连续排版，不要拆开」）：
 *   套序升序；每套先本套常规唛（部位序 × 开数）、再本套专属唛。入参 `positions` 可能套间交叉
 *   （读面按 `position_name` 排序，多套同名部位会交错）⇒ 本函数**不假设**入参已按套连续；
 * - 套序走 `groupBySet`（与进度表 / 系统打印**同一份**实现）；
 * - 0 个部位 ⇒ 空数组（**不造占位**：直连入口据此禁用，不是打一张空白纸）。
 */
export function washLabelSheets(input: WashLabelSheetsInput = {}): WashLabelSheet[] {
  const positions = input.positions ?? []
  const setViews = groupBySet(positions)
  /** 快照行按 `itemId` 索引（= `order_items.id` 主键，也是 `position.order_item_id` 的来源） */
  const itemsById = new Map<string, WashLabelItemWithProductCode>()
  for (const item of washLabelItemsWithProductCodes(input.items, input.orderItems)) {
    const id = (item as WashLabelItemWithProductCode & { itemId?: string }).itemId
    if (id) itemsById.set(id, item)
  }

  /** 按套聚合：每套两个桶（常规 / 专属），出纸时套内常规在前 —— 同套的纸必须连续 */
  const bySet = new Map<number, { regular: WashLabelSheet[]; optionLabels: WashLabelSheet[] }>()
  positions.forEach((position, index) => {
    const item = position.order_item_id ? itemsById.get(position.order_item_id) : undefined
    const setView = setViews[index]
    const setNo = (setView?.setIndex ?? 0) + 1
    const setCount = setView?.setCount ?? 1
    const qrValue = position.scan_url ?? position.part_token ?? null
    // 专属件码（V260 / issue #10438）：专属唛必须用自己那一行的码；后端已下发 option_codes
    // （空数组 = 没有可用专属码）时**不得**回落成品唛码 —— 宁可出占位，也不印一张指向成品工序的假专属唛。
    const optionCodes = Array.isArray(position.option_codes) ? position.option_codes : null
    const optionQrValue = (label: string): string | null => {
      if (optionCodes === null) return qrValue // 旧后端（无该键）兼容
      const hit = optionCodes.find((code) => code?.label === label)
      return hit ? (hit.scan_url ?? hit.part_token ?? null) : null
    }
    const base = { position, item, setNo, setCount, qrValue }
    let bucket = bySet.get(setNo)
    if (!bucket) {
      bucket = { regular: [], optionLabels: [] }
      bySet.set(setNo, bucket)
    }
    // 常规唛：份数 = 开数（两条通道读**同一个**函数，不各算一份）
    for (let copy = 0; copy < washLabelCopies(item); copy += 1) {
      bucket.regular.push({
        ...base,
        optionLabel: null,
        variant: 'regular',
        media: WASH_LABEL_REGULAR_MEDIA,
        subtitle: WASH_LABEL_COMPANY_SUBTITLE,
      })
    }
    // 专属唛：每套每类别 1 张，**不随开数翻倍**；纸型 = 短纸（issue #8107）
    for (const group of washLabelOptionGroupsOf(item, input.optionGroups ?? undefined)) {
      bucket.optionLabels.push({
        ...base,
        qrValue: optionQrValue(group.label),
        optionLabel: group.label,
        variant: 'option',
        media: WASH_LABEL_OPTION_MEDIA,
        subtitle: washLabelSubtitle(group.label),
      })
    }
  })
  // 套序升序（= `groupBySet` 的首次出现序，与纸面「第 N 套 / 共 M 套」同一个数）
  return [...bySet.entries()]
    .sort(([left], [right]) => left - right)
    .flatMap(([, bucket]) => [...bucket.regular, ...bucket.optionLabels])
}

export interface WashLabelSource {
  /** 纸面抬头的企业名（调用方从 `useCompanyName()` 取；缺值 ⇒ 抬头不渲染） */
  companyName?: string | null
  /** 单号 = 加工单号（issue #7833：17 位订单号退出纸面） */
  processingOrderNo?: string | null
  customerName?: string | null
  positions?: ProductionPosition[] | null
  items?: WashLabelItemWithProductCode[] | null
  /** 订单明细：按 `itemId → skuCode` 补齐快照行缺的 `productCode`（issue #10437；可缺省） */
  orderItems?: readonly WashLabelOrderItemIdentity[] | null
  /** 租户级专属唛类别（生产设置 → 特殊选项）；缺省 = 内置口径 */
  optionGroups?: readonly WashLabelOptionGroup[] | null
}

/**
 * 加工单 ⇒ 直连通道的**逐张**输入（**单一处**映射：页面与测试都走它，不各写一份）。
 *
 * - 码 = `scan_url ?? part_token`，两者都没有 ⇒ `null`（**不画假码**，与 `TaskCardPrint` 同口径）
 * - 张数 / 张序 / 副标题全部来自 {@link washLabelSheets}（与系统打印**同源**）
 * - 0 个部位 ⇒ 空数组（**不造占位**：直连入口据此禁用，不是打一张空白纸）
 */
export function toWashLabelInputs(source: WashLabelSource = {}): WashLabelInput[] {
  return washLabelSheets({
    positions: source.positions,
    items: source.items,
    orderItems: source.orderItems,
    optionGroups: source.optionGroups,
  }).map((sheet) => ({
    qrValue: sheet.qrValue,
    companyName: washLabelCompanyName(source.companyName) || undefined,
    optionLabel: sheet.optionLabel,
    // 纸型跟着**这张纸**走（issue #8107 / #8163 / #10437）：专属唛 = label-50x110-option，常规唛 = label-50x140
    media: sheet.media,
    qrPlaceholderHint: undefined,
    rows: washLabelRows({
      position: sheet.position,
      item: sheet.item,
      setNo: sheet.setNo,
      setCount: sheet.setCount,
      customerName: source.customerName,
      processingOrderNo: source.processingOrderNo,
      // 行集合（专属唛 10 行 / 常规唛 15 行）由内容模块的 `sheet.variant` 决定，渲染器不自己挑
      variant: sheet.variant,
    }),
  }))
}
