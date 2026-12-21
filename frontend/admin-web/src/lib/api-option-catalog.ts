import request from './request'
import type { ApiResponse } from '@/types'

/**
 * 特殊选项配置接口（V258，issue #10393）。
 *
 * 目录真值源 = 后端 `production_special_options`；本模块只声明请求，不藏业务口径。
 * 读面 `production:view`，写面 `processing:manage`（与「工序单价」域同码）。
 */
export interface SpecialOptionGroup {
  /** 展示名（布/纱派生族收回语义名：余料带回、绑带） */
  key: string
  /** 该语义组下的全部落库 join key */
  names: string[]
  /** 对客价（元/套）；null = 未定价或组内多价（见 price_mixed） */
  customer_unit_price: number | null
  /** 组内各 join key 的定价不一致（改价会把整组拉齐） */
  price_mixed: boolean
  /** 下单页是否可选 */
  order_enabled: boolean
  /** 选中后是否每套额外打印一张专属水洗唛 */
  wash_label_print: boolean
}

export interface SpecialOptionUpdateParams {
  order_enabled?: boolean
  wash_label_print?: boolean
  /** 空串 / null = 未定价（≠ 0 元） */
  customer_unit_price?: number | null
}

export const optionCatalogApi = {
  list: () =>
    request.get<ApiResponse<SpecialOptionGroup[]>>('/api/admin/production/special-options'),
  update: (key: string, data: SpecialOptionUpdateParams) =>
    request.put<ApiResponse<SpecialOptionGroup>>(
      `/api/admin/production/special-options/${encodeURIComponent(key)}`,
      data,
    ),
}
