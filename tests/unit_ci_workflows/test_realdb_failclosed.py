# case_ids: PR-103, PR-104, PR-107, PG-062
"""真库判据「缺 PG ⇒ 静默变绿」的防回退锁（issue #5192 Java 侧 / #5203 Python 侧）。

## 病灶（2026-09-23 复核后的剩余风险，非推断）

`*RealDbTest` 这批**最强证据层**在 CI 上**确实在跑** —— 但它们靠 `ubuntu-latest`（24.04）
镜像**恰好自带** PG 二进制（`/usr/lib/postgresql/16/bin`，`PgCluster.BIN_DIRS` 的 Debian 绝对
路径命中）才跑得起来：`admin-api-test` job **没有 `services:`、也不装 PG**（真库判据各自跑
一次性 `initdb` + `pg_ctl` 集群，要的是**二进制**而不是服务）。

⇒ **命中失败（镜像换代 / 换 runner / 自建 runner）时**，`Assumptions.abort` 会让「缺 PG」
与「通过」在 CI 结果列上**长得一样（都绿）**：全体真库判据**静默腐烂**，而**没有任何东西会变红**。

## 本守卫锁八条（每条都能**单独**变红，红证见 PR body）

Java 侧（issue #5192）：

1. **冻结常量**：测试树里「需要真 PG」的类集合 == 本文件登记的常量（删掉 / 改名 / 新增
   一份真库判据必须同批改常量 ⇒ 判据**不许悄悄消失**）；
2. **单一收口**：每个真库测试类要么直接调 `PgCluster.startOrAbort()`、要么经共用夹具
   `RemnantTestDb`（夹具内部收口），**且一律不得自带 `Assumptions.*`** ——
   缺 PG 的处置只许在 `PgCluster` 里有一份（复制逻辑 = 下一份拷贝各自演化）；
3. **CI fail-closed**：`pr-check.yml` 的 `admin-api-test` job **同时**有「PG 二进制前置断言
   （缺失 ⇒ `exit 1`）」+「跑测试那步注入了标记环境变量」，且**标记键名与 `PgCluster` 里的
   常量字面量逐字一致**（防止两边改名后各说各话）；
4. **fail-closed 分支存在且在 abort 之前**：`PgCluster` 里 `Assertions.fail(` 必须出现在
   `Assumptions.abort(` **之前** —— 防有人把 fail-closed 改回纯 abort（挪到后面 = 永不执行，
   而「代码里有 fail」这类弱断言照样绿）。

Python 侧（issue #5203 —— 与 Java 侧**同形但不同源**，故 #5199 治不到）：

5. **冻结常量**：依赖真 PG 的测试**模块**集合 == `pg_cluster.REALDB_TEST_MODULES`
   （按 AST 判「谁真的去起集群」，**注释 / 文档串里提一句不算**）；
6. **单一收口**：13+1 个真库模块**零** `pytest.skip`、**零** `shutil.which`（只认 PATH = 病灶
   本身），且一律经收口夹具 `realdb_binaries`；全树任何「PG 关键词 + `pytest.skip`」只许在收口件里
   （剥注释与字符串后判定 ⇒ 文案喂不绿）；
7. **标记语义 + 行为级 fail-closed**：`MIGAO_REQUIRE_REALDB` 真值 = 非空且非 0/false；
   缺 PG 时**无**标记 ⇒ `pytest.skip`、**有**标记 ⇒ `pytest.fail`（改回纯 skip / 静默通过 ⇒ 红）；
8. **CI fail-closed**：`ci-workflow-tests` job 同样**同时**有「PG 二进制前置断言」+「pytest 那步
   注入 `pg_cluster.ENV_REQUIRE_REALDB`」。

## 判据只读「代码」，不读文案（防判据被自己的注释喂绿）

所有 Java 侧断言先过 `_java_code_only()`（剥掉块注释 / 字符串 / 行注释）—— 否则
「注释里提一句 `Assertions.fail`」就能把第 4 条喂绿（同 `migao-dev-flow` §17.3 的
「判据被自己的文案喂红 / 喂绿」家族）。YAML 侧按 `jobs.<id>.steps` 结构取，不扫正则；
Python 侧对应 `_py_code_only()`（同因），而「谁依赖真 PG」用 **AST** 判（排除 docstring）。
"""
from __future__ import annotations

import ast
import importlib.util
import re
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
TEST_ROOT = REPO_ROOT / "backend" / "admin-api" / "src" / "test"
PG_CLUSTER = TEST_ROOT / "java" / "com" / "migao" / "admin" / "service" / "PgCluster.java"
WORKFLOW = REPO_ROOT / ".github" / "workflows" / "pr-check.yml"
JOB = "admin-api-test"

_SVC = "backend/admin-api/src/test/java/com/migao/admin/service/"
_MAP = "backend/admin-api/src/test/java/com/migao/admin/mapper/"

