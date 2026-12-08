/**
 * AI 客服配置类型（`tenant_ai_configs` 的前端口径）。
 *
 * 为什么单独成文件（issue #9784）：`frontend/admin-web/src/types/index.ts` 已超过行数冻结线
 * （只许下降），新增字段必须「拆到新文件」而不是继续堆 —— 判据 = `tests/unit_ci_workflows/test_loc_ratchet.py`。
 * 使用方仍从 `@/types` 导入（原文件 re-export，路径不变）。
 */
export interface AiConfig {
  botName: string
  greetingTemplate: string
  /** AI 长期记忆开关（issue #9725 F2）：默认开；关后不写入、不注入（存量仍可查看/删除） */
  memoryEnabled?: boolean
  /**
   * C 端 AI 自动下单开闸（issue #9784）：**默认关**；关/未开闸时 AI 一律不建单（转人工）。
   * 只影响 C 端（微信客服）；B 端下单不受影响。
   */
  aiOrderingEnabled?: boolean
  /**
   * C 端自动下单的单笔金额上限（元，issue #9734 / #9784）：默认 5000，平台上限 20000；
   * `0` = 不启用上限检查。超限 ⇒ 转人工、不落单（后端拦截，接口越界 422）。
   */
  aiOrderingMaxAmount?: number
}
