-- V257 / issue #10390（用户 2026-12-22 裁定）：
-- 面料单（saleForm=布料 / order_kind=outbound）独立为**只有「裁剪」一道工序**的路线：
--   · 整卷 / 散剪一致（不出现 打包 / 出库 / 条件工序）；
--   · 面料单不消费任何条件工序规则（运行面 ProcessingRouteResolver / routing.py 同款；
--     本迁移只负责把存量默认数据收敛到与代码一致的终态）；
--   · 裁剪报满 ⇒ 作业单 completed（`completeAndMarkIfAllDone` 现有语义，无需改）。
--
-- 存量租户终态：
--   ① 含「布料」部位的路线模板：JSONB mainline 兼容镜像 → `["裁剪"]`；
--      关系化真值源 production_route_template_operations → 只留 `裁剪`（运行面读子表）；
--   ② 缺布料路线的租户补一条（否则 routeTemplateFor 返回 null ⇒ T2 回落窗帘默认路线）；
--   ③ issue #7523 的 `full_roll → 出库 / remove 裁剪` 规则退场（旧规则表 + 条件真值源软删）。
-- 幂等：UPDATE 天然幂等；INSERT 均 NOT EXISTS + ON CONFLICT DO NOTHING；DELETE 天然幂等。
-- 不追溯已实例化的历史工序行（生成时冻结）；不改成品帘路线 / 计件单价。
BEGIN;

-- ① JSONB 兼容镜像：含布料部位的路线模板主线收敛为 `["裁剪"]`
UPDATE production_route_templates t
   SET mainline = '["裁剪"]'::jsonb,
       updated_at = NOW()
 WHERE t.deleted = 0
   AND (
        (jsonb_typeof(t.positions) = 'array' AND t.positions ? '布料')
     OR EXISTS (
        SELECT 1 FROM production_route_template_positions p
         WHERE p.route_id = t.id AND p.tenant_id = t.tenant_id AND p.position = '布料'
     )
   )
   AND t.mainline IS DISTINCT FROM '["裁剪"]'::jsonb;

-- ② 关系化真值源：布料路线子表只留 `裁剪`（其余工序关系一律删除）
DELETE FROM production_route_template_operations o
 USING production_route_templates t
 WHERE o.route_id = t.id
   AND o.tenant_id = t.tenant_id
   AND t.deleted = 0
   AND (
        (jsonb_typeof(t.positions) = 'array' AND t.positions ? '布料')
     OR EXISTS (
        SELECT 1 FROM production_route_template_positions p
         WHERE p.route_id = t.id AND p.tenant_id = t.tenant_id AND p.position = '布料'
     )
   )
   AND o.operation_id NOT IN (
        SELECT d.id FROM production_operation_definitions d
         WHERE d.tenant_id = t.tenant_id AND d.name = '裁剪' AND d.deleted = 0
   );

-- ③ 关系化真值源：布料路线补 `裁剪`（有裁剪工序定义的租户）
INSERT INTO production_route_template_operations (tenant_id, route_id, operation_id)
SELECT t.tenant_id, t.id, d.id
  FROM production_route_templates t
  JOIN LATERAL (
        SELECT d.id
          FROM production_operation_definitions d
         WHERE d.tenant_id = t.tenant_id AND d.name = '裁剪' AND d.deleted = 0
         ORDER BY d.id
         LIMIT 1
       ) d ON TRUE
 WHERE t.deleted = 0
   AND (
        (jsonb_typeof(t.positions) = 'array' AND t.positions ? '布料')
     OR EXISTS (
        SELECT 1 FROM production_route_template_positions p
         WHERE p.route_id = t.id AND p.tenant_id = t.tenant_id AND p.position = '布料'
     )
   )
ON CONFLICT DO NOTHING;

-- ④ 关系化位置：JSONB 有布料但子表缺位置的，补上（运行面 routeTemplateFor 读子表）
INSERT INTO production_route_template_positions (tenant_id, route_id, position)
SELECT t.tenant_id, t.id, '布料'
  FROM production_route_templates t
 WHERE t.deleted = 0
   AND jsonb_typeof(t.positions) = 'array'
   AND t.positions ? '布料'
ON CONFLICT DO NOTHING;

-- ⑤ 缺布料路线的租户补一条 `布料工序路线`（mainline = ["裁剪"]）
INSERT INTO production_route_templates
    (id, tenant_id, name, is_default, positions, mainline, status, created_at, updated_at, deleted)