# ── 冻结常量（判据①）：需要真 PG 的测试类 ────────────────────────────────────────
# value = 它怎么拿到集群：
#   "direct"            = 自己调收口方法 `PgCluster.startOrAbort()`
#   "via:RemnantTestDb" = 经**共用夹具** `RemnantTestDb`（余料三个测试类共用一套 schema/夹具，
#                         issue #5146）—— 夹具内部收口，故这三个类**不直接**出现 `PgCluster`，
#                         这就是本表要**显式登记**的例外（不登记 = 判据②会把它判红）。
REALDB_FILES: dict[str, str] = {
    # issue #10181：工序定义真值源（V249）的 MyBatis 映射 / 版本账 / 兼容镜像 —— 只有真 PG 能验列名与 NULL 语义。
    _SVC + "ProductionOperationDefinitionRealDbTest.java": "direct",
    # issue #10151：用料缺口视图（/api/admin/materials/shortage）取数面在真 PG 上
    # COUNT(*) / COUNT(DISTINCT) 返回 bigint（getObject ⇒ Long），修复前 RowMapper 强转
    # Integer 抛 ClassCastException ⇒ 端点恒 500；Mockito 单测绕开 RowMapper ⇒ 只有真 PG 能现形。
    _SVC + "MaterialShortageServiceRealDbTest.java": "direct",
    # issue #6302：商品文本入参**长度准入**的类级元守卫 —— 真值源是**现取**的
    # `information_schema.columns.character_maximum_length`（真 PG 跑 `schema.sql` 终态后读），
    # 再与「DTO 字段台账」和「ProductService 写面收口上限」三方对账（列长度改了而收口没跟 ⇒
    # `LENGTH-DRIFT` 判红）。列元数据在 mock 面上不存在 ⇒ 这份判据的真值**只有**真 PG 能给。
    _SVC + "ProductTextColumnAdmissionMetaGuardTest.java": "direct",
    # issue #7373 复盘：**采购单读面**的真库判据 —— 云上「采购单加载失败」就是这条路径 500
    # （`deleted BOOLEAN` + 全局整数逻辑删 ⇒ `boolean = integer`）。单元测试把 Mapper 全 mock 掉，
    # 这类「实体列 ↔ 建库列」不一致**只有**真 PG 能现形 ⇒ 它必须留在真库族里（不许悄悄退化）。
    _SVC + "PurchaseOrderListRealDbTest.java": "direct",
    # issue #7373 段 2：**盘点单**的真库判据 —— 读写的列最多（账面快照/实盘/差异/成本快照），
    # 上一轮「采购单加载失败」的教训就是「实体列 ↔ 建库列」只有真 PG 能现形。
    _SVC + "StocktakeRealDbTest.java": "direct",
    # issue #10466：**业务单号当日序号计数器**的真库判据 —— `INSERT … ON CONFLICT DO UPDATE … RETURNING`
    # 的原子递增、同 session 无一级缓存假值、跨 session 接续都只有真 PG 能证（mock 面看不到约束语义）。
    _SVC + "BusinessNoCounterMapperTest.java": "direct",
    # issue #7255：**收款码 / 角色两处「先查后插」写面**的真库判据。冲突消解发生在 SQL 里
    # （`ON CONFLICT … DO UPDATE` / `… DO NOTHING`），而 **mock 面上没有唯一键** ⇒
    # 「并发只落一行 / 幂等 / 摘掉唯一键必红」这三条**只有真 PG 能给**。
    # `RoleMapperTest` 是同一写面的 mapper 级伴生判据（条件插入的返回值语义），同样必须有真 PG。
    _SVC + "PaymentQrcodeAndRoleUniqueWriteRealDbTest.java": "direct",
    _SVC + "RoleMapperTest.java": "direct",
    # issue #7376 段 5：**账龄取数 SQL 的可选范围参数**（P0-4）的真库判据 —— 参数落在
    # `#{createdBy} IS NULL` 的**主语位**（issue #5975 形态）：NULL 实参在 PG 上推不出类型 ⇒ 500。
    # 单元测试把 Mapper 全 mock 掉，这类故障只有真 PG 能现形 ⇒ 必须留在真库族（不许退化）。
    _SVC + "ReceivableAgingScopeRealDbTest.java": "direct",
    # issue #9224 的 CU-004：**改客户手机号**的落库判据 —— 「新号在库里、旧号不再挂在该客户上」
    # 与「只改给出的字段」这两条只能真库看：mapper 全 mock 时服务层的非空拷贝白名单**恒真**，
    # 删掉整段拷贝逻辑它照样绿（评测侧同时报 `WRITE_NOT_PERSISTED`，只有真库能区分
    # 「工具没成功」与「工具说成功但库里没改」）。`uk_customer_profiles_phone` 的唯一约束
    # 也只在真库上生效 ⇒ 夹具必须各用一号。
    _SVC + "CustomerPhoneUpdateRealDbTest.java": "direct",
    _SVC + "ScheduledTaskMultiInstanceClaimRealDbTest.java": "direct",
    _SVC + "ProductDoorWidthsRoundTripRealDbTest.java": "direct",
    # issue #9376：**微信客服指标的聚合 SQL** 的真库判据 —— 租户谓词、`EXTRACT(EPOCH …)`、
    # `GROUP BY` + 外层 `first_response_seconds >= 0` 过滤这三件事只有真 PG 能验：mapper 全 mock 时
    # 「漏写 tenant_id」恒绿（读数只是比值，不会 404、不会报错），负样本剔除更是纯 SQL 语义。
    _SVC + "KfStatsAggregationRealDbTest.java": "direct",
    # issue #9534：**AI_REPLY 一跳在无租户上下文的后台线程里**的真库判据 —— 故障点是
    # MyBatis-Plus 租户拦截器（缺上下文即 fail-closed 抛错），而既有 `KfAiReplyLoopTest` 全是
    # Mockito 假 mapper ⇒ **拦截器根本不执行** ⇒ 「整跳被吞、顾客纯沉默」在 mock 面上永远是绿的。
    # 只有真拦截器 + 真 PG 才能证明「上下文就位且不泄漏」（判据自带 `interceptorIsReallyWired` 自证装配）。
    _SVC + "KfAiReplyLoopRealDbTest.java": "direct",
    # issue #9730：**在线接待分诊「一段会话只出现在一段」**的真库判据 —— 主张整体落在
    # `selectAiHandled` 的 `NOT EXISTS … ended_at >= last_msg_at` 谓词上：mock 掉 mapper 就什么也判不到，
    # 只断言 SQL 文本又证不出「谓词在真行上求值正确」（写错列名 / 反了大小于号，文本断言照样绿）。
    _SVC + "KfAiLaneRealDbTest.java": "direct",
    _SVC + "ProcessingOrderNoConflictRealDbTest.java": "direct",
    # issue #5939：发货单**列表**读面（GET /api/admin/shipments）的真库判据 —— 只真 PG 能证的四条：
    # 跨租户不可见（+ 反向自证对方租户自己读得到）/ 软删明细不计进 itemCount / 客户名取自 orders 连接 /
    # 未发货按 packed_at 参与排序，以及 LIMIT 生效。
    # issue #5653：计件**结算单**的真库判据 —— 只真 PG 能证的四条：① 迁移 V156 的**部分唯一索引谓词**
    # 逐字在场（`UNIQUE` + `voided_at IS NULL` + `deleted = 0`）且 DDL 两遍幂等；② `ON CONFLICT (…) WHERE
    # voided_at IS NULL AND deleted = 0 DO NOTHING` 与那个部分索引**真的匹配**（谓词不匹配时 PG 直接报
    # 「没有匹配 ON CONFLICT 说明的唯一或者排除约束」）；③ 真 mapper 往返：`@TableId(ASSIGN_UUID)` 主键在语句
    # 执行前生成、`line_items` JSONB 过 `JacksonTypeHandler` 落成 List、`selectById` 走逻辑删；④ 作废只置
    # 留痕三列 + CAS 第二次 0 行、快照列一字不动、同期间可重开新单 —— 观测点全是**表里的行与列**。
    _SVC + "PieceworkSettlementRealDbTest.java": "direct",
    _SVC + "ShipmentListQueryRealDbTest.java": "direct",
    # issue #7791：成品仓水位分配 + FOR UPDATE 容量闸门 —— 水位排序 / 等锁 / 复核后顺延新建，
    # 只有真 PG 能证（mock 面看不见行锁与 count 谓词）。
    _SVC + "WarehouseLocationAllocationRealDbTest.java": "direct",
    # issue #6983：商家发货端点（POST /api/admin/production/orders/{id}/ship）的**幂等回放**判据 ——
    # 只真 PG 能证的三条：① `client_request_keys` 的原子占位（`INSERT … ON CONFLICT DO NOTHING`
    # + 按**影响行数**判首次 —— 唯一约束与 ON CONFLICT 的行为在 mock 面上整个不存在）；
    # ② 同键第二次**零副作用**（`order_shipments` 恰 1 行、运单号不被覆写 —— 观测点是**表里的行数**，
    # 不是「某个 mock 被调用几次」）；③ 发货页新采集的三个字段（发货方式/物流类型/发货人）
    # **真的落进 `order_logistics`**（改前它们在原子端点上没有落点、被静默丢弃）。
    _SVC + "MerchantShipmentIdempotencyRealDbTest.java": "direct",
    # issue #7174：物流 upsert 的**并发双行**判据 —— 只真 PG 能证的两条：
    # ① 同一订单并发两次 upsert ⇒ 表里**恰好 1 行**（读改写形状在 mock 面上整个不存在：
    #    mock 的 select 恒返回 stub 值，"两个请求同时读到空"这个窗口无法构造）；
    # ② 判别力自证 = 把旧形状（一次空读 + 两次 insert）确定性复刻 ⇒ 必须落成 **2 行**
    #    （观测点是表里的行数，不是"某个 mock 被调用几次"）。
    _SVC + "OrderLogisticsUpsertConcurrencyRealDbTest.java": "direct",
    # issue #7874：打包工序判据 `ProductionWorkLogMapper#countPackerLogs` —— 只真 PG 能证的一条：
    # `CONCAT('%', #{kw}, '%')` 的参数在 `stringtype=unspecified`（生产连接串）下**推不出类型**，
    # 解析期就报 `could not determine data type of parameter $4`（与传什么值无关）。H2 会替参数
    # 推断类型 ⇒ 改前 CI 全绿而生产「扫码即报工」整条 500（2026-10-26 事故）⇒ 必须留在真库族。
    _SVC + "ProductionWorkLogMapperRealDbTest.java": "direct",
    # issue #7257：CustomerProfileMapper 的条件写/读（撞任意唯一索引都收敛、重复行下读不抛、只刷新活跃时刻）
    _SVC + "CustomerProfileMapperTest.java": "direct",
    # issue #7257：并发 3 次按同一手机号建档 ⇒ 恰 1 条；判别力自证 = 摘索引后按旧形状必须落 2 条
    _SVC + "CustomerProfileDedupeRealDbTest.java": "direct",
    # issue #7711：**同一人双档案自动收敛 + 订单信息补空不覆盖**的真库判据 —— 三条只真 PG 能证的事：
    # ① 「已有值不被订单覆盖」是 SQL `COALESCE(NULLIF(BTRIM(列), ''), 新值)` 的行为（mock 面只剩字符串）；
    # ② 合并要按 `REFERENCES customer_profiles(id)` 的**真实外键**顺序迁引用 —— 顺序写错是外键/唯一键异常，
    #    不是断言失败（mock 面上这两条约束整个不存在）；
    # ③ 「先删较晚那条、再补身份键」的顺序只有 V167 的部分唯一索引咬得出来（跳过合并即 DuplicateKey）。
    _SVC + "CustomerProfileIdentityRealDbTest.java": "direct",
    # issue #7256（由 #7259 合入 main，本 worktree rebase 时补回）：user_roles 唯一性只约束活跃行
    _SVC + "UserRoleReviveRealDbTest.java": "direct",
    # issue #7256：UserRoleMapper 两条条件写的 SQL 行为（ON CONFLICT 谓词必须与 V166 部分唯一索引匹配）
    _SVC + "UserRoleMapperTest.java": "direct",
    # issue #5388：改价审计读面（JSONB 真值 / 脱敏期历史行 / 工具筛选 / 窗口 / 租户）
    _SVC + "AuditLogPriceChangeRealDbTest.java": "direct",
    # issue #6220：售后工单**并发完结**的真库判据（N=4 同一 processing 工单 ⇒ 恰一个赢家 + 回补恰一次）。
    # 为什么必须真 PG：缺陷是**读-判-写**（`selectById` → 应用层校验 → 无条件 `updateById`）——
    # 「条件更新（`WHERE ... AND status=旧值`）是否真的只放一个赢家过去」靠的是**行锁 + 条件重估**，
    # mock 面结构上不可见（mock 的 `updateById` 恒返回 1、也不会因 WHERE 不满足而返回 0）；
    # 而「一个赢家 ⇒ 库存只回补一次 / 台账恰 1 行 / 时间线恰 2 行」是**并发下的落库读数**。
    _SVC + "AfterSalesConcurrentResolveRealDbTest.java": "direct",
    # issue #6955：加工单状态迁移 + 订单取消联动腿的**真库并发**判据（同一张加工单上 `issue` × `cancel`，
    # 以及「订单取消 × 加工单开工」双形态）。为什么必须真 PG：缺陷是**读-判-写**
    # （`selectById` 过状态机 → 无条件 `updateById`，WHERE 只有主键）——「带谓词的条件更新
    # （`WHERE id + tenant_id + deleted=0 + status=<状态机授权的前驱>`）是否真的只放一个赢家过去」
    # 靠的是**行锁 + 谓词重估**，mock 面结构上不可见（mock 的 `updateById` 恒返回 1、也不会因 WHERE
    # 不满足而返回 0）；而「恰一个赢家 ⇒ 加工单终态合法且与赢家一致 / 订单与加工单不得自相矛盾 /
    # 落败方必须是 409 而不是静默成功」是**并发下的落库读数**。窗口注入（`PAUSE_MILLIS`，生产恒 0）
    # 是让该读数从「微秒级碰运气」变成**确定性**的唯一手段（同 #6928 / #6936 的口径）。
    _SVC + "ProcessingOrderStatusCasRaceRealDbTest.java": "direct",
    # issue #5327：批量批次（agent_batches / agent_batch_items）的跨租户隔离判据 ——
    # 起一次性真 PG 集群、用**生产拦截器 bean** 装配，逐条走收口方法 `PgCluster.startOrAbort()`。
    _SVC + "AgentBatchCrossTenantRealDbTest.java": "direct",
    _SVC + "AutoBatchDispatchRealDbTest.java": "direct",
    _SVC + "AutoBatchDueScanRealDbTest.java": "direct",
    # issue #6262：发货后 N 天自动完成的真库判据 —— 四条只真 PG 能证的事：
    # ① 谓词**按行**判定（`status='shipped' AND shipped_at <= 死线`）：mock 的 mapper 恒返回
    #    stub 的东西 ⇒「未满期那一行真的没被改」在 mock 面上不可证（那是 SQL 的行为）；
    # ② `shipped_at IS NOT NULL` 的**三值逻辑**：锚点为 NULL 的行不满足任何比较 ⇒ 不参与自动完成
    #    （只能人工确认收货）—— mock 面完全不体现；
    # ③ `RETURNING id` 的影响集 == 返回集：它是「副作用（站内信）只发一次」的唯一依据；
    # ④ **集群并发**：两条独立连接同时跑同一条 UPDATE（同一批行）⇒ 行不重叠、合计恰满、慢的一侧 0 行
    #    —— 走的是**行锁 + 谓词重估**，单连接与 mock 都测不出来（#5141/#5148/#5182/#6220 同族）。
    _SVC + "AutoCompleteShippedRealDbTest.java": "direct",
    _SVC + "BatchAssignmentRuleRealDbTest.java": "direct",
    _SVC + "BatchConsumptionCuttingPlanRealDbTest.java": "direct",
    _SVC + "BatchConsumptionLedgerRealDbTest.java": "direct",
    # issue #6248：入库批次号**跨请求取号**的真库判据（单实例并发不撞 / 多实例同起点撞唯一索引 /
    # 20 次重试耗尽 409 / 重启落在已占头部 fail-closed）。为什么必须真 PG：缺陷是**读-判-写**
    # （`exists` 判假 ⇒ 返回候选 ⇒ **之后**才 insert），窗口的可利用性只来自真 PG 的两件事 ——
    # ① 唯一索引在插入那一刻的原子判定（`uk_stock_batches_no`）、② 未提交行对并发事务的可见性规则
    # （B 的 SELECT 看不见 A 未提交的行 ⇒ 两边 exists 都为假）。mock 面上 `exists` 恒返回 false、
    # `insert` 恒成功 ⇒「窗口能不能被利用」**结构上不可见**；而「撞了之后库存 / 批次行 / 单终态
    # 变成什么样」也只能从真库读。
    _SVC + "BatchNoTakeRaceRealDbTest.java": "direct",
    # issue #6266：#6248 的**兄弟形态** —— 入库**建单**取号（`nextFreeInboundNo`）的真库并发判据。
    # 为什么必须真 PG：改前是「`exists` 判假 ⇒ 返回候选 ⇒ **之后**才 insert」；窗口的可利用性只来自
    # ① 唯一索引在插入那一刻的原子判定（`uk_inbound_orders_no` 是**部分**唯一索引，`ON CONFLICT` 的
    # 推断必须带谓词）、② 未提交行对并发事务的不可见（另一事务持号未提交时，两步形态的 `exists`
    # 看不见它 ⇒ insert 撞索引 ⇒ 那一单建不成）。mock 面上这两件事都不存在（`insert` 恒成功）。
    _SVC + "InboundNoTakeRaceRealDbTest.java": "direct",
    # issue #8490：#6266 的**兄弟形态** —— 出库**建单**取号（`nextFreeOutboundNo`）的真库并发判据。
    # 为什么必须真 PG：改前是「`exists` 判假 ⇒ 返回候选 ⇒ **之后**才 insert，且那条 insert **没有 catch**」
    # ⇒ 窗口被利用时 `DuplicateKeyException` 直抛 = 用户侧 500（不是 409）。窗口的可利用性只来自
    # ① 唯一索引在插入那一刻的原子判定（`uk_outbound_orders_no` 是**部分**唯一索引，`ON CONFLICT` 的
    # 推断必须带谓词）、② 未提交行对并发事务的不可见（另一事务持号未提交时，两步形态的 `exists`
    # 看不见它 ⇒ insert 撞索引 ⇒ 这一单 500）。mock 面上这两件事都不存在（`insert` 恒成功）。
    _SVC + "OutboundNoTakeRaceRealDbTest.java": "direct",
    # issue #5865：按批次盘点的**真库**判据 —— 四条只真 PG 能证的事：
    # ① `stock_batches.quantity` 盘点前后**逐值相同**（红线「不原地改批次行」是**读数**，不是「没调 updateById」）；
    # ② 第 2 个批次**写入途中**失败 ⇒ 第 1 个也不落（注入式触发器 + 无事务对照读数）；
    # ③ 来源族列形状互斥与盘点幂等闸是 **DB 对象**（回滚事务里摘掉 ⇒ 同一行坏数据当场能落库）；
    # ④ `reconcile` 差额由两条腿各自聚合 ⇒ 只有真库能证「盘点后差额不增大」。
    _SVC + "BatchStocktakeRealDbTest.java": "direct",
    # issue #6301：同一 run id 的盘点请求**并发**（6 次）必须拿幂等回执而不是 500 —— 只真 PG 能证的三条：
    # ① 唯一索引在**插入那一刻**的原子判定（`uk_batch_consumption_stocktake`）与「未提交行对并发事务
    #    不可见」共同构成 TOCTOU 窗口：mock 的 `selectList` 恒返回空、`insert` 恒成功 ⇒ 窗口**结构上不存在**；
    # ② `ON CONFLICT … DO NOTHING` 的**影响行数**（1 = 本次生效 / 0 = 已记过）是「谁先到」的唯一依据；
    # ③ 「阈退的批次不再重复动 SKU 库存」是**并发下的落库读数**（库存链恰好一条 `60.0→58.5`）。
    _SVC + "BatchStocktakeConcurrentRealDbTest.java": "direct",
    # issue #6276：物流「首次发货时刻」（`order_logistics.shipped_at` = **首次发货时刻**，
    # 用户 2026-10-10 裁定）的补写真库判据 —— 四条只真 PG 能证的事：
    # ① **「已有值不被覆盖」是 SQL 谓词的行为**（`UPDATE … SET shipped_at = created_at
    #    WHERE … AND shipped_at IS NULL`）：mock 的 mapper 恒返回 stub 的东西 ⇒「已有值时那一行
    #    真的没被改」在 mock 面上不可证（而那正是本单要守的全部内容）；
    # ② **补进去的值取的是「该行自己的 `created_at`」**（列对列），不是调用方时钟 ——
    #    判据把建行时刻种成**一个月前**，若实现写成 `now()` 当场红（实测注入 A）；
    # ③ **只补一次**（幂等）：第二次补写 0 行 —— 谓词对自己已补的行不成立（实测注入 A′）；
    # ④ **补写必须发生在 `updateById` 之前**：顺序写反时实体里的非 null 旧值会把结果盖回去
    #    （判据 ③ 直接复刻坏顺序）。
    _SVC + "OrderLogisticsShippedAtBackfillRealDbTest.java": "direct",
    # issue #9208：微信客服**并发安全**的真库判据 —— 预算 `WHERE used < 5` / outbox `SKIP LOCKED` /
    # 当前段**部分唯一索引**都是运行时语义；既有 Kf*MapperTest 只断言注解文本（删掉谓词仍是绿的）。
    _SVC + "KfConcurrencyRealDbTest.java": "direct",
    # issue #6318：**端点级**（真 MockMvc 栈）的同 run id 并发判据 —— 只真 PG 能证的两条：
    # ① TOCTOU 窗口在**端点路径**上同样存在（6 个请求全部越过「查已记批次」后争抢
    #    `uk_batch_consumption_stocktake`）⇒ 「服务级绿、端点级红」这条差只有真库 + 真栈能照出来；
    # ② 注入式红证（原子闸换回朴素 insert）下**端点**的状态码必须是 5×500（`[500,200,500,500,500,500]`）
    #    —— 这条读数自证端点级主判据的绿有判别力，mock 面上 `insert` 恒成功 ⇒ 结构上不可见。
    _SVC + "StockBatchStocktakeEndpointRaceRealDbTest.java": "direct",
    # issue #4945 处 1：算料租户配置的**真栈半边**（真 PG + 真 `craft_calc_configs` 行 + 真 mapper +
    # 真 `toConfigMap()` + 真 `CraftCalcClient` 出参逐值）。为什么必须真库：这条判据的三跳
    # （谓词/列名/软删过滤能否读回行 · JSONB 能否解成引擎吃的 config · config 是否真的进了请求体）
    # 在 mock 面上**结构性不可见** —— 而 issue #4945 登记的风险正是「入口接线漂移而函数级判据不红」。
    _SVC + "CraftCalcConfigRealDbTest.java": "direct",
    # issue #5243：基线语义判据（空库建终态 / 存量库不重放）**自带一次性真 PG 集群** ⇒ 登记。
    _SVC + "MigrationBaselineSemanticsTest.java": "direct",
    # issue #4778：**活迁移链的 runner 事务语义**判据（整份单事务 / 失败整份回滚 / 失败不记账 /
    # 二跑幂等）—— 空库先由**真的** schema.sql 建出终态，再让 runner 扫**真的**活迁移目录
    # （`backend/admin-api/src/main/resources/db/migration/`）真跑。
    # 为什么必须真 PG：这些语义只存在于 `jdbc.execute(整份文本)` 这条**生产**路径上 ——
    # mock 面只能断言「调用了 execute」，`psql -f` 是**逐条 autocommit**（另一条语义）⇒ 两者都看不见。
    _SVC + "MigrationRunnerLiveChainRealDbTest.java": "direct",
    # issue #3881 缺陷二 / #4025 F11（无 SKU 标识的订单行改 422 fail-closed）的真库判据 ——
    # 证两件 mock 面结构上看不见的事：① **被拒绝时订单表零落账**（防「先建单再报错」）；
    # ② 本次新增的两条读路径是真 SQL（products 按 (tenant_id, name) 唯一匹配 + 逻辑删除、
    # product_skus 价格集合）—— 列名/租户拦截器/软删过滤在 mock 面都不可见（#5141/#5169 同族）。
    # issue #5052 P2：入库标签的**打印计数并发不丢 + 部分唯一索引 + 撤销留档**。
    # 为什么必须真 PG：`COALESCE(print_count,0)+1` 与「读出来 +1 再写回」在**单线程 mock 下
    # 逐字相同**（都是"调了一次 mapper"）—— 丢更新只有 N 个连接真并发打同一行才现形；
    # 部分唯一索引 / CHECK / 表达式索引更是 mock 里**不存在**的 DB 对象。
    _SVC + "InboundLabelPrintCountRealDbTest.java": "direct",
    # issue #6928：入库单「过账 × 作废」交叉竞态 ⇒ 至多一个赢家 + 「已作废的单」不得改库存 / 留台账。
    # 为什么必须真 PG：`#cancel` 与 `#post` 争的是**同一份状态迁移权**，而互斥的全部效力来自只有真 PG
    # 才有的两件事 —— ① **行锁**（条件更新的判断与写入是同一条语句，命中行的锁持有到事务结束）、
    # ② **条件重估**（后到者阻塞到前者提交后按新版本行重估 `status='draft'` ⇒ 影响行数 0）。
    # mock 面结构上判不了：mock 的 `updateById` 恒返回 1、也不会因 WHERE 不满足而返回 0
    # ⇒ 修前形态（无谓词写）在 mock 上**恒绿**（假绿）；而「终态 cancelled ⇒ 库存 0 变化且台账 0 行」
    # 是**并发下的落库读数**。判据用包内探针把微秒级窗口放大到 800ms（生产恒为 0）⇒ 确定性，非 flake。
    _SVC + "InboundOrderCancelRaceRealDbTest.java": "direct",
    # issue #5844：入库单列表的**批次号聚合**（`string_agg(batch_no, ',' ORDER BY batch_no)`）——
    # 聚合、排序、NULL 跳过全是 **SQL 语义**：「聚合写错」与「聚合根本没写」在 mock 面的读数
    # **逐字相同**（都是"调了一次 mapper"）；而 `deleted = 0` 谓词与 `COUNT(*)` 同处一个子查询，
    # 「软删行混进批次号、而行数仍然对」这种自相矛盾的读数也只有真库才现形（同 #5052 家族）。
    _SVC + "InboundOrderListBatchNosRealDbTest.java": "direct",
    # issue #6237：入库过账的**并发面核验**（N=4 并发过账同一 draft 单 ⇒ 恰一个赢家 + 库存恰加一次）。
    # 为什么必须真 PG：过账权靠 `UPDATE … WHERE status='draft'` 的**行锁 + 条件重估** —— 后到者阻塞到
    # 前者提交后按新版本行重估谓词（影响行数 0）⇒「条件更新只放一个赢家过去」在 mock 面**结构上不可见**
    # （mock 的 updateById 恒返回 1、也不会因 WHERE 不满足而返回 0 ⇒ 判据会恒绿）；而「一个赢家 ⇒
    # 库存 +5.0 / 批次恰 2 行 / 台账恰 2 行」是**并发下的落库读数**。另有两条只真库能证：① 幂等键闸
    # `INSERT … ON CONFLICT (tenant_id, client_request_id) DO NOTHING` 的原子性由 DDL 的 UNIQUE 约束提供；
    # ② `stock_batches.batch_no NOT NULL` + `uk_stock_batches_no` 是 DB 对象（mock 里不存在）。
    _SVC + "InboundPostConcurrentRealDbTest.java": "direct",
    # issue #6300：两张**同 SKU** 草稿单并发过账 ⇒ 台账 `before_qty/after_qty` 必须首尾相接（禁止同基）。
    # 为什么必须真 PG：① 缺陷是「先 `SELECT stock` 取快照 → 再原子加 → 用**陈旧快照**记账」，而
    # 「两条并发语句各自 `RETURNING` 到的前后值是否真的相接」只存在于**行锁 + 同一语句内取值**这条
    # 生产路径上（mock 面的 `receiveStock` 由 stub 返回、链永远是造的）；② 净增量在缺陷下**仍然正确**
    # ⇒ 只看库存查不出来，唯一暴露面是台账链的**落库读数**（`stock_ledger_entries` 逐行）；
    # ③ `@InterceptorIgnore(tenantLine)` + 显式 `tenant_id` 谓词是「CTE 里的 UPDATE 能否过拦截器」的
    # **真栈行为**（MyBatis-Plus 3.5.16 对 CTE 里的 UPDATE 抛 ClassCastException），mock 面完全不可见。
    _SVC + "InboundPostLedgerChainRaceRealDbTest.java": "direct",
    # issue #6295：**开租即种默认商品分类**的真库判据 —— 只真 PG 能证的四条：
    # ① 入驻链路（真 approveApplication + 真 mapper + 真 Service）真的把 1 行写进 `categories`
    #    （行数 + 名字 = 单一来源常量 OnboardingInitialData.DEFAULT_PRODUCT_CATEGORY_NAME）；
    # ② 那一行的 id 真的能当外键被 `products.category_id`（`REFERENCES categories(id)`）接受
    #    ⇒ 开箱首建商品成功（mock 面只证明「调了 insert」，外键与落库读数结构上不可见）；
    # ③ 注入式**双向**红证：把种子摘掉（spy no-op）⇒ 分类 0 行 ⇒ 首建商品**逐字** 422
    #    「分类ID不能为空」（证明主判据的绿有判别力）；只摘种子、保留后置条件 ⇒ 入驻当场 fail-closed；
    # ④ 幂等读的是**行数**（再调播种 ⇒ 返回 0 且仍 1 行）。
    _SVC + "NewTenantOnboardingCategoryRealDbTest.java": "direct",
    # issue #6299：库存 10 米 / 两单各 8 米**并发**确认收款 ⇒ 恰一个赢家 + 不超卖 + 台账链相接。
    # 为什么必须真 PG：超卖的机制是「无条件 / 无下限谓词 `UPDATE` 被两个事务各改一次」，而
    # 「`COALESCE(stock,0) >= #{quantity}` 的下限谓词在**并发**下真的只放一个请求过去」靠的是
    # **行锁 + 谓词重估**（后到者按新版本行重估 ⇒ 影响行数 0）—— mock 的 `deductStock` 恒返回 stub
    # 值 ⇒ 结构上不可见、判据会恒绿；且「影响行数 0 ⇒ 422 且库存没被静默钳 0」也是落库读数。
    _SVC + "OrderConfirmPaymentStockRaceRealDbTest.java": "direct",
    _SVC + "OrderNoSkuIdentityRealDbTest.java": "direct",
    _SVC + "OrderUrgencyRealDbTest.java": "direct",
    _SVC + "PooledDispatchRealDbTest.java": "direct",
    # issue #8770（**生成族一档的硬前置**）：生成链 `@Transactional` 边界 + 盖章同批落库的真库判据。
    # 为什么必须真 PG + **真事务拦截器**：缺陷是「自调用不走代理 ⇒ 事务边界挪了」——
    # 只有「真 `@Transactional` 注解经 TransactionInterceptor + DataSourceTransactionManager 执行 +
    # mapper 落在同一条被 Spring 绑定的连接上」才能让「插完加工单后失败 ⇒ **已提交状态**里零半成品」
    # 成为可判读数；mock 面只看得见「回退被调了」，看不出库里有没有留下孤儿行。
    _SVC + "ProcessingOrderGenerationTransactionRealDbTest.java": "direct",
    # issue #4157：库存台账**第三条变更路径**（建品/改品直写 SKU 库存）的真库判据 ——
    # 证的是「一行真的进了 stock_ledger_entries」（含 ck_stock_ledger_reason 约束与 NUMERIC(12,1) 列）。
    _SVC + "ProductStockLedgerRealDbTest.java": "direct",
    # issue #6816：小数库存（0.1 米粒度，V115/#5063 起合法）下台账 before_qty 必须是**精确值**、
    # `delta` 必须等于本次实际变更量。为什么必须真 PG：缺陷在 `RETURNING` 的**表达式**上
    # （`CEIL(stock - #{quantity})` 把小数读数向上取整到整数）—— mock 恒返回自己造的数，
    # 「PG 的取整函数改了读数」结构上不可见；而「同一 SKU 三张单的台账行首尾相接 / delta 逐值
    # 等于本次变更量」也只能从真库读（本判据走真 `InboundOrderService.post` + 真 mapper）。
    _SVC + "LedgerBeforeQuantityPrecisionRealDbTest.java": "direct",
    _SVC + "ProductSkuReceiveStockNullCostRealDbTest.java": "direct",
    # issue #6209：建品写面的**并发同键**判据（N=4 同 X-Client-Request-Id ⇒ 恰 1 条商品 +
    # `client_request_keys` 恰 1 行）。为什么必须真 PG：去重的原子性来源是 DDL 的
    # `UNIQUE (tenant_id, client_request_id)` + `INSERT … ON CONFLICT DO NOTHING` 的**影响行数**
    # ——「第二个写入者是否真的阻塞到第一个提交、然后读到快照并回放」靠的是**唯一索引上的行锁**
    # （mock 的 insert 恒成功、也不会有第二个事务在索引上等 ⇒ 结构上不可见，判据会恒绿）；
    # 而「同键并发建出几条商品 / 幂等键几行 / 赢家的 SKU 几行」是**并发下的落库读数**。
    _SVC + "ProductCreateIdempotencyRealDbTest.java": "direct",
    # issue #5515：改品 prune 射程的真库判据 —— 证的是「请求没声明的维度一行都不许删」：
    # 只带 skus 的改品会把颜色删光、再经 product_skus.color_id 的 ON DELETE CASCADE 把其下 SKU 行
    # 一并静默删掉（真库读数 2 → 0）。级联是**数据库行为**，mock 面结构上不可见 ⇒ 必须真库。
    _SVC + "ProductUpdatePruneScopeRealDbTest.java": "direct",
    # 类名不含 `RealDb`（`*RealMappingTest`）—— 判据①**不能**只扫 `*RealDbTest` 通配，
    # 否则这一类判据的改名/删除扫不出来（本守卫正是按「谁真去连真 PG」定义集合）。
    # issue #6238：工序**改价的并发面核验**（N=4 并发提交同一工序的同一次调价 ⇒ 价格版本账恰追加 1 行）。
    # 为什么必须真 PG：缺陷是**读-判-写**（`selectById` 读旧价 → 应用层判「价变了吗」→ 条件追加版本行）——
    # 「行锁 + READ COMMITTED 下锁后重读」是**数据库语义**：`SELECT … FOR UPDATE` 命中行的锁持有到事务
    # 提交、后到者阻塞到前者提交后按新版本行重估，mock 面**结构上不可见**（mock 的 `selectById` 恒返回
    # 同一份夹具对象 ⇒ 判据会恒绿）；而「几行版本账落库」本身就是并发下的落库读数。另有两条只真库能证：
    # ① `production_operation_price_versions` 除主键外**无唯一约束**（`pg_indexes` 实测 + 「直接插两行同
    # (operation_id, unit_price) 被库接受」的反向自证）⇒ DDL 零兜底，应用层的闸是唯一防线；
    # ② 并发下的 `created_at` 顺序与「当前价」是否自洽，只能从库内事实读。
    _SVC + "ProductionOperationPriceVersionConcurrentRealDbTest.java": "direct",
    _SVC + "ProductionPartCodeRealMappingTest.java": "direct",
    _SVC + "ProductionScanClaimRealDbTest.java": "direct",
    # issue #6960：余料「回收 × 回收 / 回收 × 报废」的**并发准入**真库判据 ——
    # 为什么必须真 PG：缺陷是**读-判-写**（`require()` 读出 `available` → 应用层判定 → 无条件
    # `updateById`）。条件更新（`WHERE … AND status='available' AND deleted=0`）的全部效力来自
    # **行锁 + 条件重估**：后到者阻塞到先到者提交后按新版本行重估 ⇒ 影响行数 0。mock 面结构上
    # 不可见（mock 的 `updateById` 恒返回 1、也不会因 WHERE 不满足而返回 0 ⇒ 修前形态在 mock 上
    # 恒绿 = 假绿）；而「回收额恰入账一次 / 终态与赢家自洽（回收列表 vs 报废留痕列互斥）」是
    # 并发下的**落库读数**。窗口探针 = `RemnantService#setRecoverProbePauseMillisForTest`（生产恒 0）。
    _SVC + "RemnantRecoverRaceRealDbTest.java": "direct",
    # issue #6960：Agent 批次「执行 × 执行 / 撤销 × 撤销」的**并发准入**真库判据 ——
    # 同款理由（读-判-写 → CAS）：`UPDATE agent_batches SET status='executing' WHERE id=? AND
    # tenant_id=? AND status='preview'`（执行）/ `status IN (done,partial)`（撤销）靠**行锁 + 条件重估**
    # 互斥；mock 面上 `updateById` 恒返回 1 ⇒ 修前「两个请求都 200、各 apply 一轮」完全测不出来。
    # 「恰一轮 apply」的读数由真 `ProductService` 的计数子类现取 + 商品终态真库直读。
    # 窗口探针 = `AgentBatchService#setBatchProbePauseMillisForTest`（生产恒 0）。
    _SVC + "AgentBatchStatusRaceRealDbTest.java": "direct",
    # issue #8285：批次执行租约的**崩溃回收**真库判据 —— 只真 PG 能证的四条（全部落在一条 SQL 的谓词上）：
    # ① 心跳新鲜 ⇒ 回收 0 行（活 job 不被误杀：mock 的 `@Update` 恒返回 1，也不因谓词不满足返回 0 ⇒
    #    「超时谓词是否真的在生效」在 mock 面上整个不可见）；② 心跳超时 / 为空 ⇒ `partial` 且**重复回收 0 行**
    #    （幂等来自 `status='executing'` 谓词的条件重估）；③ 两个 `executor_id` 各持活批次 ⇒ 互不误伤
    #    （含跨租户取数面：`selectExecutingTenantIds` 的 `@InterceptorIgnore` 若失效会当场红）；
    # ④ 终态 `done/partial/reverted/revert_partial` 不被覆盖 + 终态 CAS 的 executor 谓词挡回**僵尸 job**。
    _SVC + "AgentBatchLeaseRecoveryRealDbTest.java": "direct",
    _SVC + "RemnantRecoveryRealDbTest.java": "direct",
    _SVC + "SavingMetricsBoardRealDbTest.java": "direct",
    _SVC + "SkuBatchGuardRealDbTest.java": "direct",
    # issue #6954：入驻审批**并发双 approve** 的真库判据（N=6 同一 pending 申请单 ⇒ 恰 1 次成功、
    # 租户恰 1 行、管理员恰 1 个）。为什么必须真 PG：缺陷是 **check-then-act 且副作用在判之前**
    # （读判 `pending` → 先建租户 + 管理员 + 初始数据 → 最后无条件 `updateById` 收尾）——
    # 「条件更新（`WHERE id=? AND status='pending'`）是否真的只放一个赢家过去」靠的是**行锁 + 条件重估**，
    # mock 面结构上不可见（mock 的 `approveIfPending` 恒返回 stub 值 ⇒ 修前形态在 mock 面上恒绿，
    # 既有 `RegistrationServiceTest` 正是 mock 面、此前对此缺陷零反应）；而「两个租户都真的建出来了」
    # 这个**不可逆副作用**只能从落库事实读（`tenants` / `users` 行数）。
    _SVC + "TenantApplicationReviewCasRaceRealDbTest.java": "direct",
    # issue #6961：商品**状态迁移**（on/off_sale）与**改品整实体回写**的真库并发判据。为什么必须真 PG：
    # ① 四条迁移入口的 CAS（`WHERE id=? AND tenant_id=? AND deleted=0 AND status=<前驱>`）靠**行锁 +
    #    条件重估**互斥 —— mock 面上 `updateById` 恒返回 1 ⇒ 修前「两个请求都 200、终态由后写者决定」
    #    完全测不出来；② 另一半（改品 `updateById` 整实体回写把旧 status 写回 ⇒ 静默回滚并发迁移）
    #    只有在真库上「两条独立连接 + 独立事务 + 窗口探针」才能确定性命中（微秒级窗口 ⇒ 探针关掉必然是
    #    load-dependent 的 flake，不能当证据）；③ 终态只能从落库事实读（`SELECT status FROM products`）。
    #    窗口探针 = `ProductService#setStatusMigrationProbePauseMillisForTest`（生产恒 0）。
    _SVC + "ProductStatusCasRaceRealDbTest.java": "direct",
    # issue #6962（P5·并发；族级跟踪单 #6953 的 P5 包首批 3 处）：会话并发分配 / 知识候选并发双采纳 /
    # 路线与规则删除（跨租户 + 幂等）的**真库并发**判据。为什么必须真 PG：
    # ① 会话并发额度 —— 修前的病是「先 `selectCount(status='active')` 读计数、再 `updateById`（WHERE 仅主键）」
    #    且那个**直觉修法**「`UPDATE … WHERE 子查询计数 < 上限`」**在真 PG 上根本不成立**（超额时谓词不匹配
    #    ⇒ UPDATE 不命中行 ⇒ 不取行锁 ⇒ 两个请求都不阻塞、各自再读到未提交的旧计数 ⇒ 上限照样破）。
    #    这一条**只有真 PG 的行锁语义**能判：mock 的 `updateById` 恒返回 1、`countActiveSessions` 可被随意 stub。
    #    修后的闸 = 先抢会话行（条件更新，影响行数）→ 再 `SELECT … FOR UPDATE` 锁员工行 → 锁内现取计数，
    #    「后到者阻塞到前者提交后重新求值」正是行锁 + 条件重估，mock 面结构上不可见。
    # ② 候选双采纳 —— 「恰一次成功 ⇒ 恰一张卡」是**并发下的落库读数**（`knowledge_cards` 行数），
    #    mock 面只会看到「两条路各调了一次 insert」。
    # ③ 删除的 tenant 限定 + `deleted = 0` + 影响行数 —— 谓词是否真的挡住**跨租户**与**重复删**
    #    是 SQL 行为（真值源 = 对方租户那一行仍 `deleted = 0`），mock 面把 wrapper 整个吃掉
    #    （`markDeletedByIdAndTenant` 是 default 方法 ⇒ mock 下真 wrapper 根本不产生）。
    # 窗口注入（`AgentSessionService#setAssignProbePauseMillisForTest`，生产恒 0）让并发读数从
    # 「微秒级碰运气」变成**确定性**（同 #6928 / #6955 / #6960 的口径）。
    _SVC + "ConcurrentQuotaAdoptDeleteCas6962RealDbTest.java": "direct",
    _MAP + "FabricRemnantMapperTest.java": "via:RemnantTestDb",
    _MAP + "RemnantItemSizeMapperTest.java": "via:RemnantTestDb",
    _SVC + "RemnantServiceTest.java": "via:RemnantTestDb",
    # issue #5652（质检记录 / 成品帘级，V157）：起一次性真 PG 集群 + 生产拦截器装配。
    # 只真 PG 能证的两条：① 实体列集与 V157 的列名**逐列一致**（mock 面上列名写错也恒绿）；
    # ② 租户谓词由 `TenantLineInnerInterceptor` 注入（换租户上下文后 `selectById` 必须读不到）。
    _SVC + "QualityCheckMapperTest.java": "direct",
    # issue #9025：**通知去重**（同一事件 × 同一业务对象 × 同一收件人只落一条）的**真库并发**判据 ——
    # 只真 PG 能证的三件：① 部分唯一索引 `uk_notifications_dedupe` 在**插入那一刻**的原子判定 +
    # 未提交行对并发事务的不可见，共同构成「先查后写」的 TOCTOU 窗口（mock 的计数恒 0、insert 恒成功
    # ⇒ 窗口**结构上不存在**）；② `INSERT … ON CONFLICT (tenant_id, dedupe_key)
    # WHERE dedupe_key IS NOT NULL DO NOTHING` 的**影响行数**（1 = 本次落库 / 0 = 已发）是「谁先到」的
    # 唯一依据，且冲突目标的谓词必须与部分索引逐字匹配（不匹配时 PG 直接报「没有匹配 ON CONFLICT
    # 说明的唯一或者排除约束」）；③ 「通知撞重会不会把**调用方业务事务**打成 aborted」只能从
    # **同一事务**里的业务探针行读出来（注入朴素 insert ⇒ 败方业务探针消失 = 真实回滚；
    # mock 面没有事务，本仓已实证同类读数只能落在这里）。
    _SVC + "NotificationDedupeRaceRealDbTest.java": "direct",
}

