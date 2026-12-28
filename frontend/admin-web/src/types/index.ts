import type { PoolLine } from './production-pool'
// 通用 API 响应类型（后端统一格式：{success, data, error, requestId, timestamp}）
export interface ApiResponse<T = unknown> {
  success: boolean
  data: T
  error?: {
    code: string
    message: string
    details?: { field: string; message: string }[]
  }
  requestId?: string
  timestamp?: number
}

// 分页响应类型
export interface PageResponse<T> {
  items: T[]
  total: number
  page: number
  size: number
}

/**
 * 库存流水/台账一行（issue #6404 新增前端消费面；真值源 =
 * `backend/admin-api/src/main/java/com/migao/admin/entity/StockLedger.java`）。
 *
 * 一行 = **一次 SKU 级库存变更**（before → after）。数量与金额列服务端下发 `BigDecimal`
 * ⇒ 统一按 `string | null` 接（JSON 数字与字符串两种形态都见过）。
 *
 * 🔴 **NULL 的语义分两种，不许合并**：
 *   · `unitCost` / `costAmount` / `avgCostBefore` / `avgCostAfter` = **成本未知**（存量行全为 NULL，不伪造 0）；
 *   · 其余列 = 该行**没有这个值**。
 * 页面按两种语义分别渲染（`frontend/admin-web/src/lib/stock-ledger.ts`）。
 */
export interface StockLedgerEntry {
  id: number
  productId?: string | null
  skuId?: number | null
  skuCode?: string | null
  /** 变化量（正 = 入库/回补，负 = 出库/扣减），恒等于 afterQty − beforeQty */
  delta?: string | null
  beforeQty?: string | null
  afterQty?: string | null
  /** order / aftersales / manual / inbound（未知取值页面**原样显示**） */
  reason?: string | null
  /** 业务单据号：订单号 / 工单号 / 入库单号；手工调整为空 */
  refNo?: string | null
  note?: string | null
  unitCost?: string | null
  costAmount?: string | null
  avgCostBefore?: string | null
  avgCostAfter?: string | null
  operator?: string | null; operatorName?: string | null
  createdAt?: string | null
}

// 分页请求参数
export interface PageParams {
  page?: number
  size?: number
}

// 用户类型
export interface User {
  id: string
  username: string
  name: string
  nickname?: string
  email?: string
  phone?: string
  avatar?: string
  /** 岗位（员工档案，User 实体 position 字段；#3099 右上角用户卡片展示） */
  position?: string
  roles?: string[]
  permissions?: string[]
  menus?: MenuItem[]
  tenantId?: number
  tenantName?: string
  /** 企业 Logo（「企业基础信息」设置） */
  tenantLogo?: string
  /**
   * 员工账号用户名（issue #5485）。
   * ⚠️ 与 `username` 有意分开：员工列表里 `username` **仍是手机号**（未动），
   * 登录账号是 `employeeUsername`；只有 `GET /api/auth/me` 的 `username` 对员工才等于账号用户名。
   */
  employeeUsername?: string
  /** 首登强制改密标记（issue #5485 I4）：true ⇒ 只能访问改密/登出/读自己信息 */
  mustChangePassword?: boolean
  /** 身份类型：employee=员工 / admin=企业管理员 / super_admin=平台超管（#5485） */
  identityType?: string
  /**
   * 能力位（issue #5642 功能⑤）：能否唤出生意管家 —— **服务端单一真值**（`GET /api/auth/me` 下发）。
   * 🔴 前端**不得**自己判权限码：哪些码算管理员是服务端 `AdminGate` 的事，端侧只读这个布尔位
   * （⇒ 改一处即小程序端与 admin-web 两端同步）。`false` ⇒ 必须给「需要管理员授权」+ 可行动引导。
   */
  capabilities?: {
    mibaoChat?: boolean
    /**
     * 本租户是否**启用智能客服**（issue #5792 的可插拔开关）——
     * `true` ⇒ 经营看板渲染「AI 接待占比」等指标卡；`false`/缺省 ⇒ **不渲染**
     * （不是渲染成 0、不是空白占位）。判定真值在服务端（`AdminGate.tenantUsesAiService`），
     * 端侧**不自己判权限码**（与 `mibaoChat` 同一范式）。
     */
    aiService?: boolean
    /** 能否作废订单（issue #10182，管理员专用）—— 服务端 `AdminGate.hasAllAdminPermissionCodes` 单一真值；端侧只消费布尔位 */
    voidOrder?: boolean
  }
}

// 菜单项类型
export interface MenuItem {
  key: string
  name: string
  path: string
  children?: MenuItem[]
}

// 登录参数（issue #5485：旧的 `LoginParams` 已随 store 的 legacy `login()` 一并删除 ——
// 它的 `tenantId`/`tenantCode` 允许前端自行拼租户，正是「A 企业员工进到 B 企业」的形态。
// 员工登录现在只发 `{identifier, password}`，见 `authApi.employeeLogin`。）

// 登录响应
/**
 * 登录/改密响应内层用户（issue #5485）。
 *
 * 只列登录时真正下发的键 —— 不吃 `User` 的必填项（登录响应不含 permissions/menus，
 * 它们靠登录后的 `GET /api/auth/me` 补齐）。
 */
export interface LoginUser {
  id?: string | number
  nickname?: string
  /** 单一角色码（admin/operator/...） */
  role?: string
  roles?: string[]
  tenantId?: number
  tenantName?: string
  /** employee=员工（用户名@企业编码）/ admin=企业管理员 / super_admin=平台超管 */
  identityType?: string
  /** 首登强制改密：true ⇒ 前端**直接引导到改密页**，不要先进业务页再等 403 */
  mustChangePassword?: boolean
}

export interface LoginResponse {
  accessToken: string
  refreshToken: string
  expiresIn: number
  tokenType: string
  /** 登录用户（员工登录 / 短信登录 / 改密响应均下发；改密响应结构与登录一致） */
  user?: LoginUser
}

// Token 刷新响应
export interface RefreshTokenResponse {
  accessToken: string
  refreshToken?: string
  expiresIn: number
  tokenType: string
}

// 用户信息响应（GET /api/auth/me 直接返回 User）
export type UserInfoResponse = User

// 商品状态
export type ProductStatus = 'on_sale' | 'off_sale' | 'draft' | 'under_review'

// 计价方式
export type PricingType = 'per_meter' | 'per_piece' | 'fixed' | 'per_area'

export const PricingTypeLabels: Record<PricingType, string> = {
  per_meter: '按米',
  per_piece: '按片',
  fixed: '固定价',
  per_area: '按面积',
}

export const ProductStatusLabels: Record<ProductStatus, string> = {
  on_sale: '出售中',
  off_sale: '已下架',
  draft: '草稿',
  under_review: '审核中',
}

// 商品类型
export interface Product {
  id: string
  name: string
  sku?: string
  skuCode?: string
  brand?: string
  categoryId: string
  categoryName?: string
  description?: string
  pricingType?: PricingType
  price: number
  costPrice?: number
  unit: string
  stock?: number
  // SKU 总库存（后端聚合 SKU 库存得出，详情页优先展示）
  totalStock?: number
  status: ProductStatus
  images: string[]
  detailImages?: string[]
  specifications?: Record<string, string>
  // 在售颜色数量
  colorCount?: number
  // 累计销量
  salesCount?: number
  // 累计销售额
  salesAmount?: number
  // 最后编辑人
  editedBy?: string
  // 最后编辑时间
  editedAt?: string
  // 是否商家推荐（C 端「新品推荐」位展示依据）
  recommended?: boolean
  // 是否允许退货回补库存（issue #2991：窗帘行业定制退货不可再售，默认 false）
  allowReturnRestock?: boolean
  // 库存预警阈值
  stockWarningThreshold?: number
  // 库存扣减模式：兼容后端('on_order' | 'on_payment')与表单('on_place' | 'on_pay')两套枚举
  stockDeductionMode?: 'on_order' | 'on_payment' | 'on_place' | 'on_pay'
  // 计价单位（部分接口会单独返回）
  pricingUnit?: string
  // SKU 列表（详情接口返回）
  skus?: ProductSku[]
  // 商品颜色列表
  colors?: ProductColor[]
  // 售卖方式列表（**商品级基础属性**，不是 SKU 组合项）
  sellingMethods?: SellingMethod[]
  /**
   * 1 卷 = 多少米（**商品货号级基础参数**，可空）。
   *
   * 它是订单「优先整卷发货」的推算依据（买 100 米、1 卷 60 米 ⇒ 1 整卷 + 散剪 40 米）；
   * `null` / 缺省 = 未配置 ⇒ 订单侧不推算整卷分配。
   */
  rollLengthM?: number | null
  // 门幅列表
  doorWidths?: string[]
  createdAt?: string
  updatedAt?: string
}

// 商品列表查询参数
export interface ProductListParams extends PageParams {
  // 商品ID搜索
  productId?: string
  // 商品标题搜索
  name?: string
  // 关键词（保持兼容）
  keyword?: string
  // 商品货号搜索
  skuCode?: string
  // 分类过滤
  categoryId?: string
  // 状态过滤
  status?: ProductStatus | ''
  // 创建时间起始 (yyyy-MM-dd)
  createdFrom?: string
  // 创建时间截止 (yyyy-MM-dd)
  createdTo?: string
  // 库存低于此值的筛选（#1200 低库存跳转过滤）
  stockBelow?: number
  // 排序字段
  sortBy?: 'stock' | 'salesCount' | 'salesAmount' | 'createdAt'
  // 排序方向
  sortOrder?: 'asc' | 'desc'
}

// 批量操作请求
export interface BatchOperationRequest {
  productIds: string[]
}

// 批量操作响应
export interface BatchOperationResponse {
  success: number
  failed: number
  errors?: string[]
}

/**
 * 商品批量导入结果（issue #5154，对偶于后端 `ProductImportResult`）。
 *
 * **三桶口径**：每个数据行必落在「成功 / 失败 / 空白」之一，且
 * `total === successCount + failCount + blankRows` —— 这条恒等式就是「不静默跳过」的判据。
 * 页面上三数必须**同时**展示：只显示"成功 N 条"会把少导的行藏起来。
 */
export interface ProductImportResult {
  /** 数据行数（不含表头） */
  total: number
  /** 成功落库的数据行数 */
  successCount: number
  /** 失败的数据行数（= errors.length） */
  failCount: number
  /** 整行留空、既未导入也未报错的行数 */
  blankRows: number
  /** 新建的商品数（幂等重跑时为 0） */
  createdProducts: number
  /** 命中去重键（货号）后原地更新的商品数 */
  updatedProducts: number
  /** 逐行错误：行号 + 货号 + 可行动原因（后端原文，前端不改写） */
  errors: ProductImportRowError[]
}

/** 一行导入错误（可定位：行号 + 货号） */
export interface ProductImportRowError {
  /** Excel 行号（1-based，含表头 ⇒ 表头是 1，第一条数据是 2） */
  row: number
  /** 该行货号（该行缺货号时为空，此时靠行号定位） */
  skuCode?: string | null
  message: string
}

// 商品表单数据
// 库存扣减模式
export type StockDeductionMode = 'on_place' | 'on_pay'

export interface ProductFormData {
  name: string
  sku?: string
  skuCode?: string
  brand?: string
  categoryId: string
  description?: string
  pricingType?: PricingType
  price: number
  costPrice?: number
  unit: string
  stockDeductionMode?: StockDeductionMode
  // 是否允许退货回补库存（issue #2991：窗帘行业定制退货不可再售，默认 false）
  allowReturnRestock?: boolean
  status: ProductStatus
  images: string[]
  detailImages?: string[]
  specifications?: Record<string, string>
  colors?: ProductColor[]
  // 售卖方式（商品级基础属性）与 1 卷米数（商品货号级基础参数）—— 都在请求体**顶层**
  sellingMethods?: SellingMethod[]
  rollLengthM?: number | null
  doorWidths?: string[]
  skus?: ProductSku[]
}

// 分类类型
export interface Category {
  id: string
  name: string
  parentId?: string
  sort?: number
  children?: Category[]
}

// 分类表单数据（issue #2905：仅名称；顺序通过上移/下移调整，不再提交 sort/parentId）
export interface CategoryFormData {
  name: string
}

// 加工项状态
export type ProcessingItemStatus = 'active' | 'inactive'

// 加工项类型
//
// issue #4882（用户裁定）：加工项的**单价**（`unitPrice` 及 legacy 别名 `basePrice`）与
// **计价方式**（`pricingMethod` / 独立的 `PricingMethod` 联合类型）整体退场 —— 加工项只是
// 「有哪些加工服务」的目录，它的价由「加工费组合」（`processing_fee_combinations`，元/米）决定。
export interface ProcessingItem {
  id: string
  name: string
  categoryId: string
  categoryName?: string
  unit: string
  status: ProcessingItemStatus
  /**
   * 该加工项**显式声明**的工艺（V78 的 `processing_items.craft_hint`，后端 `ProcessingItemResponse.craftHint`）。
   *
   * issue #4566（用户 2026-09-19 裁定「工艺…直接通过加工项来勾选」）：下单页的工艺维**从这里派生**
   * —— 目录里只有 5 个工艺项带它（`打孔`/`韩褶`→韩褶/`韩定+S钩`→韩褶/`穿杆`/`平幔`），其余为 `null`。
   */
  craftHint?: string | null
  pricingRules?: Record<string, unknown>
  options?: Record<string, unknown>[]
  description?: string
  minQuantity?: number
  maxQuantity?: number
  processingDays?: number
  aiRecommended?: boolean
  createdAt?: string
  updatedAt?: string
}

// 加工项列表查询参数
export interface ProcessingItemListParams extends PageParams {
  keyword?: string
  categoryId?: string
}

// 加工项表单数据（issue #4882：只提交名称 / 分类 / 单位；单价与计价方式已退场）
export interface ProcessingItemFormData {
  name: string
  categoryId: string
  unit?: string
  status?: ProcessingItemStatus
  description?: string
  options?: Record<string, unknown>[]
  minQuantity?: number
  maxQuantity?: number
  processingDays?: number
  aiRecommended?: boolean
}

// 加工分类类型
export interface ProcessingCategory {
  id: string
  name: string
  description?: string
  sort?: number
}

// 加工分类表单数据
export interface ProcessingCategoryFormData {
  name: string
  description?: string
  sort?: number
}

// ===== LLM WIKI 知识卡片（issue #3051，替代 RAG 文档模型）=====
// 知识卡片状态（三端一致：Java KnowledgeCard.status = TS KnowledgeCardStatus = Agent 检索过滤条件）
export type KnowledgeCardStatus = 'draft' | 'pending_review' | 'published' | 'archived'

// 知识卡片来源（template/conversation/document/manual）
// 商品派生（product，#3083）/加工项派生（config，#3085）能力已移除且存量数据已清理（#3087），从枚举移除
export type KnowledgeCardSource = 'template' | 'conversation' | 'document' | 'manual'

// 知识卡片分类（faq/product/measure/aftersale/config）
export type KnowledgeCardCategory = 'faq' | 'product' | 'measure' | 'aftersale' | 'config'

// 知识卡片
export interface KnowledgeCard {
  id: string
  tenantId?: number
  title: string
  category?: KnowledgeCardCategory | string
  industry?: string
  sourceType: KnowledgeCardSource
  sourceRef?: string
  question?: string
  answer: string
  keywords?: string
  applyProducts?: string | null
  variables?: string | null
  status: KnowledgeCardStatus
  version: number
  reviewNote?: string
  createdBy?: string
  reviewedBy?: string
  reviewedAt?: string
  createdAt: string
  updatedAt: string
}

// 知识提炼候选（AI 提炼 → 待确认队列，issue #3051 P5）
export interface KnowledgeCandidate {
  id: string
  tenantId?: number
  sourceType: 'conversation' | 'document' | 'product' | 'config'
  sourceRef?: string
  suggestedTitle: string
  suggestedAnswer: string
  suggestedCategory?: string
  suggestedKeywords?: string
  confidence?: number | string
  evidence?: string
  status: 'pending' | 'adopted' | 'edited' | 'rejected'
  statusNote?: string
  reviewedAt?: string
  createdAt: string
}

// 行业模板（平台预置资产，issue #3051 P3）
export interface KnowledgeTemplateInfo {
  templateId: string
  industry: string
  name: string
  version: number
  description?: string
  entryCount: number
}

// 知识卡片列表查询参数
export interface KnowledgeCardListParams extends PageParams {
  keyword?: string
  category?: string
  sourceType?: string
  status?: KnowledgeCardStatus | string
}

// ===== 订单状态 =====
// 🔴 后端取值不在本文件手写（issue #8198 P2-2b）：唯一源 = Java `OrderStatusTransitions` → 生成物
// `order-status.generated.ts`。改源后跑 `python3 scripts/order_status_codegen.py --write`。
import { ORDER_STATUS_LABELS, ORDER_STATUS_VALUES, type CanonicalOrderStatus } from './order-status.generated'

// 前端展示口径（UI 侧词汇，不是后端取值）
export type OrderStatus = 'pending_payment' | 'pending_shipment' | 'shipped' | 'completed' | 'closed' | 'refund'

/** 后端实际订单状态（数据库存储值）：取自生成物；有意排除 `packed`（补上 = 行为变更，须单独裁定）。 */
export type BackendOrderStatus = Exclude<CanonicalOrderStatus, (typeof ORDER_STATUS_VALUES)['PACKED']>

// 前端到后端状态映射（用于API请求时的status参数）
/**
 * 前端筛选 → **后端 status 查询参数**（可能是逗号分隔多值，issue #5792）。
 *
 * 🔴 改前这里是 `FrontendToBackendStatus[status]` 直接取单值，而映射注释写着
 * 「confirmed 和 producing 都算待发货」⇒ **注释与行为不符**：列表只筛 `confirmed`，
 * 于是看板卡（计数 = 两状态之和）说 N 条、点进去只看到其中一部分 ——
 * 「计数与下钻不一致」。列表页自己选「待发货」也是同一个错。
 *
 * 现在按**多值**下发（后端 `OrderService.applyStatusFilter` 支持逗号分隔、按 `in` 处理）。
 */
export function toBackendStatusParam(status: OrderStatus): string {
  if (status === 'pending_shipment') return `${ORDER_STATUS_VALUES.CONFIRMED},${ORDER_STATUS_VALUES.PRODUCING}`
  return FrontendToBackendStatus[status]
}

export const FrontendToBackendStatus: Record<OrderStatus, BackendOrderStatus> = {
  pending_payment: ORDER_STATUS_VALUES.PENDING,
  pending_shipment: ORDER_STATUS_VALUES.CONFIRMED, // confirmed 和 producing 都算待发货（多值下发见 toBackendStatusParam）
  shipped: ORDER_STATUS_VALUES.SHIPPED,
  completed: ORDER_STATUS_VALUES.COMPLETED,
  closed: ORDER_STATUS_VALUES.CANCELLED,
  refund: ORDER_STATUS_VALUES.CANCELLED, // 退款目前映射到 cancelled（后端暂无独立 refund 状态）
}

// 后端到前端状态映射（用于API响应的数据展示）
export const BackendToFrontendStatus: Record<BackendOrderStatus, OrderStatus> = {
  [ORDER_STATUS_VALUES.PENDING]: 'pending_payment',
  [ORDER_STATUS_VALUES.CONFIRMED]: 'pending_shipment',
  [ORDER_STATUS_VALUES.PRODUCING]: 'pending_shipment', // producing 也归入待发货
  [ORDER_STATUS_VALUES.SHIPPED]: 'shipped',
  [ORDER_STATUS_VALUES.COMPLETED]: 'completed',
  [ORDER_STATUS_VALUES.CANCELLED]: 'closed',
}

// 将任意状态值（前端或后端）规范化为前端展示状态
export function normalizeOrderStatus(status: string | undefined | null): OrderStatus {
  if (!status) return 'pending_payment'
  if (status in BackendToFrontendStatus) {
    return BackendToFrontendStatus[status as BackendOrderStatus]
  }
  return status as OrderStatus
}

// 状态标签映射
export const OrderStatusLabels: Record<OrderStatus, string> = {
  pending_payment: '待付款',
  pending_shipment: '待发货',
  shipped: '已发货',
  completed: '已完成',
  closed: '已关闭',
  refund: '退款/售后',
}

// 状态颜色映射
export const OrderStatusColors: Record<OrderStatus, string> = {
  pending_payment: 'warning',
  pending_shipment: 'info',
  shipped: 'indigo',
  completed: 'success',
  closed: 'default',
  refund: 'error',
}

// 订单状态展示辅助（issue #3889）：backend producing 与 confirmed 的展示区分。
// producing（生产中）不再归入 pending_shipment（待发货）展示，避免用户误以为可直接发货。
// 仅影响展示；OrderStatus 联合类型与 FrontendToBackendStatus（过滤/请求语义）保持不变。
export interface OrderStatusDisplay {
  label: string
  color: string
}

export function displayOrderStatus(status: string | undefined | null): OrderStatusDisplay {
  // 已打包（packed）**显示专用**：不授予任何动作（issue #8686；依据 = 用户 2026-09-26 裁定「打包与发货都是工人的动作」）
  if (status === ORDER_STATUS_VALUES.PACKED) return { label: ORDER_STATUS_LABELS[ORDER_STATUS_VALUES.PACKED], color: 'info' }
  if (status === ORDER_STATUS_VALUES.PRODUCING) return { label: '生产中', color: 'warning' }
  const normalized = normalizeOrderStatus(status)
  return { label: OrderStatusLabels[normalized] ?? '未知状态', color: OrderStatusColors[normalized] ?? 'default' }
}

// 订单状态流转顺序（正常流程）
export const OrderStatusFlow: OrderStatus[] = ['pending_payment', 'pending_shipment', 'shipped', 'completed']

// 订单分类 — #390 规范（含加工订单是正交分类，由订单页独立开关承载，不进生命周期状态 tab）
// 分类 ≠ 状态：分类是 UI 层的横向过滤维度，"含加工订单" 是 has_processing 维度
export const ORDER_CATEGORIES = [
  { key: 'all', label: '全部' },
  { key: 'pending_payment', label: '待付款' },
  { key: 'pending_shipment', label: '待发货' },
  { key: 'shipped', label: '已发货' },
  { key: 'completed', label: '已完成' },
  { key: 'closed', label: '已关闭' },
  { key: 'refund', label: '退款/售后' },
  { key: 'has_processing', label: '含加工订单' },
] as const

// 下一状态映射
export const NextStatusMap: Partial<Record<OrderStatus, OrderStatus>> = {
  pending_payment: 'pending_shipment',
  pending_shipment: 'shipped',
  shipped: 'completed',
}

// 下一步操作标签
export const NextStatusActionLabels: Partial<Record<OrderStatus, string>> = {
  pending_payment: '确认付款',
  pending_shipment: '确认发货',
  shipped: '确认收货',
}

// 订单状态Tab定义：**只放生命周期状态**（issue #10565 F25）
// 正交分类「含加工订单」（has_processing）不在状态 tab 里 —— 订单页用独立开关承载，
// 旧的 `'processing'` tab key 已退场（深链 `?category=含加工订单` 由页面解析成该开关）。
export type OrderStatusTab = OrderStatus | 'all'

export const OrderStatusTabs: { key: OrderStatusTab; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'pending_payment', label: '待付款' },
  { key: 'pending_shipment', label: '待发货' },
  { key: 'shipped', label: '已发货' },
  { key: 'completed', label: '已完成' },
  { key: 'closed', label: '已关闭' },
  { key: 'refund', label: '退款/售后' },
]

// ===== 订单数据类型 =====

