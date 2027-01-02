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
 * 数据提交进 DOM + 字体就绪 + **纸面异步素材（收款码 + 图片）就绪** + 两帧之后置
 * `window.__MIGAO_PRINT_READY__ = true`；失败时把原因写进页面文本
 * （`data-testid="print-page-error"`），不白屏。
 *
 * 🔴 收款码（issue #9983）：`QuotationDoc` 的收款码走 axios（`settingsApi.getPaymentQrcodes`），
 * 而 axios 的 Bearer 取自 `useAuthStore.accessToken`。本页没有 cookie，短时效 token 原先只传给了
 * 本页自己的 `fetchJson` ⇒ 取码请求未带 Authorization ⇒ 401 ⇒ hook 按「无码」返回 ⇒ 报价单上
 * 整块消失。⇒ 解析到 token 后**先写进 store**，再取单据数据。并且就绪信号必须等码取回、
 * 图片已加载 —— PrintAsync 只截当时 DOM，不等就会打出「预览有码、纸上没码」。
 *
 * ⚠️ 本页在公开路由（`lib/auth-redirect.ts` 的 `PUBLIC_ROUTES` 有 `/print`）：
 * 打印站没有商家 cookie，AuthProvider 不执行会话恢复、401 也不会被跳登录页。
 */
import { useEffect, useMemo, useState } from 'react'
import { QuotationDoc, SalesDoc, ProcessingSalesDoc, ProcessingDoc } from '@/components/orders'
import TaskCardPrint from '@/components/production/TaskCardPrint'
import { useRouteId } from '@/lib/use-route-id'
import { toWashLabelInputs, washLabelCompanyTitle } from '@/lib/wash-label-content'
import { washLabelOptionGroupsFromCatalog } from '@/lib/option-catalog'
import type { SpecialOptionGroup } from '@/lib/api-option-catalog'
import { useAuthStore } from '@/store/auth'
// 单据抬头（issue #10373）：打印任务记录了本次所选抬头；打印页按它渲染企业名称 / 地址 / 电话
import { DocHeaderProvider } from '@/lib/doc-header-context'
import { PrintFieldsProvider } from '@/lib/print-fields-context'
import { pickDocHeader, type DocHeader } from '@/lib/doc-header'
import { printPageBoxMm, printPageRule, type PrintMediaId } from '@/lib/print-media'
import { isFabricOrder } from '@/lib/fabric-order'
import { PRINT_ASSET_WAIT_MS, PRINT_TARGET_SPECS, type PrintTarget } from '@/lib/print-doc'
import { loadPaymentQrcodesOnce, peekPaymentQrcodes } from '@/lib/use-payment-qrcodes'
import type { Order, ProcessingOrder, ProductionPosition, User } from '@/types'
import type { OrderShipmentRead } from '@/lib/sales-shipment'

interface PrintPageInfo {
  jobId: number
  docTarget: PrintTarget
  orderId: string
  mediaId: string
  printerName: string
  accessToken: string | null
  /** 本次打印所用的单据抬头 id（issue #10373）；null ⇒ 按默认抬头回落 */
  docHeaderId?: number | null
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

/** 等纸面图片加载完（load/error 都算结束）；超时不无限等，宁可出纸也不让页面卡死 */
function waitForImages(timeoutMs: number): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve()
  const images = Array.from(document.querySelectorAll<HTMLImageElement>('img'))
  if (images.length === 0) return Promise.resolve()
  const settled = Promise.all(
    images.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve()
            return
          }
          const done = () => resolve()
          img.addEventListener('load', done, { once: true })
          img.addEventListener('error', done, { once: true })
        })
    )
  ).then(() => undefined)
  return Promise.race([
    settled,
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ])
}

