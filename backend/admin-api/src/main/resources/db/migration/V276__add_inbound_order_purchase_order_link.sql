-- 入库单 → 来源采购单的引用（issue #10743，单据闭环）
--
-- 采购单收货时自动生成入库单（建单即过账）并把 `purchase_order_id` 写到入库单上，
-- 与 `purchase_order_receipts.inbound_order_id` 形成双向引用：
--   采购单 --(收货记录)--> 入库单 --(purchase_order_id)--> 采购单
-- 历史 / 手动 / 期初 / 拍照 / 成品入库单没有来源采购单 ⇒ 本列留 NULL，行为不变。
-- 回滚（新迁移，不删本文件）：
--   DROP INDEX IF EXISTS idx_inbound_orders_purchase_order;
--   ALTER TABLE inbound_orders DROP COLUMN IF EXISTS purchase_order_id;
-- 显式事务：MigrationRunner 整份 execute 与 psql 逐条 autocommit 同语义。
BEGIN;

ALTER TABLE inbound_orders
    ADD COLUMN IF NOT EXISTS purchase_order_id VARCHAR(64) REFERENCES purchase_orders(id);

COMMENT ON COLUMN inbound_orders.purchase_order_id IS
    '来源采购单引用（V276 / issue #10743）：NULL = 非采购单收货自动生成；采购单收货自动生成的入库单由服务端写入';

CREATE INDEX IF NOT EXISTS idx_inbound_orders_purchase_order
    ON inbound_orders (tenant_id, purchase_order_id)
    WHERE purchase_order_id IS NOT NULL AND deleted = 0;

DO $$
DECLARE
    has_column BOOLEAN;
    has_index BOOLEAN;
    has_fk BOOLEAN;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_name = 'inbound_orders' AND column_name = 'purchase_order_id'
    ) INTO has_column;
    IF NOT has_column THEN
        RAISE EXCEPTION 'inbound_orders.purchase_order_id 列缺失（issue #10743 迁移未生效）';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE tablename = 'inbound_orders' AND indexname = 'idx_inbound_orders_purchase_order'
    ) INTO has_index;
    IF NOT has_index THEN
        RAISE EXCEPTION 'idx_inbound_orders_purchase_order 索引缺失';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.table_constraints tc
          JOIN information_schema.key_column_usage k
            ON tc.constraint_name = k.constraint_name
         WHERE tc.table_name = 'inbound_orders'
           AND tc.constraint_type = 'FOREIGN KEY'
           AND k.column_name = 'purchase_order_id'
    ) INTO has_fk;
    IF NOT has_fk THEN
        RAISE EXCEPTION 'inbound_orders.purchase_order_id 缺外键';
    END IF;
END $$;

COMMIT;
