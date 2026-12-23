/**
 * 「企业参数中心」的**参数清单与文案单一真值模块**（issue #5131）—— 纯数据，无副作用。
 *
 * ## 为什么需要它
 *
 * 商家可配的参数散在 **6 个页面 / 7 张表**（见 `docs/design/tenant-params-center.md` §1）。
 * 商家的真实痛点**不是「参数太多」**，而是 **找不到** 与 **不知道改这个会变什么**。
 * 本模块是那一页的**唯一清单**：有哪些参数、属于哪个域、文案是什么、去哪改。
 *
 * ## 三条纪律（`migao-dev-flow` §22 的基线，与 `craft-calc-glossary.ts` 同源）
 *
 * 1. **文案里不出现数字** —— 数值一律由**真值渲染**（配置对象 / 服务端返回）。
 *    写死一个数 = 造第二份口径；改了参数而说明不跟着变 ⇒ **说明变假话**。
 *    本条有**机械判据**：`tests/unit/lib/tenant-params.test.ts` 用 `/\\d/` 扫全部文案。
 * 2. **口径与引擎同源** —— 算料域的参数文案**不在这里抄第二份**，直接读
 *    `craft-calc-glossary.ts` 的 `CALC_PARAM_COPY` / `CALC_SCALAR_KEYS`
 *    （那一份有「键集必须覆盖引擎全部配置键」的守卫）。
 * 3. **清单必须覆盖「商家能配的东西」** —— 算料域的 `common ∪ advanced` 必须与
 *    `CALC_SCALAR_KEYS` **双向相等**（引擎加键而本模块漏挂 ⇒ 守卫红）。
 *
 * ⚠️ **行式配置与标量参数不是一类**（这是本页最容易做错的地方）：加工费组合 / 工序库 /
 * 工序路线 / 特殊选项价 / 计件都是**列表编辑**，而算料与 AI 客服是**标量表单**。
 * 把列表塞进参数表格 = 两套交互杂糅 ⇒ 本模块对行式配置**只给入口与一句话说明**。
 *
 * 🔴 **本模块不判任何口径、不算任何钱**（同 `craft-calc-glossary.ts` 的纪律）：
 * 它只描述「有哪些参数」。判定与取价一律在服务端。
 */
import { CALC_PARAM_COPY, CALC_SCALAR_KEYS } from '@/lib/craft-calc-glossary'

/** 一个参数的页面文案（与算料配置页同形：`label` 上标签、`hint` 一行口径、`impact` 影响什么） */
export interface ParamCopy {
  label: string
  hint: string
  impact: string
}

/** 域内一条**标量**参数 */
export interface ScalarParam {
  /** 配置键（= 后端列名 = 引擎配置键，**逐字同名**；AI 客服域为后端 camelCase 字段名） */
  key: string
  copy: ParamCopy
}

/** 域内一条**行式**配置（列表编辑 ⇒ 只给入口） */
export interface RowConfigLink {
  label: string
  /** 站内路径（必须以 `/` 开头；守卫判据之一） */
  href: string
  /** 这条配置管什么 */
  hint: string
  /** **它改的是什么钱** —— 一行说清（§22 P4 的文案形态；不含数字） */
  money: string
}

/**
 * 域内一段**内联编辑**的配置（编辑器渲染在**本页内**）。
 *
 * ⚠️ 为什么需要它（而不是再开一个页面）：§22 **P1「一处入口，按域分组」**。
 * 有些参数是**行式**的（一行一个小件、列是尺寸），既塞不进标量表格，又不该另起一个配置页
 * ⇒ 折中是「挂进本域、编辑器在本页内渲染」，入口仍然**只有这一个**。
 *
 * ⚠️ 与 {@link RowConfigLink} 的分工：`rows` 是**去别处**的入口（既有的列表编辑页），
 * `inline` 是**就在这里**编辑。两者可并存于同一域。
 */
export interface InlineConfig {
  /** 面板 key —— 页面按它选渲染哪个组件；加了面板而不加渲染分支 ⇒ 守卫红（不会静默不显示） */
  panel: 'remnant-specs'
  /** 与标量参数同形的**三件套**（§22 P2） */
  copy: ParamCopy
}

