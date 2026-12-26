/**
 * 销售订单列表 · 列的默认顺序 / 可自定义集合 / 本机偏好（issue #10303）。
 *
 * 口径：
 * - 默认顺序把「收货人信息」放到第 3 列（订单ID / 状态之后）—— 用户反馈要**一眼看到客户信息**。
 * - 订单ID（首列）、状态（第 2 列）、操作（末列，右缘冻结）固定显示、不可隐藏 / 移动。
 * - 偏好存 localStorage（与侧栏宽度 / 面板开合同一套 UI 偏好口径）：本机、本浏览器生效，
 *   换设备不同步。存储损坏 / 含已下线列名 ⇒ 归一化回默认，不白屏、不丢列。
 * - 这是**纯展示布局偏好**：不改接口、不改数据口径、不改任何业务字段。
 */
export type OrderColumnKey =
  | 'orderNo'
  | 'status'
  | 'customer'
  | 'urgent'
  | 'print'
  | 'products'
  | 'items'
  | 'totalAmount'
  | 'actualAmount'
  | 'createdAt'
  | 'creator'
  | 'deliveryDate'
  | 'remark'
  | 'actions'

/** 默认列序（收货人信息第 3 列；其余保持既有相对顺序）。 */
export const ORDER_COLUMN_ORDER: OrderColumnKey[] = [
  'orderNo',
  'status',
  'customer',
  'urgent',
  'print',
  'products',
  'items',
  'totalAmount',
  'actualAmount',
  'createdAt',
  'creator',
  'deliveryDate',
  'remark',
  'actions',
]

/** 固定在首部的列（不可隐藏、不可移动）。 */
export const FIXED_LEADING_COLUMN_KEYS: OrderColumnKey[] = ['orderNo', 'status']
/** 固定在末部的列（不可隐藏、不可移动）。 */
export const FIXED_TRAILING_COLUMN_KEYS: OrderColumnKey[] = ['actions']
/** 全部固定列。 */
export const FIXED_COLUMN_KEYS: OrderColumnKey[] = [
  ...FIXED_LEADING_COLUMN_KEYS,
  ...FIXED_TRAILING_COLUMN_KEYS,
]

/** 设置面板里展示的列名（与表头 / 业务叫法一致，不出现内部字段名）。 */
export const ORDER_COLUMN_LABELS: Record<OrderColumnKey, string> = {
  orderNo: '订单ID',
  status: '状态',
  customer: '收货人信息',
  urgent: '加急',
  print: '打印',
  products: '采购商品',
  items: '采购明细',
  totalAmount: '累计金额(元)',
  actualAmount: '实收款(元)',
  createdAt: '下单时间',
  creator: '制单人',
  deliveryDate: '交付日期',
  remark: '备注',
  actions: '操作',
}

export interface OrderColumnPrefs {
  /** 全量列序（固定列归一化后仍在首 / 末）。 */
  order: OrderColumnKey[]
  /** 被隐藏的列（只可能是可自定义列）。 */
  hidden: OrderColumnKey[]
}

export const ORDER_COLUMN_STORAGE_KEY = 'migao.orders.columns.v1' // gitleaks:allow — localStorage 键名，非凭据

export const DEFAULT_ORDER_COLUMN_PREFS: OrderColumnPrefs = {
  order: [...ORDER_COLUMN_ORDER],
  hidden: [],
}

function isOrderColumnKey(value: unknown): value is OrderColumnKey {
  return typeof value === 'string' && (ORDER_COLUMN_ORDER as string[]).includes(value)
}

const isCustomizable = (key: OrderColumnKey) => !FIXED_COLUMN_KEYS.includes(key)

/**
 * 把任意输入（localStorage 里的 JSON / 旧版本 / 手写坏数据）归一化成合法偏好：
 * - 固定列强制：订单ID / 状态在前，操作在末；固定列不可隐藏；
 * - 未知列名丢弃，缺失的列按默认序补回（不丢列）；
 * - hidden 去重、只保留可自定义列。
 */
export function normalizeOrderColumnPrefs(input: unknown): OrderColumnPrefs {
  const source = input && typeof input === 'object' ? (input as Partial<OrderColumnPrefs>) : {}
  const rawOrder = Array.isArray(source.order) ? source.order : []
  const seen = new Set<OrderColumnKey>()
  const middle: OrderColumnKey[] = []
  for (const raw of rawOrder) {
    if (!isOrderColumnKey(raw) || !isCustomizable(raw) || seen.has(raw)) continue
    seen.add(raw)
    middle.push(raw)
  }
  for (const key of ORDER_COLUMN_ORDER) {
    if (isCustomizable(key) && !seen.has(key)) middle.push(key)
  }
  const rawHidden = Array.isArray(source.hidden) ? source.hidden : []
  const hidden = Array.from(
    new Set(rawHidden.filter(isOrderColumnKey).filter(isCustomizable)),
  )
  return {
    order: [...FIXED_LEADING_COLUMN_KEYS, ...middle, ...FIXED_TRAILING_COLUMN_KEYS],
    hidden,
  }
}

/** 可自定义列（按当前偏好顺序）。 */
export function customizableOrderColumnKeys(prefs: OrderColumnPrefs): OrderColumnKey[] {
  return normalizeOrderColumnPrefs(prefs).order.filter(isCustomizable)
}

/** 可见列（按当前偏好顺序）—— 表头 / 数据格 / colSpan 共用这一份。 */
export function visibleOrderColumnKeys(prefs: OrderColumnPrefs): OrderColumnKey[] {
  const normalized = normalizeOrderColumnPrefs(prefs)
  return normalized.order.filter((key) => !normalized.hidden.includes(key))
}

function storageOf<T extends Pick<Storage, 'getItem'> | Pick<Storage, 'setItem'>>(
  storage?: T,
): T | Storage | undefined {
  if (storage) return storage
  if (typeof window === 'undefined') return undefined
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

/** 读本机偏好；无记录 / 解析失败 / 存储不可用 ⇒ 默认列序。 */
export function readOrderColumnPrefs(
  storage?: Pick<Storage, 'getItem'>,
): OrderColumnPrefs {
  const target = storageOf(storage)
  if (!target) return normalizeOrderColumnPrefs(null)
  try {
    const raw = target.getItem(ORDER_COLUMN_STORAGE_KEY)
    if (!raw) return normalizeOrderColumnPrefs(null)
    return normalizeOrderColumnPrefs(JSON.parse(raw))
  } catch {
    return normalizeOrderColumnPrefs(null)
  }
}

/** 写本机偏好（失败静默：存储不可用不能影响列表渲染）。 */
export function writeOrderColumnPrefs(
  prefs: OrderColumnPrefs,
  storage?: Pick<Storage, 'setItem'>,
): void {
  const target = storageOf(storage)
  if (!target) return
  try {
    target.setItem(ORDER_COLUMN_STORAGE_KEY, JSON.stringify(normalizeOrderColumnPrefs(prefs)))
  } catch {
    // 配额 / 隐私模式：偏好仅在本次会话内生效，不阻断页面
  }
}
