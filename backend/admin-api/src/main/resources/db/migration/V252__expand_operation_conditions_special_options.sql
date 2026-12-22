-- V252 / issue #10206（总单 #10172 / P2a）：条件表 + 特殊选项表（expand，只增表、不回写旧表）。
--
-- 真值源：production_operation_conditions（触发维用 ID）、production_special_options（对客价）。
-- 旧 production_route_rules 仍保留为写面兼容镜像（P3 清）；本迁移只回填、不改旧表一行。
-- 映射与 ProductionRouteConditionService#sync / #legacyRules 同源；未解析行 fail-closed（DO 块）。
BEGIN;

CREATE TABLE IF NOT EXISTS production_special_options (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(64) NOT NULL,
    unit VARCHAR(16) NOT NULL DEFAULT '套',
    customer_unit_price NUMERIC(12,2),
    status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    source VARCHAR(32),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_production_special_options_tenant_name
    ON production_special_options (tenant_id, name)
    WHERE deleted = 0;

CREATE TABLE IF NOT EXISTS production_operation_conditions (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    operation_id VARCHAR(64) NOT NULL REFERENCES production_operation_definitions(id),
    trigger_kind VARCHAR(32),
    craft_id VARCHAR(64) REFERENCES production_crafts(id),
    processing_item_id VARCHAR(64) REFERENCES processing_items(id),
    special_option_id VARCHAR(64) REFERENCES production_special_options(id),
    sales_form VARCHAR(64),
    position VARCHAR(32),
    action VARCHAR(16) NOT NULL CHECK (action IN ('insert', 'remove')),
    status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT chk_operation_condition_one_trigger CHECK (
        (trigger_kind IS NULL AND position IS NOT NULL
            AND craft_id IS NULL AND processing_item_id IS NULL AND special_option_id IS NULL AND sales_form IS NULL)
        OR (trigger_kind IN ('craft') AND craft_id IS NOT NULL
            AND processing_item_id IS NULL AND special_option_id IS NULL AND sales_form IS NULL)
        OR (trigger_kind IN ('processing_item') AND processing_item_id IS NOT NULL
            AND craft_id IS NULL AND special_option_id IS NULL AND sales_form IS NULL)
        OR (trigger_kind IN ('special_option') AND special_option_id IS NOT NULL
            AND craft_id IS NULL AND processing_item_id IS NULL AND sales_form IS NULL)
        OR (trigger_kind IN ('sales_form') AND sales_form IS NOT NULL
            AND craft_id IS NULL AND processing_item_id IS NULL AND special_option_id IS NULL)
    )
);
CREATE INDEX IF NOT EXISTS idx_operation_conditions_tenant_operation
    ON production_operation_conditions (tenant_id, operation_id)
    WHERE deleted = 0;
CREATE INDEX IF NOT EXISTS idx_operation_conditions_tenant_trigger
    ON production_operation_conditions (tenant_id, trigger_kind, position)
    WHERE deleted = 0;

-- 旧 craft 规则可能引用了词表里没有的工艺名（V70 种子就有 打孔/穿杆/平幔），
-- 而条件表用 craft_id（FK）—— 先为这些触发值补一行**非默认**活跃工艺，避免条件回填因 FK 失败。
INSERT INTO production_crafts (id, tenant_id, name, is_default, status, created_at, updated_at, deleted)
SELECT 'pc-v252-' || md5(r.tenant_id::text || '|' || r.trigger_value),
       r.tenant_id, r.trigger_value, FALSE, 'active', NOW(), NOW(), 0
  FROM production_route_rules r
 WHERE r.deleted = 0 AND r.trigger_kind IN ('craft') AND NULLIF(r.trigger_value, '') IS NOT NULL
   AND NOT EXISTS (
       SELECT 1 FROM production_crafts c
        WHERE c.tenant_id = r.tenant_id AND c.name = r.trigger_value AND c.deleted = 0
   )
 GROUP BY r.tenant_id, r.trigger_value
ON CONFLICT (id) DO NOTHING;

-- 旧规则也可能引用了工序库里已不存在的工序名（如 V186 的 sales_form remove 裁剪）。
-- 条件表用 operation_id（FK）⇒ 为这些目标补一条**未定价**活跃定义，不发明价格、不改旧规则；
-- 同时补一条版本账，保证「一租户一工序一当前价」的定义链完整。只补规则真正引用的逻辑名。
INSERT INTO production_operation_definitions
    (id, tenant_id, name, group_name, unit, scope, unit_price,
     is_start_marker, sort_order, status, source, created_at, updated_at)
SELECT 'od-v252-' || md5(r.tenant_id::text || '|' || r.operation),
       r.tenant_id, r.operation, '其他', '米', 'position', NULL,
       FALSE, 0, 'active', 'route_rules', NOW(), NOW()
  FROM (
        SELECT DISTINCT tenant_id, operation
          FROM production_route_rules
         WHERE deleted = 0 AND action IN ('insert', 'remove')
           AND NULLIF(BTRIM(operation), '') IS NOT NULL
       ) r
 WHERE NOT EXISTS (
       SELECT 1 FROM production_operation_definitions d
        WHERE d.tenant_id = r.tenant_id AND d.name = r.operation
   )
ON CONFLICT (id) DO NOTHING;

INSERT INTO production_operation_definition_versions
    (id, tenant_id, operation_id, name, group_name, unit, scope, unit_price,
     is_start_marker, sort_order, status, source, created_at, deleted)
SELECT 'odv-v252-' || md5(d.tenant_id::text || '|' || d.name),
       d.tenant_id, d.id, d.name, d.group_name, d.unit, d.scope, d.unit_price,
       d.is_start_marker, d.sort_order, d.status, d.source, NOW(), 0
  FROM production_operation_definitions d
 WHERE d.id LIKE 'od-v252-%' AND d.deleted = 0
   AND NOT EXISTS (
       SELECT 1 FROM production_operation_definition_versions v
        WHERE v.operation_id = d.id AND v.deleted = 0
   )
ON CONFLICT (id) DO NOTHING;

-- 旧 processing_item 规则引用的目录项可能已从加工项目录删除（测试库存量：接高）。
-- 条件表用 processing_item_id（FK）⇒ 补一条**不发明价格/不猜测工艺**的活跃目录项；
-- 分类优先取同租户「加工费」，没有活跃分类才补一个「加工费」分类。只补规则真正引用的名字。
INSERT INTO processing_categories
    (id, tenant_id, name, sort_order, status, created_at, updated_at, deleted)
SELECT 'pcat-v252-' || md5(r.tenant_id::text),
       r.tenant_id, '加工费', 0, 'active', NOW(), NOW(), 0
  FROM (
        SELECT DISTINCT r.tenant_id
          FROM production_route_rules r
         WHERE r.deleted = 0 AND r.action IN ('insert', 'remove')
           AND r.trigger_kind IN ('processing_item')
           AND NULLIF(BTRIM(r.trigger_value), '') IS NOT NULL
           AND NOT EXISTS (
               SELECT 1 FROM processing_items pi
                WHERE pi.tenant_id = r.tenant_id AND pi.name = r.trigger_value
           )
       ) r
 WHERE NOT EXISTS (
       SELECT 1 FROM processing_categories c
        WHERE c.tenant_id = r.tenant_id AND c.deleted = 0
   )
ON CONFLICT (id) DO NOTHING;

INSERT INTO processing_items
    (id, tenant_id, name, category_id, unit, min_quantity, max_quantity,
     options, processing_days, ai_recommended, status, created_at, updated_at, deleted)
SELECT 'pi-v252-' || md5(r.tenant_id::text || '|' || r.trigger_value),
       r.tenant_id, r.trigger_value, c.id,
       '米', 1, 999, '[]'::jsonb, 1, FALSE, 'active', NOW(), NOW(), 0
  FROM (
        SELECT DISTINCT tenant_id, trigger_value
          FROM production_route_rules
         WHERE deleted = 0 AND action IN ('insert', 'remove')
           AND trigger_kind IN ('processing_item')
           AND NULLIF(BTRIM(trigger_value), '') IS NOT NULL
       ) r
  JOIN LATERAL (
        SELECT c.id
          FROM processing_categories c
         WHERE c.tenant_id = r.tenant_id AND c.deleted = 0
         ORDER BY CASE WHEN c.name = '加工费' THEN 0 ELSE 1 END,
                  c.sort_order, c.id
         LIMIT 1
       ) c ON TRUE
 WHERE NOT EXISTS (
       SELECT 1 FROM processing_items pi
        WHERE pi.tenant_id = r.tenant_id AND pi.name = r.trigger_value
   )
ON CONFLICT (id) DO NOTHING;

-- 特殊选项：从 trigger_kind='option' 规则拆出。同名多行时取「最近更新的非空价」（与旧读面最后写入者胜同口径）；
-- 对客价 NULL 原样保留（未定价 ≠ 0）。id 用租户 + 名称的稳定哈希，迁移/服务/sync 三处同式。
INSERT INTO production_special_options
    (id, tenant_id, name, unit, customer_unit_price, status, sort_order, source, created_at, updated_at, deleted)
SELECT 'sp-' || md5(x.tenant_id::text || '|' || x.name),
       x.tenant_id, x.name, '套', x.price,
       CASE WHEN x.any_active = 1 THEN 'active' ELSE 'disabled' END,
       0, 'route_rules', NOW(), NOW(), 0
  FROM (
        SELECT r.tenant_id,
               r.trigger_value AS name,
               COALESCE(
                   (ARRAY_AGG(r.customer_unit_price ORDER BY r.updated_at DESC NULLS LAST, r.id DESC)
                        FILTER (WHERE r.status = 'active' AND r.customer_unit_price IS NOT NULL))[1],
                   CASE WHEN MAX(CASE WHEN r.status = 'active' THEN 1 ELSE 0 END) = 0 THEN
                       (ARRAY_AGG(r.customer_unit_price ORDER BY r.updated_at DESC NULLS LAST, r.id DESC)
                            FILTER (WHERE r.customer_unit_price IS NOT NULL))[1]
                   END
               ) AS price,
               MAX(CASE WHEN r.status = 'active' THEN 1 ELSE 0 END) AS any_active
          FROM production_route_rules r
         WHERE r.deleted = 0 AND r.trigger_kind = 'option'
           AND r.action IN ('insert', 'remove')
         GROUP BY r.tenant_id, r.trigger_value
       ) x
ON CONFLICT (id) DO NOTHING;

-- 条件：只收路线编排档 insert / remove；factor 档已无消费者（#4589）不回填。
-- operation 逻辑名 -> 定义 id；craft/processing_item/option -> 各自的 ID；position 维落 trigger_kind NULL + position。
INSERT INTO production_operation_conditions
    (id, tenant_id, operation_id, trigger_kind, craft_id, processing_item_id, special_option_id,
     sales_form, position, action, status, created_at, updated_at, deleted)
SELECT r.id,
       r.tenant_id,
       d.id,
       CASE r.trigger_kind
           WHEN 'craft' THEN 'craft'
           WHEN 'option' THEN 'special_option'
           WHEN 'processing_item' THEN 'processing_item'
           WHEN 'sales_form' THEN 'sales_form'
           WHEN 'position' THEN NULL
       END,
       c.id,
       pi.id,
       sp.id,
       CASE WHEN r.trigger_kind IN ('sales_form') THEN r.trigger_value ELSE NULL END,
       CASE WHEN r.trigger_kind = 'position'
                 THEN COALESCE(NULLIF(r.position, ''), r.trigger_value)
            ELSE r.position END,
       r.action,
       r.status,
       r.created_at,
       r.updated_at,
       0
  FROM production_route_rules r
  JOIN production_operation_definitions d
    ON d.tenant_id = r.tenant_id AND d.name = r.operation
  LEFT JOIN production_crafts c
    ON r.trigger_kind IN ('craft') AND c.tenant_id = r.tenant_id AND c.name = r.trigger_value
  LEFT JOIN processing_items pi
    ON r.trigger_kind IN ('processing_item') AND pi.tenant_id = r.tenant_id AND pi.name = r.trigger_value
  LEFT JOIN production_special_options sp
    ON r.trigger_kind = 'option' AND sp.tenant_id = r.tenant_id AND sp.name = r.trigger_value
 WHERE r.deleted = 0
   AND r.action IN ('insert', 'remove')
   AND (
        (r.trigger_kind IN ('craft') AND c.id IS NOT NULL)
     OR (r.trigger_kind IN ('processing_item') AND pi.id IS NOT NULL)
     OR (r.trigger_kind = 'option' AND sp.id IS NOT NULL)
     OR (r.trigger_kind IN ('sales_form') AND NULLIF(r.trigger_value, '') IS NOT NULL)
     OR (r.trigger_kind = 'position'
         AND COALESCE(NULLIF(r.position, ''), r.trigger_value) IS NOT NULL)
   )
ON CONFLICT (id) DO NOTHING;

-- fail-closed：仍有未解析的路线编排规则（无定义 / 触发值无 ID）⇒ 迁移中止，不静默丢配置。
DO $$
DECLARE unresolved INTEGER;
BEGIN
    SELECT COUNT(*) INTO unresolved
      FROM production_route_rules r
      LEFT JOIN production_operation_definitions d
        ON d.tenant_id = r.tenant_id AND d.name = r.operation
      LEFT JOIN production_crafts c
        ON r.trigger_kind IN ('craft') AND c.tenant_id = r.tenant_id AND c.name = r.trigger_value
      LEFT JOIN processing_items pi
        ON r.trigger_kind IN ('processing_item') AND pi.tenant_id = r.tenant_id AND pi.name = r.trigger_value
      LEFT JOIN production_special_options sp
        ON r.trigger_kind = 'option' AND sp.tenant_id = r.tenant_id AND sp.name = r.trigger_value
     WHERE r.deleted = 0
       AND r.action IN ('insert', 'remove')
       AND (d.id IS NULL
            OR (r.trigger_kind IN ('craft') AND c.id IS NULL)
            OR (r.trigger_kind IN ('processing_item') AND pi.id IS NULL)
            OR (r.trigger_kind = 'option' AND sp.id IS NULL)
            OR (r.trigger_kind IN ('sales_form') AND NULLIF(r.trigger_value, '') IS NULL)
            OR (r.trigger_kind = 'position'
                AND COALESCE(NULLIF(r.position, ''), r.trigger_value) IS NULL)
            OR r.trigger_kind NOT IN ('craft', 'processing_item', 'option', 'sales_form', 'position'));
    IF unresolved > 0 THEN
        RAISE EXCEPTION 'V252 条件回填失败：% 条路线条件未解析（见 production_route_rules）', unresolved;
    END IF;
END $$;

COMMIT;