# 共用夹具（不是判据本身，但同样必须走收口方法 —— 它是上述三个类的 PG 入口）
FIXTURE_FILE = _SVC + "RemnantTestDb.java"

# 收口方法（单一入口，issue #5192）
FUNNEL = "PgCluster.startOrAbort("
# 本机友好分支的**唯一**合法住所：缺 PG 的处置只许在 PgCluster 里有一份
SKIP_MARKER = "Assumptions.abort("
# CI fail-closed 分支
FAIL_MARKER = "Assertions.fail("


# ────────────────────────────────────────────── 工具

def _java_code_only(text: str) -> str:
    """剥掉注释与字符串字面量，只留**代码**（防「注释里提一句」把判据喂绿）。

    顺序要紧：先块注释（javadoc），再字符串/字符字面量，最后行注释 ——
    否则 JDBC URL 里的 `//` 会被当成行注释、把后半行代码整段吃掉（实测过）。
    """
    text = re.sub(r"/\*.*?\*/", " ", text, flags=re.DOTALL)
    text = re.sub(r'"(?:[^"\\\n]|\\.)*"', '""', text)
    text = re.sub(r"'(?:[^'\\\n]|\\.)*'", "''", text)
    return re.sub(r"//[^\n]*", " ", text)


def _code_of(rel: str) -> str:
    return _java_code_only((REPO_ROOT / rel).read_text(encoding="utf-8"))


