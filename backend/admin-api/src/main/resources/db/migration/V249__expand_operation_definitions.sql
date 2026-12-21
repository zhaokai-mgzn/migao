-- V249 / issue #10174（总单 #10172，P1a）：生产配置域重构的 **expand（只增不改）**。
--
-- 一句话：建「一租户一道逻辑工序一行」的工序定义表 + 版本账，并从旧 `production_operations`
-- （按部位分设的变体名）与旧 `production_operation_positions`（逻辑名 × 部位矩阵）回填。
-- 旧的运行面本包**一字不读**：这里只是先把新真值源建出来，切换在 P1b 单独做。
--
-- 口径（与 `docs/design/production-config-domain-refactor.md` 一致）：
--   · 一道逻辑工序一行，name 不再带 `-布` / `-纱` 等部位后缀，也不再存 position；
--   · 单价只有一个真值源，放在 definition.unit_price；可空 ⇒ **NULL = 未定价，0 = 明确定价 0 元**；
--   · 旧 `production_operation_positions` 的当前读面口径 = `collapseToLogical`（applicable 优先 →
--     布帘优先 → position C 序 → id C 序），本迁移逐档照做并**保留 NULL**，不回落工序库行价；
--   · 旧 `production_operations` 只读，不改一行；业务表的唯一可写面 = 新增两张表。
--
-- 幂等：IF NOT EXISTS + ON CONFLICT DO NOTHING + 版本行 NOT EXISTS；迁移可重复执行。
BEGIN;

