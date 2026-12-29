-- ================================================================
-- ⚠️⚠️ 已废弃（DEPRECATED）—— 请勿用于新建库 / 重建环境 ⚠️⚠️
-- ================================================================
-- 本文件是 **2026-05-30 的一次性快照**，此后未随迁移链更新，**两个方向都已失真**
-- （2026-09-11 实测，逐表比对 backend/admin-api/src/main/resources/db/init/schema.sql）：
--
--   本文件缺失（schema.sql 已有，共 85 张）：
--     business_no_counters
--      业务单号当日序号计数器（V262，issue #10466 —— 单号压缩为 yyMMdd-NNN 后跨实例 / 重启
--      安全地取当日序号；tenant_id 区分租户，全局单号 tenant_id = 0）。
--     customer_payment_identities, finance_statement_imports, finance_statement_lines
--      账单流水对账（V266，issue #10479 —— 图片导入识别、自动/人工匹配与最终确认门；
--      三张表一起：付款身份、导入批次、逐行流水/匹配建议）。
--     kf_suites, kf_channels, kf_inbox, kf_sync_cursor, kf_session_remote,
--     kf_send_budget, kf_outbox, kf_policies, kf_agents, kf_media,
--     kf_customer_link, kf_handoff, kf_customer_bindings
--     tenant_doc_headers
--      单据抬头（V256，issue #10373 —— 企业信息里管理多条「企业名称 / 地址 / 电话」，
--      打印单据默认用默认抬头并可切换；缺这张表，「多抬头」只能退回企业名一份）。
--     tenant_print_fields
--      打印字段自定义（V265，issue #10475 —— 每租户一行，config 为 JSON 文本；打印单据按企业
--      设置勾选上纸字段，缺这张表 ⇒ 企业设置保存打印字段会报错）。
--      企微顾客 ↔ 客户档案绑定（V227，issue #9574 —— 新客户 = 没有客户档案；
--      绑定后回填该身份下所有会话的 customer_id，老客户可带出订单/售后）。
--      微信客服 AI 智能客服（V217，issue #9161 —— 通道/会话镜像/预算/发件箱；
--      复用 sessions/agent_sessions，不另起会话真相）。
--     playbooks
--      口径卡（V210，issue #8175 —— 企业级可执行口径：trigger / counter 是**结构化条件语言 JSON**
--      （不是自然语言）、state 三态 draft / active / retired。缺这张表，「纠正一次 → 全企业受益」
--      就无处落地，而把口径塞进 user_memories 会被后写覆盖先写）。
--     playbook_reproductions
--      口径卡复现证据（V212，issue #8175 P2 —— 哪个员工在哪个会话里复现过同一口径；
--      唯一索引按 (tenant_id, playbook_key, value_key, employee_id) ⇒
--      COUNT(DISTINCT employee_id) = 「几个不同员工」。缺这张表，「N 个员工复现才晋升」
--      就只能靠猜，而 P1 的幂等语义会**丢掉**第二个员工的证据）。
--     agent_batches, agent_batch_items
--      批量更新的批次资源（V127，issue #5314 服务端包 —— 一张批次 + 一张逐条明细；
--      明细的 old_value 是**撤销的唯一依据**，**不得**改用 audit_logs：审计是有界 fail-open、丢行允许），
--     briefing_actions
--      决策采纳记录（V204，issue #8260 —— 「AI 建议了什么 → 人做了什么」的后半句；
--      item_key = 标题 sha256 前 16 位，不存原文；记录 ≠ 采纳）。缺这张表，
--      「建议之后到底有没有人管」就永远只能靠回忆。
--     client_request_keys, craft_calc_configs, daily_briefings, fabric_remnants,
--     raw_material_scraps
--       报废原料台账（V264，issue #10469 —— 裁剪后订单终止时不可回库的批次原料，零价值；展示在余料台账页）,
--     finance_transactions,
--     receipt_allocations
--      客户收款核销（V176，issue #7370 段 3 —— 一笔收款冲抵多张订单；现金真值仍在 finance_transactions，
--      本表只记「冲到哪张单、各多少」，故与 finance_transactions 必须**一起**出现在缺失清单里），
--     rework_orders
--      返工单（V185，issue #7377 段 2 —— 售后工单 → 返工 → 完成回写；同一售后单同时只能有一个
--      未完结返工单，由部分唯一索引兜住）。缺这张表，「已闭环但返工单还在做」就无从判定。
--     production_operation_handovers
--      占工移交记录（V279，issue #10813 —— 报工=占工，A 把整道工序的占工流水直接移交给同工序权限的 B；
--      缺这张表，移交记录与工资归属审计无处落）。
--     stocktakes, stocktake_items
--      盘点单（V184，issue #7373 段 2 —— 按仓库出任务 → 录实盘 → 差异经 `approvals.stocktake_diff` 审批后调整）。
--      两张必须一起列：单头没有明细就是一张空任务，明细没有单头就没有「哪次盘点的快照」。
--     warehouses, stock_transfers, stock_transfer_items
--      多仓与调拨（V182，issue #7373 段 1）。三张必须**一起**列：调拨单头与明细分表，
--      而「仓库」在本迁移前只是若干表上的**文本字段**；缺任何一张，「调拨两端数量守恒」都无从判定。
--     approvals
--      具名审批（V181，issue #7374 段 1 —— 改价 / 超授信 / 退款 / 采购超额 / 盘点差异五类共用一张表）。
--      **业务对象不存审批结论副本**：订单等按 object_ref 读本表；超授信类单次消费（consumed_at）。
--     customer_sku_prices, vip_level_prices, sku_tier_prices
--      价格本三张（V179，issue #7375 段 1 —— 协议价 / 等级价 / 阶梯价）。三张必须**一起**列出：
--      解析优先级就在它们之间判定（协议 > 等级 > 阶梯 > SKU 标准价），缺任何一张都会让
--      「该按哪个价」失去依据；四层皆无时的「未定价」也不是 0 元。
--     knowledge_gaps
--       知识缺口（V223，issue #9523 —— C 端 knowledge_search 未命中的归一化 query，
--       按 (tenant_id, query_text) 累加 hit_count；商家按被问次数补卡）。缺这张表，
--       「顾客问了什么没答上」就只剩日志，补卡只能靠猜。
--     knowledge_candidates,
--     knowledge_cards, processing_fee_combination_versions, processing_fee_combinations,
--     processing_orders, processing_order_sets, processing_position_operations,
--     processing_set_part_tokens,
--     production_instance_repricing_logs,
--     production_crafts,
--     production_operation_definitions, production_operation_definition_versions
--      生产配置域重构的工序定义 + 版本账（V249，issue #10174 —— 一租户一道逻辑工序一行、
--      单一价源；旧变体工序库/价目矩阵仍在，切换后旧表才退场），
--     production_operation_conditions, production_special_options
--      生产配置域 P2a 条件（触发维 ID）+ 特殊选项（对客价）表（V252，issue #10206 ——
--      旧 production_route_rules 过渡期仍作兼容镜像），
--     production_route_template_operations, production_route_template_positions
--      生产配置域 P2b 路线模板子表（V253，issue #10207 —— 主线/适用帘种关系化、无序集合；
--      旧 JSONB 列过渡期仍作兼容镜像），
--     production_operation_position_price_versions,
--     production_operation_positions, production_operation_price_versions, production_operations,
--     production_option_factors,
--     production_option_routings, production_route_rules, production_route_signals,
--     production_route_templates, production_routing_versions,
--     production_routings,
--     order_shipments, order_shipment_items
--      发货单 + 发货明细（V132，issue #5648 —— 工人拍照生成发货单 + 订单发货状态闭环）：
--      前者是**服务端留痕**（谁 / 何时 / 哪张单 / 照片引用 / 识别结果），后者是
--      「这一单**实际发了多少**」（实发套/件/卷 —— 与 order_logistics 分开：后者是物流面、
--      无数量列，少发/错发曾因此不可核）；该真值的唯一 owner = order_shipment_items，
--      issue #5651（纸面）只消费。
--     order_shipment_items（同 V132：实发套/件/卷，唯一 owner）,
--     piecework_settlements
--      计件**结算单**（V156，issue #5653 —— 一行 = 某租户 × 某期间(YYYY-MM) × 某工人的
--      应发金额凭证，**生成即冻结**：金额与明细逐值取自 piecework/summary 的同一次聚合读数，
--      作废 = 置 voided_at 留痕（不物理删）、活跃单由部分唯一索引
--      uk_piecework_settlements_active (tenant_id, period, worker_name)
--      WHERE voided_at IS NULL AND deleted = 0 保证同期间同工人至多一张 ⇒ 要改就作废重开），
--     quality_inspections
--      质检记录（V157，issue #5652 —— 一行 = **一件成品帘**（order_item_id 级，用户 2026-10-16 逐字裁定
--      「是按成品帘来检查的」）⇒ **没有** operation_id 列；记 检验人 / 检验时刻 / 判定（pass·rework·scrap）
--      / 不合格原因（判定≠pass 时必填，服务层裁）；与报工是**两套并存、互不覆盖**的口径
--      （报工 = 数量事实、质检 = 成品帘判定）—— 质检不重算报工数量、不参与计件），
--     supplier_payments
--      供应商付款（V174，issue #7369 段 3-B —— 一行 = 一笔付款：金额 / 日期 / 方式 / 回单号 / 状态，
--      作废留痕不物理删），
--     supplier_payment_allocations
--      付款冲抵明细（同 V174 —— 一行 = 这笔钱冲到哪张入库单、多少；合计 ≤ 付款额、单张单累计 ≤ 该单金额），
--     purchase_orders, purchase_order_items, purchase_order_receipts
--      采购单 + 明细 + 收货记录（V175，issue #7369 段 4 —— 一单可多次收货：头/明细/每次到货各一行；
--      「已收多少」是 Σ 收货的派生值，不在明细上累加；提前关闭留原因、不删单），
--     suppliers
--      供应商主数据（V170，issue #7369 P0-1 段 1 —— 一行 = 一家供应商：名称 / 联系人 / 电话 /
--      账期天数（NULL=未设置、0=现结、正数=N 天）/ 状态（active|inactive）/ 备注）。
--      与入库单上的 `supplier` **文本列**不是同一件东西：那是单据快照，这是档案（可改名、可停用、
--      被多张单据引用）；单据侧 `supplier_id` 引用属 issue #7369 段 2，本条只登记表本身，
--     production_work_logs, remnant_small_item_specs, role_permissions,
--     session_states, stock_ledger_entries,
--     tenant_param_audit（V131，issue #5131 §22 P6：企业参数变更留痕 = 一行一个参数键的一次变更；
--       与 worker_report_audits 同族 —— 只追加 + 「身份是怎么确定的」，且**不在**配置写入的事务里），
--     tenant_payment_qrcodes, user_suggestion_prefs, worker_sessions,
--     inbound_orders, inbound_order_items, stock_batches,
--     warehouse_locations, outbound_orders, outbound_order_items, finished_goods_stock
--     （后四张 = V196 / issue #7750 的成品仓 + 出库单）
--     print_logs
--      打印流水（V201，issue #7902 —— 一行 = 一次「发起打印」的事实：谁 / 何时 / 哪张单 /
--      哪份纸（sales·processing·quotation·labels）/ 纸型 / 张数 / 通道（browser·ble）/ 结果。
--      append-only：没有 update/delete 入口、没有 deleted 列 —— 「打过没有」是事实，不是可撤销状态；
--      订单列表的「已打印」聚合只认 status='fired'（failed 表示纸没出来，算进去会让商家误以为打过了）），
--     （入库单 / 批次，V111，issue #5034 —— 批次号自动生成 + 自动加库存 + 移动加权平均成本；
--     inbound_labels
--      入库标签（V134，issue #5052 P2 —— 一行 = 一个入库单明细行 = 一张 50×30mm 标签：
--      短码 = 8 位 Crockford Base32（去 I/L/O/U）、部分唯一索引建在**有效码**
--      COALESCE(short_code, revoked_code) 上、print_count 原子自增、撤销 = short_code 置 NULL
--      （原码留档 revoked_code）⇒ 扫码 410），
--     stock_batch_closures
--       批次损耗结清台账（V276，issue #10745 —— 用尽/报废时按「入库 − 累计裁出」一次结算；一批次一条、不可变）
--     stock_batch_consumptions
--      批次消耗台账，V116，issue #5145 阶段 1 —— 一行 = 一次批次余量变更（负 = 派工扣减、
--      正 = 作废回补）；余量是**派生值** = stock_batches.quantity + Σ(delta)，不原地改批次行；
--     user_memories, worker_report_audits
--      入库单的行业依据见 docs/curtain-selling-method-industry-research.md §1/§8.2）
--     （production_option_factors / production_option_routings = V59，issue #4230 Java 侧；
--       production_route_signals / production_routing_versions = V60，issue #4308 路线可配；
--       processing_fee_combinations / processing_fee_combination_versions = V68，issue #4386
--       加工费组合定价；
--       production_operation_positions / production_route_templates / production_route_rules
--       = V71，issue #4427 = 母单 #4423 P1/3 工序路线模型重构 —— **纯增量**三张新表；
--       production_operation_position_price_versions = V86，issue #4587 = 母单 #4586 包A
--       —— 部位价目矩阵格的**计件单价**版本账（改价必须留痕）；
--       production_instance_repricing_logs = V94，issue #4709 C
--       —— 未定价实例的**显式补价**动作账（只补 NULL、已有价不动；留痕 + 可回滚）；
--       production_crafts = V72，issue #4432 = 母单 #4423 P2/3 —— 商户级默认工艺
--       （重构后路线模板没有工艺维 ⇒ 缺 craft 不能从默认路线取）；
--       craft_calc_configs = V80，issue #4528 = 包 E —— 算料公式租户级配置
--       （缺行 = 用引擎默认值，**不插种子行**）；
--       processing_order_sets / processing_set_part_tokens = V92，issue #4698 切片 ⓪
--       —— 套号落库 + 一部位一码的码载体（扫码报工闭环的数据层地基）；
--       worker_sessions / worker_report_audits = V98，issue #4733
--       —— 工人登录态（报工身份的**唯一根**：服务端解身份、忽略 body 同名字段）+ 报工身份旁路账；
--       cutting_height_configs = V140，母单 #5161 —— 裁高（定高）租户级配置
--       （缺行 = 用默认种子，**不插种子行**）；
--       worker_page_configs = V141，母单 #5161 —— 工人端页面开关（租户级，缺行 = 默认全开）；
--       ⚠️ 只承载**页面可见性**，不是权限码（工人 session 的 permissions 恒为 []）；
--       scheduled_tasks = V149，issue #6486 —— 定时任务（用户口中的「预约」）：
--       一行 = 一条在未来某时刻要投递的提醒；三件套 criterion / action_label / action_url
--       全 NOT NULL ⇒ 没有处置入口的待办**建不出来**；到点只投站内通知、**不执行业务写**；
--     order_session_events
--      订单会话事件（V230，issue #9710 —— 建单成功落 created / 取消落 cancelled；
--      与 orders.source_session_id 是「事件流 vs 当前归因」，缺它只能靠推导会话阶段）；
--   本文件仍会创建，但**早已被迁移 DROP**（共 4 张）：
--     knowledge_documents, knowledge_sync_history, rag_chunks,   ← V36 迁移 DROP
--     quick_reply_templates
--
--
--   ⚠️ 后续新增（本快照之后落库的表，同样不在本文件里）：
--     tenant_logistics_configs
--      物流取号**租户级配置**（V209，issue #8698 P0）。单行/租户，**缺行 = 全 manual**
--      （今天的手填单号能力）；只存承运商选择，不存任何凭据。
--     tenant_waybill_settings, tenant_waybill_accounts, waybill_orders
--      物流取号 P1a（V226，issue #9573，**已开发、暂不开放**）：租户授权/开关 · 每承运商面单账号
--      （凭据只存 AES-256-GCM 密文）· 运单生命周期（一单一活跃运单，重复取号回放）。
--      三张必须一起列：没有授权/账号，取号不成立；没有运单记录，重复取号 = 重复计费且无法绑定发货。
--     print_stations, print_station_pair_codes
--      生意管家打印站（V239，issue #9871）：带打印机的电脑上的常驻代理（设备身份，不绑 ERP 账号）
--      + 一次性配对码（打印站用码换设备 token，库里只存 token 哈希）。
--     print_station_jobs
--      打印站任务（V240，issue #9871）：一次 = 某单据 → 某打印站的某台打印机；打印页 token 只存哈希、一次性、10 分钟。
-- 即：拿它建库会**同时**缺表和多出已废弃的表 —— 不是"旧一点"，是错的。
--
-- ✅ 正确入口（单一事实源）：
--   - 新建库：`backend/admin-api/src/main/resources/db/init/schema.sql`（bootstrap，与迁移链对齐，CI 起栈用的就是它）
--   - 结构变更：`backend/admin-api/src/main/resources/db/migration/V{n}__*.sql`
--     并同步 `schema.sql`（跨源漂移守卫见 tests/unit_ci_workflows/test_schema_integrity.py）
--
-- 保留本文件仅为历史归档（外部 runbook / 审计可能引用路径，故未直接删除）。
-- ================================================================
-- 米高智能商家管理系统 - 全量建表脚本 (PostgreSQL 14+)
-- ================================================================
-- 生成时间: 2026-05-30（快照，已冻结）
-- 用途: 在全新 PostgreSQL 数据库上一次性执行，创建全部表结构、索引、
--       RLS 策略及必要种子数据
-- 执行方式: psql -U <user> -d <database> -f schema_full.sql
-- 幂等性: 所有语句使用 IF NOT EXISTS / ON CONFLICT DO NOTHING，可重复执行
-- 编码: UTF-8
-- ================================================================

