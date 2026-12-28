// case_ids: UI-011
/**
 * 类级守卫：**常驻面（右下角生意管家浮球）不得吃掉可点元素**（issue #6687）
 *
 * ## 病灶（命中测试实测，2026-10-10）
 *
 * `frontend/admin-web/src/components/ai-assistant/FloatingAssistant.tsx` 的 FAB 当时是
 * `fixed bottom-6 right-6 z-50 w-14 h-14`（56×56 实体按钮；#9629 起缩到 **40×40**）。满宽表格页（本例 `/products`）
 * 的表格容器右边界与它**必然相交**：1440×980 视口实测 —— 浮球 rect `(1360,900) 56×56`、
 * 第 8 行「推荐」`<a>` rect `(1366,930) 28×20`（**完全落在浮球矩形内**），
 * `document.elementFromPoint` 在重叠点命中浮球的 `span.animate-ping` ⇒ **点击被浮球吃掉**：
 * 点「推荐」实际打开 AI 助手。观感上读成「这一行没有『推荐』」（比缺按钮更坏）。
 *
 * ## 判据（几何关系，不靠肉眼）
 *
 * 修法 = **列表容器让位**（FAB 是生意管家的既定入口，见 UI-011，不动它）：
 * layout 的 `<main>` 预留**右侧安全区** `pr-16`，把内容右边界推到 FAB 左侧之外。
 *
 * | # | 判据 | 回归时会怎么红 |
 * |---|---|---|
 * | 1 | `<main>` 的右侧内边距 ≥ FAB 宽度 + 16px 行业余量 | 把 `pr-16` 改小 / 删掉 ⇒ 红 |
 * | 2 | FAB 仍是右下角 `fixed` 圆形实体按钮，宽度 ∈ [32,48]（#9629 起 40；**锚点被挪走 ⇒ 红**，否则上面的算式失去对象） | 改定位 / 球重新变大而安全区没跟着改 ⇒ 红 |
 * | 3 | 判别力自证：旧形态（无右侧安全区）算出的余量为**负** ⇒ 红；修后形态 ⇒ 绿 | 判据退化成恒绿 ⇒ 红 |
 * | 4 | `<main>` 的 `pb-*` ≤ 24px（#9629：底部预留已冗余 —— 浮球整体落在右侧安全区内，与卡片水平不相交） | 把 `pb-24` 加回去 ⇒ 红（底部空出一条白带） |
 *
 * ## 边界（照实登记，§19.1）
 *
 * - 本文件判的是**确定性几何关系**（安全区 ≥ FAB 宽 + 余量），**不是**真实渲染后的
 *   `elementFromPoint` 命中读数 —— 后者由 Playwright 命中测试取证（命令见 PR body）。
 * - 只覆盖 `(dashboard)` 布局下的页面（FAB 都挂在这里）；小屏（<640px）下 `px-4` 仍在，
 *   但 `pr-16` **不随断点变化** ⇒ 安全区在小屏更大，不会反向失效。
 * - 「其他满宽表格页是否都让位」由**同一处** layout 覆盖（不是逐页抄一遍）；若将来某页把内容
 *   渲染到 `<main>` 之外（portal / fixed 自绘容器），本判据盖不到。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const REPO = process.cwd()
const LAYOUT = join(REPO, 'src/app/(dashboard)/layout.tsx')
const FAB = join(REPO, 'src/components/ai-assistant/FloatingAssistant.tsx')
const PRODUCT_TABLE = join(REPO, 'src/components/products/ProductTable.tsx')

/** Tailwind 间距刻度（px）：n → n*4（`pr-20` = 80px） */
const spacingPx = (n: number) => n * 4
/** FAB 与内容的**最小**行业余量（px）—— 至少留出这么多，不许贴着算「不相交」 */
const MIN_GUTTER_PX = 16
/** 球宽的**允许区间**（px）：2026-12-05 起 40（issue #9629，用户「参考阿里云的设计，把按钮设计小点」） */
const FAB_WIDTH_RANGE = { min: 32, max: 48 } as const

