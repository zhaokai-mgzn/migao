-- V254 / issue #10357：订单收款方式
--
-- 两列：payment_method = 复用财务支付方式词表（wechat 微信 / alipay 支付宝 /
-- bank_transfer 银行转账 / cash 现金 / other 其他）；payment_method_remark 只在
-- payment_method = 'bank_transfer' 或 'other' 时承载备注（哪家银行 / 自定义说明，≤64 字）。
-- NULL = 未采集（不猜、不回填）。
-- 幂等：ADD COLUMN IF NOT EXISTS + COMMENT 覆盖写。

BEGIN;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method VARCHAR(32);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method_remark VARCHAR(64);
COMMENT ON COLUMN orders.payment_method IS '订单收款方式（V254，issue #10357）：wechat/alipay/bank_transfer/cash/other；NULL=未采集';
COMMENT ON COLUMN orders.payment_method_remark IS '银行转账（哪家银行）/ 其他（自定义说明）的备注（V254，issue #10357）；其余方式为 NULL';

COMMIT;
