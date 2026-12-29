import request from './request'
import { orderStockPreviewApi } from './order-stock-preview-api'; import { financeReconciliationApi, type FinanceReconciliationQuery } from './finance-reconciliation-api'
import type { KfSessionStatus } from './kf-session-status'
import {
  buildProductPayload,
  buildLogisticsPayload,
  buildCloseOrderPayload,
  buildRefundPayload,
} from './data-adapter'
import type {
  CustomerCreditStatus,
  Supplier,
  SupplierPayableSummary,
  SupplierPaymentRequest,
  PurchaseOrderCreateRequest,
  PurchaseOrderView,
  SupplierPaymentView,
  UnassignedInboundSupplier,
} from '@/types'
import type { RefundOrderParams } from './data-adapter'
// 发货读面（issue #5651）：真值 owner = `OrderShipmentService.readShipment`，这里只声明形状
import type { OrderShipmentRead } from './sales-shipment'
import type { PrintLogRecordRequest, PrintLogView } from '@/types'
import type { PriceBookView } from '@/types/pricing'
// 报表读面类型（issue #7376 / #7377）：单列一个文件，避免 api.ts 继续膨胀
import type {
  ReportInventoryAging,
  ReportOrderMargins,
  ReportQualityCost,
  ReportQualityCostBreakdown,
  ReportReceivableAging,
  ReportStaffPerformance,
} from '@/types/reports'
// 返工单读面类型（issue #7377）：与后端 `ReworkOrderView` 字段逐字对齐
import type { ApprovalItem } from '@/types/approval'
import type { ReworkOrder, ReworkOrderCreateRequest } from '@/types/rework'
// 盘点读面类型（issue #7373 段 3 前端）：与后端 `StocktakeView` 字段逐字对齐
import type { Stocktake, Warehouse } from '@/types/stocktake'
// 「识别 + 一次性推理」端点回的是**同一条字段计划**（issue #6367 包 P3）—— 复用它的形状，
// 不另造第二份（两份定义迟早让 `source` / `fields` 漂移）。**类型导入**，运行时零依赖。
import type { PageFillPlan } from './agent-page-fill'
import type { 
  ApiResponse, 
  PageResponse, 
  PageParams,
  OrderBrief,
  Product, 
  ProductListParams, 
  ProductFormData,
  ProductImportResult,
  Category,
  CategoryFormData,
  ProcessingItem,
  ProcessingItemListParams,
  ProcessingItemFormData,
  ProcessingCategory,
  ProcessingCategoryFormData,
  KnowledgeCard,
  KnowledgeCardListParams,
  KnowledgeCandidate,
  KnowledgeTemplateInfo,
  LoginResponse,
  EmployeeChangePasswordParams,
  RefreshTokenResponse,
  UserInfoResponse,
  Order,
  OrderListParams,
  OrderFormData,
  OrderStatusUpdateParams,
  // 订单加急 / 到货日 + 批量派单（issue #5177）
  OrderUrgencyParams,
  PoolBoard,
  PoolDispatchRequest,
  ProcessorOption,
  // 省料度量读面（issue #5159）：L2 分档看板 + L3 采购/财务口径趋势
  SavingBoard,
  SavingTrend,
  PoolPreview,
  PoolDispatchResult,
  LogisticsFormData,
  CloseOrderParams,
  ProcessingOrder,
  ProcessingOrderGenerateResult,
  ProcessingOrderGenerateBatch,
  ProcessingOrderUpdateParams,
  InboundOrder,
  InboundOrderLine,
  OutboundOrder,
  OutboundOrderCreateParams,
  FinishedGoods,
  WarehouseLocation,
  WarehouseLocationBatchInput,
  WarehouseLocationBatchResult,
  WarehouseLocationInput,
  InboundBatch,
  InboundOrderCreateParams,
  OpeningImportReport,
  InboundOrderListParams,
  // 发货单列表读面（issue #5939）
  ShipmentListRow,
  BatchRemaining,
  BatchDistribution,
  BatchReconcile,
  BatchCandidates,
  BatchStocktakeRequest,
  BatchStocktakeResult,
  ProductionOperations,
  PieceworkSummary,
  StuckPointsReport,
  OperationsCatalog,
  RoutingsResponse,
  PieceworkReport,
  PieceworkSettlement,
  PieceworkSettlementList,
  CatalogOperation,
  ProductionOperationUpdateParams,
  Routing,
  RoutingCreateParams,
  RoutingUpdateParams,
  OperationPosition,
  OperationPositionUpdateParams,
  OperationLayers,
  RouteRule,
  RouteRuleCustomerPriceParams,
  RouteRuleCreateParams,
  RouteRuleTriggerOptions,
  CraftCalcConfig,
  CraftCalcConfigResponse,
  CuttingHeightConfigBody,
  CuttingHeightConfigResponse,
  CuttingHeightPreview,
  WorkerPageCatalogResponse,
  WorkerOperationsResponse,
  RoutingGaps,
  // 加工费组合定价（issue #4386）
  FeeCombination,
  FeeCombinationsResponse,
  FeeCombinationCreateParams,
  FeeCombinationUpdateParams,
  FeeGaps,
  RouteOperationCreateParams,
  RouteOperationCreateResult,
  OperationPositionsAttachResult,
  RouteSignalsResponse,
  ProductStatus,
  AfterSalesTicket,
  AfterSalesListParams,
  AfterSalesFormData,
  AfterSalesStatusUpdateParams,
  DashboardStats,
  OrderTrendPoint,
  OrderStatusDistribution,
  ActiveSession,
  PendingTask,
  ProductRanking,
  TodayBriefingResponse,
  BriefingConfig,
  BriefingContent,
  Customer,
  CustomerListParams,
  CustomerDetail,
  CustomerDetailResponse,
  CustomerTag,
  CustomerTagFormData,
  AiConfig,
  SystemSettings,
  PaymentQrcode,
  LoginLog,
  UploadedFile,
  Employee,
  EmployeeListParams,
  EmployeeFormData,
  EmployeeStatus,
  WorkerProfile,
  WorkerFormData,
  ResetPasswordParams,
  Role,
  RoleFormData,
  Permission,
  RegistrationData,
  Registration,
  RegistrationListParams,
  RegistrationResult,
  Notification,
  NotificationQueryParams,
  CreateNotificationRequest,
  UnreadCountResponse,
  FinanceTransaction,
  FinanceTransactionListParams,
  FinanceTransactionFormData,
  FinanceSummary,
  ReceivableReconciliationItem,
  UnpricedRepricingResult,
  PaymentQrcodeMap,
  RemnantLine,
  RemnantLedgerView,
  RemnantSpecsView,
  RemnantMatchView,
  // 库存明细（issue #6404）：`GET /api/admin/stock-ledger` 的行类型
  StockLedgerEntry,
} from '@/types'
import type { OrderContentEditParams } from '@/types/order-content-edit'
import type {
  QualityInspectionRecord,
  QualityInspectionResult,
  QualityStats,
  QualityTargetsResponse,
} from '@/types'
import { FrontendToBackendStatus } from '@/types'

// 认证 API
export const authApi = {
  // 🔴 `POST /api/auth/admin/login`（密码登录）自 #375 起**后端已禁用**，前端入口已下线：
  // 管理员走 smsLogin，员工走 employeeLogin（issue #5485）。**不要**恢复这个调用。

  /**
   * 员工登录（issue #5485）：`identifier` = `用户名@企业编码`。
   *
   * ⚠️ **原样发标识** —— 企业编码即租户标识，服务端按**最后一个 `@`** 切分并解析租户。
   * 前端**不解析租户、不猜 tenantId、不回落任何默认租户**（历史上 store 里
   * `Number(tenantCode)` + 非法回落租户 1 的写法会把 A 企业员工送进 B 企业）。
   */
  employeeLogin: (identifier: string, password: string) =>
    request.post<ApiResponse<LoginResponse>>('/api/auth/employee/login', { identifier, password }),

  /**
   * 自助改密（issue #5485）：首登强制改密的**唯一出口**。
   *
   * 成功响应**直接带新凭据**（结构与登录一致）⇒ 调用方用响应里的 accessToken 继续，
   * **不要**再手动调一次 refreshAccessToken（旧 token 仍带 claim，改完密码反而全站 403）。
   * 弱密码 / 旧密码错 → 422，`error.message` 可直接展示。
   */
  changePassword: (data: EmployeeChangePasswordParams) =>
    request.post<ApiResponse<LoginResponse>>('/api/auth/password/change', data),

  // 审计 07 P1-5：refresh token 由后端 HttpOnly cookie 承载，body 不再传参
  refreshToken: () =>
    request.post<ApiResponse<RefreshTokenResponse>>('/api/auth/refresh', {}),
  
  logout: () => 
    request.post('/api/auth/logout'),
  
  getUserInfo: () => 
    request.get<ApiResponse<UserInfoResponse>>('/api/auth/me'),

  sendSmsCode: (phone: string) =>
    request.post<ApiResponse>('/api/auth/sms/send', { phone }),

  /**
   * 短信验证码登录（**仅**平台超管 + 企业管理员；#5485 I2）。
   * 非 admin 员工走它会被拒并给出引导文案（改用账号密码）—— 文案取自服务端，前端不改写。
   */
  smsLogin: (phone: string, code: string) =>
    request.post<ApiResponse<LoginResponse>>('/api/auth/sms/login', { phone, code }),

  submitRegistration: (data: RegistrationData) =>
    request.post<ApiResponse<RegistrationResult>>('/api/auth/register', data),
}

