/**
 * 下单页「算料试算」的**纯函数半边**（issue #4434 · 前置 #4421）。
 *
 * 拆出来的理由：判据要能**脱离页面**断言「参数不全 ⇒ 不发请求」「非韩褶 ⇒ 不发请求」
 * 这两条 fail-closed 行为 —— 埋在 `useEffect` 里就只能靠集成测试碰运气。
 *
 * ⚠️ **本文件不含任何算料公式**：用料米数由算料引擎（ai-agent）算，前端只负责
 * 「凑齐入参」与「渲染后端给的公式串」。在前端复制 0.25/2.0 这类常量 = **第二份算料逻辑**
 * （同族纪律见 `ProductionOperationQtyClient` 的「Java 侧不复制第二份算料逻辑」）。
 */

import type { CraftCalcParams, CraftCalcPlan } from './api'
import type { CraftCalcConfig } from '@/types'
import { SPECIAL_OPTIONS, type CraftSpecInput } from './order-craft-fields'

/** 用料来源（真值源 §8：褶数/用料**必须带来源**，防止多渠道不一致） */
export const METERS_SOURCE_FORMULA = '公式计算'
export const METERS_SOURCE_MANUAL = '人工指定'

/**
 * **人工加接宽的缺口上限**（米）—— 契约 #5200 §三 R1（接宽最多 0.1 米）。
 * ⚠️ 2026-12-24 裁定：接高是用户自定义高度，**没有上限**（见 {@link joinHeightGapOf}）。
 *
 * ⚠️ **权威判定在服务端**（超限 ⇒ 422 fail-closed）；本常量只用于**就地报错**：
 * 超限 ⇒ **不发该键**（fail-closed，**不静默截断成 0.1** —— 截断 = 替商家改了一个他没输入的缺口）。
 * ⚠️ 这不是算料公式：接高/接宽**不参与算料**（R2：不另买布、不改米数）⇒ 前端持有它不构成第二份口径。
 */
export const JOIN_GAP_MAX_METERS = 0.1

/** 人工加 / 改的推导项（issue #5202 · 裁定 4/6）：`undefined` = 由推导决定 */
export interface CraftPlanOverrides {
  /** 人工覆盖拼次（0~3；R5：不发明「拼4次」） */
  spliceTimes?: number
  /** 人工加接高（米，`> 0` 即可、无上限） */
  joinHeightM?: number
  /** 人工加接宽缺口（米，`0 < x ≤ JOIN_GAP_MAX_METERS`） */
  joinWidthM?: number
}

/**
 * 人工加接宽的**合法性**（`0 < x ≤ 0.1`）—— 越界 / 非数 / 缺省 ⇒ `null`（**不发该键**）。
 *
 * ⚠️ 与 {@link JOIN_GAP_MAX_METERS} 的分工：本函数管**请求面**（宁可不发也不发一个必然 422 的值），
 * 页面管**告知面**（就地报错说清是「超限」而不是静默丢掉商家输入）。
 */
export function joinGapOf(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0 || value > JOIN_GAP_MAX_METERS) return null
  return value
}

/**
 * **人工接高**的合法性（2026-12-24 用户裁定：接高是用户自定义高度、没有固定标准）：
 * 只要 `> 0` 即可、**无上限**。接宽仍走 {@link joinGapOf}（0.1 米上限）。
 */
export function joinHeightGapOf(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) return null
  return value
}

/**
 * 候选键 → **可读方案名**（只做展示）。权威枚举表在算料引擎 `curtain_calc.derive_plan()`
 * （键名冻结于契约 #5200 §三）；未登记的键**原样显示键名**（不编中文名 = 不造第二份枚举）。
 */
export const CRAFT_PLAN_CANDIDATE_LABELS: Record<string, string> = {
  fixed_height: '定高买宽',
  fixed_height_join_height: '定高买宽 + 接高',
  fixed_width: '倒幅（定宽买高）',
  fixed_width_join_width: '倒幅 + 接宽',
  fixed_width_join_height: '倒幅 + 接高',
}

/** 候选方案名（见 {@link CRAFT_PLAN_CANDIDATE_LABELS}） */
export function craftPlanCandidateLabel(key: unknown): string {
  const k = typeof key === 'string' ? key : ''
  return CRAFT_PLAN_CANDIDATE_LABELS[k] ?? k
}

/**
 * 引擎 `plan.reason` 里的**候选键**（英文枚举）⇒ 与候选清单**同一份**中文名。
 *
 * 为什么必须在展示层换（2026-09-30 用户逐字「这里的 `fixed_height`，用中文术语，不要用英文」）：
 * 键名冻结于契约 #5200 §三（跨语言**机器**契约，只由算料引擎产出）—— 中文名是**展示**语义，
 * 单一真值源就是上面的 `CRAFT_PLAN_CANDIDATE_LABELS`（不在后端另造一份⇒两处会漂移）。
 * 长键优先（`fixed_height_join_height` 不得被 `fixed_height` 截断）；未登记的键原样留着
 * （不编中文名 = 不造第二份枚举）。
 */
export function craftPlanReasonText(reason: unknown): string {
  if (typeof reason !== 'string') return ''
  return Object.keys(CRAFT_PLAN_CANDIDATE_LABELS)
    .sort((a, b) => b.length - a.length)
    .reduce((text, key) => text.split(key).join(CRAFT_PLAN_CANDIDATE_LABELS[key]), reason)
}

/**
 * 拼接的**展示文案**（契约 #5200 §三 R5）：`1/2/3` ⇒ 服务端给的选项名 `拼1次`/`拼2次`/`拼3次`；
 * `0` ⇒ 不拼接；`≥ 4` ⇒ **数字 + 需人工处理**（**不得发明「拼4次」**这个选项名 —— 它不存在）。
 */
export function craftPlanSpliceText(
  plan: Pick<CraftCalcPlan, 'splice_times' | 'splice_option'> | null | undefined
): string {
  const times = Number(plan?.splice_times ?? 0)
  if (!Number.isFinite(times) || times <= 0) return '不拼接'
  const option = typeof plan?.splice_option === 'string' ? plan.splice_option.trim() : ''
  if (option !== '') return option
  if (times >= 4) return `拼接 ${times} 次（系统未登记该拼次选项，需人工处理）`
  return `拼${times}次`
}

