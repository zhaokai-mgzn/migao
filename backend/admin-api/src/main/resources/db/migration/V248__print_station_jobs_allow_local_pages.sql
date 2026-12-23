-- issue #10157：本机直打的一次性打印页也落 print_station_jobs（复用打印页 token 与渲染），
-- 不绑定打印站（station_id = NULL）—— 本机不需要配对。打印站任务列表查询已排除 station_id IS NULL。
ALTER TABLE print_station_jobs ALTER COLUMN station_id DROP NOT NULL;