// 商品 API
export const productApi = {
  getProducts: (params?: ProductListParams) => 
    request.get<ApiResponse<PageResponse<Product>>>('/api/admin/products', { params }),
  
  getProduct: (id: string) => 
    request.get<ApiResponse<Product>>(`/api/admin/products/${id}`),
  
  createProduct: (data: ProductFormData) =>
    request.post<ApiResponse<Product>>('/api/admin/products', buildProductPayload(data)),
  
  updateProduct: (id: string, data: ProductFormData) =>
    request.put<ApiResponse<Product>>(`/api/admin/products/${id}`, buildProductPayload(data)),
  
  deleteProduct: (id: string) => 
    request.delete<ApiResponse<void>>(`/api/admin/products/${id}`),
  
  updateProductStatus: (id: string, status: ProductStatus) => 
    request.put<ApiResponse<Product>>(`/api/admin/products/${id}/status`, { status }),

  // 设置/取消商品推荐标记（C 端「新品推荐」位控制）
  updateProductRecommended: (id: string, recommended: boolean) =>
    request.put<ApiResponse<void>>(`/api/admin/products/${id}/recommend`, { recommended }),

  // 批量上架
  batchOnShelf: (productIds: string[]) =>
    request.post<ApiResponse<void>>('/api/admin/products/batch/on-shelf', { productIds }),

  // 批量下架
  batchOffShelf: (productIds: string[]) =>
    request.post<ApiResponse<void>>('/api/admin/products/batch/off-shelf', { productIds }),

  // 批量删除
  batchDelete: (productIds: string[]) =>
    request.post<ApiResponse<void>>('/api/admin/products/batch/delete', { productIds }),

  // 导出商品（返回 blob）
  exportProducts: (params?: ProductListParams) =>
    request.get<Blob>('/api/admin/products/export', { params, responseType: 'blob' }),

  // 批量导入商品 + SKU（issue #5154）——「导出」的对偶入口。
  // 后端**恒返 200 + 逐行报告**（行级原子，不是整包回滚）：合法的行照常落库，
  // 非法的行在 data.errors[] 里带「行号 + 货号 + 可行动原因」。
  importProducts: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return request.post<ApiResponse<ProductImportResult>>('/api/admin/products/import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },

  // 下载导入模板（表头与导入解析共用同一常量 ⇒ 模板填得了的列，导入一定认识）
  downloadImportTemplate: () =>
    request.get<Blob>('/api/admin/products/import-template', { responseType: 'blob' }),
}

// 分类 API
export const categoryApi = {
  getCategories: () => 
    request.get<ApiResponse<Category[]>>('/api/admin/categories'),
  
  createCategory: (data: CategoryFormData) => 
    request.post<ApiResponse<Category>>('/api/admin/categories', data),
  
  updateCategory: (id: string, data: CategoryFormData) => 
    request.put<ApiResponse<Category>>(`/api/admin/categories/${id}`, data),
  
  deleteCategory: (id: string) => 
    request.delete<ApiResponse<void>>(`/api/admin/categories/${id}`),
  
  /** 上移/下移分类（issue #2905）：direction = 'up' | 'down' */
  moveCategory: (id: string, direction: 'up' | 'down') => 
    request.post<ApiResponse<void>>(`/api/admin/categories/${id}/move`, { direction }),
}

// 加工项 API
//
// issue #4882（用户裁定）：加工项的单价 / 计价方式整体退场 ⇒ `POST /processing-items/calculate`
// （`calculatePrice`）的调用面已不存在，随之删除（后端端点亦在本次下线）。
export const processingItemApi = {
  getProcessingItems: (params?: ProcessingItemListParams) => 
    request.get<ApiResponse<PageResponse<ProcessingItem>>>('/api/admin/processing-items', { params }),
  
  getProcessingItem: (id: string) => 
    request.get<ApiResponse<ProcessingItem>>(`/api/admin/processing-items/${id}`),
  
  createProcessingItem: (data: ProcessingItemFormData) => 
    request.post<ApiResponse<ProcessingItem>>('/api/admin/processing-items', data),
  
  updateProcessingItem: (id: string, data: ProcessingItemFormData) => 
    request.put<ApiResponse<ProcessingItem>>(`/api/admin/processing-items/${id}`, data),
  
  deleteProcessingItem: (id: string) => 
    request.delete<ApiResponse<void>>(`/api/admin/processing-items/${id}`),
}

// 算料试算 API（issue #4434 · 前置 #4421）
//
// **薄封装**：不补默认值、不重算、不拼公式串。
// 缺省值由 ai-agent 端点给（在 Java/TS 侧补默认值 = **第二份口径**）；
// `formula_text` 由**后端**按同一次算料的数字产出（前端自拼 = **第二份算料逻辑**）。
//
// 键名口径（设计文档 §4.5）：**算料输出键 = snake_case**，与 `CALC_INFO_KEYS` /
// `craft-display.ts` 逐字一致 ⇒ 商家接受试算结果后，这些值可**原样**落进 `processingInfo`。
export interface CraftCalcParams {
  /** 窗宽（米，> 0）—— **必填**；系统不猜窗宽（缺 width ⇒ 后端 400，前端不该发这种请求） */
  width: number
  /** 窗高（米）；不传由 ai-agent 按常见层高处理 */
  height?: number
  /** 打开方式开数（1 单开 / 2 双开 / 3 三开 / 4 四开） */
  open_count?: number
  /** 悬挂方式（仅 `s_hook` 韩褶走褶数法） */
  mounting?: string
  /** 工艺档位（standard 2.0 / economy 1.8） */
  craft_tier?: string
  /** 款式（单色 / 拼色）；拼色需同时给拼次特殊选项才有拼色用料系数 */
  style?: string
  /** 部位级特殊选项（逐字名）；拼色用料系数由 `拼1次` / `拼2次` 决定 */
  special_options?: string[]
  /** 选中的加工项名称（V280）：由 admin-api 按目录 calc_rule 解析成通用算料规则 */
  processing_items?: string[]
  /**
   * 用料**计算方法**（issue #4527，用户 2026-09-19 裁定）：
   * `pleat` = 韩褶公式（褶数法，**默认**）/ `fullness` = 褶倍数公式（倍数法）。
   * 缺省由算料引擎的配置默认值给（前端不补默认值 = 不制造第二份口径）。
   */
  formula?: string
  /**
   * 安装工艺（用户 2026-09-19 追加裁定「韩褶用韩褶公式算布料，打孔按倍数法算布料」）：
   * 韩褶/打孔/穿杆/平幔（issue #4365 起**不含** `四爪钩` —— 它是加工项/配件，不是工艺）。
   * **公式由工艺推导**，权威表在算料引擎（`curtain_calc.resolve_craft_rule`）。
   */
  craft?: string
  /**
   * 是否对花（issue #4571）：**只在「定宽买高」时影响用料** —— 每幅长 +1 个花距
   * （算料引擎 `curtain_calc` 的 `has_pattern`；定高买宽下它不改变用料）。
   * 缺省 `false` = 不按对花算（**不是**「未指定」：本键不进三态语义）。
   */
  has_pattern?: boolean
  /** 花距（米），仅 `has_pattern=true` 时有意义；行业常见 0.3~0.6 */
  pattern_repeat?: number
  /**
   * **门幅**（米，> 0）—— issue #5202（契约 #5200 §四）：试算必须按**该行所选 SKU 的门幅**
   * 算分幅与「定高买宽是否可行」，否则同尺寸下单会按引擎常量算出**另一个**米数。
   *
   * 缺省 ⇒ 引擎既有常量 `_FABRIC_WIDTH`（**回归不变量**：未接线调用方口径逐值不变）；
   * 取不到 SKU 门幅 ⇒ **不发该键**（#4877：没有缺省门幅，不猜）。
   */
  fabric_width?: number
  /**
   * **人工覆盖**加工类型（`定高买宽` / `定宽买高`）—— issue #5202（契约 #5200 §四 R7）。
   *
   * ⚠️ **只传商家显式选的**：传「自动推导出来的那一档」等于把它声明成**人工覆盖**
   * （响应 `plan.auto=false`、候选枚举不再选优）⇒ 推导从这一刻起恒不生效。
   */
  cutting_mode?: string
  /** **人工覆盖**拼次（0~3）—— 契约 #5200 §四 R7 / R5（不发明「拼4次」） */
  splice_times?: number
  /** 是否在加工项勾选「接高布带」——勾选才推导（默认不自动选） */
  join_band_requested?: boolean
  /** **人工加**接高（用户自定义高度，>0 即可、无固定上限） */
  join_height_m?: number
  /** **人工加**接宽缺口（米，`0 < x ≤ 0.1`）—— 契约 #5200 §三 R1/R2 */
  join_width_m?: number
}

/**
 * **推导方案**（`data.plan`，契约 #5200 §四）—— 唯一真值在算料引擎 `curtain_calc.derive_plan()`，
 * 前端**只读展示**（不实现第二份推导：候选枚举 / 选优 / 接高接宽上限全在服务端）。
 *
 * 键名 **snake_case**（与既有响应键口径一致）；本类型是**只增不删**的读面契约。
 */
export interface CraftCalcPlanCandidate {
  /** 候选键：`fixed_height` / `fixed_height_join_height` / `fixed_width` / `fixed_width_join_width` / `fixed_width_join_height` */
  key: string
  /** 该候选的用料（米）；不可行 ⇒ `null`（**不给估算值**） */
  meters: number | null
  feasible: boolean
  splice_times?: number
  join_band_strips?: number | null
  join_band_pieces?: number | null
  join_band_extra_m?: number | null
  join_band_base_m?: number | null
  /** 可读依据（哪几个数比出来的）—— 商家要能核对判定 */
  reason: string
}

export interface CraftCalcPlan {
  /** 生效加工类型（`定高买宽` / `定宽买高`） */
  cutting_mode: string
  /** **所用**门幅（米） */
  door_width: number | null
  /** 倒幅分幅数；定高买宽 ⇒ `null`（幅数无定义） */
  panels: number | null
  /** = `panels - 1`；定高买宽 ⇒ 0 */
  splice_times: number
  /** 1/2/3 ⇒ `拼1次`/`拼2次`/`拼3次`；0 或 ≥4 ⇒ `null`（**不得发明「拼4次」**） */
  splice_option: string | null
  /** 接高缺口（米）；无 ⇒ `null`（接高只出现在定高买宽） */
  join_height_m: number | null
  /** 接宽缺口（米）；无 ⇒ `null`（接宽只出现在倒幅） */
  join_width_m: number | null
  /** 接高布带：高 1 条 15cm；无 ⇒ `null` */
  join_band_strips?: number | null
  /** 接高布带：沿宽度方向裁几片 */
  join_band_pieces?: number | null
  /** 接高布带另加面料米数 = pieces × 0.15 */
  join_band_extra_m?: number | null
  /** 接高布带的基础定高用料 T（加工费米数用它） */
  join_band_base_m?: number | null
  /** 接高布带可读依据 */
  join_band_reason?: string | null
  /** 最终用料（米）—— **必须等于** {@link CraftCalcResult.fabric_meters}（单点口径） */
  meters: number
  /** `true` = 系统推导 / `false` = 人工覆盖（契约 §四 R7） */
  auto: boolean
  /** 可读依据 */
  reason: string
  /** 全部候选（**含不可行**的 —— 裁定 3 要系统逐个「再算一遍」，界面照实展示） */
  candidates?: CraftCalcPlanCandidate[]
}

/** 试算结果 —— 算料输出子集（§4.5 snake_case） */
/** 通用算料规则逐项结果（V280）：fabric_meters = base_meters + Σ extra_meters */
export interface CalcExtra {
  key: string
  label?: string
  source_kind?: 'processing' | 'special' | string
  type?: 'join_band' | 'extra_material' | string
  base_meters?: number
  pieces?: number
  extra_meters?: number
  mode?: string
  threshold?: number | null
  auto_extra_meters?: number
  affects_plan?: boolean
  door_width?: number | null
  reason?: string | null
}

export interface CraftCalcResult {
  /** 面料米数（= 下单页「数量」的预填值） */
  fabric_meters: number
  /** 基础米数 T（V280 起：主加工费口径；fabric_meters = base_meters + Σ calc_extras） */
  base_meters?: number
  /** 加工费米数（= base_meters；无额外用料时等于 fabric_meters） */
  processing_meters?: number
  /** 通用算料规则逐项结果（V280） */
  calc_extras?: CalcExtra[]
  /** 总褶数 */
  pleat_count: number
  /** 每片褶数 */
  per_panel_pleats?: number
  /** 每折吃布（米）：恒为单色系数 —— **拼色不改每折吃布**（issue #7560），配布另计 */
  per_fold: number
  /** **理论**褶倍（随档位） */
  fullness: number
  /** **实际**褶倍（= 用料 ÷ 窗宽） */
  fullness_actual?: number
  formula_used?: string
  /**
   * 可读公式串（**后端产出，前端只渲染**）—— 串首写明所用公式，issue #4527：
   * `韩褶公式：6.6×2−0.3 = 12.9 ÷ 0.25 = 51.6 → 52折 → 0.25×52+0.3 = 13.3米` /
   * `褶倍数公式：(5.5÷2)×2 → 每片 2.75×2=5.5米 ×2片 = 11.0米`
   */
  formula_text: string
  /** 取值来源：`公式计算` / `人工指定` / `客户自报`（真值源 §8：用料必须带来源） */
  source?: string
  craft_tier?: string
  warning?: string
  /**
   * **推导方案**（issue #5202；契约 #5200 §四）—— 加工类型 / 分幅 / 拼接 / 接高接宽 / 用料的**推导结果**。
   *
   * ⚠️ 缺省（键整个不在）⇒ 后端还没接线（子单 A / #5201 未合并）⇒ 页面**显式降级**：
   * 「推导方案暂不可用」+ 工艺参数默认展开供人工兜底，**不**在前端自己推导一份（= 第二份口径）。
   * 类型上给 `| null` 是照实登记：老响应里这个键**不存在**。
   */
  plan?: CraftCalcPlan | null
}

export const craftCalcApi = {
  /** 算料试算（**不落库**）—— 供下单页预填「数量」并展示公式串 */
  preview: (params: CraftCalcParams) =>
    request.post<ApiResponse<CraftCalcResult>>('/api/admin/orders/craft-calc', params),
}

/** 自动特征判定**入参**（issue #4976 包 2b）—— 判定移到服务端的读面入参 */
export interface AutoFeaturesParams {
  /** **净窗宽**（米）—— issue #5130：与 `oversize_width_threshold` 比（不看门幅、不看褶倍） */
  width: number
  /** **净窗高**（米）—— issue #5130：与 `oversize_height_threshold` 比 */
  height: number
  /**
   * **该商品/SKU 的门幅**（米）。⚠️ **没有缺省门幅**（issue #4877）：拿不到 ⇒ **不发该键**。
   *
   * 🔴 issue #5130 起**判定面已不读它**（判据改为与**企业阈值参数**比）—— 它只剩
   * 「几何矛盾」提示（`notices`）与回显用途。
   */
  fabric_width?: number
  /** 加工类型（`定高买宽` / `定宽买高`）；**只决定要不要推导「倒幅」**（issue #5130 已退役分流） */
  cutting_mode?: string
  /**
   * **该租户的算料配置**（issue #5036 包 2a）—— 判定要用**该租户**的两个企业阈值
   * （`oversize_width_threshold` / `oversize_height_threshold`），提示用 `hem_margin`；**不是前端常量副本**。
   * 缺省 ⇒ 引擎默认值（未配置租户口径一字不变）。
   */
  config?: CraftCalcConfig
}

/** 自动特征判定**结果**（issue #4976 包 2b）：判定 + 判定用的门幅回显 + 几何矛盾提示 */
export interface AutoFeaturesResult {
  /** 判定出的特征（`{name, source, reason}`）；**空数组 = 不判**（不是「没算」） */
  auto_features: Array<{ name: string; source: string; reason: string }>
  /**
   * 回显请求里的门幅（缺 ⇒ `null`）。
   *
   * ⚠️ **不是**「判定用的门幅」—— issue #5130 起判定面（超高/超宽）**不读门幅**，
   * 它只剩几何层（用量 / 加工类型 / 规则面）与「几何矛盾」提示的用途。
   */
  door_width: number | null
  /**
   * **商家可见提示**（issue #5036）—— `[{kind, reason}]`，键恒在（空数组 = 无提示）。
   *
   * 🔴 提示由**服务端**给（用户 2026-09-21 裁定「统一迁移到服务端；未来 agent 也需要」）：
   * 引擎读的是**该租户配置**的 `hem_margin` ⇒ 判定与提示**同源**。
   *
   * 🔴 **issue #5130 改判：只剩 `cutting-mode-conflict` 一条** —— 它说的是**几何层**
   * （成品高 + 卷边 vs 门幅 ⇒ 引擎实际按哪种算），仍然为真。
   * `missing-door-width` 与 `missing-fullness` **已退役**（它们的文案在新判据下是**假话**：
   * 「未维护门幅 ⇒ 超高/超宽都判不了」/「缺褶倍 ⇒ 未判超宽」）。
   */
  notices: Array<{
    kind: 'cutting-mode-conflict'
    reason: string
  }>
}

export const autoFeaturesApi = {
  /**
   * 自动特征判定（**不落库、不算用料**）—— issue #4976 包 2b，用户裁定 B「判定移到服务端」。
   *
   * ⚠️ 与 `craftCalcApi` **分开**是有意的：算料试算对**无自动算料口径**的工艺（穿杆 / 平幔，
   * 存量单的 `四爪钩` 同理）**不发请求**，而自动特征是**每一行**都要判的 —— 挂在试算上会让那些行
   * **丢特征** ⇒ 加工费组合键少一项 ⇒ 匹配不到组合价。
   */
  preview: (params: AutoFeaturesParams) =>
    request.post<ApiResponse<AutoFeaturesResult>>('/api/admin/orders/auto-features', params),
}

/** 门幅规则**只读**请求（issue #5043 包 2b）—— 前端 `door-width-plan.ts` 的口径搬到服务端。 */
export interface DoorWidthPlanParams {
  /** 成品宽（米） */
  width: number
  /** 成品高（米）；缺 ⇒ 服务端返回 `undecidable: missing-size`（不猜朝向） */
  height?: number
  /** 候选门幅（米，来自该颜色的 SKU）；**先经 `parseDoorWidth` 归一**（服务端只收数字） */
  door_widths: number[]
  /** 加工类型（`定高买宽` / `定宽买高`）；缺 ⇒ 服务端**自动推导** */
  cutting_mode?: string
  /** **客服所选**门幅（米）；裁决用 */
  selected_door_width?: number
  /** 是否勾选「接高布带」——勾选时取满足 H−D≤6cm 的最小候选门幅（旧口径，兼容） */
  join_band_requested?: boolean
  /** 选中的加工项名称（V280）：由 admin-api 按目录 calc_rule 解析成通用算料规则 */
  processing_items?: string[]
  /** 门幅**有效余量**（米） */
  allowance?: number
  open_count?: number
  mounting?: string
  fullness?: number
  craft?: string
  craft_tier?: string
  pleat_count?: number
  formula?: string
  has_pattern?: boolean
  pattern_repeat?: number
}

/**
 * 门幅规则**结果**（issue #5043 包 2b）—— 规则解 + 四态裁决。
 *
 * ⚠️ **规则解与幅数由引擎给**（`build_quote(..., fabric_widths=...)` → `resolve_fabric_plan`）——
 * 前端**不再本地算**（迁移前本地那份「恒按倍数法」的分子与引擎实测差 0.65 米）。
 */
export interface DoorWidthPlanResult {
  /** `single_panel`（单幅可做）/ `needs_splice`（需接高）/ `undecidable`（判不了） */
  state: 'single_panel' | 'needs_splice' | 'undecidable'
  /** `undecidable` 的原因：`no-door-width` / `missing-size` / `missing-cutting-mode`；其余 ⇒ `''` */
  code: string
  /** **实际据以求解**的加工类型（缺省入参 ⇒ 服务端自动推导的那一档） */
  effective_cutting_mode: string | null
  /** 选中的**标称**门幅（米） */
  door_width: number | null
  /** 定宽买高 ⇒ 分幅数；定高买宽 ⇒ `null`（**幅数无定义**，不发明数字） */
  panels: number | null
  splice: boolean
  join_band_strips?: number | null
  join_band_pieces?: number | null
  join_band_extra_m?: number | null
  join_band_base_m?: number | null
  join_band_reason?: string | null
  /** 四态裁决：`optimal` / `suboptimal` / `infeasible` / `unknown` */
  verdict: 'optimal' | 'suboptimal' | 'infeasible' | 'unknown'
  /** 可执行建议（`suboptimal` / `infeasible` 时非空；其余 ⇒ `null`） */
  suggestion: string | null
  /** 规则解的可读依据（引擎给，前端不编） */
  reason: string
}

export const doorWidthPlanApi = {
  /**
   * 门幅规则（**只读**：不算钱、不落库）—— issue #5043 包 2b。
   *
   * ⚠️ 与 `craftCalcApi` **分开**是有意的：规则要在**发试算请求之前**用（靠它决定选哪个 SKU/门幅），
   * 而试算请求本身要带门幅 ⇒ 鸡生蛋；且**无自动算料口径**的工艺（穿杆 / 平幔；存量单 `四爪钩` 同理）
   * 不发试算请求（用户 2026-09-21 裁定：这类工艺**不影响用料和门幅**）⇒ 规则面不能挂在试算上。
   */
  preview: (params: DoorWidthPlanParams) =>
    request.post<ApiResponse<DoorWidthPlanResult>>('/api/admin/orders/door-width-plan', params),
}

/**
 * 加工费计价**预览**（issue #4450 · 前置 #4406）。
 *
 * **为什么必须有它**：下单页此前本地自算（Σ 加工项），而服务端创建订单按**选配组合取价**
 * ⇒ 页面总额 ≠ 服务端总额 ⇒ 命中「实收金额与应收不一致」校验 ⇒ **带加工项的订单被拒单**。
 * 用本端点把服务端的同一份取价结果提前拿到，页面显示 === 落库。
 *
 * 入参/出参与创建订单**同形**（`items[].processingInfo` / `{processingFee, processingFeeDetail}`），
 * 且服务端**复用同一份取价实现** —— 前端不得自算。
 */
export interface FeePreviewRow {
  /** 该行加工费（元）；未定价 / 缺米数 = 0 */
  processingFee: number
  /** 可审计构成（snake_case，与订单详情行同键名，可直接复用同一套渲染） */
  processingFeeDetail?: Record<string, unknown>
}

export interface FeePreviewResult {
  items: FeePreviewRow[]
  processingFeeTotal: number
}

export const feePreviewApi = {
  /** 加工费试算（**不落库**）—— 入参就是「即将提交的那一份」明细 */
  preview: (payload: { items: Array<{ processingInfo?: unknown }> }) =>
    request.post<ApiResponse<FeePreviewResult>>('/api/admin/orders/fee-preview', payload),
}

// 加工分类 API
export const processingCategoryApi = {
  getProcessingCategories: () => 
    request.get<ApiResponse<ProcessingCategory[]>>('/api/admin/processing-categories'),
  
  createProcessingCategory: (data: ProcessingCategoryFormData) => 
    request.post<ApiResponse<ProcessingCategory>>('/api/admin/processing-categories', data),
}

// 知识卡片 API（LLM WIKI 板块，issue #3051 — 替代旧文档/同步历史接口）
export const knowledgeApi = {
  getCards: (params?: KnowledgeCardListParams) =>
    request.get<ApiResponse<PageResponse<KnowledgeCard>>>('/api/admin/knowledge/cards', { params }),

  searchCards: (params: { query?: string; productId?: string; category?: string }) =>
    request.get<ApiResponse<KnowledgeCard[]>>('/api/admin/knowledge/cards/search', { params }),

  createCard: (data: Partial<KnowledgeCard>) =>
    request.post<ApiResponse<KnowledgeCard>>('/api/admin/knowledge/cards', data),

  updateCard: (id: string, data: Partial<KnowledgeCard>) =>
    request.put<ApiResponse<KnowledgeCard>>(`/api/admin/knowledge/cards/${id}`, data),

  deleteCard: (id: string) =>
    request.delete<ApiResponse<void>>(`/api/admin/knowledge/cards/${id}`),

  publishCard: (id: string) =>
    request.post<ApiResponse<KnowledgeCard>>(`/api/admin/knowledge/cards/${id}/publish`),

  archiveCard: (id: string) =>
    request.post<ApiResponse<KnowledgeCard>>(`/api/admin/knowledge/cards/${id}/archive`),

  // ===== 待确认队列（issue #3051 P5）=====
  getCandidates: (params: { status?: string; page?: number; size?: number }) =>
    request.get<ApiResponse<PageResponse<KnowledgeCandidate>>>('/api/admin/knowledge/candidates', { params }),
  getPendingCount: () =>
    request.get<ApiResponse<{ pending: number }>>('/api/admin/knowledge/candidates/pending-count'),
  adoptCandidate: (id: string) =>
    request.post<ApiResponse<KnowledgeCard>>(`/api/admin/knowledge/candidates/${id}/adopt`),
  adoptEditedCandidate: (id: string, patch: Partial<KnowledgeCandidate>) =>
    request.post<ApiResponse<KnowledgeCard>>(`/api/admin/knowledge/candidates/${id}/adopt-edited`, patch),
  rejectCandidate: (id: string, note?: string) =>
    request.post<ApiResponse<void>>(`/api/admin/knowledge/candidates/${id}/reject`, { note }),

  // ===== 行业模板（issue #3051 P3）=====
  getTemplates: () =>
    request.get<ApiResponse<KnowledgeTemplateInfo[]>>('/api/admin/knowledge/templates'),
  applyTemplate: (templateId: string) =>
    request.post<ApiResponse<{ templateId: string; created: number; skipped: number }>>(`/api/admin/knowledge/templates/${templateId}/apply`),

  // ===== 提炼触发（issue #3051 P5b/P6）=====
  // distillConversations 已移除：人工客服会话结束自动提炼（#3090），前端不再手动触发
  distillDocument: (data: { title?: string; content: string }) =>
    request.post<ApiResponse<{ candidates: number; created: number; skipped: number }>>('/api/admin/knowledge/distill/documents', data),
}

// 售后工单 API
/**
 * 返工单（issue #7377，P1-5 质量闭环）：售后单 → 返工单 → 完工回写售后状态。
 *
 * 🔴 读码 `after_sales:view`（＝菜单节点码＝路由守卫码）、写码 `order:refund` —— 与售后工单同域复用，
 * 零授权 delta。开单参数是**查询串**（服务端 `@RequestParam`），不是 JSON body。
 */
/**
 * 审批中心（issue #7374，P1-2）：读继承类级 `finance:view`、写走 `finance:create`。
 * 与后端 `ApprovalController` 逐字对齐；「撤回」只对申请人本人有效（服务端也这样判）。
 */
export const approvalApi = {
  list: (params?: { objectType?: string; status?: string }) =>
    request.get<ApiResponse<ApprovalItem[]>>('/api/admin/approvals', { params }),
  detail: (id: string) => request.get<ApiResponse<ApprovalItem>>(`/api/admin/approvals/${id}`),
  // 提交申请（issue #7374 段 3）：五类对象共用；金额门槛与 objectRef 口径见 `lib/approval-request.ts`
  submit: (data: {
    objectType: string
    objectRef: string
    objectLabel?: string
    amount?: number | null
    reason?: string
  }) => request.post<ApiResponse<ApprovalItem>>('/api/admin/approvals', data),
  approve: (id: string, note?: string) =>
    request.post<ApiResponse<ApprovalItem>>(`/api/admin/approvals/${id}/approve`, note ? { note } : null),
  reject: (id: string, note?: string) =>
    request.post<ApiResponse<ApprovalItem>>(`/api/admin/approvals/${id}/reject`, note ? { note } : null),
  withdraw: (id: string) => request.post<ApiResponse<ApprovalItem>>(`/api/admin/approvals/${id}/withdraw`),
}

export const reworkOrderApi = {
  list: (afterSalesTicketId?: string) =>
    request.get<ApiResponse<ReworkOrder[]>>('/api/admin/rework-orders', {
      params: afterSalesTicketId ? { afterSalesTicketId } : undefined,
    }),
  detail: (id: string) => request.get<ApiResponse<ReworkOrder>>(`/api/admin/rework-orders/${id}`),
  create: (data: ReworkOrderCreateRequest) =>
    request.post<ApiResponse<ReworkOrder>>('/api/admin/rework-orders', null, {
      params: {
        afterSalesTicketId: data.afterSalesTicketId,
        ...(data.reason ? { reason: data.reason } : {}),
        ...(data.processingOrderId ? { processingOrderId: data.processingOrderId } : {}),
      },
    }),
  start: (id: string) => request.post<ApiResponse<ReworkOrder>>(`/api/admin/rework-orders/${id}/start`),
  complete: (id: string) => request.post<ApiResponse<ReworkOrder>>(`/api/admin/rework-orders/${id}/complete`),
  cancel: (id: string) => request.post<ApiResponse<ReworkOrder>>(`/api/admin/rework-orders/${id}/cancel`),
}

export const afterSalesApi = {
  getTickets: (params?: AfterSalesListParams) =>
    request.get<ApiResponse<PageResponse<AfterSalesTicket>>>('/api/admin/after-sales', { params }),

  getTicket: (id: string) =>
    request.get<ApiResponse<AfterSalesTicket>>(`/api/admin/after-sales/${id}`),

  createTicket: (data: AfterSalesFormData) =>
    request.post<ApiResponse<AfterSalesTicket>>('/api/admin/after-sales', data),

  updateTicketStatus: (id: string, data: AfterSalesStatusUpdateParams) =>
    request.put<ApiResponse<void>>(`/api/admin/after-sales/${id}/status`, data),
}

// 订单 API
export const orderApi = {
  // 获取订单列表（支持分页和筛选）
  // 🔴 issue #6882：列表行是**列表形态**（`OrderListResponse.OrderItemBrief`），不是详情行 ——
  // 用 `Order` 接它会让「详情字段在列表上也是可选字段」这种谎话继续成立。
  getOrders: (params?: OrderListParams) => 
    request.get<ApiResponse<PageResponse<OrderBrief>>>('/api/admin/orders', { params }),
  
  // 获取单个订单详情
  getOrder: (id: string) => 
    request.get<ApiResponse<Order>>(`/api/admin/orders/${id}`),

  /**
   * 获取订单的**发货读面**（发货单 + 逐行**实发**套/件/卷 + 汇总）—— issue #5651 收口。
   *
   * `GET /api/admin/orders/{id}/shipments`；响应形状与工人面
   * （`GET /api/worker/shipment/orders/{orderId}`）**逐字同源**：两端共用
   * `OrderShipmentService.readShipment`（该真值 owner 指定的唯一消费入口）。
   *
   * 🔴 **为什么 admin-web 必须走这一面**：工人面要求 `X-Worker-Session-Id`（工人 session），
   * 桌面端拿不到那个身份 ⇒ 调工人面只会 401。两面同源保证「桌面看到的实发 = 车间记的实发」。
   *
   * 口径消费方 = `SalesDoc` 的数量列（判定见 `lib/sales-shipment.ts`）：有实发印实发，
   * 未发货才印订单数量（纸面说明文案自 issue #9977 起不再印） —— 不新造第三套数量口径。
   */
  getOrderShipments: (id: string) =>
    request.get<ApiResponse<OrderShipmentRead>>(`/api/admin/orders/${id}/shipments`),

  /**
   * 写**打印流水**（issue #7902）：每张出纸一条，一次可多条（联合打印）。
   *
   * 口径 = 调用方在「真的开印」那一刻调（只看了预览没打纸**不该**记账），失败**不阻断打印**
   * （fire-and-forget，与既有的打印计数纪律一致：留痕是旁路，不是打印的前置条件）。
   */
  recordPrintLogs: (id: string, data: PrintLogRecordRequest) =>
    request.post<ApiResponse<{ ids: string[]; printedAt: string }>>(
      `/api/admin/orders/${id}/print-logs`,
      data,
    ),

  /** 读本单的打印流水（详情页「打印流水」区块）；`limit` 服务端默认 20、上限 100 */
  listPrintLogs: (id: string, limit = 20) =>
    request.get<ApiResponse<PrintLogView[]>>(`/api/admin/orders/${id}/print-logs`, {
      params: { limit },
    }),
  
  // 创建订单
  createOrder: (data: OrderFormData) => 
    request.post<ApiResponse<Order>>('/api/admin/orders', data),
  stockPreview: orderStockPreviewApi.preview,
  
  // 更新订单状态（可选携带物流信息）
  // 后端只接收 { status }，且 status 为后端枚举。这里自动将前端枚举映射为后端枚举。
  updateOrderStatus: (id: string, data: OrderStatusUpdateParams) => {
    const backendStatus = FrontendToBackendStatus[data.status] ?? (data.status as unknown as string)
    return request.put<ApiResponse<void>>(`/api/admin/orders/${id}/status`, {
      status: backendStatus,
    })
  },
  
  // 更新物流信息（发货）
  // 后端接收 { logisticsCompany, trackingNo, shipperName? }；shipperName 留空则后端按当前
  // 登录用户兜底（发货单「经手人」，issue #3768）。
  updateLogistics: (id: string, data: LogisticsFormData) =>
    request.put<ApiResponse<void>>(`/api/admin/orders/${id}/logistics`, buildLogisticsPayload(data)),

  // 关闭订单 → 后端实际为取消订单接口（无 body）
  closeOrder: (id: string, data?: CloseOrderParams) => request.put<ApiResponse<void>>(`/api/admin/orders/${id}/cancel`, buildCloseOrderPayload(data)),
  voidOrder: (id: string, data: { reason: string }) => request.post<ApiResponse<void>>(`/api/admin/orders/${id}/void`, data), // 管理员订单作废（issue #10182）

  // 确认付款（可选收款方式，issue #10357）
  confirmPayment: (id: string, data?: { paymentMethod?: string; paymentMethodRemark?: string }) =>
    request.put<ApiResponse<void>>(`/api/admin/orders/${id}/payment`, data),
  getPaymentMethodOptions: () => request.get<ApiResponse<Array<{ method: string; remark?: string | null }>>>('/api/admin/orders/payment-method-options'),
  // 退款
  // 后端 PUT /api/admin/orders/{id}/refund，body: { refund_reason, refund_amount }（refund_amount 缺省=全额）
  refundOrder: (id: string, data?: RefundOrderParams) =>
    request.put<ApiResponse<void>>(`/api/admin/orders/${id}/refund`, buildRefundPayload(data)),

  /**
   * **修改待付款订单内容**（issue #5842）：收货信息 + 商品明细（商品/数量/单价/宽高）+ 加工项。
   *
   * `PUT /api/admin/orders/{id}/content`；**金额由服务端重算**（请求体里没有小计/总额字段，
   * 见 `OrderContentEditParams`）。只有「待付款」的订单可改，其余状态后端返回 422 + 中文文案。
   */
  updateOrderContent: (id: string, data: OrderContentEditParams) =>
    request.put<ApiResponse<Order>>(`/api/admin/orders/${id}/content`, data),

  addRemark: (id: string, content: string) =>
    request.post<ApiResponse<void>>(`/api/admin/orders/${id}/remark`, { content }),

  /**
   * 改**加急 / 到货日**（issue #5177）—— `PUT /api/admin/orders/{id}/urgency`。
   *
   * 🔴 **订单页上直接改，不是售后页**；与售后工单的 `priority` **零联动**
   * （这里不 import、不读写任何售后字段）。
   *
   * 三态口径（冻结契约）：
   * - `isUrgent` 缺省 / `null` ⇒ 本字段**不改**；
   * - `requiredDeliveryDate` 缺省 / `null` ⇒ 本字段**不改**；`''` ⇒ **清空**到货日；`'YYYY-MM-DD'` ⇒ 设置。
   *
   * ⇒ **缺省即不出现**：只把**显式给了**的键放进请求体（`null` 有语义 = 不改，故保留；
   *   `undefined` 连键都不落）。非法日期格式 / 订单不存在 ⇒ 422。
   */
  updateUrgency: (id: string, data: OrderUrgencyParams) =>
    request.put<ApiResponse<void>>(`/api/admin/orders/${id}/urgency`, {
      ...(data.isUrgent !== undefined ? { isUrgent: data.isUrgent } : {}),
      ...(data.isOutsourced !== undefined ? { isOutsourced: data.isOutsourced } : {}),
      ...(data.requiredDeliveryDate !== undefined
        ? { requiredDeliveryDate: data.requiredDeliveryDate }
        : {}),
    }),

  // 删除订单
  deleteOrder: (id: string) =>
    request.delete<ApiResponse<void>>(`/api/admin/orders/${id}`),
}

/** 图片识别回传的**单个字段候选**（issue #5321 包 1）。 */
export interface RecognizedField {
  /** 字段键（product: name/color/material/craft/door_width/price；order: customer_name/…） */
  key: string
  /** 中文字段名（直接渲染，前端不另造一份文案） */
  label: string
  /** 识别到的值；`null` = 内核**有意留空**（不确定的宁可不填）⇒ 不得写进表单 */
  value: string | null
  /** 来源标记；有值时恒为 `[图片识别]` */
  source: string | null
  /** `value` 为空时的原因（如「图片未标注门幅」） */
  reason: string | null
  /**
   * 图上抄到、但内核**没采纳**的原文（issue #6529；只有订单侧 `items` 会带）。
   *
   * 🔴 **它不是值**：只在 `value` 为空时出现，且**不得写进表单 / 备注** —— 消费方只有两个：
   * 「按名称**查目录** ⇒ 给候选 ⇒ 商家点选」与「展示给商家看」。
   * 键名清单的唯一真值 = `backend/ai-agent-service/app/vision/targets.py::REFERENCE_KEYS`。
   */
  reference?: string | null
}

/** 图片识别响应体（`targetType` 回显 + 降级位 + 逐字段候选）。 */
export interface ImageRecognizeResult {
  targetType: 'product' | 'order'
  /** `true` = 视觉链路失败 / 没有可用字段 ⇒ 前端弹错并**不预填任何值** */
  degraded: boolean
  fields: RecognizedField[]
}

/**
 * 图片识别 API（issue #5321 包 1「页面快通道」）—— 建品页 / 建单页的「拍照 / 上传识别」。
 *
 * `images` = **已上传**的图片 URL（1..3 张，先走 `uploadApi.uploadImage`）。
 * 🔴 **不落库**：本端点只回字段候选，识别结果**只填表**，提交永远是人的动作
 * （前端不因它调用任何 create/update）。
 */
export const imageRecognizeApi = {
  recognize: (targetType: 'product' | 'order', images: string[]) =>
    request.post<ApiResponse<ImageRecognizeResult>>('/api/admin/image-recognition', {
      targetType,
      images,
    }),

  /**
   * 「识别 + **一次性**推理」（issue #6367 包 P3，冻结契约）—— 建品页表单内那个入口。
   *
   * 与 `recognize` 的差别只有两点（其余同族：同样先 `uploadApi.uploadImage`、同样**只回字段候选**）：
   * - 端点 `/api/admin/image-recognition/interpret`（admin-api 代理，服务端复用生意管家主模型）；
   * - 请求体多一个**可选** `hint`（商家的一句话要求，≤200 字，`maxLength` 由输入框限住）：
   *   **空串 / 缺省 ⇒ 该键不出现**（「没补充」不等于「补充了空字符串」）。
   *
   * 响应 = `PageFillPlan`：每格带 `source`（从图上抄的 / 生意管家推的）与 `note`（依据），
   * 前端**只比对字符串做展示**。
   * 🔴 **不落库**：同 `recognize` —— 结果只填表，提交永远是人的动作。
   */
  interpret: (targetType: 'product' | 'order', images: string[], hint?: string) =>
    request.post<ApiResponse<PageFillPlan>>('/api/admin/image-recognition/interpret', {
      targetType,
      images,
      ...(hint ? { hint } : {}),
    }),
}

// 商品图生成 API 已拆到 `api-product-image.ts`（issue #7731；api.ts 是 loc ratchet 的冻结文件）。
export { aiProductImageApi, imageGenTimeoutMs } from './api-product-image'
export type {
  AiProductImageEstimate,
  AiProductImageKind,
  AiProductImageResult,
} from './api-product-image'

/**
 * 批量派单 API（issue #5177；消费 #5169 已交付的三个端点）。
 *
 * 端点与后端一一对应：
 *   GET  /api/admin/production/pool            批量派单读面（含加急插队区 + 物料分组）
 *   POST /api/admin/production/pool/preview    成批预览（服务端算米数，前端只渲染）
 *   POST /api/admin/production/pool/dispatch   派单（成批 `pooled:true`；加急插队 = 单订单 + `pooled:false`）
 *
 * 🔴 **排序是服务端唯一口径**：`urgentLines` / `groups[].lines` 一律按响应数组顺序渲染，
 *    前端**不得重排**（「加急优先」是结构性的 —— 整段 `urgentLines` 渲染在 `groups` 之前）。
 * ⚠️ 加急单混进 `pooled:true` 的批 ⇒ **422 VALIDATION_ERROR（整批拒绝，不静默少派）**。
 */
export const poolBoardApi = {
  getBoard: (params?: { maxWaitHours?: number }) =>
    request.get<ApiResponse<PoolBoard>>('/api/admin/production/pool', { params }),

  preview: (body: PoolDispatchRequest) =>
    request.post<ApiResponse<PoolPreview>>('/api/admin/production/pool/preview', body),

  dispatch: (body: PoolDispatchRequest) =>
    request.post<ApiResponse<PoolDispatchResult[]>>('/api/admin/production/pool/dispatch', body),

  /**
   * 承接方下拉（issue #7723）：只回**在用加工厂**（`suppliers.type = processor`）的 id + 名称。
   *
   * 为什么不复用 `supplierApi.list`：那把码是 `inbound:view`，生产岗通常没有 ⇒ 下拉会空。
   * 本端点挂派单页同码 `processing:view`，且不暴露联系人/账期/欠款。
   */
  processors: () =>
    request.get<ApiResponse<ProcessorOption[]>>('/api/admin/production/pool/processors'),
}

// 省料度量读面（issue #5159）：L2 批次结构性看板 + L3 采购/财务口径趋势。
// 端点与后端 StockBatchController 一一对应（权限复用 product:list，不新造权限点）：
//   GET /api/admin/batch-stock/saving-board   分档聚合（时间 × 来源组 × 物料）+ 来源组合计
//   GET /api/admin/batch-stock/saving-trend   逐周/月的采购米数 / 消耗米数 / 单位产出消耗
export const savingBoardApi = {
  board: (params?: { productId?: string; granularity?: string }) =>
    request.get<ApiResponse<SavingBoard>>('/api/admin/batch-stock/saving-board', { params }),

  trend: (params?: { granularity?: string }) =>
    request.get<ApiResponse<SavingTrend>>('/api/admin/batch-stock/saving-trend', { params }),
}

/**
 * 库存明细 / 库存流水**只读**查询（issue #6404；后端 `StockLedgerController`，issue #4055）。
 *
 * `GET /api/admin/stock-ledger?skuId=&productId=&refNo=&page=&size=`，
 * 权限码 `product:list`（与端点**方法级** `@RequirePermission` 逐字同码 —— 库存属于商品管理的读权限，
 * 不新造权限点）。大菜单「仓储与物料 ▸ 库存明细」的第一屏数据源。
 *
 * 🔴 **端点没有关键词参数**：`skuId` / `productId` / `refNo` 全是**精确**过滤 ——
 * 传关键词会被服务端**静默丢弃** = 拿全量冒充过滤结果。
 * ⇒ 商品侧必须先走 `productApi.getProducts` 搜索拿到 `productId`（见页面注释）。
 *
 * 🔴 只读：库存流水的**写入方**在库存变更的既有实现点（下单扣减 / 售后回补 / 手工调整 / 入库过账），
 * 不经过本组。
 */
export const stockLedgerApi = {
  ledger: (params?: { skuId?: number; productId?: string; refNo?: string; page?: number; size?: number }) =>
    request.get<ApiResponse<PageResponse<StockLedgerEntry>>>('/api/admin/stock-ledger', { params }),
}

// 加工单 API（issue #3340）
// 入库单 API（V111，issue #5034）
// 端点与后端 InboundOrderController 一一对应：
//   GET    /api/admin/inbound-orders            列表（keyword/status）
//   POST   /api/admin/inbound-orders            建单（草稿，不动库存）
//   GET    /api/admin/inbound-orders/{id}       详情（id 可为 UUID/单号/前缀）
//   PATCH  /api/admin/inbound-orders/{id}       动作：post 过账 / cancel 作废
//   GET    /api/admin/inbound-orders/batches    批次查询（skuId/dyeLot/inboundNo/legacyBatchNo）；next-batch-nos 预生成默认批次号（#10468）
//   GET    /api/admin/inbound-orders/opening-template  期初建账模板（.xlsx）
//   POST   /api/admin/inbound-orders/opening-import    期初建账 Excel 批量导入（V118 / issue #5153）
export const inboundOrderApi = {
  list: (params?: InboundOrderListParams) =>
    request.get<ApiResponse<InboundOrderLine[]>>('/api/admin/inbound-orders', { params }),

  detail: (id: string) =>
    request.get<ApiResponse<InboundOrder>>(`/api/admin/inbound-orders/${id}`),

  create: (data: InboundOrderCreateParams) =>
    request.post<ApiResponse<InboundOrder>>('/api/admin/inbound-orders', data),
  nextBatchNos: (count = 1) => request.get<ApiResponse<string[]>>('/api/admin/inbound-orders/next-batch-nos', { params: { count } }), // #10468 默认批次号预生成
  // 过账：服务端自动生成批次号 + 加库存 + 落台账 + 按移动加权平均算成本（幂等闸：仅草稿可过账）
  post: (id: string) =>
    request.patch<ApiResponse<InboundOrder>>(`/api/admin/inbound-orders/${id}`, { action: 'post' }),

  // 作废：仅草稿可作废（已过账的库存已进台账，冲销须另开单据）
  cancel: (id: string, reason?: string) =>
    request.patch<ApiResponse<InboundOrder>>(`/api/admin/inbound-orders/${id}`, { action: 'cancel', reason }),

  batches: (params?: { skuId?: number; dyeLot?: string; inboundNo?: string; legacyBatchNo?: string }) =>
    request.get<ApiResponse<InboundBatch[]>>('/api/admin/inbound-orders/batches', { params }),

  // 期初建账模板（.xlsx）：第 1 表只有表头 + 第 2 表填写说明（**不放示例行** —— 原样上传会建出假账）
  openingTemplate: () =>
    request.get<Blob>('/api/admin/inbound-orders/opening-template', { responseType: 'blob' }),

  // 期初建账 Excel 批量导入（V118 / issue #5153）：**importRunId 必填**（幂等键，重跑不重复建账）
  openingImport: (file: File, importRunId: string) => {
    const form = new FormData()
    form.append('file', file)
    form.append('importRunId', importRunId)
    return request.post<ApiResponse<OpeningImportReport>>(
      '/api/admin/inbound-orders/opening-import',
      form,
    )
  },
}

/**
 * 发货单**列表**读面（issue #5939）—— 大菜单「仓储与物料 ▸ 发货单」的第一屏数据源。
 *
 * `GET /api/admin/shipments?keyword=`；权限码 `order:list`（与销售订单/按单发货读面**同一把尺子**）。
 * 关键词匹配 发货单号 / 订单号 / 客户名；不传 = 本租户最近的 200 张（服务端 `LIST_LIMIT`）。
 *
 * 🔴 「实发」的消费口径：`shippedTotals` 由服务端 `OrderShipmentService.totals()` 给出
 * （与按单读面 `orderApi.getOrderShipments` **同一份实现**）⇒ 本页**不得**自己按明细重算。
 */
export const shipmentApi = {
  list: (params?: { keyword?: string }) =>
    request.get<ApiResponse<ShipmentListRow[]>>('/api/admin/shipments', { params }),
}

/**
 * 批次账只读查询（V116 / issue #5145 阶段 1；后端 `StockBatchController`，权限复用 `product:list`）。
 *
 * 四个读面 + 一个派工候选面，**全是只读**：批次账的写方在库存变更的既有实现点
 * （加工单生成/作废驱动），不经过这些端点。
 */
export const batchStockApi = {
  // 批次余量（派生 = 入库量 − 已派工消耗）；onlyAvailable=true ⇒ 只回余量 > 0 的批次
  batches: (params: { productId?: string; skuId?: number; onlyAvailable?: boolean }) =>
    request.get<ApiResponse<BatchRemaining[]>>('/api/admin/batch-stock/batches', { params }),

  // 批次余量**分页**（issue #7604）：库存明细页「批次余量」视图的默认列表。
  // 与 `batches` 的区别是**场景**不是口径：这里可以不带 productId（服务端分页，不再"一次拉全量"），
  // 排序 = 收货日期倒序；keyword 命中批号 / 缸号 / 入库单号 / 货号（服务端 LIKE）。
  batchesPage: (params: { productId?: string; skuId?: number; keyword?: string; page?: number; size?: number }) =>
    request.get<ApiResponse<PageResponse<BatchRemaining>>>('/api/admin/batch-stock/batches/page', { params }),

  // 剩余量分布（恒四档：≤0.2 / 0.2~0.5 / 0.5~1 / >1 米；空档回 0）
  distribution: (params: { productId?: string }) =>
    request.get<ApiResponse<BatchDistribution>>('/api/admin/batch-stock/distribution', { params }),

  // 对账：Σ批次余量 vs product_skus.stock（差额可读出、可解释；reconciled=false ⇒ 须排查）
  reconcile: (params: { productId?: string; skuId?: number }) =>
    request.get<ApiResponse<BatchReconcile>>('/api/admin/batch-stock/reconcile', { params }),

  // 派工候选 + 建议值（meters = 本行米数，用于算 enough 与建议值）
  // 🔴 issue #5904：`skuId` 是**雪花号字符串**（≈2.1e18 > 2^53）—— 传数字会把末位吞掉 ⇒ 查不到该 SKU
  candidates: (params: { productId?: string; skuId?: string; meters?: number }) =>
    request.get<ApiResponse<BatchCandidates>>('/api/admin/batch-stock/candidates', { params }),

  // 按批次库存盘点（V143 / issue #5865，最小录入式）：实盘为准，差异落批次分录 + SKU 库存同事务对齐。
  // runId = 幂等键（同一次提交的重复请求必须复用同一个值 ⇒ 网络重试不双记）。
  // 零差异（实盘 == 余量）时后端**零写入**，回执逐行说明 status（applied/unchanged/replayed）。
  stocktake: (payload: BatchStocktakeRequest) =>
    request.post<ApiResponse<BatchStocktakeResult>>('/api/admin/batch-stock/stocktake', payload),
}

/**
 * 余料成本回收（V122 / issue #5146；后端 `RemnantController`，权限 `processing:manage`）。
 *
 * 🔴 权限码与算料配置 / 工序库同口径（同属「生产口径配置」，不新开权限码）；
 * 🔴 余料**不是资产**：本组端点既不读也不写库存金额。
 */
export const remnantApi = {
  // 余料台账（列表 + 回收率/报废率汇总一次回）
  ledger: (params?: { status?: string; batchNo?: string; orderNo?: string; page?: number; size?: number }) =>
    request.get<ApiResponse<RemnantLedgerView>>('/api/admin/production/remnants', { params }),

  // 小件用料尺寸表（**可配参数**）—— `configured=false` ⇒ `notice` 说明「未启用」
  smallItemSpecs: () =>
    request.get<ApiResponse<RemnantSpecsView>>('/api/admin/production/remnants/small-item-specs'),

  // 全量替换（`[]` = 清空 = 回到未配置）；`itemKey` 必须是工序库里真有的工序名
  putSmallItemSpecs: (items: { itemKey: string; lengthM: number; widthM: number; note?: string }[]) =>
    request.put<ApiResponse<RemnantSpecsView>>('/api/admin/production/remnants/small-item-specs', {
      items,
    }),

  // 小件优先匹配（只读：不占余料、不记账）
  match: (params: { orderItemId: string; batchNo?: string }) =>
    request.get<ApiResponse<RemnantMatchView>>('/api/admin/production/remnants/match', { params }),

  // 回收记账（冲减用它的那张单的面料成本；**不新增批次消耗**）
  recover: (id: number, body: { orderItemId?: string; orderNo?: string; itemKey: string }) =>
    request.post<ApiResponse<RemnantLine>>(`/api/admin/production/remnants/${id}/recover`, body),

  // 报废留痕（原因必填 —— 留痕要答得出「为什么」）
  scrap: (id: number, reason: string) =>
    request.post<ApiResponse<RemnantLine>>(`/api/admin/production/remnants/${id}/scrap`, { reason }),
}

export const processingOrderApi = {
  // 批量生成加工单（仅已确认且含加工项订单；联动订单进入 producing）
  //
  // V116 / issue #5145 阶段 1：可带 `batches` 逐面料行指定批次（与生成同事务扣批次库存）。
  // **缺省 = 不指派**（请求体只有 `orderIds`，与今天逐字相同）—— 故空数组也要落成「不带该键」，
  // 不能落成 `batches: []`（虽然后端同义，但「不指派 ⇒ 与今天逐字相同」要能在请求体上核验）。
  generate: (orderIds: string[], batches?: ProcessingOrderGenerateBatch[]) =>
    request.post<ApiResponse<ProcessingOrderGenerateResult[]>>(
      '/api/admin/processing-orders/generate',
      batches && batches.length > 0 ? { orderIds, batches } : { orderIds },
    ),

  // 加工单列表（keyword=加工单号/订单号，status 可选，outsourced=true 只看外发 —— issue #7723）
  list: (params?: { keyword?: string; status?: string; outsourced?: boolean }) =>
    request.get<ApiResponse<ProcessingOrder[]>>('/api/admin/processing-orders', { params }),

  // 加工单详情（id 可为加工单号/订单号/UUID）
  detail: (id: string) =>
    request.get<ApiResponse<ProcessingOrder>>(`/api/admin/processing-orders/${id}`),

  // 状态更新：issue(发加工)/start/complete/cancel
  update: (id: string, data: ProcessingOrderUpdateParams) =>
    request.patch<ApiResponse<ProcessingOrder>>(`/api/admin/processing-orders/${id}`, data),
}

// 生产报工 API（issue #4000，M4-H；后端 ProductionController，权限 order:list）
// + 工序库/工艺路线只读消费者、计件工资报表、补生成工序、打印计数（issue #4202~#4205）
// ── 质检记录（**成品帘级**；issue #7140 = #5652 的商家面）──
//
// 三个端点**同码** `production:inspect`（写与读同一把尺子；用户 2026-10-17 裁定「保持现状」⇒
// 零权限放宽）：该码只授给独立质检员 + 管理员。前端不自己判三态合法性 ——
// 取值域与「判定 ≠ 合格 ⇒ 原因必填」都由服务端裁定（缺原因 ⇒ 422 具名报错）。
export const qualityInspectionApi = {
  /** 待检清单（一条 = 一件成品帘）；`status` 传 `all` = 不过滤（**不传**给服务端，省一次判断） */
  targets: (params: { keyword?: string; status?: string; page?: number; size?: number } = {}) => {
    const q = new URLSearchParams()
    if (params.keyword) q.set('keyword', params.keyword)
    if (params.status && params.status !== 'all') q.set('status', params.status)
    if (params.page) q.set('page', String(params.page))
    if (params.size) q.set('size', String(params.size))
    const suffix = q.toString() ? '?' + q.toString() : ''
    return request.get<ApiResponse<QualityTargetsResponse>>('/api/admin/quality-inspections/targets' + suffix)
  },

  /** 质检指标（P0+P1，issue #7192）：合格率 / 趋势 / 分组 Top-N / 待检积压；`from`/`to` 左闭右开 */
  stats: (params: { from?: string; to?: string; bucket?: 'day' | 'week' | 'month' } = {}) => {
    const q = new URLSearchParams()
    if (params.from) q.set('from', params.from)
    if (params.to) q.set('to', params.to)
    if (params.bucket) q.set('bucket', params.bucket)
    const suffix = q.toString() ? '?' + q.toString() : ''
    return request.get<ApiResponse<QualityStats>>('/api/admin/quality-inspections/stats' + suffix)
  },

  /** 记录流水（按加工单 / 成品帘过滤；时间倒序 —— 同件可多条 = 返工后重检） */
  list: (params: { processingOrderId?: string; orderItemId?: string } = {}) => {
    const q = new URLSearchParams()
    if (params.processingOrderId) q.set('processing_order_id', params.processingOrderId)
    if (params.orderItemId) q.set('order_item_id', params.orderItemId)
    const suffix = q.toString() ? '?' + q.toString() : ''
    return request.get<ApiResponse<QualityInspectionRecord[]>>('/api/admin/quality-inspections' + suffix)
  },

  /**
   * 录入一条判定；判定 ≠ 合格 ⇒ `reason_code` 必填（取字典项；缺 / 字典外 ⇒ 服务端 422，不静默存），
   * `reason` 是**自由补充**（可空，issue #7197 ①）。
   */
  create: (data: {
    order_item_id: string
    result: QualityInspectionResult
    reason_code?: string
    reason?: string
  }) =>
    request.post<ApiResponse<QualityInspectionRecord>>('/api/admin/quality-inspections', data),
}

export const productionApi = {
  // 加工单工序树 + 进度（含加工单二维码 token）
  getOrderOperations: (orderId: string) =>
    request.get<ApiResponse<ProductionOperations>>(`/api/admin/production/orders/${orderId}/operations`),

  // 撤销报工（V279，issue #10813）：显式流水 id + 原因；裁剪工序必须显式给 reverse_stock。
  revokeWorkLogs: (
    orderId: string,
    operationId: string,
    data: { work_log_ids: string[]; reason: string; reverse_stock?: boolean },
  ) =>
    request.post<ApiResponse<{
      revoked_count: number
      already_voided: number
      operation_id: string
      done_qty: number
      status: string
      voided_settlements?: string[]
      stock_action?: string | null
    }>>(`/api/admin/production/orders/${orderId}/operations/${operationId}/work-logs/revoke`, data),

  // 加工单计件汇总（内部计件：合计 + 分人 + 分工序）
  getPiecework: (orderId: string) =>
    request.get<ApiResponse<PieceworkSummary>>(`/api/admin/production/orders/${orderId}/piecework`),

  // 「卡在哪」卡点报表（切片 ③，issue #4776；只读；设计 §6）：
  // **A 模式只查「没开工」那一种**（裁定②-3）；等待时长取**上道 done_at**（不用 updated_at）。
  // 传 processingOrderId ⇒ 只看该加工单；缺省 = 本租户全部活跃加工单。
  getStuckPoints: (processingOrderId?: string) =>
    request.get<ApiResponse<StuckPointsReport>>(
      processingOrderId
        ? `/api/admin/production/stuck-points?processing_order_id=${encodeURIComponent(processingOrderId)}`
        : '/api/admin/production/stuck-points',
    ),

  // 工艺库 + 工艺路线（只读；工序库页数据源）
  getOperationsCatalog: (includeDisabled = false) =>
    request.get<ApiResponse<OperationsCatalog>>(`/api/admin/production/operations-catalog${includeDisabled ? '?include_disabled=true' : ''}`),

  getRoutings: () =>
    request.get<ApiResponse<RoutingsResponse>>('/api/admin/production/routings'),

  // 行业模板的**商家面入口已整体退场**（issue #5874；2026-10-01 用户裁定）：本客户端不再有
  // `getSeedTemplates` / `applySeedTemplate`，后端两个端点同批删除。
  // **开租时的自动套用保留**（`RegistrationService` → `ProductionSeedTemplateService.applyTemplate`）。

  // 工序库写：改单价 / 必完开关等（权限 processing:manage）
  // issue #4614 范围补口：body 可带 `positions` ⇒ **存量孤儿接入**（只补缺失的矩阵行，
  // 不删已有行、不覆盖已定价的格），响应附 `created_positions` / `skipped_positions` 如实报数。
  updateOperation: (id: string | number, data: ProductionOperationUpdateParams) =>
    request.put<ApiResponse<CatalogOperation & OperationPositionsAttachResult>>(
      `/api/admin/production/operations/${id}`,
      data,
    ),

  // 工序**软删**（issue #4588；契约 #4587 ③）：`deleted=1`（不物理删 —— 历史报工仍引用它）。
  // 三条护栏**一次报全**（422 + `error.details[].message`：被活跃主线 / 活跃规则 / 矩阵格引用）；
  // 已软删 ⇒ 200 幂等 no-op。权限 processing:manage。
  // ⚠️ `opts.detachPositions`（issue #4665）= 一键「设为不做并删除」，走**独立端点**
  // `DELETE /operations/{id}/detach-and-delete`：后端**同一事务**里先把受影响的矩阵格设为不做
  // （价清空）再软删工序 + **级联软删矩阵行**（删干净）⇒ 商家不用手工两步、也没有「第一步成功
  // 第二步失败」的中间态。护栏①主线 / ②规则**照样拦**（主线涉及车间顺序，必须人工确认）。
  deleteOperation: (id: string | number, opts?: { detachPositions?: boolean }) =>
    request.delete<ApiResponse<{ id: string; deleted: boolean; detached_positions?: number; deleted_positions?: number }>>(
      opts?.detachPositions
        ? `/api/admin/production/operations/${id}/detach-and-delete`
        : `/api/admin/production/operations/${id}`,
    ),

  // ── 新路线模型只读面（issue #4500 = 母单 #4423 的 P2c；消费方 = P3 #4433）──
  // 两个端点**只读**（写面留 v1b）；顺序由服务端定（Java 侧显式比较器，环境无关）⇒ 前端不得重排。
  // ① 工序单价表（issue #4886 起**一道工序一行、一个单价**；issue #4937/#4951 去部位化彻底版起
  // `applicable` 退场 —— 读面该键恒 true、写面收到即 422 ⇒ 前端不持有该字段）。
  // issue #4588（契约 #4587 ①）：每行多出 `id`（写面寻址）+ 6 个变体元数据键（逻辑名↔变体名映射）。
  getOperationPositions: () =>
    request.get<ApiResponse<OperationPosition[]>>('/api/admin/production/operation-positions'),
  // ①-0 **两层分区**读面（issue #4677 = 设计 §4.1/§4.2；后端 #4676 已合并 `6908122bb`）：
  // 按**既有** `scope` 分区 —— `scope='set'` ⇒ `delivery`（打包发货：打包 / 外帘打卷 / 外帘装袋 /
  // 外帘发货，**一列价**）；其余（`'position'` 或 `null`）⇒ `operations`（工序层，一道工序一行）。
  // ⚠️ 「一列价」是**服务端聚合的显式规则**（不静默取第一个、不回落工序库行价）⇒ 前端**不重算**：
  // 在 TS 侧再写一份聚合 = 第二份会漂的口径。
  getOperationLayers: () =>
    request.get<ApiResponse<OperationLayers>>('/api/admin/production/operation-layers'),
  // ①-b 工序单价**写面**（issue #4588；契约 #4587 ②；权限 processing:manage）：
  // **部分更新** ⇒ body 只带变了的键（#4937/O1 起**只收** `{unit_price}` —— `applicable` 已退场，
  // 收到它一律 **422**「部位适用性已退场，不再受理该字段」，**拒绝**而非静默忽略）；
  // `unit_price=null` = 改回**未定价**（≠ 0 元）；校验失败 ⇒ 422 + `error.details[].message`（一次报全）。
  // 响应与 ① 的单行同构。
  updateOperationPosition: (id: string, data: OperationPositionUpdateParams) =>
    request.put<ApiResponse<OperationPosition>>(`/api/admin/production/operation-positions/${id}`, data),
  // ② 统一规则区：26 条（工艺 10 + 选项 16）—— 只含路线编排档（insert/remove），不含计件系数档
  getRouteRules: () =>
    request.get<ApiResponse<RouteRule[]>>('/api/admin/production/route-rules'),
  // ②-a 规则创建弹窗的**触发值取值域**（issue #4616；权限 processing:manage）：
  // `{crafts:[…], processing_items:[…], positions:[…]}` —— 活跃工艺词表 + 活跃加工项目录
  // ＋ **部位闭词表**（#4962 新增键：`trigger_kind='position'` 的取值域，基线三部位 ∪ `布料`）。
  // 触发值必须从对应词表取（手输一个词表里没有的名字 = 建一条永远不命中的规则）。
  // 特殊选项名不在此列（可新建，没有第二份词表）。
  getRouteRuleOptions: () =>
    request.get<ApiResponse<RouteRuleTriggerOptions>>('/api/admin/production/route-rule-options'),
  // ②-b 条件工序规则**软删**（issue #4588；契约 #4587 ④；权限 processing:manage）：
  // 无硬护栏（规则只影响「插/删一道工序」，删错了重加即可）；不存在/跨租户/已软删 ⇒ 404。
  deleteRouteRule: (id: string | number) =>
    request.delete<ApiResponse<{ id: number; deleted: boolean }>>(`/api/admin/production/route-rules/${id}`),
  // ③ 特殊选项**对客单价**写面（issue #4567；权限 processing:manage）：
  // 只写 `production_route_rules.customer_unit_price`（元/套）—— 与工序库的**计件**单价两套账不互读。
  // `null` = 显式改回**未定价**（≠ 0 元）；非 option 行 / 负数 / 三位小数 ⇒ 422 逐条理由。
  updateRuleCustomerUnitPrice: (id: number | string, data: RouteRuleCustomerPriceParams) =>
    request.put<ApiResponse<RouteRule>>(`/api/admin/production/route-rules/${id}/customer-unit-price`, data),
  // ④ 新增**特殊选项**（issue #4570；权限 processing:manage）：
  // body = `{trigger_value, operation, after_operation?, priority?, customer_unit_price?}` ——
  // `operation` 是**逻辑工序名**（与 `production_route_rules.operation` 逐字一致），
  // 与 `createOperation` 的**计件**单价是两本账（不互换算、不混字段）。
  // 失败 ⇒ `error.details[].message` 逐条理由（页面就地展示，**不吞成一句**）。
  createOptionRule: (data: RouteRuleCreateParams) =>
    request.post<ApiResponse<unknown>>('/api/admin/production/route-rules', data),

  // ── 工艺路线商家可配（契约所有者 = 后端 #4459；权限 processing:manage）──
  // 部分更新（只写出现的字段）：`{name?, is_default?, mainline?, positions?, status?}`
  // ⚠️ 改名只给 `name`（不给 mainline 就不动序列）；`is_default:false` 服务端 422 ⇒ 前端不得发。
  // （服务端护栏：空主线 / 工序不存在 / 重复 / 缺必完工序 / 重名 409 / 删默认 / 删最后一条
  //   —— 失败响应体带逐条理由，页面照单展示）
  updateRouting: (id: number, data: RoutingUpdateParams) =>
    request.put<ApiResponse<Routing>>(`/api/admin/production/routings/${id}`, data),

  // 新建路线（具名；初版主线可空，随后在编辑区排；positions 缺省 = 三种帘种全适用）
  createRouting: (data: RoutingCreateParams) =>
    request.post<ApiResponse<Routing>>('/api/admin/production/routings', data),

  // 删路线（**软删**；服务端护栏：删默认 ⇒ 422 / 删最后一条 ⇒ 422）
  deleteRouting: (id: number) =>
    request.delete<ApiResponse<Routing>>(`/api/admin/production/routings/${id}`),

  // 新增工序（建新路线时必须有工序可选）
  // issue #4614：body 可带 `positions`（适用部位）⇒ 同一事务建出矩阵行，新工序**建完即可见**；
  // ⚠️ issue #4886：「工艺配置」页（本批次）**已不再传 `positions`**（配置面不再有部位概念）——
  // 新工序如何进价目表由配套后端负责（字段保留给其它调用方）。
  // 响应附 `created_positions` / `skipped_positions`（如实报数，前端 toast 照报，不自行推算）。
  createOperation: (data: RouteOperationCreateParams) =>
    request.post<ApiResponse<RouteOperationCreateResult>>('/api/admin/production/operations', data),

  // 信号映射**只读**（库数据：派生读库而非读硬编码常量表）——写面已随 #4452 退役，
  // 存量单仍需读面兜底 ⇒ 只留 `getRouteSignals`（#4534 已删三个死写方法）。
  getRouteSignals: () =>
    request.get<ApiResponse<RouteSignalsResponse>>('/api/admin/production/route-signals'),

  // ── 算料公式**租户级配置**（issue #4528 = 包 E；契约所有者 = 后端 #4528，权限 processing:manage）──
  // 缺配置行 ⇒ 后端返回**引擎默认值** + `source='default'`（前端不抄第二份默认值）。
  // PUT = **全量替换**：缺键 / 未知键 / 非法值 ⇒ 422 + `error.details[].message` 逐条理由
  //（**不得静默回退默认值** —— 静默 = 商家以为改了、系统按默认算 ⇒ 算错钱且无人知道）。
  /**
   * 读算料配置。
   *
   * @param withDefaults 是否**额外**附**引擎默认值**（`defaults` + `defaults_source`，
   *   §22 P3 逐键「我改过没有」，issue #5131 增量 2）。
   *   🔴 **默认 false** —— 既有调用方（算料配置页）响应**逐字节不变**，也**不新增**
   *   「读配置要依赖引擎可达性」这条依赖；只有「参数总览」要它。
   */
  getCraftCalcConfig: (withDefaults = false) =>
    request.get<ApiResponse<CraftCalcConfigResponse>>(
      '/api/admin/production/craft-calc-config' + (withDefaults ? '?with_defaults=true' : '')
    ),
  updateCraftCalcConfig: (data: CraftCalcConfig) =>
    request.put<ApiResponse<CraftCalcConfigResponse>>('/api/admin/production/craft-calc-config', data),

  // 缺口：①有活跃工序但未进任何活跃路线 ②库中无路线的信号组合
  getRoutingGaps: () =>
    request.get<ApiResponse<RoutingGaps>>('/api/admin/production/routing-gaps'),

  // ── 加工费组合定价（issue #4386 前端半边；契约所有者 = 后端 4386，权限 processing:manage）──
  // 口径（用户裁定 2026-09-19）：「不是每个加工项收取一个费用，而且通常是组合」
  // 「选配完的一个商品只会收取一种加工费」⇒ 一行 = 一组选配特征 → 一个单价（元/米）。
  // ⚠️ `composition_key` 的归一化（与书写顺序无关）**在服务端**：前端只提交勾选的加工项名集合，
  //    自己拼 key 会变成第二份口径（两边漂移 ⇒ 页面显示的组合与库里不是同一个）。
  getFeeCombinations: () =>
    request.get<ApiResponse<FeeCombinationsResponse>>('/api/admin/production/processing-fee-combinations'),
  createFeeCombination: (data: FeeCombinationCreateParams) =>
    request.post<ApiResponse<FeeCombination>>('/api/admin/production/processing-fee-combinations', data),
  updateFeeCombination: (id: string, data: FeeCombinationUpdateParams) =>
    request.put<ApiResponse<FeeCombination>>(
      `/api/admin/production/processing-fee-combinations/${id}`,
      data,
    ),
  // 停用（软删语义：status=disabled，行保留可回溯）
  disableFeeCombination: (id: string) =>
    request.delete<ApiResponse<FeeCombination>>(
      `/api/admin/production/processing-fee-combinations/${id}`,
    ),
  // 缺口：订单里出现过、但库里查不到价的选配组合
  getFeeGaps: () => request.get<ApiResponse<FeeGaps>>('/api/admin/production/processing-fee-gaps'),

  // 计件工资报表（按期间 YYYY-MM 聚合，可按工人筛选）
  getPieceworkSummary: (params: { period: string; worker_name?: string }) =>
    request.get<ApiResponse<PieceworkReport>>('/api/admin/production/piecework/summary', { params }),

  // 计件结算单（issue #5653）：**生成即冻结**（没有改写入口）；要改就作废重开（作废不删行）。
  // 期间唯一性只约束**生效**单：同期间同工人重复生成 ⇒ 409（具名错误，界面原文透出服务端理由）。
  getPieceworkSettlements: (params: { period: string; include_voided?: boolean }) =>
    request.get<ApiResponse<PieceworkSettlementList>>('/api/admin/production/piecework/settlements', {
      params,
    }),
  generatePieceworkSettlement: (data: { period: string; worker_name: string }) =>
    request.post<ApiResponse<PieceworkSettlement>>('/api/admin/production/piecework/settlements', data),
  voidPieceworkSettlement: (id: string, data: { reason: string }) =>
    request.post<ApiResponse<PieceworkSettlement>>(
      `/api/admin/production/piecework/settlements/${id}/void`,
      data,
    ),

  // 补生成工序（存量加工单：positions 可选，空 body ⇒ 服务端按订单派生）
  instantiate: (orderId: string) =>
    request.post<ApiResponse<{ qr_token?: string; operation_count?: number }>>(
      `/api/admin/production/orders/${orderId}/instantiate`,
      {},
    ),

  // 撤销加工单二维码 token（issue #4240；真值源 §1「token 化、可撤销」）——
  // 撤销后 qr_token 置空 ⇒ 已打印的旧码立即失效；再次 instantiate 时重新生成新码。
  // 注意：该端点是**方法级** processing:manage（仅 operator/admin），与同类只读端点的类级 order:list 不同。
  revokeQrToken: (orderId: string) =>
    request.post<ApiResponse<{ order_id?: string; qr_token?: string | null; revoked?: boolean }>>(
      `/api/admin/production/orders/${orderId}/qr-token/revoke`,
    ),

  // 重新生成已撤销的加工单二维码（issue #4287，撤销的**恢复半边**）——**只补码**：
  // 不碰工序实例、不清 done_qty、不走工序签名比较（**有意不复用** instantiate：它含单价的签名
  // 判据在工序库改价后会软删旧实例 ⇒ 报工进度归零 ⇒ 连计件工资一起清掉）。
  // 已有码的行复用（不对一张有效的码重发）；权限与 revoke 同口径（方法级 processing:manage）。
  regenerateQrToken: (orderId: string) =>
    request.post<ApiResponse<{ order_id?: string; qr_token?: string; part_codes?: number }>>(
      `/api/admin/production/orders/${orderId}/qr-token/regenerate`,
    ),

  // 打印次数上报（fire-and-forget，失败不得阻断打印）
  recordPrint: (orderId: string) =>
    request.post<ApiResponse<{ order_id?: string; processing_order_no?: string; print_count?: number }>>(
      `/api/admin/production/orders/${orderId}/print`,
    ),

  // 按当前价重算未定价工序实例（issue #4709 C）：只补 `unit_price IS NULL` 的实例行，
  // 已有价（含显式定价 0 元）一律不动、报工进度不清零；返回 batch_id 供回滚。
  // 注意：方法级 processing:manage（写面），与同类只读端点的类级 order:list 不同口径。
  repriceUnpricedInstances: (orderId: string) =>
    request.post<ApiResponse<UnpricedRepricingResult>>(
      `/api/admin/production/orders/${orderId}/repricing`,
      {},
    ),

  // 回滚一次补价动作（只还原本批补上的行；商家自己定的价不在账本里 ⇒ 永不被回滚）
  rollbackRepricing: (batchId: string) =>
    request.post<ApiResponse<{ batch_id?: string; reverted?: number; skipped?: number; hint?: string }>>(
      `/api/admin/production/repricing/${batchId}/rollback`,
    ),

  /**
   * **商家发货（原子端点）** —— `POST /api/admin/production/orders/{orderId}/ship`（issue #6983）。
   *
   * 🔴 **发货页唯一的提交入口**：单事务里做三件事（记物流 + 原子流转 `shipped` + 建可查的发货单
   * `order_shipments`），加工单前置守卫也在里面。改前发货页走的是
   * 「`PUT /orders/{id}/logistics` 再 `PUT /orders/{id}/status`」两步 —— 那条路**不建发货单**
   * （`order_shipments` 全表长期 0 行）且**非原子**（第一步写了物流、第二步失败就留下部分写入）。
   * ⛔ 不要再给那两条老端点打补丁：发货是**一个动作**，就该是一个入口。
   *
   * 请求体五键（服务端白名单 fail-closed，多发一个键 ⇒ 422 并具名报出，不静默丢弃）：
   * `trackingNo` / `logisticsCompany` / `shippingMethod`（`logistics` 物流发货 · `none` 无需物流）/
   * `logisticsType`（`express` 快递 · `logistics` 物流专线）/ `shipperName`（纸质单据「经手人」）。
   * `shippingMethod=none` 时运单号与承运商**允许为空**（「无需物流」是合法发货形态）。
   *
   * `clientRequestId` 走请求头 `X-Client-Request-Id`（与服务端 `ClientRequestIdService` 同一份实现）：
   * 客户端超时重试（HTTP 25s / 工具 30s 窗口客观存在）不得把运单号静默覆写 —— 同键第二次
   * 服务端**回放首次结果**（响应带 `replayed: true`），不重复发货、不重复建单。
   */
  shipOrder: (orderId: string, data: LogisticsFormData, clientRequestId: string) =>
    request.post<ApiResponse<Record<string, unknown>>>(
      `/api/admin/production/orders/${orderId}/ship`,
      buildLogisticsPayload(data),
      { headers: { 'X-Client-Request-Id': clientRequestId } },
    ),
}

// Dashboard API
export const dashboardApi = {
  getStats: () =>
    request.get<ApiResponse<DashboardStats>>('/api/admin/dashboard/stats'),

  getOrderTrend: (days: number = 7) =>
    request.get<ApiResponse<OrderTrendPoint[]>>('/api/admin/dashboard/order-trend', { params: { days } }),

  getOrderStatusDistribution: () =>
    request.get<ApiResponse<OrderStatusDistribution[]>>('/api/admin/dashboard/order-status'),

  getRecentOrders: (limit: number = 5) =>
    request.get<ApiResponse<Order[]>>('/api/admin/dashboard/recent-orders', { params: { limit } }),

  getActiveSessions: (limit: number = 5) =>
    request.get<ApiResponse<ActiveSession[]>>('/api/admin/dashboard/active-sessions', { params: { limit } }),

  getPendingTasks: () =>
    request.get<ApiResponse<PendingTask[]>>('/api/admin/dashboard/pending-tasks'),

  getProductRanking: (period: string = 'day', limit: number = 10) =>
    request.get<ApiResponse<ProductRanking[]>>('/api/admin/dashboard/product-ranking', { params: { period, limit } }),
}

// 上传 API
export const uploadApi = {
  uploadImage: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return request.post<ApiResponse<{ url: string }>>('/api/admin/upload/image', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  },
}

// 文件上传 API
export const fileApi = {
  /** 单文件上传 */
  uploadFile: (file: File, directory?: string, onProgress?: (percent: number) => void) => {
    const formData = new FormData()
    formData.append('file', file)
    if (directory) formData.append('directory', directory)
    return request.post<ApiResponse<UploadedFile>>('/api/admin/files/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: (progressEvent) => {
        if (onProgress && progressEvent.total) {
          const percent = Math.round((progressEvent.loaded * 100) / progressEvent.total)
          onProgress(percent)
        }
      },
    })
  },

  /** 批量上传 */
  uploadFiles: (files: File[], directory?: string, onProgress?: (percent: number) => void) => {
    const formData = new FormData()
    files.forEach((file) => formData.append('files', file))
    if (directory) formData.append('directory', directory)
    return request.post<ApiResponse<UploadedFile[]>>('/api/admin/files/upload-batch', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: (progressEvent) => {
        if (onProgress && progressEvent.total) {
          const percent = Math.round((progressEvent.loaded * 100) / progressEvent.total)
          onProgress(percent)
        }
      },
    })
  },

  /** 删除文件 */
  deleteFile: (fileId: string, url?: string) =>
    request.delete<ApiResponse<void>>(`/api/admin/files/${fileId}`, {
      data: url ? { url } : undefined,
    }),
}