/**
 * **R4**：出现拼接（`splice_times ≥ 1`）时款式只能是单色（用户裁定 1「如果出现要拼几次的情况，那只能单色」）。
 *
 * ⚠️ 本函数只回答「有没有冲突」，**不替商家改款式**（裁定 6 + R4：显式冲突告知，不静默改选择）；
 * 款式真值的比较留在页面（`STYLE_MIXED` 的唯一来源是 `lib/order-craft-fields.ts`）。
 */
export function craftPlanHasSplice(
  plan: { splice_times?: number | null } | null | undefined
): boolean {
  const times = Number(plan?.splice_times ?? 0)
  return Number.isFinite(times) && times >= 1
}

/**
 * **项级来源**（issue #5287 ①b · 用户裁定**甲**＝「把人工指定 / 系统推导标到**每一项**」）。
 *
 * 判据 = **该键有没有真的发给引擎**：本模块唯一的凑参出口是 {@link craftCalcParamsOf}，
 * 而它**只带人工值**（加工类型带 `cuttingModeOverride`、拼次/接高/接宽带 `planOverrides`）
 * ⇒ 「键在 `params` 里出现」⇔「引擎收到的 `cutting_mode_sent` / `splice_times_sent` /
 * `join_height_m_sent` / `join_width_m_sent` 为真」。
 *
 * ⚠️ **不许**在页面里另写一份「商家点没点过这一项」的判断：那一份判据必然会与请求面漂开
 * （页面说人工指定、引擎却从没收到该键 —— 正是 #5287 ① 的形态）。
 */
export type CraftPlanItemSource = 'manual' | 'derived'
export const CRAFT_PLAN_SOURCE_MANUAL = '人工指定'
export const CRAFT_PLAN_SOURCE_DERIVED = '系统推导'

export function craftPlanSourceText(source: CraftPlanItemSource): string {
  return source === 'manual' ? CRAFT_PLAN_SOURCE_MANUAL : CRAFT_PLAN_SOURCE_DERIVED
}

/** 四个**可人工改**的推导项，各自的来源（顺序稳定：加工类型 → 拼次 → 接高 → 接宽） */
export interface CraftPlanItemSources {
  cuttingMode: CraftPlanItemSource
  spliceTimes: CraftPlanItemSource
  joinHeightM: CraftPlanItemSource
  joinWidthM: CraftPlanItemSource
}

/** {@link craftPlanItemSourcesOf} 的取值序列（`Object.values` 的稳定顺序靠它，不靠对象的枚举顺序） */
export const CRAFT_PLAN_SOURCE_KEYS = [
  'cuttingMode',
  'spliceTimes',
  'joinHeightM',
  'joinWidthM',
] as const satisfies readonly (keyof CraftPlanItemSources)[]

/**
 * **逐项**来源（见 {@link CraftPlanItemSources}）—— 入参 = **该行真正发出去的试算入参**
 * （`craftCalcParamsOf(...)` 的结果；`null` = 没发请求 ⇒ 四项都还没有人工值）。
 */
export function craftPlanItemSourcesOf(params: CraftCalcParams | null): CraftPlanItemSources {
  const of = (key: keyof CraftCalcParams): CraftPlanItemSource =>
    params?.[key] === undefined ? 'derived' : 'manual'
  return {
    cuttingMode: of('cutting_mode'),
    spliceTimes: of('splice_times'),
    joinHeightM: of('join_height_m'),
    joinWidthM: of('join_width_m'),
  }
}

/**
 * 块级**汇总**（甲：块级标签退为汇总）—— 只报「四项里各有几项是谁定的」，
 * **不承担项级归属**（判据 2：块级不得单独承担项级归属 ⇒ 逐项标注在那一项自己身上）。
 */
export function craftPlanSourceSummary(sources: CraftPlanItemSources): string {
  const manual = CRAFT_PLAN_SOURCE_KEYS.filter((key) => sources[key] === 'manual').length
  const total = CRAFT_PLAN_SOURCE_KEYS.length
  return `来源汇总：${CRAFT_PLAN_SOURCE_MANUAL} ${manual} 项 · ${CRAFT_PLAN_SOURCE_DERIVED} ${total - manual} 项（逐项见括号）`
}

/**
 * 拼次 → **特殊选项名**（`1..3` ⇒ `拼1次` / `拼2次` / `拼3次`；其余 ⇒ `null`）。
 *
 * ⚠️ 名字**从特殊选项清单里读**（`lib/order-craft-fields.ts::SPECIAL_OPTIONS`；服务端
 * `routing.SPECIAL_OPTION_ROUTINGS` 与它同值域），**不写死字面量** —— 写死一份 = 第二份会漂移的口径：
 * 清单里没有的名字插不了工序（`拼2次-布`），计件也认不出它。
 * ⚠️ `0` 与 `≥ 4` ⇒ `null`（契约 #5200 §三 R5：**不得发明「拼4次」**）。
 */
const SPLICE_OPTION_BY_TIMES: Record<number, string> = Object.fromEntries(
  SPECIAL_OPTIONS.flatMap((name) => {
    const match = /^拼(\d)次$/.exec(name)
    return match ? [[Number(match[1]), name] as const] : []
  })
)

/** 特殊选项清单里的「拼N次」名字集合（用于判「商家是否手工勾过拼次」） */
export const SPLICE_OPTION_NAMES = new Set(Object.values(SPLICE_OPTION_BY_TIMES))

export function spliceOptionNameOf(times: unknown): string | null {
  const parsed = Number(times)
  if (!Number.isInteger(parsed)) return null
  return SPLICE_OPTION_BY_TIMES[parsed] ?? null
}

/**
 * 本行**系统推导出的**拼N次选项名（issue #5211）—— 单点：面板显示与落库
 * `processingInfo.specialOptions` **都经它**（否则会出现「面板拼2次、订单里拼1次 / 什么都没有」）。
 *
 * 同源优先级：**人工加**（`planOverrides.spliceTimes`，裁定 4）⇒ 服务端推导
 * （`plan.splice_option`，R5 归一后的选项名）⇒ 都没有 ⇒ `null`。
 * `0` / `≥ 4` / 人工加越界 ⇒ `null`（R5：不发明选项名；`≥4` 由页面显式告知「需人工处理」）。
 *
 * ⚠️ 落点是 `specialOptions`（**工序插入 + 计件**两条通路），**不是** `processingItems`
 * （加工费组合键 —— 那是顾客侧价格，属另一条通路，见 issue #5211 的订正段）。
 */
