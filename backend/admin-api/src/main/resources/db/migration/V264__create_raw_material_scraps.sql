-- V264__create_raw_material_scraps.sql — 报废原料台账（issue #10469）
--
-- 口径（用户 2026-12-23 裁定）：
--   1. 裁剪后的批次原料不可回冲/重扣（material_consumed_at 已落笔的订单行）；
--   2. 已裁剪原料在订单终止时不能回库，作为「报废原料」记录，展示在现有「余料台账」页，
--      不新增菜单；沿用余料零价值口径（只记实物数量与来源，不计价、不进库存金额）。

CREATE TABLE IF NOT EXISTS raw_material_scraps (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    source_order_no VARCHAR(64) NOT NULL,
    source_processing_order_no VARCHAR(64) NOT NULL,
    source_order_item_id VARCHAR(64) NOT NULL,
    batch_id BIGINT NOT NULL REFERENCES stock_batches(id),
    batch_no VARCHAR(64) NOT NULL,
    dye_lot VARCHAR(64),
    product_id VARCHAR(64) NOT NULL REFERENCES products(id),
    product_name VARCHAR(255),
    sku_id BIGINT,
    sku_code VARCHAR(64),
    scrap_meters NUMERIC(12,2) NOT NULL,
    scrap_reason VARCHAR(255) NOT NULL,
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0,
    CONSTRAINT ck_raw_material_scrap_meters CHECK (scrap_meters > 0)
);

COMMENT ON TABLE raw_material_scraps IS
    '报废原料台账（issue #10469）：裁剪后订单终止时不可回库的批次原料；零价值，只记实物数量与来源，展示在余料台账页';
COMMENT ON COLUMN raw_material_scraps.scrap_meters IS '本次净消耗（米）—— 已从批次扣减、不再回补的实物数量';
COMMENT ON COLUMN raw_material_scraps.scrap_reason IS '报废原因（订单取消/作废等终止动作）';

CREATE UNIQUE INDEX IF NOT EXISTS uk_raw_material_scraps_source
    ON raw_material_scraps (tenant_id, source_processing_order_no, source_order_item_id, batch_id)
    WHERE deleted = 0;
CREATE INDEX IF NOT EXISTS idx_raw_material_scraps_tenant_created
    ON raw_material_scraps (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_raw_material_scraps_tenant_order
    ON raw_material_scraps (tenant_id, source_order_no, id DESC);