// ========== 聊天 API ==========
// AI Agent 服务部署地址（通过环境变量配置，见 .env.production / .env.development）
const AI_SERVICE_URL = process.env.NEXT_PUBLIC_AI_API_BASE_URL || 'http://localhost:8001'

export const chatApi = {
  /** 获取会话列表 */
  getSessions: async (token: string) => {
    const res = await fetch(`${AI_SERVICE_URL}/api/chat/sessions`, {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
    })
    if (!res.ok) throw new Error(`获取会话列表失败: ${res.status}`)
    return res.json()
  },

  /** 创建新会话 */
  createSession: async (token: string) => {
    const res = await fetch(`${AI_SERVICE_URL}/api/chat/sessions`, {
      credentials: 'include',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify({ platform: 'web' }),
    })
    if (!res.ok) throw new Error(`创建会话失败: ${res.status}`)
    return res.json()
  },

  /** 获取历史消息 */
  getHistory: async (sessionId: string, token: string) => {
    const res = await fetch(`${AI_SERVICE_URL}/api/chat/history/${sessionId}`, {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
    })
    if (!res.ok) throw new Error(`获取历史消息失败: ${res.status}`)
    return res.json()
  },

  /** 结束会话（仅转换状态为 closed，保留历史消息） */
  closeSession: async (sessionId: string, token: string) => {
    const res = await fetch(`${AI_SERVICE_URL}/api/chat/sessions/${sessionId}/close`, {
      credentials: 'include',
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
    })
    if (!res.ok) throw new Error(`结束会话失败: ${res.status}`)
    return res.json()
  },

  /** 重新打开已关闭的会话 */
  reopenSession: async (sessionId: string, token: string) => {
    const res = await fetch(`${AI_SERVICE_URL}/api/chat/sessions/${sessionId}/reopen`, {
      credentials: 'include',
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
    })
    if (!res.ok) throw new Error(`重新打开会话失败: ${res.status}`)
    return res.json()
  },

  /** 删除会话（物理删除会话及其所有消息） */
  deleteSession: async (sessionId: string, token: string) => {
    const res = await fetch(`${AI_SERVICE_URL}/api/chat/sessions/${sessionId}`, {
      credentials: 'include',
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
    })
    if (!res.ok) throw new Error(`结束会话失败: ${res.status}`)
    return res.json()
  },

  /** 发送消息（SSE 流式，返回 Response 供调用方处理流） */
  sendMessage: async (sessionId: string, message: string, token: string) => {
    const res = await fetch(`${AI_SERVICE_URL}/api/chat/send`, {
      credentials: 'include',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify({
        session_id: sessionId,
        message,
      }),
    })
    if (!res.ok) throw new Error(`发送消息失败: ${res.status}`)
    return res
  },

  /** 聊天图片上传（最多3张） */
  uploadChatImages: async (files: File[], token: string) => {
    const formData = new FormData()
    files.forEach((file) => formData.append('files', file))
    const res = await fetch(`${AI_SERVICE_URL}/api/chat/upload-image`, {
      credentials: 'include',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
      },
      body: formData,
    })
    if (!res.ok) throw new Error(`图片上传失败: ${res.status}`)
    return res.json() as Promise<{ success: boolean; data: { files: { id: string; url: string; name: string; size: number }[] } }>
  },

  /** 语音转文字 */
  transcribeAudio: async (audioBlob: Blob, token: string, language?: string) => {
    const formData = new FormData()
    formData.append('audio', audioBlob, 'recording.webm')
    const params = language ? `?language=${encodeURIComponent(language)}` : ''
    const res = await fetch(`${AI_SERVICE_URL}/api/chat/transcribe${params}`, {
      credentials: 'include',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
      },
      body: formData,
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.detail || `语音识别失败: ${res.status}`)
    }
    return res.json() as Promise<{ text: string; language: string; duration_ms: number }>
  },

  /** AI 服务基地址 */
  AI_SERVICE_URL,
}