-- ================================================================
-- 0. 启用必要的扩展
-- ================================================================
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ================================================================
-- 1. 租户与用户系统
-- ================================================================

-- 租户表：多租户系统核心，所有业务表通过 tenant_id 关联
CREATE TABLE IF NOT EXISTS tenants (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(128) NOT NULL,
    code VARCHAR(64) UNIQUE NOT NULL,
    industry VARCHAR(64),
    status VARCHAR(32) DEFAULT 'active',
    auth_config JSONB DEFAULT '{}',
    bailian_config JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- 用户表：系统登录用户，包含管理员、运营、客服等角色
CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    phone VARCHAR(32),
    password_hash VARCHAR(255),
    nickname VARCHAR(128),
    avatar VARCHAR(512),
    position VARCHAR(128),
    role VARCHAR(64),
    permissions TEXT,
    session_ttl INTEGER DEFAULT 3600,
    status VARCHAR(32) DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- 平台管理员表：超管账号，平台级，无租户归属
CREATE TABLE IF NOT EXISTS platform_admins (
    id VARCHAR(64) PRIMARY KEY,
    phone VARCHAR(32) UNIQUE NOT NULL,
    password_hash VARCHAR(255),
    nickname VARCHAR(128),
    status VARCHAR(32) DEFAULT 'active',
    last_login_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE platform_admins IS '平台管理员（超管），平台级账号，无租户归属';

-- 角色表：RBAC 角色定义
CREATE TABLE IF NOT EXISTS roles (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(128) NOT NULL,
    code VARCHAR(64) NOT NULL,
    description TEXT,
    status VARCHAR(32) DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0,
    UNIQUE(tenant_id, code)
);

-- 权限表：RBAC 权限定义
CREATE TABLE IF NOT EXISTS permissions (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(128) NOT NULL,
    code VARCHAR(64) NOT NULL,
    resource_type VARCHAR(64),
    resource_id VARCHAR(64),
    action VARCHAR(64),
    description TEXT,
    status VARCHAR(32) DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0,
    UNIQUE(tenant_id, code)
);

-- 用户角色关联表
CREATE TABLE IF NOT EXISTS user_roles (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    user_id VARCHAR(64) NOT NULL REFERENCES users(id),
    role_id VARCHAR(64) NOT NULL REFERENCES roles(id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0,
    UNIQUE(user_id, role_id)
);

-- 用户身份表：支持多种登录方式（微信小程序、公众号、密码等）
CREATE TABLE IF NOT EXISTS user_identities (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    user_id VARCHAR(64) NOT NULL REFERENCES users(id),
    identity_type VARCHAR(32) NOT NULL,  -- wechat_mini / wechat_mp / password
    app_id VARCHAR(128),
    openid VARCHAR(128),
    unionid VARCHAR(128),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- ================================================================
-- 2. 商品与分类
-- ================================================================

-- 商品分类表：支持多级分类
CREATE TABLE IF NOT EXISTS categories (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(128) NOT NULL,
    parent_id VARCHAR(64) REFERENCES categories(id),
    level INTEGER DEFAULT 1,
    sort_order INTEGER DEFAULT 0,
    icon VARCHAR(512),
    status VARCHAR(32) DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- 商品表：含库存管理、SKU 矩阵相关字段
CREATE TABLE IF NOT EXISTS products (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(255) NOT NULL,
    category_id VARCHAR(64) REFERENCES categories(id),
    base_price DECIMAL(10, 2) DEFAULT 0.00,
    description TEXT,
    main_image VARCHAR(512),
    images JSONB DEFAULT '[]',
    knowledge_base_id VARCHAR(64),
    stock INTEGER DEFAULT 0,
    stock_warning_threshold INTEGER DEFAULT 10,
    status VARCHAR(32) DEFAULT 'active',
    sku_code VARCHAR(30),
    stock_deduction_mode VARCHAR(20) DEFAULT 'on_order',
    sales_count INTEGER DEFAULT 0,
    sales_amount DECIMAL(12,2) DEFAULT 0,
    edited_by VARCHAR(50),
    edited_at TIMESTAMP WITH TIME ZONE,
    has_processing BOOLEAN DEFAULT FALSE,
    recommended BOOLEAN DEFAULT FALSE,           -- 商家推荐标记（C 端新品推荐位展示依据）
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

COMMENT ON COLUMN products.stock IS '库存数量';
COMMENT ON COLUMN products.stock_warning_threshold IS '库存预警阈值';
COMMENT ON COLUMN products.sku_code IS '商品货号';
COMMENT ON COLUMN products.stock_deduction_mode IS '库存扣减模式: on_order / on_payment';
COMMENT ON COLUMN products.sales_count IS '累计销量';
COMMENT ON COLUMN products.sales_amount IS '累计销售额';
COMMENT ON COLUMN products.has_processing IS '是否含加工项';

-- 商品颜色分类表
CREATE TABLE IF NOT EXISTS product_colors (
    id BIGSERIAL PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    product_id VARCHAR(64) NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    color_name VARCHAR(30) NOT NULL,
    main_color_hex VARCHAR(7),
    color_image_url TEXT,
    remark VARCHAR(30),
    sort_order INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
COMMENT ON TABLE product_colors IS '商品颜色分类表，每商品最多200种颜色（应用层校验）';

-- 商品 SKU 矩阵表
CREATE TABLE IF NOT EXISTS product_skus (
    id BIGSERIAL PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    product_id VARCHAR(64) NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    color_id BIGINT REFERENCES product_colors(id) ON DELETE CASCADE,
    selling_method VARCHAR(20) NOT NULL,
    door_width VARCHAR(20) NOT NULL,
    price DECIMAL(10,2) NOT NULL DEFAULT 0,
    stock INTEGER NOT NULL DEFAULT 0,
    sku_code VARCHAR(50),
    sales_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT uq_product_skus_combination UNIQUE (product_id, color_id, selling_method, door_width)
);
COMMENT ON TABLE product_skus IS 'SKU矩阵表，颜色×售卖方式×门幅 组合';

-- 商品属性表
CREATE TABLE IF NOT EXISTS product_attributes (
    id BIGSERIAL PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    product_id VARCHAR(64) NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    attr_key VARCHAR(30) NOT NULL,
    attr_value VARCHAR(100) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT uq_product_attributes_key UNIQUE (product_id, attr_key)
);
COMMENT ON TABLE product_attributes IS '商品属性表';

-- ================================================================
-- 3. 加工项管理
-- ================================================================

-- 加工分类表：窗帘加工/配件/纱窗/卷帘等
CREATE TABLE IF NOT EXISTS processing_categories (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(128) NOT NULL,
    sort_order INTEGER DEFAULT 0,
    status VARCHAR(32) DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- 加工项表：布艺行业核心，定义各加工项及其加工选项
-- issue #4882（用户裁定）：`pricing_method` / `unit_price` 两列已删除（迁移链由 V101 落）。
CREATE TABLE IF NOT EXISTS processing_items (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(128) NOT NULL,
    category_id VARCHAR(64) NOT NULL REFERENCES processing_categories(id),
    unit VARCHAR(16) DEFAULT '米',   -- 加工数量单位（不再是「计价单位」）
    min_quantity INTEGER DEFAULT 1,
    max_quantity INTEGER DEFAULT 999,
    description TEXT,
    options JSONB DEFAULT '[]',
    processing_days INTEGER DEFAULT 1,
    ai_recommended BOOLEAN DEFAULT true,
    status VARCHAR(32) DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- 加工组合规则表：定义加工项之间的互斥、必选等关系
CREATE TABLE IF NOT EXISTS processing_rules (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(255) NOT NULL,
    rule_type VARCHAR(32) NOT NULL,
    applicable_category_id VARCHAR(64),
    processing_item_ids JSONB NOT NULL,
    description TEXT,
    status VARCHAR(32) DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 商品-加工项关联表
CREATE TABLE IF NOT EXISTS product_processing_items (
    id BIGSERIAL PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    product_id VARCHAR(64) NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    processing_item_id VARCHAR(64) NOT NULL REFERENCES processing_items(id) ON DELETE CASCADE,
    custom_price DECIMAL(10,2),
    sort_order INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT uq_product_processing_items_relation UNIQUE (product_id, processing_item_id)
);
COMMENT ON TABLE product_processing_items IS '商品-加工项关联表，支持自定义加工价格';

-- ================================================================
-- 4. 客户管理
-- ================================================================

-- 客户档案表：CRM 核心，含 RFM 评分、生命周期管理
CREATE TABLE IF NOT EXISTS customer_profiles (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    wechat_openid VARCHAR(128),
    wechat_unionid VARCHAR(128),
    wechat_nickname VARCHAR(128),
    phone VARCHAR(32),
    gender VARCHAR(8) DEFAULT 'unknown',
    region_province VARCHAR(64),
    region_city VARCHAR(64),
    region_district VARCHAR(64),
    avatar_url VARCHAR(512),
    vip_level VARCHAR(16) DEFAULT 'normal',
    customer_status VARCHAR(32) DEFAULT 'active',
    source_channel VARCHAR(32) DEFAULT 'wechat_mini',
    r_score INTEGER DEFAULT 0,
    f_score INTEGER DEFAULT 0,
    m_score INTEGER DEFAULT 0,
    rfm_total_score INTEGER DEFAULT 0,
    total_orders INTEGER DEFAULT 0,
    total_consumption DECIMAL(12, 2) DEFAULT 0.00,
    total_refund_amount DECIMAL(12, 2) DEFAULT 0.00,
    avg_order_value DECIMAL(10, 2) DEFAULT 0.00,
    repurchase_rate DECIMAL(5, 4) DEFAULT 0.0000,
    first_order_at TIMESTAMP WITH TIME ZONE,
    last_order_at TIMESTAMP WITH TIME ZONE,
    last_active_at TIMESTAMP WITH TIME ZONE,
    registered_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    agent_notes TEXT,
    tags JSONB DEFAULT '[]',
    custom_fields JSONB DEFAULT '{}',
    lifecycle_stage VARCHAR(32) DEFAULT 'new',
    churn_risk_score DECIMAL(5, 4) DEFAULT 0.0000,
    next_purchase_prediction_days INTEGER DEFAULT 30,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 客户标签定义表
CREATE TABLE IF NOT EXISTS customer_tags (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(128) NOT NULL,
    color VARCHAR(16) DEFAULT '#1890ff',
    tag_type VARCHAR(32) NOT NULL DEFAULT 'manual',
    description TEXT,
    rule_type VARCHAR(64),
    rule_condition JSONB,
    auto_update_frequency VARCHAR(32) DEFAULT 'daily',
    hit_count INTEGER DEFAULT 0,
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    UNIQUE(tenant_id, name)
);

-- 客户分群规则表
CREATE TABLE IF NOT EXISTS customer_segments (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(255) NOT NULL,
    segment_type VARCHAR(32) NOT NULL,
    description TEXT,
    conditions JSONB NOT NULL,
    update_frequency VARCHAR(32) DEFAULT 'daily',
    customer_count INTEGER DEFAULT 0,
    last_calculated_at TIMESTAMP WITH TIME ZONE,
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 分群成员关联表
CREATE TABLE IF NOT EXISTS customer_segment_members (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    segment_id VARCHAR(64) NOT NULL REFERENCES customer_segments(id),
    customer_id VARCHAR(64) NOT NULL REFERENCES customer_profiles(id),
    added_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    UNIQUE(segment_id, customer_id)
);

-- ================================================================
-- 5. 订单系统
-- ================================================================

-- 订单表
CREATE TABLE IF NOT EXISTS orders (
    id VARCHAR(36) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    order_no VARCHAR(64) NOT NULL UNIQUE,
    customer_name VARCHAR(100),
    customer_phone VARCHAR(20),
    customer_address TEXT,
    total_amount DECIMAL(12,2) DEFAULT 0,
    status VARCHAR(20) DEFAULT 'pending',
    payment_status VARCHAR(20) DEFAULT 'unpaid',
    stock_deducted BOOLEAN DEFAULT FALSE,
    follow_status VARCHAR(20) DEFAULT 'pending',
    user_id VARCHAR(64),                          -- 下单用户ID（users.id，C 端数据隔离依据）
    remark TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- 订单明细表
CREATE TABLE IF NOT EXISTS order_items (
    id VARCHAR(36) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    order_id VARCHAR(36) NOT NULL REFERENCES orders(id),
    product_id VARCHAR(36),
    product_name VARCHAR(200),
    -- 数量（口径按计价方式：per_meter=米数 / per_set=1 / per_area=宽×高㎡，可为小数）
    -- issue #3666：由 INTEGER 放宽为 DECIMAL(10,2)，避免 per_area 小数面积（如 8.4 ㎡）被截断少收
    quantity DECIMAL(10,2) DEFAULT 1,
    unit_price DECIMAL(12,2),
    width DECIMAL(8,2),
    height DECIMAL(8,2),
    processing_info JSONB,
    subtotal DECIMAL(12,2),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- 物流跟踪记录表
CREATE TABLE IF NOT EXISTS order_logistics (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    order_id VARCHAR(64) NOT NULL REFERENCES orders(id),
    logistics_company VARCHAR(128) NOT NULL,
    tracking_no VARCHAR(128) NOT NULL,
    status VARCHAR(32) DEFAULT 'in_transit',
    tracking_info JSONB DEFAULT '[]',
    shipped_at TIMESTAMP WITH TIME ZONE,
    delivered_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- ================================================================
-- 6. AI/客服相关
-- ================================================================

-- 客服员工表
CREATE TABLE IF NOT EXISTS agent_employees (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    user_id VARCHAR(64) REFERENCES users(id),
    name VARCHAR(128) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(32),
    avatar_url VARCHAR(512),
    status VARCHAR(32) DEFAULT 'offline',
    max_concurrent_sessions INTEGER DEFAULT 5,
    skills JSONB DEFAULT '[]',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- AI 客服会话表
CREATE TABLE IF NOT EXISTS sessions (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    customer_id VARCHAR(64),
    channel VARCHAR(32) NOT NULL DEFAULT 'wechat_mini',
    status VARCHAR(32) DEFAULT 'active',
    assigned_agent_id VARCHAR(64) REFERENCES agent_employees(id),
    ai_enabled BOOLEAN DEFAULT true,
    metadata JSONB DEFAULT '{}',
    started_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    ended_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- AI 对话消息持久化表
CREATE TABLE IF NOT EXISTS session_messages (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    session_id VARCHAR(64) NOT NULL REFERENCES sessions(id),
    role VARCHAR(32) NOT NULL,
    content_type VARCHAR(32) DEFAULT 'text',
    content TEXT NOT NULL,
    metadata JSONB DEFAULT '{}',
    token_count INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- 人工客服会话表
CREATE TABLE IF NOT EXISTS agent_sessions (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    customer_id VARCHAR(64),
    employee_id VARCHAR(64) REFERENCES agent_employees(id),
    ai_session_id VARCHAR(64) REFERENCES sessions(id),
    status VARCHAR(32) DEFAULT 'waiting',
    priority INTEGER DEFAULT 0,
    reason TEXT,
    queue_position INTEGER,
    started_at TIMESTAMP WITH TIME ZONE,
    ended_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- 人工会话消息表
CREATE TABLE IF NOT EXISTS agent_messages (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    session_id VARCHAR(64) NOT NULL REFERENCES agent_sessions(id),
    sender_type VARCHAR(32) NOT NULL,
    sender_id VARCHAR(64),
    content_type VARCHAR(32) DEFAULT 'text',
    content TEXT NOT NULL,
    is_internal BOOLEAN DEFAULT false,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 快捷回复模板表
CREATE TABLE IF NOT EXISTS quick_reply_templates (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    category VARCHAR(64) NOT NULL,
    title VARCHAR(128) NOT NULL,
    content TEXT NOT NULL,
    shortcut VARCHAR(32),
    usage_count INTEGER DEFAULT 0,
    is_public BOOLEAN DEFAULT true,
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- ================================================================
-- 7. 知识库
-- ================================================================

-- 知识库文档表
CREATE TABLE IF NOT EXISTS knowledge_documents (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    title VARCHAR(255) NOT NULL,
    doc_type VARCHAR(64),
    category VARCHAR(128),
    file_type VARCHAR(32),
    file_url VARCHAR(512),
    content TEXT,
    product_id VARCHAR(64) REFERENCES products(id),
    embedding_status VARCHAR(32) DEFAULT 'pending',
    chunk_count INTEGER DEFAULT 0,
    dashvector_collection VARCHAR(128),
    is_active BOOLEAN DEFAULT true,
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- 知识库文档分块表
CREATE TABLE IF NOT EXISTS rag_chunks (
    chunk_id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    document_id VARCHAR(64) NOT NULL REFERENCES knowledge_documents(id),
    content TEXT NOT NULL,
    metadata JSONB DEFAULT '{}',
    chunk_index INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- 知识库批量同步历史记录表
CREATE TABLE IF NOT EXISTS knowledge_sync_history (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    sync_type VARCHAR(32) NOT NULL,
    source_type VARCHAR(32) NOT NULL,
    source_ids JSONB DEFAULT '[]',
    status VARCHAR(32) DEFAULT 'pending',
    total_count INTEGER DEFAULT 0,
    success_count INTEGER DEFAULT 0,
    failed_count INTEGER DEFAULT 0,
    error_message TEXT,
    started_at TIMESTAMP WITH TIME ZONE,
    completed_at TIMESTAMP WITH TIME ZONE,
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ================================================================
-- 8. 售后工单
-- ================================================================

-- 售后工单表
CREATE TABLE IF NOT EXISTS after_sales_tickets (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    ticket_no VARCHAR(64),
    order_id VARCHAR(64),
    customer_id VARCHAR(64),
    ticket_type VARCHAR(32) NOT NULL,
    status VARCHAR(32) DEFAULT 'pending',
    -- 工单真实来源：customer=顾客发起 / agent=AI 建单 / merchant=人工建单。
    -- 服务端各建单路径均显式写值（AfterSalesTicketService.SOURCE_*，#3686）⇒ 本默认不可达，
    -- 仅作原始 SQL 插单的防御性兜底（勿删：DROP DEFAULT 需 Flyway 迁移，收益不抵成本）。
    source VARCHAR(32) DEFAULT 'customer',
    priority VARCHAR(16) DEFAULT 'normal',
    handler_id VARCHAR(64) REFERENCES agent_employees(id),
    assigned_at TIMESTAMP WITH TIME ZONE,
    description TEXT,
    images JSONB DEFAULT '[]',
    refund_amount DECIMAL(10, 2),
    refund_method VARCHAR(32),
    evidence_images JSONB DEFAULT '[]',
    internal_notes TEXT,
    deadline TIMESTAMP WITH TIME ZONE,
    closed_at TIMESTAMP WITH TIME ZONE,
    close_reason TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0,
    -- 工单号租户内唯一（多租户隔离；全局唯一会让新租户从 0001 起号撞老租户，见 V25 迁移）
    CONSTRAINT uq_after_sales_tickets_tenant_no UNIQUE (tenant_id, ticket_no)
);

-- 工单处理时间线表
CREATE TABLE IF NOT EXISTS ticket_timeline (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    ticket_id VARCHAR(64) NOT NULL REFERENCES after_sales_tickets(id),
    action VARCHAR(32) NOT NULL,
    actor_id VARCHAR(64),
    actor_type VARCHAR(32) NOT NULL,
    content JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 工单备注表
CREATE TABLE IF NOT EXISTS ticket_notes (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    ticket_id VARCHAR(64) NOT NULL REFERENCES after_sales_tickets(id),
    author_id VARCHAR(64) NOT NULL REFERENCES agent_employees(id),
    content TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ================================================================
-- 9. 租户配置
-- ================================================================

-- 租户应用配置表
CREATE TABLE IF NOT EXISTS tenant_apps (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    app_type VARCHAR(32) NOT NULL,
    app_id VARCHAR(128) NOT NULL,
    app_secret VARCHAR(255),
    token VARCHAR(255),
    encoding_aes_key VARCHAR(255),
    msg_encrypt_mode VARCHAR(32) DEFAULT 'safe',
    server_url VARCHAR(512),
    status VARCHAR(32) DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0,
    UNIQUE(tenant_id, app_type)
);

-- 租户 AI 配置表
CREATE TABLE IF NOT EXISTS tenant_ai_configs (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id) UNIQUE,
    greeting_template VARCHAR(1024) DEFAULT '您好，我是 AI 客服助手，有什么可以帮您？',
    business_hours JSONB DEFAULT '{"workdays": "09:00-18:00", "weekend": "10:00-16:00"}',
    timezone VARCHAR(64) DEFAULT 'Asia/Shanghai',
    auto_handoff_keywords JSONB DEFAULT '["人工", "投诉", "退款", "找客服"]',
    emotion_handoff BOOLEAN DEFAULT true,
    ai_fallback_handoff BOOLEAN DEFAULT true,
    ai_fallback_threshold INTEGER DEFAULT 3,
    after_hours_mode VARCHAR(32) DEFAULT 'collect_message',
    after_hours_message VARCHAR(512) DEFAULT '当前非营业时间，请留言，我们会在营业时间回复您。',
    recommend_strategy VARCHAR(32) DEFAULT 'sales_based',
    recommend_count INTEGER DEFAULT 3,
    recommend_trigger VARCHAR(32) DEFAULT 'on_query',
    quick_replies JSONB DEFAULT '[{"id": "q1", "label": "查订单", "prompt": "我想查订单"}]',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0
);

-- ================================================================
-- 10. 通知系统
-- ================================================================

-- 通知模板表
CREATE TABLE IF NOT EXISTS notification_templates (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(128) NOT NULL,
    type VARCHAR(64) NOT NULL,
    channel VARCHAR(32) NOT NULL,
    template_content TEXT NOT NULL,
    variables JSONB DEFAULT '[]',
    status VARCHAR(32) DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 通知规则表
CREATE TABLE IF NOT EXISTS notification_rules (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    event_type VARCHAR(64) NOT NULL,
    recipient_type VARCHAR(32) NOT NULL,
    channels JSONB NOT NULL DEFAULT '[]',
    enabled BOOLEAN DEFAULT true,
    template_id VARCHAR(64) REFERENCES notification_templates(id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 通知发送记录表
CREATE TABLE IF NOT EXISTS notifications (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    rule_id VARCHAR(64) REFERENCES notification_rules(id),
    template_id VARCHAR(64) REFERENCES notification_templates(id),
    recipient_id VARCHAR(64) NOT NULL,
    recipient_type VARCHAR(32) NOT NULL,
    channel VARCHAR(32) NOT NULL,
    title VARCHAR(255),
    content TEXT NOT NULL,
    status VARCHAR(32) DEFAULT 'pending',
    sent_at TIMESTAMP WITH TIME ZONE,
    read_at TIMESTAMP WITH TIME ZONE,
    error_message TEXT,
    retry_count INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ================================================================
-- 11. 审计日志
-- ================================================================

CREATE TABLE IF NOT EXISTS audit_logs (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    user_id VARCHAR(64) NOT NULL,
    user_name VARCHAR(128),
    action VARCHAR(64) NOT NULL,
    resource_type VARCHAR(64),
    resource_id VARCHAR(64),
    resource_name VARCHAR(255),
    action_details JSONB DEFAULT '{}',
    ip_address VARCHAR(64),
    user_agent VARCHAR(512),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ================================================================
-- 12. 企业入驻申请
-- ================================================================

CREATE TABLE IF NOT EXISTS tenant_applications (
    id BIGSERIAL PRIMARY KEY,
    company_name VARCHAR(200) NOT NULL,
    contact_name VARCHAR(100) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    business_license_url VARCHAR(500),
    industry VARCHAR(100),
    address TEXT,
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    reject_reason TEXT,
    reviewed_by VARCHAR(64) REFERENCES users(id),
    reviewed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);


-- ================================================================
-- 13. 索引
-- ================================================================

-- tenants
CREATE INDEX IF NOT EXISTS idx_tenants_code ON tenants(code);
CREATE INDEX IF NOT EXISTS idx_tenants_status ON tenants(status);
CREATE INDEX IF NOT EXISTS idx_tenants_deleted ON tenants(deleted);

-- users
CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE INDEX IF NOT EXISTS idx_users_deleted ON users(deleted);

-- platform_admins
CREATE INDEX IF NOT EXISTS idx_platform_admins_phone ON platform_admins(phone);
CREATE INDEX IF NOT EXISTS idx_platform_admins_status ON platform_admins(status);

-- roles
CREATE INDEX IF NOT EXISTS idx_roles_tenant ON roles(tenant_id);
CREATE INDEX IF NOT EXISTS idx_roles_code ON roles(code);
CREATE INDEX IF NOT EXISTS idx_roles_status ON roles(status);
CREATE INDEX IF NOT EXISTS idx_roles_deleted ON roles(deleted);

-- permissions
CREATE INDEX IF NOT EXISTS idx_permissions_tenant ON permissions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_permissions_code ON permissions(code);
CREATE INDEX IF NOT EXISTS idx_permissions_resource ON permissions(resource_type, resource_id);
CREATE INDEX IF NOT EXISTS idx_permissions_status ON permissions(status);
CREATE INDEX IF NOT EXISTS idx_permissions_deleted ON permissions(deleted);

-- user_roles
CREATE INDEX IF NOT EXISTS idx_user_roles_tenant ON user_roles(tenant_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_user ON user_roles(user_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_role ON user_roles(role_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_deleted ON user_roles(deleted);

-- user_identities
CREATE INDEX IF NOT EXISTS idx_user_identities_tenant ON user_identities(tenant_id);
CREATE INDEX IF NOT EXISTS idx_user_identities_user ON user_identities(user_id);
CREATE INDEX IF NOT EXISTS idx_user_identities_openid ON user_identities(openid);
CREATE INDEX IF NOT EXISTS idx_user_identities_unionid ON user_identities(unionid);
CREATE INDEX IF NOT EXISTS idx_user_identities_deleted ON user_identities(deleted);

-- categories
CREATE INDEX IF NOT EXISTS idx_categories_tenant ON categories(tenant_id);
CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parent_id);
CREATE INDEX IF NOT EXISTS idx_categories_status ON categories(status);
CREATE INDEX IF NOT EXISTS idx_categories_deleted ON categories(deleted);

-- products
CREATE INDEX IF NOT EXISTS idx_products_tenant ON products(tenant_id);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
CREATE INDEX IF NOT EXISTS idx_products_deleted ON products(deleted);
CREATE INDEX IF NOT EXISTS idx_products_stock ON products(stock);

-- product_colors
CREATE INDEX IF NOT EXISTS idx_product_colors_tenant_product ON product_colors(tenant_id, product_id);

-- product_skus
CREATE INDEX IF NOT EXISTS idx_product_skus_tenant_product ON product_skus(tenant_id, product_id);

-- product_attributes
CREATE INDEX IF NOT EXISTS idx_product_attributes_tenant_product ON product_attributes(tenant_id, product_id);

-- product_processing_items
CREATE INDEX IF NOT EXISTS idx_product_processing_items_tenant_product ON product_processing_items(tenant_id, product_id);

-- processing_categories
CREATE INDEX IF NOT EXISTS idx_processing_categories_tenant ON processing_categories(tenant_id);
CREATE INDEX IF NOT EXISTS idx_processing_categories_status ON processing_categories(status);
CREATE INDEX IF NOT EXISTS idx_processing_categories_deleted ON processing_categories(deleted);

-- processing_items
CREATE INDEX IF NOT EXISTS idx_processing_items_tenant ON processing_items(tenant_id);
CREATE INDEX IF NOT EXISTS idx_processing_items_category ON processing_items(category_id);
CREATE INDEX IF NOT EXISTS idx_processing_items_status ON processing_items(status);
CREATE INDEX IF NOT EXISTS idx_processing_items_deleted ON processing_items(deleted);

-- processing_rules
CREATE INDEX IF NOT EXISTS idx_processing_rules_tenant ON processing_rules(tenant_id);
CREATE INDEX IF NOT EXISTS idx_processing_rules_category ON processing_rules(applicable_category_id);

-- customer_profiles
CREATE INDEX IF NOT EXISTS idx_customer_profiles_tenant ON customer_profiles(tenant_id);
CREATE INDEX IF NOT EXISTS idx_customer_profiles_phone ON customer_profiles(phone);
CREATE INDEX IF NOT EXISTS idx_customer_profiles_wechat ON customer_profiles(wechat_openid);
CREATE INDEX IF NOT EXISTS idx_customer_profiles_status ON customer_profiles(customer_status);
CREATE INDEX IF NOT EXISTS idx_customer_profiles_vip ON customer_profiles(vip_level);
CREATE INDEX IF NOT EXISTS idx_customer_profiles_rfm ON customer_profiles(rfm_total_score DESC);
CREATE INDEX IF NOT EXISTS idx_customer_profiles_last_order ON customer_profiles(last_order_at);

-- customer_tags
CREATE INDEX IF NOT EXISTS idx_customer_tags_tenant ON customer_tags(tenant_id);
CREATE INDEX IF NOT EXISTS idx_customer_tags_type ON customer_tags(tag_type);

-- customer_segments
CREATE INDEX IF NOT EXISTS idx_customer_segments_tenant ON customer_segments(tenant_id);
CREATE INDEX IF NOT EXISTS idx_customer_segments_type ON customer_segments(segment_type);

-- customer_segment_members
CREATE INDEX IF NOT EXISTS idx_segment_members_segment ON customer_segment_members(segment_id);
CREATE INDEX IF NOT EXISTS idx_segment_members_customer ON customer_segment_members(customer_id);
CREATE INDEX IF NOT EXISTS idx_segment_members_tenant ON customer_segment_members(tenant_id);

-- orders
CREATE INDEX IF NOT EXISTS idx_orders_tenant ON orders(tenant_id);
CREATE INDEX IF NOT EXISTS idx_orders_order_no ON orders(order_no);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_deleted ON orders(deleted);

-- order_items
CREATE INDEX IF NOT EXISTS idx_order_items_tenant ON order_items(tenant_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id);
CREATE INDEX IF NOT EXISTS idx_order_items_deleted ON order_items(deleted);

-- order_logistics
CREATE INDEX IF NOT EXISTS idx_order_logistics_tenant ON order_logistics(tenant_id);
CREATE INDEX IF NOT EXISTS idx_order_logistics_order ON order_logistics(order_id);
CREATE INDEX IF NOT EXISTS idx_order_logistics_tracking ON order_logistics(tracking_no);
CREATE INDEX IF NOT EXISTS idx_order_logistics_deleted ON order_logistics(deleted);

-- agent_employees
CREATE INDEX IF NOT EXISTS idx_agent_employees_tenant ON agent_employees(tenant_id);
CREATE INDEX IF NOT EXISTS idx_agent_employees_user ON agent_employees(user_id);
CREATE INDEX IF NOT EXISTS idx_agent_employees_status ON agent_employees(status);
CREATE INDEX IF NOT EXISTS idx_agent_employees_deleted ON agent_employees(deleted);

-- sessions
CREATE INDEX IF NOT EXISTS idx_sessions_tenant ON sessions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_sessions_customer ON sessions(customer_id);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status);
CREATE INDEX IF NOT EXISTS idx_sessions_agent ON sessions(assigned_agent_id);
CREATE INDEX IF NOT EXISTS idx_sessions_deleted ON sessions(deleted);

-- session_messages
CREATE INDEX IF NOT EXISTS idx_session_messages_session ON session_messages(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_session_messages_tenant ON session_messages(tenant_id);
CREATE INDEX IF NOT EXISTS idx_session_messages_role ON session_messages(role);
CREATE INDEX IF NOT EXISTS idx_session_messages_deleted ON session_messages(deleted);

-- agent_sessions
CREATE INDEX IF NOT EXISTS idx_agent_sessions_tenant ON agent_sessions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_agent_sessions_employee ON agent_sessions(employee_id);
CREATE INDEX IF NOT EXISTS idx_agent_sessions_status ON agent_sessions(status);
CREATE INDEX IF NOT EXISTS idx_agent_sessions_customer ON agent_sessions(customer_id);
CREATE INDEX IF NOT EXISTS idx_agent_sessions_ai_session ON agent_sessions(ai_session_id);

-- agent_messages
CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_messages_tenant ON agent_messages(tenant_id);

-- quick_reply_templates
CREATE INDEX IF NOT EXISTS idx_quick_reply_templates_tenant_category ON quick_reply_templates(tenant_id, category);
CREATE INDEX IF NOT EXISTS idx_quick_reply_templates_is_public ON quick_reply_templates(is_public);

-- knowledge_documents
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_tenant ON knowledge_documents(tenant_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_product ON knowledge_documents(product_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_status ON knowledge_documents(embedding_status);
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_active ON knowledge_documents(is_active);
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_deleted ON knowledge_documents(deleted);

-- rag_chunks
CREATE INDEX IF NOT EXISTS idx_rag_chunks_tenant ON rag_chunks(tenant_id);
CREATE INDEX IF NOT EXISTS idx_rag_chunks_document ON rag_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_rag_chunks_deleted ON rag_chunks(deleted);

-- knowledge_sync_history
CREATE INDEX IF NOT EXISTS idx_knowledge_sync_history_tenant ON knowledge_sync_history(tenant_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_sync_history_status ON knowledge_sync_history(status);

-- after_sales_tickets
CREATE INDEX IF NOT EXISTS idx_after_sales_tickets_tenant ON after_sales_tickets(tenant_id);
CREATE INDEX IF NOT EXISTS idx_after_sales_tickets_order ON after_sales_tickets(order_id);
CREATE INDEX IF NOT EXISTS idx_after_sales_tickets_status ON after_sales_tickets(status);
CREATE INDEX IF NOT EXISTS idx_after_sales_tickets_deleted ON after_sales_tickets(deleted);

-- ticket_timeline
CREATE INDEX IF NOT EXISTS idx_ticket_timeline_ticket ON ticket_timeline(ticket_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ticket_timeline_tenant ON ticket_timeline(tenant_id);

-- ticket_notes
CREATE INDEX IF NOT EXISTS idx_ticket_notes_ticket ON ticket_notes(ticket_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ticket_notes_tenant ON ticket_notes(tenant_id);

-- tenant_apps
CREATE INDEX IF NOT EXISTS idx_tenant_apps_tenant ON tenant_apps(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_apps_status ON tenant_apps(status);
CREATE INDEX IF NOT EXISTS idx_tenant_apps_deleted ON tenant_apps(deleted);

-- tenant_ai_configs
CREATE INDEX IF NOT EXISTS idx_tenant_ai_configs_tenant ON tenant_ai_configs(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_ai_configs_deleted ON tenant_ai_configs(deleted);

-- notification_templates
CREATE INDEX IF NOT EXISTS idx_notification_templates_tenant ON notification_templates(tenant_id);
CREATE INDEX IF NOT EXISTS idx_notification_templates_type ON notification_templates(type);

-- notification_rules
CREATE INDEX IF NOT EXISTS idx_notification_rules_tenant ON notification_rules(tenant_id);
CREATE INDEX IF NOT EXISTS idx_notification_rules_event ON notification_rules(event_type);

-- notifications
CREATE INDEX IF NOT EXISTS idx_notifications_tenant ON notifications(tenant_id);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id);
CREATE INDEX IF NOT EXISTS idx_notifications_status ON notifications(status);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC);

-- audit_logs
CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant ON audit_logs(tenant_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_resource ON audit_logs(resource_type, resource_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

-- tenant_applications
CREATE INDEX IF NOT EXISTS idx_tenant_applications_phone ON tenant_applications(phone);
CREATE INDEX IF NOT EXISTS idx_tenant_applications_status ON tenant_applications(status);

-- ================================================================
-- 14. RLS 策略（多租户行级安全隔离）
-- ================================================================

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_tenants') THEN
    CREATE POLICY tenant_isolation_tenants ON tenants
      USING (id::text = current_setting('app.current_tenant_id', true) OR current_setting('app.current_tenant_id', true) = '');
  END IF;
END $$;

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_users') THEN CREATE POLICY tenant_isolation_users ON users USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_roles') THEN CREATE POLICY tenant_isolation_roles ON roles USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE permissions ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_permissions') THEN CREATE POLICY tenant_isolation_permissions ON permissions USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE user_roles ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_user_roles') THEN CREATE POLICY tenant_isolation_user_roles ON user_roles USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE user_identities ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_user_identities') THEN CREATE POLICY tenant_isolation_user_identities ON user_identities USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_categories') THEN CREATE POLICY tenant_isolation_categories ON categories USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE products ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_products') THEN CREATE POLICY tenant_isolation_products ON products USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE product_colors ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_product_colors') THEN CREATE POLICY tenant_isolation_product_colors ON product_colors USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE product_skus ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_product_skus') THEN CREATE POLICY tenant_isolation_product_skus ON product_skus USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE product_attributes ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_product_attributes') THEN CREATE POLICY tenant_isolation_product_attributes ON product_attributes USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE product_processing_items ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_product_processing_items') THEN CREATE POLICY tenant_isolation_product_processing_items ON product_processing_items USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE processing_categories ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_processing_categories') THEN CREATE POLICY tenant_isolation_processing_categories ON processing_categories USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE processing_items ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_processing_items') THEN CREATE POLICY tenant_isolation_processing_items ON processing_items USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE processing_rules ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_processing_rules') THEN CREATE POLICY tenant_isolation_processing_rules ON processing_rules USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE customer_profiles ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_customer_profiles') THEN CREATE POLICY tenant_isolation_customer_profiles ON customer_profiles USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE customer_tags ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_customer_tags') THEN CREATE POLICY tenant_isolation_customer_tags ON customer_tags USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE customer_segments ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_customer_segments') THEN CREATE POLICY tenant_isolation_customer_segments ON customer_segments USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE customer_segment_members ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_customer_segment_members') THEN CREATE POLICY tenant_isolation_customer_segment_members ON customer_segment_members USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_orders') THEN CREATE POLICY tenant_isolation_orders ON orders USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_order_items') THEN CREATE POLICY tenant_isolation_order_items ON order_items USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE order_logistics ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_order_logistics') THEN CREATE POLICY tenant_isolation_order_logistics ON order_logistics USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE agent_employees ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_agent_employees') THEN CREATE POLICY tenant_isolation_agent_employees ON agent_employees USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_sessions') THEN CREATE POLICY tenant_isolation_sessions ON sessions USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE session_messages ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_session_messages') THEN CREATE POLICY tenant_isolation_session_messages ON session_messages USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE agent_sessions ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_agent_sessions') THEN CREATE POLICY tenant_isolation_agent_sessions ON agent_sessions USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE agent_messages ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_agent_messages') THEN CREATE POLICY tenant_isolation_agent_messages ON agent_messages USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE quick_reply_templates ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_quick_reply_templates') THEN CREATE POLICY tenant_isolation_quick_reply_templates ON quick_reply_templates USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE knowledge_documents ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_knowledge_documents') THEN CREATE POLICY tenant_isolation_knowledge_documents ON knowledge_documents USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE rag_chunks ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_rag_chunks') THEN CREATE POLICY tenant_isolation_rag_chunks ON rag_chunks USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE knowledge_sync_history ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_knowledge_sync_history') THEN CREATE POLICY tenant_isolation_knowledge_sync_history ON knowledge_sync_history USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE after_sales_tickets ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_after_sales_tickets') THEN CREATE POLICY tenant_isolation_after_sales_tickets ON after_sales_tickets USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE ticket_timeline ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_ticket_timeline') THEN CREATE POLICY tenant_isolation_ticket_timeline ON ticket_timeline USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE ticket_notes ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_ticket_notes') THEN CREATE POLICY tenant_isolation_ticket_notes ON ticket_notes USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE tenant_apps ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_tenant_apps') THEN CREATE POLICY tenant_isolation_tenant_apps ON tenant_apps USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE tenant_ai_configs ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_tenant_ai_configs') THEN CREATE POLICY tenant_isolation_tenant_ai_configs ON tenant_ai_configs USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE notification_templates ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_notification_templates') THEN CREATE POLICY tenant_isolation_notification_templates ON notification_templates USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE notification_rules ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_notification_rules') THEN CREATE POLICY tenant_isolation_notification_rules ON notification_rules USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_notifications') THEN CREATE POLICY tenant_isolation_notifications ON notifications USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_audit_logs') THEN CREATE POLICY tenant_isolation_audit_logs ON audit_logs USING (tenant_id::text = current_setting('app.current_tenant_id', true)); END IF; END $$;

-- ================================================================
-- 15. 种子数据（默认租户、角色）
-- ================================================================

-- 默认租户（id=1）
INSERT INTO tenants (id, name, code, industry, status)
  OVERRIDING SYSTEM VALUE
  VALUES (1, '米高智能', 'migao', '布艺窗帘', 'active')
  ON CONFLICT (id) DO NOTHING;

-- 默认角色
INSERT INTO roles (id, tenant_id, name, code, description, status) VALUES
  ('role_admin', 1, '管理员', 'admin', '租户管理权限', 'active'),
  ('role_operator', 1, '运营', 'operator', '商品与订单运营', 'active'),
  ('role_customer_service', 1, '客服', 'customer_service', '客服工作台权限', 'active'),
  ('role_super_admin', 1, '超级管理员', 'super_admin', '平台级超管权限', 'active')
  ON CONFLICT DO NOTHING;

-- 默认平台管理员（密码: admin123，BCrypt 加密）
-- 实际使用时请修改密码或通过 SMS 登录
INSERT INTO platform_admins (id, phone, password_hash, nickname, status) VALUES
  ('platform-admin-001', '13800000000', '$2a$10$N/A_REPLACE_WITH_REAL_BCRYPT', '超级管理员', 'active')
ON CONFLICT (id) DO NOTHING;

-- ================================================================
-- END OF SCHEMA
-- ================================================================
