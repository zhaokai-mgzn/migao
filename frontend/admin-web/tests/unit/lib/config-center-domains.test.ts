// case_ids: UI-054
/**
 * 配置目录（`/settings` 首页）的**域目录单一真值模块**守卫（issue #6580 → #10749 改版）。
 *
 * 首页分组 / 域入口 / 搜索 / 域子页页头**只从这里渲染**（页面不写死任何域名字面量）。
 * 红证形态：
 * - 少写一个域 / 改 key ⇒ 判据 1 红（URL 契约随之失效）；
 * - 域挂到不存在的组 / 某必配组没有域 / 有域没归组 ⇒ 判据 2 红；
 * - 某个域没有 `impact` / `keywords` ⇒ 判据 3 红（域页缺「改它会怎样」/ 搜索搜不到）；
 * - MAINLINE_STEPS 顺序与必配组顺序不一致 ⇒ 判据 4 红（两条顺序又分叉了）。
 */
import { describe, expect, it } from 'vitest'
import {
  CONFIG_DOMAINS,
  CONFIG_GROUPS,
  domainsOfGroup,
  optionalDomains,
  searchDomains,
  findDomain,
  findGroup,
  mainlineStepsOfDomain,
  resolveDomainKey,
  LEGACY_DOMAIN_ALIASES,
} from '@/lib/config-center-domains'
import { MAINLINE_STEPS, worstState } from '@/lib/config-readiness'

/** 域 key 清单（URL 契约，改它 = 旧链接失效） */
const EXPECTED_KEYS = [
  'calc',
  'processing-items',
  'fee-combinations',
  'operation-prices',
  'craft-route',
  'cutting-height',
  'logistics',
  'remnant-sizes',
  'business',
  'ai',
  'notifications',
] as const

describe('判据 1：域目录 —— key 逐字齐全', () => {
  it('`CONFIG_DOMAINS` 的 key 序列与设计真值源逐字一致（改名/漏项 ⇒ 红）', () => {
    expect(CONFIG_DOMAINS.map((d) => d.key)).toEqual([...EXPECTED_KEYS])
  })

  it('每个域的 key / label / summary / impact / requiredCode / keywords 都非空', () => {
    for (const d of CONFIG_DOMAINS) {
      expect(d.key, JSON.stringify(d)).toBeTruthy()
      expect(d.label.trim(), d.key).toBeTruthy()
      expect(d.summary.trim(), d.key).toBeTruthy()
      expect(d.impact.trim(), d.key).toBeTruthy()
      expect(d.requiredCode.trim(), d.key).toBeTruthy()
      expect(d.keywords.length, `${d.key} 没有搜索关键词`).toBeGreaterThan(0)
    }
  })

  it('key 不重复（重复 ⇒ 同一个 testid/URL 指向两个域）', () => {
    expect(new Set(CONFIG_DOMAINS.map((d) => d.key)).size).toBe(CONFIG_DOMAINS.length)
  })
})