// 供应商主数据（issue #7369）：档案 CRUD；停用/启用走同一条 update（不单独开端点）。
/**
 * 采购单（issue #7369 段 4）：一单可分多次收货；`status` 由后端派生，前端只读。
 *
 * <p>与 `supplierApi` **分开**：采购单不是供应商的子资源（它挂的是 purchase_orders 自己的端点），
 * 混在一个对象里会让「谁的端点」在调用处看不出来。</p>
 */
/**
 * 报表中心（issue #7376 / #7377）：四张只读报表。
 *
 * 🔴 响应里**空数据时 totals 为 null**（不是 0）—— 页面必须区分「没有数据」与「合计为零」；
 * 未定价/未采集/未发生的分项也各自是 null，并带 `complete=false` + `unknownComponents`。
 */
/**
 * 价格本（issue #7375 段 3）：协议价 / 等级价 / 阶梯价的录入与读面。
 *
 * 🔴 写面价必须 > 0（0 元 = 白送）；低于该 SKU 成本时后端还会要求「改价」审批。
 */
export const priceBookApi = {
  // 🔴 `skuId` 是**雪花号字符串**（≈2.1e18 > 2^53）—— 全程原样透传，不许 `Number()`
  //    （一转换就吞末位 ⇒ 服务端查不到该 SKU；#5904 同族，issue #7567）。
  list: (params: { skuId: string; customerId?: string }) =>
    request.get<ApiResponse<PriceBookView>>('/api/admin/pricing/books', { params }),
  upsertProtocol: (data: { customerId: string; skuId: string; price: number; note?: string }) =>
    request.put<ApiResponse>('/api/admin/pricing/books/protocol', data),
  upsertVipLevel: (data: { vipLevel: string; skuId: string; price: number }) =>
    request.put<ApiResponse>('/api/admin/pricing/books/vip-level', data),
  upsertTier: (data: { skuId: string; minQty: number; maxQty?: number; price: number }) =>
    request.put<ApiResponse>('/api/admin/pricing/books/tier', data),
  remove: (kind: 'protocol' | 'vip-level' | 'tier', id: string) =>
    request.delete<ApiResponse>(`/api/admin/pricing/books/${kind}/${id}`),
}