export function derivedSpliceOptionOf(input: {
  plan?: { splice_times?: number | null; splice_option?: string | null } | null
  spliceTimesOverride?: number | null
}): string | null {
  const manual = input.spliceTimesOverride
  if (manual !== undefined && manual !== null) return spliceOptionNameOf(manual)
  const times = Number(input.plan?.splice_times ?? 0)
  if (!Number.isFinite(times) || times < 1) return null
  const option =
    typeof input.plan?.splice_option === 'string' ? input.plan.splice_option.trim() : ''
  if (option !== '') return option
  // 服务端只给了次数、没给名字（R5 下 `splice_option=null` 只在 `0` / `≥4` 出现）⇒ 按清单兜底；
  // 清单里没有的（含 ≥4）⇒ `null`（**不发明**）
  return spliceOptionNameOf(times)
}

/**
 * 本行**生效的**拼次选项（issue #5211 · **唯一**取值点）—— 优先级：
 * ① 商家在 **②特殊选项**里**手工勾过**的 `拼N次`（人工优先：那是他显式选的，本来就进工序/计件）
 * → ② {@link derivedSpliceOptionOf}（人工加 ⇒ 服务端推导）
 * → ③ 被商家**不采纳**（`rejectedOptions` 同名）⇒ `null`。
 *
 * ⚠️ 面板与落库**必须都经** {@link effectiveSpecialOptionsOf}：任何一处各读各的（例如面板读
 * `plan.splice_option`、落库读别处）就会出现「面板说拼2次、订单里是拼1次 / 什么都没有」
 * ——这正是 #5211 要收口的形态。
 */

/**
 * **接高**的特殊选项名（issue #5211）—— 单一字面量声明点。
 *
 * ⚠️ 它必须**在册**：`SPECIAL_OPTIONS`（前端清单）与引擎 `routing.SPECIAL_OPTION_ROUTINGS`
 * （`"接高": {"operation": "接高-布", …}`）两边都要有这个选项，否则并入进不了工序、计件也认不出。
 * 由 `tests/unit/lib/craft-calc-request.test.ts` **钉住它在册**（清单里没有 ⇒ 红）。
 */
export const JOIN_HEIGHT_OPTION_NAME = '接高'

/**
 * 「接高布带」加工项名（issue #10490）—— 可手选；勾选后系统自动取最小可接高布带门幅并推导。
 * 它**不是**特殊选项、也不在 `AUTO_FEATURE_NAMES`（不自动抢默认）。
 */
export const JOIN_BAND_ITEM_NAME = '接高布带'

/**
 * 本行**系统推导出的「接高」**（issue #5211）—— 判据同拼次：**缺口合法才并入**。
 *
 * 合法性 = `> 0`（接高是用户自定义高度、无上限；2026-12-24 裁定）：
 * ① 人工加接高（`planOverrides.joinHeightM`）合法 ⇒ 并入（人工优先）；
 * ② 否则服务端 `plan.join_height_m` 合法 ⇒ 并入；
 * ③ 都没有（`null` / 0 / 超限）⇒ `null`（**不得常开** —— 没接高却插一道接高工序 = 多算计件钱）。
 *
 * ⚠️ **接宽没有特殊选项出口**（issue #5230 v2，用户 2026-09-23 原话：「**移除接宽逻辑，接高在特殊选项中
 * 选择，但是仍然得自动推导**」）：接宽保持「算料 + 面板提示」概念 —— 它**不并入 `specialOptions`**
 * （⇒ 不插工序、不计件），只在「接缝是否发生」这一层参与派生（见 {@link derivedJoinSpliceItemOf}）。
 */
export function derivedJoinHeightOptionOf(input: {
  plan?: { join_height_m?: number | null } | null
  joinHeightOverride?: number | null
}): string | null {
  const manual = joinHeightGapOf(input.joinHeightOverride)
  if (manual !== null) return JOIN_HEIGHT_OPTION_NAME
  return joinHeightGapOf(input.plan?.join_height_m) === null ? null : JOIN_HEIGHT_OPTION_NAME
}

/**
 * 「接宽」的**展示名**（issue #5230 v2）—— ⚠️ 它**不是特殊选项名**：接宽没有选项出口
 * （`SPECIAL_OPTIONS`（前端清单）与引擎 `routing.SPECIAL_OPTION_ROUTINGS` **都不得**出现它，
 * 用户 2026-09-23 裁定「移除接宽逻辑」）⇒ 它**进不了** `specialOptions`，也就插不了工序、算不了计件。
 *
 * 只用于拼接那一行的**可读依据**（「因接宽 ⇒ 需拼接」）—— 与面板上那行
 * 「接宽 0.05 米」同字面。由 `tests/unit/lib/craft-calc-request.test.ts` 钉住它**不在册**。
 */
export const JOIN_WIDTH_SOURCE_NAME = '接宽'

/**
 * **接宽缺口是否发生**（issue #5230 v2）—— 判据 = `0 < 缺口 ≤ {@link JOIN_GAP_MAX_METERS}`
 * （接宽上限 0.1 米；接高无上限），但**不产生任何选项名**：接宽在本版没有选项 / 工序 / 计件出口。
 *
 * 它唯一的用途 = 参与派生 {@link SPLICE_ITEM_NAME}（接缝 ⇒ 顾客侧加工费组合键）——
 * 「接高 / 接宽 只要有一件真的发生，那幅帘就是两块布接成的」。
 * ⚠️ 取值一律经 {@link joinGapOf}（越界 / 非数 / 缺省 ⇒ **不算发生**），不在这里再写一份判据。
 */
function joinWidthHappens(input: {
  plan?: { join_width_m?: number | null } | null
  joinWidthOverride?: number | null
}): boolean {
  return joinGapOf(input.joinWidthOverride) !== null || joinGapOf(input.plan?.join_width_m) !== null
}

/** 本行**推导出的**应并入特殊选项的项（issue #5211；顺序稳定：拼N次 → 接高） */
export function derivedSpecialOptionsOf(input: {
  // ⚠️ `join_width_m` **不在**推导里（接宽无选项出口，issue #5230 v2）：列出来只是为了让调用方
  // 能整份传服务端 `data.plan`（类型与契约同形，不另造一个「少一个键」的影子类型）。
  plan?: {
    splice_times?: number | null
    splice_option?: string | null
    join_height_m?: number | null
    join_width_m?: number | null
  } | null
  spliceTimesOverride?: number | null
  joinHeightOverride?: number | null
}): string[] {
  return [
    derivedSpliceOptionOf({ plan: input.plan, spliceTimesOverride: input.spliceTimesOverride }),
    derivedJoinHeightOptionOf({ plan: input.plan, joinHeightOverride: input.joinHeightOverride }),
  ].filter((name): name is string => name !== null)
}

