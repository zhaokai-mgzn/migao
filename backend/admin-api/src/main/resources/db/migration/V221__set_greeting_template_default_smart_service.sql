-- V221__set_greeting_template_default_smart_service.sql
--
-- 背景（issue #9400）：C 端对客称谓已裁定统一为「智能客服」（不称米宝 / 词元 / AI 客服助手）。
-- 本迁移补的是**欢迎语**这条链上最后一块漏网：列默认值 + 存量行值。
--
-- ## 为什么它在 #9374（让欢迎语真的发出去）之后第一次有**用户可见后果**
--   ① 建库脚本 `backend/admin-api/src/main/resources/db/init/schema.sql` 里该列的默认值
--      仍是旧文案（形如 `greeting_template VARCHAR(1024) DEFAULT '您好，我是 AI 客服助手，有什么可以帮您？'`）；
--   ② 代码侧兜底已经改好（PR #9396）：`KfSyncWorker.DEFAULT_GREETING` = 新文案；
--   ③ 取值是**租户配置优先**（行里非空就照用）⇒ 用**列默认值**建过 `tenant_ai_configs` 行的租户，
--      顾客进会话收到的仍是旧文案 —— 与 C 端口径不一致。
--
-- ## 口径：只改**逐字等于**旧文案的行
--   · 用逐字相等而**不是** `LIKE '%AI 客服助手%'`：「旧文案」是**旧默认值**，而商户**自定义**过的
--     欢迎语里可能含这段字（如「<旧文案> 如有需要请回复 1」）—— 模糊匹配会把商户自己的欢迎语
--     一起改掉，那是**商户数据**、不是品牌位；
--   · 其它任何值（自定义欢迎语 / 空串 / NULL）一个字都不动；
--   · 判据（会红）：`tests/unit_ci_workflows/test_v221_greeting_template_default.py` 造了
--     旧文案 / 含旧文案的更长自定义串 / 另一条自定义欢迎语 / NULL 四行，只许第一行变。
--
-- ## 幂等（`MigrationRunner` 硬要求所有迁移可重复执行）
--   · `UPDATE` 带旧值谓词 ⇒ 第二遍匹配 0 行，结果与第一遍逐值相同；
--   · `ALTER COLUMN … SET DEFAULT` 可重复执行（第二遍把同一个默认值再设一遍）；
--   · 只 `UPDATE`，不 `INSERT` / 不 `DELETE` ⇒ 无新增行、无删除行。
--
-- ## 可观测性（怎么确认它真的做了事）
--   · psql 执行本文件时逐语句打印命令标签：**首次 `UPDATE k`**（k = 存量命中行数）、
--     **再次 `UPDATE 0`**（= 已回填过、幂等闸生效）；本仓判据直接读这两行真库读数；
--   · ⚠️ `MigrationRunner` 走 `jdbc.execute(整份文件)`，只记「✅ 迁移完成」、**不回显行数**
--     ⇒ 线上要看命中行数就用 psql 复跑一次（幂等，第二次必为 `UPDATE 0`）。
--
-- ## 停止条件（fail-closed）
--   `tenant_ai_configs` 里不再有逐字等于旧文案的 `greeting_template`，且
--   `information_schema.columns.column_default` 读到新文案。
--
-- ## 回滚 SQL（登记，不落码 —— 本仓迁移无 down 机制）
--   UPDATE tenant_ai_configs SET greeting_template = '您好，我是 AI 客服助手，有什么可以帮您？'
--    WHERE greeting_template = '您好，我是智能客服，有什么可以帮您？';
--   ALTER TABLE tenant_ai_configs ALTER COLUMN greeting_template SET DEFAULT '您好，我是 AI 客服助手，有什么可以帮您？';
--   ⚠️ 回滚**必然覆盖**「回填之后、又被商户自己改成同一句」的行（两者在库里不可区分）
--     ⇒ 只在确认无商户自定义改动时执行。
--
-- ## 边界（照实登记，本迁移不做）
--   · **不回改** `schema.sql` 的列默认值字面量（已发布内容 + sha256 指纹账本冻结）：
--     全新库靠本迁移推到新文案（`MigrationRunner` 先应用基线、再跑迁移链）；
--   · 商户自定义欢迎语（哪怕含旧品牌名 / 旧文案片段）属**商户数据**，不回填；
--   · 与 #9374 的关系：本迁移只把「默认值 / 存量行」这条漏网补上，**不改发送逻辑**。

BEGIN;

-- 存量欢迎语：旧默认文案 → 智能客服（逐字相等；商户自定义欢迎语一字不动）
UPDATE tenant_ai_configs
   SET greeting_template = '您好，我是智能客服，有什么可以帮您？',
       updated_at        = NOW()
 WHERE greeting_template = '您好，我是 AI 客服助手，有什么可以帮您？';

-- 将来插入的行（未显式给 greetingTemplate）的**列默认值**
ALTER TABLE tenant_ai_configs ALTER COLUMN greeting_template SET DEFAULT '您好，我是智能客服，有什么可以帮您？';

COMMIT;