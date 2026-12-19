-- V246 / issue #10135：加工单新增「出库完成」终态 + 出库完成时刻
--
-- 口径：出库完成（outbound_completed）是整单成品已出库后的加工单终态；与 completed
-- （加工完成 = 全部活跃工序报满）分开 —— 成品帘允许按「全部成品入库」先出库（#10071），
-- 不能把出库写成 completed 谎称工序已做完。
-- 幂等：ADD COLUMN IF NOT EXISTS / DROP INDEX IF EXISTS / CREATE ... IF NOT EXISTS + 终态校验。
BEGIN;

ALTER TABLE processing_orders ADD COLUMN IF NOT EXISTS outbound_completed_at TIMESTAMP WITH TIME ZONE;

COMMENT ON COLUMN processing_orders.outbound_completed_at IS
    '出库完成时刻（V246，issue #10135）：整单出库完成时由 OrderShipmentService#completeOutbound 写入';

-- 一个订单至多一张活跃加工单：出库完成也是非取消终态，仍占唯一索引（取消后才可再派单）。
DROP INDEX IF EXISTS uk_processing_orders_active;
CREATE UNIQUE INDEX IF NOT EXISTS uk_processing_orders_active
    ON processing_orders (order_id)
    WHERE deleted = 0 AND status IN ('generated', 'issued', 'in_processing', 'completed', 'outbound_completed');

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'processing_orders'
          AND column_name = 'outbound_completed_at'
    ) THEN
        RAISE EXCEPTION 'V246 未落地：processing_orders.outbound_completed_at 缺失';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = current_schema()
          AND indexname = 'uk_processing_orders_active'
          AND indexdef LIKE '%outbound_completed%'
    ) THEN
        RAISE EXCEPTION 'V246 未落地：uk_processing_orders_active 未覆盖 outbound_completed';
    END IF;
END $$;

COMMIT;