// 订单明细项（单个SKU行）
//
// 🔴 issue #6882：本类型 = **详情**响应 `OrderDetailResponse.OrderItemResponse` 的形态。它**没有**
// `productCode` / `color` / `specification` / `sku` 四个键（`order_items` 表也没有那几列）——
// 这四个字段已从类型里**删除**：屏幕面再读它们 = **编译期就红**。此前它们是「幽灵可选字段」，
// 恒 `undefined` 却谁都不报（实测：发货页三列恒 `-`、详情「SKU/规格」恒不渲染）。
// 列表行是**另一个形态**，见下面的 `OrderBriefItem`。
export interface OrderItem {
  id: string
  productId?: string
  productName: string         // 商品标题
  /**
   * 商品货号（**响应真字段**）：后端 `OrderDetailResponse.OrderItemResponse.skuCode`，
   * 由 `OrderService.convertToItemResponse` 从 `products.sku_code` 回填（issue #6869）。
   */
  skuCode?: string
  quantity: number            // 数量（米）
  unitPrice: number           // 单价（元/米）
  amount: number              // 金额 = unitPrice * quantity
  width?: number
  height?: number
  /**
   * 本行**售卖方式偏好**（订单行字段，后端 `order_items.selling_method`）。
   *
   * 历史单该键缺席 ⇒ 展示侧回落到 `processingInfo.sellingMethod`（见 `OrderItemList`）。
   */
  sellingMethod?: string
  /** 整卷数（后端 `order_items.roll_count`）；与 {@link rollLengthM} 齐备才可推算分配 */
  rollCount?: number | null
  /** 下单时的卷长快照（米，后端 `order_items.roll_length_m`） */
  rollLengthM?: number | null
  processingInfo?: Record<string, unknown>
  /**
   * **安装位置**（件级，issue #7856）：这一扇窗装在那户人家的哪个空间（主卧 / 阳台 …）。
   *
   * 🔴 **不是**部位 / 帘种（那是 `curtainType`）。服务端**投影**自 `processingInfo.installRoom`
   * （真值仍在 JSONB 里）⇒ 展示直读本字段；缺值 ⇒ **不渲染该行**（不猜、不占位）。
   */
  installRoom?: string
  processingFee?: number
  subtotal: number
  createdAt?: string
}

/**
 * 订单明细的**列表**行 —— 后端 `OrderListResponse.OrderItemBrief`（issue #6882）。
 *
 * 与详情行 `OrderItem` **不是同一个形态**（这是本仓一处历史坑：两者曾共用 `OrderItem`）：
 * - **有** `productCode`：后端填的是 `products.sku_code`（见
 *   `backend/admin-api/src/main/java/com/migao/admin/service/OrderService.java` 里
 *   `OrderItemBrief` 的构造处 `product.getSkuCode()`）—— 真的货号；
 * - **没有** `id`：列表不下发行 id（issue #2916）⇒ 需要行 id 的链路见 issue #6883；
 * - **没有** `skuCode`：那是详情侧从 product 回填的键。
 */
export interface OrderBriefItem {
  /**
   * 行主键（`order_items.id`）—— issue #6883 起后端**补下发**（原 issue #2916 的副产品：列表不带行 id，
   * 导致「余料台账 → 按商品行搜索」的候选行**恒空**）。
   */
  id?: string
  productId?: string
  productName: string
  /** 商品货号（后端填 `products.sku_code`） */
  productCode?: string
  quantity: number
  /**
   * 单价 / 金额 / 小计：**可能整个键缺席**（后端全局 Jackson `default-property-inclusion: non_null`
   * ⇒ 值为 null 的键不下发，见 `OrderListResponse.OrderItemBrief`）—— 所以这里是可选，
   * 展示侧一律按「缺值」处理（不 `?? 0`，§issue #6701）。
   */
  unitPrice?: number
  amount?: number
  subtotal?: number
  /** 销售信息（颜色、销售方式、门幅等）—— 与详情侧同源 */
  processingInfo?: Record<string, unknown>
}

/**
 * 订单**列表**行（＝ {@link Order}，但明细换成列表形态）。
 * 列表页 / `OrderTable` / 余料页的商品行搜索用它，**不要**用详情类型 `Order` 去接列表响应。
 */
export type OrderBrief = Omit<Order, 'items'> & {
  items?: OrderBriefItem[]
  /**
   * **打印状态**（issue #7902，仅列表读面下发；真值 = 服务端按 `print_logs` 汇总）：
   * - `printedAt`：最近一次打印时间；`null` / 缺键 = **从未打印**
   * - `printCount`：打印条数（联合打印一次 N 张 = N 条）
   * - `printedDocTypes`：打过哪些单据（`sales` / `processing` / `quotation` / `labels`）
   */
  printedAt?: string | null
  printCount?: number | null
  printedDocTypes?: string[] | null
}

/**
 * 打印流水（issue #7902）—— 每次「点了打印」在服务端留的一条记录。
 *
 * 🔴 口径：它记的是**已发起打印**（`fired`）或**失败**（`failed`），不是「纸真的印出来了」——
 * 浏览器无法确认物理出纸，这里不假装能确认。
 */
export interface PrintLogView {
  id: string
  /** 单据类型：`sales` / `processing` / `quotation` / `labels` */
  docType: string
  /** 打印当时的纸面名（快照；如「加工单」/「面料单」/「水洗唛」） */
  docTitle?: string | null
  /** 纸型 id（介质矩阵真值：a4 / continuous-241x140 / label-50x140） */
  mediaId?: string | null
  /** 本次出纸张数（水洗唛按部位一张） */
  sheets: number
  /** 通道：`browser` = 系统打印 / `ble` = 蓝牙直连 */
  channel: string
  batchId?: string | null
  batchIndex?: number | null
  batchSize?: number | null
  /** `fired` = 已发起到打印 / `failed` = 失败 */
  status: string
  failReason?: string | null
  operatorName?: string | null
  /** 打印当时的订单状态快照 */
  orderStatus?: string | null
  createdAt: string
}

/** 写打印流水的请求体（一次可多条：联合打印的每张纸一条） */
export interface PrintLogRecordItem {
  docType: string
  docTitle?: string
  mediaId?: string
  sheets?: number
  channel?: 'browser' | 'ble'
  status?: 'fired' | 'failed'
  failReason?: string
  processingOrderId?: string
}

export interface PrintLogRecordRequest {
  batchId?: string
  docs: PrintLogRecordItem[]
}

// 加工项（订单级聚合快照）
//
// issue #4882：`unitPrice` 与 `amount` 一并删除 —— 后端 `OrderDetailResponse.ProcessingItemBrief`
// 只剩 `id` / `name` / `quantity`（加工项目录已无单价；加工费的真值源是行级
// `OrderItem.processingFee` = 组合价 × 加工费米数）。⚠️ 不要与**商品行**的 `unitPrice` / `subtotal` 混为一谈。
export interface OrderProcessingItem {
  id?: string
  name: string                // 加工项名称（如"韩式打褶定型"、"打孔"）
  quantity: number            // 数量（米）
}

// 订单备注
export interface OrderRemark {
  id: string
  content: string
  createdAt: string
  operator?: string
}

// 加工单（issue #3340）
// issue #4882：快照里的 `unitPrice` 同步退场（加工项不再有单价）—— 后端加工单
// `ProcessingOrderResponse.ProcessingItemSnapshot` 一并删除该字段。名称 / 数量 / 单位保留。
export interface ProcessingItemSnapshot {
  id?: string
  name: string
  quantity?: number
  unit?: string
  options?: unknown
}

export interface ProcessingOrderItem {
  productName?: string
  sku?: string
  colorName?: string
  /**
   * **安装小区**（订单级；生成加工单时随快照逐行固化）。
   *
   * 语义 = 这批帘子最终装进的那一户人家所在的小区（可连带楼栋/单元/门牌）。
   * 🔴 **不是**收货地址（货是发给下单的窗帘店）、**不是**客户所在地。
   * 只上纸（水洗唛 / 成品出库单 / 入库标签），不参与算料 / 计价 / 派工 / 库存。
   */
  installCommunity?: string
  /**
   * **安装位置**（件级；= 这一扇窗装在那户人家的哪个空间，例「主卧」「阳台」）。
   *
   * 🔴 **不是**「部位/帘种」（布帘 / 纱帘 / 帘头）—— 那个是 `curtainType`。
   * 来源 = 订单行 `processing_info.installRoom` 的逐键透传；缺键 ⇒ 纸面该行不印（不猜）。
   */
  installRoom?: string
  /**
   * 该快照行对应的**订单商品行 id**（= `order_items.id`）：后端 `buildSnapshot` **无条件**落它。
   * 洗水码与加工单纸面靠它与 `order.items` 对齐（对不上 ⇒ **不猜**，该行不印这些值）。
   */
  itemId?: string
  /**
   * **面料批号**（加工单快照键 `batchNo`）：派工指派批次时由 `stampAssignedBatches` 写入。
   * `undefined` = 该行**未指派批次**（≠「本系统没有这个字段」，issue #5914）⇒ 纸面印 `—`。
   */
  batchNo?: string
  sellingMethod?: string
  doorWidth?: string
  width?: number
  height?: number
  quantity?: number
  unit?: string
  processingItems?: ProcessingItemSnapshot[]
  /**
   * 工艺规格 + 算料输出（issue #4355 / 设计文档 §4.9 ③）。
   *
   * 快照由 Java `buildSnapshot` 从 `order_items.processing_info` **逐键透传**，
   * 键名口径与订单层一致（§4.5：工艺规格 camelCase、算料输出 snake_case）。
   * 未扩白名单的存量加工单**缺键** ⇒ 前端「缺值不渲染」（键缺席 = 未携带，不是错值）。
   */
  curtainType?: string
  craft?: string
  cuttingMode?: string
  openCount?: number
  isShaped?: boolean
  style?: string
  specialOptions?: string[]
  pleatSpacing?: number
  hasPattern?: boolean
  patternRepeat?: number
  fabric_meters?: number
  processing_meters?: number
  /** 加工费米数（camelCase 载体，§4.5；与 `processing_meters` 同值不同键） */
  processingMeters?: number
  pleat_count?: number
  per_panel_pleats?: number
  panels?: number
  fullness?: number
  fullness_actual?: number
  /**
   * 可读**算料公式串**（issue #4555）：车间/任务卡纸面据此告知「用料是怎么算出来的」。
   * 快照层是 snake_case 载体（订单层 `processing_info` 落的是 camelCase `formulaText`，
   * 展示映射 `lib/craft-display.ts` 两个别名同登记）。存量加工单无该键 ⇒ 该行不出现。
   */
  formula_text?: string
  /**
   * **排料结果**（V119 / issue #5158）：生成加工单那一刻随快照固化 —— 三个数一起出现。
   *
   * - `formulaMeters` = 行业公式口径（= 改前的扣减口径，与销售账扣减同源）；
   * - `plannedMeters` = 排料口径 = **应领米数**（= 批次实际扣减的米数，车间按它领料）；
   * - `savedMeters` = 两者之差（**不可并排时为 0** —— 宁可为 0，不许估）。
   *
   * 未指派批次 / 排不了料的加工单**没有**这三个键 ⇒ 前端整块不渲染
   * （不显示「省 0 米」，免得把「没排料」画成「排了但没省」）。
   */
  formulaMeters?: number
  plannedMeters?: number
  savedMeters?: number
  /**
   * **部位备注**（issue #5685）：商家在下单页写的「这个数字怎么来的」（算料依据的人工说明，
   * 例：`公式--48个折`）。
   *
   * 来源 = 快照行键 `remark`，即下单时 `order_items.processing_info.remark` 的**逐字透传**
   * （写侧单点构造 = `frontend/admin-web/src/app/(dashboard)/orders/new/page.tsx` 的
   * `buildLineProcessingInfo`）。存量加工单 / 商家没填 ⇒ **缺键** ⇒
   * `ProcessingOrderBlock` 按「缺值不渲染」处理（不出现空的备注行）。
   */
  remark?: string
}

export interface ProcessingOrder {
  id: string
  orderId: string
  orderNo?: string
  customerName?: string
  /** 客户手机号（列表/详情接口返回，订单详情块未用到） */
  customerPhone?: string
  processingOrderNo: string
  /**
   * 作业单类型（issue #7079；键名**冻结**，与同一 DTO 上既有的 `short_code` / `scan_url` 同族）。
   *
   * 上位概念统一叫**作业单**，实体上分两型：
   * `processing` = 加工（成品帘的加工单：有加工方、有交期）；`outbound` = 出库（卖布单的裁剪 /
   * 打包作业：**没有加工方、没有交期**）。
   *
   * 🔴 **缺键 / `null` = 存量单，按加工单处理** —— 读面键由后端并行补，落地前存量行不带它；
   * 把它们读成「出库」会把加工单的加工方/交期整块藏掉。
   * 🔴 **机器键不得上屏** —— 界面上一律渲染中文业务名（「加工单」/「出库作业单」），
   * 走 `orderKindLabelOf()` 的单一真值。
   */
  order_kind?: 'processing' | 'outbound' | null
  /** 承接方名称快照（派单时写死；事后改名不回写历史单）—— 由**批量派单**录入，作业单页不再录入/展示。 */
  processor?: string
  /** 外发承接方档案引用（issue #7723）：null/缺键 = 本厂自做 / 存量单。 */
  processorSupplierId?: string | null
  /** 回厂日（外发时由派单写入；任务卡「交期」读它）。 */
  expectedDeliveryDate?: string
  status: 'generated' | 'issued' | 'in_processing' | 'completed' | 'outbound_completed' | 'cancelled'
  /**
   * 加工单级码的**人可读短码**（8 位，如 `7K3M9QP2`；键名**冻结**，issue #6867 设计 §11.9）
   * —— 扫码失败 / 相机权限被拒 / 手上没有扫码工具时，工人**手输它 = 扫码**（§11.7「不是可选项」）。
   *
   * 🔴 **未实例化 / 读面未下发 ⇒ `undefined` 或 `null`**（B3 的读面稍后落）⇒ 纸面印 `—`、
   * **绝不编造**（与既有「缺码不画假码」同口径）。
   */
  short_code?: string | null
  /**
   * 加工单整单裁剪码的**确切内容**（形如 `https://app.migaozn.com/s/b/7K3M9QP2`）—— 前端**不拼**、逐字用
   * （`{base}/s/b/{短码}` 由服务端装配；前端自己拼 = 域名/路径段的第二份真值）。
   *
   * 🔴 issue #10453 起，成品帘加工单纸面左上角印它（路径在微信已配置的 `/s/` 前缀下，
   * 扫进小程序批量裁剪页）；缺它 ⇒ 纸面不画假码。旧 `/o/` 路由已随 issue #10397 移除；面料单也印同一整单码。
   */
  scan_url?: string | null
  items?: ProcessingOrderItem[]
  remark?: string
  templateVersion?: number
  generatedAt?: string
  issuedAt?: string
  inProcessingAt?: string
  completedAt?: string
  cancelledAt?: string
  cancelledReason?: string
  printCount?: number
  /** 本单工序来源的路线键（**实际使用**），形如 `布帘×韩褶`（issue #4308 新增列） */
  routeKey?: string
  /** 派生出的路线键（可能工序库里没有；两维全不命中时为 null）—— 只有 missing_route 提示要用它 */
  routeRequestedKey?: string
  /**
   * 路线来源（四态，见 #4308 冻结清单 + 末尾「冻结补遗」）：
   * derived 正常派生 / partial 只命中一维 / missing_route 两维命中但库里没这条路线 /
   * default 两维全不命中取默认（静默回落的可观测面）。
   */
  routeSource?: 'derived' | 'partial' | 'missing_route' | 'default' | string
}

export interface ProcessingOrderGenerateResult {
  orderRef: string
  success: boolean
  message?: string
  processingOrderNo?: string
  /** 失败时的业务错误码（`BATCH_STOCK_INSUFFICIENT` / `BATCH_NOT_FOUND` / `BATCH_SKU_MISMATCH` …）；成功时不返回 */
  code?: string
  /** 失败时的**可行动建议**（后端原样给出）；成功时不返回 */
  suggestion?: string
}

/**
 * 生成加工单时的逐行批次指派（V116 / issue #5145 阶段 1）。
 *
 * `itemId` = 加工单快照行的 `itemId` = `order_items.id`（订单明细行 id）；
 * `orderId` 必须与 `orderIds` 里的**同一个字符串**，否则后端整批显式拒绝。
 */
export interface ProcessingOrderGenerateBatch {
  orderId: string
  itemId: string
  batchNo: string
}

export interface ProcessingOrderUpdateParams {
  action: 'issue' | 'start' | 'complete' | 'cancel'
  processor?: string
  expectedDeliveryDate?: string
  reason?: string
}

// ── 生产报工（issue #4000，M4-H；后端 ProductionController 返回 Map ⇒ 键为 snake_case）──

/** 工序实例（加工单 × 部位 × 工序；应做数量由算料引擎给出，报工只确认） */
export interface ProductionOperation {
  id: string
  /**
   * ⚠️ **工人端快照名**（变体名，如 `精裁-布`）：其它消费者仍要读它 ⇒ 保留；
   * **web 界面不得直接渲染该键**（issue #4621）—— 界面用 `operationDisplayName()`
   * 渲染 `logical_name` + `position`。
   */
  operation: string
  /** 逻辑工序名（后端读时派生，如 `精裁`）；老数据 / 自建工序可能缺 ⇒ helper 退回 `operation` 原文 */
  logical_name?: string | null
  /** 部位（如 `布帘`）；部位无关工序 / 老数据为空 ⇒ 只显示逻辑名 */
  position?: string | null
  /** 工序分组：裁剪 / 车位 / 后道 / 其他 */
  group?: string | null
  /** 单位：提供米/幅/卷（面料单 卷·米、成品帘 幅；存量兼容 套/件/个/折/孔） */
  unit?: string | null
  /** 应做数量 */
  qty?: number
  /**
   * 实例快照单价（元/单位）；`null` = **未定价**（V90，issue #4696）——
   * 与「定价为 0 元」（`0`）**必须可区分**：界面不得把 null 折成 ¥0.00。
   */
  unit_price?: number | null
  /**
   * 单价三态（V90，issue #4696）：`priced` = 有价（含显式定价 0 元）；
   * `unpriced` = **未定价**（单价为 null）⇒ 界面显示「未定价」+ 定价入口。
   * 老实例（本键引入前）缺省 ⇒ 按 `unit_price == null` 兜底判定（安全方向）。
   */
  price_state?: PriceState | null
  // 计件系数（`factor`）**不再下发**（issue #4589）：计件工资 = 数量 × 计件单价，
  // 系数已从算法与读面退场 —— 保留字段只会让界面显示一个「有值却不算钱」的数。
  /**
   * 必完工序（完成才可打包）—— **读面契约键，保留**。
   *
   * ⚠️ issue #4961 退场的是商家**渲染点**（本进度表的「必完」badge 与配置面），
   * **不是读面声明**：后端读面照旧返回该键
   * （`backend/admin-api/src/test/java/com/migao/admin/controller/ProductionControllerTest.java`
   * 断言 `positions[0].operations[1].is_must_finish`）。删声明是**超出「只删商家写面」**的动作。
   */
  is_must_finish?: boolean
  /** 标记生产开始的首工序 */
  is_start_marker?: boolean
  /** pending 待做 / done 已完成 */
  status?: string | null
  done_qty?: number
  /**
   * 报工三态数量（issue #7140，**只加不改**）：合格 / 返工 / 报废。
   *
   * 🔴 返工 / 报废**既不推进进度也不计件**（既有口径，一字未改）—— 但它们是**质量读数**：
   * 加这三个键之前它们只出现在生意管家的 agent 读面（`GET /api/admin/agent/production/worklog`）
   * ⇒ 商家在生意管家的生产明细上**看不到**（前端 0 消费者）。缺报工 ⇒ `0`（「没有这一笔」是真事实）。
   */
  qualified_qty?: number
  rework_qty?: number
  scrap_qty?: number
  /**
   * 报工人（issue #4309）：该工序实例下报过工的人（`production_work_logs.worker_name`）。
   * 后端已去重、按首次报工时间升序、只取 `work_type='normal'`、空名折「未署名」；
   * 无报工 = 空数组 ⇒ 表格渲染「—」。**商家侧**生产明细专用，不得进顾客面卡片。
   */
  workers?: string[]; reported_at?: string | null // 报工时间：最近一次 normal 报工 createdAt（ISO-8601）；无报工 null
}
/** 按部位（布帘/纱帘/帘头…）分组的工序实例 */

export interface ProductionPosition {
  position_name?: string | null
  /**
   * 订单行主键（`order_items.id`）—— **商品行 = 部位**的定位键（issue #4388 起为分组键）。
   * 洗水码靠它与加工单快照明细对齐（`ProcessingOrderItem` 快照里的 `itemId`），
   * 逐张取该商品自己的工艺摘要；存量行如实 `null`（读面不编值）⇒ 消费方按缺键渲染，不猜。
   */
  order_item_id?: string | null
  /** 部位类型码（布帘/纱帘/帘头…）；老数据缺省 ⇒ 只显示 `position_name` */
  position_kind?: string | null
  /**
   * 樘窗（套）键（issue #4784）：与计件报表 `per_set` 的 `set_no` **同一份口径**
   * （后端 `ProductionService.setKey`：V92 落库套号优先、无号回落樘窗组键
   * `craftLineId ?? itemId`）—— 一樘「布 + 纱 + 帘头」= **1 套**。
   *
   * ⚠️ 它**不改变**分组契约（#4388 冻结：本列表仍按 `order_item_id` = **部位**分组）；
   * 缺键（老数据 / 读面未升级）⇒ 消费方退回「每个部位自成一套」，不猜。
   */
  set_no?: string | null
  /**
   * 该部位（= 商品行）的扫码报工 token（issue #4946，洗水码粒度 = 商品行）。
   * 与加工单级 `qr_token` **不是一回事**：它只覆盖本商品自己的工序集；可撤销 ⇒ 缺键如实 `null`。
   */
  part_token?: string | null
  /** 该部位码的**人可读短码**（8 位，如 `7K3M9QP2`）：扫码枪/人眼读不出来时工人可手输 */
  part_short_code?: string | null
  /** 该部位二维码的**确切内容**（如 `https://app.migaozn.com/s/7K3M9QP2`）—— 前端**不拼**，逐字用 */
  scan_url?: string | null
  /** 专属件码（V260 / #10438）：键恒在（无专属件 = 空数组）；专属唛不得回落成品唛码 */
  option_codes?: Array<{ label?: string | null; part_token?: string | null; part_short_code?: string | null; scan_url?: string | null }> | null
  /** 订单行商品名（读面按 `order_item_id` 回查订单行）：纸面/弹层标「这一张是给哪一件的」 */
  product_name?: string | null
  /** 订单行宽度（米；V63 列，读面回查；缺键不补默认值） */
  width?: number | null
  /** 订单行高度（米；V63 列，读面回查；缺键不补默认值） */
  height?: number | null
  operations?: ProductionOperation[]
}

// ── 质检记录（**成品帘级**；载体 issue #5652 / 商家面 issue #7140）──

/**
 * 质检判定三态（**成品帘级**）。
 *
 * 🔴 与报工侧 `work_type` **不是一回事**（用户 2026-10-16 裁定「两套口径并存」）：
 * 报工说的是「这一笔报的是什么货」（数量事实），本判定说的是「**这一件成品帘**判了什么」。
 */
export type QualityInspectionResult = 'pass' | 'rework' | 'scrap'

/** 待检清单的状态：`pending` = 尚无任何判定；其余 = 该成品帘**最新一条**判定的结果。 */
export type QualityTargetState = QualityInspectionResult | 'pending'

/** 一条质检记录（`GET|POST /api/admin/quality-inspections`）。 */
export interface QualityInspectionRecord {
  id: string
  order_item_id: string
  processing_order_id: string
  /** 成品帘展示名快照；缺值 = `null`（界面不折成编号、不编假名） */
  position_name?: string | null
  result: QualityInspectionResult
  /** 判定中文标签（服务端给：合格 / 返工 / 报废）；未知值如实 `null` */
  result_label?: string | null
  /** 不合格原因字典项（issue #7197 ①）：`code`/`label` 由服务端给；`reason` 是自由补充（可空） */
  reason_code?: string | null
  reason_label?: string | null
  reason?: string | null
  inspector_name?: string | null
  inspected_at?: string | null
}

/** 不合格原因字典的一项（`GET /api/admin/quality-inspections/reasons`，issue #7197 ①）。 */
export interface QualityReasonOption {
  code: string
  label: string
}

/** 待检清单一行 = **一件成品帘**（`order_item_id` 级，与录入的颗粒度同一份）。 */
export interface QualityTarget {
  order_item_id: string
  processing_order_id: string
  processing_order_no?: string | null
  /** 加工单所属销售订单号（issue #7160）；取不到 = `null`（界面渲染 `—`，不编值） */
  order_no?: string | null
  processing_status?: string | null
  product_name?: string | null
  color_name?: string | null
  sku?: string | null
  quantity?: number | null
  unit?: string | null
  /** 最新判定状态（无记录 = `pending`） */
  state: QualityTargetState
  /** 最新一条记录；`null` = **从未质检**（不是「合格」，两句话不许混） */
  latest?: QualityInspectionRecord | null
}

/** 待检清单响应：分页 + 逐状态计数（计数是**条数**，不是比率 —— 合格率不在服务端算）。 */
export interface QualityTargetsResponse {
  items: QualityTarget[]
  total: number
  page: number
  size: number
  counts: Record<QualityTargetState, number>
}

