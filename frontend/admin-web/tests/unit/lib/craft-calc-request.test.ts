// case_ids: OR-036, OR-038
// 原声明 `OR-009, UI-038` 是**借用式**（issue #4431 B7 核实并替换）：OR-009 是下单全流程、
// UI-038 是「新增订单表单选择已有客户回填收货信息」—— 两条都不覆盖本文件被测行为（算料试算纯函数）。
// 改用 **OR-036**（本 PR 新增，判据即本文件 + orders-new-craft-calc.test.tsx）。
// OR-038（issue #4521 新增；**2026-09-21 口径反转**）：纱帘用料 —— 原「纱帘不算料（买多少
// 就是多少）」这条 fail-closed 已**作废并删除**；现行真值 = **纱帘与布帘用料算法完全一致**
// （同一公式 / 同一档位 / 同一次试算链路），判据见本文件的 `口径反转` 组。
/**
 * 下单页算料试算的**纯函数半边**（issue #4434 · 前置 #4421）。
 *
 * 判据聚焦三条 fail-closed：**参数不全不发请求** / **无自动算料口径的工艺不发请求** /
 * **失败不给估算值**；外加 **2026-09-21 口径反转**：纱帘与布帘**同参同算**。
 * 红证（实现前）：`@/lib/craft-calc-request` 不存在 ⇒ import 即红。
 */
import { describe, expect, it } from 'vitest'
import {
  CRAFT_CALC_FORMULA_FULLNESS,
  CRAFT_CALC_FORMULA_PLEAT,
  CRAFT_CALC_MOUNTING,
  CRAFT_CALC_MOUNTING_BY_CRAFT,
  CRAFT_CALC_TIER,
  CRAFT_PLAN_CANDIDATE_LABELS,
  DEFAULT_CRAFT_NAME,
  JOIN_GAP_MAX_METERS,
  METERS_SOURCE_FORMULA,
  METERS_SOURCE_MANUAL,
  craftCalcErrorText,
  craftCalcParamsOf,
  craftCalcSignature,
  craftPlanCandidateLabel,
  craftPlanHasSplice,
  craftPlanItemSourcesOf,
  craftPlanReasonText,
  craftPlanSourceSummary,
  craftPlanSourceText,
  craftPlanSpliceText,
  derivedJoinHeightOptionOf,
  derivedJoinSpliceItemOf,
  derivedSpliceOptionOf,
  derivedSpecialOptionsOf,
  effectiveJoinSourceNamesOf,
  effectiveSpecialOptionsOf,
  isAutoCalcUnavailable,
  joinGapOf,
  joinHeightGapOf,
  spliceOptionNameOf,
  JOIN_HEIGHT_OPTION_NAME,
  JOIN_WIDTH_SOURCE_NAME,
  SPLICE_ITEM_NAME,
} from '@/lib/craft-calc-request'
import { CURTAIN_TYPE_SHEER, SPECIAL_OPTIONS } from '@/lib/order-craft-fields'

const line = (over: Partial<Parameters<typeof craftCalcParamsOf>[0]> = {}) => ({
  width: 6.6,
  height: 2.6,
  craft: {} as Record<string, unknown>,
  ...over,
})