def _references_realdb(p: Path) -> bool:
    """该测试源文件是否**在代码里**引用真 PG 装配（注释里提一句不算）。"""
    if p.name == PG_CLUSTER.name:
        return False  # 收口件自身，不是判据
    code = _java_code_only(p.read_text(encoding="utf-8"))
    return "PgCluster" in code or "RemnantTestDb" in code


def _actual_realdb_files() -> set[str]:
    return {
        str(p.relative_to(REPO_ROOT)).replace("\\", "/")
        for p in sorted(TEST_ROOT.rglob("*.java"))
        if _references_realdb(p)
    }


def _job(name: str = JOB) -> dict:
    data = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))
    jobs = data.get("jobs") or {}
    assert name in jobs, f"{WORKFLOW.name} 里找不到 job `{name}`（被改名/删除？issue #5192/#5203）"
    return jobs[name]


def _steps(job: dict) -> list:
    return job.get("steps") or []


def _run_text(step: dict) -> str:
    return step.get("run") or ""


def _shell_code_only(text: str) -> str:
    """剥掉 shell 行注释 —— 防「注释里写一句 `exit 1 不要删`」把判据③喂绿。

    实测教训：本判据的**第一版**用裸子串判定，变异「把真正那句 `exit 1` 换成注释
    `: # 变异：本应 exit 1`」**没有让它变红**（注释里的 `exit 1` 满足了子串检查）——
    正是 `migao-dev-flow` §17.3 的「判据被自己的文案喂绿」家族。故改成
    **剥注释 + 行级精确匹配**（`^\\s*exit 1\\s*$`）。
    """
    return re.sub(r"(?m)(?:^|\s)#[^\n]*", "", text)


