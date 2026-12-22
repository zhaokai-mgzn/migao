// case_ids: UI-144
//
// 官网下载页（`/download`）—— 生意管家终端正式发布链路的前台（issue #8195）。
//
// ## 2026-12-14 现场（issue #9805）：按钮只在**客户端渲染后**出现 ⇒ 老浏览器永远看不到
//
// | 件 | 读数 |
// |---|---|
// | 真机 | 商米 Qbao_h2 / Android 11；Chrome **56.0.2924.87**；系统 WebView 83 |
// | 线上初始 HTML | `下载 Android 安装包` **0 次命中**，只有「正在读取发布信息」骨架 |
// | logcat | 8 个 chunk 全 `Uncaught SyntaxError`（`?.` / `static{}` / 展开）+ `globalThis is not defined` |
// | 产物目标 | Next 16 默认 `chrome 111`（`next.config.mjs` 未降级） |
//
// ⇒ JS 整包不执行 ⇒ 水合不发生 ⇒ `useEffect` 里的 fetch 永不发起 ⇒ **按钮永不出现**。
// 而这类设备（手持标签机）恰恰是**最需要装终端**的那一类。
// 修法：面板改成**服务端组件**，清单在服务端读，按钮进初始 HTML。
//
// ## 本文件锁什么
//
// 1. **无 JS 也看得见按钮**：`renderToStaticMarkup`（不跑 effect）里必须有两个 `href`
//    —— 这条是 issue #9805 的实例判据，改回客户端组件立刻变红。
// 2. **清单缺失 / 格式坏 / 网络失败 ⇒ 明确「暂未发布」**，**不编造版本号**（原有口径不变）。
// 3. **安全**：清单里的 `javascript:` / `data:` 伪协议一律不渲染成链接（清单是外部输入）。
// 4. **结构**：Next 侧 `/terminal/*` 同源转发、`proxy.ts` 白名单、nav / footer 入口。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'fs'
import { join } from 'path'

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

import DownloadPage, { metadata } from '@/app/(corporate)/download/page'

const WINDOWS_MANIFEST = {
  version: '1.0.1.0',
  download_url: 'https://app.migaozn.com/terminal/GuanxingtaiSetup.exe',
  sha256: 'a'.repeat(64),
  size: 328704,
  notes: '首个发布版：车间一体机裁高终端',
  published_at: '2026-10-31',
}

const ANDROID_MANIFEST = {
  versionCode: 7,
  versionName: '1.0.1',
  download_url: 'https://app.migaozn.com/terminal/GuanxingtaiTerminal-1.0.1.apk',
  sha256: 'b'.repeat(64),
  size: 1234567,
  notes: '工人手持终端：登录 + 拍照入库 / 补打 / 发货 + 内置标签打印 + 扫码报工',
  published_at: '2026-10-31',
}

const COMPAT_MANIFEST = {
  versionCode: 10000,
  versionName: '1.0.0',
  download_url: 'https://app.migaozn.com/terminal/compat/CytdaTerminalCompat.apk',
  sha256: 'c'.repeat(64),
  size: 2063896,
  notes: '兼容版：原生裁高，老 Android 设备专用',
  published_at: '2026-12-22',
}

type Responder = (url: string) => Response | Promise<Response>

function jsonResponse(url: string, body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    url,
    json: async () => body,
  } as unknown as Response
}

