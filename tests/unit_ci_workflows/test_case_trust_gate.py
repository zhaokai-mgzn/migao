# case_ids: MC-012, PG-013, PR-021, CU-003, AS-003, AS-005, CH-009, CH-018, CR-001, CR-002, CR-003, HR-005, PR-019, PR-124, PR-125, ST-005
# drift-audit: refs-are-fixtures
#   本文件里大量 `path:NNN` 是喂给 `assertion_taxonomy.find_path_line_refs()` 的**合成夹具**
#   （按定义必须是失效引用：`a/b.py:5`、`local_runner.py:999999`、`eval-environments.md:86` 等）
#   ⇒ 按 `scripts/drift_audit.py` 的 ref-freshness 出口显式声明，**不是**为真实引用开豁免。
"""
断言可信度门禁的 L0 防复发守卫（假红/假绿结构性护栏 A 层，#3483 T1 扩展格）。

## 为什么需要这组测试

`.github/assertion_taxonomy.py` 是判据的**单一源**，`.github/case_trust_gate.py` 是它的
PR 门禁外壳。两者若只被「真实用例库」间接覆盖，就有典型风险：**规则悄悄失效而无人发现**
（`migao-acceptance`「空断言」：不会红的断言 = 空断言）。

本文件的形态选择（见 `migao-acceptance`「断言形态：四种写法」）：

* **注入式红证（首选）** —— 在测试内**构造**已知缺陷形态的夹具（携带**实测载荷**，
  逐字取自 `#3832`/`#3833`/`#3559`/`#3778`/`#3822` 的现存用例与种子文件），
  断言判据函数**必报出**对应违规码。与被测真值解耦，永远有效。
* **退化守卫** —— 写工具集合/效果层集合不得为空；判据不得恒真（对**正常**用例必须**不报**）；
  基线清单不得包含「已不再违规」的项（且**只对本次 diff 涉及的用例**做这项校验，
  避免别人修好用例后门禁自己判红）。

## 红证记录（补门禁前后）

见本文件末尾 `TestRedProofRecord.test_red_proof_before_gate_is_documented` 锁定的
`.github/case-trust-redproof.md`：**补前必红 / 补后绿**的原文逐字留档，防止红证被事后改写。
"""
# 夹具溯源（**非声明行**：真声明只有文件第 1 行那一处 —— `growth_gate.extract_case_ids`
# 取首个命中即停，第二处声明会被遮蔽，故这里只留可读的溯源信息）：
# CU-003 / PG-013 / PR-021 / CH-009 / CH-016 / OR-012 / CH-011 / PR-008 / CH-005。
import copy
import json
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / ".github"))
# 工具集真值（零第三方依赖，与覆盖体检共用；见 TestDegenerateGuardRails 的 A13 不变式）
sys.path.insert(0, str(REPO_ROOT / "tests" / "agent_eval"))

import assertion_taxonomy as tax  # noqa: E402

FIXTURES_DIR = REPO_ROOT / "tests" / "agent_eval" / "fixtures"
GATE = REPO_ROOT / ".github" / "case_trust_gate.py"
BASELINE = REPO_ROOT / ".github" / "case-trust-baseline.json"
REDPROOF = REPO_ROOT / ".github" / "case-trust-redproof.md"
UNIMPLEMENTED = REPO_ROOT / ".github" / "case-trust-unimplemented.json"


def _seed_catalog():
    """真实种子真值（从两份 fixtures SQL 现算）—— 红证必须打在**真种子**上。"""
    cat = {}
    for fn in ("mibao_eval_seed.sql", "xiaobu_eval_seed.sql"):
        p = FIXTURES_DIR / fn
        assert p.exists(), f"种子文件缺失: {p}"
        for table, names in tax.extract_seed_catalog(p.read_text(encoding="utf-8")).items():
            cat.setdefault(table, set()).update(names)
    return cat


# ── 缺陷夹具（载荷逐字取自现存用例 / 种子，见每条的 issue 引用）──────────────────

def fixture_cu_003() -> dict:
    """CU-003「给客户打标签」—— 物理不可满足（#3832）。

    载荷逐字取自 `.github/cases/customer.yml` 的 CU-003（**报缺陷/未修时的形态**）：
      · expectations: notification_manage(action=mark_read)  ← 写（**action 级**写分类）
      · pre_clean[].tag_name = "VIP2活跃"；种子里只有 `VIP2` / `活跃`
      · pre_clean[].customer_index = 0 —— **按列表位置定位客户**（规则 e 的红证载荷；
        列表按 `created_at DESC` 排序 ⇒ 重名时点中的是别人中途造的那个客户）
      · 无效果层断言（data_checks 是纯散文，无 `success=true`）

    ⚠️ 上游已在 #3832 修好（`tag_name` 改 `VIP2`、`customer_keyword` 改手机号并去掉
    `customer_index`）—— 本夹具**刻意保留修前形态**以维持判据的判别力（新形态的回归
    由 `test_concurrent_fix_shapes_pass` 锁定）。

    ⚠️ 工具槽已**重新锚定**（#5247，用户裁定 2026-09-23「B 端生意管家只读化」；#5302 收口时
    统一到 `order_create`）：原载荷的 `customer_manage(action=add_tag)` 已随本次只读化
    **从源码删除写 action**（现只剩 list/detail/list_tags）⇒ 它不再是写工具，本夹具承载的
    `CASE-TRUST-NO-EFFECT-ASSERTION` / `CASE-TRUST-PRECLEAN-TARGET-UNRESOLVABLE`
    两条规则同时落空（负例断言变成恒真）。现用**当前可达**的整工具写工具
    `order_create`（`WRITE_TOOLS` 成员）。
    **缺陷形态一字未动**：客户域的 `pre_clean` 自清理载荷（不可解析的 `VIP2活跃` +
    按位置的 `customer_index: 0`）与纯散文 `data_checks` 原样保留 —— 它们才是
    「目标不可解析」「按位置定位」「散文充当效果层」三个缺陷的载体
    （`CASE-TRUST-VOLATILE-LOCATOR` 不依赖写分类，判别力未受影响）。
    本夹具 `persona` 为空 ⇒ 会**额外**命中 `CASE-TRUST-SINGLE-LEG-NO-PERSONA`
    （`order_create` 是 C 端单端工具）；引用本夹具的判据都用 `in codes(v)`（非集合相等），
    故该额外命中不影响判别力（如实登记，不粉饰）。
    """
    return {
        "id": "CU-003",
        "title": "给客户打标签",
        "expectations": [{"tool": "order_create"}],
        "data_checks": ["add_tag 真实落库（customer_profiles.tags JSONB 写入），重复标签幂等跳过"],
        "pre_clean": [{
            "type": "customer_tag_remove",
            "customer_keyword": "张三",
            "customer_index": 0,
            "tag_name": "VIP2活跃",
        }],
        "forbidden_text": [],
        "persona": "",
    }


def fixture_pg_013() -> dict:
    """PG-013「生意管家加工单 LLM 行为」—— 散文禁令承载关键判据（#3833）。

    载荷取自 `.github/cases/processing-order.yml` 的 PG-013 **报缺陷当时的形态**
    （2026-09-12 新增版本）：
      · expectations 只有工具名 → **无效果层断言**
      · forbidden_text 8 条（**全程**语义，无轮次作用域）
      · 无 pre_clean（写了却不清）

    ⚠️ 与「当下 main 上的 PG-013」的差异（**刻意保留旧形态**，否则判据失去判别力）：
    main 后来给该用例补了 `order_before`（时序断言，属行为层证据 ⇒ 规则 c 已不再命中）。
    本夹具保留**缺陷当时**的字段集，用来证明「规则 c 对**该形态**会红」；
    当下 PG-013 仍违规的两条（NO-EFFECT / NO-SELF-CLEAN）由基线清单承载。

    ⚠️ 工具已**重新锚定**（#4010/A13）：原载荷用的是 `processing_order_generate`，
    该工具已于 #3917 从注册表与 skill 绑定下线 ⇒ 在 `WRITE_TOOLS` 移除它之后（这正是
    A13 的修复），夹具不再是「写用例」，本夹具承载的三条规则同时失去判别力。
    换用在册写工具 `order_manage`（同为订单域 WRITE|DESTRUCTIVE），**缺陷形态不变**
    （只证明「调用了」+ 全程禁令 + 无自清理 + 无前置自断言）。

    ⚠️ **再次重新锚定**（#5247，用户裁定 2026-09-23「B 端生意管家只读化」）：`order_manage`
    已从 B 端全部 skill 解绑 ⇒ 连 C 端也没绑定 ⇒ **两侧工具集都不可达**（= 幽灵写工具，
    判据从「真实可达」退化成「曾经可达」）⇒ 它从 `WRITE_TOOLS` 移出后，上面那段 #4010/A13
    的失效形态**原样复发**（本夹具承载的四条规则同时落空）。改用**当前可达**的整工具写
    工具 `order_create`（`WRITE_TOOLS` 成员，C 端米宝；`required_args` 同步换成
    `order_create` 的真实参数形态），**缺陷形态不变**（只证明「调用了」+ 全程禁令 +
    无自清理 + 无前置自断言）。
    """
    return {
        "id": "PG-013",
        "title": "生意管家加工单 LLM 行为：查询含加工项订单 → 生成加工单（真实对话）",
        "expectations": [{"tool": "order_query"}, {"tool": "order_create"}],
        "required_args": [{"tool": "order_create",
                           "fields": ["items[].processing_info.sellingMethod"]}],
        "forbidden_text": [
            "暂不支持", "功能不存在", "没有这个功能", "无加工项",
            "生成未成功", "生成失败", "无法生成加工单", "系统判定为",
        ],
        "data_checks": [
            "前置：目标环境至少存在一个「已确认且含加工项」订单（否则 order_query 为空、无法生成）——CI smoke 档不纳入，normal 档需保证前置数据",
            "生成后 processing_orders 落新行（status=generated），订单转 producing（验收以 GET /api/admin/processing-orders?keyword=<订单号> 复核）",
        ],
        "pre_clean": [],
        "persona": "",
    }


def fixture_pr_021() -> dict:
    """PR-021「单独 SKU 调价」—— 假绿：`data_checks` 无 `success=true` ⇒ 不计分（#3559）。

    载荷逐字取自 `.github/cases/product.yml` 的 PR-021：
      · expectations 只有 `order_create`（无 args）→ 只证明「调用了」
      · data_checks =「order_create 成功（订单落库）」—— **没有 `success=true` 关键词**
        ⇒ runner 的 `scoring_checks` 不收它 ⇒ 该条**不计分**（用例作者以为写了落库断言）

    ⚠️ 工具槽已**重新锚定**（#5247，B 端只读化）：原载荷的 `sku_update` 已从 B 端全部
    skill 解绑 ⇒ 不再是可达写工具（幽灵写工具）⇒ 「写用例无效果层断言」这条判据落空。
    改用**当前可达**的整工具写工具 `order_create`（`WRITE_TOOLS` 成员），
    **缺陷形态不变**（写期望只有工具名 + 散文 data_checks 充当落库断言）。
    """
    return {
        "id": "PR-021",
        "title": "单独 SKU 调价 - 修改某规格价格",
        "expectations": [{"tool": "order_create"}],
        "data_checks": ["order_create 成功（订单落库）"],
        "pre_clean": [],
        "forbidden_text": [],
        "persona": "",
    }


def fixture_ch_009() -> dict:
    """CH-009「interact form 表单提交注入上下文」—— 散文唯一判据（`expectations: []`）。

    载荷逐字取自 `.github/cases/chat.yml` 的 CH-009：`expectations: []` +
    3 条纯散文 data_checks（**机器计分型 = 0**）⇒ `total_exp == 0` ⇒ score 恒 1.0。
    """
    return {
        "id": "CH-009",
        "title": "interact form 表单提交注入上下文（__FORM__ 协议）",
        "expectations": [],
        "data_checks": [
            "表单字段注入本轮 LLM 上下文（不改写会话历史）",
            "日志中手机号脱敏（138****8000）",
            "payload 超限/非法 JSON 回退为普通文本处理",
        ],
        "forbidden_text": [],
        "persona": "",
    }


def fixture_ch_016() -> dict:
    """CH-016「明确业务意图不弹转人工建议卡」—— 散文唯一判据（`expectations: []`）。

    载荷逐字取自 `.github/cases/chat.yml` 的 CH-016（2 条纯散文 data_checks）。
    """
    return {
        "id": "CH-016",
        "title": "明确业务意图（下单/查单/报价）不弹转人工建议卡（防打断）",
        "expectations": [],
        "data_checks": [
            "order_query/quote 等明确业务意图即使含情绪词也不 offer（judge 白名单）",
            "正常咨询不出现 interact 建议卡片",
        ],
        "forbidden_text": [],
        "persona": "",
    }


def fixture_single_leg_unmarked() -> dict:
    """单端（纯米宝工具集）用例缺 persona 标注 —— 跨腿窄跑必红（#3822）。

    工具集 `{curtain_calc}` ⊆ `eval_case_filter.XIAOBU_TOOLS`（生意管家工具集无 curtain_calc）。
    """
    return {
        "id": "FAKE-PR-999",
        "title": "（注入夹具）米宝算料用例但未标注 persona",
        "expectations": [{"tool": "curtain_calc"}],
        "data_checks": ["用量结果含 face_width/meters"],
        "forbidden_text": [],
        "persona": "",
    }


def fixture_shared_tool_unmarked() -> dict:
    """**共享工具**用例缺 persona —— 旧判据的**假阳性**（#4356，反例方向的红证）。

    载荷取自 `OR-008`（`.github/cases/order.yml`，`persona: mibao`）：
    `product_detail` 与 `validate_input` **两端都有**（都在
    `eval_case_filter.mibao_real_toolset()` 里）⇒ 本用例两条腿都跑得动。

    ⚠️ 第二条共享工具已**重新锚定**（#5247，B 端只读化）：原载荷的 `order_create` 已从
    B 端全部 skill 解绑 ⇒ 只剩 C 端可达 ⇒ 本夹具会被判成「只能跑米宝」（上面那条
    #4356 假阳性重新回流，本测试随之失去判别力）。改用同属**两端共享工具集**的
    `validate_input`（`OR-008` 用例本身也已随 #5247 退役、`expectations` 改判为
    `product_detail`，见 `.github/cases/order.yml`）——「两条 expectations 都是两端共享
    工具」这一前提不变，判别力不变。

    ⇒ 判据**必须不报**：它若报，消红的省事写法就是 `persona: xiaobu`，而
    `render_cases.filter_by_persona` 跑生意管家腿时会跳过 `persona == "xiaobu"`
    ⇒ **真实生意管家用例被静默移出生意管家腿**（全量跑不会有任何红）。
    """
    return {
        "id": "FAKE-OR-008",
        "title": "（注入夹具）共享工具用例未标注 persona",
        "expectations": [
            {"tool": "product_detail", "args": {"product_id": "遮光窗帘"}},
            {"tool": "validate_input"},
        ],
        "required_args": [{"tool": "validate_input", "fields": ["items"]}],
        "data_checks": ["data.order_id.length > 0"],
        "persona": "",
    }


# ── `[backend-contract]` 计分通道分流夹具（#4244）──────────────────────────────
# 存在性口径**复用** `tests/unit_ci_workflows/test_eval_evidence_chain.py` 的 `trace_ghosts()`：
# 路径相对仓库根 `is_file()`（不另造第二套「这个引用算不算真」的判据）。
BC_TRACES_OK = "backend/ai-agent-service/tests/test_chat.py"
# 幽灵引用：逐字取自 #4120 实测的 CH-037 改前值（该路径不存在 ⇒ 证据链是假的）
BC_TRACES_GHOST = "backend/ai-agent-service/tests/test_curtain_checklist.py"
BC_SKIP_REASON = ("[backend-contract] 会话端点由 pytest 单测验证（tests/test_chat.py），"
                  "非 LLM 行为，不进入 agent-eval 冒烟")


def fixture_backend_contract_case(**over) -> dict:
    """`[backend-contract]` 形态（#4244）：`skip_reason` 前缀 + `traces.tests` 指向真实文件。

    载荷逐字取自 `.github/cases/api.yml` 的 API-012（`expectations: []` + 纯散文
    `data_checks` + `traces.tests: backend/ai-agent-service/tests/test_chat.py`）。
    `over` 用于注入「条件不成立」的变体（traces 为空 / 幽灵 / 去掉前缀 / 加写期望）。
    """
    case = {
        "id": "FAKE-API-999",
        "title": "（注入夹具）[backend-contract] 纯散文用例（计分通道 = traces.tests）",
        "expectations": [],
        "data_checks": [
            "close/reopen/delete/history 对不存在会话返回 404 SESSION_NOT_FOUND",
            "跨租户或非所有者访问返回 403 PERMISSION_DENIED",
        ],
        "skip_reason": BC_SKIP_REASON,
        "traces": {"tests": [BC_TRACES_OK], "ci": [], "verifies": []},
        "forbidden_text": [],
        "persona": "",
    }
    case.update(over)
    return case


def codes(violations) -> set:
    return {v["code"] for v in violations}


# 写用例的**计底面**（issue #7048 P1 · 项 B 的类级判据）：
#   期望面（`tax.write_expectations`）∪ **效果层面**（「某写工具必须成功」的声明）。
#
# 🔴 为什么必须扩到效果层面（按用户 2026-10-16「能力边界 终版」重新定义「什么算写用例」）：
#   旧口径 = 「`expectations` 里有写工具 ⇒ 写用例」。而 2026-10-16 边界把「创建订单 /
#   其他单据类创建」判成 **❌** ⇒ `AS-003` / `AS-005` / `CH-009` 的写分支从 `expectations`
#   移除（不得再把被禁止的创建动作写成合格分支），写声明**只**留在条件效果层
#   `must_succeed[<写工具>, only_if_called: true]`（C 端腿真去建单时「去建了就必须成了」）。
#   若计底面仍只读期望面 ⇒ 这三条会被**悄悄降级为读用例**，而规则 a2（写用例必须 ≥1 条
#   效果层断言）/ b（自清理）/ f（前置自断言）随之**静默失效**（且不会让任何东西变红）——
#   正是本文件 header 与 `TestDictFormOrWriteVisibility` 记的同一种失效形态。
#
# **为什么是收紧而不是放宽**（判据强度一字未改）：
#   · 新计底面**包含**旧计底面（`writes` 非空即原样返回）⇒ 没有任何既有对象被放过；
#   · 落在新增那一档的对象 = 「声明了『某写工具的成功必须被证明』」——让它触发 a2 是**收紧**
#     （改前它能**躲开** a2）；反向形态（只写期望、不写效果层）仍由
#     `CASE-TRUST-NO-EFFECT-ASSERTION` 判红，`TestWriteEffectAssertionMustBeToolScoped`
#     的注入式红证逐条保持有效；
#   · 判别力自证：摘掉 `is_write_expectation` 过滤 ⇒ 三条坐标认不出写工具 ⇒ 本文件红；
#     把效果层面并回 `writes`（改回只读期望面）⇒ 三条坐标同样红（注入式自证见
#     `TestEffectDeclaredWriteCasesAreRecognised`）。
def effect_declared_write_tools(case: dict) -> list[tuple[str, dict]]:
    """写声明 = 写期望 ∪ **效果层里指名的写工具**（`[(工具名, args)]`）。

    与 `assertion_taxonomy.write_expectations` **同一份判定**（`expectation_tools` /
    `is_write_expectation` / `EFFECT_FIELDS` 全部委托判据单一源，本函数不复制任何口径）；
    差别只在**计底面**：把 `EFFECT_FIELDS` 里指名工具的那一类条目也喂进同一套拆分+判定
    （先例：`tax.expectation_tools` 的 ` or ` 拆分就是"同一套解析、多种来源"的既有形态）。
    注意：判据本体（`judge_case`）**未动** —— 规则 a2/b/f 仍按判据单一源的口径执行，
    本函数只回答「这条算不算写用例」这一个问题，且**只能扩大**对象集（写期望非空时不再看效果层）。
    """
    pairs = tax.expectation_tools(case)
    writes = [(t, a) for t, a in pairs if tax.is_write_expectation(t, a)]
    if writes:
        return writes
    specs: list = []
    for field in tax.EFFECT_FIELDS:
        for item in case.get(field) or []:
            if isinstance(item, dict):
                if item.get("tool"):
                    specs.append(item)
            elif isinstance(item, str) and str(item).strip():
                specs.append(str(item).strip())
    if not specs:
        return []
    return [(t, a) for t, a in tax.expectation_tools({**case, "expectations": specs})
            if tax.is_write_expectation(t, a)]


# ⚠️ 本文件所有夹具里代表「在册写工具」的工具一律用 `order_manage`（#4010/A13）：
# 原用的 `processing_order_generate` 已于 #3917 从注册表与 skill 绑定下线 —— 在
# `WRITE_TOOLS` 移除它（A13 的修复）之后，用它当写工具的夹具会**静默失去判别力**
# （「写用例」相关规则不再命中，负例断言变成恒真）。
#
# ⚠️ 2026-09-24（issue #5247，用户裁定 2026-09-23「B 端生意管家只读化」）**再次重新锚定**：
# `order_manage` / `product_manage` / `product_update` / `sku_update` /
# `processing_order_generate` / `processing_order_update` 已从 B 端全部 skill 解绑
# （`WRITE_TOOLS` 里只剩 C 端两个），`customer_manage(action=add_tag)` 的写 action 已从
# 源码删除 ⇒ 它们**都不再是写工具**，继续当「在册写工具」用会让「写用例」相关规则
# 全部落空 —— 与上面 #4010/A13 记录的是**同一个失效形态**。
#
# ⚠️ 2026-09-25（issue #5302，settings 域整域收口）**第三次重新锚定**：
# 「部分 action 是写」的 **action 级锚点归零**（`WRITE_TOOL_ACTIONS` 最后的两个成员
# `notification_manage` / `settings_manage` 也收窄为只读）—— 当时的事实是
# **B 端已没有任何写用例**（写分类只可能来自 C 端两个工具），故夹具的 `persona` 不再承担
# 「B 端写工具」的语义，只用于压掉 `CASE-TRUST-SINGLE-LEG-NO-PERSONA`（该规则只在 persona
# 缺省时命中，与 persona 取值无关；实证 = 本文件 PG-013 夹具长期用 `persona: "mibao"` +
# `order_create`）。
#
# 🔴 2026-10-16（issue #7040 + **#7048 P1**）**第四次重新锚定**（**改的是事实，不是判据**）：
#   · #7040 把「变更」接回 B 端 ⇒ `WRITE_TOOL_ACTIONS` **重新填回 1 条**
#     （`notification_manage` 的 `mark_read` / `read_all`，`read_only = False`，
#     `READ_ONLY_ACTIONS = {list, unread_count}`）⇒ 「B 端没有任何写用例」这句旧话**不再成立**
#     （`ST-005` 就是 B 端写用例，见 `.github/cases/settings.yml`）；
#   · #7048 P1 按 2026-10-16「能力边界 终版」（**创建订单 / 其他单据类 ❌**）把
#     `AS-003` / `AS-005` / `CH-009` 的写分支从 `expectations` 移除 ⇒ 它们**只**在条件效果层
#     声明写工具。故「什么算写用例」的**计底面**扩到效果层（`effect_declared_write_tools()`），
#     而 `tax.write_expectations` / `judge_case`（判据单一源）**一字未动**：
#     「写用例必须有效果层断言」「写用例必须声明自清理」两条规则**没有放宽**，
#     只是不再让「写声明只留在效果层」这一族从计底面漏出去（漏出去的后果 = 三条规则静默失效）。
#   · action 级读写分支的判别力由
#     `TestNoFalsePositivesOnCorrectShapes::test_action_level_write_branch_still_discriminates`
#     的**注入式自证**承担（合成"部分写"工具），与本处口径无关。
#   再砍写工具面时须同步改：本处口径 + `TestDegenerateGuardRails::test_write_tool_sets_non_empty`
#   的下界**与其说明**（下界是随事实收缩的读数，不是放松阈值）+ 上面 `effect_declared_write_tools`
#   的计底面说明。


# ══════════════════════════════════════════════════════════════════════════════
# 一、注入式红证：已知缺陷夹具必须被判违规
# ══════════════════════════════════════════════════════════════════════════════

class TestKnownDefectFixturesAreBlocked:
    """每条夹具对应一个**已实证**的缺陷形态 —— 判据函数漏判 = 门禁空壳。"""

    def test_cu_003_unresolvable_preclean_target(self):
        """#3832：`VIP2活跃` 不在种子里 ⇒ 用例物理不可满足。"""
        v = tax.judge_case(fixture_cu_003(), catalog=_seed_catalog())
        assert "CASE-TRUST-PRECLEAN-TARGET-UNRESOLVABLE" in codes(v), (
            f"CU-003 形态（pre_clean 点名种子不存在的标签）未被判违规，实际={v}"
        )
        hit = [x for x in v if x["code"] == "CASE-TRUST-PRECLEAN-TARGET-UNRESOLVABLE"][0]
        assert "VIP2活跃" in hit["detail"], f"失败信息必须点名具体值，实际={hit['detail']}"
        assert hit["fix"], "失败信息必须带「怎么改」"

    def test_cu_003_also_missing_effect_assertion(self):
        """CU-003 写 add_tag，却无效果层断言（散文 data_checks 不计分）。"""
        v = tax.judge_case(fixture_cu_003(), catalog=_seed_catalog())
        assert "CASE-TRUST-NO-EFFECT-ASSERTION" in codes(v), (
            f"CU-003 写用例缺效果层断言未被判违规，实际={v}"
        )

    def test_pg_013_forbidden_text_sole_judgement(self):
        """#3833：forbidden_text 全程语义 + 无行为/效果层断言 ⇒ 单轮良性措辞即可判红。"""
        v = tax.judge_case(fixture_pg_013(), catalog=_seed_catalog())
        assert "CASE-TRUST-FORBIDDEN-TEXT-SOLE" in codes(v), (
            f"PG-013 形态（散文禁令单独承载）未被判违规，实际={v}"
        )

    def test_pg_013_write_case_without_self_clean(self):
        """#3800：写了写类工具却没有 pre_clean ⇒ 重试前置不等价。"""
        v = tax.judge_case(fixture_pg_013(), catalog=_seed_catalog())
        assert "CASE-TRUST-NO-SELF-CLEAN" in codes(v), (
            f"PG-013 写用例缺自清理未被判违规，实际={v}"
        )

    def test_pg_013_write_case_without_effect_assertion(self):
        """#3778：写用例「调用了 ≠ 成了」。"""
        v = tax.judge_case(fixture_pg_013(), catalog=_seed_catalog())
        assert "CASE-TRUST-NO-EFFECT-ASSERTION" in codes(v), (
            f"PG-013 写用例缺效果层断言未被判违规，实际={v}"
        )

    def test_pr_021_machine_scored_keyword_missing(self):
        """#3559：`order_create 成功（订单落库）` 无 `success=true` ⇒ 不计分 ⇒ 假绿。"""
        case = fixture_pr_021()
        assert tax.machine_scored_data_checks(case) == [], (
            "夹具前提被破坏：该条散文 data_checks 本应**不计分**"
        )
        assert tax.scoring_assertion_count(case) == 1, "只有 1 条工具名期望参与计分"
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-NO-EFFECT-ASSERTION" in codes(v), (
            f"PR-021 形态（散文充当落库断言 ⇒ 不计分 ⇒ 假绿）未被判违规，实际={v}"
        )

    @pytest.mark.parametrize("factory", [fixture_ch_009, fixture_ch_016],
                             ids=["CH-009", "CH-016"])
    def test_prose_only_case_is_flagged(self, factory):
        """散文唯一判据（`expectations: []` + 纯散文 data_checks）⇒ 恒绿。"""
        case = factory()
        assert tax.scoring_assertion_count(case) == 0, "夹具前提：计分断言数应为 0"
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-EMPTY-ASSERTION" in codes(v), (
            f"{case['id']} 形态（散文唯一判据 ⇒ 恒绿）未被判违规，实际={v}"
        )

    def test_frontend_contract_marker_is_equivalent(self, tmp_path):
        """issue #7369 段 4-B：`[frontend-contract]` 与 `[backend-contract]` 同等成立（计分通道都在 traces.tests）。

        红证方向：把标记换成 `[backend-contract]` 之外的任意字样（如 `[contract]`）⇒ 不再豁免，
        本条与 `test_prose_only_case_is_flagged` 一起证明「放宽的是**两条具名标记**，不是任何含 contract 的字样」。
        """
        test_file = tmp_path / "frontend_spec.test.ts"
        test_file.write_text("// 判据\n", encoding="utf-8")
        case = dict(fixture_ch_009())
        case["skip_reason"] = "[frontend-contract] 由 vitest 判据承担，不进 agent-eval"
        case["traces"] = {"tests": ["frontend_spec.test.ts"], "ci": ["pr-check.yml"], "verifies": []}

        assert tax.backend_contract_scoring_channel(case, repo_root=tmp_path) is True
        # 结构性条件不放松：引用的测试文件不存在 ⇒ 照旧不豁免
        case["traces"] = {"tests": ["missing_spec.test.ts"], "ci": [], "verifies": []}
        assert tax.backend_contract_scoring_channel(case, repo_root=tmp_path) is False
        # 非具名标记 ⇒ 不豁免（放宽的是两条具名标记，不是任何含 contract 的字样）
        case["skip_reason"] = "[contract] 随便一个标记"
        case["traces"] = {"tests": ["frontend_spec.test.ts"], "ci": [], "verifies": []}
        assert tax.backend_contract_scoring_channel(case, repo_root=tmp_path) is False

    def test_single_leg_without_persona_is_flagged(self):
        """#3822：纯米宝工具集用例缺 persona 标注。"""
        v = tax.judge_case(fixture_single_leg_unmarked(), catalog=_seed_catalog())
        assert "CASE-TRUST-SINGLE-LEG-NO-PERSONA" in codes(v), (
            f"单端未标注 persona 未被判违规，实际={v}"
        )

    def test_all_seven_defect_fixtures_are_covered(self):
        """退化守卫：红证夹具集合不得缩水（删夹具 = 悄悄放弃一条判据）。"""
        factories = [
            fixture_cu_003, fixture_pg_013, fixture_pr_021,
            fixture_ch_009, fixture_ch_016, fixture_single_leg_unmarked,
        ]
        assert len(factories) == 6
        cat = _seed_catalog()
        blocked_codes = set()
        for f in factories:
            blocked_codes |= codes(tax.judge_case(f(), catalog=cat))
        required = {
            "CASE-TRUST-EMPTY-ASSERTION",
            "CASE-TRUST-NO-EFFECT-ASSERTION",
            "CASE-TRUST-NO-SELF-CLEAN",
            "CASE-TRUST-PRECLEAN-TARGET-UNRESOLVABLE",
            "CASE-TRUST-FORBIDDEN-TEXT-SOLE",
            "CASE-TRUST-VOLATILE-LOCATOR",
            "CASE-TRUST-NO-PRECONDITION-ASSERTION",
            "CASE-TRUST-SINGLE-LEG-NO-PERSONA",
        }
        missing = required - blocked_codes
        assert not missing, f"这些规则从未被任何红证夹具触发（判据可能是空壳）：{sorted(missing)}"