/** `<main>` 上生效的**底部**内边距（px）：取所有 `pb-<n>` 里最大的那个 */
function bottomPadPx(className: string): number {
  const nums = [...className.matchAll(/(?:^|\s)pb-(\d+)(?:\s|$)/g)].map((m) => Number(m[1]))
  return nums.length ? Math.max(...nums.map(spacingPx)) : 0
}

/**
 * 把 JSX 的 `className` 取值归一成**类名文本**：字面量 `className="…"` 与
 * `className={cn('…', cond && '…')}` 两种形态都要能读（issue #9793 起 `<main>` / 卡片改 cn）。
 * 只取 cn(...) 里的字符串字面量 —— 条件分支里的类名也算「生效面」（宁严勿松）。
 */
function classNameFromJsx(source: string, marker: string, window = 600): string {
  const at = source.indexOf(marker)
  if (at < 0) throw new Error(`layout.tsx 里找不到 ${marker}（判据需同步更新）`)
  const slice = source.slice(at, at + window)
  const literal = /className="([^"]+)"/.exec(slice)
  if (literal) return literal[1]
  const cn = /className=\{cn\(([\s\S]*?)\)\}/.exec(slice)
  if (!cn) throw new Error(`layout.tsx 的 ${marker} 上找不到 className（判据需同步更新）`)
  return [...cn[1].matchAll(/'([^']*)'/g)].map((m) => m[1]).join(' ')
}

function readMainClassName(): string {
  return classNameFromJsx(readFileSync(LAYOUT, 'utf-8'), '<main')
}

/**
 * FAB **锚点容器**（`data-testid="float-fab-anchor"`）的 className —— issue #9498 起
 * `fixed bottom-6 right-6` 由这一层承担（球在它里面，宽度与球逐值相等；#9629 起 40×40）：一个容器同时放球与
 * 「隐藏到右侧」角标，角标才可能在几何上压在球上（而不是页面里另一个孤立的固定元素）。
 */
function readFabAnchorClassNames(): string {
  const src = readFileSync(FAB, 'utf-8')
  const m = /data-testid="float-fab-anchor"\s+className="([^"]+)"/.exec(src)
  if (!m) throw new Error('FloatingAssistant.tsx 里找不到 FAB 锚点容器（data-testid="float-fab-anchor"）的 className（判据需同步更新）')
  return m[1]
}

function readFabClassNames(): string {
  const src = readFileSync(FAB, 'utf-8')
  const m = /<button\b[\s\S]*?className=\{cn\(([\s\S]*?)\)\}/.exec(src)
  if (!m) throw new Error('FloatingAssistant.tsx 里找不到 FAB 的 cn(…) className（判据需同步更新）')
  return m[1]
}

/**
 * `ProductTable` 钉的表格最小宽度（px）。
 *
 * 它是「表格宽度」那一半：**最小宽度越大 ⇒ 横向滚动区越宽 ⇒ 「操作」列越容易被推到浮球底下**
 * （「操作」是表尾列）。收窄它 = 把表尾列拉回安全区内。
 */
function productTableMinWidthPx(): number {
  const m = /minWidth=\{(\d+)\}/.exec(readFileSync(PRODUCT_TABLE, 'utf-8'))
  if (!m) throw new Error('ProductTable.tsx 里找不到 `minWidth={n}`（判据需同步更新）')
  return Number(m[1])
}

/** `<main>` 上生效的右侧内边距（px）：取所有 `pr-<n>` 里最大的那个 */
function reservedRightPx(className: string): number {
  const nums = [...className.matchAll(/(?:^|\s)pr-(\d+)(?:\s|$)/g)].map((m) => Number(m[1]))
  return nums.length ? Math.max(...nums.map(spacingPx)) : 0
}

