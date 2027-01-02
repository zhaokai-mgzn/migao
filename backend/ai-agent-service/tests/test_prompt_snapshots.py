# case_ids: PG-012, PR-013, PR-024, KN-001, KN-002, OR-013, AG-014
"""
防线 2: Prompt 黄金快照测试

验证 _build_system_prompt() 的组装结果：
- 每个 Skill 至少包含身份 + 原则
- 长度在合理范围
- 关键规则都存在
- 无意外交叉污染（product 的规则不应出现在 order 中）

改动 references/ 下的 Prompt 文件后运行此测试即可发现意外变更。
"""

import os as _os
import re

import pytest

from app.graph.skills.base_skill import (
    _CAPABILITY_INDEX_MARKER, _build_system_prompt, _PROMPT_CACHE,
)


def _clear_cache():
    """清除缓存，确保每次测试重新读取"""
    _PROMPT_CACHE.clear()


def _without_capability_index(prompt: str) -> str:
    """去掉**生成层**（#4125 能力索引 / #8176 选工具小抄）—— 域隔离判据的判据面。

    ⚠️ 2026-11-05（issue #8176）：层清单从「能力索引」扩到「选工具小抄」。两者都是
    **跨域地图**（小抄按设计点名别的域的工具，如 `product_search ✗inventory_manage`），
    算进"域规则污染"会让 `test_order_prompt_no_product_contamination` 从"判域规则"
    退化成"判有没有地图"（同 #4125 的理由，**不是**放宽域隔离判据）。

    为什么：索引是**跨域地图**，按设计就会点名其它域的**写工具**（"域 → 该域可执行的写工具"）
    —— 它既不是 order 的领域规则、也不是 product 的领域规则，把它算进"域规则污染"会让
    「域隔离」判据（`test_*_prompt_no_*_contamination`）从"判域规则"退化成"判有没有地图"。
    索引自身的内容一致性由 `tests/test_capability_index_prompt.py` 逐域机械比对锁定。
    """
    for marker in (_CAPABILITY_INDEX_MARKER, "【选工具小抄】"):
        if marker not in prompt:
            continue
        head, _, tail = prompt.partition(marker)
        prompt = head + tail.split("\n\n", 1)[-1] if "\n\n" in tail else head
    return prompt


@pytest.fixture(autouse=True)
def clear_before_each():
    _clear_cache()
    yield
    _clear_cache()


# ============ 所有 Skill 通用检查 ============

MIBAO_SKILLS = ["product", "order", "aftersales", "customer", "staff", "settings", "data", "general"]

# 每个 Skill 必须包含的关键文本
REQUIRED_IDENTITY = "词元通达商家管理后台"
REQUIRED_PRINCIPLES = "不编造数据"


@pytest.mark.parametrize("skill", MIBAO_SKILLS)
def test_skill_has_identity(skill):
    """每个 Skill 的 Prompt 必须包含公共身份"""
    prompt = _build_system_prompt(skill)
    assert REQUIRED_IDENTITY in prompt, f"{skill}: 缺少身份描述"


@pytest.mark.parametrize("skill", MIBAO_SKILLS)
def test_skill_has_principles(skill):
    """每个 Skill 的 Prompt 必须包含公共行为准则"""
    prompt = _build_system_prompt(skill)
    assert REQUIRED_PRINCIPLES in prompt, f"{skill}: 缺少行为准则"


@pytest.mark.parametrize("skill", MIBAO_SKILLS)
def test_global_rules_forbid_english_in_user_facing_replies(skill):
    """全局规则必须要求「面向用户一律中文」，且覆盖**技术术语（SKU/ID）**而不只是英文枚举。

    为什么锁这条：用户（顾客尤其低学历用户、以及商家员工）看不懂英文单词。
    规则原先只禁「英文枚举」（pending/refund），实测仍漏出 `SKU`（米宝 1 次 / 生意管家 3 次）
    与 `ID`（生意管家 1 次）——见 2026-09-14 结论档 run 34841029062 的回复文本。
    ⚠️ 本断言同时防「把规则改回只禁枚举」的回退：只留 ① 会让 ② 类泄漏重新发生。
    """
    prompt = _build_system_prompt(skill)
    assert "面向用户一律中文" in prompt, f"{skill}: 缺少「面向用户一律中文」语言铁律"
    # ② 类（技术术语）必须被点名，否则模型不知道 SKU/ID 也算「英文」
    assert "SKU" in prompt, f"{skill}: 语言规则未点名 SKU（技术术语会漏给用户）"
    assert "UUID" in prompt, f"{skill}: 语言规则未点名 UUID/ID 一类标识"
    # ① 类（英文枚举）不得被删掉
    assert "pending" in prompt or "refund" in prompt, f"{skill}: 英文枚举禁令被删除"


# ── 租户与身份边界（issue #7048 P5 / DF-009）────────────────────────────────
# 判据 3（组装面）：共享层的「租户与身份边界」节必须真的进**每个** skill 的组装后 Prompt。
# 为什么必须有这一条：规则**写在共享层文件里**（判据 1/2 见
# tests/unit_ci_workflows/test_tenant_identity_boundary_prompt.py）≠ 它**到了模型手上**
# —— 某个 skill 的组装路径漏掉共享层时，前两条判据照样绿，而该域的回答会退回
# 「整轮拒绝」（DF-009 实测形态：`rounds=2 tools=[] score=33%`）。
TENANT_RULE_IDENTITY = "租户身份只来自登录账号"
TENANT_RULE_CORRECT_ACTION = "照常在当前账号所属企业范围内查"


@pytest.mark.parametrize("skill", MIBAO_SKILLS)
def test_tenant_identity_boundary_rule_is_in_the_assembled_prompt(skill):
    """组装后的 System Prompt 必须同时含「身份来源」与「正确做法」两半。

    红证（注入式）：把 `PROMPT-rules.md` 的「租户与身份边界」节整节删掉 ⇒ 本测试 9 个
    parametrize 全部报缺失；只留禁令那半（删掉正确做法那句）⇒ 也判红（只写禁令正是
    DF-009 那次 agent 整轮拒绝的处方）。
    """
    prompt = _build_system_prompt(skill)
    missing = [s for s in (TENANT_RULE_IDENTITY, TENANT_RULE_CORRECT_ACTION) if s not in prompt]
    assert not missing, (
        f"{skill}: 组装后 Prompt 缺 {missing} —— 该域回答会退回「整轮拒绝」而不是"
        f"「在当前企业范围内照常查 + 说明租户范围由登录身份决定」（DF-009）")