/**
 * 本行**生效的特殊选项**（issue #5211）＝ 商家手工勾选（`craft.specialOptions`）
 * ∪ **推导出的项**（{@link derivedSpecialOptionsOf}）− 商家**不采纳**的那些（`rejectedOptions`）。
 *
 * 下游：`lib/order-craft-fields.ts::buildCraftSpec` ⇒ `processingInfo.specialOptions`
 * ⇒ 服务端**插工序**（`SPECIAL_OPTION_ROUTINGS`：`拼2次` → `拼2次-布`、`接高` → `接高-布`）
 * 与**计件**（拼次 0.8 / 1.2 / 1.6 元/幅、接高 1.0 元/幅）。
 * ⇒ 「推导了但没落地」在结构上不可能：面板显示、计价预览入参、提交 payload **三者同源**。
 *
 * ⚠️ **不回写** `line.craft.specialOptions`（那是②特殊选项选择器里**商家手工勾选**的那一支 —— 选择器
 * 显示的是**生效集**（issue #7849），把推导项写回人工勾选态会让 `derivedOptionState` 读成「人工优先」）；
 * 也**不进算料请求**（拼次/接高不参与算料：契约 #5200 §三 R2/R3 —— 送进去反而会在拼色款式下走
 * `MIXED_COLOR_PATCH_METERS_BY_TIMES`）。生效值只在**落库 / 计价**这一侧合成。
 */
export function effectiveSpecialOptionsOf(input: {
  manualOptions?: string[]
  // 同上：`join_width_m` 只是「服务端 `data.plan` 的完整形态」的一部分，**不参与**推导。
  plan?: {
    splice_times?: number | null
    splice_option?: string | null
    join_height_m?: number | null
    join_width_m?: number | null
  } | null
  spliceTimesOverride?: number | null
  joinHeightOverride?: number | null
  rejectedOptions?: string[]
}): string[] {
  const options = (input.manualOptions ?? []).filter(
    (option): option is string => typeof option === 'string' && option.trim() !== ''
  )
  const rejected = input.rejectedOptions ?? []
  for (const name of derivedSpecialOptionsOf(input)) {
    if (rejected.includes(name) || options.includes(name)) continue
    options.push(name)
  }
  return options
}

/**
 * **拼接**加工项名（`processing_items` 目录 V83 第 10 项）—— 单一字面量声明点。
 *
 * ⚠️ 它**必须已在目录里**（issue #5230 口径 3：**不发明**新目录项）：这个名字进的是
 * `processingInfo.processingItems[]`，而服务端 `ProcessingFeeQueryService.featureNames()`
 * 只读该数组的 `name` 去组**顾客侧加工费组合键** ⇒ 目录里没有的名字 = 组合键永远匹配不到价
 * （#4592 的 P0 形态：默认订单加工费恒 ¥0.00）。
 */
export const SPLICE_ITEM_NAME = '拼接'

/**
 * 本行**系统推导出的「拼接」加工项**（issue #5230，用户裁定 2026-09-23 原话：
 * 「**接高在特殊选项中选择，但是仍然得自动推导**」+「会派生出拼接加工项」）。
 *
 * 判据 = **接缝真的发生**，两个来源各按自己的通路判：
 * ① **接高**：在**生效**特殊选项里（含商家手工勾的 / 系统推导并入的）—— 被**不采纳** ⇒ 不发生；
 * ② **接宽**：缺口合法即发生（`plan.join_width_m` 或人工加 `joinWidthOverride`）——
 *    接宽**没有**选项通路（用户裁定「移除接宽逻辑」）⇒ 它没有「不采纳」这一档，
 *    商家要撤它只能撤人工加的缺口本身、或直接**不采纳拼接**。
 * ③ 两者都没发生 ⇒ `null`（**不得恒加**）；**`拼N次` 不派生**（裁定边界：几何分幅 ≠ 接缝）。
 *
 * 物理依据：一幅帘由两块布接成 —— 正是「拼接」这道工序的由来 ⇒ 它与接高 / 接宽同生共死。
 *
 * ⚠️ **两条通路各司其职、不得互串**（issue #5211 的订正段）：
 * 接高 → `specialOptions`（**工序 + 计件**）；**拼接** → `processingItems[]`（**顾客侧加工费组合键**）；
 * 接宽 → 只进算料与展示，两条通路都不进。
 * 本函数是**派生**（可被商家不采纳 / 手工删），与既有自动特征（超高 / 超宽 / 倒幅）同纪律。
 */
export function derivedJoinSpliceItemOf(input: {
  manualOptions?: string[]
  plan?: {
    splice_times?: number | null
    splice_option?: string | null
    join_height_m?: number | null
    join_width_m?: number | null
  } | null
  spliceTimesOverride?: number | null
  joinHeightOverride?: number | null
  joinWidthOverride?: number | null
  rejectedOptions?: string[]
}): string | null {
  const joinHeight = effectiveSpecialOptionsOf(input).includes(JOIN_HEIGHT_OPTION_NAME)
  return joinHeight || joinWidthHappens(input) ? SPLICE_ITEM_NAME : null
}

/**
 * 「接缝」的来源名（顺序稳定：接高 → 接宽）—— 拼接那一行的**可读依据**用
 * （商家要能核对「为什么判它拼接」）。
 *
 * ⚠️ 与 {@link derivedJoinSpliceItemOf} **同一份判据**：这里多出来的名字若与实际派生不一致，
 * 就是「界面说 A、组合键算 B」的形态 ⇒ 两处必须同源（本文件是唯一实现点）。
 */
export function effectiveJoinSourceNamesOf(input: {
  manualOptions?: string[]
  plan?: {
    splice_times?: number | null
    splice_option?: string | null
    join_height_m?: number | null
    join_width_m?: number | null
  } | null
  spliceTimesOverride?: number | null
  joinHeightOverride?: number | null
  joinWidthOverride?: number | null
  rejectedOptions?: string[]
}): string[] {
  const names: string[] = []
  if (effectiveSpecialOptionsOf(input).includes(JOIN_HEIGHT_OPTION_NAME)) {
    names.push(JOIN_HEIGHT_OPTION_NAME)
  }
  if (joinWidthHappens(input)) names.push(JOIN_WIDTH_SOURCE_NAME)
  return names
}

