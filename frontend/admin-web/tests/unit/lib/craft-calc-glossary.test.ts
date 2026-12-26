// case_ids: OR-040, OR-041
/**
 * 「算料配置」页的**口径与术语说明**（issue #4975）—— 单一真值模块的跨源守卫。
 *
 * 复用既有用例（不新增用例 ID，理由同 `OperationsProvenance.test.tsx` 的先例：新增用例会触发
 * case-trust burn-down 预算 + 与生成物争抢）：
 * - **OR-040** = 下单页系统识别 / 余量常量语义（`HEM_MARGIN` 上下卷边；宽方向的「左右覆盖余量」
 *   `SIDE_MARGIN` 已随 issue #5030 **整体退场**）；
 * - **OR-041** = 算料公式按工艺派生 + 逐片口径 + 向上进位（= 本页这些参数的消费方）。
 *
 * ## 本文件治的缺陷形态（每一条都能单独判红）
 *
 * | # | 判据 | 红证（怎么让它红） |
 * |---|---|---|
 * | 1 | 引擎配置键集 ⊆ 说明键集 | 在 `DEFAULT_CRAFT_CALC_CONFIG` 加一个键而不补文案 ⇒ 红 |
 * | 2 | `side_margin` **整体退场**（键集 / 文案 / types / 引擎配置字典 / 迁移列五处都不存在） | 任一处把它加回来 ⇒ 红（= #5030 的反向守卫） |
 * | 3 | 页面**不再自带第二份口径** | 页面里再出现旧文案字面量 / 不再引用说明模块 ⇒ 红 |
 * | 4 | 引擎配置字典**不再有** `side_margin` 键；**只剩** `hem_margin`（上下卷边） | 把 `"side_margin": SIDE_MARGIN` 加回引擎 ⇒ 红 |
 * | 5 | 说明文案里**不出现数字** | 在任一文案里写死 `0.25` 之类的值 ⇒ 红（数值只许来自真值） |
 * | 6 | 自动推算算例 = **服务端判定**的**逐字转发**（issue #5036 包 2a） | 算例文案自己拼 / 不走服务端返回 ⇒ 红 |
 * | 7 | 拼接 / 接高写明「系统不推算」「不触发工序」 | 删掉任一句 ⇒ 红（**死亡条件**见下） |
 * | 8 | 术语覆盖清单齐全 | 少一个术语 ⇒ 红 |
 *
 * ⚠️ **判据 7 是死亡条件式的**：它钉的是**当下**口径（加工项特征不触发工序）。
 * 一旦 issue #4569 裁定改为「也触发工序」，**这条必须连同文案一起改判** —— 它不是"永真"断言。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { AUTO_FEATURE_NAMES } from '@/lib/craft-auto-features'
import { SPECIAL_OPTIONS } from '@/lib/order-craft-fields'
import {
  AUTO_FEATURE_TERMS,
  CALC_FIELD_GROUPS,
  CALC_PARAM_COPY,
  CALC_SCALAR_KEYS,
  GLOSSARY_FORMULAS,
  GLOSSARY_EXAMPLE,
  MANUAL_FEATURE_TERMS,
  SPECIAL_OPTION_TERMS,
  TERM_FAMILY,
  buildAutoFeatureExamples,
  glossaryAnchorOf,
  glossaryOptionAnchorOf,
  glossaryTermAnchorOf,
} from '@/lib/craft-calc-glossary'
import type { CraftCalcConfig } from '@/types'

/**
 * 服务端替身返回（判据 6 用）—— **故意**用「只有服务端会产出的措辞」：
 * 若本模块自己拼文案，这三条断言必红（这才是「逐字转发」的判别力）。
 */
const SERVER_FIXED_HEIGHT = [{ name: '超高', source: '推算', reason: '服务端给的超高依据' }]
const SERVER_FIXED_WIDTH = [
  { name: '超宽', source: '推算', reason: '服务端给的超宽依据' },
  { name: '倒幅', source: '推算', reason: '服务端给的倒幅依据' },
]

/** 算料引擎源（**真值源**）：`backend/ai-agent-service/app/tools/curtain_calc.py` */
const CALC_SRC = resolve(__dirname, '../../../../../backend/ai-agent-service/app/tools/curtain_calc.py')
const engineSrc = readFileSync(CALC_SRC, 'utf8')

/**
 * 算料配置的**编辑面**所在文件（第二份口径的**可能落点**，必须钉住）。
 *
 * 宿主沿革（判据 3 跟着**功能体**走，不跟着旧路由走 —— 旧路由今天只是薄壳）：
 * `production/routings/page.tsx`（原页内 tab）→ `production-config/ProcessConfigBoard.tsx`（issue #6585
 * 抽板子）→ **`components/settings/CalcCaliberPanel.tsx`**（issue #6825：唯一写面搬进「算料口径」域，
 * 板子那个 tab 退役）。
 */
const PAGE_SRC = resolve(__dirname, '../../../src/components/settings/CalcCaliberPanel.tsx')
const pageSrc = readFileSync(PAGE_SRC, 'utf8')

/** 后端契约类型（`hem_margin` 的口径注释在守卫范围内；`side_margin` 应已整体退场） */
const TYPES_SRC = resolve(__dirname, '../../../src/types/index.ts')
const typesSrc = readFileSync(TYPES_SRC, 'utf8')

/** 后端迁移目录 + bootstrap 终态（**反向守卫**：`side_margin` 列不得残留，issue #5030） */
const MIGRATION_DIR = resolve(
  __dirname,
  '../../../../../backend/admin-api/src/main/resources/db/migration-archive'
)
const SCHEMA_SRC = resolve(__dirname, '../../../../../backend/admin-api/src/main/resources/db/init/schema.sql')
const schemaSrc = readFileSync(SCHEMA_SRC, 'utf8')

