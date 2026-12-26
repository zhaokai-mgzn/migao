// case_ids: UI-001, UI-073, UI-130, UI-142, UI-165, UI-175, UI-186, OR-001, OR-078
/**
 * 订单列表 / 表格（issue #10565）的**类级元守卫** —— 让 F5 / F9 / F14 / F20 / F25 这一族进不来。
 *
 * ## 射程（照实登记，§19.1）
 *
 * 本包白名单只含三个源码文件 + 类型定义；同批其它子单（#10563 / #10564 / #10566）负责
 * 订单详情、共享壳层、看板等文件，**不能在本包把射程扩到全站**（会替别的包判红 / 互踩）。
 * 射程 = `orders/page.tsx` · `orders/OrderTable.tsx` · `ui/RowActionLink.tsx` + `types` 的
 * `OrderStatusTabs` / `ORDER_CATEGORIES`。类级性质 = **扫源码形态**（不是只测一个样本）：
 * 新加一条同名类或把锚点删掉 ⇒ 具名判红。全站范围的同类检查由各包与集成层收口。
 *
 * ## 判据族（逐条可单独变红）
 *
 * - **F9**：浅色面上的信息性文字不得再用 `text-neutral-300/400/500` 与低对比语义色
 *   `text-red-500` / `text-amber-600`；装饰图标 / 禁用态按语境豁免
 *   （豁免台账必须仍活着，僵尸条目即红）；判别力自证（内存注入 + 注释负控）；
 *   `RowActionLink` 的 danger tone 必须是 AA 档 `text-red-600 hover:text-red-700`（比例现算 ≥4.5:1）。
 * - **F20**：收货人信息必须拆成「姓名 / 电话 / 地址」三个带标签的独立行；姓名 + 电话
 *   `whitespace-nowrap`（token 不被折断）、地址 `break-words`；旧单串拼接形态不得回流。
 * - **F14**：作废订单走 `tone="danger"`；行内动作接 ≥40px 命中区变体；主行动也有命中区；
 *   动作之间有装饰分隔符。
 * - **F25 / F5**：状态 tab 只含生命周期状态；含加工是独立开关；叠加筛选必须有可见 chip +
 *   计数 + 清除，旧的隐藏态 `extraStatusFilter` 不得回流。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { OrderStatusTabs, ORDER_CATEGORIES } from '@/types'

const ROOT = process.cwd()
const PAGE = 'src/app/(dashboard)/orders/page.tsx'
const TABLE = 'src/components/orders/OrderTable.tsx'
const ROW_ACTION = 'src/components/ui/RowActionLink.tsx'
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')

/** 注释不算（注释里写「改前长这样」不该判红） */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

// ============================ F9 对比度 ============================

const ALLOWED_LOW_CONTRAST: { file: string; needle: string; reason: string }[] = [
  {
    file: TABLE,
    needle: '<ArrowDown className="w-3.5 h-3.5 text-neutral-400" />',
    reason: '「下单时间」排序方向图标（装饰，不承载信息）',
  },
  {
    file: ROW_ACTION,
    needle: 'text-neutral-400 cursor-not-allowed',
    reason: 'RowActionLink 禁用态（不可用，不承载信息）',
  },
]

const LOW_CONTRAST_TOKEN = /\btext-(?:neutral-(?:300|400|500)|red-500|amber-600)\b/g

/** WCAG 2.1 相对亮度对比度（纯函数，把「red-600 达 AA」的读数钉进判据，不靠注释口头声明） */
function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const [r, g, b] = channels.map(linear)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrastRatio(foreground: string, background: string): number {
  const [hi, lo] = [relativeLuminance(foreground), relativeLuminance(background)].sort((a, b) => b - a)
  return (hi + 0.05) / (lo + 0.05)
}