describe('craftCalcParamsOf — 凑齐入参才发请求（fail-closed）', () => {
  it('宽高齐全 ⇒ 入参带标准档 + 韩褶 + 开数（开数缺省按 1）+ 默认公式（**没勾韩褶 ⇒ 倍数法**）', () => {
    expect(craftCalcParamsOf(line())).toEqual({
      width: 6.6,
      height: 2.6,
      open_count: 1,
      mounting: CRAFT_CALC_MOUNTING,
      craft_tier: CRAFT_CALC_TIER,
      // 🔴 2026-09-30 第五批改判：第 ③ 档由 `pleat` 换成 `fullness` —— 落到第 ③ 档 = **没勾韩褶**
      // （用户逐字「如果加工项这里没有勾选韩折，用料公式默认得用倍数法」）。勾了韩褶走第 ② 档 ⇒ pleat。
      formula: CRAFT_CALC_FORMULA_FULLNESS,
    })
  })

  it('#4527 公式选择（🔴 2026-09-30 第五批改判）：**没勾韩褶** ⇒ 缺省倍数法；勾了韩褶 ⇒ 韩褶公式；显式指定 ⇒ 原样带出', () => {
    // 缺省（`craft` 为空 = 没勾韩褶）⇒ 倍数法；勾了韩褶 ⇒ 第 ② 档（工艺推导）给 `pleat`
    expect(craftCalcParamsOf(line())?.formula).toBe('fullness')
    expect(craftCalcParamsOf(line({ craft: { craft: '韩褶' } }))?.formula).toBe('pleat')
    expect(CRAFT_CALC_FORMULA_PLEAT).toBe('pleat')
    expect(CRAFT_CALC_FORMULA_FULLNESS).toBe('fullness')
    // 显式指定褶倍数公式 ⇒ 原样带出（前端不做映射、不做校验 —— 合法性由算料引擎判）
    expect(craftCalcParamsOf(line({ formula: CRAFT_CALC_FORMULA_FULLNESS }))?.formula).toBe(
      'fullness'
    )
    expect(craftCalcParamsOf(line({ formula: '褶倍数' }))?.formula).toBe('褶倍数')
  })

  it('#4527 公式进触发签名：换公式 ⇒ 签名变化（否则切了公式不会重算）', () => {
    // ⚠️ 2026-09-30 第五批：缺省（没勾韩褶）已经是 `fullness` ⇒ 对照面必须**显式**给两档
    //（否则两边都落 `fullness`、签名相同 —— 那是本判据的**假红**形态，不是它要测的东西）
    const pleat = craftCalcSignature(
      craftCalcParamsOf(line({ formula: CRAFT_CALC_FORMULA_PLEAT }))
    )
    const fullness = craftCalcSignature(
      craftCalcParamsOf(line({ formula: CRAFT_CALC_FORMULA_FULLNESS }))
    )
    expect(pleat).not.toBe(fullness)
  })

  // ── 用户 2026-09-19 追加裁定：「韩褶用韩褶公式算布料，打孔按倍数法算布料，默认选择 2 倍」──
  it('#4527 韩褶 ⇒ 褶数法（pleat）+ s_hook', () => {
    const params = craftCalcParamsOf(line({ craft: { craft: '韩褶' } }))
    expect(params).toMatchObject({
      craft: '韩褶',
      mounting: 's_hook',
      formula: CRAFT_CALC_FORMULA_PLEAT,
    })
  })

  it('#4527 打孔 ⇒ **必须发请求**且走倍数法（fullness）+ eyelet（旧口径下打孔返回 null ⇒ 永不发请求 ⇒ 红）', () => {
    const params = craftCalcParamsOf(line({ craft: { craft: '打孔' } }))
    expect(params).not.toBeNull()
    expect(params).toMatchObject({
      craft: '打孔',
      mounting: 'eyelet',
      formula: CRAFT_CALC_FORMULA_FULLNESS,
    })
    // 打孔不是韩褶 ⇒ 不得仍硬编码 s_hook（后端会按韩褶口径算）
    expect(params?.mounting).not.toBe(CRAFT_CALC_MOUNTING)
  })

  it('开数/款式/拼次随工艺规格带出（拼色用料系数靠 special_options）', () => {
    const params = craftCalcParamsOf(
      line({
        craft: { openCount: 2, style: '拼色', specialOptions: ['拼1次'] },
      })
    )
    expect(params).toMatchObject({
      open_count: 2,
      style: '拼色',
      special_options: ['拼1次'],
    })
  })

  it('缺宽 ⇒ null（**不得**用默认窗宽猜一个米数）', () => {
    expect(craftCalcParamsOf(line({ width: null }))).toBeNull()
  })

  it('缺高 ⇒ null', () => {
    expect(craftCalcParamsOf(line({ height: null }))).toBeNull()
  })

  it('宽/高非正数 ⇒ null（0 与负数都不是「没填」以外的合法值）', () => {
    expect(craftCalcParamsOf(line({ width: 0 }))).toBeNull()
    expect(craftCalcParamsOf(line({ width: -1 }))).toBeNull()
    expect(craftCalcParamsOf(line({ height: 0 }))).toBeNull()
  })

  // ⚠️ issue #4365（用户 2026-09-27 裁定「移除四爪钩这个场景」）：`四爪钩` 已从工艺枚举退场
  // （见 `order-craft-fields.ts` / `order-craft-fields.test.ts`），但**存量单**仍可能带该值
  // ⇒ 本组**保留**它的 fail-closed 判据（不得因为这些单猜一个米数），并覆盖仍在枚举里的穿杆/平幔。
  it('非韩褶工艺（穿杆/平幔 + 存量单的 `四爪钩`）⇒ null（无自动算料口径，后端答不出）', () => {
    for (const craft of ['穿杆', '平幔', '四爪钩']) {
      expect(craftCalcParamsOf(line({ craft: { craft } }))).toBeNull()
    }
  })

  it('韩褶 / 未指定工艺 ⇒ 可试算（未指定按默认韩褶档）', () => {
    expect(craftCalcParamsOf(line({ craft: { craft: '韩褶' } }))).not.toBeNull()
    expect(craftCalcParamsOf(line({ craft: {} }))).not.toBeNull()
  })

  // ── ⚠️ 2026-09-21 用户裁定（**口径反转**）────────────────────────────────────
  // 用户原话：「订单中选择纱帘时，**用料算法和布帘的用料算法完全一致**，之前给的信息是错误的」
  // ⇒ 原 #4521「纱帘不需要算用料米数，买多少就是多少 / 纱帘不算料」**作废**。
  // 下面三条判据是原判据的**反向改判**（**不是删断言**）：
  // ① 纱帘 ⇒ 与布帘**同一入参**（照常试算）；② 纱帘 ≠「无自动算料」；
  // ③ 部位键**仍带**（它是工序路线的索引键）但**不再**影响算不算料。
  // 注入式红证：把 `craftCalcParamsOf` / `isAutoCalcUnavailable` 里的
  // `if (line.curtainType === CURTAIN_TYPE_SHEER) …` 两行加回去 ⇒ 本组必红。
  it('2026-09-21 反转：纱帘 ⇒ **照常试算**，且入参与布帘**逐值一致**（只是部位不同）', () => {
    const sheer = craftCalcParamsOf(
      line({ curtainType: CURTAIN_TYPE_SHEER, craft: { craft: '韩褶' } })
    )
    const cloth = craftCalcParamsOf(line({ craft: { craft: '韩褶' } }))
    expect(sheer).not.toBeNull()
    expect(cloth).not.toBeNull()
    // 部位不进算料入参（`CraftCalcParams` 无该键）⇒ 两者的算料入参必须**完全相同**
    expect(sheer).toEqual(cloth)
  })

  it('2026-09-21 反转：`isAutoCalcUnavailable(纱帘)` = false（纱帘不再被当成「无自动算料」）', () => {
    expect(isAutoCalcUnavailable(line({ curtainType: CURTAIN_TYPE_SHEER }))).toBe(false)
    expect(
      isAutoCalcUnavailable(line({ curtainType: CURTAIN_TYPE_SHEER, craft: { craft: '韩褶' } }))
    ).toBe(false)
    // 真正的「无自动算料」判据不变：工艺无算料口径 ⇒ true（与部位无关）
    expect(isAutoCalcUnavailable(line({ craft: { craft: '韩褶' } }))).toBe(false)
    // issue #4527 追加裁定后：**打孔有自动算料口径**（倍数法）⇒ 不再是「无自动算料」
    expect(isAutoCalcUnavailable(line({ craft: { craft: '打孔' } }))).toBe(false)
    // 存量单的 `四爪钩`（issue #4365 起它**不再是工艺**）**照旧**判 true ——
    // 回显 / 试算侧的 fail-closed 不因它退场而放开
    expect(isAutoCalcUnavailable(line({ craft: { craft: '四爪钩' } }))).toBe(true)
    // 纱帘 + 无算料口径的工艺 ⇒ 仍按**工艺**判 true（部位不再是开关）
    expect(
      isAutoCalcUnavailable(line({ curtainType: CURTAIN_TYPE_SHEER, craft: { craft: '四爪钩' } }))
    ).toBe(true)
  })

  it('2026-09-21 反转：参数不全时纱帘与布帘**同样**不发请求（fail-closed 与部位无关）', () => {
    for (const curtainType of [undefined, CURTAIN_TYPE_SHEER]) {
      expect(craftCalcParamsOf(line({ curtainType, craft: {}, width: null }))).toBeNull()
      expect(craftCalcParamsOf(line({ curtainType, craft: {}, height: null }))).toBeNull()
    }
  })
})