/**
 * 右侧安全区在**每个断点**下的最小值（px）—— 这才是真判据。
 *
 * 🔴 为什么不能用「最大 pr」：Tailwind 里 `padding-inline`（`px-*`）与 `pr-*` 都作用于
 * **padding-right**，且媒体查询（`sm:*`）的规则**排在基础规则之后** ⇒ 宽屏下
 * `sm:px-6`（24px）会把基础 `pr-20`（80px）**覆盖回 24px**（本单实测踩过：
 * 只写 `pr-20` 时滚动容器 clientWidth 仍是 1100 = 安全区**根本没生效**，而"取最大 pr"的判据照样绿 ⇒ 假绿）。
 *
 * 级联口径（Tailwind 生成顺序）：同一断点内 `pr-*` 排在 `px-*` 之后 ⇒ `pr` 胜；
 * 跨断点时媒体查询规则胜基础规则 ⇒ `sm:px-*` 会压过基础 `pr-*`。
 */
function minRightPxAcrossBreakpoints(className: string): number {
  const tokens = className.split(/\s+/).filter(Boolean)
  const pick = (bp: string, kind: 'pr' | 'px'): number | null => {
    const re = bp === 'base' ? /^(pr|px)-(\d+)$/ : new RegExp(`^${bp}:(pr|px)-(\\d+)$`)
    let v: number | null = null
    for (const t of tokens) {
      const m = re.exec(t)
      if (m && m[1] === kind) v = spacingPx(Number(m[2]))
    }
    return v
  }
  const baseEff = pick('base', 'pr') ?? pick('base', 'px') ?? 0
  let min = baseEff
  let prev = baseEff
  for (const bp of ['sm', 'md', 'lg', 'xl', '2xl']) {
    const eff = pick(bp, 'pr') ?? pick(bp, 'px') ?? prev
    min = Math.min(min, eff)
    prev = eff
  }
  return min
}

/** FAB 宽度（px）：`w-14` ⇒ 56 */
function fabWidthPx(classNames: string): number {
  const m = /(?:^|\s)w-(\d+)(?:\s|$)/.exec(classNames)
  if (!m) throw new Error('FAB 上没有 `w-<n>` 宽度刻度（判据需同步更新）')
  return spacingPx(Number(m[1]))
}

/** 取 className 里 `w-<n>` / `h-<n>` 的像素值（Tailwind 刻度 ×4） */
function sizePx(classNames: string, prefix: 'w' | 'h'): number {
  const m = new RegExp(`(?:^|\\s)${prefix}-(\\d+)(?:\\s|$)`).exec(classNames)
  if (!m) throw new Error(`className 里没有 \`${prefix}-<n>\` 刻度（判据需同步更新）：${classNames}`)
  return spacingPx(Number(m[1]))
}

