'use client'

import { formatBusinessDate, formatBusinessDateTime } from '@/lib/timezone'
import { useEffect, useState, useCallback, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { Phone, MapPin, Star, ShoppingCart, Save } from 'lucide-react'
import { toast } from 'sonner'
import { BackButton, Button, Badge, SELECT_CONTROL, EmptyState } from '@/components/ui'
import ListLoadError from '@/components/common/ListLoadError'
import { useRouteId } from '@/lib/use-route-id'
import { customerApi } from '@/lib/api'
import type { CustomerDetail, CustomerOrder, CustomerChannel, CustomerDetailResponse } from '@/types'
import { CustomerChannelLabels } from '@/types'
import { logisticsCompaniesFor, logisticsCompanyType } from '@/lib/logistics'
import PaymentMethodField from '@/components/orders/PaymentMethodField'
import CustomerPaymentIdentitiesCard from '@/components/customers/CustomerPaymentIdentitiesCard'
import { paymentMethodNeedsRemark } from '@/lib/payment-method'
import { useOrderPaymentMethodOptions } from '@/lib/use-payment-method-options'
import { cn } from '@/lib/utils'

// —— 后端详情响应 → 前端平铺 CustomerDetail 字段映射 ——
// 后端 GET /api/admin/customers/{id} 返回 { id, profile, tags, orders, sessions }，
// profile 使用 wechatNickname / sourceChannel / agentNotes / registeredAt 等原始字段。
// 默认收货信息与常用物流（issue #4419 / #3984）原样透传，供「客户信息」卡片读写。
function mapCustomerDetail(detail: CustomerDetailResponse): CustomerDetail {
  const profile = detail.profile ?? {}
  return {
    id: detail.id,
    name: profile.wechatNickname,
    phone: profile.phone,
    channel: profile.sourceChannel as CustomerChannel,
    vipLevel: profile.vipLevel,
    remark: profile.agentNotes,
    lastActiveAt: profile.lastActiveAt,
    createdAt: profile.registeredAt,
    tags: detail.tags ?? [],
    orders: detail.orders ?? [],
    sessions: detail.sessions ?? [],
    defaultReceiverName: profile.defaultReceiverName,
    defaultReceiverPhone: profile.defaultReceiverPhone,
    defaultReceiverAddress: profile.defaultReceiverAddress,
    defaultLogisticsType: profile.defaultLogisticsType,
    defaultLogisticsCompany: profile.defaultLogisticsCompany,
    defaultPaymentMethod: profile.defaultPaymentMethod,
    defaultPaymentMethodRemark: profile.defaultPaymentMethodRemark,
    washLabelTitle: profile.washLabelTitle,
  }
}

/** 「收货信息」表单状态（客户默认收货地址 + 常用物流档案，issue #4419） */
interface ReceiverForm {
  name: string
  phone: string
  address: string
  logisticsType: string
  logisticsCompany: string
}

/** 字段中文名（仅用于「暂不支持清空」的提示文案，issue #4443） */
const RECEIVER_LABELS: Record<keyof ReceiverForm, string> = {
  name: '收货人姓名',
  phone: '收货人电话',
  address: '收货地址',
  logisticsType: '常用物流/快递',
  logisticsCompany: '常用物流/快递',
}

export default function CustomerDetailPage() {
  const router = useRouter()
  const id = useRouteId('id')

  const [customer, setCustomer] = useState<CustomerDetail | null>(null)
  const [loading, setLoading] = useState(true)
  /**
   * 读失败标记（issue #8057，「四态契约」③）：失败必须与「真不存在」「真的没有订单」分开：
   * 屏上给**常驻**失败面 + 重试出口。
   */
  const [loadError, setLoadError] = useState(false)
  const [remark, setRemark] = useState('')
  const [savingRemark, setSavingRemark] = useState(false)

  // 收货信息（客户默认收货地址 + 常用物流档案，issue #4419）
  const [receiver, setReceiver] = useState<ReceiverForm>({
    name: '', phone: '', address: '', logisticsType: 'express', logisticsCompany: '',
  })
  /** 常用物流/快递 = 单一承运商下拉（issue #10825）；历史自定义承运商值仍回显为一项 */
  const receiverCarrierOptions = useMemo(() => {
    // 全量候选（未指定类型 ⇒ 全量，issue #8079 收敛入口 / #10825 单一选择框）
    const names: string[] = logisticsCompaniesFor()
    return receiver.logisticsCompany && !names.includes(receiver.logisticsCompany)
      ? [...names, receiver.logisticsCompany]
      : names
  }, [receiver.logisticsCompany])
  // 服务端真值快照：判断「用户改了什么 / 清空了什么」的基准（issue #4443）
  const [receiverBaseline, setReceiverBaseline] = useState<ReceiverForm>({
    name: '', phone: '', address: '', logisticsType: 'express', logisticsCompany: '',
  })
  const [savingReceiver, setSavingReceiver] = useState(false)

  // 默认收款方式（#10465）：下单选客户时自动带出；置空 = 未指定（后端按空串清空）
  const [paymentMethod, setPaymentMethod] = useState('')
  const [paymentMethodRemark, setPaymentMethodRemark] = useState('')
  const [paymentBaseline, setPaymentBaseline] = useState({ method: '', remark: '' })
  const [savingPayment, setSavingPayment] = useState(false)
  const paymentHistory = useOrderPaymentMethodOptions()

  // 水洗唛抬头（#10797）：客户专属公司 title；留空 = 未配置（走单据抬头 → 企业名称）
  const [washLabelTitle, setWashLabelTitle] = useState('')
  const [washLabelTitleBaseline, setWashLabelTitleBaseline] = useState('')
  const [savingWashLabelTitle, setSavingWashLabelTitle] = useState(false)

  const loadCustomer = useCallback(async () => {
    if (!id) return
    setLoading(true)
    setLoadError(false)
    try {
      const detailRes = await customerApi.getCustomer(id)
      const detail = detailRes.data.data
      const mapped = mapCustomerDetail(detail)
      setCustomer(mapped)
      setRemark(mapped.remark || '')
      const loadedReceiver: ReceiverForm = {
        name: mapped.defaultReceiverName || '',
        phone: mapped.defaultReceiverPhone || '',
        address: mapped.defaultReceiverAddress || '',
        // 缺省 express 与 customer_profiles.default_logistics_type 的列默认值一致（V47）
        logisticsType: mapped.defaultLogisticsType || 'express',
        logisticsCompany: mapped.defaultLogisticsCompany || '',
      }
      setReceiver(loadedReceiver)
      setReceiverBaseline(loadedReceiver)
      const loadedPayment = {
        method: mapped.defaultPaymentMethod || '',
        remark: mapped.defaultPaymentMethodRemark || '',
      }
      setPaymentMethod(loadedPayment.method)
      setPaymentMethodRemark(loadedPayment.remark)
      setPaymentBaseline(loadedPayment)
      const loadedWashLabelTitle = mapped.washLabelTitle || ''
      setWashLabelTitle(loadedWashLabelTitle)
      setWashLabelTitleBaseline(loadedWashLabelTitle)
    } catch (error) {
      setLoadError(true)
      toast.error('加载客户信息失败')
      console.error('加载客户信息失败:', error)
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    loadCustomer()
  }, [loadCustomer])

  const handleSaveRemark = async () => {
    if (!customer) return
    setSavingRemark(true)
    try {
      await customerApi.updateCustomer(id, { remark })
      setCustomer({ ...customer, remark })
      toast.success('备注已保存')
    } catch (error) {
      toast.error('保存失败')
      console.error('保存备注失败:', error)
    } finally {
      setSavingRemark(false)
    }
  }

  // 保存收货信息 + 常用物流档案（issue #4419；**反馈口径**见 #4443）。
  // 后端 updateCustomer 是「非空拷贝」语义：空白**一律不覆盖**。
  // ⇒ 前端不得把「清空」报成成功：① 空白键不下发；② 清空了原本非空的字段时**明确告知不支持**，
  //    并把输入框恢复成服务端真值；③ 完全没改动时不报「已保存」。
  const handleSaveReceiver = async () => {
    if (!customer) return

    const changedKeys = (Object.keys(receiver) as (keyof ReceiverForm)[])
      .filter((k) => receiver[k] !== receiverBaseline[k])
    if (changedKeys.length === 0) {
      toast.info('收货信息没有改动')
      return
    }
    // 清空 = 后端不会执行 ⇒ 这些字段要恢复显示服务端真值，并如实告知
    const clearedKeys = changedKeys.filter((k) => receiver[k].trim() === '')
    const clearedLabel = clearedKeys.map((k) => RECEIVER_LABELS[k]).join('、')
    const commitReceiverState = () => {
      const next: ReceiverForm = { ...receiver }
      for (const k of clearedKeys) next[k] = receiverBaseline[k]
      setReceiver(next)
      setReceiverBaseline(next)
    }

    // 只有清空、没有可落库的改动 ⇒ 一个请求都不该发，更不能报成功
    if (clearedKeys.length === changedKeys.length) {
      toast.warning(`暂不支持清空：${clearedLabel}`)
      commitReceiverState()
      return
    }

    const payload = {
      defaultReceiverName: receiver.name.trim(),
      defaultReceiverPhone: receiver.phone.trim(),
      defaultReceiverAddress: receiver.address.trim(),
      defaultLogisticsType: receiver.logisticsType,
      defaultLogisticsCompany: receiver.logisticsCompany.trim(),
    }
    // 空白键不下发（下发也无效，只会让人以为已清空）
    const sendable: Partial<typeof payload> = Object.fromEntries(
      Object.entries(payload).filter(([, v]) => v !== ''),
    )

    setSavingReceiver(true)
    try {
      await customerApi.updateCustomer(id, sendable)
      setCustomer({ ...customer, ...sendable })
      commitReceiverState()
      if (clearedKeys.length > 0) {
        toast.warning(`已保存其余改动；暂不支持清空：${clearedLabel}`)
      } else {
        toast.success('收货信息已保存')
      }
    } catch (error) {
      toast.error('保存失败')
      console.error('保存收货信息失败:', error)
    } finally {
      setSavingReceiver(false)
    }
  }

  const handleSavePayment = async () => {
    if (!customer) return
    const remark = paymentMethodNeedsRemark(paymentMethod) ? paymentMethodRemark.trim() : ''
    if (paymentMethod === paymentBaseline.method && remark === paymentBaseline.remark) {
      toast.info('默认收款方式没有改动')
      return
    }
    setSavingPayment(true)
    try {
      // 空串是显式清空（后端三态：未传不改、空串清空）
      const payload = { defaultPaymentMethod: paymentMethod, defaultPaymentMethodRemark: remark }
      await customerApi.updateCustomer(id, payload)
      setCustomer({ ...customer, ...payload })
      setPaymentMethodRemark(remark)
      setPaymentBaseline({ method: paymentMethod, remark })
      toast.success(paymentMethod ? '默认收款方式已保存' : '默认收款方式已清空')
    } catch (error) {
      toast.error('保存默认收款方式失败')
      console.error('保存默认收款方式失败:', error)
    } finally {
      setSavingPayment(false)
    }
  }

  // 水洗唛抬头（#10797）：空串 = 清空（后端三态：未传不改、空串清空）
  // issue #10801：保存前校验空格 / 不可见字符 —— 命中直接拦下，不提交、不做静默 trim
  const handleSaveWashLabelTitle = async () => {
    if (!customer) return
    const next = washLabelTitle
    if (next === washLabelTitleBaseline) {
      toast.info('水洗唛抬头没有改动')
      return
    }
    if (/[\s\u200B-\u200D\uFEFF\u0000-\u001F\u007F]/.test(next)) {
      toast.error('水洗唛抬头不能包含空格或不可见字符，请去掉后再保存')
      return
    }
    setSavingWashLabelTitle(true)
    try {
      await customerApi.updateCustomer(id, { washLabelTitle: next })
      setCustomer({ ...customer, washLabelTitle: next })
      setWashLabelTitle(next)
      setWashLabelTitleBaseline(next)
      toast.success(next ? '水洗唛抬头已保存' : '水洗唛抬头已清空')
    } catch (error) {
      toast.error('保存水洗唛抬头失败')
      console.error('保存水洗唛抬头失败:', error)
    } finally {
      setSavingWashLabelTitle(false)
    }
  }

  const getChannelLabel = (channel: CustomerChannel | string | undefined) => {
    if (!channel) return ''
    return CustomerChannelLabels[channel as CustomerChannel] || String(channel)
  }

  const getOrderStatusLabel = (status: string) => {
    const map: Record<string, { label: string; variant: 'success' | 'warning' | 'info' | 'default' | 'error' }> = {
      pending: { label: '待确认', variant: 'warning' },
      confirmed: { label: '已确认', variant: 'info' },
      producing: { label: '生产中', variant: 'info' },
      completed: { label: '已完成', variant: 'success' },
      cancelled: { label: '已取消', variant: 'default' },
    }
    return map[status] || { label: status, variant: 'default' as const }
  }

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[400px]">
        <div className="flex items-center gap-2 text-neutral-500">
          <div className="w-5 h-5 border-2 border-primary-600 border-t-transparent rounded-full animate-spin" />
          加载中…
        </div>
      </div>
    )
  }

  if (!customer) {
    // 失败 ≠ 不存在（issue #8057）：没读到时**不许**印「客户不存在」这句事实性断言。
    if (loadError) {
      return (
        <div className="p-6 space-y-4">
          <ListLoadError
            testId="customer-detail-load-error"
            message="客户信息加载失败 —— 不是「客户不存在」，是没读到。请检查网络后重试。"
            onRetry={() => void loadCustomer()}
            retrying={loading}
          />
          <Button variant="secondary" onClick={() => router.push('/customers')}>返回客户列表</Button>
        </div>
      )
    }
    return (
      <div className="p-6 text-center text-neutral-500">
        <p>客户不存在</p>
        <Button variant="secondary" className="mt-4" onClick={() => router.back()}>返回</Button>
      </div>
    )
  }

  const initials = (customer.name || '?').slice(0, 1)
  const vipLevelNum = typeof customer.vipLevel === 'number'
    ? customer.vipLevel
    : (() => {
        const m = String(customer.vipLevel ?? '').toLowerCase().match(/(\d+)/)
        return m ? Number(m[1]) : 0
      })()

  return (
    <div className="p-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* 左侧主栏：客户信息与收货信息合并 + 订单历史 */}
        <div className="lg:col-span-2 space-y-4">
          {/* 客户信息与收货信息合并卡片 */}
          <div className="bg-white border border-neutral-200 rounded-lg p-6" data-testid="customer-info-card">
            <div className="flex items-center gap-2 mb-4">
              <BackButton label="返回客户列表" onClick={() => router.back()} />
              <h3 className="text-sm font-semibold text-neutral-900">客户信息</h3>
            </div>

            <div className="flex items-center gap-4 pb-4 border-b border-neutral-100">
              <div className="w-16 h-16 rounded-full bg-primary-500 flex items-center justify-center text-white text-2xl font-bold">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-neutral-900">{customer.name || '未知客户'}</h2>
                  <Badge variant="info">{getChannelLabel(customer.channel)}</Badge>
                  {vipLevelNum > 0 ? (
                    <span className="flex items-center gap-0.5">
                      {Array.from({ length: vipLevelNum }).map((_, i) => (
                        <Star key={i} className="w-4 h-4 fill-amber-400 text-amber-400" />
                      ))}
                    </span>
                  ) : (
                    <span className="text-xs text-neutral-400">普通客户</span>
                  )}
                </div>
                {customer.nickname && <p className="text-sm text-neutral-500">{customer.nickname}</p>}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-sm text-neutral-600">
                  <span className="flex items-center gap-1">
                    <Phone className="w-4 h-4 text-neutral-400" />
                    {customer.phone || '未填写'}
                  </span>
                  <span className="flex items-center gap-1 text-xs text-neutral-400">
                    <MapPin className="w-3.5 h-3.5" />
                    注册时间：{formatBusinessDate(customer.createdAt)}
                  </span>
                  <span className="text-xs text-neutral-400">
                    最后互动：{formatBusinessDateTime(customer.lastActiveAt)}
                  </span>
                </div>
              </div>
            </div>

            {/* 收货信息 + 常用物流档案（issue #4419）：客户默认收货地址与常用承运商，
                新增订单选客户时逐字带出（defaultReceiverAddress 优先），发货页带出常用物流。 */}
            <div className="pt-4" data-testid="receiver-card">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-neutral-900">收货信息</h3>
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="save-receiver"
                  onClick={handleSaveReceiver}
                  loading={savingReceiver}
                >
                  <Save className="w-3.5 h-3.5 mr-1" />
                  保存
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="text-xs text-neutral-500">收货人姓名</span>
                  <input
                    className="mt-1 w-full px-3 py-2 rounded border border-neutral-300 text-sm placeholder:text-neutral-400 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
                    placeholder="收货人姓名"
                    value={receiver.name}
                    onChange={(e) => setReceiver({ ...receiver, name: e.target.value })}
                  />
                </label>
                <label className="block">
                  <span className="text-xs text-neutral-500">收货人电话</span>
                  <input
                    className="mt-1 w-full px-3 py-2 rounded border border-neutral-300 text-sm placeholder:text-neutral-400 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
                    placeholder="收货人电话"
                    value={receiver.phone}
                    onChange={(e) => setReceiver({ ...receiver, phone: e.target.value })}
                  />
                </label>
                <label className="block sm:col-span-2">
                  <span className="text-xs text-neutral-500">收货地址</span>
                  <textarea
                    rows={2}
                    className="mt-1 w-full px-3 py-2 rounded border border-neutral-300 text-sm placeholder:text-neutral-400 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 resize-none"
                    placeholder="省市区 + 详细地址"
                    value={receiver.address}
                    onChange={(e) => setReceiver({ ...receiver, address: e.target.value })}
                  />
                </label>
                <label className="block">
                  <span className="text-xs text-neutral-500">常用物流/快递</span>
                  {/* 单一承运商下拉（issue #10825）：选项 = 「未指定」+ 承运商词表（`lib/logistics.ts`）——
                      选中承运商按其归属带出 `logisticsType`；历史自定义承运商值仍回显为一项。 */}
                  <select
                    data-testid="receiver-logistics"
                    aria-label="常用物流/快递"
                    className={cn(SELECT_CONTROL, 'mt-1', 'w-auto max-w-full')}
                    value={receiver.logisticsCompany}
                    onChange={(e) => {
                      const value = e.target.value
                      const type = logisticsCompanyType(value)
                      setReceiver({
                        ...receiver,
                        logisticsCompany: value,
                        logisticsType: type ?? receiver.logisticsType,
                      })
                    }}
                  >
                    <option value="">未指定</option>
                    {receiverCarrierOptions.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </div>

          {/* 订单历史 */}
          <div className="bg-white border border-neutral-200 rounded-lg">
            <div className="flex items-center gap-2 px-6 py-3 border-b border-neutral-200">
              <ShoppingCart className="w-4 h-4 text-neutral-500" />
              <h3 className="text-sm font-semibold text-neutral-900">订单历史</h3>
              <span className="text-xs bg-neutral-100 rounded-full px-2 py-0.5">{customer.orders?.length ?? 0}</span>
            </div>
            <div className="p-6">
              <div className="space-y-3">
                {(!customer.orders || customer.orders.length === 0) ? (
                  // 空态说清「为什么空 / 去哪建」（issue #8057 第 2 条）。
                  <EmptyState
                    icon="inbox"
                    testId="customer-orders-empty"
                    title="暂无订单记录"
                    description="这个客户还没有下过单 —— 在「订单管理」新建后，订单会自动归到这里。"
                  />
                ) : (
                  customer.orders.map((order) => {
                    const statusInfo = getOrderStatusLabel(order.status)
                    return (
                      <div key={order.id} className="flex items-center justify-between p-4 border border-neutral-100 rounded-lg hover:bg-neutral-50 transition-colors">
                        <div>
                          <div className="font-medium text-neutral-900">{order.orderNo || '-'}</div>
                          <div className="text-xs text-neutral-500 mt-1">
                            {order.createdAt ? formatBusinessDateTime(order.createdAt) || '-' : '-'}
                          </div>
                        </div>
                        <div className="flex items-center gap-4">
                          <span className="text-base font-semibold text-neutral-900">
                            ¥{(order.totalAmount ?? 0).toFixed(2)}
                          </span>
                          <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 右侧栏：付款偏好（收款方式 + 付款身份合并）、水洗唛抬头、备注 */}
        <div className="space-y-4">
          {/* 付款偏好（#10465 默认收款方式 + #10479 付款身份合并为一个模块） */}
          <div className="bg-white border border-neutral-200 rounded-lg p-6" data-testid="customer-payment-card">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-sm font-semibold text-neutral-900">付款偏好</h3>
                <p className="mt-0.5 text-xs text-neutral-500">新增订单选择该客户时自动带出，可在订单里修改</p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                data-testid="save-payment"
                onClick={handleSavePayment}
                loading={savingPayment}
              >
                <Save className="w-3.5 h-3.5 mr-1" />
                保存
              </Button>
            </div>
            <div className="max-w-sm">
              <PaymentMethodField
                idPrefix="customer-payment"
                paymentMethod={paymentMethod}
                onPaymentMethodChange={setPaymentMethod}
                paymentMethodRemark={paymentMethodRemark}
                onPaymentMethodRemarkChange={setPaymentMethodRemark}
                historyOptions={paymentHistory}
              />
            </div>
            <div className="mt-4 pt-4 border-t border-neutral-100">
              {/* 付款身份（#10479）：解决账单付款名与客户姓名不一致；维护一次后续自动匹配 */}
              <CustomerPaymentIdentitiesCard customerId={id} embedded />
            </div>
          </div>

          {/* 水洗唛抬头（#10797）：客户专属公司 title —— 打印水洗唛时直接替代企业名称；
              留空 = 未配置（走单据抬头 → 企业名称）。只影响水洗唛抬头行。 */}
          <div className="bg-white border border-neutral-200 rounded-lg p-6" data-testid="customer-wash-label-title-card">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-sm font-semibold text-neutral-900">水洗唛抬头</h3>
                <p className="mt-0.5 text-xs text-neutral-500">打印水洗唛时印在顶部的公司名称；留空则使用单据抬头</p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                data-testid="save-wash-label-title"
                onClick={handleSaveWashLabelTitle}
                loading={savingWashLabelTitle}
              >
                <Save className="w-3.5 h-3.5 mr-1" />
                保存
              </Button>
            </div>
            <div className="max-w-sm">
              <input
                data-testid="customer-wash-label-title"
                aria-label="水洗唛抬头"
                maxLength={64}
                className="w-full px-3 py-2 rounded border border-neutral-300 text-sm placeholder:text-neutral-400 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
                placeholder="留空则使用单据抬头"
                value={washLabelTitle}
                onChange={(e) => setWashLabelTitle(e.target.value)}
              />
            </div>
          </div>

          {/* 客户备注 */}
          <div className="bg-white border border-neutral-200 rounded-lg p-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-neutral-900">备注</h3>
              <Button size="sm" variant="ghost" data-testid="save-remark" onClick={handleSaveRemark} loading={savingRemark}>
                <Save className="w-3.5 h-3.5 mr-1" />
                保存
              </Button>
            </div>
            <textarea
              rows={4}
              className="w-full px-3 py-2 rounded border border-neutral-300 text-sm placeholder:text-neutral-400 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 resize-none"
              placeholder="添加客户备注..."
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
