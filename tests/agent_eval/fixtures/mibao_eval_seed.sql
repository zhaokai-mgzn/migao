-- ============================================================================
-- B 端（米宝）评测补充数据 fixture（#3491 T3.2）
-- ============================================================================
-- 用途：B 端 normal 迁到独立栈（干净库）后，补齐 B 端用例**点名**的业务数据。
--       与 xiaobu_eval_seed.sql **叠加**使用（C 端 seed 先跑，本文件补 B 端专属），
--       workflow 的 seed 步骤在 persona=mibao 时追加执行本文件。
--
-- 为什么需要（B 端首跑 run 34804430769 归因 #3496，56/70）：
--   旧通道打云测试环境（有生产存量数据）→ 迁移独立栈后 14 条阻塞失败，
--   其中多数是**数据层缺口**，不是能力回归。逐条证据：
--     · OR-016  用户「2699系列雪尼尔窗帘面料」→ 实测 product_search(products=0)
--               agent 反复搜 4 轮宣告"库里没有这款商品"（行为合理，缺的是数据）
--     · PR-020  点名加工项「刺绣工艺（自定义 45 元/平方米）」
--     · CU-003  点名客户「张三」（add_tag）；CU-004 更新客户资料
--     · HR-003  点名员工「王五」（停用账号）
--
-- 幂等：ON CONFLICT DO NOTHING / WHERE NOT EXISTS，可重复执行。
-- 仅用于评测栈，**不并入** backend/admin-api/src/main/resources/db/init/schema.sql（生产 bootstrap 不应含演示数据）。
-- ============================================================================

-- ── 1. 商品：2699 系列雪尼尔窗帘面料（OR-016 点名）──
-- 名称必须含「2699系列雪尼尔窗帘面料」（用例输入原文）；价格 23.80 取生产同款量级。
-- has_processing 列已随 #4371 解耦删除（V66 迁移 DROP COLUMN）：加工项是店铺级目录，
-- 「该商品是否绑了加工项」不再有语义 ⇒ OR-016 的询问前提改为「店铺加工项目录非空」
-- （见下方 processing_items 种子），不再依赖商品侧的信号位。
-- V111（用户裁定 2026-09-21）：售卖方式 `selling_methods` 与 `roll_length_m`（1 卷 = 多少米）
-- 都是**商品货号级基础参数**（不再是 SKU 组合维度）⇒ 必须在 products 行上给值。
INSERT INTO products
  (id, tenant_id, name, category_id, base_price, description, images, detail_images,
   stock, stock_warning_threshold, status, unit, pricing_type, sku_code,
   stock_deduction_mode, sales_count, sales_amount, recommended,
   selling_methods, roll_length_m)
VALUES
  ('prod_eval_2699', 1, '2699系列雪尼尔窗帘面料', 'cat_eval_curtain', 23.80,
   '雪尼尔面料，手感厚实，适合窗帘定制（B 端评测 fixture）',
   '[]'::jsonb, '[]'::jsonb, 1000, 10, 'on_sale', '米', 'per_meter', 'EVAL-2699-28',
   'on_order', 0, 0, FALSE, '["bulk_cut", "full_roll"]'::jsonb, 60.00)
ON CONFLICT (id) DO NOTHING;

-- 颜色：2699-03 暖米色（用例原文「2699-03暖米色」）
INSERT INTO product_colors (tenant_id, product_id, color_name, main_color_hex, sort_order)
SELECT v.tenant_id, v.product_id, v.color_name, v.hex, v.ord
FROM (VALUES
  (1, 'prod_eval_2699', '2699-03暖米色', '#E8DCC8', 1),
  (1, 'prod_eval_2699', '2699-01本白', '#FAF7F0', 2)
) AS v(tenant_id, product_id, color_name, hex, ord)
WHERE NOT EXISTS (
  SELECT 1 FROM product_colors pc
  WHERE pc.product_id = v.product_id AND pc.color_name = v.color_name
);

-- V111：`product_skus.selling_method` 列已删除（售卖方式上移为 products.selling_methods），
-- 唯一键 = (product_id, color_id, door_width) ⇒ 本 INSERT 不得再写该列。
-- SDQS-WAIVER: DFW-EVAL-SEED-MIBAO-001 —— 直写 `product_skus.stock`（B 类，issue #7600）
-- 为什么只能直写：评测栈种子由 `scripts/eval_stack_seed.sh` 用 `psql -f` 打库（无 HTTP 会话 /
--   无 tenant 上下文）⇒ 没有可调用的「入库过账」写面；手写 `stock_batches` 批次号会与 V111
--   的「批次号由服务端生成」相冲（第二份号格式 = 漂移源）。
-- 后果（如实登记）：评测栈是**一次性**容器库（跑完即弃），这批库存是台账外存量，不进入任何
--   对账面、也不参与批次 `diff` 断言。
-- 重启条件：评测栈改为复用长期库，或任一评测用例开始断言批次对账 `diff == 0`。
-- 判据：tests/unit_ci_workflows/test_smoke_fixture_stock_chain.py。
INSERT INTO product_skus (tenant_id, product_id, color_id, color_name, door_width, price, stock, sku_code)
SELECT 1, pc.product_id, pc.id, pc.color_name, '2.8', p.base_price, 500,
       p.sku_code || '-' || pc.color_name
FROM product_colors pc
JOIN products p ON p.id = pc.product_id
WHERE pc.product_id = 'prod_eval_2699'
  AND NOT EXISTS (
    SELECT 1 FROM product_skus s
    WHERE s.product_id = pc.product_id AND s.color_id = pc.id
      AND s.door_width = '2.8'
  );

-- ── 商品 ↔ 加工项关联：**已随 #4371 解耦删除** ──
-- 旧写法往 `product_processing_items` 写「prod_eval_2699 ↔ pi_eval_punch/hem/iron」，
-- 作为 OR-016「商品绑定加工项 ⇒ 必须主动询问加工项」的**前提**。
-- 解耦后加工项是**店铺级目录**（与商品无关），该表已由 V66 迁移 DROP，
-- OR-016 的前提改成「店铺目录里有加工项」（= 下面的 `processing_items` 种子）——
-- 目录非空即会询问，与商品是否绑过加工项无关。

-- ── 2. 加工项 `pi_eval_embroidery`（刺绣工艺，per_area）**已按用户裁定真删** ──
-- 用户裁定（2026-09-19，二次裁定「**真删**」）：该行**删除**（不是注释掉）⇒ 评测栈的加工项
--   目录**只保留 ERP 附件那 16 项**（全 `per_meter`）。
-- ⚠️ **覆盖损失（如实登记，不许粉饰）**：**`per_area` 计价路径的评测覆盖随本夹具删除而移除**
--   （原接地对象 = PP-009 `calculate_price` 的 `totalPrice=240.00`、OR-028 的 per_area
--   8.4㎡=252.00、`local_runner` 的 `processingItemConfigs.<项>.finalPrice` 夹具）。
--   这 3 处断言已按 **per_meter** 重算改判（逐处见各 case 的 `merge_log`）。
--   **若要恢复 per_area 覆盖**：需**新增一个显式标注为评测夹具**的 per_area 项 ——
--   本单**不**自行新造（用户要的是删）。
-- 历史（删除前的口径，留档）：`pricing_method` 取值集 per_meter / per_set / fixed / per_area
--   （无 per_piece）；本项曾是「自定义价」与 `calculate_price` 的唯一 per_area 接地对象
--   （`per_area` / 30.00 元/平方米）。

-- ── 2. 加工项：**只保留 3 条目录评测夹具**（ERP 目录 16 项一律由 V83 提供）──
-- 背景（issue #4571/#4572）：用户提问「加工项的测试数据为嘛还未重建完」⇒ 真库实测发现
--   **重名冲突**：ERP 加工项目录**已由 V83 迁移**为每个活跃租户种过 16 项（含 tenant 1）
--   ⇒ 评测种子**不得再插一遍** —— 真库实测「种子插 16 行」会让每个名字**两行**
--   （`打孔` = `pi_eval_punch` ¥8 与 `pi-v83-1-01` ¥0）⇒
--     ① `processing_item_query(打孔)` 返 2 条、金额断言不确定；
--     ② `processing_item_count_for_keyword: 打孔, expect: 1`（PP-008 前置）**运行期必红**。
--
-- 裁定口径（2026-09-19）：
--   · **ERP 目录 16 项一律由 V83 提供**（产品口径不动：目录无价，R10）；
--     其余 13 项（`韩定+S钩`/`穿杆`/`平幔`/`花边`/`扣环`/`接高`/`拼接`/`双眼皮`/`缎带`/
--     `换货`/`超高`/`超宽`/`倒幅`）**不在本文件重复插入**。
--   · 评测种子**只保留 3 条目录夹具**（`打孔` ¥8/米 · `韩褶` ¥12/米 · `定型` ¥10/米，
--     id 仍是 `pi_eval_punch`/`pi_eval_hem`/`pi_eval_iron`）—— 评测夹具的职责是给 eval 断言
--     提供**金额接地**（订单总额 / 加工费 / `calculate_price`），产品侧「目录无价」不适用于夹具；
--     **id 保留** ⇒ 引用面最小（金额断言逐值不变：OR-014 的 528 = 168×3 + 8×3 等）。
--   · 插入**之前**先删掉 V83 为这 3 个名字种的行 ⇒ **同名只有一行**。
--     ⚠️ **两种执行顺序都安全**（双保险，不是只靠 DELETE）：
--       ① 先注种子、后跑 V83 ⇒ V83 的业务键去重（`NOT EXISTS (tenant_id, name)`）会**跳过**这 3 项；
--          ⚠️ 2026-09-28（V139 把目录第 02 项由「韩折」改名为「韩褶」）后：V83 已在**归档链**里、
--          不再随新库重放，且它的去重谓词按**它自己的**名字判 —— 故本 DELETE 的名单必须写**改名后的**
--          「韩褶」（否则删不掉 V139 改过名的那一行，终态会同名两行；判据见
--          `tests/unit_ci_workflows/test_eval_seed_catalog.py` 的判据 d）；
--       ② 先跑 V83 后注种子 ⇒ 本 DELETE 先删 V83 那 3 行（含改名后的「韩褶」）再插带价行。
--     V83 没跑过时 DELETE 影响 0 行（安全）；`processing_items` **没有任何外键引用它**
--     （已核 `backend/admin-api/src/main/resources/db/init/schema.sql` 的 `REFERENCES processing_items` = 0 命中）。
--   · `刺绣工艺`（`pi_eval_embroidery`，per_area）**已按用户裁定真删** —— 它原是 PR-020 /
--     PP-009 / OR-028 的 per_area 接地对象，那 3 处已按 **per_meter** 重算改判；
--     **per_area 计价路径的评测覆盖随之移除**（逐处登记在各 case 的 `merge_log`）。
--
-- 守卫 = `tests/unit_ci_workflows/test_eval_seed_catalog.py`：判「种子**不**插入 V83 已种的
--   名字」+「3 条目录夹具在」+「`DELETE … pi-v83-%` 那行在且在 INSERT 之前」+「真库无重名」。
-- 幂等：`ON CONFLICT (id) DO NOTHING`（与本节既有写法一致）。
DELETE FROM processing_items
 WHERE tenant_id = 1 AND name IN ('打孔', '韩褶', '定型') AND id LIKE 'pi-v83-%';
-- #4882（用户裁定）：加工项目录**不再有** `pricing_method` / `unit_price`（V101 已删列）⇒
--   本夹具的 INSERT **不得**再写这两列（写了真库直接 `column does not exist`）。
--   保留下来的 3 条（打孔 / 韩褶 / 定型）职责改为：给按名字定位的用例提供**目录接地对象**
--   （`unit='米'` / `status='active'` / `craft_hint`），**不再是金额接地** —— 加工项已无价，
--   金额接地真值源是「加工费组合」（R10）。

INSERT INTO processing_items
  (id, tenant_id, name, category_id, unit,
   min_quantity, max_quantity, description, craft_hint, options, ai_recommended, status, deleted)
VALUES
  ('pi_eval_punch', 1, '打孔', 'pcat_eval_curtain', '米',
   1, 999, '顶部打孔（#4572 由「纳米圈打孔」改名到 ERP 逐字名；价格保留，同名 V83 行已删）', '打孔', '[]'::jsonb, TRUE, 'active', 0),
  ('pi_eval_hem', 1, '韩褶', 'pcat_eval_curtain', '米',
   1, 999, '韩式褶皱（#4572 由「韩式波浪折边」改名为目录项名；2026-09-28 目录名与 ERP 写法「韩折」统一为「韩褶」；价格保留，同名 V83 行已删）', '韩褶', '[]'::jsonb, TRUE, 'active', 0),
  ('pi_eval_iron', 1, '定型', 'pcat_eval_curtain', '米',
   1, 999, '高温定型加工（#4572 由「高温定型」改名到 ERP 逐字名；价格保留，同名 V83 行已删）', NULL, '[]'::jsonb, TRUE, 'active', 0)
ON CONFLICT (id) DO NOTHING;

-- ── 目录去冲突自检（**真库口径**，fail-fast；判据 a/b）──
-- 真库实测（#4572）：重复插 V83 已种的名字会让每个名字**两行** ⇒
-- `processing_item_count_for_keyword: 打孔, expect: 1`（PP-008 前置）**运行期必红**。
-- 本块把「无重名」+「3 项各恰好 1 行且带价」钉成**运行期**断言 —— 静态守卫看不见 SQL 执行结果
-- （#4514 同族：静态全绿而真库必红）。
DO $$
DECLARE
  v_dup INTEGER;
  v_n   INTEGER;
BEGIN
  SELECT count(*) INTO v_dup FROM (
    SELECT name FROM processing_items
     WHERE tenant_id = 1 AND deleted = 0
     GROUP BY name HAVING count(*) > 1) d;
  IF v_dup > 0 THEN
    RAISE EXCEPTION '目录去冲突失败：tenant 1 有 % 个重名加工项（V83 与评测夹具同名未去重）', v_dup;
  END IF;
  SELECT count(*) INTO v_n FROM processing_items
   WHERE tenant_id = 1 AND deleted = 0
     AND ((id = 'pi_eval_punch' AND name = '打孔' AND unit = '米')
       OR (id = 'pi_eval_hem'   AND name = '韩褶' AND unit = '米')
       OR (id = 'pi_eval_iron'  AND name = '定型' AND unit = '米'));
  IF v_n <> 3 THEN
    RAISE EXCEPTION '目录评测夹具不成立：应恰好 3 条（打孔 / 韩褶 / 定型，均 unit=米），实为 %', v_n;
  END IF;
  RAISE NOTICE '加工项目录去冲突核对: tenant1 重名=0 目录夹具=3/3';
END $$;


-- 旧写法在此把刺绣工艺「关联到 B 端常用商品」（product_processing_items）——
-- 已随 #4371 解耦删除：加工项目录是店铺级，无需（也无法）挂到商品上。

