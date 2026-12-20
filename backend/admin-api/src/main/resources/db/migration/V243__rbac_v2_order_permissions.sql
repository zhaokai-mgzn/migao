-- RBAC v2（issue #10023）P4：订单模块两态权限的**存量回填**
--
-- ## 一句话
--   订单读码收敛为 `order:view`、写码收敛为 `order:manage`：
--   · 目录里补 `order:view` / `order:manage` 两行；
--   · 内置岗位默认权限：客服 / 运营 / 销售 → `order:manage`，财务 → `order:view`；
--   · **不重写任何 `users.permissions` 快照**（R3：新模型只对新账号生效；存量快照经端点 legacy 兼容继续可用）。
--   旧码 `order:list` / `order:detail` / `order:create` / `order:update` / `order:refund` 保留（grantable + legacy）。
--
-- ## 幂等
--   · `permissions`：`WHERE NOT EXISTS (同租户同码)`；
--   · `role_permissions`：`ON CONFLICT (role_id, permission_id) DO NOTHING`；
--   · 只 INSERT、不 DELETE / 不 UPDATE ⇒ 第二遍 0 行。
--
-- ## 边界
--   · 只补**新码**，不删旧码的 role_permissions 行（管理员可能已按租户手工配置；旧码仍作 legacy）；
--   · 目录缺该码的租户由本迁移的 ① 补齐（先插目录再授权）。

BEGIN;

-- ① 权限目录（每个租户各插一行；缺则补）
INSERT INTO permissions (id, tenant_id, name, code, resource_type, action, description, status, created_at, updated_at, deleted)
SELECT gen_random_uuid()::text, t.id, v.name, v.code, 'order', v.action, v.description, 'active', NOW(), NOW(), 0
FROM tenants t
CROSS JOIN (VALUES
    ('订单查看', 'order:view',   'view',   '查看订单（RBAC v2 读码）'),
    ('订单管理', 'order:manage', 'manage', '订单全部写操作：建单/改单/退款/删除/确认收款（RBAC v2 写码）')
) AS v(name, code, action, description)
WHERE NOT EXISTS (SELECT 1 FROM permissions p WHERE p.tenant_id = t.id AND p.code = v.code);

-- ② 岗位默认权限：客服 / 运营 / 销售 → order:manage；财务 → order:view
INSERT INTO role_permissions (id, tenant_id, role_id, permission_id, created_at, deleted)
SELECT gen_random_uuid()::text, r.tenant_id, r.id, p.id, NOW(), 0
FROM roles r
JOIN permissions p ON p.tenant_id = r.tenant_id AND p.code = 'order:manage'
WHERE r.code IN ('admin', 'customer_service', 'operator', 'sales') AND r.deleted = 0
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (id, tenant_id, role_id, permission_id, created_at, deleted)
SELECT gen_random_uuid()::text, r.tenant_id, r.id, p.id, NOW(), 0
FROM roles r
JOIN permissions p ON p.tenant_id = r.tenant_id AND p.code = 'order:view'
WHERE r.code IN ('admin', 'finance') AND r.deleted = 0
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- ③ 终态对账（缺链接 ⇒ 回滚）
DO $$
DECLARE
    missing_links INTEGER;
BEGIN
    SELECT COUNT(*) INTO missing_links
      FROM tenants t
      JOIN roles r ON r.tenant_id = t.id AND r.deleted = 0
      JOIN permissions p ON p.tenant_id = t.id AND p.deleted = 0
      JOIN (VALUES
        ('customer_service', 'order:manage'),
        ('operator', 'order:manage'),
        ('sales', 'order:manage'),
        ('finance', 'order:view')
      ) AS want(role_code, perm_code) ON want.role_code = r.code AND want.perm_code = p.code
     WHERE NOT EXISTS (
            SELECT 1 FROM role_permissions rp
             WHERE rp.role_id = r.id AND rp.permission_id = p.id AND rp.deleted = 0
       );
    IF missing_links > 0 THEN
        RAISE EXCEPTION 'V243 终态对账失败：仍有 % 对 (岗位, 码) 没有 role_permissions 行 —— 回滚本迁移', missing_links;
    END IF;
END $$;

COMMIT;
