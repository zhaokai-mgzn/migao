// 新增入库单页的纯函数与表单类型（issue #10468 从 page.tsx 抽出：page 行数门禁 <800）。
// 口径与注释随函数一起迁移，不在这里改写。
import type { Warehouse } from '@/types/stocktake'

/** 入库明细行（含 SKU 的展示快照，提交时只取 productId/skuId/quantity/unitCost/dyeLot/batchNo/legacyBatchNo/rollLengthM） */
export interface DraftLine {
  productId: string
  // 🔴 issue #5904：SKU id 是**雪花号字符串**（实测 ≈2.1e18，远超 JS 安全整数 9.007e15）——
  // 全程**原样透传**，不许 `Number()`（一转换就吞末位 ⇒ 服务端查不到该 SKU ⇒ 建单必失败）
  skuId: string
  label: string
  stock: number
  /**
   * 卷数（可选；issue #7644 / #7709）—— 与「卷长(米/卷)」一起构成**按卷录入**：
   * 两者齐备 ⇒ 入库米数格只读，格下显示「卷数 × 卷长 = 米数」的换算供核对；
   * 只填卷长（卷数留空）⇒ 按 1 卷自动带出入库米数（issue #10171）；
   * 卷数留空仍可手填入库米数（散剪 / 尾料按米买走这条路）。
   *
   * 🔴 **本页不再负责乘**（issue #7709）：换算的唯一权威是服务端（`InboundOrderService.metersOfRolls`）——
   * 提交时把卷数原样带上（`rollCount`），由服务端算出 `inbound_order_items.quantity`（恒为米）。
   * 改前换算在前端（#7646），客户端没乘（旧 bundle / 直接填数量）就把「1 卷 × 70 米」记成 1 米。
   * 格下那行米数**只是预览**：它不进库存，服务端也不采信随行的 quantity。
   */
  rollCount: string
  quantity: string
  unitCost: string
  dyeLot: string
  /** 批次号（issue #10468）：默认带服务端预生成号，可改成旧 ERP 批次号；留空由服务端默认生成 */
  batchNo: string
  /** 旧系统批次号（只录入期建账时才提交；系统批次号由服务端生成，两者不得互相冒充） */
  legacyBatchNo: string
  rollLengthM: string
}

/** 单据来源（V117；`opening` = 期初建账/批次初始化） */
export const SOURCE_OPTIONS: { value: 'purchase' | 'opening'; label: string }[] = [
  { value: 'purchase', label: '采购收货（正常入库）' },
  { value: 'opening', label: '期初建账（按实物登记在库批次）' },
]

/** 明细行输入框：与 `Input` 同族（h-9 / rounded-lg / 同一 focus ring），只是窄一档放进表格 */
export const CELL_INPUT = 'h-9 px-2 text-sm'

/**
 * 仓库类型 → 中文（issue #7799）。
 *
 * 只印商家看得懂的三种；`finished` 在本页**根本不会出现**（成品仓不能收布料，见下面的候选过滤），
 * 未登记的类型缺省不印括号（不把内部标识摆上屏）。
 */
const WAREHOUSE_TYPE_LABEL: Record<string, string> = {
  material: '原料仓',
  store: '门店仓',
  processing: '加工仓',
}

/** 选项文案 = `名称（类型中文）`；类型未知 ⇒ 只印名称（不写括号里一个空壳） */
export function warehouseOptionLabel(w: Warehouse): string {
  const type = w.warehouseType ? WAREHOUSE_TYPE_LABEL[w.warehouseType] : undefined
  return type ? `${w.name}（${type}）` : w.name
}

/**
 * 卷数 × 卷长 ⇒ 入库米数**预览**（商家端「按卷录入」的显示，issue #7709 / #10171）。
 *
 * 🔴 它**只用于上屏核对**：真正的换算在服务端（`InboundOrderService.metersOfRolls`），
 * 提交时随行带的是 `rollCount` + `rollLengthM`，服务端据此算 `inbound_order_items.quantity`。
 * 改前这里是**权威换算**（#7646），客户端不乘就少记 70 倍
 * （实测 RK-20261024-0001：1 卷 × 70 米 ⇒ 库存 1 米，下单报「仅剩 1.0 米」）。
 *
 * 卷数留空时按 **1 卷**理解（issue #10171 用户要求：输入每卷米数就自动填入库米数）——
 * 这只影响上屏预览与按米提交的 `quantity`；`rollCount` 仍为 null，服务端按按米录入处理。
 *
 * 不静默取整：`1 卷 × 67.25 米 = 67.25` 原样返回，交给 `checkStockQuantity` 显式拒绝
 * （0.1 米粒度）；只把浮点尾差（`3 × 0.1 = 0.30000000000000004`）按 2 位归一。
 */
export function metersFromRolls(rollCount: string, rollLengthM: string): string | null {
  if (rollLengthM.trim() === '') return null
  const count = rollCount.trim() === '' ? 1 : Number(rollCount)
  const len = Number(rollLengthM)
  if (!Number.isFinite(count) || !Number.isFinite(len) || count <= 0 || len <= 0) return null
  return String(Number((count * len).toFixed(2)))
}

/**
 * **本地当天** `YYYY-MM-DD`（`<input type="date">` 的取值口径，issue #5912）。
 *
 * ⚠️ 不得写成 `new Date().toISOString().slice(0, 10)`：那是 **UTC 日**，在 UTC+8 的每天
 * 00:00~08:00（CST）会**倒退一天**（同族实证：issue #4783 / #4772；正确参照物 = 同仓
 * `orders/page.tsx` 与 `finance/page.tsx` 的私有 `formatDate`）。
 * 未抽公共函数的原因同 `products/page.tsx` 的 `formatLocalDate`：仓内没有本地日期工具，
 * 且这几个页面的用途各不相同 —— 为一处使用抽公共模块属过度建设，故就地最小实现。
 */
export function localToday(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}