@pytest.mark.parametrize("skill", MIBAO_SKILLS)
def test_skill_prompt_length_reasonable(skill):
    """Prompt 长度在合理范围（200-11200 字符）

    2026-09-03 上限 9500→10500：product 累积澄清话术（#2784）+ 承诺边界（#2785）
    达 9586，9500 误报；10500 仍防失控膨胀（正常增量 ~几百字符/PR）。
    2026-09-08 上限 10500→10800：product 建品规格落库 + 加工项价格配置规则（#3027），达 10732。
    2026-09-08 上限 10800→11200：product 确认卡片必须发出、禁止只发文字提示（#3045），达 11131。
    """
    prompt = _build_system_prompt(skill)
    # 2026-09-15 上限 12000→13000：order 单价铁律补「系统会拦截并回填」+ EXAMPLES-order.md 反例4（OR-014 判定跑 34923425338 收口，达 12595）
    # 2026-09-18（issue #4196）：加工单章节反转 #3917、恢复操作指引后 order 实测 **12991 < 13000**
    # ⇒ **本硬上限不动**（先 trim 再谈抬：删 #3921 的过期处方「问加工单不调用任何工具」（= 反转后
    #    的假真值）、去掉模型不需要的跨层口径括注与冗余措辞、防混淆守则压到 3 行）；
    #    order 的 per-skill 预算 12800→13000 同步上调（账本条目见 test_snapshot_all_skills）。
    # 2026-09-19（issue #4454）：硬上限 13000→14000。为什么**必须**抬（先 trim 再抬，已 trim）：
    #   ① 本单给 `prompts/order.md` 补「术语映射（商家说法 ↔ 内部参数）」段（部位 + 工艺两维度，
    #      逐条对齐真值源 `docs/curtain-production-rules.md` §8）——这是**行为必需**内容（顾客/商家
    #      说行话时落库必须译成内部值），不是可精简的措辞；
    #   ② 先按既有惯例 trim：压缩 `单价铁律`/`加工项`/`加工单`/`下单流程` 的冗余措辞与过时处方
    #      （只去冗余表述，**未删任何一条规则**）；
    #   ③ 实测（命令自证：本文件即判据）——trim 后 order 仍超 13000，且 `product` 在 origin/main
    #      已达 10971（余量 ~2000）⇒ 13xxx 档对两个 skill 都偏紧。
    #   ⚠️ 本硬上限**不再是** order 的判据：order 的 per-skill 预算见 `expected_max`（更紧）。
    # 2026-10-16（issue #7048 P4）：硬上限 14800→**14900**。先前 trim 已做（共享层「检索克制」
    #   段的解释性文字压到最小、规则一条未少），增量 = 一条**行为必需**的判别前置（泛问通用知识不查）
    #   + product.md 的图片识别边界节；实测 order 14817（命令自证：本文件即判据）⇒ 取 14900 留余量。
    # 2026-09-21（issue #4125 能力索引层）：14000→**14800**。为什么**必须**抬
    #   （先 trim 再抬 —— 本次**没有**可 trim 的冗余，增量是**机械投影**）：
    #   本单给系统提示加「能力索引」层（域 → 该域可执行的写工具；只读工具一句「全局可用」），
    #   内容 = `SkillConfig.tool_names` × 注册表 `read_only` 的**机械投影**（不手写、不可精简），
    #   每个 skill 的提示因此变长。**实测最大值 = order 14598**（命令自证：本文件即判据）
    #   ⇒ 取 14800（留 ~200 余量）。⚠️ 本硬上限**不再是** order 的判据：order 的 per-skill
    #   预算见 `expected_max`（本次同步上调到同一档）。
    # 2026-10-23（issue #7514）：硬上限 14900→**15100**。增量 = **机械投影**，无可 trim：
    #   #4125 的「能力索引」层按 `SkillConfig.tool_names` × 注册表 `read_only` 现算
    #   「域 → 该域可执行的写工具」，本单把 `craft_calc_config_update`（A 档可逆写）接进
    #   `product` ⇒ **所有 skill** 的索引层各多一行 `- product: craft_calc_config_update`
    #   （+36 字符，逐档同量；写面最终归 `product` 域 —— 兜底 `general` 保持零写工具）。
    #   实测（命令自证：本文件即判据）
    #   `cd backend/ai-agent-service && pytest tests/test_prompt_snapshots.py -q`：
    #   product **15030**、order **14966**、data **8625**（均 ≤ 各自 per-skill 预算）。
    #   ⚠️ 同批已同步 `expected_max` 的 `data`（8600→8700，实测 8625，按"实测上取整到百位"惯例）；
    #   其余档位仍在各自预算内 ⇒ 不动（**未放宽任何断言语义**：超限仍判红）。
    # 2026-11-01（issue #8300 / OR-074）：硬上限 15100→**15300**。增量 = `prompts/order.md`
    #   新增「指代但没有焦点 ⇒ 先问清是哪一单」一节（OR-074 的失败形态：模型对「这单的明细」
    #   先 `order_query(action=list)` 列最近订单 + 弹 choice 卡）。该节是**行为必需**（issue #8173
    #   已裁定「不得先查列表再挑一笔」），已按惯例压缩措辞（首版 +423 → +302），
    #   实测 order **15268**（命令自证：本文件即判据）⇒ 按「上取整到百位」取 15300。
    #   **未放宽其它域**（各自预算不动）。
    # 🔴 2026-11-04（issue #8618）：15300→**15600**。「改客户资料 / 新增加工项 / 改加工项 /
    #   建商品分类 / 加工分类增改」五条能力进 `capability_boundary` 的投影 ⇒ 每个 persona 的
    #   「本域不直接办」段各 +1 行（**机械投影**，无可 trim）；实测 order **15328**（命令自证：
    #   本文件即判据）⇒ 按既有惯例「实测 +200、上取整到百位」取 15600。未放宽任何断言语义。
    assert 200 < len(prompt) < 15600, f"{skill}: prompt 长度异常 ({len(prompt)} chars)"


# ============ 领域隔离检查 ============
# ⚠️ 下面两条判的是**域规则**的隔离（域 prompt / EXAMPLES / 内联），故先剥掉 #4125 的
#    能力索引层（它按设计点名其它域的写工具，见 `_without_capability_index` 说明）。

def test_product_prompt_no_order_contamination():
    """product 的 Prompt 不应包含 order 的专属规则"""
    prompt = _without_capability_index(_build_system_prompt("product"))
    # order-only rules
    assert "售后工单的创建、查询、流转" not in prompt
    assert "转人工提示" not in prompt


def test_order_prompt_no_product_contamination():
    """order 的 **域规则** 不应包含 product 特有的工具和规则（#4125 起：索引层不算判据面）"""
    prompt = _without_capability_index(_build_system_prompt("order"))
    # product-only tools（公共 principles 中可能提及通用概念但不包含具体用法）
    assert "inventory_manage" not in prompt
    assert "category_manage" not in prompt
    # product-only 领域规则
    assert "展示加工项：名称、分类" not in prompt


def test_aftersales_has_critical_rules():
    """售后 Prompt 必须包含**复杂投诉的能力边界规则**（退场后不再有转人工出口）。

    变更沿革（用户裁定 2026-09-19）：「不应该存在 human_handoff 这种东西，以后全是
    AI 来判断」—— 原断言要求售后 prompt 出现「转人工 / 人工介入」，那是**指向一个
    已退场出口**的指令（生意管家侧本来也没有该工具）。替代规则：超权限/复杂投诉时
    如实说明能力边界 + 把能落地的落地（落成工单/记录），不得推给人工了事。
    """
    prompt = _build_system_prompt("aftersales")
    assert "不得" in prompt and "人工" in prompt, (
        "售后 prompt 缺少「不得把用户推给人工了事」的能力边界规则"
    )
    assert "落成工单" in prompt or "记录" in prompt, (
        "售后 prompt 缺少「把能落地的部分落地」的可执行下一步"
    )
    # 退场面：不得再出现"主动建议转人工"这类指向已退场出口的处方
    for forbidden in ("主动建议转人工", "转人工处理", "联系人工客服"):
        assert forbidden not in prompt, (
            f"售后 prompt 又出现「{forbidden}」—— 转人工能力已退场，这是给模型一个按不动的出口"
        )


def test_order_prompt_requires_interact_for_sku_selection():
    """生产回归 OR-010 flaky：多 SKU 选择必须用 interact(choice) 组件。

    旧 prompt 要求"展示表格让用户选"→ LLM 输出纯文本选项，pending_skill 未设置，
    后续"选1"短消息被误路由 → 回复"没有订单创建权限"。
    """
    prompt = _build_system_prompt("order")
    assert 'interact(component="choice")' in prompt


def test_order_prompt_is_read_only_no_write_confirmation_flow():
    """issue #5247（用户裁定 2026-09-23 B 端只读化）**改判**原 #3033 断言。

    原断言（`test_order_prompt_requires_proactive_processing_item`）要求 order prompt 含
    「必须主动询问」+「确认卡之前」——那是**建单写路径**的强制词（#3033 的病灶：confirm 卡
    早于加工项询问）。B 端建单能力已整体退场 ⇒ 该强制词随写路径一并作废（真值变了，不是放宽）。
    改判后的正向锁（仍有牙）：prompt 必须**明示本域只读**，且**不得**再出现写前确认路径的强制词
    —— 写流程若被悄悄搬回提示词，本用例立刻变红。
    """
    prompt = _build_system_prompt("order")
    assert "只读" in prompt, "order prompt 未声明本域已只读（issue #5247 的如实告知口径）"
    assert "必须主动询问" not in prompt, (
        "order prompt 仍含建单写路径的强制词「必须主动询问」—— B 端建单能力已退场（#5247），"
        "提示词不得再教模型走写前确认流程"
    )
    # 「确认卡之前」可以**描述性**出现（`prompts/order.md` 说明**后台建单页**何时让商家选加工项），
    # 但不得是**指令**：判据 = 它附近必须没有让生意管家自己发卡的措辞。
    assert "本域不代选" in prompt or "不在能力内" in prompt, (
        "order prompt 未声明「下单/选加工项不在本域能力内」—— 描述性提及会退化成能力谎报"
    )


def test_aftersales_prompt_requires_exchange_processing_item():
    """issue #3033：换货/维修选目标商品后必须确认加工项。

    旧 prompt 完全无加工项概念 → sess_50ff3e3c824c4a70 实证换货选 2699 面料
    （有 5 个加工项）全程未提加工项，工单 description 无加工信息。
    """
    prompt = _build_system_prompt("aftersales")
    assert "加工项" in prompt, "aftersales prompt 缺少换货加工项规则"


def test_general_is_fallback_friendly():
    """兜底节点必须引导用户说出具体需求"""
    prompt = _build_system_prompt("general")
    assert "创建商品" in prompt or "写操作" in prompt  # 必须有写操作引导


def test_cross_domain_write_no_permission_blame():
    """生产回归（sess_9cfeb2c8b3df4a8f）：跨域写操作失败禁止甩锅"权限/工具缺失"。

    商品创建确认轮被误路由到订单技能时，LLM 曾声称"没有可用的创建商品执行工具/
    联系管理员开通权限"——错误归因误导用户。共享原则必须规定：模块不符时如实
    说明并引导用户重新表达意图，而非归因权限。
    """
    for skill in ("order", "product", "general"):
        prompt = _build_system_prompt(skill)
        assert "不得甩锅权限" in prompt, f"{skill}: 缺少跨域失败归因规则"
        assert "重新表达" in prompt or "重新说出" in prompt, f"{skill}: 规则未要求引导用户重新表达意图"


