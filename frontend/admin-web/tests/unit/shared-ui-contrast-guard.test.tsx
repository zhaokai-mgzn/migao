// case_ids: UI-100, UI-103, UI-104, UI-105, UI-106, UI-122, UI-130, UI-086, UI-165, UI-012
/**
 * 类级元守卫（issue #10570 / F9 收尾）：**共享 UI 原语的浅色面信息性文字 ≥ 4.5:1**。
 *
 * ## 病灶
 *
 * 审查（2026-12-26）实测 F9 是系统性的：`neutral-400`（白底 2.28:1 / 亚麻底 2.13:1）、
 * `neutral-500`（白底 3.28:1）被当作 12px 辅助 / 标签 / placeholder 等信息文字使用；
 * 信息性 `red-500`（3.76:1）与 `amber-600`（3.19:1）同样不达 WCAG AA 4.5:1。
 * 壳层 / 登录 / Input / Select / Modal 由 #10564 的 `light-surface-contrast-guard` 钉住，
 * 订单域两个包各自钉自己的面 —— **剩下的共享 UI 原语**（`frontend/admin-web/src/components/ui/**`
 * 中未被其它包认领的文件）此前没有任何判据会因为它们把信息文字调回低对比度而变红。
 *
 * ## 判据（两层，都会红）
 *
 * ① **渲染面**：对本包负责的原语（SearchPanel / FormPanel / EmptyState / Table / Loading /
 *    Pagination / FileUpload / DecimalInput / TreeCheckbox）真实渲染出的 DOM
 *    （`NumberInput` 经核**没有**低对比度文字色类：默认 placeholder 样式由调用方 className 决定，
 *    改它的默认 className 会牵动 #10563 认领的 orders/new golden ⇒ 记为 no-op，仍受源码面扫描）：
 *    - 带直接文本的元素，**生效文字色**（取最近祖先上的 `text-*` 色类）不得是
 *      `neutral-300/400/500`、`red-400/500`、`amber-500/600`（浅色底上均 < 4.5:1）；
 *      `aria-hidden` 的装饰豁免（禁用态本包只剩无文本的图标按钮，无文本节点即不进扫描）；
 *    - 带 `placeholder` 的输入框必须显式带 ≥ `neutral-600` 的 placeholder 色类；
 * ② **源码面**：上述原语所在目录 `frontend/admin-web/src/components/ui/*.tsx`（排除已由
 *    #10564 / #10565 认领的 `Input.tsx` / `Select.tsx` / `Modal.tsx` / `RowActionLink.tsx` /
 *    `PageHeader.tsx`）源码中，低对比度文字类只允许**台账里逐个登记**的装饰 / 禁用态；
 *    `placeholder:text-neutral-400/500` 零容忍。未登记即红、台账条目失效也红。
 *
 * ## 基线读数（不是拍脑袋选 600）
 *
 * `neutral-400` / `neutral-500` 白底 < 4.5:1；`neutral-600` 白底 4.89:1、亚麻底 4.57:1；
 * 信息性 `red-500` → `red-600`（白底 4.83:1）；`amber-600` → `amber-700`（白底 ≥ 4.5:1）。
 * 改的是**使用处**，`frontend/admin-web/tailwind.config.ts` 的 token 值一个字节不动
 * （真值由 `design-baseline-token-contract` 钉住）。
 *
 * ## 边界（照实登记）
 *
 * - 只判**浅色面**；深色底、装饰性图标、禁用态按 F9 口径保留（本包装饰 / 禁用态已登记在
 *   `ALLOWED_LOW_CONTRAST`，且图标组件本身不产生文本节点）；
 * - 源码扫描只抓**不带变体前缀**的基础色类（`hover:` / `disabled:` 等变体按语境处理，
 *   例如 `disabled:text-neutral-500` 是禁用态、`hover:text-red-500` 是移除按钮图标的悬停态）；
 * - jsdom 不计算 CSS 级联后的像素 ⇒ 这里是**类名语义**判据；真实对比度由部署后的
 *   Playwright 截图 + 读图复核（PR 验收段）。
 *
 * ## 注入红证（改前实测）
 *
 * 实现本修复前先落本文件并实跑：SearchPanel 摘要 `text-neutral-500`、FormPanel 4 处
 * `text-neutral-500` 与 `placeholder:text-neutral-400`、EmptyState 说明 `text-neutral-500`、
 * Table 空/加载态 `text-neutral-500`、Loading 文案 `text-neutral-500`、Pagination 省略号
 * `text-neutral-400`、FileUpload 4 处 `text-neutral-500`、DecimalInput 星号 `text-red-500`
 * 与 `placeholder:text-neutral-400`、TreeCheckbox 手机端标注 `text-neutral-400`
 * ⇒ 本文件各条判据转红。源码面注入坏类（如
 * `<p className="text-neutral-500">` / `placeholder:text-neutral-400`）同样当场红（见末条自证）。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import config from '../../tailwind.config'
import SearchPanel, { SEARCH_CONTROL_CLASS } from '@/components/ui/SearchPanel'
import FormPanel, { Field, FormGrid, fieldControl } from '@/components/ui/FormPanel'
import EmptyState from '@/components/ui/EmptyState'
import Table, { type TableColumn } from '@/components/ui/Table'
import Loading from '@/components/ui/Loading'
import Pagination from '@/components/ui/Pagination'
import FileUpload from '@/components/ui/FileUpload'
import DecimalInput from '@/components/ui/DecimalInput'
import { TreeCheckbox } from '@/components/ui/TreeCheckbox'

vi.mock('lucide-react', async (importOriginal) =>
  (await import('./helpers/lucide-mock')).lucideMock((await importOriginal()) as Record<string, unknown>))

vi.mock('next/image', () => ({
  default: (p: Record<string, unknown>) => React.createElement('img', p),
}))

const { uploadFileMock } = vi.hoisted(() => ({ uploadFileMock: vi.fn() }))
vi.mock('@/lib/api', () => ({
  fileApi: {
    uploadFile: (file: unknown, directory?: unknown, onProgress?: unknown) =>
      uploadFileMock(file, directory, onProgress),
    deleteFile: async () => ({ data: { data: {} } }),
  },
}))

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

type Scale = Record<string, string>
const NEUTRAL = ((config.theme?.extend?.colors ?? {}) as { neutral?: Scale }).neutral as Scale

/** WCAG 相对亮度 / 对比度（与浏览器实测同公式） */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** 浅色底上 < 4.5:1 的信息文字色（F9 口径；与 #10564 的 light-surface-contrast-guard 同集合） */
const BANNED = new Set([
  'text-neutral-300',
  'text-neutral-400',
  'text-neutral-500',
  'text-red-400',
  'text-red-500',
  'text-amber-500',
  'text-amber-600',
])

