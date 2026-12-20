'use client'

/**
 * 「修改订单」弹窗（issue #5842；用户 2026-10-01 裁定「买家未付款的订单要允许修改」）。
 *
 * 入口 = 订单详情页（**仅「待付款」状态**显示按钮 —— 与后端
 * `OrderStatusTransitions.assertContentEditable` 同一口径：只有 pending 可改，
 * 其余状态后端 422）。可改三面：
 *
 * 1. **收货信息**（收货人 / 联系电话 / 收货地址）；
 * 2. **商品明细**（商品名 / 数量 / 单价 / 宽 / 高；可增删行）；
 * 3. **加工项**（每一行：加工项目录里勾选 + 19 项特殊选项）。
 *
 * ## 金额：本组件**只展示**，不提交
 *
 * 🔴 请求体里没有 `subtotal` / `totalAmount`（见 `OrderContentUpdateParams`）——
 * 金额一律由服务端按新明细 + 新加工项重算。页面上那行「商品金额合计」是**给人看的估算**
 * （Σ 数量 × 单价），**不是**订单应收（应收还含加工费），所以它逐字标着「以保存后系统计算为准」，
 * 命名也不叫「应收」——用界面上一个算不准的数冒充权威金额，正是本单要避免的那类静默错账。
 *
 * ## 加工项：只改「做哪些活」两键，其余原样带回
 *
 * `processingInfo` 里除了 `processingItems[]` / `specialOptions[]` 还住着工艺规格与算料输出
 * （`#4354`：它们逐键透传进加工单快照，是**固化真相**）⇒ 本组件**只重建这两个键**，
 * 其余键（含 `craftLineId` 樘窗组键、`processingMeters` 米数）原样带回去。
 * 原有加工项的 `quantity` / `id` 按名字保留（勾掉再加回来不会把数量重置），新勾的默认 1。
 *
 * ## 库存与状态
 *
 * 「待付款」单**尚未扣库存**（扣减在确认收款）⇒ 改明细不回滚库存，但服务端会按新明细
 * **重跑库存校验**（不足则 422，本弹窗把后端中文文案原样弹出，不吞、不改写）。
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { X, Plus, Trash2, Info, User, Phone, MapPin } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import Button from '@/components/ui/Button'
import Modal from '@/components/ui/Modal'
import DecimalInput, { useDecimalValidity } from '@/components/ui/DecimalInput'
import { customerApi, orderApi, processingItemApi } from '@/lib/api'
import { toastRequestError } from '@/lib/api-error'
import type { Customer, Order, OrderContentUpdateItem, ProcessingItem } from '@/types'
import OrderExtraOptions from './OrderExtraOptions'
import InstallRoomChips from './InstallRoomChips'
import { INSTALL_COMMUNITY_MAX_LENGTH, INSTALL_ROOM_MAX_LENGTH } from '@/lib/install-info'
import { LOGISTICS_TYPES, logisticsCompaniesFor } from '@/lib/logistics'

export interface EditOrderContentModalProps {
  open: boolean
  /** 当前订单（弹窗初值取自它；parent 保存成功后重新拉单） */
  order: Order
  onClose: () => void
  /** 保存成功（父页面据此重新拉单，让页面显示服务端真值） */
  onSaved: () => void
}

/** 一行可编辑明细（数字用字符串存 —— 输入框中途的 `2.` / 空串不能被 parseFloat 吃掉） */
interface EditableLine {
  key: string
  productId?: string
  productName: string
  quantity: string
  unitPrice: string
  width: string
  height: string
  /**
   * **安装位置**（issue #7856）：件级自由文本 —— 这一扇窗装在那户人家的哪个空间（主卧 / 阳台 …）。
   * 落点 = 该行 `processingInfo.installRoom`（**不是** item 一级字段：后端 DTO 没有它）；
   * 空 ⇒ **不落键**（写 `""` 会让下游读成「填过」）。
   */
  installRoom: string
  /** 加工项目录里勾选的名称 */
  processingNames: string[]
  /** 特殊选项（元/套那半） */
  specialOptions: string[]
  /**
   * 本行帘种（§4.2 `curtainType`）—— 布/纱派生键的**唯一**依据（issue #8007）。
   * 弹窗不改帘种，只把它原样喂给特殊选项选择器；缺省 = 布帘。
   */
  curtainType?: string
  /** 本行售卖方式（issue #10283）：'' = 未指定；bulk_cut 散剪 / full_roll 整卷 */
  sellingMethod: string
  /** 整卷数 / 每卷米数（issue #10283，字符串存以保留输入中途的空值） */
  rollCount: string
  rollLengthM: string
  /** 原样带回的加工项其它键（工艺规格 / 算料输出 / 樘窗组键 …） */
  rest: Record<string, unknown>
  /** 原有加工项的数量与目录 id（按名字索引，勾选态来回切不丢） */
  keptItems: Record<string, { id?: unknown; quantity?: unknown }>
}