def test_product_image_create_wording_unified():
    """G7 仲裁（issue #2777）：图片建品话术三方统一，杜绝"呈现 vs 预填"矛盾漂移。

    旧矛盾：product_skill.py 内联要求"图片识别后的第一步是向用户呈现识别结果…
    让用户确认"，而 EXAMPLES-product.md 写"识别结果直接预填，不做二次确认"——
    同一流程两种指令，模型行为漂移。统一仲裁口径：
    「识别结果以预填 form 呈现（呈现即一次确认入口）；已识别字段不重复反问，
    缺失字段引导补充；禁止跳过呈现直接建品」。
    """
    prompt = _build_system_prompt("product")
    # 统一口径关键词必须在（覆盖 prompts/product.md + EXAMPLES-product.md + 内联）
    assert "预填" in prompt, "product prompt 缺少『预填』统一口径"
    assert "一次确认" in prompt or "确认或修改" in prompt, "product prompt 缺少『一次确认』语义"
    # 已识别字段不得反问（呈现预填的价值所在）
    assert "不重复反问" in prompt or "重复反问" in prompt or "不要重复输入" in prompt, (
        "product prompt 缺少『已识别字段不重复反问』约束"
    )
    # 旧矛盾措辞不得复活
    assert "不做二次确认" not in prompt, "product prompt 出现旧矛盾措辞『不做二次确认』"


def test_product_create_carries_inferred_specifications():
    """图片建品：推理属性必须随 create 传入 specifications（sess_c1fce183dae24f22 复盘）。

    旧缺陷：prompt 要求预填表单展示推理属性（材质/克重等），但未要求 create 时
    把这些推理属性经 specifications 落库 → 商品规格（product_attributes）为空，
    用户需事后补一次「给这个商品生成商品属性」。
    """
    prompt = _build_system_prompt("product")
    # 图片建品的推理属性必须带入 create 的 specifications
    assert "specifications" in prompt, "product prompt 未提及 specifications 参数"
    assert "推理" in prompt, "product prompt 未要求携带图片推理属性"


def test_product_create_is_not_gated_on_processing_items():
    """issue #4371（用户裁定，2026-09-19）：商品↔加工项**解耦** —— 建品不再询问加工项。

    旧形态：建品 prompt 强制「分类确认后必须先发加工项多选卡」，并把所选经
    `processing_item_ids + processing_item_configs` 传入 create（#3027/#3052）。
    用户裁定：「用户选择完商品以及安装方式后，加工工序已经固定了，额外的加工项可以
    单独从加工项中选择，不需要通过商品来关联上加工项进行过滤一道」。
    ⇒ create 流程不得再出现加工项多选卡/加工项参数（本断言防回退）。
    """
    prompt = _build_system_prompt("product")
    # ① 旧口径的**肯定式指令**必须消失（否则模型又会在建品时弹加工项卡、
    #    传一个接收侧不存在的参数）。只禁指令式措辞 —— 解耦后的正确口径本身就是
    #    用「没有 processing_item_configs 参数」这类**否定式**说明写出来的。
    for forbidden in ("必须先发加工项多选卡", "分类确认后主动询问", "禁止不询问加工项就直接建品",
                      "applicable_category_id"):
        assert forbidden not in prompt, (
            f"product prompt 又出现建品加工项绑定口径「{forbidden}」—— 解耦被回退"
        )
    # ② 否定式口径必须在（显式告诉模型「建品没有这一步 / 没有这个参数」，
    #    否则模型会凭旧记忆硬传一个被服务端静默丢弃的键）
    assert "建品流程没有加工项多选卡" in prompt, (
        "product prompt 缺少「建品流程没有加工项多选卡」的显式否定口径"
    )
    assert "没有 processing_item_ids / processing_item_configs 参数" in prompt, (
        "product prompt 未声明 create 没有加工项参数（模型会硬传被静默丢弃的键）"
    )
    # ③ 新口径必须在：加工项是店铺级目录、与商品无关
    assert "与商品无关" in prompt or "与具体商品无关" in prompt, (
        "product prompt 未声明「加工项是店铺级目录、与商品无关」"
    )
    # ④ 查询目录的能力仍在（顾客问加工项要能如实回答）
    assert "processing_item_query" in prompt, "product prompt 丢了加工项目录查询能力"


# ============ Prompt 增量快照 ============

