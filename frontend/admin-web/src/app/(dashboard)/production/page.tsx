'use client'
import { LIST_PAGE_SIZE } from '@/lib/list-page'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { Button, Pagination, PageHeader, RowActionLink, SearchPanel, SELECT_CONTROL } from '@/components/ui'
import type { SearchFieldSpec } from '@/components/ui'
import { SEARCH_CONTROL_CLASS } from '@/components/ui/SearchPanel'
import StatusBadge from '@/components/ui/StatusBadge'
import { chipToneClasses } from '@/lib/status-chip'
import {
  ORDER_KIND_LABELS,
  PROCESSING_ORDER_STATUS_LABELS,
  orderKindOf,
  processingOrderStatusChipFor,
} from '@/lib/processing-order'
import { processingOrderApi, productionApi } from '@/lib/api'
import { usePermission } from '@/lib/permission'
import type { PieceworkSummary, ProcessingOrder, ProductionProgress } from '@/types'
import { cn } from '@/lib/utils'

/**
 * 作业看板 /production（issue #4203；分页 + 懒加载 issue #4360；**作业单唯一入口** issue #4357）
 *
 * 一屏回答「今天有多少加工单在产、各做到哪一道、各单计件多少钱」：
 * 加工单列表（复用 GET /api/admin/processing-orders）+ 每单工序进度与计件合计
 * （复用既有 per-order 端点 /production/orders/{orderId}/operations、/piecework，
 * 与生产明细页同一份口径，不新造聚合端点）。
 *
 * 列表一次取回后在**前端分页**（默认 20 条/页），详情只对**当前页**懒加载并按
 * processing order id 缓存：切页回来不重复请求，「刷新」显式清缓存。
 * 原先对全部 100 行一次性扇出 ⇒ 1 + 2N 次 HTTP（100 单 = 201 请求）。
 *
 * ⚠️ **已知取舍（缓存带来的语义变化，issue #4360 显式登记）**：
 * 缓存把「每次进页都重取进度」变成「**进页命中缓存就不再取**」⇒ 车间报工后切页再切回，
 * 看到的是**本会话首次加载时的旧进度/旧计件**，需点「刷新」才更新。
 * 选它是因为用户裁定「切页回来不重复请求」；看板是**概览**（精确进度看生产明细页）。
 * 真值源：docs/curtain-production-rules.md §4 计件 / §5 扫码报工闭环。
 *
 * issue #4357：原「加工单」菜单项（订单管理组）与本页是**同一实体、同一端点**
 * （processingOrderApi.list）的两份渲染 ⇒ 合并为单一入口，本页即作业单唯一入口。
 * 原加工单列表页的能力**一条不丢**地并入本页：关键词/状态筛选、重置、商品与数量快照摘要、
 * 「查看」跳订单详情、筛选空态；其请求时序保护（issue #4303）随搜索能力一并迁入（`reqSeq`）。
 * issue #5913：那个入口**正名为「订单详情」**（「查看」在本行没有确定宾语），且按 `/orders` 的
 * 守卫码 `order:list` 显隐 —— 持 `production:view` 而不持 `order:list` 的岗位（默认岗位
 * product_manager 即此形态）点进去会被路由守卫拦成 403；引导文案同时上移为**页面级一次**。
 * 旧路径 /processing-orders 保留为重定向（旧深链不 404）；子路由
 * /processing-orders/{id}/production（生产明细）**不变**。
 * #4305 的入口收敛不回归：本页**不渲染**发加工/开始加工/加工完成/取消四个按钮。
 *
 * issue #7079：上位概念统一叫**作业单**（本页是它的唯一入口），实体两型按中文业务名可见 ——
 * 「加工单」（成品帘，`order_kind='processing'`）/「出库作业单」（卖布，`order_kind='outbound'`）。
 * 🔴 机器键（`processing` / `outbound` / `order_kind`）**绝不上屏**；缺键 = 存量单，按加工单处理。
 */
interface BoardRow {
  po: ProcessingOrder
  progress?: ProductionProgress
  total?: number
}

