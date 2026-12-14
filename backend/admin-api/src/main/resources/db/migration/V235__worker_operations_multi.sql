-- 工人档案可绑定**多道**逻辑工序（issue #9822；反向 #7749 的「一个工人对应一个工序」口径）
--
-- ## 一句话
-- 一个工人档案可以绑定多道逻辑工序：扫一次码，系统只在这位工人**自己的工序集合**里给候选；
-- 恰好一道有活 ⇒ 自动选中（与单值口径逐字相同），多道都有活 ⇒ 由工人在屏上选（服务端不猜）。
--
-- ## 三态（读面口径，写在这里免得后人去翻代码）
--   · 空集合（NULL / []）= **不设工序** ⇒ 与改前逐字相同：系统推断下一道 + 工序选择器；
--   · 恰好 1 道 = 与改前单值行为逐字相同（`determined_by=worker` 自动选中、本件没有/已做完不回落）；
--   · ≥2 道 = **不自动猜**：候选只含他绑定的那几道；显式 `operation_id` 不在集合内 ⇒ 422 拒绝
--     （不得静默改报别的工序 —— 计件会记错人）。
--
-- ## 为什么是 JSONB 数组（与 V152 的 `worker_pages` 同款）
-- 逻辑工序名是**有序、可空、最多 10 项**的小集合，没有跨表引用（不建外键的理由同 V195：
-- 工序库行可改名/停用/软删，档案绑的是「岗位」这一事实，不是某一行数据）。
-- `JSONB` 让「这是数组」在库层就是事实；读侧/写侧都归一成 `List<String>`，不新增第二份映射表。
--
-- ## 回填 + 删旧列（单一真相源）
-- 存量 `worker_operation` 非空 ⇒ 回填成**单元素数组**（逐字保留旧值，不猜、不合并），
-- 随后 `DROP COLUMN worker_operation` ⇒ 避免双源漂移（读写只认 `worker_operations`）。
-- 回填口径 = `btrim(...) <> ''`（空白与 NULL 同读作「不设工序」，与 V195 的读侧宽容一致）。
--
-- ## 接受缺口（照实登记）
-- 回滚 = 把单值列加回来并取数组**首项** ⇒ **多值会丢**（只留第一道）。
-- 本迁移接受这个缺口：多值是**新**能力，回滚到旧版本后系统本来就无法承载它。
-- 重启条件 = 需要无损回滚时，先把 `worker_operation` 加回来并按 size <= 1 的行回填
-- （只有那些行可逆），再切换读写，最后删 `worker_operations`。
--
-- ## bootstrap 终态同步（同 V99/V108/V127/V133/V170/V193/V195 纪律）
-- 新建库路径**不跑历史迁移链** ⇒ `backend/admin-api/src/main/resources/db/init/schema.sql`
-- 已同步本文件终态（列 + 注释）。只改一处 ⇒ 新建库缺列。
--
-- ## 显式事务
-- `MigrationRunner` 对每个迁移文件跑单事务；PostgreSQL 的 DDL 可事务。

ALTER TABLE users ADD COLUMN IF NOT EXISTS worker_operations JSONB;

UPDATE users
   SET worker_operations = jsonb_build_array(worker_operation)
 WHERE worker_operation IS NOT NULL
   AND btrim(worker_operation) <> ''
   AND worker_operations IS NULL;

ALTER TABLE users DROP COLUMN IF EXISTS worker_operation;

COMMENT ON COLUMN users.worker_operations IS
    '工人档案绑定的逻辑工序集合（V235，issue #9822；多值口径，反向 #7749 的单值设计）。'
    'NULL = 不设工序（存量/新建默认 ⇒ 保持系统推断 + 工序选择器）；非空数组 = 有序、去重的逻辑工序名'
    '（如 ["韩褶","打孔"]；工序库的 韩褶-布/韩褶-纱 归并成同一逻辑名）。'
    '用途：扫码报工只在本集合内给候选/自动选中（WorkerProductionController / ProductionScanService），'
    '写面校验「本租户工序库里存在该逻辑工序」且最多 10 项；不是权限码，不参与授权判定。';
