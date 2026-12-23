import Link from 'next/link'
import Logo from '@/components/ui/Logo'
// 内测期隐藏自助入驻入口（issue #9066）：开关单一来源见 @/config/onboarding
import { SELF_SERVICE_ONBOARDING_OPEN } from '@/config/onboarding'

const quickLinks = [
  { name: '首页', href: '/' },
  { name: '产品能力', href: '/services' },
  // 终端下载页（issue #8195）
  { name: '下载中心', href: '/download' },
  { name: '关于我们', href: '/about' },
  { name: '联系方式', href: '/contact' },
  { name: '商家入驻', href: '/register' },
]

/** 能力域入口（都落在「产品服务」页的能力清单上） */
const capabilityLinks = [
  '顾客服务',
  '订单与商品',
  '生产与质量',
  '仓储与物料',
  '财务与计件',
]

export default function CorporateFooter() {
  return (
    <footer className="bg-neutral-900 text-neutral-300">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 border-b border-neutral-800 py-12 md:grid-cols-2 lg:grid-cols-4">
          {/* 品牌与主体 */}
          <div className="space-y-4">
            <div className="flex items-center gap-2.5">
              <Logo size="small" />
              <span className="text-lg font-semibold tracking-tight text-white">生意管家</span>
            </div>
            <p className="max-w-xs text-sm leading-relaxed text-neutral-400">
              杭州词元通达科技有限公司出品的生意管家平台：面向布艺 / 窗帘企业的 AI 经营平台，
              顾客侧智能客服、经营侧生意管家，共用数据底座。
            </p>
          </div>

          {/* 快速链接 */}
          <div>
            <h3 className="mb-4 text-sm font-semibold tracking-wider text-white">快速链接</h3>
            <ul className="space-y-2.5">
              {quickLinks
                .filter((link) => SELF_SERVICE_ONBOARDING_OPEN || link.href !== '/register')
                .map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className="text-sm text-neutral-400 transition-colors hover:text-white">
                      {link.name}
                    </Link>
                  </li>
                ))}
            </ul>
          </div>

          {/* 产品能力 */}
          <div>
            <h3 className="mb-4 text-sm font-semibold tracking-wider text-white">产品能力</h3>
            <ul className="space-y-2.5">
              {capabilityLinks.map((name) => (
                <li key={name}>
                  <Link href="/services" className="text-sm text-neutral-400 transition-colors hover:text-white">
                    {name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* 开始使用 */}
          <div>
            <h3 className="mb-4 text-sm font-semibold tracking-wider text-white">开始使用</h3>
            <ul className="space-y-2.5 text-sm text-neutral-400">
              <li>
                {SELF_SERVICE_ONBOARDING_OPEN
                  ? '提交入驻申请并完成手机验证'
                  : '联系平台顾问确认开通范围与交付内容'}
              </li>
              <li>确认开通模块、岗位权限与流程衔接</li>
              <li>完成基础配置后，智能客服与生意管家同步上线</li>
            </ul>
            {SELF_SERVICE_ONBOARDING_OPEN && (
              <Link
                href="/register"
                className="mt-5 inline-flex rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-neutral-900 transition-colors hover:bg-neutral-100"
              >
                商家入驻
              </Link>
            )}
          </div>
        </div>

        <div className="space-y-3 py-6 text-center text-xs leading-relaxed text-neutral-500">
          <p>
            「遵循 / 对标 GB/T 47746-2026」指米宝智能客服的人机协同机制功能设计参考该推荐性国家标准；该标准为推荐性标准、无认证或备案机制，本页面不构成任何认证、检测或备案结论。
          </p>
          <p>本页面展示的功能以实际开通版本为准；报价与交付内容由双方另行确认。</p>
          <p>
            © 2026 杭州词元通达科技有限公司 · 生意管家 版权所有
          </p>
          {/* 备案号（合规展示）：工信部要求首页底部展示 ICP 备案号并链接到 beian.miit.gov.cn；
              公安联网备案号同区域展示，并链接到 beian.mps.gov.cn 的公众查询（issue #9740）。
              2026-12-12 起公安备案号前加官方「公网安备」标识（issue #9802）。 */}
          <p>
            <a
              href="https://beian.miit.gov.cn/"
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-neutral-400"
            >
              浙ICP备2026096585号-2
            </a>
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            <a
              href="https://beian.mps.gov.cn/#/query/webSearch?code=33019202003422"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 align-middle transition-colors hover:text-neutral-400"
            >
              {/* 官方「公网安备」标识：原件 https://beian.mps.gov.cn/img/ghs.png（20×20），
                  本地化到 public/beian/ghs.png —— 不热链（免 CSP 放行与外站失效牵连）。图标无信息量 ⇒ 装饰性 alt。 */}
              <img src="/beian/ghs.png" alt="" width={20} height={20} className="h-5 w-5" />
              浙公网安备33019202003422号
            </a>
          </p>
        </div>
      </div>
    </footer>
  )
}
