-- 开闸门槛企业可配（issue #9700，父单 #9682）：把漏斗卡的默认门槛从「前端写死」上移到租户配置。
-- 存量租户缺省值 = 现默认（100 会话 / 建单率 20% / 支付率 40%），行为不变；
-- ai_ordering_enabled 仅落库，本轮不接自动开闸（开闸动作另单）。
BEGIN;

ALTER TABLE tenant_ai_configs ADD COLUMN IF NOT EXISTS ordering_gate_sessions INTEGER NOT NULL DEFAULT 100;
ALTER TABLE tenant_ai_configs ADD COLUMN IF NOT EXISTS ordering_gate_ai_order_rate NUMERIC(6,4) NOT NULL DEFAULT 0.2000;
ALTER TABLE tenant_ai_configs ADD COLUMN IF NOT EXISTS ordering_gate_ai_paid_rate NUMERIC(6,4) NOT NULL DEFAULT 0.4000;
ALTER TABLE tenant_ai_configs ADD COLUMN IF NOT EXISTS ai_ordering_enabled BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN tenant_ai_configs.ordering_gate_sessions IS 'AI 自主下单开闸门槛：近 7 天最少进线会话数（#9700）';
COMMENT ON COLUMN tenant_ai_configs.ordering_gate_ai_order_rate IS 'AI 自主下单开闸门槛：最低 AI 建单率（0..1，4 位小数）';
COMMENT ON COLUMN tenant_ai_configs.ordering_gate_ai_paid_rate IS 'AI 自主下单开闸门槛：最低 AI 订单支付率（0..1，4 位小数）';
COMMENT ON COLUMN tenant_ai_configs.ai_ordering_enabled IS 'AI 自主下单开关（本轮仅落库/展示，未接自动开闸）';

COMMIT;