/** Java 侧（实体 + 写面）—— 键集/字段同属跨源收敛面 */
const JAVA_ENTITY_SRC = resolve(
  __dirname,
  '../../../../../backend/admin-api/src/main/java/com/migao/admin/entity/CraftCalcConfig.java'
)
const JAVA_SERVICE_SRC = resolve(
  __dirname,
  '../../../../../backend/admin-api/src/main/java/com/migao/admin/service/CraftCalcConfigService.java'
)

/** 说明模块自身（判据 9 的扫描面） */
const GLOSSARY_SRC = resolve(__dirname, '../../../src/lib/craft-calc-glossary.ts')
const glossarySrc = readFileSync(GLOSSARY_SRC, 'utf8')

/** 测试替身：引擎默认配置（逐值写死 = 「后端会回什么」，判据不从实现推导） */
const ENGINE_DEFAULT_CALC_CONFIG: CraftCalcConfig = {
  per_fold_single: 0.25,
  per_fold_mixed_times: { '1': 0.65, '2': 1.2 },
  margin_single: 0.2,
  margin_multi: 0.3,
  margin_mixed_single: 0.15,
  margin_mixed_multi: 0.2,
  min_fullness: 1.5,
  tiers: { standard: { fullness: 2.0, label: '标准工艺' }, economy: { fullness: 1.8, label: '经济工艺' } },
  default_formula: 'pleat',
  hem_margin: 0.3,
  join_band_max_gap: 0.06,
  meters_rounding_step: 0.1,
  // 🔴 issue #5130：两个**企业阈值**（超宽 / 超高判据）—— 缺了它们，算例的 `given` 渲染不出来
  oversize_width_threshold: 6,
  oversize_height_threshold: 4,
}

/** 引擎 `DEFAULT_CRAFT_CALC_CONFIG` 的**键集**（读源，不写死） */
function engineConfigKeys(): string[] {
  const m = engineSrc.match(/DEFAULT_CRAFT_CALC_CONFIG[^=]*=\s*MappingProxyType\(\{([\s\S]*?)\n\}\)/)
  if (!m) throw new Error('curtain_calc.py 里找不到 DEFAULT_CRAFT_CALC_CONFIG 的键块（真值源取不到）')
  return [...m[1].matchAll(/"([a-z_]+)":/g)].map((x) => x[1])
}

/** 说明模块里**全部静态文案**（判据 5 的扫描面；算例数字**不在**其中 —— 那些由真值渲染） */
function allCopyStrings(): string[] {
  const out: string[] = []
  for (const c of Object.values(CALC_PARAM_COPY)) out.push(c.label, c.hint, c.impact)
  for (const t of [...AUTO_FEATURE_TERMS, ...MANUAL_FEATURE_TERMS, ...TERM_FAMILY]) {
    out.push(t.definition, t.impact, t.criterion ?? '', t.boundary ?? '')
  }
  for (const f of GLOSSARY_FORMULAS) out.push(f.name, f.formula, f.note)
  return out
}

/**
 * 引擎侧**非标量**（结构化）配置键 —— 它们不进「标量表单」，故**不在** `CALC_SCALAR_KEYS` 里。
 *
 * 🔴 **这份清单必须显式**（issue #5137）：靠 `CALC_SCALAR_KEYS.includes()` 反推「哪些引擎键是标量」
 * 是**循环定义** —— 被测清单自己定义自己 ⇒「引擎新增标量键而清单没加」这一形态**恒真**（假绿）。
 */
const NON_SCALAR_ENGINE_KEYS = ['per_fold_mixed_times', 'tiers', 'default_formula'] as const

