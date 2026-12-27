// case_ids: UI-149, UI-152, OR-084, UI-162, PG-092, UI-194
/**
 * 类级守卫（issue #10563）：订单核心（订单详情 + 新建订单）可用性缺陷类，防止同类进不来。
 *
 * | 缺陷类 | 判据 |
 * |---|---|
 * | F9 浅底信息性文字对比度不足（neutral-400/500 / red-500 / amber-600） | 静态扫 owned 文件：非装饰图标 / 非禁用态不得出现这四类低对比度文字色；并用对比度计算核验替代色（neutral-600 / red-600 / amber-700）≥ 4.5:1 |
 * | F2 费用明细 390 窄屏被 nowrap 金额挤成一字一行 | OrderFeeBreakdown 内不得出现无条件 `whitespace-nowrap`（只允许 `sm:whitespace-nowrap`），且行必须是 `flex-col sm:flex-row` |
 * | F16 日期控件统一 | 订单域 owned 文件不得再写 `input[type="date"]`，两处调用点必须用共享 `<DateField>`；`DateField` 是带日历面板的日期选择器（issue #10635） |
 * | F15 详情状态文案硬编码 | OrderDetail 不得再出现「待买家付款」，必须走 `orderStatusChipFor` + `order-status-badge` |
 * | F13 页内双面包屑 | OrderDetail 不得再渲染「首页 / 订单/商品 / 销售订单」页内 trail |
 *
 * 判定纯函数 `lowContrastTextOffenders` 可内存注入自证（下方「判别力自证」）。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import config from '../../tailwind.config'

const SRC = join(process.cwd(), 'src')

/** 本包白名单内的订单核心文件 + 共用的识别组件（F9 / F12 收尾扩展，#10563） */
const OWNED_FILES = [
  'app/(dashboard)/orders/[id]/OrderDetail.tsx',
  'app/(dashboard)/orders/new/page.tsx',
  'components/orders/OrderProgressSteps.tsx',
  'components/orders/OrderFeeBreakdown.tsx',
  'components/orders/ProcessingOrderBlock.tsx',
  'components/orders/OrderUrgencyPanel.tsx',
  'components/orders/CraftFieldGrid.tsx',
  'components/orders/DateField.tsx',
  'components/image-recognize/ImageRecognizeButton.tsx',
] as const

function readOwned(rel: string): string {
  return readFileSync(join(SRC, rel), 'utf-8')
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

interface OpeningTag {
  start: number
  end: number
  name: string
  attrs: string
}

/** 扫出源码里的 JSX 开标签（处理引号与 `{}` 表达式里的 `>`） */
function openingTags(code: string): OpeningTag[] {
  const tags: OpeningTag[] = []
  let i = 0
  while ((i = code.indexOf('<', i)) !== -1) {
    const next = code[i + 1] ?? ''
    if (next === '/' || next === '!' || next === '?' || !/[A-Za-z]/.test(next)) {
      i += 1
      continue
    }
    let j = i + 1
    let name = ''
    while (j < code.length && /[A-Za-z0-9_.]/.test(code[j])) {
      name += code[j]
      j += 1
    }
    let quote: string | null = null
    let brace = 0
    while (j < code.length) {
      const ch = code[j]
      if (quote) {
        if (ch === quote && code[j - 1] !== '\\') quote = null
        j += 1
        continue
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch
        j += 1
        continue
      }
      if (ch === '{') brace += 1
      else if (ch === '}') brace = Math.max(0, brace - 1)
      else if (ch === '>' && brace === 0) break
      j += 1
    }
    if (j >= code.length) break
    tags.push({ start: i, end: j + 1, name, attrs: code.slice(i, j + 1) })
    i = j + 1
  }
  return tags
}

function lucideIconsOf(code: string): Set<string> {
  const icons = new Set<string>()
  const re = /import\s*\{([\s\S]*?)\}\s*from\s*'lucide-react'/g
  let m: RegExpExecArray | null
  while ((m = re.exec(code))) {
    for (const raw of m[1].split(',')) {
      const name = raw.trim().split(/\s+as\s+/)[0].trim()
      if (name) icons.add(name)
    }
  }
  return icons
}

/**
 * 浅底信息性文字违规：`text-neutral-400/500` / `text-red-500` / `text-amber-600`
 * 出现在**非装饰**元素上（白底对比度分别 2.28:1 / 3.28:1 / 3.76:1 / 3.19:1，均不达 AA 4.5:1）。
 * 装饰 = lucide 图标 / svg / img / 带 `aria-hidden` 的元素；`disabled:` / `dark:` 前缀按语境保留。
 */
export function lowContrastTextOffenders(source: string): string[] {
  const code = stripComments(source)
  const icons = lucideIconsOf(code)
  const allowed = openingTags(code)
    .filter(
      (t) =>
        icons.has(t.name) ||
        t.name === 'svg' ||
        t.name === 'img' ||
        /\baria-hidden\b/.test(t.attrs),
    )
    .map((t) => [t.start, t.end] as const)

  const offenders: string[] = []
  const tokenRe = /text-(?:neutral-(?:400|500)|red-500|amber-600)\b/g
  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(code))) {
    const idx = m.index
    if (allowed.some(([s, e]) => idx >= s && idx < e)) continue
    if (code[idx - 1] === ':') {
      let k = idx - 2
      while (k >= 0 && /[\w-]/.test(code[k])) k -= 1
      const variant = code.slice(k + 1, idx - 1)
      if (variant === 'disabled' || variant === 'dark') continue
    }
    const line = code.slice(0, idx).split('\n').length
    offenders.push(`line ${line}: ${m[0]}`)
  }
  return offenders
}

