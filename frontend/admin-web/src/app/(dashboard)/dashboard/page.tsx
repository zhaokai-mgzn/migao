'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { ClipboardList, DollarSign, TrendingUp, Package, Settings, ArrowRight, RefreshCw, ArrowUp, ArrowDown, AlertTriangle, Headphones } from 'lucide-react'
import { dashboardApi } from '@/lib/api'
import { PageHeader } from '@/components/ui'
// issue #5792：可插拔指标卡的**注册表**（能力位判定收敛在 lib 里，组件不散落 if）
import { visiblePluggableCards } from '@/lib/dashboard-cards'
import { useAuthStore } from '@/store/auth'
import { cn, formatFullDateTime } from '@/lib/utils'
import type { DashboardStats, OrderTrendPoint, Order, ProductRanking, OrderStatusDistribution } from '@/types'
import DailyBusinessCard from '@/components/dashboard/DailyBusinessCard'
import OrderFunnelCard from '@/components/dashboard/OrderFunnelCard'
import OrderSessionStageTable from '@/components/dashboard/OrderSessionStageTable'
import TrendChart from '@/components/dashboard/TrendChart'
import RecentOrders from '@/components/dashboard/RecentOrders'
// issue #5792 第二阶段：订单状态分布（端点与组件此前都已写好，但**从未接线** —— 本次接上）
import OrderStatusChart from '@/components/dashboard/OrderStatusChart'
// issue #8852：原 /reports「报表中心」内容整段并入本页「经营分析」区（组件自带区间筛选与五张报表）
import BusinessReportsSection from '@/components/reports/BusinessReportsSection'

// ═══════════════════════════════════════════════════════
// 格式化
// ═══════════════════════════════════════════════════════

/**
 * 工作台读数位的三种形态（issue #6701）。
 *
 * 🔴 **为什么要有这个类型**：改前金额/计数展示位一律 `stats?.todaySales ?? 0`
 * ⇒ 经营数据读面失败时屏上同时出现「数据加载失败」**和**「今日销售额 ¥0」
 * —— 「¥0」会被读成「今天没卖出去」⇒ **错误经营判断**（涉钱 + 商家第一屏）。
 * 三态把「读不到」与「真 0」在**类型上**分开：
 *   · `number`   = **读到了**（含真 0 —— 真 0 仍显示 `0`，别把真实零销售画成 `--`）；
 *   · `'—'`      = **读不到**（与失败面同一措辞口径）；
 *   · `'loading'`= 还没回来。
 * （`metricText(v, fmt)` 的 `v === null` ⇒ 调用方**不渲染**这一位，如可插拔卡未取到时。）
 * 口径与 bmini 侧 `frontend/bmini-app/src/services/dashboardService.ts` 的 `formatYuan` 一致
 * （只有 `null` / `undefined` / 非有限值才落空值占位）。
 */
type MetricState = number | typeof DASHBOARD_EMPTY_VALUE | 'loading'

/** 读不到 / 无有效值时的占位（全页统一；与失败面「加载失败」同一措辞口径：都不说 0） */
const DASHBOARD_EMPTY_VALUE = '—'