describe('算料配置页·口径与术语说明（issue #4975）', () => {
  it('判据 1：引擎每个配置键都有页面文案（新增键不补文案 ⇒ 红）', () => {
    const missing = engineConfigKeys().filter((k) => !(k in CALC_PARAM_COPY))
    // 注入：在引擎 DEFAULT_CRAFT_CALC_CONFIG 里加 `"hem_margin": HEM_MARGIN,` 而不补文案 ⇒ 本断言红
    expect(missing).toEqual([])
  })

  // 🔴 **issue #5137 修正（独立核验红证）**：原实现是
  // `engineConfigKeys().filter((k) => CALC_SCALAR_KEYS.includes(k))` —— **先取交集再比较**
  // ⇒ 「引擎有而清单没有」这个方向**恒真**。实测形态：注入新引擎键 + 补 `CALC_PARAM_COPY` 文案、
  // 但**不加进 `CALC_SCALAR_KEYS`** ⇒ 本文件 26/26 全绿（守卫对最该抓的形态失灵）。
  // 修法 = 用**显式**的非标量清单反推「哪些引擎键是标量」，**不拿被守卫的清单自己定义自己**。
  it('判据 1b：引擎标量键集 ↔ 说明模块的标量清单 **双向相等**（少一个 = 表单少一个输入框）', () => {
    const engineScalarKeys = engineConfigKeys().filter(
      (k) => !(NON_SCALAR_ENGINE_KEYS as readonly string[]).includes(k)
    )
    expect([...CALC_SCALAR_KEYS].sort()).toEqual(engineScalarKeys.sort())
    // 🔴 #5030 反向守卫：`side_margin` 已从两侧键集退场 —— 任一侧加回 ⇒ 本断言红
    expect([...CALC_SCALAR_KEYS]).not.toContain('side_margin')
    expect(engineConfigKeys()).not.toContain('side_margin')
  })

  // 🔴 **判据 1b 的红证**（issue #5137）：证明上面那条**不是空断言** ——
  // 把「引擎标量键集」做坏（多一个 `brand_new_scalar`）⇒ **同一个比较式必须不等**。
  // ⚠️ 这条红证在**修正前**的写法下会**失败**（旧式取交集 ⇒ 恒相等）⇒ 它对本修正是有判别力的。
  it('判据 1b 红证：引擎多一个标量键而清单没加 ⇒ 同一比较式必须判不等', () => {
    const injected = [...engineConfigKeys(), 'brand_new_scalar']
    const engineScalarKeys = injected.filter(
      (k) => !(NON_SCALAR_ENGINE_KEYS as readonly string[]).includes(k)
    )
    expect(engineScalarKeys).toContain('brand_new_scalar')
    expect([...CALC_SCALAR_KEYS].sort()).not.toEqual(engineScalarKeys.sort())
  })

  // 🔴 **issue #5137 补一条此前全仓没有的守卫**：`CALC_PARAM_COPY` 的键集必须被
  // 「标量键 ∪ 非标量键」**盖住** —— 否则文案表会出现**两边都没有**的孤儿键（各自漂移）。
  it('判据 1c：`CALC_PARAM_COPY` 的键集必须 ⊆ 标量键 ∪ 非标量键（不得有孤儿文案）', () => {
    const allowed = new Set<string>([...CALC_SCALAR_KEYS, ...NON_SCALAR_ENGINE_KEYS])
    const orphans = Object.keys(CALC_PARAM_COPY).filter((k) => !allowed.has(k))
    expect(orphans).toEqual([])
    // 反向自证（守卫非空转）：往「两边都没有」塞一个键 ⇒ 必须被抓出来
    expect([...allowed, 'ghost_key'].filter((k) => !allowed.has(k))).toEqual(['ghost_key'])
    // 且两个方向都要在面内：真实存在的非标量键确实是**允许**的（不是把面收成「仅标量键」）
    expect(Object.keys(CALC_PARAM_COPY)).toContain(NON_SCALAR_ENGINE_KEYS[1])
  })

  // 🔴 issue #5030 改判（用户 2026-09-21 裁定：「订单里的宽和高是窗户的宽高」⇒ 用料 = 窗宽 × 褶倍，
  // 不再另加左右覆盖余量）。原判据 2「`side_margin` 的口径 = 左右覆盖余量」的**前提已消失**
  // （键与常量都没了）⇒ 改成**同强度的反向守卫**：五处都不得再有这个键。
  // 红证（逐处可单独判红）：① `CALC_SCALAR_KEYS` 加回 `'side_margin'`；② `CALC_PARAM_COPY` 加回条目；
  // ③ `types/index.ts` 加回 `side_margin: number`；④ 引擎 `DEFAULT_CRAFT_CALC_CONFIG` 加回该键；
  // ⑤ 新增迁移里再出现 `ADD COLUMN … side_margin`。
  it('判据 2：`side_margin` **整体退场** —— 键集 / 文案 / types / 引擎配置字典都不存在（#5030 反向守卫）', () => {
    expect([...CALC_SCALAR_KEYS]).not.toContain('side_margin')
    expect(Object.keys(CALC_PARAM_COPY)).not.toContain('side_margin')
    expect(typesSrc).not.toContain('side_margin')
    expect(engineConfigKeys()).not.toContain('side_margin')
    // 反向自证（守卫非空转）：同一形态的**仍在场**的键必须能被这些断言面看见
    expect(typesSrc).toContain('hem_margin')
    expect(engineConfigKeys()).toContain('hem_margin')
  })

  it('判据 2b：高方向的 `hem_margin`（上下卷边）**仍在场**且口径未变（#5030 只退场宽方向）', () => {
    const copy = CALC_PARAM_COPY.hem_margin
    const text = `${copy.label}${copy.hint}${copy.impact}`
    // 注入：把 `hem_margin` 也一起删掉（或把文案改成宽方向语义）⇒ 红
    expect(text).toContain('上下卷边')
    expect(text).toContain('高方向')
    // 引擎侧自证：常量定义行与语义注释逐字一致（读源，不抄现值）
    const line = engineSrc.split('\n').find((l) => /^HEM_MARGIN\s*=/.test(l))
    if (!line) throw new Error('curtain_calc.py 里找不到 HEM_MARGIN 的常量定义行')
    expect(line).toContain('上下卷边')
  })

  it('判据 2c：后端侧 `side_margin` 同样退场 —— 迁移 / bootstrap schema / Java 实体与写面（#5030）', () => {
    // 迁移目录：不得有任何**新增**迁移再建/再写这一列。
    // ⚠️ V80 是**历史**建表迁移（当时的快照就是有这一列），V112 才是删它的那一条 ⇒ 只钉
    // 「V80 之后的文件里再出现 ADD COLUMN / INSERT 该列」这一形态（拿 V80 当 offender = 假红）。
    const migrationFiles = readdirSync(MIGRATION_DIR).filter((f) => f.endsWith('.sql'))
    // 自证解析面非空（目录读错 ⇒ 本守卫必须红，不静默空跑）
    expect(migrationFiles.length).toBeGreaterThan(50)
    const V80 = 'V80__create_craft_calc_configs.sql'
    expect(migrationFiles).toContain(V80)
    // V80 确实建过这一列（否则「后续不得再出现」这条判据就失去了前提，会变成空断言）
    expect(readFileSync(resolve(MIGRATION_DIR, V80), 'utf8')).toMatch(/side_margin\s+NUMERIC/i)
    const offenders = migrationFiles
      .filter((f) => f !== V80)
      .filter((f) => {
        // 只看**可执行 SQL**（行首非注释）—— 注释里写回滚样例（V112 就有）不算复活
        const executable = readFileSync(resolve(MIGRATION_DIR, f), 'utf8')
          .split('\n')
          .filter((l) => !/^\s*--/.test(l))
          .join('\n')
        return /ADD COLUMN[^;]*side_margin/i.test(executable)
      })
    expect(offenders).toEqual([])
    // 删列那一条必须在（回滚/重放路径靠它；删掉 ⇒ 存量库永远带着一列无消费者的参数）
    expect(migrationFiles).toContain('V112__drop_craft_calc_side_margin.sql')
    // bootstrap 终态：`side_margin` 只许出现在注释里（真实列定义形如 `side_margin NUMERIC(6,3)`）
    expect(schemaSrc).not.toMatch(/^\s*side_margin\s+[A-Z]/m)
    expect(schemaSrc).toContain('hem_margin')
    // Java 实体 + 写面：字段与键集都不得残留
    const javaEntity = readFileSync(JAVA_ENTITY_SRC, 'utf8')
    const javaService = readFileSync(JAVA_SERVICE_SRC, 'utf8')
    expect(javaEntity).not.toContain('sideMargin')
    expect(javaService).not.toContain('side_margin')
    // 反向自证：同一个写面的**仍在场**的键必须能被看见（否则上面两条是空断言）
    expect(javaService).toContain('hem_margin')
  })

  it('判据 3：编辑面不再自带第二份口径（文案一律由说明模块派生）', () => {
    // 判据面**跟着目录定义走**（不钉 `XXX.map` 这种写法）：只要页面 import 了模块的两件真值，
    // 就说明文案不是本文件自带的；再钉住「键集不是页面手抄的」这一形态。
    expect(pageSrc).toMatch(/from '@\/lib\/craft-calc-glossary'/)
    // 注入：把文案换回页面自带对象（`label: '单色每折吃布（米）'` 之类）⇒ 红
    expect(pageSrc).not.toMatch(/label:\s*'[^']*折吃布/)
    // 注入：把旧 hint 抄回页面（`hint: '定宽买高的上下卷边合计'`）⇒ 红
    //（页面注释里**引用**旧文案作为历史记录是允许的 ⇒ 只钉"作为字段值出现"这一形态）
    expect(pageSrc).not.toContain("hint: '定宽买高的上下卷边合计'")
    // 参数旁的「说明」锚点必须由模块函数驱动（而不是手写死的 id 列表）
    expect(pageSrc).not.toMatch(/id="glossary-term-(per_fold|margin|min_fullness)/)
    // 自证非空（空文件上的「不含 X」恒真）
    expect(pageSrc).toContain('calc-caliber-panel')
  })

  // 🔴 #5030 改判：原判据 3b 钉的是「types 里 `side_margin` 的注释口径」—— 该字段已删 ⇒
  // 前提消失 ⇒ 改成**同强度的反向守卫**：types 里不得再有这个字段/标识。
  it('判据 3b：后端契约类型里 `side_margin` 字段**已删**（不得残留字段或注释）（#5030）', () => {
    expect(typesSrc).not.toContain('side_margin')
    // 反向自证：同一接口里**仍在场**的高方向字段必须能被看见（否则上一条是空断言）
    expect(typesSrc).toContain('hem_margin: number')
  })

  // 🔴 #5030 改判：原判据 4 钉「引擎配置字典里 side_margin 那行注释不得说『上下卷边』」——
  // 该键已从 `DEFAULT_CRAFT_CALC_CONFIG` 删除 ⇒ 前提消失 ⇒ 改成**同强度的反向守卫**。
  it('判据 4：引擎配置字典里**不再有** `side_margin` 键；只剩 `hem_margin`（#5030）', () => {
    expect(engineConfigKeys()).not.toContain('side_margin')
    expect(engineSrc).not.toContain('"side_margin"')
    // 反向自证：高方向那行仍在（否则「没有 side_margin」可能只是整块被删）
    const line = engineSrc.split('\n').find((l) => l.includes('"hem_margin": HEM_MARGIN'))
    if (!line) throw new Error('curtain_calc.py 里找不到 DEFAULT_CRAFT_CALC_CONFIG 的 hem_margin 行')
    expect(line).toContain('上下卷边')
  })

  it('判据 5：说明文案里不出现数字（数值一律由真值渲染 ⇒ 杜绝第二份口径）', () => {
    const offenders = allCopyStrings().filter((s) => /[0-9]/.test(s))
    // 注入：把 hint 写成「每折吃布 0.25 米」⇒ 本断言红
    expect(offenders).toEqual([])
  })

  it('判据 6：算例 reason **逐字转发**服务端返回（本模块不自己拼 —— issue #5036 包 2a）', () => {
    const config = ENGINE_DEFAULT_CALC_CONFIG
    const byName = Object.fromEntries(
      buildAutoFeatureExamples(config, SERVER_FIXED_HEIGHT, SERVER_FIXED_WIDTH).map((e) => [e.name, e.reason])
    )
    // 注入：算例文案改成自己拼（不走服务端返回）⇒ 下面三条红
    expect(byName['超高']).toBe('服务端给的超高依据')
    expect(byName['超宽']).toBe('服务端给的超宽依据')
    expect(byName['倒幅']).toBe('服务端给的倒幅依据')
  })

  it('判据 6b：算例覆盖三个自动推算特征，且顺序与 AUTO_FEATURE_NAMES 同源', () => {
    const names = buildAutoFeatureExamples(
      ENGINE_DEFAULT_CALC_CONFIG,
      SERVER_FIXED_HEIGHT,
      SERVER_FIXED_WIDTH
    ).map((e) => e.name)
    // 注入：把「超宽」举例删掉 / 顺序与清单分叉 ⇒ 红
    expect(names).toEqual([...AUTO_FEATURE_NAMES])
  })

  it('判据 7：拼接 / 接高写明「系统不推算」+「只计价、不多排工序」（死亡条件绑 #4569）', () => {
    const joined = MANUAL_FEATURE_TERMS.map((t) => `${t.definition}${t.impact}${t.boundary ?? ''}`).join('')
    // 注入：删掉「系统不推算」⇒ 红（否则商家以为勾了加工项就会自动排工序）
    expect(joined).toContain('系统不推算')
    // ⚠️ 死亡条件：issue #4569 一旦裁定「加工项也触发工序」⇒ 本断言必须改判（当前口径 = 只计价）
    // 2026-10-17（#7147）：措辞由「不触发工序」改为商家可读的「不会多排一道工序」——判据强度不变
    //（承诺仍是「勾了只影响加工费、不排工序」；文案规范 P4 的原文就是「不会多排一道工序」）。
    expect(joined).toContain('不会多排一道工序')
  })

  it('判据 7b：双眼皮接高只写系统处理口径，不把研发待办（含义待查明）搬上屏', () => {
    // 2026-10-17（#7147，用户裁定「不能在产品上含有这类口语用词和不模糊的说明文案」）：
    // 旧文「具体指什么还没确认（客户也说不准）；系统不按字面猜」是**研发待办 + 口语**
    // ⇒ 从产品文案撤下（登记在 issue #7147 / 词汇底座）。注入：把这句话加回 ⇒ 红。
    const b = SPECIAL_OPTION_TERMS.find((t) => t.name === '双眼皮接高')
    if (!b) throw new Error('特殊选项术语里缺「双眼皮接高」')
    expect(b.definition).not.toContain('还没确认')
    expect(b.definition).not.toContain('客户')
    // 反向自证（撤的是"待查明"，不是整条说明）：处理口径必须还在
    expect(b.definition).toContain('「接高」')
    expect(b.definition).toContain('计价')
  })

  it('判据 8：术语覆盖清单齐全（自动推算三项 + 手选两项 + 近义词族）', () => {
    // 注入：删掉任一条 ⇒ 对应断言红
    expect(AUTO_FEATURE_TERMS.map((t) => t.name).slice().sort()).toEqual([...AUTO_FEATURE_NAMES].slice().sort())
    expect(MANUAL_FEATURE_TERMS.map((t) => t.name).slice().sort()).toEqual(['拼接', '接高'])
    const family = TERM_FAMILY.map((t) => t.name)
    for (const name of ['正幅', '定型', '拼色', '拼N次', '对缝']) {
      expect(family).toContain(name)
    }
  })

  it('判据 8b：每个术语 / 参数都有唯一锚点（页面「说明」链接不会指空）', () => {
    const anchors = [
      ...Object.keys(CALC_PARAM_COPY).map(glossaryAnchorOf),
      ...[...AUTO_FEATURE_TERMS, ...MANUAL_FEATURE_TERMS, ...TERM_FAMILY].map((t) =>
        glossaryTermAnchorOf(t.name)
      ),
    ]
    expect(new Set(anchors).size).toBe(anchors.length)
    expect(anchors.every((a) => a.startsWith('glossary-'))).toBe(true)
  })

  it('判据 9：说明模块不得复活「缺省门幅」；特征判据**不得**再引用门幅 / 褶倍（#4877 + #5130 反向守卫）', () => {
    // 注入：在说明模块里写回 `DEFAULT_DOOR_WIDTH` / `resolveDoorWidth` ⇒ 前两条红
    expect(glossarySrc).not.toContain('DEFAULT_DOOR_WIDTH')
    expect(glossarySrc).not.toContain('resolveDoorWidth')
    // 🔴 **issue #5130 改判**：旧判据钉的是「算例用的门幅必须明说『随商品而变』+『没有缺省门幅』」——
    // 算例的 `doorWidth` 已随判定面改判**删除**（判定面不再读门幅）⇒ 该前提消失。
    // 改成**同强度的反向守卫**：`超高` / `超宽` 的**判据文案**里不得再出现「门幅」或「褶倍」
    // （旧判据「与门幅比 / 含褶倍」复活 ⇒ 红），且必须写明判据是「**阈值**」（企业参数）。
    const terms = [...AUTO_FEATURE_TERMS].map((t) => `${t.criterion ?? ''}${t.boundary ?? ''}`).join('')
    // 反向自证：正文字面里仍有「门幅」这个概念可被扫到（否则 `not.toContain` 是空断言）
    expect(glossarySrc).toContain('门幅')
    expect(terms).toContain('阈值')
    expect(terms).not.toContain('门幅')
    expect(terms).not.toContain('褶倍')
    // 算例的示例门幅常量也不得回来（`GLOSSARY_EXAMPLE` 里那个字段已删，取的是净窗宽 / 净窗高）
    expect(GLOSSARY_EXAMPLE).not.toHaveProperty('doorWidth')
    expect(GLOSSARY_EXAMPLE.width).toBeGreaterThan(0)
    expect(GLOSSARY_EXAMPLE.height).toBeGreaterThan(0)
  })

  it('判据 10：拼N次写明「单色款式按单色公式、拼接只加工序」（2026-09-22 裁定 R3）', () => {
    const t = TERM_FAMILY.find((x) => x.name === '拼N次')
    if (!t) throw new Error('近义词族里缺「拼N次」')
    // 注入：删掉「单色公式」⇒ 红（旧文只讲了拼色那一半 ⇒ 商家会以为单色下拼N次也改每折用料）。
    // 真值源 = `docs/design/order-auto-derivation.md` §4 概念表 / R3（用户 2026-09-22 逐字
    // 「这里的拼几次和拼色是不同的概念，拼几次默认都按单色韩折公式或者倍数公式算」）。
    expect(t.impact).toContain('单色公式')
    expect(t.impact).toContain('只加工序')
  })
})

