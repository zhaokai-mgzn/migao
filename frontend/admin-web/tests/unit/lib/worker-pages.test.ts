// case_ids: PG-072, UI-121
import { describe, expect, it } from 'vitest'
import {
  pagesPayloadOf,
  restoreDefaultPages,
  toggleOptionalPage,
  workerPageErrorDetails,
  type WorkerPagesValue,
} from '@/lib/worker-pages'

/**
 * 工人端菜单勾选口径（issue #9823，线上 2026-12-14；2026-12-15 用户逐字「不能有3项限制，改掉」）。
 *
 * 不变量（**没有每工人菜单项数上限**）：
 * 1. 勾/取消能力页只增删该键，基础页（`pages`）原样不动 —— 不存在因勾能力页丢基础页的路径；
 * 2. 提交体 = 全部选中（基础 + 能力页）的合法集合；未收窄且没开能力页 ⇒ null；
 * 3. 「默认页面」：没有能力页 ⇒ 回到未收窄（null）；有能力页 ⇒ 恢复全部默认页（能力页保留）；
 * 4. 类级元守卫：穷举「任意基础集 × 任意能力页组合 × 每个能力页勾选」，都不丢基础页、原始键一个不少。
 */

/** 与后端 `WorkerPages.defaultPages()` 同序的 9 项默认页（读面 `default_pages` 就是这个顺序）。 */
const DEFAULTS = [
  'report', 'piecework', 'order', 'cut_calc', 'shipment', 'to_ship', 'stock', 'inbound', 'reprint',
]
const OPTIONAL = ['inspect', 'rework']

function subsets<T>(items: T[]): T[][] {
  return items.reduce<T[][]>((acc, item) => [...acc, ...acc.map((s) => [...s, item])], [[]])
}