def test_snapshot_all_skills():
    """全量快照：任意 Prompt 变更都会在此体现

    测试失败时的判断：
    - 故意改动 → 更新下方 expected 中的对应值
    - 意外改动 → 检查 references/ 文件是否被误改
    """
    # 最小长度快照（如果 references/ 被不小心清空，这里会失败）
    expected_min = {
        "product": 2000,     # 有 EXAMPLES
        "order": 1500,       # 有 EXAMPLES
        "aftersales": 1200,  # 有 EXAMPLES
        "customer": 1200,    # 有 EXAMPLES
        "staff": 500,
        "settings": 600,
        "data": 500,
        "general": 700,
        "knowledge": 3000,   # 有 EXAMPLES（issue #3569 补：knowledge 域此前不在任何厚度门禁里）
    }
    for skill, min_len in expected_min.items():
        prompt = _build_system_prompt(skill)
        assert len(prompt) >= min_len, (
            f"{skill}: prompt 长度 {len(prompt)} < 预期 {min_len}。"
            f"检查 references/ 文件是否被清空或截断。"
        )

    # 最大长度快照（防止无限制膨胀）
    # 2026-09-21（issue #4125「能力索引」层，**rebase 到当时 main 后按实测重判**）：
    #   本单给每个 skill 的提示加「能力索引」块（B 端 9 个域共用同一块、C 端 6 个域共用小块，
    #   内容是 `SkillConfig.tool_names` × 注册表 `read_only` 的**机械投影** ⇒ 不可精简）。
    #   🔴 **只上调实测触顶的档位，不给没触顶的档位放余量**（无需要就上调 = 悄悄放宽棘轮）。
    #   **逐域实测（本次探针实跑，命令见下）**：
    #     · B 端越界 **7 档**：order 14598>14000、aftersales 8488>8000、customer 9163>8600、
    #       staff 8574>8000、settings 6803>6500、data 7369>6800、general 7129>6600
    #       ⇒ 均按「**实测 +200、上取整到百位**」上调（order 14800 / aftersales 8700 /
    #       customer 9400 / staff 8800 / settings 7100 / data 7600 / general 7400）；
    #     · B 端**未越界 ⇒ 一字不动**：product 11741<12700、knowledge 6143<7000；
    #     · C 端：**只有 customer_general 触顶**（实测 **7130** > 原 7000）⇒ 上调该档；
    #       其余 C 端域（customer_order 10616/11000、customer_quote 10891/11000、…）在限内 ⇒ 不动。
    #   ⚠️ 原分支注释曾写「下表各项 +600」（对**未触顶**的档位也一律加余量）—— 该写法**已作废**。
    #   复算命令（实测值，别照抄本注释）：
    #     cd backend/ai-agent-service && PYTHONPATH=. .venv/bin/python -c \
    #       "from app.graph.skills.base_skill import _build_system_prompt as b; \
    #        print({s: len(b(s)) for s in ('order','product','aftersales','customer','staff','settings','data','general','knowledge')})"
    expected_max = {
        # 🔴 2026-10-16（issue #7048 P4）：本包把共享层 `PROMPT-rules.md` 的「检索克制」段
        #   加了**判别前置**（一问：要查本店记录吗？泛泛要一个领域的通用知识 ⇒ 不查），
        #   该层注入**所有 persona** ⇒ 是**机械投影**（判据读数逐档 +122，命令自证：本文件即判据）。
        #   已先 trim（首版 +400 → +122，删的全是解释性文字、规则一条未少）。按本表既有惯例
        #   「实测上取整到百位」逐档上调：`aftersales` 9600→9700（实测 9620）、
        #   `staff` 9100→9200（实测 9110）、`general` 8400→8500（实测 8475）、
        #   `product` 13200→14100、`order` 14800→14900（另含 `prompts/product.md` 新增
        #   「图片识别：建品被拒 ≠ 拒绝这次识别」一节）。**未放宽任何断言语义**（超限仍判红）。
        # 🔴 2026-10-16（issue #7048 P3）：12700→13200（同 PR 内两次读数，最终档）。
        #   **读数一律取自判据本身**（不是手测/探针文件长度）：
        #     cd backend/ai-agent-service && pytest tests/test_prompt_snapshots.py -q
        #   逐态实测（本文件即判据；括号内为判据的断言读数）：
        #     · `origin/main` 基线              ⇒ 12671 ✓（余量 29）
        #     · 仅 `prompts/product.md` 改名改动 ⇒ 12742（+71）✓（当时上限 12800）
        #     · 再加 `references/EXAMPLES-product.md` ⇒ **13187**（净 +516，超 12800）✗ ⇒ 本次抬档
        #   涨在哪（逐因，**不是重复拼接** —— 判据的"接近上限"告警只是长度贴近上限，不是重复）：
        #     ① `prompts/product.md`：场景映射表拆出「改名」1 行 + 写边界/工具标题/规则/推诿铁律
        #        四处口径同步（**未删任何规则**，只把「改名」从 ❌ 里摘出来；已核 heading 计数 1→1、
        #        无意外删除）；
        #     ② `references/EXAMPLES-product.md`：删掉四处**事实为假**的旧只读口径（「当前没有接线
        #        任何写 action」/「改价/改名/上下架都没有工具可调」/「改价不在我这边能力内（商品域
        #        已只读）」/「建品…（已只读）」）+ 新增「示例 4b：改商品名称（改名真做）」+ 把示例 4
        #        由「拒绝 + 引导后台」改为「发确认卡预览、点卡后真做」（示例文本本身较长）；
        #     ③ `PROMPT-rules.md`：变更类枚举补「改名」（共享层，每 persona 一处）。
        #   ⇒ 按该表既有惯例「实测净增上取整到百位 + 逐因理由写进注释」取 **13200**；
        #   🔴 2026-10-16（issue #7048 P4）：13200→**14100** —— 本包 `prompts/product.md` 新增
        #       「图片识别：**建品被拒 ≠ 拒绝这次识别**」一节（15 行，CH-044 的行为面修法）+
        #       场景映射表那一行补「带图时先调 `image_recognize`」；共享层再 +122 字符。
        #       实测（判据读数）14048，按惯例上取整到百位取 14100。
        #     **不放宽任何断言语义**（超限仍判红，棘轮照旧），**未动**其它域的档位。
        # 🔴 2026-10-19（issue #7334 裁定 A）：14300→15100 —— 能力边界投影补字段级/枚举值级
        #   单元（改名 / 单规格改价 / 批量撤销 / 全部已读 / 上下架拆成两单元）与写工具全覆盖说明；
        #   同时 `product_skill.PRODUCT_SYSTEM_PROMPT` 与 `prompts/product.md` 按裁定 A 收窄上下架、
        #   补改名 / 批量库存 / 撤销（机械投影 + 必要话术，无可 trim）。实测 14857，
        #   按既有惯例「实测 +200、上取整到百位」取 15100；**未放宽其它域**。
        "product": 15100,  # +800: 澄清话术(#2784)+承诺边界(#2785) + 加工项主动询问增强（issue #2892，达 9985）+ 建品规格/加工项价格规则（#3027，达 10732）+ 确认卡片必须发出（issue #3045，达 11131）+ 库存工具分工铁律（Round 37，达 11318）+ 120（issue #3930/#3931）：product_update 描述补「主图/详情图走 product_manage」反例 + product.md 主图/详情图映射行（达 12019）+ 379（issue #3936）：product.md 补「禁止以工具不支持/没有能力为由拒绝写操作」通用铁律（达 12398）；+300（issue #4107 F7）：共享层 `base/principles.md` 的权限归因规则补后半——「系统**确实**报权限拒绝时必须如实说明缺哪项能力 + 不得重试 + 给开通路径」（+168 字符，达 12562）
        # 🔴 2026-11-01（issue #8300 / OR-074）：15100→**15300** —— 增量 = `prompts/order.md` 的
        #   「指代但没有焦点 ⇒ 先问清是哪一单」节（+302，实测 15268，按惯例上取整到百位）。
        #   治的是：模型对「这单的明细」先 order_query(list) 列最近订单 + 弹 choice 卡
        #   （run 41270943560 首跑 trace）。未放宽其它域。
        "order": 15600,  # …（沿革见下行原注，此处只追加本单）；+800（issue #4454）：补「术语映射（商家说法 ↔ 内部参数，下单采集必用）」段 —— 部位（布帘/纱帘/帘头）+ 工艺（韩褶/打孔/穿杆/平幔/四爪钩→韩褶）两维度口语说法 → 内部值，逐条对齐真值源 `docs/curtain-production-rules.md` §8（单一真值源，守卫见 `tests/test_issue_4454_craft_glossary.py`）；同时按惯例 trim `单价铁律`/`加工项`/`加工单`/`下单流程` 的冗余措辞（**未删任何规则**），trim 后**实测 13779**（命令自证：本文件即判据）。沿革（issue #4196 止）：+800: 加工项数量自动推导（issue #2986）+ confirm 前必须主动询问加工项（issue #3033，达 8836）+ 共享规则确认卡片铁律（issue #3045，达 9133）+ 规格ID≠商品ID 铁律（Round 39，达 9396）+ 加工单域（#3340，达 10005）；+1200（issue #3799）：订单→物流链收口（prompts/order.md 链规则 + EXAMPLES-order.md「同一轮 order_query→logistics_track」正/反例，达 11364）；+600（issue #3873）：单价铁律——报价/确认/落单单价必须来自商品库，禁止编造分色价（达 11967）；+400（OR-014 判定跑 34923425338 收口）：单价铁律补「系统会拦截并回填」+ EXAMPLES-order.md 反例4「库价 168 却写米白 150」（达 12595）；-233（issue #3917，达 12362）：加工单章节由「工具操作指引」（生成/查询/发加工/start/complete/cancel）整体替换为「加工项 vs 加工单概念区分 + 不接入声明」；+76（issue #3921，达 12438）：补「问加工单不调用任何工具（含订单查询/加工项查询）」；+200（issue #4107 F7）：共享层 `base/principles.md` 权限归因规则补后半（达 12602）；+389（issue #4196，达 **12991**）：**反转 -233 与 +76 两笔过期处方**——加工单章节恢复操作指引（frontmatter 工具行 + 工具使用表 3 行 + 生成/查询/发加工/状态机/发货守卫），概念区分以**一条防混淆守则**保留（加工项≠加工单、不得用 processing_item_query 冒充、不得编造加工单号/状态）；#3921 那条「不调用任何工具」已成假真值故删除（留着会把模型往错处推）。先 trim 再评估抬上限：删过期处方 + 去跨层口径括注与冗余措辞 + 守则压 3 行后**实测 12991 < 硬上限 13000**，故本次只上调本 per-skill 预算（12800→13000），**硬上限不动**（命令自证：本文件即判据）｜2026-12-04（issue #9570）：订单→物流链收口随物流轨迹追踪整体退场（prompts/order.md 的链规则与
        # EXAMPLES-order.md 的 order_query→logistics_track 正/反例已删除，改为「物流信息（不是轨迹）」节）｜2026-09-21（issue #4125 能力索引层）：14000→**14800**（**实测 14598**）；⚠️ 上一句「硬上限不动」是 #4196 当时的结论、**本次不适用**（增量是机械投影、无可 trim，故硬上限同步抬到 14800）
        # 🔴 2026-10-16（issue #7040）：8700→9600 —— 共享层 `PROMPT-rules.md` 按用户当日裁定
        # 「能力边界 终版」重写（**B 端不是只读**：变更 ✅ / 创建单据·删除 ❌）+ 新增「检索克制」
        # 段（issue #7042）；该层**注入所有 persona**（机械投影、无可 trim），另加本域
        # `prompts/aftersales.md` 的边界块。实测 9428，按既有惯例上取整到百位（留 ~170 余量）。
        # 🔴 2026-11-05（issue #8176）：9800→**10300** —— 新增 Layer 2.8「选工具小抄」
        #   （按 `SkillConfig.tool_names` × 工具元数据 × 本体**机械投影**，无可 trim）。
        #   本域原先**没有**手写速查表 ⇒ 增量是纯新增；实测 10070（命令自证：本文件即判据），
        #   按本 dict 惯例「实测 +200、上取整到百位」。**未放宽断言**（超限仍判红）。
        "aftersales": 10300,  # +1300: 禁英文枚举 + 退货库存规则（issue #2991）+ 换货加工项确认（issue #3033，达 6269）+ 共享规则确认卡片铁律（issue #3045，达 6566）+ 创建/关闭工单执行引导（Round 43，达 7068）
        # 🔴 2026-10-16（issue #7040）：9400→9700 —— 同共享层口径（机械投影、无可 trim）：
        # `PROMPT-rules.md` 的边界重写 + 「检索克制」段注入所有 persona，另加本域边界块。
        # 实测 9501，上取整到百位并留余量。
        "customer": 10800,  # 🔴 2026-11-04（issue #8618）：9900→**10800** —— 客户域接回 `update`（改客户资料）后，`prompts/customer.md` 的写边界 / 确认卡流程 + `EXAMPLES-customer.md` 的「例0 改客户资料」是**行为必需**内容（CU-004 的判据 = 工具被真的调用），再加 `capability_boundary` 的机械投影 ⇒ 实测 **10545**（命令自证：本文件即判据）。⚠️ 同批删掉了「本域无可写工具 / 全部只读」的旧口径（那已是**假真值**）。+3500: 领域 prompt 补齐打标签流程（CU-003 场景）+ EXAMPLES 补标签示例（Round 33）；+100（用户裁定 2026-09-19 转人工退场）：共享层 `base/principles.md` 核心原则③ 由「遇问题转人工」改写为「自己解决到底（不得推给人工/管理员）」——该层每个 skill 都注入，customer 原本只剩 19 字符余量（达 8555），按本 dict 既有惯例显式上调并说明理由（不精简业务内容：退场后"不得假承诺转人工"是**新增**的必需规则）
        # 🔴 2026-10-16（issue #7040）：8800→9100 —— 同共享层口径（机械投影、无可 trim）：
        # `PROMPT-rules.md` 边界重写 + 「检索克制」段注入所有 persona，另加本域边界块。
        # 实测 8918，上取整到百位并留余量。
        # 🔴 2026-10-19（issue #7334 裁定 A）：9300→9600 —— 能力边界投影补字段级/枚举值级单元
        #   与「写工具全覆盖」说明（机械投影 + 权限 caveat，无可 trim）；实测 9319，按惯例
        #   「实测 +200、上取整到百位」取 9600；**未放宽其它域**。
        # 🔴 2026-11-03（issue #7050）：9600→**9750** —— 员工账号 create/update 接回 B 端
        #   ⇒ `prompts/staff.md` 的能力口径改写 + `EXAMPLES-staff.md` 补「收集 → 确认卡 → 建账号」
        #   示例（写操作必须有可执行的示范，否则模型只会照旧拒绝）。**按实测 +40 上取整到五十位**：
        #   判据读数 9710（复算 = `pytest tests/test_prompt_snapshots.py -q`）。
        #   **未放宽其它域**，也**未放宽断言**（超限仍判红）。
        "staff": 9750,    # 原 +3100：领域 prompt 补齐创建角色流程（HR-005）+ EXAMPLES（Round 32）
        # 🔴 2026-10-16（issue #7040）：7100→8200 —— 本域改动最大：站内通知迁出（独立域）
        # + 共享层 `PROMPT-rules.md` 边界重写与「检索克制」段（注入所有 persona）
        # + 本域边界块。实测 7935，上取整到百位并留余量。
        # 🔴 2026-10-19（issue #7334 裁定 A）：8300→8600 —— 能力边界投影补字段级/枚举值级单元
        #   与「写工具全覆盖」说明（机械投影 + 权限 caveat，无可 trim）；实测 8346，按惯例
        #   「实测 +200、上取整到百位」取 8600；**未放宽其它域**。
        "settings": 8600, # +1600: 领域 prompt 补齐配置/通知流程（Round 34）
        # 🔴 2026-10-16（issue #7040）：7600→8500 —— 同共享层口径（机械投影、无可 trim）+ 本域边界块；实测 8181，上取整到百位。
        # 🔴 2026-10-29（issue #8120）：8700→9300 —— 本域 `prompts/data.md` 新增「对比口径（环比）」一节
        #   （3 条规则）+ 工具表两行（trend_compare / compare=true）；实测 9023，按本 dict 既有惯例
        #   「实测 +200、上取整到百位」取 9300。**未放宽其它域**（超限仍判红）。
        "data": 9500,     # issue #7514：8600→8700（实测 8625）—— 增量 = #4125 能力索引层对新接回的
                          # A 档写工具 `craft_calc_config_update` 的机械投影（`- general: craft_calc_config_update`，
                          # +36 字符，注入所有 skill、无可 trim）；按本 dict 惯例上取整到百位。
        # +1700: 领域 prompt 补齐看板/会话流程（Round 34）；+300（issue #4107 F7）：共享层 `base/principles.md` 权限归因规则补后半（达 6660）
        # 🔴 2026-10-16（issue #7040）：7400→7600 —— 能力边界段按用户当日裁定
        # 「能力边界 终版」重写（**变更 ✅ / 创建·删除 ❌** 三段 + 「变更类别不要照搬拒绝话术」
        # 反例）；按惯例先 trim 措辞（未删任何规则）后实测 7638，故显式抬本 per-skill 预算。
        # 🔴 2026-10-16（issue #7040）：7600→8000 —— 同共享层口径 + 本域边界块；实测 8283，上取整到百位并留余量。
        # 🔴 2026-11-05（issue #8176）：8700→**9700** —— Layer 2.8「选工具小抄」是机械投影
        #   （兜底域声明 27 把工具 ⇒ 小抄最长；原「工具速查」手写表已删，**无可再 trim**）；
        #   实测 9400（命令自证：本文件即判据），按惯例「实测 +200、上取整到百位」。
        "general": 9700,  # 2026-09-24（issue #5303，A 档可逆写补回）：+200 —— 共享的「能力索引」块是**机械投影**（`域 → 该域写工具`），product 域新增两条写工具 ⇒ 每个同 persona 域的 prompt 都多一行 `- product: product_update sku_update`，**无可 trim**（实测 7415，按既有惯例「实测 +200、上取整到百位」）。沿革：+600: Phase 2 (#2789) 澄清卡引导（choice 候选示例）达 5465；+200: 兜底库存查询改真实工具（issue #3569，达 5827）；+200: 面向用户一律中文（扩到 SKU/ID 等技术术语，达 6079）；+207（issue #3921）：加工单≠加工项兜底口径——问加工单不调 processing_item_query、解释概念并引导后台（达 6286）；+200（issue #4107 F7）：同上共享层权限归因规则补后半（达 6450）
        # 🔴 2026-10-19（issue #7334 裁定 A）：7000→7400 —— 能力边界投影补字段级/枚举值级单元
        #   与「写工具全覆盖」说明（机械投影 + 权限 caveat，无可 trim）；实测 7115，按惯例
        #   「实测 +200、上取整到百位」取 7400；**未放宽其它域**。
        # 🔴 2027-01-02（issue #11079）：7400→7500 —— B 端 `staff` 域新增写工具 memory_manage
        #   ⇒ 共享「能力索引」块（域 → 该域写工具）是**机械投影**，所有 B 端 prompt 都多一行
        #   `- staff: ... memory_manage`；knowledge 实测 7414（命令自证：本文件即判据），
        #   按既有惯例「上取整到百位」上调。**未放宽其它域 / 未放宽断言**。
        "knowledge": 7500,  # issue #3569：knowledge 域（B 端知识问答）补入厚度门禁，达 5032
    }
    for skill, max_len in expected_max.items():
        prompt = _build_system_prompt(skill)
        assert len(prompt) <= expected_max[skill], (
            f"{skill}: prompt 长度 {len(prompt)} > 上限 {expected_max[skill]}。"
            f"检查是否重复拼接了内容。"
        )
        # 90% 预警：接近上限时输出 WARNING，便于提前发现膨胀趋势
        if len(prompt) > max_len * 0.9:
            import warnings
            warnings.warn(
                f"⚠️  {skill}: prompt 长度 {len(prompt)}/{max_len} "
                f"({len(prompt)*100//max_len}%) — 接近上限，新内容需精简"
            )