/** 指标时间窗（issue #7192）：今日 / 本周 / 本月 / 全部。 */
export type QualityStatsWindow = 'today' | 'week' | 'month' | 'all'

/** 趋势的一个桶（日 / 周 / 月）。`first_pass_rate` 为 `null` = 该桶 0 样本（**不是** 0%）。 */
export interface QualityStatsPoint {
  bucket: string
  inspected: number
  first_pass: number
  first_pass_rate: number | null
}

/** 分组 Top-N 的一行（加工单 / 商品 / 检验人）。 */
export interface QualityStatsGroup {
  name: string
  inspected: number
  first_pass: number
  first_pass_rate: number | null
}

/**
 * 质检指标（P0+P1，issue #7192）—— **服务端唯一实现**，前端只格式化。
 *
 * 🔴 全部按「件」聚合（`order_item_id` 级）：未检**不进分母**；0 样本的率是 `null`（显示「—」）。
 * 首检合格率按**首次**判定算（复检合格不洗白）；当前合格率 / 返工率 / 报废率按**最新**判定算。
 */
export interface QualityStats {
  window: { from: string | null; to: string | null; name: string | null }
  bucket: 'day' | 'week' | 'month'
  min_sample: number
  counts: {
    inspected: number
    first_pass: number
    current_pass: number
    rework: number
    scrap: number
  }
  rates: {
    first_pass_rate: number | null
    current_pass_rate: number | null
    rework_rate: number | null
    scrap_rate: number | null
  }
  trend: QualityStatsPoint[]
  by_processing_order: QualityStatsGroup[]
  by_product: QualityStatsGroup[]
  by_inspector: QualityStatsGroup[]
  /** 待检积压：`oldest_pending_hours` 是**近似**（无「进入待检」时间戳，按加工单生成时刻起算）。 */
  backlog: {
    pending: number
    oldest_pending_hours: number | null
    approximate: boolean
    approximate_from: string
  }
}

export interface ProductionProgress {
  total?: number
  done?: number
  percent?: number
}

/**
 * 计件单价三态（V90，issue #4696；后端闭词表，前端只消费、不发明取值）：
 * - `priced`   有价（**含显式定价 0 元** —— 0 是定价，不是「没定价」）；
 * - `unpriced` **未定价**（矩阵格 `NULL`）⇒ 单价为 `null`、**不得**按 0 计件，界面必须显示
 *   「未定价」并给出定价入口（否则工人白干且无人知道）。
 *
 * 与读面（`GET /operation-layers`）的 `price_state` **同一份词表**（`multiple_prices` 是读面聚合专有，
 * 实例化侧按本行单值取值，不会出现；`no_applicable_position` 已随 #4951 去部位化彻底版退场）。
 */
export type PriceState = 'priced' | 'unpriced'

/**
 * 未定价块（V90，issue #4696）：计件面（per-order 汇总 / 期间报表）的**显式可见**载体。
 *
 * 为什么必须有它：未定价此前只活在**读面徽标**上，而真正算钱的地方把它静默折成 0 元
 * ⇒ 工人白干、商家看不出。`qty` = 未定价工序的合格数量合计（**未计入任何金额**）；
 * `operations` = 逐条工序（该给哪道定价）；`hint` = 可行动提示（指向定价入口）。
 */
export interface UnpricedPieceworkRow {
  /**
   * ⚠️ **工人端快照名**（变体名，如 `精裁-布`）：其它消费者仍要读它 ⇒ 保留；
   * **web 界面不得直接渲染该键**（issue #4621/#4630）—— 界面用 `operationDisplayName()` 渲染。
   */
  operation: string
  /** 逻辑工序名（后端读时派生）；老数据可能缺 ⇒ helper 退回 `operation` 原文 */
  logical_name?: string | null
  /** 部位（如 `布帘`）；部位无关工序 / 老数据为空 ⇒ 只显示逻辑名 */
  position?: string | null
  /** 未定价工序的合格数量（**未计入任何金额**） */
  qty: number
}

export interface UnpricedPiecework {
  qty: number
  operations: UnpricedPieceworkRow[]
  hint?: string
}

/**
 * 未定价实例的**显式补价**结果（issue #4709 C）
 *
 * `POST /api/admin/production/orders/{orderId}/repricing`：只把 `unit_price IS NULL` 的实例行
 * 补成**当前矩阵价**（已有价含显式定价 0 元一律不动、报工进度不清零）。`filled` = 本次补上的
 * 实例行数；`already_priced` = 已有价而未动的行数（红线的可观测面）；`still_unpriced` =
 * 补价后矩阵格仍为空的工序数（需先去矩阵定价）；`batch_id` = 留痕批次（`filled=0` 时为 null），
 * 可交给 `POST /production/repricing/{batchId}/rollback` 撤销。
 */
export interface UnpricedRepricingResult {
  order_id?: string
  processing_order_id?: string | null
  batch_id?: string | null
  filled: number
  already_priced: number
  still_unpriced: number
  filled_operations?: UnpricedPieceworkRow[]
  still_unpriced_operations?: UnpricedPieceworkRow[]
  hint?: string
}

/** GET /api/admin/production/orders/{orderId}/operations */
export interface ProductionOperations {
  order_id?: string
  /** 加工单二维码 token（工人扫码进小程序报工） */
  qr_token?: string | null
  positions?: ProductionPosition[]
  progress?: ProductionProgress
}

export interface PieceworkOperationAmount {
  /**
   * ⚠️ **工人端快照名**（变体名，如 `精裁-布`）：其它消费者仍要读它 ⇒ 保留；
   * **web 界面不得直接渲染该键**（issue #4621/#4630）—— 计件表用 `operationDisplayName()` 渲染。
   */
  operation: string
  /** 逻辑工序名（后端读时派生，如 `精裁`）；老数据 / 商家自建工序可能缺 ⇒ helper 退回 `operation` 原文 */
  logical_name?: string | null
  /** 部位（如 `布帘`）；部位无关工序 / 老数据为空 ⇒ 只显示逻辑名 */
  position?: string | null
  amount: number
}

/** GET /api/admin/production/orders/{orderId}/piecework（内部计件，与对外加工费两套账分离） */
export interface PieceworkSummary {
  total?: number
  /** 分人金额：工人姓名 → 金额 */
  per_worker?: Record<string, number>
  per_operation?: PieceworkOperationAmount[]
  /** 未定价块（V90，issue #4696）：键的在场性恒定（零条未定价也给空块） */
  unpriced?: UnpricedPiecework
}

/**
 * 「卡在哪」卡点报表（issue #4776 = #4698 切片 ③；`GET /api/admin/production/stuck-points`）。
 *
 * 🔴 **A 模式只查「没开工」那一种**（设计 §6 裁定②-3）⇒ `stuck[].kind` 今天恒为 `not_started`；
 * 「开了没完」（仅 C 模式）**不在本报表**。三态互斥且完备：`not_started`（从未报过工）/
 * `in_progress`（`0 < done_qty < qty`）/ `completed`（`done_qty ≥ qty`）。
 *
 * issue #9851：没有工序顺序，就没有「上道」；`stalled_hours` 的起算点改为**工序实例创建时刻**
 * （`operation_created_at`）。`threshold_source` 恒为 `default`（S3 全局兜底）——
 * **不得**在前端把它渲染成「业务标准工时」。
 */
/**
 * 精裁输出清单的一行（issue #5693）—— 给裁床的「**裁多长（米）× 几片**」。
 *
 * 服务端唯一实现在后端 `ProcessingSetReadService`，与工人端扫码详情**同一份**
 * （同一实现 ⇒ 两处读面逐字段一致）。🔴 十一键**恒在**（issue #6754 起含 `batch_no`，
 * issue #7722 起含 `batch_meters`）：算不出来时
 * `fabric_meters` / `panel_count` / `panel_length_m` 一律 `null`（服务端**不用 0 / 1 冒充**），
 * 并由 `missing_reason` 指名缺的是什么 ⇒ 前端按「显式留空」渲染，不造值。
 */
export interface CutPlanRow {
  order_item_id: string
  /** 帘种（布帘 / 纱帘 / 帘头 / 布料）—— 界面**不再单列**（数据常整列为空，issue #7737）；键仍下发 */
  position_kind?: string | null
  /** 部位名 / 货号（商品名）—— 界面列头「货号」，格内只印这一个（issue #7737） */
  position_name?: string | null
  /** 组件（明细行角色：主布 / 配布边 / 纱）—— 界面**不再展示**（issue #7737）；键仍下发 */
  component?: string | null
  /**
   * **派工指定批次**（issue #6754）：这一行「**从哪一批裁**」（`PC-yyMMdd-NNN`）。
   *
   * 真值源 = 批次消耗台账（与工人端**部位规格面**的 `batch_no` **同一份取数**）；
   * `null` = **未指派 / 作废后净额归零**（≠「本系统没有这个字段」）⇒ 界面印 `—`。
   * ⚠️ 与加工单**快照**行的 `batchNo`（纸面「批号」列读的那一个）**是两件事**，不得互相冒充。
   */
  batch_no?: string | null
  /**
   * **从该批裁多少布**（issue #7722）：该行在 `batch_no` 那一批的**净额米数**。
   *
   * 与 `batch_no` **同一份取数**（批次消耗台账，与工人端**部位规格面**的 `batch_meters` 逐值一致）
   * ⇒ 裁床「裁哪一批 + 这一批裁多少米」两个数都齐。未指派 / 作废后净额归零 ⇒ `null`（键恒在）。
   */
  batch_meters?: number | null
  /**
   * 用料（米）—— **订单行算料口径优先**（`processing_info.fabric_meters`，issue #7722）；
   * 缺该键才回落「精裁」工序实例的 qty（且 `qty_source = fabric_meters`）。两处都没有 ⇒ `null`。
   */
  fabric_meters?: number | null
  /** 几片（定高买宽 = 1 片整窗；定宽买高 = 算料输出的 panels） */
  panel_count?: number | null
  /** 裁多长（米 / 片） */
  panel_length_m?: number | null
  /** 部位级备注（与工序明细的 `remark` 同源） */
  remark?: string | null
  /** 缺值原因（`null` = 齐全）—— 算不出来时才非空 */
  missing_reason?: string | null
}

/** 加工套件只读行（后端 issue #5247 的读面；#5693 起带精裁输出清单）。 */
export interface ProcessingOrderSetRow {
  set_id: string
  set_no: string
  set_index?: number | null
  processing_order_no?: string | null
  order_no?: string | null
  completed?: boolean
  total_operations?: number
  done_operations?: number
  progress_percent?: number
  /** 精裁输出清单（issue #5693）：键恒在；空数组 = 本套一个部位都算不出 */
  cut_plan?: CutPlanRow[]
}

export interface StuckPointsReport {
  /** 判定模式：`A`（A 模式只查「没开工」那一种） */
  mode?: string
  /** 等开工多久算卡的阈值（小时）= S3 全局默认常量，可配 */
  threshold_hours?: number
  /** 阈值来源：`default`（S3 兜底）/ `history`（S1 历史中位数，**尚未落码**） */
  threshold_source?: string
  scope?: { processing_order_id?: string | null }
  /** 三态计数（与报表同范围）—— 三态可区分、不混 */
  states?: { not_started?: number; in_progress?: number; completed?: number }
  stuck_total?: number
  stuck?: StuckPointRow[]
}

/** 卡点报表的一行（按套 × 工序）。 */
export interface StuckPointRow {
  kind?: string
  processing_order_id?: string
  set_id?: string
  set_no?: string | null
  set_index?: number | null
  position?: { order_item_id?: string | null; position_kind?: string | null; position_name?: string | null }
  operation?: {
    operation_id?: string
    logical_name?: string | null
    position?: string | null
    unit?: string | null
    qty?: number | null
    done_qty?: number | null
    state?: string
  }
  /** 工序实例创建时刻（issue #9851 起为等待时长的起算点） */
  operation_created_at?: string | null
  stalled_hours?: number | null
  threshold_hours?: number
  threshold_source?: string
}

// ── 工序库 / 工艺路线 / 计件报表（issue #4203/#4204/#4205；后端 ProductionOperationQueryService）──

/**
 * provenance（来源可信度，issue #4361 冻结三态；前端只消费，不发明取值）：
 * - `实证`       有客户真实加工单/报价实证；
 * - `推算`       行业推算（如按同类帘种/工艺推导），非实证值；
 * - `占位待确认` 单价是**初始占位值**（V54 头注「【默】单价占位，商家可配」）⇒ 商家必须改价后才可当工资基数。
 *
 * 未知/缺省（老实例未升级）**不渲染任何徽标** —— 静默 = 未知，**不得**显示成「实证」。
 */
export type ProductionSource = '实证' | '推算' | '占位待确认'

/**
 * 工序作用域（V67，issue #4384 A1；后端闭词表，前端只消费、不发明取值）：
 * - `position` 部位级（默认）：每**部位**一次（今天的行为）；
 * - `set`      套级：每**樘窗**一次 —— 真值源 `docs/curtain-production-rules.md` §8 明写
 *   「**外帘**是加工单打印行部位，**不是**路线键」，但 V54/V58 种子把 外帘打卷/外帘装袋/外帘发货
 *   逐条写进每一条部位路线（含纱帘）⇒ 一樘「布 + 纱」时这 3 道各实例化 2 次 ⇒ 各 ¥1.0 双付。
 *   用户裁定（2026-09-19）：「套级先按**每樘窗一次**实现，打卷是否每帘一次**留成可配**」。
 *
 * ⚠️ 缺省（老实例未升级 / 键缺失）按 `position` 渲染：默认成 `set` 会让每道工序都被静默去重，
 * 而默认成 `position` 最坏只是保持今天的行为 —— 这是**安全方向**。
 */
export type ProductionScope = 'position' | 'set'

/** 工序库一道工序（库口径，非加工单实例） */
export interface CatalogOperation {
  /** 库主键（V54 种子为 `op-v54-01` 形态的字符串，勿假定为数字） */
  id: string | number
  /**
   * 工序名 —— **逻辑工序名**（issue #4642 读时归一；如 `精裁`，不是库口径旧名 `精裁-布`）。
   * 商家面显示名一律用它（+ `position`）。
   */
  name: string
  /**
   * **库口径原名**（如 `精裁-布` / `布三边`）—— 🔴 **web 界面不得渲染该键**：
   * 它的值域是**工人端快照名口径**，渲染它等于把变体名送回商家屏。只为「按库名寻址/对账」保留。
   */
  library_name?: string | null
  /** 工序分组：裁剪 / 车位 / 后道 / 其他 */
  group?: string | null
  /** 部位：布帘 / 纱帘 / 帘头 / 外帘 */
  position?: string | null
  /** 作用域：部位级 / 套级（每樘窗一次；缺省按部位级渲染，见 `ProductionScope`） */
  scope?: ProductionScope | null
  /** 单位：提供米/幅/卷（面料单 卷·米、成品帘 幅；存量兼容 套/件/个/折/孔） */
  unit?: string | null
  unit_price: number
  /**
   * 此工序必须完成才可打包（完工门槛）—— **读面契约键，保留**（理由同 `ProductionOperation`）。
   * ⚠️ issue #4961：商家面已无任何渲染点消费它（配置项与标记一并退场），但读面照旧返回该键。
   */
  is_must_finish: boolean
  /** 标记生产开始的首工序 */
  is_start_marker: boolean
  /** 来源可信度（#4361；缺省 = 老实例，不渲染徽标） */
  source?: ProductionSource | null
  /**
   * **数量口径缺口**（issue #6117，读面标记）：`true` = 这道工序**不在算料目录内**
   * ⇒ 派工应做数量走**兜底 1**（`qty_source=fallback` ⇒ 计件工资按 1 计）。
   *
   * <p>值**逐字取自读面**（`ProductionOperationQueryService#operationView` 的 `qty_rule_missing`，
   * 判定 = `qtyRuleMissing(name)`）—— 前端**不写第二份判定**（另造一份目录清单 = 与引擎目录分叉，
   * 漂移后界面标记与实际算料不一致）。</p>
   *
   * <p>口径本身**一字不改**（用户 2026-10-03 裁定「保留兜底 1，但**写面告警 + 读面标记**」）：
   * 本键只让这件事**可见**。缺省（老实例未升级）**不渲染标记** —— 静默 = 未知，不得冒充已知。</p>
   */
  qty_rule_missing?: boolean | null
}

export interface CatalogGroup {
  group: string
  operations: CatalogOperation[]
}

/** GET /api/admin/production/operations-catalog */
export interface OperationsCatalog {
  total?: number
  groups?: CatalogGroup[]
}

/**
 * 工艺路线模板（**具名工序集合 + 适用帘种 + 默认标记**，P2b / issue #4459 起的新结构）。
 *
 * ⚠️ 旧形态（`{curtain_type, craft, operation_count, operations}` 的「部位 × 工艺」展开快照）
 * **已随 P2b 退场**（`GET /routings` 的 javadoc 明写「前端由 P3（#4433）适配」）——
 * 工艺不再参与选路，它只触发 `production_route_rules`。
 */
export interface Routing {
  id: number
  /** 路线**总名**（如「窗帘工序路线（默认）」）—— 商家唯一可改的标识（改名只改它） */
  name: string
  /** 默认路线：**每租户恰一条**（DB 部分唯一索引保证 ≤1）—— 回落链的终点 */
  is_default: boolean
  /** 适用帘种集合（取值域同 `OperationPosition.position`：布帘/纱帘/帘头） */
  positions?: string[]
  /** 路线工序：**逻辑工序名**的集合（如 `["精裁","三边","韩褶"]`）；issue #9851 起无顺序语义 */
  mainline?: string[]
  status?: string | null
}

/** GET /api/admin/production/routings */
export interface RoutingsResponse {
  total?: number
  routings?: Routing[]
}

// ── 工艺路线商家可配（issue #4307 前端半边；契约所有者 = 后端 4308）──
// 端点与字段名以 issue #4308 的冻结清单为准，前端不得自行发明（新增字段一律登记在这里）。

/** 信号映射一行：加工项名/商品名里的信号 → 部位/工艺（库数据，不再读硬编码常量表） */
export interface RouteSignal {
  id: number
  signal: string
  curtain_type: string
  craft: string
  priority?: number
  status?: string
}

/** GET /api/admin/production/route-signals（列表包裹在 signals 键下） */
export interface RouteSignalsResponse {
  total?: number
  signals?: RouteSignal[]
}

/** PUT /api/admin/production/routings/{id} body —— **部分更新**：只写出现的字段（issue #4459 §1③） */
export interface RoutingUpdateParams {
  /** 改名**只改它**（不给 `mainline` 就不动工序集合） */
  name?: string
  /** 设为默认：**恰一条**（置 true 时服务端把既有默认降级）；⚠️ `false` ⇒ 422（零默认 ⇒ 建单全 fail-closed） */
  is_default?: boolean
  /** 路线工序：逻辑工序名的集合（顺序无业务语义，issue #9851） */
  mainline?: string[]
  /** 适用帘种集合 */
  positions?: string[]
  status?: string
}

/** POST /api/admin/production/routings body（新建路线；初版路线工序可缺省，随后在编辑区添加） */
export interface RoutingCreateParams {
  name: string
  mainline?: string[]
  positions?: string[]
  is_default?: boolean
  status?: string
}

// ── 新模型只读面（issue #4500 = 母单 #4423 的 P2c，P3 #4433 的消费面）──
// ⚠️ 两个端点都**只读**（写面留 v1b）。列表顺序只为展示稳定，不承载工序先后语义（issue #9851）。

/**
 * 价目一行：**一道逻辑工序 = 一个单价**（issue #4937 / #4951 去部位化彻底版之后的终态）。
 *
 * ⚠️ `operation` 是**逻辑工序名**（`精裁` / `三边`），**不是** `production_operations.name`
 * （那边仍是旧名 `精裁-布` / `布三边`）—— 取错会让矩阵退化成「一行一道旧工序」。
 *
 * ⚠️ `position` **键仍在读面契约里**（`GET /operation-positions` 仍是 10 键）但值**恒 `通用`**
 * —— 部位维已随 #4951 **物理退场**（`production_operation_positions` 每逻辑工序**一行**、
 * V102/V104 后存活行的 `applicable` 恒 `TRUE`）⇒ 它**不再是配置概念**，web 面**不得渲染**它
 * （不把「通用」这种东西给商家看）。
 * ⚠️ 上面那句的证据里原有一条「`production_route_rules.position` 全 `NULL` 且不再参与筛选」
 * —— 该条**只成立于 #4937…#4962 之间**：issue #4962 已把**规则级**部位维**加回**
 * （见 {@link RouteRule.position}）⇒ 本类型的结论**不变**（价目这一层仍是一道工序一行、不渲染部位），
 * 但别再用「规则级也恒 NULL」当证据。
 *
 * 🔴 **没有 `applicable`**（issue #4937 / O1）：部位适用性已退场 —— 读面该键恒 `true`（已无语义），
 * 写面收到它一律 **422**（「部位适用性已退场，不再受理该字段」，**拒绝**而非静默忽略）
 * ⇒ 前端**不持有、不发送、不判断**该字段。
 * 价的**两态**照旧：`unit_price = null` ⇒ **未定价**（**≠ ¥0.00**）；有值 ⇒ 有价（`0` 就是真 0 元）。
 *
 * `id` + 后 5 键是 issue #4588（契约 #4587 ①）新增的**写面寻址 + 逻辑名↔变体工序映射**：
 * - `id` = 本行（`production_operation_positions.id`）—— 就地改价用它寻址
 *   （`PUT /operation-positions/{id}`）；
 * - 后 5 键 = 该行**实际落到工人端**的那道工序的元数据，由后端
 *   `ProductionOperationQueryService.variantNameOf` 推导（**前端不得另写一份推导**）；
 *   查不到 ⇒ 5 键**全 `null`**（静默 = 未知，不发明元数据）。
 * ⚠️ **没有 `variant_name`**（issue #4622）：变体名（`布三边` / `精裁-布`）是**当前**工序库的旧名，
 *   web 面只用**一套工序名** = 逻辑工序名（`operation`）⇒ 后端响应里已去掉该键
 *   （键在响应里就仍是 web 可见的旧口径）；逻辑名 ↔ 变体的**寻址**用 `variant_operation_id`。
 */
export interface OperationPosition {
  /** 行标识（`PUT /operation-positions/{id}` 的 `{id}`） */
  id?: string | null
  operation: string
  /** 部位维已退场（值恒 `通用`）—— 键仍在读面契约里，web 面**不得渲染** */
  position: string
  unit_price?: number | null
  /** 该格对应的 `production_operations.id`（工人扫码端那道工序；抽屉的 `PUT/DELETE` 按它寻址） */
  variant_operation_id?: string | null
  /** 变体的单位（米/折/件/套） */
  unit?: string | null
  /** 变体的分组（裁剪/车位/后道/其他） */
  group?: string | null
  /**
   * 变体的作用域（V67 闭词表）——**读面契约键，保留**（issue #4960 只删商家**写面**：
   * 抽屉里那个 `variant-scope-*` 控件退场，DB 取值与后端实例化口径一字不动）。
   * ⚠️ 前端**不得**据它渲染任何配置控件（本页已零消费者）。
   */
  scope?: ProductionScope | null
  /**
   * 变体是否必完（缺这道工序不能打包）—— **读面契约键，保留**（理由同 `scope`）：
   * issue #4961 退场的是商家**写面与渲染点**，`POSITION_KEYS` 的键集是**冻结判据**
   * （`tests/unit_ci_workflows/test_routing_read_endpoints.py`），一字不动。
   * ⚠️ 本接口**不是** `POSITION_KEYS` 的逐键镜像：`applicable` 早在 #4951 就已从**前端类型**
   * 退场（既有形态，非本包）—— 这里的判据是「**已被此前的包删过的键不回补、本包不新增删**」。
   */
  is_must_finish?: boolean | null
}

/**
 * `PUT /api/admin/production/operation-positions/{id}` 的 body（issue #4588；契约 #4587 ②）。
 *
 * 🔴 **只剩一个键**（issue #4937 / O1 去部位化彻底版）：`{unit_price}`。
 * `applicable` **已退场** —— body 里出现它 ⇒ 后端 **422 + 可行动理由**
 * （「部位适用性已退场，不再受理该字段」），**拒绝**而**不静默忽略**
 * （静默 no-op 会让调用方以为改成了「不做」，而那行照旧参与实例化 ⇒ 工人按错工序拿钱且无报错）。
 * ⇒ **本类型不得再长出 `applicable`**（写面契约由后端 `ProductionOperationPositionCommandService` 冻结）。
 *
 * `unit_price: null` ⇒ 改回**未定价**（**≠ 0 元**；0 是「定价为 0」这个真值）。
 */