-- ── 3. 客户：张三（CU-003 打标签 / CU-004 更新资料 点名）──
INSERT INTO customer_profiles
  (id, tenant_id, wechat_nickname, phone, vip_level, customer_status, source_channel,
   r_score, f_score, m_score, rfm_total_score, total_orders, total_consumption)
VALUES
  ('cust_eval_zhangsan', 1, '张三', '13800138000', 'normal', 'active', 'wechat_mini',
   3, 3, 3, 9, 0, 0.00)
ON CONFLICT (id) DO NOTHING;

-- ── 3b. 客户：王五（CU-005「模糊名 → 澄清 → 搜到真人 → 拿 customer_id」的点名对象）──
-- 为什么补（#5030 的 case-trust burn-down 缴费用）：CU-005 原写「就是王建国」，而评测栈是
-- **全新库 + 固定 seed**（`.github/workflows/post-deploy-eval.yml`）⇒ 考场里根本没有这个客户，
-- 用例的期望链（客户列表搜到人 → 查其订单 → 发货）**物理不可满足**。王五 是本种子里**已有**的
-- 员工/订单客户名（`emp_eval_wangwu` / `EVAL-MB-ORD-0004`）⇒ 补一条客户档案即让该链路可达。
INSERT INTO customer_profiles
  (id, tenant_id, wechat_nickname, phone, vip_level, customer_status, source_channel,
   r_score, f_score, m_score, rfm_total_score, total_orders, total_consumption)
VALUES
  ('cust_eval_wangwu', 1, '王五', '13700137000', 'normal', 'active', 'wechat_mini',
   0, 0, 0, 0, 0, 0.00)
ON CONFLICT (id) DO NOTHING;

-- 标签：VIP2 / 活跃（CU-003 输入「给张三加VIP2活跃标签」——标签需已存在才能挂）
INSERT INTO customer_tags (id, tenant_id, name, color, tag_type, description)
VALUES
  ('tag_eval_vip2', 1, 'VIP2', '#faad14', 'manual', 'B 端评测 fixture：VIP2 客户标签'),
  ('tag_eval_active', 1, '活跃', '#52c41a', 'manual', 'B 端评测 fixture：活跃客户标签')
ON CONFLICT (id) DO NOTHING;

-- ── 4. 员工：王五（HR-003 停用账号 点名）──
-- 员工 = users 账号 + agent_employees 档案（employee_manage 列表按此模型查询）。
INSERT INTO users (id, tenant_id, phone, nickname, role, status, deleted)
VALUES ('debug_employee_wangwu', 1, '13700137000', '王五', 'employee', 'active', 0)
ON CONFLICT (id) DO NOTHING;

INSERT INTO agent_employees (id, tenant_id, user_id, name, phone, status, skills, deleted)
VALUES ('emp_eval_wangwu', 1, 'debug_employee_wangwu', '王五', '13700137000', 'offline', '[]'::jsonb, 0)
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- 数据核对（CI 日志可见，避免"注入了但没生效"静默）
-- ============================================================================
DO $$
DECLARE
  v_prod   INTEGER;
  v_colors INTEGER;
  v_pi     INTEGER;
  v_cust   INTEGER;
  v_emp    INTEGER;
  v_cust_w INTEGER;
BEGIN
  SELECT count(*) INTO v_prod   FROM products          WHERE id = 'prod_eval_2699' AND deleted = 0;
  SELECT count(*) INTO v_colors FROM product_colors    WHERE product_id = 'prod_eval_2699';
  -- 读数改为**ERP 加工项目录**（issue #4572：编造夹具 `pi_eval_embroidery` 已按用户裁定删除
  -- ⇒ 不能再拿它当「目录非空」的读数）。前提口径不变：目录非空即会询问加工项（#4371 解耦后
  -- 加工项是店铺级目录，与商品是否绑过无关）。
  -- 目录 = **16 项存活**（#4572 裁定后：V83 提供 16 项，其中 `打孔`/`韩褶`/`定型`
  -- 三行被本种子的**目录夹具**替换；V123 撤出「接高」、V261 新增「接高布带」⇒ 存活 16）。
  -- ⚠️ 该阈值与迁移链的存活目录**同源**，由 `tests/unit_ci_workflows/`
  -- `test_onboarding_processing_catalog_seed.py::test_eval_seed_catalog_threshold_converges_with_live_migrations`
  -- 双向对账（新撤一项而漏改这里 ⇒ 当场红，而不是等评测腿在 seed 阶段 rc=3）。
  SELECT count(*) INTO v_pi     FROM processing_items  WHERE tenant_id = 1 AND deleted = 0;
  SELECT count(*) INTO v_cust   FROM customer_profiles WHERE id = 'cust_eval_zhangsan';
  SELECT count(*) INTO v_emp    FROM agent_employees   WHERE id = 'emp_eval_wangwu' AND deleted = 0;
  -- CU-005 的点名对象之一（#5030 缴费用）：客户档案「王五」。
  -- ⚠️ 另一个点名对象（其**无加工项**的可发货订单 `EVAL-MB-ORD-0006`）**不在本块核对**：
  --   该订单由 **Phase 3** 才 INSERT，而本块在 Phase 1 ⇒ 「自检早于被检查对象」会让
  --   `psql -v ON_ERROR_STOP=1` 在本块当场中止（issue #5501 的真库实测形态，rc=3）。
  --   ⇒ 该读数已随它的 INSERT 挪到 Phase 3 的自检块（判据见文件末尾「#5501 修正说明」）。
  SELECT count(*) INTO v_cust_w FROM customer_profiles WHERE id = 'cust_eval_wangwu';
  -- 加工项关联计数（v_assoc）随 #4371 解耦删除：product_processing_items 已被 V66 DROP，
  -- OR-016 的前提改为「店铺加工项目录非空」（v_pi 即该前提的读数）。
  RAISE NOTICE 'B 端评测 fixture 核对: 2699商品=% 颜色=% 加工项目录=% 客户张三=% 员工王五=% 客户王五=%',
    v_prod, v_colors, v_pi, v_cust, v_emp, v_cust_w;
  IF v_prod < 1 OR v_colors < 1 OR v_pi < 16 THEN   -- 16 = 今天存活的 ERP 目录项数（16 − V123 撤出的「接高」+ V261 新增「接高布带」；见上）
    RAISE EXCEPTION 'B 端 fixture 注入失败：2699 商品/颜色/加工项目录 缺失（prod=% colors=% pi=%）',
      v_prod, v_colors, v_pi;
  END IF;
  IF v_cust < 1 OR v_emp < 1 OR v_cust_w < 1 THEN
    RAISE EXCEPTION 'B 端 fixture 注入失败：客户张三=% 员工王五=% 客户王五=%',
      v_cust, v_emp, v_cust_w;
  END IF;
END $$;

-- ============================================================================
-- Phase 2（#3511）：B 端历史订单 —— AS-003（退货挂单）/ PG-013（加工单生成）
-- ============================================================================
-- 为什么需要：B 端首跑（run 34804430769）这三条失败的原因是**干净库没有可挂单/可加工的订单**：
--   · AS-003 原输入硬编码订单号「20260910619250007」（云测试环境存量数据）→ 干净库必然查不到
--     ⇒ 本 PR 同时把该用例**自包含化**（输入改为「查一下最近的订单」，见 aftersales.yml）
--   · PG-013 输入「最近有没有已确认、需要加工的订单？」→ 需要 status=confirmed 且明细带
--     processing_info 的订单存在，否则 agent 无从生成加工单（行为合理）
-- 命名/金额与 C 端 seed（xiaobu_eval_seed.sql）同风格，便于互证。
INSERT INTO orders
  (id, tenant_id, order_no, user_id, customer_name, customer_phone, customer_address,
   total_amount, status, follow_status, remark,
   created_at, updated_at, deleted)
VALUES
  ('b1c2d3e4-f5a6-4b7c-8d9e-000000000001', 1, 'EVAL-MB-ORD-0001', NULL, '张三', '13800138000',
   '浙江省杭州市西湖区文三路 1 号 1 幢 101 室', 528.00, 'completed', 'completed', 'B 端评测 fixture：已完成订单（AS-003 退货挂单用）',
   TIMESTAMPTZ '2026-09-01 10:00:00+08', TIMESTAMPTZ '2026-09-05 10:00:00+08', 0),
  ('b1c2d3e4-f5a6-4b7c-8d9e-000000000002', 1, 'EVAL-MB-ORD-0002', NULL, '张三', '13800138000',
   '浙江省杭州市西湖区文三路 1 号 1 幢 101 室', 528.00, 'confirmed', 'completed', 'B 端评测 fixture：已确认含加工项订单（PG-013 加工单生成用）',
   TIMESTAMPTZ '2026-09-10 10:00:00+08', TIMESTAMPTZ '2026-09-10 10:00:00+08', 0),
  -- #3658（issue #3658）：PG-013/015/016 竞态修复 —— 三条用例此前**共用** EVAL-MB-ORD-0002，
  -- 并发跑时只有一个能生成加工单成功（PG-015 实测赢、PG-013/016 吃「订单已生产中」假红）。
  -- 现各自独立订单：0002=PG-013、0003=PG-015（查）、0004=PG-016（状态流转）。
  -- 客户刻意用**不同手机号**（李四/王五），避免污染 AS-003/AS-007 的「张三 13800138000 最近订单」定位。
  ('b1c2d3e4-f5a6-4b7c-8d9e-000000000003', 1, 'EVAL-MB-ORD-0003', NULL, '李四', '13900139000',
   '浙江省杭州市拱墅区莫干山路 2 号 2 幢 202 室', 540.00, 'confirmed', 'completed', 'B 端评测 fixture：已确认含加工项订单（PG-015 加工单查询用）',
   TIMESTAMPTZ '2026-09-11 10:00:00+08', TIMESTAMPTZ '2026-09-11 10:00:00+08', 0),
  ('b1c2d3e4-f5a6-4b7c-8d9e-000000000004', 1, 'EVAL-MB-ORD-0004', NULL, '王五', '13700137000',
   '浙江省杭州市滨江区江南大道 3 号 3 幢 303 室', 524.00, 'confirmed', 'completed', 'B 端评测 fixture：已确认含加工项订单（PG-016 加工单状态流转用）',
   TIMESTAMPTZ '2026-09-12 10:00:00+08', TIMESTAMPTZ '2026-09-12 10:00:00+08', 0)
ON CONFLICT (id) DO NOTHING;

-- 订单明细：第二笔带 processing_info（PG-013「需要加工的订单」的判定依据）；
-- 加工项与 pi_eval_punch（打孔 ¥8/米）一致，quantity=3 米 → subtotal=24。
-- 0003/0004 的 processing_info 分别用种子里真实存在的 pi_eval_hem（韩褶 ¥12/米，
-- quantity=3 → 36）与 pi_eval_iron（定型 ¥10/米，quantity=2 → 20），金额与 total 对齐。
INSERT INTO order_items
  (id, tenant_id, order_id, product_id, product_name, quantity, unit_price,
   width, height, processing_info, subtotal, deleted)
VALUES
  ('oit_mb_0001', 1, 'b1c2d3e4-f5a6-4b7c-8d9e-000000000001', 'prod_eval_blackout', '遮光窗帘',
   3, 168.00, 3.00, 2.80, NULL, 504.00, 0),
  ('oit_mb_0002', 1, 'b1c2d3e4-f5a6-4b7c-8d9e-000000000002', 'prod_eval_blackout', '遮光窗帘',
   3, 168.00, 3.00, 2.80,
   '{"colorName":"米白","sellingMethod":"bulk_cut","doorWidth":"2.8","processingItems":[{"id":"pi_eval_punch","name":"打孔","unitPrice":8.0,"quantity":3,"unit":"米","pricingMethod":"per_meter","subtotal":24.0}],"processingFee":24.0}'::jsonb,
   504.00, 0),
  ('oit_mb_0003', 1, 'b1c2d3e4-f5a6-4b7c-8d9e-000000000003', 'prod_eval_blackout', '遮光窗帘',
   3, 168.00, 3.00, 2.80,
   '{"colorName":"米白","sellingMethod":"bulk_cut","doorWidth":"2.8","processingItems":[{"id":"pi_eval_hem","name":"韩褶","unitPrice":12.0,"quantity":3,"unit":"米","pricingMethod":"per_meter","subtotal":36.0}],"processingFee":36.0}'::jsonb,
   504.00, 0),
  ('oit_mb_0004', 1, 'b1c2d3e4-f5a6-4b7c-8d9e-000000000004', 'prod_eval_blackout', '遮光窗帘',
   3, 168.00, 3.00, 2.80,
   '{"colorName":"米白","sellingMethod":"bulk_cut","doorWidth":"2.8","processingItems":[{"id":"pi_eval_iron","name":"定型","unitPrice":10.0,"quantity":2,"unit":"米","pricingMethod":"per_meter","subtotal":20.0}],"processingFee":20.0}'::jsonb,
   504.00, 0)
ON CONFLICT (id) DO NOTHING;

-- 数据核对（Phase 2）
DO $$
DECLARE
  v_done   INTEGER;
  v_conf   INTEGER;
  v_conf3  INTEGER;
  v_conf4  INTEGER;
  v_proc   INTEGER;
  v_proc3  INTEGER;
  v_proc4  INTEGER;
BEGIN
  SELECT count(*) INTO v_done FROM orders
   WHERE tenant_id = 1 AND order_no = 'EVAL-MB-ORD-0001' AND deleted = 0;
  SELECT count(*) INTO v_conf FROM orders
   WHERE tenant_id = 1 AND order_no = 'EVAL-MB-ORD-0002' AND status = 'confirmed' AND deleted = 0;
  SELECT count(*) INTO v_conf3 FROM orders
   WHERE tenant_id = 1 AND order_no = 'EVAL-MB-ORD-0003' AND status = 'confirmed' AND deleted = 0;
  SELECT count(*) INTO v_conf4 FROM orders
   WHERE tenant_id = 1 AND order_no = 'EVAL-MB-ORD-0004' AND status = 'confirmed' AND deleted = 0;
  SELECT count(*) INTO v_proc FROM order_items
   WHERE order_id = 'b1c2d3e4-f5a6-4b7c-8d9e-000000000002'
     AND processing_info IS NOT NULL AND deleted = 0;
  SELECT count(*) INTO v_proc3 FROM order_items
   WHERE order_id = 'b1c2d3e4-f5a6-4b7c-8d9e-000000000003'
     AND processing_info IS NOT NULL AND deleted = 0;
  SELECT count(*) INTO v_proc4 FROM order_items
   WHERE order_id = 'b1c2d3e4-f5a6-4b7c-8d9e-000000000004'
     AND processing_info IS NOT NULL AND deleted = 0;
  RAISE NOTICE 'B 端 Phase 2 核对: 已完成订单=% 已确认订单(0002/0003/0004)=%/ %/ % 含加工项明细(0002/0003/0004)=%/ %/%',
    v_done, v_conf, v_conf3, v_conf4, v_proc, v_proc3, v_proc4;
  IF v_done < 1 OR v_conf < 1 OR v_proc < 1
     OR v_conf3 < 1 OR v_proc3 < 1 OR v_conf4 < 1 OR v_proc4 < 1 THEN
    RAISE EXCEPTION 'B 端 Phase 2 注入失败：已完成=% 已确认=% 含加工项=%（0003: %/% 0004: %/%）',
      v_done, v_conf, v_proc, v_conf3, v_proc3, v_conf4, v_proc4;
  END IF;