describe('craftCalcSignature — 入参不变就不重发', () => {
  it('同一入参 ⇒ 同一签名（写回 quantity 不会再次触发试算）', () => {
    expect(craftCalcSignature(craftCalcParamsOf(line()))).toBe(
      craftCalcSignature(craftCalcParamsOf(line()))
    )
  })

  it('改宽 / 改开数 / 改拼次 ⇒ 签名变化（该重算的必须重算）', () => {
    const base = craftCalcSignature(craftCalcParamsOf(line()))
    expect(craftCalcSignature(craftCalcParamsOf(line({ width: 5 })))).not.toBe(base)
    expect(
      craftCalcSignature(craftCalcParamsOf(line({ craft: { openCount: 2 } })))
    ).not.toBe(base)
    expect(
      craftCalcSignature(
        craftCalcParamsOf(line({ craft: { style: '拼色', specialOptions: ['拼2次'] } }))
      )
    ).not.toBe(base)
  })

  it('null 入参 ⇒ 空签名（不触发请求）', () => {
    expect(craftCalcSignature(null)).toBe('')
  })
})

describe('craftCalcErrorText — 失败给可行动提示，**不给估算值**', () => {
  it('优先取后端 error.message（如「拼3次纸表未登记」）', () => {
    const text = craftCalcErrorText({
      response: { data: { error: { message: '特殊选项「拼3次」的拼色用料系数纸表未登记' } } },
    })
    expect(text).toContain('算料试算失败')
    expect(text).toContain('拼3次')
  })

  it('无任何 message ⇒ 兜底文案（不得空串，也不得悄悄算一个数）', () => {
    expect(craftCalcErrorText({})).toContain('算料试算失败')
    expect(craftCalcErrorText(undefined)).toContain('请核对宽高与工艺')
  })
})

describe('用料来源两态（真值源 §8：用料必须带来源）', () => {
  it('「公式计算」与「人工指定」是两个不同真值（手改后不得被静默改回）', () => {
    expect(METERS_SOURCE_FORMULA).toBe('公式计算')
    expect(METERS_SOURCE_MANUAL).toBe('人工指定')
    expect(METERS_SOURCE_FORMULA).not.toBe(METERS_SOURCE_MANUAL)
  })
})

describe('对花 / 花距进算料入参（issue #4572）', () => {
  it('「对花 = 是」⇒ 带 has_pattern + pattern_repeat（定宽买高时每幅 +1 花距）', () => {
    const params = craftCalcParamsOf(line({ craft: { hasPattern: true, patternRepeat: 0.45 } }))
    expect(params?.has_pattern).toBe(true)
    expect(params?.pattern_repeat).toBe(0.45)
  })

  it('「对花 = 否」/「未指定」⇒ 两个键都**不带**（对花为否时留着花距是自相矛盾的输入）', () => {
    expect(
      craftCalcParamsOf(line({ craft: { hasPattern: false, patternRepeat: 0.45 } }))?.has_pattern
    ).toBeUndefined()
    expect(craftCalcParamsOf(line({ craft: {} }))?.has_pattern).toBeUndefined()
    expect(craftCalcParamsOf(line({ craft: {} }))?.pattern_repeat).toBeUndefined()
  })

  it('对花 = 是但花距缺失 / 非正数 ⇒ 只带 has_pattern（**不发明花距**）', () => {
    const missing = craftCalcParamsOf(line({ craft: { hasPattern: true } }))
    expect(missing?.has_pattern).toBe(true)
    expect(missing?.pattern_repeat).toBeUndefined()
    expect(
      craftCalcParamsOf(line({ craft: { hasPattern: true, patternRepeat: 0 } }))?.pattern_repeat
    ).toBeUndefined()
    expect(
      craftCalcParamsOf(line({ craft: { hasPattern: true, patternRepeat: -1 } }))?.pattern_repeat
    ).toBeUndefined()
  })

  it('花距 / 对花开关进触发签名：改任一项 ⇒ 签名变化（否则页面留着旧口径的米数）', () => {
    const base = craftCalcSignature(
      craftCalcParamsOf(line({ craft: { hasPattern: true, patternRepeat: 0.3 } }))
    )
    const other = craftCalcSignature(
      craftCalcParamsOf(line({ craft: { hasPattern: true, patternRepeat: 0.5 } }))
    )
    const off = craftCalcSignature(craftCalcParamsOf(line({ craft: {} })))
    expect(base).not.toBe(other)
    expect(base).not.toBe(off)
  })
})

