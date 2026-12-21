-- V255 / issue #10373：单据抬头（企业信息支持多个「企业名称 / 地址 / 电话」组合）
--
-- 需求：企业信息里管理多个 title（抬头）；打印单据时默认用默认抬头，可在打印预览里切换。
--
-- 幂等（MigrationRunner 要求可重复执行）：CREATE TABLE / INDEX IF NOT EXISTS + NOT EXISTS 回填。
-- 存量租户按 tenants.name 回填一条默认抬头（地址 / 电话为空 ⇒ 打印结果与改前一致，只多一行空值业务）。
-- 新租户不在此回填：DocHeaderService 在首次读取抬头时按 tenants.name 惰性补齐（同一条不变量，只写一次）。
BEGIN;

CREATE TABLE IF NOT EXISTS tenant_doc_headers (
    id BIGSERIAL PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    company_name VARCHAR(200) NOT NULL,
    address VARCHAR(500),
    phone VARCHAR(100),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_tenant_doc_headers_tenant
    ON tenant_doc_headers (tenant_id, id) WHERE deleted = 0;

-- 一个租户至多一条「默认抬头」（部分唯一索引兜底并发设默认）
CREATE UNIQUE INDEX IF NOT EXISTS uk_tenant_doc_headers_default
    ON tenant_doc_headers (tenant_id) WHERE is_default AND deleted = 0;

COMMENT ON TABLE tenant_doc_headers IS
    '单据抬头（V255，issue #10373）：企业信息里可维护多条（企业名称 / 地址 / 电话），打印单据默认用默认抬头并可切换。';
COMMENT ON COLUMN tenant_doc_headers.is_default IS
    '是否默认抬头：一个租户至多一条（uk_tenant_doc_headers_default 兜底）；打印预览默认选中它。';

-- 打印任务记录本次所用的单据抬头（V255，issue #10373）：打印页据此渲染所选抬头的企业名称 / 地址 / 电话。
ALTER TABLE print_station_jobs ADD COLUMN IF NOT EXISTS doc_header_id BIGINT;

COMMENT ON COLUMN print_station_jobs.doc_header_id IS
    '本次打印使用的单据抬头 id（tenant_doc_headers.id）；NULL ⇒ 打印页按默认抬头回落';

-- 存量租户回填默认抬头（只有名称可继承 tenants.name；地址 / 电话为空，打印结果与改前一致）
INSERT INTO tenant_doc_headers (tenant_id, company_name, is_default)
SELECT t.id, TRIM(t.name), TRUE
FROM tenants t
WHERE t.deleted = 0
  AND t.name IS NOT NULL AND TRIM(t.name) <> ''
  AND NOT EXISTS (
      SELECT 1 FROM tenant_doc_headers h
      WHERE h.tenant_id = t.id AND h.deleted = 0
  );

COMMIT;