END $$;

-- ============================================================================
-- Phase 3（#3519）：B 端未处理售后工单 —— AS-004（关闭第一张未处理工单）
-- ============================================================================
-- 为什么需要：独立栈首跑 AS-004 实测 `after_sales_manage(action=list)` →
--   `After-sales list: page=1, size=10, total=0` → agent 如实回「没有工单」→ 用例判红。
--   **行为正确，缺的是数据**：干净库 after_sales_tickets 为空（C 端 xiaobu_eval_seed.sql
--   也不含工单），「第一张未处理工单」无从指代。与 Phase 2 的 OR-016/AS-003 同源归因。
--
-- 为什么是 orders 里新插一笔订单（而不是复用 Phase 2 的 EVAL-MB-ORD-0001）：
--   AfterSalesTicketService.createTicket 有「同订单同类型活跃工单」防重护栏
--   （order_id 上存在 pending/processing 的 return 工单即拒建），而 AS-003 会
--   对「最近订单」挂退货工单。若复用 0001，AS-003 先跑时可能正好选中
--   0001 收货单 → 撞上本 fixture 的 pending return 工单 → 假失败。
--   故用独立订单 EVAL-MB-ORD-0005（同客户张三）承载本次工单，与 Phase 2 互不干扰（#4259 改用唯一 id/order_no，缘由见本段末「#4259 修正说明」）。
-- 同理 created_at 必须**早于** Phase 2 两单：订单列表按 created_at DESC 排序
--   （OrderService:214，order_query list 默认取第 1 页），AS-003 的「最近的订单」会命中
--   最新一笔 —— 若本 fixture 订单成了最新，AS-003 又会跑到挂单撞防重护栏。故钉在 09-01。
--
-- 幂等：ON CONFLICT (id) DO NOTHING；ticket_timeline 以 (ticket_id, action) 去重。
-- 说明：不做 status 翻转（不把已关闭工单改回 pending）—— 测试不修改生产语义的数据，
--   存量被消耗（AS-004 关闭本工单后重跑）交由用例侧 pre_clean 的
--   aftersales_ticket_prepare 补建（local_runner.py 已实现）。
INSERT INTO orders
  (id, tenant_id, order_no, user_id, customer_name, customer_phone, customer_address,
   total_amount, status, follow_status, remark,
   created_at, updated_at, deleted)
VALUES
  ('b1c2d3e4-f5a6-4b7c-8d9e-000000000005', 1, 'EVAL-MB-ORD-0005', NULL, '张三', '13800138000',
   '浙江省杭州市西湖区文三路 1 号 1 幢 101 室', 528.00, 'completed', 'completed', 'B 端评测 fixture：承载 AS-004 未处理工单的已完成订单（#3519，须早于 Phase 2 两单；独立 id/order_no 见 #4259）',
   TIMESTAMPTZ '2026-09-01 09:00:00+08', TIMESTAMPTZ '2026-09-01 09:00:00+08', 0),
  -- ── CU-005 的发货对象（#5030 的 case-trust burn-down 缴费用）──
  -- 为什么必须是**无 order_items** 的单：`update_logistics` 语义 = 记录物流后流转 shipped
  -- （`OrderService.updateOrderForAgent`），而 `assertProcessingCompletedBeforeShip` 会拒
  -- 「含加工项且无已完成加工单」的单 ⇒ 种子里既有的 confirmed 单（0002/0003/0004）**都含加工项**，
  -- 发货必然被拒（`must_succeed` 会是假断言）。本单刻意不挂明细 ⇒ 走 confirmed→shipped 合法路径。
  ('b1c2d3e4-f5a6-4b7c-8d9e-000000000006', 1, 'EVAL-MB-ORD-0006', NULL, '王五', '13700137000',
   '浙江省杭州市滨江区江南大道 3 号 3 幢 303 室', 524.00, 'confirmed', 'completed', 'B 端评测 fixture：CU-005 的发货对象（无 order_items ⇒ 可 confirmed→shipped）',
   TIMESTAMPTZ '2026-09-12 11:00:00+08', TIMESTAMPTZ '2026-09-12 11:00:00+08', 0)
ON CONFLICT (id) DO NOTHING;

-- 未处理（pending）退货工单：AS-004 第 2 轮「把第一张未处理的工单关闭」的指代对象。
-- 列核对（初始化建库脚本里 `after_sales_tickets` 的 CREATE TABLE 段 + V8/V25 迁移）：显式给出 id/tenant_id/ticket_no/
--   order_id/customer_id/ticket_type/status/source/priority/description/images/
--   refund_amount/evidence_images/created_at/updated_at/deleted。
--   · ticket_type 是**唯一 NOT NULL 且无默认值**的业务列（id/tenant_id 同理必给；其余
--     列皆有 DEFAULT 或可空），故必须显式给（'return' ∈ 列注释枚举 return/exchange/
--     repair/complaint）；
--   · images/evidence_images 有 DEFAULT '[]'，显式给 '[]'::jsonb 与之同型（JSONB），
--     避免空值字段被前端/工具当 null 处理；
--   · refund_amount=528.00（= 订单总额）让用例输入「客户要退货」与工单语义自洽；
--     ⚠️ 副作用提示：该单若被置为 resolved（而非本用例的 closed），
--     linkRefundToOrderAndFinance 会把 528 累加进订单退款额并登记退款流水 ——
--     只影响评测栈 seed 数据，勿在验收栈误走 resolved 分支。
--   · 不给 handler_id（可空，但给错值会撞 agent_employees 外键）、不给 close_reason/
--     internal_notes（建单时本无备注，避免与真值文档语义冲突）；
--   · deleted=0 与 MyBatis @TableLogic 一致（默认查询过滤 deleted=0）。
INSERT INTO after_sales_tickets
  (id, tenant_id, ticket_no, order_id, customer_id, ticket_type, status, source, priority,
   description, images, refund_amount, evidence_images, created_at, updated_at, deleted)
VALUES
  ('tkt_eval_as_9001', 1, 'AS-20260914-9001', 'b1c2d3e4-f5a6-4b7c-8d9e-000000000005',
   'cust_eval_zhangsan', 'return', 'pending', 'customer', 'normal',
   'B 端评测 fixture：遮光窗帘尺寸不符申请退货，待处理（AS-004 关闭未处理工单用例，issue #3519）',
   '[]'::jsonb, 528.00, '[]'::jsonb,
   TIMESTAMPTZ '2026-09-14 09:30:00+08', TIMESTAMPTZ '2026-09-14 09:30:00+08', 0)
ON CONFLICT (id) DO NOTHING;

-- ⚠️ 归因锚（#7048 P6 实测，勿删）：本行的 `tenant_id = 1` 是本夹具的租户口径，而 runner 侧
--   **查它 / 复位它**走的是 `EVAL_TENANT_ID`（`tests/agent_eval/local_runner.py`，
--   **缺省 25 = 云端测试租户**）。⇒ **本地裸跑** runner 时若不显式给 `EVAL_TENANT_ID=1`
--   （CI 的 `.github/workflows/post-deploy-eval.yml` 已设 `EVAL_TENANT_ID: "1"`），
--   `_probe_aftersales_ticket_count` / `_reset_aftersales_ticket` 会去 **tenant 25** 查这张
--   **tenant 1** 的工单 ⇒ 读数 `capture=0` +「未复位：库里没有工单 …（栈缺 seed？）」，
--   而报告把它归类成「📦 用例资产缺陷（前置未成立）」——**归因全错**：
--   同一份代码 / 同一个库，只把 `EVAL_TENANT_ID` 从缺省 25 改成 1，AS-004 由 0% → 100%
--   （单变量对照，逐字读数见 PR body）。
--   ⇒ **本行本来就在**（不需要再补一行 seed）；工单是否真在位由**本文件 Phase 3 的核对块**
--   判（`v_pending ≥ 1`，fail-closed）。看报告里那句「栈缺 seed？」时先核 `EVAL_TENANT_ID`。

-- 建单时间线（可选，非 AS-004 断言依赖）：初始化建库脚本里 `ticket_timeline` 的 CREATE TABLE 段只有
--   id/tenant_id/ticket_id/action/actor_type 非空（V8 给 actor_type 补了 DEFAULT 'system'，
--   但这里显式给出，避免 V8 未应用的库上落空值）。
-- 为什么仍然插：售后详情的 statusHistory 由 ticket_timeline 渲染（AS-002 断言
--   「statusHistory 首条 status=pending」），工单没有任何时间线时该链路只剩空历史；
--   本行让新工单在详情页呈现一致。幂等键 (ticket_id, action) 在库中无唯一约束，故用
--   WHERE NOT EXISTS 去重（重复执行不会累积重复时间线）。
INSERT INTO ticket_timeline
  (id, tenant_id, ticket_id, action, actor_type, content, created_at, updated_at)
SELECT 'ttl_eval_as_9001_created', 1, t.id, 'created', 'customer',
       jsonb_build_object('status', 'pending', 'source', 'eval_fixture',
                          'remark', 'B 端评测 fixture 建单（#3519）'),
       TIMESTAMPTZ '2026-09-14 09:30:00+08', TIMESTAMPTZ '2026-09-14 09:30:00+08'
FROM after_sales_tickets t
WHERE t.id = 'tkt_eval_as_9001'
  AND NOT EXISTS (
    SELECT 1 FROM ticket_timeline x
    WHERE x.ticket_id = t.id AND x.action = 'created'
  );

-- 数据核对（Phase 3）
DO $$
DECLARE
  v_ord      INTEGER;
  v_pending  INTEGER;
  v_timeline INTEGER;
  v_ord6     INTEGER;
BEGIN
  -- 承载订单：**必须三合一**（issue #4259）—— ① 按 order_no 找得到；② 它正是工单挂的那张；
  --   ③ 它的客户 = 工单的客户。旧口径只核 ①，而本段原先与 Phase 2 撞 id 时 ① 仍然 = 1
  --   （数到的是 Phase 2 的李四单）⇒ 「静默少插一行」对这条核对**结构性不可见**。
  SELECT count(*) INTO v_ord FROM orders o
   WHERE o.tenant_id = 1 AND o.order_no = 'EVAL-MB-ORD-0005' AND o.deleted = 0
     AND o.id = (SELECT t.order_id FROM after_sales_tickets t
                  WHERE t.tenant_id = 1 AND t.ticket_no = 'AS-20260914-9001'
                    AND t.deleted = 0)
     AND o.customer_phone = (SELECT c.phone FROM customer_profiles c
                              WHERE c.id = (SELECT t.customer_id FROM after_sales_tickets t
                                             WHERE t.tenant_id = 1
                                               AND t.ticket_no = 'AS-20260914-9001'
                                               AND t.deleted = 0));
  -- 判据沿用工具真实查询口径（status='pending' + deleted=0；多租户过滤由
  -- TenantLineInnerInterceptor 按下发身份注入，此处按 tenant_id=1 核对）
  SELECT count(*) INTO v_pending FROM after_sales_tickets
   WHERE tenant_id = 1 AND ticket_no = 'AS-20260914-9001'
     AND status = 'pending' AND deleted = 0;
  SELECT count(*) INTO v_timeline FROM ticket_timeline
   WHERE tenant_id = 1 AND ticket_id = 'tkt_eval_as_9001' AND action = 'created';
  -- CU-005 的另一个点名对象（#5030 缴费用）—— **从 Phase 1 挪到这里**（issue #5501）：
  --   其**无加工项**的可发货订单 0006 由**紧邻上方**的 INSERT 写入 ⇒ 自检不再早于被检查对象。
  --   把它挪回 Phase 1（或把该 INSERT 挪到本块之后）⇒ 静态判据必红：
  --   tests/unit_ci_workflows/test_eval_seed_selfcheck_ordering.py
  SELECT count(*) INTO v_ord6 FROM orders
   WHERE tenant_id = 1 AND order_no = 'EVAL-MB-ORD-0006' AND deleted = 0;
  RAISE NOTICE 'B 端 Phase 3 核对: 承载订单(存在∧是工单挂的∧客户同族)=% 未处理工单=% 建单时间线=% CU-005发货对象0006=%',
    v_ord, v_pending, v_timeline, v_ord6;
  IF v_ord < 1 OR v_pending < 1 OR v_ord6 < 1 THEN
    RAISE EXCEPTION 'B 端 Phase 3 注入失败：AS-004 的 pending 工单 / 其承载订单 / CU-005 的可发货订单 0006 不成立
（承载订单=% 工单=% 订单0006=%）', v_ord, v_pending, v_ord6;
  END IF;
END $$;

-- #4259 修正说明（本段原先的缺陷，留档防复发）：
--   · 旧形态：本段复用 Phase 2 的 id `…-000000000003` 与 order_no `EVAL-MB-ORD-0003`
--     （注释却写「同客户张三」）⇒ `ON CONFLICT (id) DO NOTHING` 按 **id** 去重、**先到者胜**：
--     真正生效的是 Phase 2 那行（李四 / 13900139000），本段整行被**静默丢弃**
--     （不报错、不警告）⇒ 注释描述的是一个**从未被插入的状态**，而库里也真的少插了一行。
--   · 现形态：唯一 id `…-000000000005` + order_no `EVAL-MB-ORD-0005`，客户 = 张三 /
--     13800138000（与工单的 `customer_id = cust_eval_zhangsan` 同族）。
--   · 判据（静态）：tests/unit_ci_workflows/test_declaration_truth_guards.py
--     （逐条核「每个 EVAL-MB-ORD-* 的声明行真的会生效」+「注释客户 = 实际生效行」+ 工单同族）；
--     判据（运行期）：上方 Phase 3 DO 块的「承载订单三合一」计数 —— 回注该缺陷时它会
--     RAISE EXCEPTION（实测 `psql -v ON_ERROR_STOP=1` exit=3，种子步骤 fail-fast）。