/**
 * 占位文字对比度（issue #10602）：带 `placeholder` 的 raw input/textarea 必须显式声明
 * `placeholder:*` 文本色 —— 缺省时浏览器沿用默认 neutral-400（白底 2.54:1），
 * 而只扫显式 `text-neutral-400` 的判据抓不到「没有写类名」这种形态。
 * 显式写低对比度色（如 `placeholder:text-neutral-400`）仍由 lowContrastTextOffenders 拦。
 */
export function placeholderColorOffenders(source: string): string[] {
  const code = stripComments(source)
  const offenders: string[] = []
  for (const tag of openingTags(code)) {
    if (tag.name !== 'input' && tag.name !== 'textarea') continue
    if (!/\bplaceholder\s*=/.test(tag.attrs)) continue
    if (/\bplaceholder:/.test(tag.attrs)) continue
    const line = code.slice(0, tag.start).split('\n').length
    const snippet = tag.attrs.replace(/\s+/g, ' ').slice(0, 120)
    offenders.push(`line ${line}: ${snippet}`)
  }
  return offenders
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ]
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('订单核心可用性类级守卫（issue #10563）', () => {
  it('判别力自证：真实违规会被抓到，装饰图标 / disabled 态不误报', () => {
    expect(lowContrastTextOffenders('<p className="text-xs text-neutral-400">说明文字</p>')).toHaveLength(1)
    expect(lowContrastTextOffenders('<span className={cn("text-sm", on && "text-neutral-500")}>备注</span>')).toHaveLength(1)
    expect(
      lowContrastTextOffenders(
        '<span className="text-xs sm:text-neutral-400">响应式也不许</span>',
      ),
    ).toHaveLength(1)
    expect(lowContrastTextOffenders('<p className="text-xs text-red-500">保存失败</p>')).toHaveLength(1)
    expect(lowContrastTextOffenders('<span className="text-xs text-amber-600">未定价</span>')).toHaveLength(1)
    expect(
      lowContrastTextOffenders(
        "import { Zap } from 'lucide-react'\nexport const X = () => <Zap className=\"w-4 h-4 text-neutral-500\" aria-hidden=\"true\" />",
      ),
    ).toEqual([])
    expect(
      lowContrastTextOffenders('<button className="disabled:text-neutral-400" />'),
    ).toEqual([])
  })

  it('F9：owned 文件里浅底信息性文字不再用 neutral-400/500 / red-500 / amber-600（仅装饰图标 / 禁用态允许）', () => {
    const offenders: string[] = []
    for (const rel of OWNED_FILES) {
      for (const item of lowContrastTextOffenders(readOwned(rel))) offenders.push(`${rel} :: ${item}`)
    }
    expect(
      offenders,
      `浅底信息性文字用了低对比度色阶（应改 neutral-600+ / red-600 / amber-700+）：\n${offenders.join('\n')}`,
    ).toEqual([])
  })

  it('F9 判别力自证（占位文字）：缺 placeholder 色类会被抓，显式 neutral-600 放行', () => {
    expect(placeholderColorOffenders('<input placeholder="如 四季安物流" className="h-9" />')).toHaveLength(1)
    expect(placeholderColorOffenders('<textarea placeholder="可填写发货要求" className="w-full" />')).toHaveLength(1)
    expect(
      placeholderColorOffenders('<input placeholder="如 四季安物流" className="placeholder:text-neutral-600" />'),
    ).toEqual([])
    expect(placeholderColorOffenders('<input className="h-9" />')).toEqual([])
  })

  it('F9（issue #10602）：owned 文件里带 placeholder 的 raw input/textarea 必须声明 placeholder 文本色', () => {
    const offenders: string[] = []
    for (const rel of OWNED_FILES) {
      for (const item of placeholderColorOffenders(readOwned(rel))) offenders.push(`${rel} :: ${item}`)
    }
    expect(
      offenders,
      `占位文字缺省色（浏览器默认 neutral-400，白底 2.54:1）应显式 placeholder:text-neutral-600：\n${offenders.join('\n')}`,
    ).toEqual([])
  })

  it('F9 对比度核验：替代色 ≥ 4.5:1（白底 / 亚麻底）；被禁色阶不达 AA', () => {
    const palette = (config.theme?.extend?.colors ?? {}) as Record<string, Record<string, string>>
    const neutral = palette.neutral
    const white = '#ffffff'
    const n50 = neutral['50']
    const n400 = neutral['400']
    const n500 = neutral['500']
    const n600 = neutral['600']
    for (const hex of [n50, n400, n500, n600]) expect(hex).toMatch(/^#[0-9a-fA-F]{6}$/)

    // Tailwind 默认语义色（tailwindcss/colors 3.4；项目未改写 red/amber 阶）
    const red500 = '#ef4444'
    const red600 = '#dc2626'
    const amber600 = '#d97706'
    const amber700 = '#b45309'

    // 替代色（本包文本用色）
    expect(contrastRatio(n600, white)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(n600, n50)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(red600, white)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(red600, n50)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(amber700, white)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(amber700, n50)).toBeGreaterThanOrEqual(4.5)
    // 被禁色阶（信息性文字不得再用）
    expect(contrastRatio(n400, white)).toBeLessThan(4.5)
    expect(contrastRatio(n500, white)).toBeLessThan(4.5)
    expect(contrastRatio(red500, white)).toBeLessThan(4.5)
    expect(contrastRatio(amber600, white)).toBeLessThan(4.5)
  })

  it('F2：OrderFeeBreakdown 金额列只在 sm+ 用 whitespace-nowrap；行是 flex-col sm:flex-row', () => {
    const code = stripComments(readOwned('components/orders/OrderFeeBreakdown.tsx'))
    // 基础类名（非 sm: 前缀）不得出现 whitespace-nowrap
    const bareNowrap = [...code.matchAll(/(?<![\w:-])whitespace-nowrap\b/g)].map((m) => m[0])
    expect(bareNowrap, '无条件 whitespace-nowrap 会把 390 窄屏标签挤成一字一行').toEqual([])
    expect(code).toContain('sm:whitespace-nowrap')
    expect(code).toContain('flex-col')
    expect(code).toContain('sm:flex-row')
  })

  it('F16：订单域共享 DateField 是唯一日期选择器；owned 文件不再直写 input[type=date]', () => {
    for (const rel of OWNED_FILES) {
      const code = stripComments(readOwned(rel))
      expect(code, `${rel} 仍直写 input[type=date]`).not.toMatch(/type=["']date["']/)
    }
    for (const rel of [
      'components/orders/OrderUrgencyPanel.tsx',
      'app/(dashboard)/orders/new/page.tsx',
    ]) {
      expect(readOwned(rel), `${rel} 未使用共享 DateField`).toMatch(/<DateField\b/)
    }
    const dateField = stripComments(readOwned('components/orders/DateField.tsx'))
    expect(dateField, 'DateField 缺少日期选择器面板（role=dialog）').toMatch(/role="dialog"/)
    expect(dateField, 'DateField 缺少年/月选择器').toMatch(/aria-label="年份"/)
    expect(dateField, 'DateField 缺少年/月选择器').toMatch(/aria-label="月份"/)
  })

  it('F15：OrderDetail 状态文案不再硬编码「待买家付款」，走 status-chip 单一真源', () => {
    const code = stripComments(readOwned('app/(dashboard)/orders/[id]/OrderDetail.tsx'))
    expect(code).not.toContain('待买家付款')
    expect(code).toContain('orderStatusChipFor')
    expect(code).toContain('data-testid="order-status-badge"')
  })

  it('F12（共享识别组件）：选图后的「生成」不是主色按钮（不与页面主提交争 primary）', () => {
    const code = stripComments(readOwned('components/image-recognize/ImageRecognizeButton.tsx'))
    const idAt = code.indexOf('data-testid="image-recognize-generate"')
    expect(idAt, '找不到「生成」按钮锚点').toBeGreaterThan(-1)
    const tagStart = code.lastIndexOf('<Button', idAt)
    expect(tagStart).toBeGreaterThan(-1)
    const tag = code.slice(tagStart, idAt)
    expect(tag).toContain('variant="secondary"')
    expect(tag).not.toContain('variant="primary"')
  })

  it('F13：OrderDetail 不再渲染页内重复面包屑（导航 trail 归 Header）', () => {
    const code = stripComments(readOwned('app/(dashboard)/orders/[id]/OrderDetail.tsx'))
    expect(code).not.toContain('router.push(\'/\')')
    expect(code).not.toContain('>首页<')
    expect(code).not.toContain('订单/商品')
  })
})