function stubFetch(responder: Responder) {
  const fetchMock = vi.fn(async (input: any) => responder(String(input)))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function bothManifests() {
  return stubFetch((url) => {
    if (url.includes('/terminal/compat/')) return jsonResponse(url, COMPAT_MANIFEST)
    if (url.includes('android')) return jsonResponse(url, ANDROID_MANIFEST)
    return jsonResponse(url, WINDOWS_MANIFEST)
  })
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('官网下载页：清单正常时逐项展示（issue #8195）', () => {
  it('Windows：版本 / SHA-256 / 大小 / 发布时间 / 下载按钮', async () => {
    bothManifests()
    render(await DownloadPage())

    expect(screen.getByText('1.0.1.0')).toBeInTheDocument()
    expect(screen.getByText('a'.repeat(64))).toBeInTheDocument()
    expect(screen.getByText(/321\.0 KB/)).toBeInTheDocument()
    expect(screen.getAllByText('2026-10-31').length).toBeGreaterThan(0)
    // 版本说明走**用户向**固定口径（issue #8868：清单 notes 是终端仓开发日志，不上屏）
    expect(screen.getAllByText(/正式发布版/).length).toBe(2)
    expect(screen.getAllByText('查看 SHA-256 校验值').length).toBe(3)

    const link = screen.getByRole('link', { name: /下载 Windows 安装包/ })
    expect(link).toHaveAttribute('href', WINDOWS_MANIFEST.download_url)
  })

  it('Android：versionName/versionCode 与 APK 下载按钮', async () => {
    bothManifests()
    render(await DownloadPage())

    expect(screen.getByText(/1\.0\.1（versionCode 7）/)).toBeInTheDocument()
    expect(screen.getByText('b'.repeat(64))).toBeInTheDocument()
    const link = screen.getByRole('link', { name: /下载 Android 安装包/ })
    expect(link).toHaveAttribute('href', ANDROID_MANIFEST.download_url)
  })

  it('三份清单各自取各自地址（Windows / Android 标准版 / Android 兼容版）', async () => {
    const fetchMock = bothManifests()
    render(await DownloadPage())
    expect(screen.getByText('1.0.1.0')).toBeInTheDocument()

    const urls = fetchMock.mock.calls.map((call) => String(call[0]))
    // 服务端 fetch 必须给**绝对地址**（Node 侧相对 URL 直接抛错），且落在同一条转发目标上
    expect(urls.some((u) => u.endsWith('/terminal/latest.json'))).toBe(true)
    expect(urls.some((u) => u.endsWith('/terminal/android/latest.json'))).toBe(true)
    expect(urls.some((u) => u.endsWith('/terminal/compat/android/latest.json'))).toBe(true)
    expect(urls.every((u) => u.startsWith('https://'))).toBe(true)
  })

  it('Android 兼容版：独立版本号 / 独立安装包 / 独立下载按钮', async () => {
    bothManifests()
    render(await DownloadPage())

    expect(screen.getByText(/1\.0\.0（versionCode 10000）/)).toBeInTheDocument()
    expect(screen.getByText('c'.repeat(64))).toBeInTheDocument()
    const link = screen.getByRole('link', { name: /下载 Android 兼容版/ })
    expect(link).toHaveAttribute('href', COMPAT_MANIFEST.download_url)
  })

  it('明确区分两条 Android 发行线：标准版 H5 页面 / 兼容版原生裁高（按页面内核选版）', async () => {
    bothManifests()
    render(await DownloadPage())

    expect(screen.getAllByText(/H5 页面/).length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText(/原生裁高/).length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText(/Chrome 75 及以上/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/低于 Chrome 75/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('我该下哪个？')).toBeInTheDocument()
  })

  it('先按**本站**读清单（否则生产清单里的下载地址会被写成测试域，同族 #8941）', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_DOMAIN', 'cytda.com')
    const fetchMock = bothManifests()
    render(await DownloadPage())

    const first = String(fetchMock.mock.calls[0][0])
    expect(first).toBe('https://cytda.com/terminal/latest.json')
  })

  it('本站读不到时退回 rewrite 目标（宁可跨域，也不要「发布了却显示暂未发布」）', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_DOMAIN', 'cytda.com')
    const fetchMock = stubFetch((url) =>
      url.startsWith('https://cytda.com/')
        ? Promise.reject(new TypeError('Failed to fetch')) as unknown as Response
        : url.includes('/terminal/compat/')
          ? jsonResponse(url, COMPAT_MANIFEST)
          : url.includes('android')
            ? jsonResponse(url, ANDROID_MANIFEST)
            : jsonResponse(url, WINDOWS_MANIFEST),
    )
    render(await DownloadPage())

    const urls = fetchMock.mock.calls.map((call) => String(call[0]))
    expect(urls).toContain('https://app.cytda.com/terminal/latest.json')
    expect(screen.getByRole('link', { name: /下载 Android 安装包/ })).toBeInTheDocument()
  })
})

// ── issue #9805：这条是**实例判据** ──────────────────────────────────────────────
//
// 判红形态：把面板改回 `'use client'`（或把 fetch 挪回 `useEffect`）⇒ 静态标记里只剩
// 「正在读取发布信息…」，「下载 Android 安装包」与两个 `href` 全部消失 ⇒ 本 describe 立刻红。
// 与真机上 Chrome 56 看到的形态**逐字相同**（现场截图：卡片停在骨架态、按钮不存在）。
describe('🔴 无 JS 也看得见下载按钮（服务端直出，issue #9805）', () => {
  it('服务端静态标记（不跑 effect）里含三个下载按钮及 href', async () => {
    bothManifests()
    // renderToStaticMarkup 不执行 effect ⇒ 只有真正进初始 HTML 的东西才会出现
    const html = renderToStaticMarkup(await DownloadPage())

    expect(
      html,
      '下载按钮没进初始 HTML：老浏览器（Chrome 56 解析不了 Next 16 产物）与无 JS 环境会永远看不到按钮',
    ).toContain('下载 Windows 安装包')
    expect(html).toContain('下载 Android 安装包')
    expect(html).toContain('下载 Android 兼容版')
    expect(html).toContain(WINDOWS_MANIFEST.download_url)
    expect(html).toContain(ANDROID_MANIFEST.download_url)
    expect(html).toContain(COMPAT_MANIFEST.download_url)

    // 且不许再留「读完清单才有内容」的骨架：服务端已把结论定死
    expect(html).not.toContain('正在读取发布信息')
  })

  it('清单读不到时，静态标记里同样没有「正在读取」骨架（直接是「暂未发布」）', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const html = renderToStaticMarkup(await DownloadPage())

    expect(html).toContain('暂未发布')
    expect(html).not.toContain('正在读取发布信息')
    expect(html).not.toContain('下载 Android 安装包')
  })
})

