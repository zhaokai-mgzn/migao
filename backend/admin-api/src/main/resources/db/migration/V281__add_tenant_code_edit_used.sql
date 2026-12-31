-- 企业编码一次性修改标记（issue #10996）
-- 企业编码初次允许超级管理员修改一次，修改成功后置 TRUE，后续不允许再修改。
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS code_edit_used BOOLEAN NOT NULL DEFAULT FALSE;
COMMENT ON COLUMN tenants.code_edit_used IS '企业编码是否已使用过唯一一次修改机会（true=后续不可再修改）';
-- 回滚：ALTER TABLE tenants DROP COLUMN IF EXISTS code_edit_used;