# ══════════════════════════════════════════════════════════════════════════════
# 一之三、计分通道分流：`[backend-contract]` 用例的判据在 `traces.tests`（#4244）
# ══════════════════════════════════════════════════════════════════════════════

class TestBackendContractScoringChannel:
    """#4244：规则 a1/a2 的**适用范围**按计分通道分流，判据本身一字不改。

    病灶：`EMPTY-ASSERTION` / `NO-EFFECT-ASSERTION` 的前提是「该用例**由 runner 计分**」
    （`total_exp == 0 ⇒ score = 1.0` ⇒ 恒绿）。但 `[backend-contract]` 用例**根本不跑**
    （runner 侧按 `skip_reason` 过滤 ⇒ 既不会绿也不会红，而是**未运行**），真实计分通道是
    `traces.tests`（Java / pytest，由 CI 的 helper job 跑）。对它们提「补计分断言」只会逼出
    **纸面修复**（把散文改写成 `error.code=` 形态：静态门禁绿、运行期零变化）= 仓库最忌讳的
    「绿了但没跑」。

    豁免必须**同时**满足两个条件（缺一即照旧报 —— 防豁免被当万金油）：
      ① **入口条件**：`skip_reason` 以 `[backend-contract]` 开头；
      ② **结构性条件**：`traces.tests` **非空** 且引用**全部**真实存在。
    """

    def test_backend_contract_with_existing_traces_is_exempt(self):
        """**红证①**：`[backend-contract]` + `traces.tests` 非空且文件存在 ⇒ 不报 EMPTY-ASSERTION。

        改前形态下必红（判据只看 runner 计分断言数 = 0 ⇒ 照报）。
        """
        case = fixture_backend_contract_case()
        assert (REPO_ROOT / BC_TRACES_OK).is_file(), (
            f"夹具前提被破坏：{BC_TRACES_OK} 不存在 ⇒ 结构性条件不成立，本条失去判别力"
        )
        assert tax.scoring_assertion_count(case) == 0, "夹具前提：runner 计分断言数应为 0"
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-EMPTY-ASSERTION" not in codes(v), (
            f"[backend-contract] 用例（计分通道 = traces.tests）仍被要求补 runner 计分断言"
            f"（⇒ 逼出纸面修复），实际={v}"
        )

    def test_backend_contract_write_case_skips_effect_rule_too(self):
        """**红证①（a2 支）**：同一条豁免对 `NO-EFFECT-ASSERTION` 成立。"""
        case = fixture_backend_contract_case(expectations=[{"tool": "order_create"}])
        assert tax.write_expectations(case), "夹具前提：必须被判成写用例"
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-NO-EFFECT-ASSERTION" not in codes(v), (
            f"[backend-contract] 写用例（计分通道 = traces.tests）仍被要求效果层断言，实际={v}"
        )

    @pytest.mark.parametrize("factory", [fixture_ch_009, fixture_ch_016],
                             ids=["CH-009", "CH-016"])
    def test_non_backend_contract_prose_case_still_flagged(self, factory):
        """**红证②**：**非** `[backend-contract]` 的纯散文用例 ⇒ **仍报**（真护栏不许被拆）。"""
        case = factory()
        assert tax.scoring_assertion_count(case) == 0, "夹具前提：计分断言数应为 0"
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-EMPTY-ASSERTION" in codes(v), (
            f"{case['id']}（真跑 + 零计分断言 ⇒ 恒绿）被豁免了 —— 判据被改过头，实际={v}"
        )

    def test_traces_alone_does_not_exempt_without_the_marker(self):
        """**红证②（更强）**：有 `traces.tests`（且文件存在）但**无**前缀 ⇒ 仍报。

        这是「入口条件」的判据 —— 真实 `CH-009`（`skip_reason: ""`）正是这个形态：
        它**真的**在 agent-eval 跑，`total_exp == 0` ⇒ 恒绿；`traces` 是「另有单测覆盖」
        的声明，**替代不了**计分断言（否则 `traces` 就成了万能免死金牌）。
        """
        case = fixture_ch_009()
        case["traces"] = {"tests": [BC_TRACES_OK], "ci": [], "verifies": []}
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-EMPTY-ASSERTION" in codes(v), (
            f"没有 [backend-contract] 前缀（= 真跑用例）却凭 traces 被豁免，实际={v}"
        )

    def test_backend_contract_without_traces_still_flagged(self):
        """**红证③a**：`[backend-contract]` 但 `traces.tests` **为空** ⇒ 仍报。"""
        case = fixture_backend_contract_case(traces={"tests": [], "ci": [], "verifies": []})
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-EMPTY-ASSERTION" in codes(v), (
            f"无计分通道（traces.tests 为空）却被豁免 ⇒ 豁免成了无判据的万金油，实际={v}"
        )

    def test_backend_contract_with_ghost_traces_still_flagged(self):
        """**红证③b**：`[backend-contract]` 但 `traces.tests` 指向**不存在的文件** ⇒ 仍报。"""
        case = fixture_backend_contract_case(
            traces={"tests": [BC_TRACES_GHOST], "ci": [], "verifies": []})
        assert not (REPO_ROOT / BC_TRACES_GHOST).is_file(), "夹具前提：幽灵引用必须不存在"
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-EMPTY-ASSERTION" in codes(v), (
            f"幽灵 traces.tests（文件不存在）仍被当计分通道 ⇒ 假证据链被豁免，实际={v}"
        )

    def test_ghost_in_one_of_several_traces_still_flagged(self):
        """**红证③c**：多条引用里**任一条**是幽灵 ⇒ 整体不成立（fail-closed，不做「至少一条」）。"""
        case = fixture_backend_contract_case(
            traces={"tests": [BC_TRACES_OK, BC_TRACES_GHOST], "ci": [], "verifies": []})
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-EMPTY-ASSERTION" in codes(v), (
            f"「部分引用为真」被当成计分通道成立 ⇒ 假证据链可混过，实际={v}"
        )

    def test_missing_repo_root_fails_closed(self):
        """不传 `repo_root` ⇒ 存在性**无法校验** ⇒ 按未成立处理（fail-closed，不静默放行）。"""
        case = fixture_backend_contract_case()
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-EMPTY-ASSERTION" in codes(v), (
            f"未提供 repo_root（存在性未校验）却已放行 ⇒ 判据可被静默绕开，实际={v}"
        )

    def test_other_rules_still_fire_on_backend_contract_cases(self):
        """**不得**变成「`[backend-contract]` 一律跳过」：其它规则对该类用例照旧命中。"""
        case = fixture_backend_contract_case(
            user_inputs=["查一下订单", "再查一次"], expectations=[{"tool": "order_query"}])
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-NO-PRECONDITION-ASSERTION" in codes(v), (
            f"[backend-contract] 用例被整体豁免（其它规则也不再命中）= 无判据豁免，实际={v}"
        )

    # ── 库级回归锁（23 条存量基线条目随本次分流整条销账）──────────────────────
    def _live(self) -> dict:
        return {str(c.get("id")): c for c in _gate_module().load_cases_from_dir()}

    def test_real_library_exemption_covers_exactly_the_evidence_chain_cases(self):
        """**库级**：豁免面 == 「真跑 + 零计分断言」用例里**有有效证据链**的那一部分。

        等价于「判据只放过 `traces.tests` 计分通道那一类」——豁免面非空 ⇒ 判据不空转。
        非空转（「判据没被拆成恒绿」）由**注入式探针**保证，**不再**要求库里恰好还留着一条违规：
        见下方 `assert` 的注释（issue #4798 改判）。
        """
        live = self._live()
        zero_scoring = {cid for cid, c in live.items() if tax.scoring_assertion_count(c) == 0}
        exempt = {cid for cid, c in live.items()
                  if tax.backend_contract_scoring_channel(c, REPO_ROOT)}
        assert len(exempt) >= 100, (
            f"豁免面只算出 {len(exempt)} 条 —— 判据疑似空转（口径或 traces 解析失效）"
        )
        hits = {cid for cid, c in live.items()
                if "CASE-TRUST-EMPTY-ASSERTION" in codes(
                    tax.judge_case(c, catalog=_seed_catalog(), repo_root=REPO_ROOT))}
        assert hits == zero_scoring - exempt, (
            f"EMPTY-ASSERTION 的命中集与「零计分断言 − 豁免面」不相等：\n"
            f"  多报（真跑用例被放过或豁免失效）：{sorted(hits - (zero_scoring - exempt))}\n"
            f"  漏报（豁免面过大）：{sorted((zero_scoring - exempt) - hits)}"
        )
        # ── 非空转判据（issue #4798 **改判**）────────────────────────────────────────
        # 原写法是 `assert hits`（要求**库里**至少还留着一条命中）。它把两件相反的事
        # **混成同一个读数**：「判据被拆成恒绿」与「存量违规真的清零」—— 而 burn-down
        # 预算的**终点就是清零**（CH-009 是本库最后一条 EMPTY-ASSERTION，把它修成可失败
        # 之后该断言必红，且红的原因恰恰是「债还清了」= 假红）。
        # ⇒ 改判为**注入式探针**：判据的判别力不再依赖库里恰好有违规，
        #    前提（库里有违规）消失也不会让它恒绿。库里清零时本测试**照常绿**。
        # 红证：把 `tax.judge_case` 换成恒返回 `[]`（= 判据被拆）⇒ 本断言红。
        probe = fixture_backend_contract_case(
            skip_reason="",                        # 真跑（不进 traces.tests 豁免）
            expectations=[],                       # 零计分断言
            traces={"tests": [BC_TRACES_OK], "ci": [], "verifies": []},
            user_inputs=["查一下订单"],              # 单轮（不触发「前置自断言」规则）
        )
        assert "CASE-TRUST-EMPTY-ASSERTION" in codes(
            tax.judge_case(probe, catalog=_seed_catalog(), repo_root=REPO_ROOT)), (
            "注入「真跑 + 零计分断言」合成用例却不再命中 EMPTY-ASSERTION ⇒ 判据已被改成恒绿"
        )

    def test_real_library_exempt_cases_report_no_runner_scoring_rule(self):
        """库级回归：全库豁免用例**一条都不再**命中这两条 runner 计分口径的规则。"""
        live = self._live()
        exempt = [cid for cid, c in live.items()
                  if tax.backend_contract_scoring_channel(c, REPO_ROOT)]
        runner_scoring_codes = {"CASE-TRUST-EMPTY-ASSERTION",
                                "CASE-TRUST-NO-EFFECT-ASSERTION"}
        hits = sorted(cid for cid in exempt
                      if runner_scoring_codes & codes(
                          tax.judge_case(live[cid], catalog=_seed_catalog(), repo_root=REPO_ROOT)))
        assert hits == [], f"这些 [backend-contract] 用例仍被要求 runner 计分断言：{hits}"


# ══════════════════════════════════════════════════════════════════════════════
# 一之二、可变键定位 / 前置自断言 / 引用新鲜度（E / F / G 红证）
# ══════════════════════════════════════════════════════════════════════════════

class TestVolatileLocator:
    """规则 e：定位被测对象必须用不可变标识（主会话新发现的主机制）。"""

    def test_cu_003_position_locator_is_blocked(self):
        """红证：`CU-003` 的 `customer_index: 0`（按列表位置定位客户）。"""
        v = tax.judge_case(fixture_cu_003(), catalog=_seed_catalog())
        assert "CASE-TRUST-VOLATILE-LOCATOR" in codes(v), (
            f"按列表位置定位被测对象未被判违规，实际={v}"
        )
        hit = [x for x in v if x["code"] == "CASE-TRUST-VOLATILE-LOCATOR"][0]
        assert "customer_index" in hit["detail"], f"失败信息必须点名具体键：{hit['detail']}"
        assert "不可变" in hit["fix"], "修复指引必须说明用不可变标识"

    def test_immutable_key_passes(self):
        """不可变标识（手机号 / order_no / id）⇒ 放行。"""
        case = {
            "id": "FAKE-CU-901", "title": "（注入夹具）手机号定位",
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "precondition": "库里存在手机号 13800138000 的客户",
            "pre_clean": [{"type": "customer_tag_remove",
                           "customer_keyword": "13800138000", "tag_name": "VIP2"}],
            "persona": "mibao",
        }
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-VOLATILE-LOCATOR" not in codes(v), f"不可变标识被误伤：{v}"

    def test_user_input_ordinal_is_not_a_violation(self):
        """**关键口径**：名字/序号出现在 `user_inputs` 里是**合理**的（被测行为的一部分）。

        若判据扫 `user_inputs`，就会大面积误伤（实测全库序数/auto_select 形态 8+ 条）。
        """
        case = {
            "id": "FAKE-OR-902", "title": "（注入夹具）用户说「第一个」",
            "user_inputs": ["给张三加VIP2活跃标签", {"auto_select": True}, "确认"],
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "precondition": "库里存在客户张三",
            "pre_clean": [{"type": "customer_tag_remove",
                           "customer_keyword": "13800138000", "tag_name": "VIP2"}],
            "persona": "mibao",
        }
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-VOLATILE-LOCATOR" not in codes(v), (
            f"`user_inputs` 里的序号被当违规 —— 这会大面积误伤：{v}"
        )

    def test_name_key_positions_are_warning_level_only(self):
        """名字子串/自然键 ⇒ **警告级**（不阻塞），但必须能被识别出来（供清单跟踪）。"""
        case = {"id": "FAKE-PR-903",
                "pre_clean": [{"type": "product_dedupe", "product_keyword": "遮光窗帘"}]}
        pos = tax.name_key_positions(case)
        assert pos and pos[0][1] == "product_keyword", f"名字键未被识别：{pos}"
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-VOLATILE-LOCATOR" not in codes(v), (
            "名字键被判阻塞 —— 全库 20 条会一次全红（应降级为警告）"
        )


class TestPreconditionAssertion:
    """规则 f：多轮/写类用例必须对**自己的前置**给出可判定断言。

    ⚠️ 夹具的写工具已**重新锚定**（#5247，B 端只读化）：原用的 `sku_update` 已从 B 端
    全部 skill 解绑 ⇒ 幽灵写工具 ⇒ 换成**当前可达**的整工具写工具 `order_create`。
    **缺陷形态不变**（「只有效果层」/「散文前置」/「已声明前置」三支的字段集一字未动）。
    """

    def test_pg_013_without_precondition_is_blocked(self):
        """红证：`PG-013` 首跑后订单转 `producing`，重试前置不成立却表现成「agent 不干活」。"""
        v = tax.judge_case(fixture_pg_013(), catalog=_seed_catalog())
        assert "CASE-TRUST-NO-PRECONDITION-ASSERTION" in codes(v), (
            f"无前置自断言未被判违规，实际={v}"
        )

    def test_effect_layer_alone_does_not_satisfy_precondition_rule(self):
        """**防虚增**：只有 `must_succeed` / `db_verify` 不算前置自断言。

        实证：本模块初版把效果层当弱形式接受 ⇒ 「已声明」从 1 条虚增到 37 条，
        那 36 条**根本没说前置是什么**。虚增 = 判据失去判别力（空壳）。
        """
        case = {
            "id": "FAKE-PR-904", "title": "（注入夹具）只有效果层",
            "user_inputs": ["把遮光窗帘改成150元", "确认"],
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "db_verify": [{"fetch": "product_by_name", "name": "遮光窗帘",
                           "expect": {"price": 150}}],
            "pre_clean": [{"type": "product_dedupe", "product_keyword": "遮光窗帘"}],
            "persona": "mibao",
        }
        assert tax.declares_precondition(case)[0] is False, (
            "效果层被当成前置自断言 —— 判据虚增（空壳）"
        )
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-NO-PRECONDITION-ASSERTION" in codes(v)

    def test_declared_precondition_passes(self):
        """声明了前置（两种合法形态）⇒ 放行。"""
        base = {
            "id": "FAKE-PR-905", "title": "（注入夹具）已声明前置",
            "user_inputs": ["把遮光窗帘改成150元", "确认"],
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "pre_clean": [{"type": "product_dedupe", "product_keyword": "遮光窗帘"}],
            "persona": "mibao",
        }
        by_field = dict(base, precondition="库里恰有一个「遮光窗帘」商品（价格 168）")
        assert tax.declares_precondition(by_field)[0] is True
        assert "CASE-TRUST-NO-PRECONDITION-ASSERTION" not in codes(
            tax.judge_case(by_field, catalog=_seed_catalog()))

        by_machine_check = dict(base, data_checks=[
            "前置：product_search(遮光窗帘) 命中 1 条（success=true）"])
        assert tax.declares_precondition(by_machine_check)[0] is True, (
            "机器计分型 data_checks 里的前置断言未被认可"
        )
        assert "CASE-TRUST-NO-PRECONDITION-ASSERTION" not in codes(
            tax.judge_case(by_machine_check, catalog=_seed_catalog()))

    def test_prose_precondition_data_check_does_not_count(self):
        """**纯散文**前置不计分（#3559 同族）⇒ 不算前置自断言。"""
        case = {
            "id": "FAKE-PR-906", "title": "（注入夹具）散文前置",
            "user_inputs": ["把遮光窗帘改成150元", "确认"],
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "pre_clean": [{"type": "product_dedupe", "product_keyword": "遮光窗帘"}],
            "data_checks": ["前置：库里应有「遮光窗帘」商品"],
            "persona": "mibao",
        }
        assert tax.declares_precondition(case)[0] is False, (
            "纯散文前置被当成前置自断言 —— 它不计分，前置不成立时不会红"
        )

    def test_single_round_read_case_not_required(self):
        """单轮只读用例**不强制**（读不改变世界）—— 防无谓摩擦。"""
        case = {
            "id": "FAKE-OR-907", "title": "（注入夹具）单轮查询",
            "user_inputs": ["查订单列表"],
            "expectations": [{"tool": "order_query"}],
            "persona": "mibao",
        }
        assert tax.needs_precondition_assertion(case) is False
        assert "CASE-TRUST-NO-PRECONDITION-ASSERTION" not in codes(
            tax.judge_case(case, catalog=_seed_catalog()))


class TestSelfTargetMaxGrowth:
    """规则 h：自建目标的 `expect: 0` 前置必须给 `max_growth`（issue #4200）。

    病根（代码级，一行可读）：runner 的漂移判据是 `after - before > max_growth`，`max_growth`
    缺省 0；而用例**自己就要创建同名商品** ⇒ 正常行为下 `0 → 1 > 0` **恒判漂移**、`score`
    归零 —— 即使逐条计分断言全 passed。实证（判定跑 `35295494688` @`d5bca241`）：
    `PR-008` / `PR-016` `score=0.0`，唯一 failure 是 `precondition[product_count_for_keyword]`
    的漂移串，而 `assertions_fired.scoring` 逐条 ✅；`CH-005` 是同族潜伏例（adversarial 档
    未在 normal 两条腿的执行集里 ⇒ 一跑即红）。
    """

    #: 实例（全库 `expect: 0` 的建品前置，判据面无第二份口径）
    #: ⚠️ 原三条中的 `PR-016`（「E2E建品流程样品帘」）已随 #4371 商品↔加工项解耦**整条用例删除**
    #: （其全部语义建立在"商品持有加工项 + 按适用分类过滤"之上）⇒ 实例集随之收缩到两条。
    #: 判据面**未放宽**：`self_target_missing_max_growth` 仍扫**全库**（`test_real_library_has_no_self_target_violation`），
    #: 这里的两条只是"已修实例"的抽样锁。
    INSTANCES = {
        "PR-008": "测试窗帘A",
        "CH-005": "星夜",
    }

    def _real_cases(self) -> dict:
        return {str(c.get("id")): c for c in _gate_module().load_cases_from_dir()}

    def _self_target_fixture(self, **precondition_extra) -> dict:
        """改前形态的注入夹具（**逐字**取自三条实例的共同形状）。

        ⚠️ 写工具槽已**重新锚定**（#5247，B 端只读化；#5302 收口时统一到 `order_create`）：
        原用 `product_manage(action=create)` 已从 B 端全部 skill 解绑 ⇒ 不再是写工具。
        改用**当前可达**的整工具写工具 `order_create`（`WRITE_TOOLS` 成员）。
        ⚠️ 为什么**必须补 `persona`**：`order_create` 只属 C 端 ⇒ 缺 persona 会凭空引入
        `CASE-TRUST-SINGLE-LEG-NO-PERSONA`，把 `test_max_growth_one_is_accepted` 的
        「补 `max_growth: 1` ⇒ 全绿」反向证据打坏（那是**无关规则**的违规）。
        取 `"xiaobu"` 与工具的可达端一致（该规则只看 persona 在不在，不看取值 —— 见文件头
        「第三次重新锚定」段）。
        本规则的**注入点**是 `namespaces[product_name:…]` +
        `precondition[product_count_for_keyword]`，与工具无关 ⇒ 判别力不受影响。
        """
        return {
            "id": "FAKE-PR-4200", "title": "（注入夹具）自建名 + expect:0 无 max_growth",
            "user_inputs": ["创建一个窗帘，名称测试窗帘A，价格168", "确认创建测试窗帘A"],
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "persona": "xiaobu",
            "namespaces": ["product_name:测试窗帘A"],
            "pre_clean": [{"type": "product_remove", "product_keyword": "测试窗帘A"}],
            "precondition": [{"type": "product_count_for_keyword", "source": "测试窗帘A",
                              "expect": 0, **precondition_extra}],
        }

    # ── 红证（注入式）────────────────────────────────────────────────────────
    def test_red_proof_self_target_without_max_growth_is_blocked(self):
        """**注入式红证**：自建名 + `expect: 0` + 无 `max_growth` ⇒ 必报该码。"""
        case = self._self_target_fixture()
        assert tax.self_target_missing_max_growth(case) == ["测试窗帘A"], (
            "判据函数未认出恒红形态"
        )
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-SELF-TARGET-NO-MAX-GROWTH" in codes(v), (
            f"自建目标的 `expect: 0` 前置缺 `max_growth` 未被判违规，实际={v}"
        )

    @pytest.mark.parametrize("bad", [{"max_growth": 0}, {"max_growth": None},
                                     {"max_growth": "0"}, {"max_growth": -1}])
    def test_red_proof_any_sub_one_growth_is_blocked(self, bad):
        """`max_growth` 存在但 < 1（含 `None` / 字符串 `"0"`）⇒ 同样恒红 ⇒ 同样必报。

        `None` / `"0"` 两支照 runner 的 `int(...)` 取值口径判：runner 取不出整数时回落
        `_PRECONDITION_NO_DRIFT`（= 0）⇒ 静态侧必须与它**同口径**（否则判据留一个洞）。
        """
        v = tax.judge_case(self._self_target_fixture(**bad), catalog=_seed_catalog())
        assert "CASE-TRUST-SELF-TARGET-NO-MAX-GROWTH" in codes(v), (
            f"max_growth={bad!r} 未被判违规，实际={v}"
        )

    # ── 反向证据（不误伤）────────────────────────────────────────────────────
    def test_max_growth_one_is_accepted(self):
        """**反向证据**：补 `max_growth: 1` ⇒ 同一条夹具**全绿**（判据不恒红）。"""
        case = self._self_target_fixture(max_growth=1)
        assert tax.self_target_missing_max_growth(case) == []
        assert tax.judge_case(case, catalog=_seed_catalog()) == [], (
            "补了 `max_growth: 1` 仍被判违规 ⇒ 恒红判据（门禁无法被修好）"
        )

    def test_no_baseline_declaration_is_out_of_scope(self):
        """边界（**照实登记**）：缺 `expect` 的声明**不在**本规则口径内。

        本规则判的形态是「**声明了**必须不存在（`expect: 0`）、却不容忍自建的那一个」
        —— 基线格是这条判据的锚点。缺 `expect` 时静态侧无法断定运行期一定漂移
        （不同栈的基线不同），故不判（不臆造更宽的判据）。
        """
        case = self._self_target_fixture()
        del case["precondition"][0]["expect"]
        assert tax.self_target_missing_max_growth(case) == []
        assert "CASE-TRUST-SELF-TARGET-NO-MAX-GROWTH" not in codes(
            tax.judge_case(case, catalog=_seed_catalog()))

    def test_non_zero_expect_is_out_of_scope(self):
        """`expect: 1`（依赖既有对象）不是本规则形态：它不是「自建的那一个」。"""
        case = self._self_target_fixture(expect=1)
        assert tax.self_target_missing_max_growth(case) == []

    def test_namespace_kind_narrowing(self):
        """kind 收窄：`customer_phone:<值>` 声明**不得**替 `product_name` 顶包。"""
        case = self._self_target_fixture()
        case["namespaces"] = ["customer_phone:测试窗帘A"]
        assert tax.case_declared_product_names(case) == set(), (
            "非 product_name 的 namespace 被当成了自建商品名"
        )
        assert tax.self_target_missing_max_growth(case) == []

    def test_precondition_for_a_different_name_does_not_trigger(self):
        """前置点名的名字 ≠ 自建名 ⇒ 不判（判据必须锁定**同一个**名字）。"""
        case = self._self_target_fixture()
        case["precondition"][0]["source"] = "遮光窗帘"
        assert tax.self_target_missing_max_growth(case) == []

    def test_unknown_precondition_type_does_not_trigger(self):
        """前置类型不是建品计数 ⇒ 不判（类型面由 runner 的 `_PRECONDITION_TYPES` 定）。"""
        case = self._self_target_fixture()
        case["precondition"][0]["type"] = "order_count_for_phone"
        assert tax.self_target_missing_max_growth(case) == []

    # ── 库级回归锁（三条实例已修 + 未放宽）──────────────────────────────────
    def test_real_library_has_no_self_target_violation(self):
        """**全库**不得再有本码违规（实例已修 ⇒ 新规则存量清零，不是新增豁免）。"""
        live = {cid: c for cid, c in self._real_cases().items()}
        assert set(self.INSTANCES) <= set(live), (
            f"已修实例消失了：{sorted(set(self.INSTANCES) - set(live))}"
        )
        hits = sorted(cid for cid, c in live.items()
                      if "CASE-TRUST-SELF-TARGET-NO-MAX-GROWTH" in codes(
                          tax.judge_case(c, catalog=_seed_catalog())))
        assert hits == [], f"全库仍有自建目标缺 max_growth 的用例：{hits}"

    #: #5247（B 端只读化）后**已从 B 端解绑**的写工具名。判据只用它回答一个机械问题：
    #: 「退役用例的**机器可判**字段里，还留着指向已下线能力的声明吗？」
    #: （`order_query` / `product_detail` / `customer_manage` 等只读工具**不在**本清单里 ——
    #: 退役改判后它们正是存活的那部分。）
    UNBOUND_WRITE_TOKENS = (
        "order_create", "order_manage", "product_manage", "product_update", "sku_update",
        "processing_item_manage", "processing_order_generate", "processing_order_update",
    )
    #: 机器可判字段（**不含** `data_checks` / `merge_log`：那里逐字保留改判前的口径，
    #: 是证据与留档，不是断言 —— 把它们算进来会把"如实留档"误判成"残留死引用"）。
    MACHINE_FIELDS = ("expectations", "must_succeed", "must_fail", "required_args",
                      "output_verify", "db_verify", "amount_verify", "post_session")

    @pytest.mark.parametrize("cid", ["PR-008", "CH-005"])
    def test_instance_fix_keeps_the_assertions_strong(self, cid):
        """**不得放宽**：实例修的是「自建容忍度」，不是判据强度 —— 但断言面按**分档口径**要求。

        原断言（留档）：`assert case.get("must_succeed")` —— 无条件要求两条实例都还带着写断言。
        #5247（B 端只读化）证伪了它的前提：这两条实例断言的都是**建品写能力**
        （`product_manage(action=create)`），该能力已从 B 端解绑 ⇒ 用例退役、`must_succeed`
        按判据要求清空（`PR-008` 现在只剩 `direct_reply` + 只读说明 + 引导后台）。
        继续无条件要求它 = 要求用例声明一条**死引用**（不会红的断言）。

        改判成**分档口径**（不是放宽 —— 每一档换成的都是对新事实有判别力的要求）：
        · **一律仍要求**：`expect: 0` 前置（基线格没被拆掉）/ `max_growth >= 1`（恰好容忍
          自建的那一个，并行用例再造同名 `0 → 2` 仍判漂移）/ `namespaces` / `expectations` /
          `pre_clean` 的自有名复位 —— 判据强度与判别力都不变；
        · `must_succeed` **只在 `tax.is_write_case(case)` 为真时**要求（写面已退役的实例
          不再有写断言可要求；写面若回来，这一档自动重新生效）；
        · **新增 fail-closed**：退役实例（`skip_reason` 非空）的**机器可判字段**里
          **不得**残留任何已解绑写工具 / 写 action ⇒「退役即放宽」这条路径是关着的
          （谁把 `product_manage` 之类的写声明留在退役用例里，这里先红）。

        ⚠️ **如实登记（未机械化的部分）**：本判据按**本类实例**施加，不做全库扫描 ——
        全库扫会命中 `OR-006`（**#5247 之前**因"缺可全流转的测试订单"退役的用例，其
        `expectations` / `must_succeed` 仍是 `order_manage` 的写声明）。它是**存量遗留**
        （退役早于 #5247、退役理由与写能力无关），归它的追踪单处理，不在本实例锁的口径内
        —— 不把它写成本类的红/绿，也不因此放宽本类的判据。
        """
        case = self._real_cases()[cid]
        specs = [s for s in (case.get("precondition") or [])
                 if isinstance(s, dict)
                 and s.get("type") == tax.SELF_TARGET_PRECONDITION_TYPE]
        assert specs, f"{cid} 的建品前置声明消失了（基线格被拆掉 = 判据放宽）"
        spec = specs[0]
        assert spec.get("expect") == 0, f"{cid} 的 `expect: 0` 被改掉（放宽基线格）：{spec}"
        assert int(spec.get("max_growth", 0)) >= 1, f"{cid} 的 max_growth 仍 <1：{spec}"
        assert case.get("namespaces"), f"{cid} 的 namespaces 声明消失"
        assert case.get("expectations"), f"{cid} 的 expectations 消失"
        if tax.is_write_case(case):
            assert case.get("must_succeed"), (
                f"{cid} 的 expectations 里仍有写期望，却把 must_succeed 删空了"
                "（写面的效果层断言不许单独消失）")
        assert any(s.get("type") == "product_remove"
                   for s in (case.get("pre_clean") or [])
                   if isinstance(s, dict)), f"{cid} 的自清理声明消失"
        if str(case.get("skip_reason") or "").strip():
            leaked = self._unbound_write_leaks(case)
            assert leaked == [], (
                f"{cid} 已退役（#5247 B 端只读化），但机器可判字段里仍残留已解绑的写工具/写 "
                f"action：{leaked} —— 退役用例不得留下指向已下线能力的死引用"
                f"（字段快照：{ {f: case.get(f) for f in self.MACHINE_FIELDS} }）")

    def _unbound_write_leaks(self, case: dict) -> list:
        """退役实例的**机器可判字段**里，指向已解绑写工具/写 action 的残留（去重排序）。"""
        blob = [case.get(field) for field in self.MACHINE_FIELDS]
        return sorted({tok for value in blob
                       for tok in self.UNBOUND_WRITE_TOKENS if tok in str(value)})

    def test_retired_instance_write_leak_guard_has_teeth(self):
        """**红证（注入式）**：给退役实例塞回已解绑的写工具声明 ⇒ 上面那条 fail-closed 必报出。

        负控 ①：当前形态零残留（判据不是"永远红"的噪音）；
        负控 ②：`data_checks` / `merge_log` 里的**历史留档**不算残留 —— 那里逐字保留了改判前
        的口径，是证据而不是断言；把留档算成残留会把"如实登记"判成违规（假红）。
        """
        base = dict(self._real_cases()["PR-008"])
        assert self._unbound_write_leaks(base) == [], self._unbound_write_leaks(base)
        relapsed = dict(base, expectations=[{"tool": "product_manage",
                                             "args": {"action": "create"}}])
        assert self._unbound_write_leaks(relapsed) == ["product_manage"], relapsed
        archived = dict(base,
                        data_checks=["（退役留档）原 product_manage(action=create) 口径，不再生效"])
        assert self._unbound_write_leaks(archived) == [], archived

    # ── 单一真相源（防双源漂移）──────────────────────────────────────────────
    def test_self_target_type_and_default_match_runner_source(self):
        """类型名与缺省容差必须与 runner 同源（任一侧改了而另一侧没跟上即红）。

        直接读 `tests/agent_eval/local_runner.py` 的源码（同 `test_machine_scored_marker_
        matches_runner_source` 的做法）：判据类型必须在 `_PRECONDITION_TYPES` 里，
        缺省容差必须是 `_PRECONDITION_NO_DRIFT` 的字面值。
        """
        runner = (REPO_ROOT / "tests" / "agent_eval" / "local_runner.py").read_text(
            encoding="utf-8")
        anchor = "_PRECONDITION_TYPES: dict = {"
        assert anchor in runner, (
            "runner 的前置类型表锚点消失（源码已改）—— 请同步 assertion_taxonomy："
            f"按 {anchor!r} 检索"
        )
        body = runner[runner.index(anchor): runner.index(anchor) + 2000]
        assert f'"{tax.SELF_TARGET_PRECONDITION_TYPE}"' in body, (
            f"静态判据用的类型 {tax.SELF_TARGET_PRECONDITION_TYPE!r} 不在 runner 的 "
            f"`_PRECONDITION_TYPES` 里 ⇒ 该前置在运行期会被判「未知 type、静默跳过」"
        )
        no_drift = "_PRECONDITION_NO_DRIFT"
        assert f"{no_drift} = {tax.PRECONDITION_NO_DRIFT}" in runner, (
            f"runner 的缺省容差不再是 {tax.PRECONDITION_NO_DRIFT} ⇒ 静态判据与运行期漂移"
            f"判据已漂移（按 {no_drift!r} 检索）"
        )


