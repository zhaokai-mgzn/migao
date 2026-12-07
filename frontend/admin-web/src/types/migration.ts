// ========== 迁移助手：客户 / 期初库存 / 历史订单共用的四步动线（issue #8295 / #9761）==========
// 本文件只放**跨资源同形**的契约；资源差异（接口、列名、文案）由各页面 config 提供。

export interface MigrationField {
  key: string
  label: string
  required: boolean
  type: string
  aliases: string[]
}

export interface MigrationSuggestion {
  sourceIndex: number
  sourceHeader: string
  targetField: string
  confidence: number
  reason: string
}

export interface MigrationAnalyzeResult {
  headers: string[]
  samples: string[][]
  totalRows: number
  fields: MigrationField[]
  suggestions: MigrationSuggestion[]
  aiDegraded: boolean
  aiMessage: string
}

/** 提交给后端的映射：`{ [目标字段 key]: 源列下标 }` */
export type MigrationMapping = Record<string, number>

export interface MigrationRow {
  rowNo: number
  action: string
  message: string
  [key: string]: unknown
}

export interface MigrationReport {
  mode: string
  total: number
  newCount: number
  updateCount: number
  skipCount: number
  errorCount: number
  warnCount: number
  createdCount: number
  updatedCount: number
  skippedCount: number
  failedCount: number
  /** 库存导入的运行标识（幂等键）；其它资源为 null/undefined */
  runId?: string | null
  /** 批次级结论（全或无未写入 / 幂等命中 / 已建账等） */
  message?: string
  rows: MigrationRow[]
}