// ────────────────────────── 特殊选项术语（issue #4986） ──────────────────────────

/** 工序路线真值源：`SPECIAL_OPTION_ROUTINGS` = 特殊选项 → 条件工序的**唯一**映射 */
const ROUTING_SRC = resolve(__dirname, '../../../../../backend/ai-agent-service/app/production/routing.py')
const routingSrc = readFileSync(ROUTING_SRC, 'utf8')

/** 从真值源里取「特殊选项 → 条件工序」（读源，不写死任何一条）；`after` 已不再消费 */
function routingEntries(): Record<string, { operation: string }> {
  const block = routingSrc.match(/SPECIAL_OPTION_ROUTINGS[^=]*=\s*\{([\s\S]*?)\n\}/)
  if (!block) throw new Error('routing.py 里找不到 SPECIAL_OPTION_ROUTINGS（真值源取不到）')
  const out: Record<string, { operation: string }> = {}
  // issue #9851：真值源是否仍带 `after` 键都不影响本守卫 —— 只比对逻辑工序名
  for (const m of block[1].matchAll(/"([^"]+)":\s*\{[^}]*"operation":\s*"([^"]+)"/g)) {
    out[m[1]] = { operation: m[2] }
  }
  if (Object.keys(out).length === 0) throw new Error('SPECIAL_OPTION_ROUTINGS 解析为空（守卫会空转）')
  return out
}

