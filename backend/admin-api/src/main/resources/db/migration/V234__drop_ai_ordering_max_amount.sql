-- issue #9786（2026-12-08 用户裁定「移除金额上限这个设置吧，好像没必要加这个条件」）
-- 撤回 #9734 的单笔金额上限：行为面（ai-agent 的 over_amount_limit 拦截 / admin-api 透传 /
-- 前端设置项）已同批移除。V231 保留为历史、不改（迁移不可变）。
ALTER TABLE tenant_ai_configs DROP COLUMN IF EXISTS ai_ordering_max_amount;
