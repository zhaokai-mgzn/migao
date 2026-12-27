// case_ids: UI-148
//
// WebView 83 无 flex `gap` 的**类级守卫**（issue #10604 W3，承接 issue #8336 / UI-148）。
//
// 病灶：`styles.css` 里 `.no-flex-gap` 兜底漏了约 20 个 `display:flex + gap` 容器
// （真机 WebView 78 复现：待出库卡片贴在一起、订单号/客户粘成串、纸面 label/value 贴紧）。
// 只补这 20 个 = 下次加一个容器又漏 ⇒ 本文件自动枚举 CSS 里所有 flex+gap 容器并要求：
//   ① 每个容器在 `.no-flex-gap` 下都有间距兜底（**未登记即红**；豁免表当前为空，只能缩短）；
//   ② 兜底方向正确：column 容器补 margin-top、row 容器补 margin-left；
//   ③ `flex-wrap: wrap` 的行容器还要有行距（margin-bottom / margin-top）；
//   ④ 机台 body 的窄屏方向（≤767 是 column，不是 row）：margin-top 24、margin-left 0
//      （旧实现错给 margin-left 24 ⇒ 第二列左移且无纵向间距）。
//   ⑤ 判别力自证：注入一个没有兜底的 flex+gap 容器 ⇒ 判据必须红（不是空断言）。
//
// 零依赖：`node --test` + 手写 CSS 规则扫描（不引 postcss —— 最少代码阶梯）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const CSS_SRC = read('../src/styles.css')

const stripCssComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

function parseDecls(body) {
  const decls = {}
  for (const chunk of body.split(';')) {
    const at = chunk.indexOf(':')
    if (at < 0) continue
    const key = chunk.slice(0, at).trim().toLowerCase()
    const value = chunk.slice(at + 1).trim().replace(/\s+/g, ' ')
    if (key) decls[key] = value
  }
  return decls
}

/** 展开媒体块，返回 `[{ selector, decls }]`（同时记录所在媒体块原文的前缀，供方向判据用）。 */
export function parseRules(css) {
  const src = stripCssComments(css)
  const out = []
  let buf = ''
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (ch === '{') {
      let depth = 1
      let j = i + 1
      while (j < src.length && depth > 0) {
        if (src[j] === '{') depth += 1
        else if (src[j] === '}') depth -= 1
        j += 1
      }
      const body = src.slice(i + 1, j - 1)
      const selector = buf.trim().replace(/\s+/g, ' ')
      if (selector.startsWith('@')) out.push(...parseRules(body))
      else if (selector) out.push({ selector, decls: parseDecls(body) })
      buf = ''
      i = j
      continue
    }
    if (ch === '}') {
      buf = ''
      i += 1
      continue
    }
    buf += ch
    i += 1
  }
  return out
}

/**
 * 显式豁免（**只许缩短**；每条必须写清为什么不需要 `.no-flex-gap` 兜底）。
 *
 * 当前为空 —— `display:flex` + `gap` 的容器一个都不豁免（grid 的 gap 自 Chrome 57 起就支持，
 * 所以 `.wh5-machine__body` 在 ≥768 的 grid 形态本来就不在本判据的 flex 清单里）。
 */
const EXEMPT = new Map([])

/** 从规则里枚举出所有「display:flex 系 + 非零 gap」的容器选择器。 */
export function flexGapContainers(rules) {
  const containers = new Map()
  for (const rule of rules) {
    for (const rawSel of rule.selector.split(',')) {
      const sel = rawSel.trim()
      if (!sel || sel.startsWith('.no-flex-gap') || sel.includes('.no-flex-gap')) continue
      if (!/^(inline-)?flex$/.test(rule.decls.display ?? '')) continue
      const gap = rule.decls.gap
      if (!gap || /^0(\s+0)?$/.test(gap)) continue
      const merged = { ...(containers.get(sel)?.decls ?? {}), ...rule.decls }
      containers.set(sel, { selector: sel, decls: merged })
    }
  }
  return containers
}

/** 所有 `.no-flex-gap` 兜底规则（拆逗号后的单条选择器）。 */
function fallbackSelectors(rules) {
  const out = []
  for (const rule of rules) {
    for (const rawSel of rule.selector.split(',')) {
      const sel = rawSel.trim()
      if (sel.startsWith('.no-flex-gap ')) out.push({ selector: sel, decls: rule.decls })
    }
  }
  return out
}

function fallbacksFor(container, fallbacks) {
  const target = `.no-flex-gap ${container}`
  return fallbacks.filter((f) => f.selector === target
    || f.selector.startsWith(`${target} `)
    || f.selector.startsWith(`${target}>`))
}

