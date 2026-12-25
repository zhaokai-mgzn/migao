-- V269 / issue #10507：绑带自动加工费与自动用料（新式绑带 / 老式绑带）
-- 新单只暴露两个风格选项；旧「布绑带 / 纱绑带 / 余料做绑带」仅留历史单与旧规则兼容。
BEGIN;

ALTER TABLE production_special_options
    ADD COLUMN IF NOT EXISTS exclusive_group VARCHAR(32);
ALTER TABLE production_special_options
    ADD COLUMN IF NOT EXISTS auto_fee_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE production_special_options
    ADD COLUMN IF NOT EXISTS auto_fee_unit_price NUMERIC(12,2);
ALTER TABLE production_special_options
    ADD COLUMN IF NOT EXISTS auto_fee_count_mode VARCHAR(16) NOT NULL DEFAULT 'per_set';
ALTER TABLE production_special_options
    ADD COLUMN IF NOT EXISTS auto_material_per_piece NUMERIC(6,3);
ALTER TABLE production_special_options
    ADD COLUMN IF NOT EXISTS auto_material_min_height NUMERIC(6,3);

COMMENT ON COLUMN production_special_options.exclusive_group IS
    '同组单选题组键（如「绑带」）；同组最多选一个';
COMMENT ON COLUMN production_special_options.auto_fee_enabled IS
    '是否自动带出绑带加工费行（V269，issue #10507）';
COMMENT ON COLUMN production_special_options.auto_fee_unit_price IS
    '每只绑带加工费单价（元/套）；自动加工费行的默认单价';
COMMENT ON COLUMN production_special_options.auto_fee_count_mode IS
    '自动加工费计费数量：per_set 固定 1 / per_open 按开数';
COMMENT ON COLUMN production_special_options.auto_material_per_piece IS
    '每只绑带额外面料米数；NULL 或 0 = 不加料';
COMMENT ON COLUMN production_special_options.auto_material_min_height IS
    '额外用料的净窗高阈值（米）；NULL = 不加料';

-- 存量租户补齐两个风格选项（新租户由 RegistrationService#ensureBuiltinCatalog 补齐）。
INSERT INTO production_special_options
    (id, tenant_id, name, unit, customer_unit_price, status, sort_order, source,
     created_at, updated_at, deleted, order_enabled, wash_label_print,
     exclusive_group, auto_fee_enabled, auto_fee_unit_price, auto_fee_count_mode,
     auto_material_per_piece, auto_material_min_height)
SELECT 'sp-' || md5(t.id::text || '|' || v.name),
       t.id, v.name, '套', 10.00, 'active', 0, 'builtin',
       NOW(), NOW(), 0, TRUE, TRUE,
       '绑带', TRUE, 10.00, 'per_open', 0.200, 2.400
  FROM tenants t
 CROSS JOIN (VALUES ('新式绑带'), ('老式绑带')) AS v(name)
 WHERE t.deleted = 0
ON CONFLICT DO NOTHING;

-- 新单不再向顾客展示旧布/纱派生键（历史单按落库值读取；旧规则保留兼容）。
UPDATE production_special_options
   SET order_enabled = FALSE,
       updated_at = NOW()
 WHERE deleted = 0
   AND name IN ('布绑带', '纱绑带', '余料做绑带');

-- 两个风格选项都触发既有「绑带」逻辑工序；按部位分别落规则（不写 NULL = 不限部位，
-- 否则会在没有 绑带-帘头 变体的帘头单上命中并 fail-closed）。
INSERT INTO production_route_rules
    (id, tenant_id, trigger_kind, trigger_value, position, action,
     operation, after_operation, priority, status, created_at, updated_at, deleted)
SELECT 'rr-tieback-' || md5(t.id::text || '|' || v.name || '|' || v.position),
       t.id, 'option', v.name, v.position, 'insert',
       '绑带', NULL, 300, 'active', NOW(), NOW(), 0
  FROM tenants t
 CROSS JOIN (VALUES
       ('新式绑带', '布帘', '绑带-布'),
       ('新式绑带', '纱帘', '绑带-纱'),
       ('老式绑带', '布帘', '绑带-布'),
       ('老式绑带', '纱帘', '绑带-纱')
   ) AS v(name, position, op_name)
 WHERE t.deleted = 0
   AND EXISTS (
       SELECT 1 FROM production_operations op
        WHERE op.tenant_id = t.id AND op.deleted = 0 AND op.status = 'active'
          AND op.name = v.op_name
   )
ON CONFLICT DO NOTHING;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_name = 'production_special_options' AND column_name = 'exclusive_group'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_name = 'production_special_options' AND column_name = 'auto_material_min_height'
    ) THEN
        RAISE EXCEPTION 'V269 终态对账失败：production_special_options 缺少自动加工费字段';
    END IF;
END $$;

COMMIT;
