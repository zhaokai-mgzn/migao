// case_ids: UI-112, UI-142, UI-056
/**
 * `RowActionLink` —— 「单据列表**行内动作**的唯一形态」的单元判据（2026-10-17 用户裁定）。
 *
 * 用户逐字：「这里的操作行内的按钮样式能否保持让全部单据统一向订单保持一致，不要有多种风格设计」
 * ⇒ 形态 = 销售订单那一版（主题色文字 + hover 下划线），收成**一处定义**（本组件），
 * 作业看板与销售订单都引用它；不再各抄一份 class 串。
 *
 * 判据要会红：描边按钮（`border`）回归 / 冒泡到行点击 / `disabled` 仍触发回调 —— 任一条改坏即红。
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import RowActionLink from '@/components/ui/RowActionLink'

describe('RowActionLink（UI-112：单据列表行内动作的唯一形态）', () => {
  it('形态 = 链接式（主题色文字 + hover 下划线），**不是**描边按钮', () => {
    render(<RowActionLink onClick={() => {}}>生产明细</RowActionLink>)
    const el = screen.getByRole('button', { name: '生产明细' })
    // 注入：改回 `Button variant="secondary"`（带边框的按钮）⇒ 后两条红
    expect(el.className).toContain('text-primary-600')
    expect(el.className).toContain('hover:underline')
    expect(el.className).not.toContain('border')
  })

  it('点击触发回调，且**不冒泡**（列表行将来加整行点击不会误触）', () => {
    const onClick = vi.fn()
    const rowClick = vi.fn()
    render(
      <div onClick={rowClick}>
        <RowActionLink onClick={onClick}>订单详情</RowActionLink>
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '订单详情' }))
    // 注入：删掉 `e.stopPropagation()` ⇒ 第二条红
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(rowClick).not.toHaveBeenCalled()
  })

  it('`disabled` ⇒ 淡色 + 不触发回调（禁用态是**控制**，不是只改颜色）', () => {
    const onClick = vi.fn()
    render(
      <RowActionLink onClick={onClick} disabled>
        生产明细
      </RowActionLink>,
    )
    const el = screen.getByRole('button', { name: '生产明细' })
    expect(el).toBeDisabled()
    // 反向自证：可用态**不是**这个色（否则「淡色」这条是空断言）
    expect(el.className).toContain('text-neutral-400')
    fireEvent.click(el)
    expect(onClick).not.toHaveBeenCalled()
  })

  // ==================== issue #7082：变体 = 迁移点"外观逐字不变"的承载体 ====================
  //
  // 每个变体都对应一个**真实**消费点（不留投机 API）。这四条的读数是「迁移前那一串 class」
  // 的**冻结记录**：变体映射被改（字号 / 字重 / 禁用态观感 / 色族）⇒ 迁移点的观感就变了 ⇒ 红。

  it('`size="sm"` = `text-sm`（售后列表行内「查看」改前的那一串：token 集合逐字相同）', () => {
    render(
      <RowActionLink size="sm" onClick={() => {}}>
        查看
      </RowActionLink>,
    )
    const el = screen.getByRole('button', { name: '查看' })
    // 改前 = `text-primary-600 hover:text-primary-700 hover:underline transition-colors text-sm`
    for (const token of ['text-primary-600', 'hover:text-primary-700', 'hover:underline', 'transition-colors', 'text-sm']) {
      expect(el.className).toContain(token)
    }
    // 反向自证：`xs` / `md` 不得带 `text-sm`（否则「字号由 prop 决定」是空断言）
    expect(el.className).not.toContain('text-xs')
  })

  it('`size="xs"` = `text-xs`（工人档案面板「默认页面」改前的 `text-xs`）', () => {
    render(
      <RowActionLink size="xs" onClick={() => {}}>
        默认页面
      </RowActionLink>,
    )
    const el = screen.getByRole('button', { name: '默认页面' })
    expect(el.className).toContain('text-xs')
    expect(el.className).not.toContain('text-sm')
  })

  it('`emphasis` = `font-medium`（员工列表「姓名」那一格改前的字重）', () => {
    render(
      <RowActionLink size="sm" emphasis onClick={() => {}}>
        张三
      </RowActionLink>,
    )
    const el = screen.getByRole('button', { name: '张三' })
    expect(el.className).toContain('font-medium')
    // 反向自证：不传 emphasis ⇒ 不得有 font-medium（否则强调是空断言）
    render(
      <RowActionLink size="sm" onClick={() => {}}>
        李四
      </RowActionLink>,
    )
    expect(screen.getByRole('button', { name: '李四' }).className).not.toContain('font-medium')
  })

  it('`disabledStyle="keep"` = 保持字色 + `cursor-default`（员工姓名无写权限时**不得**变灰占位）', () => {
    render(
      <RowActionLink size="sm" emphasis disabledStyle="keep" disabled onClick={() => {}}>
        张三
      </RowActionLink>,
    )
    const el = screen.getByRole('button', { name: '张三' })
    expect(el).toBeDisabled()
    // 改前 = `text-primary-600 … text-sm font-medium disabled:cursor-default`
    expect(el.className).toContain('text-primary-600')
    expect(el.className).toContain('cursor-default')
    expect(el.className).toContain('font-medium')
    expect(el.className).not.toContain('text-neutral-400')
    expect(el.className).not.toContain('cursor-not-allowed')
  })

  it('`tone="danger"` = AA 红字：`text-red-600 hover:text-red-700`（改前 red-500 白底仅 3.76:1）', () => {
    render(
      <RowActionLink size="sm" tone="danger" onClick={() => {}}>
        删除
      </RowActionLink>,
    )
    const el = screen.getByRole('button', { name: '删除' })
    // issue #10565 F9 收尾：danger 提到 AA 档（red-600 白底 4.83:1 / 亚麻底 4.52:1）
    expect(el.className).toContain('text-red-600')
    expect(el.className).toContain('hover:text-red-700')
    // 红证：red-500/600 旧档不得回流（3.76:1 < 4.5:1）
    expect(el.className).not.toContain('text-red-500')
    expect(el.className).not.toContain('hover:text-red-600')
    expect(el.className).not.toContain('text-primary-600')
    // 反向自证：默认 tone 仍是主题色（不然 danger 会把所有行内动作染红）
    render(
      <RowActionLink size="sm" onClick={() => {}}>
        编辑
      </RowActionLink>,
    )
    expect(screen.getByRole('button', { name: '编辑' }).className).toContain('text-primary-600')
  })

  // ==================== issue #10565 F14：命中区变体 ====================
  //
  // 行内文字链改前没有 padding：点击目标只有文字大小（约 20px 高）。`hitArea="comfortable"`
  // 是**opt-in** 的（默认 `compact` 保持其它列表页观感不变）：
  //   `min-h-10`（40px 高）+ 左右各 2px 热区 + `-mx-0.5` 把布局宽度抵回（视觉间距不变）。
  //   issue #10589 把订单列表操作列 gap 收紧到 `gap-1`（4px）⇒ 左右各 2px 恰好贴合、不与相邻动作重叠。
  it('`hitArea="comfortable"` ⇒ ≥40px 高命中区 + 左右热区（负 margin 抵回，视觉间距不变）', () => {
    render(
      <RowActionLink size="sm" hitArea="comfortable" onClick={() => {}}>
        关闭订单
      </RowActionLink>,
    )
    const el = screen.getByRole('button', { name: '关闭订单' })
    expect(el.className).toContain('min-h-10')
    expect(el.className).toContain('px-0.5')
    expect(el.className).toContain('-mx-0.5')
    // 反向自证：默认档**不得**带命中区扩展（否则其它列表页行高被顺带改了）
    render(
      <RowActionLink size="sm" onClick={() => {}}>
        查看详情
      </RowActionLink>,
    )
    const defaultEl = screen.getByRole('button', { name: '查看详情' })
    expect(defaultEl.className).not.toContain('min-h-10')
    expect(defaultEl.className).not.toContain('-mx-0.5')
  })

  it('`hitArea="comfortable"` 禁用态也保留命中区（禁用不是缩小可点面的理由）', () => {
    render(
      <RowActionLink size="sm" hitArea="comfortable" disabled onClick={() => {}}>
        关闭订单
      </RowActionLink>,
    )
    const el = screen.getByRole('button', { name: '关闭订单' })
    expect(el).toBeDisabled()
    expect(el.className).toContain('min-h-10')
    // 禁用态仍是淡色（既有语义不动）
    expect(el.className).toContain('text-neutral-400')
  })

  // issue #10565 F14 CI 失败回归：新增 `inline-flex` 命中区变体时漏了基类 `whitespace-nowrap`
  // ⇒ `ui-primitive-nowrap-guard.test.ts`（UI-056）判红（flex 行里被压到 min-content、标签竖排）。
  it('透传 `aria-label` / `aria-pressed`（行内开关需要可读名与按压态，issue #10960）', () => {
    render(
      <RowActionLink size="sm" aria-label="余料带回 下单可选" aria-pressed onClick={() => {}}>
        隐藏
      </RowActionLink>,
    )
    const el = screen.getByRole('button', { name: '余料带回 下单可选' })
    expect(el).toHaveAttribute('aria-pressed', 'true')
  })

  it('基类强制 `whitespace-nowrap`：默认 / comfortable / 禁用态都不被压成竖排（UI-056）', () => {
    render(
      <RowActionLink size="sm" onClick={() => {}}>
        查看详情
      </RowActionLink>,
    )
    expect(screen.getByRole('button', { name: '查看详情' }).className).toContain('whitespace-nowrap')

    render(
      <RowActionLink size="sm" hitArea="comfortable" tone="danger" onClick={() => {}}>
        关闭订单
      </RowActionLink>,
    )
    const comfortable = screen.getByRole('button', { name: '关闭订单' })
    expect(comfortable.className).toContain('whitespace-nowrap')
    // F14 语义不变：命中区 + danger 仍同时在场
    expect(comfortable.className).toContain('min-h-10')
    expect(comfortable.className).toContain('text-red-600')

    render(
      <RowActionLink size="sm" disabled onClick={() => {}}>
        删除
      </RowActionLink>,
    )
    expect(screen.getByRole('button', { name: '删除' }).className).toContain('whitespace-nowrap')
  })
})