-- 逻辑名映射：与 ProductionOperationQueryService#logicalNamePairs()（35 条）
-- + #withSheerVariants（4 条）逐条一致；守卫 = test_production_operation_definitions_migration。
-- 内联在 INSERT 与收尾自证两处，改一处必须同步另一处（守卫会比较两处的集合）。
CREATE TABLE IF NOT EXISTS production_operation_definitions (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(64) NOT NULL,
    group_name VARCHAR(16) NOT NULL DEFAULT '其他',
    unit VARCHAR(16) NOT NULL DEFAULT '米',
    scope VARCHAR(16) NOT NULL DEFAULT 'position',
    unit_price NUMERIC(10,2),
    is_start_marker BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 0,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    source VARCHAR(16),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT ck_production_operation_definitions_unit_price
        CHECK (unit_price IS NULL OR unit_price >= 0),
    CONSTRAINT ck_production_operation_definitions_status
        CHECK (status IN ('active', 'disabled')),
    CONSTRAINT ck_production_operation_definitions_scope
        CHECK (scope IN ('position', 'set'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_production_operation_definitions_tenant_name
    ON production_operation_definitions (tenant_id, name)
    WHERE deleted = 0;
CREATE INDEX IF NOT EXISTS idx_production_operation_definitions_tenant_status
    ON production_operation_definitions (tenant_id, status);

CREATE TABLE IF NOT EXISTS production_operation_definition_versions (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    operation_id VARCHAR(64) NOT NULL REFERENCES production_operation_definitions(id),
    name VARCHAR(64) NOT NULL,
    group_name VARCHAR(16) NOT NULL DEFAULT '其他',
    unit VARCHAR(16) NOT NULL DEFAULT '米',
    scope VARCHAR(16) NOT NULL DEFAULT 'position',
    unit_price NUMERIC(10,2),
    is_start_marker BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 0,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    source VARCHAR(16),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_operation_def_versions_operation
    ON production_operation_definition_versions (operation_id, created_at DESC)
    WHERE deleted = 0;

-- 逻辑工序集合 + 当前读面价（同一段里取代表行 + 矩阵塌缩，四档顺序与 Java 逐档同序）。
INSERT INTO production_operation_definitions
    (id, tenant_id, name, group_name, unit, scope, unit_price,
     is_start_marker, sort_order, status, source, created_at, updated_at)
SELECT 'od-' || d.tenant_id || '-' || substr(md5(d.name), 1, 24),
       d.tenant_id, d.name, d.group_name, d.unit, d.scope,
       p.unit_price, d.is_start_marker, d.sort_order, d.status, d.source,
       d.created_at, d.updated_at
FROM (
    SELECT tenant_id, logical_name AS name, group_name, unit, scope,
           is_start_marker, sort_order,
           CASE WHEN status = 'active' THEN 'active' ELSE 'disabled' END AS status,
           source, created_at, updated_at,
           ROW_NUMBER() OVER (
               PARTITION BY tenant_id, logical_name
               ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END,
                        CASE WHEN position = '布帘' THEN 0 ELSE 1 END,
                        CASE WHEN name = logical_name THEN 0 ELSE 1 END,
                        CASE WHEN position IS NOT NULL THEN 0 ELSE 1 END,
                        id COLLATE "C"
           ) AS rn
    FROM (
        SELECT o.*, COALESCE(m.logical_name, o.name) AS logical_name
        FROM production_operations o
        LEFT JOIN (
            VALUES
    ('精裁-布', '精裁'),
    ('精裁-纱', '精裁'),
    ('裁剪-布', '裁剪'),
    ('裁剪-纱', '裁剪'),
    ('布三边', '三边'),
    ('纱三边', '三边'),
    ('韩褶-布', '韩褶'),
    ('韩褶-纱', '韩褶'),
    ('上车布-布', '上车布'),
    ('上车布-纱', '上车布'),
    ('打孔-布', '打孔'),
    ('打孔-纱', '打孔'),
    ('拼1次-布', '拼1次'),
    ('拼2次-布', '拼2次'),
    ('拼3次-布', '拼3次'),
    ('花边-布', '花边'),
    ('铅坠-布', '铅坠'),
    ('接高-布', '接高'),
    ('帘头制作', '帘头制作'),
    ('熨烫-布', '熨烫'),
    ('定型-布', '定型'),
    ('复烫-布', '复烫'),
    ('布帘车被', '车被'),
    ('外帘打卷', '外帘打卷'),
    ('外帘装袋', '外帘装袋'),
    ('质检', '质检'),
    ('外帘发货', '外帘发货'),
    ('绑带-布', '绑带'),
    ('抱枕', '抱枕'),
    ('腰靠垫', '腰靠垫'),
    ('绑带-纱', '绑带'),
    ('logo条-布', 'logo条'),
    ('立边-布', '立边'),
    ('扣环-布', '扣环'),
    ('防翘扣-布', '防翘扣'),
    ('熨烫-纱', '熨烫'),
    ('定型-纱', '定型'),
    ('复烫-纱', '复烫'),
    ('车被-纱', '车被')
        ) AS m(variant, logical_name) ON m.variant = o.name
        WHERE o.deleted = 0
    ) ops
) d
LEFT JOIN (
    SELECT tenant_id, logical_name, unit_price
    FROM (
        SELECT p.*,
               ROW_NUMBER() OVER (
                   PARTITION BY tenant_id, logical_name
                   ORDER BY CASE WHEN applicable IS TRUE THEN 0 ELSE 1 END,
                            CASE WHEN position = '布帘' THEN 0 ELSE 1 END,
                            COALESCE(position, '') COLLATE "C",
                            COALESCE(id, '') COLLATE "C"
               ) AS rn
        FROM production_operation_positions p
        WHERE p.deleted = 0
          AND p.status = 'active'
    ) price_rows
    WHERE rn = 1
) p
  ON p.tenant_id = d.tenant_id
 AND p.logical_name = d.name
WHERE d.rn = 1
ON CONFLICT DO NOTHING;

-- 初始版本行：每个定义恰一条（重复执行 no-op；不覆盖已有的版本账）。
INSERT INTO production_operation_definition_versions
    (id, tenant_id, operation_id, name, group_name, unit, scope, unit_price,
     is_start_marker, sort_order, status, source, created_at)
SELECT 'odv-' || d.tenant_id || '-' || substr(md5(d.name), 1, 24),
       d.tenant_id, d.id, d.name, d.group_name, d.unit, d.scope, d.unit_price,
       d.is_start_marker, d.sort_order, d.status, d.source, NOW()
FROM production_operation_definitions d
WHERE d.deleted = 0
  AND NOT EXISTS (
      SELECT 1
      FROM production_operation_definition_versions v
      WHERE v.operation_id = d.id
        AND v.deleted = 0
  )
ON CONFLICT DO NOTHING;

-- 收尾自证：每个活跃/停用旧工序的逻辑名都必须有定义行（不静默丢工序）。
DO $$
DECLARE
    missing integer;
BEGIN
    SELECT count(*) INTO missing
    FROM (
        SELECT DISTINCT o.tenant_id, COALESCE(m.logical_name, o.name) AS logical_name
        FROM production_operations o
        LEFT JOIN (
            VALUES
    ('精裁-布', '精裁'),
    ('精裁-纱', '精裁'),
    ('裁剪-布', '裁剪'),
    ('裁剪-纱', '裁剪'),
    ('布三边', '三边'),
    ('纱三边', '三边'),
    ('韩褶-布', '韩褶'),
    ('韩褶-纱', '韩褶'),
    ('上车布-布', '上车布'),
    ('上车布-纱', '上车布'),
    ('打孔-布', '打孔'),
    ('打孔-纱', '打孔'),
    ('拼1次-布', '拼1次'),
    ('拼2次-布', '拼2次'),
    ('拼3次-布', '拼3次'),
    ('花边-布', '花边'),
    ('铅坠-布', '铅坠'),
    ('接高-布', '接高'),
    ('帘头制作', '帘头制作'),
    ('熨烫-布', '熨烫'),
    ('定型-布', '定型'),
    ('复烫-布', '复烫'),
    ('布帘车被', '车被'),
    ('外帘打卷', '外帘打卷'),
    ('外帘装袋', '外帘装袋'),
    ('质检', '质检'),
    ('外帘发货', '外帘发货'),
    ('绑带-布', '绑带'),
    ('抱枕', '抱枕'),
    ('腰靠垫', '腰靠垫'),
    ('绑带-纱', '绑带'),
    ('logo条-布', 'logo条'),
    ('立边-布', '立边'),
    ('扣环-布', '扣环'),
    ('防翘扣-布', '防翘扣'),
    ('熨烫-纱', '熨烫'),
    ('定型-纱', '定型'),
    ('复烫-纱', '复烫'),
    ('车被-纱', '车被')
        ) AS m(variant, logical_name) ON m.variant = o.name
        WHERE o.deleted = 0
    ) expected
    LEFT JOIN production_operation_definitions x
           ON x.tenant_id = expected.tenant_id
          AND x.name = expected.logical_name
          AND x.deleted = 0
    WHERE x.id IS NULL;
    IF missing > 0 THEN
        RAISE EXCEPTION 'V249 未落地：% 道旧工序的逻辑名没有对应的工序定义', missing;
    END IF;
END $$;

COMMIT;
