-- V241__rename_b_end_permission_display_name.sql
--
-- 背景（issue #9993，用户 2026-12-16 逐字）：
--   「除了小程序暂时不动外，当前项目所有叫观星台的地方都需要改成生意管家，比如观星台终端就得改成生意管家终端」
--   「黄金策的叫法也需要移除，以后我们整个产品只有一个名字就叫生意管家」
--
-- 「黄金策」是**退役品牌名**。权限目录里的 `agent:chat` 展示名此前由 V150 物化成
-- `黄金策对话` / `唤出黄金策对话（管理员默认/员工需授权）`；代码侧
-- `RegistrationService` / `PermissionService` 已同批改成 `生意管家对话` / `唤出生意管家对话…`，
-- 但存量租户那一行不会被 Java 侧改写 ⇒ 不新增本迁移，商家在「员工管理」里仍会看到旧称呼。
--
-- ## 口径：只改**逐字相等** / 旧默认描述的行
--   · `name = '黄金策对话'` 或 `description LIKE '唤出黄金策对话%'`（V150 的物化形态）；
--   · 其它自定义展示名 / 描述一个字都不动；
--   · 不动 `code`、权限授予关系与任何其它列。
--
-- ## 幂等（`MigrationRunner` 硬要求所有迁移可重复执行）
--   · 带旧值谓词 ⇒ 第二遍匹配 0 行，结果与第一遍逐值相同；
--   · 只 `UPDATE`，不 `INSERT` / 不 `DELETE` ⇒ 无新增行、无删除行。
--
-- ## 停止条件（fail-closed）
--   `permissions` 里不再有 `code = 'agent:chat'` 且 `name = '黄金策对话'` 的行。
--
-- ## 回滚 SQL（登记，不落码 —— 本仓迁移无 down 机制）
--   UPDATE permissions
--      SET name = '黄金策对话',
--          description = '唤出黄金策对话（管理员默认/员工需授权）',
--          updated_at = NOW()
--    WHERE code = 'agent:chat'
--      AND name = '生意管家对话';
--   ⚠️ 回滚会覆盖「回填之后又被管理员自定义成同名」的行；只在确认无自定义改动时执行。
--
-- ## 边界（照实登记）
--   · 不修改已发布的历史迁移 V150（`migration_fingerprints.json` 逐字节冻结）；
--   · 不改 `db/init/schema.sql`（bootstrap 基线，迁移链随后收敛到终态）；
--   · 商户自定义的 AI 名称 / 欢迎语中若含旧称呼，属商户数据，不回填。

BEGIN;

UPDATE permissions
   SET name        = '生意管家对话',
       description = '唤出生意管家对话（管理员默认/员工需授权）',
       updated_at  = NOW()
 WHERE code = 'agent:chat'
   AND (name = '黄金策对话' OR description LIKE '唤出黄金策对话%');

COMMIT;
