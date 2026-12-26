-- V270 / issue #10525：修复 finished_goods_stock 残留的“不含 piece_kind”旧唯一索引。
--
-- 背景：V196 的 uk_finished_goods_order_item_in_stock / V197 旧 uk_finished_goods_set_part_in_stock
-- 均按 order_item 粒度唯一，不区分成品帘（part）与专属件（option）。若测试/存量库因迁移台账
-- 跳过或旧快照恢复而保留它们，同一套同部位的 part + option 在 claimPieceInStock 的
-- ON CONFLICT DO NOTHING 处静默返回 null，表现为 409「这件成品已在库」或 finished_inbound_error。
-- V260 只重建自己名字的索引，没有 V245 式全量清理；本迁移按谓词清理并加终态断言。
--
-- 保留 uk_finished_goods_legacy_item_in_stock（set_id IS NULL 的订单行粒度兜底）。
-- 幂等：先按谓词 drop，再 CREATE UNIQUE INDEX IF NOT EXISTS，最后终态对账。

BEGIN;

DO $$
DECLARE
    idx RECORD;
    dropped TEXT[] := ARRAY[]::TEXT[];
BEGIN
    FOR idx IN
        SELECT indexname
        FROM pg_indexes
        WHERE schemaname = current_schema()
          AND tablename = 'finished_goods_stock'
          AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
          AND indexdef ILIKE '%order_item_id%'
          AND indexdef NOT ILIKE '%piece_kind%'
          AND indexname <> 'uk_finished_goods_legacy_item_in_stock'
    LOOP
        EXECUTE format('DROP INDEX IF EXISTS %I.%I', current_schema(), idx.indexname);
        dropped := array_append(dropped, idx.indexname);
    END LOOP;
    IF array_length(dropped, 1) IS NOT NULL THEN
        RAISE NOTICE 'V270 清理 finished_goods_stock 上 piece_kind 不明的旧唯一索引: %', dropped;
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uk_finished_goods_set_part_in_stock
    ON finished_goods_stock (tenant_id, set_id, order_item_id)
    WHERE status = 'in_stock' AND deleted = 0 AND set_id IS NOT NULL
      AND piece_kind = 'part';

CREATE UNIQUE INDEX IF NOT EXISTS uk_finished_goods_option_in_stock
    ON finished_goods_stock (tenant_id, set_id, order_item_id, option_name)
    WHERE status = 'in_stock' AND deleted = 0 AND set_id IS NOT NULL
      AND piece_kind = 'option';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_indexes
                   WHERE schemaname = current_schema()
                     AND tablename = 'finished_goods_stock'
                     AND indexname = 'uk_finished_goods_set_part_in_stock'
                     AND indexdef ILIKE '%piece_kind%') THEN
        RAISE EXCEPTION 'V270 未落地：uk_finished_goods_set_part_in_stock 缺失或未含 piece_kind';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_indexes
                   WHERE schemaname = current_schema()
                     AND tablename = 'finished_goods_stock'
                     AND indexname = 'uk_finished_goods_option_in_stock'
                     AND indexdef ILIKE '%piece_kind%') THEN
        RAISE EXCEPTION 'V270 未落地：uk_finished_goods_option_in_stock 缺失或未含 piece_kind';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_indexes
               WHERE schemaname = current_schema()
                 AND tablename = 'finished_goods_stock'
                 AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
                 AND indexdef ILIKE '%order_item_id%'
                 AND indexdef NOT ILIKE '%piece_kind%'
                 AND indexname <> 'uk_finished_goods_legacy_item_in_stock') THEN
        RAISE EXCEPTION 'V270 未落地：finished_goods_stock 仍有 piece_kind 不明的 order_item 唯一索引';
    END IF;
END $$;

COMMIT;