class TestReferenceFreshness:
    """规则 g：`path:NNN` 行号引用必须对 `origin/main` 命中（#3787 的机器化）。"""

    def test_out_of_range_line_is_blocked(self):
        """红证：行号越界（该行**不存在**）⇒ 阻塞。"""
        refs = tax.find_path_line_refs("见 `tests/agent_eval/local_runner.py:999999` 的说明")
        assert refs and refs[0]["line"] == 999999
        res = tax.check_reference_freshness(
            refs, lambda path: ["line"] * 100 if path.endswith("local_runner.py") else None)
        assert res["blocking"], f"行号越界未被判阻塞：{res}"

    def test_missing_file_is_blocked(self):
        """红证：引用了一个**不存在**的文件 ⇒ 阻塞。"""
        refs = tax.find_path_line_refs("见 `no/such/file.py:10` 的实现")
        res = tax.check_reference_freshness(refs, lambda path: None)
        assert res["blocking"], f"文件不存在未被判阻塞：{res}"

    def test_symbol_missing_from_whole_file_is_blocked(self):
        """红证：行号在范围内，但引用的**符号在该文件里完全不存在** ⇒ 阻塞。"""
        refs = tax.find_path_line_refs("见 `a/b.py:5` 的 `totally_absent_symbol`")
        res = tax.check_reference_freshness(refs, lambda path: ["x = 1"] * 50)
        assert res["blocking"], f"符号不存在未被判阻塞：{res}"

    def test_line_drift_is_warning_not_blocking(self):
        """行号漂移（符号在文件别处）⇒ **警告**（可行动：换符号锚点），不阻塞。"""
        lines = ["def other() -> None:"] * 10 + ["def _target_symbol() -> None:"] + ["pass"] * 40
        refs = tax.find_path_line_refs("见 `a/b.py:2` 的 `_target_symbol`")
        res = tax.check_reference_freshness(refs, lambda path: lines)
        assert not res["blocking"], f"行号漂移被误判阻塞：{res}"
        assert res["warnings"], f"行号漂移应报警告：{res}"

    def test_fresh_reference_passes(self):
        """引用新鲜（符号就在该行附近）⇒ 无阻塞、无警告。"""
        lines = ["x = 1", "x = 2", "def _target_symbol() -> None:", "    pass"] + ["y"] * 40
        refs = tax.find_path_line_refs("见 `a/b.py:3` 的 `_target_symbol`")
        res = tax.check_reference_freshness(refs, lambda path: lines)
        assert res == {"blocking": [], "warnings": []}, f"新鲜引用被误判：{res}"

    def test_bare_line_number_without_symbol_is_not_blocked(self):
        """**防误伤**：只写 `path:NNN`（无符号）且行号合法 ⇒ 不阻塞、不警告。

        仓库里大量正当的 `path:NNN`（如 aftersales.yml 引 `local_runner.py:2000`）
        不能因为「没写符号」被判违规。
        """
        refs = tax.find_path_line_refs("取工单引用走 `local_runner.py:2000`（只认 payload 里的 id）")
        res = tax.check_reference_freshness(refs, lambda path: ["x"] * 5000)
        assert res == {"blocking": [], "warnings": []}, f"合法裸行号被误判：{res}"

    def test_known_stale_refs_from_3787_are_flagged(self):
        """红证夹具取自 `#3787` 的**过期指引形态**（§16.5 → 实际在 §16.7）。

        `#3787` 记的 5 处是「文档指向了错误的节号」，形态 = 引用的**符号/锚点在该处不存在**。
        这里用同形态夹具（引用一个文件里根本不存在的符号）证明判据会红。
        """
        refs = tax.find_path_line_refs(
            "见 `docs/testing/eval-environments.md:86` 的 `nonexistent_anchor_3787`")
        res = tax.check_reference_freshness(
            refs, lambda path: ["# 文档"] * 200 if path.endswith(".md") else None)
        assert res["blocking"], f"#3787 同形态过期引用未被判阻塞：{res}"

    def test_gate_scans_only_new_or_changed_lines(self):
        """只扫**本次新增/改动行** —— 不把存量过期引用算到本 PR 头上。"""
        import importlib.util
        import inspect
        spec = importlib.util.spec_from_file_location("case_trust_gate", GATE)
        gate = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(gate)
        src = inspect.getsource(gate.check_reference_freshness_in_diff)
        assert "old_lines" in src and "continue" in src, (
            "规则 G 未做「只扫新增行」过滤 —— 会把存量过期引用算到无关 PR 头上（假红）"
        )

    def test_evidence_archive_is_exempt_from_ref_freshness(self, tmp_path, monkeypatch):
        """规则 G 的**证据面豁免**（issue #6186）：`acceptance/**` 的行号是**运行时刻的快照**。

        病根（PR #6184 实证）：把当日全部验收承载体入仓（132 个文件，只新增 `acceptance/**`）⇒
        CI 的 Case Trust Gate 判红一片 `CASE-TRUST-STALE-LINE-REF`（`OrderController.java:239` /
        `page.tsx:2349` / `SecurityTokenFilter.java:104` 行号漂移 …）。那些引用是**采集当时的快照**，
        要求它们"今天仍在 origin/main 命中"等于要求证据**随代码漂移被改写** = 篡改记录。

        🔴 **两侧夹住**（缺任一条都不算修好）：
          ① **豁免面**（`acceptance/` 前缀）里的过期引用 ⇒ **不进判定**；
          ② **非豁免面**（同一次调用里的普通 `.md`）的同一条引用 ⇒ **照旧**进判定 ⇒ 证明豁免没有把真判据一起吞掉；
          ③ 豁免面文件仍出现在 `scanned_files` 里（**可见的登记**，不是静默丢弃）。
        """
        gate = _gate_module()
        monkeypatch.setattr(gate, "REPO_ROOT", tmp_path)
        monkeypatch.setattr(gate, "_ORIGIN_LINES_CACHE", {})

        body = "见 `probe_target_6186.py:4242` 处的实现（快照，不要求今天仍命中）\n"
        ev_rel = "acceptance/2026-10-03/probe-evidence-6186.md"
        other_rel = "docs/probe-other-6186.md"
        for rel in (ev_rel, other_rel):
            pth = tmp_path / rel
            pth.parent.mkdir(parents=True, exist_ok=True)
            pth.write_text(body, encoding="utf-8")

        res = gate.check_reference_freshness_in_diff([ev_rel, other_rel], base="origin/main")

        assert ev_rel in res["scanned_files"] and other_rel in res["scanned_files"], (
            f"两个文件都应被登记为 scanned（豁免必须是**可见的登记**，不是静默丢弃）：{res['scanned_files']}")
        assert res["ref_count"] == 1, (
            "证据面豁免未生效（应为 1：只有非豁免面那条进判定）或被放宽成"
            f"吞真判据（应为 1）：ref_count={res['ref_count']}")

    def test_binary_file_in_diff_does_not_crash_the_gate(self, tmp_path, monkeypatch):
        """红证（issue #4210）：改动集含**二进制文件** ⇒ 规则 G 不得崩溃，且必须**显式登记跳过**。

        病根：`check_reference_freshness_in_diff` 对每个改动文件无条件 `read_text(encoding="utf-8")`。
        本仓的视觉回归基线就是 PNG（**UI 一改就必须更新**）⇒ `UnicodeDecodeError`
        ⇒ 整个 Case Trust Gate 以 **crash** 报红：规则 G **事实上没跑**，却把合法 PR 拦下
        （既是**假红**，又让判据在「改动集含二进制」这一整类 PR 上失效）。
        实证载体：PR #4209（米宝主页改版只更新了截图基线，业务断言全绿，本 gate 9s 内崩溃）。

        判据三条（缺任一条都不算修好）：
          ① 不抛异常；
          ② 二进制文件进 `skipped_binary`（**登记**，不是静默跳过 —— 「没跑」必须长得像「没跑」）；
          ③ 跳过**只作用于不可解码的文件**：同一次调用里的**文本**文件仍照旧进入判定管线
             （`ref_count ≥ 1` 且该文本文件不在 `skipped_binary` 里 ⇒ 跳过没有把真判据一起吞掉）。

        夹具用**真实存在**的路径、并带 `@<sha>` 限定（`scripts/drift_audit.py:5@d5bca241`）：
        本用例要证的是「文本文件的引用**进入了判定管线**」，不是「这条引用悬空」；写悬空或
        未限定的 `path:NNN` 字面量会凭空给 drift_audit 的 ref-freshness 添一条新漂移
        （那是**另一条**判据，不该被本红证污染）。`@<sha>` 是 dev-flow §16.7『引用纪律』
        给「活跃文件里的行号」规定的合法形态。
        隔离 `REPO_ROOT` 后路径解析必然失败 ⇒ 该引用必然落入 blocking 集，故**判别性断言**
        是「它进来了」（`ref_count`），blocking 只作辅证。
        """
        gate = _gate_module()
        # 隔离到 tmp_path：不写仓库树、不依赖任何真实二进制资产（并发安全、可复跑）
        monkeypatch.setattr(gate, "REPO_ROOT", tmp_path)
        monkeypatch.setattr(gate, "_ORIGIN_LINES_CACHE", {})

        bin_rel = "assets/probe_binary_4210.png"
        bin_path = tmp_path / bin_rel
        bin_path.parent.mkdir(parents=True, exist_ok=True)
        bin_path.write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01")

        text_rel = "notes/probe_4210.md"
        text_path = tmp_path / text_rel
        text_path.parent.mkdir(parents=True, exist_ok=True)
        text_path.write_text("见 `scripts/drift_audit.py:5@d5bca241` 的实现\n", encoding="utf-8")

        res = gate.check_reference_freshness_in_diff([bin_rel, text_rel], base="origin/main")

        assert res.get("skipped_binary") == [bin_rel], (
            f"二进制文件未被登记为跳过（要么崩溃、要么静默跳过）：{res.get('skipped_binary')}")
        assert text_rel not in res["skipped_binary"], (
            f"文本文件被误判为二进制而跳过 —— 跳过面过宽，会连真判据一起吞：{res}")
        assert res["ref_count"] >= 1, (
            f"文本文件的 `path:NNN` 引用没进入判定管线 ⇒ 跳过把真判据一起吞掉了（假绿）：{res}")
        assert res["blocking"], (
            f"进入管线的引用未被判定（隔离 root 下解析必然失败 ⇒ 应落入 blocking）：{res}")


# ══════════════════════════════════════════════════════════════════════════════
# 二、判据不得宽到误伤（假红侧）
# ══════════════════════════════════════════════════════════════════════════════

class TestNoFalsePositivesOnCorrectShapes:
    """假红与假绿同属「断言可信度」缺陷 —— 判据必须对**正确形态**保持沉默。

    ⚠️ 本类夹具的写工具槽已**重新锚定**（#5247，用户裁定 2026-09-23「B 端生意管家只读化」）：
    原用的 `customer_manage(action=add_tag)` / `sku_update` / `order_manage` 都不再是
    **可达写工具**（前者写 action 已从源码删除，后两者已从 B 端全部 skill 解绑）⇒
    「写/读」两侧的判别力都会落空（负例断言变恒真、正例断言变空跑）。
    现行锚点：整工具写 ⇒ `order_create`（C 端；#5302 收口后「部分写」档已无成员）。
    **缺陷形态一字未动**（只换工具名与其直接相关的散文措辞）。
    """

    def test_read_action_is_not_write(self):
        """`notification_manage(action=list)` 是**读**，不得被当写用例（禁用宽正则的实证）。

        🔴 **#5302 改判（口径，不是放宽）**：原措辞是「改用仍留在 `WRITE_TOOL_ACTIONS` 里的
        `notification_manage`：`list` 在 `read_only_actions` 里 ⇒ 判读；`mark_read` 在写集合里
        ⇒ 判写」——该表现已**归零**（settings 域收口），本条的判读走的是
        「**不在任何写表 ⇒ 非写**」兜底。判据仍然真实且必要：宽正则（`.*manage.*`）
        会把它误判成写用例，实代价与改前一样。
        action 级分支（表内按 action 分读写）的判别力由
        `test_action_level_write_branch_still_discriminates`（注入式自证）承担。
        """
        case = {
            "id": "FAKE-CU-900", "title": "（注入夹具）通知列表查询",
            "expectations": [{"tool": "notification_manage", "args": {"action": "list"}}],
            "data_checks": ["返回通知列表"],
            "persona": "mibao",
        }
        assert not tax.is_write_case(case), (
            "notification_manage(action=list) 被误判为写用例 —— 宽正则会误伤读用例"
        )
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-NO-EFFECT-ASSERTION" not in codes(v)
        assert "CASE-TRUST-NO-SELF-CLEAN" not in codes(v)

    def test_read_only_action_list_variants(self):
        """各工具的 `read_only_actions` 一律不得被当写（逐工具枚举的回归锁）。

        🔴 **#5302 改判（口径，不是放宽）**：`WRITE_TOOL_ACTIONS` 已**归零**（settings 域收口
        ⇒ 不再有"部分写"工具）⇒ 本清单**全部**走「不在任何写表 ⇒ 非写」兜底，
        含原来自陈"承重"的 `notification_manage` / `settings_manage`（它们现在是**整工具只读**）。
        判据仍然必要：宽正则（`.*manage.*`）会把只读工具误判成写用例，代价与改前一样。
        action 级分支的判别力另由 `test_action_level_write_branch_still_discriminates`
        （注入式自证）承担 —— 不在本清单里假装覆盖。
        """
        read_shapes = [
            # ── #5302 起：**整工具只读**（写 action 已从源码删除；原为"部分写"档的最后两个）──
            ("notification_manage", "list"), ("notification_manage", "unread_count"),
            ("settings_manage", "get_settings"), ("settings_manage", "get_ai_config"),
            ("settings_manage", "login_logs"),
            # ── 整工具只读（写 action 已从源码删除 / 整条移出写表，#5247）──
            ("customer_manage", "list"), ("customer_manage", "detail"),
            ("customer_manage", "list_tags"),
            ("after_sales_manage", "list"), ("after_sales_manage", "detail"),
            ("employee_manage", "list"), ("finance_api", "get_summary"),
            ("finance_api", "get_transactions"), ("inventory_manage", "query"),
            ("processing_item_manage", "list_categories"),
            ("role_manage", "list_permissions"), ("session_manage", "monitor"),
            ("category_manage", "tree"),
            # ── 从来就不是写工具的只读工具 ──
            ("product_search", ""), ("order_query", ""), ("curtain_calc", ""),
        ]
        wrongly_write = [(t, a) for t, a in read_shapes if tax.is_write_expectation(t, {"action": a})]
        assert not wrongly_write, f"这些读形态被误判为写：{wrongly_write}"

    def test_action_level_write_branch_still_discriminates(self, monkeypatch):
        """**注入式自证（#5302 新增）**：`WRITE_TOOL_ACTIONS` 归零后，action 级分支仍必须分得清读写。

        为什么必须补这一条：归零让「真值夹具体」整体消失（**没有任何工具**属"部分写"档）
        ⇒ 若不补注入式自证，`is_write_expectation` 的 action 分支就再无任何判据覆盖它 ——
        判据自己选择沉默（本仓明令禁止的形态）。
        用合成的"部分写"工具（临时填 `WRITE_TOOL_ACTIONS`，不依赖任何真实工具）钉住三分支：
          · action ∈ 写集合 ⇒ **写**；
          · action ∈ 读集合（不在写集合）⇒ **读**；
          · **缺 action ⇒ 保守判写**（宁可多要求一条效果层断言，也不放过真写用例）。
        红证：把 `is_write_expectation` 的 action 分支删掉（改成"在表里就判写"）⇒ 第二条立刻红。
        """
        monkeypatch.setitem(tax.WRITE_TOOL_ACTIONS, "zzz_partial_write",
                            frozenset({"write_x"}))
        assert tax.is_write_expectation("zzz_partial_write", {"action": "write_x"}) is True
        assert tax.is_write_expectation("zzz_partial_write", {"action": "read_y"}) is False
        assert tax.is_write_expectation("zzz_partial_write", {}) is True, (
            "缺 action 时必须**保守判写** —— 否则「部分写」工具的裸期望会被当读用例放行")
        # 补一个负控：不在表里的工具**任何** action 都判读（兜底分支不得被上面的注入污染）
        assert tax.is_write_expectation("zzz_not_in_table", {"action": "write_x"}) is False

    def test_correct_write_shape_passes(self):
        """正确形态（写 + must_succeed + pre_clean + 可解析目标）必须**全绿**。

        ⚠️ 写工具槽已**重新锚定**（#5247；#5302 收口时统一到 `order_create`）：
        `customer_manage(action=add_tag)` 的写 action 已从源码删除 ⇒ 换成**当前可达**的
        整工具写工具 `order_create`；`must_succeed` 同步。缺陷/正确形态的其余字段
        （`pre_clean` 的不可变标识定位、`precondition`、`persona`）一字未动。
        """
        case = {
            "id": "FAKE-PR-998", "title": "（注入夹具）正确写用例",
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            # precondition 是规则 f 的正当要求（写/多轮用例必须自断言前置），
            # 不是「为了变绿而加」—— 缺它不是本夹具的缺陷形态。
            "precondition": "库里存在手机号 13800138000 的客户，且未挂 VIP2 标签",
            "pre_clean": [{"type": "customer_tag_remove",
                           "customer_keyword": "13800138000", "tag_name": "VIP2"}],
            "persona": "mibao",
        }
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert v == [], f"正确形态被误伤（假红）：{v}"

    def test_namespace_only_is_accepted_but_downgraded(self):
        """`namespaces` 是**弱证据**：放行（不阻塞）但证据等级必须如实显示为弱。"""
        case = {
            "id": "FAKE-PR-997", "title": "（注入夹具）只有 namespaces",
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "namespaces": ["product:遮光窗帘"],
            "precondition": "库里存在「遮光窗帘」商品（评测前置）",
            "persona": "mibao",
        }
        assert tax.self_clean_evidence(case) == "namespaces"
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-NO-SELF-CLEAN" not in codes(v), (
            "声明了 namespaces 仍被判无自清理 —— 会与并行互斥方案冲突"
        )

    def test_forbidden_text_with_behavior_assertion_passes(self):
        """`forbidden_text` + 行为断言 ⇒ 允许（**不得**写成「凡用 forbidden_text 一律阻塞」）。"""
        case = {
            "id": "FAKE-PR-996", "title": "（注入夹具）禁令 + 效果层断言",
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "pre_clean": [{"type": "product_dedupe", "product_keyword": "遮光窗帘"}],
            "precondition": "库里存在一个已确认且含加工项的订单",
            "forbidden_text": ["无法生成加工单"],
            "persona": "mibao",
        }
        assert tax.uses_forbidden_text(case)
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-FORBIDDEN-TEXT-SOLE" not in codes(v), (
            "禁令 + 行为断言被误伤 —— 规则 c 必须允许正确用法"
        )

    def test_forbidden_text_round_scoped_passes(self):
        """已**轮次作用域**的禁令 ⇒ 允许（并发包在 runner 侧新增的能力）。"""
        case = {
            "id": "FAKE-PR-995", "title": "（注入夹具）轮次作用域禁令",
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "pre_clean": [{"type": "product_dedupe", "product_keyword": "遮光窗帘"}],
            "precondition": "库里存在一个已确认且含加工项的订单",
            "forbidden_text": [{"text": "无法生成加工单", "rounds": [2, 3]}],
            "persona": "mibao",
        }
        raw = ('  - id: FAKE-PR-995\n'
               '    forbidden_text:\n'
               '      # 轮次作用域：只在 R2/R3 生效（R1 良性措辞不算违规）\n'
               '      - text: "无法生成加工单"\n'
               '        rounds: [2, 3]\n')
        assert tax.forbidden_text_is_round_scoped(raw), "轮次作用域标注未被识别"
        v = tax.judge_case(case, catalog=_seed_catalog(), raw_text=raw)
        assert "CASE-TRUST-FORBIDDEN-TEXT-SOLE" not in codes(v)

    def test_concurrent_fix_shapes_pass(self):
        """**上游修复形态必须放行**（#3832/#3833 落地后的真实形态，2026-09-15 实测）。

        为什么单列：本门禁先合并会校验另一包的 PR。若判据把**正确修复**判红，
        就变成「门禁自己成了 blocker」（假红）。故把两个真实修复形态钉成回归用例：

        · `CU-003`（#3832）：`pre_clean.tag_name` 改为种子真有的 `VIP2`（不再悬空）；
        · `PG-013`（#3833）：① 新增 `pre_clean: [{type: processing_order_reset, order_no: …}]`
          （复位前置）；② `forbidden_text` 部分条目改为**轮次作用域**形态
          （`{round: 2, any_of: [...]}`）—— 轮次作用域已落地 ⇒ 规则 c 必须放行。

        ⚠️ 两条上游修复形态的写工具槽均已**重新锚定**（#5247 + #5302 收口）：
        CU-003 的 `customer_manage(action=add_tag)`（写 action 已从源码删除）与 PG-013 的
        `order_manage`（已从 B 端解绑 ⇒ 幽灵写工具）⇒ 两条**统一**换成**当前可达**的
        整工具写工具 `order_create`（`WRITE_TOOLS` 成员）。原来的 action 级锚点
        （`notification_manage(mark_read)`）随 #5302 收口消失（该工具已整条只读）。
        若不换锚点，这两条 `assert v == []` 会**恒真**（写规则压根不再命中）——
        本测试原本要证的「正确修复形态不被误伤」就没了判别力。
        （`persona` 保持 `"mibao"`：`CASE-TRUST-SINGLE-LEG-NO-PERSONA` 只在 persona 缺省时
        命中，与取值无关 —— 实证见本文件 PG-013 夹具的长期形态。）
        """
        cat = _seed_catalog()
        # CU-003 修复形态：标签名对 + pre_clean 在 + 效果层断言在
        cu003 = {
            "id": "CU-003", "title": "给客户打标签",
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "precondition": "库里存在手机号 13800138000 的客户",
            "pre_clean": [{"type": "customer_tag_remove", "customer_keyword": "13800138000",
                           "tag_name": "VIP2"}],
            "persona": "mibao",
        }
        v = tax.judge_case(cu003, catalog=cat)
        assert v == [], f"CU-003 的**上游修复形态**被误伤（这会让本门禁挡住 #3832）：{v}"

        # PG-013 修复形态：processing_order_reset 自清理 + 轮次作用域禁令
        pg013_raw = (
            '  - id: PG-013\n'
            '    forbidden_text:\n'
            '      - "暂不支持"\n'
            '      - round: 2\n'
            '        any_of: ["无加工项", "无法生成加工单"]\n'
        )
        pg013 = {
            "id": "PG-013", "title": "生意管家加工单 LLM 行为",
            "expectations": [{"tool": "order_query"}, {"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "precondition": "库里存在订单 EVAL-MB-ORD-0002（已确认且含加工项）",
            "pre_clean": [{"type": "processing_order_reset",
                           "order_no": "EVAL-MB-ORD-0002"}],
            "forbidden_text": ["暂不支持", {"round": 2, "any_of": ["无加工项"]}],
            "persona": "mibao",
        }
        v = tax.judge_case(pg013, catalog=cat, raw_text=pg013_raw)
        assert v == [], f"PG-013 的**上游修复形态**被误伤（这会让本门禁挡住 #3833）：{v}"

    def test_unknown_new_preclean_type_is_not_blocked(self):
        """并发包**新增**的 pre_clean 类型不得被当成「目标不可解析」判红。

        为什么：`processing_order_reset` 这类新类型静态侧尚无映射 —— 那属**未实装**
        （登记在清单里），不是「用例写错了」。把「实现领先于门禁」判红 = 假红。
        """
        case = {
            "id": "FAKE-PG-900", "title": "（注入夹具）新 pre_clean 类型",
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "pre_clean": [{"type": "brand_new_type_shipped_by_another_pr", "x": "y"}],
            "persona": "mibao",
        }
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-PRECLEAN-TARGET-UNRESOLVABLE" not in codes(v), (
            f"新类型被当成目标不可解析判红：{v}"
        )

    def test_marked_single_leg_passes(self):
        """单端用例**已标注** persona ⇒ 不报（规则 d 只要求标注存在）。"""
        case = fixture_single_leg_unmarked()
        case["persona"] = "xiaobu"
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-SINGLE-LEG-NO-PERSONA" not in codes(v)

    def test_dual_leg_case_is_not_required_to_annotate(self):
        """双端用例（工具集不 ⊆ 米宝）不得被要求标注（有意不做的口径）。"""
        case = {
            "id": "FAKE-OR-900", "title": "（注入夹具）双端订单查询",
            "expectations": [{"tool": "order_query"}],
            "data_checks": ["列表含订单号"],
            "persona": "",
        }
        assert not tax.is_single_leg_by_toolset(case)
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-SINGLE-LEG-NO-PERSONA" not in codes(v)

    def test_shared_tool_case_is_not_required_to_annotate(self):
        """**共享工具**用例（工具集两端都跑得动）不得被判成单端（#4356）。

        红证：改前 `judge_case(fixture_shared_tool_unmarked())` 报
        `CASE-TRUST-SINGLE-LEG-NO-PERSONA`（假阳性）⇒ 照它反推 `persona: xiaobu`
        会把真实生意管家用例静默移出生意管家腿。
        """
        case = fixture_shared_tool_unmarked()
        assert not tax.is_single_leg_by_toolset(case), (
            "共享工具用例被判成「只能跑米宝」—— 前提「双端工具集不相交」为假（#4356）"
        )
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-SINGLE-LEG-NO-PERSONA" not in codes(v), (
            f"共享工具用例被要求标注 persona（假阳性）：{v}"
        )

    def test_negated_expectation_is_not_a_capability_requirement(self):
        """否定式期望（「X 未被调用」）**不构成能力要求** ⇒ 不得据此判单端（#4356）。

        红证：字典形态的 `{"tool": "curtain_calc 未被调用"}` 会被分支提取器读成
        `curtain_calc`（能力要求）⇒ 若不过滤否定式，该形态在收紧后**新引入**假阳性。
        口径与 `eval_case_filter.is_positive_case` 一致：否定式不构成覆盖/能力证据。
        """
        case = {
            "id": "FAKE-NEG-900", "title": "（注入夹具）否定式期望",
            "expectations": [{"tool": "curtain_calc 未被调用"}],
            "data_checks": ["未调用算料工具"],
            "persona": "",
        }
        assert not tax.is_single_leg_by_toolset(case)
        v = tax.judge_case(case, catalog=_seed_catalog())
        assert "CASE-TRUST-SINGLE-LEG-NO-PERSONA" not in codes(v)


