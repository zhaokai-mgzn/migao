// case_ids: BM-061, PG-018
//
// 静态守卫（issue #10298 试点）：待出库单 / 成品出库单标签的业务规则**只允许**出现在
// `frontend/bmini-app/shared/worker/`。任一壳里重新长出第二份实现 ⇒ 本文件必须变红。
//
// 同时断言两端确实消费共享层：
//   - 小程序端（Taro）：`src/utils/labels/shipLabel.ts` 与 `src/pages/worker/shipment-orders/index.tsx`
//     经路径别名 `@shared/worker/shipment.mjs` 引用；
//   - 工人端 H5：`report-h5/src/shipment.mjs` 与 `shipment-app.mjs` 经 `../../shared/worker/shipment.mjs` 引用。

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')

const SHARED = read('../../shared/worker/shipment.mjs')
const H5_SHIPMENT = read('../src/shipment.mjs')
const H5_APP = read('../src/shipment-app.mjs')
const TARO_SHIP_LABEL = read('../../src/utils/labels/shipLabel.ts')
const TARO_PAGE = read('../../src/pages/worker/shipment-orders/index.tsx')

const SHELLS = [
  ['report-h5/src/shipment.mjs', H5_SHIPMENT],
  ['report-h5/src/shipment-app.mjs', H5_APP],
  ['src/utils/labels/shipLabel.ts', TARO_SHIP_LABEL],
  ['src/pages/worker/shipment-orders/index.tsx', TARO_PAGE],
]

const RULE_NAMES = [
  'buildShipLabelRows',
  'shipLabelDateText',
  'setsText',
  'curtainTitle',
  'textOrMissing',
  'logisticsText',
  'shipLogisticsTypeText',
  'shipLabelSpec',
  'escapeHtml',
]

/** 剥注释（只用于避免注释里的示例被当成实现；不影响「函数实现」识别）。 */
function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
    .replace(/\/\/[^\n]*/g, '')
}

/** 某壳里是否**重新定义**了规则函数（函数声明 / const 赋值；重导出不算）。 */
function definedRules(source) {
  const code = stripComments(source)
  const hits = []
  for (const name of RULE_NAMES) {
    const re = new RegExp(
      `(?:^|[^\\w$])(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\s*\\(`
      + `|(?:^|[^\\w$])(?:export\\s+)?(?:const|let|var)\\s+${name}\\s*=`,
      'm',
    )
    if (re.test(code)) hits.push(name)
  }
  return hits
}

test('判别力自证：壳里注入规则函数实现 ⇒ 必被测出（重导出不误伤）', () => {
  assert.deepEqual(definedRules('export function buildShipLabelRows(order) { return [] }'), ['buildShipLabelRows'])
  assert.deepEqual(definedRules('const setsText = (order) => "x"'), ['setsText'])
  assert.deepEqual(definedRules('function curtainTitle(item) {}'), ['curtainTitle'])
  assert.deepEqual(
    definedRules("export { buildShipLabelRows, setsText } from '@shared/worker/shipment.mjs'"),
    [],
    '重导出不是第二份实现，不得误伤',
  )
  assert.deepEqual(
    definedRules('// function buildShipLabelRows() {} 历史说明\nconst x = 1'),
    [],
    '注释里的示例不得误伤',
  )
})

test('四个壳文件都没有重新定义公共规则（唯一实现只在 shared/worker/shipment.mjs）', () => {
  const offenders = []
  for (const [name, source] of SHELLS) {
    const hits = definedRules(source)
    if (hits.length > 0) offenders.push(`${name}: ${hits.join(', ')}`)
  }
  assert.deepEqual(offenders, [], `壳里出现第二份规则实现：\n${offenders.join('\n')}`)
  assert.ok(definedRules(SHARED).length >= 7, '共享层必须真的持有这些规则（否则「只允许在 shared」是空话）')
})

test('两端确实消费共享层：H5 相对路径 + Taro 路径别名 @shared', () => {
  assert.match(H5_SHIPMENT, /from '\.\.\/\.\.\/shared\/worker\/shipment\.mjs'/)
  assert.match(H5_APP, /from '\.\.\/\.\.\/shared\/worker\/shipment\.mjs'/)
  assert.match(TARO_SHIP_LABEL, /from '@shared\/worker\/shipment\.mjs'/)
  assert.match(TARO_PAGE, /from '@shared\/worker\/shipment\.mjs'/)
})

test('共享层不依赖 DOM / Taro，且不含 Chrome 78 解析不了的新语法', () => {
  const code = stripComments(SHARED)
  assert.doesNotMatch(code, /@tarojs\//, '共享层不得依赖 Taro')
  assert.doesNotMatch(code, /\b(document|window|localStorage|globalThis)\b/, '共享层不得依赖 DOM / 浏览器全局')
  assert.doesNotMatch(code, /\?\./, '不得使用可选链（Chrome 78 解析不了）')
  assert.doesNotMatch(code, /\?\?/, '不得使用空值合并（Chrome 78 解析不了）')
  assert.doesNotMatch(code, /\.\.\./, '不得使用对象 / 数组展开或 rest（口径：ES2017 可解析）')
})