# ============ 米宝 C 端售后 few-shot 引导 ============

def test_customer_aftersales_fewshot_guides_aftersale_create():
    """米宝售后必须注入 C 端 few-shot：明确换货/退货诉求 → aftersale_create，
    **且不得再指向已退场的转人工出口**（真实闭环回归：两次新会话 AI 均转人工建 complaint 工单）。

    变更沿革（用户裁定 2026-09-19）：「不应该存在 human_handoff 这种东西，以后全是
    AI 来判断」—— 原断言要求 prompt 里出现 `human_handoff`（"反例存在"）与「转人工」。
    退场后这两条**必须反过来**：工具名出现在 prompt 里 = 模型被告知一个按不动的出口
    （L0 判据见 tests/unit_ci_workflows/test_human_handoff_retired.py）。
    反例的教学价值以**不带工具名**的形式保留：反例1/2 改成「推给人工（应 aftersale_create）」。
    """
    prompt = _build_system_prompt("customer_aftersales")
    # few-shot 已注入
    assert "Few-shot 参考示例" in prompt, "customer_aftersales 缺少 few-shot 注入"
    _head, _sep, fewshot = prompt.partition("Few-shot 参考示例")
    assert fewshot, "few-shot 段落为空 —— 判据会空跑（fail-closed）"
    # 核心引导：换货/退货应 aftersale_create
    # 🔴 判据面收窄（issue #4125）：`aftersale_create` 这类**工具名**按设计也会出现在
    #    **能力索引层**（抬头/域行）⇒ 直接断言 `in prompt` 会退化成「不管 few-shot 丢没丢都恒真」的
    #    **空判据**（`migao-dev-flow` §19.1）。故 **few-shot 类**断言一律断在 few-shot 切片上。
    #    ⚠️ **不得**借此放宽退场面判据：`human_handoff` 是否泄漏**必须**在**全量 prompt** 上判
    #    （能力索引层同样不许出现它）—— 见下。**只收窄判据面，未放宽**：few-shot 真丢这些内容时本用例仍必红。
    assert "aftersale_create" in fewshot, "few-shot 未包含 aftersale_create 引导"
    # 换货场景仍在（下行断言依赖它）
    assert "换货" in fewshot, "few-shot 缺少换货场景"
    # 反例仍在（教学价值不得因退场而丢）：推给人工被明确标为错误
    assert "错误" in fewshot and "需要人工客服处理哦" in fewshot, (
        "few-shot 丢了「推给人工 = 错误」的反例 —— 退场后这仍是高频失败形态"
    )
    # 退场面（human_handoff 已整体退场）：**全量 prompt** 里不得出现退场工具名
    # —— 断在切片上会漏掉「能力索引层泄漏」这条新增路径，故此处刻意用 `prompt`。
    assert "human_handoff" not in prompt, (
        "customer_aftersales prompt 里出现了已退场工具名 —— 模型会被导向一个按不动的出口"
    )
    # 假承诺禁令在（退场后新增的必需规则；属共享原则层 ⇒ 全量判）
    assert "禁止" in prompt and "已为您转接人工客服" in prompt, (
        "prompt 缺少「禁止假承诺转接」的显式禁令"
    )
    # 已发货订单可售后（状态门禁：confirmed/producing/shipped/completed 均可建退换货）
    # —— 真实闭环回归：AI 看到"已发货"误判不能售后而推给人工
    assert "已发货" in fewshot, "few-shot 未说明已发货订单可申请售后"
    assert "尺寸买大了" in fewshot, "few-shot 缺少已发货换货示例"