-- #5501 修正说明（本文件原先的缺陷，留档防复发）：
--   · 旧形态：**Phase 1 的核对块**（上面那处「数据核对」DO 块）核了 `EVAL-MB-ORD-0006`，
--     而该订单由 **Phase 3** 才 INSERT ⇒ **自检永远早于被检查对象**。
--     `scripts/eval_stack_seed.sh` 用 `psql -v ON_ERROR_STOP=1` ⇒ 全新库上首次注入即在该块
--     `RAISE EXCEPTION` 中止（实测 rc=3，NOTICE 打 `客户王五=1 订单0006=0`）
--     ⇒ **mibao persona 的评测栈根本装不起来**，且**不是幂等二跑能自救**的形态。
--     当时**全部静态守卫都是绿的** —— 它们看声明 / 列集 / 文本形态，没有一条判「块与块的顺序」。
--   · 现形态：该读数**随它的 INSERT 一起**落在 Phase 3 的核对块里（插入在紧邻上方）⇒ 顺序自洽。
--     为什么不选「把 0006 的 INSERT 提前到 Phase 1 之前」：那要把 0005/0006 同处的那条多行
--     INSERT 拆开，并把 0006 的说明（其理由引用 Phase 2 才插入的 0002/0003/0004）搬到前面 ——
--     改动面更大、语义更差；而「每个阶段只核对自己（及更早阶段）插的对象」本身就是更干净的口径。
--   · 判据（静态，类级）：tests/unit_ci_workflows/test_eval_seed_selfcheck_ordering.py
--     —— 扫 `tests/agent_eval/fixtures/*.sql`：自检块引用的实体键，若同文件里有 INSERT 写过它，
--     则最早那条 INSERT 必须在自检块之前（把插入挪回自检之后 ⇒ 必红）。
--   · 判据（运行期）：真库按 `eval_stack_seed.sh` 的顺序跑 xiaobu → mibao ⇒ rc=0（连跑 2 次一致）。

-- ============================================================================
-- Phase 4：加工单**过程明细**三段夹具（PG-057 点名，issue #4945 处 2 / 承 #4927）
-- ============================================================================
-- 病灶：评测栈 `production_work_logs` **零 seed** ⇒ PG-057 只能断言「明细为空、数量与金额全 0」
--   —— 「合格/返工/报废数量 + 计件金额」这条**涉钱**读数在评测里**永远不被断言**，计数错了没人知道。
-- 旧登记的阻塞理由（issue #4945 表格第 2 行）：「补 seed 需写三段夹具，而本机无 docker
--   ⇒ 无法验证新增 seed SQL 的语法，写错会打挂整个 mibao 套件」。
-- 🔴 **该阻塞理由已不成立**：真库验证不需要 docker —— `initdb`/`pg_ctl`/`psql` 直接起一次性集群即可
--   （本机 PostgreSQL 16.15 实测：schema + xiaobu seed + 本文件 连跑 `ON_ERROR_STOP=1`，逐条 exit=0）。
--   判据 = tests/unit_ci_workflows/test_worklog_seed_realpg.py（在 CI 的
--   `ci workflow helper unit tests` job 里真跑；该 job 注入 MIGAO_REQUIRE_REALDB=1
--   ⇒ 缺 PG **判红**，不是静默 skip）。
--
-- 三段 = 加工单 → 工序实例 → 报工，挂**专用订单** EVAL-MB-ORD-0007。
--   为什么**不**挂 EVAL-MB-ORD-0003（PG-057 原输入点名的订单）：
--     · 0003 是 PG-015 的专用订单，其判据逐字要求「**无加工单** ⇒ 返回 0%/空工序」；
--     · 0003 另有一条「生成加工单」写用例（前置 `processing_order_reset` 要求「confirmed 且
--       **无**加工单」）⇒ 给它种一张加工单会同时打挂那两条用例的**前置**，且本夹具会被那次
--       复位清掉 ⇒ 用例结论随**执行顺序**漂移。
--   ⇒ 本夹具用**无人写入**的 0007，与 0003 的既有语义零交集（PG-057 的输入同步改为 0007）。
--
-- 数值（= PG-057 的数值断言；改这里任一个 ⇒ test_worklog_seed_realpg.py 必红）：
--   operations[精裁-布] required=12.00 qualified=10.00 rework=2.00 scrap=0.00 status=done
--   operations[裁剪-纱] required=6.00  qualified=4.50  rework=0.00 scrap=1.00 status=in_progress
--   operations[车缝-布] required=12.00 qualified=0.00  （车位组，**无报工** ⇒ 下料之外的对照面）
--   totals: qualified_qty=**14.50** rework_qty=**2.00** scrap_qty=**1.00** piecework_amount=**26.75**
--   计件金额口径（与 `ProductionService.aggregate` **同一份**，本文件不自造第二份）：
--     只算 work_type='normal'；金额 = Σ(合格数量 × **报工自己的单价快照** × **系数快照**)
--       · 精裁-布：8.00×2.00 + 2.00×2.00 = 20.00
--       · 裁剪-纱：4.50×1.50            =  6.75
--       ⇒ 20.00 + 6.75 = **26.75**（返工 2.00 / 报废 1.00 **不计件**、**不累加**合格）
--   ⚠️ 报工**有意不写** `factor`（#4589 起新报工不再写该列 ⇒ 快照恒 NULL ⇒ 自然 1×）——
--      写死 `1.00` 就测不到「有单价快照 + factor 为 NULL ⇒ 取 1」这条**真实**分支。
--   ⚠️ 边界（如实登记，不冒充已覆盖）：`price_state='unpriced'`（V90 未定价 ≠ 0 元）那条路径
--      **不在**本夹具内 —— 它会让「合格多少 / 计件多少」的答案变成两段式（合格里有一部分不计件），
--      与本夹具要钉的「三态数量 + 计件金额」是**两个**面；未覆盖项见 issue #4945。
--
-- 幂等：`ON CONFLICT (id) DO NOTHING`，可重复执行（与全文件同款）。

-- ① 承载订单 + 明细（**本段自带**，不往 Phase 2 的订单块里塞 —— 那段是 PG-013/015/016 的竞态修复
--    产物，改动面越小越好；本订单的 id 与 order_no 全局唯一 ⇒ 与 Phase 2 的 `ON CONFLICT (id)` 无交集）。
--    声明：`EVAL-MB-ORD-0007` 客户 = **赵六 / 13600136000**（与 0001~0004 各自不同的手机号同款做法，
--    避免污染 AS-003/AS-007 的「张三 13800138000 最近订单」定位）。
INSERT INTO orders
  (id, tenant_id, order_no, user_id, customer_name, customer_phone, customer_address,
   total_amount, status, follow_status, remark,
   created_at, updated_at, deleted)
VALUES
  ('b1c2d3e4-f5a6-4b7c-8d9e-000000000007', 1, 'EVAL-MB-ORD-0007', NULL, '赵六', '13600136000',
   '浙江省杭州市西湖区教工路 4 号 4 幢 404 室', 540.00, 'confirmed', 'completed',
   'B 端评测 fixture：PG-057 加工单过程明细（下料/裁剪组 + 报工）专用订单',
   TIMESTAMPTZ '2026-09-13 10:00:00+08', TIMESTAMPTZ '2026-09-13 10:00:00+08', 0)
ON CONFLICT (id) DO NOTHING;

-- 明细：带 processing_info（与 0003 同形：韩褶 pi_eval_hem ¥12/米 × 3 米 = 36 ⇒ 504 + 36 = 540）
INSERT INTO order_items
  (id, tenant_id, order_id, product_id, product_name, quantity, unit_price,
   width, height, processing_info, subtotal, deleted)
VALUES
  ('oit_mb_0007', 1, 'b1c2d3e4-f5a6-4b7c-8d9e-000000000007', 'prod_eval_blackout', '遮光窗帘',
   3, 168.00, 3.00, 2.80,
   '{"colorName":"米白","sellingMethod":"bulk_cut","doorWidth":"2.8","processingItems":[{"id":"pi_eval_hem","name":"韩褶","unitPrice":12.0,"quantity":3,"unit":"米","pricingMethod":"per_meter","subtotal":36.0}],"processingFee":36.0}'::jsonb,
   504.00, 0)
ON CONFLICT (id) DO NOTHING;

-- ② 加工单（承载订单 = 上面那张 0007；状态 in_processing ⇒「正在做」）
INSERT INTO processing_orders
  (id, tenant_id, order_id, processing_order_no, processor, expected_delivery_date,
   status, items_snapshot, remark, generated_by, qr_token,
   generated_at, in_processing_at, deleted)
VALUES
  ('po_eval_wl_0007', 1, 'b1c2d3e4-f5a6-4b7c-8d9e-000000000007', 'JG-EVAL-0007', '米高加工厂',
   DATE '2026-09-30', 'in_processing', '[]'::jsonb,
   'B 端评测 fixture：PG-057 加工单过程明细（下料/裁剪组 + 报工）；三段夹具的第 ① 段',
   'eval-fixture', '4f7a1c9e2b6d4a83b5c0e1d2f3a4b5c7',
   TIMESTAMPTZ '2026-09-19 10:00:00+08', TIMESTAMPTZ '2026-09-19 14:00:00+08', 0)
ON CONFLICT (id) DO NOTHING;

-- ③ 工序实例（裁剪组两道 + 车位组一道；`done_qty` = 合格累计，返工/报废不累加）
INSERT INTO processing_position_operations
  (id, tenant_id, processing_order_id, position_name, position_kind, seq,
   operation_name, group_name, unit, qty, qty_source, unit_price, factor,
   status, done_qty, done_at, deleted)
VALUES
  ('ppo_wl_0007_1', 1, 'po_eval_wl_0007', '布帘', '布帘', 1,
   '精裁-布', '裁剪', '米', 12.00, 'fabric_meters', 2.00, 1.00,
   'done', 10.00, TIMESTAMPTZ '2026-09-21 15:00:00+08', 0),
  ('ppo_wl_0007_2', 1, 'po_eval_wl_0007', '纱帘', '纱帘', 2,
   '裁剪-纱', '裁剪', '米', 6.00, 'fabric_meters', 1.50, 1.00,
   'in_progress', 4.50, NULL, 0),
  ('ppo_wl_0007_3', 1, 'po_eval_wl_0007', '布帘', '布帘', 3,
   '车缝-布', '车位', '米', 12.00, 'fabric_meters', 3.00, 1.00,
   'pending', 0.00, NULL, 0)
ON CONFLICT (id) DO NOTHING;

-- ④ 报工（normal ×3 + rework ×1 + scrap ×1；`created_at` 显式给定 ⇒ 倒序展示可预测）
INSERT INTO production_work_logs
  (id, tenant_id, processing_order_id, operation_id, operation_name,
   worker_id, worker_name, qty, qualified_qty, unit_price, price_state,
   work_type, work_date, created_at, deleted)
VALUES
  ('pwl_wl_0007_1', 1, 'po_eval_wl_0007', 'ppo_wl_0007_1', '精裁-布',
   'w_eval_0001', '王秀兰', 8.00, 8.00, 2.00, 'priced',
   'normal', DATE '2026-09-20', TIMESTAMPTZ '2026-09-20 09:00:00+08', 0),
  ('pwl_wl_0007_2', 1, 'po_eval_wl_0007', 'ppo_wl_0007_1', '精裁-布',
   'w_eval_0001', '王秀兰', 2.00, 2.00, 2.00, 'priced',
   'normal', DATE '2026-09-21', TIMESTAMPTZ '2026-09-21 09:00:00+08', 0),
  -- 返工：取**报工数量**（2.00）计入 rework，不累加合格、不计件
  ('pwl_wl_0007_3', 1, 'po_eval_wl_0007', 'ppo_wl_0007_1', '精裁-布',
   'w_eval_0001', '王秀兰', 2.00, 0.00, 2.00, 'priced',
   'rework', DATE '2026-09-21', TIMESTAMPTZ '2026-09-21 15:00:00+08', 0),
  ('pwl_wl_0007_4', 1, 'po_eval_wl_0007', 'ppo_wl_0007_2', '裁剪-纱',
   'w_eval_0002', '陈国强', 4.50, 4.50, 1.50, 'priced',
   'normal', DATE '2026-09-22', TIMESTAMPTZ '2026-09-22 09:00:00+08', 0),
  -- 报废：同上，取报工数量（1.00）计入 scrap
  ('pwl_wl_0007_5', 1, 'po_eval_wl_0007', 'ppo_wl_0007_2', '裁剪-纱',
   'w_eval_0002', '陈国强', 1.00, 0.00, 1.50, 'priced',
   'scrap', DATE '2026-09-22', TIMESTAMPTZ '2026-09-22 15:00:00+08', 0)
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- Phase 5：资金流水（issue #7043）—— `FN-001` 的机器断言依赖它
-- ============================================================================
-- 为什么需要（issue #7043 的根因，别删）：
--   FN-001（`.github/cases/finance.yml`）的 `output_verify[finance_api action=get_transactions]`
--   逐字断言 `items: __nonempty__`；而该 action 返回的是 `finance_transactions` 的行
--   （`backend/ai-agent-service/app/tools/finance_api.py` 的 `_get_transactions`
--   → `GET /api/admin/finance/transactions`）⇒ **这条断言要求夹具里有流水行**。
--   本文件此前**一行都没有**（15 张表的 INSERT 里没有它）⇒ 上轮评测的假红逐字：
--   `❌ output_verify[finance_api]: items 期望非空，实际 []` · `data=finance_api(items=0 total=0)`
--   —— 读起来像「生意管家查不到流水」，真因是**夹具没给数据**（本仓反复踩的归因盲区）。
--
-- 口径（三条，改这里要一起改）：
--   ① `occurred_at` 取 `NOW()`：工具在缺时间参数时自动补「本月 1 号 ~ 今天」
--      （`finance_api.py` 的时间窗默认值）⇒ 写死历史日期会在下个月变成**新的假红**；
--   ② 列集 / 取值照 `backend/admin-api/src/main/resources/db/init/schema.sql` 的
--      `finance_transactions` 段（`type` NOT NULL、`status` 默认 `success`、`deleted` 默认 0）；
--   ③ 幂等：`ON CONFLICT (id) DO NOTHING`；`uk_finance_txn_no` 是 (tenant_id, transaction_no)
--      唯一键 ⇒ `transaction_no` 必须是**确定值**（不能带时间戳，否则重放会撞唯一键）。
INSERT INTO finance_transactions
  (id, tenant_id, transaction_no, order_id, order_no, type, amount,
   payment_method, status, operator, occurred_at, remark, deleted)
VALUES
  ('ftx_eval_7043_0001', 1, 'FIN-EVAL-7043-0001', NULL, NULL, 'income', 1680.00,
   'wechat', 'success', '评测夹具', NOW(),
   'mibao 评测夹具：线下收款（FN-001 的 items 非空断言依赖本行）', 0),
  ('ftx_eval_7043_0002', 1, 'FIN-EVAL-7043-0002', NULL, NULL, 'income', 2360.00,
   'bank_transfer', 'success', '评测夹具', NOW(),
   'mibao 评测夹具：对公转账（同上）', 0),
  ('ftx_eval_7043_0003', 1, 'FIN-EVAL-7043-0003', NULL, NULL, 'refund', 320.00,
   'wechat', 'success', '评测夹具', NOW(),
   'mibao 评测夹具：退款（让 FN-002 汇总的 totalRefund 有非零输入）', 0)
ON CONFLICT (id) DO NOTHING;