// ── 对外面口径：不摆内部标识、不带品牌名（issue #8868）────────────────────────────
//
// 病（2026-11-09 用户逐字，两张截图）：
//   ① Android 卡副标题写着「车间工人手持终端（**商米**）」⇒「不要有品牌信息」——官网给上游硬件厂商做广告；
//   ② 卡片红框里把终端仓清单的 `notes` 原文摆上屏：`__CFG__` / `printerMode` / `issue #53/#55`
//     ⇒「红框信息要优化」。那是**开发改动日志**，不是商家要读的版本说明（§31 P3「不摆内部标识」）。
describe('对外面口径：不摆内部标识、不带品牌名（issue #8868）', () => {
  const ENGINEERING_NOTES =
    '1) __CFG__ 挂到 window 上 + 上报 printerMode：工人端打印能力可判（issue #53/#55)'

  it('🔴 清单 notes（终端仓开发改动日志）一个字都不上屏', async () => {
    stubFetch((url) =>
      url.includes('/terminal/compat/')
        ? jsonResponse(url, COMPAT_MANIFEST)
        : url.includes('android')
          ? jsonResponse(url, { ...ANDROID_MANIFEST, notes: ENGINEERING_NOTES })
          : jsonResponse(url, { ...WINDOWS_MANIFEST, notes: ENGINEERING_NOTES }),
    )
    render(await DownloadPage())
    expect(screen.getByText('1.0.1.0')).toBeInTheDocument()

    for (const token of ['__CFG__', 'printerMode', 'issue #53', '挂到 window 上']) {
      expect(
        screen.queryByText(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))),
        `清单 notes 的内部标识「${token}」被摆上了官网`,
      ).toBeNull()
    }
  })

  it('🔴 品牌名不上屏：Android 副标题与页头 chips 都不含厂商名', async () => {
    bothManifests()
    render(await DownloadPage())

    expect(screen.queryByText(/商米/)).toBeNull()
    // 去的是**品牌**，不是端名：标准版与兼容版两套 Android 名称都还在（页头 chip + 卡片标题）
    expect(screen.getAllByText('Android 标准版').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('Android 兼容版（老设备专用）')).toBeInTheDocument()
    expect(screen.getByText('Android 兼容版（老设备）')).toBeInTheDocument()
  })
})

