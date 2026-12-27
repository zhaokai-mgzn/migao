-- V275 / issue #10683：测试环境 V273 因存量件码重复建不出唯一索引 ⇒ 先软删去重，再重建 V273 的终态索引。
--
-- ## 背景（不是重写 V273）
-- V273（issue #10643）把件身份改为「商品行 order_item_id + 件类型」：
--   件码 part   : uk_set_part_tokens_part (tenant_id, order_item_id) WHERE deleted = 0 AND piece_kind = 'part'
--   件码 option : uk_set_part_tokens_option (tenant_id, order_item_id, option_name) WHERE deleted = 0 AND piece_kind = 'option'
--   成品仓 part : uk_finished_goods_part_in_stock (tenant_id, order_item_id) WHERE status = 'in_stock' AND deleted = 0 AND set_id IS NOT NULL AND piece_kind = 'part'
--   成品仓 option: uk_finished_goods_option_in_stock (tenant_id, order_item_id, option_name) WHERE status = 'in_stock' AND deleted = 0 AND piece_kind = 'option'
--   返工未完结  : uk_rework_orders_open_per_piece (tenant_id, order_item_id) WHERE source = 'worker' AND status IN ('draft','in_progress') AND deleted = 0
-- 测试环境存量里同一 (tenant_id, order_item_id) 有多条 deleted=0 的件码行 ⇒
-- `CREATE UNIQUE INDEX uk_set_part_tokens_part` 抛 `could not create unique index` ⇒ 整条 V273 事务回滚、
-- 新索引缺失 ⇒ ProcessingSetPartTokenMapper.insertIgnoreConflict 的
-- `ON CONFLICT (tenant_id, order_item_id) WHERE deleted = 0 AND piece_kind = 'part'` 找不到冲突推断目标 ⇒ 派单 500。
--
-- V273 已发布、字节不可改（迁移指纹账本）；本迁移 = ① 按 V273 的终态唯一键口径去重（只软删/收口，不硬删，
-- 保留 short_code / token 等字段可追溯）② 重建 V273 的全部终态索引与终态断言。
-- 即使本轮部署 V273 仍失败，本迁移落地后新索引也可用（派单恢复）；下一轮部署 V273 自然通过。
-- 幂等：可在 V273 已成功的库上重复执行（去重命中 0 行、索引 DROP/CREATE 无副作用）。
--
-- ## 去重口径（全部按租户隔离；只处理会撞 V273 部分唯一索引的 deleted=0 行）
-- ① 件码 part / option：按唯一键分组；保留优先级 =「活跃加工单（deleted=0 且 status ∈
--    generated/issued/in_processing/completed/outbound_completed）」>「token 非空」>「created_at 最新」>「id 最大」；
--    其余置 deleted = 1（token / short_code 原样保留，可追溯）。
-- ② 成品仓在库 part（set_id IS NOT NULL）/ option：按唯一键分组，保留**最新 id（最新入库）**，其余软删（deleted = 1）。
--    随后把在库行的 part_token_id / short_code 对齐到「保留（未软删）的同键件码行」——
--    否则去重后留下的水洗唛码行与在库行会互相指不到（扫码出库 JOIN processing_set_part_tokens 靠 part_token_id）。
--    套号/部位只是展示快照（#10643），这里不改 set_id / set_no / set_index。
-- ③ 返工单（source='worker' 且 status ∈ draft/in_progress 且 order_item_id 非空）：每件最多一张未完结。
--    保留优先级 = in_progress > draft，其次 created_at 最新，其次 id 最大。
--    其余**不删除**（deleted 仍为 0，PC 返工列表可见）：status 置 'cancelled'，reason 追加
--    「V275 自动收口：同件重复未完结车间返工单（保留 <保留单 id>）」留痕 —— 不静默丢掉未完结返工。
--    售后来源（source='after_sales'）与 order_item_id IS NULL 的行不在 V273 该唯一索引谓词内，一律不动。
-- ④ 只软删 / 收口，不 DELETE / TRUNCATE；每段 RAISE NOTICE 输出影响行数（不打印业务数据）。

BEGIN;

-- ① 件码 · 成品帘（part）：唯一键 (tenant_id, order_item_id)
DO $$
DECLARE
    soft_deleted INTEGER := 0;
