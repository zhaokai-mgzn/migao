-- 旧系统订单号（issue #9761）：迁移助手导入历史订单的幂等键。
--
-- ## 为什么不把旧单号直接写进 `orders.order_no`
--
-- `orders.order_no` 是**全局唯一**（建表时 UNIQUE，系统订单号由生成器保证跨租户不撞），
-- 而旧 ERP 单号只在**客户自己的世界**唯一 —— A、B 两个客户都可能有「2024001」。
-- 直接写进 order_no 会：① 跨租户撞唯一约束；② 与生成器口径混在一起，日后分不清「这号谁生的」。
-- ⇒ 外部事实（旧单号）与系统标识（订单号）分开存；本列只登记外部事实，**不回填**存量单。
--
-- ## 唯一性口径
--
-- `(tenant_id, external_order_no) WHERE external_order_no IS NOT NULL AND deleted = 0`
-- 部分唯一：非迁移单（NULL）不参与；软删后可重新导入（迁移期重导是正常动作）。
-- 重跑同一份文件 ⇒ 命中既有单并 skip，不建第二张（服务层仍先查重，索引兜并发）。
--
-- ## 不可逆说明
--
-- 回滚 = `DROP INDEX` + `DROP COLUMN`；外部单号随之丢失（可重新导入恢复，不属于不可逆数据损失）。
-- 但已导入的订单与明细**不会**随回滚消失 —— 它们是真实业务数据，回滚只撤「幂等键」这一列的登记能力。

BEGIN;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS external_order_no VARCHAR(64);

COMMENT ON COLUMN orders.external_order_no IS
    '旧系统订单号（迁移导入幂等键，issue #9761）；NULL=非迁移单（存量/正常建单，不回填、不猜）';

COMMENT ON COLUMN orders.source IS
    '订单来源：ai=AI 客服建单 / admin=后台 / human=工作台 / migration=迁移导入；NULL=未采集（存量单，不猜）';

CREATE UNIQUE INDEX IF NOT EXISTS uk_orders_tenant_external_order_no
    ON orders (tenant_id, external_order_no)
    WHERE external_order_no IS NOT NULL AND deleted = 0;

COMMIT;