-- 数据核对（Phase 4）—— 三段**都在位**才往下走（fail-fast；`scripts/eval_stack_seed.sh` 用 ON_ERROR_STOP=1）
DO $$
DECLARE
  v_po     INTEGER;
  v_ops    INTEGER;
  v_logs   INTEGER;
  v_qual   NUMERIC;
  v_rework NUMERIC;
  v_scrap  NUMERIC;
  v_amount NUMERIC;
BEGIN
  SELECT count(*) INTO v_po FROM processing_orders
   WHERE tenant_id = 1 AND id = 'po_eval_wl_0007' AND deleted = 0;
  SELECT count(*) INTO v_ops FROM processing_position_operations
   WHERE tenant_id = 1 AND processing_order_id = 'po_eval_wl_0007' AND deleted = 0;
  SELECT count(*) INTO v_logs FROM production_work_logs
   WHERE tenant_id = 1 AND processing_order_id = 'po_eval_wl_0007' AND deleted = 0;
  -- 数量三态（键口径与 `ProductionService.worklog` 同源：合格取 normal 的 qualified_qty，
  -- 返工/报废各取该笔报工数量）—— 本块只核**夹具落地**，不冒充服务端口径判据
  SELECT COALESCE(sum(qualified_qty), 0) INTO v_qual FROM production_work_logs
   WHERE tenant_id = 1 AND processing_order_id = 'po_eval_wl_0007' AND deleted = 0
     AND work_type = 'normal';
  SELECT COALESCE(sum(qty), 0) INTO v_rework FROM production_work_logs
   WHERE tenant_id = 1 AND processing_order_id = 'po_eval_wl_0007' AND deleted = 0
     AND work_type = 'rework';
  SELECT COALESCE(sum(qty), 0) INTO v_scrap FROM production_work_logs
   WHERE tenant_id = 1 AND processing_order_id = 'po_eval_wl_0007' AND deleted = 0
     AND work_type = 'scrap';
  -- 计件金额 = Σ(合格 × 单价快照 × COALESCE(系数快照, 1))，只算 normal
  SELECT COALESCE(sum(qualified_qty * unit_price * COALESCE(factor, 1)), 0) INTO v_amount
   FROM production_work_logs
   WHERE tenant_id = 1 AND processing_order_id = 'po_eval_wl_0007' AND deleted = 0
     AND work_type = 'normal';
  RAISE NOTICE 'B 端 Phase 4 核对: 加工单=% 工序实例=% 报工=% 合格=% 返工=% 报废=% 计件=%',
    v_po, v_ops, v_logs, v_qual, v_rework, v_scrap, v_amount;
  IF v_po < 1 OR v_ops <> 3 OR v_logs <> 5
     OR v_qual <> 14.50 OR v_rework <> 2.00 OR v_scrap <> 1.00 OR v_amount <> 26.75 THEN
    RAISE EXCEPTION 'B 端 Phase 4 注入失败：三段夹具或数值与声明不符
（加工单=% 工序=% 报工=% 合格=% 返工=% 报废=% 计件=%；期望 1 / 3 / 5 / 14.50 / 2.00 / 1.00 / 26.75）',
      v_po, v_ops, v_logs, v_qual, v_rework, v_scrap, v_amount;
  END IF;
END $$;

-- 资金流水核对（Phase 5，issue #7043）—— `FN-001` 的断言依赖**本月窗口内**的行：
-- 上面 Phase 4 的核对只覆盖报工三段，**覆盖不到**本段；缺本块则「流水被删」只会表现为
-- 用例层假红（正是 #7043 的形态）⇒ 这里 fail-fast，把缺口钉在注入步。
DO $$
DECLARE
  v_txn    INTEGER;
  v_income INTEGER;
  v_refund INTEGER;
BEGIN
  SELECT count(*) INTO v_txn FROM finance_transactions
   WHERE tenant_id = 1 AND deleted = 0 AND id LIKE 'ftx_eval_7043_%'
     AND occurred_at >= date_trunc('month', NOW());
  SELECT count(*) INTO v_income FROM finance_transactions
   WHERE tenant_id = 1 AND deleted = 0 AND id LIKE 'ftx_eval_7043_%' AND type = 'income';
  SELECT count(*) INTO v_refund FROM finance_transactions
   WHERE tenant_id = 1 AND deleted = 0 AND id LIKE 'ftx_eval_7043_%' AND type = 'refund';
  RAISE NOTICE 'B 端 Phase 5 核对: 本月窗口内流水=% 收入=% 退款=%', v_txn, v_income, v_refund;
  IF v_txn < 3 OR v_income < 2 OR v_refund < 1 THEN
    RAISE EXCEPTION 'B 端 Phase 5 注入失败：资金流水不在位或不在本月窗口内
（本月窗口内流水=% 收入=% 退款=%；期望 ≥3 / ≥2 / ≥1）—— FN-001 的 items 非空断言会因此变成假红（issue #7043）',
      v_txn, v_income, v_refund;
  END IF;
END $$;

-- ============================================================================
-- Phase 6（#7048 P6）：B 端**未读通知**夹具 —— ST-005「真做」分支的可达性
-- ============================================================================
-- 为什么需要（根因，勿删）：
--   ST-005（`.github/cases/settings.yml`）在 #7049 把**变更**接回 B 端后被重锚回写面 ⇒
--   期望 = `notification_manage(action=mark_read)` **或** 确认卡 / 澄清话术，而它的前提是
--   **「商家本人的通知中心里存在至少一条未读通知」**（= 该用例 `preconditions` 的声明层字段）。
--   本文件此前 `notifications` **一行都没有** ⇒ 合并后 main 的权威读数逐字：
--     `notification_manage(items=0 total=0 page=1 size=20)` → agent 只能如实答
--     「您目前没有未读通知」⇒ 期望链路**物理上走不完**（夹具缺口，**不是** agent 行为缺陷）。
--   形态与 `xiaobu_eval_seed.sql` 里 `debug_admin_eval`（CH-008「通知真的送达」的可达性）同款：
--   补数据让断言可达 = 可测性修复，**不是**放宽判据（断言面一字未动）。
--
-- 收件人口径（**照实现，不猜**）：`notification_manage._list_notifications`
--   → admin-api `GET /api/admin/notifications`，而该端点的收件人**恒取** SecurityContext
--   （`NotificationController.getCurrentUserId()`，自助语义 ⇒ 不看请求 body）⇒ 真正生效的过滤
--   条件是 `NotificationMapper.selectByRecipientId` 的 `recipient_id = #{recipientId}`。
--   评测请求的身份由 `backend/ai-agent-service/app/utils/auth.py` 的 DEBUG 分支给出：
--   `X-Debug-Role: mibao`（≠ customer）⇒ **`user_id = "dev_user"`**（`dev_user` 是该分支的逐字字面量）
--   ⇒ 本行 `recipient_id` 必须是 `dev_user`，否则 `list` 恒空（那正是本夹具此前缺口的表现形态）。
--
-- 取值口径：`status='sent'` = **未读**（`notification_manage.STATUS_TO_API` 的 `unread → sent`；
--   `backend/admin-api/src/main/resources/db/init/schema.sql` 的列注释 = pending/sent/failed/read）；
--   `read_at` 留 NULL；`recipient_type='user'` / `channel='internal'` 照列注释与 `CHANNEL_TO_API`
--   的**实际**取值（工具暴露的 `system` 映射过去就是 `internal`）。
--
-- ⚠️ 只种**一条**（与用例输入「把**新订单通知**标为已读」的单条语义对齐）：种多条会让
--   「全部标记已读」也成为合理读法，而本用例期望里写死的是单条 `mark_read`。
--
-- 幂等 + **复位**（写类夹具的必要形态，与 `local_runner._RESET_AFTERSALES_TICKET_SQL`
--   把点名工单复位回 `pending` 同一口径）：ST-005 首跑会把这条**真的**标成 `read`
--   ⇒ 若用 `DO NOTHING`，第二次评测的前置就**不再成立**（用例会因夹具状态而非行为判红）。
--   故 `ON CONFLICT (id) DO UPDATE` 显式复位回未读 —— 同一输入连跑两次终态逐值一致（幂等），
--   且**不删任何既有行**。`sent_at` 取 COALESCE（已有值不动，避免每次注入都漂移时间读数）。
INSERT INTO notifications
  (id, tenant_id, recipient_id, recipient_type, channel, title, content,
   status, sent_at, read_at, retry_count, created_at)
VALUES
  ('ntf_eval_new_order_0001', 1, 'dev_user', 'user', 'internal',
   '您有一笔新订单待处理',
   'B 端评测 fixture：新订单通知（ST-005「标记已读」的可标记对象；issue #7048 P6）',
   'sent', TIMESTAMPTZ '2026-09-14 10:00:00+08', NULL, 0,
   TIMESTAMPTZ '2026-09-14 10:00:00+08')
ON CONFLICT (id) DO UPDATE
  SET status  = 'sent',
      read_at = NULL,
      sent_at = COALESCE(notifications.sent_at, EXCLUDED.sent_at);

-- 数据核对（Phase 6）—— **fail-closed**：缺数据 ⇒ 注入步当场 `RAISE EXCEPTION`
-- （`scripts/eval_stack_seed.sh` 用 `psql -v ON_ERROR_STOP=1`）⇒ 绝不允许
-- 「缺数据 ⇒ 用例静默红 / 静默过」。两条读数**分别**锚两个口径：
--   ① 目标行在位且 `status='sent'` / `read_at IS NULL`（= 工具 `list(status=unread)` 的映射取值）；
--   ② `recipient_id='dev_user'` 名下「非 read」条数 ≥ 1（= admin-api `countUnread` 的口径）。
DO $$
DECLARE
  v_row    INTEGER;
  v_unread INTEGER;
BEGIN
  SELECT count(*) INTO v_row FROM notifications
   WHERE tenant_id = 1 AND id = 'ntf_eval_new_order_0001'
     AND recipient_id = 'dev_user' AND status = 'sent' AND read_at IS NULL;
  SELECT count(*) INTO v_unread FROM notifications
   WHERE tenant_id = 1 AND recipient_id = 'dev_user' AND status <> 'read';
  RAISE NOTICE 'B 端 Phase 6 核对: 未读通知目标行=% dev_user 名下非 read=%', v_row, v_unread;
  IF v_row < 1 OR v_unread < 1 THEN
    RAISE EXCEPTION 'B 端 Phase 6 注入失败：tenant 1 / recipient_id=dev_user 的未读通知不在位
（目标行=% 非 read=%；期望 ≥1 / ≥1）—— ST-005 的 mark_read 期望会因此变成不可达（issue #7048 P6）',
      v_row, v_unread;
  END IF;
END $$;

-- ── Phase 7. 算料口径配置（PP-023 点名：把「上下卷边」0.3 → 0.25）──
-- 病灶（run 41270943560 实测 PP-023 首跑）：评测栈租户**没有** `craft_calc_configs` 行
-- ⇒ admin-api `CraftCalcConfigService#get` 走「缺行 ⇒ 取引擎默认值」分支
-- （`craftCalcClient.defaultConfig()`），而评测栈**不起 craft-calc 引擎** ⇒ 回 `config{}`
-- ⇒ 工具 `craft_calc_config_update` 把 `hem_margin` 判成 `unknown_config_key` 而 fail-closed
-- （trace: `craft_calc_config_query(source=default config{}); … craft_calc_config_update → unknown_config_key`）。
--
-- 为什么用**种一行**而不是让引擎在评测栈里跑：本用例要验的是「查真值 → 改前改后确认 →
-- 点卡才写」这条写路径，起点必须是**已配置**的租户；缺配置是另一条产品口径（要不要给新租户
-- 自动落默认行），不在本用例范围。
--
-- 幂等：行已存在则不动（`WHERE NOT EXISTS`），随后把**声明值**归一回（`hem_margin = 0.3`）——
-- 后者是给「上一跑 restore 失败 / 中途崩」兜底的：同一输入连跑两次终态逐值一致。
-- 数值口径 = **刻意钉死**的 0.3：PP-023 的「改前」基准要确定，且与本用例的 `pre_clean` / `post_clean`
-- （`craft_calc_config_restore keys: hem_margin: 0.3`）逐值一致。⚠️ 它与**产品列默认值**已解耦
-- （issue #9861 起默认值是 0.03，见 `V237__set_craft_calc_hem_margin_default_003.sql`）——
-- 本种子**不跟随默认值**，否则 PP-023 的期望值要一起改，而它验的是写路径、不是默认值。
INSERT INTO craft_calc_configs (id, tenant_id)
SELECT 'ccc_eval_tenant1', 1
WHERE NOT EXISTS (
  SELECT 1 FROM craft_calc_configs WHERE tenant_id = 1 AND deleted = 0
);

UPDATE craft_calc_configs
   SET hem_margin = 0.3,
       status     = 'active',
       deleted    = 0
 WHERE tenant_id = 1 AND deleted = 0;

-- 数据核对（fail-closed）：缺行 / 声明值不在位 ⇒ 注入步当场红（`psql -v ON_ERROR_STOP=1`）
DO $$
DECLARE
  v_rows INTEGER;
  v_hem  NUMERIC;
BEGIN
  SELECT count(*) INTO v_rows FROM craft_calc_configs
   WHERE tenant_id = 1 AND deleted = 0;
  SELECT hem_margin INTO v_hem FROM craft_calc_configs
   WHERE tenant_id = 1 AND deleted = 0 LIMIT 1;
  RAISE NOTICE 'B 端 Phase 7 核对: 算料口径行数=% hem_margin=%', v_rows, v_hem;
  IF v_rows <> 1 OR v_hem IS DISTINCT FROM 0.3 THEN
    RAISE EXCEPTION 'B 端 Phase 7 注入失败：tenant 1 的算料口径行数=% （期望 1）、hem_margin=%（期望 0.3）
—— PP-023 的「查真值 → 改前改后确认 → 点卡才写」会因此变成不可达（issue #8300）',
      v_rows, v_hem;
  END IF;
END $$;

-- ============================================================================
-- Phase 8（issue #10019）：tenant=1 的生产主数据 —— 工序库 / 工艺 / 路线 / 条件规则
-- ============================================================================
-- 病根（issue #10019）：迁移里的开租生产种子（V54/V71/V79/V84/V186…）只对
-- 「迁移执行时已存在」的租户生效；测试/评测栈的 tenant=1 在迁移之后才建出 ⇒
-- 工序库只剩 V186 的「出库」、工艺/路线/规则全空 ⇒ resolveRoute **T3 fail-closed**
-- （INCIDENT_PRODUCTION_ROUTING_UNRESOLVED）⇒ 加工单 / 水洗唛 / 派工 / 报工一条真路径都跑不出来。
-- 处置（issue #10019 选项 A）：**只在评测 fixture 补种 tenant=1 的主数据**，不动迁移、不动生产。
--
-- 口径：legacy 四表（production_operations / production_operation_positions /
-- production_route_templates / production_route_rules 字面量）与
-- `backend/admin-api/src/main/resources/db/init/schema.sql` 的 bootstrap 终态**逐行同源**
-- （守卫：tests/unit_ci_workflows/test_production_catalog_seed.py 的 eval-seed 段）；
-- 运行面新真值源（V249 工序定义 / V252 条件+特殊选项 / V253 路线关系表 / V255 定型规则 /
-- V258 内置特殊选项）由同一批 legacy 行**按迁移/Java 同步同一口径派生**，不手抄第二份真值。
-- 幂等：全部 ON CONFLICT / NOT EXISTS；同一份 seed 连跑两次行数逐字节一致。
-- 只种 tenant=1；不新建 tenant、不动其它租户。
-- ============================================================================

