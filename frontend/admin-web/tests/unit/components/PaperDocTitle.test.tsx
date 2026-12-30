// case_ids: UI-053, UI-061, UI-062
// @vitest-environment jsdom

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'

// 企业名替身可控（真实现读登录态 tenantName，缺失才回落设置读面 —— 异步，判据会被时序带成假红/假绿）
const companyNameStub = vi.hoisted(() => ({ value: '' }))
vi.mock('@/lib/use-company-name', () => ({ useCompanyName: () => companyNameStub.value }))

import { PaperDocTitle } from '@/components/orders/PaperDocTitle'
import { DocHeaderProvider } from '@/lib/doc-header-context'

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

  it('单据抬头（issue #10373）：companyName 覆盖登录态企业名，地址 / 电话印在标题下方', () => {
    companyNameStub.value = '登录态企业'
    render(
      <DocHeaderProvider
        header={{ id: 2, companyName: '分店布艺', address: '杭州市西湖区 1 号', phone: '0571-88888888', isDefault: false }}
      >
        <PaperDocTitle title="报价单" />
      </DocHeaderProvider>
    )
    const title = screen.getByTestId('doc-title')
    expect(screen.getByTestId('doc-company-name')).toHaveTextContent('分店布艺')
    expect(title.textContent).toBe('分店布艺报价单')
    const meta = screen.getByTestId('doc-header-meta')
    expect(meta).not.toBe(title)
    expect(meta).toHaveTextContent('地址：杭州市西湖区 1 号')
    expect(meta).toHaveTextContent('电话：0571-88888888')
  })

  it('issue #10946：hideMeta ⇒ 抬头带地址 / 电话也不印标题下方，仅保留公司名称 + 单据名', () => {
    companyNameStub.value = '登录态企业'
    render(
      <DocHeaderProvider
        header={{ id: 2, companyName: '分店布艺', address: '杭州市西湖区 1 号', phone: '0571-88888888', isDefault: false }}
      >
        <PaperDocTitle title="报价单" hideMeta />
      </DocHeaderProvider>
    )
    expect(screen.getByTestId('doc-title').textContent).toBe('分店布艺报价单')
    expect(screen.queryByTestId('doc-header-meta')).toBeNull()
  })

  it('抬头缺地址 / 电话 ⇒ 不印附加行（不印空标签）；只有其中一项时只印那一项', () => {
    const { rerender } = render(
      <DocHeaderProvider header={{ id: 1, companyName: '米高布艺', address: null, phone: null, isDefault: true }}>
        <PaperDocTitle title="销售单" />
      </DocHeaderProvider>
    )
    expect(screen.queryByTestId('doc-header-meta')).toBeNull()

    rerender(
      <DocHeaderProvider header={{ id: 1, companyName: '米高布艺', address: '', phone: '13800138000', isDefault: true }}>
        <PaperDocTitle title="销售单" />
      </DocHeaderProvider>
    )
    expect(screen.queryByTestId('doc-header-address')).toBeNull()
    expect(screen.getByTestId('doc-header-phone')).toHaveTextContent('电话：13800138000')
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
