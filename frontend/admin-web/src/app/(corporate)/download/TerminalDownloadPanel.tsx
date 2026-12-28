import { QRCodeSVG } from 'qrcode.react'
import { siteOrigin } from '@/lib/site-domain'
import { formatBytes, type TerminalRelease } from '@/lib/terminal-manifest'

// 终端下载页的**数据面**（issue #8195；服务端直出 issue #9805）。
//
// 为什么是**服务端组件**（改前是客户端组件 + `useEffect` 里 fetch，已废弃）：
// 手持机（商米 Qbao_h2 / Android 11）上装的是 Chrome 56，而 Next 16 按 `chrome 111` 编译，
// 线上 8 个 chunk 全 `Uncaught SyntaxError`（`?.` / `static{}` / 展开）⇒ 整包不执行 ⇒ 不水合
// ⇒ `useEffect` 永不运行 ⇒ **下载按钮永不出现**（真机现场：卡片永远停在「正在读取发布信息…」）。
// 而这类设备恰恰是最需要装终端的那一类。⇒ 把清单读取挪到服务端，按钮直接进初始 HTML：
// 无 JS、JS 报错、浏览器再老，只要能渲染 HTML 就看得见并点得动。
// 实例判据 = frontend/admin-web/tests/unit/pages/corporate-download.test.tsx 的
// 「🔴 无 JS 也看得见下载按钮（服务端直出，issue #9805）」。
//
// 读不到 / 格式坏 / 网络失败 ⇒ 显示「暂未发布」，**不编造版本号**。
// 这一条是本页最容易犯的假绿：页面看着正常、下载按钮点下去 404，或者看到一个不存在的版本。
//
// 2026-12-22：Android 拆成两条发行线 —— 标准版（H5 / WebView，Chrome 75+，功能完整）与
// 裁高计算终端（Android 原生裁高）。两张卡片各自读自己的清单，互不牵连；未发布时
// 只显示它自己的「暂未发布」，不影响标准版。

// 版本说明的**用户向**口径（issue #8868）。
//
// 清单里的 `notes` 是终端仓的开发改动日志（`__CFG__` / `printerMode` / `issue #53/#55` 这一族内部标识），
// 直接上屏就是把研发过程摆给商家看（`migao-dev-flow` §31 P3「不摆内部标识」）。
// ⇒ 卡片常驻面只写**商家真正需要知道的那一句**：怎么更新、更新后配置丢不丢。
const RELEASE_NOTE = '正式发布版。终端内「检查更新」可获取新版本，更新后企业号与工号保持不变。'
const COMPAT_RELEASE_NOTE =
  '裁高计算终端独立更新，只替换裁高计算终端自身；可与 Android 标准版共存，企业号、工号与后台数据不变。'

/**
 * 扫码用的**绝对**地址（issue #10015）。
 *
 * 二维码是**另一台设备**（手持机）扫的，相对路径在那边没有意义 —— 清单允许给站内相对路径，
 * 所以这里按本站 origin 补全；已是 `https://` 绝对地址的原样返回（与按钮 href 同一个值）。
 */
function absoluteDownloadUrl(url: string): string {
  return url.startsWith('/') ? `${siteOrigin()}${url}` : url
}

