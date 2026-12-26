-- 账单流水对账（issue #10479）—— 图片导入 → 识别确认 → 自动/人工匹配 → 最终确认门
--
-- 三张表：
--   ① finance_statement_imports  一次图片导入批次（渠道、图片 URL、导入人、计数）
--   ② finance_statement_lines    流水行（识别结果 + 人工修正后的值；draft 直到最终确认）
--   ③ customer_payment_identities 客户付款身份（渠道 + 付款名 + 账号指纹；维护一次后续自动匹配）
--
-- 安全口径：识别/自动匹配/人工匹配只写 draft 与匹配建议，**绝不改订单状态**；
-- 只有最终核对「确认对账」才把 status 改成 confirmed（并在请求勾选时确认收款）。
-- 银行流水号只做幂等/审计证据，不作订单匹配键；没有付款人/订单号的银行流水进待认领。
--
-- 显式事务；可重复执行（IF NOT EXISTS）；不修改任何既有表。

BEGIN;

CREATE TABLE IF NOT EXISTS customer_payment_identities (
    id VARCHAR(36) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    customer_id VARCHAR(36) NOT NULL REFERENCES customer_profiles(id),
    channel VARCHAR(16) NOT NULL DEFAULT 'all',
    payer_name VARCHAR(128) NOT NULL,
    normalized_name VARCHAR(128) NOT NULL,
    account_hash VARCHAR(128),
    account_tail VARCHAR(16),
    note VARCHAR(255),
    source VARCHAR(16) NOT NULL DEFAULT 'manual',
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_customer_payment_identities_channel CHECK (channel IN ('wechat', 'alipay', 'bank', 'all')),
    CONSTRAINT ck_customer_payment_identities_source CHECK (source IN ('manual', 'learned'))
);

