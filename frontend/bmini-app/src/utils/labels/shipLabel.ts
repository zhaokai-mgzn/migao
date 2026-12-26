/**
 * 成品出库单（一单一张、覆盖该订单全部套，issue #7761 / #7786）的**薄类型 / 重导出** —— bmini 侧。
 *
 * 业务规则（行序 / 文案 / 缺值 / 可选附注 / Asia/Shanghai 取日 / 纸面输入）唯一真值在
 * `frontend/bmini-app/shared/worker/shipment.mjs`（issue #10298 试点）：
 * 小程序端与工人端 H5 消费同一份，本文件**不再保留第二份实现**。
 *
 * 判据：
 * - `tests/ship-label-rows-parity.test.ts`：bmini 与 `/w/` 现取实现逐行等价（同源后仍必须通过）；
 * - `report-h5/tests/worker-shared-shipment-guard.test.mjs`：壳里重新定义规则函数 ⇒ 红。
 */
import type { RowsLabelRow, RowsLabelSpec } from './rowsLabel'

/** 成品出库单需要的最小行字段面（`GET /api/worker/shipment/orders` 的 `items[]`）。 */
export interface ReadyShipmentOrderLike {
  order_id?: string | null
  order_no?: string | null
  created_at?: string | null
  customer_name?: string | null
  customer_phone?: string | null
  customer_address?: string | null
  logistics_type?: string | null
  logistics_type_label?: string | null
  logistics_company?: string | null
  total_sets?: number | null
  remark?: string | null
  /** 随货标识（issue #7856）：服务端按部位序去重、`/` 连接；缺值 = 该行不印 */
  curtain_types?: string | null
  install_community?: string | null
  install_rooms?: string | null
}

export type { RowsLabelRow, RowsLabelSpec }

export {
  SHIP_LABEL_MISSING,
  buildShipLabelRows,
  setsText,
  shipLabelDateText,
  shipLabelSpec,
  shipLogisticsTypeText,
  textOrMissing,
} from '@shared/worker/shipment.mjs'