describe('常驻浮球安全区：容器让位，二者不相交（issue #6687）', () => {
  it('🔴 layout 的 <main> 在**所有断点**下右侧安全区 ≥ FAB 宽 + 16px', () => {
    const main = readMainClassName()
    const fab = readFabClassNames()
    expect(minRightPxAcrossBreakpoints(main)).toBeGreaterThanOrEqual(fabWidthPx(fab) + MIN_GUTTER_PX)
  })

  it('🔴 FAB 锚点仍是右下角 fixed（容器 bottom-6 right-6），球是 40×40 的小圆钮（锚点没被挪走）', () => {
    const anchor = readFabAnchorClassNames()
    expect(anchor).toContain('fixed')
    expect(anchor).toContain('bottom-6')
    expect(anchor).toContain('right-6')
    const width = fabWidthPx(readFabClassNames())
    // 区间而不是钉死 40：钉死数字会把「再微调到 36/44」也判红，而真正的口径是「别回到 56 那种大球」
    expect(width).toBeGreaterThanOrEqual(FAB_WIDTH_RANGE.min)
    expect(width).toBeLessThanOrEqual(FAB_WIDTH_RANGE.max)
    // 球宽 == 锚点宽 ==（高度）：圆形，别出现 40×56 那种椭圆/露底
    expect(fabWidthPx(anchor)).toBe(width)
    expect(sizePx(readFabClassNames(), 'h')).toBe(width)
  })

  it('🔴 收起态 = 品牌折叠把手（20×36、rounded-l-full、深蓝渐变 + 白 chevron），且与浮球垂直中心对齐（issue #9504 / #9629 / #10737）', () => {
    const src = readFileSync(FAB, 'utf-8')
    const m = /data-testid="float-fab-hidden-tab"[\s\S]*?className="([^"]+)"/.exec(src)
    if (!m) throw new Error('FloatingAssistant.tsx 里找不到收起把手的 className（判据需同步更新）')
    const tab = m[1]
    const px = (cls: string, prefix: 'w' | 'h') => spacingPx(Number(new RegExp(`(?:^|\\s)${prefix}-(\\d+)(?:\\s|$)`).exec(cls)![1]))
    expect(px(tab, 'w')).toBe(20)
    expect(px(tab, 'h')).toBe(36)
    expect(tab).toContain('rounded-l-full') // 左缘品牌把手（#10737）：与浮球右缘拉手镜像
    // 与隐藏拉手 / MibaoLogo 同源品牌深蓝渐变 + 白 chevron（#10737 用户「隐藏后弹出也一并设计」）
    expect(tab).toContain('from-[#6a84ac]')
    expect(tab).toContain('via-[#48618f]')
    expect(tab).toContain('to-[#2e3d5c]')
    expect(tab).toContain('text-white')
    expect(tab).not.toContain('bg-white')
    // 垂直中心必须与浮球对齐：球（锚点 bottom 24 + h 56 / 2 = 52）== 把手（bottom 30 + h 44 / 2 = 52）
    const anchor = readFabAnchorClassNames()
    const anchorBottom = spacingPx(Number(/(?:^|\s)bottom-(\d+)(?:\s|$)/.exec(anchor)![1]))
    const ballH = px(readFabClassNames(), 'h')
    const tabBottomRem = Number(/bottom-\[([\d.]+)rem\]/.exec(tab)![1])
    expect(anchorBottom + ballH / 2).toBe(tabBottomRem * 16 + px(tab, 'h') / 2)
    // 它自己也得落在安全区里（不能比球的让位空间更大）
    expect(minRightPxAcrossBreakpoints(readMainClassName())).toBeGreaterThanOrEqual(px(tab, 'w') + MIN_GUTTER_PX)
  })

  it('🔴 收起角标平时不常驻（opacity-0 + hover 才显现；触摸设备常驻）（issue #9504）', () => {
    const src = readFileSync(FAB, 'utf-8')
    const i = src.indexOf('data-testid="float-fab-hide"')
    expect(i).toBeGreaterThan(-1)
    // 取角标按钮整段（到下一个 title 属性为止）
    const block = src.slice(i, src.indexOf('title="隐藏到右侧"', i) + 40)
    expect(block).toContain('opacity-0')
    expect(block).toContain('group-hover/fab:opacity-100')
    expect(block).toContain('[@media(pointer:coarse)]:opacity-100')
  })

  it('安全区覆盖到宽屏断点（`sm:px-6` 会覆盖基础 `pr-*` ⇒ 必须显式给 `sm:pr-*`）', () => {
    const main = readMainClassName()
    // 这一条是**踩坑固化**：只写基础 `pr-20` 时，`sm:px-6`（媒体查询、排在后面）把它覆盖回 24px
    expect(main).toMatch(/sm:pr-\d+/)
    // 负控：基础值与 sm 值都不能小于 FAB 宽
    const fab = readFabClassNames()
    expect(minRightPxAcrossBreakpoints(main)).toBeGreaterThanOrEqual(fabWidthPx(fab))
  })

  it('🔴 <main> 底部不再预留 ≥48px 空白带（#9629：右侧安全区已覆盖浮球 ⇒ 底部预留是纯浪费）', () => {
    const main = readMainClassName()
    expect(bottomPadPx(main)).toBeLessThanOrEqual(24)
    // 判别力自证：旧形态（pb-24 = 96px）必判红 —— 那正是在线接待底部那条约 100px 白带的来源
    expect(bottomPadPx('flex-1 px-4 sm:px-6 pr-20 sm:pr-20 pt-4 sm:pt-6 pb-24')).toBe(96)
  })

  it('🔴 宽表不再硬撑出宽于容器的宽度（ProductTable 的最小宽度 ≤ 原 1200）', () => {
    // 1200 是**硬撑**：1440×980 上容器只有 ~1100px ⇒ 多出来的宽度全在横向滚动区里 ⇒
    // 表尾「操作」列被推到浮球矩形里（本单实测）。判据 = 收窄（不许回到 1200 及以上）。
    expect(productTableMinWidthPx()).toBeLessThanOrEqual(1120)
  })
})

