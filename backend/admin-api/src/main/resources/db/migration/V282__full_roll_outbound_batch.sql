-- V282 / issue #11062：整卷面料单扫码出库 —— 批次分录来源 + 出库行批次号
--
-- 口径：整卷单在「面料单」整单二维码扫入后，工人按卷指定布料批次并登记出库；
-- 批次账写 reason=full_roll_outbound（列形状与派工扣减同族：加工单号/订单行非空），
-- 原料出库单行记录 batch_no，供「出库了哪卷批次」追溯。
-- 幂等：DROP CONSTRAINT IF EXISTS / ADD COLUMN IF NOT EXISTS + 终态校验。
BEGIN;

ALTER TABLE stock_batch_consumptions DROP CONSTRAINT IF EXISTS ck_batch_consumption_reason;
ALTER TABLE stock_batch_consumptions
    ADD CONSTRAINT ck_batch_consumption_reason
    CHECK (reason IN ('processing_order', 'processing_order_cancelled', 'stocktake', 'cutting_report',
                      'cutting_report_revoked', 'full_roll_outbound'));

ALTER TABLE outbound_order_items ADD COLUMN IF NOT EXISTS batch_no VARCHAR(64);
COMMENT ON COLUMN outbound_order_items.batch_no IS
    '整卷面料出库批次号（V282，issue #11062）；非整卷行 NULL';

ALTER TABLE orders ADD COLUMN IF NOT EXISTS full_roll_outbound_at TIMESTAMP WITH TIME ZONE;
COMMENT ON COLUMN orders.full_roll_outbound_at IS
    '整卷面料扫码出库登记时刻（V282，issue #11062）；发货守卫据此要求整卷先登记批次出库';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ck_batch_consumption_reason'
          AND conrelid = 'stock_batch_consumptions'::regclass
          AND pg_get_constraintdef(oid) LIKE '%full_roll_outbound%'
    ) THEN
        RAISE EXCEPTION 'V282 未落地：ck_batch_consumption_reason 未放行 full_roll_outbound';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'outbound_order_items'
          AND column_name = 'batch_no'
    ) THEN
        RAISE EXCEPTION 'V282 未落地：outbound_order_items.batch_no 缺失';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'orders'
          AND column_name = 'full_roll_outbound_at'
    ) THEN
        RAISE EXCEPTION 'V282 未落地：orders.full_roll_outbound_at 缺失';
    END IF;
END $$;

COMMIT;