interface SearchParams {
  keyword: string
  status: string
  /** 只看外发（issue #7723）：外发在途的跟踪面 —— 服务端按「有承接方档案引用」过滤 */
  outsourced: boolean
}

const EMPTY_SEARCH: SearchParams = { keyword: '', status: '', outsourced: false }

/** 状态下拉选项（含「全部」）——合并自加工单列表页（issue #4357） */
const STATUS_FILTER_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: '全部状态' },
  ...Object.entries(PROCESSING_ORDER_STATUS_LABELS).map(([value, label]) => ({ value, label })),
]

const EMPTY_PROGRESS: ProductionProgress = { total: 0, done: 0, percent: 0 }

function formatMoney(value?: number): string {
  return `¥${Number(value ?? 0).toFixed(2)}`
}

/** 商品与数量列：快照明细摘要（productName（颜色）× 数量单位），最多 2 行 + 溢出计数 */
function renderItemsSummary(po: ProcessingOrder): string[] {
  const lines = (po.items ?? []).map((it) => {
    const name = it.productName ?? ''
    const color = it.colorName ? `（${it.colorName}）` : ''
    const qty = it.quantity != null ? `× ${it.quantity}${it.unit ?? ''}` : ''
    return `${name}${color}${qty}`
  })
  return lines.filter(Boolean)
}

/**
 * issue #7633：该行的**父订单已不可解析**（软删 / 缺失）。
 *
 * 判定口径 = 列表响应里 `orderNo` 缺失：`processing_orders.order_id` 是 NOT NULL 外键、
 * 列表与明细同租户，而列表用 `selectBatchIds`（`@TableLogic` 过滤软删）批量取父订单
 * ⇒ `orderNo == null` **当且仅当**父订单已软删 / 不可解析。
 * 🔴 这是**推断**、不是显式契约字段（不改 API）；将来若要显式位（如 `orderMissing`）另立单。
 */
function isOrderMissing(po: ProcessingOrder): boolean {
  return !po.orderNo
}

