// case_ids: UI-053, UI-061, UI-062
// @vitest-environment jsdom

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'

// 企业名替身可控（真实现读登录态 tenantName，缺失才回落设置读面 —— 异步，判据会被时序带成假红/假绿）
const companyNameStub = vi.hoisted(() => ({ value: '' }))
vi.mock('@/lib/use-company-name', () => ({ useCompanyName: () => companyNameStub.value }))

import { PaperDocTitle } from '@/components/orders/PaperDocTitle'

afterEach(() => {
  cleanup()
  companyNameStub.value = ''
})

describe('PaperDocTitle（纸面标题 = 公司名称 + 单据名，issue #9972）', () => {
  it('公司名称与单据名渲染在同一标题行，单据名字距正常（issue #9995）', () => {
    companyNameStub.value = '米高布艺'
    render(<PaperDocTitle title="报价单" />)
    const title = screen.getByTestId('doc-title')
    expect(title.textContent).toBe('米高布艺报价单')
    // 企业名是标题行内的一段，不是上面另起的独立块
    const company = screen.getByTestId('doc-company-name')
    expect(company.parentElement).toBe(title)
    // issue #10109：公司名与单据名同字重、同颜色（继承标题 font-semibold / 正文深色），不再浅灰 medium
    expect(title.className).toContain('font-semibold')
    expect(company.className).not.toContain('font-medium')
    expect(company.className).not.toContain('text-neutral-500')
    // 用户 2026-12-16 报障「所有单据title字体中间不要留空格」⇒ 不得再有 em 字距
    expect(title.className).toContain('tracking-normal')
    expect(title.className).not.toMatch(/tracking-\[/)
    // issue #10107：除水洗唛外单据字体加大 ⇒ A4 单据默认抬头 text-xl → text-2xl
    expect(title.className).toContain('text-2xl')
    expect(title.className).not.toContain('text-xl')
  })

  it('公司名称缺失 ⇒ 只印单据名（不印空行、不编值）', () => {
    render(<PaperDocTitle title="销售单" />)
    expect(screen.getByTestId('doc-title').textContent).toBe('销售单')
    expect(screen.queryByTestId('doc-company-name')).toBeNull()
  })

  it('调用方 className 只覆盖字号 / 间距；字距恒正常、对齐恒居中（issue #9975 / #9995）', () => {
    companyNameStub.value = '米高布艺'
    render(<PaperDocTitle title="销售单" className="text-left text-base tracking-[0.3em]" />)
    const title = screen.getByTestId('doc-title')
    expect(title.className).toContain('text-base')
    expect(title.className).not.toContain('text-2xl')
    // 字距固定正常：调用方传了 em 字距也会被组件压掉（issue #9995）
    expect(title.className).toContain('tracking-normal')
    expect(title.className).not.toMatch(/tracking-\[/)
    // 对齐固定居中：调用方传 text-left 也不能把它左对齐
    expect(title.className).toContain('text-center')
    expect(title.className).not.toContain('text-left')
  })
})