/**
 * **未选档位时的缺省档**（issue #4874 改判）。
 *
 * ⚠️ 它**不再是"本页固定用标准档"**（旧口径：`craft_tier` 被钉死为 `standard`）——
 * 现在档位是**商家可选项**（用料公式 = 褶倍数公式时展示「经济档 / 标准档」chips），
 * 本常量只表达「商家没选时按哪个档」。
 *
 * ⚠️ 缺省必须落在**算料配置里真实存在的档位键**上：租户把 `tiers` 改成别的键集时，
 * 钉死 `standard` 会让请求带一个不存在的档 ⇒ 引擎只能报错或静默回落。
 * 取值一律走 {@link defaultCraftCalcTier}（它读**配置的** `tiers` 键集）。
 */
export const CRAFT_CALC_TIER = 'standard'

/** 褶数法只在韩褶（`s_hook`）生效；其它悬挂方式后端会 400 ⇒ 前端**不该发**这种请求 */
export const CRAFT_CALC_MOUNTING = 's_hook'

/**
 * 用料**计算方法**（issue #4527，用户 2026-09-19 原话「根据用户要求选择不同的计算公式，**默认用韩折的**」）：
 * ⚠️ 该引语是**用户口语转写**（本文件下文另两处同）—— **目录项名 / 工艺枚举**一律写作「韩褶」
 * （2026-09-28 用户裁定 + V139 迁移收口）：
 * - `pleat` = **韩褶公式**（褶数法）：`总用料 = 每片用料 × 开数`，每片用料 = 每折吃布 × 每片褶数 + 每片余量；
 * - `fullness` = **褶倍数公式**（倍数法）：`总用料 = 每片宽 × 褶倍 × 开数`（= 窗宽 × 褶倍，与开数无关）。
 *
 * ⚠️ 前端**只传公式名**，不实现任何公式（实现唯一落在算料引擎 `curtain_calc.py`；
 * 前端复制常量/算式 = **第二份算料逻辑**）。
 */
export const CRAFT_CALC_FORMULA_PLEAT = 'pleat'
export const CRAFT_CALC_FORMULA_FULLNESS = 'fullness'
export const CRAFT_CALC_FORMULAS = [
  CRAFT_CALC_FORMULA_PLEAT,
  CRAFT_CALC_FORMULA_FULLNESS,
] as const

/**
 * 公式的**可读文案**（issue #4874；**唯一一份**）—— 下单页「用料公式」chips 与
 * 工艺配置页的「兜底用料公式」下拉**共用它**（原先只有工艺配置页里的一份局部常量，
 * 下单页再接一份 = 同一真值两处推导，改一处忘一处）。
 *
 * ⚠️ 键 = {@link CRAFT_CALC_FORMULAS}（值域与算料引擎 `curtain_calc.FORMULA_LABELS` 同源，
 * 由 `craft-calc-formula-sync.test.ts` 逐值守）；本映射**只做展示**，不引入新取值。
 *
 * ⚠️ **issue #4876 起：它就是 `lib/craft-display.ts` 的 {@link FORMULA_LABELS}**（**直接 re-export**）。
 * 理由：订单详情/加工单/任务卡/C 端报价卡的**展示行**也要显示用料公式，而 `craft-display.ts`
 * 是**三端逐字同源**的那一份 —— 若这里再留一份字面量，同一个字段就有了**两份会漂移的文案**
 * （本仓反复复发的形态）。⇒ 单一定义在 `craft-display.ts`，本处只做别名导出（消费方无需改 import）。
 */
export { FORMULA_LABELS as CRAFT_CALC_FORMULA_LABELS } from './craft-display'


/**
 * **生效用料公式**（issue #4874 的**唯一口径**）—— 优先级：
 * ① 商家**显式选**的（页面 chips）⇒ ② **工艺推导**（`CRAFT_CALC_FORMULA_BY_CRAFT`，
 * 权威表在算料引擎 `resolve_craft_rule` 的**有守卫副本**）⇒ ③ **常量 `pleat`**（韩褶公式）。
 *
 * 为什么必须先工艺推导：算料引擎的优先级逐字是「`formula` 入参**保留为显式覆盖**
 * （显式 > 本表 > `default_formula` 兜底）」⇒ 前端若把兜底当默认值**显式**发出去，
 * 就等于把「打孔 ⇒ 倍数法」（#4527 用户裁定）顶掉（页面按韩褶口径发请求、后端按打孔口径算）。
 * 页面与 chips 展示**共用本函数**（同一份解析 ⇒ 页面显示 = 请求 = 落库）。
 *
 * 🔴 **2026-09-29 改判**（用户裁定逐字：「**用料公式默认改成韩褶公式**」）—— 第 ③ 档由
 * 「算料配置的 `default_formula`」换成**常量**：下单页缺省口径**不随租户配置漂移**（前两档不变）。
 * 配置里的那个兜底键仍归它自己的读面（{@link defaultCraftCalcFormula}，工艺配置页用）
 * —— 本函数**不再消费**它。
 *
 * 🔴 **2026-09-30 第五批收窄**（用户裁定逐字：「如果加工项这里**没有勾选韩折**，用料公式默认得用
 * **倍数法**，如果**勾选了韩折**，默认用**韩褶公式**。而且勾选 / 反选韩折要**自动联动用料公式和
 * 用料米数**」）—— 第 ③ 档从 `pleat` 改成 {@link CRAFT_CALC_FORMULA_FULLNESS}（倍数法）：
 * 第 ② 档已经把「勾了韩褶 ⇒ `pleat`」这件事说清了（`CRAFT_CALC_FORMULA_BY_CRAFT.韩褶`），
 * 所以**落到第 ③ 档 = 没勾韩褶**（例：只勾了「定型」）⇒ 缺省就该是倍数法。
 * 联动是**结构自带**的：本函数的两个入参（显式值 / 工艺）都由**勾选态**派生，而 `formula` 进
 * {@link craftCalcParamsOf} 的入参 ⇒ 勾 / 反选韩褶 ⇒ 公式变 ⇒ 试算签名变 ⇒ 米数重算（无第二份状态）。
 * ⚠️ 商家**显式选过**公式（第 ① 档）时不联动 —— 人工选择优先，一字未改。
 * **旧口径留档（不再生效）**：第 ③ 档 = 常量 `pleat`（2026-09-29 第三批）。
 */