describe('判据 2：必配三组 + 选配域（不许空组 / 幽灵组 / 漏挂）', () => {
  it('必配组 key 与顺序逐字（报价 → 生产 → 省料）', () => {
    expect(CONFIG_GROUPS.map((g) => g.key)).toEqual(['quote', 'production', 'material'])
    for (const g of CONFIG_GROUPS) {
      expect(g.label.trim(), g.key).toBeTruthy()
      expect(g.question.trim(), g.key).toBeTruthy()
    }
  })

  it('每个必配域所属组都真实存在；每条必配组都有域（不摆空壳组）', () => {
    const groupKeys = new Set(CONFIG_GROUPS.map((g) => g.key))
    for (const d of CONFIG_DOMAINS) {
      if (d.group !== null) expect(groupKeys.has(d.group), `${d.key} 挂在未知组 ${d.group}`).toBe(true)
    }
    for (const g of CONFIG_GROUPS) {
      expect(domainsOfGroup(g.key).length, `组 ${g.key} 是空的`).toBeGreaterThan(0)
    }
  })

  it('域顺序 = 必配组顺序（组内按依赖）后接选配域；不重不漏', () => {
    const ordered = [
      ...CONFIG_GROUPS.flatMap((g) => domainsOfGroup(g.key).map((d) => d.key)),
      ...optionalDomains().map((d) => d.key),
    ]
    expect(ordered).toEqual(CONFIG_DOMAINS.map((d) => d.key))
    expect(optionalDomains().map((d) => d.key)).toEqual(['business', 'ai', 'notifications'])
  })

  it('`findDomain` / `findGroup` / `resolveDomainKey`：已知命中，未知返回 undefined（不编默认）', () => {
    for (const d of CONFIG_DOMAINS) expect(findDomain(d.key)).toBe(d)
    expect(findDomain('nope')).toBeUndefined()
    expect(findDomain(null)).toBeUndefined()
    expect(findGroup('quote')?.label).toBe('报价规则')
    expect(findGroup(null)).toBeUndefined()
    expect(findGroup('nope')).toBeUndefined()
    expect(resolveDomainKey('calc')).toBe('calc')
    expect(resolveDomainKey('nope')).toBeUndefined()
    expect(resolveDomainKey(null)).toBeUndefined()
    // 特殊选项已并入加工项域：旧深链仍落到统一入口
    expect(resolveDomainKey('special-options')).toBe('processing-items')
    for (const [from, to] of Object.entries(LEGACY_DOMAIN_ALIASES)) {
      expect(CONFIG_DOMAINS.map((d) => d.key), `${from} 已是现役域 ⇒ 别名条目陈旧`).not.toContain(from)
      expect(CONFIG_DOMAINS.map((d) => d.key), `${from} → ${to} 的目标不是现役域`).toContain(to)
      expect(resolveDomainKey(from)).toBe(to)
    }
  })
})

describe('判据 3：主线覆盖与搜索', () => {
  it('域声明的 mainlineSteps 都真实存在于 MAINLINE_STEPS', () => {
    const stepKeys = new Set(MAINLINE_STEPS.map((s) => s.key))
    for (const d of CONFIG_DOMAINS) {
      for (const step of mainlineStepsOfDomain(d)) {
        expect(stepKeys.has(step), `${d.key} 声明了不存在的步骤 ${step}`).toBe(true)
      }
    }
  })

  it('只有真被主线覆盖的域才声明 mainlineSteps（选配三域（企业资料已摘出为二级菜单页）/ 未判域全部为空）', () => {
    expect(mainlineStepsOfDomain(findDomain('calc')!)).toEqual(['calc'])
    expect(mainlineStepsOfDomain(findDomain('operation-prices')!)).toEqual(['operations'])
    expect(mainlineStepsOfDomain(findDomain('craft-route')!)).toEqual(['routings', 'default-route'])
    for (const key of ['business', 'ai', 'notifications', 'cutting-height']) {
      expect(mainlineStepsOfDomain(findDomain(key)!), key).toEqual([])
    }
  })

  it('🔴 主线顺序 ≡ 首页必配组 / 域顺序（同一份顺序，不再分叉）', () => {
    const declared = CONFIG_GROUPS.flatMap((g) =>
      domainsOfGroup(g.key).flatMap((d) => d.mainlineSteps),
    )
    expect(MAINLINE_STEPS.map((s) => s.key)).toEqual(declared)
  })

  it('一个域覆盖多步 ⇒ 徽标取最差（徽标口径仍在 config-readiness）', () => {
    expect(worstState(['done', 'todo', 'done'])).toBe('todo')
    expect(worstState(['done', 'unknown'])).toBe('unknown')
    expect(worstState(['done', 'done'])).toBe('done')
    expect(worstState([])).toBeNull()
    expect(worstState([undefined, undefined])).toBeNull()
  })

  it('搜索按商家叫法命中：批量派单→经营设置、算料→算料口径、欢迎语→AI 客服；空串返回全部；查无返回空', () => {
    expect(searchDomains('批量派单').map((d) => d.key)).toContain('business')
    expect(searchDomains('算料').map((d) => d.key)).toContain('calc')
    expect(searchDomains('欢迎语').map((d) => d.key)).toContain('ai')
    expect(searchDomains('   ').map((d) => d.key)).toEqual(CONFIG_DOMAINS.map((d) => d.key))
    expect(searchDomains('zzz-不存在')).toEqual([])
  })
})
