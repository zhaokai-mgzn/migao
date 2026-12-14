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

// 版本说明的**用户向**口径（issue #8868）。
//
// 清单里的 `notes` 是终端仓的开发改动日志（`__CFG__` / `printerMode` / `issue #53/#55` 这一族内部标识），
// 直接上屏就是把研发过程摆给商家看（`migao-dev-flow` §31 P3「不摆内部标识」）。
// ⇒ 卡片常驻面只写**商家真正需要知道的那一句**：怎么更新、更新后配置丢不丢。
const RELEASE_NOTE = '正式发布版。终端内「检查更新」可获取新版本，更新后企业号与工号保持不变。'

function ReleaseCard({
  title,
  subtitle,
  release,
  linkLabel,
  versionText,
}: {
  title: string
  subtitle: string
  release: TerminalRelease | null
  linkLabel: string
  versionText: (release: TerminalRelease) => string
}) {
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

          <p className="mt-5 text-sm leading-relaxed text-neutral-600">{RELEASE_NOTE}</p>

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
        </>
      )}
    </div>
  )
}

export default function TerminalDownloadPanel({
  windows,
  android,
}: {
  /** 服务端读到的发布清单；`null` = 没发布 / 读不到 / 格式坏（三种同口径） */
  windows: TerminalRelease | null
  android: TerminalRelease | null
}) {
  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
      <ReleaseCard
        title="Windows 一体机"
        subtitle="Windows 10 / 11 一体机（裁高终端）。下载后双击安装，无需管理员权限。"
        release={windows}
        linkLabel="下载 Windows 安装包"
        versionText={(release) => release.version}
      />
      <ReleaseCard
        title="Android 手持机"
        subtitle="车间工人手持终端。下载后用系统安装器安装，不上架应用市场。"
        release={android}
        linkLabel="下载 Android 安装包"
        versionText={(release) =>
          release.versionCode ? `${release.version}（versionCode ${release.versionCode}）` : release.version
        }
      />
    </div>
  )
}