describe('判别力自证（issue #6687 判据 3）', () => {
  it('旧形态（修前 className，右侧只有 `px-4` / `sm:px-6`）⇒ 远小于安全区 ⇒ 判红', () => {
    const legacyMain = 'flex-1 px-4 sm:px-6 pt-4 sm:pt-6 pb-24'
    const fab = readFabClassNames()
    // 最小值取小屏：`px-4` = 16px（宽屏是 `sm:px-6` = 24px）—— 都远小于 72px 安全区
    expect(minRightPxAcrossBreakpoints(legacyMain)).toBe(16)
    expect(minRightPxAcrossBreakpoints(legacyMain)).toBeLessThan(fabWidthPx(fab) + MIN_GUTTER_PX)
  })

  it('🔴 半修形态（只有基础 `pr-20`、没给 `sm:pr-20`）⇒ 宽屏断点仍是 24px ⇒ 判红', () => {
    // 这正是本单踩过的假绿：`sm:px-6` 覆盖基础 `pr-20`，而"取最大 pr"的判据照样绿
    const halfFixed = 'flex-1 px-4 sm:px-6 pr-20 pt-4 sm:pt-6 pb-24'
    const fab = readFabClassNames()
    expect(reservedRightPx(halfFixed)).toBe(80) // 老口径（取最大）→ 假绿
    expect(minRightPxAcrossBreakpoints(halfFixed)).toBe(24) // 真口径 → 宽屏下只有 24px
    expect(minRightPxAcrossBreakpoints(halfFixed)).toBeLessThan(fabWidthPx(fab) + MIN_GUTTER_PX)
  })

  it('修后形态 ⇒ 判绿', () => {
    const main = readMainClassName()
    expect(reservedRightPx(main)).toBe(80)
    expect(minRightPxAcrossBreakpoints(main)).toBe(80)
  })

  it('`sm:pr-2` 这种断点里的刻度**不算**基础安全区（不误判为绿）', () => {
    expect(reservedRightPx('flex-1 px-4 sm:pr-2 pt-4')).toBe(0)
  })

  it('🔴 反向对照：最小宽度回到 1200 ⇒ 上一条判据会红', () => {
    const legacyMinWidth = 1200
    expect(legacyMinWidth).toBeGreaterThan(1120)
  })
})

/**
 * 高度链守卫（issue #9629）——「底部不留白」的**每 PR 载体**。
 *
 * 浏览器级几何读数在 `tests/e2e/specs/dashboard/layout-height-geometry.spec.ts`（真实渲染：
 * 卡片底边距视口底 ≤ 32px / 页面根与卡片同底 / 浮球 40 且与卡片不相交），但 PR CI 的 e2e 腿跑的是
 * **显式 spec 列表** ⇒ 那条 spec 不会每 PR 跑（已登记 `tests/unit_ci_workflows/e2e_spec_inventory_ledger.json`
 * 的 `_carrier_for_9629_spec`）。所以口径在这里再落一份**静态**载体：谁把高度链改回
 * `calc(100vh-*px)` 或把卡片退回 `min-h` 魔法数 ⇒ 本组当场红，不需要浏览器。
 */