BEGIN
    UPDATE processing_set_part_tokens tgt
       SET deleted = 1, updated_at = NOW()
     WHERE tgt.id IN (
         SELECT id FROM (
             SELECT t.id,
                    ROW_NUMBER() OVER (
                        PARTITION BY t.tenant_id, t.order_item_id
                        ORDER BY (po.id IS NOT NULL AND po.deleted = 0
                                  AND po.status IN ('generated', 'issued', 'in_processing',
                                                    'completed', 'outbound_completed')) DESC,
                                 (t.token IS NOT NULL AND t.token <> '') DESC,
                                 t.created_at DESC NULLS LAST,
                                 t.id DESC
                    ) AS rn
               FROM processing_set_part_tokens t
               LEFT JOIN processing_orders po ON po.id = t.processing_order_id
              WHERE t.deleted = 0 AND t.piece_kind = 'part'
         ) ranked
         WHERE ranked.rn > 1
     );
    GET DIAGNOSTICS soft_deleted = ROW_COUNT;
    RAISE NOTICE 'V275 去重 processing_set_part_tokens(part)：软删 % 行（活跃加工单 > token 非空 > 最新创建）', soft_deleted;
END $$;

-- ② 件码 · 专属件（option）：唯一键 (tenant_id, order_item_id, option_name)
DO $$
DECLARE
    soft_deleted INTEGER := 0;
BEGIN
    UPDATE processing_set_part_tokens tgt
       SET deleted = 1, updated_at = NOW()
     WHERE tgt.id IN (
         SELECT id FROM (
             SELECT t.id,
                    ROW_NUMBER() OVER (
                        PARTITION BY t.tenant_id, t.order_item_id, t.option_name
                        ORDER BY (po.id IS NOT NULL AND po.deleted = 0
                                  AND po.status IN ('generated', 'issued', 'in_processing',
                                                    'completed', 'outbound_completed')) DESC,
                                 (t.token IS NOT NULL AND t.token <> '') DESC,
                                 t.created_at DESC NULLS LAST,
                                 t.id DESC
                    ) AS rn
               FROM processing_set_part_tokens t
               LEFT JOIN processing_orders po ON po.id = t.processing_order_id
              WHERE t.deleted = 0 AND t.piece_kind = 'option'
         ) ranked
         WHERE ranked.rn > 1
     );
    GET DIAGNOSTICS soft_deleted = ROW_COUNT;
    RAISE NOTICE 'V275 去重 processing_set_part_tokens(option)：软删 % 行（活跃加工单 > token 非空 > 最新创建）', soft_deleted;
END $$;

-- ③ 成品仓在库 · part（set_id IS NOT NULL）：唯一键 (tenant_id, order_item_id)，保留最新 id
DO $$
DECLARE
    soft_deleted INTEGER := 0;
BEGIN
    UPDATE finished_goods_stock tgt
       SET deleted = 1, updated_at = NOW()
     WHERE tgt.id IN (
         SELECT id FROM (
             SELECT f.id,
                    ROW_NUMBER() OVER (
                        PARTITION BY f.tenant_id, f.order_item_id
                        ORDER BY f.id DESC
                    ) AS rn
               FROM finished_goods_stock f
              WHERE f.status = 'in_stock' AND f.deleted = 0
                AND f.set_id IS NOT NULL AND f.piece_kind = 'part'
         ) ranked
         WHERE ranked.rn > 1
     );
    GET DIAGNOSTICS soft_deleted = ROW_COUNT;
    RAISE NOTICE 'V275 去重 finished_goods_stock(part 在库)：软删 % 行（保留最新 id）', soft_deleted;
END $$;

-- ④ 成品仓在库 · option（无 set_id 过滤）：唯一键 (tenant_id, order_item_id, option_name)，保留最新 id
DO $$
DECLARE
    soft_deleted INTEGER := 0;
BEGIN
    UPDATE finished_goods_stock tgt
       SET deleted = 1, updated_at = NOW()
     WHERE tgt.id IN (
         SELECT id FROM (
             SELECT f.id,
                    ROW_NUMBER() OVER (
                        PARTITION BY f.tenant_id, f.order_item_id, f.option_name
                        ORDER BY f.id DESC
                    ) AS rn
               FROM finished_goods_stock f
              WHERE f.status = 'in_stock' AND f.deleted = 0 AND f.piece_kind = 'option'
         ) ranked
         WHERE ranked.rn > 1
     );
    GET DIAGNOSTICS soft_deleted = ROW_COUNT;
    RAISE NOTICE 'V275 去重 finished_goods_stock(option 在库)：软删 % 行（保留最新 id）', soft_deleted;
END $$;

-- ⑤ 在库件行 → 保留的同键件码行（part_token_id / short_code 对齐；token.short_code 为空时保留原值）
DO $$
DECLARE
    aligned INTEGER := 0;
