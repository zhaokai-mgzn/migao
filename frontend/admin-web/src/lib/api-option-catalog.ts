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
  /** 对客价（元/计价单位）；null = 未定价或组内多价（见 price_mixed） */
  customer_unit_price: number | null
  /** 对客价计价单位：套 / 开 / 米（默认套） */
  unit?: string | null
  /** 组内各 join key 的计价单位不一致 */
  unit_mixed?: boolean
  /** 组内各 join key 的定价不一致（改价会把整组拉齐） */
  price_mixed: boolean
  /** 下单页是否可选 */
  order_enabled: boolean
  /** 选中后是否每套额外打印一张专属水洗唛 */
  wash_label_print: boolean
  /** 同组单选题组键（V269 / issue #10507）；null = 不互斥。 */
  exclusive_group?: string | null
  /** 是否自动带出绑带加工费行 */
  auto_fee_enabled?: boolean
  /** 每只绑带加工费单价（元/套） */
  auto_fee_unit_price?: number | null
  /** 自动加工费计费数量：per_set 固定 1 / per_open 按开数 */
  auto_fee_count_mode?: 'per_set' | 'per_open' | null
  /** 每只绑带额外面料米数 */
  auto_material_per_piece?: number | null
  /** 额外用料净窗高阈值（米） */
  auto_material_min_height?: number | null
  /** 通用算料规则（V280）：{type:'extra_material'|'join_band', params:{...}}；null = 不影响用料 */
  calc_rule?: Record<string, unknown> | null
  /** 通用收费规则（V280）：{mode:'manual_row'|'combo'|'per_set'|'none', enabled, count_basis, unit, price} */
  fee_rule?: Record<string, unknown> | null
}

export interface SpecialOptionUpdateParams {
  order_enabled?: boolean
  wash_label_print?: boolean
  /** 空串 / null = 未定价（≠ 0 元） */
  customer_unit_price?: number | null
  /** 计价单位：套 / 开 / 米（缺省套） */
  unit?: string
  auto_fee_enabled?: boolean
  auto_fee_unit_price?: number | null
  auto_fee_count_mode?: 'per_set' | 'per_open' | null
  auto_material_per_piece?: number | null
  auto_material_min_height?: number | null
  calc_rule?: Record<string, unknown> | null
  fee_rule?: Record<string, unknown> | null
}

export interface SpecialOptionCreateParams {
  /** 语义名；布/纱族（余料带回 / 绑带）填语义名，后端按帘种展开成派生键两行 */
  name: string
  /** 缺省 / null = 未定价（≠ 0 元） */
  customer_unit_price?: number | null
  /** 计价单位：套 / 开 / 米（缺省套） */
  unit?: string
  order_enabled?: boolean
  wash_label_print?: boolean
}

export interface SpecialOptionDeleteResult {
  key: string
  deleted: boolean
}

export const optionCatalogApi = {
  list: () =>
    request.get<ApiResponse<SpecialOptionGroup[]>>('/api/admin/production/special-options'),
  create: (data: SpecialOptionCreateParams) =>
    request.post<ApiResponse<SpecialOptionGroup>>('/api/admin/production/special-options', data),
  update: (key: string, data: SpecialOptionUpdateParams) =>
    request.put<ApiResponse<SpecialOptionGroup>>(
      `/api/admin/production/special-options/${encodeURIComponent(key)}`,
      data,
    ),
  remove: (key: string) =>
    request.delete<ApiResponse<SpecialOptionDeleteResult>>(
      `/api/admin/production/special-options/${encodeURIComponent(key)}`,
    ),
}
