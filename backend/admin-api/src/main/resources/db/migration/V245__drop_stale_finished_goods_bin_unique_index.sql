-- V245 / issue #10074：存量库若 V198 被 migration 台账跳过（或从旧快照恢复），
-- `uk_finished_goods_bin_in_stock` 仍在 ⇒ 同一仓位只能放一件在库；第二件 claimInStock
-- 会 ON CONFLICT DO NOTHING 返回空，打包报工成功但成品入库单不生成。
--
-- 幂等：DROP INDEX IF EXISTS + 先扫 pg_indexes 再删 + 终态校验；显式事务（本仓迁移口径）。
BEGIN;

-- ① V196 的已知旧索引（即使名字还在，也再删一次；V198 已发布不可改）
DROP INDEX IF EXISTS uk_finished_goods_bin_in_stock;

-- ② 更广的漂移清理：任何以 bin_code 为键的 finished_goods_stock 唯一索引都与「一仓多件」冲突
DO $$
DECLARE
    idx record;
    dropped text[] := ARRAY[]::text[];
BEGIN
    FOR idx IN
        SELECT schemaname, indexname
        FROM pg_indexes
        WHERE schemaname = current_schema()
          AND tablename = 'finished_goods_stock'
          AND indexdef ~* '^CREATE UNIQUE INDEX'
          AND indexdef ~* '\([^)]*\mbin_code\M'
    LOOP
        EXECUTE format('DROP INDEX IF EXISTS %I.%I', idx.schemaname, idx.indexname);
        dropped := array_append(dropped, idx.schemaname || '.' || idx.indexname);
    END LOOP;
    IF array_length(dropped, 1) IS NOT NULL THEN
        RAISE NOTICE 'V245 清理了 finished_goods_stock 上的 bin 级唯一索引: %', dropped;
    END IF;
END $$;

-- ③ 水位计数用的非唯一索引必须存在（V198 终态）
CREATE INDEX IF NOT EXISTS idx_finished_goods_bin_in_stock
    ON finished_goods_stock (tenant_id, bin_code)
    WHERE status = 'in_stock' AND deleted = 0;

-- ④ 终态校验：不允许再有任何 bin_code 唯一索引；非唯一索引必须在
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = current_schema()
          AND tablename = 'finished_goods_stock'
          AND indexdef ~* '^CREATE UNIQUE INDEX'
          AND indexdef ~* '\([^)]*\mbin_code\M'
    ) THEN
        RAISE EXCEPTION 'V245 未落地：finished_goods_stock 上仍有 bin_code 唯一索引';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = current_schema()
          AND indexname = 'idx_finished_goods_bin_in_stock'
    ) THEN
        RAISE EXCEPTION 'V245 未落地：idx_finished_goods_bin_in_stock 缺失';
    END IF;
END $$;

COMMIT;