-- 8.1 工序库（legacy 行；运行面仍用其变体名 / 单位 / 分组 / 起裁标记）
INSERT INTO production_operations
    (id, tenant_id, name, group_name, position, unit, unit_price,
     is_must_finish, is_start_marker, sort_order, status, deleted)
VALUES
  ('op-v54-01', 1, '精裁-布', '裁剪', '布帘', '米', 0.4, FALSE, TRUE, 1, 'active', 0),
  ('op-v54-02', 1, '精裁-纱', '裁剪', '纱帘', '米', 0.4, FALSE, TRUE, 2, 'active', 0),
  ('op-v54-03', 1, '裁剪-布', '裁剪', '布帘', '米', 0.4, FALSE, FALSE, 3, 'active', 0),
  ('op-v54-04', 1, '裁剪-纱', '裁剪', '纱帘', '米', 0.4, FALSE, FALSE, 4, 'active', 0),
  ('op-v54-05', 1, '布三边', '车位', NULL, '米', 0.4, FALSE, FALSE, 5, 'active', 0),
  ('op-v54-06', 1, '纱三边', '车位', NULL, '米', 0.4, FALSE, FALSE, 6, 'active', 0),
  ('op-v54-07', 1, '韩褶-布', '车位', '布帘', '折', 0.4, FALSE, FALSE, 7, 'active', 0),
  ('op-v54-08', 1, '韩褶-纱', '车位', '纱帘', '折', 0.4, FALSE, FALSE, 8, 'active', 0),
  ('op-v54-09', 1, '上车布-布', '车位', '布帘', '米', 0.5, FALSE, FALSE, 9, 'active', 0),
  ('op-v54-10', 1, '上车布-纱', '车位', '纱帘', '米', 0.5, FALSE, FALSE, 10, 'active', 0),
  ('op-v54-11', 1, '打孔-布', '车位', '布帘', '孔', 0.15, FALSE, FALSE, 11, 'active', 0),
  ('op-v54-12', 1, '打孔-纱', '车位', '纱帘', '孔', 0.15, FALSE, FALSE, 12, 'active', 0),
  ('op-v54-13', 1, '拼1次-布', '车位', '布帘', '幅', 0.8, FALSE, FALSE, 13, 'active', 0),
  ('op-v54-14', 1, '拼2次-布', '车位', '布帘', '幅', 1.2, FALSE, FALSE, 14, 'active', 0),
  ('op-v54-15', 1, '拼3次-布', '车位', '布帘', '幅', 1.6, FALSE, FALSE, 15, 'active', 0),
  ('op-v54-16', 1, '花边-布', '车位', '布帘', '米', 0.6, FALSE, FALSE, 16, 'active', 0),
  ('op-v54-17', 1, '铅坠-布', '车位', '布帘', '米', 0.3, FALSE, FALSE, 17, 'active', 0),
  ('op-v54-18', 1, '接高-布', '车位', '布帘', '幅', 1.0, FALSE, FALSE, 18, 'active', 0),
  ('op-v54-19', 1, '帘头制作', '车位', '帘头', '个', 2.0, FALSE, FALSE, 19, 'active', 0),
  ('op-v54-20', 1, '熨烫-布', '后道', '布帘', '米', 0.35, FALSE, FALSE, 20, 'active', 0),
  ('op-v54-21', 1, '定型-布', '后道', '布帘', '米', 0.4, FALSE, FALSE, 21, 'active', 0),
  ('op-v54-22', 1, '复烫-布', '后道', '布帘', '米', 0.35, FALSE, FALSE, 22, 'active', 0),
  ('op-v54-23', 1, '布帘车被', '后道', NULL, '米', 0.4, FALSE, FALSE, 23, 'active', 0),
  ('op-v54-24', 1, '外帘打卷', '后道', '外帘', '套', 1.0, FALSE, FALSE, 24, 'active', 0),
  ('op-v54-25', 1, '外帘装袋', '后道', '外帘', '套', 1.0, FALSE, FALSE, 25, 'active', 0),
  ('op-v54-26', 1, '质检', '后道', NULL, '套', 1.5, FALSE, FALSE, 26, 'active', 0),
  ('op-v54-27', 1, '外帘发货', '后道', '外帘', '套', 1.0, FALSE, FALSE, 27, 'active', 0),
  ('op-v54-28', 1, '绑带-布', '其他', '布帘', '套', 0.5, FALSE, FALSE, 28, 'active', 0),
  ('op-v54-29', 1, '抱枕', '其他', NULL, '个', 2.0, FALSE, FALSE, 29, 'active', 0),
  ('op-v54-30', 1, '腰靠垫', '其他', NULL, '个', 2.0, FALSE, FALSE, 30, 'active', 0),
  ('op-v56-01', 1, '绑带-纱', '其他', NULL, '套', 0.5, FALSE, FALSE, 31, 'active', 0),
  ('op-v56-02', 1, 'logo条-布', '车位', NULL, '米', 0.6, FALSE, FALSE, 32, 'active', 0),
  ('op-v56-03', 1, '立边-布', '车位', NULL, '米', 0.5, FALSE, FALSE, 33, 'active', 0),
  ('op-v56-04', 1, '扣环-布', '车位', NULL, '个', 0.3, FALSE, FALSE, 34, 'active', 0),
  ('op-v56-05', 1, '防翘扣-布', '车位', NULL, '个', 0.2, FALSE, FALSE, 35, 'active', 0),
  -- 末 2 行（op-v79-*）来自 V79__seed_fabric_route_and_packing_operation.sql（issue #4529 包 F）：
  -- `配料`（布料单前道，单位 = 米）/ `打包`（跨产品形态的**套级**工序，单位 = 套）。
  -- ⚠️ 单价 0 是 `production_operations.unit_price NOT NULL DEFAULT 0` 的产物，**不是定价 0**：
  -- 「未定价」由部位价目行的 `unit_price = NULL + applicable = TRUE` 承载（见下方 120 行种子）。
  -- 🔴 `配料` 行**直接种成软删态**（`deleted = 1`）：V88（issue #4676）在迁移链上把它软删 ⇒ 本文件
  -- 是**终态**（全新库不跑迁移链），必须与迁移链终态**逐项一致**，否则新建库与迁移库口径分裂
  -- （`配料` 会出现在新单实例里 = 设计 S6）。行**保留**（不删行）⇒ 留痕可审计、回滚可认领
  -- （同下方 `production_route_rules` 的系数档软删口径）。
  ('op-v79-01', 1, '配料', '后道', NULL, '米', 0, FALSE, FALSE, 36, 'active', 1),
  ('op-v79-02', 1, '打包', '后道', NULL, '套', 0, FALSE, FALSE, 37, 'active', 0),
  -- ── issue #4937（去部位化彻底版）：补 **4 道纱帘变体**（`deleted = 0`）──
  -- 病根：`buildRoute` 原来靠 `applicable` 过滤把 `熨烫/定型/复烫/车被` 从**纱帘**路线上滤掉；
  -- 该过滤退场后，这 4 道会进入纱帘主线的实例化路径 —— 而工序库里**没有**它们的纱帘变体
  -- ⇒ `variantNameOf` 返回 `null` ⇒ **整张纱帘单 fail-closed**（一张也建不出来）。
  -- ⇒ 补齐变体行（单价逐字与对应 `-布` 变体相同 —— **不发明单价**；
  --    分组/单位取对应 `-布` 变体的值：后道 / 米）。
  -- ⚠️ 这 4 行**只**进 `production_operations`（工序库 = 「这道工序在哪个帘种上有变体」）——
  --    **不进** `production_operation_positions` 的价目矩阵：矩阵已按 O4 塌缩为「一道逻辑工序一行」，
  --    且价目行的键是**逻辑工序**（`熨烫`/`定型`/`复烫`/`车被` 都已有那一行）。
  -- 核验 = `RoutingModelFixture`（Java 测试夹具的工序库行）与
  -- `tests/test_production/test_route_model_v2.py`（Python 侧的实例化路径）两侧同口径。
  ('op-v54-31', 1, '熨烫-纱', '后道', '纱帘', '米', 0.35, FALSE, FALSE, 38, 'active', 0),
  ('op-v54-32', 1, '定型-纱', '后道', '纱帘', '米', 0.4, FALSE, FALSE, 39, 'active', 0),
  ('op-v54-33', 1, '复烫-纱', '后道', '纱帘', '米', 0.35, FALSE, FALSE, 40, 'active', 0),
  ('op-v54-34', 1, '车被-纱', '后道', '纱帘', '米', 0.4, FALSE, FALSE, 41, 'active', 0),
  -- issue #7523（用户裁定 2026-10-23）：整卷布料单的「出库」独立工序（单位 卷；原值 0 = 未定价载体在价目矩阵）
  ('op-v186-01', 1, '出库', '后道', NULL, '卷', 0, FALSE, FALSE, 42, 'active', 0)
ON CONFLICT DO NOTHING;

-- 来源 / 作用域回填（与 schema.sql / V62 / V67 同口径；只补 NULL）
UPDATE production_operations
   SET source = CASE
           WHEN id LIKE 'op-v54-%' THEN '占位待确认'
           WHEN id LIKE 'op-v56-%' THEN '推算'
           WHEN id LIKE 'op-v79-%' THEN '占位待确认'
           WHEN id LIKE 'op-v186-%' THEN '占位待确认'
       END
 WHERE tenant_id = 1 AND source IS NULL
   AND (id LIKE 'op-v54-%' OR id LIKE 'op-v56-%' OR id LIKE 'op-v79-%' OR id LIKE 'op-v186-%');

UPDATE production_operations
   SET scope = 'set'
 WHERE tenant_id = 1 AND name IN ('外帘打卷', '外帘装袋', '外帘发货', '打包');

-- 8.2 价目行（30 个存活格 = 一道逻辑工序一行；与 schema.sql 的 120 行终态折叠后逐值一致）
INSERT INTO production_operation_positions
    (id, tenant_id, logical_name, position, unit_price, applicable, status, deleted)
VALUES
  ('opp-v70-01', 1, '精裁', '通用', 0.4, TRUE, 'active', 0),
  ('opp-v70-04', 1, '裁剪', '通用', 0.4, TRUE, 'active', 0),
  ('opp-v70-07', 1, '三边', '通用', 0.4, TRUE, 'active', 0),
  ('opp-v70-10', 1, '韩褶', '通用', 0.4, TRUE, 'active', 0),
  ('opp-v70-13', 1, '上车布', '通用', 0.5, TRUE, 'active', 0),
  ('opp-v70-16', 1, '打孔', '通用', 0.15, TRUE, 'active', 0),
  ('opp-v70-19', 1, '拼1次', '通用', 0.8, TRUE, 'active', 0),
  ('opp-v70-22', 1, '拼2次', '通用', 1.2, TRUE, 'active', 0),
  ('opp-v70-25', 1, '拼3次', '通用', 1.6, TRUE, 'active', 0),
  ('opp-v70-28', 1, '花边', '通用', 0.6, TRUE, 'active', 0),
  ('opp-v70-31', 1, '铅坠', '通用', 0.3, TRUE, 'active', 0),
  ('opp-v70-34', 1, '接高', '通用', 1.0, TRUE, 'active', 0),
  ('opp-v70-39', 1, '帘头制作', '通用', 2.0, TRUE, 'active', 0),
  ('opp-v70-40', 1, '熨烫', '通用', 0.35, TRUE, 'active', 0),
  ('opp-v70-43', 1, '定型', '通用', 0.4, TRUE, 'active', 0),
  ('opp-v70-46', 1, '复烫', '通用', 0.35, TRUE, 'active', 0),
  ('opp-v70-49', 1, '车被', '通用', 0.4, TRUE, 'active', 0),
  ('opp-v70-52', 1, '外帘打卷', '通用', 1.0, TRUE, 'active', 0),
  ('opp-v70-55', 1, '外帘装袋', '通用', 1.0, TRUE, 'active', 0),
  ('opp-v70-58', 1, '质检', '通用', 1.5, TRUE, 'active', 0),
  ('opp-v70-61', 1, '外帘发货', '通用', 1.0, TRUE, 'active', 0),
  ('opp-v70-64', 1, '绑带', '通用', 0.5, TRUE, 'active', 0),
  ('opp-v70-67', 1, '抱枕', '通用', 2.0, TRUE, 'active', 0),
  ('opp-v70-70', 1, '腰靠垫', '通用', 2.0, TRUE, 'active', 0),
  ('opp-v70-73', 1, 'logo条', '通用', 0.6, TRUE, 'active', 0),
  ('opp-v70-76', 1, '立边', '通用', 0.5, TRUE, 'active', 0),
  ('opp-v70-79', 1, '扣环', '通用', 0.3, TRUE, 'active', 0),
  ('opp-v70-82', 1, '防翘扣', '通用', 0.2, TRUE, 'active', 0),
  ('opp-v79-29', 1, '配料', '通用', NULL, TRUE, 'active', 0),
  ('opp-v79-33', 1, '打包', '通用', NULL, TRUE, 'active', 0),
  ('opp-v186-01', 1, '出库', '通用', NULL, TRUE, 'active', 0)
ON CONFLICT (id) DO NOTHING;

-- 8.3 具名路线模板（2 条：窗帘默认 + 布料；主线已是 V255 去定型 / V257 面料只裁剪的终态）
INSERT INTO production_route_templates
    (id, tenant_id, name, is_default, positions, mainline, status)
VALUES
  ('rt-v70-01', 1, '窗帘工序路线（默认）', TRUE,
   '["布帘", "纱帘", "帘头"]'::jsonb,
   '["精裁", "三边", "熨烫", "复烫", "车被", "外帘打卷", "打包", "外帘装袋", "外帘发货"]'::jsonb,
   'active'),
  -- 第 2 条基础路线（V79，issue #4529 包 F）：面料单专用，`is_default=FALSE`
  -- （每租户**恰好一条**默认 —— 部分唯一索引 uk_production_route_templates_tenant_default 保证）。
  -- 🔴 主线自 issue #10390（用户 2026-12-22 裁定）起 = `["裁剪"]`（整卷 / 散剪一致；
  -- 面料单独立路线、不消费条件规则）—— 本文件是终态，必须与迁移链终态（V257）**逐项一致**。
  -- ⚠️ 模板本身**必须保留**（`positions = ["布料"]`）：删它会让 `routeTemplateFor` 返回 null
  -- ⇒ T2 回落默认路线（窗帘 10 道）⇒ 面料单**多出**一堆窗帘工序（更糟）。
  ('rt-v79-01', 1, '布料工序路线', FALSE,
   '["布料"]'::jsonb,
   '["裁剪"]'::jsonb,
   'active')
