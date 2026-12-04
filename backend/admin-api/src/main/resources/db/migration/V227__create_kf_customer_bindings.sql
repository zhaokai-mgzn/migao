-- 在线接待工作台 · 企微顾客 ↔ 客户档案绑定（issue #9574 P0）
-- 新客户 = 没有客户档案；一旦绑定（新建或关联已有）即成为老客户。
-- 身份键 = (tenant_id, open_kfid, external_userid)：企微 external_userid 按 corp 作用域唯一。
BEGIN;

CREATE TABLE IF NOT EXISTS kf_customer_bindings (
    id VARCHAR(32) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    open_kfid VARCHAR(128) NOT NULL,
    external_userid VARCHAR(128) NOT NULL,
    customer_id VARCHAR(32) REFERENCES customer_profiles(id),
    status VARCHAR(16) NOT NULL DEFAULT 'unbound',
    source VARCHAR(16),
    bound_by VARCHAR(32),
    bound_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_kf_customer_binding_status CHECK (status IN ('unbound', 'bound')),
    CONSTRAINT ck_kf_customer_binding_bound CHECK (
        (status = 'unbound' AND customer_id IS NULL)
        OR (status = 'bound' AND customer_id IS NOT NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_kf_customer_binding_identity
    ON kf_customer_bindings (tenant_id, open_kfid, external_userid);
CREATE INDEX IF NOT EXISTS idx_kf_customer_binding_customer
    ON kf_customer_bindings (customer_id)
    WHERE customer_id IS NOT NULL;

COMMIT;
