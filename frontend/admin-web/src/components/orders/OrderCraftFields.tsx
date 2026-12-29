'use client'

/**
 * 下单页「工艺规格」录入区（issue #4375 包 4b · 设计文档 §4.6 入口 2）。
 *
 * 商家手工录单是布艺商家的主路径（行业 ERP 的订单录入页就是这一页）——
 * 本组件把这页此前**一个都不写**的工艺参数变成可录入项。
 *
 * ⚠️ **「工艺」与「是否定型」已搬到加工项**（issue #4566，用户 2026-09-19 裁定逐字：
 * 「工艺规格中的 **工艺，定型**，对花我觉得**直接通过加工项来勾选**，其他保留，这样的区分和
 * 交互是否更合理？」）⇒ **本组件不再录入这两项**：
 * - **工艺**：加工项里 5 个工艺项**显式声明** `craftHint`（V78 的 `processing_items.craft_hint`）
 *   ⇒ 页面侧由勾选项派生（`craftFromItems`）。**必须**这么改：加工费组合键的唯一来源是
 *   `processingInfo.processingItems[].name`，而 ERP 91 项加工费名字全是「工艺+特征」形态
 *   （ERP 附件写法 `韩折+超高+定型`；V139 起目录名改名「韩褶」⇒ 与该写法差一字，对照见 V139 迁移头注）
 *   —— 工艺留在本组件里 ⇒ ERP 的名字一行都匹配不上。
 * - **是否定型**：加工项目录里的 `定型` 项勾选态即 `isShaped`（后端
 *   `ProcessingOrderService` 读的就是这个键）。
 *
 * **对花保留**（它不在加工项里）：它是**算料输入** —— 定宽买高时每幅加 1 个花距
 * （见 `curtain_calc.py`），且 ERP 91 项加工费名单里 **0 行**含对花。
 * 保留的还有：加工类型 / 打开方式 / 款式 / 褶距 / 纱帘子块 / 拼色配布边子块。
 *
 * ⚠️ **19 项部位级特殊选项已迁出**（issue #4511）：用户口径「加工项 - 工艺规格 - 特殊选项
 * 都放到**平级**」⇒ 它现在由 `OrderExtraOptions` 渲染、由页面侧的**向导步骤**包壳。
 *
 * 三条边界：
 * 1. **本组件只录入，不落库**：值的裁剪（缺值不写 / camelCase 键名）在
 *    `lib/order-craft-fields.ts` 的 `buildCraftSpec`，两处不重复一套规则。
 * 2. **不动金额**：拼色/定型/特殊选项加价待 issue #4341 裁定，本组件不显示任何加价。
 * 3. **三态而非布尔**：`是否对花` 的「未指定」与「否」是两个真值 —— 合并会让「没问过」
 *    被下游当成「不对花」。（#4566 后本组件**只剩这一个三态字段**。）
 *
 * ── 展示重构（issue #4420，用户 2026-09-19：「信息偏多，不能全部挤在一块区域」）──
 *
 * 录入项本身一个没减（8 个下拉 + 19 项特殊选项 + 拼色配布边），改的是**信息层次**：
 * ① 主工艺参数留在**首屏常显**（录单主路径，不该藏）；
 * ② （19 项特殊选项已迁出，见 `OrderExtraOptions`）；
 * ③ 每个区块有**标题 + 一句话说明**，不再是一个大 grid 平铺。
 *
 * ── 交互改造（issue #4489，用户 2026-09-19：「现在要一个个点过去」）──────────────
 *
 * 病根：字段都是**下拉** ⇒ 每个都要「点开 → 点选项」两步（最多 16 次点击）。
 * ① 枚举字段改 **chips**（一击即中，省掉「展开」那一步）；三态字段用**三段分段按钮**，
 *    「未指定」档保留（三态硬约束不变）。
 *
 * ── 移除「部位」+ 纱帘选配（issue #4521，用户 2026-09-19 裁定）────────────────────
 *
 * 「尺寸数量 / 工艺规格 / 加工项 / 特殊选项都是跟着商品基础属性走的，**部位只决定商品实际
 * 用料米数**……不如把纱帘的设计参考拼色那样的交互，**移除部位功能，其实完全不需要**」
 * 「相当于参考款式一样，在工艺规格中增加一个纱帘选项，如果**带纱帘就像配布边一样，
 * 让用户输入米数和单价**」。
 *
 * ① **部位字段整体移除** —— 主帘缺省即布帘；纱帘由页面侧的**帘体**选择承载；
 * ② ~~**纱帘子块**（`sheer`）~~ —— **已随 `布帘+纱帘` 档一并删除**（issue #4874）；
 * ③ 「是否定型」的行业默认**改由帘体结构决定**（`defaultIsShapedForBody`）—— 同一份真值源；
 *    #4566 后它落到「定型」加工项的**默认勾选态**上（页面侧 `withShapedDefault`）。
 *
 * ── issue #4874（用户 2026-09-21 需求批次）────────────────────────────────────
 *
 * ① **褶距控件整体删除**（「移除订单的工艺规格中的褶距字段」）—— `pleatSpacing` 连同
 *    `DEFAULT_PLEAT_SPACING` / `buildCraftSpec` 的写键一起退场；存量单的**读侧**仍容错。
 * ② **新增「用料公式」chips**（`pleat` 韩褶公式·褶数法 / `fullness` 褶倍数公式·倍数法）：
 *    - 选 `pleat` ⇒ 展示**自动算出的褶数**（试算响应 `pleat_count`；没结果展示「—」，
 *      **不许编数**）；
 *    - 选 `fullness` ⇒ 展示**档位 chips**（经济档 / 标准档）——值域 = 算料配置 `tiers` 的**键**、
 *      文案取 `tiers[key].label`（**读面取值**，前端不写死档位真值）。档位进算料请求的
 *      `craft_tier`，并落库 `processingInfo.craftTier`（不再钉死 `standard`）。
 * ③ **配置加载失败不阻断录入**：按缺省（韩褶公式 + 标准档）走，并**显式提示**配置未加载
 *    （静默按缺省走 = 商家以为按自己配的口径算）。
 * ④ **纱帘子块删除**（帘体已无「布帘+纱帘」档）。
 */

