'use client'

/**
 * 打印站 · 打印页 `/print/<token>`（issue #9871 切片 3）。
 *
 * ## 谁打开它
 * 打印站客户端（生意管家终端内置打印站；历史独立仓已归档）的隐藏 WebView2：收到 SSE 的 `job` 事件后
 * 用事件里那条**一次性、10 分钟**的 URL 打开本页 → 等 `window.__MIGAO_PRINT_READY__ === true`
 * → 调 `CoreWebView2.PrintAsync(PrinterName + PageWidth/PageHeight)` 静默出纸。
 *
 * ## 数据怎么来
 * 1. `GET /api/print/pages/{token}` → 单据描述 + **300 秒短时效会话** `accessToken`
 *    （给发起打印的那个人签发的；token 只存哈希、用一次即焚）。
 * 2. 用 `accessToken`（`Authorization: Bearer`）读与订单详情页**同一批读面**：
 *    订单详情 / 发货读面 / 工序清单 / 加工单详情 —— 不新造数据口径。
 * 3. 页面只渲染**这一份**单据（复用现有 `*Doc` 组件与 `print-media.json`，不写第二份版面）。
 *
 * ## 就绪信号
 * 数据提交进 DOM + 字体就绪 + 两帧之后置 `window.__MIGAO_PRINT_READY__ = true`；
 * 失败时把原因写进页面文本（`data-testid="print-page-error"`），不白屏。
 *
 * ⚠️ 本页在公开路由（`lib/auth-redirect.ts` 的 `PUBLIC_ROUTES` 有 `/print`）：
 * 打印站没有商家 cookie，AuthProvider 不执行会话恢复、401 也不会被跳登录页。
 */
import { useEffect, useMemo, useState } from 'react'
import { QuotationDoc, SalesDoc, ProcessingDoc } from '@/components/orders'
import TaskCardPrint from '@/components/production/TaskCardPrint'
import { useRouteId } from '@/lib/use-route-id'
import { toWashLabelInputs } from '@/lib/wash-label-content'
import { useAuthStore } from '@/store/auth'
import { printPageBoxMm, printPageRule, type PrintMediaId } from '@/lib/print-media'
import type { PrintTarget } from '@/lib/print-doc'
import type { Order, ProcessingOrder, ProductionPosition, User } from '@/types'
import type { OrderShipmentRead } from '@/lib/sales-shipment'

interface PrintPageInfo {
  jobId: number
  docTarget: PrintTarget
  orderId: string
  mediaId: string
  printerName: string
  accessToken: string | null
}

interface MeResponse {
  user?: User
  roles?: string[]
  permissions?: string[]
}

/**
 * 后端地址前缀（与 `src/lib/request.ts` 的 axios baseURL 同口径）：部署时烘焙为 `https://api.<domain>`，
 * 本地/单测为空（= 同源）。
 *
 * 🔴 **不能写相对路径**：本页跑在 `merchant.<domain>` 上，而 `/api/**` 只在 `api.<domain>` 上；
 * 相对路径会被 Next 接走（实测 `merchant.migaozn.com/api/print/pages/<token>` 回的是 **HTML 404**）。
 */
const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL || '').replace(/\/$/, '')

async function fetchJson<T>(url: string, token?: string | null): Promise<T | null> {
  try {
    const target = API_BASE && url.startsWith('/') ? `${API_BASE}${url}` : url
    const response = await fetch(target, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      credentials: 'omit',
    })
    if (!response.ok) {
      return null
    }
    const body = await response.json()
    return (body?.data ?? null) as T
  } catch {
    return null
  }
}