// ══════════════════════════════════════════════════════════════════════════
// issue #5202（母单 #5200 子单 C）：门幅 / 人工覆盖 / 人工加（拼次·接高·接宽）与推导方案展示
// ══════════════════════════════════════════════════════════════════════════
describe('#5202 门幅进试算入参（根因 1：签名漏项 ⇒ effect 不触发 ⇒ 静默停在旧数）', () => {
  it('带 `fabricWidth` ⇒ 请求带 `fabric_width`（引擎按 SKU 门幅算分幅与定高可行性）', () => {
    expect(craftCalcParamsOf(line({ fabricWidth: 2.8 }))?.fabric_width).toBe(2.8)
  })

  it('门幅解析不到（`null`）/ 非正数 ⇒ **不发该键**（#4877 没有缺省门幅，不猜）', () => {
    expect(craftCalcParamsOf(line({ fabricWidth: null }))?.fabric_width).toBeUndefined()
    expect(craftCalcParamsOf(line({ fabricWidth: 0 }))?.fabric_width).toBeUndefined()
    expect(craftCalcParamsOf(line({ fabricWidth: Number.NaN }))?.fabric_width).toBeUndefined()
  })

  it('改门幅 / 改加工类型 ⇒ **签名必须变**（否则改了它不重算 —— 这就是用户报的「联动死板」）', () => {
    const base = craftCalcSignature(craftCalcParamsOf(line({ fabricWidth: 2.8 })))
    const wider = craftCalcSignature(craftCalcParamsOf(line({ fabricWidth: 3.2 })))
    const mode = craftCalcSignature(
      craftCalcParamsOf(line({ fabricWidth: 2.8, cuttingModeOverride: '定宽买高' }))
    )
    expect(base).not.toBe(wider)
    expect(base).not.toBe(mode)
  })

  it('加工类型是**人工覆盖**语义：只在显式传入时才带（自动档不带 ⇒ 服务端才能给 `auto=true` 的推导）', () => {
    expect(craftCalcParamsOf(line())?.cutting_mode).toBeUndefined()
    expect(craftCalcParamsOf(line({ cuttingModeOverride: '定宽买高' }))?.cutting_mode).toBe(
      '定宽买高'
    )
    // 空串 / 纯空白 = 未指定（不落一个空键）
    expect(craftCalcParamsOf(line({ cuttingModeOverride: '  ' }))?.cutting_mode).toBeUndefined()
  })
})

describe('接高布带（issue #10490）— 勾选才带 join_band_requested', () => {
  it('勾选 ⇒ 请求带 join_band_requested=true，且进触发签名（改勾选会重算）', () => {
    const on = craftCalcParamsOf(line({ joinBandRequested: true }))!
    const off = craftCalcParamsOf(line({ joinBandRequested: false }))!
    expect(on.join_band_requested).toBe(true)
    expect(off.join_band_requested).toBeUndefined()
    expect(craftCalcSignature(on)).not.toBe(craftCalcSignature(off))
  })
})

describe('接高布带二次确认（issue #10896）— 不满足几何条件时 join_band_force', () => {
  it('仅「已勾选接高布带 且 已二次确认」时带 join_band_force，且进触发签名', () => {
    const forced = craftCalcParamsOf(line({ joinBandRequested: true, joinBandForce: true }))!
    expect(forced.join_band_force).toBe(true)
    expect(
      craftCalcParamsOf(line({ joinBandRequested: false, joinBandForce: true }))?.join_band_force
    ).toBeUndefined()
    const plain = craftCalcParamsOf(line({ joinBandRequested: true }))!
    expect(plain.join_band_force).toBeUndefined()
    expect(craftCalcSignature(forced)).not.toBe(craftCalcSignature(plain))
  })
})

