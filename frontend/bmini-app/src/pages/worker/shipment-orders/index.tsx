/**
 * 工人**待出库单**列表（issue #7806 P1a）—— `/b/` 工人工作台新增的一条入口（只读）。
 *
 * ## 这一页回答什么
 *
 * 「车间今天能发哪些单」。数据源 = `GET /api/worker/shipment/orders`
 * （#7764 上线；`WorkerShipmentReadyService.listReadyOrders`）—— 服务端只回
 * **本单全部成品已打包入库 + 可发货状态**的订单，**列表按订单粒度**一行（多套不拆行），
 * 行内带收货信息与物流类型 / 公司；出库单预览另展示「成品帘详情」逐件列出入库标签号与仓位号
 * （issue #10122），列表与 50×70 打印纸面仍只保留订单级信息。
 *
 * ## 四条纪律（每条都有对应断言，见 `tests/worker-shipment-orders-page.test.tsx`）
 *
 * 1. 🔴 **前端不筛、不补算**：服务端给几行就渲染几行；列表套数只显示订单总套数，
 *    **不得**展示各套完工进度，也**不得**被前端丢掉；成品帘明细只来自服务端
 *    `finished_curtains`（issue #10122）——
 *    前端自己再筛一遍就是第二份出库口径（与 H5 `/w/` 那一份迟早分叉）。
 * 2. 🔴 **三态互斥、各有稳定 testID**：读取中 / 读不到（可重试）/ 没有单。
 *    「读不到」**不得**渲染成「暂无」—— 那是两个事实（前者可能只是网差，工人据此决定要不要等）。
 * 3. 🔴 **401 单独一态**：未登录 / 会话失效 ⇒ 引导去工人登录，不清商家态、不跳商家登录页
 *    （工人端点的 401 不是「商家会话过期」，见 `utils/request.ts` 的身份分流口径）。
 * 4. 🔴 **内部值不上屏**：物流类型只用 `logistics_type_label`（`express` / `logistics` 是内部值）；
 *    缺值一律 `—`（不印 0、不猜「快递」）。
 *
 * ## 边界（照实登记）
 *
 * - **成品出库单（一单一张，覆盖该订单全部套）预览 + 50×70 打印**（issue #8287）：行清单 = `utils/labels/shipLabel.ts`，
 *   与 H5 `/w/` 的 `buildShipLabelRows` **同源**（判据 `tests/ship-label-rows-parity.test.ts` 现取两侧实现比对）；
 *   打印走共享行式标签通道（小程序 BLE / 手持终端 / 浏览器蓝牙，经 `createPrintTransport`）。
 * - 本页**仍然不发货**（没有写入口）：发货的写路径在 H5 `/w/` 与端内「拍照发货」
 *   （`POST /api/worker/shipment/orders/{id}/ship`）；本页**不**新增第二条发货写路径。
 * - 列表没有关键词筛选 / 分页：服务端按最新在前截断并回 `scan.truncated`，本页只负责把它说出来。
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { Button, Text, View } from '@tarojs/components'
import { fetchCurrentWorker } from '../../../services/workerService'
import { completeOutboundOrder, listReadyShipmentOrders } from '../../../services/workerShipmentOrdersService'
import { newShipmentRequestId } from '../../../services/workerShipmentService'
import { confirmActionResult } from '../../../utils/adminConfirm'
import { SHIPMENT_ORDERS_WORKER_LOGIN_REQUIRED, WORKER_LOGIN_ROUTE } from '../../../utils/inbound/gaps'
import { clearWorkerSession, hasWorkerSession, type CurrentWorker } from '../../../utils/workerSession'
import { useWorkerReadyOnShow } from '../../../utils/useWorkerReadyOnShow'

const useDidShowSafe = typeof useDidShow === 'function' ? useDidShow : (_cb: () => void) => {}
import type {
  ReadyShipmentFinishedCurtain,
  ReadyShipmentOrder,
  ReadyShipmentOrdersPage,
} from '../../../services/workerShipmentOrdersService'
// 成品出库单（50×70）预览 / 打印：行清单与 `/w/` 同源；送打印只走共享入口（不在页面里碰 transport）。
import { buildShipLabelRows, shipLabelSpec } from '../../../utils/labels/shipLabel'
import { renderRowsLabel } from '../../../utils/labels/rowsLabel'
import { createH5CanvasFactory, SDK_UNAVAILABLE_HINT } from '../../../utils/inbound/labelPageKit'
import { printRowsLabel } from '../../../utils/inbound/labelPrint'
import { probePrintCapability } from '../../../utils/inbound/printCapability'
import { createPrintTransport } from '../../../utils/inbound/terminalTransport'
import { useFontScale } from '../../../hooks/useFontScale'
import { fontScaleClass } from '../../../utils/fontScale'
import './index.scss'
import { WorkerBackLink } from '../../../components/WorkerBackLink'
import { WorkerScanBar } from '../../../components/WorkerScanBar'
import PrivacyPopup from '../../../components/privacy/PrivacyPopup'

/** 缺值占位符（与 H5 发货页 / 发货单纸面同口径：**不是** 0、不是空串、不是「未知」）。 */
export const MISSING = '—'

