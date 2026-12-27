import { defineConfig, type UserConfigExport } from '@tarojs/cli'
import fs from 'fs'
import path from 'path'

// 应用版本单一源（issue #10605 M21）：package.json 的 version，构建期注入
// `process.env.TARO_APP_VERSION`；入口「关于我们」只读这一份，不再写死 v1.0.0。
const appVersion = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'))
    return String(pkg.version || '')
  } catch {
    return ''
  }
})()

export default defineConfig(async (merge) => {
  const baseConfig: UserConfigExport = {
    projectName: 'bmini-app',
    date: '2025-01-01',
    designWidth: 750,
    deviceRatio: {
      640: 2.34 / 2,
      750: 1,
      828: 1.81 / 2,
      375: 2 / 1,
    },
    sourceRoot: 'src',
    outputRoot: 'dist',
    plugins: [],
    // 显式定义 TARO_APP_* 环境变量替换（webpack DefinePlugin），不依赖 .env 文件：
    // Taro 的 dotenv 机制只注入 .env/.env.local 中的变量，CI 无 .env 文件时产物会残留
    // process.env 引用导致浏览器端 `process is not defined` 白屏（issue #2693）。
    defineConstants: {
      // 应用版本（issue #10605 M21）：唯一源 = 本包 package.json 的 version
      'process.env.TARO_APP_VERSION': JSON.stringify(appVersion),
      'process.env.TARO_APP_API_URL': JSON.stringify(process.env.TARO_APP_API_URL || ''),
      'process.env.TARO_APP_AI_API_URL': JSON.stringify(process.env.TARO_APP_AI_API_URL || ''),
      // 入库标签二维码的 origin（issue #8942）：码要指**当前部署的落地面**，不能再写死。
      // 缺省空串 ⇒ `frontend/bmini-app/src/utils/inbound/truth.ts` 里的
      // `|| 'https://app.migaozn.com'` 生效 ⇒ 不传 env 的构建与既有产物**逐字不变**。
      // 判据：frontend/bmini-app/tests/inbound-label-origin-env.test.ts
      'process.env.TARO_APP_PUBLIC_APP_ORIGIN': JSON.stringify(process.env.TARO_APP_PUBLIC_APP_ORIGIN || ''),
    },
    copy: {
      patterns: [],
      options: {},
    },
    framework: 'react',
    compiler: 'webpack5',
    cache: {
      enable: false,
    },
    mini: {
      postcss: {
        pxtransform: {
          enable: true,
          config: {},
        },
        cssModules: {
          enable: false,
          config: {
            namingPattern: 'module',
            generateScopedName: '[name]__[local]___[hash:base64:5]',
          },
        },
      },
    },
    h5: {
      // 资源前缀（issue #5668）：B 端 h5 的落地面 = `app.migaozn.com` 静态根下的 **`/b/`**，
      // 而那个静态根**同时承载过 C 端 H5**（同一台 nginx、同一个 `location /`）。
      // 🔴 默认 `'/'` 时产物引用 `/js/app.js` —— 与 **C 端同名同路径**（实测两者产物都打成
      //    `js/app.js` + `css/app.css`）⇒ 浏览器会把 **C 端的包**加载进 bmini 页面：
      //    页面"打得开"，跑的却是另一个应用（静默串端，比 404 难发现得多）。
      // ⇒ 发布腿显式注入 `TARO_APP_H5_PUBLIC_PATH=/b/`（CI）；本地 dev / 视觉回归保持 `'/'`
      //    逐字不变（同一份 config，不为发布引入第二条构建腿）。
      publicPath: process.env.TARO_APP_H5_PUBLIC_PATH || '/',
      staticDirectory: 'static',
      postcss: {
        autoprefixer: {
          enable: true,
          config: {},
        },
        cssModules: {
          enable: false,
          config: {
            namingPattern: 'module',
            generateScopedName: '[name]__[local]___[hash:base64:5]',
          },
        },
      },
    },
    alias: {
      '@': path.resolve(__dirname, '..', 'src'),
      // 工人端共享业务层（issue #10298 试点）：小程序端与 report-h5 消费同一份 `.mjs`
      '@shared': path.resolve(__dirname, '..', 'shared'),
    },
  }
  return baseConfig
})
