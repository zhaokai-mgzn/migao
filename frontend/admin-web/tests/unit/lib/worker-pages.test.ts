// case_ids: PG-072, UI-121
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MAX_PAGES_PER_WORKER,
  pagesPayloadOf,
  restoreDefaultPages,
  toggleOptionalPage,
  workerPageErrorDetails,
  type WorkerPagesValue,
} from '@/lib/worker-pages'

/**
 * 工人端菜单「基础页 + 能力页」收敛到服务端上限（issue #9823，线上 2026-12-14）。
 *
 * 病根不在后端：`WorkerPages.defaultPages()` 的 9 项是「未收窄 = 全开」的**默认**，
 * `MAX_PAGES_PER_WORKER = 3` 管的是**显式收窄集**。前端把两者混用 —— 勾一下「质检」就把
 * 「9 项默认页 + 能力页」当显式集全发出去（11 项 > 3）⇒ 只要「新建工人 + 勾质检/返工」必 422。
 *
 * 本文件守两层：
 * 1. **实例判据**：收敛后的具体集合（默认集 × 能力页 / 岗位默认 / 恢复默认页）；
 * 2. **类级元守卫**：穷举「未收窄默认集 × 任何能力页组合」和「任何 ≤ 上限的显式基础集 × 任意
 *    能力页」，断言**不存在可以发出超限集合的路径**（不是只钉住线上那一个 11 项的形态）。
 *    另有兜底常量与后端 `WorkerPages.MAX_PAGES_PER_WORKER` 的同值守卫 —— 两侧漂了即红。
 */

/** 与后端 `WorkerPages.defaultPages()` 同序的 9 项默认页（读面 `default_pages` 就是这个顺序）。 */
const DEFAULTS = [
  'report', 'piecework', 'order', 'cut_calc', 'shipment', 'to_ship', 'stock', 'inbound', 'reprint',
]
const OPTIONAL = ['inspect', 'rework']
const MAX = DEFAULT_MAX_PAGES_PER_WORKER

function subsets<T>(items: T[]): T[][] {
  return items.reduce<T[][]>((acc, item) => [...acc, ...acc.map((s) => [...s, item])], [[]])
}

const size = (value: WorkerPagesValue, defaults: string[]) =>
  pagesPayloadOf(value, defaults, MAX)?.length ?? 0