function ReleaseCard({
  title,
  subtitle,
  release,
  linkLabel,
  versionText,
  note = RELEASE_NOTE,
  qrTestId = 'android-download-qr',
  qrHint = '用手持机扫这个码，直接在手持机上下载安装包，不用手输网址。',
}: {
  title: string
  subtitle: string
  release: TerminalRelease | null
  linkLabel: string
  versionText: (release: TerminalRelease) => string
  note?: string
  qrTestId?: string
  qrHint?: string
}) {
  // 扫码入口只给 Android（issue #10015）：手持机上打官网地址极难，过去只能「电脑下载 + 数据线拷进去」。
  // 码**画在服务端**（`QRCodeSVG` 只依赖 `useMemo`，RSC 支持）⇒ 与按钮同口径进初始 HTML，
  // 不新增客户端边界（同目录的类级守卫禁止 `'use client'`）。
  const scanUrl = release?.platform === 'android' ? absoluteDownloadUrl(release.downloadUrl) : null

  return (
    <div className="flex h-full flex-col rounded-2xl border border-neutral-200 bg-white p-8 shadow-sm">
      <h2 className="text-xl font-bold tracking-tight text-neutral-900">{title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-neutral-500">{subtitle}</p>

      {!release && (
        <div className="mt-6 space-y-2">
          <p className="text-sm font-semibold text-neutral-800">暂未发布</p>
          <p className="text-sm leading-relaxed text-neutral-500">
            该终端还没有可下载的正式版。正式版发布后，本页会自动显示安装包、版本号与校验值。
          </p>
        </div>
      )}

      {release && (
        <>
          <dl className="mt-6 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-neutral-500">版本</dt>
              <dd className="mt-1 font-medium text-neutral-900">{versionText(release)}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">发布时间</dt>
              <dd className="mt-1 font-medium text-neutral-900">{release.publishedAt}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">安装包大小</dt>
              <dd className="mt-1 font-medium text-neutral-900">{formatBytes(release.size)}</dd>
            </div>
          </dl>

          <p className="mt-5 text-sm leading-relaxed text-neutral-600">{note}</p>

          <details className="mt-5">
            <summary className="cursor-pointer text-sm text-neutral-500 transition-colors hover:text-neutral-700">
              查看 SHA-256 校验值
            </summary>
            <code className="mt-2 block break-all rounded-lg bg-neutral-50 px-3 py-2 font-mono text-xs text-neutral-600">
              {release.sha256}
            </code>
          </details>

          <a
            href={release.downloadUrl}
            className="mt-6 inline-flex w-full items-center justify-center rounded-lg bg-primary-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-primary-700 sm:w-auto"
          >
            {linkLabel}
          </a>

          {scanUrl && (
            <div className="mt-6 flex flex-col gap-4 rounded-xl border border-neutral-200 bg-neutral-50 p-4 sm:flex-row sm:items-center">
              <QRCodeSVG
                value={scanUrl}
                size={128}
                level="M"
                marginSize={4}
                title={scanUrl}
                data-testid={qrTestId}
                className="shrink-0 rounded bg-white"
              />
              <div>
                <p className="text-sm font-semibold text-neutral-900">扫码下载</p>
                <p className="mt-1 text-sm leading-relaxed text-neutral-600">{qrHint}</p>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/**
 * 「我该下哪个」——把两条 Android 发行线的选择依据摆在下载按钮旁边。
 * 用户不用理解 WebView / 原生这些技术词，只需要看到 Chrome 版本在哪、高于/低于 75 选哪个。
 */
function VersionGuide() {
  return (
    <div className="flex h-full flex-col rounded-2xl border border-amber-200 bg-amber-50 p-8">
      <h2 className="text-xl font-bold tracking-tight text-neutral-900">我该下哪个？</h2>
      <p className="mt-2 text-sm leading-relaxed text-neutral-600">
        两个 Android 版本共用同一账号和后台数据，区别只在适用设备与功能范围。
      </p>
      <ol className="mt-6 list-decimal space-y-4 pl-5 text-sm leading-relaxed text-neutral-700">
        <li>
          打开终端 → 菜单 → 关于 → 找到 Chrome 版本那一行。
        </li>
        <li>
          Chrome 75 及以上 → 下载 <strong>Android 标准版</strong>（H5 页面）；低于 Chrome 75 或只需要裁高计算 → 下载{' '}
          <strong>裁高计算终端</strong>（Android 原生）。
        </li>
        <li>Windows 10 / 11 一体机 → 下载 <strong>Windows 安装包</strong>。</li>
      </ol>
      <p className="mt-6 text-sm leading-relaxed text-neutral-600">
        裁高计算终端是独立发行的原生裁高应用，只保留登录、扫码、裁高计算、串口下发、完成报工；不含打印、入库、发货等完整功能。
      </p>
    </div>
  )
}

export default function TerminalDownloadPanel({
  windows,
  android,
  compat,
}: {
  /** 服务端读到的发布清单；`null` = 没发布 / 读不到 / 格式坏（三种同口径） */
  windows: TerminalRelease | null
  android: TerminalRelease | null
  compat: TerminalRelease | null
}) {
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <ReleaseCard
          title="Windows 一体机（标准版）"
          subtitle="Windows 10 / 11 一体机（裁高终端）。下载后双击安装，无需管理员权限。"
          release={windows}
          linkLabel="下载 Windows 安装包"
          versionText={(release) => release.version}
        />
        <ReleaseCard
          title="Android 标准版"
          subtitle="安卓手持标签机、新安卓一体机（H5 页面；系统 WebView Chrome 75 及以上）。功能完整：报工、入库、补打、发货、打印、裁高。"
          release={android}
          linkLabel="下载 Android 安装包"
          versionText={(release) =>
            release.versionCode ? `${release.version}（versionCode ${release.versionCode}）` : release.version
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <ReleaseCard
          title="裁高计算终端（Android 原生）"
          subtitle="Android 裁高计算终端正式版：原生裁高（不使用 H5 页面，不依赖系统 WebView），Android 6 及以上可用；只做登录、扫码、裁高计算、串口下发、完成报工，不包含打印 / 入库 / 发货。"
          release={compat}
          linkLabel="下载裁高计算终端"
          note={COMPAT_RELEASE_NOTE}
          qrTestId="android-compat-download-qr"
          qrHint="用另一台设备扫这个码，可以直接下载裁高计算终端安装包，再传到终端上安装。"
          versionText={(release) =>
            release.versionCode ? `${release.version}（versionCode ${release.versionCode}）` : release.version
          }
        />
        <VersionGuide />
      </div>
    </div>
  )
}
