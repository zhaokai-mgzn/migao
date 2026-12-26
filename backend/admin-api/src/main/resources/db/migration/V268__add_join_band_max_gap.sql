-- V268 / issue #10490：接高布带阈值（净窗高 − 门幅）做成租户级算料口径配置项
-- 默认 0.06 米（6cm）；0 允许（只接受无缺口），负数由写面拒绝。
BEGIN;

ALTER TABLE craft_calc_configs
    ADD COLUMN IF NOT EXISTS join_band_max_gap NUMERIC(6,3) NOT NULL DEFAULT 0.06;

COMMENT ON COLUMN craft_calc_configs.join_band_max_gap IS
    '接高布带阈值（米）：净窗高 − 所选门幅 ≤ 本值且单幅装不下时推导接高布带（默认 0.06）';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_name = 'craft_calc_configs' AND column_name = 'join_band_max_gap'
    ) THEN
        RAISE EXCEPTION 'V268 终态对账失败：craft_calc_configs 缺少 join_band_max_gap';
    END IF;
END $$;

COMMIT;
