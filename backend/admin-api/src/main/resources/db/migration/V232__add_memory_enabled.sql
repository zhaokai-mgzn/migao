-- 记忆 F2 企业开关（issue #9725）：默认开；关后不写入、不注入（存量保留，可单独删除）。
ALTER TABLE tenant_ai_configs
    ADD COLUMN IF NOT EXISTS memory_enabled BOOLEAN NOT NULL DEFAULT TRUE;

COMMENT ON COLUMN tenant_ai_configs.memory_enabled IS
    'AI 长期记忆开关（issue #9725 F2）；默认 true；false = 不写入、不注入（存量仍可查看/删除）';
