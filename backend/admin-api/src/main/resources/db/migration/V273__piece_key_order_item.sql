-- V273 / issue #10643：件身份改为「商品行 + 件类型」；套号 / 部位只作展示快照。
--
-- 用户 2026-12-27 裁定（父单 #10642）：「彻底去掉套号 × 部位作为件身份/判定规则」。
-- 件 = order_item_id（商品行）+ 件类型（成品帘 piece_kind=part / 专属件 piece_kind=option + option_name）。
-- 迁移只改「唯一键/查询键」的列，不删列：set_id / set_no / position_kind 保留作展示与历史快照。
--
-- 幂等：先 DROP IF EXISTS，再 CREATE IF NOT EXISTS，最后终态对账 DO 块；显式事务。

BEGIN;

-- ① 件码（processing_set_part_tokens）：唯一键不再含 set_id
DROP INDEX IF EXISTS uk_set_part_tokens_part;
CREATE UNIQUE INDEX IF NOT EXISTS uk_set_part_tokens_part
    ON processing_set_part_tokens (tenant_id, order_item_id)
    WHERE deleted = 0 AND piece_kind = 'part';

DROP INDEX IF EXISTS uk_set_part_tokens_option;
CREATE UNIQUE INDEX IF NOT EXISTS uk_set_part_tokens_option
    ON processing_set_part_tokens (tenant_id, order_item_id, option_name)
    WHERE deleted = 0 AND piece_kind = 'option';

-- ② 成品仓在库（finished_goods_stock）：唯一键不再含 set_id。
-- V196 遗留（set_id IS NULL）在库行仍由 uk_finished_goods_legacy_item_in_stock 兜底；
-- set_id IS NOT NULL 只是新旧两代在库行的分区谓词，不是件身份。
DROP INDEX IF EXISTS uk_finished_goods_set_part_in_stock;
CREATE UNIQUE INDEX IF NOT EXISTS uk_finished_goods_part_in_stock
    ON finished_goods_stock (tenant_id, order_item_id)
    WHERE status = 'in_stock' AND deleted = 0 AND set_id IS NOT NULL
      AND piece_kind = 'part';

DROP INDEX IF EXISTS uk_finished_goods_option_in_stock;
CREATE UNIQUE INDEX IF NOT EXISTS uk_finished_goods_option_in_stock
    ON finished_goods_stock (tenant_id, order_item_id, option_name)
    WHERE status = 'in_stock' AND deleted = 0
      AND piece_kind = 'option';

-- ③ 质检记录：件级读面按 order_item_id；既有 idx_quality_inspections_item
--    (tenant_id, order_item_id, inspected_at) 已覆盖同一组列 ⇒ 去掉带 set_no 的旧索引。
DROP INDEX IF EXISTS idx_quality_inspections_piece;

-- ④ 返工单：车间未完结唯一按 order_item_id；件查询索引同样去掉 set_no
DROP INDEX IF EXISTS uk_rework_orders_open_per_piece;
CREATE UNIQUE INDEX IF NOT EXISTS uk_rework_orders_open_per_piece
    ON rework_orders (tenant_id, order_item_id)
    WHERE source = 'worker' AND status IN ('draft', 'in_progress') AND deleted = 0;

DROP INDEX IF EXISTS idx_rework_orders_piece;
CREATE INDEX IF NOT EXISTS idx_rework_orders_piece
    ON rework_orders (tenant_id, order_item_id) WHERE deleted = 0;

-- ⑤ 终态对账：件键不得再含 set_id / set_no（谓词里的 set_id IS NOT NULL 是分区，不在此列）
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'processing_set_part_tokens'
           AND indexname = 'uk_set_part_tokens_part'
           AND indexdef ILIKE '%(tenant_id, order_item_id)%'
           AND indexdef NOT ILIKE '%set_id%'
    ) THEN
        RAISE EXCEPTION 'V273 未落地：uk_set_part_tokens_part 仍含 set_id 或缺失';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'processing_set_part_tokens'
           AND indexname = 'uk_set_part_tokens_option'
           AND indexdef ILIKE '%(tenant_id, order_item_id, option_name)%'
           AND indexdef NOT ILIKE '%set_id%'
    ) THEN
        RAISE EXCEPTION 'V273 未落地：uk_set_part_tokens_option 仍含 set_id 或缺失';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'finished_goods_stock'
           AND indexname = 'uk_finished_goods_part_in_stock'
           AND indexdef ILIKE '%(tenant_id, order_item_id)%'
    ) THEN
        RAISE EXCEPTION 'V273 未落地：uk_finished_goods_part_in_stock 缺失或未按商品行';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'finished_goods_stock'
           AND indexname = 'uk_finished_goods_set_part_in_stock'
    ) THEN
        RAISE EXCEPTION 'V273 未落地：uk_finished_goods_set_part_in_stock 仍在';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'finished_goods_stock'
           AND indexname = 'uk_finished_goods_option_in_stock'
           AND indexdef ILIKE '%(tenant_id, order_item_id, option_name)%'
           AND indexdef NOT ILIKE '%set_id%'
    ) THEN
        RAISE EXCEPTION 'V273 未落地：uk_finished_goods_option_in_stock 仍含 set_id 或缺失';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'quality_inspections'
           AND indexname = 'idx_quality_inspections_piece'
    ) THEN
        RAISE EXCEPTION 'V273 未落地：idx_quality_inspections_piece 仍在';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'rework_orders'
           AND indexname = 'uk_rework_orders_open_per_piece'
           AND indexdef ILIKE '%(tenant_id, order_item_id)%'
           AND indexdef NOT ILIKE '%set_no%'
    ) THEN
        RAISE EXCEPTION 'V273 未落地：uk_rework_orders_open_per_piece 仍含 set_no 或缺失';
    END IF;
END $$;

COMMIT;
