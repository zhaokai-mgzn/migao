// case_ids: OB-004, UI-082, OB-008
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

vi.mock('@/components/ui/Logo', () => ({
  default: () => <div data-testid="logo">Logo</div>,
}))

import CorporateFooter from '@/components/corporate/CorporateFooter'

describe('CorporateFooter（官网页脚 v4：主体事实 + 能力入口，issue #6291）', () => {
  it('renders company legal name in description', () => {
    render(<CorporateFooter />)
    expect(screen.getAllByText(/杭州词元通达科技有限公司/).length).toBeGreaterThanOrEqual(1)
  })

  it('renders quick links（内测期不含商家入驻入口，OB-008）', () => {
    render(<CorporateFooter />)
    expect(screen.getByText('首页')).toBeInTheDocument()
    expect(screen.getAllByText('产品能力').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('商家入驻')).not.toBeInTheDocument()
    const registerLinks = screen
      .queryAllByRole('link')
      .filter((link) => link.getAttribute('href') === '/register')
    expect(registerLinks).toHaveLength(0)
  })

  it('renders 产品能力入口（都指向 /services 的能力清单）', () => {
    render(<CorporateFooter />)
    expect(screen.getAllByText('产品能力').length).toBeGreaterThanOrEqual(1)
    const capabilityLink = screen.getByText('顾客服务').closest('a')
    expect(capabilityLink).toHaveAttribute('href', '/services')
  })

  it('renders 合规免责小字（国标为推荐性标准，不构成认证结论）', () => {
    render(<CorporateFooter />)
    expect(screen.getByText(/不构成任何认证、检测或备案结论/)).toBeInTheDocument()
  })

  it('renders copyright with legal company name', () => {
    render(<CorporateFooter />)
    expect(
      screen.getByText(/© 2026 杭州词元通达科技有限公司 · 生意管家 版权所有/)
    ).toBeInTheDocument()
  })

  it('宣传真实性：页脚不得出现占位联系方式（电话 / 邮箱 / 地址）', () => {
    render(<CorporateFooter />)
    expect(screen.queryByText(/400-888-8888/)).not.toBeInTheDocument()
    expect(screen.queryByText(/contact@migao-ai\.com/)).not.toBeInTheDocument()
    expect(screen.queryByText(/文一西路000号/)).not.toBeInTheDocument()
  })

  it('备案合规：首页底部展示 ICP 备案号并链接到工信部（公安联网备案会实访核验）', () => {
    render(<CorporateFooter />)
    const link = screen.getByText('浙ICP备2026096585号-2').closest('a')
    expect(link).toHaveAttribute('href', 'https://beian.miit.gov.cn/')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('备案合规：首页底部展示公安联网备案号并链接到公安部备案查询', () => {
    render(<CorporateFooter />)
    const link = screen.getByText('浙公网安备33019202003422号').closest('a')
    expect(link).toHaveAttribute(
      'href',
      'https://beian.mps.gov.cn/#/query/webSearch?code=33019202003422'
    )
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('备案合规：公安联网备案号前展示官方「公网安备」标识（issue #9802）', () => {
    render(<CorporateFooter />)
    const link = screen.getByText('浙公网安备33019202003422号').closest('a')
    const badge = link?.querySelector('img')
    expect(badge?.getAttribute('src')).toBe('/beian/ghs.png')
    expect(badge?.getAttribute('width')).toBe('20')
    expect(badge?.getAttribute('height')).toBe('20')
  })

  it('备案标识资产：引用与 public/beian 双向一致（死链 / 加了文件没接线都判红，issue #9802）', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/corporate/CorporateFooter.tsx'),
      'utf8'
    )
    const referenced = [...source.matchAll(/\/beian\/([\w.-]+)/g)].map((m) => m[1])
    expect(referenced.length).toBeGreaterThan(0)
    // ① 页脚引用的资产必须真实存在（死链即红）
    for (const file of referenced) {
      expect(fs.existsSync(path.resolve(process.cwd(), 'public/beian', file))).toBe(true)
    }
    // ② public/beian 下的资产必须都被引用（加了文件没接线即红）
    const shipped = fs
      .readdirSync(path.resolve(process.cwd(), 'public/beian'))
      .filter((file) => !file.startsWith('.'))
    expect(shipped.length).toBeGreaterThan(0)
    for (const file of shipped) {
      expect(referenced).toContain(file)
    }
  })
})