# ────────────────────────────────────────────── 判据① 冻结常量

def test_realdb_class_set_is_frozen():
    """真库判据的**类集合**变化即红 —— 删掉 / 改名一份判据不许悄悄发生（issue #5192 判据①）。"""
    expected = set(REALDB_FILES) | {FIXTURE_FILE}
    actual = _actual_realdb_files()
    assert actual == expected, (
        "真库判据集合与冻结常量不一致 —— 若你**有意**新增/删除/改名了一份需要真 PG 的判据，"
        "请同批更新 tests/unit_ci_workflows/test_realdb_failclosed.py 的 REALDB_FILES/FIXTURE_FILE"
        "（本仓口径：判据不许悄悄消失）。\n"
        f"  只在实际集合里（未登记 / 改名）：{sorted(actual - expected)}\n"
        f"  只在冻结常量里（被删 / 改名 / 不再需要真 PG）：{sorted(expected - actual)}"
    )


# ────────────────────────────────────────────── 判据② 单一收口

def test_every_realdb_class_goes_through_the_single_funnel():
    """每个真库测试类都走收口方法，且**一律不带** `Assumptions.*`（issue #5192 判据②）。"""
    problems = []
    for rel, how in sorted(REALDB_FILES.items()):
        code = _code_of(rel)
        if how == "direct":
            if FUNNEL not in code:
                problems.append(
                    f"{rel}: 未调用收口方法 `{FUNNEL})`（{how}）—— 缺 PG 的处置必须收口到 PgCluster")
        else:
            fixture = how.split(":", 1)[1]
            if f"{fixture}.start(" not in code:
                problems.append(f"{rel}: 未经共用夹具 `{fixture}.start(`（{how}）")
        if re.search(r"\bAssumptions\b", code):
            problems.append(
                f"{rel}: 自带 `Assumptions.*` 副本 —— 缺 PG 的处置只许在 PgCluster 里有一份"
                "（复制逻辑 = 下一份拷贝各自演化）")
    assert not problems, "真库判据未收口：\n  " + "\n  ".join(problems)