describe('#5202 人工加接高（自定义无上限）/ 接宽（0 < x ≤ 0.1），非法值不发', () => {
  it('接高可超 0.1（用户自定义高度）；接宽仍 0 < x ≤ 0.1', () => {
    const params = craftCalcParamsOf(
      line({ planOverrides: { joinHeightM: 0.25, joinWidthM: 0.05 } })
    )
    expect(params?.join_height_m).toBe(0.25)
    expect(params?.join_width_m).toBe(0.05)
  })

  it('接宽超限 / 0 / 负数 / 非数 ⇒ **不发该键**；接高仅 0 / 负数 / 非数不发', () => {
    expect(joinGapOf(0.2)).toBeNull()
    expect(joinGapOf(JOIN_GAP_MAX_METERS + 0.0001)).toBeNull()
    expect(joinGapOf(0)).toBeNull()
    expect(joinGapOf(-0.05)).toBeNull()
    expect(joinGapOf('')).toBeNull()
    expect(joinGapOf(undefined)).toBeNull()
    expect(joinHeightGapOf(0.2)).toBe(0.2)
    expect(joinHeightGapOf(0)).toBeNull()
    expect(joinHeightGapOf(-0.05)).toBeNull()
    expect(joinHeightGapOf('')).toBeNull()
    const params = craftCalcParamsOf(
      line({ planOverrides: { joinHeightM: 0.2, joinWidthM: -1 } })
    )
    expect(params?.join_height_m).toBe(0.2)
    expect(params?.join_width_m).toBeUndefined()
  })

  it('拼次人工覆盖：0~3 才发（R5：≥4 **不发明**「拼4次」，超范围一律不发）', () => {
    expect(craftCalcParamsOf(line({ planOverrides: { spliceTimes: 2 } }))?.splice_times).toBe(2)
    expect(craftCalcParamsOf(line({ planOverrides: { spliceTimes: 0 } }))?.splice_times).toBe(0)
    expect(
      craftCalcParamsOf(line({ planOverrides: { spliceTimes: 4 } }))?.splice_times
    ).toBeUndefined()
    expect(
      craftCalcParamsOf(line({ planOverrides: { spliceTimes: -1 } }))?.splice_times
    ).toBeUndefined()
  })

  it('人工加也进签名（改了它必须重算，否则页面停在旧米数）', () => {
    const base = craftCalcSignature(craftCalcParamsOf(line()))
    const spliced = craftCalcSignature(
      craftCalcParamsOf(line({ planOverrides: { spliceTimes: 1 } }))
    )
    const joined = craftCalcSignature(
      craftCalcParamsOf(line({ planOverrides: { joinHeightM: 0.1 } }))
    )
    expect(base).not.toBe(spliced)
    expect(base).not.toBe(joined)
  })
})

describe('#5202 推导方案（`data.plan`）的**展示**口径 —— 前端只渲染，不推导', () => {
  it('拼次文案：1/2/3 ⇒ 服务端选项名；0 ⇒ 不拼接；≥4 ⇒ 数字 + 需人工处理（**不发明「拼4次」**）', () => {
    expect(craftPlanSpliceText({ splice_times: 2, splice_option: '拼2次' })).toBe('拼2次')
    expect(craftPlanSpliceText({ splice_times: 0, splice_option: null })).toBe('不拼接')
    expect(craftPlanSpliceText({ splice_times: 3, splice_option: null })).toBe('拼3次')
    const many = craftPlanSpliceText({ splice_times: 4, splice_option: null })
    expect(many).toContain('4')
    expect(many).toContain('人工处理')
    expect(many).not.toContain('拼4次')
    // 缺 plan ⇒ 不拼（不是「未知」）
    expect(craftPlanSpliceText(null)).toBe('不拼接')
  })

  it('R4 判据（有没有拼接）：`≥1` ⇒ true（款式冲突由页面按 `STYLE_MIXED` 判定，本函数不碰款式真值）', () => {
    expect(craftPlanHasSplice({ splice_times: 1 })).toBe(true)
    expect(craftPlanHasSplice({ splice_times: 0 })).toBe(false)
    expect(craftPlanHasSplice(null)).toBe(false)
  })

  it('候选方案名：**键名冻结于契约 #5200 §三**；未登记的键原样显示键名（不编中文名）', () => {
    expect(craftPlanCandidateLabel('fixed_width_join_width')).toBe('倒幅 + 接宽')
    expect(craftPlanCandidateLabel('fixed_width_join_height')).toBe('倒幅 + 接高')
    expect(craftPlanCandidateLabel('brand_new_key')).toBe('brand_new_key')
    expect(Object.keys(CRAFT_PLAN_CANDIDATE_LABELS)).toHaveLength(5)
  })

  it('推导依据文案：引擎 reason 里的候选键（英文）⇒ 与候选清单**同一份**中文名（2026-09-30 用户逐字「用中文术语，不要用英文」）', () => {
    // 引擎产出的原样文案（`curtain_calc.derive_plan()`：键名冻结、只做展示转换）。
    // ⚠️ **刻意不复述「选优顺序」那一句**：那是**单一真值源**口径（`docs/design/order-auto-derivation.md`），
    // 在任何别的文件里逐字复述都会被 `tests/unit_ci_workflows/test_craft_calc_ranking_order_single_source.py`
    // 判红（该守卫扫全仓的「顺序表述」）。本条只关心**候选键 → 中文名**这一段。
    const raw =
      '自动推导：选定 fixed_height —— 成品高 2.6 + 上下卷边 0.15 = 2.75 米 ≤ 门幅 2.8 米 ⇒ 定高买宽单幅可做'
    const text = craftPlanReasonText(raw)
    expect(text).toContain('选定 定高买宽 ——')
    expect(text).not.toContain('fixed_height')
    // 长键优先：`fixed_height_join_height` 不得被 `fixed_height` 截成「定高买宽_join_height」
    expect(craftPlanReasonText('选定 fixed_width_join_width')).toBe('选定 倒幅 + 接宽')
    expect(craftPlanReasonText('选定 fixed_height_join_height')).toBe('选定 定高买宽 + 接高')
    // 未登记的键 / 非字符串 ⇒ 原样（不编中文名、不造第二份枚举）
    expect(craftPlanReasonText('选定 brand_new_key')).toBe('选定 brand_new_key')
    expect(craftPlanReasonText(null)).toBe('')
    expect(craftPlanReasonText(undefined)).toBe('')
  })

  it('工艺默认名与映射表同源（工艺**不在** `plan` 里，页面只能标「系统默认 · 可改」）', () => {
    expect(CRAFT_CALC_MOUNTING_BY_CRAFT[DEFAULT_CRAFT_NAME]).toBe(CRAFT_CALC_MOUNTING)
  })
})