/** 空态文案（含「怎么才会有单」——只说「没有」等于没说）。 */
export const EMPTY_HINT = '暂无待出库订单：全部成品打包入库后，这一单会自动出现在这里'

/** 读不到时的兜底文案（技术原文留在请求层，屏上只出现人话）。 */
export const READ_FAILED_HINT = '读取失败，请重试'

/** 页面上的四种状态（互斥）。 */
export type ShipmentOrdersPhase = 'loading' | 'error' | 'unauthorized' | 'ready'

/** 文本化：`null` / 空串 / 纯空白 ⇒ `—`（缺值不编造）。 */
export function textOrMissing(value: unknown): string {
  const text = value == null ? '' : String(value).trim()
  return text === '' ? MISSING : text
}

/**
 * 套数文案（**只读服务端读数**，订单粒度，不展示各套完工进度）。
 *
 * - `total` 有效 ⇒ `N 套`
 * - `total` 缺 / ≤0 ⇒ `—`
 */
export function setsText(order: ReadyShipmentOrder | null | undefined): string {
  const total = Number(order?.total_sets)
  if (!Number.isFinite(total) || total <= 0) return MISSING
  return `${total} 套`
}

/**
 * 成品帘详情标题（issue #10122）：套号 + 品名；缺值不编造。
 */
export function curtainTitle(item: ReadyShipmentFinishedCurtain | null | undefined): string {
  const setNo = item?.set_no == null ? '' : String(item.set_no).trim()
  const setIndex = Number(item?.set_index)
  const setText = setNo !== ''
    ? `第 ${setNo} 套`
    : (item?.set_index != null && Number.isFinite(setIndex) ? `第 ${setIndex} 套` : '')
  const productName = item?.product_name == null ? '' : String(item.product_name).trim()
  const optionName = item?.option_name == null ? '' : String(item.option_name).trim()
  const product = productName !== '' ? productName : optionName
  const parts = [setText, product].filter((part) => part !== '')
  return parts.length > 0 ? parts.join(' · ') : '成品帘'
}

/**
 * 物流类型一行：`物流类型标签 · 公司`；两侧都缺 ⇒ `—`（**不**回退成「快递」）。
 *
 * ⚠️ 用词是「物流类型」（= `logistics_type`，快递 / 物流专线），**不是**「物流方式」
 * （那是 `shippingMethod`：物流发货 / 无需物流）—— 两个列撞词会让工人读错行（issue #8071）。
 */
export function logisticsText(order: ReadyShipmentOrder | null | undefined): string {
  const parts = [order?.logistics_type_label, order?.logistics_company]
    .map((part) => (part == null ? '' : String(part).trim()))
    .filter((part) => part !== '')
  return parts.length > 0 ? parts.join(' · ') : MISSING
}

/** 一行订单卡（`data-testid` 逐字段带序号：判据按它定位，不按文案）。 */
function OrderRow({
  order,
  index,
  onPreview,
}: {
  order: ReadyShipmentOrder
  index: number
  onPreview: (order: ReadyShipmentOrder) => void
}) {
  return (
    <View className='shipment-orders__row' data-testid={`shipment-orders-row-${index}`}>
      <Text className='shipment-orders__no' data-testid={`shipment-orders-no-${index}`}>
        {textOrMissing(order.order_no)}
      </Text>
      <Text className='shipment-orders__line' data-testid={`shipment-orders-consignee-${index}`}>
        收货人：{textOrMissing(order.customer_name)}　电话：{textOrMissing(order.customer_phone)}
      </Text>
      <Text
        className='shipment-orders__line shipment-orders__addr'
        data-testid={`shipment-orders-address-${index}`}
      >
        地址：{textOrMissing(order.customer_address)}
      </Text>
      <Text className='shipment-orders__line' data-testid={`shipment-orders-logistics-${index}`}>
        物流类型：{logisticsText(order)}
      </Text>
      <Text className='shipment-orders__line' data-testid={`shipment-orders-sets-${index}`}>
        套数：{setsText(order)}
      </Text>
      <Button
        className='shipment-orders__label-open'
        data-testid={`shipment-orders-label-${index}`}
        onClick={() => onPreview(order)}
      >
        出库单
      </Button>
    </View>
  )
}

