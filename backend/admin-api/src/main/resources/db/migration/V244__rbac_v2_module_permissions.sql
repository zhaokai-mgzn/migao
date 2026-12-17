-- RBAC v2（issue #10023）：其余模块两态权限的**存量回填**
--
-- 新增码：product:view, product:manage, customer:manage, inbound:manage, production:manage, finance:manage, employee:view, employee:manage, agent:session:view, after_sales:manage。
-- ① 目录：每个租户补这 10 个码（缺则插）；② 岗位默认：按 `rbac/manifest.json#roles.seed` 补到内置岗位 + admin；
-- ③ 不重写任何 `users.permissions` 快照（R3）。
-- 幂等：permissions 用 NOT EXISTS；role_permissions 用 ON CONFLICT DO NOTHING；只 INSERT。

BEGIN;

INSERT INTO permissions (id, tenant_id, name, code, resource_type, action, description, status, created_at, updated_at, deleted)
SELECT gen_random_uuid()::text, t.id, v.name, v.code, v.resource_type, v.action, v.description, 'active', NOW(), NOW(), 0
FROM tenants t
CROSS JOIN (VALUES
    ('商品查看', 'product:view', 'product', 'view', '查看商品列表与详情（只读）'),
    ('商品管理', 'product:manage', 'product', 'manage', '商品全部写操作（建品/分类/上下架/导入/删除）'),
    ('客户维护', 'customer:manage', 'customer', 'manage', '客户创建与维护（全部写操作）'),
    ('入库单操作', 'inbound:manage', 'inbound', 'manage', '入库/出库/采购/盘点/调拨全部写操作'),
    ('生产执行', 'production:manage', 'production', 'manage', '建加工单/报工/打印/发货（全部写操作）'),
    ('财务操作', 'finance:manage', 'finance', 'manage', '记账/收款/付款/审批全部写操作'),
    ('员工列表', 'employee:view', 'employee', 'view', '查看员工列表（只读）'),
    ('员工管理', 'employee:manage', 'employee', 'manage', '员工创建/编辑/重置密码/停用（全部写操作）'),
    ('会话监控', 'agent:session:view', 'agent-session', 'view', '查看会话列表与详情（只读）'),
    ('售后操作', 'after_sales:manage', 'after-sales', 'manage', '售后工单建单/改状态/退款（全部写操作）')
) AS v(name, code, resource_type, action, description)
WHERE NOT EXISTS (SELECT 1 FROM permissions p WHERE p.tenant_id = t.id AND p.code = v.code);