/** 纯函数：返回违规 token（已剔除豁免 + 注释）；行号按原文件计（豁免替换不改行数） */
export function lowContrastViolations(source: string, allowedNeedles: string[] = []): string[] {
  let code = stripComments(source)
  for (const needle of allowedNeedles) code = code.replace(needle, '')
  const out: string[] = []
  code.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(LOW_CONTRAST_TOKEN))
      out.push(`L${i + 1}: ${m[0]}（信息性文字对比度 < 4.5:1，应改 neutral-600+ / red-600+）`)
  })
  return out
}

describe('F9 类级守卫：浅色面信息性文字不得使用 neutral-300/400/500 与低对比语义色', () => {
  it('现取零违规（本包三个源码文件）；豁免条目按语境保留且必须仍活着', () => {
    const scoped = [PAGE, TABLE, ROW_ACTION]
    const violations = scoped.flatMap((file) =>
      lowContrastViolations(
        read(file),
        ALLOWED_LOW_CONTRAST.filter((a) => a.file === file).map((a) => a.needle),
      ).map((v) => `${file} ${v}`),
    )
    expect(violations, `低对比信息性文字（应改 neutral-600 或更深）:\n${violations.join('\n')}`).toEqual([])
    for (const a of ALLOWED_LOW_CONTRAST) {
      expect(read(a.file), `豁免条目已失效（从台账删掉）: ${a.file} :: ${a.needle}`).toContain(a.needle)
    }
  })

  it('判别力自证：给信息性文本注回 text-neutral-400 ⇒ 判红；注释里的同一串不判红', () => {
    const table = read(TABLE)
    const anchor = 'px-4 py-16 text-center text-neutral-600'
    expect(table, '夹具锚点丢失：空态/加载态文字必须仍是 neutral-600').toContain(anchor)
    const mutated = table.replace(anchor, 'px-4 py-16 text-center text-neutral-400')
    expect(mutated).not.toBe(table)
    expect(
      lowContrastViolations(
        mutated,
        ALLOWED_LOW_CONTRAST.filter((a) => a.file === TABLE).map((a) => a.needle),
      ),
    ).not.toEqual([])
    // 注释负控：注释里写 class 名不算违规
    expect(lowContrastViolations('// 改前 text-neutral-400\nconst x = 1')).toEqual([])
    // 同串在字符串里（真实 class）⇒ 命中
    expect(lowContrastViolations(`const c = 'text-neutral-400'`)).toHaveLength(1)
    // issue #10565 F9 收尾：低对比语义色文字同样受管（red-500 3.76:1 / amber-600 3.19:1）
    expect(lowContrastViolations(`const c = 'text-red-500 hover:text-red-600'`)).toHaveLength(1)
    expect(lowContrastViolations(`const c = 'text-amber-600'`)).toHaveLength(1)
  })

  it('danger tone 达 AA：red-600 白底 4.83:1 / 亚麻底 4.52:1（red-500 不达），组件真的用 AA 档', () => {
    // Tailwind 默认 red-500 #ef4444 / red-600 #dc2626 / red-700 #b91c1c；中性底 = neutral-50 #faf7f2
    expect(contrastRatio('#ef4444', '#ffffff')).toBeLessThan(4.5) // red-500 旧档：3.76:1
    expect(contrastRatio('#dc2626', '#ffffff')).toBeGreaterThanOrEqual(4.5) // 4.83:1
    expect(contrastRatio('#dc2626', '#faf7f2')).toBeGreaterThanOrEqual(4.5) // 4.52:1
    expect(contrastRatio('#b91c1c', '#ffffff')).toBeGreaterThanOrEqual(4.5) // hover 更深
    // 组件真的用 AA 档（不是只写在注释 / 文档里）
    const rowAction = stripComments(read(ROW_ACTION))
    expect(rowAction).toContain("danger: 'text-red-600 hover:text-red-700'")
    expect(rowAction).not.toMatch(/text-red-500/)
  })
})

// ============================ F20 收货人信息 ============================