export interface OperationPositionUpdateParams {
  unit_price?: number | null
}

/**
 * `GET /operation-layers` 的「打包发货」段一行（issue #4677 = 设计
 * `docs/design/public-operations-and-craft-ui.md` §4.1/§4.5 方案 A；契约 #4676）。
 *
 * 分区判据 = **既有** `scope`（`scope='set'` ⇒ 本段；**不新造概念**）。本段的「一列价」是
 * 服务端按该工序**全部存活行**聚合出来的**显式规则**（**不是删行**）：
 *
 * - `priced` ⇒ 各行价全同，`price` = 那个价；
 * - `unpriced` ⇒ 有行没定价（**含零行** —— #4951 后零格也判这一态），`price = null`
 *   —— **未定价 ≠ ¥0.00**（回落工序库行价会把「未定价」变成真 0 元，工人白干）；
 * - `multiple_prices` ⇒ 各行价不同，`price = null` + `different_price_count`
 *   （**不静默取第一个**）。
 *
 * ⚠️ **四态 ⇒ 三态**（issue #4937 / #4951 去部位化彻底版）：第 4 态 `no_applicable_position`
 * （「一格『做』都没有」）**已退场** —— 存活价目行的 `applicable` 恒 `TRUE` ⇒「一格『做』都没有」
 * 这个状态**不可达**；零格行落 `unpriced`。
 * ⚠️ **键集一字不变（仍是 9 键 = `DELIVERY_KEYS`）**：`applicable_positions` **键保留**但**恒 `[]`**
 * —— 部位维已退场，前端**不得**据它渲染任何逐部位控件。
 * 🔴 **issue #4961 只删商家渲染点，不减声明**：`is_must_finish` **保留**（冻结判据见
 * `tests/unit_ci_workflows/test_routing_read_endpoints.py`）—— 前端已零消费者，读面照旧返回该键。
 */
export interface OperationLayerDeliveryRow {
  operation: string
  scope: ProductionScope
  unit?: string | null
  group?: string | null
  is_must_finish?: boolean | null
  price?: number | null
  price_state: 'priced' | 'unpriced' | 'multiple_prices'
  different_price_count: number
  /** 部位维已退场 ⇒ **恒 `[]`**（键保留；前端**不得**据此渲染） */
  applicable_positions: string[]
}

/**
 * `GET /operation-layers` 的 `data`（issue #4676）。
 *
 * ⚠️ `operations` 段的每行与 `GET /operation-positions` **同形**（同一个 `positionView`）
 * ⇒ 前端同一份渲染代码；本端点只是**多给一层分区 + 一列价聚合**，**不替代**原端点
 * （抽屉的 `PUT /operation-positions/{id}` 仍按格的 `id` 寻址）。
 */
export interface OperationLayers {
  operations: OperationPosition[]
  delivery: OperationLayerDeliveryRow[]
}

/**
 * 算料公式**租户级配置**（issue #4528 = 包 E）—— 键与算料引擎
 * `curtain_calc.DEFAULT_CRAFT_CALC_CONFIG` **逐字同名**
 * （`GET|PUT /api/admin/production/craft-calc-config` 的 `data.config`）。
 *
 * ⚠️ 前端**不持有任何默认值**：本租户没有配置行时，后端返回的就是**引擎默认值**
 * （`source='default'`）⇒ 页面直接渲染它。在 TS 侧再抄一份默认值 = 第二份会漂的默认值
 * （引擎改默认、页面还显示旧值 ⇒ 商家按错的口径改配置）。
 */
export interface CraftCalcConfig {
  /** 单色每折吃布（米）—— 褶数法：用料 = 每折吃布 × 褶数 + 余量 */
  per_fold_single: number
  /** 拼色「拼次 → **配布长度**（米，整幅一次）」；键是拼次的字符串形态（JSON 对象键恒为字符串）。
   *  ⚠️ 键名 `per_fold_mixed_times` 是跨端冻结的历史名（issue #7560：值语义已改为配布长度） */
  per_fold_mixed_times: Record<string, number>
  /** 单开余量（米） */
  margin_single: number
  /** 多开余量（米） */
  margin_multi: number
  /** **拼色**单开余量（米）—— 与单开余量并列的独立参数（issue #7560） */
  margin_mixed_single: number
  /** **拼色**多开余量（米） */
  margin_mixed_multi: number
  /** 褶倍下限（行业红线，可配但不可关） */
  min_fullness: number
  /** 工艺档位 `{档位名: {fullness, label}}` */
  tiers: Record<string, { fullness: number; label?: string }>
  /** 兜底用料公式：`pleat` 韩褶公式（褶数法）/ `fullness` 褶倍数公式（倍数法） */
  default_formula: string
  /** **高方向**上下卷边合计（米；脚位+止口）—— 引擎 `HEM_MARGIN`（issue #4976 包 1b：可配） */
  hem_margin: number
  join_band_max_gap: number // 接高布带阈值（净窗高−门幅，米；可配，默认 0.06）
  /** 用料**向上进位**步长（米） */
  meters_rounding_step: number
  /**
   * **超宽**阈值（**净窗宽**，米）；引擎默认 6（issue #5130 / V114）。
   *
   * 判据：净窗宽 > 本值 ⇒ 自动特征名「超宽」（进加工费组合键 = 工艺分档）。
   * 与**几何层**（门幅 / 褶倍 ⇒ 分幅与用料）是两件事。
   */
  oversize_width_threshold: number
  /**
   * **超高**阈值（**净窗高**，米）；引擎默认 4（issue #5130 / V114）。
   *
   * ⚠️ issue #5130 起「超高」**不再**由「成品高 + 上下卷边 > 门幅」判定（该门幅判据已退役）；
   * `hem_margin` 仍管几何层（定高可行性 / 定宽买高每幅长 / 罗马帘）。
   */
  oversize_height_threshold: number
}
/**
 * 算料配置读面响应：`source='default'` = 本租户**没有**配置行（值 = 算料引擎默认值）；
 * `'stored'` = 已保存的商家配置。页面据此区分「系统默认值」与「我的配置」。
 */
export interface CraftCalcConfigResponse {
  source: string
  config: CraftCalcConfig
  /**
   * **引擎默认值**（§22 P3 逐键「我改过没有」，issue #5131 增量 2）。
   *
   * ⚠️ **只在显式 `?with_defaults=true` 时后端才附**；且 `defaults_source !== 'engine'` 时**键缺席**
   * —— 「拿不到」**不得**画成「就是默认值」（所以是 `?`，而不是给一份空对象）。
   */
  defaults?: CraftCalcConfig
  /** `'engine'` = `defaults` 可用；`'unavailable'` = 本次取不到（**显式**，不静默）；缺省 = 调用方没要 */
  defaults_source?: 'engine' | 'unavailable'
}

/** 统一规则区一条：工艺变体 ∪ 特殊选项的**路线编排**规则（`action` = insert / remove） */
export interface RouteRule {
  id: number
  /** 触发维：`craft` 工艺 / `option` 特殊选项 / `processing_item` 加工项 / `position` 部位（#4962 加回） */
  trigger_kind?: string | null
  /** 触发键取值 —— **与 ERP 名逐字一致**（#4389 join key 纪律：前端不得拼写或"纠正"） */
  trigger_value?: string | null
  /**
   * 部位限定；`null` / 省略 = **不限部位**（＝任何部位都命中）。
   *
   * 沿革（**不得删**）：issue #4937 曾让它**退场**（该键全 `NULL`、不再参与筛选、前端不得据它渲染）；
   * **issue #4962 加回**（用户裁定「如果有一些工序只能布帘有或者纱帘有，可以在适用条件上设置」）
   * ⇒ 该键**重新参与渲染**：「适用条件」的人话里显示 `部位 = <值>`（见页面 `TRIGGER_KIND_LABEL`），
   * 仍是后端读面回显键（前端**不自造**这个值）。
   * 取值必须是**部位闭词表**里的值（`GET /route-rule-options` 的 `positions`）；限定部位在后端
   * 必须**逐字匹配**当前实例化部位才命中。
   */
  position?: string | null
  action?: string | null
  /** 目标工序（逻辑名）—— issue #4643 起写面落库前归一、读面返回前同样归一（存量行兜底） */
  operation?: string | null
  status?: string | null
  /**
   * 客户单价 —— **元/套**（V77；行业口径：特殊选项按**套**收费）。
   * `null` = **未定价**（**≠ 0 元**，不得渲染成 `¥0.00`）；非 `option` 行恒 `null`（工艺变体不按套计价）。
   */
  customer_unit_price?: number | string | null
}

/** `PUT /api/admin/production/route-rules/{id}/customer-unit-price` 的 body（元/套，issue #4567） */
export interface RouteRuleCustomerPriceParams {
  /**
   * 对客单价（**元/套**）。`null` = 显式改回**未定价**（语义是「还没定价」，**不是** 0 元）。
   * 服务端护栏：非 `option` 行 / 负数 / 超过两位小数 / 非数值 ⇒ 422 逐条理由。
   */
  customer_unit_price: number | string | null
}

/**
 * `POST /api/admin/production/route-rules` 的 body（**新增特殊选项**，issue #4570）。
 *
 * 用户裁定：「只要能新增工序项就行了，并可以设置为特殊选项或者工序，也支持设置单价」。
 * ⚠️ **两本账**：这里的 `customer_unit_price` 是**对客元/套**（`production_route_rules`），
 * 与工序库 `POST /operations` 的 `unit_price`（**计件**，元/米·幅，给工人）**互不换算**
 * ⇒ 本 body **不带** `name` / `group_name` / `unit` / `unit_price` 那套工序字段。
 */
export interface RouteRuleCreateParams {
  /**
   * 触发维（**闭词表**，issue #4616）：`craft` 工艺 / `option` 特殊选项 / `processing_item` 加工项 /
   * `position` **部位**（issue #4962 加回的第 4 档）。
   *
   * 省略 = `option`（**反向护栏**：老调用方/老 bundle 行为一字不变）。`shaped` 是表结构预留、
   * 无种子行 ⇒ 后端收到即 422（前端也不提供该档）。
   */
  trigger_kind?: RouteRuleTriggerKind
  /** 触发值 —— `craft`/`processing_item` 必须**存在于对应词表**；`option` 可新建（#4389 join key 纪律） */
  trigger_value: string
  /** 动作：`insert` 加上 / `remove` 去掉；省略 = `insert`（老调用方行为不变） */
  action?: 'insert' | 'remove'
  /** 目标工序（**逻辑工序名**，与 `production_route_rules.operation` 逐字一致，如 `精裁`） */
  operation: string
  /** 对客单价（**元/套**）；`null` = 未定价。**只允许 `trigger_kind='option'`**（两套账不互读） */
  customer_unit_price?: number | string | null
  /**
   * **规则级部位限定**（issue #4962 加回）：`null` / **省略** = **不限部位**（＝任何部位都命中）。
   *
   * 取值必须是**部位闭词表**里的值（`GET /route-rule-options` 的 `positions`）；非法值后端
   * **422 + `error.details`**（逐条理由就地展示，同其它护栏）。`trigger_kind='position'` 时
   * 前端把它与 `trigger_value` 一起发（值相同）；**其它档省略该键** —— 不拿 `null` 冒充「没填」。
   */
  position?: string | null
}

/** 条件工序规则的触发维（issue #4616；与后端闭词表 `TRIGGER_KINDS` 同口径；#4962 加第 4 档 `position`）。 */
export type RouteRuleTriggerKind = 'craft' | 'option' | 'processing_item' | 'position' | 'sales_form'

/**
 * 规则创建弹窗的**触发值取值域**（issue #4616；`GET /api/admin/production/route-rule-options`）。
 *
 * 手输一个词表里没有的名字 = 建一条**永远不命中**的规则（商家以为配了、加工单上却没有）
 * ⇒ 触发值必须从对应词表取。特殊选项名**不在此列**（可新建，没有第二份词表）。
 */
export interface RouteRuleTriggerOptions {
  /** 活跃工艺词表（`production_crafts`） */
  crafts: string[]
  /** 活跃加工项目录（触发键 = 订单行的加工项名，**精确相等**） */
  processing_items: string[]
  /**
   * **部位闭词表**（`trigger_kind='position'` 的取值域；issue #4962 新增的响应键）。
   * ⚠️ 由后端给出（基线三部位 ∪ 第 4 个部位 `布料`）—— 前端**不得**硬编码成三值或四值字面量
   * （硬编码 = 第二份会漂的词表）；拿不到就读成空列表（下拉无可选项），不回落任何写死的值。
   */
  positions: string[]
}

/**
 * 路线写端点失败时的响应体（护栏理由）—— 后端**真实**信封（issue #4308「冻结补遗 ②」）：
 * `{success:false, error:{code, message, details:[{field, message}]}, suggestion}`。
 * - `error.details[].message`：**逐条**护栏理由（空主线 / 工序不在库 / 重复；🔴「缺必完工序」已随 issue #4961 退场）—— **主口径**；
 * - `error.message`：一句话摘要 —— 仅在 `details` 缺失时退化使用；
 * - `field`：违规维度（如 `operations[2]` / `must_finish`），**只用于定位，不展示给商家**。
 *
 * 前端**不得**把这些理由吞成一句「保存失败」（issue #4307 交付物 1）。
 * ⚠️ 不存在顶层 `error_messages` 字段，`error` 也不是字符串 —— 按那个形状读会让失败路径静默退化。
 */
export interface RoutingGuardErrorBody {
  error?: {
    code?: string
    message?: string
    details?: { field?: string; message?: string }[]
  }
}

/** POST /api/admin/production/operations（新增工序：建新路线时必须有工序可选） */
export interface RouteOperationCreateParams {
  name: string
  group_name?: string
  unit?: string
  unit_price: number
  position?: string
  /**
   * **适用部位**（issue #4614，形态裁定 A）：给了就为每个部位建一行矩阵行
   * （`production_operation_positions`）⇒ 新工序**立刻出现在「工艺项」表里**且可就地定价。
   *
   * ⚠️ 不给 = 今天的行为（只建工序库行）—— 但那样新工序**在界面上无处可见**
   * （「工艺项」表只按矩阵行渲染，原「工序库明细」表已随 #4588 取消）⇒ 本页永远给。
   * 值域 = 矩阵里出现的部位 ∪ 基线三部位（与「新建路线」的适用帘种同一份口径）。
   */
  positions?: string[]
}

/**
 * 「按部位补建矩阵行」的**报数**（issue #4614）：新增路径（`POST /operations` 带 `positions`）与
 * 存量接入路径（`PUT /operations/{id}` 带 `positions`）**同一形状** —— 前端 toast 报的是
 * **服务端真实数字**，不得自行推算（缺结果体时显式报错，不假装成功）。
 */
export interface OperationPositionsAttachResult {
  /** 本次**新建**的矩阵行数 */
  created_positions?: number
  /** 本次**跳过**（已存在，保留商家改过的价）的矩阵行数 */
  skipped_positions?: number
}

/**
 * POST /api/admin/production/operations 的响应（issue #4614）：带 `positions` 时**如实附上**
 * 矩阵行写入结果 —— 前端 toast 报的是**服务端真实数字**，不得自行推算
 * （照 `applySeedTemplate` 的「新增/跳过」报数纪律；缺结果体时显式报错，不假装成功）。
 */
export interface RouteOperationCreateResult
  extends CatalogOperation,
    OperationPositionsAttachResult {
  /**
   * **写面告警**（issue #6117）：**仅**当新建的这道工序不在算料目录内时出现，文案由后端给
   * （`ProductionOperationQueryService.QTY_RULE_MISSING_HINT` = 「该工序不在算料目录内，派工应做
   * 数量将按 1 计」）；其余情况**键不存在**（不是 `null`、不是空串）。
   *
   * <p>语义 = **提示，不是失败** —— 工序照建、响应照 2xx（口径保留兜底 1）；渲染方**不得**把它
   * 当成错误弹窗 / `toast.error` 的素材（issue #6128 判据 1）。</p>
   */
  qty_rule_hint?: string | null
}

/** 缺口语义（GET /api/admin/production/routing-gaps）：两类缺口**语义不同**，不得混渲 */
export interface RoutingGapOperation {
  name: string
  group_name?: string | null
  unit?: string | null
  unit_price?: number | null
  /**
   * **有意挂起、等客户确认**（issue #4261 提问清单：裁剪vs精裁是否两道 / 质检是否每单必做 /
   * 腰靠垫归属 / 罗马帘整套工序 / 纱帘熨烫定型）。
   *
   * ⚠️ 后端 `ProductionOperationQueryService.routingGaps` 明写：**「不要让商家/前端把它们
   * 读成「系统漏了」」** —— 猜出来的工序与单价会**直接算成工人工资**，故一律不猜。
   * ⇒ `true` 的条目必须与真缺口**分开渲染**，且不进「就绪度」的待处理计数。
   */
  pending_confirmation?: boolean
  /** 后端给的可读说明（挂起原因 / 该工序有价但无路线消费）—— 直接展示，不在前端重写一份 */
  note?: string | null
}

/** 库里没有任何（活跃）路线的信号组合 —— 这些组合目前会回落到默认路线 */
export interface RoutingGapSignalKey {
  curtain_type: string
  craft: string
  /** 派生出的完整路线键（如 `罗马帘×韩褶`）—— 服务端给，前端不自己拼 */
  route_key?: string
  /** 命中它时派生出该键的信号关键词 */
  signal?: string
}

/** GET /api/admin/production/routing-gaps */
export interface RoutingGaps {
  unrouted_operations?: RoutingGapOperation[]
  unrouted_operation_total?: number
  pending_confirmation_total?: number
  signal_keys_without_route?: RoutingGapSignalKey[]
}

// ── 加工费组合定价（issue #4386；契约所有者 = 后端 4386）────────────────────────
// 口径（用户裁定 2026-09-19）：「不是每个加工项收取一个费用，而且通常是组合」
// 「选配完的一个商品只会收取一种加工费」⇒ 一行 = 一组选配特征 → 一个单价（元/米）。

/**
 * 一行加工费组合定价。
 *
 * ⚠️ `composition_key` 是**服务端归一化**后的匹配键（与书写顺序无关）——
 * 前端**只读**它，**绝不**自己拼（自己拼 = 第二份口径，漂移后页面显示的组合与库里不是同一个）。
 * `items` 与 `composition_key` **同源**，展示用。
 */
export interface FeeCombination {
  id?: string
  /** 归一化后的选配特征集合（如 `定型+打孔+韩褶`）—— 取价的匹配键 */
  composition_key: string
  /** 归一化后的特征名有序列表（展示用） */
  items?: string[]
  /** 加工费单价（元/米） */
  unit_price?: number
  /** 展示单位（服务端给「元/米」） */
  unit?: string
  status?: string
  sort_order?: number
  /** provenance：实证 / 推算 / 占位待确认；null = 未知（商家自建） */
  source?: string | null
  updated_at?: string | null
}

/** GET /api/admin/production/processing-fee-combinations */
export interface FeeCombinationsResponse {
  total?: number
  combinations?: FeeCombination[]
}

/** POST /api/admin/production/processing-fee-combinations body（**只提交勾选集合**，key 由服务端归一） */
export interface FeeCombinationCreateParams {
  items: string[]
  unit_price: number
  sort_order?: number
  source?: string
}

/** PUT /api/admin/production/processing-fee-combinations/{id} body（部分更新） */
export interface FeeCombinationUpdateParams {
  unit_price?: number
  status?: string
  source?: string
  sort_order?: number
}

/** 未定价组合（GET /api/admin/production/processing-fee-gaps）—— 每一条都是**可行动项** */
export interface FeeGapCombination {
  composition_key: string
  items?: string[]
  /** 该组合在订单里出现的次数（商家按成交热度排序补价） */
  order_count: number
  note?: string
}

export interface FeeGaps {
  unpriced_combinations?: FeeGapCombination[]
  unpriced_combination_total?: number
  /** 已扫描的订单行数（缺口扫描有上限，超限时 scanned_truncated=true —— 不静默） */
  scanned_order_items?: number
  scanned_truncated?: boolean
}

export interface PieceworkWorkerAmount {
  worker_name: string
  amount: number
  qty: number
}

export interface PieceworkReportOperationAmount {
  /**
   * ⚠️ **工人端快照名**（变体名，如 `精裁-布`）：其它消费者仍要读它 ⇒ 保留；
   * **web 界面不得直接渲染该键**（issue #4621）—— 计件页用 `operationDisplayName()` 渲染。
   */
  operation: string
  /** 逻辑工序名（后端读时派生）；老数据可能缺 ⇒ helper 退回 `operation` 原文 */
  logical_name?: string | null
  /** 部位（如 `布帘`）；部位无关工序 / 老数据为空 ⇒ 只显示逻辑名 */
  position?: string | null
  amount: number
  qty: number
}

/**
 * 下钻维度行（issue #4347 §3.2 / 真值源 §4 的下钻链：部位 → 套）。
 *
 * <p>后端由**同一份聚合**产出（与按人/按工序同源）⇒ 各维合计恒等于 total。
 * 键名两维不同：部位用 `position_name`，套用 `set_no`（#4725：套 = **樘窗**（`craftLineId` 组），
 * 不是订单行 —— 键名此前叫 `order_item_id`，把「套」谎称成「订单行」）。</p>
 */
export interface PieceworkDrillDownRow {
  position_name?: string
  set_no?: string
  amount: number
  qty: number
}

/** GET /api/admin/production/piecework/summary?period=YYYY-MM[&worker_name=]（issue #4205） */
export interface PieceworkReport {
  period: string
  total: number
  per_worker: PieceworkWorkerAmount[]
  per_operation: PieceworkReportOperationAmount[]
  /** 按部位下钻（真值源 §4 下钻链） */
  per_position?: PieceworkDrillDownRow[]
  /** 按套下钻（`set_no` = 樘窗/套的**套号**；无号时 = 樘窗组键，issue #4725） */
  per_set?: PieceworkDrillDownRow[]
  /** 未定价块（V90，issue #4696）：与 per-order 汇总**同一份聚合** ⇒ 两处恒等 */
  unpriced?: UnpricedPiecework
}

/**
 * 计件结算单的明细行（issue #5653）——
 * 与报表 `per_operation[]` 是**同源子集**（同一次聚合读数，生成时落定）。
 */
export interface PieceworkSettlementLine {
  operation: string
  qty: number
  amount: number
}

/**
 * 一行结算单（issue #5653）：某期间 × 某工人的应发金额，**生成即冻结**。
 *
 * <p>`voided` / `void_reason` / `voided_at` / `voided_by` = 作废留痕：作废**不删行**，
 * 故列表里旧单仍在、能答出「谁在什么时候、为什么」。</p>
 */
export interface PieceworkSettlement {
  id: string
  period: string
  worker_name: string
  total_amount: number
  line_items: PieceworkSettlementLine[]
  generated_by?: string | null
  generated_at?: string | null
  voided: boolean
  voided_at?: string | null
  voided_by?: string | null
  void_reason?: string | null
  /** 详情 / 生成响应才有：该期间现取的报表读数（同源在消费面上可见） */
  summary_total?: number | null
}

/** GET /api/admin/production/piecework/settlements?period=YYYY-MM&include_voided=` */
export interface PieceworkSettlementList {
  period: string | null
  total: number
  /** 该期间已作废的条数（列表默认折叠已作废，用它做「已作废 N 张」的入口） */
  voided_count: number
  items: PieceworkSettlement[]
}

/**
 * 工序可写字段（PUT /api/admin/production/operations/{id}，issue #4204；scope 见 #4384 A1）。
 *
 * ⚠️ **退场的是「可写键」，不是「读面键」**（issue #4960 / #4961 的同一口径）：
 * `is_must_finish` 从**本写面类型**删除（商家面不再有「必完」这个配置项 ⇒ 写了没人发），
 * 但它在**各自读面类型**上**一律保留**（见 `ProductionOperation` / `CatalogOperation` /
 * `OperationPosition` / `OperationLayerDeliveryRow`）—— 读面契约键一字不动。
 * `scope` **可写键保留**：它仍是后端契约键，且本包只删商家写面（本仓当前无调用点发它）。
 */