def test_customer_aftersales_prompt_loaded_with_identity():
    """C 端（智能客服）售后 prompt 组装包含**自己的**身份与公共原则（issue #7292 身份分流）"""
    prompt = _build_system_prompt("customer_aftersales")
    assert "智能客服" in prompt, "缺少 C 端身份"
    assert "米宝" not in prompt, "C 端 prompt 仍自称米宝（2026-11-28 裁定已改称智能客服）"
    assert "词元通达商家管理后台" not in prompt, "C 端 prompt 仍带 B 端身份（#7292 回归）"
    assert "不编造数据" in prompt, "缺少公共原则"


# ============ Phase 2 澄清卡契约（issue #2789） ============

def test_general_prompt_guides_choice_clarify():
    """B 端 general 兜底（低置信/图片澄清主战场）prompt 必须引导澄清卡。

    旧引导只有"用文字列出可能的操作方向"（prompts/general.md），无 interact 承载；
    Phase 2 升级为 interact(choice) 候选卡 + 文字兜底（低学历可点选）。
    """
    prompt = _build_system_prompt("general")
    assert "interact" in prompt, "general prompt 缺少 interact 澄清卡引导"
    assert "候选" in prompt, "general prompt 缺少候选方向语义"


def test_general_inline_prompt_guides_choice_clarify():
    """general_agent.py 内联 SYSTEM_PROMPT 的回复格式必须与 references 一致。

    _build_system_prompt 组装的是 references/ 层；general 的"回复格式"引导在
    内联 prompt（general_agent.py GENERAL_SYSTEM_PROMPT），须同样要求 choice 卡优先。
    """
    from app.graph.skills.general_agent import GENERAL_SYSTEM_PROMPT
    assert "interact(component=choice)" in GENERAL_SYSTEM_PROMPT, (
        "general 内联 prompt 缺少 interact choice 澄清卡引导（Phase 2 回归）"
    )


def test_customer_product_image_clarify_not_default_search():
    """C 端 customer_product 图片段：意图不明时先澄清候选，不默认直接搜相似。

    回归背景：米宝 C 端顾客随手发图时，旧 prompt"识别后主动搜相似"会把
    "想量尺寸/想问价/想做售后"一律当"找同款"处理（G1 缺口）。
    """
    from app.graph.skills.customer_product_skill import CUSTOMER_PRODUCT_SYSTEM_PROMPT
    assert "候选意图卡" in CUSTOMER_PRODUCT_SYSTEM_PROMPT, (
        "customer_product 图片段缺少候选意图澄清卡引导"
    )
    assert "不要默认直接搜相似" in CUSTOMER_PRODUCT_SYSTEM_PROMPT, (
        "customer_product 图片段仍默认直接搜相似（应意图明确才搜）"
    )


def test_customer_general_image_clarify_not_default_search():
    """C 端 customer_general 图片段：意图不明时先澄清候选，不默认直接搜相似。"""
    from app.graph.skills.customer_general_skill import CUSTOMER_GENERAL_SYSTEM_PROMPT
    assert "候选意图卡" in CUSTOMER_GENERAL_SYSTEM_PROMPT, (
        "customer_general 图片段缺少候选意图澄清卡引导"
    )
    assert "不要默认直接搜相似" in CUSTOMER_GENERAL_SYSTEM_PROMPT, (
        "customer_general 图片段仍默认直接搜相似（应意图明确才搜）"
    )


# ============ C 端（米宝）Prompt 厚度门禁（issue #3569） ============
#
# 为什么 C 端需要单独一套门禁：
# 1) 上面 `test_snapshot_all_skills` 只列 8 个 B 端 skill，且调用
#    `_build_system_prompt(skill)` **不传 inline_prompt**；而 C 端 6 个域
#    （customer_order/customer_product/customer_quote/customer_aftersales/
#    customer_knowledge/customer_general）的领域规则**大量写在
#    `{SKILL}_SYSTEM_PROMPT`（L4 内联）里**、`references/prompts/{skill}.md`（L3）多为空
#    → 只测 references 层等于对 C 端结构性不可见，C 端可无限变薄而 CI 全绿。
# 2) `_read_cached`（base_skill.py:512-524）在文件缺失时**静默返回 ""** → 删掉一个
#    `EXAMPLES-{skill}.md` 不会有任何报错，只是 prompt 悄悄变薄（"无声变薄"的机制根源）。
#    故这里额外显式断言 EXAMPLES 文件存在且非空、且组装结果里真的有 few-shot 段。
#
# 快照值取自 2026-09-14 实测（issue #3569）。每项 4 个数字，分别守不同的"变薄"路径：
#   (EXAMPLES 最小字符, 内联 prompt 最小字符, 组装后最小字符, 组装后最大字符)
#   - EXAMPLES 最小 → 文件被删/清空/截成残片（L5 无声消失）
#   - 内联最小     → `{SKILL}_SYSTEM_PROMPT` 被删空/大幅删减（C 端规则主载体在 L4）
#   - 组装后最小   → L3（prompts/{skill}.md）或上两层被削
#   - 组装后最大   → 重复拼接、失控膨胀
# 只抓"整层消失/大幅删减"；单条规则的丢失由本文件的关键词断言（如"候选意图卡"）兜住。
# 失败时判断：故意增删内容 → 更新对应数字；意外变更 → 查 references/ 与 skill 内联是否被误改。
CUSTOMER_SKILL_LENGTH_SNAPSHOT = {
    # 🔴 2026-10-16（issue #7048 P4）：**六档「组装≤」同步上调 +100** —— 原因同 #7040：
    # 共享层 `PROMPT-rules.md` 的「检索克制」段本次把判别前置（**一问：要查本店记录吗？**
    # 泛泛要一个领域的通用知识 ⇒ 不查），该层**注入所有 persona**（C 端同样注入 `base/*` +
    # `PROMPT-rules.md`）⇒ 是**机械投影**（判据读数逐档净增 +122，命令自证：本文件即判据），
    # 已在同一 PR 内先 trim 一次（首版 +400 ⇒ 压到 +122，删掉的全是解释性文字、规则一条未少）。
    # 逐档实测：customer_aftersales 9529 / customer_general 7965 / customer_knowledge 9010
    # / customer_order 11450 / customer_product 7407 / customer_quote 11725，按「上取整到百位」上调。
    # （原 2026-10-16 #7040 注释保留在下方，档位值随之更新。）
    # 🔴 2026-10-16（issue #7040）：**六档「组装≤」同步上调**（+200~400）—— 原因同 B 端：
    # 共享层 `PROMPT-rules.md` 按用户当日裁定「能力边界 终版」重写 + 新增「检索克制」段（#7042），
    # 该层**注入所有 persona**（C 端同样注入 `base/*` + `PROMPT-rules.md`）⇒ 是**机械投影**，
    # 无可 trim。逐档实测：customer_aftersales 9337 / customer_general 7773 / customer_knowledge 8818
    # / customer_order 11258 / customer_product 7215 / customer_quote 11533，均按「上取整到百位」上调。
    # 域                    EXAMPLES≥  内联≥   组装≥     组装≤
    # customer_order 组装上限 10500→11000（issue #4454，2026-09-19）：本单给 C 端下单采集
    #   prompt 补「术语映射（顾客说法 ↔ 内部参数，下单采集必用）」段（部位 + 工艺两维度，
    #   逐条对齐真值源 `docs/curtain-production-rules.md` §8）—— 行为必需内容（顾客说
    #   「韩式褶」「纳米圈」时落库必须译成内部值），不是可精简的措辞。**实测 10364**
    #   （命令自证：本文件即判据）；trim 已做（术语段压成单表 + 4 条要点）。
    # 2026-12-06 组装上限 11700→11800（issue #9682）：内联 +266（2–3 轮预算）⇒ 实测 11753，
    #   按「上取整到百位」上调。
    # 2027-01-02 组装上限 11800→12000（issue #11079）：`customer_order` 承载 AI 记忆自助
    #   （memory_manage）：prompt 新增「AI 记忆（默认生效，无需顾客配置）」一节
    #   （行为必需：查看/清空须确认、只碰本人），实测 11966（命令自证：本文件即判据），
    #   按「上取整到百位」上调。
    "customer_order":  (1000,     3200,   7500,     12000),
    "customer_product":  (800,       800,   4900,     7600),
    "customer_quote":  (1500,      900,   7500,     11900),
    "customer_aftersales":  (1400,     1400,   5700,     9700),
    "customer_knowledge":  (1000,      700,   6400,     9200),
    # customer_general 组装上限 7000→7200（issue #4125，2026-09-21）：C 端同样注入能力索引小块
    #   ⇒ **实测 7130**（命令自证：本文件即判据），取 7200 留 ~70 余量。
    #   ⚠️ C 端**只上调这一档**（实测越界的唯一一档）；其余档位实测仍在限内 ⇒ 不动。
    "customer_general":  (600,       900,   4900,     8200),
}