function LabelPreview({
  order,
  printCapability,
  printBusy,
  completeBusy,
  labelNotice,
  onPrint,
  onComplete,
  onClose,
}: {
  order: ReadyShipmentOrder
  printCapability: ReturnType<typeof probePrintCapability>
  printBusy: boolean
  completeBusy: boolean
  labelNotice: string
  onPrint: (order: ReadyShipmentOrder) => void
  onComplete: (order: ReadyShipmentOrder) => void
  onClose: () => void
}) {
  return (
        <View className='shipment-orders__label' data-testid='shipment-orders-label-preview'>
          <Text className='shipment-orders__label-title' data-testid='shipment-orders-label-title'>
            成品出库单 · {textOrMissing(order.order_no)}
          </Text>
          <View className='shipment-orders__label-rows' data-testid='shipment-orders-label-rows'>
            {buildShipLabelRows(order).map((row) => (
              <View key={row.key} className='shipment-orders__label-row'>
                <Text className='shipment-orders__label-key'>{row.label}</Text>
                <Text className='shipment-orders__label-value'>{row.value}</Text>
              </View>
            ))}
          </View>
          {order.finished_curtains && order.finished_curtains.length > 0 ? (
            <View className='shipment-orders__curtains' data-testid='shipment-orders-label-curtains'>
              <Text className='shipment-orders__curtains-title'>成品帘详情（含余料带回 / 绑带）</Text>
              {order.finished_curtains.map((item, index) => (
                <View
                  key={`curtain-${index}`}
                  className='shipment-orders__curtain-row'
                  data-testid={`shipment-orders-curtain-${index}`}
                >
                  <Text className='shipment-orders__curtain-title'>{curtainTitle(item)}</Text>
                  <Text
                    className='shipment-orders__curtain-line'
                    data-testid={`shipment-orders-curtain-inbound-${index}`}
                  >
                    入库标签号：{textOrMissing(item.inbound_no)}
                  </Text>
                  <Text
                    className='shipment-orders__curtain-line'
                    data-testid={`shipment-orders-curtain-bin-${index}`}
                  >
                    仓位号：{textOrMissing(item.bin_code)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          <Text className='shipment-orders__label-hint' data-testid='shipment-orders-label-capability'>
            {printCapability.ok ? printCapability.readyHint : printCapability.hint}
          </Text>
          <View className='shipment-orders__label-actions'>
            <Button
              className='shipment-orders__label-print'
              data-testid='shipment-orders-label-print'
              disabled={!printCapability.ok || printBusy ? true : undefined}
              onClick={() => {
                void onPrint(order)
              }}
            >
              {printBusy ? '打印中…' : '打印成品出库单（50×70）'}
            </Button>
            <Button
              className='shipment-orders__label-complete'
              data-testid='shipment-orders-label-complete'
              disabled={completeBusy ? true : undefined}
              onClick={() => {
                void onComplete(order)
              }}
            >
              {completeBusy ? '处理中…' : '出库完成'}
            </Button>
            <Button
              className='shipment-orders__label-close'
              data-testid='shipment-orders-label-close'
              onClick={onClose}
            >
              收起
            </Button>
          </View>
          {labelNotice ? (
            <Text className='shipment-orders__label-notice' data-testid='shipment-orders-label-notice'>
              {labelNotice}
            </Text>
          ) : null}
        </View>
  )
}

export default function WorkerShipmentOrdersPage() {
  const fontScale = useFontScale()
  /** 本机有没有工人身份（本地判据，只决定「去读」还是「先引导登录」） */
  useWorkerReadyOnShow()
  const workerReady = hasWorkerSession()
  const [worker, setWorker] = useState<CurrentWorker | null>(null)
  const [phase, setPhase] = useState<ShipmentOrdersPhase>(workerReady ? 'loading' : 'unauthorized')
  const [page, setPage] = useState<ReadyShipmentOrdersPage | null>(null)
  const [message, setMessage] = useState('')
  /** 正在预览 / 待打印的那张成品出库单（`null` = 收起） */
  const [labelOrder, setLabelOrder] = useState<ReadyShipmentOrder | null>(null)
  const [printBusy, setPrintBusy] = useState(false)
  const [completeBusy, setCompleteBusy] = useState(false)
  /** 同单重试复用同一个出库幂等键；成功后清掉。 */
  const completeRequestIdsRef = useRef<Record<string, string>>({})
  /** 弹确认框期间也要防重复进入（setState 尚未生效时）。 */
  const completeBusyRef = useRef(false)
  const [labelNotice, setLabelNotice] = useState('')

  const load = useCallback(async () => {
    if (!workerReady) {
      setPhase('unauthorized')
      return
    }
    setPhase('loading')
    setMessage('')
    const res = await listReadyShipmentOrders()
    if (res.success && res.data) {
      setPage(res.data)
      setPhase('ready')
      return
    }
    // 🔴 401 = 未登录 / 会话失效 ⇒ 只清本机工人身份并引导登录；
    //    **不**渲染成「读不到」或「没有单」（三种事实各有各的出口）。
    if (res.statusCode === 401) {
      clearWorkerSession()
      setWorker(null)
      setPhase('unauthorized')
      return
    }
    setMessage(res.message || READ_FAILED_HINT)
    setPhase('error')
  }, [workerReady])

  useEffect(() => {
    void load()
  }, [load])

  // 从其它页面发货 / 报工 / 报返工后返回本页时重读（weapp 页面栈不重挂）。
  useDidShowSafe(useCallback(() => {
    if (workerReady) void load()
  }, [workerReady, load]))

  useEffect(() => {
    if (!workerReady) return
    // 页头「当前工人」取自服务端（与工作台同源）；读不到不阻塞列表（列表才是本页的正事）
    void fetchCurrentWorker().then((res) => {
      if (res.success && res.data) setWorker(res.data)
    })
  }, [workerReady])

  const goWorkerLogin = useCallback(() => {
    Taro.navigateTo({ url: WORKER_LOGIN_ROUTE })
  }, [])

  /** 打印能力（动手前就说清本机能不能打）。 */
  const printCapability = useMemo(() => probePrintCapability(), [])

  const openLabel = useCallback((order: ReadyShipmentOrder) => {
    setLabelOrder(order)
    setLabelNotice('')
  }, [])

  const closeLabel = useCallback(() => {
    setLabelOrder(null)
    setLabelNotice('')
  }, [])

  /**
   * 打印成品出库单（50×70 整套出库单）。
   *
   * 行清单只取本行服务端字段；版面 / 渲染 / 送打印走共享件。打印本身不写库 ——
   * 出库写路径是预览里的「出库完成」按钮（issue #10135，`completeOutboundOrder`）。
   */
  const printShipLabel = useCallback(
    async (order: ReadyShipmentOrder) => {
      setLabelNotice('')
      if (!printCapability.ok) {
        setLabelNotice(printCapability.hint)
        return
      }
      setPrintBusy(true)
      try {
        const transport = await createPrintTransport()
        if (!transport) {
          setLabelNotice(SDK_UNAVAILABLE_HINT)
          return
        }
        const result = await printRowsLabel({
          capability: printCapability,
          transport,
          render: () => renderRowsLabel(shipLabelSpec(order), createH5CanvasFactory()),
        })
        setLabelNotice(result.ok ? `已送出打印（${result.transportLabel}）` : result.hint)
      } catch {
        // 通道加载 / 连接异常：给可行动文案，不把未捕获异常留给工人
        setLabelNotice(SDK_UNAVAILABLE_HINT)
      } finally {
        setPrintBusy(false)
      }
    },
    [printCapability],
  )

  /**
   * 整单出库完成（issue #10135）：成品出库单预览里的「出库完成」按钮。
   *
   * 成功 ⇒ 收起预览并重读待出库单（该单已不在列表里，因为订单已 shipped）。
   * 401 与列表读取同一口径：清本机工人身份并引导登录，不渲染成「失败」。
   */
  const completeOutbound = useCallback(
    async (order: ReadyShipmentOrder) => {
      if (completeBusy || completeBusyRef.current) return
      completeBusyRef.current = true
      setLabelNotice('')
      try {
        const orderId = order.order_id
        const outcome = await confirmActionResult(
          '确认出库完成',
          `订单 ${order.order_no || orderId}：成品出库、订单置为已发货，不可撤销`,
        )
        // 取消是工人的选择（静默）；弹窗失联必须说出来，且不得发写请求。
        if (outcome === 'cancelled') return
        if (outcome === 'failed') {
          setLabelNotice('出库完成没有提交：确认框没能弹出来，请再点一次。')
          return
        }
        if (!completeRequestIdsRef.current[orderId]) {
          completeRequestIdsRef.current[orderId] = newShipmentRequestId()
        }
        setCompleteBusy(true)
        const res = await completeOutboundOrder(orderId, completeRequestIdsRef.current[orderId])
        if (res.success) {
          delete completeRequestIdsRef.current[orderId]
          setLabelOrder(null)
          if (typeof Taro.showToast === 'function') {
            Taro.showToast({ title: '已出库完成', icon: 'success' })
          }
          await load()
          return
        }
        if (res.statusCode === 401) {
          delete completeRequestIdsRef.current[orderId]
          clearWorkerSession()
          setWorker(null)
          setLabelOrder(null)
          setPhase('unauthorized')
          return
        }
        setLabelNotice(res.message || '出库失败，请重试')
      } finally {
        completeBusyRef.current = false
        setCompleteBusy(false)
      }
    },
    [completeBusy, load],
  )

  const items = page?.items ?? []
  const count = items.length
  const truncated = page?.scan?.truncated === true

  return (
    <View className={`shipment-orders ${fontScaleClass(fontScale)}`}>
      <View className='shipment-orders__header'>
        <WorkerBackLink />
        <View className='shipment-orders__heading'>
          <Text className='shipment-orders__title'>待出库单</Text>
          {worker && phase !== 'unauthorized' ? (
            <Text className='shipment-orders__worker' data-testid='shipment-orders-worker'>
              当前工人：{textOrMissing(worker.worker_name)}
            </Text>
          ) : null}
        </View>
        <Button
          className='shipment-orders__refresh'
          data-testid='shipment-orders-refresh'
          onClick={() => {
            void load()
          }}
        >
          刷新
        </Button>
      </View>

      {phase === 'loading' ? (
        <View className='shipment-orders__notice' data-testid='shipment-orders-loading'>
          <Text className='shipment-orders__notice-text'>正在读取待出库单…</Text>
        </View>
      ) : null}

      {phase === 'unauthorized' ? (
        <View className='shipment-orders__gate' data-testid='shipment-orders-login-required'>
          <Text className='shipment-orders__gate-text'>{SHIPMENT_ORDERS_WORKER_LOGIN_REQUIRED}</Text>
          <Button
            className='shipment-orders__login'
            data-testid='shipment-orders-login'
            onClick={goWorkerLogin}
          >
            去登录工人身份
          </Button>
        </View>
      ) : null}

      {phase === 'error' ? (
        <View className='shipment-orders__notice' data-testid='shipment-orders-error'>
          <Text className='shipment-orders__notice-text'>{message || READ_FAILED_HINT}</Text>
          <Button
            className='shipment-orders__retry'
            data-testid='shipment-orders-retry'
            onClick={() => {
              void load()
            }}
          >
            重试
          </Button>
        </View>
      ) : null}

      {phase === 'ready' ? (
        <View className='shipment-orders__body'>
          <Text className='shipment-orders__count' data-testid='shipment-orders-count'>
            {/* issue #10071：出库判定不再只按「全部套已完工」，不再下这句结论。
                与 /w/ 发货页（`shipment.mjs` 的 countLine）逐字同口径。 */}
            {`待出库 ${count} 单`}
          </Text>
          {count === 0 ? (
            <View className='shipment-orders__notice' data-testid='shipment-orders-empty'>
              <Text className='shipment-orders__notice-text'>{EMPTY_HINT}</Text>
            </View>
          ) : (
            <View className='shipment-orders__list' data-testid='shipment-orders-list'>
              {items.map((order, index) => (
                <Fragment key={order.order_id || `row-${index}`}>
                  <OrderRow
                    order={order}
                    index={index}
                    onPreview={openLabel}
                  />
                  {labelOrder && labelOrder.order_id === order.order_id ? (
                    <LabelPreview
                      order={labelOrder}
                      printCapability={printCapability}
                      printBusy={printBusy}
                      completeBusy={completeBusy}
                      labelNotice={labelNotice}
                      onPrint={(o) => { void printShipLabel(o) }}
                      onComplete={(o) => { void completeOutbound(o) }}
                      onClose={closeLabel}
                    />
                  ) : null}
                </Fragment>
              ))}
            </View>
          )}
          {truncated ? (
            <Text className='shipment-orders__truncated' data-testid='shipment-orders-truncated'>
              还有更多单未列出，发完再来刷新
            </Text>
          ) : null}

        </View>
      ) : null}
      {/* 全局悬浮「扫一扫」（issue #10063） */}
      <WorkerScanBar />
      {/* 本页扫码会触发隐私接口（摄像头）⇒ 弹窗必须挂在本页 */}
      <PrivacyPopup />
    </View>
  )
}