import { useId, useState } from 'react'
import NumberInput from '@/components/ui/NumberInput'
import {
  CUTTING_MODE_OPTIONS,
  METERS_SOURCE_FOLLOW,
  METERS_SOURCE_MANUAL,
  OPEN_COUNT_OPTIONS,
  STYLE_MIXED,
  STYLE_OPTIONS,
  type CraftSpecInput,
} from '@/lib/order-craft-fields'
// 用料公式 / 档位（issue #4874）：值域与文案都取自**算料配置读面**（不在本组件里写死第二份）
import {
  CRAFT_CALC_FORMULA_LABELS,
  CRAFT_CALC_FORMULA_PLEAT,
  CRAFT_CALC_FORMULAS,
  CRAFT_CALC_TIER,
  craftCalcTierOptions,
  defaultCraftCalcFormula,
  defaultCraftCalcTier,
} from '@/lib/craft-calc-request'
import type { CraftCalcConfig } from '@/types'
import { SELECT_CONTROL } from '@/components/ui'
import { cn } from '@/lib/utils'

const LABEL_CLASS = 'block text-sm font-medium text-neutral-700 mb-1.5'

/** 一个 chip 档：`value === undefined` 即「未指定」档（该键不落库） */
interface ChipOption<T> {
  value: T
  label: string
}

/** 枚举字段的 chips（含「未指定」档） */
const toChipOptions = (values: readonly string[]): ChipOption<string | undefined>[] => [
  { value: undefined, label: '未指定' },
  ...values.map((v) => ({ value: v, label: v })),
]

/** 打开方式 chips：开数是数字（`openCount` 落库为 number），文案取自 `craft-display` 单一真值 */
const OPEN_COUNT_CHIPS: ChipOption<number | undefined>[] = [
  { value: undefined, label: '未指定' },
  ...OPEN_COUNT_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
]

/**
 * 三态 chips（`undefined` 未指定 / `true` 是 / `false` 否）——**三段，不合并**。
 *
 * 「没问过」与「否」是两个真值：合并会让下游把「没问过」当成「不对花」。
 * ⚠️ #4566 后本组件**只剩「是否对花」**用三态（「是否定型」已搬到加工项）。
 */
const TRI_STATE_CHIPS: ChipOption<boolean | undefined>[] = [
  { value: undefined, label: '未指定' },
  { value: true, label: '是' },
  { value: false, label: '否' },
]

