-- V253 / issue #10207（总单 #10172 / P2b）：路线模板子表 + processing_items.craft_id（expand，只增）。
--
-- 目标：路线模板的 mainline / positions 从 JSONB 迁到关系表（无序集合，无 seq）；
-- 加工项的 craft_hint 名 → craft_id 引用。旧 JSONB / craft_hint 过渡期保留为兼容镜像，P3 清。
-- 未解析的工序名 / 工艺名 fail-closed（DO 块），不静默丢配置。
BEGIN;

CREATE TABLE IF NOT EXISTS production_route_template_operations (
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    route_id VARCHAR(64) NOT NULL REFERENCES production_route_templates(id),
    operation_id VARCHAR(64) NOT NULL REFERENCES production_operation_definitions(id),
    PRIMARY KEY (route_id, operation_id)
);
CREATE INDEX IF NOT EXISTS idx_route_template_operations_operation
    ON production_route_template_operations (operation_id);

CREATE TABLE IF NOT EXISTS production_route_template_positions (
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    route_id VARCHAR(64) NOT NULL REFERENCES production_route_templates(id),
    position VARCHAR(32) NOT NULL,
    PRIMARY KEY (route_id, position)
);

ALTER TABLE processing_items
    ADD COLUMN IF NOT EXISTS craft_id VARCHAR(64) REFERENCES production_crafts(id);
CREATE INDEX IF NOT EXISTS idx_processing_items_craft
    ON processing_items (tenant_id, craft_id)
    WHERE craft_id IS NOT NULL;

-- 加工项 craft_hint 可能是词表里没有的工艺名（如种子「打孔/韩褶/穿杆/平幔」在部分租户只有默认韩褶）；
-- 补非默认活跃工艺（稳定 id，与 V252 同式）后再回填 craft_id。
INSERT INTO production_crafts (id, tenant_id, name, is_default, status, created_at, updated_at, deleted)
SELECT 'pc-v253-' || md5(pi.tenant_id::text || '|' || pi.craft_hint),
       pi.tenant_id, pi.craft_hint, FALSE, 'active', NOW(), NOW(), 0
  FROM processing_items pi
 WHERE pi.deleted = 0 AND NULLIF(BTRIM(pi.craft_hint), '') IS NOT NULL
   AND NOT EXISTS (
       SELECT 1 FROM production_crafts c
        WHERE c.tenant_id = pi.tenant_id AND c.name = pi.craft_hint AND c.deleted = 0
   )
 GROUP BY pi.tenant_id, pi.craft_hint
ON CONFLICT (id) DO NOTHING;

UPDATE processing_items pi
   SET craft_id = c.id
  FROM production_crafts c
 WHERE pi.craft_hint IS NOT NULL AND BTRIM(pi.craft_hint) <> ''
   AND pi.craft_id IS NULL
   AND c.tenant_id = pi.tenant_id AND c.name = pi.craft_hint AND c.deleted = 0;

-- 路线模板主线（JSONB 数组）→ 定义 id；旧模板只 SELECT，不改 JSONB。
INSERT INTO production_route_template_operations (tenant_id, route_id, operation_id)
SELECT t.tenant_id, t.id, d.id
  FROM production_route_templates t
  CROSS JOIN LATERAL jsonb_array_elements_text(t.mainline) AS m(op)
  JOIN production_operation_definitions d
    ON d.tenant_id = t.tenant_id AND d.name = m.op
 WHERE t.deleted = 0
ON CONFLICT (route_id, operation_id) DO NOTHING;

INSERT INTO production_route_template_positions (tenant_id, route_id, position)
SELECT t.tenant_id, t.id, p.position
  FROM production_route_templates t
  CROSS JOIN LATERAL jsonb_array_elements_text(t.positions) AS p(position)
 WHERE t.deleted = 0 AND NULLIF(BTRIM(p.position), '') IS NOT NULL
ON CONFLICT (route_id, position) DO NOTHING;

-- fail-closed：主线里存在解析不到工序定义的项，或 craft_hint 仍无 craft_id ⇒ 中止迁移。
DO $$
DECLARE unresolved INTEGER;
BEGIN
    SELECT
        (SELECT COUNT(*) FROM production_route_templates t
           CROSS JOIN LATERAL jsonb_array_elements_text(t.mainline) AS m(op)
           LEFT JOIN production_operation_definitions d
             ON d.tenant_id = t.tenant_id AND d.name = m.op
          WHERE t.deleted = 0 AND d.id IS NULL)
      + (SELECT COUNT(*) FROM processing_items pi
          WHERE pi.deleted = 0 AND NULLIF(BTRIM(pi.craft_hint), '') IS NOT NULL
            AND pi.craft_id IS NULL)
      INTO unresolved;
    IF unresolved > 0 THEN
        RAISE EXCEPTION 'V253 路线模板/加工项回填未解析：% 项（见 production_route_templates.mainline / processing_items.craft_hint）', unresolved;
    END IF;
END $$;

COMMIT;