def test_only_pgcluster_may_abort_on_missing_pg():
    """`Assumptions.abort(` 在整个 admin-api 测试树里**只许有一处**（= PgCluster 的本机分支）。"""
    offenders = []
    for p in sorted(TEST_ROOT.rglob("*.java")):
        code = _java_code_only(p.read_text(encoding="utf-8"))
        if SKIP_MARKER in code and p != PG_CLUSTER:
            offenders.append(str(p.relative_to(REPO_ROOT)).replace("\\", "/"))
    assert not offenders, (
        "「缺 PG ⇒ 跳过」的话术副本又出现了（issue #5192；复制逻辑 = 下一份拷贝各自演化）：\n  "
        + "\n  ".join(offenders)
        + f"\n应当只调 `{FUNNEL})`（本机自动 skip / CI 自动判红都在它内部决定）。"
    )


# ────────────────────────────────────────────── 判据③ CI fail-closed

def test_admin_api_job_fails_closed_without_pg_binaries():
    """`admin-api-test` 必须**同时**有 PG 二进制前置断言与标记注入（issue #5192 判据③）。"""
    steps = _steps(_job())
    assert steps, f"{JOB} job 没有任何 step？"

    # ① 前置断言：某一步的 run 里真的**判缺**（同时提到 initdb 与 pg_ctl、且缺失时**独立一行** exit 1）
    #    —— 剥注释后按 `^\s*exit 1\s*$` 匹配：注释 / `echo "…exit 1…"` 都不算数。
    prechecks = []
    for s in steps:
        code = _shell_code_only(_run_text(s))
        if "initdb" in code and "pg_ctl" in code and re.search(r"(?m)^\s*exit 1\s*$", code):
            prechecks.append(s)
    assert prechecks, (
        f"`{JOB}` job 找不到「PG 二进制前置断言」（判据：某一步的 run 里同时出现 initdb/pg_ctl，"
        "且有**独立的** `exit 1`）。删掉它 ⇒ 镜像换代时真库判据退回**静默 skip（绿）**且无人发现"
        "（issue #5192）。\n"
        f"  现有 step 名：{[s.get('name') for s in steps]}"
    )

    # ② 标记注入：跑 mvnw test 的那一步必须注入 `PgCluster.REQUIRE_REALDB_ENV` 那个键
    src = PG_CLUSTER.read_text(encoding="utf-8")
    m = re.search(r'REQUIRE_REALDB_ENV\s*=\s*"([^"]+)"', src)
    assert m, ("`PgCluster` 里找不到 `REQUIRE_REALDB_ENV = \"…\"` 常量 —— "
               "判据③要拿它跟 workflow 的注入键名比对（两边必须逐字一致）")
    env_key = m.group(1)

    test_steps = [s for s in steps if "mvnw test" in _run_text(s)]
    assert test_steps, f"`{JOB}` job 找不到执行 `mvnw test` 的 step（改名了？）"
    injected = [
        s.get("name") for s in test_steps
        if str(((s.get("env") or {}).get(env_key)) or "").strip().lower()
        not in ("", "0", "false")
    ]
    assert injected, (
        f"`{JOB}` job 的 `mvnw test` step 未注入真库标记 `{env_key}`（真值 = 非空且非 0/false）。"
        "不注入 ⇒ 缺 PG 时 `PgCluster.startOrAbort()` 走本机分支（`Assumptions.abort`）⇒ "
        "CI 上「缺 PG」照样是**绿**（issue #5192 的原始病灶）。\n"
        f"  实际 env：{[(s.get('name'), s.get('env')) for s in test_steps]}"
    )


