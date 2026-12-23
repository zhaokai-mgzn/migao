-- V250 / issue #10182：订单作废标记（管理员专用）
--
-- 一句话：作废 = 在订单与它的衍生数据上落「谁 / 何时 / 为什么」三列留痕，**不物理删、不逻辑删**。
--
-- 范围（本次只加列，不改任何既有列语义）：
--   · orders                       —— 被作废的订单本体（同时 status 置 cancelled）
--   · processing_orders            —— 订单的加工单（同时 status 置 cancelled）
--   · processing_order_sets        —— 加工单下的套
--   · processing_position_operations —— 加工单下的工序实例
--   · production_work_logs         —— 报工记录（计件工资的唯一凭证）
--   · quality_inspections          —— 成品帘质检记录
--   · rework_orders                —— 返工单
--   · piecework_settlements        —— 已有 voided_at/voided_by/void_reason（V156），本迁移不重复加列
--
-- 口径：voided_at IS NULL = 生效；非空 = 仅供展示，不参与任何计算 / 衍生 / 操作。
-- 幂等：全部 ADD COLUMN IF NOT EXISTS + COMMENT 覆盖写。

BEGIN;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS voided_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS voided_by VARCHAR(64);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS void_reason TEXT;
COMMENT ON COLUMN orders.voided_at IS '订单作废时刻（NULL = 生效）；作废数据仅展示，不参与计算/衍生/操作（V250，issue #10182）';
COMMENT ON COLUMN orders.voided_by IS '订单作废人（users.id；无认证上下文为 NULL，不编造）';
COMMENT ON COLUMN orders.void_reason IS '订单作废原因（必填，留痕）';

ALTER TABLE processing_orders ADD COLUMN IF NOT EXISTS voided_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE processing_orders ADD COLUMN IF NOT EXISTS voided_by VARCHAR(64);
ALTER TABLE processing_orders ADD COLUMN IF NOT EXISTS void_reason TEXT;
COMMENT ON COLUMN processing_orders.voided_at IS '加工单作废时刻（NULL = 生效）；订单作废联动置 cancelled + 三列留痕（V250，issue #10182）';
COMMENT ON COLUMN processing_orders.voided_by IS '加工单作废人（users.id）';
COMMENT ON COLUMN processing_orders.void_reason IS '加工单作废原因';

ALTER TABLE processing_order_sets ADD COLUMN IF NOT EXISTS voided_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE processing_order_sets ADD COLUMN IF NOT EXISTS voided_by VARCHAR(64);
ALTER TABLE processing_order_sets ADD COLUMN IF NOT EXISTS void_reason TEXT;
COMMENT ON COLUMN processing_order_sets.voided_at IS '套作废时刻（NULL = 生效）；随订单/加工单作废联动标记（V250，issue #10182）';

ALTER TABLE processing_position_operations ADD COLUMN IF NOT EXISTS voided_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE processing_position_operations ADD COLUMN IF NOT EXISTS voided_by VARCHAR(64);
ALTER TABLE processing_position_operations ADD COLUMN IF NOT EXISTS void_reason TEXT;
COMMENT ON COLUMN processing_position_operations.voided_at IS '工序实例作废时刻（NULL = 生效）；随订单/加工单作废联动标记（V250，issue #10182）';

ALTER TABLE production_work_logs ADD COLUMN IF NOT EXISTS voided_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE production_work_logs ADD COLUMN IF NOT EXISTS voided_by VARCHAR(64);
ALTER TABLE production_work_logs ADD COLUMN IF NOT EXISTS void_reason TEXT;
COMMENT ON COLUMN production_work_logs.voided_at IS '报工记录作废时刻（NULL = 生效）；作废后仅供展示，不参与计件/工资/质量成本等任何计算（V250，issue #10182）';
COMMENT ON COLUMN production_work_logs.voided_by IS '报工记录作废人（users.id）';
COMMENT ON COLUMN production_work_logs.void_reason IS '报工记录作废原因';

ALTER TABLE quality_inspections ADD COLUMN IF NOT EXISTS voided_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE quality_inspections ADD COLUMN IF NOT EXISTS voided_by VARCHAR(64);
ALTER TABLE quality_inspections ADD COLUMN IF NOT EXISTS void_reason TEXT;
COMMENT ON COLUMN quality_inspections.voided_at IS '质检记录作废时刻（NULL = 生效）；随订单作废联动标记（V250，issue #10182）';

ALTER TABLE rework_orders ADD COLUMN IF NOT EXISTS voided_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE rework_orders ADD COLUMN IF NOT EXISTS voided_by VARCHAR(64);
ALTER TABLE rework_orders ADD COLUMN IF NOT EXISTS void_reason TEXT;
COMMENT ON COLUMN rework_orders.voided_at IS '返工单作废时刻（NULL = 生效）；随订单作废联动标记（V250，issue #10182）';

COMMIT;
