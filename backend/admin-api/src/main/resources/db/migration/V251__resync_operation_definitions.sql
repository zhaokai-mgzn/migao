-- V251 / issue #10181（总单 #10172）：V249 之后的**幂等再同步**（纯数据，不改表）。
--
-- 为什么需要它：V249 在 P1a 落地时只回填「当时已存在的租户」；若在 P1a 与 P1b 之间
-- 新建了租户（P1a 代码尚不写定义表），该租户的旧工序 / 矩阵已有、定义却没有；V249 不会重跑。
-- 本迁移把同一份回填**再跑一遍**（只补缺，不覆盖既有定义；定义 id 由租户 + 逻辑名确定，
-- ON CONFLICT DO NOTHING 幂等），并补初始版本行。新租户种子在 P1b 已改为直接 ensureDefinitions；
-- 本迁移只负责抹平部署窗口里的存量缺口。
--
-- 映射与 V249 / ProductionOperationQueryService#logicalNamePairs()+withSheerVariants 逐条一致。
-- bootstrap 路径已由 V249 + P1b 种子承担；本文件可重复执行。
BEGIN;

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
