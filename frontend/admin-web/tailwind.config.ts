import type { Config } from 'tailwindcss'
import containerQueries from '@tailwindcss/container-queries'
import { gold } from './src/lib/brand-palette'
// 字号阶梯的**真值**在 src/lib/design-tokens.ts（issue #6668：规范指过来，不再各写一份）
import { fontSize } from './src/lib/design-tokens'

/**
 * 经营看板「织物质感」设计 token（issue #2534 子任务 A）。
 * primary/accent/neutral 三组各为完整 50-900 阶，替换原有单一默认蓝 primary。
 * 设计依据：上游 ershen/design/20-migao-ui-redesign.md（该仓已删除；出处与取回见 docs/wiki/upstream-ershen-archive.md）。
 */
const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    // #2544: 必须包含 src/lib —— status-chip.ts 等 lib 内的语义色类
    // 若不扫描，bg-emerald-50/text-emerald-700/border-emerald-200 等仅在 lib
    // 出现的类会被 purge，导致「已完成」等 chips 在生产无样式渲染。
    './src/lib/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        primary: {
          50: '#eef2f8',
          // issue #6729：`primary-50` 叠在**白底**上的可见色（`bg-primary-50/40` over white =
          // 248/250/252）。冻结算子（`sticky`）必须**自己**给不透明底色（继承到的行色是半透明的
          // ⇒ 横滚会穿透），而它要「与同行其它格同像素等色」⇒ 需要这个**已合成**的等效色。
          // 值由 `0.4 × (238,242,248) + 0.6 × 255` 得出（真机实测同值）。
          '50-lit': '#f8fafc',
          100: '#d9e2ef',
          200: '#b3c4de',
          300: '#8ba4c7',
          400: '#6a84ac',
          500: '#48618f',
          600: '#3a4e75',
          700: '#2e3d5c',
          800: '#232e46',
          900: '#191f31',
        },
        accent: {
          50: '#faf0ea',
          100: '#f3dccd',
          200: '#e7b99d',
          300: '#d9966f',
          400: '#cc8056',
          500: '#c06a3e',
          600: '#a05531',
          700: '#804426',
          800: '#5f331c',
          900: '#402314',
        },
        neutral: {
          50: '#faf7f2',
          100: '#f2ede5',
          200: '#e6dfd3',
          300: '#d4c9b8',
          400: '#b8aa94',
          500: '#9c8c72',
          600: '#7e6f57',
          700: '#625545',
          800: '#484036',
          900: '#312c26',
        },
        // 织金：官网点缀色的**唯一真值源**（issue #6665 第 6 条 —— 此前三份官网页面 +
        // components/ui/Logo.tsx 各写一份 hex，改一处必然漂移）。
        // 数值本体在 src/lib/brand-palette.ts（SVG 属性也读那一份）；这里只把它接成调色板，
        // 页面用类名（bg-gold-600 / text-gold-500 / from-gold-300），不再写任意值。
        gold,
        // 图表语义色：经营看板折线/面积图专用，与「织物质感」主色系同源
        chart: {
          order: '#48618f',    // 靛蓝 — 订单量
          sales: '#c06a3e',    // 陶土 — 销售额
          session: '#5f8f6f',  // 亚麻绿 — 会话量
          gold: '#b8933d',     // 织金 — 毛利/排行
        },
      },
      // 字号阶梯（真值 = src/lib/design-tokens.ts 的 TYPE_SCALE；docs/design/design-baseline.md 指向它）
      fontSize,
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro SC"',
          '"SF Pro Text"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          '"Helvetica Neue"',
          'Helvetica',
          'Arial',
          'sans-serif',
        ],
      },
      boxShadow: {
        // 软分层阴影（替代生硬边框），色相取自暖中性阴影 rgba(36,31,24,…)
        card: '0 1px 2px rgba(36,31,24,.04), 0 4px 16px rgba(36,31,24,.06)',
        'card-hover': '0 2px 6px rgba(36,31,24,.06), 0 8px 24px rgba(36,31,24,.10)',
        modal: '0 12px 40px rgba(36,31,24,.16)',
        float: '0 8px 30px rgba(36,31,24,.14)',
      },
    },
  },
  // 容器查询（issue #10551）：公共 SkuPicker 在窄栏里要按**自身容器宽度**（@container / @[560px]）
  // 决定两栏还是堆叠 —— 视口断点会让 1280~1800px 下右栏的两栏各只剩 150~250px。
  plugins: [containerQueries],
}

export default config
