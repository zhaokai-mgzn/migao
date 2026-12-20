// case_ids: BM-034, BM-006, BM-086
/**
 * 移动端版面契约（issue #10073）：报工详情两端口径一致 + 非法 hex 收口。
 *
 * ## 为什么要有它
 *
 * 用户 2026-12-18 截图反馈：终端 H5 报工详情的「本套工序」每行五格 flex-wrap，窄屏折成
 * 两行且高度参差（「排版是乱的」）；小程序报工详情也有同类列错位。修复后必须有一条
 * **会红**的判据，防止下一次样式调整把固定列改回自动换行，或把报工人挤进数字列。
 *
 * 判据：
 * 1. Taro 报工页（`src/pages/worker/report/index.scss`）的 `.worker-report__overview-row`
 *    是 4 列 grid（name 1fr + auto + auto + auto），数字列 nowrap；报工人与报工时间
 *    （issue #10247 改判 #10091）占整行（`.worker-report__overview-meta`，grid-column: 1 / -1）、
 *    可换行、完整显示（不 ellipsis / 不 overflow hidden）；
 * 2. 终端 H5 报工页（`report-h5/src/styles.css`）的 `.wh5-ov-op` 与上面同一形态（静态页保留）；
 * 3. 全部 scss 里不出现非法长度的 hex（3/6/8 位以外）—— 修掉 #ffffff1f0 这类静默失效色值。
 *
 * 红证：删掉任一处 `grid-template-columns` / 把 `.wh5-ov-op` 改回 `flex-wrap: wrap` /
 * 把 name 单元格的间距改回 flex `gap`（WebView 83 不支持 ⇒ 无间距，issue #10094）
 * ⇒ 对应用例判红并具名。
 */
import fs from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '..')
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf-8')
const stripComments = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')

const FOUR_COLUMNS = /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto\s+auto\s+auto/