describe('工人端菜单收敛（issue #9823）', () => {
  it('兜底上限 = 后端 WorkerPages.MAX_PAGES_PER_WORKER（两侧漂了即红）', () => {
    const rel = 'backend/admin-api/src/main/java/com/migao/admin/worker/WorkerPages.java'
    // 两种启动目录都认（`cd frontend/admin-web && npm test` / 仓库根 `npm --prefix`）：
    const candidates = [
      path.resolve(process.cwd(), '../../', rel),
      path.resolve(process.cwd(), rel),
    ]
    const javaPath = candidates.find((candidate) => existsSync(candidate))
    expect(javaPath, `找不到 ${rel}（candidates=${candidates.join(' , ')}）`).toBeTruthy()
    const java = readFileSync(javaPath!, 'utf8')
    const matched = java.match(/MAX_PAGES_PER_WORKER\s*=\s*(\d+)/)
    // 直接比数值：常量被删/改形 ⇒ undefined/别的数，两种都当场红（不用「非空」这种存在性断言）
    expect(Number(matched?.[1])).toBe(DEFAULT_MAX_PAGES_PER_WORKER)
  })

  it('未收窄默认集（null）+ 勾 1 个能力页 ⇒ 基础页收到 2 项（目录页序），总数 3', () => {
    const { value, dropped, refused } = toggleOptionalPage(
      { pages: null, optional: [] }, 'inspect', DEFAULTS, MAX,
    )
    expect(refused).toBe(false)
    expect(value.pages).toEqual(['report', 'piecework'])
    expect(value.optional).toEqual(['inspect'])
    expect(dropped).toEqual(['order', 'cut_calc', 'shipment', 'to_ship', 'stock', 'inbound', 'reprint'])
    expect(pagesPayloadOf(value, DEFAULTS, MAX)).toEqual(['report', 'piecework', 'inspect'])
  })

  it('未收窄默认集 + 勾 2 个能力页 ⇒ 基础页只留 1 项（报工），总数 3', () => {
    const first = toggleOptionalPage({ pages: null, optional: [] }, 'inspect', DEFAULTS, MAX)
    const second = toggleOptionalPage(first.value, 'rework', DEFAULTS, MAX)
    expect(second.refused).toBe(false)
    expect(second.value.pages).toEqual(['report'])
    expect(pagesPayloadOf(second.value, DEFAULTS, MAX)).toEqual(['report', 'inspect', 'rework'])
  })

  it('显式基础页已占满上限 ⇒ 勾能力页时基础页让出名额（取消哪几项要返回给界面告知）', () => {
    const base: WorkerPagesValue = { pages: ['report', 'order', 'cut_calc'], optional: [] }
    const result = toggleOptionalPage(base, 'inspect', DEFAULTS, MAX)
    expect(result.refused).toBe(false)
    expect(result.value).toEqual({ pages: ['report', 'order'], optional: ['inspect'] })
    expect(result.dropped).toEqual(['cut_calc'])
    expect(pagesPayloadOf(result.value, DEFAULTS, MAX)).toEqual(['report', 'order', 'inspect'])
  })

  it('显式基础页还有名额 ⇒ 勾能力页照常并上', () => {
    const result = toggleOptionalPage({ pages: ['report', 'order'], optional: [] }, 'inspect', DEFAULTS, MAX)
    expect(result.refused).toBe(false)
    expect(pagesPayloadOf(result.value, DEFAULTS, MAX)).toEqual(['report', 'order', 'inspect'])
  })

  it('取消能力页只去掉它，基础页保持现状（不反向展开成默认全开）', () => {
    const result = toggleOptionalPage({ pages: ['report', 'piecework'], optional: ['inspect'] }, 'inspect', DEFAULTS, MAX)
    expect(result.refused).toBe(false)
    expect(result.value).toEqual({ pages: ['report', 'piecework'], optional: [] })
  })

  it('「默认页面」：没有能力页 ⇒ 回到未收窄（null）；有能力页 ⇒ 只回到剩余名额', () => {
    expect(restoreDefaultPages({ pages: ['report'], optional: [] }, DEFAULTS, MAX).pages).toBeNull()
    expect(restoreDefaultPages({ pages: ['report'], optional: ['inspect'] }, DEFAULTS, MAX).pages)
      .toEqual(['report', 'piecework'])
    expect(restoreDefaultPages({ pages: ['report'], optional: ['inspect', 'rework'] }, DEFAULTS, MAX).pages)
      .toEqual(['report'])
  })

  it('提交体：未收窄且无能力页 ⇒ null；全勾默认页 + 无能力页 ⇒ null', () => {
    expect(pagesPayloadOf({ pages: null, optional: [] }, DEFAULTS, MAX)).toBeNull()
    expect(pagesPayloadOf({ pages: [...DEFAULTS], optional: [] }, DEFAULTS, MAX)).toBeNull()
    expect(pagesPayloadOf({ pages: ['cut_calc'], optional: [] }, DEFAULTS, MAX)).toEqual(['cut_calc'])
  })

  it('🔴 类级守卫：不存在「未收窄默认集 × 任意能力页组合」越过上限的路径', () => {
    for (const optional of subsets(OPTIONAL)) {
      const value: WorkerPagesValue = { pages: null, optional }
      const payload = pagesPayloadOf(value, DEFAULTS, MAX)
      // 没开能力页 ⇒ null（未收窄，后端按默认集全开）；开了 ⇒ 显式集且必须在上限内
      if (optional.length === 0) {
        expect(payload).toBeNull()
        continue
      }
      // 精确值（不是「非空」）：默认集按页序收到剩余名额 + 能力页
      expect(payload).toEqual([...DEFAULTS.slice(0, MAX - optional.length), ...optional])
      expect(payload!.length).toBeLessThanOrEqual(MAX)
      expect(new Set(payload).size).toBe(payload!.length)
      for (const key of payload!) expect([...DEFAULTS, ...OPTIONAL]).toContain(key)
    }
  })

  it('🔴 类级守卫：任何「合法（≤ 上限）」的显式基础集 × 任意能力页勾选，都不会发出超限集合', () => {
    const bases = subsets(DEFAULTS.slice(0, 4)).filter((s) => s.length <= MAX)
    for (const pages of bases) {
      for (const optional of subsets(OPTIONAL)) {
        // 只从 UI 能产生的合法状态出发（商家手动取消默认页后可能停在超限态：那是显式选择，
        // 由服务端 422 + 明细上屏承接，不在本守卫的「自动收敛」范围内）
        const before = pagesPayloadOf({ pages, optional }, DEFAULTS, MAX)?.length ?? 0
        if (before > MAX) continue
        for (const key of OPTIONAL) {
          const result = toggleOptionalPage({ pages, optional }, key, DEFAULTS, MAX)
          // 被拒 ⇒ 状态原样（调用方不得提交超限集合）；未被拒 ⇒ 提交体必须在上限内
          if (result.refused) {
            expect(result.value).toEqual({ pages, optional })
          } else {
            expect(size(result.value, DEFAULTS)).toBeLessThanOrEqual(MAX)
          }
        }
      }
    }
  })

  it('422 明细：逐条取 message 并把页面键翻成人话名；没有 details ⇒ 空（交给 toast 的概括文案）', () => {
    const error = {
      response: {
        data: {
          error: {
            message: '工人端菜单有 1 处不合法',
            details: [
              { field: 'workerPages', message: '最多 3 项，你填了 11 项：[report, piecework, inspect]' },
            ],
          },
        },
      },
    }
    const labels = { report: '报工', piecework: '计件工资报表', inspect: '质检' }
    expect(workerPageErrorDetails(error, labels)).toEqual([
      '最多 3 项，你填了 11 项：[报工, 计件工资报表, 质检]',
    ])
    expect(workerPageErrorDetails(new Error('网络错误'), labels)).toEqual([])
  })
})