/** 只认识本仓暖色 token + Tailwind 语义色（避免把 text-left / text-xs / text-[11px] 当颜色） */
const COLOR_TOKEN_RE =
  /^text-(?:neutral|primary|accent|red|amber|emerald|green|white|black|gray|slate|zinc|stone|blue|indigo|sky|violet|purple|cyan|gold)(?:-\d{2,3})?$/
function isColorToken(token: string): boolean {
  return COLOR_TOKEN_RE.test(token)
}

function closestTextColor(el: HTMLElement, root: HTMLElement): string | null {
  let cur: HTMLElement | null = el
  while (cur && (root === cur || root.contains(cur))) {
    const tokens = (cur.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
    const color = tokens.find(isColorToken)
    if (color) return color
    cur = cur.parentElement
  }
  return null
}

function isAriaHidden(el: HTMLElement, root: HTMLElement): boolean {
  let cur: HTMLElement | null = el
  while (cur && (root === cur || root.contains(cur))) {
    if (cur.getAttribute('aria-hidden') === 'true') return true
    cur = cur.parentElement
  }
  return false
}

/** 直接文本元素 → 生效文字色；返回违规清单（空 = 达标） */
function textViolations(root: HTMLElement): string[] {
  const out: string[] = []
  const seen = new Set<HTMLElement>()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node: Node | null
  while ((node = walker.nextNode())) {
    const text = (node.textContent ?? '').trim()
    if (!text) continue
    const el = node.parentElement
    if (!el || seen.has(el)) continue
    seen.add(el)
    if (isAriaHidden(el, root)) continue
    const color = closestTextColor(el, root)
    if (color && BANNED.has(color)) out.push(`${el.tagName}「${text.slice(0, 20)}」用了 ${color}`)
  }
  return out
}

const PLACEHOLDER_OK =
  /^placeholder:text-(?:neutral-(?:600|700|800|900)|primary-(?:600|700|800|900)|accent-(?:600|700|800|900)|red-(?:600|700|800|900))$/
function placeholderViolations(root: HTMLElement): string[] {
  const out: string[] = []
  root.querySelectorAll<HTMLInputElement>('input[placeholder], textarea[placeholder]').forEach((el) => {
    const tokens = (el.getAttribute('class') ?? '').split(/\s+/)
    if (!tokens.some((t) => PLACEHOLDER_OK.test(t))) {
      const current = tokens.filter((t) => t.startsWith('placeholder:')).join(' ') || '无'
      out.push(`placeholder「${el.getAttribute('placeholder')}」未用 ≥ neutral-600 的色类（${current}）`)
    }
  })
  return out
}

// ---------------------------------------------------------------------------
// 源码面：低对比度文字类的类级台账
// ---------------------------------------------------------------------------

const UI_DIR = join(process.cwd(), 'src', 'components', 'ui')

/** 已由其它子单的守卫认领的文件（#10564 的 light-surface-contrast-guard / #10565 的 RowActionLink 修复） */
const OTHER_OWNERS = new Set(['Input.tsx', 'Select.tsx', 'Modal.tsx', 'RowActionLink.tsx', 'PageHeader.tsx'])

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
}