describe('特殊选项术语（issue #4986）', () => {
  /**
   * 剔除文案里的**标识符**（选项名 / 工序名 / 锚点工序名）—— 它们本身可能含数字
   * （`拼1次-布`），但那不是「写死了数值」。判据 6 的扫描面 = 剔除后的**剩余文本**。
   */
  function withoutIdentifiers(text: string): string {
    let out = text
    for (const id of SPECIAL_OPTION_TERMS.flatMap((t) => [t.name, t.operation ?? ''])) {
      if (id !== '') out = out.split(id).join('')
    }
    return out
  }

  /**
   * 变体名 → **逻辑名**（`拼1次-布` ⇒ `拼1次`）。
   *
   * 真值源 `SPECIAL_OPTION_ROUTINGS` 给的是**变体名**（按部位派生），而前端**只许写逻辑名**
   * （硬编码变体名 = 把部位写死）—— 守卫 `tests/unit_ci_workflows/test_op_name_registry_guard.py`
   * 判据① 直接判红（本模块第一版就是被它抓到的）。
   */
  function logicalOf(name: string): string {
    return name.split('-')[0]
  }

  it('判据 1：六个术语逐字取自真实特殊选项清单（清单改名/删项 ⇒ 红）', () => {
    const missing = SPECIAL_OPTION_TERMS.map((t) => t.name).filter(
      (n) => !(SPECIAL_OPTIONS as readonly string[]).includes(n)
    )
    // 注入：把「一分为二」从 SPECIAL_OPTIONS 删掉（或说明里写错一个字）⇒ 红
    expect(missing).toEqual([])
    // 用户点名的就是这六个（多一个/少一个 ⇒ 红）
    expect(SPECIAL_OPTION_TERMS.map((t) => t.name)).toEqual([
      '拼1次',
      '拼2次',
      '拼3次',
      '接高',
      '双眼皮接高',
      '一分为二',
    ])
  })

  it('判据 2：说明里的工序映射与 routing.py 逐值一致（**逻辑名**；改一处必红）', () => {
    const entries = routingEntries()
    for (const term of SPECIAL_OPTION_TERMS) {
      if (term.operation === null) {
        // 不加工序的选项**不得**出现在映射表里（否则说明与实现相反）
        expect(Object.keys(entries)).not.toContain(term.name)
        continue
      }
      // 注入：把「接高」映射到另一道工序 ⇒ 下面红
      expect(term.operation).toBe(logicalOf(entries[term.name].operation))
      // issue #9851：锚点语义退场 —— 前端真值源不得再持有 `after` 字段（红证：类型/对象加回 ⇒ 红）
      expect(Object.prototype.hasOwnProperty.call(term, 'after')).toBe(false)
    }
  })

  it('判据 2b：说明里**不得出现变体名**（部位后缀 `-布` / `-纱` / `-帘头` / `-布料`）', () => {
    // 与 Python 守卫 test_op_name_registry_guard.py 判据① 同口径（前端源码全域扫描）——
    // 本模块第一版把「拼1次-布」写进说明，正是被那条守卫抓到的。
    const offenders = SPECIAL_OPTION_TERMS.flatMap((t) => [
      t.operation ?? '',
      t.definition,
      t.impact,
      t.boundary ?? '',
    ]).filter((s) => /-(布|纱|帘头|布料)/.test(s))
    expect(offenders).toEqual([])
    // issue #9851：说明文案不得再出现顺序 / 锚点措辞（「之后」/「追加到末尾」/「插在」）
    const orderCopy = SPECIAL_OPTION_TERMS.flatMap((t) => [t.definition, t.impact, t.boundary ?? ''])
    expect(orderCopy.filter((s) => /之后|追加到末尾|插在|插一道/.test(s))).toEqual([])
  })

  it('判据 3：拼3次写明「该拼次未设置每折用料 ⇒ 勾选即报错、不估算、不按单色替代」', () => {
    const t = SPECIAL_OPTION_TERMS.find((x) => x.name === '拼3次')
    if (!t) throw new Error('特殊选项术语里缺「拼3次」')
    const text = `${t.definition}${t.impact}${t.boundary ?? ''}`
    // 注入：把这段删掉 ⇒ 红（商家会以为拼3次与拼2次一样有系数）
    expect(text).toContain('未设置每折用料')
    expect(text).toContain('不估算')
    // 🔴 2026-10-17（#7147，读源纠错）：门禁**不看款式** —— `backend/ai-agent-service/app/api/internal.py`
    // 的 `mixed_patch_gap(request.special_options, config)` 只读 special_options
    // ⇒ 不得再写成「拼色 + 拼3次」才算料报错（旧文把条件写窄了）。
    expect(text).not.toContain('拼色 + 拼3次')
  })

  it('判据 4：双眼皮接高 = 与「接高」同一道工序 + 不得发明独立工艺', () => {
    const a = SPECIAL_OPTION_TERMS.find((x) => x.name === '接高')
    const b = SPECIAL_OPTION_TERMS.find((x) => x.name === '双眼皮接高')
    if (!a || !b) throw new Error('特殊选项术语里缺「接高」或「双眼皮接高」')
    // 注入：给「双眼皮接高」编一道自己的工序 ⇒ 红（真值源里它映射到同一道）
    expect(b.operation).toBe(a.operation)
    // 2026-10-17（#7147）：产品文案只写系统处理口径（「含义待查明」留在词汇底座/设计单，不上屏）。
    // 注入：把它写成独立工艺（如「双层接高」）⇒ 下面两条红。
    expect(b.definition).not.toContain('还没确认')
    expect(`${b.definition}${b.impact}`).toContain('不按名称另外增加工艺')
  })

  it('判据 5：一分为二 = 不加工序 / 只有历史计件系数（三层写清）', () => {
    const t = SPECIAL_OPTION_TERMS.find((x) => x.name === '一分为二')
    if (!t) throw new Error('特殊选项术语里缺「一分为二」')
    // 注入：给它写一道工序 / 加上「用料」层 ⇒ 红
    expect(t.operation).toBeNull()
    expect(t.layers).toEqual(['计件'])
    // 自 #4589 起这一档对新报工不再生效（只对以前报过的工有效）—— 不写这句会让商家以为现在还乘系数
    expect(`${t.definition}${t.impact}${t.boundary ?? ''}`).toContain('新报工不再乘系数')
  })

  it('判据 5b：特殊选项的 layers 与 #4855 的计价形态一致（拼1/2 不再按套，拼3 仍按套）', () => {
    const byName = Object.fromEntries(SPECIAL_OPTION_TERMS.map((t) => [t.name, t]))
    // 用户 2026-09-21 裁定（#4855）：拼1次 / 拼2次的元/套价停用，改按拼色加价元/米（由**款式**触发）
    // ⇒ 这两项不再挂「对客价」层（挂上会让页面暗示它们单独加价）。
    expect(byName['拼1次'].layers).not.toContain('对客价')
    expect(byName['拼2次'].layers).not.toContain('对客价')
    // 拼3次不在 #4855 范围（仍按元/套）⇒ 必须挂「对客价」层（漏了会让它看起来"不花钱"）。
    expect(byName['拼3次'].layers).toContain('对客价')
  })

  it('判据 6：文案里不出现**数值**（沿用 #4975 的纪律）', () => {
    // ⚠️ 选项名 / 工序名**本身**含数字（`拼1次-布`）—— 它们是**标识符**、不是数值
    // ⇒ 扫描前先剔除全部标识符（否则是**误红**：把正确的工序名判成"写死了数字"）
    const offenders = SPECIAL_OPTION_TERMS.flatMap((t) =>
      [t.definition, t.impact, t.boundary ?? ''].map(withoutIdentifiers)
    ).filter((s) => /[0-9]/.test(s))
    expect(offenders).toEqual([])
  })

  it('判据 6b：数值扫描**非空转**（注入一个数值 ⇒ 必须被抓到）', () => {
    // 红证卫生（本仓纪律）：断言要能红 —— 把 0.65 这类**数值**写进文案即命中
    expect(/[0-9]/.test(withoutIdentifiers('拼色每折吃布 0.65 米'))).toBe(true)
    // 反向：合法文案（只含标识符）不得被误判
    expect(/[0-9]/.test(withoutIdentifiers('插条件工序「拼1次-布」'))).toBe(false)
  })

  it('判据 7：每个术语至少影响一层（不许出现「什么都不影响」的说明）', () => {
    for (const t of SPECIAL_OPTION_TERMS) {
      expect(t.layers.length).toBeGreaterThan(0)
    }
  })

  it('判据 8：锚点走**独立命名空间**（「接高」两组都有 ⇒ 不能共用 id）', () => {
    const anchors = SPECIAL_OPTION_TERMS.map((t) => glossaryOptionAnchorOf(t.name))
    expect(new Set(anchors).size).toBe(anchors.length)
    // 注入：把特殊选项也挂到 `glossary-term-*` ⇒ 与「手选特征」组的「接高」抢同一个 DOM id ⇒ 红
    const manual = MANUAL_FEATURE_TERMS.map((t) => glossaryTermAnchorOf(t.name))
    expect(anchors.filter((a) => manual.includes(a))).toEqual([])
  })
})