/**
 * **工序**状态取值域（`production_operations.status`）。
 *
 * 🔴 真值源 = `backend/admin-api/src/main/java/com/migao/admin/service/ProductionOperationCommandService.java`
 * 的 `STATUSES`（`Set.of("active","disabled")`，与路线域 `ProductionRoutingCommandService.STATUSES`
 * 同一份词表）—— 后端受理的就这两个值，别的一律 **422**。
 *
 * ⚠️ **别把它与「加工项」的词表混起来**（issue #6103 的病根）：`ProcessingItemStatus = 'active' | 'inactive'`
 * （`processing_items` 域）**不是**工序域的词表 —— 工序域**没有** `inactive`，写它必被拒
 * （实测 `PUT /api/admin/production/operations/{id}` `{"status":"inactive"}` ⇒ **422**「status 仅支持 active/disabled」）。
 * 写成**联合类型**（不是裸 `string`）就是为了让这类「抄错域」的值在**编译期**当场红
 * （`tsc` 认得出，裸 `string` 认不出）；跨端一致性由
 * `tests/unit_ci_workflows/test_operation_status_vocab_parity.py` 机械判红。
 */
export type ProductionOperationStatus = 'active' | 'disabled'

export interface ProductionOperationUpdateParams {
  unit_price?: number
  is_start_marker?: boolean
  status?: ProductionOperationStatus
  unit?: string
  group_name?: string
  sort_order?: number
  /** 作用域（V67，issue #4384 A1）：position 部位级 / set 套级（每樘窗一次） */
  scope?: ProductionScope
  /**
   * **按部位补建矩阵行**（issue #4614 范围补口，**存量孤儿接入路径**）：只**补**缺失的
   * `(逻辑名, 部位)` 行 —— 已存在的活跃行**跳过**（不覆盖已定价的格）、**不删**任何已有行；
   * 响应附 `created_positions` / `skipped_positions` 如实报数。
   * 停用工序不接部位（422）。值域与新增工序同一份（矩阵里出现的部位 ∪ 基线三部位）。
   */
  positions?: string[]
}

// 物流信息
export interface LogisticsInfo {  logisticsCompany?: string
  trackingNo?: string
  /**
   * 发货人（发货单纸面「经手人」，issue #3768）。
   * 存量已发货订单为 undefined/NULL（历史上从未采集）→ 纸面该栏显示「-」
   * （#3818 裁定，与 #3768 判据一致；不得留白、不得 undefined/null）。
   */
  shipperName?: string
  status?: string
  shippingMethod?: 'logistics' | 'none'  // 物流发货 / 无需物流
}

// 订单状态变更历史
export interface StatusHistory {
  status: OrderStatus
  time: string
  operator?: string
  remark?: string
}

// 订单主体
export interface Order {
  id: string
  orderNo: string
  customerName: string
  customerPhone: string
  customerAddress?: string
  /**
   * **安装小区**（订单级，2026-10-26 新增）：帘子最终装进的那一户人家所在的小区。
   * 只随货打印（水洗唛 / 成品出库单 / 入库标签），不参与算料 / 计价 / 检索 / 统计。
   * 空 ⇒ 纸面不印该行（不印「—」占纸）。
   */
  installCommunity?: string
  totalAmount: number          // 累计金额
  actualAmount: number         // 实收款
  discountAmount?: number      // 优惠金额 (issue #672)
  refundAmount?: number        // 已退款金额（>0 表示订单已退款；退款不再改变订单状态）
  refundAt?: string            // 退款时间
  status: OrderStatus
  hasProcessing: boolean       // 是否含加工
  /**
   * **发货前是否有需要报工的作业**（issue #7079 第 5 包；后端键 `needs_work`，详情面下发）
   * = 含加工项 **或** 有卖布行 —— 后端唯一实现点 = `OrderShipGuard.needsWork`（发货守卫读的同一份）。
   *
   * ⚠️ 布尔形态与下面 `work_order_kind` **同源**（`work_order_kind !== null`），这里只如实声明 wire 键；
   * 前端**唯一读点**是 `lib/processing-order.ts` 的 `workOrderKindOf`（它同时承载「要不要作业」与「要哪一型」，
   * 两处都读会分裂口径）。🔴 **wire 键是 snake_case 冻结键**（issue #7319）—— 声明成 camelCase 就永远读不到。
   * 🔴 前端**不许**按「`processingItems` 长度」或「有没有卖布行」自己再推一次（那是第四份口径）。
   */
  needs_work?: boolean
  /**
   * **没有作业单时该生成哪一型**（后端键 `work_order_kind`）：`processing` 加工单 /
   * `outbound` 出库作业单；缺键 = 无需要报工的作业（订单直发，屏上不该出现生成入口）。
   *
   * 🔴 这是「发货前要不要作业」在前端的**唯一读点**（`lib/processing-order.ts` 的 `workOrderKindOf`）：
   * 详情页的生成出口、发货页的前置守卫、详情页的发货入口三处一律读它 —— 卖布单（行上没有加工项）
   * 只读 `processingItems` 会被判成「不需要作业」，那正是本单修前的形态。
   *
   * 与 `ProcessingOrder.order_kind` **同一份词表**（本键只在**还没有**作业单时才有值，
   * 有单之后类型以那张单自己的 `order_kind` 为准）。屏上一律渲染中文业务名（走
   * `workOrderKindLabelOf`），机器键不上屏。
   *
   * 🔴 **wire 键 = snake_case 冻结键 `work_order_kind`**（issue #7319）：后端
   * `OrderDetailResponse` 用 `@JsonProperty("work_order_kind")` 下发，前端无响应键变换
   * ⇒ 在这里声明成 camelCase 会让整条读面静默失效（生成作业单入口永不出现）。
   */
  work_order_kind?: 'processing' | 'outbound' | null
  // 🔴 issue #7110：`paymentDeadline`（支付截止时间）**已删** —— 系统没有这个真值源：
  // `orders` 无该列、无任何写入点、也没有「超时未付 ⇒ 自动取消」的规则 ⇒ 详情页那个
  // 「支付倒计时」**从来没有渲染过**（前置判断恒为假）。按幽灵字段撤下；
  // 若日后真要「支付截止」，先补后端真值源（列 + 下单冻结写入点）再回加本键。
  // 🔴 issue #7078：`paymentNo`（支付宝交易号）**已删** —— 系统没有在线支付交易号的真值源，
  // 该行已从屏幕撤下；留着本键就是「幽灵字段」（#6882 同类，编译器与测试都不拦 ⇒ 恒 "-"）。
  paidAt?: string              // 支付时间（orders.paid_at：确认收款时刻，服务端下发）
  shippedAt?: string           // 发货时间（orders.shipped_at，V148；#7078 起详情面下发）
  receivedAt?: string          // 确认收货时间（orders.received_at：进入已完成的时刻）
  items?: OrderItem[]          // 商品明细
  processingItems?: OrderProcessingItem[]  // 加工项列表
  logistics?: LogisticsInfo    // 物流信息
  /**
   * **常用物流/快递**（issue #4874；后端 #4872 在 `orders` 上新增的两列，
   * `OrderDetailResponse` 已透出）：`express` 快递 / `logistics` 物流专线。
   * 建单时由下单页把客户档案带出的值随单落库 ⇒ 发货页据此**优先**带出（缺省才回落到
   * 按收货手机号反查客户档案，见 `orders/[id]/ship/ShipOrder.tsx`）。
   */
  logisticsType?: string | null
  /** **常用物流公司**（issue #4874；同上）：自由文本 */
  logisticsCompany?: string | null
  statusHistory?: StatusHistory[]
  remarks?: OrderRemark[]      // 备注列表
  closeReason?: string         // 关闭原因
  /** 订单作废标记（issue #10182）：`voidedAt` 非空 = 已作废（仅展示，不参与任何业务计算/操作） */
  voidedAt?: string
  voidedBy?: string
  voidReason?: string
  remark?: string              // 兼容旧字段
  createdAt?: string
  updatedAt?: string
  /**
   * **加急**（issue #5177；库列 `orders.is_urgent` NOT NULL DEFAULT FALSE）。
   *
   * 🔴 这是**订单级**真值，与售后工单的 `priority` **零联动**：不共享来源、不同步、不互读
   * （两者只是命名风格相近）。缺省 `false` = 不加急 —— 前端**不做**客户端默认，读服务端值。
   */
  isUrgent?: boolean
  /** **外发加工**（V194，issue #7746 后续）：true ⇒ 不进成批候选、派单时必须选承接方（加工厂）。 */
  isOutsourced?: boolean
  /**
   * **要求到货日**（issue #5177；库列 `orders.required_delivery_date`，DATE）。
   * `YYYY-MM-DD`；`null` = **未指定**（不猜、不写死默认）。
   */
  requiredDeliveryDate?: string | null
  /**
   * **制单人姓名**（issue #5835；库列 `orders.created_by_name`，V142 的**姓名快照**）——
   * 销售订单「制单人」列读它。`null` / 缺省 = **未采集**（存量单 / 内部服务占位 / 匿名 /
   * C 端自助下单）⇒ 列表渲染「—」，**不做客户端默认**（「没采集」不许静默留空）。
   *
   * 🔴 **不是** `userId`（那是「下单用户 ID / C 端数据隔离依据」）：两者是不同字段、不同口径。
   */
  createdByName?: string | null
}

// ===== 表单与请求参数 =====

// 订单列表查询参数
export interface OrderListParams extends PageParams {
  orderId?: string             // 订单ID精准搜索
  receiver?: string            // 收货人姓名或手机号精准搜索
  startDate?: string           // 开始日期 (YYYY-MM-DD)
  endDate?: string             // 结束日期 (YYYY-MM-DD)
  productCode?: string         // 商品货号精准搜索
  productTitle?: string        // 商品标题模糊搜索
  hasProcessing?: boolean | '' // 是否加工筛选
  status?: OrderStatus | 'processing' | ''  // 状态筛选
  keyword?: string             // 关键词搜索（售后关联订单等场景）
  /**
   * **制单人**（issue #5835）：后端按 `created_by_name` 快照列做**模糊**匹配（`LIKE %值%`）。
   * 空串 / 缺省 = 不过滤。存量单（该列 NULL）**不参与**筛选 —— 筛了就只出有制单人的单。
   */
  creator?: string
}

// 订单表单数据（创建/编辑）
export interface OrderFormData {
  customerName: string
  customerPhone: string
  customerAddress?: string
  /**
   * **安装小区**（issue #7856）：订单级、整单一个值 —— 帘子最终装进的那一户人家所在的小区。
   * 🔴 **不是收货地址**（货发给下单的窗帘店）。服务端落 `order_items.processing_info.installCommunity`
   * 并**扇出到每行**；缺值 ⇒ **键不出现**（空白 = 未填）。
   */
  installCommunity?: string
  actualAmount?: number           // 实收款（用户输入的实际收款金额）
  discountAmount?: number         // 优惠金额（后端校验 应收-优惠≈实收，必须随单携带）
  /**
   * **常用物流/快递**（issue #4874 顶层新列，后端 #4872）：`express` 快递 / `logistics` 物流专线。
   * 缺值不传 —— 「未指定」与「快递」是两个真值，写死默认值就是编造（#4419 同族口径）。
   */
  logisticsType?: string
  /** **常用物流公司**（issue #4874 顶层新列）：自由文本（词表只是候选，允许自定义） */
  logisticsCompany?: string
  /**
   * **加急**（issue #5177）：**缺省 = 不传 = 不加急**（库列 NOT NULL DEFAULT FALSE）。
   * 🔴 未勾选时本键**不得出现**在请求体里 —— 「没填」与「显式不加急」在请求体上要能区分，
   * 且页面**不得默认勾上**。与售后 priority 零联动。
   */
  isUrgent?: boolean
  /** **外发加工**（V194）：`true` ⇒ 派单时必须选承接方；未勾选时本键不得出现（同 isUrgent 的三态纪律）。 */
  isOutsourced?: boolean
  /**
   * **要求到货日**（issue #5177）：`YYYY-MM-DD`。
   * **缺省 = 不传 = 未指定**（不猜）—— 未填时本键**不得出现**在请求体里。
   */
  requiredDeliveryDate?: string
  remark?: string
  items: OrderItemFormData[]
}

/**
 * 订单加急 / 到货日的**改单**入参（issue #5177）——
 * `PUT /api/admin/orders/{id}/urgency`（**订单页**上直接改，不是售后页）。
 *
 * 三态口径（与冻结契约逐字一致）：
 * - `isUrgent === null` / 缺省 ⇒ **本字段不改**；
 * - `requiredDeliveryDate === null` / 缺省 ⇒ **本字段不改**；
 * - `requiredDeliveryDate === ''` ⇒ **清空**到货日；
 * - `requiredDeliveryDate === 'YYYY-MM-DD'` ⇒ 设置。
 * 非法日期格式 / 订单不存在 ⇒ 422。
 */
export interface OrderUrgencyParams {
  isUrgent?: boolean | null
  /**
   * 外发加工标记（V194，issue #7746 后续）：`null` / 缺省 ⇒ **本字段不改**；
   * `true` / `false` ⇒ 显式设值（后者 = 收回自做）。
   */
  isOutsourced?: boolean | null
  requiredDeliveryDate?: string | null
}

/**
 * **待付款订单内容编辑**入参（issue #5842）—— `PUT /api/admin/orders/{id}/content`。
 *
 * 用户 2026-10-01 裁定「买家未付款的订单要允许修改」，范围 = 收货信息 + 商品明细（商品/数量/单价）
 * + 加工项 + 金额重算；入口 = 订单详情页的「修改订单」。
 *
 * 🔴 **这里没有 `subtotal` / `totalAmount`**（与建单的 `OrderFormData` 不同）：金额一律由服务端
 * 按新明细 + 新加工项重算，客户端的金额不参与落库与校验 —— 不给字段比"收了再忽略"更不容易被误用。
 *
 * 未传 `discountAmount` / `actualAmount` ⇒ 服务端**沿用订单原值**（不清零）；随后照常校验
 * 「应收 − 优惠 ≈ 实收（容差 0.01）」⇒ 改了明细就要显式给出新的实收（本页表单默认带出原值）。
 */
export interface OrderContentUpdateParams {
  customerName: string
  customerPhone: string
  customerAddress?: string
  /**
   * **安装小区**（issue #7856）：`undefined`（未传）⇒ 服务端**沿用原值**；空串 ⇒ **清空**；
   * 其余 ⇒ 归一后扇出到每行。件级「安装位置」不在这里 —— 它走每行的
   * `processingInfo.installRoom`（写侧 DTO 没有 item 一级字段，放一级会被静默丢掉）。
   */
  installCommunity?: string
  discountAmount?: number
  actualAmount?: number
  items: OrderContentUpdateItem[]
}

/** 内容编辑的明细行（字段集 = 建单行里**可编辑**的那些；`subtotal` 刻意缺席，见上） */
export interface OrderContentUpdateItem {
  /** 原订单行 id（issue #10460）：带它 ⇒ 服务端原地更新该行；缺省 ⇒ 新增行 */
  id?: string
  productId?: string
  productName: string
  quantity: number
  unitPrice: number
  width?: number
  height?: number
  processingInfo?: Record<string, unknown>
  /** 本行售卖方式偏好：`bulk_cut` 散剪 / `full_roll` 整卷；缺省 = 未指定（不猜） */
  sellingMethod?: string
}

// 订单明细表单
export interface OrderItemFormData {
  productId?: string
  productName: string
  quantity: number
  unitPrice: number
  width?: number
  height?: number
  processingInfo?: Record<string, unknown>
  subtotal: number
}

// 订单状态更新参数
export interface OrderStatusUpdateParams {
  status: OrderStatus
  logistics?: {
    company: string
    trackingNo: string
    shippingMethod?: 'logistics' | 'none'
  }
}

// 物流信息表单
export interface LogisticsFormData {
  company: string
  trackingNo: string
  /**
   * 发货方式（issue #6239）：`logistics` 物流发货 / `none` 无需物流。
   *
   * ⚠️ **可缺席**（issue #6254）：缺席 = 这条记录**没有采集过**发货方式
   * （`order_logistics.shipping_method` 为 NULL —— 工人 / 商家 / 生产 / 智能体那几条发货写面
   * 从不写这一列，且它们**结构性不产生「无需物流」语义**）⇒ 下发时**省略该键**，
   * 后端按「不传 = 不改」保留原值，**不把它静默写成 `logistics`**。
   */
  shippingMethod?: 'logistics' | 'none'
  /** 发货人（发货单「经手人」，issue #3768）：默认预填当前登录人姓名，可改成实际发货人 */
  shipperName?: string
  /** 物流类型：express 快递 / logistics 物流专线（issue #4419；后端 order_logistics.logistics_type，V47） */
  logisticsType?: string
}

// 关闭订单参数
export interface CloseOrderParams {
  reason: string               // 关闭原因
  remark?: string              // 其它原因备注
}

// ========== 客户管理类型 ==========

// 客户来源渠道
// 后端值：wechat_mini / wechat_mp / web / h5 / order（订单自动建档）
export type CustomerChannel = 'wechat_mini' | 'wechat_mp' | 'web' | 'h5' | 'order'

// 客户来源渠道标签映射
export const CustomerChannelLabels: Record<CustomerChannel, string> = {
  wechat_mini: '微信小程序',
  wechat_mp: '公众号',
  web: 'Web',
  h5: 'H5',
  order: '订单',
}

// 客户标签
export interface CustomerTag {
  id: string
  name: string
  color: string
  customerCount?: number
  createdAt?: string
}

// 客户标签表单
export interface CustomerTagFormData {
  name: string
  color: string
}

// 客户类型
// 注意：后端 CustomerProfile 实体直接序列化返回，字段名使用 wechatNickname / sourceChannel / avatarUrl，
// 且 vipLevel 是字符串（normal/vip1/vip2/vip3）；这里同时声明前端期望字段与后端字段，以兼容渲染。
export interface Customer {
  id: string
  // —— 前端别名字段（可选，便于自定义/Mock 数据）——
  name?: string
  nickname?: string
  avatar?: string
  channel?: CustomerChannel
  // —— 后端 CustomerProfile 原始字段 ——
  wechatNickname?: string
  avatarUrl?: string
  sourceChannel?: CustomerChannel | string
  // —— 公共字段 ——
  phone?: string
  // 后端返回字符串（normal/vip1/vip2/vip3），前端 mock 用数字
  vipLevel?: number | string | null
  tags?: CustomerTag[] | null
  remark?: string
  lastActiveAt?: string
  createdAt?: string
  // —— 地区（后端 CustomerProfile 省市区；#3102 下单选客户回填地址前缀）——
  regionProvince?: string
  regionCity?: string
  regionDistrict?: string
  // —— 默认收货信息与常用物流（issue #4419 / #3984，后端 CustomerProfile 原始列名）——
  // 收货地址优先于上面的 region* 回填（region* 是客户所在地区，不是收货地址）
  defaultReceiverName?: string
  defaultReceiverPhone?: string
  defaultReceiverAddress?: string
  /** express 快递 / logistics 物流专线（customer_profiles.default_logistics_type） */
  defaultLogisticsType?: string
  defaultLogisticsCompany?: string
}

// 客户列表查询参数
// 后端接收参数名为 sourceChannel；vipLevel 为字符串（normal/vip1/vip2/vip3）。
export interface CustomerListParams extends PageParams {
  keyword?: string
  channel?: CustomerChannel | ''
  sourceChannel?: CustomerChannel | string | ''
  vipLevel?: number | string | ''
  tagId?: string
}

// 客户详情（含订单和会话）
export interface CustomerDetail extends Customer {
  orders?: CustomerOrder[]
  sessions?: CustomerSession[]
}

// 客户档案（后端 CustomerProfile 实体序列化返回）
// GET /api/admin/customers/{id} → profile 字段
export interface CustomerProfile {
  id?: string
  wechatNickname?: string
  avatarUrl?: string
  phone?: string
  sourceChannel?: CustomerChannel | string
  // 后端返回字符串（normal/vip1/vip2/vip3）
  vipLevel?: number | string | null
  // 备注（后端字段名 agentNotes）
  agentNotes?: string
  lastActiveAt?: string
  registeredAt?: string
  // —— 默认收货信息与常用物流（issue #4419，V70 / #3984，V47）——
  defaultReceiverName?: string
  defaultReceiverPhone?: string
  defaultReceiverAddress?: string
  /** express 快递 / logistics 物流专线 */
  defaultLogisticsType?: string
  defaultLogisticsCompany?: string
}

// 客户详情页响应（后端契约：{ id, profile, tags, orders, sessions }）
/**
 * 客户授信与往来读数（issue #7370）。
 *
 * `creditLimit == null` = **未启用授信**（老客户默认）—— 与「额度 0」必须可区分：
 * 后者 `available = 0` 且任何赊销都被服务端拒绝。
 */
/**
 * 供应商主数据（issue #7369，P0-1 段 1）。
 *
 * `paymentTermsDays`：null = 未设置 / 0 = 现结 / 正数 = 账期天数；
 * `status`：active 在用 / inactive 停用（停用后不可被新单据选中，段 2 在单据写面拦）。
 */
export interface Supplier {
  id: string
  name: string
  contactName?: string | null
  contactPhone?: string | null
  paymentTermsDays?: number | null
  status: 'active' | 'inactive'
  /** 档案类型（issue #7723）：material 采购供应商（缺省）/ processor 外发加工厂。 */
  type?: 'material' | 'processor'
  remark?: string | null
  createdAt?: string
  updatedAt?: string
}

/** 派单页「承接方」下拉选项（issue #7723）：只含在用的加工厂（id + 名称）。 */
export interface ProcessorOption {
  id: string
  name: string
}

/** 「待指派」的入库单供应商名（issue #7369 段 2）：文本有、档案没挂。 */
export interface UnassignedInboundSupplier {
  supplierName: string
  orderCount: number
  lastInboundDate?: string | null
}

/** 采购单状态（后端派生，前端只读）。 */
export type PurchaseOrderStatus = 'ordered' | 'partially_received' | 'received' | 'closed'

/** 采购单读面（issue #7369 段 4）：已收/未收是派生值。 */
export interface PurchaseOrderView {
  id: string
  poNo: string
  supplierId: string
  supplierName?: string | null
  orderDate: string
  expectedDate?: string | null
  status: PurchaseOrderStatus
  totalAmount: number
  remark?: string | null
  closedAt?: string | null
  closedReason?: string | null
  items: {
    id: string
    skuId: string
    productId?: string | null
    quantity: number
    unitPrice: number
    amount: number
    receivedQuantity: number
    remainingQuantity: number
    /** 展示名（issue #7567，服务端解析）：收货面认商品用 —— 缺值 = 该 SKU 已删/查不到，**不拿 skuId 顶替** */
    productName?: string | null
    skuCode?: string | null
    colorName?: string | null
    doorWidth?: string | null
  }[]
  receipts: { id: string; itemId: string; quantity: number; receivedAt: string; inboundOrderId?: string | null; inboundNo?: string | null }[]
}

/** 建采购单请求（状态由后端派生，请求里没有 status）。 */
export interface PurchaseOrderCreateRequest {
  supplierId: string
  orderDate?: string | null
  expectedDate?: string | null
  remark?: string | null
  items: { skuId: string; quantity: number; unitPrice: number; productId?: string | null }[]
}

/** 付款方式域（与后端 CHECK 逐值同域）。 */
export type SupplierPaymentMethod = 'cash' | 'transfer' | 'wechat' | 'alipay' | 'other'

/** 付款单读面（issue #7369 段 3-B）：`unallocatedAmount` = 未冲抵（预付/待勾对）。 */
export interface SupplierPaymentView {
  id: string
  paymentNo: string
  supplierId: string
  paidAt: string
  amount: number
  allocatedAmount: number
  unallocatedAmount: number
  method: SupplierPaymentMethod
  referenceNo?: string | null
  remark?: string | null
  status: 'posted' | 'voided'
  voidedAt?: string | null
  voidedReason?: string | null
  allocations: { inboundOrderId: string; inboundNo?: string | null; amount: number }[]
}

/** 登记付款的请求体（allocations 省略 = 整笔挂账/预付）。 */
export interface SupplierPaymentRequest {
  supplierId: string
  paidAt?: string | null
  amount: number
  method: SupplierPaymentMethod
  referenceNo?: string | null
  remark?: string | null
  allocations?: { inboundOrderId: string; amount: number }[]
}

/** 一家供应商的应付对账面（issue #7369 段 3-A）：A 段只做对账视图，`paymentsRecorded=false` 表示「未做付款登记」。 */
export interface SupplierPayable {
  supplierId: string
  supplierName: string
  status: 'active' | 'inactive'
  receivedAmount: number
  orderCount: number
  firstInboundDate?: string | null
  lastInboundDate?: string | null
  paidAmount: number
  paymentsRecorded: boolean
  outstanding: number
}

