-- V279 / issue #10813：报工撤销 / 占工移交 / 截停与返工统一进度模型
--
-- 口径：production_work_logs 是事实，工序进度/计件是投影。
--   · 后台撤销、截停撤销、订单作废都只给流水落 void 标记 + void_source；
--   · 返工改记把原流水指向返工单（rework_order_id），返工单存回退数量（reverted_qty）；
--   · 截停继承的进度显式落 carried_qty + carried_from_operation_id，不再裸写 done_qty；
--   · 占工移交 = 旧占工流水 void + 新占工流水 source='handover'，批次消耗 work_log_id 随之转移；
--   · 裁剪报工撤销必须人工确认是否回冲库存，void_stock_action 记录选择。
--
-- 幂等：ADD COLUMN IF NOT EXISTS / CREATE TABLE IF NOT EXISTS / DROP+ADD 约束。

BEGIN;

-- ── 报工流水：作废来源 / 库存选择 / 返工关联 / 占工移交来源 ──
ALTER TABLE production_work_logs ADD COLUMN IF NOT EXISTS void_source VARCHAR(32);
ALTER TABLE production_work_logs ADD COLUMN IF NOT EXISTS void_stock_action VARCHAR(16);
ALTER TABLE production_work_logs ADD COLUMN IF NOT EXISTS rework_order_id VARCHAR(64);
ALTER TABLE production_work_logs ADD COLUMN IF NOT EXISTS source VARCHAR(32) NOT NULL DEFAULT 'report';
ALTER TABLE production_work_logs ADD COLUMN IF NOT EXISTS handover_id VARCHAR(64);
ALTER TABLE production_work_logs ADD COLUMN IF NOT EXISTS transferred_from_log_id VARCHAR(64);
COMMENT ON COLUMN production_work_logs.void_source IS '作废来源（V279，issue #10813）：admin_revoke / stop_production / order_void / handover';
COMMENT ON COLUMN production_work_logs.void_stock_action IS '裁剪报工撤销时的库存人工选择（V279）：reversed / kept；NULL = 非裁剪或不涉及批次库存';
COMMENT ON COLUMN production_work_logs.rework_order_id IS '当前改记这笔流水的返工单 id（V279，issue #10813）；取消返工时据此还原';
COMMENT ON COLUMN production_work_logs.source IS '流水来源（V279）：report 报工 / handover 占工移交';
COMMENT ON COLUMN production_work_logs.handover_id IS '占工移交记录 id（V279，issue #10813）';
COMMENT ON COLUMN production_work_logs.transferred_from_log_id IS '被移交的原占工流水 id（V279，issue #10813）';

-- ── 工序实例：截停继承进度显式化 ──
ALTER TABLE processing_position_operations ADD COLUMN IF NOT EXISTS carried_qty NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE processing_position_operations ADD COLUMN IF NOT EXISTS carried_from_operation_id VARCHAR(64);
COMMENT ON COLUMN processing_position_operations.carried_qty IS '截停继承到本工序的进度（V279，issue #10813）；done_qty = carried_qty + Σ有效 normal 流水';
COMMENT ON COLUMN processing_position_operations.carried_from_operation_id IS '继承进度来源的旧工序实例 id（V279，issue #10813；仅供追溯，不跨单回写旧流水）';

-- 存量截停单：done_qty 大于有效 normal 流水合计的部分 = 无流水来源的继承进度。
-- 只补正值；重复执行时 carried_qty 已 > 0 的行不再改。
UPDATE processing_position_operations op
   SET carried_qty = GREATEST(
       COALESCE(op.done_qty, 0) - COALESCE((
           SELECT SUM(COALESCE(w.qualified_qty, 0))
             FROM production_work_logs w
            WHERE w.tenant_id = op.tenant_id
              AND w.operation_id = op.id
              AND w.deleted = 0
              AND w.voided_at IS NULL
              AND w.work_type = 'normal'
       ), 0), 0)
 WHERE COALESCE(op.carried_qty, 0) = 0
   AND COALESCE(op.done_qty, 0) > COALESCE((
       SELECT SUM(COALESCE(w.qualified_qty, 0))
         FROM production_work_logs w
        WHERE w.tenant_id = op.tenant_id
          AND w.operation_id = op.id
          AND w.deleted = 0
          AND w.voided_at IS NULL
          AND w.work_type = 'normal'
   ), 0);