describe('工人端菜单勾选：无 3 项上限（2026-12-15）', () => {
  it('未收窄（null）+ 勾 1 个能力页 ⇒ 基础页不动（仍 null），提交体 = 全部默认页 + 能力页（10 项）', () => {
    const result = toggleOptionalPage({ pages: null, optional: [] }, 'inspect')
    expect(result).toEqual({ pages: null, optional: ['inspect'] })
    expect(pagesPayloadOf(result, DEFAULTS)).toEqual([...DEFAULTS, 'inspect'])
  })

  it('未收窄 + 勾 2 个能力页 ⇒ 提交体 = 全 11 项（9 默认 + 2 能力页，无截断）', () => {
    const first = toggleOptionalPage({ pages: null, optional: [] }, 'inspect')
    const second = toggleOptionalPage(first, 'rework')
    expect(second).toEqual({ pages: null, optional: ['inspect', 'rework'] })
    expect(pagesPayloadOf(second, DEFAULTS)).toEqual([...DEFAULTS, ...OPTIONAL])
  })

  it('显式基础页 3 项已占满旧上限 ⇒ 勾能力页不再让出名额，基础页原样保留、提交 4 项', () => {
    const base: WorkerPagesValue = { pages: ['report', 'order', 'cut_calc'], optional: [] }
    const result = toggleOptionalPage(base, 'inspect')
    expect(result).toEqual({ pages: ['report', 'order', 'cut_calc'], optional: ['inspect'] })
    expect(pagesPayloadOf(result, DEFAULTS)).toEqual(['report', 'order', 'cut_calc', 'inspect'])
  })

  it('显式基础页还有名额 ⇒ 勾能力页照常并上', () => {
    const result = toggleOptionalPage({ pages: ['report', 'order'], optional: [] }, 'inspect')
    expect(pagesPayloadOf(result, DEFAULTS)).toEqual(['report', 'order', 'inspect'])
  })

  it('取消能力页只去掉它，基础页保持现状（不反向展开成默认全开）', () => {
    const result = toggleOptionalPage({ pages: ['report', 'piecework'], optional: ['inspect'] }, 'inspect')
    expect(result).toEqual({ pages: ['report', 'piecework'], optional: [] })
  })

  it('「默认页面」：没有能力页 ⇒ 回到未收窄（null）；有能力页 ⇒ 恢复全部默认页（能力页保留）', () => {
    expect(restoreDefaultPages({ pages: ['report'], optional: [] }, DEFAULTS).pages).toBeNull()
    const withOne = restoreDefaultPages({ pages: ['report'], optional: ['inspect'] }, DEFAULTS)
    expect(withOne).toEqual({ pages: DEFAULTS, optional: ['inspect'] })
    expect(pagesPayloadOf(withOne, DEFAULTS)).toEqual([...DEFAULTS, 'inspect'])
    const withBoth = restoreDefaultPages({ pages: ['report'], optional: OPTIONAL }, DEFAULTS)
    expect(withBoth).toEqual({ pages: DEFAULTS, optional: OPTIONAL })
    expect(pagesPayloadOf(withBoth, DEFAULTS)).toEqual([...DEFAULTS, ...OPTIONAL])
  })

  it('提交体：未收窄且无能力页 ⇒ null；全勾默认页 + 无能力页 ⇒ null；显式基础集照常提交', () => {
    expect(pagesPayloadOf({ pages: null, optional: [] }, DEFAULTS)).toBeNull()
    expect(pagesPayloadOf({ pages: [...DEFAULTS], optional: [] }, DEFAULTS)).toBeNull()
    expect(pagesPayloadOf({ pages: ['cut_calc'], optional: [] }, DEFAULTS)).toEqual(['cut_calc'])
  })

  it('🔴 类级守卫：不存在「勾能力页 ⇒ 丢基础页」的路径（穷举任意基础集 × 任意能力页组合）', () => {
    const bases: (string[] | null)[] = [null, ...subsets(DEFAULTS)]
    for (const pages of bases) {
      const base = pages === null ? DEFAULTS : pages
      for (const optional of subsets(OPTIONAL)) {
        for (const key of OPTIONAL) {
          const result = toggleOptionalPage({ pages, optional }, key)
          // 基础页原样不动（null 仍是 null，显式集合逐值不变）—— 改回「自动收窄」⇒ 本条红
          expect(result.pages).toEqual(pages)
          const expectedOptional = optional.includes(key)
            ? optional.filter((k) => k !== key)
            : [...optional, key]
          expect(result.optional).toEqual(expectedOptional)
          const payload = pagesPayloadOf(result, DEFAULTS)
          if (payload === null) {
            // 发 null 的唯一合法形态：没开能力页 + 基础页 = 未收窄或全勾默认页
            expect(expectedOptional).toEqual([])
            expect(base.slice().sort()).toEqual([...DEFAULTS].sort())
            continue
          }
          // 全部选中（基础 + 能力页）都还在：不丢基础页、不截断能力页
          for (const k of base) expect(payload).toContain(k)
          for (const k of expectedOptional) expect(payload).toContain(k)
        }
      }
    }
  })

  it('🔴 类级守卫：全 11 项可选可提交（默认全勾 + 两个能力页，恢复默认页后同样 11 项）', () => {
    let value: WorkerPagesValue = { pages: null, optional: [] }
    for (const key of OPTIONAL) value = toggleOptionalPage(value, key)
    expect(pagesPayloadOf(value, DEFAULTS)).toEqual([...DEFAULTS, ...OPTIONAL])
    const restored = restoreDefaultPages({ pages: ['report'], optional: value.optional }, DEFAULTS)
    expect(pagesPayloadOf(restored, DEFAULTS)).toEqual([...DEFAULTS, ...OPTIONAL])
  })

  it('422 明细：逐条取 message 并把页面键翻成人话名；没有 details ⇒ 空（交给 toast 的概括文案）', () => {
    const error = {
      response: {
        data: {
          error: {
            message: '工人端菜单有 1 处不合法',
            details: [
              {
                field: 'workerPages',
                message: '不是工人端页面键：legacy_page（合法页面键：[report, piecework, inspect]）',
              },
            ],
          },
        },
      },
    }
    const labels = { report: '报工', piecework: '计件工资报表', inspect: '质检' }
    expect(workerPageErrorDetails(error, labels)).toEqual([
      '不是工人端页面键：legacy_page（合法页面键：[报工, 计件工资报表, 质检]）',
    ])
    expect(workerPageErrorDetails(new Error('网络错误'), labels)).toEqual([])
  })
})
