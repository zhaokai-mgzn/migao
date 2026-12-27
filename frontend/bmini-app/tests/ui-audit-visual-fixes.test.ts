/** @jest-environment node */
// case_ids: BM-065, BM-034, MC-226, BM-089, BM-056, BM-009, UI-013, CH-030, PR-001, OR-010
/**
 * UI 审计视觉修复的**实例判据**（issue #10605 M7 / M8 / M13 / M16 / M19 / M20 / M22 / M25）
 *
 * 这些都是「看起来差不多」的样式修复 —— 单测不看渲染就只能钉编译后的 CSS 声明。
 * 这里**真编译 Sass** 后逐选择器断言关键声明（不是正则扫源码，避免注释 / 注释值骗过）：
 *
 * | # | 判据 | 红证 |
 * |---|---|---|
 * | M7 | 聊天头部折叠键 / 新对话 / 删图角标 / 商品卡查看 / 规格 chip / 翻页 / 表单提交 / 保存图片 / 快捷回复 可点区 ≥ 88 设计 px（或 88×88 透明外扩） | 改回 48 / 40 / padding-only ⇒ 红 |
 * | M8 | 登录协议勾选行 + 协议链接 ≥ 88；隐私弹窗「暂不同意」高 88 | 改回 44 / 76 ⇒ 红 |
 * | M13 | 管理面筛选 chip 与行内动作 88 | 改回 64 / 72 ⇒ 红 |
 * | M16 | cut-batch 勾选框 88、候选 chip 88、输入框 88 | 改回 64 / 25 / 72 ⇒ 红 |
 * | M19 | 读面「再扫/再查」是 ghost；待出库单「出库完成」警示描边、「收起」主色描边 | 改回同一主色实心 ⇒ 红 |
 * | M20 | 特大字号工人首页页头：身份独占一行 + 退出靠右 | 删掉 `.font-scale--xlarge` 覆写 ⇒ 红 |
 * | M20b | 标准字号工人首页页头：换行后退出也靠右（issue #10621） | 去掉 base margin 覆写 ⇒ 红 |
 * | M22 | 数据页 / 坐席页重试按钮 88 | 改回文字可点 ⇒ 红 |
 * | M25 | 库存修正原因 chip 88 + 提交 88 | 改回 32 / 84 ⇒ 红 |
 */
import fs from 'fs'
import path from 'path'
import * as sass from 'sass'

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')

const compiled = new Map<string, string>()
function css(rel: string): string {
  if (!compiled.has(rel)) compiled.set(rel, sass.compile(path.join(SRC, rel)).css)
  return compiled.get(rel) as string
}

/** 取某选择器**全部**规则块的声明（同一选择器可能因字号缩放混入出现多个块）。 */
function decls(cssText: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // 选择器必须在行首 / 规则边界：避免 `.admin-filter` 命中 `.admin-filters .admin-filter`
  const re = new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, 'g')
  let out = ''
  let match: RegExpExecArray | null
  while ((match = re.exec(cssText)) !== null) out += match[1]
  return out
}

function expectMinHeight(rel: string, selector: string, value = '88px'): void {
  const block = decls(css(rel), selector)
  expect({ selector, block: block.includes(`min-height: ${value}`) }).toEqual({ selector, block: true })
}

describe('issue #10605 M7：AI 对话高频控件可点区 ≥ 88 设计 px', () => {
  it('聊天头部：折叠键 88×88、新对话 min-height 88', () => {
    const sheet = css('pages/chat/index/index.scss')
    const toggle = decls(sheet, '.chat-page__navbar-toggle')
    expect(toggle).toContain('width: 88px')
    expect(toggle).toContain('height: 88px')
    expectMinHeight('pages/chat/index/index.scss', '.chat-page__new-chat')
  })

  it('删图角标：视觉 40 不变，透明外扩到 88×88', () => {
    const block = decls(css('components/chat/MessageInput.scss'), '.message-input__image-remove::after')
    expect(block).toContain('top: -24px')
    expect(block).toContain('left: -24px')
    expect(block).toContain('right: -24px')
    expect(block).toContain('bottom: -24px')
  })

  it('商品卡 / 商品表单：查看、规格 chip 都 ≥ 88', () => {
    expectMinHeight('components/cards/ProductCard.scss', '.product-card__btn')
    expectMinHeight('components/cards/ProductFormList.scss', '.product-form-list__chip')
    expectMinHeight('components/cards/ProductFormList.scss', '.product-form-list__order')
  })

  it('ChoiceCard 翻页 / 提交 / 跳过、FormCard 提交 / 取消、生图保存 ≥ 88', () => {
    expectMinHeight('components/cards/ChoiceCard.scss', '.choice-card__page-btn')
    expectMinHeight('components/cards/ChoiceCard.scss', '.choice-card__submit')
    expectMinHeight('components/cards/ChoiceCard.scss', '.choice-card__skip')
    expectMinHeight('components/cards/FormCard.scss', '.form-card__submit')
    expectMinHeight('components/cards/FormCard.scss', '.form-card__cancel')
    expect(decls(css('components/cards/GeneratedImageCard.scss'), '.gen-image-card__save')).toContain(
      'height: 88px',
    )
  })

  it('会话详情快捷回复 ≥ 88', () => {
    expectMinHeight('pages/sessions/detail/index.scss', '.detail-quick__item')
  })
})