/**
 * **文案语气**：「术语与算法说明」区块是**给商家看的**，不得出现口语 / 研发过程措辞
 * （issue #7147，用户 2026-10-17 逐字「不能在产品上含有这类口语用词和不模糊的说明文案」）。
 *
 * ## 为什么是**类级**守卫
 *
 * 旧文案里这类词是**逐处冒出来的**（「口语」「客户也说不准」「不替你猜」「收不到这笔钱」
 * 「真值来源」「窗帘的常态」…），改一处不解决复发 ⇒ 这里把**整个区块的可见文案**当扫描面，
 * 新增一条术语说明时不慎带回旧腔 ⇒ 当场红（`migao-dev-flow` §23 类级固化）。
 *
 * ⚠️ **边界**（照实登记）：这是**词表**判据，判不了「句子是否啰嗦 / 是否设计辩解」——
 * 那一半仍靠 `docs/design/user-facing-copy-standard.md` §3 的三档处置与评审。
 */
const COLLOQUIAL_MARKERS = [
  '口语',
  '说不准',
  '替你猜',
  '替你估',
  '看着像',
  '收不到这笔钱',
  '自己编的',
  '还没确认',
  '按设计',
  '真值',
  '常态',
  '名义',
  '历史口径',
  '系数档',
] as const

