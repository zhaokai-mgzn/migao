-- 订单会话事件（issue #9710，父单 #9682）：把「建单成功」等关键事实落成显式事件，
-- 供会话阶段/工作台时间线复用。存量**不回填**（没有 durable 事件，回填 = 猜）。
BEGIN;

CREATE TABLE IF NOT EXISTS order_session_events (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    session_id VARCHAR(64) NOT NULL,
    stage VARCHAR(32) NOT NULL,
    order_no VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_session_events_session
    ON order_session_events (tenant_id, session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_session_events_stage
    ON order_session_events (tenant_id, stage, created_at DESC);

COMMIT;
