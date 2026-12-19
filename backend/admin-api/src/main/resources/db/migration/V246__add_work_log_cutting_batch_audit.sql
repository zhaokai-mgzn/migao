-- V246__add_work_log_cutting_batch_audit.sql
--
-- 背景（issue #10137）：
--   裁剪工序扫码报工确认「实际裁剪批次号」，系统同时记录「分配批次号」与「实际裁剪批次号」。
--   两者不一致是允许的（工人可按实际卷裁），但必须留结构化审计记录。
--
-- 幂等：ADD COLUMN IF NOT EXISTS；存量行两列均为 NULL（= 本列引入前的报工，无审计值）。
-- 回滚 SQL（登记，不落码）：
--   ALTER TABLE production_work_logs DROP COLUMN IF EXISTS assigned_batch_no;
--   ALTER TABLE production_work_logs DROP COLUMN IF EXISTS actual_batch_no;

BEGIN;

ALTER TABLE production_work_logs
    ADD COLUMN IF NOT EXISTS assigned_batch_no VARCHAR(64),
    ADD COLUMN IF NOT EXISTS actual_batch_no VARCHAR(64);

COMMENT ON COLUMN production_work_logs.assigned_batch_no IS
    '分配批次号（issue #10137）：派工/自动分配写入快照的批次；无分配为 NULL';
COMMENT ON COLUMN production_work_logs.actual_batch_no IS
    '实际裁剪批次号（issue #10137）：裁剪工序报工时工人确认的批次；非裁剪工序为 NULL';

COMMIT;