SELECT 'rt-v257-' || t.id, t.id, '布料工序路线', FALSE,
       '["布料"]'::jsonb, '["裁剪"]'::jsonb, 'active', NOW(), NOW(), 0
  FROM tenants t
 WHERE t.deleted = 0
   AND EXISTS (
        SELECT 1 FROM production_operation_definitions d
         WHERE d.tenant_id = t.id AND d.name = '裁剪' AND d.deleted = 0
   )
   AND NOT EXISTS (
        SELECT 1 FROM production_route_templates rt
         WHERE rt.tenant_id = t.id AND rt.deleted = 0 AND rt.status = 'active'
           AND (
                (jsonb_typeof(rt.positions) = 'array' AND rt.positions ? '布料')
             OR EXISTS (
                    SELECT 1 FROM production_route_template_positions p
                     WHERE p.route_id = rt.id AND p.tenant_id = rt.tenant_id AND p.position = '布料'
                )
           )
   )
   AND NOT EXISTS (
        SELECT 1 FROM production_route_templates same_name
         WHERE same_name.tenant_id = t.id AND same_name.name = '布料工序路线' AND same_name.deleted = 0
   )
ON CONFLICT DO NOTHING;

-- ⑥ 新补路线的位置 / 工序关系
INSERT INTO production_route_template_positions (tenant_id, route_id, position)
SELECT t.tenant_id, t.id, '布料'
  FROM production_route_templates t
 WHERE t.id LIKE 'rt-v257-%' AND t.deleted = 0
ON CONFLICT DO NOTHING;

INSERT INTO production_route_template_operations (tenant_id, route_id, operation_id)
SELECT t.tenant_id, t.id, d.id
  FROM production_route_templates t
  JOIN LATERAL (
        SELECT d.id
          FROM production_operation_definitions d
         WHERE d.tenant_id = t.tenant_id AND d.name = '裁剪' AND d.deleted = 0
         ORDER BY d.id
         LIMIT 1
       ) d ON TRUE
 WHERE t.id LIKE 'rt-v257-%' AND t.deleted = 0
ON CONFLICT DO NOTHING;

-- ⑦ issue #7523 售卖方式规则退场（旧规则镜像 + 条件真值源，按 V186 稳定 id 前缀）
UPDATE production_route_rules
   SET deleted = 1, status = 'disabled', updated_at = NOW()
 WHERE deleted = 0 AND id LIKE 'rr-v186-%';

UPDATE production_operation_conditions
   SET deleted = 1, status = 'disabled', updated_at = NOW()
 WHERE deleted = 0 AND id LIKE 'rr-v186-%';

-- 终态护栏（fail-closed）：任何活跃布料路线（关系面）都必须**恰好**只有 `裁剪` 一道工序。
DO $$
DECLARE unresolved INTEGER;
BEGIN
    SELECT COUNT(*)
      INTO unresolved
      FROM production_route_templates t
     WHERE t.deleted = 0
       AND t.status = 'active'
       AND EXISTS (
            SELECT 1 FROM production_route_template_positions p
             WHERE p.route_id = t.id AND p.tenant_id = t.tenant_id AND p.position = '布料'
       )
       -- 只在工序库里存在 `裁剪` 定义的租户上做终态核对：bootstrap 库（schema.sql 一次性建库）
       -- 尚未播种 production_operation_definitions，此时没有可收敛的「裁剪」目标（不能误判为违规）。
       AND EXISTS (
            SELECT 1 FROM production_operation_definitions d
             WHERE d.tenant_id = t.tenant_id AND d.name = '裁剪' AND d.deleted = 0
       )
       AND (
            (SELECT COUNT(*)
               FROM production_route_template_operations o
               JOIN production_operation_definitions d
                 ON d.id = o.operation_id AND d.tenant_id = o.tenant_id
              WHERE o.route_id = t.id AND o.tenant_id = t.tenant_id
                AND d.deleted = 0)
            <> 1
         OR NOT EXISTS (
            SELECT 1
              FROM production_route_template_operations o
              JOIN production_operation_definitions d
                ON d.id = o.operation_id AND d.tenant_id = o.tenant_id
             WHERE o.route_id = t.id AND o.tenant_id = t.tenant_id
               AND d.name = '裁剪' AND d.deleted = 0
            )
       );
    IF unresolved > 0 THEN
        RAISE EXCEPTION 'V257 终态核对失败：仍有 % 条活跃布料路线不是「仅裁剪」', unresolved;
    END IF;
END $$;

COMMIT;