export default function ProductionBoardPage() {
  const router = useRouter()
  // issue #5913：「订单详情」入口的守卫码与 `/orders` 的前端路由守卫同码（layout.tsx 的
  // ROUTE_PERMISSION_MAP）。**持 `production:view` 的岗位不一定持 `order:list`**（默认岗位
  // product_manager 就是这一形态）⇒ 不做显隐就是「按钮看得见、点进去 403」。
  const { has } = usePermission()
  const canViewOrder = has('order:view')
  const [rows, setRows] = useState<BoardRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const pageSize = LIST_PAGE_SIZE
  const [reloadKey, setReloadKey] = useState(0)
  // 已加载详情的行缓存（键 = processing order id）：切页回来命中缓存 ⇒ 零请求
  const detailCache = useRef(new Map<string, BoardRow>())

  // 筛选（合并自加工单列表页，issue #4357）：输入态与已提交态分离 —— 回车/点「查询」才发请求
  const [keywordInput, setKeywordInput] = useState('')
  const [statusInput, setStatusInput] = useState('')
  /** 「只看外发」输入态（与已提交态分离，同关键词/状态：点「查询」才生效） */
  const [outsourcedInput, setOutsourcedInput] = useState(false)
  const [search, setSearch] = useState<SearchParams>(EMPTY_SEARCH)

  /** 列表请求序号（issue #4303）：只认最新一次请求的响应，旧的在飞响应一律丢弃 */
  const reqSeq = useRef(0)

  const load = useCallback(async () => {
    const seq = ++reqSeq.current
    setLoading(true)
    setError('')
    try {
      const res = await processingOrderApi.list({
        keyword: search.keyword || undefined,
        status: search.status || undefined,
        outsourced: search.outsourced || undefined,
      })
      // 时序保护（issue #4303）：旧响应晚到不得覆盖新数据，也不得由它收尾 loading
      if (seq !== reqSeq.current) return
      setRows((res.data?.data ?? []).map((po) => ({ po })))
      setPage(1)
    } catch (e) {
      if (seq !== reqSeq.current) return
      console.error(e)
      setRows([])
      setError('加载作业单失败，请稍后重试')
    } finally {
      if (seq === reqSeq.current) setLoading(false)
    }
  }, [search])

  useEffect(() => {
    load()
  }, [load, reloadKey])

  // 懒加载：只为**当前页**尚未缓存的行取详情（单行失败只让该行显示「—」，不影响其它行）
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const pageRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  useEffect(() => {
    if (loading || error) return
    // issue #7633：父订单已删的行**不进** pending ⇒ 不再对 operations / piecework 扇出 404
    //（不进 pending 就天然不重试；它们也不写缓存，对 `pending` 收敛无影响）。
    const pending = pageRows.filter((r) => !isOrderMissing(r.po) && !detailCache.current.has(r.po.id))
    if (pending.length === 0) return
    let cancelled = false
    Promise.allSettled(
      pending.map(async (row): Promise<BoardRow> => {
        const [opsRes, pieceRes] = await Promise.allSettled([
          productionApi.getOrderOperations(row.po.orderId),
          productionApi.getPiecework(row.po.orderId),
        ])
        return {
          po: row.po,
          progress: opsRes.status === 'fulfilled' ? opsRes.value.data?.data?.progress : undefined,
          total: pieceRes.status === 'fulfilled' ? (pieceRes.value.data?.data as PieceworkSummary | null)?.total : undefined,
        }
      }),
    ).then((details) => {
      if (cancelled) return
      const loaded = new Map<string, BoardRow>()
      for (const d of details) {
        // ⚠️ 下面这个 `d.status === 'fulfilled'` 只是 **TS 类型收窄**（`allSettled` 返回联合类型，
        // 取 `d.value` 必须先收窄），**不是**「失败行不写缓存」的语义守卫：
        // 内层 `allSettled` 已经吞掉单行失败，上面的 async mapper **永不 reject**
        // ⇒ `details` 恒为 fulfilled ⇒ **两个接口都失败的行同样进缓存**（progress/total 为 undefined），
        // 该行保持「—」且**本会话不重试**；重试靠「刷新」（清缓存）或整页重载。
        //
        // 🔴 不要"照字面"改成「失败不写缓存」：那会让 `pending` **永不收敛**
        //    ⇒ 每次 `setRows(prev.map(...))` 都产生**新数组** ⇒ `rows` 身份变化
        //    ⇒ 本 effect（依赖 `[rows, page, pageSize, loading, error]`）被重新触发
        //    ⇒ **无限请求循环**。当前语义（失败也缓存）正是为避免它，已被
        //    `production-board.test.tsx` 的「失败行切页来回不重发」断言钉住（issue #4372）。
        if (d.status === 'fulfilled') {
          // 同一订单在改单/截停后可能有多张加工单（旧单 cancelled + 新单 active）。
          // 回填必须按**加工单行 id** 归并；按 orderId 归并会让多行互相覆盖成同一个 po
          // （状态/单号被最后一行顶掉；issue #10418 验收发现）。
          loaded.set(d.value.po.id, d.value)
          detailCache.current.set(d.value.po.id, d.value)
        }
      }
      setRows((prev) => prev.map((row) => loaded.get(row.po.id) ?? row))
    })
    return () => {
      cancelled = true
    }
    // pageRows 由 rows/page/pageSize 派生，故只需跟踪这三者
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, page, pageSize, loading, error])

  // 「刷新」= 清详情缓存 + 重取列表（load 内会把页码重置回第 1 页）
  const refresh = () => {
    detailCache.current.clear()
    setReloadKey((k) => k + 1)
  }

  const handleSearch = () => {
    setSearch({ keyword: keywordInput.trim(), status: statusInput, outsourced: outsourcedInput })
  }

  const handleReset = () => {
    setKeywordInput('')
    setStatusInput('')
    setOutsourcedInput(false)
    setSearch(EMPTY_SEARCH)
  }

  const filtered = !!(search.keyword || search.status || search.outsourced)

  // 收起摘要只读已提交的 search（草稿 keywordInput / statusInput / outsourcedInput 不参与）。
  const searchSummary = [
    search.keyword ? `关键词：${search.keyword}` : '',
    search.status
      ? `状态：${STATUS_FILTER_OPTIONS.find((opt) => opt.value === search.status)?.label || search.status}`
      : '',
    search.outsourced ? '只看外发' : '',
  ].filter(Boolean).join(' · ')

  const searchPanelFields: SearchFieldSpec[] = [
    {
      key: 'keyword',
      label: '关键词',
      control: (
        <input
          placeholder="请输入作业单号或订单号"
          value={keywordInput}
          onChange={(e) => setKeywordInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
          className={SEARCH_CONTROL_CLASS}
        />
      ),
    },
    {
      key: 'status',
      label: '状态',
      control: (
        <select
          aria-label="状态筛选"
          value={statusInput}
          onChange={(e) => setStatusInput(e.target.value)}
          className={cn(SELECT_CONTROL, 'w-full')}
        >
          {STATUS_FILTER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      ),
    },
    {
      key: 'outsourced',
      label: '外发',
      control: (
        <label className="flex items-center gap-2 h-9 text-sm text-neutral-600 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={outsourcedInput}
            onChange={(e) => setOutsourcedInput(e.target.checked)}
            data-testid="production-filter-outsourced"
          />
          只看外发
        </label>
      ),
    },
  ]

  return (
    <div className="space-y-4 p-6">
      {/* 页面头 + 筛选（issue #10726：刷新并入筛选摘要行，不再独占一行） */}
      <div className="shrink-0">
        <PageHeader title="作业单" subtitle="作业单在产进度与计件合计" />
        {/* 筛选（issue #10229：复用 SearchPanel collapsible，默认收起；摘要只读已提交 search） */}
        <SearchPanel
          fields={searchPanelFields}
          onSearch={handleSearch}
          onReset={handleReset}
          loading={loading}
          collapsible
          summary={searchSummary}
          actions={(
            <Button variant="secondary" size="sm" onClick={refresh} disabled={loading}>
              <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </Button>
          )}
          className="shrink-0"
        />
      </div>

      {/* 状态流转入口收敛到订单详情页（issue #4305：用户裁定「从订单作为发加工的唯一入口」）。
          issue #5913：这是**页面级**说明 —— 改前它渲染在**每一行**的操作格里（重复 N 遍，还把
          8 列中最挤的那一列进一步撑宽）。 */}
      <p className="shrink-0 text-xs text-neutral-400" data-testid="production-status-hint">
        状态流转请在订单详情操作
        {canViewOrder ? '' : '（当前账号无订单查看权限，请联系管理员）'}
      </p>

      {/* issue #6717：本表 `rounded-lg border ... overflow-x-auto` —— 边框在**滚动容器自己**身上。
          `position: sticky` 在带 `border-radius` 的滚动容器内**不**失效（圆角只影响裁剪形状，
          不影响 sticky 的包含块）⇒ 右缘冻结照常生效；两档视口按钮中心点实测均命中自身。
          🔴 2026-10-17 用户逐字「作业看板的表头风格和其他单据的不一致」⇒ 表头改为与**销售订单**
          （`frontend/admin-web/src/components/orders/OrderTable.tsx`）逐字同源：
          `bg-neutral-50` 底 + `text-neutral-600` 表头字，字号回到表格的 `text-sm`
          （改前是 `text-xs text-neutral-500` + 无底色 ⇒ 同一仓两种表头）。
          冻结格必须跟着换成同一底色（否则横滚时表头会露出白块）。 */}
      <div data-testid="production-table-scroll" className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
        <table className="list-table w-full text-sm">
          <thead className="bg-neutral-50 text-neutral-600">
            <tr className="bg-neutral-50 text-left text-neutral-600">
              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">作业单号</th>
              {/* 类型（issue #7079）：两型用**中文业务名**可见 —— 「加工单」/「出库作业单」。
                  机器键（`processing` / `outbound`）绝不上屏。 */}
              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">类型</th>
              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">订单号</th>
              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">客户</th>
              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">商品与数量</th>
              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">状态</th>
              {/* 承接方（issue #7723）：外发在途怎么跟踪 —— 加工厂 + 回厂日；本厂自做显示「—」。 */}
              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">承接方</th>
              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">工序进度</th>
              <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">计件合计</th>
              {/* 操作（issue #6717）：右缘冻结 —— 改前 1280×800 实测本列表头 left = 1368
                  （容器右缘 1280）⇒ 「订单详情 / 生产明细」两个按钮都够不到。
                  冻结后 `z-20` + **不透明**底色（与表头行同值 `bg-neutral-50`）。 */}
              <th className="sticky right-0 z-20 border-l border-neutral-200 bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">操作</th>
            </tr></thead>
          
          <tbody>
            {loading && (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-neutral-400" data-testid="production-board-loading">
                  加载中…
                </td>
              </tr>
            )}

            {!loading && error && (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center" data-testid="production-board-error">
                  <span className="mb-2 flex items-center justify-center gap-2 text-red-500">
                    <AlertCircle className="w-4 h-4" />
                    {error}
                  </span>
                  <Button variant="secondary" size="sm" data-testid="production-board-retry" onClick={load}>
                    重试
                  </Button>
                </td>
              </tr>
            )}

            {!loading && !error && rows.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-10 text-center text-neutral-400" data-testid="production-board-empty">
                  暂无作业单{filtered ? '（当前筛选条件下）' : ''}
                </td>
              </tr>
            )}

            {!loading &&
              !error &&
              pageRows.map(({ po, progress, total }) => {
                const chip = processingOrderStatusChipFor(po.status)
                const percent = Math.min(100, Math.max(0, Math.round(Number(progress?.percent ?? 0))))
                const p = progress ?? EMPTY_PROGRESS
                const summary = renderItemsSummary(po)
                return (
                  <tr
                    key={po.id}
                    // issue #6717：行背景**显式**声明 —— `bg-inherit` 的 sticky「操作」格只认
                    // `<tr>` 自己声明的背景（靠祖先链上的白底会继承成**透明** ⇒ 滚动时穿透）。
                    className="border-b border-neutral-100 last:border-0 bg-white align-top transition-colors hover:bg-neutral-50/60"
                    data-testid={`production-row-${po.id}`}
                  >
                    <td className="pl-5 pr-4 py-4 whitespace-nowrap font-medium text-neutral-900">{po.processingOrderNo}</td>
                    <td className="px-4 py-4 whitespace-nowrap text-neutral-600" data-testid={`production-row-kind-${po.id}`}>
                      {ORDER_KIND_LABELS[orderKindOf(po)]}
                    </td>
                    {/* issue #7633：父订单已删（`orderNo` 缺失）⇒ 说清「订单已删除」，而不是留一个
                        「—」让人以为数据坏了。客户列仍「—」（不编造客户）；不给这类行「重试」入口
                        （重试必然还是 404），也不新增常驻告警条（§31 P1/P3）。 */}
                    <td
                      className="px-4 py-4 whitespace-nowrap text-neutral-600"
                      data-testid={`production-row-orderno-${po.id}`}
                    >
                      {isOrderMissing(po) ? '订单已删除' : po.orderNo ?? '—'}
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap text-neutral-900">{po.customerName ?? '—'}</td>
                    {/* 商品与数量：宽度必须收紧 —— 本列是 #4357 合并时新增的第 8 列，过宽会把
                        「操作」列挤出容器右缘（§15.3：vitest 看不见，几何探针实测 1440px 视口
                        横向溢出 100px、末行「生产明细」按钮被裁）。
                        2026-10-17：操作列由两个描边按钮改成**行内链接**（窄了一大截）⇒ 本列与
                        进度条各放宽一档（`max-w-[130px]` → `200px`、`min-w-[120px]` → `160px`），
                        商品名不再一律截断成「2699系列雪尼尔窗…」。 */}
                    <td className="px-4 py-4 min-w-[160px]">
                      {summary.length === 0 ? (
                        <span className="text-neutral-400">—</span>
                      ) : (
                        <div className="space-y-0.5 text-neutral-700">
                          {summary.slice(0, 2).map((line, i) => (
                            <div key={i} className="truncate max-w-[200px]">
                              {line}
                            </div>
                          ))}
                          {summary.length > 2 && (
                            <div className="text-xs text-neutral-400">+{summary.length - 2} 项</div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap">
                      <StatusBadge label={chip.label} color={chipToneClasses[chip.tone]} dot />
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap text-neutral-700" data-testid={`production-row-consignee-${po.id}`}>
                      {po.processor || po.processorSupplierId ? (
                        <span>
                          {po.processor ?? '外发'}
                          {po.expectedDeliveryDate && (
                            <span className="ml-1 text-xs text-neutral-500">· {po.expectedDeliveryDate} 回厂</span>
                          )}
                        </span>
                      ) : (
                        <span className="text-neutral-400">本厂</span>
                      )}
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        {/* w-12（原 w-24，经 w-16 再收紧）：#4357 为容纳第 8 列而收窄。
                            ⚠️ 本表是**内容驱动**（`table-layout: auto`，与全仓其余 18 处密集表格
                            同一约定，不引入 `table-fixed`）⇒ 列宽随数据浮动。
                            2026-10-17：操作列的按钮换成行内链接后腾出的宽度回到这里（w-12 → w-16），
                            进度条不再是一根「小短棍」；横向溢出由 §15.3 几何探针复测。 */}
                        <div className="h-2 w-16 overflow-hidden rounded-full bg-neutral-100">
                          <div className="h-full rounded-full bg-primary-600" style={{ width: `${percent}%` }} />
                        </div>
                        <span className="text-neutral-700" data-testid={`production-row-progress-${po.id}`}>
                          {percent}%（{p.done ?? 0}/{p.total ?? 0}）
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap text-neutral-900" data-testid={`production-row-piecework-${po.id}`}>
                      {formatMoney(total)}
                    </td>
                    {/* 操作（issue #6717）：右缘冻结。issue #6729（回归修复）：`bg-inherit` 继承行底色，
                        而本表行底色含**半透明** hover（`hover:bg-neutral-50/60`）⇒ 横滚时穿透；
                        修法 = 用「行底色叠在卡片白底上」的等效不透明色 `bg-white`（alpha=1，观感不变）。
                        ⚠️ 本单元格动作自 issue #10612 起对齐订单列表、竖排（`flex-col`）⇒ 冻结后**列宽会收窄到
                        动作正文的 max-content**，不再把整表撑出容器；这正是「操作列不再需要横向滚动」的形态。 */}
                    <td className="sticky right-0 z-10 border-l border-neutral-100 bg-white px-4 py-4 whitespace-nowrap">
                      {/* 行内动作（2026-10-17 用户裁定「不要有多种风格设计」）：与销售订单
                          （`frontend/admin-web/src/components/orders/OrderTable.tsx`）**同一个**
                          共享原语 `RowActionLink`（链接式），不再是两个描边按钮。
                          角色仍是 `button`（既有判据按 `getByRole('button', { name })` 定位，未变），
                          也不再换行 ⇒ 本列宽 = 两个动作的正文宽，不再把整表撑出容器；动作逐条竖排。 */}
                      <div className="flex flex-col items-start gap-1 whitespace-nowrap" data-testid={`production-actions-${po.id}`}>
                        {/* 订单详情（订单详情已含加工单块：快照 + 状态流转 + 打印）。
                            issue #5913：文案由「查看」正名为「订单详情」—— 本行主键是**加工单**，
                            「查看」没有确定宾语（与「生产明细」互换也不违和）；并按 `/orders` 的
                            守卫码 `order:list` 显隐（无该码 ⇒ 不渲染，避免"点进去 403"）。 */}
                        {canViewOrder && (
                          <RowActionLink onClick={() => router.push(`/orders/${po.orderId}`)}>
                            订单详情
                          </RowActionLink>
                        )}
                        <RowActionLink
                          onClick={() =>
                            router.push(`/processing-orders/${po.processingOrderNo}/production`)
                          }
                        >
                          生产明细
                        </RowActionLink>
                      </div>
                    </td>
                  </tr>
                )
              })}
          </tbody>
        </table>
      </div>

      {!loading && !error && rows.length > 0 && (
        <div className="shrink-0 rounded-lg border border-neutral-200 bg-white">
          <Pagination
            current={currentPage}
            pageSize={pageSize}
            total={rows.length}
            onChange={setPage}
          />
        </div>
      )}
    </div>
  )
}