export function effectiveCraftCalcFormula(
  input: { formula?: string; craft?: string },
  config: Pick<CraftCalcConfig, 'default_formula'> | null | undefined
): string {
  // ⚠️ 第二个入参保留（调用点与「配置未加载 ⇒ 页面显式提示」的契约都在它上面），
  // 但缺省解析已与配置无关 —— 见上面那段改判说明。
  void config
  const explicit = typeof input.formula === 'string' ? input.formula.trim() : ''
  if (explicit !== '') return explicit
  const byCraft = input.craft ? CRAFT_CALC_FORMULA_BY_CRAFT[input.craft] : undefined
  if (byCraft) return byCraft
  // 没勾韩褶（`craft` 为空）⇒ 倍数法（2026-09-30 第五批；旧口径 = pleat）
  return CRAFT_CALC_FORMULA_FULLNESS
}

/**
 * 算料配置未加载（或没配）时的**兜底公式** —— 用户裁定「默认用韩折的」（#4527），
 * 与引擎 `DEFAULT_CRAFT_CALC_CONFIG.default_formula` 同值（`pleat`）。
 *
 * 为什么取**配置的** `default_formula` 优先：那是租户在「工艺配置 → 算料配置」里定的兜底口径
 * （读面取值，前端不写第二份真值）；配置取不到才落回本常量，并且页面**必须显式提示**
 * 「配置未加载」（静默按缺省走 = 商家以为按自己配的口径算）。
 */
export function defaultCraftCalcFormula(
  config: Pick<CraftCalcConfig, 'default_formula'> | null | undefined
): string {
  const value = typeof config?.default_formula === 'string' ? config.default_formula.trim() : ''
  return value !== '' ? value : CRAFT_CALC_FORMULA_PLEAT
}

/**
 * **缺省档位键**（issue #4874）：`standard` 在配置的 `tiers` 里存在 ⇒ 用它；
 * 否则取配置里的**第一个档位键**；配置整个取不到 ⇒ 落回 {@link CRAFT_CALC_TIER}。
 *
 * ⚠️ 这就是「缺省要落在算料配置里真实存在的档位键上」的落点 —— 前端**不持有**档位清单。
 */
export function defaultCraftCalcTier(
  config: Pick<CraftCalcConfig, 'tiers'> | null | undefined
): string {
  const keys = Object.keys(config?.tiers ?? {})
  if (keys.includes(CRAFT_CALC_TIER)) return CRAFT_CALC_TIER
  return keys[0] ?? CRAFT_CALC_TIER
}

/**
 * 档位可选清单 = 算料配置 `tiers` 的**键**（值）+ `tiers[key].label`（文案）。
 *
 * 文案缺省时**回落键本身**（不编一个中文名 —— 编了就等于在前端持有第二份档位真值）。
 * 配置未加载 ⇒ 空数组（页面据此不渲染档位 chips，只出「配置未加载」提示）。
 */
export function craftCalcTierOptions(
  config: Pick<CraftCalcConfig, 'tiers'> | null | undefined,
  formula?: string | null
): Array<{ value: string; label: string }> {
  const isFullness = formula === CRAFT_CALC_FORMULA_FULLNESS
  return Object.entries(config?.tiers ?? {}).map(([key, tier]) => {
    const base =
      typeof tier?.label === 'string' && tier.label.trim() !== '' ? tier.label.trim() : key
    // issue #10921：倍数法下档位选项带出配置的具体倍数（如「经济工艺-1.8倍」）。
    // label 本身已写「倍」（如「标准档（2.0倍）」）时不重复追加；缺合法倍数时不编数。
    const fullness = tier?.fullness
    const withFullness =
      isFullness &&
      typeof fullness === 'number' &&
      Number.isFinite(fullness) &&
      !base.includes('倍')
        ? `${base}-${fullness}倍`
        : base
    return { value: key, label: withFullness }
  })
}

/**
 * 工艺 → 用料公式 / 悬挂方式（用户 2026-09-19 追加裁定逐字：
 * 「**韩褶用韩褶公式算布料，打孔按倍数法算布料，默认选择 2 倍**」）。
 *
 * ⚠️ **这是「有守卫的副本」**：权威表 = 算料引擎 `curtain_calc.resolve_craft_rule`（工艺契约枚举值 → 公式/悬挂方式）；
 * 本表由 `tests/unit/lib/craft-calc-formula-sync.test.ts` **逐值读 Python 源文件比对**，漂移即红
 * （同族先例 = `craft-calc-defaults.test.ts` 对 `PLEAT_FABRIC_PER_FOLD` 的守卫）。
 * 为什么前端还要有一份：试算是**纯函数半边**（`craftCalcParamsOf`）—— 不查表就凑不出入参；
 * 但**推导逻辑只有一份**（Python），前端只做「名字 → 名字」的搬运，不做任何数值计算。
 *
 * 未登记工艺（穿杆/平幔）⇒ **不发请求**（与既有 fail-closed 一致：这些工艺无自动算料口径；
 * 存量单的 `四爪钩` 同理 —— issue #4365 起它**不是工艺**，见 `order-craft-fields.ts`）。
 */
export const CRAFT_CALC_FORMULA_BY_CRAFT: Record<string, string> = {
  韩褶: CRAFT_CALC_FORMULA_PLEAT,
  打孔: CRAFT_CALC_FORMULA_FULLNESS,
}

/** 工艺 → 悬挂方式（`mounting` 是**英文枚举**，与 `craft` 中文枚举是两层，故各自成表） */
export const CRAFT_CALC_MOUNTING_BY_CRAFT: Record<string, string> = {
  韩褶: 's_hook',
  打孔: 'eyelet',
}

/** 走自动算料的工艺（空 = 未指定 ⇒ 按韩褶默认档试算）；其余工艺无自动算料口径 */
const CALC_CRAFTS = new Set(['韩褶', '打孔', ''])