ON CONFLICT (id) DO NOTHING;

-- 8.4 条件规则（legacy 镜像；运行面读 8.9 的 conditions）
INSERT INTO production_route_rules
    (id, tenant_id, trigger_kind, trigger_value, position, action,
     operation, after_operation, priority, status)
VALUES
  ('rr-v70-01', 1, 'craft', '韩褶', NULL, 'insert', '韩褶', '三边', 10, 'active'),
  ('rr-v70-02', 1, 'craft', '韩褶', '布帘', 'insert', '上车布', '韩褶', 20, 'active'),
  ('rr-v70-03', 1, 'craft', '打孔', NULL, 'insert', '打孔', '三边', 30, 'active'),
  -- 🔴 `rr-v70-04/05/06`（craft='四爪钩' 三条：insert 上车布 / remove 定型 / remove 复烫）
  -- **已退场**（issue #4365，用户裁定 2026-09-27「移除四爪钩这个场景」）：四爪钩是**加工项/配件**、
  -- 不是工艺（真值源 §8）⇒ 建库终态不再种它们；存量库由
  -- `backend/admin-api/src/main/resources/db/migration/V135__retire_craft_sig_hook.sql` 软删。
  ('rr-v70-07', 1, 'craft', '穿杆', NULL, 'remove', '定型', NULL, 70, 'active'),
  ('rr-v70-08', 1, 'craft', '穿杆', NULL, 'remove', '复烫', NULL, 80, 'active'),
  ('rr-v70-09', 1, 'craft', '平幔', NULL, 'insert', '帘头制作', '三边', 90, 'active'),
  ('rr-v70-10', 1, 'craft', '平幔', NULL, 'remove', '复烫', NULL, 100, 'active'),
  ('rr-v70-11', 1, 'option', '拼1次', NULL, 'insert', '拼1次', '三边', 110, 'active'),
  ('rr-v70-12', 1, 'option', '拼2次', NULL, 'insert', '拼2次', '三边', 120, 'active'),
  ('rr-v70-13', 1, 'option', '拼3次', NULL, 'insert', '拼3次', '三边', 130, 'active'),
  ('rr-v70-14', 1, 'option', '加花边', NULL, 'insert', '花边', '三边', 140, 'active'),
  ('rr-v70-15', 1, 'option', '加铅块', NULL, 'insert', '铅坠', '三边', 150, 'active'),
  ('rr-v70-16', 1, 'option', '接高', NULL, 'insert', '接高', '精裁', 160, 'active'),
  ('rr-v70-17', 1, 'option', '双眼皮接高', NULL, 'insert', '接高', '精裁', 170, 'active'),
  ('rr-v70-18', 1, 'option', '余料做绑带', NULL, 'insert', '绑带', '车被', 180, 'active'),
  ('rr-v70-19', 1, 'option', '布绑带', NULL, 'insert', '绑带', '车被', 190, 'active'),
  ('rr-v70-20', 1, 'option', '余料做帘头', NULL, 'insert', '帘头制作', '三边', 200, 'active'),
  ('rr-v70-21', 1, 'option', '抱枕', NULL, 'insert', '抱枕', '外帘打卷', 210, 'active'),
  ('rr-v70-22', 1, 'option', '纱绑带', NULL, 'insert', '绑带', '车被', 220, 'active'),
  ('rr-v70-23', 1, 'option', '加logo条', NULL, 'insert', 'logo条', '三边', 230, 'active'),
  ('rr-v70-24', 1, 'option', '加立边', NULL, 'insert', '立边', '三边', 240, 'active'),
  ('rr-v70-25', 1, 'option', '扣环', NULL, 'insert', '扣环', '三边', 250, 'active'),
  ('rr-v70-26', 1, 'option', '防翘扣', NULL, 'insert', '防翘扣', '三边', 260, 'active')
ON CONFLICT (id) DO NOTHING;

INSERT INTO production_route_rules
    (id, tenant_id, trigger_kind, trigger_value, position, action,
     operation, after_operation, priority, status)
VALUES
  ('rr-v84-1-01', 1, 'processing_item', '花边', NULL, 'insert', '花边', '三边', 270, 'active'),
  ('rr-v84-1-02', 1, 'processing_item', '扣环', NULL, 'insert', '扣环', '三边', 280, 'active'),
  ('rr-v84-1-03', 1, 'processing_item', '接高', NULL, 'insert', '接高', '精裁', 290, 'active')
ON CONFLICT (id) DO NOTHING;

-- V255（issue #10372）派生规则：定型不再进默认主线，改由「加工项=定型」触发。
INSERT INTO production_route_rules
    (id, tenant_id, trigger_kind, trigger_value, position, action,
     operation, after_operation, priority, status)
VALUES
  ('rr-v255-1', 1, 'processing_item', '定型', NULL, 'insert', '定型', NULL, 300, 'active')
ON CONFLICT (id) DO NOTHING;

-- 特殊选项对客按套单价（V82 的 16 个占位初始值；只填 NULL，不覆盖商家改过的价）
UPDATE production_route_rules r
   SET customer_unit_price = v.unit_price,
       updated_at = NOW()
  FROM (VALUES
           ('拼1次', 3.00),
           ('拼2次', 5.00),
           ('拼3次', 7.00),
           ('加花边', 4.00),
           ('加铅块', 6.00),
           ('接高', 2.50),
           ('双眼皮接高', 5.00),
           ('余料做绑带', 2.00),
           ('布绑带', 3.00),
           ('余料做帘头', 8.00),
           ('抱枕', 12.00),
           ('纱绑带', 3.00),
           ('加logo条', 2.00),
           ('加立边', 4.00),
           ('扣环', 1.50),
           ('防翘扣', 1.50)
       ) AS v(trigger_value, unit_price)
 WHERE r.tenant_id = 1
   AND r.deleted = 0
   AND r.trigger_kind = 'option'
   AND r.action <> 'factor'
   AND r.trigger_value = v.trigger_value
   AND r.customer_unit_price IS NULL;

-- 8.4b 售卖方式规则退场（V257 / issue #10390）：测试环境可能还留着 V186 的
-- `sales_form=full_roll → insert 出库 / remove 裁剪` 两条活跃规则（旧口径）；面料单现在是
-- 「独立路线、只有裁剪一道、不消费条件规则」⇒ 两条旧规则与其条件一律软删停用（幂等）。
UPDATE production_route_rules
   SET deleted = 1, status = 'disabled', updated_at = NOW()
 WHERE tenant_id = 1 AND deleted = 0 AND id LIKE 'rr-v186-%';

UPDATE production_operation_conditions
   SET deleted = 1, status = 'disabled', updated_at = NOW()
 WHERE tenant_id = 1 AND deleted = 0 AND id LIKE 'rr-v186-%';

-- 8.5 工序定义（V249 / V251 同式：一逻辑工序一行）
INSERT INTO production_operation_definitions
    (id, tenant_id, name, group_name, unit, scope, unit_price,
     is_start_marker, sort_order, status, source, created_at, updated_at)
SELECT 'od-' || d.tenant_id || '-' || substr(md5(d.name), 1, 24),
       d.tenant_id, d.name, d.group_name, d.unit, d.scope,
       p.unit_price, d.is_start_marker, d.sort_order, d.status, d.source,
       d.created_at, d.updated_at
FROM (
    SELECT tenant_id, logical_name AS name, group_name, unit, scope,
           is_start_marker, sort_order,
           CASE WHEN status = 'active' THEN 'active' ELSE 'disabled' END AS status,
           source, created_at, updated_at,
           ROW_NUMBER() OVER (
               PARTITION BY tenant_id, logical_name
               ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END,
                        CASE WHEN position = '布帘' THEN 0 ELSE 1 END,
                        CASE WHEN name = logical_name THEN 0 ELSE 1 END,
                        CASE WHEN position IS NOT NULL THEN 0 ELSE 1 END,
                        id COLLATE "C"
           ) AS rn
    FROM (
        SELECT o.*,
               CASE o.name
                   WHEN '精裁-布' THEN '精裁'
                   WHEN '精裁-纱' THEN '精裁'
                   WHEN '裁剪-布' THEN '裁剪'
                   WHEN '裁剪-纱' THEN '裁剪'
                   WHEN '布三边' THEN '三边'
                   WHEN '纱三边' THEN '三边'
                   WHEN '韩褶-布' THEN '韩褶'
                   WHEN '韩褶-纱' THEN '韩褶'
                   WHEN '上车布-布' THEN '上车布'
                   WHEN '上车布-纱' THEN '上车布'
                   WHEN '打孔-布' THEN '打孔'
                   WHEN '打孔-纱' THEN '打孔'
                   WHEN '拼1次-布' THEN '拼1次'
                   WHEN '拼2次-布' THEN '拼2次'
                   WHEN '拼3次-布' THEN '拼3次'
                   WHEN '花边-布' THEN '花边'
                   WHEN '铅坠-布' THEN '铅坠'
                   WHEN '接高-布' THEN '接高'
                   WHEN '帘头制作' THEN '帘头制作'
                   WHEN '熨烫-布' THEN '熨烫'
                   WHEN '定型-布' THEN '定型'
                   WHEN '复烫-布' THEN '复烫'
                   WHEN '布帘车被' THEN '车被'
                   WHEN '外帘打卷' THEN '外帘打卷'
                   WHEN '外帘装袋' THEN '外帘装袋'
                   WHEN '质检' THEN '质检'
                   WHEN '外帘发货' THEN '外帘发货'
                   WHEN '绑带-布' THEN '绑带'
                   WHEN '抱枕' THEN '抱枕'
                   WHEN '腰靠垫' THEN '腰靠垫'
                   WHEN '绑带-纱' THEN '绑带'
                   WHEN 'logo条-布' THEN 'logo条'
                   WHEN '立边-布' THEN '立边'
                   WHEN '扣环-布' THEN '扣环'
                   WHEN '防翘扣-布' THEN '防翘扣'
                   WHEN '熨烫-纱' THEN '熨烫'
                   WHEN '定型-纱' THEN '定型'
                   WHEN '复烫-纱' THEN '复烫'
                   WHEN '车被-纱' THEN '车被'
                   ELSE o.name
               END AS logical_name
          FROM production_operations o
         WHERE o.tenant_id = 1 AND o.deleted = 0
    ) ops
) d
LEFT JOIN (
    SELECT tenant_id, logical_name, unit_price
    FROM (
        SELECT p.*,
               ROW_NUMBER() OVER (
                   PARTITION BY tenant_id, logical_name
                   ORDER BY CASE WHEN applicable IS TRUE THEN 0 ELSE 1 END,
                            CASE WHEN position = '布帘' THEN 0 ELSE 1 END,
                            COALESCE(position, '') COLLATE "C",
                            COALESCE(id, '') COLLATE "C"
               ) AS rn
        FROM production_operation_positions p
        WHERE p.tenant_id = 1 AND p.deleted = 0 AND p.status = 'active'
    ) price_rows
    WHERE rn = 1
) p
  ON p.tenant_id = d.tenant_id
 AND p.logical_name = d.name
WHERE d.rn = 1
ON CONFLICT DO NOTHING;

-- 8.6 工序定义版本账（每个定义一行初始版本）
INSERT INTO production_operation_definition_versions
    (id, tenant_id, operation_id, name, group_name, unit, scope, unit_price,
     is_start_marker, sort_order, status, source, created_at)
SELECT 'odv-' || d.tenant_id || '-' || substr(md5(d.name), 1, 24),
       d.tenant_id, d.id, d.name, d.group_name, d.unit, d.scope, d.unit_price,
       d.is_start_marker, d.sort_order, d.status, d.source, NOW()
FROM production_operation_definitions d
WHERE d.tenant_id = 1 AND d.deleted = 0
  AND NOT EXISTS (
      SELECT 1 FROM production_operation_definition_versions v
       WHERE v.operation_id = d.id AND v.deleted = 0
  )
ON CONFLICT DO NOTHING;

-- 8.7 工艺词表（默认韩褶 + 规则里出现的触发工艺）
INSERT INTO production_crafts
    (id, tenant_id, name, is_default, status, created_at, updated_at, deleted)
SELECT 'pc-v72-1', 1, '韩褶', TRUE, 'active', NOW(), NOW(), 0
WHERE NOT EXISTS (
    SELECT 1 FROM production_crafts
     WHERE tenant_id = 1 AND name = '韩褶' AND deleted = 0
)
ON CONFLICT DO NOTHING;

INSERT INTO production_crafts
    (id, tenant_id, name, is_default, status, created_at, updated_at, deleted)
SELECT 'pc-v252-' || md5(r.tenant_id::text || '|' || r.trigger_value),
       r.tenant_id, r.trigger_value, FALSE, 'active', NOW(), NOW(), 0
FROM (
    SELECT DISTINCT tenant_id, trigger_value
      FROM production_route_rules
     WHERE tenant_id = 1 AND deleted = 0 AND trigger_kind = 'craft'
       AND NULLIF(trigger_value, '') IS NOT NULL
) r
WHERE NOT EXISTS (
    SELECT 1 FROM production_crafts c
     WHERE c.tenant_id = r.tenant_id AND c.name = r.trigger_value AND c.deleted = 0
)
ON CONFLICT DO NOTHING;

UPDATE production_crafts SET is_default = TRUE, updated_at = NOW()
 WHERE tenant_id = 1 AND name = '韩褶' AND deleted = 0
   AND NOT EXISTS (
       SELECT 1 FROM production_crafts
        WHERE tenant_id = 1 AND deleted = 0 AND is_default
   );

-- 8.8 特殊选项（16 个条件选项 + V258 的 3 个内置目录项）
INSERT INTO production_special_options
    (id, tenant_id, name, unit, customer_unit_price, status, sort_order, source,
     created_at, updated_at, deleted, order_enabled, wash_label_print)
SELECT 'sp-' || md5(x.tenant_id::text || '|' || x.name),
       x.tenant_id, x.name, '套', x.price,
       CASE WHEN x.any_active = 1 THEN 'active' ELSE 'disabled' END,
       0, 'route_rules', NOW(), NOW(), 0, TRUE,
       CASE WHEN x.name IN ('余料带回-布', '余料带回-纱', '布绑带', '纱绑带') THEN TRUE ELSE FALSE END