/** 应付对账汇总（合计 + 诚实标记）。 */
export interface SupplierPayableSummary {
  suppliers: SupplierPayable[]
  totalReceived: number
  totalOutstanding: number
  paymentsRecorded: boolean
}

export interface CustomerCreditStatus {
  customerId: string
  creditLimit: number | null
  paymentTermsDays: number | null
  outstanding: number
  available: number | null
}

export interface CustomerDetailResponse {
  id: string
  profile: CustomerProfile
  tags?: CustomerTag[] | null
  orders?: CustomerOrder[]
  sessions?: CustomerSession[]
}

// 客户订单摘要
export interface CustomerOrder {
  id: string
  orderNo: string
  totalAmount: number
  status: string
  createdAt: string
}

// 客户会话摘要
export interface CustomerSession {
  id: string
  lastMessage: string
  channel: string
  isAI: boolean
  createdAt: string
}

// ========== 系统设置类型 ==========

// AI 配置（issue #9784：定义拆到 `./ai-config`，本文件只 re-export —— 冻结行数只许下降）
export type { AiConfig } from './ai-config'

// 系统设置
// #3103: notificationEmail 为僵尸字段（站内信无需邮箱，后端无邮件消费逻辑），已从类型移除
export interface SystemSettings {
  companyName: string
  logo?: string
  notificationEnabled: boolean
  /**
   * 启用批量派单（issue #10026）：默认关闭。
   * 关闭 ⇒ 订单创建后直接下发加工（跳过批量派单）；开启 ⇒ 订单进入批量派单流程。
   */
  batchDispatchEnabled?: boolean
  /**
   * 企业编码（issue #5485）：员工登录标识 `用户名@企业编码` 的后半段。
   *
   * 走**既有** `GET/PUT /api/admin/settings`（后端**没有**新开 `/api/admin/tenant/code`，
   * 见 PR #5492 的偏差项 1）。格式 `^[a-z0-9][a-z0-9_-]{1,31}$`（**含下划线** ——
   * 存量 `tenant_7478359537` 就是这种形态），全平台唯一、另有保留字黑名单。
   * ⚠️ 前端**不自己写正则**：非法 / 被占用 / 保留字一律由服务端 422 的 message 说明原因。
   */
  code?: string
}

/**
 * 企业收款二维码（issue #3990 建实体，issue #4965 起用于报价单页脚「扫码支付」）。
 *
 * 后端 `GET /api/admin/settings/payment-qrcodes` 按 `payment_type` 分组返回
 * （`{wechat: {...}, alipay: {...}}`），实体字段为 camelCase：
 * `imageUrl` 收款码图片地址 / `payeeName` 收款主体名称 / `status` active|disabled。
 * ⚠️ 平台不经手资金（二清规避）—— 码是商家自己的，纸面只透出图片与收款主体。
 */
export interface PaymentQrcode {
  paymentType?: string
  imageUrl?: string
  /** 服务端内联的图片 data URL（issue #10169：纸面 / 截图直接用，不依赖 OSS CORS）；取不到则缺席 */
  imageDataUrl?: string
  payeeName?: string
  remark?: string
  status?: string
}

/** 收款码表：键 = `wechat` / `alipay`（后端 map 口径） */
export type PaymentQrcodeMap = Record<string, PaymentQrcode>

// 注：原 `ChangePasswordParams`（对应 `PUT /api/admin/settings/password`，带 confirmPassword）
// 已随 issue #5485 删除 —— 全仓零调用方（含测试）。该端点在**后端仍在**、但前端从未接线
// （企业设置页的「修改密码」入口自 #3006 起就没有恢复）；前端唯一的改密路径是
// `POST /api/auth/password/change`（见下）。留着那个包装 = 一条指向旧端点的死代码，
// 后来人极易误用（issue #5485 的评审裁定：死代码是负债，顺手删）。

/**
 * 自助改密请求（`POST /api/auth/password/change`，issue #5485）。
 *
 * body 只有这两个键 ——「确认新密码」是**纯前端**校验，不进请求体。
 * 成功后响应**直接带新凭据**（LoginResponse，含新 accessToken 与 mustChangePassword=false），
 * 前端不必再手动刷新一次。
 */
export interface EmployeeChangePasswordParams {
  oldPassword: string
  newPassword: string
}

// 登录日志（对应后端 AuditLog action=login 的字段）
export interface LoginLog {
  id: string
  userId?: string
  userName?: string
  ipAddress?: string
  userAgent?: string
  createdAt: string
}

// 操作日志（全量审计；`action=login` 的固定视图另见 LoginLog）
export interface AuditLogEntry {
  id: string
  userId?: string
  userName?: string; actorName?: string
  /** 动作动词：login / login_failed / logout / create / update / delete / confirm_payment… */
  action?: string
  /** 资源类型：order / employee / product / settings / auth… */
  resourceType?: string
  /** AI 工具名（仅 resourceType=agent_tool 有值） */
  toolName?: string
  resourceId?: string
  resourceName?: string
  /** 结构化详情（含 success / args / reason 等，已脱敏） */
  actionDetails?: Record<string, unknown> | null
  ipAddress?: string
  userAgent?: string
  createdAt: string
}

// ========== Dashboard 类型 ==========

// Dashboard 统计数据
export interface DashboardStats {
  todayOrders: number
  /** 🔴 `null` = **无上期可比**（上期为 0）—— 与「与上期持平(0%)」**语义不同**，不得折叠成 0 */
  todayOrdersChange: number | null
  todaySales: number
  /** 🔴 `null` = **无上期可比**（上期为 0）—— 与「与上期持平(0%)」**语义不同**，不得折叠成 0 */
  todaySalesChange: number | null
  totalCustomers: number
  newCustomersToday: number
  activeSessions: number
  aiSessionRate: number
  monthRevenue: number
  /** 🔴 `null` = **无上期可比**（上期为 0）—— 与「与上期持平(0%)」**语义不同**，不得折叠成 0 */
  monthRevenueChange: number | null
  totalProducts: number
  totalOrders: number
  totalTickets: number
  // 待处理区 3 卡片 (#387, #1396)
  pendingShipOrders: number
  /** 待支付订单数（issue #5792 第二阶段）—— 与「待发货」并列的风险面 */
  pendingPaymentOrders: number
  /** 超时工单数（issue #5792；口径 = `AfterSalesTicketMapper.applyOverdue`，与列表筛选同源） */
  overdueTickets: number
  processingPendingOrders: number
  lowStockItems: number
}

// 商品销量排行
export interface ProductRanking {
  rank: number
  productId: string
  productName: string
  salesQty: number
  salesAmount: number
  qtyDisplay: string
  amountDisplay: string
  dailyChange: number
}

// ========== 智能每日经营简报（issue #3468）==========

// 简报指标引用（数字回填校验：key/value 均来自聚合快照，禁止 LLM 编造）
export interface BriefingMetricRef {
  key: string
  value: number
}

// 简报条目（待办/风险/建议通用结构）
export interface BriefingItem {
  priority?: string
  severity?: string
  title: string
  reason?: string
  detail?: string
  link?: string
  metrics: BriefingMetricRef[]
}

// 简报回顾指标
export interface BriefingReviewItem {
  label: string
  value: number
  unit?: string
  change?: string
}

// 简报内容（四区块）
export interface BriefingContent {
  summary: string
  review: BriefingReviewItem[]
  todo: BriefingItem[]
  risks: BriefingItem[]
  suggestions: BriefingItem[]
}

// 逐规则接线状态（主动发现 · 族 1，issue #5955）
//
// 🔴 三端同一份契约（ai-agent 引擎 `app/briefing/proactive.py::proactive_status` 是唯一判据源）：
// 字段名与四个枚举值由 `backend/ai-agent-service/tests/test_briefing_proactive_status_visibility.py`
// 与 admin-api 侧单测钉住，这里只做**渲染**，不做任何重算/改写。
//
// 四态语义（不可合并）：
// · wired       已接入**且本次完整** —— 只有它才能把「空命中」读成「这方面没问题」
// · not_wired   系统**未实现**（不可行动）
// · not_enabled 系统**有**、**该租户没开**（**可行动**：去开启）
// · incomplete  接上了但**本次不完整**（截断 / 维度缺值 / 有行未判定）
export type ProactiveRuleState = 'wired' | 'not_wired' | 'not_enabled' | 'incomplete'

export interface ProactiveRuleStatus {
  rule_id: string
  rule_name: string
  status: ProactiveRuleState
  /** 非 `wired` 时必有（不变式：`reason == null` ⟺ `wired`）；`wired` 时为 null */
  reason?: string | null
  missing?: string[]
  gaps?: string[]
  /** **数据源固有边界**（如审计 fail-open）—— 恒在（可为空数组），`wired` 时也不许静默 */
  caveats?: string[]
  /**
   * **商家可读**的一句话（issue #7195）：`wired` ⇒ null；非 `wired` ⇒ 一句大白话（无内部标识）。
   * 🔴 界面只读这个键 —— `reason` / `caveats` 是诊断面（文件路径 / issue 号 / 列名），不上屏。
   */
  display?: string | null
}

/** 逐规则状态表：键 = rule_id */
export type ProactiveStatus = Record<string, ProactiveRuleStatus>

// 今日简报响应
export interface TodayBriefingResponse {
  generated: boolean
  verifyStatus: string | null
  content: BriefingContent | null
  bizDate: string | null
  /** 逐规则接线状态；null/缺失 = 未采集（本列面世前的存量行）⇒ **不渲染**面板（未知 ≠ 没问题） */
  proactive_status?: ProactiveStatus | null
}

// 简报配置（企业开关 + 生成时刻）
export interface BriefingConfig {
  enabled: boolean
  generateTime: string
}

// 待处理任务
export interface PendingTask {
  id: string
  type: 'order' | 'after_sales'
  title: string
  priority: 'high' | 'medium' | 'low'
  createdAt: string
  link: string
}

// 订单趋势数据点
export interface OrderTrendPoint {
  date: string
  orders: number
  amount?: number  // 当日订单总金额（分），字段与后端 OrderTrendPointResponse 对齐
}

// 订单状态分布
export interface OrderStatusDistribution {
  status: OrderStatus
  label: string
  count: number
  color: string
}

// 活跃会话
export interface ActiveSession {
  id: string
  customerName: string
  channel: string
  lastMessage: string
  duration: string
  isAI: boolean
  startedAt: string
}

// ========== 售后工单类型 ==========

// 售后类型
export type AfterSalesType = 'return' | 'exchange' | 'repair' | 'refund' | 'complaint' | 'other'

export const AfterSalesTypeLabels: Record<AfterSalesType, string> = {
  return: '退货',
  exchange: '换货',
  repair: '维修',
  refund: '退款',
  complaint: '投诉',
  other: '其他',
}

// 售后工单状态
export type AfterSalesStatus = 'pending' | 'processing' | 'resolved' | 'rejected' | 'closed'

export const AfterSalesStatusLabels: Record<AfterSalesStatus, string> = {
  pending: '待处理',
  processing: '处理中',
  resolved: '已完成',
  rejected: '已拒绝',
  closed: '已关闭',
}

export const AfterSalesStatusColors: Record<AfterSalesStatus, string> = {
  pending: 'warning',
  processing: 'info',
  resolved: 'success',
  rejected: 'error',
  closed: 'default',
}

// 售后优先级
export type AfterSalesPriority = 'normal' | 'urgent' | 'critical'

export const AfterSalesPriorityLabels: Record<AfterSalesPriority, string> = {
  normal: '普通',
  urgent: '紧急',
  critical: '严重',
}

// 售后工单
export interface AfterSalesTicket {
  id: string
  ticketNo: string
  orderId: string
  orderNo?: string
  customerId: string
  customerName?: string
  customerPhone?: string
  ticketType: AfterSalesType
  status: AfterSalesStatus
  description: string
  images?: string[]
  source?: 'customer' | 'agent'
  priority?: AfterSalesPriority
  handlerId?: string
  handlerName?: string
  assignedAt?: string
  refundAmount?: number
  evidenceImages?: string[]
  internalNotes?: string
  deadline?: string
  closedAt?: string
  closeReason?: string
  statusHistory?: AfterSalesStatusHistory[]
  createdAt?: string
  updatedAt?: string
}

// 售后状态变更历史
export interface AfterSalesStatusHistory {
  status: AfterSalesStatus
  time: string
  operator?: string; operatorName?: string
  remark?: string
}

// 售后工单列表查询参数
export interface AfterSalesListParams extends PageParams {
  keyword?: string
  status?: AfterSalesStatus | ''
  ticketType?: AfterSalesType | ''
}

// 创建售后工单表单
export interface AfterSalesFormData {
  orderId: string
  ticketType: AfterSalesType
  description: string
  images?: string[]
  priority?: AfterSalesPriority
  refundAmount?: number
}

// 售后状态更新参数
export interface AfterSalesStatusUpdateParams {
  status: AfterSalesStatus
  remark?: string
}

// ========== 聊天相关类型 ==========

// 聊天会话状态
export type ChatSessionStatus = 'active' | 'closed'

// 聊天会话
export interface ChatSession {
  session_id: string
  title: string
  status: ChatSessionStatus
  customer_name?: string
  last_message?: string
  message_count?: number
  created_at: string
  updated_at: string
}

// 工具调用信息
export interface ChatToolCall {
  name: string
  input?: Record<string, unknown>
  result?: unknown
  status: 'running' | 'completed' | 'error'
}

// 聊天消息角色
export type ChatMessageRole = 'user' | 'assistant' | 'system'

// 交互式组件类型
export type InteractiveComponentType = 'choice' | 'confirm' | 'form'

// 选项卡片中的选项
export interface InteractiveOption {
  label: string
  value: string
  description?: string
}

// 确认卡片中的字段
export interface InteractiveField {
  label: string
  value: string
}

// 表单卡片中的字段（带 key，用于一次性收集多个信息）
export interface InteractiveFormField {
  key: string        // 字段标识，如 "name", "price"
  label: string      // 显示标签，如 "商品名称"
  placeholder?: string
  value?: string     // 预填值（如图片识别结果）
  required?: boolean
}

// 结构化答卡（issue #5949）：B 端 form 卡提交的「本卡的取值」。
// 与 C 端 `__FORM__|{json}` **同等语义**（LLM 无感注入：模型只看到可读文本），
// 只是换一个传输字段承载 —— 前缀协议只认前缀，自由文本永远不成立「答卡轮」。
export interface CardAnswer {
  // 卡片身份 `component|title|formField keys`（与服务端 `_card_identity` 同口径）；
  // 给出则须与本会话待答卡一致，否则本轮不算答卡轮（防跨卡误判）
  cardId?: string
  values: Record<string, string>
}

// 交互式组件数据
export interface InteractiveComponent {
  component: InteractiveComponentType
  title: string
  // choice 组件
  options?: InteractiveOption[]
  // 是否允许多选（加工项选择等场景）。为 true 时点击选项不锁死卡片，
  // 支持连续点击多个选项分别发送；配合 pageMeta 支持翻页继续选择。
  multiSelect?: boolean
  // 多选提交文案后端驱动（#3032）：色号/规格/换货目标等非加工项场景传自定义值，
  // 前端不再硬编码「已选加工项」「不需要加工项」。
  multiSelectSubmitPrefix?: string  // 提交文本前缀，默认「已选加工项：」
  multiSelectSubmitLabel?: string   // 完成按钮文字，默认「完成选择」
  multiSelectSkipLabel?: string     // 跳过按钮文字 + 跳过提交文本，默认「不需要加工项」
  // confirm 组件
  fields?: InteractiveField[]
  confirmLabel?: string
  cancelLabel?: string
  confirmValue?: string
  cancelValue?: string
  // form 组件
  formFields?: InteractiveFormField[]
  submitLabel?: string
  // 分页元数据（choice 组件可选）
  pageMeta?: {
    current: number
    total: number
    totalCount: number
    tool: string
    params: string  // JSON string
  }
}

// 聊天消息
export interface ChatMessage {
  id: string
  session_id?: string
  role: ChatMessageRole
  content: string
  content_type?: 'text' | 'mixed'
  images?: string[]
  tool_calls?: ChatToolCall[]
  cards?: ChatCard[]
  created_at?: string
  isStreaming?: boolean
  interactive?: InteractiveComponent  // 交互式组件
  // 该交互组件是否已被用户答复（issue #3036）：消息级状态作为只读锁的单一事实源，
  // 历史回放/刷新/FAB 重开后仍保持，防止已答复卡片「复活」重复提交。
  interactiveAnswered?: boolean
  wasAborted?: boolean  // 是否被用户主动中断（用于区分"已处理"与"对话已中断"）
}

// SSE 事件类型
export type SSEEventType = 'message_start' | 'text_delta' | 'text' | 'tool_start' | 'tool_call' | 'tool_result' | 'card' | 'loading' | 'message_end' | 'error' | 'message' | 'done' | 'interactive' | 'page_fill'

// 卡片类型
// 卡型联合 = 后端 `_detect_card_type` **真实可产出**的集合（#4016 P14 收敛对齐）：
// - 新增 `production_progress`：用户 2026-09-18 裁定「补发射点」，该工具返回的正是卡载荷
// - 新增 `batch_stock`（issue #5188）：批次/省料只读工具 `batch_stock_query` 的卡载荷
// - 移除 `knowledge`：后端从不下发该卡型（ToolResultCard 死分支已同批删除）
// 契约守卫：backend/ai-agent-service/tests/test_card_type_cross_end_contract.py（双向）
export type CardType = 'product_list' | 'product_detail' | 'order' | 'production_progress' | 'batch_stock' | 'marketing_poster' | 'generated_image'

// 卡片数据
export interface ChatCard {
  type: CardType
  data: Record<string, unknown>
}

// 商品卡片数据
export interface ProductCardData {
  id: string
  name: string
  price: number
  unit?: string
  images?: string[]
  specifications?: Record<string, string>
  description?: string
}

// 知识检索卡片数据
export interface KnowledgeCardData {
  title: string
  content: string
  source: string
  score?: number
}

// 快捷操作
export interface QuickAction {
  id: string
  name: string
  icon: string
  prompt: string
}

// 客户面板信息
export interface ChatCustomerInfo {
  name: string
  source?: string
  vipLevel?: string
  phone?: string
  totalOrders?: number
  totalSessions?: number
  registeredDays?: number
  recentOrders?: Array<{
    id: string
    orderNo: string
    status: string
    totalAmount: number
    createdAt: string
  }>
}

// ========== 员工管理类型 ==========

// 员工状态
export type EmployeeStatus = 'active' | 'disabled'

export const EmployeeStatusLabels: Record<EmployeeStatus, string> = {
  active: '启用',
  disabled: '禁用',
}

// 权限
export interface Permission {
  /** 权限 ID（后端 IdType.ASSIGN_UUID，字符串） */
  id: string
  name: string
  code: string
  resource: string
  action: string
  description?: string
}

// 角色
export interface Role {
  /** 角色 ID（后端 IdType.ASSIGN_UUID，字符串） */
  id: string
  name: string
  code: string
  description?: string
  permissions: Permission[]
  createdAt: string
}

// 角色表单数据
export interface RoleFormData {
  name: string
  code: string
  description?: string
  permissionIds: string[]
}

// 员工
export interface Employee {
  id: number
  name: string
  /** 手机号（`username` 与之同义，仍是手机号；登录账号见 `employeeUsername`，issue #5485） */
  phone?: string
  email?: string
  position?: string
  role: string
  roles: Role[]
  permissions?: string[]
  status: EmployeeStatus
  createdAt: string
  updatedAt: string
  /**
   * 员工登录账号用户名（issue #5485）。
   * 为空 ⇒ 该员工**还无法登录**（存量账号不自动迁移，需管理员补设），列表要显示为「未设置」。
   */
  employeeUsername?: string
  /** 该员工当前是否处于「首登未改密」状态（#5485）：列表据此提示需重新设密码 */
  mustChangePassword?: boolean
}

/**
 * 工人档案（issue #4869）：复用 `users` 表（`worker_no` 非空 + `role=worker`），
 * **不是**员工 —— 用工号 + PIN 登录工人端扫码报工，零菜单权限、不进管理后台。
 */
export interface WorkerProfile {
  id: string
  /** 工号（租户内唯一；工人登录时输的就是它） */
  workerNo: string
  name: string
  role: string
  status: EmployeeStatus
  /**
   * 工人端页面**收窄**（issue #6788）：
   * `null` / 缺省 = 未收窄（= 全部页面）；`[...]` = 只给这几页。
   * 实际下发 = 本字段（issue #6828 起企业级页面开关已整层移除 ⇒ 页面集只有这一层）。
   * **空数组不是合法输入**（写面 422：工人端把空集读成
   * 「没读到权限 ⇒ 全开」，与「一页都不给」相反）。
   * 🔴 不是权限码（工人 `permissions` 恒为 `[]`）—— 只决定「菜单/入口显不显」。
   */
  workerPages?: string[] | null
  /**
   * 绑定的**逻辑工序集合**（V235 / issue #9822；单值口径 #7749 的扩展）。
   * `null`/缺省/空数组 = 不设工序（出入库/仓库岗位；生产工人留空则自己选）；顺序 = 勾选顺序，恰 1 道自动选中、≥2 道只在这几道里选（多道都有活时由工人选）。
   */
  workerOperations?: string[] | null
  /** 兼容期单值字段（v1）：**仅在恰好 1 道时**下发；新代码读 `workerOperations`。 */
  workerOperation?: string | null
  /**
   * 工人**岗位**（issue #8337）：裁剪 / 车位 / 仓管 / 发货；`null` / 缺省 = 未设岗位
   * （菜单沿用逐人勾选 / 全部页面）。岗位**不是权限码** —— 只决定默认菜单取哪一组；
   * 改岗位 ⇒ 服务端按岗位重新带出默认菜单（管理员之后仍可逐人微调，无项数上限）。
   */
  workerPosition?: string | null
  createdAt?: string
}

/** 建工人档案的表单（PIN 由服务端 BCrypt 编码后落 `users.password_hash`） */
export interface WorkerFormData {
  workerNo: string
  name: string
  pin: string
  /** 工人端页面收窄（issue #6788）：`null` / 缺省 = 全部页面（默认，零回归）。 */
  workerPages?: string[] | null
  /** 绑定的逻辑工序集合（V235 / issue #9822）：`null` / 缺省 / `[]` = 不设工序（合法终态）。 */
  workerOperations?: string[] | null
  /**
   * 工人**岗位**（issue #8337）：给了岗位又没给 `workerPages` ⇒ 服务端按岗位带出默认菜单；
   * 同时给了 `workerPages` ⇒ 以显式集合为准（管理员可覆盖岗位默认，无项数上限）。
   */
  workerPosition?: string | null
}

/** 可绑定的逻辑工序目录项（`GET /api/admin/workers/operations`，issue #7749）。 */
export interface WorkerOperationOption {
  /** 逻辑工序名（写入 `users.worker_operations` 数组的元素，如「韩褶」） */
  name: string
  /** 车间工位分组（裁剪 / 车位 / 后道 / 其他） */
  group: string
  /** 工序库里被归并成这一逻辑名的行数（布帘 / 纱帘…） */
  variants: number
}

export interface WorkerOperationsResponse {
  total: number
  operations: WorkerOperationOption[]
}

// 员工列表查询参数
export interface EmployeeListParams extends PageParams {
  keyword?: string
  status?: EmployeeStatus | ''
}

// 员工表单数据
export interface EmployeeFormData {
  name: string
  /**
   * 手机号（**选填**，2026-12-14 用户裁定放开）——登录走「用户名@企业编码 + 密码」，
   * 手机号只是档案/通知字段；空串 = 未填写（后端落 NULL）。
   */
  phone: string
  position: string
  /** RBAC 角色码（admin/operator/product_manager/自定义角色）；此前 UI 不传导致新建员工恒为 operator */
  role?: string
  permissions: string[]
  /**
   * 员工登录账号用户名（#5485）：`^[a-z0-9][a-z0-9._-]{2,31}$`，**租户内唯一**。
   * 写入与登录统一转小写；重名由服务端 422（message 可直接展示）。
   */
  username?: string
  /** 初始密码（仅新建/改密时下发）：设置后该员工首登**必须**先改密 */
  password?: string
}

// 重置密码参数
export interface ResetPasswordParams {
  newPassword: string
}

// ========== 企业入驻注册类型 ==========

// 入驻申请状态
export type RegistrationStatus = 'pending' | 'approved' | 'rejected'

export const RegistrationStatusLabels: Record<RegistrationStatus, string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已驳回',
}

export const RegistrationStatusColors: Record<RegistrationStatus, 'warning' | 'success' | 'error'> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'error',
}

