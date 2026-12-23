// case_ids: PR-008, PR-022, OR-048, PR-131
/**
 * FormInterpretCard（issue #6367 包 P3）—— 建品页表单里的「识别 + 一次性推理」结果卡。
 *
 * 用户口径（逐字）：按钮 + 一句文字输入框，**只做一次性推理**（不是对话、不留上下文）；
 * 结果以**内嵌卡片**呈现（不是弹窗 / 对话 / 气泡），分两段 —— `[图片识别]`（从图上抄的）/
 * `[生意管家解读]`（生意管家推的），每格可勾选，「一键填入」把**选中的**格子交给页面。
 *
 * 判据（会红）：
 * 1. 两段分组：`source` 决定格子进哪一段，组内可见该格 `note` 依据；
 * 2. 空值格（`value` 为空）**不是可填项**：没有勾选框，只展示 `reason`；
 * 3. 「一键填入」只调 `onFill`（= 页面既有的 `onRecognized`），**不落库**（零 create/update）；
 * 4. 默认全选、可逐格取消；一格不选 ⇒ 按钮不可用且点了也不回调。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'

const mocks = vi.hoisted(() => ({
  // 存在的写端点：本卡片**一个都不许调**（列在这里正是为了能断言「未调用」）
  createProduct: vi.fn(),
  updateProduct: vi.fn(),
}))

vi.mock('@/lib/api', () => ({
  productApi: { createProduct: mocks.createProduct, updateProduct: mocks.updateProduct },
}))

// 与 `ImageUploader.test.tsx` / `ImageRecognizePrefill.test.tsx` 同一份 mock 口径
// （透传 props —— `data-testid` 要能落到真 `<img>` 上，否则缩略图判据是空断言）
vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => {
    const React = require('react')
    return React.createElement('img', { ...props, src: props.src || '' })
  },
}))

import FormInterpretCard from '@/components/image-recognize/FormInterpretCard'
import {
  PAGE_FILL_SOURCE_DECLARED,
  PAGE_FILL_SOURCE_INTERPRETED,
  PAGE_FILL_SOURCE_RECOGNIZED,
  type PageFillField,
} from '@/lib/agent-page-fill'
import { parseDeclaredFacts } from '@/lib/declared-facts'

const IMAGE_URL = 'https://oss.example.com/a.jpg'

function field(over: Pick<PageFillField, 'key' | 'label'> & Partial<PageFillField>): PageFillField {
  return {
    value: null,
    source: null,
    reason: null,
    candidates: [],
    note: null,
    note_source: null,
    ...over,
  }
}

const RECOGNIZED_FIELD = field({
  key: 'name',
  label: '商品名称',
  value: '雪尼尔遮光窗帘',
  source: PAGE_FILL_SOURCE_RECOGNIZED,
  note: '图上标题栏写着这个',
})

/** 空值格：内核有意留空（不确定的宁可不填）—— 只展示原因，**不是可填项** */
const EMPTY_FIELD = field({ key: 'door_width', label: '门幅', reason: '图片未标注门幅' })

const INTERPRETED_FIELD = field({
  key: 'craft',
  label: '工艺',
  value: '韩褶',
  source: PAGE_FILL_SOURCE_INTERPRETED,
  note: '商家补充了「韩褶」，生意管家折成规范工艺名',
})

const FIELDS: PageFillField[] = [RECOGNIZED_FIELD, EMPTY_FIELD, INTERPRETED_FIELD]

function renderCard(fields: PageFillField[] = FIELDS, hint = '') {
  const onFill = vi.fn()
  const facts = hint ? parseDeclaredFacts(hint) : undefined
  render(
    <FormInterpretCard imageUrl={IMAGE_URL} fields={fields} facts={facts} onFill={onFill} />,
  )
  return { onFill }
}

/** 用户 2026-10-23 写进「补充一句」的原文（逐字） */
const USER_HINT = '这个商品的货号是2659，颜色格式是2659-序号+颜色名，门幅是2.8和3.2'

const keysOf = (fields: Array<{ key: string }>) => fields.map((f) => f.key)

