-- 订单来源归因（issue #9690，父单 #9682）：把订单关联回会话，才能算 AI/人工来源与下单漏斗。
-- 存量单**不回填**（没有 durable 事实，回填 = 猜）⇒ 两列均可空，NULL = 未采集。
BEGIN;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS source VARCHAR(16);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS source_session_id VARCHAR(64);

COMMENT ON COLUMN orders.source IS
    '订单来源：ai=AI 客服建单 / admin=后台 / human=工作台；NULL=未采集（存量单，不猜）';
COMMENT ON COLUMN orders.source_session_id IS
    '来源会话 ID（sessions.id）；NULL=未采集。不建 FK：会话可能归档/删除，归因是弱引用';

CREATE INDEX IF NOT EXISTS idx_orders_source_session
    ON orders (tenant_id, source_session_id)
    WHERE source_session_id IS NOT NULL;

COMMIT;