let lineSeq = 0
function nextKey(): string {
  lineSeq += 1
  return `line-${lineSeq}`
}

function num(value: unknown): string {
  if (value === null || value === undefined || value === '') return ''
  const parsed = Number(value)
  return Number.isFinite(parsed) ? String(parsed) : ''
}

/** `processingInfo` 可能是对象（BaseMapper 路径）或 JSON 字符串（历史/自定义查询路径）⇒ 两种都认 */
function asInfo(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      // 解析不了 ⇒ 当作没有加工项信息（不猜）
    }
  }
  return {}
}

function namesOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((entry) => (entry && typeof entry === 'object' ? (entry as Record<string, unknown>).name : entry))
    .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
}

function toLine(item: NonNullable<Order['items']>[number]): EditableLine {
  const info = asInfo(item.processingInfo)
  const rawItems = Array.isArray(info.processingItems) ? (info.processingItems as unknown[]) : []
  const keptItems: Record<string, { id?: unknown; quantity?: unknown }> = {}
  rawItems.forEach((entry) => {
    if (!entry || typeof entry !== 'object') return
    const row = entry as Record<string, unknown>
    const name = typeof row.name === 'string' ? row.name : ''
    if (name) keptItems[name] = { id: row.id, quantity: row.quantity }
  })
  // 其余键原样带回（工艺规格 / 算料输出 / 樘窗组键 …）—— 只摘掉本组件重建的那两个键
  const rest: Record<string, unknown> = { ...info }
  delete rest.processingItems
  delete rest.specialOptions
  // 安装位置由**本组件的输入框**承载（初值取自这一行）⇒ 从「其余键」里摘掉，避免两处各写一份
  const installRoom = typeof info.installRoom === 'string' ? info.installRoom : ''
  delete rest.installRoom
  // 售卖方式（issue #10283）：列优先、历史单回落到 processingInfo.sellingMethod；由本行 select 承载
  const sellingMethod =
    (typeof item.sellingMethod === 'string' && item.sellingMethod) ||
    (typeof info.sellingMethod === 'string' ? info.sellingMethod : '')
  delete rest.sellingMethod
  return {
    key: nextKey(),
    productId: item.productId,
    productName: item.productName ?? '',
    quantity: num(item.quantity),
    unitPrice: num(item.unitPrice),
    width: num(item.width),
    height: num(item.height),
    installRoom,
    processingNames: namesOf(info.processingItems),
    specialOptions: namesOf(info.specialOptions),
    // 帘种住在 `processingInfo.curtainType`（写侧同口径；纱帘行显式写、主帘缺省即布帘）
    curtainType: typeof info.curtainType === 'string' && info.curtainType ? info.curtainType : undefined,
    sellingMethod,
    rollCount: num(item.rollCount),
    rollLengthM: num(item.rollLengthM),
    rest,
    keptItems,
  }
}

/** 一行 → 提交用的 `processingInfo`：只重建两键，其余原样带回；两个键都空且原本没有 ⇒ 不带该字段 */
function buildProcessingInfo(line: EditableLine): Record<string, unknown> | undefined {
  const installRoom = line.installRoom.trim()
  const nothingSelected = line.processingNames.length === 0 && line.specialOptions.length === 0
  if (nothingSelected && Object.keys(line.rest).length === 0 && !installRoom) return undefined
  const processingItems = line.processingNames.map((name) => {
    const kept = line.keptItems[name]
    const row: Record<string, unknown> = { name }
    if (kept?.id !== undefined && kept?.id !== null) row.id = kept.id
    const quantity = Number(kept?.quantity)
    row.quantity = Number.isFinite(quantity) && quantity > 0 ? quantity : 1
    return row
  })
  const info: Record<string, unknown> = { ...line.rest }
  if (processingItems.length > 0) info.processingItems = processingItems
  else delete info.processingItems
  if (line.specialOptions.length > 0) info.specialOptions = line.specialOptions
  else delete info.specialOptions
  // **安装位置**（issue #7856）：缺值 ⇒ 不落键（清空过的行也不留空串）
  if (installRoom) info.installRoom = installRoom
  else delete info.installRoom
  return Object.keys(info).length > 0 ? info : undefined
}

