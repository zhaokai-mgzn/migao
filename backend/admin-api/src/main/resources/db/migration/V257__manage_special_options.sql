-- V257 / issue #10393：特殊选项目录配置面（下单可选 / 专属水洗唛开关 / 对客价已有列）。
-- 只扩列 + 补齐内置目录；已存在的选项行（含商家自建）一行不动。
BEGIN;

ALTER TABLE production_special_options
    ADD COLUMN IF NOT EXISTS order_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE production_special_options
    ADD COLUMN IF NOT EXISTS wash_label_print BOOLEAN NOT NULL DEFAULT FALSE;

-- 平台内置 19 个 join key（与 frontend/admin-web/src/lib/order-craft-fields.ts::SPECIAL_OPTIONS 逐字同源）。
-- 缺的租户补齐；已有的行靠 ON CONFLICT DO NOTHING 保持商家配置不动。
INSERT INTO production_special_options
    (id, tenant_id, name, unit, customer_unit_price, status, sort_order, source,
     created_at, updated_at, deleted, order_enabled, wash_label_print)
SELECT 'sp-' || md5(t.id::text || '|' || v.name),
       t.id, v.name, '套', NULL, 'active', 0, 'builtin',
       NOW(), NOW(), 0, TRUE,
       CASE WHEN v.name IN ('余料带回-布', '余料带回-纱', '布绑带', '纱绑带') THEN TRUE ELSE FALSE END
  FROM tenants t
 CROSS JOIN (VALUES
       ('余料带回-布'), ('余料带回-纱'), ('布绑带'), ('纱绑带'), ('加logo条'), ('加立边'), ('加花边'),
       ('拼1次'), ('拼2次'), ('拼3次'), ('加铅块'), ('接高'), ('双眼皮接高'), ('扣环'), ('抱枕'),
       ('防翘扣'), ('一分为二'), ('余料做绑带'), ('余料做帘头')
 ) AS v(name)
ON CONFLICT DO NOTHING;

-- 既有租户的默认专属水洗唛口径：保持 #8002 / #8108 上线时的行为。
UPDATE production_special_options
   SET wash_label_print = TRUE,
       updated_at = NOW()
 WHERE deleted = 0
   AND name IN ('余料带回-布', '余料带回-纱', '布绑带', '纱绑带');

COMMIT;