CREATE INDEX IF NOT EXISTS idx_customer_payment_identities_customer
    ON customer_payment_identities (tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_payment_identities_name
    ON customer_payment_identities (tenant_id, channel, normalized_name);
CREATE UNIQUE INDEX IF NOT EXISTS uk_customer_payment_identities_account
    ON customer_payment_identities (tenant_id, channel, account_hash)
    WHERE account_hash IS NOT NULL;

COMMENT ON TABLE customer_payment_identities IS
    '客户付款身份（V266 / issue #10479）：微信/支付宝/银行账单里的付款名或账号与客户档案姓名不一致时，用它做匹配；一个客户可多条，维护一次后续自动命中。';
COMMENT ON COLUMN customer_payment_identities.account_hash IS
    '付款账号归一化后的 SHA-256 指纹；仅用于匹配，不存明文账号';
COMMENT ON COLUMN customer_payment_identities.account_tail IS
    '账号尾号（仅展示用；不参与匹配）';
COMMENT ON COLUMN customer_payment_identities.source IS
    'manual 手工维护 / learned 人工匹配后保存';

CREATE TABLE IF NOT EXISTS finance_statement_imports (
    id VARCHAR(36) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    channel VARCHAR(16) NOT NULL,
    image_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    imported_by VARCHAR(64),
    imported_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    recognized_count INTEGER NOT NULL DEFAULT 0,
    inserted_count INTEGER NOT NULL DEFAULT 0,
    duplicate_count INTEGER NOT NULL DEFAULT 0,
    skipped_count INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT ck_finance_statement_imports_channel CHECK (channel IN ('wechat', 'alipay', 'bank'))
);

CREATE INDEX IF NOT EXISTS idx_finance_statement_imports_tenant
    ON finance_statement_imports (tenant_id, imported_at DESC);

COMMENT ON TABLE finance_statement_imports IS
    '账单图片导入批次（V266 / issue #10479）：图片 URL、渠道、识别/新增/重复/跳过计数。';

CREATE TABLE IF NOT EXISTS finance_statement_lines (
    id VARCHAR(36) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    import_id VARCHAR(36) NOT NULL REFERENCES finance_statement_imports(id),
    channel VARCHAR(16) NOT NULL,
    transaction_no VARCHAR(128),
    transaction_time TIMESTAMP WITH TIME ZONE,
    amount NUMERIC(12,2) NOT NULL,
    direction VARCHAR(8) NOT NULL DEFAULT 'income',
    payer_name VARCHAR(128),
    payer_account VARCHAR(128),
    payer_account_hash VARCHAR(128),
    summary VARCHAR(255),
    raw_json JSONB,
    line_hash VARCHAR(128) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'draft',
    match_status VARCHAR(16) NOT NULL DEFAULT 'unmatched',
    matched_order_id VARCHAR(36),
    match_mode VARCHAR(16),
    match_score INTEGER,
    match_reason TEXT,
    confirmed_by VARCHAR(64),
    confirmed_at TIMESTAMP WITH TIME ZONE,
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_finance_statement_lines_channel CHECK (channel IN ('wechat', 'alipay', 'bank')),
    CONSTRAINT ck_finance_statement_lines_direction CHECK (direction IN ('income', 'expense')),
    CONSTRAINT ck_finance_statement_lines_status CHECK (status IN ('draft', 'confirmed', 'ignored')),
    CONSTRAINT ck_finance_statement_lines_match_status
        CHECK (match_status IN ('unmatched', 'suggested', 'proposed', 'matched')),
    CONSTRAINT ck_finance_statement_lines_match_mode CHECK (match_mode IS NULL OR match_mode IN ('auto', 'manual'))
);

CREATE INDEX IF NOT EXISTS idx_finance_statement_lines_tenant_status
    ON finance_statement_lines (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_finance_statement_lines_import
    ON finance_statement_lines (tenant_id, import_id);
CREATE UNIQUE INDEX IF NOT EXISTS uk_finance_statement_lines_hash
    ON finance_statement_lines (tenant_id, channel, line_hash);
CREATE UNIQUE INDEX IF NOT EXISTS uk_finance_statement_lines_order
    ON finance_statement_lines (tenant_id, matched_order_id)
    WHERE matched_order_id IS NOT NULL AND status <> 'ignored';

COMMENT ON TABLE finance_statement_lines IS
    '账单流水行（V266 / issue #10479）：draft=识别/匹配草稿（不改订单），confirmed=最终确认后的正式对账，ignored=忽略。';
COMMENT ON COLUMN finance_statement_lines.transaction_no IS
    '银行/微信/支付宝交易号；银行流水号只做幂等/审计证据，不作订单匹配键';
COMMENT ON COLUMN finance_statement_lines.line_hash IS
    '去重指纹：有交易号时由渠道+交易号生成，否则由渠道+时间+金额+付款人+摘要生成';
COMMENT ON COLUMN finance_statement_lines.status IS
    'draft=草稿（不改订单）/ confirmed=最终确认后正式对账 / ignored=忽略';
COMMENT ON COLUMN finance_statement_lines.match_status IS
    'unmatched 无候选 / suggested 有候选待人工 / proposed 已建议待最终确认 / matched 最终确认已匹配';
COMMENT ON COLUMN finance_statement_lines.match_mode IS
    'auto 自动建议 / manual 人工匹配';

-- 终态对账（fail-closed）
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables
                    WHERE table_schema = 'public' AND table_name = 'customer_payment_identities') THEN
        RAISE EXCEPTION 'customer_payment_identities 缺表（issue #10479 迁移未生效）';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables
                    WHERE table_schema = 'public' AND table_name = 'finance_statement_imports') THEN
        RAISE EXCEPTION 'finance_statement_imports 缺表（issue #10479 迁移未生效）';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables
                    WHERE table_schema = 'public' AND table_name = 'finance_statement_lines') THEN
        RAISE EXCEPTION 'finance_statement_lines 缺表（issue #10479 迁移未生效）';
    END IF;
END $$;

COMMIT;
