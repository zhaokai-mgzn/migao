import type { CraftCalcPlan } from './api'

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
  /** join_band 是否满足 `_join_band_ok` 几何规则（false ⇒ 前端显眼提示 + 二次确认） */
  feasible?: boolean
  /** join_band 不满足几何条件但已由商家二次确认仍计入 */
  forced?: boolean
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