// 入驻申请详情
export interface Registration {
  id: number
  companyName: string
  contactName: string
  phone: string
  businessLicenseUrl?: string
  industry?: string
  address?: string
  description?: string
  status: RegistrationStatus
  rejectReason?: string
  reviewedBy?: number
  reviewedAt?: string
  /** AI 甄别来源：ai / system / manual */
  reviewSource?: string
  /** 风险标记 JSON 数组字符串 */
  riskFlags?: string
  /** AI 审查摘要 */
  reviewSummary?: string
  createdAt: string
  updatedAt: string
}

// 入驻申请列表查询参数
export interface RegistrationListParams extends PageParams {
  status?: RegistrationStatus | ''
}

// 企业入驻申请数据
export interface RegistrationData {
  companyName: string
  contactName: string
  phone: string
  smsCode: string
  businessLicenseUrl?: string
  industry?: string
  address?: string
  description?: string
  /** 蜜罐字段（隐藏，真人不会填写；被填充则判定为自动化脚本） */
  website?: string
}

// 入驻申请提交结果（AI 自动甄别）
export interface RegistrationResult {
  applicationId: number
  /** approved（AI 甄别通过）/ rejected（AI 甄别驳回）/ pending（兜底） */
  status: RegistrationStatus
  message: string
  /** status=rejected 时的驳回原因 */
  rejectReason?: string
}

// ========== 通知类型 ==========

// 通知状态
export type NotificationStatus = 'pending' | 'sent' | 'failed' | 'read'

// 通知渠道
export type NotificationChannel = 'internal' | 'sms' | 'wechat' | 'email'

// 接收人类型
export type NotificationRecipientType = 'user' | 'employee'

// 严重级（#7524）：站内信圆点/排序口径；老数据为空按 info 渲染
export type NotificationSeverity = 'info' | 'warn' | 'urgent'

// 通知
export interface Notification {
  id: string
  tenantId: number
  ruleId?: string
  templateId?: string
  recipientId: string
  recipientType: NotificationRecipientType
  channel: NotificationChannel
  title: string
  content: string
  status: NotificationStatus
  /** 业务对象类型：order / after_sales / inbound_order（#7524） */
  bizType?: string
  /** 业务对象 ID（主键，不用于展示） */
  bizId?: string
  /** 业务对象单号（展示用，如 RK-20261023-0001） */
  bizNo?: string
  /** 前端落地页（含 query）；有值 ⇒ 条目可点开对应单据 */
  targetPath?: string
  /** 严重级；空 = info（老数据） */
  severity?: NotificationSeverity
  /** 业务发生时间（与 createdAt 区分） */
  occurredAt?: string
  sentAt?: string
  readAt?: string
  errorMessage?: string
  retryCount: number
  createdAt: string
}

// 通知查询参数
export interface NotificationQueryParams extends PageParams {
  status?: NotificationStatus | ''
  channel?: NotificationChannel | ''
  /** 按业务类型筛（#7524）：order / after_sales / inbound_order */
  bizType?: string
  dateFrom?: string
  dateTo?: string
}

// 创建通知请求
export interface CreateNotificationRequest {
  recipientId: string
  recipientType: NotificationRecipientType
  title: string
  content: string
  channel?: NotificationChannel
  templateId?: string
  variables?: Record<string, string>
}

// 未读数响应
export interface UnreadCountResponse {
  count: number
}

// ========== 文件上传类型 ==========

// ========== SKU 与颜色类型 ==========

// 售卖方式
export type SellingMethod = 'bulk_cut' | 'full_roll'

export const SellingMethodLabels: Record<SellingMethod, string> = {
  bulk_cut: '散剪',
  full_roll: '整卷',
}

// SKU 状态
export type SkuStatus = 'active' | 'inactive' | 'disabled'

export const SkuStatusLabels: Record<SkuStatus, string> = {
  active: '启用',
  inactive: '停用',
  disabled: '已禁用',
}

// 商品颜色（id 为 BIGSERIAL，可能超过 JS 2^53，后端序列化为字符串）
export interface ProductColor {
  id: string
  colorName: string
  mainColorHex?: string
  colorImageUrl?: string
  remark?: string
  sortOrder?: number
}

// 商品 SKU（id/colorId 为 BIGSERIAL，可能超过 JS 2^53，后端序列化为字符串）
//
// ⚠️ **SKU 组合只有 颜色 × 门幅**（唯一键 `(product_id, color_id, door_width)`）。
// 「售卖方式（整卷 / 散剪）」是**商品级基础属性**（`Product.sellingMethods`），
// **不再**是 SKU 的组合项，故此处**没有** `sellingMethod`。
export interface ProductSku {
  id: string
  colorId: string
  colorName?: string
  doorWidth: string
  price: number
  costPrice?: number
  stock: number
  salesCount?: number
  skuCode?: string
  status: SkuStatus
}

// 上传文件信息
export interface UploadedFile {
  id: string
  url: string
  name: string
  size: number
  type: string
  createdAt?: string
}

// ========== 财务对账相关类型 ==========

// 资金流水收支类型
export type FinanceTransactionType = 'income' | 'refund'

export const FinanceTransactionTypeLabels: Record<FinanceTransactionType, string> = {
  income: '收款',
  refund: '退款',
}

// 支付方式
export type FinancePaymentMethod = 'wechat' | 'alipay' | 'bank_transfer' | 'cash' | 'other'

export const FinancePaymentMethodLabels: Record<FinancePaymentMethod, string> = {
  wechat: '微信',
  alipay: '支付宝',
  bank_transfer: '银行转账',
  cash: '现金',
  other: '其他',
}

// 流水状态
export type FinanceTransactionStatus = 'pending' | 'success' | 'failed'

export const FinanceTransactionStatusLabels: Record<FinanceTransactionStatus, string> = {
  pending: '待处理',
  success: '成功',
  failed: '失败',
}

// 资金流水
export interface FinanceTransaction {
  id: string
  transactionNo: string
  orderId?: string
  orderNo?: string
  type: FinanceTransactionType
  amount: number
  paymentMethod?: FinancePaymentMethod
  status: FinanceTransactionStatus
  operator?: string; operatorName?: string
  occurredAt?: string
  remark?: string
  createdAt?: string
}

// 资金流水查询参数
export interface FinanceTransactionListParams extends PageParams {
  type?: FinanceTransactionType | ''
  paymentMethod?: FinancePaymentMethod | ''
  status?: FinanceTransactionStatus | ''
  startDate?: string
  endDate?: string
  keyword?: string
}

// 登记收支表单
export interface FinanceTransactionFormData {
  type: FinanceTransactionType
  amount: number
  paymentMethod?: FinancePaymentMethod
  orderId?: string
  occurredAt?: string
  remark?: string
}

// 收支汇总
export interface FinanceMethodSummary {
  paymentMethod: string
  income: number
  refund: number
  net: number
}

export interface FinanceDailySummary {
  date: string
  income: number
  refund: number
  net: number
}

export interface FinanceSummary {
  startDate?: string
  endDate?: string
  totalIncome: number
  totalRefund: number
  netIncome: number
  incomeCount: number
  refundCount: number
  pendingReceivable: number
  byPaymentMethod: FinanceMethodSummary[]
  dailyTrend: FinanceDailySummary[]
}

// 应收对账
export interface ReceivableReconciliationItem {
  orderId: string
  orderNo: string
  customerName?: string
  customerPhone?: string
  status: string
  receivableAmount: number
  receivedAmount: number
  refundAmount: number
  difference: number
  createdAt?: string
}

// 入库单 / 批次（V111，issue #5034）
// ============================================================
// 一次布料收货 = 一张入库单；**一个 SKU 行 = 一个批次**（用户裁定 2026-09-23）。
// 批次号 PC-yyMMdd-NNN 由服务端在**过账时**自动生成。

/** 入库单状态：draft 草稿（不动库存）/ posted 已过账（终态）/ cancelled 已作废 */
export type InboundOrderStatus = 'draft' | 'posted' | 'cancelled'

/** 入库单列表行（含明细聚合） */
export interface InboundOrderLine {
  id: string
  /** 入库单号 RK-yyMMdd-NNN */
  inboundNo: string
  supplier?: string
  supplierDocNo?: string
  warehouse?: string
  inboundDate: string
  status: InboundOrderStatus
  /**
   * 业务类别（V196，issue #7794）：`fabric` 原料仓 / `finished` 成品仓 ——
   * 列表页两个视图的分界；缺省（存量响应不返）按原料仓读。
   */
  bizCategory?: 'fabric' | 'finished'
  totalAmount: number
  remark?: string
  postedAt?: string
  postedBy?: string; postedByName?: string
  createdAt?: string
  /** 明细行数（聚合） */
  itemCount: number
  /** 明细总数量（聚合） */
  totalQuantity: number
  /**
   * **套数合计**（聚合，issue #7794）—— 成品视图那一列。
   *
   * 成品按「套 × 部位」逐行入库（V197）⇒ 行数 = 部位数、套数 = 套的个数；没有套号的存量行
   * （V196 订单行粒度：一行 = 一件成品 = 一套）按一行一套计（服务端 SQL 算好，前端不重算）。
   */
  setCount?: number
  /**
   * 该单**已生成**的批次号（聚合，逗号分隔；issue #5844）。
   *
   * 过账时**逐行**生成（一行 = 一个批次）⇒ 列表只能是聚合展示；草稿**未过账**时为
   * `null`/空串（草稿不发号：批次号 = 「真的收货了」的标识）—— **不得**把空读成「没有批次」。
   */
  batchNos?: string | null; purchaseOrderId?: string | null; purchaseOrderNo?: string | null }

/** 发货单实发汇总（issue #5939）—— 与按单读面 `shipped_totals` **同一份口径**（`totals()`） */
export interface ShipmentShippedTotals {
  /** 实发套数（只对**显式填过**的行求和；未填 ⇒ 0，语义是「这一维不适用」） */
  set_count?: number
  /** 实发卷数（同上） */
  roll_count?: number
  /** 按单位累计的实发数量（米 / 套 / 件 …；单位不同**不相加**） */
  by_unit?: Record<string, number>
}

/**
 * 发货单列表行（issue #5939）—— 大菜单「仓储与物料 ▸ 发货单」的第一屏读面
 * （`GET /api/admin/shipments`）。
 *
 * 🔴 与**按单**读面 `OrderShipmentRead` 的关系：那份答「这一单发了多少」，本份答
 * 「这个租户发过哪些货」；两者的「实发」都由 `order_shipment_items` + 同一份汇总口径给出
 * （**不在这条链上另算一套**）。
 */
export interface ShipmentListRow {
  id: string
  /** 发货单号（人可读；与订单号是两个号，页面两列都给） */
  shipmentNo: string
  orderId: string
  orderNo?: string | null
  customerName?: string | null
  /** worker_photo（工人拍照）/ worker（工人手工）/ admin（商家侧） */
  source: string
  packedAt?: string | null
  /** 还没发货 ⇒ null（页面显示「未发货」，不伪装成时间） */
  shippedAt?: string | null
  /** 发货人（纸面「经手人」同一真值）；未采集 ⇒ null ⇒ 页面显示「-」 */
  shippedByWorkerName?: string | null
  trackingNo?: string | null
  logisticsCompany?: string | null
  /** 实发明细行数（聚合；软删行不计） */
  itemCount: number
  shippedTotals?: ShipmentShippedTotals | null
}

/** 入库单明细行（**一行 = 一个批次**） */
export interface InboundOrderItem {
  id: number
  skuId?: number
  productId: string
  /** 快照：入库时点的货号 */
  skuCode?: string
  /** 快照：颜色名 */
  colorName?: string
  /** 快照：门幅 */
  doorWidth?: string
  /** 库里原值（新行恒为米数；口径见 {@link meters}） */
  quantity: number
  /**
   * **入库米数** —— 这一行真正进了多少米库存（服务端算，issue #7709）。
   *
   * 有卷数 ⇒ = 卷数 × 卷长；否则 = `quantity`。入库单明细、批次余量、库存流水说的是同一个米数
   * ⇒ 展示侧**原样渲染**，不在浏览器里再算一遍。
   */
  meters?: number | null
  /** 卷数（可空；issue #7709）—— 与 `rollLengthM` 一起决定 `meters` */
  rollCount?: number | null
  /** 入库单价；null = 未记单价（只加数量不算成本） */
  unitCost?: number | null
  /** 行金额 = 入库米数 × unitCost；null 单价 ⇒ null */
  amount?: number | null
  /** 批次号（**过账后才有**；草稿为 null） */
  batchNo?: string | null
  /** 供应商缸号（外部事实，可空） */
  dyeLot?: string | null
  /** 旧系统批次号（可空；仅期初建账的单会有；V118 / issue #5153） */
  legacyBatchNo?: string | null
  /** 每卷米数（卷长；与 rollCount 成对时参与换算） */
  rollLengthM?: number | null
  /**
   * 以下五个字段**只有成品行**（`bizCategory === 'finished'`）有值（V194 / V197，issue #7794）——
   * 成品仓入库的意义就是「这件成品在哪个仓位」。
   */
  /** 仓位号快照（成品行） */
  binCode?: string | null
  /** 套号快照（成品行；V197 / #7762） */
  setNo?: string | null
  /** 部位码短码（成品行；V197 / #7762） */
  shortCode?: string | null
  /** 来源订单号（成品行；issue #7799）—— 成品单由打包产生，据此回查是哪张订单的 */
  orderNo?: string | null
  /** 品名快照（成品行没有 SKU 货号，展示靠它） */
  productName?: string | null
  /** 计量单位：m = 米（布料行）/ set = 套（成品行） */
  unit?: string | null
  remark?: string
}

/** 入库单详情 */
export interface InboundOrder {
  id: string
  inboundNo: string
  supplier?: string
  supplierDocNo?: string
  warehouse?: string
  inboundDate: string
  status: InboundOrderStatus
  /** 业务类别（issue #7794）：详情弹窗据此切换明细列（成品单显示套号 / 仓位号 / 短码） */
  bizCategory?: 'fabric' | 'finished'; purchaseOrderId?: string | null; purchaseOrderNo?: string | null
  totalAmount: number
  remark?: string
  postedAt?: string
  postedBy?: string; postedByName?: string
  cancelledAt?: string
  cancelledBy?: string
  cancelledReason?: string
  createdBy?: string
  createdAt?: string
  items: InboundOrderItem[]
}

/** 批次视图（只读） */
export interface InboundBatch {
  id: number
  /** 批次号 PC-yyMMdd-NNN */
  batchNo: string
  productId: string
  skuId?: number
  skuCode?: string
  inboundNo?: string
  inboundOrderId?: string
  quantity: number
  unitCost?: number | null
  amount?: number | null
  /** 供应商缸号（可空） */
  dyeLot?: string | null
  /** 旧系统批次号（可空；外部事实，与系统批次号 `batchNo` 两列两义） */
  legacyBatchNo?: string | null
  rollLengthM?: number | null
  supplier?: string
  warehouse?: string
  /** 收货日期（= 入库单的入库日期） */
  receivedDate?: string
  remark?: string
  createdAt?: string
}

/** 建单明细行输入 */
export interface InboundOrderItemInput {
  productId: string
  /** 🔴 issue #5904：SKU id 是**雪花号字符串**（≈2.1e18 > 2^53）—— 原样透传，不许 Number() */
  skuId: string
  /** 按米录入时的入库米数；**带了 rollCount 时服务端不采信它**（由卷数 × 卷长算出，issue #7709） */
  quantity: number
  unitCost?: number | null
  dyeLot?: string | null
  batchNo?: string | null // #10468 批次号：留空默认生成；填了原样使用（可为旧 ERP 号，≤32 字符、租户内唯一）
  legacyBatchNo?: string | null // 旧系统批次号：仅期初建账可填（V118/#5153），与系统批次号两列两义
  /** 每卷米数（卷长）：与 `rollCount` 成对时参与换算（入库米数 = 卷数 × 卷长） */
  rollLengthM?: number | null
  /** 卷数（正整数，可空；issue #7709）—— 填了就必须填 `rollLengthM`，入库米数由服务端算 */
  rollCount?: number | null
  remark?: string | null
}

/** 建单输入（草稿态，**不动库存**） */
export interface InboundOrderCreateParams {
  supplier?: string | null
  supplierDocNo?: string | null
  /** 仓名文本快照（列表 / 详情按它显示） */
  warehouse?: string | null
  /**
   * 选中的**真仓** id（issue #7799）：带了就落 `warehouse_id` 并校验租户/停用/成品仓；
   * 不带 = 旧口径（工人拍照草稿 / Excel 期初导入），行为一字不动。
   */
  warehouseId?: number | null
  inboundDate?: string | null
  /** 单据来源：`purchase` 采购收货（缺省）/ `opening` 期初建账（V117 / issue #5148） */
  source?: 'purchase' | 'opening' | null
  /** 建单运行级幂等键（V117）：期初/批量导入必须带，重跑同一标识不会建出第二张单 */
  importRunId?: string | null
  remark?: string | null
  items: InboundOrderItemInput[]
}

/**
 * 期初建账 Excel 批量导入的**逐行校验报告**（V118 / issue #5153）。
 *
 * 语义 = **全或无**：只要有 1 行不通过 ⇒ 一行都不写（`create` 都没被调），
 * 报告逐行说明「第几行为什么不通过」；改好后用**同一次导入标识**重跑即可（不会重复建账）。
 */
export interface OpeningImportRow {
  /** Excel 行号（1 基，含表头：表头是第 1 行 ⇒ 第 1 条数据是第 2 行） */
  rowNo: number
  skuCode?: string | null
  productId?: string | null
  skuId?: number | null
  /** 剩余米数（登记值 = 登记时点的实物剩余量） */
  quantity?: number | null
  dyeLot?: string | null
  legacyBatchNo?: string | null
  /** 备注（可空；原样落到明细行与批次行 —— 模板里有这一列，就不许静默丢掉） */
  remark?: string | null
  unitCost?: number | null
  ok: boolean
  /** 不通过时的原因（可行动文案） */
  message?: string | null
}

/** 期初建账导入结果（`created=false` = 幂等命中：这次运行早已建过，库存未被再次加） */
export interface OpeningImportReport {
  importRunId: string
  inboundNo?: string | null
  orderId?: string | null
  status?: string | null
  created: boolean
  total: number
  okCount: number
  failCount: number
  /** 一句话结论（可直接展示） */
  message?: string | null
  rows: OpeningImportRow[]
}

/** 入库单列表筛选 */
export interface InboundOrderListParams {
  keyword?: string
  status?: InboundOrderStatus | ''
  /** 业务类别（issue #7794）：`fabric` 原料仓 / `finished` 成品仓；缺省 = 两类都返回 */
  bizCategory?: 'fabric' | 'finished'
  /** 仓库主数据引用（issue #7807）：缺省 = 全部仓库（页面下拉的 value 转 number 后再发） */
  warehouseId?: number
}

// ══════════════════════════════════════════════════════════════════════════════
// 批次账读面（V116 / issue #5145 阶段 1）
//
// 单一真值 = 后端 `BatchStockViews` 的 javadoc，前端只渲染、不重算口径。
// 米数一律字符串（后端 BigDecimal 逐值传输，前端不得先转 double 再显示）。
// ══════════════════════════════════════════════════════════════════════════════

/** 批次余量（**派生** = 入库量 − 已派工消耗；三者一起回，读的人不必自己减） */
export interface BatchRemaining {
  batchId: number
  /** 批次号 PC-yyMMdd-NNN */
  batchNo: string
  productId: string
  skuId?: number
  skuCode?: string
  inboundNo?: string
  /** 供应商缸号（外部事实，可空） */
  dyeLot?: string | null
  receivedDate?: string
  unitCost?: string | null
  /** 批次行上的原始入库量（不可变） */
  inboundMeters: string
  /** 已派工消耗净额（正数） */
  consumedMeters: string
  /** 余量 = 入库量 − 已消耗 */
  remainingMeters: string
}

// ── 批次损耗统计（V277 / issue #10745）──────────────────────────────────────────
// 口径：损耗 = 入库米数 − 累计裁出米数（用尽/报废时结清定稿，不拆分多裁与来料短米）。
export interface BatchLossRow {
  batchId: number
  batchNo: string
  productId: string
  skuId?: number
  skuCode?: string | null
  inboundMeters: string
  cutMeters: string
  /** 负数 = 溢余（裁出 > 入库），如实展示不 clamp */
  lossMeters: string
  /** 小数（4 位）：loss / inbound；入库为 0 或未知 ⇒ null */
  lossRate?: string | null
  unitCost?: string | null
  /** 损耗金额（分）；均价未知 ⇒ null */
  lossAmount?: string | null
  /** exhausted = 用尽；scrapped = 报废 */
  closeReason: 'exhausted' | 'scrapped'
  closedBy?: string | null
  closedAt?: string
  note?: string | null
}

/** 已结清批次损耗汇总；无已结清批次时合计/比率字段为 null（不冒充 0） */
export interface BatchLossStats {
  closedCount: number
  totalInboundMeters?: string | null
  totalCutMeters?: string | null
  totalLossMeters?: string | null
  lossRate?: string | null
  totalLossAmount?: string | null
  unknownCostCount: number
  rows: BatchLossRow[]
}

// ── 按批次库存盘点（V143 / issue #5865，最小录入式）──────────────────────────────
// 提交形态 = 按货号整批提交（一次提交 = 一个货号 = 一个事务）；runId 是**幂等键**
// （同一次提交的重复请求必须复用同一个值，否则网络重试会记第二笔 —— 后端有部分唯一索引兜底）。

/** 盘点提交的一行（实盘米数：0.1 米粒度，负数/超精度 ⇒ 后端 400） */
export interface BatchStocktakeLine {
  batchId: number
  actualMeters: number
}

export interface BatchStocktakeRequest {
  productId: string
  /** 幂等键（由页面生成，一次提交一个；成功后换新值 ⇒ 下一笔是新的一次盘点） */
  runId: string
  lines: BatchStocktakeLine[]
}

/** 盘点回执的一行：盘前 / 实盘 / 差异 / 盘后四个数一起回，页面不自己减 */
export interface BatchStocktakeLineResult {
  batchId: number
  batchNo: string
  skuId?: number
  skuCode?: string
  beforeMeters: string
  actualMeters: string
  /** 正 = 盘盈、负 = 盘亏、0 = 零写入 */
  delta: string
  afterMeters: string
  /** `applied`（已落账）/ `unchanged`（实盘 == 余量 ⇒ 零写入）/ `replayed`（同一 run 重放 ⇒ 跳过） */
  status: 'applied' | 'unchanged' | 'replayed'
}

/** 盘点回执（`totalDelta` = 该货号本次 `product_skus.stock` 的变化量） */
export interface BatchStocktakeResult {
  runId: string
  productId: string
  changedCount: number
  unchangedCount: number
  replayedCount: number
  totalDelta: string
  lines: BatchStocktakeLineResult[]
}

/** 剩余量分布一档（`key` 机器可判、`label` 给人看） */
export interface BatchDistributionBucket {
  key: 'le_0_2' | 'b0_2_0_5' | 'b0_5_1' | 'gt_1'
  label: string
  batchCount: number
  /** 占比（百分数，字符串） */
  share: string
}

/** 剩余量分布（**恒四档**：空档也回 0） */
export interface BatchDistribution {
  totalBatches: number
  buckets: BatchDistributionBucket[]
}

/**
 * 对账一行。恒等式（`reconciled` 就是它的可执行判据）：
 * `diff = batchRemaining − skuStock`；`explainedDiff = 已售扣减 − 已派工 − 其它台账`；
 * `diff == explainedDiff − unbatched`。
 */
export interface BatchReconcileRow {
  skuId: number
  skuCode?: string
  productId: string
  /** `product_skus.stock`（销售账口径的 SKU 库存） */
  skuStock: string
  /** Σ 批次余量（批次账口径） */
  batchRemaining: string
  inboundMeters: string
  dispatchedMeters: string
  soldDeductedMeters: string
  otherLedgerDeltaMeters: string
  /** **台账外存量**（本功能上线前就有的库存 / 建品直接写 stock 的部分）—— 不是异常 */
  unbatchedMeters: string
  diff: string
  explainedDiff: string
  reconciled: boolean
}

export interface BatchReconcile {
  rows: BatchReconcileRow[]
  totalDiff: string
  /** > 0 ⇒ 有 SKU 的恒等式不成立，须排查 */
  unreconciledCount: number
}