// ══════════════════════════════════════════════════════════════════════════
// issue #5211（母单 #5200 集成复核）：推导出的特殊选项**必须落到订单**
// —— `specialOptions` 的下游是**插工序**（`拼2次-布` / `接高-布`）与**计件**（拼次 0.8/1.2/1.6、
// 接高 1.0 元/幅）⇒ 只显示不落地 = 工人不报工、计件少发钱，且**不报错**。
// ⚠️ 落点是 `specialOptions`（工序 + 计件），**不是** `processingItems`（加工费组合键 —— 顾客侧价格，
// 是另一条通路；「拼接要不要进组合键」不在本单，见 issue #5211 的订正段与 #5214）。
// ══════════════════════════════════════════════════════════════════════════
describe('#5211 推导出的特殊选项（拼N次 / 接高）—— 名字在册 + 单点合成', () => {
  it('拼次 → 选项名：**从 `SPECIAL_OPTIONS` 读**（1/2/3）；0 / ≥4 / 非整数 ⇒ null（不发明「拼4次」）', () => {
    expect(spliceOptionNameOf(1)).toBe('拼1次')
    expect(spliceOptionNameOf(2)).toBe('拼2次')
    expect(spliceOptionNameOf(3)).toBe('拼3次')
    expect(spliceOptionNameOf(0)).toBeNull()
    expect(spliceOptionNameOf(4)).toBeNull()
    expect(spliceOptionNameOf(1.5)).toBeNull()
    // 名字**必须在册**：不在 `SPECIAL_OPTIONS` 里 ⇒ 服务端插不了工序、计件也认不出它
    expect((SPECIAL_OPTIONS as readonly string[]).includes(spliceOptionNameOf(1) ?? '')).toBe(true)
    expect((SPECIAL_OPTIONS as readonly string[]).includes(spliceOptionNameOf(2) ?? '')).toBe(true)
    expect((SPECIAL_OPTIONS as readonly string[]).includes(spliceOptionNameOf(3) ?? '')).toBe(true)
  })

  it('接高名**必须在册**（不在册 = 给订单塞一个没人认识的选项）', () => {
    expect((SPECIAL_OPTIONS as readonly string[]).includes(JOIN_HEIGHT_OPTION_NAME)).toBe(true)
  })

  it('拼次同源：服务端的 `splice_option` 是唯一真值；**人工加优先**（不得面板拼2次、订单拼1次）', () => {
    expect(derivedSpliceOptionOf({ plan: { splice_times: 2, splice_option: '拼2次' } })).toBe(
      '拼2次'
    )
    expect(
      derivedSpliceOptionOf({
        plan: { splice_times: 2, splice_option: '拼2次' },
        spliceTimesOverride: 1,
      })
    ).toBe('拼1次')
    // 人工加「不拼接」（0）⇒ 无选项（不是"拼0次"）
    expect(
      derivedSpliceOptionOf({
        plan: { splice_times: 2, splice_option: '拼2次' },
        spliceTimesOverride: 0,
      })
    ).toBeNull()
    // N≥4 / 0 / 无 plan ⇒ 不发明
    expect(derivedSpliceOptionOf({ plan: { splice_times: 4, splice_option: null } })).toBeNull()
    expect(derivedSpliceOptionOf({ plan: { splice_times: 0, splice_option: null } })).toBeNull()
    expect(derivedSpliceOptionOf({})).toBeNull()
  })

  it('接高：合法（>0，无上限）就并入；null / 0 ⇒ 不并入（防「恒加」）', () => {
    expect(derivedJoinHeightOptionOf({ plan: { join_height_m: 0.08 } })).toBe(
      JOIN_HEIGHT_OPTION_NAME
    )
    expect(derivedJoinHeightOptionOf({ joinHeightOverride: 0.1 })).toBe(JOIN_HEIGHT_OPTION_NAME)
    expect(derivedJoinHeightOptionOf({ plan: { join_height_m: 0.25 } })).toBe(
      JOIN_HEIGHT_OPTION_NAME
    )
    expect(derivedJoinHeightOptionOf({ plan: { join_height_m: null } })).toBeNull()
    expect(derivedJoinHeightOptionOf({ plan: { join_height_m: 0 } })).toBeNull()
  })

  it('生效特殊选项 = 手工勾选 ∪ 推导项 − 不采纳；**无推导 ⇒ 逐值等于手工勾选**（不是常开）', () => {
    const manual = ['加铅块']
    expect(effectiveSpecialOptionsOf({ manualOptions: manual })).toEqual(['加铅块'])
    expect(
      effectiveSpecialOptionsOf({
        manualOptions: manual,
        plan: { splice_times: 2, splice_option: '拼2次' },
      })
    ).toEqual(['加铅块', '拼2次'])
    expect(
      effectiveSpecialOptionsOf({
        manualOptions: manual,
        plan: { splice_times: 2, splice_option: '拼2次' },
        rejectedOptions: ['拼2次'],
      })
    ).toEqual(['加铅块'])
    // 商家手工勾过同一个名字 ⇒ 不重复（同一个选项不会进两次）
    expect(
      effectiveSpecialOptionsOf({
        manualOptions: ['拼2次'],
        plan: { splice_times: 2, splice_option: '拼2次' },
      })
    ).toEqual(['拼2次'])
    // 拼次 + 接高同时推导 ⇒ 两项都进（顺序稳定：拼次 → 接高）
    expect(
      derivedSpecialOptionsOf({
        plan: { splice_times: 1, splice_option: '拼1次', join_height_m: 0.05 },
      })
    ).toEqual(['拼1次', JOIN_HEIGHT_OPTION_NAME])
    // 空串 / 非字符串不进（`buildCraftSpec` 的过滤口径同源）
    expect(effectiveSpecialOptionsOf({ manualOptions: ['', '  '] })).toEqual([])
  })
})

