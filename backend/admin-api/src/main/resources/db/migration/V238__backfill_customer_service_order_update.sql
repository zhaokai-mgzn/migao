-- 岗位默认权限的**存量回填**：客服（customer_service）补写码 `order:update`（issue #9893）
--
-- ## 一句话
--   人类 2026-12-15 裁定（逐字「这个不应该做权限拦截才对」，并在追问中选定「B 给客服补 order:update」）：
--   **确认收款**是客服本职 ⇒ 客服岗位补 `order:update`。本迁移把这一个码**幂等**地补给
--   **已有租户**的内置「客服」岗位（新租户由 `RegistrationService` 的种子路径落库）。
--
-- ## 为什么是「确认收款」这一个动作
--   端点 `PUT /api/admin/orders/{id}/payment`（`OrderController.confirmPayment`）自 issue #5246
--   起要求的生效码 = `order:update`；生产现场 kefu5（客服）点「收款 / 确认付款」⇒ 403
--   「没有权限执行此操作」。改前该码只授给 `admin`（`*`）与 `operator` ⇒ 客服必 403。
--   同岗位已持 `order:refund`（#5988「客服处理售后 = 本职」）⇒ 「能退款、不能确认收款」的不对称。
--
-- ## 🔴 回填口径（PR body 必须复述的一条）
--   本迁移**无租户过滤** —— `roles` 表按租户各存一行岗位，语句以 `r.code = 'customer_service'`
--   为谓词、`JOIN permissions p ON p.tenant_id = r.tenant_id` 取该租户自己的码行 ⇒
--   **对数据库中每一个存在该岗位的租户生效（存量租户一起回填）**。
--   `roles` / `permissions` 均带 `deleted = 0` 过滤 ⇒ 不复活软删行。
--
-- ## 为什么必须回填（不能只改种子）
--   岗位默认权限有**四处真值源**（回退 switch / 清单 `roles.seed` / 注册种子 / 存量迁移）：
--   只改前三处 ⇒ **存量租户**的内置岗位拿不到新码 = 「新租户有、老租户没有」的经典漂移。
--   本迁移是第 ④ 处的物化（V145 已应用 ⇒ 按「迁移一旦应用即不可变」不复用它的版本号）；
--   四处**逐值一致**由 `tests/unit_ci_workflows/test_position_default_permissions.py` 逐码穷举守着。
--
-- ## 幂等（`MigrationRunner` 硬要求）
--   `ON CONFLICT (role_id, permission_id) DO NOTHING`（与 V124 / V125 / V137 / V145 同款）——
--   只 INSERT，不改 / 不删既有行 ⇒ **第二遍 0 行**。
--   🔴 「不清空后重加」是**有意**的：岗位权限页允许管理员按租户手工增减（`Deleted` 软删），
--   删了再加会把租户的手工配置**静默复位**（设计 §2.9：快照是最终权限，回填 = 静默改授权）。
--
-- ## 停止条件（fail-closed）
--   终态对账：`(customer_service, order:update)` 在本迁移跑完后必须每个租户都有 `role_permissions` 行，
--   否则 `RAISE EXCEPTION` 回滚（不硬推「部分回填」的库）。
--
-- ## 边界（照实登记）
--   ① **不**回填 `users.permissions` 快照（设计 §2.9：员工级快照按设计与岗位脱钩，
--      回填 = 静默改授权）⇒ 持快照的存量员工**不受本迁移影响**，需租户在员工页手工调整；
--   ② **不**改 `roles` 行（客服岗位在 V29 / V137 已建行，本迁移只补授权）⇒
--      没有 `roles` 行的租户**不**被本迁移波及（缺岗位行是另一件事，不在此处静默补）；
--   ③ 🔴 **权限目录里缺该码的租户（JOIN 空集）⇒ 该对授不进去，且终态对账看不见它**（`JOIN
--      permissions p` 收窄成空集 ⇒ `missing_links` 不会计这一对）。本迁移**不**据此回滚整个部署
--      （那会让一个历史租户的目录缺行挡住所有租户上线），改为在终态对账里**显式报数**（RAISE NOTICE），
--      操作员据读数判断该租户是否需要先懒补种目录再人工补授权。
--      ⚠️ 本条**订正了** V145 同段注释的说法（原文称会「报红回滚」，实测不会 —— 本条以实测为准）。

BEGIN;

-- ── 客服（customer_service）：补本职写码 `order:update`（确认收款 = 客服本职，issue #9893）──
INSERT INTO role_permissions (id, tenant_id, role_id, permission_id, created_at, deleted)
SELECT gen_random_uuid()::text, r.tenant_id, r.id, p.id, NOW(), 0
FROM roles r
JOIN permissions p ON p.tenant_id = r.tenant_id
WHERE r.code = 'customer_service' AND r.deleted = 0
  AND p.code IN ('order:update')
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- ══════════════════════════════════════════════════════════════════════════════════════
-- 终态对账（缺授权行 ⇒ 回滚，不硬推）
-- ══════════════════════════════════════════════════════════════════════════════════════
DO $$
DECLARE
    missing_links INTEGER;
    catalog_gaps INTEGER;
BEGIN
    SELECT COUNT(*) INTO missing_links
      FROM tenants t
      JOIN roles r ON r.tenant_id = t.id AND r.deleted = 0
      JOIN permissions p ON p.tenant_id = t.id AND p.deleted = 0
      JOIN (VALUES
        ('customer_service', 'order:update')
      ) AS want(role_code, perm_code) ON want.role_code = r.code AND want.perm_code = p.code
     WHERE NOT EXISTS (
            SELECT 1 FROM role_permissions rp
             WHERE rp.role_id = r.id AND rp.permission_id = p.id AND rp.deleted = 0
       );
    IF missing_links > 0 THEN
        RAISE EXCEPTION 'V238 终态对账失败：仍有 % 对 (岗位, 码) 没有 role_permissions 行 —— 回滚本迁移', missing_links;
    END IF;
    -- 目录缺该码的租户：本迁移对它们「授不进去」（JOIN 空集）⇒ 显式报数，不静默放过
    SELECT COUNT(*) INTO catalog_gaps
      FROM tenants t
      JOIN roles r ON r.tenant_id = t.id AND r.deleted = 0
     WHERE r.code = 'customer_service'
       AND NOT EXISTS (
            SELECT 1 FROM permissions p
             WHERE p.tenant_id = t.id AND p.code = 'order:update' AND p.deleted = 0
       );
    IF catalog_gaps > 0 THEN
        RAISE NOTICE 'V238 提示：% 个租户的权限目录里没有 order:update ⇒ 本迁移对它们未授码（需目录懒补种后人工补授权）', catalog_gaps;
    END IF;
    RAISE NOTICE 'V238 终态对账通过：客服的 order:update 已回填（存量租户）';
END $$;

COMMIT;