-- ── 返工单：可还原来源与回退数量 ──
ALTER TABLE rework_orders ADD COLUMN IF NOT EXISTS reverted_qty NUMERIC(12,2);
ALTER TABLE rework_orders ADD COLUMN IF NOT EXISTS reverted_from VARCHAR(16);
COMMENT ON COLUMN rework_orders.reverted_qty IS '本次返工从进度回退的合格数量（V279，issue #10813）；取消返工时按它还原';
COMMENT ON COLUMN rework_orders.reverted_from IS '回退来源（V279）：work_log 改记流水 / carry 继承进度；NULL = 存量不可还原';
ALTER TABLE rework_orders DROP CONSTRAINT IF EXISTS ck_rework_orders_reverted_from;
ALTER TABLE rework_orders
    ADD CONSTRAINT ck_rework_orders_reverted_from
    CHECK (reverted_from IS NULL OR reverted_from IN ('work_log', 'carry'));

-- ── 批次消耗：关联产生它的报工流水与工序实例 ──
ALTER TABLE stock_batch_consumptions ADD COLUMN IF NOT EXISTS work_log_id VARCHAR(64);
ALTER TABLE stock_batch_consumptions ADD COLUMN IF NOT EXISTS operation_id VARCHAR(64);
COMMENT ON COLUMN stock_batch_consumptions.work_log_id IS '产生本行消耗的报工流水 id（V279，issue #10813）；撤销/移交按它精确关联';
COMMENT ON COLUMN stock_batch_consumptions.operation_id IS '产生本行消耗的工序实例 id（V279，issue #10813）';
CREATE INDEX IF NOT EXISTS idx_batch_consumption_work_log
    ON stock_batch_consumptions (tenant_id, work_log_id)
    WHERE deleted = 0 AND work_log_id IS NOT NULL;

-- 裁剪报工撤销回冲：新 reason + 唯一索引排除该族（同一次撤销可能对同一批次写多行）。
DROP INDEX IF EXISTS uk_batch_consumption_line;
CREATE UNIQUE INDEX IF NOT EXISTS uk_batch_consumption_line
    ON stock_batch_consumptions (tenant_id, processing_order_no, batch_id, order_item_id, reason)
    WHERE deleted = 0 AND reason NOT IN ('cutting_report', 'cutting_report_revoked');
ALTER TABLE stock_batch_consumptions DROP CONSTRAINT IF EXISTS ck_batch_consumption_reason;
ALTER TABLE stock_batch_consumptions
    ADD CONSTRAINT ck_batch_consumption_reason
    CHECK (reason IN ('processing_order', 'processing_order_cancelled', 'stocktake', 'cutting_report',
                      'cutting_report_revoked'));

-- ── 占工移交记录（直接生效，无待接手状态）──
CREATE TABLE IF NOT EXISTS production_operation_handovers (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    processing_order_id VARCHAR(64) NOT NULL REFERENCES processing_orders(id),
    operation_id VARCHAR(64) NOT NULL,
    from_worker_id VARCHAR(64) NOT NULL,
    from_worker_name VARCHAR(64),
    to_worker_id VARCHAR(64) NOT NULL,
    to_worker_name VARCHAR(64),
    reason VARCHAR(500),
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_operation_handovers_operation
    ON production_operation_handovers (tenant_id, operation_id, created_at)
    WHERE deleted = 0;
COMMENT ON TABLE production_operation_handovers IS '占工移交记录（V279，issue #10813）：报工=占工，A 把整道工序的占工流水移交给同工序权限的 B，直接生效';

COMMIT;