function collectUiSources(): { rel: string; text: string }[] {
  return readdirSync(UI_DIR)
    .filter((name) => name.endsWith('.tsx') && !OTHER_OWNERS.has(name))
    .sort()
    .map((name) => ({ rel: name, text: readFileSync(join(UI_DIR, name), 'utf8') }))
}

/** 不带变体前缀的信息性文字色（`text-neutral-500` 等） */
const BASE_BANNED_RE =
  /(?<![A-Za-z0-9_:-])text-(?:neutral-(?:300|400|500)|red-(?:400|500)|amber-(?:500|600))(?![\w-])/g
/** placeholder 低对比度：零容忍（含 `placeholder:text-neutral-500`） */
const PLACEHOLDER_BANNED_RE =
  /(?<![A-Za-z0-9_:-])placeholder:text-(?:neutral-(?:300|400|500)|red-(?:400|500)|amber-(?:500|600))(?![\w-])/g

/** → { 文件名: { 低对比度 token: 出现次数 } }（无命中不出现在结果里） */
function scanLowContrast(files: { rel: string; text: string }[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {}
  for (const file of files) {
    const code = stripComments(file.text)
    const counts: Record<string, number> = {}
    for (const re of [BASE_BANNED_RE, PLACEHOLDER_BANNED_RE]) {
      re.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = re.exec(code))) counts[m[0]] = (counts[m[0]] ?? 0) + 1
    }
    if (Object.keys(counts).length > 0) out[file.rel] = counts
  }
  return out
}

/**
 * 允许保留的低对比度类（**不是债**，是 F9 明确豁免的装饰 / 禁用态）—— 逐个写清语境；
 * 新增任何一条 ⇒ 源码面判据当场红（要么改 600+，要么在这里登记理由并说明为什么不是信息文字）。
 */
const ALLOWED_LOW_CONTRAST: Record<string, Record<string, number>> = {
  // 空态图标（装饰，无信息文字）
  'EmptyState.tsx': { 'text-neutral-400': 1 },
  // 折叠箭头（装饰）
  'SearchPanel.tsx': { 'text-neutral-400': 2 },
  // 表头排序箭头（装饰）
  'Table.tsx': { 'text-neutral-300': 2 },
  // 上/下一页禁用态（图标按钮，无文本）
  'Pagination.tsx': { 'text-neutral-300': 2 },
  // 文件/上传/移除按钮图标（装饰或纯图标动作）+ PDF 文件类型图标
  'FileUpload.tsx': { 'text-neutral-400': 3, 'text-red-400': 1 },
}

