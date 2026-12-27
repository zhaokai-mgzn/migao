-- 站点级默认出纸映射（issue #10665）：终端打印站工作台按「单据类型 × 纸型 → 打印机」保存。
--
-- 存在 print_stations 行上而不是新建表：一条打印站最多 64 条小映射，整份读/写即可；
-- 终端用设备 token 走 /api/print-stations/agent/defaults，admin-web 通过员工只读面读取。
BEGIN;

ALTER TABLE print_stations
    ADD COLUMN IF NOT EXISTS print_defaults JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN print_stations.print_defaults IS
    '站点级默认出纸映射（V274，issue #10665）：[{docTarget, mediaId, printerName}]；终端编辑，admin-web 打印预览在无浏览器记忆时读取。';

COMMIT;