/** 一个域（页面第一层分组，§22 P1） */
export interface ParamDomain {
  key: string
  label: string
  /** 这个域管什么（一句话） */
  summary: string
  /** 标量参数 · 常用（默认展开） */
  common?: ScalarParam[]
  /** 标量参数 · 高级（默认收起） */
  advanced?: ScalarParam[]
  /** 行式配置入口（与标量参数可并存） */
  rows?: RowConfigLink[]
  /** 本页内联编辑的配置（与标量参数 / 行式入口可并存） */
  inline?: InlineConfig
  /**
   * 打开**本域**所需的读码（issue #6573）—— 域级「看得见 ⇒ 打得开」。
   *
   * 不持该码 ⇒ **不渲染、不请求**（不是渲染出来再让人撞 403）。
   * `undefined` = 本域**没有读面**（只有去别处的外链入口，如 `fee` / `craft`）⇒ 恒可见。
   *
   * 🔴 取值必须与「该域第一屏读端点」的码**逐字相同**（判据口径同 `rbac/manifest.json` 的
   * `pages[].units`）：算料 = `production:view`（`GET /api/admin/production/craft-calc-config`
   * 的**方法级**注解）、AI 客服 = `system:manage`（`GET /api/admin/tenant/ai-config`）、
   * 余料回收 = `processing:manage`（`RemnantController` **类级**注解）。
   */
  requiredCode?: string
  /** 就地编辑入口（既有页面；本增量**不新建编辑器**） */
  edit?: { href: string; label: string }
}

/**
 * 算料域里**归入「高级」**的键 —— 其余一律进「常用」。
 *
 * ⚠️ 用**排除法**（而不是列出常用键）：**前提**是该键已经在 `CALC_SCALAR_KEYS` 里 ——
 * 一旦在，它就会**自动出现在「常用」**（可见 = 安全），不会因为「忘了加进本模块」而消失；
 * 要把它降级，必须显式加进下面这份清单。
 *
 * 🔴 **但这个前提本身必须有守卫**（issue #5137，独立核验红证）：本模块依赖的是
 * `CALC_SCALAR_KEYS` ↔ 引擎键集的关系，而那条关系原先**只有单向守卫**
 * （`frontend/admin-web/tests/unit/lib/craft-calc-glossary.test.ts` 判据 1b 先 `.filter()` 取交集
 * ⇒「引擎新增标量键而清单没加」恒真）。**已修为双向并补了红证** ——
 * 没有那条守卫，上面这句「自动出现」就是**空头承诺**（实测形态：注入新引擎键 + 补文案但不入清单 ⇒ 全绿）。
 */
const CALC_ADVANCED_KEYS: readonly string[] = ['min_fullness', 'meters_rounding_step']

/**
 * **AI 客服 / 会话**域的参数文案（本模块持有 —— 那一侧没有既有的说明真值模块）。
 *
 * ⚠️ 只登记**页面上真的能改**的字段（`frontend/admin-web/src/types/index.ts` 的 `AiConfig`）。
 * `tenant_ai_configs` 表里还有别的列（营业时间 / 自动转人工关键词 / 推荐策略 …），
 * 但它们**今天没有编辑入口** ⇒ **不在此列**（列一个商家改不了的参数 = 假清单）。
 */
export const AI_PARAM_COPY: Record<string, ParamCopy> = {
  botName: {
    label: 'AI 客服名称',
    hint: '只在商家端展示；顾客侧统一显示「智能客服」',
    impact: '不影响微信客服里对顾客的称谓 —— 也不参与任何算料与报价口径',
  },
  greetingTemplate: {
    label: '欢迎语',
    hint: '顾客进入微信客服会话时自动发送；留空用默认文案',
    impact: '只影响开场文案 —— 不参与任何算料与报价口径',
  },
}

/**
 * **余料回收**域的文案（本模块持有：余料那一侧没有既有的说明真值模块）。
 *
 * ⚠️ 三条约束（都有守卫）：
 * ① 文案里**不出现数字**（§22 基线 ①）—— 尺寸与金额一律由真值渲染；
 * ② **必须说清「不改钱」**：本参数只决定「余料能不能拿来做这个小件」，
 *    **不改对客价、不改加工费、不改成品尺寸**（用户裁定「不能损失客户」）；
 * ③ **必须说清默认值**：默认值为空 = 未启用（§22 P3）—— 商家最容易误以为「系统会自动推荐」。
 */
export const REMNANT_PARAM_COPY: ParamCopy = {
  label: '小件用料尺寸表',
  hint: '做一个小件需要多大一块布：用料长（沿卷长）× 用料宽（沿门幅）；系统按它挑装得下的余料',
  impact:
    '决定「余料能不能拿来做这个小件」—— 填了才启用该小件的余料匹配，不填就完全不产生匹配建议（不会凭空推荐）；' +
    '改它不改对客价、不改加工费、不改成品尺寸',
}