/**
 * **工艺的行业默认名**（用户 2026-09-19 裁定「默认用韩折的」，issue #4527）—— **只供展示**。
 *
 * 🔴 **`data.plan` 里没有工艺**（母单 #5200「一之二」）：工艺没有几何依据，从「颜色 + 净窗宽 +
 * 净窗高」推不出来。⇒ 页面只能把它呈现为「**系统默认 · 可改**」：
 * ① 商家在 **③加工项**勾了带 `craft_hint` 的工艺项 ⇒ 工艺 = 该 hint（issue #4566，唯一真值路径）；
 * ② 一项都没勾 ⇒ 试算请求**不带 `craft`**（= {@link CALC_CRAFTS} 里的空串分支）⇒ 引擎按韩褶档算
 *    （`CRAFT_CALC_MOUNTING_BY_CRAFT` 的 `韩褶` 一档，由
 *    `tests/unit/lib/craft-calc-request.test.ts` 钉住两处同值）。
 * ⚠️ 前端**不得**据此推导公式 / 用料（那是第二份口径 —— 引擎的表才是权威）。
 */
export const DEFAULT_CRAFT_NAME = '韩褶'

export interface CalcLineInput {
  /** 窗宽（米；= 成品宽，用户 2026-09-21 裁定）—— 必填 */
  width: number | null
  /** 窗高（米；= 成品高，用户 2026-09-21 裁定）—— 必填 */
  height: number | null
  craft: CraftSpecInput
  /**
   * 该行的**部位**（工序路线的索引键；主帘（布帘）不写该键 = 下游缺省即布帘）。
   *
   * ⚠️ **2026-09-21 用户裁定（口径反转）**：纱帘与布帘**用料算法完全一致** ⇒ 本键
   * **不再**决定「算不算料」（原 #4521 的「纱帘不算料」已作废）；保留它是因为入参要自描述
   * 部位（取错路线会让加工单工序全错），与用料算法无关。
   */
  curtainType?: string
  /**
   * 用料计算方法（issue #4527）：缺省 ⇒ `'pleat'`（韩褶公式）。
   * issue #4874 起由页面上的**用料公式 chips** 接线（{@link CRAFT_CALC_FORMULAS}）。
   */
  formula?: string
  /**
   * 算料档位（issue #4874）：缺省 ⇒ {@link CRAFT_CALC_TIER}（页面用
   * {@link defaultCraftCalcTier} 从算料配置的 `tiers` 键集里解析后显式传入）。
   */
  craftTier?: string
  /** 是否在加工项勾选「接高布带」（勾选才推导；默认不自动选） */
  joinBandRequested?: boolean
  /** 选中的加工项名称（V280：服务端按目录 calc_rule 解析通用算料规则） */
  processingItems?: string[]
  /**
   * **该行所选 SKU 的门幅**（米；issue #5202 · 根因 1）—— 唯一解析点是
   * `lib/craft-auto-features.ts::parseDoorWidth`（#4877 没有缺省门幅）。
   *
   * 为什么必须带：引擎按它算分幅（`ceil(T / D)`）与「定高买宽是否可行」；缺它 ⇒ 引擎按自己的
   * 常量算 ⇒ 页面显示的分幅/加工类型与实际用料**不是同一条口径**（分叉 #4652 的前端半边）。
   * 解析不到 ⇒ `null` ⇒ **不发该键**（不回落默认门幅）。
   */
  fabricWidth?: number | null
  /**
   * **人工覆盖**的加工类型（`定高买宽` / `定宽买高`；issue #5202 · 契约 #5200 §四 R7）。
   *
   * ⚠️ **只传商家显式选过的那一档** —— 自动档传推导值 = 声明成人工覆盖
   * （响应 `plan.auto=false`、候选不再选优）⇒ **推导恒不生效**。字段名带 `Override` 就是为了
   * 让「把推导值接进来」这种接线在评审时一眼可见（它的后果是静默的）。
   */
  cuttingModeOverride?: string | null
  /** 人工加 / 改的推导项（拼次 / 接高 / 接宽；裁定 4/6）—— 越界值在 {@link craftCalcParamsOf} 一律不发 */
  planOverrides?: CraftPlanOverrides | null
}

/**
 * 把一行明细凑成试算入参；**凑不齐 ⇒ `null`（调用方不得发请求）**。
 *
 * 三条 fail-closed（都用 `null` 表达，**绝不**用默认窗宽/默认开数猜一个米数）：
 * 1. 缺宽或高（宽高是必填的「不可推导的原始输入」，§5.9.3）；
 * 2. 工艺明确是**无自动算料口径**的（穿杆/平幔；存量单的 `四爪钩` 同理）—— 试算没有意义；
 * 3. 宽/高非正数。
 *
 * ⚠️ **2026-09-21 用户裁定（口径反转）**：「订单中选择纱帘时，用料算法和布帘的用料算法完全一致，
 * 之前给的信息是错误的」⇒ 原 #4521「**纱帘不需要算用料米数，买多少就是多少**」**作废**，
 * 上面原第 2 条 fail-closed（`curtainType=纱帘 ⇒ null`）已删除：纱帘走**与布帘完全相同**的
 * 算料链路（同一公式 / 同一档位 / 同一次试算）。
 *
 * 公式与悬挂方式**由工艺推导**（用户 2026-09-19 追加裁定）：韩褶 ⇒ 褶数法 + `s_hook`；
 * 打孔 ⇒ 倍数法 + `eyelet`（默认 2 倍）；未指定工艺 ⇒ 韩褶默认档。
 * 推导表是**有守卫的副本**（权威表在 `curtain_calc.resolve_craft_rule`，见文件头说明）。
 */
