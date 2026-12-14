-- issue #9577：微信客服「接入留痕」—— 谁在何时把哪个企业的哪个客服账号接进来。
--
-- ## 为什么这张表需要它
-- 自建应用模式下 Secret 就是企业对平台的授权凭证，而企微侧**没有**「把这套能力授权给某个外部系统」
-- 的台账（平台设计如此）。⇒ 产品侧能证明「企业授权过」的唯一落点，就是**接入这条记录本身**。
-- 没有 created_by 时：员工私自接入、代运营代填、商户事后否认授权，全都没有可核证据。
--
-- ## 编号
-- 开单时写 `V223`；实现时 `V223`~`V225` 已被占用（knowledge_gaps / close_reason / agent_employee）
-- ⇒ 原顺延到 V226；同步 main 时 V226 已被运单迁移 `V226__create_waybill_p1a_tables.sql` 占用
-- ⇒ 按「后合入者让号」顺延到 **V236**（Flyway 版本号只看大小，不要求连续）。
--
-- ## 为什么是 VARCHAR(64) 而不是 BIGINT（开单时写错，已订正）
-- 本仓 `users.id` = `VARCHAR(64)`（`backend/admin-api/src/main/resources/db/init/schema.sql` 的
-- `CREATE TABLE users (id VARCHAR(64) PRIMARY KEY, ...)`；实体 `User.id` 是 `IdType.ASSIGN_UUID`
-- ⇒ 真实用户 ID 是 UUID 字符串）。三处同族先例也都是字符串列：
-- `orders.created_by`（V142）/ `agent_batches.created_by`（V127）/ `inbound_labels.created_by`（V134）。
-- 若按 BIGINT 落库，真实 userId 插入时 PG 会 `invalid input syntax for type bigint` ⇒ 接入接口 500。
-- 故取 `VARCHAR(64)`：与 `users.id` 同宽、同风格。
--
-- ## 存量语义
-- 两列均可空：NULL = 本列上线前的接入（未记录）。**不伪造、不回填、不兜底成当前用户** ——
-- 列表显示「—（历史接入）」，前端也不许拿当前登录态去补。唯一索引与任何既有索引零变化。

BEGIN;

ALTER TABLE kf_channels ADD COLUMN IF NOT EXISTS created_by VARCHAR(64);
ALTER TABLE kf_channels ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(64);

COMMENT ON COLUMN kf_channels.created_by IS
    '接入操作人 = users.id（issue #9577）。VARCHAR(64) 而非 BIGINT：users.id 是 VARCHAR(64)/UUID，同 orders.created_by（V142）。NULL = 功能上线前的存量接入，未记录、不伪造。不填 FK（同 agent_batches.created_by）';
COMMENT ON COLUMN kf_channels.created_by_name IS
    '接入操作人姓名**快照**（接入时取 users.nickname，缺失回落 users.username；issue #9577）。快照避免改名 / 删号后历史失真。NULL = 与 created_by 同时未采集';

COMMIT;
