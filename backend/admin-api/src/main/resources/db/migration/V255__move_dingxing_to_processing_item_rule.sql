-- V255 / issue #10372（用户 2026-12-21 裁定）：
-- 定型不再放默认路线主线，改为 `加工项 = 定型 → 做 定型`（位置不限）。
--
-- 存量租户的终态：
--   ① 默认窗帘路线模板的 mainline（JSONB 兼容镜像）去掉 `定型`；
--   ② 路线模板关系化真值源 production_route_template_operations 同步去掉 `定型`；
--   ③ 有活跃 `定型` 加工项 + `定型` 工序定义 + 默认路线 的租户，补 `processing_item=定型 → insert 定型`：
--      同时写 production_route_rules（兼容镜像）与 production_operation_conditions（运行面真值源，
--      routeRules() 由 conditions 投影，只写旧表则新规则不生效）。
-- 幂等：UPDATE/DELETE 天然幂等；两条 INSERT 均 NOT EXISTS + ON CONFLICT DO NOTHING。
-- 不追溯已生成加工单/工序；不改变 `穿杆 → remove 定型` 等既有规则（新语义下定型有「做」条件时 insert 胜）。
BEGIN;

-- ① 默认路线 mainline 兼容镜像
UPDATE production_route_templates t
   SET mainline = t.mainline - '定型',
       updated_at = NOW()
 WHERE t.deleted = 0
   AND t.is_default = TRUE
   AND t.mainline ? '定型';

-- ② 路线模板关系化真值源（运行面 activeTemplates 读的是这张表）
DELETE FROM production_route_template_operations o
 USING production_route_templates t, production_operation_definitions d
 WHERE o.route_id = t.id
   AND o.tenant_id = t.tenant_id
   AND d.id = o.operation_id
   AND d.tenant_id = o.tenant_id
   AND t.deleted = 0
   AND t.is_default = TRUE
   AND d.name = '定型';

-- ③ 兼容镜像规则（route_rules）——仅补尚无同业务键规则的租户
WITH target AS (
    SELECT t.id AS tenant_id,
           'rr-v255-' || t.id AS rule_id
      FROM tenants t
     WHERE t.deleted = 0
       AND EXISTS (
           SELECT 1 FROM production_route_templates rt
            WHERE rt.tenant_id = t.id AND rt.deleted = 0 AND rt.is_default = TRUE
       )
       AND EXISTS (
           SELECT 1 FROM processing_items pi
            WHERE pi.tenant_id = t.id AND pi.name = '定型'
              AND pi.deleted = 0 AND pi.status = 'active'
       )
       AND EXISTS (
           SELECT 1 FROM production_operation_definitions d
            WHERE d.tenant_id = t.id AND d.name = '定型' AND d.deleted = 0
       )
       AND NOT EXISTS (
           SELECT 1 FROM production_route_rules e
            WHERE e.tenant_id = t.id AND e.deleted = 0
              AND e.trigger_kind = 'processing_item'
              AND e.trigger_value = '定型'
              AND e.action = 'insert'
              AND e.operation = '定型'
       )
)
INSERT INTO production_route_rules
    (id, tenant_id, trigger_kind, trigger_value, position, action, operation,
     after_operation, priority, status)
SELECT rule_id, tenant_id, 'processing_item', '定型', NULL, 'insert', '定型',
       NULL, 300, 'active'
  FROM target
ON CONFLICT (id) DO NOTHING;

-- ④ 运行面条件真值源（conditions）——按同一业务键补齐（含已有规则但缺条件的租户）
INSERT INTO production_operation_conditions
    (id, tenant_id, operation_id, trigger_kind, processing_item_id, position,
     action, status, created_at, updated_at, deleted)
SELECT r.id, r.tenant_id, d.id, 'processing_item', pi.id, r.position,
       'insert', 'active', COALESCE(r.created_at, NOW()), NOW(), 0
  FROM production_route_rules r
  JOIN LATERAL (
        SELECT pi.id
          FROM processing_items pi
         WHERE pi.tenant_id = r.tenant_id AND pi.name = '定型'
           AND pi.deleted = 0 AND pi.status = 'active'
         ORDER BY pi.id
         LIMIT 1
       ) pi ON TRUE
  JOIN LATERAL (
        SELECT d.id
          FROM production_operation_definitions d
         WHERE d.tenant_id = r.tenant_id AND d.name = '定型' AND d.deleted = 0
         ORDER BY d.id
         LIMIT 1
       ) d ON TRUE
 WHERE r.deleted = 0
   AND r.status = 'active'
   AND r.trigger_kind = 'processing_item'
   AND r.trigger_value = '定型'
   AND r.action = 'insert'
   AND r.operation = '定型'
   AND NOT EXISTS (
       SELECT 1 FROM production_operation_conditions c
        WHERE c.tenant_id = r.tenant_id
          AND c.deleted = 0
          AND c.operation_id = d.id
          AND c.trigger_kind = 'processing_item'
          AND c.processing_item_id = pi.id
          AND c.action = 'insert'
          AND c.position IS NOT DISTINCT FROM r.position
   )
ON CONFLICT (id) DO NOTHING;

-- 终态护栏（fail-closed）：默认路线（JSONB 镜像 + 关系表）都不得再含定型。
DO $$
DECLARE unresolved INTEGER;
BEGIN
    SELECT
        (SELECT COUNT(*)
           FROM production_route_templates t
           CROSS JOIN LATERAL jsonb_array_elements_text(t.mainline) AS m(op)
          WHERE t.deleted = 0 AND t.is_default = TRUE AND m.op = '定型')
      + (SELECT COUNT(*)
           FROM production_route_template_operations o
           JOIN production_route_templates t ON t.id = o.route_id AND t.tenant_id = o.tenant_id
           JOIN production_operation_definitions d ON d.id = o.operation_id AND d.tenant_id = o.tenant_id
          WHERE t.deleted = 0 AND t.is_default = TRUE AND d.name = '定型')
      INTO unresolved;
    IF unresolved > 0 THEN
        RAISE EXCEPTION 'V255 终态核对失败：默认路线仍含 % 处定型（JSONB/关系表）', unresolved;
    END IF;
END $$;

COMMIT;
