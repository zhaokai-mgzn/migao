-- V278 / issue #10797：客户档案「水洗唛抬头」
--
-- 客户专属的水洗唛公司抬头（如经销商自己的品牌名）。打印水洗唛时，配置了就替代企业名称印在抬头行；
-- NULL / 空 = 未配置（回落当前单据抬头 → 企业名称，行为与现状一致）。
-- 只影响水洗唛抬头行，不影响报价单 / 销售单 / 加工单抬头。
-- 幂等：ADD COLUMN IF NOT EXISTS + COMMENT 覆盖写。

BEGIN;

ALTER TABLE customer_profiles ADD COLUMN IF NOT EXISTS wash_label_title VARCHAR(64);
COMMENT ON COLUMN customer_profiles.wash_label_title IS
    '客户专属水洗唛抬头（V278，issue #10797）：打印水洗唛时替代企业名称；NULL/空=未配置（回落单据抬头→企业名称）';

COMMIT;
