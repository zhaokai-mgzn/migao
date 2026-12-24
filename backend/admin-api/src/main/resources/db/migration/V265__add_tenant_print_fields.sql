-- V265 / issue #10475：打印字段自定义（按单据保存用户勾选上纸的字段）
--
-- 形态：tenant_print_fields（租户主键一行）—— config = JSON 文本
-- （{ "quotation": ["customer", ...], "sales": [...], "processing": [...] }）。
-- 缺省 / 空 / 坏值 ⇒ 读取方按「全部字段」处理（不改存量单据的纸面）。
-- 🔴 单独建表（不往 tenants 加列）：真实库测试按 db/init/schema.sql 建库（bootstrap 面冻结、
--    不改已发布的 schema.sql），给 tenants 加实体列会让 SELECT tenants 在那种环境直接报
--    「字段不存在」；独立表的建表语句走本迁移，读取方容忍「表不存在」之外的正常路径。
BEGIN;

CREATE TABLE IF NOT EXISTS tenant_print_fields (
    tenant_id BIGINT PRIMARY KEY REFERENCES tenants(id),
    config TEXT NOT NULL DEFAULT '{}',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE tenant_print_fields IS
    '打印字段自定义（V265，issue #10475）：每租户一行，config 为 JSON 文本（quotation/sales/processing → 字段 id 数组）；空/缺省 ⇒ 默认全部字段。';

COMMIT;