export const reportApi = {
  orderMargins: (params?: { startDate?: string; endDate?: string }) =>
    request.get<ApiResponse<ReportOrderMargins>>('/api/admin/reports/order-margins', { params }),
  inventoryAging: (params?: { thresholdDays?: number; warehouseCode?: string }) =>
    request.get<ApiResponse<ReportInventoryAging>>('/api/admin/reports/inventory-aging', { params }),
  staffPerformance: (params?: { startDate?: string; endDate?: string }) =>
    request.get<ApiResponse<ReportStaffPerformance>>('/api/admin/reports/staff-performance', { params }),
  qualityCost: (params?: { startDate?: string; endDate?: string }) =>
    request.get<ApiResponse<ReportQualityCost>>('/api/admin/reports/quality-cost', { params }),
  // 质量成本维度汇总（issue #7377 段 5）：维度必填（customer / process），日期可选
  qualityCostBreakdown: (dimension: 'customer' | 'process' | 'product', params?: { startDate?: string; endDate?: string }) =>
    request.get<ApiResponse<ReportQualityCostBreakdown>>('/api/admin/reports/quality-cost/breakdown', {
      params: { dimension, ...(params ?? {}) },
    }),
  // 账龄报表（issue #7376 段 5）：零入参 —— 数据范围与租户都由服务端取（客户端传范围 = 范围形同虚设）
  receivableAging: () =>
    request.get<ApiResponse<ReportReceivableAging>>('/api/admin/reports/receivable-aging'),
}