export default function EditOrderContentModal({ open, order, onClose, onSaved }: EditOrderContentModalProps) {
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerAddress, setCustomerAddress] = useState('')
  /**
   * **安装小区**（issue #7856）：订单级一个值 —— 帘子最终装进的那一户人家所在的小区。
   * 🔴 不是收货地址（货发给下单的窗帘店）。补录 / 改口就走这里（C 端允许先空、后补）。
   */
  const [installCommunity, setInstallCommunity] = useState('')
  const [discount, setDiscount] = useState('')
  const [actual, setActual] = useState('')
  /** 订单级可编辑字段（issue #10283：修改订单补齐全字段） */
  const [logisticsType, setLogisticsType] = useState('')
  const [logisticsCompany, setLogisticsCompany] = useState('')
  const [isUrgent, setIsUrgent] = useState(false)
  const [isOutsourced, setIsOutsourced] = useState(false)
  const [requiredDeliveryDate, setRequiredDeliveryDate] = useState('')
  const [remark, setRemark] = useState('')
  /** 选择客户弹窗（带出收货信息 + 常用物流；不写 userId，与新增订单页同口径） */
  const [customerModalOpen, setCustomerModalOpen] = useState(false)
  const [customerKeyword, setCustomerKeyword] = useState('')
  const [customerResults, setCustomerResults] = useState<Customer[]>([])
  const [customerSearchLoading, setCustomerSearchLoading] = useState(false)
  /** 涉钱 / 数量格是否都合法：`DecimalInput` 不回调非法值 ⇒ 保存必须一起禁用（否则提交的是上一个有效值） */
  const { track: trackValidity, hasInvalid } = useDecimalValidity()
  const [lines, setLines] = useState<EditableLine[]>([])
  const [catalog, setCatalog] = useState<ProcessingItem[]>([])
  const [catalogFailed, setCatalogFailed] = useState(false)
  const [saving, setSaving] = useState(false)

  // 打开时用订单真值初始化（**保留订单原值**：优惠/实收默认带出，服务端未传即沿用，
  // 这里显式带出是为了让商家看见"改完金额会校验哪两个数"）
  useEffect(() => {
    if (!open) return
    setCustomerName(order.customerName ?? '')
    setCustomerPhone(order.customerPhone ?? '')
    setCustomerAddress(order.customerAddress ?? '')
    setInstallCommunity(order.installCommunity ?? '')
    setDiscount(num(order.discountAmount ?? 0))
    setActual(num(order.actualAmount ?? 0))
    setLogisticsType(order.logisticsType ?? '')
    setLogisticsCompany(order.logisticsCompany ?? '')
    setIsUrgent(order.isUrgent === true)
    setIsOutsourced(order.isOutsourced === true)
    setRequiredDeliveryDate(order.requiredDeliveryDate ?? '')
    setRemark(order.remark ?? '')
    setCustomerModalOpen(false)
    setCustomerKeyword('')
    setCustomerResults([])
    setLines((order.items ?? []).map(toLine))
    setSaving(false)
  }, [open, order])

  // 客户搜索（复用 `customerApi.getCustomers`，与新增订单页同一读面）
  const searchCustomers = useCallback(async () => {
    setCustomerSearchLoading(true)
    try {
      const res = await customerApi.getCustomers({
        keyword: customerKeyword.trim() || undefined,
        page: 1,
        size: 30,
      })
      setCustomerResults(res.data?.data?.items || [])
    } catch (e) {
      toastRequestError(e, '搜索客户失败')
    } finally {
      setCustomerSearchLoading(false)
    }
  }, [customerKeyword])

  useEffect(() => {
    if (customerModalOpen) searchCustomers()
  }, [customerModalOpen, searchCustomers])

  /** 选中客户 ⇒ 带出收货信息 + 常用物流（仍可手动改；不写 userId —— 与新增页同口径） */
  const handlePickCustomer = (c: Customer) => {
    const name = c.defaultReceiverName || c.wechatNickname || c.name || c.nickname || ''
    const phone = c.defaultReceiverPhone || c.phone || ''
    const region = [c.regionProvince, c.regionCity, c.regionDistrict].filter(Boolean).join(' ')
    const address = c.defaultReceiverAddress || region
    if (name) setCustomerName(name)
    if (phone) setCustomerPhone(phone)
    if (address) setCustomerAddress(address)
    setLogisticsType(c.defaultLogisticsType ?? '')
    setLogisticsCompany(c.defaultLogisticsCompany ?? '')
    setCustomerModalOpen(false)
    setCustomerKeyword('')
    setCustomerResults([])
  }

  // 加工项目录（勾选项的来源）；取不到 ⇒ 显式提示且**不**让"勾选区"看起来是空的
  useEffect(() => {
    if (!open) return
    let alive = true
    ;(async () => {
      try {
        const res = await processingItemApi.getProcessingItems({ page: 1, size: 200 })
        if (!alive) return
        const items = res.data?.data?.items ?? []
        setCatalog(items)
        setCatalogFailed(false)
      } catch {
        if (!alive) return
        setCatalog([])
        setCatalogFailed(true)
      }
    })()
    return () => {
      alive = false
    }
  }, [open])

  // ESC 关闭 + 锁背景滚动（与 CloseOrderModal 同范式）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, saving])

  useEffect(() => {
    if (open) document.body.style.overflow = 'hidden'
    else document.body.style.overflow = ''
    return () => {
      document.body.style.overflow = ''
    }
  }, [open])

  const goodsTotal = useMemo(
    () =>
      lines.reduce((sum, line) => {
        const quantity = Number(line.quantity)
        const unitPrice = Number(line.unitPrice)
        if (!Number.isFinite(quantity) || !Number.isFinite(unitPrice)) return sum
        return sum + quantity * unitPrice
      }, 0),
    [lines],
  )

  const patchLine = useCallback((key: string, patch: Partial<EditableLine>) => {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, ...patch } : line)))
  }, [])

  const toggleProcessingName = useCallback((key: string, name: string, checked: boolean) => {
    setLines((prev) =>
      prev.map((line) => {
        if (line.key !== key) return line
        const next = checked
          ? Array.from(new Set([...line.processingNames, name]))
          : line.processingNames.filter((n) => n !== name)
        return { ...line, processingNames: next }
      }),
    )
  }, [])

  const addLine = useCallback(() => {
    setLines((prev) => [
      ...prev,
      {
        key: nextKey(),
        productName: '',
        quantity: '1',
        unitPrice: '',
        width: '',
        height: '',
        installRoom: '',
        processingNames: [],
        specialOptions: [],
        sellingMethod: '',
        rollCount: '',
        rollLengthM: '',
        rest: {},
        keptItems: {},
      },
    ])
  }, [])

  const removeLine = useCallback((key: string) => {
    setLines((prev) => prev.filter((line) => line.key !== key))
  }, [])

  const validate = (): string | null => {
    if (!customerName.trim()) return '请填写收货人'
    if (!/^1[3-9]\d{9}$/.test(customerPhone.trim())) return '请填写 11 位手机号'
    if (lines.length === 0) return '至少保留一行商品明细'
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      if (!line.productName.trim()) return `第 ${i + 1} 行请填写商品名称`
      const quantity = Number(line.quantity)
      if (!Number.isFinite(quantity) || quantity < 1) return `第 ${i + 1} 行的数量不能小于 1`
      const unitPrice = Number(line.unitPrice)
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) return `第 ${i + 1} 行的单价必须大于 0`
      if (line.rollCount !== '') {
        const rollCount = Number(line.rollCount)
        if (!Number.isInteger(rollCount) || rollCount < 0) return `第 ${i + 1} 行的卷数必须是非负整数`
      }
      if (line.rollLengthM !== '') {
        const rollLengthM = Number(line.rollLengthM)
        if (!Number.isFinite(rollLengthM) || rollLengthM <= 0) return `第 ${i + 1} 行的每卷米数必须大于 0`
      }
    }
    return null
  }

  const handleSubmit = async () => {
    const problem = validate()
    if (problem) {
      toast.error(problem)
      return
    }
    setSaving(true)
    try {
      const payload = {
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerAddress: customerAddress.trim(),
        // **安装小区**（issue #7856）：空串 = 显式清空（服务端「未传 ⇒ 沿用原值、空串 ⇒ 清空」）
        installCommunity: installCommunity.trim(),
        discountAmount: Number(discount || 0),
        actualAmount: Number(actual || 0),
        // 订单级全字段（issue #10283）：空串 = 显式清空；加急/外发是布尔真值
        logisticsType,
        logisticsCompany: logisticsCompany.trim(),
        isUrgent,
        isOutsourced,
        requiredDeliveryDate,
        remark: remark.trim(),
        items: lines.map<OrderContentUpdateItem>((line) => ({
          productId: line.productId,
          productName: line.productName.trim(),
          quantity: Number(line.quantity),
          unitPrice: Number(line.unitPrice),
          width: line.width === '' ? undefined : Number(line.width),
          height: line.height === '' ? undefined : Number(line.height),
          sellingMethod: line.sellingMethod || undefined,
          rollCount: line.rollCount === '' ? undefined : Number(line.rollCount),
          rollLengthM: line.rollLengthM === '' ? undefined : Number(line.rollLengthM),
          processingInfo: buildProcessingInfo(line),
        })),
      }
      await orderApi.updateOrderContent(order.id, payload)
      toast.success('订单已修改')
      onSaved()
    } catch (e) {
      // 后端中文文案原样弹出（状态不可改 / 库存不足 / 实收与应收不一致 …），不吞、不改写
      toastRequestError(e, '修改订单失败')
    } finally {
      setSaving(false)
    }
  }

  if (!open) return null

  return (
    <>
    <div className="fixed inset-0 z-50" data-testid="edit-order-content-modal">
      <div className="absolute inset-0 bg-black/45" onClick={saving ? undefined : onClose} />
      <div className="absolute inset-0 flex items-center justify-center p-4 overflow-y-auto">
        <div
          className="relative bg-white rounded-lg shadow-xl w-full max-w-[760px] my-6"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200">
            <h3 className="text-lg font-semibold text-neutral-900">修改订单</h3>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="p-1 text-neutral-400 hover:text-neutral-600 hover:bg-neutral-100 rounded transition-colors disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="px-6 py-5 space-y-6 max-h-[70vh] overflow-y-auto">
            {/* 收货信息 */}
            <section>
              <div className="flex items-center justify-between mb-3">
                <div className="text-sm font-medium text-neutral-900">收货信息</div>
                <button
                  type="button"
                  data-testid="edit-pick-customer"
                  onClick={() => setCustomerModalOpen(true)}
                  className="text-sm text-primary-600 hover:text-primary-700"
                >
                  选择客户
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm text-neutral-700">
                  收货人
                  <input
                    data-testid="edit-customer-name"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="text-sm text-neutral-700">
                  联系电话
                  <input
                    data-testid="edit-customer-phone"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="text-sm text-neutral-700 col-span-2">
                  收货地址
                  <input
                    data-testid="edit-customer-address"
                    value={customerAddress}
                    onChange={(e) => setCustomerAddress(e.target.value)}
                    className={inputClass}
                  />
                </label>
                {/* **安装小区**（issue #7856）：补录 / 改口入口 —— 与收货地址并排但**两个事实** */}
                <label className="text-sm text-neutral-700 col-span-2">
                  安装小区
                  <input
                    data-testid="edit-install-community"
                    maxLength={INSTALL_COMMUNITY_MAX_LENGTH}
                    value={installCommunity}
                    onChange={(e) => setInstallCommunity(e.target.value)}
                    className={inputClass}
                    placeholder="例：春江花园 3栋2单元（选填，随货打印给安装/分拣用）"
                  />
                </label>
              </div>
            </section>

            {/* 常用物流（issue #10283）：与新增订单页同一份词表（lib/logistics.ts） */}
            <section>
              <div className="text-sm font-medium text-neutral-900 mb-3">常用物流</div>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm text-neutral-700">
                  常用物流/快递
                  <select
                    data-testid="edit-logistics-type"
                    value={logisticsType}
                    onChange={(e) => setLogisticsType(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">未指定</option>
                    {LOGISTICS_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm text-neutral-700">
                  常用物流公司
                  <input
                    data-testid="edit-logistics-company"
                    list="edit-logistics-company-options"
                    value={logisticsCompany}
                    onChange={(e) => setLogisticsCompany(e.target.value)}
                    className={inputClass}
                    placeholder="如 四季安物流"
                  />
                  <datalist id="edit-logistics-company-options">
                    {logisticsCompaniesFor(logisticsType).map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </label>
              </div>
            </section>

            {/* 加急 / 外发加工 / 要求到货日（issue #10283；与 /urgency 通道同口径） */}
            <section>
              <div className="text-sm font-medium text-neutral-900 mb-3">加急 / 到货日</div>
              <div className="flex flex-wrap items-end gap-4">
                <div className="flex items-center gap-2 h-9">
                  <button
                    type="button"
                    role="switch"
                    data-testid="edit-urgent"
                    aria-checked={isUrgent}
                    aria-label="加急"
                    onClick={() => setIsUrgent((v) => !v)}
                    className={cn(
                      'inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors',
                      isUrgent ? 'bg-primary-600' : 'bg-neutral-300',
                    )}
                  >
                    <span
                      className={cn(
                        'ml-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform',
                        isUrgent && 'translate-x-4',
                      )}
                    />
                  </button>
                  <span className="text-sm text-neutral-700">加急（插队）</span>
                </div>
                <div className="flex items-center gap-2 h-9">
                  <button
                    type="button"
                    role="switch"
                    data-testid="edit-outsourced"
                    aria-checked={isOutsourced}
                    aria-label="外发加工"
                    onClick={() => setIsOutsourced((v) => !v)}
                    className={cn(
                      'inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors',
                      isOutsourced ? 'bg-primary-600' : 'bg-neutral-300',
                    )}
                  >
                    <span
                      className={cn(
                        'ml-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform',
                        isOutsourced && 'translate-x-4',
                      )}
                    />
                  </button>
                  <span className="text-sm text-neutral-700">外发加工</span>
                </div>
                <label className="text-sm text-neutral-700">
                  要求到货日
                  <input
                    type="date"
                    data-testid="edit-required-delivery-date"
                    value={requiredDeliveryDate}
                    onChange={(e) => setRequiredDeliveryDate(e.target.value)}
                    className={inputClass}
                  />
                </label>
              </div>
            </section>

            {/* 商品明细 */}
            <section>
              <div className="flex items-center justify-between mb-3">
                <div className="text-sm font-medium text-neutral-900">商品明细</div>
                <button
                  type="button"
                  data-testid="edit-add-line"
                  onClick={addLine}
                  className="inline-flex items-center gap-1 text-sm text-primary-600 hover:text-primary-700"
                >
                  <Plus className="w-4 h-4" />
                  添加一行
                </button>
              </div>
              <div className="space-y-4">
                {lines.map((line, index) => (
                  <div key={line.key} className="border border-neutral-200 rounded-lg p-3">
                    <div className="grid grid-cols-12 gap-2 items-end">
                      <label className="text-xs text-neutral-600 col-span-4">
                        商品名称
                        <input
                          data-testid={`edit-line-name-${index}`}
                          value={line.productName}
                          onChange={(e) => patchLine(line.key, { productName: e.target.value })}
                          className={inputClass}
                        />
                      </label>
                      <label className="text-xs text-neutral-600 col-span-2">
                        数量
                        {/* issue #8004：整数数量面 —— `type="number"` 会吞中间态；口径与话术仍由本页
                            `validate()`（「数量不能小于 1」）承担，不另造第二套 */}
                        <input
                          data-testid={`edit-line-quantity-${index}`}
                          type="text"
                          inputMode="numeric"
                          value={line.quantity}
                          onChange={(e) => patchLine(line.key, { quantity: e.target.value })}
                          className={inputClass}
                        />
                      </label>
                      <label className="text-xs text-neutral-600 col-span-2">
                        单价（元）
                        <DecimalInput
                          data-testid={`edit-line-price-${index}`}
                          field="单价"
                          min={0.01}
                          value={line.unitPrice}
                          onChange={(unitPrice) => patchLine(line.key, { unitPrice })}
                          onValidityChange={trackValidity}
                          className={inputClass}
                        />
                      </label>
                      <label className="text-xs text-neutral-600 col-span-1">
                        宽（米）
                        <input
                          value={line.width}
                          onChange={(e) => patchLine(line.key, { width: e.target.value })}
                          className={inputClass}
                        />
                      </label>
                      <label className="text-xs text-neutral-600 col-span-1">
                        高（米）
                        <input
                          value={line.height}
                          onChange={(e) => patchLine(line.key, { height: e.target.value })}
                          className={inputClass}
                        />
                      </label>
                      <div className="col-span-2 flex justify-end">
                        <button
                          type="button"
                          data-testid={`edit-remove-line-${index}`}
                          onClick={() => removeLine(line.key)}
                          disabled={lines.length === 1}
                          className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-red-600 disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          删除
                        </button>
                      </div>
                    </div>

                    {/* 售卖方式 / 整卷数 / 每卷米数（issue #10283）：与建单行同口径 */}
                    <div className="mt-2 grid grid-cols-12 gap-2 items-end">
                      <label className="text-xs text-neutral-600 col-span-4">
                        售卖方式
                        <select
                          data-testid={`edit-line-selling-method-${index}`}
                          value={line.sellingMethod}
                          onChange={(e) => patchLine(line.key, { sellingMethod: e.target.value })}
                          className={inputClass}
                        >
                          <option value="">未指定</option>
                          <option value="bulk_cut">散剪</option>
                          <option value="full_roll">整卷</option>
                        </select>
                      </label>
                      <label className="text-xs text-neutral-600 col-span-4">
                        卷数
                        <input
                          data-testid={`edit-line-roll-count-${index}`}
                          type="text"
                          inputMode="numeric"
                          value={line.rollCount}
                          onChange={(e) => patchLine(line.key, { rollCount: e.target.value })}
                          className={inputClass}
                          placeholder="留空自动分配"
                        />
                      </label>
                      <label className="text-xs text-neutral-600 col-span-4">
                        每卷米数
                        <input
                          data-testid={`edit-line-roll-length-${index}`}
                          type="text"
                          inputMode="decimal"
                          value={line.rollLengthM}
                          onChange={(e) => patchLine(line.key, { rollLengthM: e.target.value })}
                          className={inputClass}
                          placeholder="留空回落商品卷长"
                        />
                      </label>
                    </div>

                    {/* **安装位置**（issue #7856）：件级（一行 = 一扇窗）—— 这一扇窗装在哪。
                        🔴 不是部位 / 帘种；空 ⇒ 该行 `processingInfo.installRoom` 不落键。 */}
                    <div className="mt-3">
                      <label className="text-xs text-neutral-600">
                        安装位置
                        <input
                          data-testid={`edit-install-room-${index}`}
                          maxLength={INSTALL_ROOM_MAX_LENGTH}
                          value={line.installRoom}
                          onChange={(e) => patchLine(line.key, { installRoom: e.target.value })}
                          className={inputClass}
                          placeholder="主卧 / 阳台…（选填）"
                        />
                      </label>
                      <InstallRoomChips
                        value={line.installRoom}
                        onPick={(room) => patchLine(line.key, { installRoom: room })}
                      />
                    </div>

                    {/* 加工项 */}
                    <div className="mt-3 pt-3 border-t border-neutral-100">
                      <div className="text-xs text-neutral-600 mb-2">加工项</div>
                      {catalogFailed ? (
                        <div className="text-xs text-amber-600">
                          加工项目录未能加载，暂时无法修改加工项；商品与收货信息仍可保存
                        </div>
                      ) : catalog.length === 0 ? (
                        <div className="text-xs text-neutral-400">加工项目录为空</div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {catalog.map((entry) => {
                            const checked = line.processingNames.includes(entry.name)
                            return (
                              <label
                                key={entry.id}
                                className={cn(
                                  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs cursor-pointer',
                                  checked
                                    ? 'border-primary-500 bg-primary-50 text-primary-700'
                                    : 'border-neutral-200 text-neutral-600 hover:border-neutral-300',
                                )}
                              >
                                <input
                                  type="checkbox"
                                  data-testid={`edit-line-${index}-processing-${entry.name}`}
                                  checked={checked}
                                  onChange={(e) => toggleProcessingName(line.key, entry.name, e.target.checked)}
                                  className="w-3.5 h-3.5"
                                />
                                {entry.name}
                              </label>
                            )
                          })}
                        </div>
                      )}

                      <div className="mt-3">
                        <div className="text-xs text-neutral-600 mb-2">特殊选项</div>
                        <OrderExtraOptions
                          value={line.specialOptions}
                          curtainType={line.curtainType}
                          onChange={(next) => patchLine(line.key, { specialOptions: next })}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* 订单备注（issue #10283）：直接编辑整段文本（空串 = 清空） */}
            <section>
              <div className="text-sm font-medium text-neutral-900 mb-3">订单备注</div>
              <textarea
                data-testid="edit-remark"
                rows={3}
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                className={cn(inputClass, 'resize-y')}
                placeholder="可填写发货要求、特殊说明等（选填）"
              />
            </section>

            {/* 金额 */}
            <section>
              <div className="text-sm font-medium text-neutral-900 mb-3">金额</div>
              <div className="grid grid-cols-3 gap-3">
                <label className="text-sm text-neutral-700">
                  优惠金额（元）
                  <DecimalInput
                    data-testid="edit-discount"
                    field="优惠金额"
                    min={0}
                    value={discount}
                    onChange={setDiscount}
                    onValidityChange={trackValidity}
                    className={inputClass}
                  />
                </label>
                <label className="text-sm text-neutral-700">
                  实收款（元）
                  <DecimalInput
                    data-testid="edit-actual"
                    field="实收款"
                    min={0}
                    value={actual}
                    onChange={setActual}
                    onValidityChange={trackValidity}
                    className={inputClass}
                  />
                </label>
                <div className="text-sm text-neutral-700">
                  商品金额合计
                  <div className="mt-1.5 px-3 py-2 rounded border border-neutral-200 bg-neutral-50 text-neutral-700">
                    {goodsTotal.toFixed(2)} 元
                  </div>
                </div>
              </div>
              <div className="mt-3 flex items-start gap-2 text-xs text-neutral-500">
                <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <span>
                  订单应收与实收款由系统在保存时按新明细、新加工项重新计算（加工费按加工费组合取价）；
                  上面的「商品金额合计」只是商品部分的估算，以保存后系统计算为准。
                  实收款与应收（应收 − 优惠）不一致时无法保存。
                </span>
              </div>
            </section>
          </div>

          <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-neutral-200">
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              取消
            </Button>
            <Button data-testid="edit-submit" onClick={handleSubmit} loading={saving} disabled={hasInvalid}>
              保存
            </Button>
          </div>
        </div>
      </div>
    </div>

    {/* 选择客户（issue #10283）：选已有客户 ⇒ 带出收货信息 + 常用物流（仍可手动改） */}
    <Modal
      open={customerModalOpen}
      onClose={() => setCustomerModalOpen(false)}
      title="选择客户"
      width={560}
      footer={
        <Button variant="secondary" onClick={() => setCustomerModalOpen(false)}>
          关闭
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <input
            data-testid="edit-customer-keyword"
            placeholder="搜索客户姓名 / 手机号"
            value={customerKeyword}
            onChange={(e) => setCustomerKeyword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && searchCustomers()}
            className={inputClass}
          />
          <Button
            data-testid="edit-customer-search"
            onClick={searchCustomers}
            loading={customerSearchLoading}
            className="shrink-0"
          >
            搜索
          </Button>
        </div>
        <div className="max-h-[380px] overflow-y-auto -mx-2 px-2">
          {customerSearchLoading ? (
            <p className="text-center text-neutral-400 py-8 text-sm">加载中…</p>
          ) : customerResults.length === 0 ? (
            <p className="text-center text-neutral-400 py-8 text-sm">
              {customerKeyword ? '未找到相关客户，可关闭后手动填写收货信息' : '暂无可选客户'}
            </p>
          ) : (
            <div className="space-y-2">
              {customerResults.map((c) => {
                const name = c.defaultReceiverName || c.wechatNickname || c.name || c.nickname || '未命名客户'
                const region = [c.regionProvince, c.regionCity, c.regionDistrict].filter(Boolean).join(' ')
                return (
                  <button
                    key={c.id}
                    type="button"
                    data-testid={`edit-customer-option-${c.id}`}
                    onClick={() => handlePickCustomer(c)}
                    className="flex w-full items-center gap-3 p-3 rounded-lg border border-neutral-200 bg-white hover:border-primary-400 hover:bg-primary-50/40 transition-colors text-left"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-50 text-primary-600">
                      <User className="h-4 w-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-neutral-900 truncate">{name}</div>
                      <div className="text-xs text-neutral-400 mt-0.5 flex items-center gap-3">
                        {c.phone && (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3" />
                            {c.phone}
                          </span>
                        )}
                        {region && (
                          <span className="inline-flex items-center gap-1 truncate">
                            <MapPin className="w-3 h-3 shrink-0" />
                            {region}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
    </>
  )
}

const inputClass = cn(
  'mt-1.5 w-full px-3 py-2 text-sm rounded border border-neutral-300 bg-white',
  'focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15',
)
