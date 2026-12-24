-- V261 / issue #10490：加工项目录新增「接高布带」（手选；勾选后按所选门幅推导 1 条 15cm 布带）
-- 存量租户补目录项；新租户由 ProcessingItemSeedService.CATALOG 播种。
BEGIN;

-- 没有「加工费」分类的租户先补一个（category_id NOT NULL）
INSERT INTO processing_categories (id, tenant_id, name, sort_order, status)
SELECT 'pc-v261-' || t.id, t.id, '加工费', 10, 'active'
  FROM tenants t
 WHERE t.deleted = 0
   AND NOT EXISTS (
       SELECT 1 FROM processing_categories c
        WHERE c.tenant_id = t.id AND c.name = '加工费' AND c.deleted = 0)
ON CONFLICT (id) DO NOTHING;

INSERT INTO processing_items
    (id, tenant_id, name, category_id, unit, description, craft_hint, status)
SELECT 'pi-v261-' || t.id,
       t.id,
       '接高布带',
       COALESCE(
           (SELECT c.id FROM processing_categories c
             WHERE c.tenant_id = t.id AND c.name = '加工费' AND c.deleted = 0
             ORDER BY c.sort_order, c.id LIMIT 1),
           'pc-v261-' || t.id
       ),
       '片',
       '手选加工项（勾选后自动取可接高布带门幅并推导）',
       NULL,
       'active'
  FROM tenants t
 WHERE t.deleted = 0
   AND NOT EXISTS (
       SELECT 1 FROM processing_items e
        WHERE e.tenant_id = t.id AND e.name = '接高布带' AND e.deleted = 0)
ON CONFLICT (id) DO NOTHING;

COMMIT;