describe('清单缺失 / 坏 / 网络失败 ⇒ 明确「暂未发布」，不编造版本号', () => {
  it('三份清单都 404 ⇒ 三处「暂未发布」，且没有任何下载按钮与版本号', async () => {
    stubFetch((url) => jsonResponse(url, { detail: 'Not Found' }, false, 404))
    render(await DownloadPage())

    expect(screen.getAllByText(/暂未发布/).length).toBe(3)
    expect(screen.queryByRole('link', { name: /下载 Windows 安装包/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /下载 Android 安装包/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /下载 Android 兼容版/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/\d+\.\d+\.\d+/)).not.toBeInTheDocument()
  })

  it('清单返回坏 JSON ⇒ 「暂未发布」（解析失败不许把页面打崩）', async () => {
    stubFetch((url) => {
      const res = jsonResponse(url, {})
      ;(res as any).json = async () => {
        throw new SyntaxError('Unexpected token < in JSON')
      }
      return res
    })
    render(await DownloadPage())
    expect(screen.getAllByText(/暂未发布/).length).toBe(3)
  })

  it('清单字段缺失 / 类型不对 ⇒ 「暂未发布」（不渲染半份数据）', async () => {
    stubFetch((url) =>
      url.includes('/terminal/compat/')
        ? jsonResponse(url, COMPAT_MANIFEST)
        : url.includes('android')
          ? jsonResponse(url, { ...ANDROID_MANIFEST, versionCode: 'seven' })
          : jsonResponse(url, { ...WINDOWS_MANIFEST, sha256: 'not-a-hash' }),
    )
    render(await DownloadPage())
    expect(screen.getAllByText(/暂未发布/).length).toBe(2)
  })

  it('网络失败（fetch reject）⇒ 「暂未发布」而不是抛错', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    render(await DownloadPage())
    expect(screen.getAllByText(/暂未发布/).length).toBe(3)
  })

  it('只有 Android 标准版已发布 ⇒ Windows 与兼容版暂未发布（互不牵连）', async () => {
    stubFetch((url) => {
      if (url.includes('/terminal/compat/')) return jsonResponse(url, {}, false, 404)
      if (url.includes('android')) return jsonResponse(url, ANDROID_MANIFEST)
      return jsonResponse(url, {}, false, 404)
    })
    render(await DownloadPage())

    expect(screen.getByRole('link', { name: /下载 Android 安装包/ })).toBeInTheDocument()
    expect(screen.getAllByText(/暂未发布/).length).toBe(2)
    expect(screen.queryByRole('link', { name: /下载 Windows 安装包/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /下载 Android 兼容版/ })).not.toBeInTheDocument()
  })
})

describe('安全：清单是外部输入，伪协议不许变成链接', () => {
  it('download_url 是 javascript: ⇒ 该端按「暂未发布」处理，不渲染 href', async () => {
    stubFetch((url) =>
      url.includes('/terminal/compat/')
        ? jsonResponse(url, COMPAT_MANIFEST)
        : url.includes('android')
          ? jsonResponse(url, { ...ANDROID_MANIFEST, download_url: 'javascript:alert(1)' })
          : jsonResponse(url, WINDOWS_MANIFEST),
    )
    render(await DownloadPage())

    expect(screen.getByRole('link', { name: /下载 Windows 安装包/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /下载 Android 安装包/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /下载 Android 兼容版/ })).toBeInTheDocument()
    expect(screen.getAllByText(/暂未发布/).length).toBe(1)
  })
})

