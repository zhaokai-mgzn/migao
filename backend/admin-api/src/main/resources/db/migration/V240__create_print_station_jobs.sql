-- 生意管家打印站 · 打印任务（issue #9871，切片 2）。
--
-- 一条 = 一次「把某张单据打印到某打印站的某台打印机」。
-- 状态机 pending → dispatched → printing → succeeded / failed（无数据库队列：打印站离线 ⇒ 创建即 409）。
-- 打印页 token：库里只存 SHA-256（print_token_hash），明文只进 SSE 下发的那条 URL；
-- 短时效（10 分钟）+ 一次性（原子消费）。
--
-- 幂等 + 显式事务（MigrationRunner 要求可重复执行）。
BEGIN;

CREATE TABLE IF NOT EXISTS print_station_jobs (
    id BIGSERIAL PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    station_id BIGINT NOT NULL REFERENCES print_stations(id),
    printer_name VARCHAR(200) NOT NULL,
    doc_target VARCHAR(32) NOT NULL,
    order_id VARCHAR(64) NOT NULL,
    media_id VARCHAR(64) NOT NULL,
    print_token_hash VARCHAR(128) NOT NULL,
    print_token_expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    print_token_used_at TIMESTAMP WITH TIME ZONE,
    status VARCHAR(16) NOT NULL DEFAULT 'pending',
    error_message VARCHAR(500),
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    dispatched_at TIMESTAMP WITH TIME ZONE,
    printing_at TIMESTAMP WITH TIME ZONE,
    finished_at TIMESTAMP WITH TIME ZONE,
    deleted INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT ck_print_station_jobs_status
        CHECK (status IN ('pending', 'dispatched', 'printing', 'succeeded', 'failed'))
);

-- 打印页 token 全局唯一（打印页入口没有租户上下文）
CREATE UNIQUE INDEX IF NOT EXISTS uk_print_station_jobs_token_hash
    ON print_station_jobs (print_token_hash) WHERE deleted = 0;

CREATE INDEX IF NOT EXISTS idx_print_station_jobs_tenant
    ON print_station_jobs (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_print_station_jobs_station
    ON print_station_jobs (station_id, created_at DESC);

COMMENT ON TABLE print_station_jobs IS
    '生意管家打印站任务（V238，issue #9871）：一次 = 某单据 → 某打印站的某台打印机；打印页 token 只存哈希、一次性、10 分钟。';

COMMIT;
