// case_ids: OR-010, CH-010, CH-030, CH-038, OR-034
/**
 * QuotationCard 交互测试 — 报价单整理报价（interact 报价 → 防连点锁）
 *
 * 覆盖：报价单明细/合计渲染、整理报价按钮点击触发 onConfirm 一次后锁卡
 * （防重复下单，issue #3040 收尾 #3038）。
 *
 * issue #4355（设计文档 §4.9 ① 报价单）：工艺规格展示 —— 与 mini-app 同款卡片同源实现
 * （同一份 spec 三处渲染；**缺值不渲染**，绝不出现 undefined/null/NaN）。
 *
 * issue #4292：本卡与已下线的 C 端小程序那一份**逐字节同源** —— 补「实际褶倍 ≠ 理论褶倍时
 * 同时展示实际值」（#4118 ④：客户自报 48 折时卡片显示「2 倍褶皱 · 12.3 米面料」而实际 1.86 倍）。
 * 防两半再次漂移的守卫见 `quotation-card-same-source.test.ts`。
 */
import React from 'react'
import '@testing-library/jest-dom'
import { render, screen, fireEvent } from '@testing-library/react'
import QuotationCard from '../src/components/cards/QuotationCard'

describe('QuotationCard — 报价单整理报价（商家视角，issue #10605 M27）', () => {
  const baseQuote = {
    fullness: 2,
    fabric_meters: 6.5,
    fabric_cost: 780,
    processing_cost: 193.6,
    accessory_cost: 0,
    install_cost: 0,
    total: 973.6,
    breakdown: [
      { name: '主帘面料', detail: '雪尼尔 2.8米宽 × 6.5米', cost: 780 },
      { name: '加工费', detail: '韩式褶', cost: 193.6 },
    ],
  }

  afterEach(() => {
    jest.clearAllMocks()
  })

  it('渲染报价明细与合计', () => {
    render(<QuotationCard data={baseQuote} />)
    expect(screen.getByText(/973\.60/)).toBeTruthy()
    expect(screen.getByText(/主帘面料/)).toBeTruthy()
    expect(screen.getByText(/韩式褶/)).toBeTruthy()
  })

  it('点「整理报价」触发 onConfirm 一次后锁卡（防重复发送）', () => {
    const onConfirm = jest.fn()
    render(<QuotationCard data={baseQuote} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByText('整理报价'))
    fireEvent.click(screen.getByText('整理报价'))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('issue #10605 M27：不出现「到店测量」服务话术；按钮是商家视角（不是「确认下单」）', () => {
    const { container } = render(<QuotationCard data={baseQuote} onConfirm={() => {}} />)
    expect(container.textContent).toContain('最终以实际测量为准')
    expect(container.textContent).not.toContain('到店测量')
    expect(container.textContent).not.toContain('确认下单')
    expect(container.textContent).not.toContain('我要下单')
  })

  // ── issue #4292 / #4118 ④：理论褶倍 vs 实际褶倍（与 C 端 mini-app 逐字同款）──────

  it('实际褶倍 ≠ 理论褶倍时同时展示实际值（issue #4118 ④）', () => {
    // 客户自报 48 折场景：`fullness`=档位理论值 2，`fullness_actual`=12.3÷6.6=1.86
    render(
      <QuotationCard
        data={{ ...baseQuote, fullness: 2, fullness_actual: 1.86, fabric_meters: 12.3 }}
      />
    )
    expect(screen.getByText(/2 倍褶皱/)).toBeTruthy()
    expect(screen.getByText(/实际 1\.86 倍/)).toBeTruthy()
    expect(screen.getByText(/12\.3 米面料/)).toBeTruthy()
  })

  it('实际褶倍 = 理论褶倍时不重复标注「实际」', () => {
    render(<QuotationCard data={{ ...baseQuote, fullness: 2, fullness_actual: 2 }} />)
    expect(screen.queryByText(/实际 [0-9.]+ 倍/)).toBeNull()
  })

  it('无 fullness_actual 字段（旧载荷）时保持原渲染（向后兼容）', () => {
    render(<QuotationCard data={{ ...baseQuote, fullness: 2 }} />)
    expect(screen.getByText(/2 倍褶皱/)).toBeTruthy()
    expect(screen.queryByText(/实际 [0-9.]+ 倍/)).toBeNull()
  })

  // ── issue #4355：工艺规格展示（设计文档 §4.9 ①）─────────────────────

  /** 与 `curtain_calc.build_quote` 返回同形的工艺规格键（snake_case，§4.5） */
  const craftSpec = {
    curtain_type: '布帘',
    craft: '韩褶',
    formula_used: 'fixed_height_pleats',
    // 门幅（issue #5022）：`curtain_calc.build_quote` 回传的**数字**（米）—— 系统自动选中的门幅
    door_width: 3.2,
    open_count: 2,
    is_shaped: true,
    style: '拼色',
    special_options: ['加铅线', '双褶'],
    pleat_count: 52,
    per_panel_pleats: 26,
    pleat_spacing: 0.1,
    has_pattern: true,
    pattern_repeat: 0.32,
    processing_meters: 13.3,
  }

  it('渲染工艺规格：部位/工艺/加工类型/打开方式/是否定型/款式/特殊选项', () => {
    render(<QuotationCard data={{ ...baseQuote, ...craftSpec }} />)
    expect(screen.getByText('工艺规格')).toBeTruthy()
    expect(screen.getByText('布帘')).toBeTruthy()
    expect(screen.getByText('韩褶')).toBeTruthy()
    // 加工类型由 `formula_used` 映射（§4.2 的真值来源），不另写推导
    expect(screen.getByText('定高买宽')).toBeTruthy()
    expect(screen.getByText('双开')).toBeTruthy()
    // 「是否定型」「是否对花」都是「是」⇒ 按行断言，避免命中歧义
    expect(screen.getByText('是否定型').parentElement?.textContent).toContain('是')
    expect(screen.getByText('拼色')).toBeTruthy()
    expect(screen.getByText('加铅线、双褶')).toBeTruthy()
  })

  it('#4546 判据：渲染「算料公式」行 —— C 端顾客也能看到用料是怎么算出来的', () => {
    // 用户 2026-09-19 追加裁定「C端也要能看到」⇒ 报价卡（吃 `curtain_calc` 原始输出，snake_case）
    // 必须渲染该行。🔴 红证：删掉键表里的 `formula_text` 别名 ⇒ 本断言红。
    const formulaText = '韩褶公式：(6.6+0.3)×2 → 52折 → 0.25×52+0.3 = 13.3米'
    render(<QuotationCard data={{ ...baseQuote, ...craftSpec, formula_text: formulaText }} />)
    expect(screen.getByText('算料公式')).toBeTruthy()
    expect(screen.getByText(formulaText)).toBeTruthy()
  })

  it('缺值不渲染：键缺席 / null / 空串 ⇒ 该行不出现，且不出现 undefined/null/NaN', () => {
    const { container } = render(
      <QuotationCard
        data={{
          ...baseQuote,
          craft: null,
          curtain_type: undefined,
          open_count: null,
          style: '',
          special_options: [],
          formula_used: undefined,
        }}
      />
    )
    expect(screen.queryByText('工艺规格')).toBeNull()
    for (const label of ['部位', '工艺', '加工类型', '打开方式', '是否定型', '款式', '特殊选项']) {
      expect(screen.queryByText(label)).toBeNull()
    }
    expect(container.textContent).not.toMatch(/undefined|null|NaN/)
  })

  it('旧载荷（无工艺键）时报价卡渲染与改动前一致（向后兼容）', () => {
    const { container } = render(<QuotationCard data={baseQuote} />)
    expect(screen.queryByText('工艺规格')).toBeNull()
    expect(container.textContent).not.toMatch(/undefined|null|NaN/)
  })

  // ── issue #5022：B 端报价卡展示**系统自动选中的门幅**（#5013 引擎回传 `door_width`）─────

  it('#5022 判据 1：渲染「门幅」行 —— 系统按几米算的可见（`door_width: 3.2`）', () => {
    render(<QuotationCard data={{ ...baseQuote, ...craftSpec }} />)
    expect(screen.getByText('门幅')).toBeTruthy()
    expect(screen.getByText('3.2米')).toBeTruthy()
  })

  it('#5022 判据 3：缺值 / 非法值 ⇒ 门幅行不出现，且页面不出现 undefined/null/NaN', () => {
    // 引擎口径是数字 ⇒ 卡片级测「数字非法值」与「缺键」；**字符串形态**（订单/快照层的 SKU 原串）
    // 走同一份解析，判据在 `frontend/admin-web/tests/unit/lib/craft-display.test.ts` 判据 2。
    const badValues: unknown[] = [null, '', 'abc', 0, -1, Number.NaN]
    for (const bad of badValues) {
      const { container, unmount } = render(
        <QuotationCard data={{ ...baseQuote, ...craftSpec, door_width: bad as number }} />
      )
      expect(screen.queryByText('门幅')).toBeNull()
      expect(container.textContent).not.toMatch(/undefined|null|NaN/)
      unmount()
    }
    // 键缺席（存量单形态）⇒ 同样不出现
    const { door_width: _omitted, ...withoutDoorWidth } = craftSpec
    const { container } = render(<QuotationCard data={{ ...baseQuote, ...withoutDoorWidth }} />)
    expect(screen.queryByText('门幅')).toBeNull()
    expect(container.textContent).not.toMatch(/undefined|null|NaN/)
  })
})