function fmtCurrency(n: number): string {
  if (n >= 10000) {
    const w = parseFloat((n / 10000).toFixed(2))
    return '¥' + w + '万'
  }
  return '¥' + n.toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

function fmtNum(n: number): string {
  if (n >= 10000) return (n / 10000).toFixed(1) + '万'
  return n.toLocaleString('zh-CN')
}

/**
 * 「数据更新时间」（issue #6701）：只在**真有块取到**时刷新；全挂 ⇒ 明说「没取到」，
 * 不把本次**尝试**的时刻印成新鲜度（那是假信号）。
 */
function updateTimeOf(succeeded: boolean): string {
  return succeeded ? formatFullDateTime(new Date().toISOString()) : '—（本次未能取到数据）'
}

/**
 * 读数位格式化（issue #6701）：`null` ⇒ **不渲染**（调用方负责显示占位）；
 * `'loading'` ⇒ 省略号；`'—'`（读不到）⇒ 原样；`number` ⇒ 真读数（**真 0 就是 `0`**）。
 */
function metricText(v: MetricState | null | undefined, fmt: (n: number) => string): string | null {
  if (v == null) return null
  if (v === 'loading') return '…'
  // 非有限值（NaN / Infinity）同「读不到」处置 —— 绝不印成数字
  return v === DASHBOARD_EMPTY_VALUE || !Number.isFinite(v) ? DASHBOARD_EMPTY_VALUE : fmt(v)
}

/**
 * 环比展示口径 = **比值**（`0.4` = +40%）。后端 `*Change` 字段是**百分比**（`25.5` = +25.5%），
 * 一律经 `asRatio()` 换算 —— 两个单位不许在同页各说各话（issue #8012）。
 */
function asRatio(percent: number | null | undefined): number | null {
  return percent == null ? null : percent / 100
}

/**
 * 大基数保护阈值（issue #8012）：`|环比| ≥ 5`（即 **±500%**）⇒ 改倍数展示。
 *
 * 为什么：昨日只卖 2 单时「+2300%」数学正确、可读性为零（商家读不出量级）；
 * 「+23×」一眼就是「二十几倍」。阈值以下仍是百分比（`+40%` 才是大家习惯的说法）。
 */
const BIG_CHANGE_RATIO = 5

/** 涨跌百分比带符号：+25.5% / -12.3% / 0%（入参是**比值**） */
function fmtSigned(r: number): string {
  if (!Number.isFinite(r)) return '—'
  if (r === 0) return '0%'
  const sign = r > 0 ? '+' : '-'
  // 先留一位小数再上屏：`0.4 * 100 = 40.000000000000006` 这类浮点尾巴不许印给商家
  return `${sign}${Math.round(Math.abs(r) * 1000) / 10}%`
}

const BLOCK_LABELS: Record<string, string> = {
  stats: '经营数据与待处理',
  trend: '趋势图',
  orders: '近期订单',
  ranking: '商品销量排行',
  orderStatus: '订单状态分布',
}

/**
 * 环比徽章（issue #5792 口径整改）：`null` = **无上期可比** ⇒ 文案「—」+ 悬停说明。
 *
 * 为什么不是 0%：0% 的语义是「与上期**持平**」，与「上期为 0、根本没有可比基数」是两件事；
 * 折叠成 0% 会被读成「没有变化」⇒ 误导（加了这个悬停说明，才让「—」可解释）。
 */
export function changeBadge(
  prefix: string,
  v: number | null | undefined,
): { text: string; up: boolean; title: string; neutral: boolean } {
  if (v == null) {
    // ⚠️ `neutral` 必须显式带上：否则徽章会落到「非上涨 = 红色 + 向下箭头」那一支，
    //    把「没有可比基数」画成**下跌** —— 又是一种误导。
    return { text: `${prefix} —`, up: false, neutral: true, title: '无上期可比（上期为 0）—— 这不是「与上期持平」' }
  }
  // issue #8012 大基数保护：`|环比| ≥ 500%` 时百分比已失去可读性（+2300% 读不出量级）
  // ⇒ 改倍数（+23× / -8×），并用悬停说明「为什么这里不是百分比」。
  if (Number.isFinite(v) && Math.abs(v) >= BIG_CHANGE_RATIO) {
    const times = Math.round(Math.abs(v) * 10) / 10
    return {
      text: `${prefix} ${v > 0 ? '+' : '-'}${times}×`,
      up: v > 0,
      neutral: false,
      title: '基数较小，百分比不具参考性',
    }
  }
  return { text: `${prefix} ${fmtSigned(v)}`, up: v > 0, neutral: false, title: '' }
}

// ═══════════════════════════════════════════════════════
// 迷你趋势图（SVG）
// ═══════════════════════════════════════════════════════

function MiniSparkline({ data, color, width = 88, height = 30 }: { data: number[]; color: string; width?: number; height?: number }) {
  if (!data.length) return (
    <svg width={width} height={height} className="flex-shrink-0">
      <line x1="0" y1={height / 2} x2={width} y2={height / 2} stroke="#E6DFD3" strokeWidth="1" strokeDasharray="3 3" />
    </svg>
  )
  const max = Math.max(...data, 1)
  const min = Math.min(...data, 0)
  const range = max - min || 1
  const points = data.map((v, i) => `${(i / (data.length - 1)) * width},${height - ((v - min) / range) * (height - 6) - 3}`).join(' ')
  const gradId = `spark-${color.replace('#', '')}`
  return (
    <svg width={width} height={height} className="flex-shrink-0">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${height} ${points} ${width},${height}`} fill={`url(#${gradId})`} />
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function MiniBarChart({ data, color, width = 88, height = 30 }: { data: number[]; color: string; width?: number; height?: number }) {
  if (!data.length) return (
    <svg width={width} height={height} className="flex-shrink-0">
      <line x1="0" y1={height / 2} x2={width} y2={height / 2} stroke="#E6DFD3" strokeWidth="1" strokeDasharray="3 3" />
    </svg>
  )
  const barW = Math.max(2, width / data.length - 2)
  const max = Math.max(...data, 1)
  return (
    <svg width={width} height={height} className="flex-shrink-0">
      {data.map((v, i) => (
        <rect key={i} x={i * (barW + 2)} y={height - (v / max) * (height - 4)} width={barW} height={(v / max) * (height - 4)} fill={color} rx="2" opacity="0.78" />
      ))}
    </svg>
  )
}

function ChartSkeleton({ bars = 7, heights }: { bars?: number; heights?: number[] }) {
  const h = heights || [35, 55, 28, 62, 42, 50, 38]
  return (
    <div className="h-full flex flex-col justify-end relative">
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 400 200" preserveAspectRatio="none">
        <line x1="40" y1="10" x2="40" y2="170" stroke="#F2EDE5" strokeWidth="1" />
        <line x1="40" y1="170" x2="380" y2="170" stroke="#F2EDE5" strokeWidth="1" />
        {[30, 65, 100, 135].map((y, i) => (
          <line key={i} x1="40" y1={y} x2="380" y2={y} stroke="#F2EDE5" strokeWidth="1" strokeDasharray="4 4" />
        ))}
      </svg>
      <div className="relative z-10 flex items-end gap-2 px-[10%] pb-5">
        {h.slice(0, bars).map((pct, i) => (
          <div key={i} className="flex-1 bg-neutral-100 rounded-sm animate-pulse" style={{ height: `${Math.min(pct, 85)}%` }} />
        ))}
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════
// 子组件
// ═══════════════════════════════════════════════════════

const METRIC_STYLES: Record<string, { tile: string; icon: string; spark: string }> = {
  orders:  { tile: 'bg-primary-50',  icon: 'text-primary-600',  spark: '#48618f' },
  sales:   { tile: 'bg-accent-50',   icon: 'text-accent-600',   spark: '#c06a3e' },
  month:   { tile: 'bg-amber-50',    icon: 'text-amber-700',    spark: '#b8933d' },
}

function BizStatCard({ title, value, change, hint, icon, sparkline, chartType, metric = 'orders', valueTestId }: {
  title: string; value: string | null; change?: { text: string; up: boolean; title?: string; neutral?: boolean }; hint?: string; icon: React.ReactNode; sparkline?: number[]; chartType?: 'line' | 'bar'; metric?: keyof typeof METRIC_STYLES; valueTestId?: string
}) {
  const style = METRIC_STYLES[metric] || METRIC_STYLES.orders
  return (
    <div className="group bg-white rounded-xl border border-neutral-200 shadow-card p-5 transition-all hover:-translate-y-0.5 hover:shadow-card-hover animate-fade-in-up">
      <div className="flex items-start justify-between mb-3">
        <div className="flex items-center gap-2.5">
          <span className={cn('p-2 rounded-lg', style.tile)}>{icon}</span>
          <span className="text-sm text-neutral-600">{title}</span>
        </div>
        {change && (
          <span
            title={change.title || undefined}
            className={cn(
              'inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium',
              change.neutral
                ? 'bg-neutral-100 text-neutral-600'
                : change.up
                  ? 'bg-emerald-50 text-emerald-600'
                  : 'bg-red-50 text-red-600'
            )}
          >
            {/* 中性态**不画箭头**：没有可比基数时，任何方向箭头都是编造 */}
            {!change.neutral && (change.up ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
            {change.text}
          </span>
        )}
      </div>
      <div className="flex items-end justify-between">
        <div>
          {/* issue #6701：`value` 为 `null` ⇒ 该卡**不渲染读数**（可插拔卡未取到时用它） */}
          {value !== null && (
            <p data-testid={valueTestId} className="tnum text-[26px] font-bold leading-none text-neutral-900">{value}</p>
          )}
          {hint && <p className="mt-1.5 text-xs text-neutral-600">{hint}</p>}
        </div>
        {sparkline && (chartType === 'bar'
          ? <MiniBarChart data={sparkline} color={style.spark} />
          : <MiniSparkline data={sparkline} color={style.spark} />
        )}
      </div>
    </div>
  )
}

const PENDING_COLORS: Record<string, { tile: string; icon: string }> = {
  blue:   { tile: 'bg-primary-50',  icon: 'text-primary-600' },
  purple: { tile: 'bg-accent-50',   icon: 'text-accent-600' },
  red:    { tile: 'bg-red-50',      icon: 'text-red-600' },
  amber:  { tile: 'bg-amber-50',    icon: 'text-amber-700' },
  green:  { tile: 'bg-emerald-50',  icon: 'text-emerald-600' },
}

/**
 * 待处理任务卡（经营看板「待处理」区）。
 *
 * ## issue #5881：卡片要比同行高出一截 —— 两条**结构性**修法
 *
 * 病根：容器是 `grid`，而 **grid 项是外层 `<Link>`** —— 它默认被 `align-items: stretch`
 * 拉成等高，**但卡片本体不跟着长**（根节点没有 `h-full`）⇒ 卡片高度 = 自身内容高度，
 * 于是标题换了两行的第 3 张自己长出来、其余四张短一截（用户 2026-10-01 截图即此现象）。
 *
 *   · `h-full` —— 把外层 grid 项的等高**传导到卡片本体**。这是**类级**修复：
 *     以后**任何**标题变长，都只会让整排一起变高，不会再出现"某一张突兀"。
 *   · 标题 `truncate` + `title` —— 标题恒为**单行**，不允许靠换行把卡片撑高；
 *     真被截断时 hover 仍读得到全名（信息不丢）。
 *
 * 判据：`frontend/admin-web/tests/unit/pages/dashboard.test.tsx` 的 #5881 用例
 * （形态判据 + 标题 ≤ 6 字的类级上限；像素读数由真浏览器截图复核，见 `migao-dev-flow` §15.7）。
 *
 * ## issue #8026 / issue #10566 F19：两卡是**子集**，并排会被相加
 *
 * 「含加工待发货」是「待发货订单」的**子集**（前者 = 前者 ∧ 含加工项），而两轮冒烟数据里两者
 * 都是 49（那批待发货单全部含加工）⇒ 并排读成 `49 + 49 = 98`，多算 49 单。
 * 修法**只加一处** `note`（数字下的副标题）：标题不动（#5881 的 ≤6 字口径）、
 * 计数口径与下钻链接**一字不动**（`docs/design/dashboard-refactor-stage2.md` §1 的裁定）。
 * #10566 F19：副标题必须**自解释**（「待发货 8 单中 3 单含加工」），不再只写悬空的「其中」。
 */
function PendingCard({ title, count, icon, color, note }: { title: string; count: MetricState; icon: React.ReactNode; color: string; note?: string }) {
  const c = PENDING_COLORS[color] || PENDING_COLORS.blue
  return (
    <div data-testid="pending-card" className="group flex h-full items-center gap-3.5 rounded-xl border border-neutral-200 bg-white p-4 shadow-card transition-all hover:-translate-y-0.5 hover:shadow-card-hover">
      <span className={cn('p-2.5 rounded-lg transition-transform group-hover:scale-105', c.tile)}>{icon}</span>
      <div className="flex-1 min-w-0">
        <p data-testid="pending-card-title" className="truncate text-xs text-neutral-600" title={title}>{title}</p>
        {/* issue #6701：读不到（`'—'`）⇒ 不出数字（**不是 0** —— 「0 条待发货」会被当成真实待办） */}
        {/* issue #8012：加载中是**骨架**而不是 `…` —— 「…」既占位又像出错，首屏五张卡排成一排省略号 */}
        {count === 'loading' ? (
          <span data-testid="pending-skeleton" aria-hidden className="mt-1 block h-7 w-12 animate-pulse rounded bg-neutral-200" />
        ) : (
          <p className="tnum text-2xl font-bold leading-tight text-neutral-900">{metricText(count, fmtNum)}</p>
        )}
        {/* issue #8026：子集关系只说一处（数字下的副标题），不重复标题、不加第五张卡 */}
        {note && <p data-testid="pending-card-note" className="text-[11px] leading-tight text-neutral-600">{note}</p>}
      </div>
      <ArrowRight className="w-4 h-4 text-neutral-300 transition-all group-hover:translate-x-0.5 group-hover:text-primary-500" />
    </div>
  )
}

/**
 * 子集卡副标题（issue #10566 F19）：必须自解释 ——「待发货 8 单中 3 单含加工」。
 * 计数还没加载 / 读不到（`—`）或分母 ≤ 0（或非有限值）⇒ 退回「待发货中含加工」，
 * 不拼出「— 单」这种假读数。
 */
function pendingSubsetNote(processing: MetricState, pending: MetricState): string {
  if (
    typeof processing === 'number' &&
    typeof pending === 'number' &&
    Number.isFinite(processing) &&
    Number.isFinite(pending) &&
    pending > 0
  ) {
    return `待发货 ${fmtNum(pending)} 单中 ${fmtNum(processing)} 单含加工`
  }
  return '待发货中含加工'
}

/** 区块标题：左侧色点 + 标题（与洞察条/卡片同源的主色体系） */
function SectionHeading({ icon, colorClass, children }: { icon: React.ReactNode; colorClass: string; children: React.ReactNode }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-neutral-700">
      <span className={cn('flex h-6 w-6 items-center justify-center rounded-md', colorClass)}>{icon}</span>
      {children}
    </h2>
  )
}

/**
 * 页面级分区（issue #8852）：合并「经营概览」+「报表中心」后，商家按**三件事**读这一页 ——
 * 查看（今天怎么样）/ 分析（钱、货、人、客户的走势与结构）/ 管理（明细下钻）。
 *
 * 🔴 为什么要有它：两页原来的块是一串平铺卡片，合并后若只是首尾相接，同一屏会出现
 * 「今日订单 → 待处理 → 趋势 → 毛利 → 账龄 → 近期订单」这种无层次的流水账 —— 正是用户
 * 说的「数据乱七八糟地揉在一起」。分区标题把**每块数据的用途**先说清楚，位置本身也是判据
 * （`business-reports-page.test.tsx` 按 DOM 顺序断言 查看 → 分析 → 管理）。
 */
function PageSection({ testId, title, hint, actions, children }: {
  testId: string; title: string; hint: string; actions?: React.ReactNode; children: React.ReactNode
}) {
  return (
    <section data-testid={testId} className="mb-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-b border-neutral-100 pb-2">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h2 className="text-base font-semibold text-neutral-800">{title}</h2>
          <span data-testid={`${testId}-hint`} className="text-xs text-neutral-600">{hint}</span>
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

// ═══════════════════════════════════════════════════════
// 主页面
// ═══════════════════════════════════════════════════════

export default function DashboardPage() {
  const [loading, setLoading] = useState(true)
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [trendData, setTrendData] = useState<OrderTrendPoint[]>([])
  const [recentOrders, setRecentOrders] = useState<Order[]>([])
  const [ranking, setRanking] = useState<ProductRanking[]>([])
  const [pendingShipment, setPendingShipment] = useState(0)
  // issue #5792 第二阶段：待付款订单（钱还没到）
  const [pendingPayment, setPendingPayment] = useState(0)
  // issue #5792：超时工单（口径与简报快照、工单列表筛选同源）
  const [overdueTickets, setOverdueTickets] = useState(0)
  const [processingShipment, setProcessingShipment] = useState(0)
  const [lowStockCount, setLowStockCount] = useState(0)
  const [trendDays, setTrendDays] = useState(7)
  // issue #8852：页面级「刷新」要同时重取看板块与报表段（合并成一页后只有一个刷新按钮）
  const [refreshSeq, setRefreshSeq] = useState(0)
  // issue #10566 F10：`null` = 本次还没取到过数据（未加载 / 全挂）；新鲜度在刷新按钮旁**可见**展示
  const [updateTime, setUpdateTime] = useState<string | null>(null)
  // 🔴 issue #5792（客观缺陷 ④）：**失败态与空数据必须可区分**。
  // 改前：4 个接口任一失败只 `console.error` ⇒ UI 退化成「空态」或「0」，
  // 商家无法区分「今天没单」与「接口挂了」—— 加了指标之后这会直接影响决策。
  // 口径：① 失败**不清零**（保留上次成功值，避免把故障画成业务事实）；② 显式告警 + 分块列出；
  //       ③ 重试**只重发失败的那一块**（已成功的块不重复打后端）。
  const [blockErrors, setBlockErrors] = useState<Record<string, string>>({})
  // 服务端下发的能力位（issue #5792）：端侧**不判权限码**，只消费布尔位
  const capabilities = useAuthStore((st) => st.user?.capabilities)
  const pluggableCards = visiblePluggableCards(capabilities)
  // ⚠️ 标记的读/清一律**就地内联**成 `setBlockErrors(...)`，不抽组件内小函数：
  //    `fetchData`（useCallback）声明的更早，抽函数会形成前向引用，ESLint `react-hooks/immutability`
  //    判 **error**（本地 `tsc` 看不见，CI 的 eslint 步会红 —— 已实跑踩过）。
  // 智能每日经营简报：企业开关状态（默认关，关闭时只留一行摘要，红线 3）
  const [briefingEnabled, setBriefingEnabled] = useState(false)
  // issue #8012：开关没回来之前**不**渲染「未开启」那一行 —— 否则已开启的企业会先闪一句错话
  const [briefingConfigLoaded, setBriefingConfigLoaded] = useState(false)
  const [orderStatus, setOrderStatus] = useState<OrderStatusDistribution[]>([])
  /**
   * **有过历史成功值**的块（issue #6715）：`blockErrors` 只说明「这一块**这次**读失败了」，
   * 说明不了「屏上是否还留着上次取到的值」—— 而失败横幅那句承诺（「下方显示的仍是上次成功
   * 取到的值」）**只在真有过历史值时才成立**。冷启动失败（全程没有一次成功）时它是一句**假话**
   * （同屏事实是四卡占位符 ＋ 五处「暂无…」）⇒ 把「有没有历史值」立成**状态**，
   * 横幅文案与各处「暂无…」都从它派生（这就是「承诺要有判据守着」）。
   */
  const [historicalStats, setHistoricalStats] = useState<Record<string, true>>({})

  const fetchData = useCallback(async () => {
    setLoading(true)
    // 本次**真取到**的块（issue #6701）：时间戳只在非空时刷新，全挂 ⇒ 不伪造新鲜度
    const succeeded: string[] = []
    try {
      // #2886: 4 个接口一次并发（原 3 波串行 → 1 波，整页接口等待从 ~640ms 降到单波 max）
      //   pendingShipOrders / processingPendingOrders / lowStockItems 均由 stats 聚合返回，
      //   不再单独请求 pending-shipment-count / processing-shipment-count 两个重复计数接口
      const [statsRes, trendRes, ordersRes, rkRes, osRes] = await Promise.allSettled([
        dashboardApi.getStats(),
        dashboardApi.getOrderTrend(trendDays),
        dashboardApi.getRecentOrders(5),
        dashboardApi.getProductRanking('day', 10),
        dashboardApi.getOrderStatusDistribution(),
      ])

      // 每块：成功 ⇒ 清掉自己的失败标记；失败 ⇒ 记标记 + **不动**上次成功值（不清零）
      if (statsRes.status === 'fulfilled') {
        const s = statsRes.value.data.data
        setStats(s)
        setHistoricalStats((prev) => ({ ...prev, stats: true }))
        setLowStockCount(s.lowStockItems ?? 0)
        setPendingShipment(s.pendingShipOrders ?? 0)
        setPendingPayment(s.pendingPaymentOrders ?? 0)
        setOverdueTickets(s.overdueTickets ?? 0)
        setProcessingShipment(s.processingPendingOrders ?? 0)
        setBlockErrors((prev) => {
          if (!('stats' in prev)) return prev
          const next = { ...prev }
          delete next.stats
          return next
        })
        succeeded.push('stats')
      } else {
        console.error('Dashboard stats:', statsRes.reason)
        setBlockErrors((prev) => ({ ...prev, stats: BLOCK_LABELS.stats }))
      }
      if (trendRes.status === 'fulfilled') {
        setTrendData(Array.isArray(trendRes.value.data.data) ? trendRes.value.data.data : [])
        setHistoricalStats((prev) => ({ ...prev, trend: true }))
        setBlockErrors((prev) => {
          if (!('trend' in prev)) return prev
          const next = { ...prev }
          delete next.trend
          return next
        })
        succeeded.push('trend')
      } else {
        console.error('Dashboard trend:', trendRes.reason)
        setBlockErrors((prev) => ({ ...prev, trend: BLOCK_LABELS.trend }))
      }
      if (ordersRes.status === 'fulfilled') {
        setRecentOrders(ordersRes.value.data.data || [])
        setHistoricalStats((prev) => ({ ...prev, orders: true }))
        setBlockErrors((prev) => {
          if (!('orders' in prev)) return prev
          const next = { ...prev }
          delete next.orders
          return next
        })
        succeeded.push('orders')
      } else {
        console.error('Dashboard recent orders:', ordersRes.reason)
        setBlockErrors((prev) => ({ ...prev, orders: BLOCK_LABELS.orders }))
      }
      if (rkRes.status === 'fulfilled') {
        setRanking((rkRes.value.data as any)?.data || [])
        setHistoricalStats((prev) => ({ ...prev, ranking: true }))
        setBlockErrors((prev) => {
          if (!('ranking' in prev)) return prev
          const next = { ...prev }
          delete next.ranking
          return next
        })
        succeeded.push('ranking')
      } else {
        console.error('Dashboard ranking:', rkRes.reason)
        setBlockErrors((prev) => ({ ...prev, ranking: BLOCK_LABELS.ranking }))
      }
      if (osRes.status === 'fulfilled') {
        setOrderStatus(Array.isArray(osRes.value.data.data) ? osRes.value.data.data : [])
        setHistoricalStats((prev) => ({ ...prev, orderStatus: true }))
        setBlockErrors((prev) => {
          if (!('orderStatus' in prev)) return prev
          const next = { ...prev }
          delete next.orderStatus
          return next
        })
        succeeded.push('orderStatus')
      } else {
        console.error('Dashboard order status:', osRes.reason)
        setBlockErrors((prev) => ({ ...prev, orderStatus: BLOCK_LABELS.orderStatus }))
      }
      // issue #6701：**只在有块真取到时**刷新时间戳 —— 整页读面失败却把时间戳改成本次尝试时刻
      // ⇒ 屏上出现**假的新鲜度**（与「失败面 + 假 0」同族的信号打架）。全挂 ⇒ 明说「没取到」。
      setUpdateTime(updateTimeOf(succeeded.length > 0))
    } catch (error) {
      // Promise.allSettled 不会整体 reject，此分支仅兜底
      console.error('Dashboard load:', error)
    } finally {
      setLoading(false)
    }
  }, [trendDays])

  /**
   * 只重试**失败的那一块**（issue #5792 ④）—— 已成功的块不重复打后端。
   * 与整页「刷新」的区别：刷新会重发 4 个接口；重试只补缺口。
   */
  const retryBlock = useCallback(async (key: string) => {
    try {
      if (key === 'stats') {
        const r = await dashboardApi.getStats()
        const s = r.data.data
        setStats(s)
        setLowStockCount(s.lowStockItems ?? 0)
        setPendingShipment(s.pendingShipOrders ?? 0)
        setPendingPayment(s.pendingPaymentOrders ?? 0)
        setProcessingShipment(s.processingPendingOrders ?? 0)
      } else if (key === 'trend') {
        const r = await dashboardApi.getOrderTrend(trendDays)
        setTrendData(Array.isArray(r.data.data) ? r.data.data : [])
      } else if (key === 'orders') {
        const r = await dashboardApi.getRecentOrders(5)
        setRecentOrders(r.data.data || [])
      } else if (key === 'ranking') {
        const r = await dashboardApi.getProductRanking('day', 10)
        setRanking((r.data as any)?.data || [])
      } else if (key === 'orderStatus') {
        const r = await dashboardApi.getOrderStatusDistribution()
        setOrderStatus(Array.isArray(r.data.data) ? r.data.data : [])
      }
      setBlockErrors((prev) => {
        if (!(key in prev)) return prev
        const next = { ...prev }
        delete next[key]
        return next
      })
      // issue #6715：**重试也是一次「真取到」** ⇒ 同样要记进 `historicalStats`，
      // 否则 `hasBlockValue(key)` 恒假 ⇒「共 N 单 / 暂无…」这两类断言位在重试成功后**再也不出现**
      // （实测：重试成功后横幅消失、数据也回来了，而计数位仍不渲染 —— 那是**症状漂移**，不是修好）。
      setHistoricalStats((prev) => ({ ...prev, [key]: true }))
      // issue #6701：同 fetchData —— 只在真取到时刷新（这里 `key` 这块这次成功了）
      setUpdateTime(updateTimeOf(true))
    } catch (error) {
      console.error('Dashboard retry:', key, error)
      setBlockErrors((prev) => ({ ...prev, [key]: BLOCK_LABELS[key] ?? key }))
    }
  }, [trendDays])

  // 拉取简报企业开关（开关关闭时只在首屏留一行摘要；失败默认关闭，不影响看板主体）
  useEffect(() => {
    import('@/lib/api').then(({ briefingApi }) =>
      briefingApi.getConfig()
        .then((res) => setBriefingEnabled(!!res.data.data?.enabled))
        .catch(() => setBriefingEnabled(false))
        .finally(() => setBriefingConfigLoaded(true))
    )
  }, [])

  useEffect(() => { fetchData() }, [fetchData])

  // 从 trend 数据提取迷你图
  const sparkline = trendData.map(d => d.orders || 0).slice(-14)

  // 销售额序列（真实 amount 字段，单位分；不再用 23.8 假乘数估算）
  const salesSeries = trendData.map(d => d.amount || 0)

  // 🔴 issue #6701：读派生的展示位**不许 `?? 0`** —— 读不到就渲染读不到，别折成 0。
  // 「stats 块读了失败」的判据 = `stats === null`（口径同 `blockErrors.stats`；重启条件：
  // 若哪天真支持「失败但保留了上次成功值」，把这里的判据改成 `'stats' in blockErrors`）。
  const statsMissing = stats === null
  // `v ?? DASHBOARD_EMPTY_VALUE` 的右半边是**防御**：字段在契约里是必填（`DashboardStats`），
  // 但「读面回了个残缺对象」在真机上发生过 ⇒ 宁可显示「读不到」，也不许印成 0。
  const todayOrdersState: MetricState = loading ? 'loading' : statsMissing ? DASHBOARD_EMPTY_VALUE : stats.todayOrders ?? DASHBOARD_EMPTY_VALUE
  const todaySalesState: MetricState = loading ? 'loading' : statsMissing ? DASHBOARD_EMPTY_VALUE : stats.todaySales ?? DASHBOARD_EMPTY_VALUE
  const monthRevenueState: MetricState = loading ? 'loading' : statsMissing ? DASHBOARD_EMPTY_VALUE : stats.monthRevenue ?? DASHBOARD_EMPTY_VALUE
  const pendingPaymentState: MetricState = loading ? 'loading' : statsMissing ? DASHBOARD_EMPTY_VALUE : pendingPayment
  const pendingShipmentState: MetricState = loading ? 'loading' : statsMissing ? DASHBOARD_EMPTY_VALUE : pendingShipment
  const processingShipmentState: MetricState = loading ? 'loading' : statsMissing ? DASHBOARD_EMPTY_VALUE : processingShipment
  const overdueTicketsState: MetricState = loading ? 'loading' : statsMissing ? DASHBOARD_EMPTY_VALUE : overdueTickets
  const lowStockState: MetricState = loading ? 'loading' : statsMissing ? DASHBOARD_EMPTY_VALUE : lowStockCount
  // 销量排行最大值（进度条基准）
  // 销量排行最大值（进度条基准）
  const maxSalesQty = Math.max(...ranking.map(r => r.salesQty || 0), 1)

  // 失败块（按 BLOCK_LABELS 的声明顺序稳定输出，便于判据断言与用户扫读）
  const failedBlocks = Object.keys(BLOCK_LABELS).filter((k) => k in blockErrors).map((k) => BLOCK_LABELS[k])
  const errorKeyOfLabel = (label: string) =>
    Object.keys(BLOCK_LABELS).find((k) => BLOCK_LABELS[k] === label) ?? label

  /**
   * **这一块有没有过一次成功读**（issue #6715）—— 全页**唯一**的在场门。
   *
   * 🔴 为什么判据是「**从没有过**成功读」而不是「这次失败了」：
   * 失败横幅在有历史值时承诺「下方显示的仍是上次成功取到的值（不是 0，也不是空态结论）」
   * —— 若一失败就把断言位收起来，那句承诺本身又变成假的（屏上没有「上次成功取到的值」）。
   * 所以口径是**只治冷启动形态**（从没有过一次成功 ⇒ 屏上任何「0 / 暂无」式结论都不可信），
   * 有过成功值的块**保持原样**（不清零 / 不藏数 —— #5792 的既有口径不放宽）。
   */
  const hasBlockValue = (key: string) => key in historicalStats
  /** 这一块**有过**历史成功值（横幅那句「仍是上次成功取到的值」只在它为真时才成立） */
  const hasHistoricalValue = Object.keys(historicalStats).length > 0

  /**
   * 数据新鲜度（issue #10566 F10）：放在刷新按钮旁**可见**展示；PageHeader 副标题按
   * 2026-12-20 裁定视觉隐藏（sr-only）⇒ 不能把时间藏在那里。
   * 未加载 ⇒「加载中…」；本次一块都没取到 ⇒ 明说「本次未能取到数据」（不印本次尝试时刻）。
   */
  const freshnessText = updateTime ?? (loading ? '加载中…' : '—（本次未能取到数据）')

  return (
    <div className="p-5 sm:p-6">
      {/* 页面语义标题（sr-only；视觉标题由顶栏面包屑承载） */}
      <PageHeader title="经营报表" />

      {/* 🔴 失败态显式告警（issue #5792 ④ + #6715）：与空态**可区分** —— 空态说「暂无…」，
          这里说「加载失败 + 是哪几块 + 上次成功值还在不在」。不清零是关键：把故障画成 0 = 误导决策。
          issue #6715（独立盲复核）：**这句承诺本身要有判据守着** —— 改前它无条件写
          「下方显示的仍是上次成功取到的值（不是 0，也不是空态结论）」，而冷启动失败
          （从没有过一次成功）时同屏事实是四卡占位符 ＋ 五处「暂无…」＋「共 0 单」
          ⇒ 两种被否认的误读**同时都在屏上**。现在按**有没有历史成功值**分流：
          无历史值 ⇒ 只说「没有取到数据」，不声称「仍是上次成功取到的值」。 */}
      {failedBlocks.length > 0 && (
        <div
          data-testid="dashboard-load-failed"
          role="alert"
          className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
        >
          <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
          <span className="font-medium">数据加载失败：{failedBlocks.join('、')}</span>
          {hasHistoricalValue ? (
            <span className="text-amber-700">下方显示的仍是上次成功取到的值（不是 0，也不是空态结论）</span>
          ) : (
            <span data-testid="dashboard-no-data-yet" className="text-amber-700">没有取到数据 —— 本次一块都没读到，下方不显示任何读数</span>
          )}
          <button
            type="button"
            data-testid="dashboard-retry-block"
            onClick={() => failedBlocks.forEach((b) => retryBlock(errorKeyOfLabel(b)))}
            className="ml-auto rounded border border-amber-300 bg-white/70 px-2 py-0.5 font-medium text-amber-800 transition-colors hover:bg-white"
          >
            只重试失败项
          </button>
        </div>
      )}

      <PageSection
        testId="business-reports-section-overview"
        title="今日经营"
        hint="查看 · 今天卖了多少、还有哪些待处理"
        actions={(
          <>
            <span data-testid="dashboard-freshness" className="whitespace-nowrap text-xs text-neutral-600">数据更新时间：{freshnessText}</span>
            <button
              onClick={() => { fetchData(); setRefreshSeq((n) => n + 1) }}
              className="flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-600 shadow-card transition-colors hover:border-primary-200 hover:text-primary-600"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
              刷新
            </button>
          </>
        )}
      >
      {/* 生意管家「今日经营」合并卡（issue #8114）：**一张卡**装原先两块 AI 内容 ——
          收起态 = 速览那一句话；展开态 = 那句话 + 简报（昨日回顾 / 今日必办 / 风险预警 / 优化建议 / 主动检查）。
          简报未开启 / 未生成 / 加载中都由卡内展开态覆盖，卡片本身**恒在**（速览不依赖简报开关）。
          issue #6701：速览传**未取到**（null）而不是 0 —— 否则读面失败时这句话会说
          「今日暂无新订单，销售额 ¥0」（把「读不到」说成「今天没卖出去」）。 */}
      <DailyBusinessCard
        todayOrders={stats?.todayOrders ?? null}
        todaySales={stats?.todaySales ?? null}
        orderChange={stats?.todayOrdersChange ?? null}
        salesChange={stats?.todaySalesChange ?? null}
        processingCount={statsMissing ? null : processingShipment}
        pendingCount={statsMissing ? null : pendingShipment}
        lowStockCount={lowStockCount}
        briefingEnabled={briefingConfigLoaded ? briefingEnabled : null}
      />

      {/* ① 待处理任务（issue #8105：提到简报**之前** —— 看板第一职责是「今天该处理什么」） */}
      <div className="mb-6" data-testid="dashboard-pending-section">
        <SectionHeading icon={<Package className="h-3.5 w-3.5 text-amber-700" />} colorClass="bg-amber-50">待处理</SectionHeading>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {/* issue #5792 第二阶段：待付款订单（钱还没到）。下钻用**端点枚举值**
              （`resolveStatusParam` 直接匹配 `pending_payment`），不依赖中文标签映射。
              issue #10566 F15：标题用统一状态口径（`OrderStatusLabels.pending_payment` = 待付款）。 */}
          <Link href="/orders?status=pending_payment"><PendingCard title="待付款订单" count={pendingPaymentState} icon={<DollarSign className="w-4 h-4 text-amber-700" />} color="amber" /></Link>
          <Link href="/orders?status=待发货"><PendingCard title="待发货订单" count={pendingShipmentState} icon={<Package className="w-4 h-4 text-primary-600" />} color="blue" /></Link>
          {/* issue #5881：文案「含加工待发货订单」（8 字）是同行最长的一项，恰好卡在换行临界点上
              ⇒ 把该卡撑高、与其余四张不一致。缩为「含加工待发货」（6 字，语义不变），
              同排不再换行；`<Link>` 的查询参数 `category=含加工订单` 是**端点契约**，一字不动。
              issue #8026：本卡是左邻「待发货订单」的**子集**（两者都 49 时会被相加成 98）
              ⇒ 数字下加副标题说出这层关系；**计数与 href 仍逐字不变**。
              issue #10566 F19：副标题自解释为「待发货 N 单中 M 单含加工」，不再只写悬空的「其中」。 */}
          <Link href="/orders?category=含加工订单&status=待发货"><PendingCard title="含加工待发货" count={processingShipmentState} note={pendingSubsetNote(processingShipmentState, pendingShipmentState)} icon={<Settings className="w-4 h-4 text-accent-600" />} color="purple" /></Link>
          {/* issue #5792：超时工单卡 —— 下钻 `?overdue=1` 与计数**同源**
              （`AfterSalesTicketMapper.applyOverdue`）：列表页会真的筛（已实装可见指示 + 可清除），
              不会出现「卡说 3 条、点进去一屏」。 */}
          <Link href="/after-sales?overdue=1"><PendingCard title="超时工单" count={overdueTicketsState} icon={<ClipboardList className="w-4 h-4 text-red-600" />} color="red" /></Link>
          <Link href="/products?low_stock=true"><PendingCard title="待补库存商品" count={lowStockState} icon={<Package className="w-4 h-4 text-red-600" />} color="red" /></Link>
        </div>
      </div>

      {/* ② 经营数据卡片（3 卡：用户 2026-11-09 钉钉「把经营数据里的客单价去掉」） */}
      <div className="mb-6">
        <SectionHeading icon={<TrendingUp className="h-3.5 w-3.5 text-primary-600" />} colorClass="bg-primary-50">经营数据</SectionHeading>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {loading ? (
            /* issue #8012：加载骨架必须是**灰底 + 脉冲**。改前是 `bg-white` + `animate-pulse`
               ⇒ 白底白块，屏上等于「空白格」（真栈截图 02-dashboard.png 即此现象）。 */
            Array.from({ length: 3 }).map((_, i) => (
              <div key={i} data-testid="stats-skeleton" className="rounded-xl border border-neutral-200 bg-white p-5 shadow-card">
                <div className="h-3 w-16 animate-pulse rounded bg-neutral-200" />
                <div className="mt-4 h-7 w-24 animate-pulse rounded bg-neutral-200" />
                <div className="mt-3 h-3 w-20 animate-pulse rounded bg-neutral-100" />
              </div>
            ))
          ) : (
            <>
              <BizStatCard
                metric="orders"
                title="今日订单数"
                value={metricText(todayOrdersState, fmtNum)}
                valueTestId="stats-card-today-orders"
                change={statsMissing ? undefined : changeBadge('较昨日', asRatio(stats?.todayOrdersChange))}
                icon={<ClipboardList className="w-4 h-4 text-primary-600" />}
                sparkline={sparkline}
                chartType="line"
              />
              <BizStatCard
                metric="sales"
                title="今日销售额"
                value={metricText(todaySalesState, fmtCurrency)}
                valueTestId="stats-card-today-sales"
                change={statsMissing ? undefined : changeBadge('较昨日', asRatio(stats?.todaySalesChange))}
                icon={<DollarSign className="w-4 h-4 text-emerald-600" />}
                sparkline={salesSeries.slice(-14)}
                chartType="bar"
              />
              <BizStatCard
                metric="month"
                title="本月销售额"
                value={metricText(monthRevenueState, fmtCurrency)}
                valueTestId="stats-card-month-revenue"
                change={statsMissing ? undefined : changeBadge('较上月', asRatio(stats?.monthRevenueChange))}
                icon={<DollarSign className="w-4 h-4 text-accent-600" />}
              />
            </>
          )}
        </div>
      </div>

      {/* ③′ 客户服务（issue #5792 / 用户 2026-12-10 钉钉）：
          目的 = 用最少的版面讲清「AI 接待占比 → 进线 → AI 建单 → AI 支付 → 人工介入」这条价值链。
          AI 接待占比不再单独占一张大卡（会留下四列空网格）；作为漏斗卡头部的摘要读数，
          与漏斗共用近 7 天口径。会话明细仍默认折叠成一行，不占常驻版面。
          能力位未启用 ⇒ 整块不渲染（不是渲染成 0、也不是空白占位）。 */}
      {capabilities?.aiService === true && (
        <div className="mb-6" data-testid="dashboard-customer-service-section">
          <SectionHeading icon={<Headphones className="h-3.5 w-3.5 text-accent-600" />} colorClass="bg-accent-50">
            客户服务
          </SectionHeading>
          <OrderFunnelCard
            aiSummary={
              pluggableCards.length > 0
                ? {
                    title: pluggableCards[0].title,
                    rate: stats?.aiSessionRate ?? null,
                    activeSessions: stats?.activeSessions ?? null,
                  }
                : undefined
            }
          />
          {/* 最近会话阶段（issue #9712）：折叠态只有一行摘要，展开才渲染逐条 */}
          <OrderSessionStageTable />
        </div>
      )}

      </PageSection>

      <PageSection
        testId="business-reports-section-analysis"
        title="经营分析"
        hint="分析 · 趋势与结构，以及利润 / 成本 / 库存 / 业绩 / 回款"
      >
      {/* ④ 趋势图 */}
      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 订单趋势 */}
        <div className="bg-white rounded-xl border border-neutral-200 shadow-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-neutral-800">订单趋势</h3>
            <div className="flex gap-1 rounded-lg bg-neutral-100 p-0.5">
              {[7, 30].map(d => (
                <button key={d} onClick={() => setTrendDays(d)}
                  className={cn(
                    'rounded-md px-3 py-1 text-xs font-medium transition-all',
                    trendDays === d ? 'bg-white text-primary-700 shadow-sm' : 'text-neutral-600 hover:text-neutral-700'
                  )}>
                  近{d}天
                </button>
              ))}
            </div>
          </div>
          <div className="h-[240px]">
            {loading ? (
              <ChartSkeleton bars={7} />
            ) : !hasBlockValue('trend') ? (
              /* issue #6715：**读不到**不等于「没有订单」—— 读失败时不许印「暂无订单数据」
                 （否则与失败横幅那句承诺打架）；只有**读成功且真为空**才走空态。 */
              <div data-testid="trend-read-failed" className="flex h-full items-center justify-center text-sm text-neutral-600">
                订单趋势没读到
              </div>
            ) : trendData.length > 0 ? (
              <TrendChart
                data={trendData}
                series={[{ key: 'orders', name: '订单数', color: '#48618f', dots: true }]}
                formatValue={fmtNum}
              />
            ) : (
              <div className="h-full flex flex-col items-center justify-center">
                <div className="flex flex-col items-center">
                  <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-primary-50 to-accent-50">
                    <TrendingUp className="w-6 h-6 text-primary-400" />
                  </div>
                  <p className="text-sm font-medium text-neutral-600">暂无订单数据</p>
                  <p className="mt-1 mb-4 text-xs text-neutral-600">创建订单后，趋势图将在此展示</p>
                  <Link href="/orders/new" className="inline-flex items-center gap-1.5 rounded-lg bg-primary-500 px-3.5 py-2 text-xs font-medium text-white shadow-sm transition-colors hover:bg-primary-600">
                    创建订单 <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 销售额趋势 */}
        <div className="bg-white rounded-xl border border-neutral-200 shadow-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-neutral-800">销售额数据</h3>
            {/* issue #8852：合并成一页后，新鲜度只在页头**一处**展示（同页两处时间戳会让商家
                以为两张图各有一个更新时间；#5792 的「完整格式、不切片」口径仍由页头那处承担）。 */}
          </div>
          <div className="h-[240px]">
            {loading ? (
              <ChartSkeleton bars={7} heights={[45, 32, 58, 25, 52, 38, 48]} />
            ) : !hasBlockValue('trend') ? (
              /* issue #6715：同订单趋势 —— 读不到 ⇒ 不印「暂无销售额数据」 */
              <div data-testid="sales-trend-read-failed" className="flex h-full items-center justify-center text-sm text-neutral-600">
                销售额趋势没读到
              </div>
            ) : trendData.length > 0 ? (
              <TrendChart
                data={trendData}
                series={[{ key: 'amount', name: '销售额', color: '#c06a3e', area: true, dots: true }]}
                formatValue={fmtCurrency}
              />
            ) : (
              <div className="h-full flex flex-col items-center justify-center">
                <div className="flex flex-col items-center">
                  <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-accent-50 to-orange-50">
                    <DollarSign className="w-6 h-6 text-accent-400" />
                  </div>
                  <p className="text-sm font-medium text-neutral-600">暂无销售额数据</p>
                  <p className="mt-1 mb-4 text-xs text-neutral-600">产生订单后，销售趋势将在此展示</p>
                  <Link href="/orders/new" className="inline-flex items-center gap-1.5 rounded-lg bg-accent-500 px-3.5 py-2 text-xs font-medium text-white shadow-sm transition-colors hover:bg-accent-600">
                    创建订单 <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ④′ 订单状态分布（issue #5792 第二阶段）：端点与组件此前都已写好、从未接线 */}

      <div className="mb-6">

        {/* issue #6715：`readFailed` 让计数位与失败面**同源** —— 读不到 ⇒ 不渲染计数断言
            （N1 改前印「共 0 单」，而健康基线是「共 308 单」） */}
        <OrderStatusChart data={orderStatus} loading={loading} readFailed={!hasBlockValue('orderStatus')} />

      </div>

      </PageSection>

      <PageSection
        testId="business-reports-section-records"
        title="经营明细"
        hint="管理 · 近期订单与商品销量排行，点开处理"
      >
      {/* ⑤ 列表 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 近期订单 — #2544: 复用 RecentOrders 组件（语义色 chips + 空态治理） */}
        <RecentOrders
          orders={recentOrders}
          loading={loading}
          readFailed={!hasBlockValue('orders')}
          emptyText="暂无近期订单"
          emptyHint="新订单将在此展示"
        />

        {/* 商品销量排行 */}
        <div className="bg-white rounded-xl border border-neutral-200 shadow-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-neutral-800">商品销量排行</h3>
            <Link href="/products?sortBy=salesCount&sortOrder=desc" className="flex items-center gap-1 text-xs text-primary-600 hover:underline">查看更多 <ArrowRight className="w-3 h-3" /></Link>
          </div>
          {loading ? (
            <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-9 animate-pulse rounded bg-neutral-100" />)}</div>
          ) : !hasBlockValue('ranking') ? (
            /* issue #6715：读失败 ⇒ 不印「暂无排行数据」（那是把「读不到」说成「没有销量」） */
            <div data-testid="ranking-read-failed" className="flex flex-col items-center justify-center py-10 text-sm text-neutral-600">
              商品销量排行没读到
            </div>
          ) : ranking.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-amber-50 to-orange-50">
                <Package className="w-5 h-5 text-amber-400" />
              </div>
              <p className="text-sm font-medium text-neutral-600">暂无排行数据</p>
              <p className="mt-1 text-xs text-neutral-600">产生订单后，销量排行将在此展示</p>
            </div>
          ) : (
            <>
              <table className="list-table w-full text-xs">
                <thead><tr className="border-b border-neutral-100 text-neutral-600"><th className="w-10 py-2 text-left font-medium whitespace-nowrap">#</th><th className="py-2 text-left font-medium whitespace-nowrap">商品</th><th className="py-2 text-right font-medium whitespace-nowrap" title="近7天累计成交量（不含未付款/已取消订单）">成交量</th><th className="py-2 text-right font-medium whitespace-nowrap" title="环比：本期(近7天)销量较上一统计周期(前7天)的涨跌幅">环比</th></tr></thead>
                <tbody>
                  {ranking.slice(0, 10).map(r => (
                    <tr key={r.productId} className="border-b border-neutral-50 transition-colors hover:bg-neutral-50/70">
                      <td className="py-2.5">
                        <span className={cn(
                          'inline-flex h-5 w-5 items-center justify-center rounded-md text-[11px] font-semibold',
                          r.rank === 1 ? 'bg-amber-100 text-amber-700' :
                          r.rank === 2 ? 'bg-neutral-200 text-neutral-600' :
                          r.rank === 3 ? 'bg-accent-100 text-accent-700' :
                          'text-neutral-600'
                        )}>
                          {r.rank}
                        </span>
                      </td>
                      <td className="max-w-[160px] py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-neutral-700" title={r.productName}>{r.productName}</span>
                        </div>
                        {/* 销量进度条 — 相对当日冠军的占比 */}
                        <div className="mt-1 h-1 w-full max-w-[140px] overflow-hidden rounded-full bg-neutral-100">
                          <div className="h-full rounded-full bg-gradient-to-r from-primary-400 to-primary-500" style={{ width: `${Math.min(100, (r.salesQty || 0) / maxSalesQty * 100)}%` }} />
                        </div>
                      </td>
                      <td className="tnum py-2.5 text-right font-mono text-neutral-900 whitespace-nowrap">{r.qtyDisplay}</td>
                      <td className={cn('py-2.5 text-right whitespace-nowrap', r.dailyChange > 0 ? 'text-emerald-600' : 'text-red-600')}>
                        {r.dailyChange > 0 ? '▲' : '▼'} {Math.abs(r.dailyChange)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {/* #3000: 环比概念可见化 —— 讲明比较周期，避免用户不理解「环比」与哪个时间比 */}
              <p className="mt-2 text-[11px] leading-relaxed text-neutral-600">
                环比 = 本期销量（近7天）对比上一期（前7天）的涨跌幅
              </p>
            </>
          )}
        </div>
      </div>
      </PageSection>

      {/* 经营报表（原 /reports「报表中心」五张卡）：同一页的「分析」段 —— 区间筛选、导出、
          空数据 ≠ 0、未知不填 0 等口径一字未改（判据在 BusinessReportsSection.test.tsx / BusinessReportsSection）。 */}
      <div className="mb-6">
        <BusinessReportsSection refreshSeq={refreshSeq} />
      </div>

    </div>
  )
}
