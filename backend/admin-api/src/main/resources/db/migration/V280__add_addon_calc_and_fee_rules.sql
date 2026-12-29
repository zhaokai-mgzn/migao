-- V280：订单附加项（加工项 / 特殊选项）通用规则字段
--
-- 算料规则 calc_rule + 收费规则 fee_rule 从「绑带/接高布带专属代码」提升为目录项的一等能力：
--   · calc_rule.type = extra_material（按开数等加料） / join_band（接高布带）
--   · fee_rule.mode  = manual_row（自动带一条自定义加工费行） / combo / per_set / none
-- 存量值从既有列/固定语义回填，保证上线后行为不变；旧列保留兼容，新写面以规则字段为准。
-- 幂等：ADD COLUMN IF NOT EXISTS + 仅回填 NULL 行。

BEGIN;

ALTER TABLE processing_items ADD COLUMN IF NOT EXISTS calc_rule JSONB;
ALTER TABLE processing_items ADD COLUMN IF NOT EXISTS fee_rule JSONB;
ALTER TABLE production_special_options ADD COLUMN IF NOT EXISTS calc_rule JSONB;
ALTER TABLE production_special_options ADD COLUMN IF NOT EXISTS fee_rule JSONB;

COMMENT ON COLUMN processing_items.calc_rule IS
    '参与算料的通用规则（V280）：{type, params}；NULL = 不影响用料';
COMMENT ON COLUMN processing_items.fee_rule IS
    '收费方式通用规则（V280）：{mode, enabled, count_basis, unit, price}；NULL = 仅进加工费组合（默认）';
COMMENT ON COLUMN production_special_options.calc_rule IS
    '参与算料的通用规则（V280）：{type, params}；NULL = 不影响用料';
COMMENT ON COLUMN production_special_options.fee_rule IS
    '收费方式通用规则（V280）：{mode, enabled, count_basis, unit, price}；NULL = 按套对客价（默认）';

-- 1) 加工项「接高布带」：固定 15cm/片 + 自动带一条「按额外米数」的加工费行
UPDATE processing_items
   SET calc_rule = COALESCE(calc_rule,
           '{"type":"join_band","params":{"strip_height":0.15}}'::jsonb),
       fee_rule = COALESCE(fee_rule,
           '{"mode":"manual_row","enabled":true,"count_basis":"extra_meters","unit":"米"}'::jsonb),
       updated_at = NOW()
 WHERE deleted = 0
   AND name = '接高布带'
   AND (calc_rule IS NULL OR fee_rule IS NULL);

-- 2) 特殊选项：既有 auto_material_* → extra_material；auto_fee_* → manual_row fee_rule
UPDATE production_special_options
   SET calc_rule = COALESCE(calc_rule, jsonb_build_object(
           'type', 'extra_material',
           'params', jsonb_build_object(
               'condition', jsonb_build_object(
                   'field', 'height', 'op', '>=', 'value', auto_material_min_height),
               'basis', 'open_count',
               'meters_per_unit', auto_material_per_piece))),
       updated_at = NOW()
 WHERE deleted = 0
   AND calc_rule IS NULL
   AND auto_material_per_piece IS NOT NULL
   AND auto_material_min_height IS NOT NULL;

UPDATE production_special_options
   SET fee_rule = COALESCE(fee_rule, jsonb_build_object(
           'mode', 'manual_row',
           'enabled', true,
           'count_basis', CASE WHEN auto_fee_count_mode = 'per_open' THEN 'open_count' ELSE 'fixed_1' END,
           'unit', COALESCE(unit, '套'),
           'price', auto_fee_unit_price)),
       updated_at = NOW()
 WHERE deleted = 0
   AND fee_rule IS NULL
   AND auto_fee_enabled = TRUE;

COMMIT;
