-- 下单 F2 金额红线（issue #9734）：企业开闸后 C 端 AI 建单的单笔金额上限。
-- 默认 5000；平台硬上限 20000（服务端校验，越界 422）。0 / NULL = 不启用上限。
ALTER TABLE tenant_ai_configs
    ADD COLUMN IF NOT EXISTS ai_ordering_max_amount DECIMAL(12, 2) DEFAULT 5000;

COMMENT ON COLUMN tenant_ai_configs.ai_ordering_max_amount IS
    'C 端 AI 下单单笔金额上限（issue #9734）；默认 5000，平台上限 20000，0/NULL=不启用';