# ══════════════════════════════════════════════════════════════════════════════
# 三、退化守卫（防止判据变成恒真 / 恒假）
# ══════════════════════════════════════════════════════════════════════════════

class TestDegenerateGuardRails:
    def test_write_tool_sets_non_empty(self):
        assert tax.WRITE_TOOLS, "写工具集合为空 ⇒ 所有写用例漏判（门禁空壳）"
        # ⚠️ 下界**随事实收缩**（不是「放宽阈值」）：B 端只读化（#5247，2026-09-23）后 6 个
        # B 端写工具整体解绑（两侧工具集都不可达）、`customer_manage` 等 9 个工具的写 action
        # 从源码删除、#5302 又收掉 settings 域两把 ⇒ 写工具面只剩 C 端两个
        # （`order_create` / `aftersale_create`）。此处守的是**不得被削成空集/单元素**：
        # 真实只剩 2 个 ⇒ 下界 = 事实（`>= 2`）。
        # **再砍任何一个写工具都必须同时改这条下界 + 说明**（连同上面那段重锚口径注释）。
        assert len(tax.WRITE_TOOLS) >= 2, (
            f"写工具集合疑似被削（#5247 + #5302 后真实只剩 C 端两个）：{sorted(tax.WRITE_TOOLS)}"
        )
        # 🔴 **#5302 改判（不是放宽）**：`WRITE_TOOL_ACTIONS`（「部分 action 是写」档）**归零** ——
        # settings 域收口把最后两个成员（`notification_manage` / `settings_manage`）也收窄为只读。
        # 归零是**事实读数**，故断言它为空（而非旧的 `>= 2`）：一旦重新引入"部分写"工具，
        # 本断言立刻红 ⇒ 必须同时把分类表填回 + 重估 action 级夹具锚点 +
        # 检查 `test_action_level_write_branch_still_discriminates`（那条注入式自证是现下
        # action 级分支的**唯一**判据面，见 `test_read_only_action_list_variants` 的说明）。
        # 🔴 **#7040 改判（2026-10-16，不是放宽）**：`WRITE_TOOL_ACTIONS` **重新填回 1 条**
        # （`notification_manage` —— 用户裁定「变更 ✅ 必须支持」⇒ `mark_read` / `read_all`
        # 接回，`list` / `unread_count` 仍是只读 action ⇒ 它正是本表语义那一档）。
        # 断言形态从「等于空集」改为**与源码互补的现算相等**（更强，不是更松）：
        # 表里每一项的写 action 集必须 == 该工具 `VALID_ACTIONS` − `read_only_actions`；
        # 反向也判（源码里新出现的"部分写"工具若没登记 ⇒ 红）。
        # ⇒ 这一条同时取代了旧的"归零即红"哨兵：表被清空（哪怕源码没变）也会红。
        _declared = _partial_write_tools_from_source()
        assert _declared, (
            "源码里没有解析出任何「部分写」工具 ⇒ 本对账空跑（解析口径漂移？）—— fail-closed"
        )
        assert set(tax.WRITE_TOOL_ACTIONS) <= set(_declared), (
            "WRITE_TOOL_ACTIONS 里有**陈旧条目**（源码里已不是「部分写」形态）："
            f"{sorted(set(tax.WRITE_TOOL_ACTIONS) - set(_declared))}"
        )
        _unregistered = set(_declared) - set(tax.WRITE_TOOL_ACTIONS) - set(tax.WRITE_TOOLS)
        assert not _unregistered, (
            "源码里的「部分写」工具**既不在 WRITE_TOOL_ACTIONS 也不在 WRITE_TOOLS** ⇒ "
            f"含它的用例不会被分类为写用例（门禁静默变空壳）：{sorted(_unregistered)}"
        )
        for tool, write_actions in sorted(tax.WRITE_TOOL_ACTIONS.items()):
            assert write_actions == _declared[tool], (
                f"{tool} 的写 action 集与本表登记不一致：表={sorted(write_actions)} "
                f"源码现算={sorted(_declared[tool])} —— 值必须 == `VALID_ACTIONS` − `read_only_actions`"
            )

    def test_mibao_toolset_truth_loaded(self):
        """生意管家工具集真值必须加载成功（#4356）。

        为什么：收紧后的判据 = 「米宝腿跑得动 ∧ 生意管家腿跑不动」—— 生意管家真值缺失时
        整个判据会退化成旧形态（假阳性回流），而这**不会有任何东西变红**。
        故这里做上界/下界双向守卫：真值非空、规模够、且两端**确实相交**
        （若哪天不再相交，本判据的收紧就成了空操作 ⇒ 必须有人重新评估）。
        """
        assert tax.MIBAO_TOOLSET_SOURCE == "eval_case_filter.mibao_real_toolset"
        assert tax._MIBAO_TOOLS, (
            "生意管家工具集未加载 ⇒ 判据退化成旧形态（共享工具用例重新被判成单端）"
        )
        assert len(tax._MIBAO_TOOLS) >= 25, (
            f"生意管家工具集只解析出 {len(tax._MIBAO_TOOLS)} 个，判据疑似空转"
        )
        shared = set(tax._XIAOBU_TOOLS) & set(tax._MIBAO_TOOLS)
        assert shared, (
            "两端工具集不再相交 ⇒ 「⊆ 米宝 ∧ ⊄ 生意管家」与旧判据等价（收紧成空操作）"
        )

    def test_predicate_never_contradicts_mibao_annotation(self):
        """库级前提守卫：判据声称「只可能是米宝」的用例，不得已标注 `persona: mibao`（#4356）。

        这是把**假前提**变成可红判据：旧判据隐含「生意管家工具集与米宝工具集不相交」，
        而实测两端共享 7 个工具 ⇒ 库内一批 `persona: mibao` 的用例被同一判据判成
        「只可能是米宝」（改前 @74f8d5ff 实测 21 条，含 `OR-008`/`OR-010`）——
        判据与**同库标注**自相矛盾，而规则 d 只查「标注存在」，矛盾永远不变红。
        改后必须为 0（判据与库内标注一致）。
        """
        cases = _gate_module().load_cases_from_dir()
        assert cases, "用例库装载为空 ⇒ 本守卫是空判据"
        bad = sorted(c["id"] for c in cases
                     if tax.is_single_leg_by_toolset(c) and tax.case_persona(c) == "mibao")
        assert not bad, (
            f"判据与库内 `persona: mibao` 标注矛盾（前提「双端工具集不相交」为假）：{bad}"
        )

    def test_predicate_still_flags_real_single_leg_cases(self):
        """判别力未失：真·单端用例（工具集 ⊄ 生意管家）**仍**被判单端（#4356）。

        防「为消账本把判据削成恒假」—— 收紧后现库仍有真阳性（@74f8d5ff 实测 16 条，
        全部已标 `persona: xiaobu`），故给下界守卫。
        """
        cases = _gate_module().load_cases_from_dir()
        singles = [c for c in cases if tax.is_single_leg_by_toolset(c)]
        assert len(singles) >= 10, (
            f"真·单端用例只剩 {len(singles)} 条 —— 判据疑似被削成恒假（账本净缩的假象）"
        )

    def test_write_tool_sets_only_name_reachable_tools(self):
        """**不变式**：写工具集合里的工具必须**真实可达**（issue #4010 / A13）。

        病根：`WRITE_TOOLS` 是**手写枚举**（本模块 header 解释过为什么必须显式枚举、
        不能用宽正则），但它与「工具是否还在」是两个各自维护的清单 ⇒ 工具下线后
        分类表照旧保留 ⇒ 出现**幽灵写工具**。实证：`processing_order_generate` /
        `processing_order_update` 曾在 #3917 下线期滞留本表（#4010 / A13 的立单理由）；
        ⚠️ 两者已按 **#4196** 恢复接入 ⇒ **不再是幽灵**（现为本表的正当成员），
        当前该形态的活例是 `human_handoff`（用户裁定 2026-09-19 退场、注册行已注释、
        类文件仍在）。

        ⚠️ 2026-09-24（#5247，B 端生意管家只读化）：该形态的**新活例**是 6 个已从 B 端解绑的
        写工具（`order_manage` / `product_manage` / `product_update` / `sku_update` /
        `processing_order_generate` / `processing_order_update`）—— 工具类与注册行仍在、
        但两侧工具集都不可达、C 端也没绑定 ⇒ 必须从 `WRITE_TOOLS` 移出（本次已移出，
        故本测试当前为绿）。本文件夹具的写工具锚点按同一口径换成了
        `order_create`（整工具写；「部分写」档在 #5302 收口后已无成员）。

        为什么是静默失效：`WRITE_TOOLS` 只被 `judge_case` 用来判「该用例是不是写用例」——
        多一个永不出现的工具名，既不会报错也不会让任何用例变红，只是把判据从
        「工具真实可达」悄悄变成「曾经可达」。**本表是判据源，不是历史档案。**

        真值来源：`tests/agent_eval/eval_case_filter.py`（零第三方依赖，CI helper job
        与覆盖体检共用）—— `mibao_real_toolset()` 解析生意管家 skill 源码的 `*_TOOLS`，
        `XIAOBU_TOOLS` 是米宝侧真值，二者并集 = `scripts/case_coverage.py::registered_tools()`
        的「两端注册表并集」，也是**用例能断言到的工具全集**。不复制清单（复制 = 双源漂移）。
        """
        from eval_case_filter import XIAOBU_TOOLS, mibao_real_toolset  # noqa: PLC0415

        reachable = set(mibao_real_toolset()) | set(XIAOBU_TOOLS)
        # 上界守卫：解析失效（源码改名/正则漂移）时不得退化成「空集 ⇒ 恒真」
        assert len(reachable) >= 30, f"工具集只解析出 {len(reachable)} 个，判据疑似空转"
        ghosts = sorted(set(tax.WRITE_TOOLS) - reachable)
        assert not ghosts, (
            f"WRITE_TOOLS 里这些工具已不可达（下线/改名后未从分类表移除）：{ghosts}"
        )
        # ⚠️ #5302：`WRITE_TOOL_ACTIONS` 归零 ⇒ 下面这条对空表**恒真**（如实登记）：
        # 它现在的价值是"表一被填回就立刻生效"的**绊线**，不是当下的覆盖面。
        ghost_actions = sorted(set(tax.WRITE_TOOL_ACTIONS) - reachable)
        assert not ghost_actions, f"WRITE_TOOL_ACTIONS 里这些工具已不可达：{ghost_actions}"

    def test_effect_field_set_non_empty(self):
        assert tax.EFFECT_FIELDS, "效果层集合为空 ⇒ 效果层要求恒不满足（恒红）"
        assert len(tax.EFFECT_FIELDS) >= 3
        for f in tax.EFFECT_FIELDS:
            assert tax.EFFECT_FIELD_WHY.get(f), f"效果层字段 {f} 缺「为什么算效果层」的理由"

    def test_every_rule_has_why_and_fix(self):
        """规则表不得有无理由/无修复指引的条目（否则失败信息无法行动）。"""
        bad = [r["code"] for r in tax.RULES
               if not r.get("why") or not r.get("fix") or not r.get("counterexample")]
        assert not bad, f"这些规则缺 why/counterexample/fix：{bad}"

    def test_judge_is_not_constant(self):
        """判据**不得恒真/恒假**：坏夹具必报、好夹具必不报（同一函数两种输出）。"""
        good = {
            "id": "FAKE-OK", "title": "（注入夹具）好用例",
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "precondition": "库里存在客户张三（手机号 13800138000）",
            "pre_clean": [{"type": "customer_tag_remove",
                           "customer_keyword": "13800138000", "tag_name": "VIP2"}],
            "persona": "mibao",
        }
        cat = _seed_catalog()
        assert tax.judge_case(good, catalog=cat) == [], "好夹具被判违规 ⇒ 判据恒真（假红）"
        assert tax.judge_case(fixture_pr_021(), catalog=cat), "坏夹具未判违规 ⇒ 判据恒假（空壳）"

    def test_machine_scored_marker_matches_runner_source(self):
        """机器计分口径必须与 runner 同源（防两处口径漂移 = 本模块存在的核心理由）。

        直接读 `local_runner.py` 的判据源码 —— 任一侧改了而另一侧没跟上即红。
        """
        runner = (REPO_ROOT / "tests" / "agent_eval" / "local_runner.py").read_text(
            encoding="utf-8")
        anchor = "scoring_checks = list(case.expectations or [])"
        assert anchor in runner, (
            "local_runner 的计分断言收口锚点消失（源码已改）—— 请同步 assertion_taxonomy："
            f"按 {anchor!r} 检索"
        )
        seg = runner[runner.index(anchor): runner.index(anchor) + 800]
        for marker in tax.MACHINE_DATA_CHECK_MARKERS:
            assert marker in seg, (
                f"runner 的机器计分判据里找不到 {marker!r} —— 静态口径与运行期口径已漂移"
            )

    def test_xiaobu_toolset_source_is_forwarded_not_copied(self):
        """米宝工具集必须**转发**单一源，不得在本模块复制一份平行清单。"""
        assert tax.XIAOBU_TOOLSET_SOURCE == "eval_case_filter.XIAOBU_TOOLS", (
            "米宝工具集来源变了 —— 复制平行清单会造成双源漂移"
        )
        assert tax._XIAOBU_TOOLS, "米宝工具集未加载 ⇒ 规则 d 静默失效"

    def test_unimplemented_entries_carry_reason_and_need(self):
        """未实装项必须写明**缺什么**（不得留空凑数），且必须带**可执行约束**四字段。

        本次收紧：只有 `why_not` + `needs` 时，「未实装」可以**永久**当借口
        （无追踪号、无到期日、无「怎么算已实装」⇒ 没有任何东西会因此变红）。
        判据本体 = `tax.judge_unimplemented`；逐条红证见 `TestUnimplementedRegistrations`。

        2026-09-26（#4155 撤登记）：清单**可以合法为空** —— 但**空必须是被解释过的**：
        撤掉的码连同依据 + 重启条件落在 `tax.WITHDRAWN_UNIMPLEMENTED` 台帐里
        （判据 = `TestWithdrawnRegistrations`）。⇒ 原来的「为空 ⇒ 直接判红」精确化为
        「为空**且**台帐也没写 ⇒ 判红」，判别力不降（两句都可能红）。
        """
        assert tax.UNIMPLEMENTED or tax.WITHDRAWN_UNIMPLEMENTED, (
            "未实装清单为空**且**撤登记台帐也为空 —— 若确实全部落地 / 全部撤登记，请显式说明："
            "把撤掉的码连同**依据 + 重启条件**写进 `assertion_taxonomy.WITHDRAWN_UNIMPLEMENTED`"
            "（否则「空」无法与「忘了写」区分）"
        )
        for item in tax.UNIMPLEMENTED:
            assert item.get("why_not") and item.get("needs"), f"未实装项缺理由/缺口：{item}"
            missing = [f for f in tax.UNIMPLEMENTED_REQUIRED_FIELDS
                       if item.get(f) in (None, "", [], {})]
            assert not missing, f"未实装项 {item.get('code')} 缺必填字段：{missing}"
            assert item.get("hit_probe") in tax.UNIMPLEMENTED_HIT_PROBES, (
                f"未实装项 {item.get('code')} 的 hit_probe 未注册（无判据的登记 = 僵尸登记）："
                f"{item.get('hit_probe')!r}"
            )

    def test_no_rule_is_registered_as_always_true(self):
        """**红线**：规则表里不得出现「恒真」实装（凑数的空壳规则）。"""
        assert all(r["implemented"] is True for r in tax.RULES), (
            "RULES 里出现 implemented=False 的条目 —— 未实装项必须放 UNIMPLEMENTED，"
            "不得留在 RULES 里当恒真规则"
        )


# ══════════════════════════════════════════════════════════════════════════════
# 四、基线清单与「只许缩短」
# ══════════════════════════════════════════════════════════════════════════════

# ══════════════════════════════════════════════════════════════════════════════
# 散文点名的测试通道必须真实存在（#5196）—— 注入式红证 + 读数不静默
# ══════════════════════════════════════════════════════════════════════════════

class TestProseTestRefChannel:
    """`[backend-contract]` 用例的 `data_checks` 是**散文**（不计分、永不执行，计分通道在
    `traces.tests`）⇒ 它声称的「证据在哪条测试里」此前**没有任何判据**（#5196）。

    口径**有意收窄**（宁可少判也不要假红）：只判「点名的名字解析不到任何真实文件」
    （= 散文声称了一个**不存在**的通道）；「不在 `traces.tests` 里」本身**不**判违规
    —— 实测全库 22 条是合法**跨引用**，一律判违规 = 22 条假红。该子口径落成
    `prose_test_ref_stats` 的**可见读数**。
    """

    def test_named_test_not_in_traces_and_not_in_repo_is_blocked(self):
        """红证 ①：散文点名一个**仓库里根本没有**的测试 ⇒ 判红并点名该名字。"""
        case = fixture_backend_contract_case(data_checks=[
            "判据① 冻结常量：由 GhostChannelTest 逐值断言（**红证** = 改常量即红）",
        ])
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-PROSE-TEST-REF-GHOST" in codes(v), (
            f"散文点名了不存在的测试通道却未被判违规，实际={v}"
        )
        hit = [x for x in v if x["code"] == "CASE-TRUST-PROSE-TEST-REF-GHOST"][0]
        assert "GhostChannelTest" in hit["detail"], f"失败信息必须点名具体名字，实际={hit['detail']}"
        assert hit["fix"], "失败信息必须带「怎么改」"

    def test_trace_file_named_by_prose_must_exist(self):
        """红证 ②：散文点名的名字解析进了 `traces.tests`，但那个 trace 文件**不存在** ⇒ 也红。"""
        case = fixture_backend_contract_case(
            data_checks=["判据②：由 PhantomRealDbTest 真库断言（红证 = 摘掉守卫即红）"],
            traces={"tests": ["backend/admin-api/src/test/java/com/migao/admin/service/"
                              "PhantomRealDbTest.java"],
                    "ci": ["pr-check.yml"], "verifies": []},
        )
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-PROSE-TEST-REF-GHOST" in codes(v), (
            f"`traces.tests` 点名的文件不存在却未被判违规，实际={v}"
        )
        hit = [x for x in v if x["code"] == "CASE-TRUST-PROSE-TEST-REF-GHOST"][0]
        assert "PhantomRealDbTest" in hit["detail"] and "不存在" in hit["detail"], hit["detail"]

    def test_cross_reference_to_a_real_test_is_not_blocked(self):
        """**负控（对照）**：点名**真实存在**的别的用例/套件的测试 ⇒ **不得**判红。

        这就是全库 22 条合法跨引用的口径（「拦截器语义见 PermissionInterceptorTest/DF-007」
        「这两条等价断言落在 tests/unit/pages/orders-new.test.tsx」）—— 判红会逼出
        「删散文」的纸面修复（`migao-dev-flow` §19.1 明令禁止）。
        """
        case = fixture_backend_contract_case(data_checks=[
            "判据①：由 test_migration_immutability.py 逐条断言（判据本体，不新写第二份）",
            "判据②：等价断言落在 test_case_trust_gate.py（跨引用，不是本用例的通道）",
            "判据③：本用例自己的通道 = tests/test_chat.py（在 traces.tests 里）",
        ])
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-PROSE-TEST-REF-GHOST" not in codes(v), (
            f"合法跨引用被误判为幽灵名（假红），实际={v}"
        )
        audit = tax.prose_test_ref_audit(case, REPO_ROOT)
        assert len(audit["cross_refs"]) == 2, f"跨引用必须被识别并计数，实际={audit}"
        assert audit["ghosts"] == [], f"对照组不得有幽灵名，实际={audit['ghosts']}"

    def test_extension_family_typo_is_not_a_ghost(self):
        """**负控**：散文把 `x.test.tsx` 写成 `x.test.ts`（同族扩展名笔误）⇒ **不**判红。

        实测依据：全库唯一一处「幽灵名」就是这类笔误（PR-106）—— 通道是存在的，
        判红会逼出「改措辞消红」的纸面修复。
        """
        case = fixture_backend_contract_case(
            data_checks=["判据①：由 remnants-menu-isomorphic.test.ts 的判据 ① 断言"],
            traces={"tests": ["frontend/admin-web/tests/unit/lib/remnants-menu-isomorphic.test.tsx"],
                    "ci": ["pr-check.yml"], "verifies": []},
        )
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-PROSE-TEST-REF-GHOST" not in codes(v), f"笔误被误判成幽灵名，实际={v}"

    def test_prose_without_any_named_test_is_unjudgeable_not_a_violation(self):
        """**判不了 ≠ 违规 ≠ 通过**：散文没点名任何可识别测试 ⇒ 判据**判不了**，
        必须进「不可判」读数（可见信号），**不得**判违规（那是假红），也**不得**静默当通过。
        """
        case = fixture_backend_contract_case(data_checks=[
            "close/reopen/delete/history 对不存在会话返回 404 SESSION_NOT_FOUND",
        ])
        assert tax.prose_test_refs(case) == [], "本夹具的散文确实没有点名任何测试"
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-PROSE-TEST-REF-GHOST" not in codes(v), f"判不了被当成违规（假红），实际={v}"
        audit = tax.prose_test_ref_audit(case, REPO_ROOT)
        assert audit["judgeable"] is False, "判不了的条目必须自报「判不了」"
        stats = tax.prose_test_ref_stats([case], REPO_ROOT)
        assert stats == {"backend_contract": 1, "judgeable": 0, "unjudgeable": 1,
                         "cross_ref": 0, "ghost": 0}, f"不可判必须进读数，实际={stats}"

    def test_no_repo_root_is_unjudgeable_rather_than_blocked(self):
        """退化守卫：不传 `repo_root` ⇒ **判不了**（不是违规、也不是通过）—— 防「假红」。"""
        case = fixture_backend_contract_case(data_checks=["判据①：由 GhostChannelTest 断言"])
        v = tax.judge_case(case, catalog=_seed_catalog())  # 不传 repo_root
        assert "CASE-TRUST-PROSE-TEST-REF-GHOST" not in codes(v), (
            f"没有索引时把「没去看」判成「不存在」= 假红，实际={v}"
        )
        assert tax.prose_test_ref_audit(case, None)["judgeable"] is False

    def test_non_backend_contract_cases_are_out_of_scope(self):
        """口径边界：本规则只判 `[backend-contract]` 用例（它们才是「散文 = 文档」的那批）。"""
        case = fixture_backend_contract_case(
            skip_reason="runner 计分（非 backend-contract）",
            data_checks=["判据①：由 GhostChannelTest 断言"],
        )
        assert tax.prose_test_refs(case) == []
        v = tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)
        assert "CASE-TRUST-PROSE-TEST-REF-GHOST" not in codes(v), f"面外用例被误判，实际={v}"

    def test_real_library_readout_is_self_consistent_and_ghost_free(self):
        """真库读数（**对照组的原始读数**）：可判 + 不可判 == `[backend-contract]` 总数，
        且收窄口径下幽灵名 = 0 —— 这就是本单落库时的实测规模（写进 PR 报告）。"""
        cases = tax_all_cases()
        stats = tax.prose_test_ref_stats(cases, REPO_ROOT)
        assert stats["backend_contract"] > 0, "判据面为空 ⇒ 本组判据是空断言（面消失）"
        assert stats["judgeable"] > 0, "可判条数为 0 ⇒ 判据在空集上恒真"
        assert stats["judgeable"] + stats["unjudgeable"] == stats["backend_contract"], stats
        assert stats["ghost"] == 0, f"真库出现幽灵名（应被门禁阻塞）：{stats}"

    def test_gate_report_prints_the_unjudgeable_count(self):
        """**不得静默**：门禁报告必须打印「可判 / 不可判」读数（`skip ≠ pass` 同族）。"""
        gate = _gate_module()
        text = gate.render_report([], [], [], set(), list(tax.UNIMPLEMENTED),
                                  prose_refs={"backend_contract": 290, "judgeable": 63,
                                              "unjudgeable": 227, "cross_ref": 22, "ghost": 0})
        assert "不可判 227 条" in text, f"报告没有打印不可判条数（静默）：{text[-800:]}"
        assert "可判 63 条" in text, f"报告没有打印可判条数：{text[-800:]}"
        assert "不得读成通过" in text, "读数必须自陈「不可判 ≠ 通过」"



def tax_all_cases() -> list:
    """真库用例（与门禁同源加载：`case_trust_gate.load_cases_from_dir`）。"""
    gate = _gate_module()
    return gate.load_cases_from_dir()

def _assert_baseline_is_not_a_shell(data: dict) -> None:
    """**单一实现**：基线不得是「空壳」—— 计数全 0 却还有条目 = 派生读数撒谎。

    为什么抽出来：`burn_down.deadline` 要求的是「全清单清零」⇒ **全 0 是合法终态**；
    但「计数全 0 + 事实非空」是**规则失效 / 账本被改坏**的形态，必须判红。
    两条判据同源 ⇒ 抽成一个函数，正向用例与注入式红证**调同一份实现**
    （否则红证只能断言「注入生效了」，测不到那条分支本身 —— 假红证，本仓库明令禁止）。
    """
    counts = data.get("rule_counts") or {}
    if not any(n > 0 for n in counts.values()):
        assert not (data.get("violations") or {}), (
            "基线 rule_counts 全 0 但 violations 非空 —— 派生读数与事实不一致"
            "（要么规则失效（恒绿），要么账本被改坏）"
        )