describe('FormInterpretCard（issue #6367 包 P3）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('内嵌卡片形态：缩略图 = 已上传的图片 URL（不是弹窗）', () => {
    renderCard()
    expect(screen.getByTestId('form-interpret-card')).toBeInTheDocument()
    const thumb = screen.getByTestId('form-interpret-thumb') as HTMLImageElement
    expect(thumb.getAttribute('src')).toContain(IMAGE_URL)
  })

  it('判据 1：两段分组按 `source` 分（识别格进第一段、解读格进第二段），note 依据可见', () => {
    renderCard()

    const recognized = screen.getByTestId('form-interpret-group-recognized')
    expect(recognized.textContent).toContain(PAGE_FILL_SOURCE_RECOGNIZED)
    expect(within(recognized).getByTestId('form-interpret-field-name')).toBeInTheDocument()
    expect(within(recognized).queryByTestId('form-interpret-field-craft')).toBeNull()
    // 依据（note）跟着格子走，商家看得见「这格凭什么」
    expect(within(recognized).getByTestId('form-interpret-note-name').textContent).toContain(
      '图上标题栏写着这个',
    )

    const interpreted = screen.getByTestId('form-interpret-group-interpreted')
    expect(interpreted.textContent).toContain(PAGE_FILL_SOURCE_INTERPRETED)
    expect(within(interpreted).getByTestId('form-interpret-field-craft')).toBeInTheDocument()
    expect(within(interpreted).queryByTestId('form-interpret-field-name')).toBeNull()
    expect(within(interpreted).getByTestId('form-interpret-note-craft').textContent).toContain(
      '商家补充了「韩褶」',
    )
  })

  it('判据 2：空值格不可选（无勾选框）、reason 可见', () => {
    renderCard()

    expect(screen.queryByTestId('form-interpret-check-door_width')).toBeNull()
    expect(screen.getByTestId('form-interpret-reason-door_width').textContent).toContain(
      '图片未标注门幅',
    )
    // 有值格才有勾选框（对照组：证明「查不到」不是因为整卡没渲染勾选框）
    expect(screen.getByTestId('form-interpret-check-name')).toBeInTheDocument()
    expect(screen.getByTestId('form-interpret-check-craft')).toBeInTheDocument()
  })

  it('判据 3：默认全选，「一键填入」只调 onFill 一条路径（不落库）', () => {
    const { onFill } = renderCard()

    fireEvent.click(screen.getByTestId('form-interpret-fill'))

    expect(onFill).toHaveBeenCalledTimes(1)
    // 空值格**不在**回传里（页面拿到的只有能填的格子）
    expect(keysOf(onFill.mock.calls[0][0])).toEqual(['name', 'craft'])
    expect(mocks.createProduct).not.toHaveBeenCalled()
    expect(mocks.updateProduct).not.toHaveBeenCalled()
  })

  it('判据 5（#6529）：参考格 = 图上读到但**没采纳** ⇒ 如实显示，并随「一键填入」带出去（供查目录）', () => {
    const reference = field({
      key: 'items',
      label: '商品明细',
      reason: '置信度 0.75 低于订单侧阈值 0.85，宁可不填',
      reference: '2698-11、C31',
    })
    const { onFill } = renderCard([RECOGNIZED_FIELD, reference])

    // ① 展示：不冒充「已填」，也不静默丢掉
    expect(screen.getByTestId('form-interpret-reference-items').textContent).toContain('2698-11、C31')
    // ② 它不是可填项（没有勾选框）
    expect(screen.queryByTestId('form-interpret-check-items')).toBeNull()

    fireEvent.click(screen.getByTestId('form-interpret-fill'))
    // ③ 随行带出去 —— 但 `value` 仍是 null（页面写不进表单，只用来查目录）
    const passed = onFill.mock.calls[0][0]
    expect(keysOf(passed)).toEqual(['name', 'items'])
    expect(passed.find((f: { key: string }) => f.key === 'items').value).toBeNull()
  })

  it('判据 4：取消勾选的格子不填（一格一格由商家说了算）', () => {
    const { onFill } = renderCard()

    fireEvent.click(screen.getByTestId('form-interpret-check-name'))
    fireEvent.click(screen.getByTestId('form-interpret-fill'))

    expect(keysOf(onFill.mock.calls[0][0])).toEqual(['craft'])
  })

  it('判据 4b：一格不选 ⇒ 填入按钮不可用，且点了也不回调（不产生空填充）', () => {
    const { onFill } = renderCard()

    fireEvent.click(screen.getByTestId('form-interpret-check-name'))
    fireEvent.click(screen.getByTestId('form-interpret-check-craft'))

    const fill = screen.getByTestId('form-interpret-fill')
    expect(fill).toBeDisabled()
    fireEvent.click(fill)
    expect(onFill).not.toHaveBeenCalled()
  })

  // ── issue #6403 缺陷 2：商品描述落的是 HTML（富文本区口径）⇒ **展示层**转可读纯文本 ──
  const DESCRIPTION_HTML = '<p>常青藤系列纯色遮光窗帘，18 款</p><p>色号包含：2699-01</p>'
  const DESCRIPTION_FIELD = field({
    key: 'description',
    label: '商品描述',
    value: DESCRIPTION_HTML,
    source: PAGE_FILL_SOURCE_INTERPRETED,
  })

  it('判据 4c（#6403 缺陷 2）：商品描述格是**可读纯文本**，不裸显示 <p> 标签', () => {
    renderCard([DESCRIPTION_FIELD])

    const cell = screen.getByTestId('form-interpret-field-description')
    expect(cell.textContent).not.toMatch(/[<>]/)
    expect(cell.textContent).toContain('常青藤系列纯色遮光窗帘，18 款')
    expect(cell.textContent).toContain('色号包含：2699-01')
  })

  it('判据 4d（#6403 缺陷 2 反向守卫）：回填的 value 仍是**原始 HTML**（展示层不改落值）', () => {
    const { onFill } = renderCard([DESCRIPTION_FIELD])

    fireEvent.click(screen.getByTestId('form-interpret-fill'))

    expect(onFill.mock.calls[0][0][0].value).toBe(DESCRIPTION_HTML)
  })

  // ══════════════════════════════════════════════════════════════════════════
  // issue #7528：「补充一句」里的字面事实 ⇒ 第三段 `[商家填写]`
  // ══════════════════════════════════════════════════════════════════════════
  it('判据 6：商家写下的货号 / 门幅进第三段，且可逐格取消', () => {
    const { onFill } = renderCard([EMPTY_FIELD], USER_HINT)

    const declared = screen.getByTestId('form-interpret-group-declared')
    expect(declared.textContent).toContain(PAGE_FILL_SOURCE_DECLARED)
    // 门幅那格原本是空的（图没写）⇒ 现在按商家写的那句话填上；货号是新增的一格
    expect(within(declared).getByTestId('form-interpret-field-door_width').textContent).toContain(
      '2.8、3.2',
    )
    expect(within(declared).getByTestId('form-interpret-field-sku_code').textContent).toContain(
      '2659',
    )
    expect(screen.getByTestId('form-interpret-check-sku_code')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('form-interpret-fill'))
    const passed = onFill.mock.calls[0][0]
    expect(keysOf(passed)).toEqual(['door_width', 'sku_code'])
    // 来源可分辨：这两格不是「从图上抄的」
    expect(passed.map((f: { source: string }) => f.source)).toEqual([
      PAGE_FILL_SOURCE_DECLARED,
      PAGE_FILL_SOURCE_DECLARED,
    ])
  })

  it('判据 7：图上已经抄到的值**不被覆盖**（图是事实源；商家想改就在表单里改）', () => {
    const recognizedWidth = field({
      key: 'door_width',
      label: '门幅',
      value: '3.4',
      source: PAGE_FILL_SOURCE_RECOGNIZED,
    })
    const { onFill } = renderCard([recognizedWidth], USER_HINT)

    // 门幅那格仍是图上抄的值 ⇒ 它**不**出现在第三段（货号仍会出现，那是图里没有的格）
    const declared = screen.getByTestId('form-interpret-group-declared')
    expect(within(declared).queryByTestId('form-interpret-field-door_width')).toBeNull()
    fireEvent.click(screen.getByTestId('form-interpret-fill'))
    const passed = onFill.mock.calls[0][0]
    expect(passed.find((f: { key: string }) => f.key === 'door_width').value).toBe('3.4')
    expect(passed.find((f: { key: string }) => f.key === 'door_width').source).toBe(
      PAGE_FILL_SOURCE_RECOGNIZED,
    )
  })

  it('判据 8：模型推的格可以被商家明说的字面事实覆盖（人写的 > 模型推的）', () => {
    const { onFill } = renderCard([INTERPRETED_FIELD], '提花工艺，货号是2659')

    const declared = screen.getByTestId('form-interpret-group-declared')
    expect(within(declared).getByTestId('form-interpret-field-craft').textContent).toContain('提花')
    fireEvent.click(screen.getByTestId('form-interpret-fill'))
    const craft = onFill.mock.calls[0][0].find((f: { key: string }) => f.key === 'craft')
    expect(craft.value).toBe('提花')
    expect(craft.source).toBe(PAGE_FILL_SOURCE_DECLARED)
  })

  // ────────────────────────────────────────────────────────────────────────
  // issue #8808：结果卡改**横版整行**（用户 2026-11-06 反馈「竖版窄条非常占版面」）
  // ────────────────────────────────────────────────────────────────────────
  it('判据 10（issue #8808）：卡片不再自带固定窄宽 —— 整行宽由落点决定，`w-72` 必须绝迹', () => {
    renderCard()
    const card = screen.getByTestId('form-interpret-card')
    // 改前的形态 = `w-72`（288px）固定窄条 ⇒ 这条判据就是那个缺陷的形状
    expect(card.className).not.toContain('w-72')
    expect(card.className).toContain('w-full')
  })

  it('判据 11（issue #8808）：每段字段铺成响应式网格（1 → 2 → 3 列），不再是「一行一个」竖排', () => {
    renderCard()
    for (const group of ['recognized', 'interpreted']) {
      const grid = screen.getByTestId(`form-interpret-group-${group}-grid`)
      expect(grid.className).toContain('grid')
      expect(grid.className).toContain('sm:grid-cols-2')
      expect(grid.className).toContain('xl:grid-cols-3')
    }
  })

  it('判据 12（issue #8808）：长文本格通栏（用户明确要「全展开通栏」，不折叠）', () => {
    const longColor = field({
      key: 'color',
      label: '颜色',
      value: '米白、奶咖、燕麦、浅灰、雾蓝、豆绿、珊瑚粉、藕荷、烟灰、深咖、藏青、墨绿、酒红、姜黄、焦糖、奶茶、浅驼、炭黑',
      source: PAGE_FILL_SOURCE_RECOGNIZED,
    })
    const shortField = field({
      key: 'unit',
      label: '单位',
      value: '米',
      source: PAGE_FILL_SOURCE_RECOGNIZED,
    })
    renderCard([longColor, shortField])

    // 长值：整行通栏，且**值全文可见**（不折叠成「展开」）
    const longCell = screen.getByTestId('form-interpret-field-color')
    expect(longCell.className).toContain('sm:col-span-2')
    expect(longCell.textContent).toContain('炭黑')
    // 短值：照常占一列
    const shortCell = screen.getByTestId('form-interpret-field-unit')
    expect(shortCell.className).not.toContain('col-span-2')
  })

  it('判据 13（issue #8808）：「一键填入」在卡片头部（不再独占底部一整行）', () => {
    renderCard()
    const card = screen.getByTestId('form-interpret-card')
    const button = screen.getByTestId('form-interpret-fill')
    // 头部 = 卡片第一个子节点；按钮必须在它里面
    expect(card.firstElementChild?.contains(button)).toBe(true)
  })

  it('判据 9：颜色按命名规则改名（来源仍是「图上抄的」，名下注明规则）', () => {
    const colorField = field({
      key: 'color',
      label: '颜色',
      value: '01米白、02雾霾蓝',
      source: PAGE_FILL_SOURCE_RECOGNIZED,
    })
    const { onFill } = renderCard([colorField], USER_HINT)

    const cell = screen.getByTestId('form-interpret-field-color')
    expect(cell.textContent).toContain('2659-1米白、2659-2雾霾蓝')
    expect(screen.getByTestId('form-interpret-note-color').textContent).toContain('命名规则')

    fireEvent.click(screen.getByTestId('form-interpret-fill'))
    const color = onFill.mock.calls[0][0].find((f: { key: string }) => f.key === 'color')
    expect(color.value).toBe('2659-1米白、2659-2雾霾蓝')
    // 颜色内容是图上抄的 ⇒ 来源不改成「商家填写」（避免把「抄的」标成「他写的」）
    expect(color.source).toBe(PAGE_FILL_SOURCE_RECOGNIZED)
  })
})