/**
 * issue #5230（用户 2026-09-23 裁定 v2）—— 派生加工项「**拼接**」的纯函数半边。
 *
 * | 触发 | 是否派生拼接 |
 * |---|---|
 * | `接高` 生效（推导并入 / 手工勾） | ✅ |
 * | `接宽` 发生（缺口合法） | ✅（接宽**没有**选项出口，只走这条派生） |
 * | `拼N次`（几何分幅） | ❌ 判据 8 |
 * | `超高` / `超宽` / `倒幅`（自动特征） | ❌ 判据 9/10/11（**判据在页面侧**：本函数根本不接收特征，故那三条只能断言组合键） |
 * | 两个 join 都为空 | ❌ 判据 5（不得恒加） |
 * | 接高被**不采纳** | ❌ 判据 6（接缝不存在） |
 *
 * ⚠️ 为什么 `超高` / `超宽` / `倒幅` 不能派生：它们**本身**已经进顾客侧加工费组合键
 * （组合键 = `processingItems[].name` 的集合）⇒ 再多派生一个「拼接」，**每一个**判了超高的订单
 * 组合键都会多一项 ⇒ 匹配不到商家配的组合价或落到别的档 = **静默改钱**（同族事故：`正幅` 被推导进
 * 组合键 ⇒ 默认订单加工费恒 ¥0.00，issue #4592）。
 */
describe('#5230 派生「拼接」加工项 —— 接高/接宽发生才进组合键（拼N次 / 自动特征都不派生）', () => {
  it('接宽**没有**选项出口（v2 裁定「移除接宽逻辑」）：清单里没有它，也不产生任何选项名', () => {
    expect((SPECIAL_OPTIONS as readonly string[]).includes(JOIN_WIDTH_SOURCE_NAME)).toBe(false)
    // 有接宽缺口也**不并入** `specialOptions`（选项名是 join key：清单里没有 ⇒ 后端按缺工序 422）
    expect(effectiveSpecialOptionsOf({ plan: { join_width_m: 0.05 } })).toEqual([])
    expect(derivedSpecialOptionsOf({ plan: { join_width_m: 0.05 } })).toEqual([])
  })

  it('接高发生 ⇒ 派生拼接；**接高被不采纳 ⇒ 不派生**（判据 6；红证：去掉不采纳判据 ⇒ 必红）', () => {
    expect(derivedJoinSpliceItemOf({ plan: { join_height_m: 0.08 } })).toBe(SPLICE_ITEM_NAME)
    expect(derivedJoinSpliceItemOf({ joinHeightOverride: 0.1 })).toBe(SPLICE_ITEM_NAME)
    // 商家在②特殊选项里手工勾的接高 = 同一件事 ⇒ 同样派生
    expect(derivedJoinSpliceItemOf({ manualOptions: [JOIN_HEIGHT_OPTION_NAME] })).toBe(
      SPLICE_ITEM_NAME
    )
    // 不采纳接高 ⇒ 接缝不存在 ⇒ 不派生（也不产生别的名字）
    expect(
      derivedJoinSpliceItemOf({
        plan: { join_height_m: 0.08 },
        rejectedOptions: [JOIN_HEIGHT_OPTION_NAME],
      })
    ).toBeNull()
    // 缺省 ⇒ 不算发生；自定义接高 0.25 米照常派生拼接
    expect(derivedJoinSpliceItemOf({ plan: { join_height_m: null } })).toBeNull()
    expect(derivedJoinSpliceItemOf({ plan: { join_height_m: 0.25 } })).toBe(SPLICE_ITEM_NAME)
  })

  it('接宽发生 ⇒ 派生拼接（无选项通路，只有人工加 / 服务端推导两个来源）；越界 ⇒ 不派生', () => {
    expect(derivedJoinSpliceItemOf({ plan: { join_width_m: 0.05 } })).toBe(SPLICE_ITEM_NAME)
    expect(derivedJoinSpliceItemOf({ joinWidthOverride: 0.1 })).toBe(SPLICE_ITEM_NAME)
    expect(derivedJoinSpliceItemOf({ plan: { join_width_m: null } })).toBeNull()
    // 人工加超限：请求面都拒发（fail-closed）⇒ 更不该派生拼接
    expect(derivedJoinSpliceItemOf({ joinWidthOverride: 0.15 })).toBeNull()
  })

  it('判据 8：`拼N次`（几何分幅）**不**派生拼接；两个 join 都为空 ⇒ 不派生（判据 5）', () => {
    expect(derivedJoinSpliceItemOf({ plan: { splice_times: 2, splice_option: '拼2次' } })).toBeNull()
    expect(derivedJoinSpliceItemOf({ plan: { splice_times: 3, splice_option: '拼3次' } })).toBeNull()
    expect(derivedJoinSpliceItemOf({ spliceTimesOverride: 1 })).toBeNull()
    expect(
      derivedJoinSpliceItemOf({ plan: { splice_times: 2, splice_option: '拼2次' } })
    ).toBeNull()
  })

  it('依据文案的来源名与派生**同源**（接高 → 接宽，顺序稳定）；不采纳后同样为空', () => {
    expect(
      effectiveJoinSourceNamesOf({ plan: { join_height_m: 0.05, join_width_m: 0.05 } })
    ).toEqual([JOIN_HEIGHT_OPTION_NAME, JOIN_WIDTH_SOURCE_NAME])
    expect(effectiveJoinSourceNamesOf({ plan: { join_width_m: 0.05 } })).toEqual([
      JOIN_WIDTH_SOURCE_NAME,
    ])
    expect(
      effectiveJoinSourceNamesOf({
        plan: { join_height_m: 0.05 },
        rejectedOptions: [JOIN_HEIGHT_OPTION_NAME],
      })
    ).toEqual([])
    // 「有来源名」与「派生拼接」必须同真同假（两处不同源 ⇒ 界面说 A、组合键算 B）
    const withJoin = { plan: { join_width_m: 0.05 } }
    expect(effectiveJoinSourceNamesOf(withJoin).length > 0).toBe(
      derivedJoinSpliceItemOf(withJoin) !== null
    )
  })
})