describe('首屏（服务端渲染）：标题与安装说明在初始 HTML 里', () => {
  it('渲染出 h1 与三段安装说明，且不含「加载中...」骨架', async () => {
    bothManifests()
    const html = renderToStaticMarkup(await DownloadPage())

    expect(html).toContain('下载生意管家终端')
    expect(html).not.toContain('加载中...')
    expect(html).toContain('未知来源')
    expect(html).toContain('SmartScreen')
    expect(html).toContain('检查更新')
    // 现场坑（issue #9805）：Chrome 56 没有存储权限时点下载会静默无反应
    expect(html).toContain('存储')
    expect(metadata.title).toBeTruthy()
    expect(String(metadata.description)).toMatch(/终端|下载/)
  })
})

describe('结构：同源转发与入口（否则这页在线上打不到）', () => {
  const pkg = process.cwd()

  it('next.config.mjs 把 /terminal/* 同源转发到 app.migaozn.com（浏览器直连会被 CORS 挡）', () => {
    const src = readFileSync(join(pkg, 'next.config.mjs'), 'utf-8')
    expect(src).toMatch(/source:\s*'\/terminal\/:path\*'/)
    expect(src).toMatch(/app\.migaozn\.com/)
  })

  it('服务端读清单的 origin 从站点域派生（不写死域名，否则 site-domain 的类级元守卫判红）', () => {
    const lib = readFileSync(join(pkg, 'src', 'lib', 'terminal-manifest.ts'), 'utf-8')
    const nextConfig = readFileSync(join(pkg, 'next.config.mjs'), 'utf-8')
    expect(lib).toMatch(/app\.\$\{siteDomain\(\)\}/)
    expect(lib).toContain("from './site-domain'")
    expect(nextConfig).toMatch(/app\.migaozn\.com/)
  })

  it('proxy.ts 的官网白名单含 /download（否则裸域访问会被改写 404）', () => {
    const src = readFileSync(join(pkg, 'src', 'proxy.ts'), 'utf-8')
    expect(src).toMatch(/'\/download'/)
  })

  it('nav 与 footer 都有下载入口', () => {
    const nav = readFileSync(join(pkg, 'src', 'components', 'corporate', 'CorporateNav.tsx'), 'utf-8')
    const footer = readFileSync(join(pkg, 'src', 'components', 'corporate', 'CorporateFooter.tsx'), 'utf-8')
    for (const [name, src] of [
      ['CorporateNav', nav],
      ['CorporateFooter', footer],
    ] as const) {
      expect(src, `${name} 缺 /download 入口`).toMatch(/href=\{[^}]*'\/download'|href="\/download"|'\/download'/)
    }
  })
})