const COLUMNS: TableColumn<{ id: number; name: string }>[] = [
  { key: 'id', title: '编号', dataIndex: 'id' },
  { key: 'name', title: '名称', dataIndex: 'name' },
]

describe('F9 收尾：共享 UI 原语的浅色面信息性文字 ≥ 4.5:1（issue #10570）', () => {
  beforeEach(() => {
    uploadFileMock.mockReset()
  })

  it('基线读数：neutral-400/500 白底 < 4.5:1；neutral-600 / red-600 / amber-700 达标', () => {
    expect(contrast(NEUTRAL[400], '#ffffff')).toBeLessThan(4.5)
    expect(contrast(NEUTRAL[500], '#ffffff')).toBeLessThan(4.5)
    expect(contrast(NEUTRAL[600], '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(NEUTRAL[600], NEUTRAL[50])).toBeGreaterThanOrEqual(4.5)
    // 信息性 red-500 → red-600、amber-600 → amber-700（Tailwind 默认色阶）
    expect(contrast('#dc2626', '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(contrast('#b45309', '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(contrast('#d97706', '#ffffff')).toBeLessThan(4.5)
    // 判别力自证：禁用集合确实拦下低对比度类、放行达标类
    expect(BANNED.has('text-neutral-400')).toBe(true)
    expect(BANNED.has('text-neutral-500')).toBe(true)
    expect(BANNED.has('text-red-500')).toBe(true)
    expect(BANNED.has('text-amber-600')).toBe(true)
    expect(BANNED.has('text-neutral-600')).toBe(false)
    expect(BANNED.has('text-red-600')).toBe(false)
  })

  it('SearchPanel：字段标签 / 收起态摘要 / 控件 placeholder 全部达标', () => {
    const expanded = render(
      <SearchPanel
        fields={[
          {
            key: 'keyword',
            label: '关键词',
            control: <input aria-label="关键词输入" placeholder="请输入关键词" className={SEARCH_CONTROL_CLASS} />,
          },
        ]}
        onSearch={() => {}}
        collapsible
        defaultCollapsed={false}
      />,
    )
    expect(textViolations(expanded.container)).toEqual([])
    expect(placeholderViolations(expanded.container)).toEqual([])
    expanded.unmount()

    const collapsed = render(
      <SearchPanel fields={[]} onSearch={() => {}} collapsible summary="近一个月" />,
    )
    expect(collapsed.getByTestId('search-panel-summary')).toHaveClass('text-neutral-600')
    expect(textViolations(collapsed.container)).toEqual([])
  })

  it('FormPanel：面板 hint / 字段 label / 框内单位 / 字段 hint / placeholder 全部达标', () => {
    const { container } = render(
      <FormPanel title="阈值试算" hint="一句说明">
        <FormGrid cols={2}>
          <Field label="试算窗宽" unit="米" hint="一句口径提示" htmlFor="ds-width">
            <input id="ds-width" placeholder="请输入" className={fieldControl('米')} />
          </Field>
        </FormGrid>
      </FormPanel>,
    )
    expect(textViolations(container)).toEqual([])
    expect(placeholderViolations(container)).toEqual([])
  })

  it('EmptyState：description 用 neutral-600（图标是装饰，保留中性 400）', () => {
    const { container } = render(<EmptyState title="还没有客户" description="点击右上角新建客户" />)
    expect(screen.getByText('点击右上角新建客户')).toHaveClass('text-neutral-600')
    expect(textViolations(container)).toEqual([])
  })

  it('Table：加载态与空态文字用 neutral-600', () => {
    const loading = render(<Table columns={COLUMNS} dataSource={[]} rowKey="id" loading />)
    expect(screen.getByText('加载中...')).toBeInTheDocument()
    expect(textViolations(loading.container)).toEqual([])
    loading.unmount()

    const empty = render(
      <Table columns={COLUMNS} dataSource={[]} rowKey="id" emptyText="暂无数据" />,
    )
    expect(screen.getByText('暂无数据')).toBeInTheDocument()
    expect(textViolations(empty.container)).toEqual([])
  })

  it('Loading：文案用 neutral-600', () => {
    const { container } = render(<Loading text="正在加载" />)
    expect(screen.getByText('正在加载')).toHaveClass('text-neutral-600')
    expect(textViolations(container)).toEqual([])
  })

  it('Pagination：省略号与计数文案达标（禁用态箭头是图标，无文本不进文字面）', () => {
    const { container } = render(
      <Pagination current={5} pageSize={10} total={200} onChange={() => {}} onPageSizeChange={() => {}} />,
    )
    const gaps = screen.getAllByText('...')
    expect(gaps.length).toBeGreaterThan(0)
    for (const gap of gaps) expect(gap).toHaveClass('text-neutral-600')
    expect(textViolations(container)).toEqual([])
  })

  it('FileUpload：文件大小 / 进度 / hint / 拖拽提示达标', async () => {
    uploadFileMock.mockImplementation(() => new Promise(() => {}))
    const files = [{ id: 'f1', url: '/a.pdf', name: 'a.pdf', size: 2048, type: 'application/pdf' }]
    const { container } = render(
      <FileUpload value={files} multiple maxFiles={2} hint="最多 5 张" label="附件" />,
    )
    expect(screen.getByText('2.0 KB')).toHaveClass('text-neutral-600')
    expect(screen.getByText('最多 5 张')).toHaveClass('text-neutral-600')
    expect(screen.getByText('或拖拽文件到此处')).toHaveClass('text-neutral-600')
    expect(textViolations(container)).toEqual([])

    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const next = new File(['x'], 'b.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [next] } })
    await waitFor(() => expect(screen.getByText('0%')).toBeInTheDocument())
    expect(screen.getByText('0%')).toHaveClass('text-neutral-600')
    expect(textViolations(container)).toEqual([])
  })

  it('DecimalInput：placeholder / 必填星号 / 错误文案达标', () => {
    const { container } = render(
      <DecimalInput field="金额" label="金额" required placeholder="请输入金额" value="" onChange={() => {}} />,
    )
    expect(placeholderViolations(container)).toEqual([])
    expect(textViolations(container)).toEqual([])
    fireEvent.change(container.querySelector('input') as HTMLInputElement, { target: { value: 'abc' } })
    expect(screen.getByRole('alert').className).toContain('text-red-600')
    expect(placeholderViolations(container)).toEqual([])
    expect(textViolations(container)).toEqual([])
  })

  it('TreeCheckbox：手机端辅助标注用 neutral-600', () => {
    const tree = [
      { code: 'orders', label: '订单管理', mobileTitles: ['销售订单'] },
      { code: 'products', label: '商品管理', mobileTitles: ['商品列表'] },
    ]
    const { container } = render(<TreeCheckbox tree={tree} selected={[]} onChange={() => {}} />)
    expect(screen.getByTestId('tree-mobile-orders')).toHaveClass('text-neutral-600')
    expect(textViolations(container)).toEqual([])
  })

  it('源码面：低对比度文字只允许台账内的装饰 / 禁用态（未登记即红、台账失效也红）', () => {
    const files = collectUiSources()
    // 自证扫到了东西（空集 vs 空集 = 假绿）
    expect(files.length).toBeGreaterThan(10)
    const actual = scanLowContrast(files)
    expect(actual).toEqual(ALLOWED_LOW_CONTRAST)
    // 判别力自证：注入坏形态 → 当场被抓（全绿不是因为扫描器失明）
    expect(
      scanLowContrast([{ rel: 'src/components/ui/X.tsx', text: '<p className="text-neutral-500">说明</p>' }]),
    ).toEqual({ 'src/components/ui/X.tsx': { 'text-neutral-500': 1 } })
    expect(
      scanLowContrast([{ rel: 'src/components/ui/X.tsx', text: `'placeholder:text-neutral-400'` }]),
    ).toEqual({ 'src/components/ui/X.tsx': { 'placeholder:text-neutral-400': 1 } })
    // 禁用态 / 悬停态（带变体前缀）不进基础色扫描
    expect(
      scanLowContrast([
        { rel: 'src/components/ui/X.tsx', text: `'disabled:text-neutral-500 hover:text-red-500 text-red-600'` },
      ]),
    ).toEqual({})
  })
})
