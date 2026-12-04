-- V225 / issue #9573（物流取号 P1a）：授权 / 面单账号 / 运单生命周期 三张表
--
-- ## 一句话
-- P0（V209 / #8698）只有「承运商选择」；P1a 补三件**服务端**事实：
--   ① `tenant_waybill_settings`  —— 这家店有没有签授权、开关开没开（**租户级授权**）；
--   ② `tenant_waybill_accounts`  —— 每租户 / 每承运商的面单账号（凭据**只存密文**）；
--   ③ `waybill_orders`           —— 每张订单的运单生命周期（含**活跃运单唯一**约束）。
--
-- ## 为什么是三张表而不是一张
-- 三者生命周期不同：授权是**一次性法务动作**（撤销后留痕，不删行）；
-- 账号是**每承运商一行**（可多承运商、可重验）；运单是**每订单一条活跃记录**（重复取号必须回放）。
-- 塞进一张表会让「撤销授权」与「删账号」共享一个 `status` 列 —— 那是最容易被误读的形态。
--
-- ## 🔴 凭据面（口径 `docs/logistics-waybill-api-research.md` §3-4）
-- `credential_ciphertext` 只存 AES-256-GCM 密文（`SecretCipher`，格式 `v1:<keyId>:<b64>`），
-- **明文永不落库、永不进日志、永不进任何响应**。主密钥 = `migao.waybill.secret-key`（env
-- `MIGAO_WAYBILL_SECRET_KEY`）；**未配置** ⇒ 保存/读取时 422 `WAYBILL_SECRET_NOT_CONFIGURED`，
-- **不在启动期炸**（P1a 允许「还没配密钥」的部署先跑起来，只是不能存账号）。
--
-- ## 为什么**不**建 batch 表（P1b 才做）
-- P1a 的批量是**同步、单批 ≤20**（`WaybillBatchService`）：没有持久化任务、没有状态机、
-- 没有「批次卡在 running」的运维面。等真实 provider 的延迟被量出来（P1b）再异步化，
-- 那时才需要 batch/job 表 —— 现在建 = 一张永远不会有人查的空表。

CREATE TABLE IF NOT EXISTS tenant_waybill_settings (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    authorized_by VARCHAR(64),
    authorized_at TIMESTAMP WITH TIME ZONE,
    terms_version VARCHAR(64),
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    revoked_at TIMESTAMP WITH TIME ZONE,
    revoked_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER NOT NULL DEFAULT 0
);

-- 租户级**单行**（部分唯一索引：软删行不占位）
CREATE UNIQUE INDEX IF NOT EXISTS uk_tenant_waybill_settings_tenant
    ON tenant_waybill_settings (tenant_id)
    WHERE deleted = 0;

COMMENT ON TABLE tenant_waybill_settings IS
    '物流取号**租户级授权/开关**（V225，issue #9573 P1a）。单行/租户，**缺行 = 未授权**'
    '（不做开租播种：未授权不是默认值，是事实）。撤销 = 写 revoked_at/revoked_by 并关开关，**不删行**（留痕）。';
COMMENT ON COLUMN tenant_waybill_settings.authorized_at IS
    '签署授权的时间。NULL ⇒ 未授权（就绪门禁 reason=NOT_AUTHORIZED）。';
COMMENT ON COLUMN tenant_waybill_settings.enabled IS
    '租户开关（默认 false）。授权后为 true；单独关掉 ⇒ 就绪门禁 reason=DISABLED。';

CREATE TABLE IF NOT EXISTS tenant_waybill_accounts (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    carrier_code VARCHAR(64) NOT NULL,
    provider VARCHAR(64),
    account_kind VARCHAR(64),
    credential_ciphertext TEXT,
    key_version VARCHAR(16),
    status VARCHAR(16) NOT NULL DEFAULT 'unverified',
    verified_at TIMESTAMP WITH TIME ZONE,
    last_error TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT ck_tenant_waybill_accounts_status
        CHECK (status IN ('unverified', 'verified', 'invalid'))
);

-- 每租户 / 每承运商**一行**（部分唯一索引：软删行不占位，可重新录入）
CREATE UNIQUE INDEX IF NOT EXISTS uk_tenant_waybill_accounts_carrier
    ON tenant_waybill_accounts (tenant_id, carrier_code)
    WHERE deleted = 0;

COMMENT ON TABLE tenant_waybill_accounts IS
    '每租户/每承运商**面单账号**（V225，issue #9573 P1a）。'
    'credential_ciphertext = AES-256-GCM 密文（SecretCipher，v1:<keyId>:<b64>）；'
    '**明文永不落库、永不进日志、永不进响应**（读面只给掩码摘要）。';
COMMENT ON COLUMN tenant_waybill_accounts.status IS
    'unverified（录入未验证）/ verified（验证通过，可自动取号）/ invalid（验证失败，见 last_error）。';
COMMENT ON COLUMN tenant_waybill_accounts.key_version IS
    '加密密钥版本（当前恒 v1）。轮换主密钥时据此识别历史密文。';

CREATE TABLE IF NOT EXISTS waybill_orders (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    order_id VARCHAR(36) NOT NULL REFERENCES orders(id),
    carrier_code VARCHAR(64) NOT NULL,
    provider VARCHAR(64),
    tracking_no VARCHAR(128) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'created',
    client_request_id VARCHAR(128),
    shipment_id VARCHAR(64),
    request_snapshot JSONB,
    response_snapshot JSONB,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT ck_waybill_orders_status
        CHECK (status IN ('created', 'cancelled', 'cancel_failed', 'shipped'))
);

-- 🔴 同一订单最多**一条活跃运单**：重复取号必须**回放**既有运单，不许再取一张（重复计费）。
CREATE UNIQUE INDEX IF NOT EXISTS uk_waybill_orders_active_order
    ON waybill_orders (tenant_id, order_id)
    WHERE status = 'created' AND deleted = 0;

-- 运单号在租户内按承运商唯一（同一运单号不得被两次落库）
CREATE UNIQUE INDEX IF NOT EXISTS uk_waybill_orders_tracking
    ON waybill_orders (tenant_id, carrier_code, tracking_no)
    WHERE deleted = 0;

-- 发货绑定 / 订单详情回查走这条
CREATE INDEX IF NOT EXISTS idx_waybill_orders_order
    ON waybill_orders (tenant_id, order_id);

COMMENT ON TABLE waybill_orders IS
    '运单生命周期（V225，issue #9573 P1a）。**取号 ≠ 发货**：status=created 时订单仍是「待发货」，'
    '只有发货绑定（ProductionController#ship 传 waybillOrderId）才把这张运单推进到 shipped。'
    'request/response_snapshot 为**脱敏前的原始请求/响应**（仅服务端排障用，不下发）。';
COMMENT ON COLUMN waybill_orders.status IS
    'created（已取号未发货）/ shipped（已绑定发货）/ cancelled / cancel_failed（P1b 才写这两态）。';