describe('文案语气：算料说明区不得出现口语 / 研发过程措辞（#7147）', () => {
  /** 扫描面 = 该区块**全部可见文案**（参数文案 + 三组术语 + 公式说明 + 特殊选项六条） */
  const surface: string[] = [
    ...Object.values(CALC_PARAM_COPY).flatMap((c) => [c.label, c.hint, c.impact]),
    ...[...AUTO_FEATURE_TERMS, ...MANUAL_FEATURE_TERMS, ...TERM_FAMILY].flatMap((t) => [
      t.name,
      t.definition,
      t.impact,
      t.criterion ?? '',
      t.boundary ?? '',
    ]),
    ...GLOSSARY_FORMULAS.flatMap((f) => [f.name, f.formula, f.note]),
    ...SPECIAL_OPTION_TERMS.flatMap((t) => [t.name, t.definition, t.impact]),
  ]

  it('判据 1：扫描面非空（否则本守卫在扫空气 —— 假绿）', () => {
    expect(surface.length).toBeGreaterThan(50)
    // 自证抽取的是**真文案**（不是一堆空串）
    expect(surface.filter((s) => s.length > 8).length).toBeGreaterThan(30)
  })

  it('判据 2：无命中（任一 marker 出现 ⇒ 红，并报出是哪一条）', () => {
    const hits = surface
      .map((s) => ({ s, m: COLLOQUIAL_MARKERS.find((m) => s.includes(m)) }))
      .filter((x) => x.m !== undefined)
      .map((x) => `[${x.m}] ${x.s}`)
    expect(hits).toEqual([])
  })

  it('判据 3（判别力自证）：把旧文案逐句喂进来 ⇒ 每句都必须被抓到', () => {
    // 这些是 #7147 撤下的原句（旧文案的**逐字留档**）—— 每条至少要命中一个 marker，
    // 否则说明 marker 表漏了那一族（本守卫退化成绿）。
    const removedCopy = [
      '拼色时的一条拼接缝（口语「拼一次」）',
      '具体指什么还没确认（客户也说不准）',
      '没登记过的拼次，系统如实报错，不替你猜',
      '不会替你估系数，也不会退回按单色算',
      '最容易混的几个词（看着像一回事，其实不在同一层）',
      '把它算进去，默认订单就配不到加工费（收不到这笔钱）',
      '每档一个名义褶倍',
      '对客价按设计未定价',
      '勾选态就是「是否定型」的真值来源',
      '价格以那张系数档为准',
    ]
    for (const line of removedCopy) {
      expect(
        COLLOQUIAL_MARKERS.some((m) => line.includes(m)),
        `marker 表漏了这一族：${line}`,
      ).toBe(true)
    }
    // 反向对照（不过度收紧）：本次改后的**新文案**不得被 marker 表误伤
    const keptCopy = [
      '拼色帘的拼次选项：勾选后按「拼1次」取每折用料，并加一道拼接工序',
      '系统按与「接高」相同的工序与计价口径处理，不按名称另外增加工艺',
      '款式为单色时，拼接只加工序、每折用料仍按单色公式',
    ]
    for (const line of keptCopy) {
      expect(COLLOQUIAL_MARKERS.some((m) => line.includes(m)), `误伤新文案：${line}`).toBe(false)
    }
  })
})