# ────────────────────────────────────────────── 判据④ fail-closed 分支存在且在 abort 之前

def test_pgcluster_keeps_fail_closed_branch_before_abort():
    """`PgCluster` 里 `Assertions.fail(` 必须存在、且**排在** `Assumptions.abort(` 之前（判据④）。"""
    code = _code_of(str(PG_CLUSTER.relative_to(REPO_ROOT)).replace("\\", "/"))
    assert FAIL_MARKER in code, (
        f"`PgCluster` 里没有 `{FAIL_MARKER}` 分支 —— 有人把 fail-closed 改回了纯 abort："
        "CI 上缺 PG 会退回**静默 skip（绿）**（issue #5192）。"
    )
    assert SKIP_MARKER in code, (
        f"`PgCluster` 里没有 `{SKIP_MARKER}` —— 本机开发友好分支被删了？"
        "（本机没装 PG 时 `mvnw test` 会直接红）"
    )
    assert code.index(FAIL_MARKER) < code.index(SKIP_MARKER), (
        f"`{FAIL_MARKER}` 出现在 `{SKIP_MARKER}` **之后** ⇒ fail-closed 分支永不执行"
        "（abort 先抛出），而「代码里有 fail」这种弱断言照样绿 —— 顺序即语义（issue #5192）。"
    )


# ══════════════════════════════════════ Python 侧（issue #5203）══════════════════════════
# 病灶（与 Java 侧**同形但不同源** ⇒ #5199 治不到）：`ci-workflow-tests`（`ci workflow helper
# unit tests`）里 13 个真库模块的 PG 探测**只认 `PATH`**（`shutil.which`），而 runner 的 PG
# 二进制在 `/usr/lib/postgresql/16/bin`（**不在 PATH**）⇒ 83 条真库判据在 CI 上**一直静默 skip
# 成绿**（实测：CI 87 skip；「只藏 PG 三个二进制」精确复现 83 条）。
# 收口件 = `tests/unit_ci_workflows/pg_cluster.py`（发现 + 处置），夹具 = `conftest.realdb_binaries`。
PY_TESTS = REPO_ROOT / "tests" / "unit_ci_workflows"
PY_FUNNEL = PY_TESTS / "pg_cluster.py"
PY_JOB = "ci-workflow-tests"
#: 本守卫自身会**提到** PG 关键词与夹具名 ⇒ 扫描时必须排除（否则判据把自己判红）
SELF = "test_realdb_failclosed.py"
#: 非测试模块（收口件 / 夹具 / 包标记，都不是判据）
_NOT_TESTS = {SELF, PY_FUNNEL.name, "conftest.py", "__init__.py"}


def _py_code_only(text: str) -> str:
    """剥掉注释与字符串**内容**，只留代码（防「注释里提一句」把判据喂绿 —— #5199 的 M4 变异实证过）。"""
    text = re.sub(r'"""(?:.|\n)*?"""', '""', text)
    text = re.sub(r"'''(?:.|\n)*?'''", "''", text)
    text = re.sub(r'"(?:[^"\\\n]|\\.)*"', '""', text)
    text = re.sub(r"'(?:[^'\\\n]|\\.)*'", "''", text)
    return re.sub(r"#[^\n]*", " ", text)


def _load_py_funnel():
    """按**路径**加载收口件（不依赖 pytest 的 import 模式；判据⑤~⑦ 都读它的真值）。"""
    spec = importlib.util.spec_from_file_location("_pg_cluster_under_test", PY_FUNNEL)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _docstring_ids(tree) -> set[int]:
    """模块 / 类 / 函数**文档串**的节点 id（文档串也是「文案」，判据⑤必须排除）。

    ⚠️ 只认这四类节点的 `body[0]`：`ast.Lambda` / `ast.IfExp` 也有 `body`，但那是**表达式**
    （不可下标）—— 实测踩过 `TypeError: 'Attribute' object is not subscriptable`。
    """
    out: set[int] = set()
    for node in ast.walk(tree):
        if not isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        body = node.body
        if not body:
            continue
        first = body[0]
        if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant) \
                and isinstance(first.value.value, str):
            out.add(id(first.value))
    return out


