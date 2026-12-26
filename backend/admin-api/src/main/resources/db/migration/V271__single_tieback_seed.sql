-- V271 / issue #10530：默认种子只保留一个通用「绑带」
-- 用户 2026-12-25 裁定：种子只留一个绑带；客户有新式/老式绑带时自行自定义添加或修改。
-- V269 已为存量租户种了「新式绑带 / 老式绑带」；本迁移补通用「绑带」并把两个风格内置项默认隐藏
-- （行与历史规则保留，客户可在特殊选项面板重新启用或自定义），不物理删除。
BEGIN;

-- 1. 存量租户补唯一默认「绑带」（沿用 V269 的自动加工费/自动用料口径）
INSERT INTO production_special_options
    (id, tenant_id, name, unit, customer_unit_price, status, sort_order, source,
     created_at, updated_at, deleted, order_enabled, wash_label_print,
     exclusive_group, auto_fee_enabled, auto_fee_unit_price, auto_fee_count_mode,
     auto_material_per_piece, auto_material_min_height)
SELECT 'sp-' || md5(t.id::text || '|绑带'),
       t.id, '绑带', '套', 10.00, 'active', 0, 'builtin',
       NOW(), NOW(), 0, TRUE, TRUE,
       '绑带', TRUE, 10.00, 'per_open', 0.200, 2.400
  FROM tenants t
 WHERE t.deleted = 0
ON CONFLICT DO NOTHING;

-- 2. 新式/老式仅作为客户自定义风格：内置行默认移出下单可选，保留历史订单/规则兼容
UPDATE production_special_options
   SET order_enabled = FALSE,
       updated_at = NOW()
 WHERE deleted = 0
   AND source = 'builtin'
   AND name IN ('新式绑带', '老式绑带');

-- 3. 通用「绑带」按部位触发既有绑带逻辑工序（沿用 V269 的布帘/纱帘规则形态）
INSERT INTO production_route_rules
    (id, tenant_id, trigger_kind, trigger_value, position, action,
     operation, after_operation, priority, status, created_at, updated_at, deleted)
SELECT 'rr-tieback-' || md5(t.id::text || '|绑带|' || v.position),
       t.id, 'option', '绑带', v.position, 'insert',
       '绑带', NULL, 300, 'active', NOW(), NOW(), 0
  FROM tenants t
 CROSS JOIN (VALUES
       ('布帘', '绑带-布'),
       ('纱帘', '绑带-纱')
   ) AS v(position, op_name)
 WHERE t.deleted = 0
   AND EXISTS (
       SELECT 1 FROM production_operations op
        WHERE op.tenant_id = t.id AND op.deleted = 0 AND op.status = 'active'
          AND op.name = v.op_name
   )
ON CONFLICT DO NOTHING;

COMMIT;