INSERT INTO role_permissions (id, tenant_id, role_id, permission_id, created_at, deleted)
SELECT gen_random_uuid()::text, r.tenant_id, r.id, p.id, NOW(), 0
FROM roles r
JOIN permissions p ON p.tenant_id = r.tenant_id
WHERE r.code = 'customer_service' AND r.deleted = 0 AND p.code IN ('product:manage', 'product:view', 'after_sales:manage', 'agent:session:view', 'production:manage')
ON CONFLICT (role_id, permission_id) DO NOTHING;
INSERT INTO role_permissions (id, tenant_id, role_id, permission_id, created_at, deleted)
SELECT gen_random_uuid()::text, r.tenant_id, r.id, p.id, NOW(), 0
FROM roles r
JOIN permissions p ON p.tenant_id = r.tenant_id
WHERE r.code = 'operator' AND r.deleted = 0 AND p.code IN ('product:view', 'product:manage', 'customer:manage', 'inbound:manage', 'production:manage', 'finance:manage', 'employee:view', 'agent:session:view', 'after_sales:manage')
ON CONFLICT (role_id, permission_id) DO NOTHING;
INSERT INTO role_permissions (id, tenant_id, role_id, permission_id, created_at, deleted)
SELECT gen_random_uuid()::text, r.tenant_id, r.id, p.id, NOW(), 0
FROM roles r
JOIN permissions p ON p.tenant_id = r.tenant_id
WHERE r.code = 'sales' AND r.deleted = 0 AND p.code IN ('product:view', 'production:manage')
ON CONFLICT (role_id, permission_id) DO NOTHING;
INSERT INTO role_permissions (id, tenant_id, role_id, permission_id, created_at, deleted)
SELECT gen_random_uuid()::text, r.tenant_id, r.id, p.id, NOW(), 0
FROM roles r
JOIN permissions p ON p.tenant_id = r.tenant_id
WHERE r.code = 'finance' AND r.deleted = 0 AND p.code IN ('production:manage', 'finance:manage')
ON CONFLICT (role_id, permission_id) DO NOTHING;
INSERT INTO role_permissions (id, tenant_id, role_id, permission_id, created_at, deleted)
SELECT gen_random_uuid()::text, r.tenant_id, r.id, p.id, NOW(), 0
FROM roles r
JOIN permissions p ON p.tenant_id = r.tenant_id
WHERE r.code = 'product_manager' AND r.deleted = 0 AND p.code IN ('product:view', 'product:manage')
ON CONFLICT (role_id, permission_id) DO NOTHING;
INSERT INTO role_permissions (id, tenant_id, role_id, permission_id, created_at, deleted)
SELECT gen_random_uuid()::text, r.tenant_id, r.id, p.id, NOW(), 0
FROM roles r
JOIN permissions p ON p.tenant_id = r.tenant_id
WHERE r.code = 'knowledge_editor' AND r.deleted = 0 AND p.code IN ('product:view')
ON CONFLICT (role_id, permission_id) DO NOTHING;
INSERT INTO role_permissions (id, tenant_id, role_id, permission_id, created_at, deleted)
SELECT gen_random_uuid()::text, r.tenant_id, r.id, p.id, NOW(), 0
FROM roles r
JOIN permissions p ON p.tenant_id = r.tenant_id
WHERE r.code = 'admin' AND r.deleted = 0 AND p.code IN ('after_sales:manage', 'agent:session:view', 'customer:manage', 'employee:manage', 'employee:view', 'finance:manage', 'inbound:manage', 'product:manage', 'product:view', 'production:manage')
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE
    missing_links INTEGER;
BEGIN
    SELECT COUNT(*) INTO missing_links
      FROM tenants t
      JOIN roles r ON r.tenant_id = t.id AND r.deleted = 0
      JOIN permissions p ON p.tenant_id = t.id AND p.deleted = 0
      JOIN (VALUES
        ('customer_service', 'product:manage'),
        ('customer_service', 'product:view'),
        ('customer_service', 'after_sales:manage'),
        ('customer_service', 'agent:session:view'),
        ('customer_service', 'production:manage'),
        ('operator', 'product:view'),
        ('operator', 'product:manage'),
        ('operator', 'customer:manage'),
        ('operator', 'inbound:manage'),
        ('operator', 'production:manage'),
        ('operator', 'finance:manage'),
        ('operator', 'employee:view'),
        ('operator', 'agent:session:view'),
        ('operator', 'after_sales:manage'),
        ('sales', 'product:view'),
        ('sales', 'production:manage'),
        ('finance', 'production:manage'),
        ('finance', 'finance:manage'),
        ('product_manager', 'product:view'),
        ('product_manager', 'product:manage'),
        ('knowledge_editor', 'product:view'),
        ('admin', 'after_sales:manage'),
        ('admin', 'agent:session:view'),
        ('admin', 'customer:manage'),
        ('admin', 'employee:manage'),
        ('admin', 'employee:view'),
        ('admin', 'finance:manage'),
        ('admin', 'inbound:manage'),
        ('admin', 'product:manage'),
        ('admin', 'product:view'),
        ('admin', 'production:manage'),
      ) AS want(role_code, perm_code) ON want.role_code = r.code AND want.perm_code = p.code
     WHERE NOT EXISTS (
            SELECT 1 FROM role_permissions rp
             WHERE rp.role_id = r.id AND rp.permission_id = p.id AND rp.deleted = 0
       );
    IF missing_links > 0 THEN
        RAISE EXCEPTION 'V244 终态对账失败：仍有 % 对 (岗位, 码) 没有 role_permissions 行 —— 回滚本迁移', missing_links;
    END IF;
END $$;

COMMIT;