export function craftCalcParamsOf(line: CalcLineInput): CraftCalcParams | null {
  const width = Number(line.width)
  const height = Number(line.height)
  if (!Number.isFinite(width) || width <= 0) return null
  if (!Number.isFinite(height) || height <= 0) return null

  const craft = line.craft.craft
  if (craft !== undefined && !CALC_CRAFTS.has(craft)) return null

  const params: CraftCalcParams = {
    width,
    height,
    open_count: line.craft.openCount ?? 1,
    // 工艺 → 悬挂方式（打孔不是 s_hook：传错会被后端按韩褶口径算）
    mounting: (craft ? CRAFT_CALC_MOUNTING_BY_CRAFT[craft] : undefined) ?? CRAFT_CALC_MOUNTING,
    // 档位：商家选的（或页面按算料配置解析出的缺省）优先，没有 ⇒ 常量缺省（#4874 起不再钉死）
    craft_tier: line.craftTier ?? CRAFT_CALC_TIER,
    // 用料公式：显式选择 ⇒ 工艺推导 ⇒ 配置兜底（唯一口径；见 effectiveCraftCalcFormula）
    formula: effectiveCraftCalcFormula({ formula: line.formula, craft }, null),
  }
  // 工艺**原样带出**（后端据此再推导一次公式 —— 单一口径在算料引擎；此处不替它决定）
  if (craft) params.craft = craft
  if (line.craft.style) params.style = line.craft.style
  if (line.craft.specialOptions && line.craft.specialOptions.length > 0) {
    params.special_options = line.craft.specialOptions
  }
  // 对花 / 花距（issue #4571）：**只在「对花 = 是」时带出** —— 与 `buildCraftSpec` 同口径
  // （对花为否时留着花距是自相矛盾的输入，会让引擎多算一个花距）。
  // 为什么必须传：定宽买高时引擎按 `每幅长 = 窗高 + 卷边 + 花距` 算（`has_pattern` 是**唯一**开关），
  // 不传 ⇒ 试算比落库口径**少算「幅数 × 花距」**（页面预填的米数偏小 ⇒ 少收面料钱）。
  if (line.craft.hasPattern === true) {
    params.has_pattern = true
    const repeat = Number(line.craft.patternRepeat)
    if (Number.isFinite(repeat) && repeat > 0) {
      params.pattern_repeat = repeat
    }
  }
  // ── 以下四项是 issue #5202（契约 #5200 §四）新增的入参 ──────────────────────────
  // ① **门幅**（根因 1 的前半边）：改门幅**必须**改变入参 ⇒ 签名变 ⇒ 重算 + 结果跟着变。
  //    解析不到 ⇒ 不发该键（#4877：没有缺省门幅，不猜）。
  const fabricWidth = Number(line.fabricWidth)
  if (Number.isFinite(fabricWidth) && fabricWidth > 0) params.fabric_width = fabricWidth
  // ② **加工类型**（根因 1 的后半边）：**只带商家显式选的**（R7 人工覆盖）。
  const cuttingModeOverride =
    typeof line.cuttingModeOverride === 'string' ? line.cuttingModeOverride.trim() : ''
  if (cuttingModeOverride !== '') params.cutting_mode = cuttingModeOverride
  // ③ 加工项「接高布带」是否勾选 —— 勾选才让引擎推导（默认先取合适门幅，不自动选接高布带）。
  if (line.joinBandRequested === true) params.join_band_requested = true
  // V280：选中加工项名称 —— 服务端按目录 calc_rule 解析通用规则
  if (line.processingItems && line.processingItems.length > 0) {
    params.processing_items = line.processingItems
  }
  // ④ **人工加**（裁定 4）：拼次 0~3；接宽 `0 < x ≤ 0.1` —— 越界**一律不发**（fail-closed，
  //    既不发一个必然 422 的值，也不静默截断成上限；就地报错由页面负责）。
  const spliceTimes = Number(line.planOverrides?.spliceTimes)
  if (Number.isInteger(spliceTimes) && spliceTimes >= 0 && spliceTimes <= 3) {
    params.splice_times = spliceTimes
  }
  const joinHeight = joinHeightGapOf(line.planOverrides?.joinHeightM)
  if (joinHeight !== null) params.join_height_m = joinHeight
  const joinWidth = joinGapOf(line.planOverrides?.joinWidthM)
  if (joinWidth !== null) params.join_width_m = joinWidth
  return params
}

/**
 * 试算**触发签名**：签名不变就不重发请求。
 *
 * 为什么需要它：试算会**写回** `quantity`，而 `quantity` 不是入参 ⇒ 若直接用行数组当依赖，
 * 写回会再次触发 effect ⇒ 请求风暴。签名只含**入参**，把写回排除在触发条件之外。
 */
export function craftCalcSignature(params: CraftCalcParams | null): string {
  if (params === null) return ''
  return [
    params.width,
    params.height,
    params.open_count,
    params.mounting,
    params.craft_tier,
    params.formula ?? '',
    params.craft ?? '',
    params.style ?? '',
    (params.special_options ?? []).join(','),
    // 对花 / 花距进签名（issue #4571）：改了它**必须重发试算** —— 否则页面留着旧口径的米数
    // （定宽买高下差「幅数 × 花距」），而签名不变 ⇒ effect 不触发 ⇒ 静默错数。
    params.has_pattern ? '1' : '0',
    params.pattern_repeat ?? '',
    // ── issue #5202（根因 1）：**凡能改变算料结果的入参都必须进签名** ──────────────
    // 漏一项的后果不是"少发一个键"，而是 effect 不触发 ⇒ 页面**静默停在旧米数**上
    // （用户第 8 点：「算好后，修改一些能改变算料结果的数字不会自动变更了」）。
    params.fabric_width ?? '',
    params.cutting_mode ?? '',
    params.splice_times ?? '',
    params.join_band_requested ? '1' : '0',
    params.join_height_m ?? '',
    params.join_width_m ?? '',
  ].join('|')
}

/**
 * 试算失败 → 行内可读提示。
 *
 * **不返回任何「估算值」**：失败就是失败，数量保持原样（商家手填或上一次结果），
 * 由商家决定 —— 静默退回一个估算米数 = 算错钱且无人知道（#4308「静默回落」同族）。
 */
export function craftCalcErrorText(error: unknown): string {
  const anyErr = error as {
    response?: { data?: { message?: string; error?: { message?: string } } }
    message?: string
  }
  const detail =
    anyErr?.response?.data?.error?.message ||
    anyErr?.response?.data?.message ||
    anyErr?.message
  return detail ? `算料试算失败：${detail}` : '算料试算失败，请核对宽高与工艺后重试'
}

/**
 * 该行**不可能**自动算料吗（issue #4488，用户裁定「这些**不需要自动算**，
 * 这些**加工项直接体现费用**的，不用算米数」）。
 *
 * 与「参数没填齐」**必须区分**：前者是**口径**（无自动算料口径的工艺 ⇒ 永远算不出），
 * 后者只是还没填。页面据此给「该工艺无自动算料，请手填米数」的提示 ——
 * 否则数量会**静默停在默认 1 米**（实测截图为 `商品 1 米 × ¥23.80/米 = ¥23.80`，金额错）。
 *
 * ⚠️ **2026-09-21 用户裁定（口径反转）**：纱帘与布帘用料算法完全一致 ⇒
 * 原「`curtainType=纱帘` ⇒ 恒无自动算料」那条已删除（原 #4521 口径作废）。
 */
export function isAutoCalcUnavailable(line: CalcLineInput): boolean {
  const craft = line.craft.craft
  return craft !== undefined && !CALC_CRAFTS.has(craft)
}