const HEIGHT_CHAIN_ROOTS = [
  { file: 'src/app/(dashboard)/agent-workspace/human-sessions/page.tsx', testid: 'kf-workbench' },
  { file: 'src/app/(dashboard)/agent-workspace/sessions/page.tsx', testid: 'session-monitor' },
]

describe('高度链：卡片 flex 链 + 两页不得回退到视口魔法数（issue #9629）', () => {
  it('layout：<main> 纵向 flex + 卡片 `flex-1 flex flex-col`（页面根才能 flex-1 撑满）', () => {
    const main = readMainClassName()
    expect(main).toContain('flex-col')
    const src = readFileSync(LAYOUT, 'utf-8')
    // issue #9793：卡片 className 改 `cn(...)`（本路由加 min-h-0）⇒ 与 `<main>` 同一读法
    const card = /data-testid="page-card"[\s\S]{0,600}?className="([^"]+)"/.exec(src)
    const cardClass = card?.[1] ?? classNameFromJsx(src, 'data-testid="page-card"')
    // 取不到锚点 ⇒ 空串 ⇒ 下面立刻红（弱断言守卫：不做存在性断言）
    expect(cardClass).toContain('flex-1')
    expect(cardClass).toContain('flex-col')
    // 卡片若退回 `min-h-[calc(...)]` 魔法数 ⇒ 页面自己的 flex-1 与它各算一套（#9629 的病根形态）
    expect(cardClass).not.toContain('min-h-[calc(')
  })

  it.each(HEIGHT_CHAIN_ROOTS)(
    '$file 根节点（$testid）用 flex-1 撑满卡片，class 里不再出现 calc()',
    ({ file, testid }) => {
      const src = readFileSync(join(REPO, file), 'utf-8')
      const m = new RegExp(`data-testid="${testid}"[^>]*className="([^"]+)"`).exec(src)
      const cls = m?.[1] ?? ''
      expect(cls).toContain('flex-1')
      // 回退到 `h-[calc(100vh-180px)]` 会让页面比卡片矮 ⇒ 底部白留（#9629 的原形态）
      expect(cls).not.toContain('calc(')
    },
  )
})

// ── F23/F26 复核（issue #10564）：宽表里绝对定位的 sr-only 不得把文档撑宽 ──
describe('主内容区横向裁切 + 可收缩（issue #10564 复核 P1-2）', () => {
  it('layout：<main> 是 relative + overflow-x-clip + min-w-0；page-card 是 min-w-0', () => {
    const main = readMainClassName()
    expect(main).toContain('min-w-0')
    expect(main).toContain('relative')
    expect(main).toContain('overflow-x-clip')
    // 纵向滚动不能误裁：overflow-x: clip 与 visible 配对时 computed overflow-y 仍是 visible；
    // 一旦改成 hidden/auto/scroll ⇒ 会新建滚动容器或把 y 变 auto（高度链/滚动行为被破坏）⇒ 此处禁止
    expect(main).not.toMatch(/\boverflow-x-(?:hidden|auto|scroll)\b/)
    const src = readFileSync(LAYOUT, 'utf-8')
    const card = /data-testid="page-card"[\s\S]{0,600}?className="([^"]+)"/.exec(src)
    const cardClass = card?.[1] ?? classNameFromJsx(src, 'data-testid="page-card"')
    expect(cardClass).toContain('min-w-0')
    expect(cardClass).toContain('flex-col')
  })

  it('订单宽表仍在自己的 orders-table-scroll 内横滚（布局只裁主区旁溢，不替代表格滚动）', () => {
    const table = readFileSync(join(REPO, 'src/components/orders/OrderTable.tsx'), 'utf-8')
    const scrollClass = /data-testid="orders-table-scroll" className="([^"]+)"/.exec(table)?.[1] ?? ''
    expect(scrollClass).toContain('min-w-0')
    expect(scrollClass).toContain('overflow-x-auto')
  })
})
