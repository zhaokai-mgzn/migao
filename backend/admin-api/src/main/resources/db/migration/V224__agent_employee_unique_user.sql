-- 在线接待工作台 v2（issue #9567）：坐席懒开通后，同一 (tenant_id, user_id) 只允许一行。
-- 坐席 = 有 agent:session 权限的登录用户；首次访问 GET /api/admin/agent-sessions/me 时建行。
-- 部分唯一索引避开 user_id 为空的存量行（历史/夹具可能有未绑用户的坐席）。
BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS uq_agent_employees_tenant_user
    ON agent_employees (tenant_id, user_id)
    WHERE user_id IS NOT NULL AND deleted = 0;

COMMIT;