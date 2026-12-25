-- V272 / issue #10532：把 V271 的悬空「绑带」行收敛回既有「绑带」族（布绑带 / 纱绑带）
-- 用户 2026-12-25 口径：默认只保留一个「绑带」；新式/老式由客户自定义。
-- V271 误把展示名 `绑带` 当成第三行种子（不是 join key）；本迁移删除该悬空行及其规则，
-- 改用布/纱族承载唯一「绑带」选项，并补齐布帘/纱帘两个部位的全部绑带路由。
BEGIN;

-- 1. 既有「绑带」族重新可选，并配置与 V269 同口径的自动加工费/额外用料
UPDATE production_special_options
   SET order_enabled = TRUE,
       exclusive_group = '绑带',
       auto_fee_enabled = TRUE,
       auto_fee_unit_price = 10.00,
       auto_fee_count_mode = 'per_open',
       auto_material_per_piece = 0.200,
       auto_material_min_height = 2.400,
       updated_at = NOW()
 WHERE deleted = 0
   AND name IN ('布绑带', '纱绑带');

-- 2. V269 的新式/老式仍保留行与历史规则，默认隐藏；按确定性 id 识别，避免 sync 改写 source 后失效
UPDATE production_special_options
   SET order_enabled = FALSE,
       updated_at = NOW()
 WHERE deleted = 0
   AND name IN ('新式绑带', '老式绑带')
   AND id = 'sp-' || md5(tenant_id::text || '|' || name)
   AND source <> 'manual';

-- 3. 删除 V271 产生的悬空通用「绑带」行及其路由规则（只认确定性 id，保留客户自定义同名行）
UPDATE production_special_options
   SET deleted = 1,
       status = 'disabled',
       updated_at = NOW()
 WHERE deleted = 0
   AND name = '绑带'
   AND id = 'sp-' || md5(tenant_id::text || '|绑带');

UPDATE production_route_rules
   SET deleted = 1,
       status = 'disabled',
       updated_at = NOW()
 WHERE deleted = 0
   AND trigger_value = '绑带'
   AND id = 'rr-tieback-' || md5(tenant_id::text || '|绑带|' || position);

UPDATE production_operation_conditions
   SET deleted = 1,
       status = 'disabled',
       updated_at = NOW()
 WHERE deleted = 0
   AND special_option_id = 'sp-' || md5(tenant_id::text || '|绑带');

-- 4. 布/纱族 + 客户自定义新式/老式：按「绑带-布 / 绑带-纱」工序是否存在补布帘/纱帘规则
INSERT INTO production_route_rules
    (id, tenant_id, trigger_kind, trigger_value, position, action,
     operation, after_operation, priority, status, created_at, updated_at, deleted)
SELECT 'rr-tieback-' || md5(t.id::text || '|' || v.name || '|' || v.position),
       t.id, 'option', v.name, v.position, 'insert',
       '绑带', NULL, 300, 'active', NOW(), NOW(), 0
  FROM tenants t
 CROSS JOIN (VALUES
       ('布绑带', '布帘', '绑带-布'),
       ('布绑带', '纱帘', '绑带-纱'),
       ('纱绑带', '布帘', '绑带-布'),
       ('纱绑带', '纱帘', '绑带-纱'),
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
   AND EXISTS (
       SELECT 1 FROM production_special_options so
        WHERE so.tenant_id = t.id AND so.deleted = 0 AND so.name = v.name
   )
ON CONFLICT DO NOTHING;

COMMIT;
