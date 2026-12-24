-- V262 / issue #10466：业务单号当日序号计数器（保存 Compact 单号所需的当日流水）。
--
-- 背景（用户 2026-12-24）：业务单号带 8 位日期（yyyyMMdd）过长，用户与工人看不便；
-- 统一压缩为「前缀-yyMMdd-NNN」（超 999 自然变 4 位）。日期仍保留，唯一范围不变。
--
-- 需要本表的两类发号器：
--   · 全局唯一单号（订单号）：原实现是「日期 + 5 位随机 + 进程内序列」，缩成日期 + 4 位
--     当日序号后必须跨实例原子取号，否则同一天重启/多实例会撞号；
--   · 原「日期 + 4 位随机」的低频单据（返工 / 调拨 / 盘点 / 发货）：缩成 3 位当日序号后
--     随机碰撞面变大，改为原子计数。
-- 一条 SQL 完成「+1 并返回」：ON CONFLICT DO UPDATE ... RETURNING，天然跨实例安全。
BEGIN;

CREATE TABLE IF NOT EXISTS business_no_counters (
    tenant_id BIGINT NOT NULL,
    bucket VARCHAR(64) NOT NULL,
    next_val BIGINT NOT NULL,
    PRIMARY KEY (tenant_id, bucket)
);

COMMENT ON TABLE business_no_counters IS
    '业务单号当日序号计数器（V262 / issue #10466）：bucket = 类型|yyMMdd（租户维度在 tenant_id 列；全局单号 tenant_id = 0）。';

COMMIT;
