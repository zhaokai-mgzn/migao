import type { Metadata, Viewport } from 'next'
import CorporateNav from '@/components/corporate/CorporateNav'
import CorporateFooter from '@/components/corporate/CorporateFooter'
import { siteOrigin } from '@/lib/site-domain'

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#3a4e75',
}

export const metadata: Metadata = {
  // 站点级绝对地址的**唯一真值源**（issue #6665 第 4 条）：
  // 在此之前全仓 `metadataBase` 命中数为 0，而 `www.migaozn.com` 与裸域都能 200 ⇒ 两份内容。
  // 归一动作在 next.config.mjs 的 `redirects()`（www → 裸域，Next 的 `permanent: true` ⇒ **308**）。
  // 故公开面取**裸域**（issue #8968）：canonical / og:image 与 sitemap / robots 同源，都不吃这次跳转。
  // 域名来源 = `src/lib/site-domain.ts`（issue #8941）：写死 www.migaozn.com 会让生产页
  // 的 canonical / og:image 全部落在**测试域**（SEO 把生产页登记成另一个站）。
  metadataBase: new URL(siteOrigin()),
  title: {
    default: '生意管家 — 布艺行业的 AI 经营平台',
    template: '%s — 生意管家',
  },
  alternates: {
    canonical: '/',
  },
  description:
    '杭州词元通达科技有限公司出品的生意管家平台：面向布艺 / 窗帘企业的 AI 经营平台。顾客侧智能客服 7×24 小时接待咨询、算料报价、下单与售后；经营侧生意管家覆盖商品、订单、生产、库存与财务。',
  keywords: [
    '生意管家',
    'AI 智能客服',
    '布艺 SaaS',
    '窗帘',
    '窗帘算料',
    '加工单',
    '计件工资',
    'AI 经营助手',
    '智能客服',
    '生意管家',
  ],
  authors: [{ name: '杭州词元通达科技有限公司' }],
  openGraph: {
    type: 'website',
    locale: 'zh_CN',
    siteName: '生意管家',
    title: '生意管家 — 布艺行业的 AI 经营平台',
    description:
      '布艺行业的 AI 客服与经营平台：智能客服承接顾客服务，生意管家承接生产管理，管理后台、微信客服、商家小程序与员工端 H5 共用数据底座。',
    // 相对路径 ⇒ 由 metadataBase 解析；不再硬编码 www（那是第二个真值源）
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: '生意管家 AI 经营平台',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: '生意管家 — 布艺行业的 AI 经营平台',
    description:
      '布艺行业的 AI 客服与经营平台：智能客服承接顾客服务，生意管家承接生产管理，管理后台、微信客服、商家小程序与员工端 H5 共用数据底座。',
  },
  robots: {
    index: true,
    follow: true,
  },
}

export default function CorporateLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    // `corporate` 是**老浏览器降级的作用域锚点**（issue #9810）：globals.css 里那几段
    // `@supports not (…)` 兜底全部挂在 `.corporate` 下 —— 改名/删掉 ⇒ 兜底整段静默失效，
    // 而现代浏览器上页面看起来完全正常（判据：corporate-legacy-css-fallback.test.ts）。
    <div className="corporate flex min-h-screen flex-col bg-neutral-50">
      <CorporateNav />
      <main className="flex-1">{children}</main>
      <CorporateFooter />
    </div>
  )
}