BEGIN
    UPDATE finished_goods_stock f
       SET part_token_id = t.id,
           short_code = COALESCE(t.short_code, f.short_code),
           updated_at = NOW()
      FROM processing_set_part_tokens t
     WHERE f.deleted = 0 AND f.status = 'in_stock'
       AND t.deleted = 0
       AND t.tenant_id = f.tenant_id
       AND t.order_item_id = f.order_item_id
       AND t.piece_kind = f.piece_kind
       AND t.option_name = f.option_name
       AND ((f.piece_kind = 'part' AND f.set_id IS NOT NULL) OR f.piece_kind = 'option')
       AND f.part_token_id IS DISTINCT FROM t.id;
    GET DIAGNOSTICS aligned = ROW_COUNT;
    RAISE NOTICE 'V275 对齐在库件行 → 保留件码行：更新 % 行', aligned;
END $$;

-- ⑥ 返工单 · 车间未完结（source='worker'，draft/in_progress）：同件只留一张
DO $$
DECLARE
    closed INTEGER := 0;
BEGIN
    UPDATE rework_orders tgt
       SET status = 'cancelled',
           reason = left(
               COALESCE(tgt.reason, '')
               || CASE WHEN COALESCE(tgt.reason, '') = '' THEN '' ELSE '；' END
               || 'V275 自动收口：同件重复未完结车间返工单（保留 ' || r.kept_id || '）',
               500),
           updated_at = NOW()
      FROM (
          SELECT id,
                 FIRST_VALUE(id) OVER (
                     PARTITION BY tenant_id, order_item_id
                     ORDER BY (status = 'in_progress') DESC, created_at DESC NULLS LAST, id DESC
                 ) AS kept_id,
                 ROW_NUMBER() OVER (
                     PARTITION BY tenant_id, order_item_id
                     ORDER BY (status = 'in_progress') DESC, created_at DESC NULLS LAST, id DESC
                 ) AS rn
            FROM rework_orders
           WHERE deleted = 0 AND source = 'worker'
             AND status IN ('draft', 'in_progress')
             AND order_item_id IS NOT NULL
      ) r
     WHERE tgt.id = r.id AND r.rn > 1;
    GET DIAGNOSTICS closed = ROW_COUNT;
    RAISE NOTICE 'V275 收口 rework_orders(worker 未完结重复)：取消 % 行（保留 in_progress > 最新创建；reason 留痕）', closed;
END $$;

-- ⑦ 重建 V273 的全部终态 schema 变更（与 V273 逐句同形；先 DROP IF EXISTS 再 CREATE IF NOT EXISTS）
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

-- ⑧ 终态对账（与 V273 同口径；fail-closed：缺索引 / 旧索引还在 ⇒ 整份回滚）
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
        RAISE EXCEPTION 'V275 未落地：uk_set_part_tokens_part 仍含 set_id 或缺失';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'processing_set_part_tokens'
           AND indexname = 'uk_set_part_tokens_option'
           AND indexdef ILIKE '%(tenant_id, order_item_id, option_name)%'
           AND indexdef NOT ILIKE '%set_id%'
    ) THEN
        RAISE EXCEPTION 'V275 未落地：uk_set_part_tokens_option 仍含 set_id 或缺失';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'finished_goods_stock'
           AND indexname = 'uk_finished_goods_part_in_stock'
           AND indexdef ILIKE '%(tenant_id, order_item_id)%'
    ) THEN
        RAISE EXCEPTION 'V275 未落地：uk_finished_goods_part_in_stock 缺失或未按商品行';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'finished_goods_stock'
           AND indexname = 'uk_finished_goods_set_part_in_stock'
    ) THEN
        RAISE EXCEPTION 'V275 未落地：uk_finished_goods_set_part_in_stock 仍在';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'finished_goods_stock'
           AND indexname = 'uk_finished_goods_option_in_stock'
           AND indexdef ILIKE '%(tenant_id, order_item_id, option_name)%'
           AND indexdef NOT ILIKE '%set_id%'
    ) THEN
        RAISE EXCEPTION 'V275 未落地：uk_finished_goods_option_in_stock 仍含 set_id 或缺失';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'quality_inspections'
           AND indexname = 'idx_quality_inspections_piece'
    ) THEN
        RAISE EXCEPTION 'V275 未落地：idx_quality_inspections_piece 仍在';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = current_schema()
           AND tablename = 'rework_orders'
           AND indexname = 'uk_rework_orders_open_per_piece'
           AND indexdef ILIKE '%(tenant_id, order_item_id)%'
           AND indexdef NOT ILIKE '%set_no%'
    ) THEN
        RAISE EXCEPTION 'V275 未落地：uk_rework_orders_open_per_piece 仍含 set_no 或缺失';
    END IF;
END $$;

COMMIT;