/**
 * 算料表单的**字段分组**（issue #7124）。
 *
 * ## 病灶（为什么分组需要守卫）
 *
 * 分组清单（`CALC_FIELD_GROUPS`）决定「哪个参数出现在表单的哪一块」。它漏一个键的后果**不是排得难看**，
 * 而是**那个参数在写面上隐身**：商家改不到、页面也不提示少了什么（而 `PUT` 是全量替换 ⇒
 * 隐身键会按服务端当前值原样回传，看起来「没坏」，实际是**配不了**）。
 * ⇒ 分组与标量键集必须**双向相等**；引擎新增键而没分组 ⇒ 本文件当场红。
 */
describe('算料表单字段分组（issue #7124）', () => {
  it('判据 1：分组里的每个键都必须是标量键（拼错键名 ⇒ 那个参数改不到 ⇒ 红）', () => {
    const grouped = CALC_FIELD_GROUPS.flatMap((g) => [...g.keys])
    for (const key of grouped) {
      expect(
        (CALC_SCALAR_KEYS as readonly string[]).includes(key),
        `分组里出现了不是标量键的键：${key}`,
      ).toBe(true)
    }
    // ⚠️ 「分组 ∪ 是否覆盖**全部**键」由挂载点判（`CalcCaliberPanel.test.tsx`：
    //   常用键 ≡ 分组 ∪，高级键另有其位）—— 本模块拿不到「哪些键归高级」，
    //   在这里写死一份键集就是造第二份清单。
  })

  it('判据 2：同一个键只能属于一个分组（两组抢同一个键 ⇒ 同一参数渲染两遍 ⇒ 红）', () => {
    const grouped = CALC_FIELD_GROUPS.flatMap((g) => [...g.keys])
    expect(new Set(grouped).size).toBe(grouped.length)
  })

  it('判据 3：分组 key / 标题唯一且非空（空标题 = 一块没有名字的表单）', () => {
    const keys = CALC_FIELD_GROUPS.map((g) => g.key)
    const titles = CALC_FIELD_GROUPS.map((g) => g.title)
    expect(new Set(keys).size).toBe(keys.length)
    expect(new Set(titles).size).toBe(titles.length)
    for (const g of CALC_FIELD_GROUPS) {
      expect(g.title.trim().length, `分组 ${g.key} 的标题为空`).toBeGreaterThan(0)
      expect(g.keys.length, `分组 ${g.key} 没有字段`).toBeGreaterThan(0)
    }
  })

  it('判据 4（判别力自证）：分组里出现一个不在键集的键 ⇒ 同一比较式必须判红', () => {
    // 注入形态 = 分组里拼错一个键（或引擎删了该键）⇒ 那个框渲染的是**不存在的配置项**
    const injected = [...CALC_FIELD_GROUPS.flatMap((g) => [...g.keys]), 'new_engine_scalar']
    expect(
      injected.filter((k) => !(CALC_SCALAR_KEYS as readonly string[]).includes(k)),
    ).toEqual(['new_engine_scalar'])
  })
})
