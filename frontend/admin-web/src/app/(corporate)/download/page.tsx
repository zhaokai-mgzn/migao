import type { Metadata } from 'next'
import { PageHero } from '@/components/corporate/CorporateSection'
import { loadTerminalCompatRelease, loadTerminalRelease } from '@/lib/terminal-manifest'
import TerminalDownloadPanel from './TerminalDownloadPanel'

// 本页必须是**服务端组件**（不要在这里加 'use client'，issue #6307）：
// 正文（标题、安装说明、校验方法）由 SSR 渲染进初始 HTML，SEO 与无 JS 环境都能读。
// 面板同样是服务端组件（issue #9805）：清单在**服务端**读，下载按钮进初始 HTML ——
// 手持机上的 Chrome 56 解析不了 Next 16 的产物（整包 `SyntaxError`），靠客户端渲染的按钮
// 在那类设备上**永不出现**（真机现场：卡片永远停在「正在读取发布信息…」）。
// 类级判据 = frontend/admin-web/tests/unit/pages/corporate-pages-server-component-guard.test.ts
//
// 安装包真身在 `app.migaozn.com/terminal/`（终端程序的更新检查地址），本页只做展示与引导：
// 版本 / 校验值 / 发布时间一律**来自清单**（读不到就写「暂未发布」，不写死任何版本号）。
// `revalidate`：清单 5 分钟刷新一次 —— 发布新版本后不需要重新部署官网即可看到新版本与按钮。

export const revalidate = 300

export const metadata: Metadata = {
  title: '下载中心 — 生意管家终端（Windows / Android 标准版 / 兼容版）',
  description:
    '生意管家终端安装包下载：Windows 一体机、Android 标准版（手持标签机 / 新一体机）与 Android 兼容版（老设备原生裁高），含版本号、SHA-256 校验值与选版、安装说明。',
}

const INSTALL_NOTES = [
  {
    title: 'Windows：首次运行的系统提示',
    body: 'Windows 10 / 11 首次运行时，系统可能弹出 SmartScreen 提示「Windows 已保护您的电脑」。依次点「更多信息」→「仍要运行」即可继续安装；如需确认安装包未被替换，可对照本页公布的 SHA-256 校验值。',
  },
  {
    title: 'Android：允许安装未知来源应用',
    body: '标准版与兼容版都不在应用市场发布，安装包直接从本页下载。下载后按系统提示为浏览器或文件管理器开启「安装未知来源应用」权限，再用系统安装器完成安装。',
  },
  {
    title: 'Android：点下载没反应？开浏览器存储权限',
    body: '部分手持机预装的浏览器版本较旧，没有存储权限时点下载会没有反应（常见提示「浏览器需要具备存储空间使用权限」）。到「设置 → 应用 → 浏览器 → 权限 → 存储」打开后重试；仍不行时换一台设备下载安装包，或用数据线拷进手持机再安装。',
  },
  {
    title: '检查更新',
    body: '点终端内的「检查更新」，出现更高版本时会提示下载；按提示安装即可，更新不会覆盖已配置的企业号与工号。',
  },
]

const VERIFY_STEPS = [
  { label: 'Windows（资源管理器 / PowerShell）', command: 'certutil -hashfile 安装包路径 SHA256' },
  { label: 'macOS / Linux', command: 'shasum -a 256 安装包路径' },
  { label: 'Linux（coreutils）', command: 'sha256sum 安装包路径' },
]

export default async function DownloadPage() {
  // 三份清单并行读；任一份读不到只影响它自己的卡片（互不牵连）。
  const [windows, android, compat] = await Promise.all([
    loadTerminalRelease('windows'),
    loadTerminalRelease('android'),
    loadTerminalCompatRelease(),
  ])

  return (
    <>
      <PageHero
        kicker="下载中心"
        title="下载生意管家终端"
        lead="车间一体机（Windows）、Android 标准版（H5 页面；手持标签机 / 新一体机）与 Android 兼容版（原生裁高；老设备专用）的正式安装包在此下载。版本号、发布时间与校验值以本页显示为准；尚未发布的终端会明确标注，不以占位版本充数。"
        chips={['Windows 10 / 11 一体机', 'Android 标准版', 'Android 兼容版（老设备）', '官网直发 · 不上架应用市场']}
      />

      <section className="bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <TerminalDownloadPanel windows={windows} android={android} compat={compat} />
        </div>
      </section>

      <section className="bg-neutral-50 py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <span className="corporate-kicker">安装说明</span>
          <h2 className="mt-3 text-2xl font-bold tracking-tight text-neutral-900 sm:text-3xl">
            安装前的四项确认
          </h2>
          <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
            {INSTALL_NOTES.map((item) => (
              <div key={item.title} className="rounded-2xl border border-neutral-200 bg-white p-6">
                <h3 className="text-base font-semibold text-neutral-900">{item.title}</h3>
                <p className="mt-3 text-sm leading-relaxed text-neutral-600">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <span className="corporate-kicker">校验</span>
          <h2 className="mt-3 text-2xl font-bold tracking-tight text-neutral-900 sm:text-3xl">
            用 SHA-256 核对安装包完整性
          </h2>
          <p className="mt-4 max-w-3xl text-sm leading-relaxed text-neutral-600">
            每个安装包都有唯一的 SHA-256 值；页面上公布的值与命令行算出的值一致，即说明文件完整、未被替换。
            终端软件本身也会在启动日志里记录自身的 SHA-256，便于事后核对。
          </p>
          <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
            {VERIFY_STEPS.map((step) => (
              <div key={step.label} className="rounded-2xl border border-neutral-200 bg-neutral-50 p-5">
                <p className="text-sm font-medium text-neutral-900">{step.label}</p>
                <code className="mt-2 block break-all font-mono text-xs text-neutral-600">{step.command}</code>
              </div>
            ))}
          </div>
          <p className="mt-8 text-sm leading-relaxed text-neutral-500">
            算出的值与页面公布的一致，说明安装包完整、未被替换；不一致请勿安装，并把安装包文件名与校验值发给我们复核。
          </p>
        </div>
      </section>
    </>
  )
}