describe('issue #10605 M8 / M13 / M16 / M25：其它触控区', () => {
  it('M8 登录协议勾选行 / 协议链接 ≥ 88；隐私「暂不同意」高 88', () => {
    expectMinHeight('pages/auth/login/index.scss', '.login-agreement__toggle')
    expectMinHeight('pages/auth/login/index.scss', '.login-agreement__link')
    expect(decls(css('components/privacy/PrivacyPopup.scss'), '.privacy-popup__disagree')).toContain(
      'height: 88px',
    )
  })

  it('M13 管理面筛选 chip 与行内动作 ≥ 88 + 按压态', () => {
    const sheet = css('styles/admin-surfaces.scss')
    expectMinHeight('styles/admin-surfaces.scss', '.admin-filter')
    expectMinHeight('styles/admin-surfaces.scss', '.admin-action--inline')
    expect(sheet).toContain('.admin-filter:active')
    expect(sheet).toContain('.admin-action:active')
  })

  it('M16 cut-batch 勾选框 / 候选 chip / 输入框 ≥ 88', () => {
    const sheet = css('pages/worker/cut-batch/index.scss')
    const check = decls(sheet, '.cut-batch-page__check')
    expect(check).toContain('width: 88px')
    expect(check).toContain('height: 88px')
    expectMinHeight('pages/worker/cut-batch/index.scss', '.cut-batch-page__candidate')
    expectMinHeight('pages/worker/cut-batch/index.scss', '.cut-batch-page__input')
  })

  it('M25 库存修正原因 chip / 提交 ≥ 88；选中原因有 ✓ 文字反馈', () => {
    expectMinHeight('pages/worker/stock/index.scss', '.worker-stock__reason')
    expect(decls(css('pages/worker/stock/index.scss'), '.worker-stock__submit')).toContain(
      'height: 88px',
    )
    const tsx = fs.readFileSync(path.join(SRC, 'pages/worker/stock/index.tsx'), 'utf8')
    expect(tsx).toContain("reasonCode === reason.code ? '✓ ' : ''")
    expect(tsx).toContain('worker-stock__row-selected')
  })

  it('M15 拍照入库核对步：卷数 / 卷长 / 缸号 / 送货单号 / 备注 / 搜索货号 都有常驻标签', () => {
    const tsx = fs.readFileSync(path.join(SRC, 'pages/worker/inbound/index.tsx'), 'utf8')
    for (const label of ['卷数', '卷长（米/卷）', '缸号', '送货单号', '备注', '搜索货号']) {
      expect({ label, present: tsx.includes(`>${label}</View>`) }).toEqual({ label, present: true })
    }
  })
})

describe('issue #10605 M19：同屏只留一个主按钮', () => {
  it('三个读面页：去报工 = 主色，再扫/再查 = ghost', () => {
    const pages: Array<[string, string]> = [
      ['cut-calc', 'worker-cut-calc'],
      ['cut-plan', 'worker-cut-plan'],
      ['quality', 'worker-quality'],
    ]
    for (const [dir, base] of pages) {
      const tsx = fs.readFileSync(path.join(SRC, 'pages/worker', dir, 'index.tsx'), 'utf8')
      expect(tsx).toContain(`className='${base}__action ${base}__action--ghost'`)
      expect(css(`pages/worker/${dir}/index.scss`)).toContain(`.${base}__action--ghost`)
    }
  })

  it('待出库单预览：出库完成 = 警示描边，收起 = 主色描边（都不是绿色实心）', () => {
    const sheet = css('pages/worker/shipment-orders/index.scss')
    const complete = decls(sheet, '.shipment-orders__label-complete')
    expect(complete).toContain('border: 2px solid #b45309')
    expect(complete).not.toContain('background: #059669')
    const close = decls(sheet, '.shipment-orders__label-close')
    expect(close).toContain('border: 2px solid')
  })
})

describe('issue #10605 M20 / M22：特大页头与重试按钮', () => {
  it('M20 特大字号：身份独占一行 + 退出靠右（标准档不写这个覆写）', () => {
    const sheet = css('pages/worker/home/index.scss')
    expect(decls(sheet, '.font-scale--xlarge .worker-home__who')).toContain('flex: 1 1 100%')
    expect(decls(sheet, '.font-scale--xlarge .worker-home__card')).toContain(
      'justify-content: space-between',
    )
    expect(decls(sheet, '.font-scale--xlarge .worker-home__ghost')).toContain('margin-left: auto')
  })

  it('M20b 标准字号：退出按钮也靠右（issue #10621）', () => {
    const sheet = css('pages/worker/home/index.scss')
    const ghost = decls(sheet, '.worker-home__ghost')
    expect(ghost).toContain('margin-left: auto')
    expect(ghost).toContain('margin-right: 0')
  })

  it('M22 数据页 / 坐席页重试按钮 ≥ 88；数据页失败态不再靠文字可点', () => {
    expectMinHeight('pages/dashboard/index/index.scss', '.dashboard-retry')
    expectMinHeight('pages/dashboard/index/index.scss', '.dashboard-todo-toggle')
    expectMinHeight('pages/sessions/index/index.scss', '.sessions-retry')
    const dash = fs.readFileSync(path.join(SRC, 'pages/dashboard/index/index.tsx'), 'utf8')
    expect(dash).not.toMatch(/data-testid='dashboard-stats-error'[\s\S]{0,200}onClick=/)
    expect(dash).toContain('data-testid=\'dashboard-stats-retry\'')
    expect(dash).toContain('data-testid=\'dashboard-tasks-retry\'')
  })
})