def _actual_py_realdb_modules() -> set[str]:
    """AST 判「这个测试模块**真的**依赖真 PG」（注释 / 文档串里提一句**不算**）。

    两条信号任一命中：① 引用收口夹具 / 收口模块（`realdb_binaries` / `pg_cluster`）；
    ② argv 里出现**恰为** `"initdb"` / `"pg_ctl"` 的字符串常量（= 自己起集群，正是要拦的拷贝形态）。
    本仓有 7 个文件只在**注释 / 文档串**里提 `docker-entrypoint-initdb.d`（`initdb` 的中止语义），
    它们**不是**真库判据 —— 所以判据必须建在 AST 上，不能扫裸子串。
    """
    found: set[str] = set()
    for p in sorted(PY_TESTS.glob("test_*.py")):
        if p.name in _NOT_TESTS:
            continue
        tree = ast.parse(p.read_text(encoding="utf-8"))
        docs = _docstring_ids(tree)
        for node in ast.walk(tree):
            if isinstance(node, ast.Name) and node.id in {"realdb_binaries", "pg_cluster"}:
                found.add(p.name)
                break
            if isinstance(node, ast.Constant) and isinstance(node.value, str) \
                    and id(node) not in docs and node.value in {"initdb", "pg_ctl"}:
                found.add(p.name)
                break
    return found


#: PG 关键词（判据⑥的全树扫描用；`\bPG\b` 防命中 `PGN` 之类）
_PG_KEYWORD = re.compile(r"(?i)postgres|initdb|pg_ctl|真库|\bPG\b")


def _pg_skip_calls_in(p: Path) -> list[str]:
    """该文件里**代码层面**的 `pytest.skip(...)` 调用中命中 PG 关键词的那些。

    ⚠️ 用 AST 取**调用节点的源码段**（`ast.get_source_segment`）：注释**不在**节点源码里 ⇒
    「注释里写一句 `pytest.skip` 说明历史」不会把判据喂红（本判据第一版就自伤在这里：
    `conftest.py` 有一条解释病灶的注释里带了 `pytest.skip`）。
    """
    text = p.read_text(encoding="utf-8")
    out: list[str] = []
    for node in ast.walk(ast.parse(text)):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) \
                and node.func.attr == "skip" and isinstance(node.func.value, ast.Name) \
                and node.func.value.id == "pytest":
            seg = ast.get_source_segment(text, node) or ""
            if _PG_KEYWORD.search(seg):
                out.append(f"{p.name}:{node.lineno}: {seg.splitlines()[0].strip()}")
    return out


# ────────────────────────────────────────────── 判据⑤ 冻结常量（Python 侧）

def test_python_realdb_module_set_is_frozen():
    """依赖真 PG 的 **Python** 测试模块集合 == 收口件的冻结登记表（issue #5203 判据⑤）。"""
    expected = set(_load_py_funnel().REALDB_TEST_MODULES)
    actual = _actual_py_realdb_modules()
    assert actual == expected, (
        "真库（Python）判据集合与冻结登记表不一致 —— 有意新增 / 删除 / 改名一份真库判据时，"
        "请同批更新 tests/unit_ci_workflows/pg_cluster.py 的 REALDB_TEST_MODULES"
        "（本仓口径：判据不许悄悄消失，也不许悄悄多一份拷贝）。\n"
        f"  只在实际集合里（未登记 / 改名 / 新增）：{sorted(actual - expected)}\n"
        f"  只在登记表里（被删 / 改名 / 不再需要真 PG）：{sorted(expected - actual)}"
    )


# ────────────────────────────────────────────── 判据⑥ 单一收口（Python 侧）

def test_only_py_funnel_may_skip_on_missing_pg():
    """「缺 PG ⇒ skip」的副本只许在收口件里（issue #5203 判据⑥；**剥注释与字符串后**判定）。"""
    funnel = _load_py_funnel()
    problems: list[str] = []
    for name in sorted(funnel.REALDB_TEST_MODULES):
        code = _py_code_only((PY_TESTS / name).read_text(encoding="utf-8"))
        if "pytest.skip(" in code:
            problems.append(
                f"{name}: 自带 `pytest.skip(` —— 缺 PG 的处置只许在 pg_cluster.require_pg()")
        if "realdb_binaries" not in code:
            problems.append(f"{name}: 未经收口夹具 `realdb_binaries`（自己解析二进制路径？）")
        if re.search(r"\bshutil\.which\b", code):
            problems.append(f"{name}: 又出现 `shutil.which`（只认 PATH = 本 issue 的病灶）")
    # 全树：任何「PG 关键词 + pytest.skip」只许出现在收口件里（AST 取调用源码段 ⇒ 注释不算）
    for p in sorted(PY_TESTS.rglob("*.py")):
        if p.name in {PY_FUNNEL.name, SELF}:
            continue
        problems.extend(_pg_skip_calls_in(p))
    assert not problems, (
        "Python 侧真库判据未收口（issue #5203；复制逻辑 = 下一份拷贝各自演化）：\n  "
        + "\n  ".join(problems)
        + "\n应当只调收口夹具 `realdb_binaries`（缺 PG 时 CI 判红 / 本机 skip 都在它内部决定）。"
    )


# ────────────────────────────────────────────── 判据⑦ 标记语义 + 行为级 fail-closed

def test_require_realdb_flag_is_fail_closed(monkeypatch):
    """标记语义（非空且非 0/false）+ **行为级** fail-closed（改回纯 skip ⇒ 红，issue #5203 判据⑦）。"""
    funnel = _load_py_funnel()
    for value, expected in (("1", True), ("true", True), ("yes", True),
                            ("0", False), ("false", False), ("", False)):
        monkeypatch.setenv(funnel.ENV_REQUIRE_REALDB, value)
        assert funnel.require_realdb() is expected, (
            f"`{funnel.ENV_REQUIRE_REALDB}={value!r}` 应判 {expected}（真值 = 非空且非 0/false）")
    monkeypatch.setattr(funnel, "missing", lambda: list(funnel.PG_BINARIES))

    monkeypatch.delenv(funnel.ENV_REQUIRE_REALDB, raising=False)
    # 无标记 ⇒ 必须 `Skipped`（本机开发友好）。若改判成 `Failed`，异常逃出上下文管理器 ⇒ 红。
    with pytest.raises(pytest.skip.Exception):
        funnel.require_pg()

    monkeypatch.setenv(funnel.ENV_REQUIRE_REALDB, "1")
    # ⚠️ 这里**不能**用 `pytest.raises(pytest.fail.Exception)`：真回归（改回纯 skip）抛的是
    # `Skipped`，它会**逃出**上下文管理器被 pytest 记成「跳过」—— 判据自己变成静默绿。
    # 故显式捕获后**断言异常类型**（「抛了别的」与「什么都没抛」都判红）。
    captured: BaseException | None = None
    try:
        funnel.require_pg()
    except BaseException as exc:  # noqa: BLE001 —— 含 pytest.skip.Exception（最危险的回归形态）
        captured = exc
    assert isinstance(captured, pytest.fail.Exception), (
        f"带 `{funnel.ENV_REQUIRE_REALDB}=1` 且缺 PG 时，`require_pg()` 的结果是 "
        f"{type(captured).__name__ + '（' + str(captured) + '）' if captured else '**什么都没抛**'} "
        "—— 必须判 **FAIL**（`pytest.fail`），不是 skip、更不是静默通过："
        "CI 上「真库判据没跑」绝不能是绿（issue #5203）。"
    )


# ────────────────────────────────────────────── 判据⑧ CI fail-closed（Python 侧）

def test_ci_workflow_tests_job_fails_closed_without_pg_binaries():
    """`ci-workflow-tests` 必须**同时**有 PG 二进制前置断言与标记注入（issue #5203 判据⑧）。"""
    steps = _steps(_job(PY_JOB))
    assert steps, f"{PY_JOB} job 没有任何 step？"
    prechecks = [
        s for s in steps
        if "initdb" in _shell_code_only(_run_text(s))
        and "pg_ctl" in _shell_code_only(_run_text(s))
        and re.search(r"(?m)^\s*exit 1\s*$", _shell_code_only(_run_text(s)))
    ]
    assert prechecks, (
        f"`{PY_JOB}` job 找不到「PG 二进制前置断言」（判据：某一步的 run 里同时出现 initdb/pg_ctl，"
        "且有**独立的** `exit 1`）。删掉它 ⇒ 镜像换代时 Python 侧真库判据退回**静默 skip（绿）**"
        f"且无人发现（issue #5203）。\n  现有 step 名：{[s.get('name') for s in steps]}"
    )
    env_key = _load_py_funnel().ENV_REQUIRE_REALDB
    test_steps = [s for s in steps if "pytest" in _run_text(s)]
    assert test_steps, f"`{PY_JOB}` job 找不到执行 pytest 的 step（改名了？）"
    injected = [
        s.get("name") for s in test_steps
        if str(((s.get("env") or {}).get(env_key)) or "").strip().lower()
        not in ("", "0", "false")
    ]
    assert injected, (
        f"`{PY_JOB}` job 的 pytest step 未注入真库标记 `{env_key}`（真值 = 非空且非 0/false）。"
        "不注入 ⇒ 缺 PG 时 `pg_cluster.require_pg()` 走本机分支（skip）⇒ CI 上「缺 PG」照样是**绿**"
        f"（issue #5203 的原始病灶）。\n  实际 env：{[(s.get('name'), s.get('env')) for s in test_steps]}"
    )