// ── 扫码下载（issue #10015）──────────────────────────────────────────────────────
//
// 需求（用户逐字）：「这个移动端的下载需要支持扫描二维码下载」。
// 场景 = 在电脑上打开下载页 → 手持机扫页面上的码 → **直接在手持机开始下载 APK**，不用手输网址
// （手持机上打官网地址极难；过去只能「电脑下载 + 数据线拷进去」）。
//
// 四条判据（每条都会红）：
//   ① **码值逐字 = 安装包地址**：扫码落点必须是安装包本身（不是页面地址、不是短链）。
//      `qrcode.react` 把 value 写进 `<svg><title>` ⇒ title 就是码值的可断言投影；
//   ② **进初始 HTML**：`renderToStaticMarkup`（不跑 effect）里必须有码 —— 同 #9805 的口径
//      （本页刚因「只在客户端渲染后出现」被真机 Chrome 56 打回过一次）；
//   ③ **相对路径补成绝对地址**：清单允许给站内相对路径，而码是**另一台设备**扫的，相对地址在那里无意义；
//   ④ **不画假码**：清单没发布 / 读不到 ⇒ 没有码（同「不编造版本号」）。
describe('扫码下载 Android 安装包（issue #10015）', () => {
  it('🔴 码值逐字 = 安装包地址（与「下载 Android 安装包」同一个 href）', async () => {
    bothManifests()
    render(await DownloadPage())

    const qr = screen.getByTestId('android-download-qr')
    expect(qr.tagName.toLowerCase()).toBe('svg')
    // 码值 = 清单里的 download_url（不是本页地址：扫码要直接拿到安装包）
    // 投影 = `<svg><title>`（qrcode.react 把 value 写进 title；RTL 的 getByTitle 返回的是 title 元素本身）
    expect(qr.querySelector('title')?.textContent).toBe(ANDROID_MANIFEST.download_url)
    expect(screen.getByRole('link', { name: /下载 Android 安装包/ })).toHaveAttribute(
      'href',
      ANDROID_MANIFEST.download_url,
    )
    // 尺寸下限：太小的码手持机扫不出来（卡片里是给**另一台设备**扫的，不是图标）
    expect(Number(qr.getAttribute('width'))).toBeGreaterThanOrEqual(120)

    // Windows 一体机不画码；两个 Android 版本各画一个（标准版 + 兼容版），共 2 个
    expect(screen.queryAllByTestId(/download-qr/)).toHaveLength(2)
  })

  it('兼容版二维码：码值逐字 = 兼容版安装包地址（与兼容版按钮同一个 href）', async () => {
    bothManifests()
    render(await DownloadPage())

    const qr = screen.getByTestId('android-compat-download-qr')
    expect(qr.tagName.toLowerCase()).toBe('svg')
    expect(qr.querySelector('title')?.textContent).toBe(COMPAT_MANIFEST.download_url)
    expect(screen.getByRole('link', { name: /下载 Android 兼容版/ })).toHaveAttribute(
      'href',
      COMPAT_MANIFEST.download_url,
    )
    expect(Number(qr.getAttribute('width'))).toBeGreaterThanOrEqual(120)
  })

  it('🔴 二维码进初始 HTML（服务端直出，不依赖水合 —— 同 #9805 口径）', async () => {
    bothManifests()
    const html = renderToStaticMarkup(await DownloadPage())

    expect(
      html,
      '二维码没进初始 HTML：老浏览器 / 无 JS 环境上页面只剩空白，而「谁来看这一页」不受控',
    ).toContain('android-download-qr')
    expect(html).toContain('android-compat-download-qr')
    expect(html).toContain(`<title>${ANDROID_MANIFEST.download_url}</title>`)
    expect(html).toContain(`<title>${COMPAT_MANIFEST.download_url}</title>`)
  })

  it('清单给站内相对路径 ⇒ 码值补成本站绝对地址（手持机上相对地址没有意义）', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_DOMAIN', 'cytda.com')
    stubFetch((url) =>
      url.includes('/terminal/compat/')
        ? jsonResponse(url, COMPAT_MANIFEST)
        : url.includes('android')
          ? jsonResponse(url, { ...ANDROID_MANIFEST, download_url: '/terminal/android/GuanxingtaiTerminal-1.0.1.apk' })
          : jsonResponse(url, WINDOWS_MANIFEST),
    )
    render(await DownloadPage())

    expect(screen.getByTitle('https://cytda.com/terminal/android/GuanxingtaiTerminal-1.0.1.apk')).toBeInTheDocument()
  })

  it('没发布 / 读不到清单 ⇒ 不画假码（Windows 侧同样不画）', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    render(await DownloadPage())

    expect(screen.getAllByText(/暂未发布/).length).toBe(3)
    expect(screen.queryAllByTestId(/download-qr/)).toHaveLength(0)
  })

  // 类级守卫（防依赖升级把它变成客户端组件）：带 'use client' ⇒ 码要等水合才出现，
  // 而这一页的教训就是「等水合的那部分在老浏览器上永远不出现」（#9805）。
  it("守卫：qrcode.react 的入口不带 'use client'（否则二维码退回客户端渲染）", () => {
    const pkgRoot = join(process.cwd(), 'node_modules/qrcode.react')
    const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf-8'))
    const entries = [pkg.main, pkg.module, pkg.exports?.['.']?.import?.default].filter(Boolean) as string[]
    expect(entries.length, 'qrcode.react 的入口一个都没取到 —— 判据坐标失效').toBeGreaterThan(0)
    for (const rel of entries) {
      const src = readFileSync(join(pkgRoot, rel), 'utf-8')
      expect(src.slice(0, 400), `${rel} 声明了 'use client' ⇒ 二维码要等水合`).not.toMatch(
        /^\s*['"]use client['"]\s*;?\s*$/m,
      )
    }
  })
})