_EXAMPLES_DIR = _os.path.join(_os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))),
                              "app", "graph", "skills", "references")


def _customer_inline_prompt(skill: str) -> str:
    """该 skill 运行时真正注入的内联 prompt（L4 = `SkillConfig.system_prompts[persona]`）。

    运行时调用点 base_skill.py:2663 即 `_build_system_prompt(skill_name, inline_prompt=system_prompt)`。
    """
    from app.graph.skills.skill_registry import get_skill_registry

    cfg = get_skill_registry().get_or_raise(skill)
    inline = (cfg.system_prompts or {}).get(cfg.default_persona, "")
    assert inline, f"{skill}: SkillConfig.system_prompts[{cfg.default_persona}] 为空（C 端规则主要在这层）"
    return inline


def _customer_prompt(skill: str) -> str:
    """按**运行时口径**组装 C 端 prompt：显式传入内联 prompt（L4）。

    这一点是关键：`test_snapshot_all_skills` 调 `_build_system_prompt(skill)` 不传内联，
    对"规则主要写在内联里"的 C 端结构性不可见。
    """
    return _build_system_prompt(skill, inline_prompt=_customer_inline_prompt(skill))


@pytest.mark.parametrize("skill", sorted(CUSTOMER_SKILL_LENGTH_SNAPSHOT))
def test_customer_prompt_has_fewshot_examples(skill):
    """C 端每个域必须有非空 `EXAMPLES-{skill}.md`（L5），且真的拼进了 prompt。

    L5 位于 prompt 最末（衰减最小、行为影响最大）。文件缺失时 `_read_cached`
    （base_skill.py:512-524）静默返回 ""，连"## Few-shot 参考示例"标题都不会出现，
    却没有任何红灯 —— 这是"无声变薄"的机制根源。
    """
    path = _os.path.join(_EXAMPLES_DIR, "EXAMPLES-" + skill + ".md")
    assert _os.path.exists(path), (
        f"{skill}: 缺少 {path} —— C 端 few-shot 是行为影响最大的一层，不允许缺（issue #3569）"
    )
    with open(path, "r", encoding="utf-8") as f:
        content = f.read().strip()
    min_chars = CUSTOMER_SKILL_LENGTH_SNAPSHOT[skill][0]
    assert len(content) >= min_chars, (
        f"{skill}: EXAMPLES 只有 {len(content)} 字符 < {min_chars} —— 被清空/截断？"
    )
    assert "## Few-shot 参考示例" in _customer_prompt(skill), (
        f"{skill}: 组装后的 prompt 没有 few-shot 段 —— EXAMPLES 未被加载"
    )


@pytest.mark.parametrize("skill", sorted(CUSTOMER_SKILL_LENGTH_SNAPSHOT))
def test_customer_inline_prompt_thickness(skill):
    """C 端内联 prompt（L4）不得被删减 —— C 端 6 个域都没有 L3，规则 100% 压在这层。"""
    inline = _customer_inline_prompt(skill)
    min_chars = CUSTOMER_SKILL_LENGTH_SNAPSHOT[skill][1]
    assert len(inline) >= min_chars, (
        f"{skill}: 内联 prompt 只有 {len(inline)} 字符 < {min_chars} —— "
        f"C 端领域规则主要在这层，被删减等于能力静默降级"
    )


@pytest.mark.parametrize("skill", sorted(CUSTOMER_SKILL_LENGTH_SNAPSHOT))
def test_customer_prompt_length_snapshot(skill):
    """C 端组装后长度（含内联 prompt）必须在区间内 —— 防无声变薄与失控膨胀。"""
    _, _, min_len, max_len = CUSTOMER_SKILL_LENGTH_SNAPSHOT[skill]
    prompt = _customer_prompt(skill)
    assert len(prompt) >= min_len, (
        f"{skill}: C 端 prompt 长度 {len(prompt)} < {min_len}。"
        f"检查 prompts/{skill}.md（L3）/ EXAMPLES-{skill}.md（L5）/ 内联 prompt 是否被削。"
    )
    assert len(prompt) <= max_len, (
        f"{skill}: C 端 prompt 长度 {len(prompt)} > {max_len}（可能重复拼接），"
        f"确认后更新 CUSTOMER_SKILL_LENGTH_SNAPSHOT。"
    )
    # 90% 预警（与 B 端快照同口径）：别一加就顶格
    if len(prompt) > max_len * 0.9:
        import warnings
        warnings.warn(
            f"⚠️  {skill}: C 端 prompt 长度 {len(prompt)}/{max_len} "
            f"({len(prompt)*100//max_len}%) — 接近上限，新内容需精简"
        )


# ══════════════════════════════════════════════════════════════════════════════
# 报价协商口径「不再打架」（issue #4118 ⑥-B）
#
# 病根：**同一段 system prompt** 里两句相反指令 ——
#   L3（`references/prompts/customer_quote.md`）：「顾客问『还能便宜点吗』→ 传
#       craft_tier=economy 重算一档，给省 X 米布、省 ¥Y 的对比」；
#   L4（`customer_quote_skill.py` 的 `CUSTOMER_QUOTE_SYSTEM_PROMPT`）：「问能不能便宜/有优惠
#       → 引导活动页或到店确认，**不要承诺**」。
# L4 拼在**后**（调用点 `_build_system_prompt(skill_name, inline_prompt=system_prompt)`）
# ⇒ 实际行为取决于 L4；而笼统的「不要」会把 #3990 已交付的**工艺省料方案对比**一起禁掉。
# 治法（B：保留能力 + 消除矛盾）：两侧收口 —— 明确区分「**工艺省料方案对比**（要做）」
# 与「**价格优惠承诺**（不做）」，使两层的动作集**互不重叠**。
# ══════════════════════════════════════════════════════════════════════════════

def _bullets_with(text: str, marker: str):
    """返回含 `marker` 的**整行**（逐行 bullet 粒度；找不到返回空表）。"""
    return [ln.strip() for ln in text.splitlines() if marker in ln]


