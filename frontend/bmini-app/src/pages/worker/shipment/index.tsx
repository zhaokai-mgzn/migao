/**
 * 工人**拍照发货**（issue #6761；2026-12-18 issue #10104 按真实现场重排）
 *
 * 一条链：**拍成品出库单 + 物流面单 → 识别订单号 / 货运单号 → 定位订单（带出收货与物流信息）
 * → 核对实发（数量 / 单位）→ 生成发货单 → 实发读面**。
 *
 * ## 现场事实（2026-12-18 用户两张实拍）
 *
 * 工人拍的是**成品出库单**（订单号 + 收货/物流信息）与**物流面单**（条码下的货运单号）。
 * 旧版识别面要求商品名称 / 数量 / 宽 / 高，但这些在两张纸上根本不存在 ⇒ 一墙「没认出来」；
 * 定位订单后只印内部 order_id，看不到订单的物流信息 —— 用户逐字「这完全不可用」。
 * 现在：
 * 1. 识别只认两张纸上真正有的两格：`order_no`（定位订单）与 `tracking_no`（货运单号）；
 * 2. 定位订单后调发货读面，把**订单既有**的收货人 / 电话 / 地址 / 物流类型 / 物流公司 /
 *    已有货运单号带出来，预填到可编辑表单（工人可改，不改也能直接提交）；
 * 3. 货运单号没识别到 / 订单里没有 ⇒ 留空并在输入框下方提示「请照物流面单手输」；
 * 4. 实发数量 / 单位永远由工人填（绝不从识别结果猜）；提交前缺项拦住。
 *
 * ## 四条既有纪律（都来自 #5648 已落码的口径，不放松）
 *
 * 1. **身份只由服务端解**：`X-Worker-Session-Id`；请求体里 `worker_id` / `worker_name` 一个字节都不进；
 * 2. **识别只是候选**：`value` 为 null / 空串的格子**留空**，并说清「这一格要手输」；
 * 3. **实发由人给**：数量/单位由工人填，缺了在提交前拦住（不白跑一次 422）；
 * 4. **幂等**：一次发货动作生成一把 `X-Client-Request-Id`，超时重发**复用同一把**。
 *
 * 身份分流照既有范式：**没有工人 session 就只渲染引导 + 去登录的按钮**，一个写入口都不渲染。
 */
import { useCallback, useRef, useState } from 'react'
import Taro from '@tarojs/taro'
import { Button, Image, Input, ScrollView, Text, View } from '@tarojs/components'
import { hasWorkerSession } from '../../../utils/workerSession'
import { useWorkerReadyOnShow } from '../../../utils/useWorkerReadyOnShow'
import {
  buildShipBody,
  buildShipmentItem,
  formatShippedTotals,
  prefillFromRecognition,
  recognizeShipment,
  postWorkerShipment,
  readWorkerShipment,
  newShipmentRequestId,
  LOGISTICS_TYPES,
  defaultLogisticsType,
  type LogisticsType,
  type ShipmentDraft,
  type ShipmentRecognition,
  type ShipmentView,
} from '../../../services/workerShipmentService'
import { uploadInboundPhotoSmart } from '../../../services/workerInboundService'
import { scanResolve } from '../../../services/productionService'
import { SHIPMENT_WORKER_LOGIN_REQUIRED, WORKER_LOGIN_ROUTE } from '../../../utils/inbound/gaps'
import { MAX_INBOUND_PHOTOS } from '../../../utils/inbound/recognizeFlow'
import type { PendingPhoto } from '../../../utils/inbound/barcodeDecode'
import '../../../styles/admin-surfaces.scss'
import { useFontScale } from '../../../hooks/useFontScale'
import { fontScaleClass } from '../../../utils/fontScale'
import './index.scss'
import { WorkerBackLink } from '../../../components/WorkerBackLink'
import { WorkerScanBar } from '../../../components/WorkerScanBar'
import PrivacyPopup from '../../../components/privacy/PrivacyPopup'

/** 物流单位三选一（与后端 `parseDetails` 的话术同名：米 / 套 / 件）。 */
const SHIPMENT_UNITS = ['米', '套', '件']

