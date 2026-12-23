-- V259 / issue #10402：面料单「出库」的卷单位修复（卷 ≠ 幅；让号：V257 已被 #10390 占用、V258 已被 #10393 占用）
--
-- 背景：#10351 把存量 折/孔/卷 在显示/写面统一归一为幅；但卷属于面料单（整卷出库），
-- 应做数量 = 订单行 roll_count，成品帘才是幅。该归一导致 #10351 之后新建/保存的
-- `出库` 定义可能被写成幅。本迁移只修复**当前配置**（不回算历史报工 / 工资快照）。
--
-- 口径：只把活跃且名为出库、单位=幅 的 definition / legacy 行恢复为卷；
-- 折/孔/其他工序以及软删行一律不动。幂等：按 name + unit + deleted 条件 UPDATE，重跑无行可改。

BEGIN;

UPDATE production_operation_definitions
   SET unit = '卷', updated_at = NOW()
 WHERE name = '出库'
   AND TRIM(unit) = '幅'
   AND deleted = 0;

UPDATE production_operations
   SET unit = '卷', updated_at = NOW()
 WHERE name = '出库'
   AND TRIM(unit) = '幅'
   AND deleted = 0;

COMMIT;
