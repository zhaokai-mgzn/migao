// case_ids: UI-208
/**
 * 类级元守卫（issue #10774）：自研 `Modal` 在未传 `footer` 时会渲染默认「取消 / 确定」。
 * 页面若又在自己正文末尾放一排动作按钮 ⇒ 弹窗底部出现两排按钮（实测出库单新建弹窗）。
 * 规则：`Modal` 不传 `footer` 时，正文里不得出现 `<Button>`（动作一律走 footer prop）。
 * 现状全仓零命中；新增无 footer 且正文自带按钮的 Modal ⇒ 本条红并报出文件与行号。
 */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const SRC = join(__dirname, '..', '..', 'src')

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (full.endsWith('.tsx')) out.push(full)
  }
  return out
}

/** 返回 `<Modal` 起始标签字符串（跳过 {} 内的箭头与字符串里的 `>`） */
function openingTag(src: string, start: number): string | null {
  let depth = 0
  let quote: string | null = null
  for (let i = start; i < src.length; i++) {
    const c = src[i]
    if (quote) {
      if (c === quote && src[i - 1] !== '\\') quote = null
    } else if (c === '"' || c === "'" || c === '`') {
      quote = c
    } else if (c === '{') {
      depth++
    } else if (c === '}') {
      depth--
    } else if (c === '>' && depth === 0) {
      return src.slice(start, i + 1)
    }
  }
  return null
}

export type Hit = { line: number; text: string }

/** 扫描源码：无 footer 的 Modal 正文里出现 `<Button` ⇒ 命中 */
export function scanModalBodyButtons(src: string): Hit[] {
  const hits: Hit[] = []
  const re = /<Modal\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const start = m.index
    const tag = openingTag(src, start)
    if (!tag) continue
    if (/\bfooter\s*=/.test(tag)) continue
    const end = src.indexOf('</Modal>', start + tag.length)
    if (end === -1) continue
    const body = src.slice(start + tag.length, end)
    const btn = body.indexOf('<Button')
    if (btn !== -1) {
      const absolute = start + tag.length + btn
      hits.push({
        line: src.slice(0, absolute).split('\n').length,
        text: body.slice(btn, body.indexOf('</Button>', btn) + 9).replace(/\s+/g, ' ').slice(0, 80),
      })
    }
  }
  return hits
}

describe('Modal 无 footer 时正文不得自带动作按钮（UI-208）', () => {
  it('全仓源码零命中（命中即弹窗出现两排按钮）', () => {
    const hits = walk(SRC).flatMap((file) =>
      scanModalBodyButtons(readFileSync(file, 'utf8')).map(
        (h) => `${relative(SRC, file)}:${h.line} ${h.text}`,
      ),
    )
    expect(hits, `无 footer 的 Modal 正文里自带按钮：\n${hits.join('\n')}`).toEqual([])
  })

  it('红证：无 footer + 正文按钮会命中；有 footer 或正文无按钮不命中', () => {
    expect(
      scanModalBodyButtons(
        '<Modal open={x} onClose={f} title="新建">\n<div><Button>确认出库</Button></div>\n</Modal>',
      ),
    ).toHaveLength(1)
    expect(
      scanModalBodyButtons(
        '<Modal open={x} onClose={f} footer={<Button>确定</Button>}>\n<Input />\n</Modal>',
      ),
    ).toHaveLength(0)
    expect(
      scanModalBodyButtons('<Modal open={x} onClose={f}>\n<Input />\n</Modal>'),
    ).toHaveLength(0)
  })
})