type Phase = 'photo' | 'review' | 'summary'

/** 缺值占位（与待出库单 / 成品出库单同口径：不编 0、不编默认值）。 */
function textOrDash(value?: string | null): string {
  const text = value == null ? '' : String(value).trim()
  return text === '' ? '—' : text
}

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: '待处理',
  confirmed: '已确认',
  producing: '生产中',
  packed: '已打包',
  shipped: '已发货',
  completed: '已完成',
  cancelled: '已取消',
}

export default function WorkerShipmentPage() {
  const fontScale = useFontScale()
  useWorkerReadyOnShow()
  const workerReady = hasWorkerSession()
  const [phase, setPhase] = useState<Phase>('photo')
  const [photos, setPhotos] = useState<PendingPhoto[]>([])
  const [photoUrls, setPhotoUrls] = useState<string[]>([])
  const [recognition, setRecognition] = useState<ShipmentRecognition | null>(null)
  const [draft, setDraft] = useState<ShipmentDraft | null>(null)
  const [orderId, setOrderId] = useState('')
  /** 定位订单后的发货读面（收货 / 物流信息；用于上屏与预填，不展示内部 id）。 */
  const [locatedOrder, setLocatedOrder] = useState<ShipmentView | null>(null)
  const [trackingNo, setTrackingNo] = useState('')
  const [company, setCompany] = useState('')
  /** 物流类型（issue #8071）：默认 `express`，定位到订单后按**订单已带的**值预选。 */
  const [logisticsType, setLogisticsType] = useState<LogisticsType>('express')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /** 提交动作的错误贴在「生成发货单」正上方（顶部横幅在长表单里会滚出视口）。 */
  const [submitError, setSubmitError] = useState('')
  const [view, setView] = useState<ShipmentView | null>(null)
  /** 幂等键：一次发货动作一把，重试**复用**（在 page 层持有 ⇒ 重渲染不换键）。 */
  const requestIdRef = useRef('')
  /** 幂等键对应的输入指纹：订单 / 数量 / 单位 / 运单号 / 物流 / 照片任一变化 ⇒ 换新键。 */
  const requestKeyRef = useRef('')
  const hasShipment = (view?.shipments ?? []).length > 0
  const trackingMissing = trackingNo.trim() === ''
  const orderNoMissing = String(draft?.orderNo || '').trim() === ''

  const onPick = useCallback(async () => {
    setError('')
    try {
      const res: any = await Taro.chooseImage({
        count: MAX_INBOUND_PHOTOS,
        sizeType: ['compressed'],
        sourceType: ['camera', 'album'],
      })
      const paths: string[] = res?.tempFilePaths || []
      const files: any[] = res?.tempFiles || []
      const picked: PendingPhoto[] = paths.map((path, index) => ({
        tempFilePath: path,
        file: files[index]?.originalFileObj || path,
      }))
      if (picked.length === 0) {
        setError('没能拿到照片（可能没授权相册/相机权限），请重试或换用手机浏览器打开。')
        return
      }
      setPhotos(picked.slice(0, MAX_INBOUND_PHOTOS))
      setPhotoUrls([])
    } catch {
      setError('没能拿到照片（可能没授权相册/相机权限），请重试或换用手机浏览器打开。')
    }
  }, [])

  /** 上传照片（**复用既有通道** `POST /api/worker/inbound/upload`）+ 识别订单号 / 货运单号 */
  const onRecognize = useCallback(async () => {
    setError('')
    setBusy(true)
    try {
      const urls: string[] = []
      for (const photo of photos) {
        const uploaded = await uploadInboundPhotoSmart(photo)
        if (!uploaded.success || !uploaded.data?.url) {
          throw new Error(uploaded.message || '照片上传失败')
        }
        urls.push(uploaded.data.url)
      }
      const res = await recognizeShipment(urls)
      if (!res.success || !res.data) throw new Error(res.message || '识别失败')
      setPhotoUrls(urls)
      setRecognition(res.data)
      const nextDraft = prefillFromRecognition(res.data.fields)
      setDraft(nextDraft)
      // 识别出的货运单号先填上（订单读面里没有时也有值；工人可改）
      setTrackingNo(nextDraft.trackingNo)
      setPhase('review')
    } catch (e: any) {
      setError(e?.message || '识别失败，请重试或手工录入')
    } finally {
      setBusy(false)
    }
  }, [photos])

  /** 用识别出的单号（或工人手输）走**既有读面**定位订单，并把订单的收货 / 物流信息带出来 */
  const onLocate = useCallback(async () => {
    setError('')
    const token = String(draft?.orderNo || '').trim()
    if (!token) {
      setError('请先填写订单号（识别不到就照成品出库单手输）。')
      return
    }
    setBusy(true)
    try {
      const res = await scanResolve(token)
      if (!res.success || !res.data?.order_id) {
        throw new Error(res.message || '没能定位到订单，请核对单号')
      }
      const locatedId = String(res.data.order_id)
      setOrderId(locatedId)
      // 订单读面同一份数据源（收货 / 物流类型 / 物流公司 / 已有运单号）：
      // 不预选就会把「物流专线」的单在屏上显示成快递 —— 工人顺手提交就记错了（issue #8071）。
      try {
        const detail = await readWorkerShipment(locatedId)
        if (detail.success && detail.data) {
          const data = detail.data
          setLocatedOrder(data)
          setLogisticsType(defaultLogisticsType(data))
          const detailCompany = String(data.logistics_company ?? '').trim()
          if (detailCompany) setCompany((prev) => (prev.trim() ? prev : detailCompany))
          const detailTracking = String(data.tracking_no ?? '').trim()
          if (detailTracking) setTrackingNo((prev) => (prev.trim() ? prev : detailTracking))
        } else {
          setLocatedOrder(null)
        }
      } catch {
        // 读不到订单信息不挡发货：订单号已定位，收货/物流信息由工人手填
        setLocatedOrder(null)
      }
    } catch (e: any) {
      setOrderId('')
      setLocatedOrder(null)
      setError(e?.message || '没能定位到订单，请核对单号')
    } finally {
      setBusy(false)
    }
  }, [draft])

  const onSubmit = useCallback(async () => {
    setError('')
    setSubmitError('')
    if (!orderId) {
      setSubmitError('请先「定位订单」—— 拿不到订单就不知道该发给谁。')
      return
    }
    const quantity = String(draft?.quantity || '').trim()
    const unit = String(draft?.unit || '').trim()
    if (!quantity || Number(quantity) <= 0) {
      setSubmitError('请填写实发数量（系统不替你猜）。')
      return
    }
    if (!unit) {
      setSubmitError('请选择实发单位（米 / 套 / 件）。')
      return
    }
    if (!trackingNo.trim()) {
      setSubmitError('请填写货运单号（没有单号的"发货"在车间不可核对）。')
      return
    }
    const body = buildShipBody({
      trackingNo: trackingNo.trim(),
      logisticsCompany: company.trim(),
      logisticsType,
      photoRefs: photoUrls,
      // 识别留痕**原样**随发货请求提交（识别本身不落库，服务端只存不算）
      recognition,
      items: [
        buildShipmentItem({
          productName: String(draft?.productName || '').trim() || null,
          shippedQuantity: quantity,
          unit,
        }),
      ],
    })
    // 同一次发货重试复用同一把键；改了订单/数量/单位/运单号/物流/照片后必须换新键
    // （否则首投已成功但响应丢失时，改单重发会被服务端回放旧单结果）。
    const requestKey = JSON.stringify([orderId, body])
    if (!requestIdRef.current || requestKeyRef.current !== requestKey) {
      requestIdRef.current = newShipmentRequestId()
      requestKeyRef.current = requestKey
    }
    setBusy(true)
    try {
      const res = await postWorkerShipment(orderId, body, requestIdRef.current)
      if (!res.success) throw new Error(res.message || '发货失败，请重试')
      const detail = await readWorkerShipment(orderId)
      setView(detail.success && detail.data ? detail.data : { status: 'shipped' })
      setPhase('summary')
    } catch (e: any) {
      setSubmitError(e?.message || '发货失败，请重试')
    } finally {
      setBusy(false)
    }
  }, [orderId, draft, trackingNo, company, logisticsType, photoUrls, recognition])


  /** 识别后重新拍照（issue #10315）：清掉这一轮识别结果，回到拍照步；不退出页面。 */
  const retakeShipmentPhotos = () => {
    if (busy) return
    setPhase('photo')
    setPhotos([])
    setPhotoUrls([])
    setRecognition(null)
    setDraft(null)
    setOrderId('')
    setLocatedOrder(null)
    setTrackingNo('')
    setCompany('')
    setLogisticsType('express')
    setView(null)
    setError('')
    setSubmitError('')
    requestIdRef.current = ''
    requestKeyRef.current = ''
  }

  if (!workerReady) {
    return (
      <View className={`admin-surface ${fontScaleClass(fontScale)}`} data-testid='worker-shipment-page'>
        <View className='admin-surface__header'>
          <WorkerBackLink />
          <Text className='admin-surface__title'>拍照发货</Text>
          <Text className='admin-surface__subtitle'>{SHIPMENT_WORKER_LOGIN_REQUIRED}</Text>
        </View>
        <View className='admin-surface__body' data-testid='shipment-login-required'>
          <View
            className='admin-action admin-action--gold'
            data-testid='shipment-go-worker-login'
            onClick={() => Taro.navigateTo({ url: WORKER_LOGIN_ROUTE })}
          >
            <Text>去登录工人身份</Text>
          </View>
        </View>
      </View>
    )
  }

  return (
    <ScrollView scrollY className={`admin-surface ${fontScaleClass(fontScale)}`} data-testid='worker-shipment-page'>
      <View className='admin-surface__header'>
        <WorkerBackLink />
        <Text className='admin-surface__title'>拍照发货</Text>
        <Text className='admin-surface__subtitle'>
          拍成品出库单和物流面单 → 定位订单 → 核对发货
        </Text>
      </View>

      <View className='admin-surface__body'>
        {error !== '' && (
          <View className='admin-notice' data-testid='shipment-error'>
            <Text className='admin-notice__text'>{error}</Text>
          </View>
        )}

        {phase === 'photo' && (
          <View className='admin-card' data-testid='shipment-step-photo'>
            <Text className='admin-card__title'>① 拍照识别</Text>
            <Text className='admin-card__meta'>
              拍两张：成品出库单（带订单号）和物流面单（带货运单号），不清楚可以补拍。
            </Text>
            <View className='admin-action' data-testid='shipment-pick' onClick={onPick}>
              <Text>拍照 / 选图（最多 {MAX_INBOUND_PHOTOS} 张）</Text>
            </View>
            <Text className='admin-card__meta' data-testid='shipment-photo-count'>
              已选 {photos.length} 张
            </Text>
            <View
              className={`admin-action admin-action--gold${busy || photos.length === 0 ? ' admin-action--disabled' : ''}`}
              data-testid='shipment-recognize'
              onClick={() => {
                if (busy || photos.length === 0) return
                onRecognize()
              }}
            >
              <Text>识别订单号和货运单号</Text>
            </View>
          </View>
        )}

        {phase === 'review' && draft && (
          <>
            <View className='admin-card' data-testid='shipment-review'>
              <Text className='admin-card__title'>② 定位订单</Text>
              <Text className='admin-card__label'>订单号</Text>
              <Input
                className='admin-input'
                data-testid='shipment-order-no'
                placeholder='订单号（识别不到就照出库单手输）'
                value={draft.orderNo}
                onInput={(e: any) => {
                  const value = e?.detail?.value ?? ''
                  setDraft((prev) => (prev ? { ...prev, orderNo: value } : prev))
                  // 订单号改了 ⇒ 之前定位的结果不再对应当前单号，清掉等重新定位
                  if (orderId && value !== draft.orderNo) {
                    setOrderId('')
                    setLocatedOrder(null)
                  }
                }}
              />
              {orderNoMissing && (
                <Text className='shipment-hint' data-testid='shipment-order-no-missing'>
                  没识别到订单号，请照成品出库单手输。
                </Text>
              )}
              <View
                className={`admin-action${busy ? ' admin-action--disabled' : ''}`}
                data-testid='shipment-locate'
                onClick={() => {
                  if (!busy) onLocate()
                }}
              >
                <Text>{busy ? '定位中…' : '定位订单'}</Text>
              </View>
              {orderId !== '' && (
                <View className='shipment-order-info' data-testid='shipment-located'>
                  <Text className='shipment-order-info__title'>
                    已定位订单：{locatedOrder?.order_no || draft.orderNo}
                  </Text>
                  {locatedOrder ? (
                    <>
                      <Text
                        className='shipment-order-info__line'
                        data-testid='shipment-located-consignee'
                      >
                        收货人：{textOrDash(locatedOrder.customer_name)}
                      </Text>
                      <Text className='shipment-order-info__line'>
                        电话：{textOrDash(locatedOrder.customer_phone)}
                      </Text>
                      <Text className='shipment-order-info__line shipment-order-info__addr'>
                        地址：{textOrDash(locatedOrder.customer_address)}
                      </Text>
                    </>
                  ) : (
                    <Text className='shipment-order-info__line'>
                      没读到订单信息，请手工填写下方物流信息。
                    </Text>
                  )}
                </View>
              )}
            </View>

            <View className='admin-card' data-testid='shipment-fields'>
              <Text className='admin-card__title'>③ 核对发货信息</Text>

              <Text className='admin-card__label'>商品名称（可不填）</Text>
              <Input
                className='admin-input'
                data-testid='shipment-product-name'
                placeholder='商品名称'
                value={draft.productName}
                onInput={(e: any) =>
                  setDraft((prev) => (prev ? { ...prev, productName: e?.detail?.value ?? '' } : prev))
                }
              />

              <Text className='admin-card__label'>实发数量（必填）</Text>
              <Input
                className='admin-input'
                data-testid='shipment-quantity'
                type='digit'
                placeholder='大于 0'
                value={draft.quantity}
                onInput={(e: any) =>
                  setDraft((prev) => (prev ? { ...prev, quantity: e?.detail?.value ?? '' } : prev))
                }
              />
              <Text className='admin-card__label'>实发单位（必选）</Text>
              <View className='shipment-choices'>
                {SHIPMENT_UNITS.map((unit) => (
                  <View
                    className={`shipment-choice${draft.unit === unit ? ' shipment-choice--active' : ''}`}
                    data-testid={`shipment-unit-${unit}`}
                    key={`unit-${unit}`}
                    onClick={() => setDraft((prev) => (prev ? { ...prev, unit } : prev))}
                  >
                    <Text>{unit}</Text>
                  </View>
                ))}
              </View>

              <Text className='admin-card__label'>物流类型</Text>
              <View className='shipment-choices'>
                {LOGISTICS_TYPES.map((option) => (
                  <View
                    className={`shipment-choice${logisticsType === option.value ? ' shipment-choice--active' : ''}`}
                    data-testid={`shipment-logistics-type-${option.value}`}
                    key={`logistics-type-${option.value}`}
                    onClick={() => setLogisticsType(option.value)}
                  >
                    <Text>{option.label}</Text>
                  </View>
                ))}
              </View>

              <Text className='admin-card__label'>物流公司</Text>
              <Input
                className='admin-input'
                data-testid='shipment-company'
                placeholder='物流公司 / 快递公司'
                value={company}
                onInput={(e: any) => setCompany(e?.detail?.value ?? '')}
              />

              <Text className='admin-card__label'>货运单号（必填）</Text>
              <Input
                className='admin-input'
                data-testid='shipment-tracking'
                placeholder='货运单号'
                value={trackingNo}
                onInput={(e: any) => setTrackingNo(e?.detail?.value ?? '')}
              />
              {trackingMissing && (
                <Text className='shipment-hint' data-testid='shipment-tracking-missing'>
                  {locatedOrder
                    ? '订单里没有货运单号，请照物流面单手输。'
                    : '没识别到货运单号，请照物流面单手输。'}
                </Text>
              )}

              {submitError !== '' && (
                <View className='admin-notice' data-testid='shipment-submit-error'>
                  <Text className='admin-notice__text'>{submitError}</Text>
                </View>
              )}
              <View
                className={`admin-action admin-action--gold${busy ? ' admin-action--disabled' : ''}`}
                data-testid='shipment-submit'
                onClick={() => {
                  if (!busy) onSubmit()
                }}
              >
                <Text>生成发货单</Text>
              </View>
            </View>
          </>
        )}

        {phase === 'review' && draft && (
          <View className='admin-action' data-testid='shipment-retake' onClick={retakeShipmentPhotos}>
            <Text>重新拍照</Text>
          </View>
        )}

        {phase === 'summary' && (
          <View className='admin-card' data-testid='shipment-summary'>
            <Text className='admin-card__title'>已提交发货</Text>
            <Text className='admin-card__meta'>订单状态：{ORDER_STATUS_LABELS[String(view?.status ?? '')] || view?.status || '—'}</Text>
            {hasShipment ? (
              <>
                <Text className='admin-card__totals' data-testid='shipment-totals'>
                  实发：{formatShippedTotals(view?.shipped_totals)}
                </Text>
                {(view?.finished_bins ?? []).length > 0 ? (
                  <Text className='admin-card__meta' data-testid='shipment-finished-bins'>
                    成品仓位：
                    {(view?.finished_bins ?? [])
                      .map((b) => b.bin_code || '—')
                      .filter((code, index, all) => all.indexOf(code) === index)
                      .join('、')}
                  </Text>
                ) : null}
                {(view?.shipments ?? []).map((row, index) => (
                  <View className='shipment-row' key={`shipment-${row.shipment_no || index}`}>
                    <Text className='shipment-row__title'>发货单 {row.shipment_no || '—'}</Text>
                    {(row.items ?? []).map((item, itemIndex) => (
                      <Text className='shipment-row__item' key={`item-${itemIndex}`}>
                        {item.product_name || '—'}：{item.shipped_quantity ?? '—'}
                        {item.unit || ''}
                      </Text>
                    ))}
                    <Text className='admin-card__meta'>
                      运单号：{row.tracking_no || '—'}　承运商：{row.logistics_company || '—'}
                    </Text>
                    <Text className='admin-card__meta'>
                      经手：{row.shipped_by || row.packed_by || '—'}　照片：
                      {(row.photo_refs ?? []).length} 张
                    </Text>
                    {row.unpacked_at ? (
                      <Text className='admin-card__meta'>
                        已撤销打包：{row.unpack_reason || '—'}（{row.unpacked_by || '—'}）
                      </Text>
                    ) : null}
                  </View>
                ))}
              </>
            ) : (
              // 读面没有发货单 ⇒ **不渲染空壳**（一块「实发：—」的面板只会让工人以为出错了）
              <Text className='admin-card__meta' data-testid='shipment-empty'>
                这次没有读到发货单，请让管理员在电脑端核对。
              </Text>
            )}
            {photoUrls.length > 0 && (
              <Image className='shipment-photo' src={photoUrls[0]} mode='widthFix' />
            )}
            <Button
              className='admin-action'
              data-testid='shipment-again'
              onClick={() => {
                setPhase('photo')
                setPhotos([])
                setPhotoUrls([])
                setRecognition(null)
                setDraft(null)
                setOrderId('')
                setLocatedOrder(null)
                setTrackingNo('')
                setCompany('')
                setLogisticsType('express')
                setView(null)
                setError('')
                requestIdRef.current = ''
                requestKeyRef.current = ''
              }}
            >
              再发一单
            </Button>
          </View>
        )}
      </View>
      {/* 全局悬浮「扫一扫」（issue #10063） */}
      <WorkerScanBar />
      {/* 微信隐私授权弹窗：本页会（直接或经工具模块）触发隐私接口，弹窗挂在本页才显示得出来 */}
      <PrivacyPopup />
    </ScrollView>
  )
}