FROM (
    SELECT r.tenant_id,
           r.trigger_value AS name,
           COALESCE(
               (ARRAY_AGG(r.customer_unit_price ORDER BY r.updated_at DESC NULLS LAST, r.id DESC)
                    FILTER (WHERE r.status = 'active' AND r.customer_unit_price IS NOT NULL))[1],
               CASE WHEN MAX(CASE WHEN r.status = 'active' THEN 1 ELSE 0 END) = 0 THEN
                   (ARRAY_AGG(r.customer_unit_price ORDER BY r.updated_at DESC NULLS LAST, r.id DESC)
                        FILTER (WHERE r.customer_unit_price IS NOT NULL))[1]
               END
           ) AS price,
           MAX(CASE WHEN r.status = 'active' THEN 1 ELSE 0 END) AS any_active
      FROM production_route_rules r
     WHERE r.tenant_id = 1 AND r.deleted = 0 AND r.trigger_kind = 'option'
       AND r.action IN ('insert', 'remove')
     GROUP BY r.tenant_id, r.trigger_value
) x
WHERE NOT EXISTS (
    SELECT 1 FROM production_special_options so
     WHERE so.tenant_id = x.tenant_id AND so.name = x.name AND so.deleted = 0
)
ON CONFLICT DO NOTHING;

INSERT INTO production_special_options
    (id, tenant_id, name, unit, customer_unit_price, status, sort_order, source,
     created_at, updated_at, deleted, order_enabled, wash_label_print)
VALUES
  ('sp-' || md5('1|余料带回-布'), 1, '余料带回-布', '套', NULL, 'active', 0, 'builtin', NOW(), NOW(), 0, TRUE, TRUE),
  ('sp-' || md5('1|余料带回-纱'), 1, '余料带回-纱', '套', NULL, 'active', 0, 'builtin', NOW(), NOW(), 0, TRUE, TRUE),
  ('sp-' || md5('1|一分为二'), 1, '一分为二', '套', NULL, 'active', 0, 'builtin', NOW(), NOW(), 0, TRUE, FALSE)
ON CONFLICT DO NOTHING;

-- 8.8b 「接高」撤出目录（V123 / issue #5230）后的两种形态：
--   · 旧租户：库里有「接高」软删留痕行 ⇒ V84 的「加工项=接高」规则仍能解析（历史单可重放）；
--   · 新租户（onboarding 播种）：目录只有 15 项、**连留痕行都没有** ⇒ 条件行无 processing_item 可引，
--     把那条规则/条件一并软停用（不留「活跃但永不命中」的规则）。
-- 该目录行是评测种子禁增项（tests/unit_ci_workflows/test_eval_seed_catalog.py 锁定只插 3 条带价夹具）⇒ 只收敛，不补行。
UPDATE processing_items
   SET deleted = 1, status = 'disabled', updated_at = NOW()
 WHERE tenant_id = 1 AND name = '接高' AND deleted = 0;

UPDATE production_route_rules
   SET deleted = 1, status = 'disabled', updated_at = NOW()
 WHERE tenant_id = 1 AND id = 'rr-v84-1-03' AND deleted = 0
   AND NOT EXISTS (SELECT 1 FROM processing_items WHERE tenant_id = 1 AND name = '接高');

UPDATE production_operation_conditions
   SET deleted = 1, status = 'disabled', updated_at = NOW()
 WHERE tenant_id = 1 AND id = 'rr-v84-1-03' AND deleted = 0
   AND NOT EXISTS (SELECT 1 FROM processing_items WHERE tenant_id = 1 AND name = '接高');

-- 8.9 运行面条件（V252 同式：规则 → 触发维 ID + 目标工序定义）
INSERT INTO production_operation_conditions
    (id, tenant_id, operation_id, trigger_kind, craft_id, processing_item_id,
     special_option_id, sales_form, position, action, status,
     created_at, updated_at, deleted)
SELECT r.id,
       r.tenant_id,
       d.id,
       CASE r.trigger_kind
           WHEN 'craft' THEN 'craft'
           WHEN 'option' THEN 'special_option'
           WHEN 'processing_item' THEN 'processing_item'
           WHEN 'sales_form' THEN 'sales_form'
           WHEN 'position' THEN NULL
       END,
       c.id,
       CASE WHEN r.trigger_kind = 'processing_item' THEN pi.id END,
       sp.id,
       CASE WHEN r.trigger_kind IN ('sales_form') THEN r.trigger_value ELSE NULL END,
       CASE WHEN r.trigger_kind = 'position'
                 THEN COALESCE(NULLIF(r.position, ''), r.trigger_value)
            ELSE r.position END,
       r.action,
       r.status,
       COALESCE(r.created_at, NOW()),
       COALESCE(r.updated_at, NOW()),
       0
FROM production_route_rules r
JOIN production_operation_definitions d
  ON d.tenant_id = r.tenant_id AND d.name = r.operation AND d.deleted = 0
LEFT JOIN production_crafts c
  ON r.trigger_kind = 'craft' AND c.tenant_id = r.tenant_id
 AND c.name = r.trigger_value AND c.deleted = 0
LEFT JOIN LATERAL (
    SELECT p.id
      FROM processing_items p
     WHERE p.tenant_id = r.tenant_id AND p.name = r.trigger_value
     ORDER BY (p.deleted = 0) DESC, p.id
     LIMIT 1
) pi ON TRUE
LEFT JOIN production_special_options sp
  ON r.trigger_kind = 'option' AND sp.tenant_id = r.tenant_id
 AND sp.name = r.trigger_value AND sp.deleted = 0
WHERE r.tenant_id = 1
  AND r.deleted = 0
  AND r.action IN ('insert', 'remove')
  AND (
       (r.trigger_kind = 'craft' AND c.id IS NOT NULL)
    OR (r.trigger_kind = 'processing_item' AND pi.id IS NOT NULL)
    OR (r.trigger_kind = 'option' AND sp.id IS NOT NULL)
    OR (r.trigger_kind = 'sales_form' AND NULLIF(r.trigger_value, '') IS NOT NULL)
    OR (r.trigger_kind = 'position'
        AND COALESCE(NULLIF(r.position, ''), r.trigger_value) IS NOT NULL)
  )
ON CONFLICT (id) DO NOTHING;

-- 8.10 路线模板关系表（V253 同式：JSONB 兼容镜像 → 子表真值源）
INSERT INTO production_route_template_operations (tenant_id, route_id, operation_id)
SELECT t.tenant_id, t.id, d.id
  FROM production_route_templates t
  CROSS JOIN LATERAL jsonb_array_elements_text(t.mainline) AS m(op)
  JOIN production_operation_definitions d
    ON d.tenant_id = t.tenant_id AND d.name = m.op AND d.deleted = 0
 WHERE t.tenant_id = 1 AND t.deleted = 0
ON CONFLICT (route_id, operation_id) DO NOTHING;

INSERT INTO production_route_template_positions (tenant_id, route_id, position)
SELECT t.tenant_id, t.id, p.position
  FROM production_route_templates t
  CROSS JOIN LATERAL jsonb_array_elements_text(t.positions) AS p(position)
 WHERE t.tenant_id = 1 AND t.deleted = 0 AND NULLIF(BTRIM(p.position), '') IS NOT NULL
ON CONFLICT (route_id, position) DO NOTHING;

-- 8.11 加工项的工艺声明（V253 同式）
UPDATE processing_items pi
   SET craft_id = c.id
  FROM production_crafts c
 WHERE pi.tenant_id = 1
   AND pi.craft_hint IS NOT NULL AND BTRIM(pi.craft_hint) <> ''
   AND pi.craft_id IS NULL
   AND c.tenant_id = 1 AND c.name = pi.craft_hint AND c.deleted = 0;

-- 8.12 注入核对（fail-closed：任何一项不成立 ⇒ 整个 seed 失败并指明读数）
DO $$
DECLARE
  v_defs    INTEGER;
  v_tpl     INTEGER;
  v_default INTEGER;
  v_conds   INTEGER;
  v_rules   INTEGER;
  v_crafts  INTEGER;
  v_cdefault INTEGER;
  v_opts    INTEGER;
  v_missing INTEGER;
BEGIN
  SELECT count(*) INTO v_defs FROM production_operation_definitions
   WHERE tenant_id = 1 AND deleted = 0 AND status = 'active';
  SELECT count(*) INTO v_tpl FROM production_route_templates
   WHERE tenant_id = 1 AND deleted = 0 AND status = 'active';
  SELECT count(*) INTO v_default FROM production_route_templates
   WHERE tenant_id = 1 AND deleted = 0 AND is_default;
  SELECT count(*) INTO v_conds FROM production_operation_conditions
   WHERE tenant_id = 1 AND deleted = 0 AND status = 'active';
  SELECT count(*) INTO v_rules FROM production_route_rules
   WHERE tenant_id = 1 AND deleted = 0 AND action IN ('insert', 'remove');
  SELECT count(*) INTO v_crafts FROM production_crafts
   WHERE tenant_id = 1 AND deleted = 0 AND status = 'active';
  SELECT count(*) INTO v_cdefault FROM production_crafts
   WHERE tenant_id = 1 AND deleted = 0 AND is_default;
  SELECT count(*) INTO v_opts FROM production_special_options
   WHERE tenant_id = 1 AND deleted = 0 AND status = 'active';

  SELECT count(*) INTO v_missing
    FROM production_route_rules r
   WHERE r.tenant_id = 1 AND r.deleted = 0 AND r.action IN ('insert', 'remove')
     AND NOT EXISTS (
         SELECT 1 FROM production_operation_conditions c
          WHERE c.id = r.id AND c.deleted = 0 AND c.status = 'active'
     );
  IF v_missing > 0 THEN
    RAISE EXCEPTION 'B 端 Phase 8 注入失败：% 条活跃条件规则没有对应的运行面条件行', v_missing;
  END IF;

  SELECT count(*) INTO v_missing
    FROM production_route_templates t
    CROSS JOIN LATERAL jsonb_array_elements_text(t.mainline) AS m(op)
    LEFT JOIN production_operation_definitions d
      ON d.tenant_id = t.tenant_id AND d.name = m.op AND d.deleted = 0
   WHERE t.tenant_id = 1 AND t.deleted = 0 AND d.id IS NULL;
  IF v_missing > 0 THEN
    RAISE EXCEPTION 'B 端 Phase 8 注入失败：路线主线有 % 项找不到工序定义', v_missing;
  END IF;

  IF v_defs < 30 OR v_tpl < 2 OR v_default <> 1
     OR v_conds < 26 OR v_rules < 26 OR v_crafts < 4 OR v_cdefault <> 1
     OR v_opts < 16 THEN
    RAISE EXCEPTION
      'B 端 Phase 8 注入失败：定义=% 模板=% 默认模板=% 条件=% 规则=% 工艺=% 默认工艺=% 选项=%（期望 ≥30 / ≥2 / 1 / ≥26 / ≥26 / ≥4 / 1 / ≥16）',
      v_defs, v_tpl, v_default, v_conds, v_rules, v_crafts, v_cdefault, v_opts;
  END IF;

  RAISE NOTICE 'B 端 Phase 8 核对: 定义=% 模板=% 条件=% 规则=% 工艺=% 选项=%',
    v_defs, v_tpl, v_conds, v_rules, v_crafts, v_opts;
END $$;

-- ============================================================================
-- 遗留 TODO（#3496 / #3519 剩余失败）：
--   · AS-004 工单 seed —— ✅ 已完成（本文件 Phase 3 段，issue #3519）。
--     ⚠️ 数据到位 ≠ 用例必过，另有 2 个**非种子**缺口需单独处理（本次已核实，勿误判为
--        数据缺失）：① 状态机护栏 `AfterSalesTicketService.STATUS_TRANSITIONS`
--        （schema.sql 同源）pending → 仅 processing/rejected，**不许直跳 closed** ——
--        而 AS-004 第 2 轮输入正是「把第一张未处理的工单关闭」；若 agent 走
--        update_status(pending→closed)，admin-api 会回「不允许从 [待处理] 变更为 [已关闭]」。
--        需产品确认：是放宽流转（pending→closed）还是在用例/引导层改（先转处理中再关闭）。
--        ② 字段名跨层不一致：`after_sales_manage._update_status` 下发 `reason`，
--        而 admin-api `AfterSalesStatusUpdateRequest` 只接 `remark` → 即使流转成功，
--        AS-004 断言的 `closeReason` 也不会落库（closedAt 会）。
--   · HR-003 真实失败形态是 `employee_manage!权限不足` —— 属**独立栈评测身份的角色权限
--     配置缺口**（非种子，见 #3511 评论的机制定位：tool 需 allowed_roles/employee:list，
--     默认岗位由 Flyway V29/V32 种入 → 需在栈侧授予评测身份含该权限的岗位；
--     **不得放宽工具护栏**）
--   · PR-016（applicable_category_id 未传）待重放判别：真行为缺口 → 修引导；等价变体 → 校准断言
-- ============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- 0. 收敛段（issue #9467 配套）：**种子拥有的行必须回到种子值**
--    （与 `xiaobu_eval_seed.sql` 同一口径，理由见那里的长注释：
--      `ON CONFLICT DO NOTHING` 让写用例改过的行永远修不回来 ⇒ 用例恒红且归因错。
--      本文件拥有的商品 = `prod_eval_2699`；岗位 = tenant 1 的四个内置角色。）
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE products p
SET stock = 1000, status = 'on_sale', deleted = 0
WHERE p.id = 'prod_eval_2699' AND p.tenant_id = 1;

-- 资金流水：**occurred_at 必须复位到「现在」**（issue #9484）。
-- 病：夹具行用 `occurred_at = NOW()` 插一次（`ON CONFLICT DO NOTHING` ⇒ 之后永不更新），
--   于是「插入当天算本月、过了月就漂出窗口」——FN-001 断的是 `items: __nonempty__`
--   （工具默认查本月），一跨月就红，而库里明明有流水（2026-12-01 实测：模型已换成
--   `start_date=2026-11-01 end_date=2026-12-01` 的正确窗口，仍 `items=0`）。
--   这是典型的**时间炸弹夹具**（同 #9451：断言里写死 2026-09-01 ⇒ 90 天后必红）。
-- 出口：收敛段每次把窗口挪回「现在」，用例断的才是「有空窗口能查到」这件事本身。
UPDATE finance_transactions
-- ⚠️ 偏移必须**小于一天**：用「天」会把行放到上月末（月初跑 ⇒ 本月窗口内 0 行，
--    实测：`Phase 5 核对: 本月窗口内流水=0`，真库判据 test_worklog_seed_realpg 当场红）。
SET occurred_at = NOW() - (ord * INTERVAL '1 minute'), deleted = 0
FROM (VALUES ('ftx_eval_7043_0001', 1), ('ftx_eval_7043_0002', 2), ('ftx_eval_7043_0003', 3))
     AS v(id, ord)
WHERE finance_transactions.id = v.id AND finance_transactions.tenant_id = 1;

INSERT INTO roles (id, tenant_id, name, code, description, status, data_scope) VALUES
  ('role_admin', 1, '管理员', 'admin', '租户管理权限', 'active', 'tenant'),
  ('role_operator', 1, '运营', 'operator', '商品与订单运营', 'active', 'tenant'),
  ('role_customer_service', 1, '客服', 'customer_service', '客服工作台权限', 'active', 'tenant'),
  ('role_super_admin', 1, '超级管理员', 'super_admin', '平台级超管权限', 'active', 'tenant')
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name, code = EXCLUDED.code, status = 'active', deleted = 0,
    data_scope = EXCLUDED.data_scope;
