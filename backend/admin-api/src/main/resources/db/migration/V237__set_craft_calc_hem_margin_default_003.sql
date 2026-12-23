-- V236__set_craft_calc_hem_margin_default_003.sql
--
-- 背景（issue #9861；用户 2026-12-15 裁定逐字「上下卷边的默认值改成0.03」）：
--   「上下卷边」（高方向 脚位+止口，引擎常量 `HEM_MARGIN` / 配置键 `hem_margin`）的默认值
--   一直是 **0.3 米（30cm）**，而门店实际口径是 **0.03 米**（算料口径页上已按此改过并自动保存）。
--   默认值留在 0.3 的后果：**没有配置行的租户**走引擎默认（`source='default'`）、
--   **新建的配置行**走列默认 ⇒ 两条路径都给出「30cm 卷边」⇒ 每幅长多算 0.27 米（涉钱）。
--
-- ## 为什么必须有这一条（现取依据）
--   · 真值源（引擎）：`backend/ai-agent-service/app/tools/curtain_calc.py` 的 `HEM_MARGIN = 0.03`（本单同批改）；
--   · 建库脚本 `backend/admin-api/src/main/resources/db/init/schema.sql` 里该列是
--     `hem_margin NUMERIC(6,3) NOT NULL DEFAULT 0.3` —— 它属**已发布内容**（同一份 sha256 账本冻结）
--     ⇒ **不回改**；全新库靠本迁移把列默认值推到 0.03（`MigrationRunner` 先应用基线、再跑迁移链）；
--   · 存量行：`#4976` 之前它是硬编码常量、之后列默认 = 0.3 ⇒ 库里 `hem_margin = 0.3` 的行
--     基本都是「**没改过默认值**」的行 —— 它们不跟过来的话，商家看到的仍是 30cm。
--
-- ## 口径：只改**逐字等于**旧默认值 0.3 的行
--   · 用逐字相等而**不是**范围/模糊匹配：`hem_margin` 自 `#4976` 起商家**可配**
--     （算料口径页「用布与余量」自动保存），`0.25` / `0.15` / `0` 等值都是**商家数据**、不是默认值；
--   · 其它任何值（自定义卷边 / 0 = 上下不留边，issue #7548 / NULL）一个字都不动；
--   · 判据（会红）：`tests/unit_ci_workflows/test_craft_calc_default_value_chain.py` 的真库用例
--     造了 `0.3` / `0.25` / `0` 三行，只许第一行变；同类级守卫还钉「引擎标量默认值 ⇄ 列默认值链尾」逐值相等
--     （只改引擎不改迁移 ⇒ 红）。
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
--   `craft_calc_configs` 里不再有 `hem_margin = 0.3` 的活行，且
--   `information_schema.columns.column_default` 读到 `0.03`。
--
-- ## 回滚 SQL（登记，不落码 —— 本仓迁移无 down 机制）
--   UPDATE craft_calc_configs SET hem_margin = 0.3, updated_at = NOW() WHERE hem_margin = 0.03;
--   ALTER TABLE craft_calc_configs ALTER COLUMN hem_margin SET DEFAULT 0.3;
--   ⚠️ 回滚**必然覆盖**「回填之后、又被商家自己改成 0.03」的行（两者在库里不可区分）
--     ⇒ 只在确认无商家自定义改动时执行。
--
-- ## 边界（照实登记，本迁移不做）
--   · **不回改** `schema.sql` 的列默认值字面量（已发布内容 + sha256 指纹账本冻结）—— 见上；
--   · 商家自定义卷边（≠ 0.3）属**商家数据**，不回填；引擎侧默认值由同批的 `HEM_MARGIN` 改到 0.03；
--   · 引擎真值源的散文（`docs/curtain-fabric-quote-rules.md` §0 的数值表）同批改到 0.03，
--     漂移守卫 = `tests/unit_ci_workflows/test_prose_constant_drift_guard.py`（读代码里的常量逐值比对）。

BEGIN;

-- 存量卷边：旧默认值 0.3 → 新默认值 0.03（逐字相等；商家自定义值一字不动）
UPDATE craft_calc_configs
   SET hem_margin = 0.03,
       updated_at = NOW()
 WHERE hem_margin = 0.3
   AND deleted = 0;

-- 将来插入的行（未显式给 hem_margin）的**列默认值**
ALTER TABLE craft_calc_configs ALTER COLUMN hem_margin SET DEFAULT 0.03;

COMMIT;