// ── issue #5287 ①b（用户裁定**甲**）：项级来源必须与**请求面**同源 ───────────────────────────
describe('#5287 项级来源（甲）：每一项各带自己的来源，判据 = 该键有没有真发给引擎', () => {
  it('判据 2（红证）：只人工加接高 ⇒ **接高**是人工指定，**加工类型 / 拼次**仍是系统推导', () => {
    const params = craftCalcParamsOf(line({ planOverrides: { joinHeightM: 0.05 } }))!
    // 请求面先自证：引擎**只**收到接高（`cutting_mode` 那个键根本不存在）
    expect(params.join_height_m).toBe(0.05)
    expect(params.cutting_mode).toBeUndefined()
    expect(params.splice_times).toBeUndefined()

    const sources = craftPlanItemSourcesOf(params)
    expect(sources.joinHeightM).toBe('manual')
    expect(sources.cuttingMode).toBe('derived')
    expect(sources.spliceTimes).toBe('derived')
    expect(sources.joinWidthM).toBe('derived')
    // 商家从没点过加工类型 ⇒ 加工类型**不得**呈现为「人工指定」（#5287 ① 的原始投诉）
    expect(craftPlanSourceText(sources.cuttingMode)).toBe('系统推导')
  })

  it('判据 2：显式点过加工类型 / 拼次 ⇒ 对应项各自变人工指定（互不牵连）', () => {
    const params = craftCalcParamsOf(
      line({ cuttingModeOverride: '定宽买高', planOverrides: { spliceTimes: 2 } })
    )!
    const sources = craftPlanItemSourcesOf(params)
    expect(sources.cuttingMode).toBe('manual')
    expect(sources.spliceTimes).toBe('manual')
    expect(sources.joinHeightM).toBe('derived')
    expect(sources.joinWidthM).toBe('derived')
  })

  it('判据 2：没发请求（`params === null`）⇒ 四项都是系统推导（不谎报人工）', () => {
    expect(craftPlanItemSourcesOf(null)).toEqual({
      cuttingMode: 'derived',
      spliceTimes: 'derived',
      joinHeightM: 'derived',
      joinWidthM: 'derived',
    })
  })

  it('判据 2：块级文案是**汇总**（数项），不是项级归属的载体', () => {
    const one = craftPlanItemSourcesOf(
      craftCalcParamsOf(line({ planOverrides: { joinHeightM: 0.05 } }))!
    )
    expect(craftPlanSourceSummary(one)).toBe('来源汇总：人工指定 1 项 · 系统推导 3 项（逐项见括号）')
    const four = craftPlanItemSourcesOf(
      craftCalcParamsOf(
        line({
          cuttingModeOverride: '定宽买高',
          planOverrides: { spliceTimes: 2, joinHeightM: 0.05, joinWidthM: 0.05 },
        })
      )!
    )
    expect(craftPlanSourceSummary(four)).toBe('来源汇总：人工指定 4 项 · 系统推导 0 项（逐项见括号）')
  })

  it('越界的人工值不算「人工指定」（与请求面同源：`joinGapOf` 拒发 ⇒ 该项就是系统推导）', () => {
    // 接宽 0.15 > 上限 ⇒ `craftCalcParamsOf` **不发该键** ⇒ 引擎没收到 ⇒ 不得标人工指定
    const params = craftCalcParamsOf(line({ planOverrides: { joinWidthM: 0.15 } }))!
    expect(params.join_width_m).toBeUndefined()
    expect(craftPlanItemSourcesOf(params).joinWidthM).toBe('derived')
  })
})