/** 派工候选批次（生成加工单时给文员选） */
export interface BatchCandidate {
  batchNo: string
  remainingMeters: string
  receivedDate?: string
  dyeLot?: string | null
  inboundNo?: string
  unitCost?: string | null
  /** 系统的建议值（阶段 1 = 朴素 FIFO：入库日期早者优先） */
  suggested: boolean
  /** 该批次余量是否够本行米数 */
  enough: boolean
}

/** 候选列表（`suggestionRule` 显式回口径：阶段 1 是 FIFO，不是 best-fit） */
export interface BatchCandidates {
  suggestionRule: string
  suggestedBatchNo: string | null
  requiredMeters: string
  candidates: BatchCandidate[]
}

// ========== 批量派单 / 池化派单（issue #5177，消费 #5169 已交付的三个端点）==========

/** 池内一行（`PoolLine`）见 `./production-pool`：本文件是冻结文件、只许向下（issue #8166 / #7091）。 */
export type { PoolLine } from './production-pool'

/** 超时未派告警（`overdueCount > 0` 时必须有可行动文案） */
export interface PoolWarning {
  orderId: string
  orderNo: string
  waitHours: number
  message: string
}

/** 物料分组（`materialKey` = 商品 × 颜色 × 门幅） */
export interface PoolGroup {
  /**
   * 分组键（`productId|skuCode`）—— **机器键**：React `key` / 分组判据 / 其它消费者吃它。
   * 🔴 它是内部标识（`productId` 是 UUID）⇒ **不上屏**（见 `materialLabel`）。
   */
  materialKey: string
  /**
   * 组标题的**展示名**（`商品名 × 颜色/门幅`，服务端组装 · issue #6523）。
   * 🔴 前端**不得**自己拼（那是第二份会漂的口径）；也**不得**退回 `materialKey`（内部标识上屏）。
   */
  materialLabel: string
  productId: string
  skuCode?: string | null
  orderCount: number
  requiredMeters: number
  lines: PoolLine[]
}

/**
 * 批量派单读面（`GET /api/admin/production/pool`）。
 *
 * ⚠️ 后端 Jackson `non_null` ⇒ `warnings` / `urgentLines` 等键在「无内容」时**可能缺席**，
 * 消费方一律用 `?? []` 兜底（不要假设键存在）。
 */
/**
 * 省料度量看板（issue #5159）—— L2 批次结构性 + L1 分组汇总。
 *
 * 🔴 所有比率 / 合计在**无数据**时为 `null`（**不是 0** —— 0 会被读成「没有浪费」，判据 4）。
 * 前端只渲染，不做任何四则运算（要求「看板汇总 == Σ 逐单」逐值相等）。
 */
export interface SavingBucket {
  key: string
  /** 档位文案（如「≤0.2 米」）—— **服务端真值**，前端不得自己编（§22 基线纪律①） */
  label: string
  batchCount: number
  /** 占比；分母为 0（无数据）⇒ `null` */
  share: number | null
  remainingMeters: number | null
}

/** 来源组合计卡；`opening` = 存量导入（**单列**，不与「切换后」相加；判据 2） */
export interface SavingCohortSummary {
  cohort: string
  cohortLabel: string
  opening: boolean
  batchCount: number
  le0_2Count: number
  le0_2Share: number | null
  remainingMeters: number | null
  savedMeters: number | null
  savedAmount: number | null
  lineCount: number
  /** `unit_cost` 为空的行数（金额不含这些行；显式回，免得读成「只省了这么点」） */
  unknownCostLines: number
  buckets: SavingBucket[]
}

/** L2 分档聚合组：（时间 × 来源组 × 物料） */
export interface SavingBatchGroup {
  /** 批次收货月；`null` = 未记收货日期（不猜） */
  period: string | null
  cohort: string
  cohortLabel: string
  opening: boolean
  materialKey: string
  productId: string
  skuCode: string
  batchCount: number
  le0_2Count: number
  le0_2Share: number | null
  remainingMeters: number | null
  buckets: SavingBucket[]
}

/** L1 逐单省料的分组聚合（与逐单读面**逐值相等**） */
export interface SavingSavedGroup {
  period: string
  cohort: string
  cohortLabel: string
  opening: boolean
  /**
   * 分组键（`productId|skuCode`）—— **机器键**：React `key` / `data-testid` / 分组与对账口径吃它。
   * 🔴 它是内部标识（`productId` 是 UUID）⇒ **不上屏**（见 `materialLabel`）。
   */
  materialKey: string
  /**
   * 「物料」列的**展示名**（`商品名 × 颜色/门幅`，服务端组装 · issue #6535；与批量派单的
   * `PoolGroup.materialLabel` **同源**）。
   * 🔴 前端**不得**自己拼（那是第二份会漂的口径）；也**不得**退回 `materialKey`（内部标识上屏）。
   */
  materialLabel: string
  productId: string
  skuCode: string
  formulaMeters: number
  plannedMeters: number
  savedMeters: number | null
  savedAmount: number | null
  lineCount: number
  unknownCostLines: number
}

export interface SavingBoardTotal {
  formulaMeters: number | null
  plannedMeters: number | null
  savedMeters: number | null
  savedAmount: number | null
  lineCount: number
  unknownCostLines: number
  batchCount: number
  le0_2Count: number
  le0_2Share: number | null
}

/**
 * 一个指标在**相邻两个有数据的期间**上的对比（issue #6430）。
 *
 * `verdict`：`better` / `worse` / `same` / `unknown`；**`null` = 有意不给好坏**
 * （占比的方向会被排料省料反向污染 —— 排料省 ⇒ 批次剩更多 ⇒ 占比反而更差，见 #5144）。
 * 期间来自**服务端**（`period` / `previousPeriod`）—— 前端不许自己算「上个月」。
 */
export interface SavingMetricDelta {
  period: string | null
  previousPeriod: string | null
  current: number | null
  previous: number | null
  verdict: string | null
}

/** 看板（批次结构性 + 逐单省料）的环比 */
export interface SavingBoardComparison {
  savedMeters: SavingMetricDelta | null
  savedAmount: SavingMetricDelta | null
  /** 恒 `verdict: null`（有意不给好坏） */
  le0_2Share: SavingMetricDelta | null
}

/** 趋势（采购/财务口径）的环比 */
export interface SavingTrendComparison {
  purchasedMeters: SavingMetricDelta | null
  metersPerM2: SavingMetricDelta | null
}

/**
 * 批次结构趋势的一个时间点（issue #6459）：按批次**收货期间**聚合的「几乎用完」读数。
 *
 * 🔴 **只含系统采购入库的批次**（服务端 `COHORT_PURCHASE`）—— 开业时导入的老库存不进这条序列
 * （混进来会让改善永远看不出来，判据 2 的实质）。
 */
export interface SavingBatchPeriodPoint {
  /** 批次收货期间；`null` = 未记收货日期（不猜一个日期） */
  period: string | null
  batchCount: number
  le0_2Count: number
  /** 分母为 0 / 无数据 ⇒ `null`（**不是 0**） */
  le0_2Share: number | null
}

export interface SavingBoard {
  granularity: string
  timezone: string
  /** 恒含 `opening` 一行（哪怕为空）—— 「没有这一组」与「这一组是空的」必须可区分 */
  cohorts: SavingCohortSummary[]
  batchGroups: SavingBatchGroup[]
  savedGroups: SavingSavedGroup[]
  total: SavingBoardTotal
  /** 相邻两个有数据的期间的环比（issue #6430）；后端未部署 ⇒ 缺键，页面不渲染环比块 */
  comparison?: SavingBoardComparison | null
  /** 批次结构趋势（按收货期间，只含采购腿）；后端未部署 ⇒ 缺键，页面渲染「无数据」 */
  batchTrend?: SavingBatchPeriodPoint[] | null
}

/** L3 趋势的一个时间点（采购/财务口径，不逐单） */
export interface SavingTrendPoint {
  period: string
  /** 指标②：入库/采购总米数（**不含**存量导入）；无采购 ⇒ `null` */
  purchasedMeters: number | null
  /** 存量导入的入库米数（**单列**，不进②） */
  openingMeters: number | null
  consumedMeters: number | null
  /** 分母：同期派工明细覆盖的窗户面积（㎡，按明细行去重） */
  outputAreaM2: number | null
  /** 单位产出消耗（米/㎡）；分母为 0 / 无数据 ⇒ `null` */
  metersPerM2: number | null
  outputLines: number
}

export interface SavingTrend {
  granularity: string
  timezone: string
  points: SavingTrendPoint[]
  purchasedTotalMeters: number | null
  consumedTotalMeters: number | null
  openingTotalMeters: number | null
  /** 采购米数与单位产出消耗的环比（issue #6430） */
  comparison?: SavingTrendComparison | null
}

export interface PoolBoard {
  maxWaitHours: number
  /**
   * 池化开关**当前**是否开启（服务端缺省值）。
   * 🔴 #6588 起**不再上屏**：它是只读缺省值、不是可操作控件（旧形态做成「合并派单开关」徽标，
   * 用户当场问「在哪开启？」）；合并派单是页面上的动作（勾选 → 一键合并派单）。字段本身是契约，保留。
   */
  poolingEnabled: boolean
  /** = 池内（非加急）订单数 */
  orderCount: number
  lineCount: number
  overdueCount: number
  /** = `urgentLines` 去重后的订单数 */
  urgentCount: number
  warnings?: PoolWarning[]
  /** 加急插队区：这些单**不进池**（不是成批候选），要立刻单派 */
  urgentLines?: PoolLine[]
  /** 外发区（issue #7746 后续）：订单标记了外发 ⇒ 不进池、逐单立即派，且**必须**选承接方 */
  outsourcedLines?: PoolLine[]
  /** = `outsourcedLines` 去重后的订单数 */
  outsourcedCount?: number
  groups?: PoolGroup[]
}

/**
 * 池化派单请求体（`/preview` 与 `/dispatch` **同体**）。
 * `pooled: true` = 成批池化派单；`pooled: false` + 单订单 = **加急插队**（一个动作，同一个端点）。
 */
/**
 * 逐面料行的批次指派 —— 与后端 `ProcessingOrderGenerateRequest.BatchAssignment` 逐字同义。
 *
 * `batchNo` **留空** ⇒ 由 `assignmentRule` 按 #5167 的规则补位（= 算法替商家挑批次，issue #6408）。
 */
export interface PoolBatchAssignment {
  orderId: string
  itemId: string
  batchNo?: string | null
}

export interface PoolDispatchRequest {
  orderIds: string[]
  batches: PoolBatchAssignment[]
  assignmentRule: string | null
  pooled: boolean
  /**
   * 外发承接方（供应商档案 id，issue #7723）：`null`/缺键 = **本厂自做**。
   *
   * <p>粒度 = 整批一个（用户裁定「整单外发」）；要分给两家就分两次派。</p>
   */
  processorSupplierId?: string | null
  /** 回厂日（yyyy-MM-dd，issue #7723）：早于今天会被服务端拒（422）。 */
  expectedDeliveryDate?: string | null
}

/** 成批预览（全是 JSON number = 服务端 BigDecimal 聚合；**服务端口径，前端只渲染不算**） */
export interface PoolPreview {
  orderCount: number
  assignmentRule: string
  /** 逐单**公式**米数 = 预览的对照基线 */
  formulaMeters: number
  /** 预计领料米数（跨订单成组后的应领合计） */
  pooledPlannedMeters: number
  /**
   * 预计节省 = `formulaMeters − pooledPlannedMeters`。
   * 🔴 与派单后落账的 `Σ saved_meters` **逐值相等**（同一个数，不是两套口径 —— 判据 4）
   * ⇒ 前端**不得**自己相减（浏览器里再算一次就是第二份会漂的口径）。
   */
  savedMeters: number
  /**
   * **对照读数**：**逐单派**的应领**合计**（一个数，**不是** orderId → 米数 的映射；
   * 预览 API **没有**逐单明细）。
   */
  perOrderPlannedMeters: number
  /**
   * 池化**新增**收益 = `perOrderPlannedMeters − pooledPlannedMeters`。
   * 与 `savedMeters` 分开报：后者含 #5158 已有的「单订单内并排」省下来的部分 ——
   * 把两者混成一个数就会把旧收益算成池化的功劳。
   */
  poolingGainMeters: number
}

/** 派单逐单结果（`POST /api/admin/production/pool/dispatch`；`non_null` ⇒ 空值键缺席） */
export interface PoolDispatchResult {
  /**
   * 🔴 **入参原样回显**（`ProcessingOrderService.GenerateResult.orderRef`）——
   * **不是** `orderId`/`orderNo`：服务端回的是「你传进来的那个字符串」，看板传的是订单 id。
   * 要在界面上显示**单号**必须自己从看板数据里按 `orderId → orderNo` 映射（纯展示映射，不重算）。
   * 红证：把这里写成 `orderId`/`orderNo` ⇒ 服务端根本没这两个键 ⇒ 结果行渲染成空白，
   * 而 vitest 桩（`ok(data: unknown)`）不校验形状 ⇒ **判据被自己的文案喂绿**（已修：
   * 两个批量派单测试的桩都改成显式 `PoolDispatchResult[]` 注解，形状错了 tsc 就红）。
   */
  orderRef: string
  processingOrderNo?: string | null
  success: boolean
  message?: string | null
  code?: string | null
  suggestion?: string | null
}

// ── 余料成本回收（V122，issue #5146）：**非资产**余料台账 + 可配小件尺寸 + 回收记账 + 报废留痕 ──
// 🔴 这一组类型里**没有**「余料值多少钱」的字段（除 recoveredAmount —— 它是**用它的那张单**的
//    内部成本冲减量，不是余料的资产属性）。余料不计价、不进库存金额（用户裁定）。

/** 余料台账一行（`GET /api/admin/production/remnants`） */
export interface RemnantLine {
  id: number
  /** 排料清单里的确定序号（同一份排料结果两遍同一组序号） */
  pieceSeq: number
  /** `width` 门幅余料 / `end` 端部余料 */
  pieceKind: string
  /** 沿**卷长**方向的长度（米） */
  lengthM: number
  /** 沿**门幅**方向的可用宽度（米） */
  widthM: number
  /** 面积（派生 = lengthM × widthM，不落库） */
  areaM2?: number | null
  sourceOrderNo: string
  sourceProcessingOrderNo: string
  sourceBatchNo: string
  dyeLot?: string | null
  productId: string
  skuCode?: string | null
  /** `customer_taken` 客户带走 / `available` 可用 / `used` 已用 / `scrapped` 已报废 */
  status: string
  usedByOrderNo?: string | null
  usedByOrderItemId?: string | null
  usedByItemKey?: string | null
  recoveredMeters?: number | null
  recoveredUnitCost?: number | null
  recoveredAmount?: number | null
  recoveredAt?: string | null
  recoveredBy?: string | null
  scrapReason?: string | null
  scrappedAt?: string | null
  scrappedBy?: string | null
  createdAt?: string | null
}

/** 回收/报废度量（`余料回收率` 与 `报废率`；分母为零 ⇒ 比率 **null**，不是 0） */
export interface RemnantSummary {
  availableCount: number
  usedCount: number
  scrappedCount: number
  customerTakenCount: number
  availableMeters: number
  recoveredMetersTotal: number
  scrappedMetersTotal: number
  recoveredAmountTotal: number
  issuedCostTotal: number
  recoveryRate?: number | null
  scrapRate?: number | null
}

/** 台账读面（列表 + 汇总一次回） */
export interface RemnantLedgerView {
  page: PageResponse<RemnantLine>
  summary: RemnantSummary
}

/** 小件用料尺寸表一行（**可配参数**；`itemKey` = 该小件对应的**工序名**） */
export interface RemnantSpecLine {
  itemKey: string
  lengthM: number
  widthM: number
  note?: string | null
  updatedBy?: string | null
  updatedAt?: string | null
}

/** 小件用料尺寸表读面；`configured=false` ⇒ `notice` **非空**说明「未启用」（§22 P3，不静默） */
export interface RemnantSpecsView {
  configured: boolean
  items: RemnantSpecLine[]
  notice?: string | null
}

/** 一条匹配建议（命中同缸号余料 ⇒ 该小件不新领料） */
export interface RemnantMatchRecommendation {
  itemKey: string
  optionNames: string[]
  remnantId: number
  remnantLengthM: number
  remnantWidthM: number
  sourceBatchNo: string
  dyeLot?: string | null
  /** 是否**同缸号**（false 且 sameSku=true ⇒ 同色不同缸，有色差风险，读面标出来） */
  sameDyeLot: boolean
  sameSku: boolean
  unitCost?: number | null
  recoverableMeters?: number | null
  recoverableAmount?: number | null
  reason: string
}

/** 一条**没有**建议的小件需求（`reason` 必须能读 —— 不静默） */
export interface RemnantMatchUnmatched {
  itemKey: string
  optionNames: string[]
  reason: string
}

/** 匹配读面：四个字段一起回答「为什么没有建议」 */
export interface RemnantMatchView {
  configured: boolean
  notice?: string | null
  requiredItems: string[]
  recommendations: RemnantMatchRecommendation[]
  unmatched: RemnantMatchUnmatched[]
  unconfiguredItems: string[]
}


// ── 裁高（定高）配置（母单 #5161；设计单 docs/design/cutting-height-config-and-terminal.md）──
/**
 * 命中条件（issue #7997）—— **跨 kind 与（AND）、组内 values 或（OR）**；空数组 = 恒真（「公共」项）。
 *
 * `kind` 闭词表与 `production_route_rules.trigger_kind` 同集合：
 * `option`=特殊选项 · `craft`=安装工艺 · `processing_item`=加工项 · `shaped`=是否定型。
 */
export interface CuttingHeightCondition {
  kind: string
  values: string[]
}
/**
 * 增量项档案；`value === null` = **有项无值**（如壁达的「画线」）。
 *
 * `scope`：`specific` = 工序专用（默认）· `fallback` = 公共兜底 —— 兜底是**替换**语义：
 * 只要有一条专用项命中，兜底组整组不参与（用户 2026-10-28 裁定 A）。
 */
export interface CuttingHeightItem {
  key: string
  name: string
  value: number | null
  direction: string
  height_join: boolean
  scope: string
  position: string | null
  conditions: CuttingHeightCondition[]
  enabled: boolean
  order: number
}
export interface CuttingHeightRounding {
  mode: string
  digits: number
}
export interface CuttingHeightConfigBody {
  items: CuttingHeightItem[]
  rounding: CuttingHeightRounding
}
export interface CuttingHeightConfigResponse {
  source: string
  config: CuttingHeightConfigBody
}
export interface CuttingHeightPreviewHit {
  key: string
  name: string
  value: number
  direction: string
  height_join: boolean
}
export interface CuttingHeightPreviewMiss {
  key: string
  name: string
  reason: string
}
export interface CuttingHeightPreview {
  source: string
  base: number
  cutting_height: number
  rounding: CuttingHeightRounding
  hits: CuttingHeightPreviewHit[]
  misses: CuttingHeightPreviewMiss[]
}


// ── 工人端页面目录（issue #6828）──
/**
 * 工人端**页面目录**响应 —— 商家面配置逐人菜单时的选项来源。
 *
 * 🔴 `pages` 是**页面可见性**的候选键，不是权限码：工人 session 的 `permissions` 恒为 `[]`，
 * 工人可达面恒为 `/api/worker/**`。发 `PUT /api/admin/workers/{id}/pages` 只改这个人看到的入口，
 * **不**挡住任何接口。
 */
export interface WorkerPageCatalogResponse {
  /** 闭词表全部页键（服务端 `WorkerPages` 一处给出，前端不自己维护第二份词表）。 */
  pages: string[]
  /**
   * **默认**页面键（未收窄时的勾选态；issue #7162 起「未收窄」不再等于「全部能力」——
   * `inspect`（质检）不在默认集合里，逐人开）。
   */
  default_pages?: string[]
  /** 非默认、逐人开放的能力页（issue #7162：`inspect` 同时是服务端写准入）。 */
  optional_pages?: string[]
  /** 页面键 → 商家面人话名（同上，服务端一处给出）。 */
  labels: Record<string, string>
  /** 岗位闭词表（issue #8337）：配置面岗位下拉的唯一来源（前端不另抄一份）。 */
  positions?: string[]
  /** 岗位 → 一句说明（「仓管：拍照入库 + 补打入库标签 + 库存修正」）。 */
  position_labels?: Record<string, string>
  /** 岗位 → 默认菜单（键在闭词表内；每组 = 该岗位的默认菜单，不是上限）。 */
  position_defaults?: Record<string, string[]>
}

// ══════════════════════════════════════════════════════════════════════════════
// 出库单 / 成品库存 / 仓位（V194，issue #7750）
// ══════════════════════════════════════════════════════════════════════════════

/** 单据业务类别：布料（扣 SKU 米数库存）/ 成品（成品在库 + 仓位） */
export type StockBizCategory = 'fabric' | 'finished'

/** 出库单来源：manual 手工出库（布料）/ ship 发货出库（成品，由发货动作自动建单） */
export type OutboundOrderSource = 'manual' | 'ship'

/** 出库单明细：布料行 = SKU + 米数；成品行 = 订单行 + 仓位 + 套数 */
export interface OutboundOrderItem {
  id?: number
  skuId?: number | null
  skuCode?: string | null
  productName?: string | null
  orderItemId?: string | null
  locationId?: number | null
  /** 仓位号（成品行；布料行为空） */
  binCode?: string | null
  quantity: number
  /** m = 米 / set = 套 */
  unit: string
  unitCost?: number | null
  amount?: number | null
  remark?: string | null
}

/** 出库单（列表/详情同形状；列表不含明细） */
export interface OutboundOrder {
  id: string
  /** 出库单号 CK-yyMMdd-NNN */
  outboundNo: string
  bizCategory: StockBizCategory
  source: OutboundOrderSource
  warehouseId?: number | null
  warehouse?: string | null
  outboundDate: string
  /** 恒为 posted（出库单没有草稿态） */
  status: 'posted'
  totalAmount: number
  orderId?: string | null
  orderNo?: string | null
  remark?: string | null
  postedAt?: string | null
  postedBy?: string | null; postedByName?: string | null
  createdAt?: string | null
  itemCount?: number
  totalQuantity?: number
  items?: OutboundOrderItem[]
}

/** 建出库单输入（**建单即过账**；只服务布料手工出库） */
export interface OutboundOrderCreateParams {
  warehouseId?: number | null
  outboundDate?: string | null
  remark?: string | null
  items: {
    /** 🔴 SKU id 是雪花号字符串 —— 原样透传，不许 Number() */
    skuId: string
    /** 出库米数（> 0，最多 1 位小数） */
    quantity: number
    remark?: string | null
  }[]
}

/** 成品在库行（含仓位号） */
export interface FinishedGoods {
  id: number
  /** 仓位号（如 A-01）—— 本页最要紧的一列 */
  binCode: string
  warehouseId?: number
  locationId?: number
  orderId: string
  orderNo?: string | null
  orderItemId: string
  productId?: string | null
  productName?: string | null
  quantity: number
  /** set = 套 */
  unit: string
  status: 'in_stock' | 'shipped' | 'unpacked'
  inboundOrderId?: string | null
  /** 入库单号（如 RK-20261025-0001）—— 页面显示它；`inboundOrderId` 是内部 id，不上屏（issue #7792） */
  inboundNo?: string | null
  outboundOrderId?: string | null
  createdAt?: string | null
}

/** 仓位（成品仓的货位；V196 #7750，管理面 #7785） */
export interface WarehouseLocation {
  id: number
  warehouseId: number
  zoneCode: string
  zoneName: string
  binCode: string
  status: 'active' | 'inactive'
  /** 每仓容量（件；同一区域统一，默认 10） */
  capacity?: number
  /** 当前在库件数（水位分子；由 in_stock 行派生） */
  inStockCount?: number
  remark?: string | null
  /** 有在库成品占着它 —— 管理面据此禁用改号 / 删除 */
  occupied?: boolean
  createdAt?: string | null
}

/** 新建 / 编辑仓位入参（null 字段 = 后端不改；issue #7785） */
export interface WarehouseLocationInput {
  binCode?: string
  zoneCode?: string
  zoneName?: string
  remark?: string | null
  status?: 'active' | 'inactive'
  /** 每仓容量（件；同一区域统一；改一个会同步本区所有仓位） */
  capacity?: number
}

/** 批量新建仓位（issue #7791）：数字区间 ⇒ 仓位号，如 A 区 1~20 ⇒ A-01…A-20 */
export interface WarehouseLocationBatchInput {
  zoneCode?: string
  zoneName?: string
  numberFrom: number
  numberTo: number
  capacity?: number
}

export interface WarehouseLocationBatchResult {
  created: number
  skipped: number
  fromCode: string
  toCode: string
  capacity: number
}