class TestBaselineDiscipline:
    def test_baseline_exists_and_is_shaped(self):
        assert BASELINE.exists(), (
            f"基线清单缺失：{BASELINE} —— 由 `python3 .github/case_trust_gate.py "
            f"--regen-baseline` 生成"
        )
        data = json.loads(BASELINE.read_text(encoding="utf-8"))
        assert data.get("anchor_sha"), "基线必须锚定 SHA（否则无法回答『锚定哪个 main 读的数』）"
        assert isinstance(data.get("violations"), dict), "violations 必须是 {case_id: [codes]}"
        assert data.get("rule_counts"), "必须给出逐规则计数（存疑时可核对）"
        assert data.get("regenerate_command"), "必须写明重生成命令（别人修好用例后要重生成）"

    def test_baseline_entries_have_known_codes(self):
        data = json.loads(BASELINE.read_text(encoding="utf-8"))
        known = set(tax.RULES_BY_CODE)
        bad = []
        for cid, entry in data["violations"].items():
            for code in (entry.get("codes") if isinstance(entry, dict) else entry):
                if code not in known:
                    bad.append(f"{cid}:{code}")
        assert not bad, f"基线清单里有未知违规码（规则改名后未重生成）：{bad}"

    def test_baseline_is_not_used_to_exempt_all_rules(self):
        """红线：基线不得把某条规则的**全库**用例整体豁免（那等于该规则不存在）。"""
        data = json.loads(BASELINE.read_text(encoding="utf-8"))
        counts = data.get("rule_counts") or {}
        total = data.get("case_total") or 0
        assert total > 0, "基线缺 case_total（无法判断豁免面）"
        all_exempt = [code for code, n in counts.items() if n >= total]
        assert not all_exempt, (
            f"这些规则在基线上的违规数 = 用例总数（规则形同不存在）：{all_exempt}"
        )
        # 判据不得恒绿：至少有一条规则在存量上真的报出了东西。
        # ⚠️ **全清零是合法终态**（`burn_down.deadline` 要求的就是「全清单清零」）——
        # 所以「所有计数都是 0」不能**无条件**判红，否则修完最后一条违规反而红
        # （实测 2026-09-23：清掉 DF-018/ST-003 后本断言红，而门禁本体判 ✅）。
        # 但**空壳**仍必须判红：计数全 0 却还有条目 ⇒ 派生读数撒谎（规则失效或账本不自洽）。
        _assert_baseline_is_not_a_shell(data)

    def test_all_clear_baseline_still_reds_on_a_shell(self):
        """红证（新增）：**全清零**分支不得把「空壳」也放行。

        `test_baseline_is_not_used_to_exempt_all_rules` 现在接受「计数全 0」这一合法终态
        ⇒ 必须证明那条分支**仍然会对空壳判红**，否则这次改动就是把护栏拆了（#4712 同族：
        「为过门禁改判据」的反面 —— 改判据就必须同时补一条能单独让它红的注入）。
        """
        data = json.loads(BASELINE.read_text(encoding="utf-8"))
        assert (data.get("case_total") or 0) > 0, "基线缺 case_total（无法判断豁免面）"

        # ① 注入「空壳」：计数全 0 + 事实非空 ⇒ 判红（这就是「规则失效 / 账本被改坏」的形态）
        shell = {**data, "rule_counts": {k: 0 for k in (data.get("rule_counts") or {})},
                 "violations": {"__INJECTED__": {"codes": ["CASE-TRUST-EMPTY-ASSERTION"]}}}
        with pytest.raises(AssertionError):
            _assert_baseline_is_not_a_shell(shell)

        # ② 反向：全 0 且事实也空 ⇒ 放行（**合法终态**，`burn_down.deadline` 要的就是它）
        _assert_baseline_is_not_a_shell(
            {**data, "rule_counts": {k: 0 for k in (data.get("rule_counts") or {})},
             "violations": {}})

        # ③ 现状（无论全清零还是仍有条目）都必须过 —— 正向对照
        _assert_baseline_is_not_a_shell(data)


# ══════════════════════════════════════════════════════════════════════════════
# 五、门禁脚本外壳（fail-closed + 只判 diff 命中 + 清单只许缩短）
# ══════════════════════════════════════════════════════════════════════════════

