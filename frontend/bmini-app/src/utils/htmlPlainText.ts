/**
 * 富文本 → **可读纯文本**（issue #9780；与桌面端 `frontend/admin-web/src/lib/rich-text-plain.ts` 同口径）。
 *
 * 病：商品档案的 `description` 落值是 HTML 片段（建品页富文本区），卡载荷原样透传 ⇒
 * 商品卡把 `<p>奶油风纯色遮光窗帘…` 逐字上屏（用户 2026-12-08 实测）。
 * 口径（issue #6403 缺陷 2 的既定裁定）：**只改展示、不改落值** —— 入库 / 表单预填仍拿原始 HTML。
 *
 * 🔴 两端各持一份本地实现、**不做跨 App 共享模块**：共享模块落在发布集之外会白屏（#6306 教训，
 * 见 `src/utils/richText.ts` 的同款说明）。改口径时两端一起改，判据 =
 * `tests/unit_ci_workflows/test_card_description_rich_text_guard.py`。
 */

/** 块级标签（含 `<br>`）：开合都落成一次换行 —— `<p>a</p><p>b</p>` ⇒ 两段。 */
const BLOCK_TAGS =
  /<\/?(?:p|div|br|li|ul|ol|h[1-6]|tr|td|th|table|section|article|blockquote|figure|figcaption|pre|hr)\b[^>]*>/gi

/**
 * 注释与其余标签：一律剥掉。
 * ⚠️ 只认「字母 / 斜杠 / 叹号开头」——纯文本里的 `2.8 < 3.2` 这种数学写法**不会被吃掉**
 * （`< 3.2` 后面没有 `>`，且 `<` 后不是字母）。
 */
const OTHER_TAGS = /<!--[\s\S]*?-->|<[a-zA-Z/!][^>]*>/g

/** 常见命名实体（表格外的一律原样保留 —— 猜错一个实体比留着更糟） */
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  mdash: '—',
  ndash: '–',
}

/** 实体解码（命名 + 十进制 + 十六进制）；认不出 / 越界 ⇒ 原样保留 */
function decodeEntities(text: string): string {
  return text.replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X'
      const code = parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10)
      const valid = Number.isFinite(code) && code >= 0 && code <= 0x10ffff
      return valid ? String.fromCodePoint(code) : whole
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole
  })
}

/**
 * HTML 片段 → 可读纯文本。
 *
 * - 空 / `null` / `undefined` ⇒ `''`；
 * - 纯文本入参 ⇒ **原样**（无标签可剥、无实体可解，只有首尾 trim 与空行收敛）；
 * - 顺序固定：先换行化块级标签 → 剥其余标签 → **再**解实体
 *   （反过来会把文本里的 `&lt;p&gt;` 当成标签剥掉）。
 */
export function htmlToPlainText(raw: string | null | undefined): string {
  if (!raw) return ''
  const withBreaks = raw.replace(BLOCK_TAGS, '\n')
  const stripped = decodeEntities(withBreaks.replace(OTHER_TAGS, ''))
  return stripped
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
