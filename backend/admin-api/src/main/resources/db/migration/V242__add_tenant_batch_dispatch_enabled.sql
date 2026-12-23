-- V242__add_tenant_batch_dispatch_enabled.sql
--
-- 背景（issue #10026）：
--   企业基础设置新增「启用批量派单」开关，**默认关闭**。
--   关闭（默认）：订单创建后直接下发加工（跳过批量派单）；
--   开启：订单进入批量派单流程（沿用既有自动成批 / 页面手动合并派单）。
--
-- 幂等：ADD COLUMN IF NOT EXISTS + NOT NULL DEFAULT FALSE ⇒ 可重复执行，存量行自动落 false。
-- 回滚 SQL（登记，不落码）：
--   ALTER TABLE tenants DROP COLUMN IF EXISTS batch_dispatch_enabled;

BEGIN;

ALTER TABLE tenants
    ADD COLUMN IF NOT EXISTS batch_dispatch_enabled BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN tenants.batch_dispatch_enabled IS
    '启用批量派单（issue #10026，默认 FALSE）：false=订单创建后直接下发加工；true=订单进入批量派单流程';

COMMIT;