/**
 * `<option value>` 的编码：字符串档**直接用它自己**（判据可读 `toHaveValue('pleat')`）；
 * 数字 / 布尔 / `undefined` 用 `String()`（`''` 即「未指定」档）。回读一律走 `selectedIndex`
 * （不当字符串解谜 —— 那会把「档位值」与「展示文案」耦合成第二份口径）。
 */
function optionValue<T>(option: ChipOption<T>): string {
  if (option.value === undefined) return ''
  return typeof option.value === 'string' ? option.value : String(option.value)
}

/**
 * 单选**下拉**组（🔴 2026-09-29 第三次裁定：由 chips 改判而来）。
 *
 * 用户实测口径：「这部分的控件和设计也比较占空间，能否简化」⇒ 五组枚举（加工类型 / 打开方式 /
 * 款式 / 用料公式 / 是否对花）由**多行 chips** 改成**一行五个下拉**（高度 ~260px → ~70px）。
 *
 * 语义不变（**硬约束，一条都没放宽**）：
 * - 三态字段（是否对花）仍是**三档**（未指定 / 是 / 否）—— 合并会让下游把「没问过」当成「不对花」；
 * - 加工类型的「自动」标记（`data-testid="cutting-mode-auto"`）保留 —— 那是「这一档是系统替你选的」
 *   的唯一告知面（issue #5020）；
 * - 选中态由 `<select>` 自身承载（无障碍树上即 `combobox` + 当前值）。
 */