class TestGateShell:
    def _gate(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("case_trust_gate", GATE)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    def test_gate_module_exists(self):
        assert GATE.exists(), f"门禁脚本缺失：{GATE}"

    def test_gate_is_fail_closed_on_missing_seed(self):
        """fail-closed：种子真值取不到时必须**报错**，不得静默跳过该条规则。"""
        gate = self._gate()
        with pytest.raises(Exception):
            gate.load_seed_catalog(FIXTURES_DIR / "__不存在__")

    def test_gate_filters_to_changed_case_ids(self):
        """只对**被本次改动命中的用例条目**判（不阻塞存量）。"""
        gate = self._gate()
        cases = [fixture_cu_003(), fixture_pr_021()]
        changed = gate.select_changed_cases(cases, {"PR-021"})
        assert [c["id"] for c in changed] == ["PR-021"], (
            "diff 过滤失效 —— 会把未改动的存量用例也判红"
        )

    def test_gate_reports_new_violation_as_blocking(self):
        """新增用例的违规必须阻塞（不在基线里）。"""
        gate = self._gate()
        violations = tax.judge_case(fixture_pr_021(), catalog=_seed_catalog())
        judged = [{"case_id": "PR-021", "violations": violations}]
        verdict = gate.classify(judged, baseline={"violations": {}})
        assert verdict["blocking"], "新增用例的违规未阻塞 —— 门禁是空壳"
        assert verdict["passed"] == []

    def test_gate_reports_baseline_violation_as_passed(self):
        """存量违规（在基线里）放行 —— 否则第一次跑就红全库。"""
        gate = self._gate()
        violations = tax.judge_case(fixture_pr_021(), catalog=_seed_catalog())
        judged = [{"case_id": "PR-021", "violations": violations}]
        baseline = {"violations": {"PR-021": {"codes": sorted(codes(violations))}}}
        verdict = gate.classify(judged, baseline=baseline)
        assert not verdict["blocking"]
        assert verdict["passed"], "存量违规应记为 passed（放行）"

    def test_gate_partially_blocks_when_baseline_covers_only_some_codes(self):
        """基线只覆盖了部分违规码 ⇒ **未覆盖的那条**仍阻塞（防「记了一条就全放行」）。"""
        gate = self._gate()
        violations = tax.judge_case(fixture_pg_013(), catalog=_seed_catalog())
        assert len({v["code"] for v in violations}) >= 2, "夹具前提：PG-013 应有多条违规"
        one_code = sorted({v["code"] for v in violations})[0]
        judged = [{"case_id": "PG-013", "violations": violations}]
        verdict = gate.classify(
            judged, baseline={"violations": {"PG-013": {"codes": [one_code]}}})
        blocked_codes = {v["code"] for b in verdict["blocking"] for v in b["violations"]}
        assert blocked_codes, "基线覆盖部分违规码时，其余违规码未阻塞"
        assert one_code not in blocked_codes, "已被基线覆盖的码不应重复阻塞"

    def test_full_reconciliation_prunes_entries_outside_the_diff(self):
        """**全量对账**（#4031）：判定范围不再限于「本次 diff 命中的用例」。

        旧口径的病（#4009 裁定 1）：`stale_baseline_entries` 只看 `changed_ids ∩ 清单`，
        于是**只要没人再碰那条用例**，它记的陈旧违规码就永远躺着 = **永久豁免**
        （实测：清单建账 110 → 加规则涨到 143 → **净缩 1 条后冻结**；
        本轮实测存量陈旧码 3 条：`CH-019` / `PG-013` / `PG-015`）。

        红证形态：清单里**两条**都已「不再违规」，而本次 diff 只命中其中一条 ——
        旧口径只报 1 条（另一条永久豁免），新口径必须把**两条都**报出并阻塞。
        """
        gate = self._gate()
        baseline = {"violations": {"CU-003": {"codes": ["CASE-TRUST-NO-SELF-CLEAN"]},
                                  "PG-013": {"codes": ["CASE-TRUST-NO-EFFECT-ASSERTION"]}}}
        changed_ids = {"CU-003"}  # 本次 diff 只命中 CU-003（PG-013 谁都没碰）
        # 旧口径的**判定范围**（#4031 前；这里显式复刻 3 行旧语义以证明差异 ——
        # 复刻的是范围，不是判据：判据仍只有 `.github/assertion_taxonomy.py` 一处）
        old_scope = sorted(changed_ids & set(baseline["violations"]))
        assert old_scope == ["CU-003"], "夹具前提：旧口径只能看到 diff 命中那条"
        recon = gate.reconcile_baseline(baseline, {"CU-003": []})
        ids = [s["case_id"] for s in recon["stale"]]
        assert ids == ["CU-003", "PG-013"], (
            f"未对**全库**条目做陈旧比对（diff 外那条会变成永久豁免）：{ids}"
        )
        assert len(ids) > len(old_scope), "全量对账没比旧口径多看到任何东西 = 改动没落地"
        assert recon["blocking"], (
            "陈旧条目必须**阻塞**（#4031 的核心）—— 只告警就还是一条不会红的判据（R5）"
        )
        assert gate.PRUNE_COMMAND in recon["stale"][0]["hint"], (
            "陈旧项必须带「怎么改」（指向只删不加的 `--prune-baseline`）"
        )

    def test_full_reconciliation_blocks_entry_dropped_while_still_violating(self):
        """反向对账（R4）：`origin/main` 记着、现在**仍违规**却被删掉的条目 ⇒ 阻塞。

        为什么必须有这一条：burn-down 预算在施压让人删条目 ⇒ 没有反向对账，
        「清单只许缩短」会退化成「随便删都算缩短」= 偷偷新增豁免。
        """
        gate = self._gate()
        base = {"violations": {"PG-013": {"codes": ["CASE-TRUST-NO-PRECONDITION-ASSERTION"]}}}
        v = tax.judge_case(fixture_pg_013(), catalog=_seed_catalog())
        assert "CASE-TRUST-NO-PRECONDITION-ASSERTION" in codes(v), "夹具前提：该码仍命中"
        # 本 PR 把这条**仍在违规**的条目删了（清单确实变短了，但那是新增豁免）
        recon = gate.reconcile_baseline({"violations": {}}, {"PG-013": v}, base_baseline=base)
        assert [d["case_id"] for d in recon["dropped"]] == ["PG-013"], (
            f"删掉仍在违规的条目未被判红（= 新增豁免无门禁）：{recon['dropped']}"
        )
        assert recon["blocking"], "偷偷新增豁免必须阻塞"
        # 负例（R2）：删掉「已不再违规」的条目是**正确**行为，不得判成 dropped
        # （动态挑一个夹具当前确实不命中的码，避免与规则演进脱节）
        unused = next(r["code"] for r in tax.RULES if r["code"] not in codes(v))
        base2 = {"violations": {"PG-013": {"codes": [unused]}}}
        recon2 = gate.reconcile_baseline({"violations": {}}, {"PG-013": v}, base_baseline=base2)
        assert not recon2["dropped"], (
            f"已修好的条目被删是正确行为，不得判成新增豁免（假红）：{recon2['dropped']}"
        )

    def test_gate_does_not_prune_when_case_still_hits_recorded_code(self):
        """基线记的码仍命中 ⇒ 不走「陈旧移除」（未记录的新码由 classify 阻塞）。"""
        gate = self._gate()
        # PG-013 夹具当下同时报 NO-EFFECT 与 NO-PRECONDITION；基线只记了后者
        baseline = {"violations": {"PG-013": {"codes": ["CASE-TRUST-NO-PRECONDITION-ASSERTION"]}}}
        v = tax.judge_case(fixture_pg_013(), catalog=_seed_catalog())
        assert "CASE-TRUST-NO-PRECONDITION-ASSERTION" in codes(v), "夹具前提：应命中该码"
        recon = gate.reconcile_baseline(baseline, {"PG-013": v})
        assert recon["stale"] == [], f"仍命中原记码的用例被当成陈旧项：{recon['stale']}"
        # 而未记录的 NO-EFFECT 必须由 classify 阻塞（新增违规的口子不许松）
        verdict = gate.classify([{"case_id": "PG-013", "violations": v}], baseline=baseline)
        blocked = {x["code"] for b in verdict["blocking"] for x in b["violations"]}
        assert "CASE-TRUST-NO-EFFECT-ASSERTION" in blocked, (
            "未记录在基线里的违规码未阻塞（假绿）"
        )

    def test_gate_prunes_when_recorded_code_no_longer_hits(self):
        """「修好一条、又犯另一条」⇒ 原记码不再命中 ⇒ 必须收窄该条（清单只许缩短）。

        形态取自并发包修 CU-003 的可能结果：标签名改对了（PRECLEAN 码消失），
        但仍缺效果层断言（NO-EFFECT 是新码）—— 基线条目陈旧 + 新码阻塞，两者都要报。
        """
        gate = self._gate()
        baseline = {"violations": {"CU-003": {
            "codes": ["CASE-TRUST-PRECLEAN-TARGET-UNRESOLVABLE"]}}}
        # 把标签名改对后再判（夹具当下确实还报 PRECLEAN 码）
        fixed = copy.deepcopy(fixture_cu_003())
        fixed["pre_clean"][0]["tag_name"] = "VIP2"
        v = tax.judge_case(fixed, catalog=_seed_catalog())
        assert "CASE-TRUST-PRECLEAN-TARGET-UNRESOLVABLE" not in codes(v)
        recon = gate.reconcile_baseline(baseline, {"CU-003": v})
        assert [s["case_id"] for s in recon["stale"]] == ["CU-003"], (
            f"原记码不再命中却未报「清单可缩短」：{recon['stale']}"
        )
        assert recon["stale"][0]["removed_codes"] == ["CASE-TRUST-PRECLEAN-TARGET-UNRESOLVABLE"]
        assert recon["blocking"], "陈旧条目必须阻塞（#4031）"

    def test_stale_baseline_entry_blocks_and_report_says_so(self):
        """**#4031 的口径反转**：陈旧基线条目从「只告警」改为**阻塞**。

        旧口径的理由（当时的实证：#3832/#3833 在修 CU-003/PG-013，基线文件同时在飞）是
        「别把修好用例的人卡在别人的文件上」。裁定 1 判定该退让的代价更大 ——
        它正是**永久豁免**的来源（没人再碰那条用例 ⇒ 永远不会被要求移除）。
        为此本包同时给出**机械修复**（`--prune-baseline`，只删不加）与**反向对账**
        （删掉仍在违规的条目同样阻塞），使「只许缩短」两侧都闭合。
        """
        gate = self._gate()
        report = gate.render_report(blocking=[], passed=[], stale=[
            {"case_id": "PG-013", "removed_codes": ["CASE-TRUST-NO-EFFECT-ASSERTION"],
             "now_codes": [], "hint": "hint"}],
            changed_ids=set(), unimplemented=[])
        assert "❌ 阻塞" in report, f"陈旧项未判阻塞：{report[:400]}"
        assert "✅ 通过" not in report
        assert "全量对账" in report or "只许缩短" in report, "报告未说明这是全量对账的结论"

    def test_report_shows_scoring_channel_split(self):
        """报告必须**打印**计分通道分流读数（#4244）。

        理由同「没跑必须长得像没跑」：分流会让若干基线条目整条销账，若报告里没有任何读数，
        读者只能看到「净缩了 23 条」而不知**为什么**（= 静默豁免，同族反模式）。
        """
        gate = self._gate()
        report = gate.render_report(blocking=[], passed=[], stale=[], changed_ids=set(),
                                    unimplemented=[],
                                    scoring_channel={"exempt": 152, "other": 172})
        assert "traces.tests" in report, f"报告未说明计分通道分流的口径：{report[:600]}"
        assert "152" in report, f"报告未打印豁免面读数：{report[:600]}"

    def test_unimplemented_manifest_registers_the_remaining_burn_down_gaps(self):
        """机制现状必须**照实登记**（不许把「写进技能」当「有门禁」，也不许倒过来）。

        #4031 落地后，原来那条「清单缩短无机械强制，只告警」的登记已成**假真值** ⇒
        必须换成真实残留缺口：每-PR 口径的 scope（未登记违规已 fail-closed、drift_audit 已同步）。
        同时**不得**再留着「只告警」这类与实现相反的措辞（`migao-acceptance`：
        注释漂移 = 假绿来源）。

        2026-09-26：该「每-PR 口径」登记亦已撤（账本清零 ⇒ 口径**已无对象**），且**不是**
        实装 —— 断言从「必须在册」翻转为「必须不在册 **且** 已记进撤登记台帐」。
        """
        assert UNIMPLEMENTED.exists(), f"未实装清单缺失：{UNIMPLEMENTED}"
        text = UNIMPLEMENTED.read_text(encoding="utf-8")
        # 2026-09-26（#4155 撤登记）：burn-down 的「每-PR 口径」登记撤了 —— 理由是**口径已无对象**
        # （豁免账本清零 ⇒ `burn_down_verdict` 里两种 `scope` 走同一个出口），**不是**已实装。
        # 撤了就不许再登记回来：再登记 = 又把它绑回一条必须永远 OPEN 的追踪单上
        # （那条单一关 ⇒ `CASE-TRUST-UNIMPL-ISSUE-CLOSED` 挂住全队列，见 #5506）。
        assert "CASE-TRUST-BURN-DOWN-SCOPE-CASE-TOUCHING-ONLY" not in text, (
            "burn-down 每-PR 口径的未实装登记未撤 —— 账本已清零，「口径已无对象」（2026-09-26）"
        )
        assert not [u for u in tax.UNIMPLEMENTED
                    if u["code"] == "CASE-TRUST-BURN-DOWN-SCOPE-CASE-TOUCHING-ONLY"], (
            f"`assertion_taxonomy.UNIMPLEMENTED` 里仍留着口径型登记："
            f"{[u['code'] for u in tax.UNIMPLEMENTED]}"
        )
        assert "CASE-TRUST-BURN-DOWN-SCOPE-CASE-TOUCHING-ONLY" in [
            str(w["code"]) for w in tax.WITHDRAWN_UNIMPLEMENTED], (
            "撤登记台帐里没有这条 ⇒ 「空」失去解释（读者会以为它被实装了）"
        )
        assert "CASE-TRUST-BASELINE-PRUNING-ENFORCEMENT" not in text, (
            "旧的「无机械强制，只告警」登记未撤 —— 与实现相反，是假真值"
        )
        # #4046 已于本 PR 翻转 fail-closed ⇒ 该条**不得**再留在未实装清单里
        # （留着就是与实现相反的假真值：读者会以为「未登记违规只报告」）。
        assert "CASE-TRUST-UNREGISTERED-VIOLATION-NOT-BLOCKING" not in text, (
            "「未登记违规只报告」的未实装登记未撤 —— 该口径已 fail-closed（#4046）"
        )
        # #4045 已落地（drift_audit 改为全量对账 + burn-down 预算，判据 **import 复用** 本门禁的
        # `reconcile_baseline` / `burn_down_verdict`）⇒ 该条**不得**再留在未实装清单里
        # （留着就是与实现相反的假真值）。两份清单（JSON + `assertion_taxonomy`）必须同源。
        assert "DRIFT-AUDIT-STALE-DIFF-SCOPED" not in text, (
            "「drift_audit 仍是 diff 命中口径」的未实装登记未撤 —— 该口径已全量对账（#4045）"
        )
        assert not [u for u in tax.UNIMPLEMENTED if str(u["code"]).startswith("DRIFT-AUDIT-")], (
            f"`assertion_taxonomy.UNIMPLEMENTED` 里仍留着 drift_audit 的未实装登记："
            f"{[u['code'] for u in tax.UNIMPLEMENTED]} —— 与 `.github/case-trust-unimplemented.json` "
            f"必须同源（#4045 落地后撤登记）"
        )
        # 2026-09-26（用户裁定②）：`CASE-TRUST-PROSE-DATA-CHECK-QUALITY` 是**有意不做**的
        # 语义复核面 ⇒ 撤登记。⚠️ 撤登记**不是**"已实装"——接受的缺口与重启条件写在
        # `assertion_taxonomy.py` 的「已撤登记（有意不做）」组里（两份清单必须同源）。
        # 撤了就不许再登记回来：再登记 = 把"明知不做"读回"还没做"，而且它的追踪单 #5505
        # 已按撤登记关闭 ⇒ 会连带触发 `ISSUE_CLOSED` 判红（挂 PR 队列，见 #5506）。
        assert "CASE-TRUST-PROSE-DATA-CHECK-QUALITY" not in text, (
            "「散文 data_checks 语义质量」的未实装登记未撤 —— 该面已裁定有意不做（2026-09-26）"
        )
        assert not [u for u in tax.UNIMPLEMENTED
                    if u["code"] == "CASE-TRUST-PROSE-DATA-CHECK-QUALITY"], (
            f"`assertion_taxonomy.UNIMPLEMENTED` 里又出现有意不做的登记："
            f"{[u['code'] for u in tax.UNIMPLEMENTED]}"
        )

    def test_gate_blocks_unknown_preclean_without_crashing(self):
        """未知 pre_clean type 不得让门禁崩（登记为未实装，不写恒真规则）。

        ⚠️ 写工具槽已**重新锚定**（#5247，B 端只读化）：原用 `sku_update`（已从 B 端
        解绑 ⇒ 幽灵写工具）⇒ 换成当前可达的整工具写工具 `order_create`。
        不换的话下面第二条断言（「声明了 pre_clean 仍被判无自清理」）会**恒真** ——
        `NO-SELF-CLEAN` 只在写用例上命中，非写夹具根本走不到那条分支。
        """
        gate = self._gate()
        case = {
            "id": "FAKE-PR-994", "title": "（注入夹具）未知 pre_clean 类型",
            "expectations": [{"tool": "order_create"}],
            "must_succeed": [{"tool": "order_create"}],
            "pre_clean": [{"type": "totally_unknown_type", "whatever": "x"}],
            "persona": "mibao",
        }
        v = gate.judge_all([case], catalog=_seed_catalog())[0]["violations"]
        assert "CASE-TRUST-PRECLEAN-TARGET-UNRESOLVABLE" not in codes(v), (
            "未知 pre_clean 被当「目标不可解析」判红 —— 那是未实装项，不是阻塞项"
        )
        assert "CASE-TRUST-NO-SELF-CLEAN" not in codes(v), (
            "声明了 pre_clean（哪怕类型未知）仍被判无自清理"
        )


# ══════════════════════════════════════════════════════════════════════════════
# 五之二、burn-down 预算与全量对账的端到端红证（#4031 交付 2 / 3）
# ══════════════════════════════════════════════════════════════════════════════


# ── 「部分写」工具的真值源（issue #7040）：与 `.github/assertion_taxonomy.py` 的分类表对账 ──
_AI_TOOLS_DIR = (
    Path(__file__).resolve().parents[2]
    / "backend" / "ai-agent-service" / "app" / "tools"
)


def _partial_write_tools_from_source() -> dict:
    """现算「工具级 `read_only=False`、但只有部分 action 是写」的工具 → 其写 action 集。

    真值源 = 工具源码本身（`VALID_ACTIONS` − `read_only_actions`），**不读分类表** ——
    否则「表与源码对账」会退化成自己跟自己比（§19.1 判据自己选择沉默）。
    零依赖：只用 stdlib `re`（本文件跑在 `ci workflow helper unit tests` job，无后端依赖）。

    判读档位（与分类表**同名同义**，不新造第二套口径）：
      · **整工具即写**（`read_only=False` 且**不声明** action 枚举，如 `aftersale_create`）
        ⇒ 归 `WRITE_TOOLS`，**不在本函数的返回值里**（本函数只算"部分写"那一档）；
      · **部分写**（`read_only=False` ∧ 声明 `VALID_ACTIONS` ∧ `read_only_actions` 是其**真子集**）
        ⇒ 归 `WRITE_TOOL_ACTIONS`（本函数的返回值）；
      · `read_only=False` 但两者**没有同时声明**（如 `aftersale_create` 整工具即写、`order_manage`
        只声明 action 枚举）⇒ 不在本函数射程（本函数**不猜**，避免造第二套口径）；
      · 两者都声明、但 `read_only_actions == VALID_ACTIONS`（全读却声明写）⇒ 属**自相矛盾**，
        由 `tests/unit_ci_workflows/test_mibao_b_end_readonly.py` 的判据 3 判红。
    """
    import re as _re

    out: dict[str, set] = {}
    for path in sorted(_AI_TOOLS_DIR.glob("*.py")):
        src = path.read_text(encoding="utf8")
        if not _re.search(r"^\s+read_only\s*=\s*False", src, _re.M):
            continue
        valid_m = _re.search(r"^VALID_ACTIONS\s*=\s*[^\n]*", src, _re.M)
        ro_m = _re.search(r"^(?:READ_ONLY_ACTIONS|[A-Z_]*READ_ONLY[A-Z_]*)\s*=\s*[^\n]*", src, _re.M)
        # 只有**同时**声明两者才落在本函数射程（= 可判定"部分写"）。
        # 其余形态（整工具即写 / 只声明 action 枚举 / 无 read_only_actions）归 `WRITE_TOOLS`
        # 或由别的判据承担，本函数**不猜**（猜 = 造第二套口径）。
        if not valid_m or not ro_m:
            continue
        valid = set(_re.findall(r'"([a-z_]+)"', valid_m.group(0)))
        read_only = set(_re.findall(r'"([a-z_]+)"', ro_m.group(0)))
        if read_only and read_only < valid:  # 严格子集 ⇒ 「部分 action 是写」
            name_m = _re.search(r'^\s+name\s*=\s*"([a-z_]+)"', src, _re.M)
            out[name_m.group(1)] = valid - read_only
    return out

def _gate_module():
    """按路径加载门禁模块（它是脚本不是包）。"""
    import importlib.util
    spec = importlib.util.spec_from_file_location("case_trust_gate", GATE)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class _GateRun:
    """`subprocess.run(..., capture_output=True, text=True)` 结果的**等价替身**。

    只暴露调用点真正用到的三个字段（`returncode` / `stdout` / `stderr`）——
    调用点的断言因此**一个字都不用改**。
    """

    __slots__ = ("returncode", "stdout", "stderr")

    def __init__(self, returncode: int, stdout: str, stderr: str):
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr


def run_gate(argv: list[str]) -> _GateRun:
    """**进程内**真跑门禁，返回与 `python3 .github/case_trust_gate.py <argv>` 逐项等价的结果（#5365）。

    削掉的只有三项**结构性开销**（issue #5365 卡点 ①，`migao-dev-flow` §23 G8 口径）：
    解释器启动 + 冷导入 + **子进程侧没有语料 memo 的全量真解析**（conftest 的 sha256 内容缓存
    `install_corpus_memo()` 只在本进程生效 ⇒ 每个子进程都要把 `.github/cases/**` 重解析一遍）。

    ⛔ **这不是"缓存结论"**（那会供出过期结论，已被裁定不可接受）：每次调用都
    ① **重新加载模块**（连模块级的 git 读缓存 `_ORIGIN_LINES_CACHE` / `_PURE_RENAME_CACHE`
    都是新的，不跨次复用）② **重新真跑 `main(argv)`** 的完整判定链。
    ⇒ 入参（argv 逐字相同 / `cwd=REPO_ROOT` / 继承同一环境）与副作用
    （含 `--prune-baseline` 的写回）**逐次与子进程等价**；断言强度一格未降。

    退出码折算与子进程**同形**：`main` 的返回值 = 子进程 `returncode`；argparse 的
    `SystemExit` 按它的 code 折算；未捕获异常在子进程里表现为 `rc=1` + 回溯进 stderr
    ⇒ 这里同样折算（诊断不丢，也不会把"脚本崩了"变成别的形态）。

    ⚠️ **不要**把本文件最后那一次真子进程调用也改掉：它是 **CLI 外壳**（`__main__` 守卫 +
    `sys.exit(main())` 接线 + 真退出码）在这个文件里的唯一真跑判据（见
    `TestUnimplementedRegistrations::test_script_exits_1_on_missing_field_and_on_expired` 的负例）。
    """
    import contextlib
    import importlib.util
    import io
    import os
    import traceback

    spec = importlib.util.spec_from_file_location("case_trust_gate", GATE)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    out, err = io.StringIO(), io.StringIO()
    cwd = os.getcwd()
    try:
        os.chdir(REPO_ROOT)                 # 与子进程的 `cwd=str(REPO_ROOT)` 对齐
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                rc = int(mod.main(list(argv)))
            except SystemExit as e:         # argparse 的用法错误 ⇒ 与子进程同码
                rc = e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
            except Exception:               # 子进程里 = rc 1 + 回溯进 stderr
                traceback.print_exc(file=err)
                rc = 1
    finally:
        os.chdir(cwd)
    return _GateRun(rc, out.getvalue(), err.getvalue())


# 预算配置夹具：与 `.github/case-trust-baseline.json` 的 `burn_down` 同形（日期是注入用的）
# `metric=entries` = **本次收紧后的现行口径**（只认整条销账）；旧口径 `entries_or_codes`
# 只在「改前/改后对照」的用例里显式构造。
CFG = {"per_pr_min": 1, "metric": "entries", "scope": "case_touching_prs",
       "priority_prefixes": ["OR-"], "priority_deadline": "2026-10-31",
       "deadline": "2026-12-31"}


def _bd_baseline(entries: int, codes_per_entry: int = 1, cfg: dict | None = None,
                 prefix: str = "") -> dict:
    """合成一份清单（`entries` 条，每条 `codes_per_entry` 个码）—— 只喂预算裁决，不碰真库。"""
    v = {f"{prefix}C{i:03d}": {"codes": [f"CODE-{j}" for j in range(codes_per_entry)]}
         for i in range(entries)}
    out: dict = {"violations": v}
    if cfg is not None:
        out["burn_down"] = cfg
    return out


class TestBurnDownBudget:
    """burn-down 预算（#4009 裁定 1 第三条 / #4031 交付 3）。

    「每 PR 至少消 N 条 + 到期清零 + 先清 OR-*」三条**都必须能红**（R5：不会红的判据 = 空断言），
    且每条配一个负例（R2：不许拦掉本来合法的输入）。
    """

    def test_budget_blocks_when_nothing_was_burned(self):
        g = _gate_module()
        v = g.burn_down_verdict(_bd_baseline(3, cfg=CFG), _bd_baseline(3, cfg=CFG),
                                "2026-09-18", case_files_touched=True)
        assert v["blocking"], f"一条没消却不红 —— 预算形同虚设：{v}"
        assert any("预算未达标" in r for r in v["reasons"]), v["reasons"]

    def test_budget_passes_when_nothing_is_left(self):
        """负例（R2）：清单已清零 ⇒ 每-PR 最低消减不得再拦（否则成了永远不会绿的判据）。"""
        g = _gate_module()
        v = g.burn_down_verdict(_bd_baseline(1, cfg=CFG), _bd_baseline(0, cfg=CFG),
                                "2026-09-18", case_files_touched=True)
        assert not v["blocking"], v["reasons"]
        assert any("已清零" in n for n in v["notes"]), v["notes"]

    def test_budget_blocks_on_code_level_narrowing_that_old_metric_allowed(self):
        """**本次收紧的改前/改后对照（红证）**：`metric` 由 `entries_or_codes` → `entries`。

        形态：一条多码条目**收窄**（删掉其中一个码，条目本身还在）——
        这是「为绿而绿」的确切形态：豁免面（该用例仍命中违规码）**没有真的变小**，
        只是账面小了一格。

        · 旧口径 `entries_or_codes` = `max(净缩条目, 净缩码)` ⇒ 净缩码 1 ⇒ **过门禁**（改前绿）；
        · 新口径 `entries` ⇒ 净缩条目 0 ⇒ **红**（改后红），且失败文案必须点名
          「收窄不算」与「必须整条销账」。

        ⚠️ 两侧传**同一份 cfg**，否则会同时命中「配置只许收紧」那条判据，红的原因就
        不是本用例要证的口径差异了（R2：判据要能分辨自己红在哪）。
        """
        g = _gate_module()
        base = _bd_baseline(2, codes_per_entry=2, cfg=CFG)
        cur = _bd_baseline(2, codes_per_entry=2, cfg=CFG)
        cur["violations"]["C000"]["codes"] = ["CODE-0"]  # 只删一个码 = 收窄，不是销账

        old_cfg = {**CFG, "metric": "entries_or_codes"}
        old = g.burn_down_verdict(_bd_baseline(2, codes_per_entry=2, cfg=old_cfg),
                                  copy.deepcopy(cur) | {"burn_down": old_cfg},
                                  "2026-09-18", case_files_touched=True)
        assert not old["blocking"], (
            f"夹具前提：旧口径下「收窄一个码」应当过门禁（这才是被收紧的形态）：{old['reasons']}"
        )

        new = g.burn_down_verdict(base, cur, "2026-09-18", case_files_touched=True)
        assert new["blocking"], (
            f"metric=entries 下「只收窄一个码」未被拦 —— 口径没收紧：{new}"
        )
        assert any("预算未达标" in r and "收窄不算" in r for r in new["reasons"]), new["reasons"]
        assert new["net"]["entries"] == [2, 2] and new["net"]["codes"] == [4, 3], new["net"]

    def test_budget_passes_when_a_whole_entry_is_retired(self):
        """负例（R2）：**整条销账**（该用例不再命中任何码 ⇒ 条目消失）必须算达标。

        否则 `metric=entries` 会变成「永远不会绿的判据」—— 收紧口径 ≠ 拦掉合法输入。
        """
        g = _gate_module()
        v = g.burn_down_verdict(_bd_baseline(3, codes_per_entry=2, cfg=CFG),
                                _bd_baseline(2, codes_per_entry=2, cfg=CFG),
                                "2026-09-18", case_files_touched=True)
        assert not v["blocking"], v["reasons"]
        assert v["net"]["entries"] == [3, 2] and v["net"]["codes"] == [6, 4], v["net"]

    def test_budget_skips_prs_that_touch_no_case_file_but_says_so(self):
        """默认口径 `scope=case_touching_prs`：不改用例的 PR 不承担每-PR 消减，但必须**说出来**。"""
        g = _gate_module()
        v = g.burn_down_verdict(_bd_baseline(3, cfg=CFG), _bd_baseline(3, cfg=CFG),
                                "2026-09-18", case_files_touched=False)
        assert not v["blocking"], v["reasons"]
        assert any("不适用" in n for n in v["notes"]), (
            f"跳过了却不说明 —— 「没跑」必须长得像「没跑」：{v['notes']}"
        )

    def test_budget_all_prs_scope_is_available_and_blocks(self):
        """字面口径（每个 PR）是**数据开关**，不是空话：`scope=all_prs` 时同样红。"""
        g = _gate_module()
        cfg = {**CFG, "scope": "all_prs"}
        v = g.burn_down_verdict(_bd_baseline(3, cfg=cfg), _bd_baseline(3, cfg=cfg),
                                "2026-09-18", case_files_touched=False)
        assert v["blocking"], f"all_prs 口径未生效：{v}"

    def test_budget_blocks_baseline_growth(self):
        """R4：清单**增长**（= 新增豁免）必须红 —— 否则「加 10 条、消 1 条」也算达标。"""
        g = _gate_module()
        v = g.burn_down_verdict(_bd_baseline(2, cfg=CFG), _bd_baseline(4, cfg=CFG),
                                "2026-09-18", case_files_touched=False)
        assert v["blocking"], f"清单增长未判红（R4 失守）：{v}"
        assert any("增长" in r for r in v["reasons"]), v["reasons"]

    def test_priority_deadline_forces_or_entries_first(self):
        """先清 `OR-*`：优先档到期后清单里不得再有 `OR-*` 条目（且报告把它们排在最前）。"""
        g = _gate_module()
        cur = _bd_baseline(2, cfg=CFG, prefix="OR-")
        late = g.burn_down_verdict(_bd_baseline(3, cfg=CFG), cur, "2026-11-01",
                                   case_files_touched=False)
        assert late["blocking"], f"OR-* 优先档到期未判红：{late}"
        assert any("OR-" in r and "到期" in r for r in late["reasons"]), late["reasons"]
        assert late["priority_remaining"] == ["OR-C000", "OR-C001"], late["priority_remaining"]
        # 负例（R2）：还没到期 ⇒ 不得因 OR-* 判红
        early = g.burn_down_verdict(_bd_baseline(3, cfg=CFG), cur, "2026-10-30",
                                    case_files_touched=False)
        assert not early["blocking"], f"未到期就判红（假红）：{early['reasons']}"

    def test_deadline_zero_out(self):
        """到期清零：`deadline` 之后清单必须为空（有任何条目即红）；清零后不得再红。"""
        g = _gate_module()
        late = g.burn_down_verdict(_bd_baseline(2, cfg=CFG), _bd_baseline(1, cfg=CFG),
                                   "2026-12-31", case_files_touched=False)
        assert late["blocking"], f"到期未清零未判红：{late}"
        assert any("到期清零" in r for r in late["reasons"]), late["reasons"]
        done = g.burn_down_verdict(_bd_baseline(2, cfg=CFG), _bd_baseline(0, cfg=CFG),
                                   "2027-06-01", case_files_touched=False)
        assert not done["blocking"], f"已清零仍判红（假红）：{done['reasons']}"

    def test_budget_config_cannot_be_weakened(self):
        """预算**只许收紧**：per_pr_min 降低 / 到期日推后 / 优先前缀去掉 / 整块删除 ⇒ 都红。"""
        g = _gate_module()
        variants = {
            "per_pr_min 降低": {**CFG, "per_pr_min": 0},
            "deadline 推后": {**CFG, "deadline": "2027-12-31"},
            "priority_deadline 推后": {**CFG, "priority_deadline": "2027-01-31"},
            "优先前缀去掉": {**CFG, "priority_prefixes": []},
            "整块删除": None,
        }
        for name, cfg in variants.items():
            cur = _bd_baseline(2, cfg=cfg) if cfg is not None else _bd_baseline(2)
            v = g.burn_down_verdict(_bd_baseline(2, cfg=CFG), cur, "2026-09-18",
                                    case_files_touched=False)
            assert v["blocking"], f"「{name}」未被拦（预算可被自证式放宽）：{v}"

    def test_effective_config_comes_from_base_not_from_this_pr(self):
        """生效配置读 `origin/main` 那一份 ⇒ 本 PR 挪到期日改不动**本次**判定。"""
        g = _gate_module()
        base = _bd_baseline(2, cfg={**CFG, "deadline": "2026-09-30"})  # 已过期
        cur = _bd_baseline(2, cfg={**CFG, "deadline": "2099-12-31"})  # 本 PR 想推后
        v = g.burn_down_verdict(base, cur, "2026-10-05", case_files_touched=False)
        assert v["source"] == "base(origin/main)", v["source"]
        assert v["config"]["deadline"] == "2026-09-30", (
            f"生效配置来自本 PR 清单（可自证式放宽）：{v['config']}"
        )
        assert v["blocking"], f"base 的到期日已过却未判红：{v}"

    def test_budget_inactive_is_visible_not_silent(self):
        """两侧都没有 `burn_down` 块 ⇒ 未激活，但必须**打印出来**（不静默）。"""
        g = _gate_module()
        v = g.burn_down_verdict(_bd_baseline(2), _bd_baseline(2), "2026-09-18", True)
        assert not v["active"] and not v["blocking"]
        assert any("未激活" in n for n in v["notes"]), v["notes"]


# ── 陈旧条目探针（#4743：样本来源与**销账**解耦）─────────────────────────────────
#
# 病灶：本类守卫原先把样本取自**豁免账本**（「账本 ∩ `[backend-contract]` 用例」），
# 而 `OB-005` 曾是账本里**唯一**一条该类条目 ⇒ 它被**合法销账**（真修好 ⇒
# `--prune-baseline` 整条移除）后前提永不可满足 ⇒ `AssertionError` 把 CI 打红
# —— 门禁把**真修复**当违规挡住（`migao-acceptance` 点名的形态；#4721 实测绕行 =
# 改锚 `API-010` + 回退 `OB-005` 的 precondition）。
# 修法：前提改为**可用样本**语义 —— 样本域 = **用例库**里的该类用例（与销账无关），
# 账本里已记录的该类条目优先（保持原场景，改动最小）。

STALE_PROBE_CODE = "CASE-TRUST-NO-EFFECT-ASSERTION"


def _backend_contract_scored_case_ids() -> list[str]:
    """样本域（**用例库**，与豁免账本解耦，#4743）：计分通道在 `traces.tests` 的
    `[backend-contract]` 用例 id —— 命令自证 196 条（账本里只剩 1 条时也一样）。

    为什么是这个域：门禁的计分通道分流（#4244）让 `CASE-TRUST-NO-EFFECT-ASSERTION`
    对这类用例**恒不适用**（它们的计分通道是 `traces.tests`）⇒ 注入它必然造出
    「已记录却不再命中」的陈旧条目 —— 正是守卫要证的形态。
    """
    from render_cases import load_case_dicts  # noqa: PLC0415（本文件已把 .github 加进 sys.path）
    return sorted(
        str(c["id"]) for c in load_case_dicts(str(REPO_ROOT / ".github" / "cases"))
        if tax.backend_contract_scoring_channel(c, REPO_ROOT)
    )


def _pick_stale_entry_sample(ledger_ids, contract_ids: list[str]) -> str:
    """选一条**可用样本**：账本里已记录的该类条目优先（原场景，改动最小）；
    账本里没有 ⇒ 退到**用例库**里的该类用例（**前提不再依赖销账结果**）。

    前提（**fail-closed**）= 用例库里至少有一条该类用例；不成立就抛断言（**红**）——
    不得静默跳过（那会变成一条不会红的判据）。
    """
    assert contract_ids, (
        "用例库里应至少有一条计分通道在 `traces.tests` 的 `[backend-contract]` 用例 —— "
        "否则本用例的前提不成立（**红**，不得静默跳过：那会变成一条不会红的判据）"
    )
    recorded = sorted(set(ledger_ids) & set(contract_ids))
    return recorded[0] if recorded else contract_ids[0]


def _recompute_derived_readings(data: dict) -> None:
    """把账本派生读数对齐 `violations`（= `--prune-baseline` 的写回口径）——
    让夹具里**只剩**被注入的那一个缺陷（R2：判据要能分辨自己红在哪）。"""
    agg: dict[str, int] = {}
    for entry in data["violations"].values():
        for code in entry.get("codes") or []:
            agg[code] = agg.get(code, 0) + 1
    data["rule_counts"] = {**{k: 0 for k in (data.get("rule_counts") or {})}, **agg}
    data["violation_case_count"] = len(data["violations"])


def _stale_entry_probe(tmp_path, data: dict, contract_ids: list[str]):
    """把一条「记了却不再命中」的码注入**账本副本**，跑**真脚本** ⇒ 回 `(样本 id, 结果)`。

    注入码对样本**恒不适用** ⇒ 无论账本里还剩几条该类条目、样本是否已在账本里，
    都必然造出陈旧条目。派生读数同步重算 ⇒ 唯一的阻塞原因就是那条陈旧条目。
    """
    sample = _pick_stale_entry_sample(set(data["violations"]), contract_ids)
    entry = data["violations"].setdefault(sample, {"codes": []})
    entry["codes"] = sorted(set(entry.get("codes") or []) | {STALE_PROBE_CODE})
    _recompute_derived_readings(data)
    tmp = tmp_path / "baseline.json"
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        # 进程内真跑（#5365）：argv 逐字不变（`--base HEAD --baseline <tmp>`），副作用等价
    return sample, run_gate(["--base", "HEAD", "--baseline", str(tmp)])


class TestGateScriptEndToEnd:
    """端到端红证：真跑脚本、真退出码（函数级绿 ≠ CI 绿）。"""

    def test_script_exits_1_on_stale_entry_outside_the_diff(self, tmp_path):
        """把一条**已不再命中**的码写回清单副本 ⇒ 脚本必须 exit 1 并给出 prune 命令。

        这条同时是「改前不报 / 改后报」的可执行形态：该码所在用例**不在本次 diff 里**
        （本 PR 不改 `.github/cases/*.yml`），旧口径连判都不判（直接「未跑」+ exit 0）。

        ⚠️ **基准用 `HEAD` 而不是 `origin/main`**（首轮 CI 红的根因，实测）：
        跑本文件的 `ci workflow helper unit tests` job 是 `actions/checkout@v7` **默认浅克隆**
        （没有 `fetch-depth: 0`）⇒ `origin/main` **不存在** ⇒ 门禁在 `changed_case_files` 处
        fail-closed `exit 1`（stdout 为空）⇒ 断言「必须报出陈旧项」失败。
        本用例要证的是**账本对账**（与 diff 基准是谁无关），用 `HEAD` 既等价又不依赖浅克隆；
        真要判 `origin/main` 的那个 job（`case-trust-gate`）自己带 `fetch-depth: 0`。

        ⚠️ **样本来源与销账解耦（#4743）**：样本域 = **用例库**里的该类用例（196 条，命令自证），
        账本里已记录的该类条目优先。旧口径只从**账本**取样本 ⇒ 该类条目被**合法销账**后
        前提永不可满足 ⇒ 合法修复把 CI 打红（#4721 实测：`OB-005` 是当时账本里唯一一条）。
        """
        data = json.loads(BASELINE.read_text(encoding="utf-8"))
        # ⚠️ **样本不写死 ID，也不从账本里取**（#4743）：原实现写死 `PG-013` ⇒ 它被**整条销账**
        # 后（实测 issue #4361：给它补 `precondition[order_count_for_phone]` ⇒ 门禁按
        # `burn_down._how_to` 跑 `--prune-baseline` 移除该条）本用例即 `KeyError: 'PG-013'`
        # ⇒ 一个**合法的销账动作**把 CI 打红（`migao-dev-flow` §19.2③：夹具里写死的标识符会腐烂）；
        # 改成「账本 ∩ 该类」后**同族复发**（#4721 实测）⇒ 现在样本域取自**用例库**。
        sample, r = _stale_entry_probe(tmp_path, data, _backend_contract_scored_case_ids())
        assert r.returncode == 1, (
            f"陈旧条目未让脚本 exit 1（假绿）：\nstdout={r.stdout[-1500:]}\nstderr={r.stderr[-800:]}"
        )
        assert "全量对账" in r.stdout and "--prune-baseline" in r.stdout, (
            f"stdout={r.stdout[-1500:]}\nstderr={r.stderr[-800:]}"
        )
        # 归因（R2：判据要能分辨自己红在哪）：上面两条**不足以**证明「红在陈旧条目上」——
        # `全量对账` 是 `render_report` **无条件**打印的，`--prune-baseline` 也出现在派生读数提示里。
        # ⇒ 必须钉住**陈旧段**，并钉住**被注入的那一条**。
        assert "已不再违规" in r.stdout, (
            f"未报出「已不再违规」（陈旧段缺失 ⇒ 上面的 exit 1 可能是别的阻塞原因顶替）：\n"
            f"{r.stdout[-1500:]}"
        )
        stale_section = r.stdout.split("已不再违规", 1)[1]
        assert sample in stale_section and STALE_PROBE_CODE in stale_section, (
            f"陈旧段里没有注入的那一条（判据无法归因）：sample={sample} code={STALE_PROBE_CODE}\n"
            f"{r.stdout[-1500:]}"
        )

    def test_stale_entry_probe_survives_retiring_the_last_backend_contract_entry(self, tmp_path):
        """**红证（#4743）**：账本里该类条目被**合法销账** ⇒ 本守卫**不得**变红。

        改前（前提 = 「账本 ∩ 该类」非空）：`OB-005` 曾是账本里**唯一**一条该类条目 ⇒
        真修好它、按 `--prune-baseline` 销账 ⇒ 前提永不可满足 ⇒ `AssertionError` 把 CI 打红
        （#4721 实测：首轮 CI 红，绕行 = 改锚 `API-010` + 回退 `OB-005` 的 precondition）。
        改后（样本域 = 用例库）：与销账解耦 ⇒ 照常注入、照常报陈旧项。

        ⚠️ 夹具只动**账本副本**（红线：不碰 `.github/cases/**` 与真账本）⇒ 被销账的用例在
        **用例库**里仍然违规，报告里会多一条「未登记违规」；本用例证的是**陈旧项照常报出
        且可归因**，那条噪声与判定无关（故断言钉在陈旧段上，而不是钉「退出码的唯一原因」）。
        """
        data = json.loads(BASELINE.read_text(encoding="utf-8"))
        contract_ids = _backend_contract_scored_case_ids()
        for cid in sorted(set(data["violations"]) & set(contract_ids)):
            del data["violations"][cid]
        _recompute_derived_readings(data)
        assert not set(data["violations"]) & set(contract_ids), (
            "夹具前提：账本副本里已无该类条目（这正是「最后一条被合法销账」之后的状态）"
        )
        sample, r = _stale_entry_probe(tmp_path, data, contract_ids)
        assert r.returncode == 1, (
            f"销账最后一条该类条目后守卫失灵（#4743 复发）：\n"
            f"stdout={r.stdout[-1500:]}\nstderr={r.stderr[-800:]}"
        )
        assert "已不再违规" in r.stdout, f"{r.stdout[-1500:]}"
        stale_section = r.stdout.split("已不再违规", 1)[1]
        assert sample in stale_section and STALE_PROBE_CODE in stale_section, (
            f"陈旧段里没有注入的那一条：sample={sample}\n{r.stdout[-1500:]}"
        )

    def test_stale_entry_probe_premise_is_fail_closed_when_no_sample_exists(self, tmp_path):
        """反向护栏（#4743）：**前提真的不成立**（用例库里一条该类用例都没有）⇒ 仍须**红**。

        构造的正是「无人处理」形态：没有 fallback、没有 `pytest.skip` —— 前提不成立就抛断言。
        否则本守卫会退化成**恒绿**（`migao-acceptance`「空断言」：不会红的判据）；
        故这里用 `pytest.raises` 钉住「它是**红**的」这一事实，而不是钉住「它跳过了」。
        """
        data = json.loads(BASELINE.read_text(encoding="utf-8"))
        with pytest.raises(AssertionError, match="不得静默跳过"):
            _pick_stale_entry_sample(set(data["violations"]), [])
        with pytest.raises(AssertionError, match="不得静默跳过"):
            _stale_entry_probe(tmp_path, data, [])


# ══════════════════════════════════════════════════════════════════════════════
# 五之三、`metric` 只许收紧（本次收紧：entries_or_codes → entries）
# ══════════════════════════════════════════════════════════════════════════════

class TestMetricOnlyTightens:
    """`burn_down.metric` 的「只许收紧」+ 数据面锁。

    病灶：`burn_down_verdict` 原实现**只**校验 `per_pr_min` / 到期日 / 优先前缀 ——
    `metric` 维度根本没校验 ⇒ 别人可以把 `entries` **放宽回** `entries_or_codes`
    而不被拦（= 悄悄把门槛降回去，且是一条**不会红的判据**）。
    这里用**注入式红证**（把 base 配置改成更松 ⇒ 必须红）把这条补上。
    """

    def test_metric_cannot_be_relaxed_to_entries_or_codes(self):
        """注入式红证：base 的 metric=entries，当前改成 entries_or_codes ⇒ **必须红**。"""
        g = _gate_module()
        base = _bd_baseline(3, cfg=CFG)                      # CFG.metric = entries
        cur = _bd_baseline(3, cfg={**CFG, "metric": "entries_or_codes"})
        v = g.burn_down_verdict(base, cur, "2026-09-18", case_files_touched=True)
        assert v["blocking"], f"metric 被放宽回宽松档却未拦（门槛可被悄悄降回去）：{v}"
        assert any("metric" in r and "放宽" in r for r in v["reasons"]), v["reasons"]

    def test_metric_cannot_be_relaxed_to_codes(self):
        """中间档同样不许回退（`codes` < `entries`）。"""
        g = _gate_module()
        v = g.burn_down_verdict(_bd_baseline(3, cfg=CFG),
                                _bd_baseline(3, cfg={**CFG, "metric": "codes"}),
                                "2026-09-18", case_files_touched=True)
        assert v["blocking"], f"metric 由 entries 放宽为 codes 未拦：{v}"

    def test_deleting_metric_field_is_relaxation(self):
        """删掉 `metric` 字段 = 回落宽松默认档 ⇒ 同样算放宽（不许靠删字段回退）。"""
        g = _gate_module()
        cur_cfg = {k: v for k, v in CFG.items() if k != "metric"}
        v = g.burn_down_verdict(_bd_baseline(3, cfg=CFG), _bd_baseline(3, cfg=cur_cfg),
                                "2026-09-18", case_files_touched=True)
        assert v["blocking"], f"删掉 metric 字段未拦（回落到宽松默认档）：{v}"

    def test_unknown_metric_is_fail_closed(self):
        """未知/拼错的口径 ⇒ 阻塞（旧实现 `dict.get(metric, max(...))` 会静默降级成最宽松）。"""
        g = _gate_module()
        v = g.burn_down_verdict(_bd_baseline(3, cfg={**CFG, "metric": "ENTRIES"}),
                                _bd_baseline(3, cfg={**CFG, "metric": "ENTRIES"}),
                                "2026-09-18", case_files_touched=True)
        assert v["blocking"], f"未知口径未 fail-closed（写错一个字母就降门槛）：{v}"
        assert any("不是已知口径" in r for r in v["reasons"]), v["reasons"]

    def test_tightening_metric_is_allowed(self):
        """负例（R2）：把 metric 从宽松档**收紧**（entries_or_codes → entries）不得拦。"""
        g = _gate_module()
        v = g.burn_down_verdict(_bd_baseline(3, cfg={**CFG, "metric": "entries_or_codes"}),
                                _bd_baseline(3, cfg=CFG),
                                "2026-09-18", case_files_touched=True)
        assert not any("放宽" in r for r in v["reasons"]), (
            f"收紧口径被当成放宽（假红）：{v['reasons']}"
        )

    def test_live_baseline_declares_the_strict_metric(self):
        """数据面锁：生效清单必须写 `metric: entries`（防有人把口径悄悄改回宽松档）。"""
        data = json.loads(BASELINE.read_text(encoding="utf-8"))
        metric = data["burn_down"]["metric"]
        assert metric == "entries", (
            f"生效清单的口径是 {metric!r} —— 本次收紧要求 `entries`（只认整条销账）；"
            f"放宽回 `entries_or_codes` 会让「删一个码」重新算达标"
        )

    def test_report_shows_metric_in_the_headline(self):
        """报告必须打印生效口径（否则「按哪档判的」在报告里读不出来）。"""
        g = _gate_module()
        v = g.burn_down_verdict(_bd_baseline(2, cfg=CFG), _bd_baseline(2, cfg=CFG),
                                "2026-09-18", case_files_touched=True)
        text = g.render_report([], [], [], set(), [], budget=v)
        assert "metric=entries" in text, text[:400]


# ══════════════════════════════════════════════════════════════════════════════
# 五之四、未实装登记的**可执行约束**（本次收紧：字段 / 到期 / 僵尸 / 追踪单 CLOSED）
# ══════════════════════════════════════════════════════════════════════════════

#: 红证夹具（**不是**真实登记，**不得**被读成「待实装项」）。
#: 2026-09-26 之前，本组红证直接拿**现行登记册**当语料；登记册清空（#4155 两条口径型登记撤）
#: 之后，那批红证会集体退化成 `IndexError` 或 `0 == 0` 的空断言（`migao-acceptance`：
#: 不会红的判据 = 空断言）⇒ 语料改为**显式夹具**，四条判据的判别力一字不变。
#: `issue` 有意取**已撤登记的原追踪单**号：它正是「追踪单一关就红」那一格的靶子。
_FIXTURE_ENTRY: dict = {
    "code": "CASE-TRUST-FIXTURE-RED-PROOF",
    "title": "（注入夹具）未实装登记四条判据的红证载体",
    "why_not": "夹具：本条**不是**真实登记，只为让四条判据有语料（真实登记册当前为空）。",
    "needs": "夹具：无。",
    "issue": 4155,
    "expires": "2099-12-31",
    "how_to_verify": "夹具：无（**不得**当真实登记的样板照抄）。",
    "hit_probe": "dual_leg_no_persona",
}


class TestUnimplementedRegistrations:
    """四条判据都要能红（R5），每条配负例（R2），且「取不到」必须长得像「取不到」。

    病灶：`case-trust-unimplemented.json` 原来只有 `code/title/why_not/needs` ——
    **没有追踪号、没有到期日、没有「怎么算已实装」** ⇒ 「未实装」可以**永久**当借口。
    """

    def _g(self):
        return _gate_module()

    def _cases(self):
        return self._g().load_cases_from_dir()

    def _ctx(self, baseline=None):
        g = self._g()
        bl = baseline if baseline is not None else json.loads(
            BASELINE.read_text(encoding="utf-8"))
        return g.unimplemented_probe_context(self._cases(), bl)

    def _live_entries(self):
        return json.loads(UNIMPLEMENTED.read_text(encoding="utf-8"))["unimplemented"]

    # ── 红证语料（**显式夹具**，不再借现行登记册）──────────────────────────────
    # 登记册清空（#4155 撤登记）后，借现行登记册当语料 = 红证集体变成空断言：
    # `entries[0]` ⇒ IndexError、`len(...) == len([])` ⇒ `0 == 0` 恒真。夹具用**活着的**探针
    # （现行库上非空）⇒「僵尸判据」那一格仍能真红。
    def _fixture_entries(self):
        return [copy.deepcopy(_FIXTURE_ENTRY)]

    def _fixture_registry(self, tmp_path, entries=None):
        """夹具登记册落盘（供 `judge_unimplemented_manifest(path=…)` 与 CLI
        `--unimplemented <path>` 走**外壳**路径；判据本体不读文件，只有外壳读）。"""
        p = tmp_path / "unimplemented-fixture.json"
        p.write_text(json.dumps(
            {"_comment": "红证夹具（**不是**真实登记）", "_source": "test fixture",
             "unimplemented": self._fixture_entries() if entries is None else entries},
            ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return p

    # ── 负例：现行清单必须全绿（main 不许被自己的收紧判红）──────────────────
    def test_live_manifest_passes_all_judgements(self):
        """现行登记册在四格判据下全绿（收紧不得把 main 弄红）。

        ⚠️ 2026-09-26 起登记册**为空** ⇒ 本条是「空集上的负例」（`v == []` 恒真）。有意保留：
        它现在证的是「空登记册不被判违规」。**红证的判别力**由上面那批夹具用例承担
        （`_fixture_entries()`），**「空是被解释过的」**由 `TestWithdrawnRegistrations` 承担。
        """
        v = tax.judge_unimplemented(self._live_entries(), today="2026-09-18",
                                    probe_context=self._ctx())
        assert v == [], f"现行未实装登记被判违规（收紧把 main 弄红了）：{v}"
        g = self._g()
        guard = g.judge_unimplemented_manifest(UNIMPLEMENTED, today="2026-09-18",
                                              cases=self._cases(),
                                              baseline=json.loads(
                                                  BASELINE.read_text(encoding="utf-8")),
                                              issue_check=False)
        assert not guard["blocking"], guard
        assert guard["sync"] == [], guard["sync"]

    # ── 红证 ①：缺任一字段 ⇒ 红，并指名缺哪个 ────────────────────────────────
    def test_missing_field_names_the_missing_field(self):
        entries = self._fixture_entries()
        del entries[0]["issue"]
        v = tax.judge_unimplemented(entries, today="2026-09-18", probe_context=self._ctx())
        codes_hit = {x["code"] for x in v}
        assert tax.UNIMPLEMENTED_VIOLATION_CODES["MISSING_FIELD"]["code"] in codes_hit, v
        assert any("issue" in x["detail"] for x in v), (
            f"缺字段的报错必须**指名**缺哪个：{v}"
        )
        # 而**完整**的那几条不得被连坐（判据要能分辨自己红在哪）
        assert {x["entry"] for x in v} == {entries[0]["code"]}, v

    def test_blank_how_to_verify_is_a_missing_field(self):
        entries = self._fixture_entries()
        entries[0]["how_to_verify"] = "   "  # 空串/空白 = 没写（不许用空值凑数）
        v = tax.judge_unimplemented(entries, today="2026-09-18", probe_context=self._ctx())
        assert any(x["code"] == tax.UNIMPLEMENTED_VIOLATION_CODES["MISSING_FIELD"]["code"]
                   and "how_to_verify" in x["detail"] for x in v), v

    def test_issue_must_be_a_positive_int(self):
        for bad in ("4045", 0, -3, True):
            entries = self._fixture_entries()
            entries[0]["issue"] = bad
            v = tax.judge_unimplemented(entries, today="2026-09-18",
                                        probe_context=self._ctx())
            assert any(x["code"] == tax.UNIMPLEMENTED_VIOLATION_CODES["MISSING_FIELD"]["code"]
                       and "issue" in x["detail"] for x in v), (bad, v)

    # ── 红证 ②：expires 已过 ⇒ 红（非法/缺失按已到期处理）────────────────────
    def test_expired_registration_blocks(self):
        entries = self._fixture_entries()
        entries[0]["expires"] = "2026-09-17"  # 昨天
        v = tax.judge_unimplemented(entries, today="2026-09-18", probe_context=self._ctx())
        assert any(x["code"] == tax.UNIMPLEMENTED_VIOLATION_CODES["EXPIRED"]["code"]
                   for x in v), f"到期未实装未判红（可以静默续期）：{v}"
        # 负例（R2）：到期日 = 今天之后 ⇒ 不得判红
        entries[0]["expires"] = "2026-09-19"
        v2 = tax.judge_unimplemented(entries, today="2026-09-18", probe_context=self._ctx())
        assert not any(x["code"] == tax.UNIMPLEMENTED_VIOLATION_CODES["EXPIRED"]["code"]
                       for x in v2), v2

    def test_malformed_expires_is_treated_as_expired(self):
        entries = self._fixture_entries()
        entries[0]["expires"] = "下个月"  # 乱码 = 按已到期（fail-closed）
        v = tax.judge_unimplemented(entries, today="2026-09-18", probe_context=self._ctx())
        assert any(x["code"] == tax.UNIMPLEMENTED_VIOLATION_CODES["EXPIRED"]["code"]
                   for x in v), v
        assert tax.iso_date_or_expired("2026-13-45") == "0000-00-00"

    # ── 红证 ③：追踪单已 CLOSED ⇒ 红（网络格，注入 fetcher）──────────────────
    def test_closed_issue_blocks(self, tmp_path):
        """**判别力对照臂**：登记册里只要有条目指向一条**已 CLOSED** 的追踪单 ⇒ 判红。

        ⚠️ 这条就是「撤登记 vs 留登记」的分水岭：2026-09-26 之前两条口径型登记都指向 #4155
        ⇒ #4155 一关，**全队列**的 PR 都会因此红（`CASE-TRUST-UNIMPL-ISSUE-CLOSED`，#5506 实测）。
        本判据打的是**夹具**（登记册已清空）：它证明「留在册 + 追踪单 CLOSED」**照样会红**
        —— 即撤登记不是措辞偏好，而是唯一能解除 issue 依赖的形态。
        """
        g = self._g()
        entries = self._fixture_entries()
        closed_no = entries[0]["issue"]
        # 期望集 = **所有**指向该单的登记（不假定 `entries[0]` 的单号在清单里独一份）：
        # 原写法写死了「只有 entries[0] 会被判 closed」⇒ 一旦多条登记共用一个追踪单
        # （现实形态：#4155 同时承载两条口径型登记）就假红。判据的判别力不变：
        # 该单的登记必须**全部**被判 closed、其它单的登记一条都不许被连坐。
        expect = [e["code"] for e in entries if e["issue"] == closed_no]
        assert expect == [_FIXTURE_ENTRY["code"]], expect  # 夹具非空（否则本用例会退化成空跑）
        res = g.check_unimplemented_issues(entries, fetcher=lambda n: (True, "closed")
                                           if n == closed_no else (True, "open"))
        assert [c["entry"] for c in res["closed"]] == expect, res
        assert res["unverifiable"] == [], res
        # 端到端（不碰网络）：把 fetcher 注入到外壳 → blocking
        guard = g.judge_unimplemented_manifest(
            self._fixture_registry(tmp_path, entries), today="2026-09-18", cases=self._cases(),
            baseline=json.loads(BASELINE.read_text(encoding="utf-8")),
            fetcher=lambda n: (True, "closed") if n == closed_no else (True, "open"))
        assert guard["blocking"], "追踪单已 CLOSED 却未阻塞（借口可以过期不销）"
        assert [c["entry"] for c in guard["closed"]] == expect, guard["closed"]
        text = g.render_report([], [], [], set(), guard["entries"], unimpl_guard=guard)
        assert tax.UNIMPLEMENTED_VIOLATION_CODES["ISSUE_CLOSED"]["code"] in text, text[-1200:]

    def test_missing_issue_number_is_blocking_too(self):
        """编号不存在（404 笔误）= 假借口 ⇒ 阻塞（否则 `issue: 1` 就能买永久豁免）。"""
        g = self._g()
        entries = self._fixture_entries()
        res = g.check_unimplemented_issues(entries,
                                          fetcher=lambda n: (True, "missing"))
        assert len(res["closed"]) == len(entries) == 1, res

    def test_unverifiable_issue_state_is_printed_not_passed(self, tmp_path):
        """三态照实读：取不到 ⇒ `unverifiable` + 报告打印「⏭️ 未跑判定 … 不是「通过」」。

        **不**因此判红（网络抖动/匿名限额不该制造假红），但**也不静默** ——
        断开网络就能绕过这条判据的口子，由「到期即红」「僵尸即红」两条零网络判据兜住。

        ⚠️ **夹具语料 ⇒ 另一个独立阻塞格会亮**：夹具登记册 ≠ 空 `tax.UNIMPLEMENTED`
        ⇒ `sync`（同源格）非空。故断言必须打到「取不到」**自己**那一格
        （`violations == [] and closed == []` + `blocking` 只由同源格决定）——
        直接写 `not blocking` 会把同源格的红算到本格头上（§23 B1 的反面）。
        """
        g = self._g()
        guard = g.judge_unimplemented_manifest(
            self._fixture_registry(tmp_path), today="2026-09-18", cases=self._cases(),
            baseline=json.loads(BASELINE.read_text(encoding="utf-8")),
            fetcher=lambda n: (False, "gh 未接线（夹具）"))
        assert guard["violations"] == [] and guard["closed"] == [], guard
        assert bool(guard["sync"]) is guard["blocking"], (
            f"除「同源格」之外还有别的格在阻塞（取不到**本身**不该判红）：{guard}"
        )
        assert len(guard["unverifiable"]) == len(guard["entries"]) == 1, guard
        text = g.render_report([], [], [], set(), guard["entries"], unimpl_guard=guard)
        assert "⏭️ 未跑判定" in text and "不是「通过」" in text, text[-1200:]

    # ── 红证 ④：僵尸登记 ⇒ 红 ───────────────────────────────────────────────
    def test_zombie_registration_blocks(self):
        """口径已被修好/绕开 ⇒ 登记必须撤：探不到存活证据即红（否则永久留在清单里）。"""
        g = self._g()
        empty_ctx = g.unimplemented_probe_context([], {})   # 空用例库 + 空清单
        # drift 那条的口径在**别处**（`scripts/drift_audit.py`）⇒ 用「已复用统一对账」的
        # 源码文本把它一并置为不成立（否则本用例只证了 4/5 条探针会红）
        empty_ctx["drift_audit_source"] = "from case_trust_gate import reconcile_baseline"
        entries = self._fixture_entries()
        v = tax.judge_unimplemented(entries, today="2026-09-18",
                                    probe_context=empty_ctx)
        zombies = [x for x in v if x["code"] == tax.UNIMPLEMENTED_VIOLATION_CODES["ZOMBIE"]["code"]]
        assert len(zombies) == len(entries) == 1, (
            f"口径全不成立时仍不判僵尸：{v}"
        )
        assert all("探不到任何存活证据" in x["detail"] for x in zombies), zombies

    def test_unregistered_probe_is_a_zombie(self):
        """`hit_probe` 未注册 ⇒ 僵尸（不许用「探针永远为真」凑数）。"""
        entries = self._fixture_entries()
        entries[0]["hit_probe"] = "always_true_please"
        v = tax.judge_unimplemented(entries, today="2026-09-18", probe_context=self._ctx())
        assert any(x["code"] == tax.UNIMPLEMENTED_VIOLATION_CODES["ZOMBIE"]["code"]
                   and "未注册" in x["detail"] for x in v), v

    def test_every_registered_probe_can_go_empty(self):
        """退化守卫：每条探针**在使用它的登记上**都必须能变空（否则判据不会红）。

        ⚠️ 语料 = **夹具 + 现行 `tax.UNIMPLEMENTED`**：登记册清空后只遍历后者 = 零条 = 空跑。
        """
        g = self._g()
        ctx_zombie = g.unimplemented_probe_context([], {})   # 空用例库 + 空清单
        ctx_zombie["drift_audit_source"] = "from case_trust_gate import reconcile_baseline"
        corpus = self._fixture_entries() + list(tax.UNIMPLEMENTED)
        assert corpus, "探针退化守卫没有语料 ⇒ 空跑成绿"
        for item in corpus:
            probe = tax.UNIMPLEMENTED_HIT_PROBES[item["hit_probe"]]
            assert probe(ctx_zombie) == [], (
                f"探针 {item['hit_probe']} 在「口径不成立」的上下文里仍非空 ⇒ 它不会红"
            )
            assert probe(self._ctx()) != [], (
                f"探针 {item['hit_probe']} 在现行库上为空 ⇒ 现行登记是僵尸（收紧会误红 main）"
            )
        # drift 探针在**读不到源码**时必须按存活处理（不许把「读不到」读成「已实装」）
        assert tax.UNIMPLEMENTED_HIT_PROBES["drift_audit_diff_scoped_stale"](
            {"cases": [], "baseline": {}, "drift_audit_source": None}), (
            "读不到 drift_audit 源码时被判成僵尸 ⇒ 会凭空判红别人的包（假红）"
        )

    def test_manifest_must_match_taxonomy(self):
        """登记清单必须与 `tax.UNIMPLEMENTED` **同源**（判据读的与人读的是一份）。"""
        g = self._g()
        entries = self._fixture_entries()
        entries.append({**entries[0], "code": "FAKE-CODE-FOR-RED-PROOF"})
        issues = g.unimplemented_sync_issues(entries, tax.UNIMPLEMENTED)
        assert issues, "清单比 taxonomy 多一条却不同源报错 ⇒ 两处口径可静默分叉"
        assert "FAKE-CODE-FOR-RED-PROOF" in issues[0], issues

    def test_live_manifest_is_in_sync_with_taxonomy(self):
        """负例（R2）：现行两处必须同源（否则本包自己就先红了）。"""
        g = self._g()
        assert g.unimplemented_sync_issues(self._live_entries(), tax.UNIMPLEMENTED) == []

    # ── 端到端：真跑脚本、真退出码（函数级绿 ≠ CI 绿）────────────────────────
    def test_script_exits_1_on_missing_field_and_on_expired(self, tmp_path):
        """端到端契约：缺字段 / 已到期 ⇒ 真脚本 exit 1，且报错**指名**。

        ⚠️ 夹具登记册与 `tax.UNIMPLEMENTED`（空）必然「**不同源**」⇒ 退出码是
        「同源格 + 目标格」两个**独立**阻塞格的共同结果。故判据必须打在**目标格自己的 detail**
        （`缺必填字段：issue` / `已到期：expires` 那两句）上，**不能只看 exit code** ——
        只看退出码 = 把同源格的红记到目标格头上（`migao-dev-flow` §23 B1
        「判据语料必须排除判据自身」的反面：红证变了红，但不是你要证的那条）。
        """
        for name, mutate, needle in (
            ("缺 issue", lambda e: e.pop("issue"), "缺必填字段：issue"),
            ("已到期", lambda e: e.update({"expires": "2026-09-17"}), "已到期：`expires`"),
        ):
            entries = self._fixture_entries()
            mutate(entries[0])
            tmp = self._fixture_registry(tmp_path, entries)
            # 进程内真跑（#5365）：argv 逐字不变，含 `--unimplemented <tmp>`
            r = run_gate(["--base", "HEAD", "--unimplemented", str(tmp), "--no-issue-check"])
            assert r.returncode == 1, (
                f"「{name}」未让脚本 exit 1（假绿）：\nstdout={r.stdout[-1500:]}"
            )
            assert needle in r.stdout, f"「{name}」的报错未指名：\n{r.stdout[-1500:]}"
        # 负例（R2）：**现行**清单（空）⇒ 必须 exit 0（收紧不得把现行登记判红）
        # ⚠️ **本文件有意保留的唯一一次真子进程调用**（#5365 削减后仍留作锚点）：
        # 其余调用点都走进程内 `run_gate()`（同一次真执行，只省解释器启动 / 冷导入 /
        # 子进程侧无 memo 的全量语料重解析），而 **CLI 外壳**本身
        # （`__main__` 守卫 + `sys.exit(main())` 接线 + 真退出码）只有真起进程才判得到
        # ⇒ 砍掉它 = 这一层判据变空断言。它也是最便宜的一格（`--no-issue-check`，无网络）。
        ok = subprocess.run([sys.executable, str(GATE), "--base", "HEAD",
                             "--unimplemented", str(UNIMPLEMENTED), "--no-issue-check"],
                            capture_output=True, text=True, cwd=str(REPO_ROOT))
        assert ok.returncode == 0, f"现行登记被判红：\n{ok.stdout[-2000:]}"
        assert "未实装登记：**0 条**" in ok.stdout, (
            f"空登记册在报告里不可见（与「压根没读」同形）：\n{ok.stdout[-2000:]}"
        )

    def test_report_lists_the_contract_for_each_registration(self, tmp_path):
        """报告必须打印追踪单/到期/探针/存活证据（否则「为什么说它活着」无据可查）。

        ⚠️ 语料 = **夹具登记册**：登记册清空后拿现行文件跑 ⇒ `for item in guard["entries"]`
        零轮 = 空跑（下面两条「跑了要长得像跑了」的断言也会失去对象）。
        """
        g = self._g()
        guard = g.judge_unimplemented_manifest(
            self._fixture_registry(tmp_path), today="2026-09-18", cases=self._cases(),
            baseline=json.loads(BASELINE.read_text(encoding="utf-8")), issue_check=False)
        assert len(guard["entries"]) == 1, guard
        text = g.render_report([], [], [], set(), guard["entries"], unimpl_guard=guard)
        for item in guard["entries"]:
            assert f"追踪单 #{item['issue']}" in text, text[-1500:]
            assert f"到期 {item['expires']}" in text, text[-1500:]
            assert f"僵尸判据 {item['hit_probe']}" in text, text[-1500:]
            assert "存活证据" in text and "怎么算已实装" in text, text[-1500:]
        # 「跑了」也要长得像「跑了」：核过 N 条全 OPEN 必须打印（否则与「压根没跑」同形）
        guard2 = g.judge_unimplemented_manifest(
            self._fixture_registry(tmp_path), today="2026-09-18", cases=self._cases(),
            baseline=json.loads(BASELINE.read_text(encoding="utf-8")),
            fetcher=lambda n: (True, "open"))
        text2 = g.render_report([], [], [], set(), guard2["entries"], unimpl_guard=guard2)
        assert "追踪单状态已核" in text2 and "全部 **OPEN**" in text2, text2[-1200:]


# ══════════════════════════════════════════════════════════════════════════════
# 五之四之二、**撤登记**台帐（2026-09-26：#4155 两条口径型登记撤 ⇒ 登记册清空）
# ══════════════════════════════════════════════════════════════════════════════

class TestWithdrawnRegistrations:
    """撤登记**不是**「已实装」：接受的缺口 + 重启条件必须落在**机器可读**的台帐里。

    病灶（两条，互为镜像）：
      · **留登记 + 追踪单 CLOSED ⇒ 全队列红**（#5506 实测 6 条 PR 同时 BLOCKED，而它们的 diff
        与登记册毫无关系）⇒ 要解除对 issue 的依赖，**唯一**的形态就是撤登记；
      · **撤完就没人记得** —— 登记册空了以后，若没有任何判据读「撤了什么、为什么、什么条件下重启」，
        空就会被读成「全部已实装」（`AGENTS.md` §11(c)⑤ 点名的反模式）。
    ⇒ 台帐 `assertion_taxonomy.WITHDRAWN_UNIMPLEMENTED` + 本组判据：**空必须是被解释过的**。
    """

    def _g(self):
        return _gate_module()

    WITHDRAWN_FIELDS = ("code", "kind", "title", "why_withdrawn", "evidence",
                        "restart_condition", "withdrawn", "tracking_issue")

    def test_ledger_entries_are_complete_and_carry_evidence_and_restart(self):
        """每条撤登记必须带**可复算依据**与**重启条件**（否则「有意不做」会腐烂成「已解决」）。"""
        led = tax.WITHDRAWN_UNIMPLEMENTED
        assert led, "撤登记台帐为空 —— 而登记册已空 ⇒ 「空」没有任何解释（空跑成绿的形态）"
        for w in led:
            missing = [f for f in self.WITHDRAWN_FIELDS if w.get(f) in (None, "", [], {})]
            assert not missing, f"撤登记 {w.get('code')} 缺字段：{missing}"
            assert w["kind"] in ("deliberate_non_implementation", "no_object"), (
                f"{w['code']} 的 kind 未知：{w['kind']!r} —— 只有「有意不做」与「口径已无对象」两类"
                "进本台帐（「已实装 ⇒ 撤」在上一组，语义相反）"
            )
            assert len(str(w["evidence"])) >= 20, (
                f"{w['code']} 的 evidence 太短（无法复算）：{w['evidence']!r}"
            )
            assert len(str(w["restart_condition"])) >= 20, (
                f"{w['code']} 的 restart_condition 太短（说不出什么会让它重启）："
                f"{w['restart_condition']!r}"
            )
            assert isinstance(w["tracking_issue"], int) and w["tracking_issue"] > 0, w
            assert str(w["withdrawn"]).count("-") == 2, w

    def test_withdrawn_codes_cannot_be_registered_again(self):
        """**不许再登记回来**（两份清单一起判：登记册 JSON + `tax.UNIMPLEMENTED`）。

        再登记 = 把「明知不做」读回「还没做」，而且它的追踪单已按撤登记关闭 ⇒ 会连带触发
        `ISSUE_CLOSED` 判红（挂 PR 队列，见 #5506）。判据 = 结构化读台帐（**不** grep 注释措辞）。
        """
        g = self._g()
        codes = [str(w["code"]) for w in tax.WITHDRAWN_UNIMPLEMENTED]
        assert codes, "撤登记台帐为空 ⇒ 本判据静默空跑成绿"
        live_json = json.loads(UNIMPLEMENTED.read_text(encoding="utf-8"))
        live_codes = [str(e.get("code")) for e in (live_json.get("unimplemented") or [])]
        live_tax = [str(e.get("code")) for e in tax.UNIMPLEMENTED]
        for code in codes:
            assert code not in live_codes, (
                f"{code} 已裁定**有意不做 / 无对象**并撤登记 ⇒ 不许再登记回 "
                f"{UNIMPLEMENTED.name}（再登记会让它的追踪单一关就判红）"
            )
            assert code not in live_tax, (
                f"`assertion_taxonomy.UNIMPLEMENTED` 里又出现 {code}（两份清单必须同源）"
            )
        # 反向：现行登记册里**每条**都得是真登记（有 issue/expires/探针），不能借台帐混淆
        assert g.unimplemented_sync_issues(live_json.get("unimplemented") or [],
                                           tax.UNIMPLEMENTED) == []

    def test_the_two_persona_burn_down_gaps_are_recorded_as_withdrawn(self):
        """本包的两条（#4155 的登记）必须在台帐里**指名**（防「悄悄删掉」被读成已实装）。"""
        by_code = {str(w["code"]): w for w in tax.WITHDRAWN_UNIMPLEMENTED}
        burn = by_code.get("CASE-TRUST-BURN-DOWN-SCOPE-CASE-TOUCHING-ONLY")
        persona = by_code.get("CASE-TRUST-ALL-CASES-PERSONA-ANNOTATED")
        assert burn is not None and persona is not None, sorted(by_code)
        # ① burn-down：撤的理由是**口径已无对象**（空账本 ⇒ 两种 scope 行为一致），且**未**改成 all_prs
        assert burn["kind"] == "no_object", burn["kind"]
        baseline = json.loads(BASELINE.read_text(encoding="utf-8"))
        assert baseline["violations"] == {} and baseline["violation_case_count"] == 0, (
            "账本已非空 ⇒ 「口径已无对象」不再成立，该口径重新有了对象（重启条件已发生）"
        )
        assert baseline["burn_down"]["scope"] == "case_touching_prs", (
            "scope 变了 ⇒ 撤登记的理由（口径不可观测）已不成立，台帐必须同步改判"
        )
        # ② persona：撤的理由是**有意不做**（不是已实装），且双端用例仍然存在
        assert persona["kind"] == "deliberate_non_implementation", persona["kind"]
        g = self._g()
        ctx = g.unimplemented_probe_context(g.load_cases_from_dir(), baseline)
        dual_leg = tax.UNIMPLEMENTED_HIT_PROBES["dual_leg_no_persona"](ctx)
        assert dual_leg, (
            "双端（persona 为空）用例归零 ⇒ 子集口径 == 全库口径（该设定已自动失效）"
            "⇒ 台帐必须改判，不能继续写「有意不做」"
        )
        assert "CASE-TRUST-SINGLE-LEG-NO-PERSONA" in str(persona["why_withdrawn"]), (
            "台帐必须写明**实装的是子集口径**（否则读者会把「没登记」读成「没有判据」）"
        )

    def test_live_registry_has_no_issue_dependency_while_empty(self):
        """登记册为空 ⇒ 门禁**零** issue 依赖（fetcher 一次都不许被调用）。

        这就是「两态皆绿」的可执行形态：**不看** #4155 是 OPEN 还是 CLOSED —— 压根不查它。
        非空时本条退回不适用（新登记照旧由 `ISSUE_CLOSED` 格管），故先判前提再判结论。
        """
        g = self._g()
        entries = json.loads(UNIMPLEMENTED.read_text(encoding="utf-8"))["unimplemented"]
        seen: list[int] = []

        def spy(n):
            seen.append(n)
            return (True, "closed")   # 最坏情形：**所有**追踪单都当作已关闭

        guard = g.judge_unimplemented_manifest(
            UNIMPLEMENTED, today="2026-09-18", cases=g.load_cases_from_dir(),
            baseline=json.loads(BASELINE.read_text(encoding="utf-8")), fetcher=spy)
        assert not guard["blocking"], guard
        if entries == []:
            assert seen == [], (
                f"登记册为空却仍去查追踪单 {seen} ⇒ 「解除 issue 依赖」没有成立"
            )
            assert guard["checked"] == 0, guard
            assert guard["closed"] == [] and guard["unverifiable"] == [], guard

    def test_report_makes_an_empty_registry_visible(self):
        """空登记册必须在报告里**看得见**，且与「压根没读」不同形（§16.7 禁空跑的第二面）。"""
        g = self._g()
        guard = g.judge_unimplemented_manifest(
            UNIMPLEMENTED, today="2026-09-18", cases=g.load_cases_from_dir(),
            baseline=json.loads(BASELINE.read_text(encoding="utf-8")), issue_check=False)
        assert guard["entries"] == [], guard["entries"]
        text = g.render_report([], [], [], set(), guard["entries"], unimpl_guard=guard)
        assert "未实装登记：**0 条**" in text, text[-1200:]
        assert "不是「未跑」" in text and "不是「全部已实装」" in text, text[-1200:]
        assert "WITHDRAWN_UNIMPLEMENTED" in text, (
            f"空登记册没指向撤登记台帐 ⇒ 读者只能自己猜「是没登记还是已实装」：{text[-1200:]}"
        )

    def test_withdrawal_ledger_is_not_a_second_unimplemented_registry(self):
        """台帐**不是**待实装清单：它的 tracking_issue **允许**已 CLOSED（这正是撤登记的目的）。"""
        g = self._g()
        # 把台帐条目硬塞进登记册 ⇒ 必须被判红（否则「撤登记」可以被当成「换个地方挂着」）
        v = tax.judge_unimplemented(
            [dict(w) for w in tax.WITHDRAWN_UNIMPLEMENTED],
            today="2026-09-18",
            probe_context=g.unimplemented_probe_context(g.load_cases_from_dir(), {}))
        assert v, "台帐条目塞进登记册却全绿 ⇒ 台帐会被当成第二份登记册（issue 依赖又回来了）"
        # 而台帐自身的 `tracking_issue` 已 CLOSED **不**参与任何判据（门禁只读 UNIMPLEMENTED）
        seen: list[int] = []
        g.check_unimplemented_issues([], fetcher=lambda n: (seen.append(n), (True, "closed"))[1])
        assert seen == [], "空登记册不该查任何追踪单"


# ══════════════════════════════════════════════════════════════════════════════
# 五之五、对账基准与被测对象对齐（本次纠偏：没碰受管面的 PR 不背别人的 prune）
# ══════════════════════════════════════════════════════════════════════════════

class TestReconcileBaseAlignment:
    """实测病灶（2026-09-18）：纯文档 PR 因 main 侧别人的 prune 被判「基线增长」= 假红。

    复现（`docs/4041-archive`，`--base origin/main`，分支零用例/零清单改动）：

    ```
    ❌ burn-down 预算（生效配置读 base(origin/main)）：…
       本次净变化：条目 135→135（+0），违规码 214→215（+1）
      · 基线**增长**了 … ⇒ 新增豁免（R4）
    ```

    判据与被测对象不对齐：分支里那份 215 码的清单是**它的分叉点状态**（一个字节没改），
    214 是 main 侧别人的 prune 结果。规则 = **未触碰受管面 ⇒ 基准取分叉点**；
    **触碰了 ⇒ 一律按 `origin/main` 比**（一个字不松）；生效**配置**永远取 `origin/main`。
    """

    def _g(self):
        return _gate_module()

    def test_touching_managed_surface_keeps_origin_main_baseline(self):
        """触碰用例库 / 豁免清单 ⇒ 基准仍是 `origin/main`（不许借此放宽）。"""
        g = self._g()
        main_base = {"violations": {"A": {"codes": ["X"]}}, "burn_down": CFG}
        for touched in ({"cases_dir": [".github/cases/x.yml"], "case_yml": [], "baseline": []},
                        {"cases_dir": [], "case_yml": [], "baseline":
                         [".github/case-trust-baseline.json"]}):
            base, name, note = g.select_reconcile_base("origin/main", touched, main_base)
            assert base is main_base, (touched, name, note)
            assert name == "base(origin/main)", name
            assert "触碰了受管面" in note, note

    def test_untouched_pr_compares_against_the_fork_point(self):
        """**红证 C②（改前红 / 改后绿）**：main 侧 prune 过清单，而本 PR 一个字节没改。

        · 改前：基准 = `origin/main`（被 prune 到更短）⇒ 分支那份「更大」⇒
          net 为负 ⇒ 报「基线**增长**了 ⇒ 新增豁免（R4）」⇒ 假红；
        · 改后：基准 = 分叉点那份（与分支自己的清单一致）⇒ net 0 ⇒ 不红。
        """
        g = self._g()
        fork = _bd_baseline(4, cfg=CFG)                       # 分叉点时 4 条
        branch = copy.deepcopy(fork)                          # 本 PR 没碰过它（照抄）
        pruned_main = _bd_baseline(3, cfg=CFG)                # main 侧别人 prune 掉 1 条

        before = g.burn_down_verdict(pruned_main, branch, "2026-09-18",
                                     case_files_touched=False)
        assert before["blocking"], (
            f"夹具前提：旧口径（基准=origin/main）应当因 main 侧 prune 判红（这才是假红）：{before}"
        )
        assert any("增长" in r for r in before["reasons"]), before["reasons"]

        after = g.burn_down_verdict(fork, branch, "2026-09-18", case_files_touched=False,
                                    config_baseline=pruned_main,     # 配置仍读 origin/main
                                    count_base="merge-base(deadbeef)")
        assert not after["blocking"], f"纠偏后仍判红（假红未修）：{after['reasons']}"
        assert after["net"]["entries"] == [4, 4] and after["net"]["codes"] == [4, 4], after["net"]
        assert after["source"] == "base(origin/main)", (
            f"生效配置必须仍读 origin/main（否则陈旧分支被按旧口径放行）：{after['source']}"
        )

    def test_fork_point_selection_uses_merge_base_when_untouched(self):
        """未触碰受管面 ⇒ 真的去读 `merge-base` 那份清单（不是嘴上说说）。"""
        g = self._g()
        # ⚠️ `main_baseline` 用**非空**夹具（不再传 `{"violations": {}}`）：本测试的落点是
        # 「是否去读了 merge-base」这一行为，而**空基线**会让它在两种合法情形下**同形**
        # ——① 读到了 merge-base 的那份清单、② merge-base 取不到（浅克隆）而 fail-closed
        # 退回 main。后者在浅克隆下必然发生 ⇒ 旧写法会无条件红（且与「浅克隆」无关地
        # 误导排查）。改成非空夹具后，`base` 恒为「merge-base 那份 ∨ main 那份」，两者都非空
        # ⇒ 断言只对**真的没读到**（返回 None/空 dict）判红 —— 判别力一格未降。
        main_baseline = {"violations": {"X-001": {"codes": ["CASE-TRUST-EMPTY-ASSERTION"]}},
                         "burn_down": CFG}
        base, name, note = g.select_reconcile_base(
            "HEAD", {"cases_dir": [], "case_yml": [], "baseline": []}, main_baseline)
        assert name.startswith("merge-base("), name
        assert "未触碰受管面" in note, note
        assert isinstance(base, dict) and "violations" in base, (
            "分叉点清单没读到（返回了空/None ⇒ 判据会在空账本上静默通过）"
        )

    def test_merge_base_unavailable_falls_back_to_strict_and_says_so(self):
        """浅克隆取不到 merge-base ⇒ **退回严格口径**并说明（fail-closed，不偷偷放宽）。"""
        g = self._g()
        main_base = {"violations": {"A": {"codes": ["X"]}}, "burn_down": CFG}
        real = g.merge_base
        g.merge_base = lambda ref: None
        try:
            base, name, note = g.select_reconcile_base(
                "origin/main", {"cases_dir": [], "case_yml": [], "baseline": []}, main_base)
        finally:
            g.merge_base = real
        assert base is main_base and name == "base(origin/main)", (name, note)
        assert "取不到" in note and "fail-closed" in note, note

    def test_missing_fork_point_baseline_falls_back_to_strict(self):
        """分叉点上没有清单 ⇒ 退回严格口径（否则计数基准是空账本 ⇒「只许缩短」恒真）。"""
        g = self._g()
        main_base = {"violations": {"A": {"codes": ["X"]}}, "burn_down": CFG}
        real = g.load_base_baseline
        g.load_base_baseline = lambda ref: None
        try:
            base, name, note = g.select_reconcile_base(
                "origin/main", {"cases_dir": [], "case_yml": [], "baseline": []}, main_base)
        finally:
            g.load_base_baseline = real
        assert base is main_base and name == "base(origin/main)", (name, note)
        assert "退回严格口径" in note, note

    def test_deleting_an_entry_still_blocks_when_managed_surface_touched(self):
        """**红证 C①（证明没放宽）**：删掉清单里「仍在违规」的条目 ⇒ 触碰受管面 ⇒ 照旧红。

        这条是纠偏的**边界证明**：想靠删条目偷偷新增豁免，就必须动豁免清单
        ⇒ 一定落在「触碰受管面」那一侧 ⇒ 基准仍是 `origin/main` ⇒ `dropped` 照样阻塞。
        """
        g = self._g()
        v = tax.judge_case(fixture_pg_013(), catalog=_seed_catalog())
        assert codes(v), "夹具前提：PG-013 当下确有违规码"
        main_base = {"violations": {"PG-013": {"codes": sorted(codes(v))}}}
        base, name, _ = g.select_reconcile_base(
            "origin/main",
            {"cases_dir": [], "case_yml": [],
             "baseline": [".github/case-trust-baseline.json"]},   # 本 PR 删了条目 ⇒ 触碰
            main_base)
        assert name == "base(origin/main)"
        recon = g.reconcile_baseline({"violations": {}}, {"PG-013": v}, base)
        assert [d["case_id"] for d in recon["dropped"]] == ["PG-013"], recon
        assert recon["blocking"], "删掉仍在违规的条目未被阻塞（新增豁免无门禁）"

    def test_stale_and_unregistered_are_independent_of_the_base(self):
        """`stale` / `unregistered` **与基准无关**（只用分支自己那份 + 全库重算）⇒ 不因纠偏放松。

        三者分工：`stale`=记了却不再命中；`unregistered`=判出却没人记；`dropped`=记了却被删。
        前两条与「基准是谁」无关 ⇒ 纠偏只影响 `dropped`，而后者对「没改过清单的 PR」
        本来就**不可能**成立（它没法删掉自己没碰过的条目）。
        """
        g = self._g()
        v = tax.judge_case(fixture_pg_013(), catalog=_seed_catalog())
        baseline = {"violations": {"PG-013": {"codes": ["CASE-TRUST-NOT-A-REAL-CODE"]}}}
        recon = g.reconcile_baseline(baseline, {"PG-013": v}, None)
        assert recon["stale"], "陈旧条目（记的码不再命中）未被报出"
        assert recon["unregistered"], "全库判出但清单没有的码未被报出"
        assert recon["blocking"], "两条与基准无关的判据必须阻塞"


# ══════════════════════════════════════════════════════════════════════════════
# 五之六、派生读数（rule_counts / violation_case_count / case_total）必须**可修好**
# ══════════════════════════════════════════════════════════════════════════════

class TestDerivedReadings:
    """实测缺陷：`账本不自洽` 的报错指引指向 `--prune-baseline`，而它**修不好** ——
    旧实现在「无条目可删」时直接早退（不重算派生读数）⇒ 门禁照旧红，
    报错把人引到死路（排查 2 轮才发现该用 `--regen-baseline`）。

    修法：① 报错指向真能修好的入口；② `--prune-baseline` 在只删不加通道内**同时重算派生读数**；
    ③ 重算若会增长 ⇒ **拒绝写回**（fail-closed）。
    """

    def _g(self):
        return _gate_module()

    def _corrupt_in_memory(self) -> dict:
        """造一份「派生读数与事实不一致」的账本（本类三条红证的注入源）。

        ⚠️ 不能假设 `rule_counts` 里一定已有非 0 项 —— **全清零是合法终态**
        （`burn_down.deadline` 要求的就是它；实测 2026-09-23 清掉最后两条违规后，
        旧写法 `next(k for k, n in rc.items() if n > 0)` 直接 `StopIteration`
        ⇒ 三条红证一起变成**错误**而不是结论）。改成：优先取现有的非 0 项（保住原语义），
        全 0 时**自造**一个非 0 项（注入点，任何规则码都行 —— 只要与事实不符即可）。
        """
        data = json.loads(BASELINE.read_text(encoding="utf-8"))
        rc = dict(data["rule_counts"])
        code = next((k for k, n in rc.items() if n > 0), None)
        if code is None:
            # 全清零：自造一个非 0 计数（不动事实 violations）⇒ 仍然是「读数撒谎」的注入
            code = sorted(rc)[0] if rc else sorted(tax.RULES_BY_CODE)[0]
        rc[code] = rc.get(code, 0) + 1               # 只改派生读数，**不动事实**
        data["rule_counts"] = rc
        return data

    def test_integrity_blocks_on_stale_rule_counts(self):
        """红证 D①：派生读数与事实不一致 ⇒ **阻塞**（现状已红，这里锁住它不会退化）。"""
        g = self._g()
        recon = g.reconcile_baseline(self._corrupt_in_memory(), {})
        assert any("rule_counts 与 violations 不一致" in m for m in recon["integrity"]), recon
        assert recon["blocking"], "派生读数撒谎未阻塞（假读数）"

    def test_integrity_hint_points_to_a_command_that_fixes_it(self):
        """指引必须指向**能修好**的入口，并给出兜底（否则报错把人引到死路）。"""
        g = self._g()
        msg = g.reconcile_baseline(self._corrupt_in_memory(), {})["integrity"][0]
        assert g.PRUNE_COMMAND in msg, msg
        assert "会同时重算派生读数" in msg, msg
        assert g.REGEN_COMMAND in msg, msg

    def test_prune_recomputes_derived_readings_end_to_end(self, tmp_path):
        """红证 D②：真跑 `--prune-baseline` ⇒ **修好且不增长**（事实不变、读数归位）。"""
        tmp = tmp_path / "baseline.json"
        before = self._corrupt_in_memory()
        tmp.write_text(json.dumps(before, ensure_ascii=False, indent=2), encoding="utf-8")
                # 进程内真跑（#5365）：argv 逐字不变；`--prune-baseline` 的**写回**在这一侧同样发生
        gate = ["--base", "HEAD", "--baseline", str(tmp), "--no-issue-check"]
        red = run_gate(gate)
        assert red.returncode == 1, f"派生读数漂移未判红：\n{red.stdout[-1200:]}"
        assert "账本不自洽" in red.stdout, red.stdout[-1200:]

        fixed = run_gate([*gate, "--prune-baseline"])
        assert fixed.returncode == 0, f"修复入口自己失败了：\n{fixed.stdout}\n{fixed.stderr}"
        assert "已重算派生读数" in fixed.stdout, fixed.stdout
        after = json.loads(tmp.read_text(encoding="utf-8"))
        assert after["violations"] == before["violations"], (
            "事实（violations）被改动了 —— 重算派生读数不得改变事实"
        )
        assert after["rule_counts"] == json.loads(
            BASELINE.read_text(encoding="utf-8"))["rule_counts"], "派生读数没归位"
        # ② 的加强版（用户裁定）：**逐键 diff 必须只落在三个纯派生字段上** ——
        # 口径（burn_down）与账本锚点（anchor_sha）**一个字都不许动**。
        assert after["burn_down"] == before["burn_down"], (
            f"重算派生读数夹带了口径变化：{before['burn_down']} → {after['burn_down']}"
        )
        assert after["anchor_sha"] == before["anchor_sha"], (
            f"重算派生读数夹带了锚点前移（{before['anchor_sha']} → {after['anchor_sha']}）"
            "—— 锚点前移是独立的语义变化，必须由 --regen-baseline 显式完成并打印"
        )
        changed_keys = {k for k in set(before) | set(after) if before.get(k) != after.get(k)}
        assert changed_keys <= {"rule_counts", "violation_case_count", "case_total"}, (
            f"写回的键超出「纯派生字段」范围：{sorted(changed_keys)}"
        )
        assert "未改动 `burn_down` 与 `anchor_sha`" in fixed.stdout, fixed.stdout
        green = run_gate(gate)
        assert green.returncode == 0, f"修好后门禁仍红：\n{green.stdout[-1200:]}"

    def test_prune_refuses_to_write_when_recompute_would_grow(self):
        """红证 D③：重算若**会增长** ⇒ 拒绝写回（fail-closed；不许静默改变事实）。

        为什么用纯函数注入而不是端到端：`render_pruned_baseline` 只保留「既记了、现在仍命中」
        的码 ⇒ **构造上**不会增长。既然端到端造不出增长，就必须把守卫本身做成可注入的
        纯函数并单独证红 —— 否则这条守卫就是「基于口头保证的护栏」。
        """
        g = self._g()
        old = {"violations": {"A": {"codes": ["X"]}}, "case_total": 316}
        grown = {"violations": {"A": {"codes": ["X"]}, "B": {"codes": ["Y"]}}, "case_total": 316}
        assert g.derived_growth_guard(old, grown), "重算引入增长却未拒绝"
        assert g.derived_growth_guard(
            old, {"violations": {"A": {"codes": ["X", "Z"]}}, "case_total": 316}), "码数增长未被拒绝"
        assert g.derived_growth_guard(
            old, {"violations": {"A": {"codes": ["X"]}}, "case_total": 300}), (
            "case_total 变小（= 用例被删）未被拒绝"
        )
        # ③ 夹带语义变化同样必须拒绝：口径被改 / 锚点被推进（都不是「重算读数」）
        assert g.derived_growth_guard(
            {**old, "anchor_sha": "aaa"}, {**old, "anchor_sha": "bbb"}), (
            "anchor_sha 被推进却未拒绝（锚点前移会夹带在 chore 提交里悄悄发生）"
        )
        assert g.derived_growth_guard(
            {**old, "burn_down": {"per_pr_min": 1}}, {**old, "burn_down": {"per_pr_min": 0}}), (
            "burn_down 被改动却未拒绝"
        )
        # 负例（R2）：同量或收缩 ⇒ 不拦
        assert not g.derived_growth_guard(old, old)
        assert not g.derived_growth_guard(old, {"violations": {}, "case_total": 316})


# ══════════════════════════════════════════════════════════════════════════════
# 六、红证留档（防事后改写）
# ══════════════════════════════════════════════════════════════════════════════

class TestRedProofRecord:
    def test_red_proof_is_documented(self):
        assert REDPROOF.exists(), f"红证留档缺失：{REDPROOF}"
        text = REDPROOF.read_text(encoding="utf-8")
        for needle in ("补门禁之前", "补门禁之后", "RED-PROOF-BEFORE", "GREEN-PROOF-AFTER"):
            assert needle in text, f"红证留档缺少标记 {needle!r}"

    def test_red_proof_covers_every_rule_code(self):
        text = REDPROOF.read_text(encoding="utf-8")
        missing = [r["code"] for r in tax.RULES if r["code"] not in text]
        assert not missing, f"红证留档未覆盖这些规则码：{missing}"

    def test_unregistered_violation_blocks(self):
        """#4046：**未登记**违规（基线里没有、全库判出）必须**阻塞**（不再是「只报告」）。

        红证：把 `blocking` 改回 `bool(stale or dropped or integrity)` ⇒ 本用例红。
        翻转前置（存量未登记清零）：`#4078` 修 `PR-026` + 本 PR 修 `PR-025`/`PR-027`
        ⇒ 全库判出 == 清单条目数、未登记 0 条 —— 故此刻翻转不会误伤在飞 PR。
        """
        gate = _gate_module()
        v = tax.judge_case(fixture_pg_013(), catalog=_seed_catalog())
        assert codes(v), "夹具前提：该用例当下确有违规码"
        # 基线里**完全没有**这条用例 ⇒ 它判出的所有码都是「未登记」
        recon = gate.reconcile_baseline({"violations": {}}, {"PG-013": v})
        assert [u["case_id"] for u in recon["unregistered"]] == ["PG-013"], recon["unregistered"]
        assert recon["blocking"], (
            "未登记违规未被阻塞 —— 它会在基线外静默躺着（「不会红的判据」的另一形态）"
        )
        # 负例（R2）：全部违规都已如实入账 ⇒ **不得**判成未登记（否则全库永远红）
        recorded = {"violations": {"PG-013": {"codes": sorted({x["code"] for x in v})}}}
        recon2 = gate.reconcile_baseline(recorded, {"PG-013": v})
        assert recon2["unregistered"] == [], recon2["unregistered"]

    def test_report_says_unregistered_blocks(self):
        """报告口径必须与实现一致（不许留「只报告」这类假真值）。"""
        gate = _gate_module()
        v = tax.judge_case(fixture_pg_013(), catalog=_seed_catalog())
        recon = gate.reconcile_baseline({"violations": {}}, {"PG-013": v})
        text = gate.render_report([], [], recon["stale"], set(), list(tax.UNIMPLEMENTED),
                                  recon=recon)
        assert "未登记违规" in text and "阻塞" in text, text
        assert "只报告" not in text, "报告仍在说「只报告」= 与实现相反（假真值）"


# ══════════════════════════════════════════════════════════════════════════════
# 十一、`or` 期望里的写工具必须**两种形态同口径**（#3778「调用了 ≠ 成了」的判据面一格）
# ══════════════════════════════════════════════════════════════════════════════

class TestDictFormOrWriteVisibility:
    """`expectations` 的 dict 形态与字符串形态必须**同口径**拆 ` or `。

    病灶（#3778 现场取证，2026-09-25）：拆分支原先只实现在**字符串**分支上，而
    `.github/cases/*.yml`（**门禁真正判的那份源**）一律写 dict ⇒
    `{tool: "after_sales_manage or aftersale_create"}` 整串被当成**一个工具名** ⇒
    `is_write_expectation()` 判读（该串不在 `WRITE_TOOLS`）⇒ 该用例**不再被分类为写用例**
    ⇒ 规则 a2（效果层断言）与规则 b（自清理）对它**静默失效**，且没有任何东西变红。
    生成物 `eval_cases/` 把 dict 渲染成**字符串**（走拆分分支）⇒ **同一棵树两套判定**。

    现取受影响面 = 3 条：`AS-003` / `AS-005` / `CH-009`（**#7048 P1 重锚后这三条已不再把写工具
    写在 `expectations` 里**，写声明只在效果层 ⇒ 本类现在守的是**同一套解析在期望面上的口径**
    （口径一体，不因用例搬家而作废）；那三条的**计底面**由 `effect_declared_write_tools()` 承担）。
    红证：把 `expectation_tools` 的 dict 分支改回「整串当一个工具名」⇒ 本类前四条全红。
    """

    @staticmethod
    def _dict_or_case(expr: str, **over) -> dict:
        case = {
            "id": "ZZ-001",
            "title": "合成：dict 形态的 or 期望",
            "user_inputs": ["帮我下单"],
            "expectations": [{"tool": expr}],
            "data_checks": [],
            "skip_reason": "",
        }
        case.update(over)
        return case

    def test_dict_form_or_alternative_is_visible(self):
        """dict 形态的 ` or ` 必须拆出**每一个**候选工具（含写工具）。"""
        tools = [t for t, _ in tax.expectation_tools(
            self._dict_or_case("interact or order_create"))]
        assert tools == ["interact", "order_create"], (
            f"dict 形态未拆 or（整串被当成一个工具名）⇒ 写工具对判据不可见：{tools}"
        )
        writes = [t for t, _ in tax.write_expectations(
            self._dict_or_case("interact or order_create"))]
        assert writes == ["order_create"], (
            f"含写工具的 dict-or 期望未被分类为写 ⇒ 效果层/自清理规则静默失效：{writes}"
        )

    def test_dict_form_and_string_form_are_identical(self):
        """同一条表达式两种形态必须得到**逐字相同**的结果（形态不得再分叉）。"""
        expr = "after_sales_manage or aftersale_create"
        as_dict = tax.expectation_tools(self._dict_or_case(expr))
        as_str = tax.expectation_tools(
            {**self._dict_or_case(expr), "expectations": [expr]})
        assert as_dict == as_str, (
            f"两种形态判定不一致（生成物走字符串分支、门禁走 dict 分支）:\n"
            f"  dict  = {as_dict}\n  str   = {as_str}"
        )
        # 判别力非空转：这条表达式里确实有一个写工具，两种形态都必须认出它
        assert [t for t, _ in tax.write_expectations(
            {**self._dict_or_case(expr), "expectations": [expr]})] == ["aftersale_create"]

    def test_dict_or_write_case_without_effect_assertion_is_blocked(self):
        """规则 a2 必须**真的被武装**：dict-or 里藏着写工具 ⇒ 无效果层断言即违规。"""
        v = codes(tax.judge_case(self._dict_or_case("interact or order_create"),
                                 catalog=_seed_catalog(), repo_root=REPO_ROOT))
        assert "CASE-TRUST-NO-EFFECT-ASSERTION" in v, (
            f"dict 形态 or 里的写工具没让规则 a2 命中 ⇒ 该规则对这一形态静默失效：{sorted(v)}"
        )
        # 补上效果层断言即销账（证明红的是「缺断言」而不是别的）
        fixed = self._dict_or_case(
            "interact or order_create", must_succeed=[{"tool": "order_create"}])
        assert "CASE-TRUST-NO-EFFECT-ASSERTION" not in codes(
            tax.judge_case(fixed, catalog=_seed_catalog(), repo_root=REPO_ROOT))

    def test_the_three_touched_cases_are_write_cases(self):
        """现取受影响面：这三条必须被判成**写用例**（本条即 #3778 第一批的坐标）。

        🔴 **2026-10-16 重新锚定（issue #7048 P1 · 项 B）—— 判据面换锚，不是放宽**：
        这三条（`AS-003` / `AS-005` / `CH-009`）原是 #3778 第一批的唯一坐标，其写身份来自
        **`expectations` 里的 ` or ` 分支**。按用户 2026-10-16「能力边界 终版」
        （**创建订单 / 其他单据类 ❌**、射程 = B 端生意管家），写分支**已从 `expectations` 移除**
        ⇒ 再用 `tax.write_expectations`（只读期望面）现算就得到空集、本条会把**正确**的重锚判红。
        换锚后的定义（与本文件的 `effect_declared_write_tools()` 同一份实现）：
        **声明了「某写工具必须成功」**（效果层 `must_succeed[<写工具>, only_if_called]`）**也算写用例**
        ⇒ 「写用例必须 ≥1 条效果层断言」这条规则的对象**没变少**，**一字未放宽**（见下条元守卫的
        非空下界断言 + `TestWriteEffectAssertionMustBeToolScoped` 的注入式红证）。
        判别力自证：把 `effect_declared_write_tools` 的写过滤摘掉 ⇒ 三条都认不出写工具 ⇒ 本条红；
        把 `CASE-TRUST-NO-EFFECT-ASSERTION` 的触发条件摘掉 ⇒ 下面那条元守卫红。
        """
        live = {str(c.get("id")): c for c in _gate_module().load_cases_from_dir()}
        for cid in ("AS-003", "AS-005", "CH-009"):
            assert cid in live, f"用例库解析不到 {cid} —— 判据坐标失效"
            writes = sorted({t for t, _ in effect_declared_write_tools(live[cid])})
            assert writes, (
                f"{cid} 未被分类为写用例（期望面 **与** 效果层面都认不出写声明）"
                f"⇒ 效果层规则对它静默失效"
            )
            assert tax.has_effect_assertion(live[cid]), f"{cid} 声明了写工具却无效果层断言"

    def test_library_wide_write_cases_all_declare_effect_assertions(self):
        """**类级元守卫**：全库写用例都必须有 ≥1 条效果层断言（`[backend-contract]` 分流外）。

        为什么需要它（而不是只留上面的逐条）：新写一条「dict-or 藏写工具」的用例时，
        上游没有任何东西会提醒作者补效果层断言 —— 这条把「同类进不来」变成机器可判。
        判据**不复制**：直接调判据单一源的 `judge_case`（口径只有那一处）。
        非空转：写用例数下界断言在下方（找不到写用例 ⇒ 本条会红，不会恒绿）。
        ⚠️ 计底面 = `effect_declared_write_tools()`（期望面 ∪ 效果层），比 `tax.is_write_case`
        （只读期望面）**更宽** ⇒ 覆盖「写声明只留在效果层」的那一族（#7048 重锚后的三种形态）；
        下界 ≥3 由 `tests/unit_ci_workflows/test_shared_fixture_write_restore.py` 的同源推导兜。
        """
        live = {str(c.get("id")): c for c in _gate_module().load_cases_from_dir()}
        write_cases = [cid for cid, c in live.items() if effect_declared_write_tools(c)]
        assert len(write_cases) >= 3, (
            f"全库只认出 {len(write_cases)} 条写用例 —— 判据疑似空转（写工具集/拆分失效）"
        )
        offenders = sorted(
            cid for cid in write_cases
            if "CASE-TRUST-NO-EFFECT-ASSERTION" in codes(
                tax.judge_case(live[cid], catalog=_seed_catalog(), repo_root=REPO_ROOT))
        )
        assert offenders == [], (
            f"这些写用例没有任何效果层断言（「调用了 ≠ 成了」）：{offenders}"
        )


class TestEffectDeclaredWriteCasesAreRecognised:
    """**计底面扩展**的注入式自证（issue #7048 P1 · 项 B 的类级固化）。

    `effect_declared_write_tools()` 把「写声明」的计底面从期望面扩到**效果层面** ——
    它必须**真的**补上那一格（否则三条坐标在重锚后会悄悄降级为读用例、规则 a2/b/f 静默失效），
    同时**不得**把读用例误判成写用例（误判 ⇒ 假红 + 给正确用例加无谓断言要求）。
    红证（两条，都会让本类红）：
      ① 把 `effect_declared_write_tools` 的效果层分支删掉（改回只读期望面）⇒ 第一条红；
      ② 把 `is_write_expectation` 的过滤摘掉（不做读写区分）⇒ 第二条红。
    """

    @staticmethod
    def _looks_like_tool(value) -> bool:
        """`expectation_tools` 的字符串分支是否会把该串当工具名（形状门，与判据同源）。"""
        return bool(tax._EXP_TOOL_RE.match(str(value).strip()))

    def test_reanchored_cases_are_still_write_cases(self):
        """重锚后的三条**仍是写用例** —— 期望面认不出写，效果层面必须认出。"""
        live = {str(c.get("id")): c for c in _gate_module().load_cases_from_dir()}
        for cid, tool in (("AS-003", "aftersale_create"),
                          ("AS-005", "aftersale_create"),
                          ("CH-009", "order_create")):
            case = live[cid]
            assert not [t for t, _ in tax.write_expectations(case)], (
                f"{cid} 的 `expectations` 里仍有写期望 ⇒ 重锚未生效（本类失去被测对象）"
            )
            recognised = {t for t, _ in effect_declared_write_tools(case)}
            assert tool in recognised, (
                f"{cid} 的效果层声明了 {tool}，计底面却没认出 ⇒ 它会被降级为读用例、"
                f"规则 a2/b/f 静默失效（实际认出：{sorted(recognised)}）"
            )
            assert "CASE-TRUST-NO-EFFECT-ASSERTION" not in codes(
                tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT)), (
                f"{cid} 是写用例却没有效果层断言（重锚把断言弄丢了）"
            )

    def test_effect_face_only_counts_specs_that_name_a_real_tool(self):
        """**不得放宽**：效果层面只认「指名真实工具」的条目 —— 读工具 / 纯断言串一律不算写。

        否则「多轮只读用例 + `db_verify`」会被误判成写用例（假红 + 无谓断言要求）。
        """
        db_read = {"id": "ZZ-901", "user_inputs": ["查订单"],
                   "db_verify": [{"fetch": "order", "checks": ["status==confirmed"]}],
                   "data_checks": ["查询完成"], "skip_reason": ""}
        assert [t for t, _ in tax.expectation_tools({**db_read, "expectations": [
            s for s in db_read["db_verify"]]})] == [], (
            "夹具前提被破坏：该 `db_verify` 条目的 `fetch` 形状本不应当被当成工具名"
        )
        assert effect_declared_write_tools(db_read) == [], (
            f"只读落库核对被误判为写声明：{effect_declared_write_tools(db_read)}"
        )
        assert not effect_declared_write_tools({**db_read, "db_verify": []}), (
            "无任何效果层条目时不得凭空造出写声明"
        )
        read_tool = {**db_read, "must_succeed": [{"tool": "order_query"}]}
        if self._looks_like_tool("order_query"):
            assert effect_declared_write_tools(read_tool) == [], (
                "读工具的效果层声明被误判成写用例"
            )


class TestWriteEffectAssertionMustBeToolScoped:
    """写用例的效果层证据必须**指名工具**（#3778 的类级固化，2026-09-25）。

    病灶（`AS-003` 的红证）：`data_checks: ["success=true"]` 在 runner 里的判定是
    `if "success=true" in exp_lower: return not result.get("error")` —— **只读轮级
    `event: error`**，工具级失败（`tool_result.result.success=false`）根本不算 ⇒ 它是
    「该轮没有轮级错误」，**任何工具成功都能满足**。于是「工单没建出来」也能绿。

    修法分两层，缺任一层都不算修好：
      ① 实例：`AS-003` 补 `must_succeed[aftersale_create]`（见其 merge_log）；
      ② 类级：规则 a2 改用 `has_write_effect_assertion`（只认 `EFFECT_FIELDS`）
         ⇒ **新**写用例再走这条形态会被判红，不会静默复现。

    红证：把 a2 的判据换回 `has_effect_assertion` ⇒ 本类第一条红。
    """

    @staticmethod
    def _write_case_with_round_level_success_only(**over) -> dict:
        case = {
            "id": "ZZ-002",
            "title": "合成：写用例只声明轮级 success=true",
            "user_inputs": ["帮我建一张售后工单"],
            "expectations": [{"tool": "aftersale_create"}],
            "must_succeed": [],
            "data_checks": ["success=true"],
            "namespaces": ["customer_phone:13800138000"],
            "precondition": [{"type": "order_count_for_phone",
                              "source": "13800138000", "max_growth": 1}],
            "skip_reason": "",
        }
        case.update(over)
        return case

    def test_round_level_success_true_does_not_count_for_write_cases(self):
        """轮级 `success=true` 不得充当写用例的效果层证据（工具无关 ⇒ 建失败也绿）。"""
        case = self._write_case_with_round_level_success_only()
        assert tax.has_effect_assertion(case), "夹具前提：它确实是「机器计分型」data_check"
        assert not tax.has_write_effect_assertion(case), (
            "写用例的工具级效果层判据把轮级 success=true 也算进去了 ⇒ 硬化失效"
        )
        v = codes(tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT))
        assert "CASE-TRUST-NO-EFFECT-ASSERTION" in v, (
            f"只靠轮级 success=true 的写用例未被判红 ⇒ 规则 a2 对这一形态静默失效：{sorted(v)}"
        )

    def test_tool_scoped_assertion_clears_it(self):
        """补一条指名工具的效果层断言即销账（证明红的是「缺工具级证据」而不是别的）。"""
        case = self._write_case_with_round_level_success_only(
            must_succeed=[{"tool": "aftersale_create"}])
        assert tax.has_write_effect_assertion(case)
        assert "CASE-TRUST-NO-EFFECT-ASSERTION" not in codes(
            tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT))

    def test_read_case_with_success_true_is_not_flagged(self):
        """负例（防扩大化）：**读**用例的 `success=true` 仍是合法证据，规则 a2 不适用。"""
        case = self._write_case_with_round_level_success_only(
            expectations=[{"tool": "order_query"}],
            namespaces=[], precondition=[])
        assert "CASE-TRUST-NO-EFFECT-ASSERTION" not in codes(
            tax.judge_case(case, catalog=_seed_catalog(), repo_root=REPO_ROOT))

    def test_live_library_has_no_such_write_case_left(self):
        """库级读数（现取）：全库已无「只靠轮级 success=true」的写用例。

        非空转：写用例数下界在下方 —— 认不出写用例时本条会红，不会恒绿。
        """
        live = {str(c.get("id")): c for c in _gate_module().load_cases_from_dir()}
        write_cases = [cid for cid, c in live.items() if tax.is_write_case(c)]
        assert len(write_cases) >= 3, f"只认出 {len(write_cases)} 条写用例 —— 判据疑似空转"
        offenders = sorted(cid for cid in write_cases
                           if not tax.has_write_effect_assertion(live[cid]))
        assert offenders == [], f"这些写用例的效果层证据不是工具级的：{offenders}"
