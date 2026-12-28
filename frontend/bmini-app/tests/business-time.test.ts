// case_ids: BM-054
/**
 * 业务时区时间展示的单一真值 + 类级守卫（issue #10439）。
 *
 * 现象：工人「我的计件」明细行的报工时间显示 UTC（本地 13:09 ⇒ 05:09）。
 * 根因：服务端 `created_at` 是带 `Z` 的 UTC ISO；前端直接截串、不换算时区。
 * 同族：H5 报工（#10337 / #10338）、Taro 报工页（#10345 / #10346）各修一处后，
 * 我的计件 / 返工记录 / 最近返工仍各自「只切不改」——本判据收敛到一处。
 *
 * | # | 判据 | 回归时会怎么红 |
 * |---|---|---|
 * | 1 | 带时区（`Z` / `±HH:MM`）换算到 Asia/Shanghai | 改回直接截串 ⇒ 期望值红 |
 * | 2 | 不带时区保持只切不改（老形态兼容） | 一律 `new Date` 解析 ⇒ 期望值红 |
 * | 3 | 缺值 / 太短 / 坏值 ⇒ 空串（不编时间） | 回落成当前时间 ⇒ 红 |
 * | 4 | 类级：工人端时间面统一走这个真值，不再出现 `slice(0/5/11, 16)` | 新写一处截串 ⇒ 具名红 |
 */
import fs from 'fs'
import path from 'path'
import { businessClockText, businessDateTimeText } from '../src/utils/businessTime'
import { getBusinessTimeZone, setBusinessTimeZone } from '../src/utils/timezone'

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

/** 工人端时间展示的现役面（新面不得自己再截串，必须复用 businessTime）。 */
const TIME_SURFACES = [
  'src/utils/reportOverview.ts',
  'src/utils/reportState.ts',
  'src/pages/worker/piecework/index.tsx',
  'src/pages/worker/rework/index.tsx',
]

const RAW_TIME_SLICE = /slice\(\s*(0|5|11)\s*,\s*16\s*\)/

describe('业务时区时间展示单一真值（issue #10439）', () => {
  it('UTC（…Z）换算为 Asia/Shanghai（同 #10337 / #10345 口径）', () => {
    expect(businessDateTimeText('2026-12-21T05:09:00Z')).toBe('2026-12-21 13:09')
    expect(businessClockText('2026-12-21T05:09:00Z')).toBe('13:09')
  })

  it('跨日换算：UTC 16:30 ⇒ 次日 00:30', () => {
    expect(businessDateTimeText('2026-12-20T16:30:00Z')).toBe('2026-12-21 00:30')
    expect(businessClockText('2026-12-20T16:30:00Z')).toBe('00:30')
  })

  it('已带业务时区偏移（+08:00）⇒ 原值不变', () => {
    expect(businessDateTimeText('2026-12-21T13:09:00+08:00')).toBe('2026-12-21 13:09')
    expect(businessClockText('2026-12-21T13:09:00+08:00')).toBe('13:09')
  })

  it('不带时区保持只切不改（老形态兼容）', () => {
    expect(businessDateTimeText('2026-12-21T05:09')).toBe('2026-12-21 05:09')
    expect(businessClockText('2026-12-21T05:09')).toBe('05:09')
  })

  it('缺值 / 太短 / 坏时间 ⇒ 空串（不编时间）', () => {
    for (const bad of [null, undefined, '', '  ', '2026-12-21', 'not-a-dateT00:00:00Z']) {
      expect(businessDateTimeText(bad)).toBe('')
      expect(businessClockText(bad)).toBe('')
    }
  })

  it('时区跟随系统配置（issue #10777）：切到 America/New_York 后按纽约时间展示', () => {
    const original = getBusinessTimeZone()
    try {
      setBusinessTimeZone('America/New_York')
      // UTC 05:09 ⇐ 纽约夏令时 -04:00 = 01:09；切换前缺省 Asia/Shanghai = 13:09
      expect(businessDateTimeText('2026-07-04T05:09:00Z')).toBe('2026-07-04 01:09')
      expect(businessClockText('2026-07-04T05:09:00Z')).toBe('01:09')
      // 不带时区的服务端本地时间仍保持「只切不改」
      expect(businessDateTimeText('2026-12-21T05:09')).toBe('2026-12-21 05:09')
    } finally {
      setBusinessTimeZone(original)
    }
  })
})

describe('类级守卫：工人端时间面统一走业务时区真值（issue #10439）', () => {
  it('src 内只有一处 businessDateTimeText 定义', () => {
    const defs = walk(SRC).filter((f) =>
      /export\s+function\s+businessDateTimeText/.test(fs.readFileSync(f, 'utf-8')),
    )
    expect(defs.map((f) => path.relative(ROOT, f).split(path.sep).join('/'))).toEqual([
      'src/utils/businessTime.ts',
    ])
  })

  it.each(TIME_SURFACES)('%s 复用业务时区真值且不再截串时间', (surface) => {
    const src = fs.readFileSync(path.join(ROOT, surface), 'utf-8')
    expect(src).toMatch(/business(?:DateTime|Clock)Text/)
    expect(src).not.toMatch(RAW_TIME_SLICE)
  })
})