/** 判据本体（吃 CSS 文本 ⇒ 可对内存变异跑，判别力自证用）。 */
export function auditFlexGapFallbacks(css) {
  const rules = parseRules(css)
  const containers = flexGapContainers(rules)
  const fallbacks = fallbackSelectors(rules)
  const errors = []
  for (const [sel, info] of containers) {
    if (EXEMPT.has(sel)) continue
    const mine = fallbacksFor(sel, fallbacks)
    if (mine.length === 0) {
      errors.push(`${sel} 是 flex + gap 容器，但 .no-flex-gap 下没有兜底（加一条 margin 兜底或登记豁免）`)
      continue
    }
    const has = (fn) => mine.some((f) => fn(f.decls))
    const direction = info.decls['flex-direction'] ?? 'row'
    const isColumn = direction.startsWith('column')
    if (isColumn) {
      if (!has((d) => d['margin-top'] || d.margin)) errors.push(`${sel} 是 column 容器，兜底缺 margin-top`)
    } else if (!has((d) => d['margin-left'] || d['margin-top'] || d.margin)) {
      errors.push(`${sel} 是 row 容器，兜底缺 margin-left`)
    }
    const wrap = (info.decls['flex-wrap'] ?? '').includes('wrap')
    if (wrap && !has((d) => d['margin-bottom'] || d['margin-top'] || d.margin)) {
      errors.push(`${sel} 是 flex-wrap 容器，兜底缺行距（margin-bottom / margin-top）`)
    }
  }
  return errors
}

test('① 所有 display:flex + gap 的容器都有 .no-flex-gap 兜底（未登记即红）', () => {
  assert.deepEqual(auditFlexGapFallbacks(CSS_SRC), [])
  assert.ok(flexGapContainers(parseRules(CSS_SRC)).size >= 30,
    '枚举到的 flex+gap 容器太少 ⇒ 解析器可能坏了（空跑 = 假绿）')
})

test('② 机台 body 窄屏方向：≤767 是 column ⇒ margin-top 24、margin-left 0（旧实现错给 margin-left）', () => {
  const css = stripCssComments(CSS_SRC)
  // 取 ≤767 的媒体块正文
  const at = css.indexOf('@media (max-width: 767px)')
  assert.ok(at >= 0, '缺 ≤767 媒体块')
  const brace = css.indexOf('{', at)
  let depth = 1
  let j = brace + 1
  while (j < css.length && depth > 0) {
    if (css[j] === '{') depth += 1
    else if (css[j] === '}') depth -= 1
    j += 1
  }
  const body = css.slice(brace + 1, j - 1)
  const m = body.match(/\.no-flex-gap\s+\.wh5-machine__body\s*>\s*\*\s*\+\s*\*\s*\{([^}]*)\}/)
  assert.ok(m, '≤767 媒体块里必须有 `.no-flex-gap .wh5-machine__body > * + *` 的兜底')
  const decls = parseDecls(m[1])
  assert.equal(decls['margin-left'], '0', '窄屏 column 不得再给 margin-left（会把第二列左移）')
  assert.match(decls['margin-top'] ?? '', /^24px$/, '窄屏列间距 = 24px')
  // 全局（非媒体）不再留那条放错方向的 margin-left:24px
  const outside = RULES_WITHOUT_MOBILE()
  assert.equal(
    outside.some((r) => r.selector.split(',').some((s) => s.trim() === '.no-flex-gap .wh5-machine__body > * + *'
      && (r.decls['margin-left'] ?? '') !== '0')),
    false,
    '媒体块外不得再给 .wh5-machine__body > * + * 配 margin-left（≥768 是 grid，gap 原生支持；<768 应 margin-top）',
  )
})

/** ≤767 媒体块之外的规则（用于「全局残留」反证）。 */
function RULES_WITHOUT_MOBILE() {
  const css = stripCssComments(CSS_SRC)
  const at = css.indexOf('@media (max-width: 767px)')
  if (at < 0) return parseRules(CSS_SRC)
  const brace = css.indexOf('{', at)
  let depth = 1
  let j = brace + 1
  while (j < css.length && depth > 0) {
    if (css[j] === '{') depth += 1
    else if (css[j] === '}') depth -= 1
    j += 1
  }
  return parseRules(css.slice(0, at) + css.slice(j))
}

test('③ 判别力自证：注入一个没有兜底的 flex+gap 容器 / 抽掉一条兜底 ⇒ 必红', () => {
  const injected = `${CSS_SRC}\n.wh5-probe-newbox { display: flex; flex-direction: column; gap: 8px; }\n`
  assert.ok(
    auditFlexGapFallbacks(injected).some((e) => e.includes('.wh5-probe-newbox')),
    '注入未兜底的 flex+gap 容器后判据没红 —— 类级守卫是空断言',
  )
  const broke = CSS_SRC.replace('.no-flex-gap .wh5-ready-list > * + *', '.no-flex-gap .wh5-removed-probe > * + *')
  assert.notEqual(broke, CSS_SRC, '注入未生效：找不到 .wh5-ready-list 的兜底规则')
  assert.ok(
    auditFlexGapFallbacks(broke).some((e) => e.includes('.wh5-ready-list')),
    '抽掉 .wh5-ready-list 的兜底后判据没红 —— 判据没在看真实规则',
  )
})
