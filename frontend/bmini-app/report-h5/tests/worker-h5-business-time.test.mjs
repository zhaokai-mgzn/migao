// case_ids: PG-018, BM-006
//
// 工人端 H5 业务时区时间展示单一真值（issue #10439）。
//
// 现象：工人端「我的计件」报工时间显示 UTC（同族时间面还有最近的返工时间）。
// 修法：H5 侧抽出 `src/business-time.mjs`，render / rework 统一复用；
// 本判据锁住「带时区换算到 Asia/Shanghai / 无时区只切不改 / 缺值空串」与类级复用。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { businessClockText, businessDateTimeText, getBusinessTimeZone, setBusinessTimeZone } from '../src/business-time.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = join(HERE, '..', 'src')

test('业务时区单一真值：UTC 换算 / 无时区只切不改 / 缺值空串', () => {
  assert.equal(businessDateTimeText('2026-12-21T05:09:00Z'), '2026-12-21 13:09')
  assert.equal(businessClockText('2026-12-21T05:09:00Z'), '13:09')
  assert.equal(businessDateTimeText('2026-12-21T13:09:00+08:00'), '2026-12-21 13:09')
  assert.equal(businessDateTimeText('2026-12-21T05:09'), '2026-12-21 05:09')
  assert.equal(businessDateTimeText('2026-12-21'), '')
  assert.equal(businessDateTimeText(null), '')
  assert.equal(businessDateTimeText('not-a-dateT00:00:00Z'), '')
})

test('类级守卫：H5 时间面统一复用业务时区真值，不再截串时间', () => {
  for (const file of ['render.mjs', 'rework.mjs']) {
    const src = readFileSync(join(SRC, file), 'utf-8')
    assert.match(src, /from '\.\/business-time\.mjs'/, `${file} 必须复用单一真值`)
    assert.doesNotMatch(src, /slice\(\s*(0|5|11)\s*,\s*16\s*\)/, `${file} 不得再截串时间`)
  }
})

test('时区跟随系统配置（issue #10777）：切到 America/New_York 后按纽约时间展示', () => {
  const original = getBusinessTimeZone()
  try {
    setBusinessTimeZone('America/New_York')
    assert.equal(businessDateTimeText('2026-07-04T05:09:00Z'), '2026-07-04 01:09')
    assert.equal(businessClockText('2026-07-04T05:09:00Z'), '01:09')
  } finally {
    setBusinessTimeZone(original)
  }
})
