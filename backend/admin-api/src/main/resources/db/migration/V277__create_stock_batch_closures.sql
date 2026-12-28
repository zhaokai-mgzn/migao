-- V277__create_stock_batch_closures.sql — 批次损耗结清台账（issue #10745）
--
-- 口径（用户 2026-12-28 会话裁定）：从布料入库到消耗殆尽或报废，**入库米数 − 累计裁出米数 = 损耗**；
-- 现场无法精确区分裁剪超耗与来料短米，统一按差额算，不归因。
-- 结清并入库存修正：实盘填 0 即自动结清（含账面余量本来就为 0 的零写入情形）；
-- 结清是终态 —— 一批次一条（唯一索引），记录不可变。

CREATE TABLE IF NOT EXISTS stock_batch_closures (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    batch_id BIGINT NOT NULL REFERENCES stock_batches(id),
    batch_no VARCHAR(64) NOT NULL,
    product_id VARCHAR(64) NOT NULL REFERENCES products(id),
    sku_id BIGINT,
    sku_code VARCHAR(64),
    inbound_meters NUMERIC(12,1) NOT NULL,
    cut_meters NUMERIC(12,1) NOT NULL,
    loss_meters NUMERIC(12,1) NOT NULL,
    unit_cost NUMERIC(12,4),
    close_reason VARCHAR(16) NOT NULL,
    stocktake_run_id VARCHAR(64) NOT NULL,
    closed_by VARCHAR(64),
    note VARCHAR(255),
    closed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_stock_batch_closure_reason
        CHECK (close_reason IN ('exhausted', 'scrapped')),
    CONSTRAINT ck_stock_batch_closure_loss
        CHECK (loss_meters = inbound_meters - cut_meters)
);

COMMENT ON TABLE stock_batch_closures IS
    '批次损耗结清台账（V276，issue #10745）：用尽/报废时一次结算，损耗 = 入库米数 − 累计裁出米数（含多裁与短米）；一批次一条、不可变';
COMMENT ON COLUMN stock_batch_closures.cut_meters IS
    '累计裁出米数 = 该批次料耗类净扣减（派工扣减 + 报工纠偏 − 作废回补），不含盘点/修正分录';
COMMENT ON COLUMN stock_batch_closures.loss_meters IS
    '损耗米数 = 入库米数 − 累计裁出米数（负数 = 裁出多于入库，即溢余；如实展示不 clamp）';
COMMENT ON COLUMN stock_batch_closures.close_reason IS
    '结清原因（关闭词表）：exhausted = 用尽；scrapped = 报废';
COMMENT ON COLUMN stock_batch_closures.stocktake_run_id IS
    '触发结清的那次库存修正/盘点的幂等 run id（同一 run 的重放不重复结清）';

CREATE UNIQUE INDEX IF NOT EXISTS uk_stock_batch_closures_batch
    ON stock_batch_closures (tenant_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_stock_batch_closures_tenant_closed
    ON stock_batch_closures (tenant_id, closed_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_stock_batch_closures_tenant_product
    ON stock_batch_closures (tenant_id, product_id, closed_at DESC, id DESC);
