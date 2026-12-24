-- V262 / issue #10465：客户档案默认收款方式
--
-- 两列：default_payment_method 复用订单 / 财务支付方式词表（wechat / alipay / bank_transfer /
-- cash / other）；default_payment_method_remark 只在 bank_transfer / other 时承载备注。
-- NULL = 未指定（不猜、不回填）。建单选客户时带出；建单保存后若档案为空则补写本次方式（补空不覆盖）。
-- 幂等：ADD COLUMN IF NOT EXISTS + COMMENT 覆盖写。

BEGIN;

ALTER TABLE customer_profiles ADD COLUMN IF NOT EXISTS default_payment_method VARCHAR(32);
ALTER TABLE customer_profiles ADD COLUMN IF NOT EXISTS default_payment_method_remark VARCHAR(64);
COMMENT ON COLUMN customer_profiles.default_payment_method IS
    '客户默认收款方式（V262，issue #10465）：wechat/alipay/bank_transfer/cash/other；NULL=未指定';
COMMENT ON COLUMN customer_profiles.default_payment_method_remark IS
    '默认收款方式备注（银行转账哪家银行 / 其他自定义说明，≤64 字；其余方式为 NULL）';

COMMIT;