/** 域清单（页面按此渲染；顺序即页面顺序） */
export const PARAM_DOMAINS: readonly ParamDomain[] = [
  {
    key: 'calc',
    label: '算料',
    summary: '用布量公式与余量口径 —— 本域**每一项都直接改米数 = 改钱**',
    common: CALC_SCALAR_KEYS.filter((k) => !CALC_ADVANCED_KEYS.includes(k)).map((key) => ({
      key,
      copy: CALC_PARAM_COPY[key],
    })),
    advanced: CALC_ADVANCED_KEYS.filter((k) =>
      (CALC_SCALAR_KEYS as readonly string[]).includes(k)
    ).map((key) => ({
      key,
      copy: CALC_PARAM_COPY[key],
    })),
    requiredCode: 'production:view',
    // 🔴 2026-10-09（issue #6585）：**不再给「去算料配置」外链** —— 本域自己就是算料配置的编辑面，
    // 而它原来指向的 `/production/routings?tab=calc` 是**旧深链**。
    // 留着就是「把人送出页面去改同一份配置」—— 同族缺陷已在配置主线的「去配置」上修过一次（G3）。
    // ⚠️ 2026-10-13（issue #6825）事实更新：本域**现在就地可改**（不再是只读展示）；
    // 板子那个 tab 已退役，`?tab=calc` 由路由层重定向到本域 —— 「不给外链」的结论不变、依据更强。
  },
  {
    key: 'ai',
    label: 'AI 客服',
    summary: '客服名称只在商家端展示；欢迎语在顾客进入会话时自动发送',
    common: Object.keys(AI_PARAM_COPY).map((key) => ({ key, copy: AI_PARAM_COPY[key] })),
    requiredCode: 'system:manage',
    edit: { href: '/settings?tab=ai', label: '去 AI 客服设置' },
  },
  {
    key: 'remnant',
    label: '余料回收',
    summary: '裁剪剩下的余料怎么用起来 —— 余料只记实物可用性，不计价、不进库存金额',
    requiredCode: 'processing:manage',
    // 🔴 §22 P1：**不新造第二个配置入口** —— 小件用料尺寸表就配在**本页本域**里
    // （它是行式参数：一行一个小件、列是尺寸；另开一个 settings 段就是第二个入口）。
    inline: { panel: 'remnant-specs', copy: REMNANT_PARAM_COPY },
    rows: [
      {
        label: '余料台账',
        href: '/production/remnants',
        hint: '一块余料的来源订单 / 来源批次 / 缸号 / 尺寸 / 状态，以及报废留痕',
        money: '不改对客价 —— 余料回收只冲减内部面料成本，售价与加工费一字不动',
      },
    ],
  },
  {
    key: 'fee',
    label: '加工费',
    summary: '加工费按「工艺 + 特征」的组合定价 —— 组合命中不到，该行加工费就收不到价',
    rows: [
      {
        label: '加工费组合',
        href: '/production/processing-fees',
        hint: '按「工艺 + 自动识别特征」的组合配单价（元/米）',
        money: '直接定加工费单价 —— 改它即改钱',
      },
      {
        label: '特殊选项价',
        href: '/production/processing',
        hint: '拼次 / 接高 / 铅块一类特殊选项的对客价',
        money: '对客按套计价 —— 改它即改钱',
      },
    ],
  },
  {
    key: 'craft',
    label: '工艺',
    summary: '工序库、工序路线与计件单价 —— 决定车间要做哪些活、每道活多少钱',
    rows: [
      {
        label: '工序库',
        href: '/production/operations',
        hint: '工序名 / 单位 / 分组 / 必完 / 停用 / 计件单价',
        money: '计件单价进车间工资 —— 改它即改钱',
      },
      {
        label: '工序管理',
        href: '/production/routings',
        hint: '工艺、特殊选项与加工项命中时，加哪些工序或去掉哪些工序',
        money: '不改对客价，但改车间实际要做的活',
      },
      {
        label: '计件',
        href: '/production/piecework',
        hint: '按工序与部位的计件口径',
        money: '进车间工资 —— 改它即改钱',
      },
    ],
  },
]