export const purchaseOrderApi = {
  list: (params?: { status?: string; supplierId?: string }) =>
    request.get<ApiResponse<PurchaseOrderView[]>>('/api/admin/purchase-orders', { params }),
  detail: (id: string) =>
    request.get<ApiResponse<PurchaseOrderView>>(`/api/admin/purchase-orders/${id}`),
  create: (data: PurchaseOrderCreateRequest) =>
    request.post<ApiResponse<PurchaseOrderView>>('/api/admin/purchase-orders', data),
  receive: (
    id: string,
    data: { receivedAt?: string | null; remark?: string | null; lines: { itemId: string; quantity: number; inboundOrderId?: string | null }[] },
  ) => request.post<ApiResponse<PurchaseOrderView>>(`/api/admin/purchase-orders/${id}/receive`, data),
  close: (id: string, reason: string) =>
    request.post<ApiResponse<PurchaseOrderView>>(`/api/admin/purchase-orders/${id}/close`, { reason }),
}

export const supplierApi = {
  // `type`（issue #7723）：material 采购供应商 / processor 外发加工厂；不传 = 不过滤（与改造前逐字相同）
  list: (keyword?: string, type?: 'material' | 'processor') =>
    request.get<ApiResponse<Supplier[]>>('/api/admin/suppliers', {
      params: { ...(keyword ? { keyword } : {}), ...(type ? { type } : {}) },
    }),

  create: (data: Partial<Supplier>) =>
    request.post<ApiResponse<Supplier>>('/api/admin/suppliers', data),

  update: (id: string, data: Partial<Supplier>) =>
    request.put<ApiResponse<Supplier>>(`/api/admin/suppliers/${id}`, data),

  // 「待指派」清单（issue #7369 段 2）：入库单上有供应商文本、但没挂档案的（A 口径不猜的人工出口）
  unassignedInbound: () =>
    request.get<ApiResponse<UnassignedInboundSupplier[]>>('/api/admin/suppliers/unassigned-inbound'),

  // 应付对账（issue #7369 段 3-A）：累计收货额 / 单据数 / 尚欠（A 段无付款登记）
  payables: () =>
    request.get<ApiResponse<SupplierPayableSummary>>('/api/admin/suppliers/payables'),

  // 付款（issue #7369 段 3-B）：一笔付款可冲抵多张入库单；不传 allocations = 挂账/预付
  createPayment: (data: SupplierPaymentRequest) =>
    request.post<ApiResponse<SupplierPaymentView>>('/api/admin/supplier-payments', data),
  voidPayment: (id: string, reason: string) =>
    request.post<ApiResponse<SupplierPaymentView>>(`/api/admin/supplier-payments/${id}/void`, { reason }),
  listPayments: (supplierId?: string) =>
    request.get<ApiResponse<SupplierPaymentView[]>>('/api/admin/supplier-payments',
      supplierId ? { params: { supplierId } } : undefined),
}