export default function PrintPage() {
  const token = useRouteId('token')
  const [info, setInfo] = useState<PrintPageInfo | null>(null)
  const [order, setOrder] = useState<Order | null>(null)
  const [shipments, setShipments] = useState<OrderShipmentRead | null>(null)
  const [processingOrder, setProcessingOrder] = useState<ProcessingOrder | null>(null)
  const [positions, setPositions] = useState<ProductionPosition[]>([])
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (!token) {
      return
    }
    let alive = true
    void (async () => {
      const pageInfo = await fetchJson<PrintPageInfo>(`/api/print/pages/${encodeURIComponent(token)}`)
      if (!alive) {
        return
      }
      if (!pageInfo) {
        setError('打印链接无效或已过期，请回生意管家重新打印')
        return
      }
      setInfo(pageInfo)
      const accessToken = pageInfo.accessToken

      // 纸面表头（useCompanyName）读 store 的 tenantName；用短时效会话把发起人信息写进去。
      // 读不到不阻断打印（企业名缺值 ⇒ 纸面整行不渲染，这是既有口径）。
      if (accessToken) {
        const me = await fetchJson<MeResponse>('/api/auth/me', accessToken)
        if (alive && me?.user) {
          useAuthStore.setState({
            user: { ...me.user, roles: me.roles, permissions: me.permissions } as User,
          })
        }
      }

      const [orderData, shipmentData, operations, processing] = await Promise.all([
        fetchJson<Order>(`/api/admin/orders/${pageInfo.orderId}`, accessToken),
        fetchJson<OrderShipmentRead>(`/api/admin/orders/${pageInfo.orderId}/shipments`, accessToken),
        fetchJson<{ positions?: ProductionPosition[] }>(
          `/api/admin/production/orders/${pageInfo.orderId}/operations`,
          accessToken,
        ),
        fetchJson<ProcessingOrder>(`/api/admin/processing-orders/${pageInfo.orderId}`, accessToken),
      ])
      if (!alive) {
        return
      }
      if (!orderData) {
        setError('读取单据失败，请回生意管家重新打印')
        return
      }
      setOrder(orderData)
      setShipments(shipmentData)
      setProcessingOrder(processing)
      setPositions(operations?.positions ?? [])
      setReady(true)
    })()
    return () => {
      alive = false
    }
  }, [token])

  const companyName = useAuthStore((state) => state.user?.tenantName?.trim() ?? '')
  const washLabels = useMemo(
    () =>
      toWashLabelInputs({
        companyName,
        processingOrderNo: processingOrder?.processingOrderNo,
        customerName: processingOrder?.customerName ?? order?.customerName,
        positions,
        items: processingOrder?.items,
      }),
    [companyName, processingOrder, order?.customerName, positions],
  )

  // 就绪信号：数据已提交进 DOM + 字体就绪 + 两帧之后（打印站轮询这个标志再 PrintAsync）
  useEffect(() => {
    if (!ready || !info) {
      return
    }
    let cancelled = false
    // 纸型真值只在 print-media.json（不猜）：不认识的 mediaId 一律**明确报错**，
    // 否则效果是「页面永远不就绪」⇒ 打印站只能超时，现场看不出原因。
    let box: { widthMm: number; heightMm: number }
    try {
      box = printPageBoxMm(info.mediaId as PrintMediaId)
    } catch {
      setError(`纸型 ${info.mediaId} 没有登记版面尺寸，请在生意管家里换一种纸张后重试`)
      return
    }
    const markReady = () => {
      if (cancelled) {
        return
      }
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!cancelled) {
            // 打印站读它来设 PrintAsync 的 PageWidth/PageHeight（纸型真值仍只在 print-media.json）
            ;(window as unknown as { __MIGAO_PRINT_SPEC__?: unknown }).__MIGAO_PRINT_SPEC__ = {
              mediaId: info.mediaId,
              widthMm: box.widthMm,
              heightMm: box.heightMm,
            }
            ;(window as unknown as { __MIGAO_PRINT_READY__?: boolean }).__MIGAO_PRINT_READY__ = true
          }
        })
      })
    }
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(markReady)
    } else {
      markReady()
    }
    return () => {
      cancelled = true
    }
  }, [ready, info])

  if (error) {
    return (
      <div data-testid="print-page-error" className="p-6 text-sm text-neutral-600">
        {error}
      </div>
    )
  }
  if (!info || !order) {
    return (
      <div data-testid="print-page-loading" className="p-6 text-sm text-neutral-500">
        正在准备打印…
      </div>
    )
  }

  const target = info.docTarget
  const media = info.mediaId as PrintMediaId
  return (
    <div data-testid="print-page" data-print-target-page={target} className="bg-white print-doc">
      {/* 纸型规则只从介质矩阵来（本页不写 mm 字面量） */}
      <style>{printPageRule(media)}</style>
      {target === 'quotation' && <QuotationDoc order={order} printTarget="quotation" inline />}
      {target === 'sales' && <SalesDoc order={order} shipments={shipments} media={media} />}
      {target === 'processing' && processingOrder && (
        <ProcessingDoc order={order} processingOrder={processingOrder} printTarget="processing" inline />
      )}
      {target === 'labels' && processingOrder && (
        <TaskCardPrint
          processingOrderNo={processingOrder.processingOrderNo}
          customerName={processingOrder.customerName}
          positions={positions}
          items={processingOrder.items}
          printTarget="labels"
          inline
        />
      )}
      {/* washLabels 与订单详情页同一份映射（toWashLabelInputs）—— 水洗唛张数/内容口径一致；
          没派单（processingOrder 为空）时本页不出假纸，与详情页打印层一致 */}
      {target === 'labels' && washLabels.length === 0 && !processingOrder && (
        <div data-testid="print-page-empty" className="p-6 text-sm text-neutral-500">
          这张订单还没有可打印的水洗唛
        </div>
      )}
    </div>
  )
}