export default function PrintPage() {
  const token = useRouteId('token')
  const [info, setInfo] = useState<PrintPageInfo | null>(null)
  const [order, setOrder] = useState<Order | null>(null)
  const [shipments, setShipments] = useState<OrderShipmentRead | null>(null)
  const [processingOrder, setProcessingOrder] = useState<ProcessingOrder | null>(null)
  const [positions, setPositions] = useState<ProductionPosition[]>([])
  const [docHeaders, setDocHeaders] = useState<DocHeader[]>([])
  /** 生产设置 → 特殊选项（专属水洗唛类别）；读不到 ⇒ null ⇒ 回落内置口径 */
  const [optionCatalog, setOptionCatalog] = useState<SpecialOptionGroup[] | null>(null)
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
      // 🔴 短时效会话要进 axios 的登录态（issue #9983）：纸面里走 axios 的读面（收款码）靠它带
      // Authorization；只传给下面的 fetchJson 会让取码恒 401 ⇒ 纸上没有收款码。
      if (accessToken) {
        useAuthStore.setState({ accessToken })
      }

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

      const [orderData, shipmentData, operations, processing, headerData, catalogData] =
        await Promise.all([
          fetchJson<Order>(`/api/admin/orders/${pageInfo.orderId}`, accessToken),
          fetchJson<OrderShipmentRead>(`/api/admin/orders/${pageInfo.orderId}/shipments`, accessToken),
          fetchJson<{ positions?: ProductionPosition[] }>(
            `/api/admin/production/orders/${pageInfo.orderId}/operations`,
            accessToken,
          ),
          fetchJson<ProcessingOrder>(`/api/admin/processing-orders/${pageInfo.orderId}`, accessToken),
          fetchJson<DocHeader[]>('/api/admin/doc-headers', accessToken),
          // 专属水洗唛类别：打印站带短时效 token 读同一份租户配置；读不到 ⇒ 回落内置口径
          fetchJson<SpecialOptionGroup[]>(
            '/api/admin/production/special-options',
            accessToken,
          ),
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
      // 抬头读不到 / 任务没记抬头 ⇒ 空数组 ⇒ 纸面回落登录态企业名（不阻断打印）
      setDocHeaders(Array.isArray(headerData) ? headerData : [])
      setOptionCatalog(Array.isArray(catalogData) ? catalogData : null)
      setReady(true)
    })()
    return () => {
      alive = false
    }
  }, [token])

  const activeDocHeader = pickDocHeader(docHeaders, info?.docHeaderId ?? null)
  // 水洗唛显式选了公司抬头（#11017）：任务记了 docHeaderId ⇒ 该抬头优先于客户定制 title
  const washLabelDocHeader =
    info?.docTarget === 'labels' && info.docHeaderId != null
      ? docHeaders.find((header) => header.id === info.docHeaderId) ?? null
      : null
  const loginCompanyName = useAuthStore((state) => state.user?.tenantName?.trim() ?? '')
  // 水洗唛抬头：显式公司抬头 → 客户专属 title → 当前单据抬头 → 企业名称
  const companyName = washLabelDocHeader
    ? washLabelDocHeader.companyName?.trim() || loginCompanyName
    : washLabelCompanyTitle(order?.washLabelTitle, activeDocHeader?.companyName, loginCompanyName)
  const washLabelOptionGroups = useMemo(
    () => washLabelOptionGroupsFromCatalog(optionCatalog),
    [optionCatalog],
  )
  const washLabels = useMemo(
    () =>
      toWashLabelInputs({
        companyName,
        processingOrderNo: processingOrder?.processingOrderNo,
        customerName: processingOrder?.customerName ?? order?.customerName,
        positions,
        items: processingOrder?.items,
        // issue #10437：存量加工单快照没有 productCode，按 itemId 从订单明细 skuCode 补商品货号
        orderItems: order?.items,
        optionGroups: washLabelOptionGroups,
      }),
    [companyName, processingOrder, order?.customerName, order?.items, positions, washLabelOptionGroups],
  )

  // issue #11086：加工类型销售单只有针式一版 —— 老任务里带 A4 的也落到连续纸；
  // 布料单销售单完全不动（仍按任务里的纸型）。
  const fabricOrder = isFabricOrder(order?.items)
  const effectiveMedia: PrintMediaId = info
    ? info.docTarget === 'sales' && !fabricOrder
      ? PRINT_TARGET_SPECS.sales.media
      : (info.mediaId as PrintMediaId)
    : 'a4'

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
      box = printPageBoxMm(effectiveMedia)
    } catch {
      setError(`纸型 ${effectiveMedia} 没有登记版面尺寸，请在生意管家里换一种纸张后重试`)
      return
    }
    const twoFrames = () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
    const markReady = async () => {
      // 🔴 报价单的收款码是异步素材（issue #9983）：先等已发起的取码 Promise（上限同打印前
      // 等码的 PRINT_ASSET_WAIT_MS），再等它提交进 DOM（两帧）与图片真正加载完，最后才置就绪。
      // 不等的形态 = PrintAsync 截到「预览有码、纸上没码」的纸面。
      if (info.docTarget === 'quotation') {
        const pending = peekPaymentQrcodes() ?? loadPaymentQrcodesOnce()
        await Promise.race([
          pending.catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, PRINT_ASSET_WAIT_MS)),
        ])
        if (cancelled) return
        await twoFrames()
        if (cancelled) return
      }
      await waitForImages(PRINT_ASSET_WAIT_MS)
      if (cancelled) return
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await document.fonts.ready.catch(() => undefined)
        if (cancelled) return
      }
      await twoFrames()
      if (cancelled) return
      // 打印站读它来设 PrintAsync 的 PageWidth/PageHeight（纸型真值仍只在 print-media.json）
      ;(window as unknown as { __MIGAO_PRINT_SPEC__?: unknown }).__MIGAO_PRINT_SPEC__ = {
        mediaId: effectiveMedia,
        widthMm: box.widthMm,
        heightMm: box.heightMm,
      }
      ;(window as unknown as { __MIGAO_PRINT_READY__?: boolean }).__MIGAO_PRINT_READY__ = true
    }
    void markReady()
    return () => {
      cancelled = true
    }
  }, [ready, info, effectiveMedia])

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
  const media = effectiveMedia
  return (
    <DocHeaderProvider header={activeDocHeader}>
      <PrintFieldsProvider>
      <div data-testid="print-page" data-print-target-page={target} className="bg-white print-doc">
        {/* 纸型规则只从介质矩阵来（本页不写 mm 字面量） */}
        <style>{printPageRule(media)}</style>
        {target === 'quotation' && (
          <QuotationDoc order={order} processingOrder={processingOrder} printTarget="quotation" inline />
        )}
        {target === 'sales' &&
          (fabricOrder ? (
            <SalesDoc order={order} shipments={shipments} media={media} processingOrder={processingOrder} />
          ) : (
            <ProcessingSalesDoc
              order={order}
              processingOrder={processingOrder}
              printTarget="sales"
              inline
            />
          ))}
        {target === 'processing' && processingOrder && (
          <ProcessingDoc order={order} processingOrder={processingOrder} printTarget="processing" inline />
        )}
        {target === 'labels' && processingOrder && (
          <TaskCardPrint
            processingOrderNo={processingOrder.processingOrderNo}
            customerName={processingOrder.customerName}
            positions={positions}
            items={processingOrder.items}
            orderItems={order?.items}
            printTarget="labels"
            inline
            washLabelOptionGroups={washLabelOptionGroups}
            washLabelTitle={washLabelDocHeader ? '' : order?.washLabelTitle}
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
      </PrintFieldsProvider>
    </DocHeaderProvider>
  )
}