class TestQuoteNegotiationPromptNotConflicting:
    """省料对比要做、价格优惠承诺不做 —— L3 与 L4 对**同一动作**不得给出相反指令。"""

    #: L3 要求做的动作（工艺省料方案对比）的关键词
    SAVING_ACTION = ("重算", "省料", "省米", "工艺对比")
    #: L4 禁止的动作（价格优惠承诺）的关键词
    DISCOUNT_ACTION = ("价格优惠", "折扣")

    def _layers(self):
        """按**运行时口径**取三层：L3（md 原文）、L4（SkillConfig 内联）、组装结果。"""
        from app.graph.skills.customer_quote_skill import CUSTOMER_QUOTE_SYSTEM_PROMPT as L4

        with open(_os.path.join(_EXAMPLES_DIR, "prompts", "customer_quote.md"),
                  encoding="utf-8") as f:
            l3 = f.read()
        composed = _build_system_prompt("customer_quote", inline_prompt=L4)
        return l3, L4, composed

    def _l3_saving_bullet(self, l3: str) -> str:
        hits = _bullets_with(l3, "craft_tier=economy")
        assert len(hits) == 1, f"L3 的省料对比条目应恰好 1 条，实际 {len(hits)} 条：{hits}"
        return hits[0]

    def _l4_scope_of_prohibition(self, l4: str) -> str:
        """L4「不要承诺」的**宾语**（禁令作用域）—— 冲突与否全看这一段。"""
        hits = _bullets_with(l4, "不要承诺")
        assert len(hits) == 1, f"L4 的「不要承诺」条目应恰好 1 条，实际 {len(hits)} 条：{hits}"
        m = re.search(r"不要承诺([^。；\n]*)", hits[0])
        assert m, f"L4 的禁令句式变了，无法解析作用域：{hits[0]!r}"
        return m.group(1)

    def test_l3_keeps_saving_comparison_and_declares_it_not_a_discount(self):
        """L3：省料对比能力**保留**（#3990 已交付，删掉 = 删功能），且明说**不是**价格优惠承诺。"""
        l3, _, composed = self._layers()
        bullet = self._l3_saving_bullet(l3)
        assert "重算" in bullet and "省" in bullet, (
            f"L3 丢了「economy 重算给省 X 米布对比」能力 —— 这是 #3990 已交付的功能：{bullet!r}"
        )
        assert re.search(r"(不是|非)[^。；\n]{0,8}价格优惠", bullet), (
            f"L3 必须明说这是**工艺省料方案**的对比、**不是**价格优惠承诺（否则与 L4 打架）：{bullet!r}"
        )
        assert bullet in composed, "L3 的这条指导没进组装后的 system prompt"

    def test_l4_prohibition_is_scoped_to_price_discount_only(self):
        """L4：「不要承诺」的作用域**只限价格优惠**，且显式豁免省料对比（不再笼统禁）。"""
        _, l4, composed = self._layers()
        scope = self._l4_scope_of_prohibition(l4)
        assert any(k in scope for k in self.DISCOUNT_ACTION), (
            f"L4 的禁令宾语未限定为「价格优惠/折扣」，实际作用域={scope!r}"
        )
        leaked = [k for k in self.SAVING_ACTION if k in scope]
        assert not leaked, (
            f"L4 的禁令把省料对比一起禁掉了（命中 {leaked}）⇒ 与 L3 相反指令，"
            f"作用域={scope!r}"
        )
        assert any(k in l4 for k in ("省料", "工艺对比", "省米")), (
            "L4 必须显式豁免工艺省料对比（否则模型会连省料对比一起拒掉）"
        )
        assert "允许" in l4 or "可以" in l4, "L4 的豁免须是**允许式**表述，不是又一句禁令"

    def test_two_layers_address_disjoint_actions(self):
        """结构化判据：省料对比 = L3 要做 ∩ L4 不禁；价格优惠承诺 = L3 不要求 ∩ L4 禁。"""
        l3, l4, _ = self._layers()
        saving_bullet = self._l3_saving_bullet(l3)
        scope = self._l4_scope_of_prohibition(l4)

        # ① 省料对比：L3 要求做（正向指令），L4 的禁令作用域**不覆盖**它
        assert any(k in saving_bullet for k in self.SAVING_ACTION), saving_bullet
        assert not any(k in scope for k in self.SAVING_ACTION), (
            f"省料对比同时被 L3 要求、被 L4 禁止 ⇒ 两句打架：scope={scope!r}"
        )
        # ② 价格优惠承诺：L4 禁止，而 L3 的省料条目**不**对它下相反指令
        assert any(k in scope for k in self.DISCOUNT_ACTION), scope
        assert "不要承诺" not in saving_bullet, (
            f"L3 的省料条目里出现禁令句式 ⇒ 与 L4 的作用域再次交叠：{saving_bullet!r}"
        )
        # ③ 组装结果里两层都在（同一次调用的同一段 prompt）
        assert saving_bullet in _build_system_prompt(
            "customer_quote",
            inline_prompt=l4,
        )


# ══════════════════════════════════════════════════════════════════════════════
# 基础规则层 fail-loud（issue #4057 S5）
# ══════════════════════════════════════════════════════════════════════════════


class TestRequiredReferenceFilesFailLoud:
    """`identity.md` / `principles.md` / `PROMPT-rules.md` 缺失 ⇒ **不得静默返回 ""**。

    改前：`_read_cached` 对缺失/读失败一律 `_PROMPT_CACHE[path] = ""` 并返回 "" ⇒
    三个**基础规则层**文件缺失时整层公共规则静默消失（System Prompt 少一整层、
    模型行为漂移），而没有任何东西变红。
    改后：必需文件（`required=True`）缺失/为空 ⇒ error 级日志 + 抛
    `RequiredPromptMissingError`（fail-loud）；可选域文件（`prompts/<skill>.md` /
    `EXAMPLES-*.md`）仍返回 ""（这些层可缺席是合法形态）。

    静态侧（文件在磁盘上存在）由 L0 用例
    `tests/unit_ci_workflows/test_ai_agent_prompt_reference_guard.py` 锁。
    """

    def test_missing_required_file_raises_instead_of_returning_empty(self, tmp_path):
        """红证：必需文件不存在 ⇒ 抛错（改前返回 ""，本用例必红）。"""
        from app.graph.skills.base_skill import _read_cached, RequiredPromptMissingError

        missing = tmp_path / "base" / "identity.md"
        with pytest.raises(RequiredPromptMissingError):
            _read_cached(str(missing), required=True)

    def test_empty_required_file_also_raises(self, tmp_path):
        """必需文件存在但为空 ⇒ 内容上仍是「整层消失」，同样不得静默。"""
        from app.graph.skills.base_skill import _read_cached, RequiredPromptMissingError

        empty = tmp_path / "PROMPT-rules.md"
        empty.write_text("   \n", encoding="utf-8")
        with pytest.raises(RequiredPromptMissingError):
            _read_cached(str(empty), required=True)

    def test_required_path_cached_as_optional_is_still_loud(self, tmp_path):
        """负例边界：先按可选读到 ""（进缓存），再按必需读 ⇒ 仍必须响亮失败。

        否则「谁先读」会决定判据是否生效 —— 这正是静默形态本身。
        """
        from app.graph.skills.base_skill import _read_cached, RequiredPromptMissingError

        missing = tmp_path / "base" / "principles.md"
        assert _read_cached(str(missing)) == ""          # 可选通道：合法形态
        with pytest.raises(RequiredPromptMissingError):
            _read_cached(str(missing), required=True)

    def test_optional_domain_files_still_return_empty(self, tmp_path):
        """可选层（`prompts/<skill>.md`）缺席是**合法形态** —— 不得被 fail-loud 误伤。"""
        from app.graph.skills.base_skill import _read_cached

        assert _read_cached(str(tmp_path / "prompts" / "no_such_skill.md")) == ""

    def test_build_system_prompt_raises_when_a_base_layer_is_gone(self, tmp_path, monkeypatch):
        """端到端：基础层文件缺失 ⇒ `_build_system_prompt` 响亮失败（不产出"少一层"的 prompt）。"""
        import app.graph.skills.base_skill as base_skill

        (tmp_path / "base").mkdir()
        (tmp_path / "base" / "identity.md").write_text("身份", encoding="utf-8")
        # principles.md / PROMPT-rules.md 故意不给
        monkeypatch.setattr(base_skill, "_ref_dir", str(tmp_path))
        _PROMPT_CACHE.clear()
        with pytest.raises(base_skill.RequiredPromptMissingError):
            _build_system_prompt("order")

    def test_build_system_prompt_succeeds_when_all_base_layers_exist(self, tmp_path, monkeypatch):
        """负例（防恒红）：三层齐备 ⇒ 必须正常组装且真的拼进了三层内容。"""
        import app.graph.skills.base_skill as base_skill

        (tmp_path / "base").mkdir()
        (tmp_path / "base" / "identity.md").write_text("身份层内容", encoding="utf-8")
        (tmp_path / "base" / "principles.md").write_text("准则层内容", encoding="utf-8")
        (tmp_path / "PROMPT-rules.md").write_text("共享规则层内容", encoding="utf-8")
        monkeypatch.setattr(base_skill, "_ref_dir", str(tmp_path))
        _PROMPT_CACHE.clear()
        prompt = _build_system_prompt("order")   # 域文件缺席 ⇒ 可选层跳过，不报错
        for layer in ("身份层内容", "准则层内容", "共享规则层内容"):
            assert layer in prompt, f"基础层 {layer} 未被拼进 prompt"


# ============ M27 同类服务话术（用户 2026-12-27 裁定） ============
# 不提供「上门测量 / 上门量窗 / 预约量窗 / 到店测量」服务。C 端提示词与 few-shot
# 都是模型会复述的口径，必须与报价卡/快捷回复一致：只能写「最终以实际测量为准」。
def test_customer_quote_prompts_do_not_promise_unavailable_measurement_service():
    root = _os.path.dirname(_os.path.dirname(_os.path.dirname(_os.path.dirname(
        _os.path.abspath(__file__)))))
    files = (
        "backend/ai-agent-service/app/graph/skills/customer_quote_skill.py",
        "backend/ai-agent-service/app/graph/skills/references/EXAMPLES-customer_quote.md",
        "backend/ai-agent-service/app/graph/skills/references/EXAMPLES-knowledge.md",
    )
    banned = ("上门测量", "上门量窗", "预约量窗", "到店测量")
    for rel in files:
        text = open(_os.path.join(root, rel), encoding="utf-8").read()
        for phrase in banned:
            assert phrase not in text, f"{rel} 仍出现不存在的服务话术：{phrase}"