describe('移动端版面契约（issue #10073）', () => {
  it('Taro 报工页本套工序：固定四列 + 数字列不换行 + 报工人/时间整行不折叠（#10247）', () => {
    const css = stripComments(read('src/pages/worker/report/index.scss'))
    expect(css).toMatch(/&__overview-row\s*\{[^}]*display:\s*grid/)
    expect(css).toMatch(FOUR_COLUMNS)
    expect(css).not.toMatch(/&__overview-row\s*\{[^}]*flex-wrap:\s*wrap/)
    expect(css).toMatch(/&__overview-qty,\s*&__overview-status,\s*&__overview-done\s*\{[^}]*white-space:\s*nowrap/)
    // #10247：报工人与报工时间占整行、允许换行、完整显示（报工人不再被 ellipsis 折叠）
    expect(css).toMatch(/&__overview-meta\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/)
    expect(css).toMatch(/&__overview-meta\s*\{[^}]*white-space:\s*normal/)
    expect(css).toMatch(/&__overview-meta\s*\{[^}]*overflow-wrap:\s*anywhere/)
    expect(css).toMatch(/&__overview-workers\s*\{[^}]*white-space:\s*normal/)
    expect(css).toMatch(/&__overview-workers\s*\{[^}]*overflow-wrap:\s*anywhere/)
    expect(css).toMatch(/&__overview-time\s*\{[^}]*white-space:\s*nowrap/)
    expect(css).not.toMatch(/&__overview-workers\s*\{[^}]*text-overflow:\s*ellipsis/)
    expect(css).not.toMatch(/&__overview-workers\s*\{[^}]*overflow:\s*hidden/)
    expect(css).not.toMatch(/&__overview-time\s*\{[^}]*text-overflow:\s*ellipsis/)
    expect(css).toMatch(/&__overview-name\s*\{[^}]*flex-wrap:\s*nowrap[^}]*white-space:\s*nowrap/)
    // #10094：WebView 83 的 flex 不支持 gap ⇒ 间距必须用显式 margin-left
    expect(css).not.toMatch(/&__overview-name\s*\{[^}]*\bgap:/)
    expect(css).toMatch(/&__overview-time\s*\{[^}]*margin-left:/)
    expect(css).toMatch(/&__overview-mine\s*\{[^}]*margin-left:/)
  })

  it('终端 H5 报工页本套工序：与小程序同一固定列形态', () => {
    const css = stripComments(read('report-h5/src/styles.css'))
    expect(css).toMatch(/\.wh5-ov-op\s*\{[^}]*display:\s*grid/)
    expect(css).toMatch(FOUR_COLUMNS)
    expect(css).not.toMatch(/\.wh5-ov-op\s*\{[^}]*flex-wrap:\s*wrap/)
    expect(css).toMatch(/\.wh5-ov-qty,\s*\.wh5-ov-done\s*\{[^}]*white-space:\s*nowrap/)
    expect(css).toMatch(/\.wh5-ov-workers\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/)
    expect(css).toMatch(/\.wh5-ov-workers\s*\{[^}]*white-space:\s*normal/)
    expect(css).toMatch(/\.wh5-ov-workers\s*\{[^}]*overflow-wrap:\s*anywhere/)
    expect(css).not.toMatch(/\.wh5-ov-workers\s*\{[^}]*text-overflow:\s*ellipsis/)
    expect(css).toMatch(/\.wh5-ov-worker-names\s*\{[^}]*overflow-wrap:\s*anywhere/)
    expect(css).toMatch(/\.wh5-ov-reported-at\s*\{[^}]*white-space:\s*nowrap/)
    expect(css).not.toMatch(/\.wh5-ov-reported-at\s*\{[^}]*text-overflow:\s*ellipsis/)
  })

  it('320dp 窄屏：本套工序退两行网格，工序名不再被三个 nowrap 列挤成竖排（#10269）', () => {
    const css = stripComments(read('report-h5/src/styles.css'))
    expect(css).toMatch(/@media\s*\(max-width:\s*359px\)/)
    const narrow = css.slice(css.indexOf('@media (max-width: 359px)'))
    expect(narrow).toMatch(/\.wh5-ov-op\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto/)
    expect(narrow).toMatch(/\.wh5-ov-name\s*\{[^}]*grid-column:\s*1[^;]*;\s*grid-row:\s*1/)
    expect(narrow).toMatch(/\.wh5-ov-status\s*\{[^}]*grid-column:\s*2[^;]*;\s*grid-row:\s*1/)
    expect(narrow).toMatch(/\.wh5-ov-qty\s*\{[^}]*grid-column:\s*1[^;]*;\s*grid-row:\s*2/)
    expect(narrow).toMatch(/\.wh5-ov-done\s*\{[^}]*grid-column:\s*2[^;]*;\s*grid-row:\s*2/)
    expect(narrow).toMatch(/\.wh5-ov-workers\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/)
    // 窄屏兜底必须真的在四列基础规则之后（后写才能覆盖）；缺失/被挪到前面 ⇒ 红
    expect(css.indexOf('@media (max-width: 359px)')).toBeGreaterThan(
      css.indexOf('grid-template-columns: minmax(0, 1fr) auto auto auto'),
    )
  })

  it('全部 scss 不含非法长度的 hex 色值（3 / 6 / 8 位之外）', () => {
    const offenders: string[] = []
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name.endsWith('.scss')) {
          const code = stripComments(fs.readFileSync(full, 'utf-8'))
          for (const m of code.matchAll(/#[0-9a-fA-F]+/g)) {
            const digits = m[0].slice(1)
            if (![3, 6, 8].includes(digits.length)) {
              offenders.push(`${path.relative(ROOT, full)}: ${m[0]}`)
            }
          }
        }
      }
    }
    walk(path.join(ROOT, 'src'))
    expect(offenders).toEqual([])
  })

  it('工人端 / 商家端移动页收口到同一套 variables.scss', () => {
    const files = [
      'src/pages/worker/report/index.scss',
      'src/pages/dashboard/index/index.scss',
      'src/pages/production/order-detail/index.scss',
      'src/pages/sessions/index/index.scss',
      'src/pages/sessions/detail/index.scss',
      'src/styles/admin-surfaces.scss',
      'src/components/cards/QuotationCard.scss',
    ]
    const missing = files.filter((f) => !/variables\.scss/.test(read(f)))
    expect(missing).toEqual([])
  })
})
