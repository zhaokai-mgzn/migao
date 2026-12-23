-- 生意管家打印站（issue #9871）：设备注册 + 一次性配对码。
--
-- 打印站 = 装在带打印机的 Windows 电脑上的常驻小程序（独立仓 migao-print-station）。
-- 设备身份（token），**不是** ERP 登录账号：谁登录/登出都不影响任务送达。
-- 配对码：管理端生成（短时效、一次性）→ 打印站用码换长期设备 token（库里只存 SHA-256 哈希）。
--
-- 幂等 + 显式事务（MigrationRunner 要求可重复执行）。任务表由后续迁移建（下发功能同批落地）。
BEGIN;

CREATE TABLE IF NOT EXISTS print_stations (
    id BIGSERIAL PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(64) NOT NULL,
    token_hash VARCHAR(128) NOT NULL,
    platform VARCHAR(32),
    agent_version VARCHAR(32),
    printers JSONB NOT NULL DEFAULT '[]'::jsonb,
    last_seen_at TIMESTAMP WITH TIME ZONE,
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    revoked_at TIMESTAMP WITH TIME ZONE,
    deleted INTEGER NOT NULL DEFAULT 0
);

-- 设备 token 全局唯一（agent 认证没有租户上下文 ⇒ 跨租户也必须唯一）
CREATE UNIQUE INDEX IF NOT EXISTS uk_print_stations_token_hash
    ON print_stations (token_hash) WHERE deleted = 0;

CREATE INDEX IF NOT EXISTS idx_print_stations_tenant
    ON print_stations (tenant_id) WHERE deleted = 0;

CREATE TABLE IF NOT EXISTS print_station_pair_codes (
    id BIGSERIAL PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    code VARCHAR(12) NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    used_at TIMESTAMP WITH TIME ZONE,
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 配对码全局唯一（agent 拿码兑换时还没有租户上下文）
CREATE UNIQUE INDEX IF NOT EXISTS uk_print_station_pair_codes_code
    ON print_station_pair_codes (code);

CREATE INDEX IF NOT EXISTS idx_print_station_pair_codes_tenant
    ON print_station_pair_codes (tenant_id, created_at DESC);

COMMENT ON TABLE print_stations IS
    '生意管家打印站（V237，issue #9871）：带打印机的电脑上的常驻代理 = 一台设备，不绑 ERP 账号。';
COMMENT ON TABLE print_station_pair_codes IS
    '打印站配对码（V237，issue #9871）：一次性、短时效；打印站用码换设备 token（库里只存 token 哈希）。';

COMMIT;