const CUSTOMER_ANCHORS = [
  'data-testid={`order-customer-name-${order.id}`}',
  'data-testid={`order-customer-phone-${order.id}`}',
  'data-testid={`order-customer-address-${order.id}`}',
  // token 安全：姓名 / 电话不参与任意断词；地址在自然边界换行
  `<span className="min-w-0 whitespace-nowrap text-neutral-800">{order.customerName || '—'}</span>`,
  `<span className="min-w-0 whitespace-nowrap tabular-nums text-neutral-800">{order.customerPhone || '—'}</span>`,
  `<span className="min-w-0 whitespace-normal break-words text-neutral-800">{order.customerAddress || '—'}</span>`,
]

/** 纯函数：收货人单元的「拆行 + token 安全」问题清单 */
export function customerCellProblems(source: string): string[] {
  const code = stripComments(source)
  const problems: string[] = []
  for (const anchor of CUSTOMER_ANCHORS) {
    if (!code.includes(anchor)) problems.push(`缺锚点（被改回单串 / 任意断行）: ${anchor}`)
  }
  // 旧形态：一个字符串里塞三段（`姓名：{order.customerName} 电话：… 地址：…`）
  if (/姓名：\{order\.customerName/.test(code)) problems.push('收货人信息仍是单串拼接（姓名：… 电话：… 地址：…）')
  // 姓名 / 电话行不得再用 break-words / break-all 参与任意断词
  if (/order\.customerName[^<]*<\/(?:span|div)>/.test(code) && /whitespace-nowrap[^<]*\{order\.customerName/.test(code) === false) {
    problems.push('姓名未锁定 token 安全换行')
  }
  return problems
}

describe('F20 类级守卫：收货人信息分带标签的行 + token 安全换行', () => {
  it('现取零问题：三个字段各自成行、带标签、数据完整，电话/姓名不被 token 中间折断', () => {
    expect(customerCellProblems(read(TABLE))).toEqual([])
  })

  it('判别力自证：改回「姓名：… 电话：… 地址：…」单串 ⇒ 判红', () => {
    const table = read(TABLE)
    const mutated = table.replace(
      "<span className=\"min-w-0 whitespace-nowrap tabular-nums text-neutral-800\">{order.customerPhone || '—'}</span>",
      "<span className=\"break-words\">电话：{order.customerPhone || '—'}</span>",
    )
    expect(mutated).not.toBe(table)
    expect(customerCellProblems(mutated)).not.toEqual([])
    // 负控：只在注释里写旧形态不判红（表体本身仍完整）
    expect(customerCellProblems(`// 改前：姓名：{order.customerName || '-'} 电话：{order.customerPhone || '-'}\n${table}`)).toEqual([])
  })
})

// ============================ F14 行内动作 ============================

const ROW_ACTION_ANCHORS: { file: string; needle: string; why: string }[] = [
  { file: TABLE, needle: "tone={action.key === 'void' ? 'danger' : 'primary'}", why: '作废订单未走 danger tone' },
  { file: TABLE, needle: 'hitArea="comfortable"', why: '行内动作未接 ≥40px 命中区变体' },
  { file: TABLE, needle: 'data-testid="order-actions-separator"', why: '动作间缺装饰分隔符' },
  { file: TABLE, needle: 'className="px-2 min-h-10"', why: '主行动命中区不足 40px' },
  { file: ROW_ACTION, needle: "comfortable: 'inline-flex min-h-10 items-center px-0.5 -mx-0.5'", why: 'RowActionLink 缺 ≥40px 命中区 + 左右热区（且热区须 ≤ #10589 gap-1 的一半）' },
  { file: ROW_ACTION, needle: 'hitArea?:', why: 'RowActionLink 未暴露 hitArea 变体 prop' },
  { file: ROW_ACTION, needle: "danger: 'text-red-600 hover:text-red-700'", why: 'danger tone 未达 AA（应为 red-600/700）' },
]

/**
 * issue #10589 × #10565：操作列 gap 由 `gap-3`（12px）收紧到 `gap-1`（4px）后，
 * RowActionLink comfortable 的左右热区（`px-*`）必须 ≤ gap/2，否则相邻动作的可点区重叠
 * （后一个按钮盖住前一个，点「备注」可能落到「作废订单」）。纯函数，便于注入自证。
 */
export function hitAreaFitsGap(tableSource: string, rowActionSource: string): { gapPx: number; sidePx: number; fits: boolean } | null {
  const containerLine = tableSource
    .split('\n')
    .find((l) => l.includes('data-testid={`order-actions-${order.id}`}'))
  if (!containerLine) return null
  const gap = /gap-(\d+(?:\.\d+)?)/.exec(containerLine)?.[1]
  const hitLine = rowActionSource
    .split('\n')
    .find((l) => /comfortable:\s*'inline-flex min-h-10/.test(l))
  if (!gap || !hitLine) return null
  const side = /['\s]px-(\d+(?:\.\d+)?)/.exec(hitLine)?.[1]
  if (!side) return null
  // Tailwind 间距刻度：1 = 0.25rem = 4px
  const gapPx = Number(gap) * 4
  const sidePx = Number(side) * 4
  return { gapPx, sidePx, fits: sidePx * 2 <= gapPx }
}

describe('F14 类级守卫：危险动作 tone / 分隔符 / ≥40px 命中区', () => {
  it('现取零问题', () => {
    const problems = ROW_ACTION_ANCHORS.filter((a) => !stripComments(read(a.file)).includes(a.needle)).map(
      (a) => `${a.file}：${a.why}（找不到 ${a.needle}）`,
    )
    expect(problems).toEqual([])
  })

  it('命中区不与操作列 gap-1 重叠（#10589 × #10565）：左右热区 ≤ gap/2', () => {
    const current = hitAreaFitsGap(read(TABLE), read(ROW_ACTION))
    expect(current, '找不到操作列 gap / RowActionLink comfortable 热区').not.toBeNull()
    expect(
      current!.fits,
      `左右热区 ${current!.sidePx}px×2 超过操作列 gap ${current!.gapPx}px ⇒ 相邻动作可点区重叠`,
    ).toBe(true)
    // 判别力自证：把热区注回放大前的 6px（旧值）⇒ 同一算式判红
    const rowAction = read(ROW_ACTION)
    const mutated = rowAction.replace('px-0.5 -mx-0.5', 'px-1.5 -mx-1.5')
    expect(mutated).not.toBe(rowAction)
    expect(hitAreaFitsGap(read(TABLE), mutated)!.fits).toBe(false)
  })

  it('判别力自证：作废 tone 改回 primary / 命中区降到 h-8 ⇒ 各自判红', () => {
    const table = read(TABLE)
    const rowAction = read(ROW_ACTION)
    const mutatedTable = table.replace(
      "tone={action.key === 'void' ? 'danger' : 'primary'}",
      "tone={action.key === 'void' ? 'primary' : 'primary'}",
    )
    expect(mutatedTable).not.toBe(table)
    expect(
      ROW_ACTION_ANCHORS.filter((a) => a.file === TABLE && !mutatedTable.includes(a.needle)).map((a) => a.why),
    ).toContain('作废订单未走 danger tone')

    const mutatedPrimitive = rowAction.replaceAll('min-h-10', 'min-h-8')
    expect(mutatedPrimitive).not.toBe(rowAction)
    expect(
      ROW_ACTION_ANCHORS.filter((a) => a.file === ROW_ACTION && !mutatedPrimitive.includes(a.needle)).map((a) => a.why),
    ).toContain('RowActionLink 缺 ≥40px 命中区 + 左右热区（且热区须 ≤ #10589 gap-1 的一半）')

    // issue #10565 F9 收尾：danger 改回低对比 red-500 ⇒ F14 锚点 + F9 扫描都判红
    const mutatedDanger = rowAction.replace(
      "danger: 'text-red-600 hover:text-red-700'",
      "danger: 'text-red-500 hover:text-red-600'",
    )
    expect(mutatedDanger).not.toBe(rowAction)
    expect(
      ROW_ACTION_ANCHORS.filter((a) => a.file === ROW_ACTION && !mutatedDanger.includes(a.needle)).map((a) => a.why),
    ).toContain('danger tone 未达 AA（应为 red-600/700）')
    expect(
      lowContrastViolations(
        mutatedDanger,
        ALLOWED_LOW_CONTRAST.filter((a) => a.file === ROW_ACTION).map((a) => a.needle),
      ),
    ).not.toEqual([])
  })
})

// ============================ F25 / F5 状态与分类 ============================

const LIFECYCLE_TABS = ['all', 'pending_payment', 'pending_shipment', 'shipped', 'completed', 'closed', 'refund']

/** 纯函数：混入生命周期之外 key 的 tab 就是「状态与分类混用」 */
export function nonLifecycleTabs(keys: string[]): string[] {
  return keys.filter((k) => !LIFECYCLE_TABS.includes(k))
}

const FILTER_VISIBILITY_ANCHORS: { needle: string; why: string }[] = [
  { needle: 'data-testid="order-status-tabs"', why: '生命周期 tab 容器锚缺失' },
  { needle: 'data-testid="order-processing-toggle"', why: '含加工分类不是独立开关' },
  { needle: 'aria-pressed={processing}', why: '含加工开关没有按下态语义' },
  { needle: 'data-testid="orders-active-filters"', why: '缺少当前筛选组合条' },
  { needle: "aria-label=\"移除状态筛选\"", why: '叠加状态不可移除（缺 chip 关闭按钮）' },
  { needle: 'data-testid="orders-filter-count"', why: '筛选区缺当前组合计数' },
  { needle: 'data-testid="orders-clear-filters"', why: '筛选区缺清除入口' },
  { needle: 'order-status-tab-${tab.key}', why: '状态 tab 缺稳定锚点' },
]

/** 纯函数：隐藏叠加筛选的旧形态 + 可见筛选锚点的缺失 */
export function filterVisibilityProblems(pageSource: string): string[] {
  const code = stripComments(pageSource)
  const problems: string[] = []
  if (code.includes('extraStatusFilter')) problems.push('旧隐藏叠加筛选 extraStatusFilter 回流（状态不再可见）')
  for (const a of FILTER_VISIBILITY_ANCHORS) {
    if (!code.includes(a.needle)) problems.push(`${a.why}（找不到 ${a.needle}）`)
  }
  // 收起态摘要必须点名「含加工订单」（不能只剩「近一个月」）
  if (!code.includes('含加工订单')) problems.push('收起态摘要 / 分类文案里缺「含加工订单」')
  return problems
}

describe('F25 / F5 类级守卫：状态 tab 只放生命周期；含加工独立；叠加筛选可见可移除', () => {
  it('现取：类型层 tabs 只含生命周期；页面没有隐藏叠加筛选，筛选组合/计数/清除都在', () => {
    expect(nonLifecycleTabs(OrderStatusTabs.map((t) => t.key as string))).toEqual([])
    expect(OrderStatusTabs.some((t) => t.label.includes('含加工'))).toBe(false)
    // 深链兼容：分类标签仍保留（`?category=含加工订单` 不能失效）
    expect(ORDER_CATEGORIES.some((c) => c.label === '含加工订单')).toBe(true)
    expect(filterVisibilityProblems(read(PAGE))).toEqual([])
  })

  it('判别力自证：混入 processing tab / 注回 extraStatusFilter / 删掉 chip 锚 ⇒ 各自判红', () => {
    expect(nonLifecycleTabs([...LIFECYCLE_TABS, 'processing'])).toEqual(['processing'])
    const page = read(PAGE)
    expect(filterVisibilityProblems(page.replace('data-testid="orders-active-filters"', 'data-testid="x"'))).not.toEqual([])
    expect(filterVisibilityProblems(`${page}\nconst [extraStatusFilter] = useState(null)`)).not.toEqual([])
    // 注释负控
    expect(filterVisibilityProblems(`// extraStatusFilter 已删除\n${page}`)).toEqual([])
  })
})