// 客户管理 API
export const customerApi = {
  getCustomers: (params?: CustomerListParams) =>
    request.get<ApiResponse<PageResponse<Customer>>>('/api/admin/customers', { params }),

  getCustomer: (id: string) =>
    request.get<ApiResponse<CustomerDetailResponse>>(`/api/admin/customers/${id}`),

  // 新增客户档案（手工建档）。备注走后端字段 agentNotes。
  createCustomer: (data: Partial<Customer>) =>
    request.post<ApiResponse<Customer>>('/api/admin/customers', data),

  // 更新客户档案。前端用 remark 表示备注，后端字段为 agentNotes，这里做字段映射。
  updateCustomer: (id: string, data: Partial<Customer>) => {
    const payload: Record<string, unknown> = { ...data }
    if (payload.remark !== undefined) {
      payload.agentNotes = payload.remark
      delete payload.remark
    }
    return request.put<ApiResponse<Customer>>(`/api/admin/customers/${id}`, payload)
  },

  // 客户授信（issue #7370）：额度 / 账期 / 已欠 / 可用。null = 未启用授信（与额度 0 可区分）。
  getCredit: (id: string) =>
    request.get<ApiResponse<CustomerCreditStatus>>(`/api/admin/customers/${id}/credit`),

  updateCredit: (id: string, data: { creditLimit: number | null; paymentTermsDays: number | null }) =>
    request.put<ApiResponse<CustomerCreditStatus>>(`/api/admin/customers/${id}/credit`, data),

  getCustomerTags: () =>
    request.get<ApiResponse<CustomerTag[]>>('/api/admin/customer-tags'),

  createCustomerTag: (data: CustomerTagFormData) =>
    request.post<ApiResponse<CustomerTag>>('/api/admin/customer-tags', data),

  updateCustomerTag: (id: string, data: CustomerTagFormData) =>
    request.put<ApiResponse<CustomerTag>>(`/api/admin/customer-tags/${id}`, data),

  deleteCustomerTag: (id: string) =>
    request.delete<ApiResponse<void>>(`/api/admin/customer-tags/${id}`),

  addTagToCustomer: (customerId: string, tagId: string) =>
    request.post<ApiResponse<void>>(`/api/admin/customers/${customerId}/tags/${tagId}`),

  removeTagFromCustomer: (customerId: string, tagId: string) =>
    request.delete<ApiResponse<void>>(`/api/admin/customers/${customerId}/tags/${tagId}`),
}

// 系统设置 API
export const settingsApi = {
  getSettings: () =>
    request.get<ApiResponse<SystemSettings>>('/api/admin/settings'),

  updateSettings: (data: Partial<SystemSettings>) =>
    request.put<ApiResponse<SystemSettings>>('/api/admin/settings', data),

  getAiConfig: () =>
    request.get<ApiResponse<AiConfig>>('/api/admin/tenant/ai-config'),

  updateAiConfig: (data: Partial<AiConfig>) =>
    request.put<ApiResponse<AiConfig>>('/api/admin/tenant/ai-config', data),

  getLoginLogs: (params?: PageParams) =>
    request.get<ApiResponse<PageResponse<LoginLog>>>('/api/admin/settings/login-logs', { params }),

  /**
   * 本租户收款二维码（微信/支付宝各一张；issue #4965 报价单页脚「扫码支付」用）。
   * 后端 `SettingsController.getPaymentQrcodes` 按 `payment_type` 分组返回；
   * 无码 ⇒ 空 map（调用方据此**整块不渲染**，不画假码）。
   */
  getPaymentQrcodes: (inlineImages = false) =>
    request.get<ApiResponse<PaymentQrcodeMap>>('/api/admin/settings/payment-qrcodes', { params: inlineImages ? { inlineImages: true } : undefined }),

  /**
   * 保存某类型收款码（issue #7219）：企业设置「收款码」上传后即时落库。
   * 端点权限 = `system:manage`（仅管理员），前端入口由「企业信息」域的 requiredCode 同码门控。
   */
  updatePaymentQrcode: (
    type: 'wechat' | 'alipay',
    data: { imageUrl: string; payeeName?: string; remark?: string },
  ) =>
    request.put<ApiResponse<PaymentQrcode>>(`/api/admin/settings/payment-qrcodes/${type}`, data),
}

// 智能每日经营简报 API（issue #3468）
export const briefingApi = {
  /** 今日简报（未生成返回 generated=false，前端展示引导空态） */
  getToday: () =>
    request.get<ApiResponse<TodayBriefingResponse>>('/api/admin/briefing/today'),

  /** 简报配置（企业开关 + 生成时刻；菜单显隐 = 开关 ∧ 角色权限） */
  getConfig: () =>
    request.get<ApiResponse<BriefingConfig>>('/api/admin/briefing/config'),

  /** 更新简报配置（仅 admin；开启瞬间立即生成当日简报，关闭即熔断） */
  updateConfig: (data: Partial<BriefingConfig>) =>
    request.put<ApiResponse<BriefingConfig>>('/api/admin/briefing/config', data),

  /** 手动触发当日生成（仅 admin） */
  generate: () =>
    request.post<ApiResponse<{ generated: boolean; verifyStatus?: string; reason?: string; content?: BriefingContent }>>('/api/admin/briefing/generate'),
}

// 员工管理 API
export const employeeApi = {
  /** #2969 岗位=角色体系：岗位列表来自 roleApi.getAllRoles（含岗位默认权限） */
  loadPositions: () =>
    request.get<ApiResponse<Role[]>>('/api/admin/roles/all'),

  getEmployees: (params?: EmployeeListParams) =>
    request.get<ApiResponse<PageResponse<Employee>>>('/api/admin/users', { params }),

  getEmployee: (id: number) =>
    request.get<ApiResponse<Employee>>(`/api/admin/users/${id}`),

  createEmployee: (data: EmployeeFormData) =>
    request.post<ApiResponse<Employee>>('/api/admin/users', data),

  updateEmployee: (id: number, data: Partial<EmployeeFormData>) =>
    request.put<ApiResponse<Employee>>(`/api/admin/users/${id}`, data),

  deleteEmployee: (id: number) =>
    request.delete<ApiResponse<void>>(`/api/admin/users/${id}`),

  resetPassword: (id: number, data: ResetPasswordParams) =>
    request.put<ApiResponse<void>>(`/api/admin/users/${id}/reset-password`, data),

  toggleEmployeeStatus: (id: number, status: EmployeeStatus) =>
    request.put<ApiResponse<void>>(`/api/admin/users/${id}/status`, { status }),
}

// 工人档案 API（issue #4869）：工人 = users.worker_no 非空 + role=worker，**与员工账号分开**
// —— 工号 + PIN 登录工人端扫码报工，没有菜单权限、不进管理后台。建号走独立端点
// POST /api/admin/workers（员工创建路径强制 phone 非空且会走岗位/权限快照，不适合工人）。
export const workerApi = {
  listWorkers: (params?: { page?: number; size?: number; keyword?: string; status?: string }) =>
    request.get<ApiResponse<PageResponse<WorkerProfile>>>('/api/admin/workers', { params }),

  createWorker: (data: WorkerFormData) =>
    request.post<ApiResponse<WorkerProfile>>('/api/admin/workers', data),

  /**
   * 重置工人 PIN（issue #6432）：`pin` 省略 ⇒ 服务端随机生成 6 位。
   *
   * 响应体**只含新 PIN 明文**（唯一一次下发面）——库里落的是 BCrypt 哈希、不可逆，
   * 所以管理员没有「查看原 PIN」这条路，只有「重置并告知新值」。
   */
  resetWorkerPin: (id: string, pin?: string) =>
    request.put<ApiResponse<{ pin: string }>>(`/api/admin/workers/${id}/pin`, pin ? { pin } : {}),

  /** 停用/启用：**复用**既有员工状态端点 PUT /api/admin/users/{id}/status（不另造一套）。 */
  setWorkerStatus: (id: string, status: EmployeeStatus) =>
    request.put<ApiResponse<void>>(`/api/admin/users/${id}/status`, { status }),

  /**
   * 设这位工人的工人端页面收窄（issue #6788）：`workerPages` 省略 / `null` ⇒ 清回收窄
   * （= 不限制，看全部页面）。未知页面键 ⇒ 服务端 422 + 逐条理由（前端不自己过滤要提交的键）。
   */
  updateWorkerPages: (id: string, workerPages: string[] | null) =>
    request.put<ApiResponse<WorkerProfile>>(`/api/admin/workers/${id}/pages`, { workerPages }),

  /**
   * 可绑定的**逻辑工序**目录（issue #7749）：工人档案「工序」下拉的选项来源。
   *
   * 走人事域读码（`employee:list`）而不是生产域 —— 能管工人档案、不能看生产配置的岗位也能设工序。
   * 同一道活按部位拆成的多行（韩褶-布 / 韩褶-纱）在这里已归并成一个逻辑名。
   */
  listWorkerOperations: () =>
    request.get<ApiResponse<WorkerOperationsResponse>>('/api/admin/workers/operations'),

  /**
   * 设/清这位工人绑定的工序集合（V235 / issue #9822；单值口径 #7749 的扩展）：
   * `null` / 空数组 ⇒ 清空绑定；超过 10 道 / 非法项 ⇒ 服务端 422 + `error.details` 逐条。
   */
  updateWorkerOperation: (id: string, workerOperations: string[] | null) =>
    request.put<ApiResponse<WorkerProfile>>(`/api/admin/workers/${id}/operation`, { workerOperations }),

  /**
   * 设/清这位工人的**岗位**（issue #8337）：服务端按岗位**重新带出默认菜单**
   * （`workerPosition` 传 `null` / 空串 ⇒ 清岗位，菜单回到「未收窄」= 全部页面）。
   * 岗位不是权限码 —— 只决定默认菜单取哪一组；非法岗位名由服务端 422 拒绝。
   */
  updateWorkerPosition: (id: string, workerPosition: string | null) =>
    request.put<ApiResponse<WorkerProfile>>(`/api/admin/workers/${id}/position`, { workerPosition }),
}