/**
 * 文案合规扫描（§22 基线 ①「文案里**不出现数字**」的可执行判据）—— **纯函数，供守卫与红证共用**。
 *
 * @returns 违规描述列表；**空 = 合规**。
 *
 * ⚠️ 之所以做成**接收任意映射的纯函数**、而不是直接扫本模块常量：守卫必须能**注入一份坏文案**
 * 并断言它被判出来 —— 否则「扫了但扫不出」与「根本没扫」在测试里长得一模一样（空断言）。
 */
export function findCopyViolations(copies: Record<string, ParamCopy>): string[] {
  const bad: string[] = []
  for (const [key, copy] of Object.entries(copies)) {
    for (const field of ['label', 'hint', 'impact'] as const) {
      const text = copy?.[field]
      if (!text || !text.trim()) bad.push(`${key}.${field} 为空`)
      else if (/\d/.test(text)) bad.push(`${key}.${field} 含数字：${text}`)
    }
  }
  return bad
}

/** 域清单的结构与文案扫描（同上：**可注入的纯函数**，供守卫与红证共用） */
export function findDomainViolations(domains: readonly ParamDomain[]): string[] {
  const bad: string[] = []
  const seen = new Set<string>()
  for (const d of domains) {
    if (!d.key || !d.label || !d.summary) bad.push(`域 ${d.key || '(缺 key)'} 的 key/label/summary 必须非空`)
    if (seen.has(d.key)) bad.push(`域 key 重复：${d.key}`)
    seen.add(d.key)
    for (const field of ['label', 'summary'] as const) {
      if (d[field] && /\d/.test(d[field])) bad.push(`域 ${d.key}.${field} 含数字：${d[field]}`)
    }
    for (const r of d.rows ?? []) {
      if (!r.href.startsWith('/')) bad.push(`域 ${d.key} 的入口 ${r.label} 的 href 必须以 / 开头`)
      if (!r.money?.trim()) bad.push(`域 ${d.key} 的入口 ${r.label} 缺「钱在哪」说明`)
      else if (/\d/.test(r.money)) bad.push(`域 ${d.key} 的入口 ${r.label} 的 money 含数字`)
      if (!r.hint?.trim()) bad.push(`域 ${d.key} 的入口 ${r.label} 缺 hint`)
    }
    if (d.edit && !d.edit.href.startsWith('/')) bad.push(`域 ${d.key} 的编辑入口 href 必须以 / 开头`)
    // 内联配置（`inline`）的三件套与标量参数**同一口径**扫（§22 P2：每参数都有 label+hint+impact；
    // 只给 label 看不出口径 —— 内联配置没有豁免）
    if (d.inline) {
      bad.push(...findCopyViolations({ [`${d.key}.inline`]: d.inline.copy }))
    }
    bad.push(...findCopyViolations(Object.fromEntries((d.common ?? []).map((p) => [p.key, p.copy]))))
    bad.push(...findCopyViolations(Object.fromEntries((d.advanced ?? []).map((p) => [p.key, p.copy]))))
  }
  return bad
}

/**
 * 「算料域必须覆盖引擎全部配置键」的**双向差集**（§22 基线 ③）—— 同上，可注入。
 *
 * @returns `{missing, extra}`：`missing` = 引擎有而本模块没挂（商家看不见）；`extra` = 本模块挂了引擎没有的。
 */
export function calcKeySetDiff(
  domains: readonly ParamDomain[],
  scalarKeys: readonly string[]
): { missing: string[]; extra: string[] } {
  const calc = domains.find((d) => d.key === 'calc')
  const shown = new Set([
    ...(calc?.common ?? []).map((p) => p.key),
    ...(calc?.advanced ?? []).map((p) => p.key),
  ])
  const engine = new Set(scalarKeys)
  return {
    missing: [...engine].filter((k) => !shown.has(k)),
    extra: [...shown].filter((k) => !engine.has(k)),
  }
}

/**
 * 读面 `source` ⇒ 该租户**是否配置过**算料口径。
 *
 * `'default'` = 本租户**没有**配置行，表里的值**全部**是算料引擎默认值；
 * `'stored'` = 商家配置行。⚠️ 逐键「我改过没有」需要读面补 `defaults` 字段
 * （见 `docs/design/tenant-params-center.md` §6 未实装登记），**本增量只到租户级**。
 */
export function isUsingEngineDefault(source: string | undefined | null): boolean {
  return source !== 'stored'
}

/** 取某域的标量参数总数（页面与守卫共用，避免两处各数一遍） */
export function scalarCountOf(domain: ParamDomain): number {
  return (domain.common?.length ?? 0) + (domain.advanced?.length ?? 0)
}