function SelectGroup<T>({
  label,
  options,
  value,
  onChange,
  autoNote,
  testId,
}: {
  label: string
  options: ReadonlyArray<ChipOption<T>>
  value: T
  onChange: (next: T) => void
  /** 「**这一档是系统按规则自动选的**」标记（issue #5020）—— 只用于加工类型。 */
  autoNote?: boolean
  /** 稳定锚点（判据按它定位，不按中文 label）。 */
  testId: string
}) {
  const selectId = `${testId}-select`
  const current = options.find((o) => optionValue(o) === optionValue({ value } as ChipOption<T>))
  return (
    <div>
      <label htmlFor={selectId} className={LABEL_CLASS}>
        {label}
        {autoNote && (
          <span
            data-testid="cutting-mode-auto"
            title="加工类型未指定 ⇒ 系统按门幅规则自动选中（定高买宽可行 ⇒ 定高买宽；否则 ⇒ 倒幅）；改下拉即可覆盖"
            className="ml-1.5 rounded border border-neutral-300 bg-neutral-100 px-1 text-[10px] font-normal leading-4 text-neutral-500"
          >
            自动
          </span>
        )}
      </label>
      <select
        id={selectId}
        data-testid={testId}
        aria-label={label}
        value={current ? optionValue(current) : ''}
        onChange={(e) => {
          const picked = options[e.target.selectedIndex]
          if (picked) onChange(picked.value)
        }}
        className={cn(SELECT_CONTROL, 'w-auto max-w-full')}
      >
        {options.map((option) => (
          <option key={option.label} value={optionValue(option)}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  )
}

export interface OrderCraftFieldsProps {
  /** 当前录入值（未填的键缺省 ⇒ 不落库） */
  value: CraftSpecInput
  /** 局部更新（只合并传入的键） */
  onChange: (patch: Partial<CraftSpecInput>) => void
  /** 主布米数（= 该行数量）；配布边米数的默认值取它 */
  mainMeters: number
  /**
   * 租户**算料配置**（issue #4874）—— 读面 `productionApi.getCraftCalcConfig()`
   * （`GET /api/admin/production/craft-calc-config`）。档位 chips 的**值域**（`tiers` 的键）
   * 与**文案**（`tiers[key].label`）都取自它 ⇒ 前端不持有第二份档位真值。
   * `null` = 配置未加载 ⇒ 不渲染档位 chips，只出**显式提示**（不静默）。
   */
  calcConfig: CraftCalcConfig | null
  /**
   * 最近一次算料试算的**褶数**（响应 `pleat_count`）；`null` = 还没结果 ⇒ 展示「—」，
   * **不许编数**（编一个褶数 = 第二份算料逻辑）。
   */
  pleatCount: number | null
  /**
   * 手改褶数（issue #10829）：`undefined` = 跟随算料自动值；`number` = 用户手改值；`null` = 清空。
   */
  pleatCountOverride?: number | null
  /** 手改褶数回调（issue #10829）；不传 ⇒ 只读跟随算料 */
  onPleatCountChange?: (value: number | null) => void
  /** 配布边米数；`null` = 未改过（跟随主布） */
  edgeMeters: number | null
  onEdgeMetersChange: (meters: number | null) => void
  /** 配布边单价；`null` = 未填（不生成配布边明细行 —— 后端单价必须 > 0，不凭空造价） */
  edgeUnitPrice: number | null
  onEdgeUnitPriceChange: (price: number | null) => void
  /**
   * 加工类型是否是**系统按规则自动选中的**（issue #5020）—— `true` ⇒ 标签旁出「自动」标记。
   *
   * 由页面侧给出（`derivedCraftSpec` 的唯一派生点知道「显式 vs 未指定」）⇒ 本组件**不**自己
   * 判断（否则就是第二份「谁在算加工类型」的口径）。缺省 `false` = 不标（既有调用点行为不变）。
   */
  cuttingModeAuto?: boolean
}

export default function OrderCraftFields({
  value,
  onChange,
  mainMeters,
  calcConfig,
  pleatCount,
  pleatCountOverride,
  onPleatCountChange,
  edgeMeters,
  onEdgeMetersChange,
  edgeUnitPrice,
  onEdgeUnitPriceChange,
  cuttingModeAuto = false,
}: OrderCraftFieldsProps) {
  const uid = useId().replace(/:/g, '')
  const fieldId = (name: string) => `craft-${uid}-${name}`

  /** 数字输入（issue #5218）：一律走共享 `NumberInput`（`type="text"` + 字符串草稿）——
   *  它自己区分「空」（`null`）与「0」（`0`），本组件不再需要 `numberOrNull` 那层
   *  「`> 0` 才算数」的强转（那层正是 **0 打不进去 / 中间的 "0." 被吞** 的来源）。 */

  const inputClass =
    'w-full h-9 px-3 rounded border border-neutral-300 text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15'

  const isMixed = value.style === STYLE_MIXED
  const edgeSource = edgeMeters === null ? METERS_SOURCE_FOLLOW : METERS_SOURCE_MANUAL
  const effectiveEdgeMeters = edgeMeters ?? (Number(mainMeters) || 0)
  /** 用户显式填了 0 米配布边（= 没有配布边）：**不落库**（`null` = 跟随主布，算料口径不变）
   *  但**不许无声跳回** —— 显式告知（issue #5218 #3）。空框 = 跟随主布，不算「被拒」。 */
  const [edgeMetersZeroRejected, setEdgeMetersZeroRejected] = useState(false)

  /** 公式 chips 的候选（值域 = `CRAFT_CALC_FORMULAS`，与算料引擎逐字同源；文案只有一份） */
  const formulaOptions: ReadonlyArray<ChipOption<string>> = CRAFT_CALC_FORMULAS.map((formula) => ({
    value: formula,
    label: CRAFT_CALC_FORMULA_LABELS[formula] ?? formula,
  }))
  /** 档位候选 = **算料配置** `tiers` 的键（值）+ `label`（文案）；配置未加载 ⇒ 空 */
  const tierOptions = craftCalcTierOptions(calcConfig)
  /** 生效公式 = 商家选的 ⇒ 算料配置的兜底 ⇒ 常量兜底（与页面侧同一份解析函数） */
  const effectiveFormula = value.formula ?? defaultCraftCalcFormula(calcConfig)
  /** 配置未加载（含读取失败）—— 显式提示，不静默按缺省走 */
  const calcConfigMissing = calcConfig === null

  return (
    <div>
      {/* ⚠️ **本组件不再自带标题**（issue #4511）：用户截图里「工艺规格」出现了两次
          （页面侧的折叠头 + 这里的标题）。标题与序号由页面侧的**向导步骤**统一提供，
          本组件只负责 8 个字段本体。 */}
      <div className="flex flex-wrap items-start gap-3">
        {/* ⚠️ 「部位」字段已移除（issue #4521，用户裁定「移除部位功能，其实完全不需要」）：
            主帘缺省即布帘；纱帘由页面侧的**帘体**选择承载（`curtainBody`）——
            这里再放一个部位下拉 = 让商家能选出一个与帘体矛盾的部位（两条真值打架）。
            ⚠️ 「工艺」chip 组已移除（issue #4566）：工艺改由**加工项**勾选派生（工艺项的 `craftHint`）
            —— 留一个可录键 = 与加工项派生的第二份口径打架（且 ERP 的「工艺+特征」组合名匹配不上）。
            ⚠️ 「是否定型」三段 chip 组已移除（同 #4566）：定型是加工项目录里的**手选特征**项。 */}
        <SelectGroup
          testId="craft-select-cutting-mode"
          label="加工类型"
          options={toChipOptions(CUTTING_MODE_OPTIONS)}
          value={value.cuttingMode}
          onChange={(next) => onChange({ cuttingMode: next })}
          autoNote={cuttingModeAuto}
        />

        <SelectGroup
          testId="craft-select-open-count"
          label="打开方式"
          options={OPEN_COUNT_CHIPS}
          value={value.openCount}
          onChange={(next) => onChange({ openCount: next })}
        />

        <SelectGroup
          testId="craft-select-style"
          label="款式"
          options={toChipOptions(STYLE_OPTIONS)}
          value={value.style}
          onChange={(next) => onChange({ style: next })}
        />

        {/* **用料公式**（issue #4874，用户 2026-09-21：「加上用料公式字段，如果选择韩褶公式，
            那就自动算出褶数，如果选择的是褶倍数公式，那就展示是经济档还是标准档」）。
            ⚠️ 原「褶距」number 输入框**已删除**（同一批需求：「移除订单的工艺规格中的褶距字段」）
            —— 留一个可录键 = 与算料引擎的档位口径打架（引擎算分幅时**不读**褶距，只按档位取倍数）。 */}
        <SelectGroup
          testId="craft-select-formula"
          label="用料公式"
          options={formulaOptions}
          value={effectiveFormula}
          onChange={(next) => onChange({ formula: next })}
        />

      {/* **褶数 / 档位**（issue #4874；issue #10843：紧跟「用料公式」后面展示）—— 与「用料公式」chips 联动：
          `pleat`（韩褶公式）⇒ 展示**自动算出的褶数**（试算响应 `pleat_count`）；
          `fullness`（褶倍数公式）⇒ 展示**档位 chips**（值域与文案都取算料配置）。 */}
      {effectiveFormula === CRAFT_CALC_FORMULA_PLEAT && (
        <div className="" data-testid="craft-pleat-count">
          <label htmlFor={fieldId('pleatCount')} className={LABEL_CLASS}>
            褶数
          </label>
          {/* issue #10829：固定数字改为输入框 —— 默认展示输入框，算料结果自动填入，支持手动修改
              （手改值走 `pleatCountOverride`，算料响应更新不再覆盖手改值；清空 = 不落 `pleat_count`）。 */}
          <NumberInput
            id={fieldId('pleatCount')}
            data-testid="craft-pleat-count-input"
            aria-label="褶数"
            min={0}
            value={
              pleatCountOverride !== undefined
                ? pleatCountOverride
                : typeof pleatCount === 'number' && Number.isFinite(pleatCount)
                  ? pleatCount
                  : null
            }
            onChange={(v) => onPleatCountChange?.(v)}
            className={cn(inputClass, 'w-32')}
            placeholder="自动算出"
          />
          <p className="mt-1 text-xs text-neutral-400">按韩褶公式自动算出，可手动修改</p>
        </div>
      )}

      {effectiveFormula !== CRAFT_CALC_FORMULA_PLEAT && tierOptions.length > 0 && (
        <div className="" data-testid="craft-tier-options">
          <SelectGroup
            testId="craft-select-tier"
            label="档位"
            options={tierOptions}
            /* 生效档位（issue #4878 独立复核 P2）：公式 chips 显示的是**生效**值
               （`effectiveFormula`），档位 chips 若显示 `value.craftTier ?? ''`，未选时
               **一个都不选中**，而派生/请求/落库用的却是缺省档 ⇒「页面所见 = 请求 = 落库」
               在缺省态不成立（商家看到"没选"，系统按标准档算了钱）。⇒ 同样显示生效值。 */
            value={value.craftTier ?? defaultCraftCalcTier(calcConfig)}
            onChange={(next) => onChange({ craftTier: next })}
          />
          <p className="mt-1 text-xs text-neutral-400">
            档位来自「生产设置 → 算料口径」的档位表（可增删），随这张单一起保存
          </p>
        </div>
      )}


        {/* issue #10845（用户裁定）：「是否对花」换行（独占下一行开头），
            出现「花距」时与它同一行。 */}
        <div
          data-testid="craft-has-pattern-row"
          className="flex flex-wrap items-start gap-3 basis-full"
        >
          <SelectGroup
            testId="craft-select-has-pattern"
            label="是否对花"
            options={TRI_STATE_CHIPS}
            value={value.hasPattern}
            onChange={(next) => onChange({ hasPattern: next })}
          />

          {/* 花距只在「对花 = 是」时才有意义（对花为否时留着会让下游多算一个花距） */}
          {value.hasPattern === true && (
            <div>
              <label htmlFor={fieldId('patternRepeat')} className={LABEL_CLASS}>
                花距
              </label>
              {/* issue #5218 #2：旧形态 `numberOrNull` 的 `parsed > 0 ? parsed : null` 把 **0 判成空**
                  ⇒ 占位符写着「米，如 0.6」却连 "0." 都打不出来（0 是 falsy 被归 null，框当场清空），
                  且旧框是 `type="number"`（中间态在浏览器层就丢）。改用 NumberInput：
                  0 是**合法值**（对花 + 花距 0 = 无花距），空才是「不落库」（`undefined`）。 */}
              <NumberInput
                id={fieldId('patternRepeat')}
                min={0}
                placeholder="米，如 0.6"
                value={value.patternRepeat ?? null}
                onChange={(v) => onChange({ patternRepeat: v ?? undefined })}
                className={inputClass}
              />
            </div>
          )}
        </div>
      </div>

      {/* **配置未加载**（issue #4874）：不阻断录入，但**不许静默** —— 商家必须知道
          现在按的是缺省口径（配置读不到时档位可选值也无从展示）。 */}
      {calcConfigMissing && (
        <p data-testid="craft-calc-config-missing" className="mt-3 text-xs text-amber-600">
          算料配置未加载（「生产设置 → 算料口径」读取失败）—— 本次按缺省口径试算：
          {CRAFT_CALC_FORMULA_LABELS[CRAFT_CALC_FORMULA_PLEAT] ?? CRAFT_CALC_FORMULA_PLEAT}
          + 档位 {CRAFT_CALC_TIER}；档位可选值需配置加载后才能展示
        </p>
      )}

      {/* 双拼（拼色）：配布边是**一条独立面料明细行**（§4.8） */}
      {isMixed && (
        <div className="mt-4 rounded-lg border border-neutral-200 bg-neutral-50/60 p-3">
          <div className="text-sm font-medium text-neutral-700 mb-2">
            双拼 · 配布边（§4.8：一扇窗 = 主布行 + 配布边行）
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor={fieldId('edgeMeters')} className={LABEL_CLASS}>
                配布边米数
              </label>
              {/* issue #5218 #3：配布边米数「`null` = 跟随主布」是**有意设计**（算料口径，本包不动）——
                  但 0 与「清空」此前**无声跳回**主布米数：0 被 `numberOrNull` 归 null，
                  `effectiveEdgeMeters` 立刻换成主布米数，商家看不出发生了什么。
                  现在：框里保留商家敲的内容、**显式告知** 0 不被接受、并按主布米数计算。 */}
              <NumberInput
                id={fieldId('edgeMeters')}
                min={0}
                value={effectiveEdgeMeters}
                onChange={(v) => {
                  setEdgeMetersZeroRejected(v === 0)
                  onEdgeMetersChange(v === 0 ? null : v)
                }}
                className={inputClass}
              />
              <p className="mt-1 text-xs text-neutral-400">默认 = 主布米数，可编辑</p>
              {edgeMetersZeroRejected && (
                <p
                  data-testid="craft-edge-meters-zero-rejected"
                  className="mt-1 text-xs text-amber-600"
                >
                  配布边米数不支持 0（0 米配布边 = 没有配布边）：已按主布米数 {effectiveEdgeMeters} 米计算；
                  留空即「跟随主布」
                </p>
              )}
              <p className="mt-0.5 text-xs text-neutral-500">
                配布边米数来源：{edgeSource}
              </p>
            </div>
            <div>
              <label htmlFor={fieldId('edgeUnitPrice')} className={LABEL_CLASS}>
                配布边单价
              </label>
              <NumberInput
                id={fieldId('edgeUnitPrice')}
                min={0}
                placeholder="¥ / 米"
                value={edgeUnitPrice ?? null}
                onChange={(v) => onEdgeUnitPriceChange(v === 0 ? null : v)}
                className={inputClass}
              />
              <p className="mt-1 text-xs text-neutral-400">
                填写后才会生成配布边明细行（配布用料加价口径待客户裁定，不凭空造价）
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