// 角色管理 API
export const roleApi = {
  getRoles: (params?: PageParams) =>
    request.get<ApiResponse<PageResponse<Role>>>('/api/admin/roles', { params }),

  getAllRoles: () =>
    request.get<ApiResponse<Role[]>>('/api/admin/roles/all'),

  getRole: (id: string) =>
    request.get<ApiResponse<Role>>(`/api/admin/roles/${id}`),

  createRole: (data: RoleFormData) =>
    request.post<ApiResponse<Role>>('/api/admin/roles', data),

  updateRole: (id: string, data: RoleFormData) =>
    request.put<ApiResponse<Role>>(`/api/admin/roles/${id}`, data),

  deleteRole: (id: string) =>
    request.delete<ApiResponse<void>>(`/api/admin/roles/${id}`),
}

// 权限管理 API
export const permissionApi = {
  getPermissions: () =>
    request.get<ApiResponse<Permission[]>>('/api/admin/permissions'),
}

// 通知 API
export const notificationApi = {
  getNotifications: (params?: NotificationQueryParams) =>
    request.get<ApiResponse<PageResponse<Notification>>>('/api/admin/notifications', { params }),

  getUnreadCount: () =>
    request.get<ApiResponse<UnreadCountResponse>>('/api/admin/notifications/unread-count'),

  markAsRead: (id: string) =>
    request.put<ApiResponse<void>>(`/api/admin/notifications/${id}/read`),

  markAllAsRead: () =>
    request.put<ApiResponse<void>>('/api/admin/notifications/read-all'),

  deleteNotification: (id: string) =>
    request.delete<ApiResponse<void>>(`/api/admin/notifications/${id}`),

  createNotification: (data: CreateNotificationRequest) =>
    request.post<ApiResponse<Notification>>('/api/admin/notifications', data),
}

// 超管 - 企业入驻审批 API
export const registrationApi = {
  getRegistrations: (params?: RegistrationListParams) =>
    request.get<ApiResponse<PageResponse<Registration>>>('/api/super-admin/registrations', { params }),

  getRegistrationDetail: (id: number) =>
    request.get<ApiResponse<Registration>>(`/api/super-admin/registrations/${id}`),

  approveRegistration: (id: number) =>
    request.put<ApiResponse<void>>(`/api/super-admin/registrations/${id}/approve`, {}),

  rejectRegistration: (id: number, reason: string) =>
    request.put<ApiResponse<void>>(`/api/super-admin/registrations/${id}/reject`, { rejectReason: reason }),
}

// ==================== 客服工作台类型 ====================

/** 客服工作台会话（内部客服人员接待C端消费者的人工服务会话） */
export interface AgentSession extends KfSessionStatus {
  id: string
  customerId: string
  customerName?: string
  /** 微信客服外部联系人 id（仅 KF 会话；界面只展示尾号，issue #9567）。 */
  externalUserid?: string
  /** 微信客服账号 id（open_kfid）。 */
  openKfid?: string
  employeeId: string
  employeeName?: string
  aiSessionId: string
  status: 'waiting' | 'active' | 'ended' | 'transferred'
  priority: number
  reason: string
  queuePosition: number
  messageCount?: number
  startedAt: string
  endedAt?: string
  createdAt: string
}

/** 客服工作台会话详情 */
export interface AgentSessionDetail extends AgentSession {
  messages: AgentMessageItem[]
  customerPhone?: string
  customerAvatarUrl?: string
  /** 转人工时点 AI 会话上下文摘要（管理端可见；GB/T 47746-2026） */
  aiContextSummary?: string | null
  /** 转人工前顾客与智能客服的对话快照（管理端可见） */
  aiContext?: AgentAiTurn[] | null
}

/** 转人工前 AI 对话快照消息 */
export interface AgentAiTurn {
  role: 'user' | 'assistant'
  content: string
  contentType?: string
  createdAt?: string
}

/** 客服工作台消息 */
export interface AgentMessageItem {
  id: string
  senderType: 'customer' | 'agent' | 'system'
  senderId: string
  senderName?: string
  contentType: 'text' | 'image' | 'file' | 'system'
  content: string
  isInternal: boolean
  createdAt: string
}

/** 监控面板统计数据 */
export interface MonitorStats {
  onlineEmployeeCount: number
  activeSessionCount: number
  waitingSessionCount: number
  todayTotalSessions: number
  todayAvgResponseTime: number
  onlineEmployees: EmployeeStatusInfo[]
}

/** 员工状态信息 */
export interface EmployeeStatusInfo {
  id: string
  name: string
  status: string
  activeSessionCount: number
  maxConcurrentSessions: number
}

/** 会话列表查询参数 */
export interface AgentSessionListParams {
  page?: number
  size?: number
  status?: string
  employeeId?: string
  keyword?: string
}

// ==================== 客服工作台 API ====================

/** 客服工作台会话管理API（面向企业内部客服人员） */
export const agentSessionApi = {
  /** 分页查询会话列表 */
  getSessions: (params?: AgentSessionListParams) =>
    request.get<ApiResponse<PageResponse<AgentSession>>>('/api/admin/agent-sessions', { params }),
  /** 获取会话详情（含消息列表） */
  getSession: (id: string) =>
    request.get<ApiResponse<AgentSessionDetail>>(`/api/admin/agent-sessions/${id}`),
  /** 客服发送消息 */
  sendMessage: (id: string, content: string, isInternal?: boolean) =>
    request.post<ApiResponse<AgentMessageItem>>(`/api/admin/agent-sessions/${id}/messages`, {
      content,
      isInternal,
    }),
  /** 手动分配会话给客服员工 */
  assignSession: (id: string, employeeId: string) =>
    request.post<ApiResponse<void>>(`/api/admin/agent-sessions/${id}/assign`, { employeeId }),
  /** 结束会话（原因可选） */
  endSession: (id: string, reason?: string) =>
    request.post<ApiResponse<void>>(`/api/admin/agent-sessions/${id}/end`, { reason }),
  /** 获取监控面板数据 */
  getMonitorStats: () =>
    request.get<ApiResponse<MonitorStats>>('/api/admin/agent-sessions/monitor'),
}

// 财务对账 API
export const financeApi = {
  // 收支汇总
  getSummary: (params?: { startDate?: string; endDate?: string }) =>
    request.get<ApiResponse<FinanceSummary>>('/api/admin/finance/summary', { params }),

  // 资金流水（分页）
  getTransactions: (params?: FinanceTransactionListParams) =>
    request.get<ApiResponse<PageResponse<FinanceTransaction>>>('/api/admin/finance/transactions', { params }),

  // 手动登记收支
  createTransaction: (data: FinanceTransactionFormData) =>
    request.post<ApiResponse<FinanceTransaction>>('/api/admin/finance/transactions', data),
  getReconciliation: (params?: FinanceReconciliationQuery) =>
    request.get<ApiResponse<PageResponse<ReceivableReconciliationItem>>>('/api/admin/finance/reconciliation', { params }),
  exportReconciliation: financeReconciliationApi.exportReconciliation,
  confirmReconciliationPayments: financeReconciliationApi.confirmReconciliationPayments,
}

const api = {
  auth: authApi,
  product: productApi,
  category: categoryApi,
  processingItem: processingItemApi,
  processingCategory: processingCategoryApi,
  knowledge: knowledgeApi,
  afterSales: afterSalesApi,
  order: orderApi,
  craftCalc: craftCalcApi,
  feePreview: feePreviewApi,
  processingOrder: processingOrderApi,
  batchStock: batchStockApi,
  remnant: remnantApi,
  production: productionApi,
  qualityInspection: qualityInspectionApi,
  dashboard: dashboardApi,
  upload: uploadApi,
  file: fileApi,
  chat: chatApi,
  customer: customerApi,
  settings: settingsApi,
  briefing: briefingApi,
  employee: employeeApi,
  role: roleApi,
  permission: permissionApi,
  registration: registrationApi,
  notification: notificationApi,
  agentSession: agentSessionApi,
  finance: financeApi,
}

export default api

// ── 裁高（定高）配置（母单 #5161）──
// 读面（GET / preview）挂生产域读码 production:view；写面（PUT）是 processing:manage（类级）。
// 🔴 命中口径**由服务端判**（POST …/preview）：前端不自己按名字比一遍（第二份口径）。
export const cuttingHeightApi = {
  get: () =>
    request.get<ApiResponse<CuttingHeightConfigResponse>>('/api/admin/production/cutting-height-config'),
  update: (data: CuttingHeightConfigBody) =>
    request.put<ApiResponse<CuttingHeightConfigResponse>>('/api/admin/production/cutting-height-config', data),
  preview: (data: Record<string, unknown>) =>
    request.post<ApiResponse<CuttingHeightPreview>>(
      '/api/admin/production/cutting-height-config/preview',
      data,
    ),
}

// ── 工人端页面目录（issue #6828）──
// 逐人配菜单时的**选项来源**：页键 + 人话名都由服务端给（读挂生产域读码 production:view）。
// 🔴 前端**不自己维护**页面清单 —— 那是第二份会漂的真值（#6788 验收标准 6）。
// 企业级页面开关（`/api/admin/worker-page-config`）随整层移除退役，本面**只读**：
// 页面的开放范围由每位工人档案上的收窄决定（`PUT /api/admin/workers/{id}/pages`）。
export const workerPageCatalogApi = {
  get: () => request.get<ApiResponse<WorkerPageCatalogResponse>>('/api/admin/worker-pages'),
}

// ── 盘点（issue #7373 段 3 前端）──
// 授权零 delta：读挂 `inbound:view`、写挂 `inbound:create`（与仓 / 库存同域，`StocktakeController` 同码）。
export const warehouseApi = {
  /** 仓库列表（默认仓排最前）：`GET /api/admin/warehouses`，码 `inbound:view`。 */
  list: () => request.get<ApiResponse<Warehouse[]>>('/api/admin/warehouses'),
}

/**
 * 出库单（V194 / issue #7750）—— 与入库单**对称**：列表 / 详情 / **建单即过账**。
 *
 * 权限码复用 `inbound:view`（读）/ `inbound:create`（写）：仓管收发同岗，零授权 delta。
 * 出库单**没有草稿态**：`create` 成功即已扣库存、已落台账、已生成单据。
 */
export const outboundOrderApi = {
  list: (params?: { keyword?: string; bizCategory?: 'fabric' | 'finished' }) =>
    request.get<ApiResponse<OutboundOrder[]>>('/api/admin/outbound-orders', { params }),

  detail: (id: string) =>
    request.get<ApiResponse<OutboundOrder>>(`/api/admin/outbound-orders/${id}`),

  create: (data: OutboundOrderCreateParams) =>
    request.post<ApiResponse<OutboundOrder>>('/api/admin/outbound-orders', data),
}

/**
 * 成品库存与仓位（V194 / issue #7750）—— 「这件成品现在在哪个仓位」。
 *
 * 读面权限码 `inbound:view`；`finishedWarehouse` 返回 null 表示该租户还没有成品仓
 * （**读面不建仓**：第一次打包时才会自动建）。
 */
export const finishedGoodsApi = {
  listInStock: () => request.get<ApiResponse<FinishedGoods[]>>('/api/admin/finished-goods'),

  /**
   * 仓位清单。管理面要 `includeInactive: true`（停用仓位要能被看到并重新启用）；
   * 占用态由服务端按 `finished_goods_stock` 的 in_stock 行反推。
   */
  locations: (params?: { warehouseId?: number; includeInactive?: boolean }) =>
    request.get<ApiResponse<WarehouseLocation[]>>('/api/admin/warehouse-locations', {
      params,
    }),

  /** 新建仓位（码 `inbound:create`；成品仓不存在时服务端自动建，与打包同一口径）。 */
  createLocation: (data: WarehouseLocationInput) =>
    request.post<ApiResponse<WarehouseLocation>>('/api/admin/warehouse-locations', data),

  /** 批量新建仓位（issue #7791：数字区间 ⇒ A-01…A-20，已存在的幂等跳过）。 */
  batchCreateLocations: (data: WarehouseLocationBatchInput) =>
    request.post<ApiResponse<WarehouseLocationBatchResult>>('/api/admin/warehouse-locations/batch', data),

  /** 编辑仓位（占用中禁止改仓位号；区域 / 备注 / 容量 / 启停可改）。 */
  updateLocation: (id: number, data: WarehouseLocationInput) =>
    request.patch<ApiResponse<WarehouseLocation>>(`/api/admin/warehouse-locations/${id}`, data),

  /** 删除仓位（软删；占用中 ⇒ 409）。 */
  deleteLocation: (id: number) =>
    request.delete<ApiResponse<void>>(`/api/admin/warehouse-locations/${id}`),

  finishedWarehouse: () =>
    request.get<ApiResponse<Warehouse | null>>('/api/admin/warehouses/finished'),
}

/**
 * 盘点单（`StocktakeController`）：出任务 → 录实盘 → 完成（有差异须先审批）/ 作废。
 *
 * ⚠️ 列表接口只回**单头**（`items` 恒空数组、`warehouseCode` 恒 null）⇒ 逐批次明细走 `detail`；
 * 仓名由页面用 `warehouseApi.list()` 自己查（服务端 `view(.., null, ..)` 没回填仓编码）。
 */
export const stocktakeApi = {
  list: () => request.get<ApiResponse<Stocktake[]>>('/api/admin/stocktakes'),

  detail: (id: string) => request.get<ApiResponse<Stocktake>>(`/api/admin/stocktakes/${id}`),

  /** 出任务：`POST /api/admin/stocktakes?warehouseId=&note=`（账面数 = 当刻快照）。 */
  open: (warehouseId: number, note?: string) =>
    request.post<ApiResponse<Stocktake>>('/api/admin/stocktakes', undefined, {
      params: note ? { warehouseId, note } : { warehouseId },
    }),

  /** 录实盘：body `{"counts": {"<batchId>": 12.5}}`。 */
  count: (id: string, counts: Record<string, number>) =>
    request.post<ApiResponse<Stocktake>>(`/api/admin/stocktakes/${id}/count`, { counts }),

  /** 完成：有差异且没有已通过的 `stocktake_diff` 审批 ⇒ 服务端拒绝（原样展示其文案）。 */
  complete: (id: string) => request.post<ApiResponse<Stocktake>>(`/api/admin/stocktakes/${id}/complete`),

  cancel: (id: string) => request.post<ApiResponse<Stocktake>>(`/api/admin/stocktakes/${id}/cancel`),
}
