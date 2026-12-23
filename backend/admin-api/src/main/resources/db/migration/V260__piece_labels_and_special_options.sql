-- V260 / issue #10438：成品件码（成品帘 + 余料带回 / 绑带等特殊件）与成品在库行按「件」区分。
--
-- 背景（用户 2026-12-22）：余料带回 / 绑带专属水洗唛此前复用本部位成品唛的二维码，
-- 扫专属唛无法与成品帘区分，也没有独立的成品仓入库行，出库统一打包时看不见这两类件。
--
-- 口径：
--   · processing_set_part_tokens 增加 piece_kind（part / option）与 option_name；
--     同套同部位可同时持有成品码与专属件码，旧的一部位一码唯一键收窄到 piece_kind='part'；
--   · 专属件码 = (tenant_id, set_id, order_item_id, option_name)，一选项一码；
--   · finished_goods_stock 同步增加 piece_kind / option_name，在库唯一键拆成
--     「成品帘」（part）与「专属件」（option, option_name）两条部分唯一索引。
--
-- 幂等：全部 IF NOT EXISTS / 先判后建；显式事务（本仓迁移口径）。

BEGIN;

-- ① 件码载体：成品帘部位码 / 专属件码共表，类型与选项名区分
ALTER TABLE processing_set_part_tokens
    ADD COLUMN IF NOT EXISTS piece_kind VARCHAR(16) NOT NULL DEFAULT 'part';
ALTER TABLE processing_set_part_tokens
    ADD COLUMN IF NOT EXISTS option_name VARCHAR(64) NOT NULL DEFAULT '';

COMMENT ON COLUMN processing_set_part_tokens.piece_kind IS
    '件类型（V260 / issue #10438）：part = 成品帘部位码；option = 余料带回/绑带等专属件码';
COMMENT ON COLUMN processing_set_part_tokens.option_name IS
    '专属件语义名（piece_kind=option 时有值，如 余料带回 / 绑带）；part 行恒为空串';

-- 旧的一部位一码唯一键：收窄到 part 行（option 行不能与它撞）
DROP INDEX IF EXISTS uk_set_part_tokens_part;
CREATE UNIQUE INDEX IF NOT EXISTS uk_set_part_tokens_part
    ON processing_set_part_tokens (tenant_id, set_id, order_item_id)
    WHERE deleted = 0 AND piece_kind = 'part';
-- 新：同套同部位、同一专属选项只有一张码
CREATE UNIQUE INDEX IF NOT EXISTS uk_set_part_tokens_option
    ON processing_set_part_tokens (tenant_id, set_id, order_item_id, option_name)
    WHERE deleted = 0 AND piece_kind = 'option';

-- ② 成品在库：件类型 + 选项名快照
ALTER TABLE finished_goods_stock
    ADD COLUMN IF NOT EXISTS piece_kind VARCHAR(16) NOT NULL DEFAULT 'part';
ALTER TABLE finished_goods_stock
    ADD COLUMN IF NOT EXISTS option_name VARCHAR(64) NOT NULL DEFAULT '';

COMMENT ON COLUMN finished_goods_stock.piece_kind IS
    '件类型（V260 / issue #10438）：part = 成品帘；option = 余料带回/绑带等专属件';
COMMENT ON COLUMN finished_goods_stock.option_name IS
    '专属件语义名（piece_kind=option 时有值）；part 行恒为空串';

DROP INDEX IF EXISTS uk_finished_goods_set_part_in_stock;
CREATE UNIQUE INDEX IF NOT EXISTS uk_finished_goods_set_part_in_stock
    ON finished_goods_stock (tenant_id, set_id, order_item_id)
    WHERE status = 'in_stock' AND deleted = 0 AND set_id IS NOT NULL
      AND piece_kind = 'part';
CREATE UNIQUE INDEX IF NOT EXISTS uk_finished_goods_option_in_stock
    ON finished_goods_stock (tenant_id, set_id, order_item_id, option_name)
    WHERE status = 'in_stock' AND deleted = 0 AND set_id IS NOT NULL
      AND piece_kind = 'option';

COMMIT;
