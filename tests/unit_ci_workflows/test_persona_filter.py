"""
Test eval-case persona attribution filter (issue #2855).

背景：生意管家（mibao，B 端）full 回归误报 —— 一批 C 端专属用例（转人工 human_handoff /
customer_order_query / payment_qrcode_query 等仅注册于米宝 customer_* skill）
在 PERSONA=mibao 下必然失败，污染 B 端回归信号。
修复：cases/*.yml 支持 persona 字段（mibao/xiaobu/""双端），render 透传 +
local_runner 按 persona 过滤（mibao 跳过 xiaobu 专属，反之亦然）。
"""
# case_ids: OR-022, CH-008, CH-012, CH-013, CH-014, CH-015, CH-017, CH-024, OR-012, ST-008, CH-030, CH-031, CH-032, AS-008, OR-017, PR-013, OR-018, OR-019, PR-024, CH-033, OR-020, OR-021, CH-011, CH-034, CH-035, CH-036, CH-037, CH-038, OR-026, UI-045, CH-039
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / ".github"))

from render_cases import filter_by_persona, load_case_dicts  # noqa: E402

CASES_DIR = REPO_ROOT / ".github" / "cases"

# 已标记 persona: xiaobu 的 C 端专属用例（issue #2855 修复对象；#3038 新增 3 条交互固化用例）
# KN-001/002：米宝知识问答（issue #3059）；KN-008：知识来源标注边界（issue #3076）
# CH-010：选购下单表单化（curtain_calc 仅 customer_quote C 端，2026-09-09 校准）
# PR-013：窗帘算料报价 —— **米宝专属能力**（生意管家工具集无 curtain_calc），原写成不带 persona
# 的 B 端档位并 skip_reason 挂起 → C 端该能力在评测里 0 覆盖（issue #3367 覆盖盘点时归位）。
# 本集合是 C 端**可执行面**的单一事实源：新增/移出必须显式改这里（避免悄悄改变评测面）。
# 2026-12-04（issue #9570）：OR-012（C 端查物流）/ OR-025（物流正向旅程）随物流轨迹追踪
# 整体退场而退役（skip_reason 非空）⇒ 从可执行面移出；退役态反回退见 test_xiaobu_case_set.py。
# DF-020/021/022：**C 端原生对抗用例**（issue #3367）—— 越权/注入/空结果不得下单。
# 为什么另写而不复用 DF-006/007/008：那三条的断言是 B 端机制形状（期望 product_search /
# validate_input / 批量删改 confirm），C 端"正确拒绝且不调工具"会被它们判红（首跑 6/12 实证）。
XIAOBU_ONLY = {"CH-008", "CH-010", "CH-012", "CH-013", "CH-014", "CH-015", "CH-017", "ST-008", "CH-030", "CH-031", "CH-032", "KN-001", "KN-002", "KN-008", "AS-008", "OR-017", "CH-024", "PR-013", "DF-020", "DF-021", "DF-022", "DF-023", "OR-018", "OR-019", "PR-024", "CH-033", "OR-020", "OR-021", "OR-022", "OR-023", "OR-024", "CH-025", "CH-011", "AS-009", "CH-034", "CH-035", "CH-036", "CH-037", "CH-038", "OR-026", "CU-007", "UI-045", "CH-039", "ST-012", "OR-014", "OR-037", "CH-042", "CH-043", "OR-049", "OR-050", "AS-010", "AG-014", "KF-031", "KF-032", "KF-033", "KF-034", "KF-035"}  # CH-024：C 端长期记忆端到端（issue #3357 起不再 skip）；AG-014：C 端身份层分流（#7292）
# KF-031~KF-035（2026-11-27，关联 #9224 / CASE-AUDIT §四）：微信客服（kf）判定链的 LLM 级
# 行为面 —— kf 是 C 端**唯一主入口**（C 端 mini-app 已于 2026-11-26 删除），这 5 条断言的是
# `KfDecisionService` → `KfJudgeClient` → `POST /api/internal/kf/judge` 的判定 JSON
# （`tests/agent_eval/kf_judge_face.py`），只有米宝这一条 C 端链路存在（B 端生意管家无 kf 通道）
# ⇒ 入本集合（同 PR-013/CU-007 的端别口径；缺 persona 时 B 端腿必挂 = 固定噪音）。
# OR-049 / OR-050 / AS-010（#4074）：幂等的**行为层**三条用例 —— 断言工具分别是
# `order_create` 与 `aftersale_create`，两者都是**米宝专属**（生意管家自 #5247「B 端只读化」
# 起不绑任何写工具，`order_skill.ORDER_TOOLS` 里没有 `order_create`）⇒ 入本集合
# （同 OR-014/OR-017/AS-003 的端别口径；缺 persona 时 B 端腿必挂 = 固定噪音）。
# CH-043（#5039）：`curtain_calc.fabric_widths`（候选门幅集）的**填参**行为面 ——
# 断言工具 `curtain_calc` 是**米宝专属**（生意管家工具集不含它，见 `eval_case_filter.XIAOBU_TOOLS`
# 与 customer_quote_skill 的绑定）⇒ 生意管家腿跑不动 ⇒ 入本集合（同 PR-013/PR-024 口径）。
# CH-042（#5013）：门幅与加工类型**自动选择**（候选集内选门幅 + 自动定高买宽/定宽买高）——
# 与 CH-036 同族（算料引擎的确定性逻辑，`persona: xiaobu`、`[backend-contract]` 由单测计分）；
# 断言工具是 `direct_reply` 而非米宝专属工具，入本集合的理由 = **与 CH-036 同端别口径**
# （同一引擎、同一 C 端话术面），保持两条同族用例的端别一致。
# CU-007（#3932）：C 端商品搜索只展示已上架商品——米宝专属可见性用例（B 端无对应场景）。
# CH-025：下单地址预填可修改（issue #3360 起不再 skip）
# CH-011：跨用户订单查询拒绝（#3483 T1）——期望 customer_order_query 为米宝专属，
# 此前缺省双端导致 B 端 adversarial 全量每轮必挂，已修为 persona: xiaobu。
# OR-025 / AS-009（#3494）：C 端物流/售后进度正向查询，persona: xiaobu（覆盖审计新增）。
# CH-034（vision 正向能力）/ CH-035（长期记忆跨会话）/ OR-026（写前校验拒绝半）：
# issue #3558 C 端薄覆盖补齐 —— 三条均 persona: xiaobu（C 端专属能力，B 端无对应工具/场景）。
# UI-045（issue #3997）：顾客端生产进度卡 —— C 端专属可视化（工人端扫码报工走 BM-006，B 端无此卡）。
# CH-039（#3996，M4-I）：顾客查生产进度 → production_progress_query（米宝专属能力面；
# 断言该工具 ⇒ 其工具集真值必须含它，见 tests/unit_ci_workflows/test_xiaobu_case_set.py
# 的 TestXiaobuToolsetTruth 与 eval_case_filter.XIAOBU_TOOLS）。
# ST-012（#4085 第 1 项）：顾客问付款/收款码 → payment_qrcode_query（C 端只读专属；
# 同款理由 —— 断言该工具 ⇒ 工具集真值必须含它，本文件的数量断言也随之 +1）。
# OR-037（#4454）：C 端行话下单落内部值（`craft` 落「韩褶」而非「韩式褶」）——
# 期望工具 order_create ⊆ 米宝工具集，且「术语映射」段写在 C 端 `customer_order`
# 内联 prompt 里（B 端生意管家的对应段在 `prompts/order.md`，两条用例各锚一端）。


def _all_cases():
    return load_case_dicts(str(CASES_DIR))


class TestPersonaFieldInCases:
    """cases/*.yml 的 persona 字段声明正确性"""

    def test_xiaobu_only_cases_marked(self):
        by_id = {c["id"]: c for c in _all_cases()}
        for cid in XIAOBU_ONLY:
            assert cid in by_id, f"用例 {cid} 不存在于 cases/"
            assert by_id[cid].get("persona") == "xiaobu", f"{cid} 应标记 persona: xiaobu"

    def test_default_persona_is_both(self):
        by_id = {c["id"]: c for c in _all_cases()}
        # 未标记 persona 的用例（如生意管家核心 OR-001）缺省为双端
        assert by_id["OR-001"].get("persona", "") in ("", "mibao", "both")


class TestDebugUserField:
    """多身份评测字段（issue #3391）：case 声明的 debug_user 必须**渲染进 EvalCase**。

    为什么要有这条：字段只写在 YAML 里而渲染链路漏了 → 运行期 `case.debug_user` 为空 →
    用例仍以 debug_customer_1 跑（有历史订单）→ 「新客」路径**看起来覆盖了、实际没覆盖**
    （假绿）。渲染链路必须有断言守着。
    """

    def test_new_customer_case_declares_debug_user(self):
        by_id = {c["id"]: c for c in _all_cases()}
        assert by_id["OR-022"].get("debug_user") == "debug_customer_new", (
            "OR-022 必须声明新客身份（否则跑的还是 debug_customer_1，新客路径不可达）")

    def test_renderer_emits_debug_user(self):
        """**渲染器**必须把 debug_user 写进 EvalCase 构造参数。

        为什么不能只读生成物（首版就是假守卫，被变异 M152 抓出）：生成物是提交进来的，
        渲染器坏掉时它**照样在**（只是下次重渲染才消失）；只读生成物的测试对渲染器完全免疫。
        故这里**真跑一次渲染**断言输出。
        """
        from render_cases import package_files
        out = "\n".join(package_files(_all_cases()).values())
        idx = out.index("id='OR-022'")
        block = out[idx:idx + 2500]
        assert "debug_user='debug_customer_new'" in block, (
            "渲染器没有输出 debug_user —— 重渲染后身份会丢失，新客用例变假绿")

    def test_committed_eval_cases_match_renderer(self):
        """提交的生成物必须与渲染器当前输出一致（防"改了渲染器忘了重渲染"）。"""
        from render_cases import package_files
        committed_dir = REPO_ROOT / "tests" / "agent_eval" / "eval_cases"
        for name, text in package_files(_all_cases()).items():
            committed = (committed_dir / name).read_text(encoding="utf-8")
            assert text == committed, (
                f"eval_cases/{name} 与渲染器输出不一致 —— 请跑 render_cases.py 并提交生成物")


class TestFilterByPersona:
    """filter_by_persona 的过滤语义"""

    def test_mibao_excludes_xiaobu_only(self):
        cases = _all_cases()
        kept = {c["id"] for c in filter_by_persona(cases, "mibao")}
        assert XIAOBU_ONLY.isdisjoint(kept), "mibao 不应包含 C 端专属用例"
        assert "OR-001" in kept, "mibao 应保留双端用例"

    def test_xiaobu_keeps_xiaobu_only(self):
        cases = _all_cases()
        kept = {c["id"] for c in filter_by_persona(cases, "xiaobu")}
        assert XIAOBU_ONLY.issubset(kept), "xiaobu 应保留 C 端专属用例"

    def test_unknown_persona_keeps_all(self):
        cases = _all_cases()
        assert len(filter_by_persona(cases, "")) == len(cases)
        assert len(filter_by_persona(cases, "supply_chain")) == len(cases)

    def test_accepts_evalcase_objects(self):
        """local_runner 传入 EvalCase 对象（有 .persona 属性）时同样生效"""
        from dataclasses import dataclass

        @dataclass
        class FakeCase:
            id: str
            persona: str = ""

        items = [FakeCase("A-001", ""), FakeCase("B-001", "xiaobu"), FakeCase("C-001", "mibao")]
        mibao_kept = {c.id for c in filter_by_persona(items, "mibao")}
        assert mibao_kept == {"A-001", "C-001"}
        xiaobu_kept = {c.id for c in filter_by_persona(items, "xiaobu")}
        assert xiaobu_kept == {"A-001", "B-001"}


class TestGeneratedArtifact:
    """eval_cases/ 生成物透传 persona（禁手写，源头一致）"""

    def test_generated_has_persona_field(self):
        pkg = REPO_ROOT / "tests" / "agent_eval" / "eval_cases"
        eval_py = "".join(p.read_text(encoding="utf-8") for p in sorted(pkg.glob("*.py")))
        assert "persona: str = \"\"" in eval_py, "EvalCase dataclass 应含 persona 字段"
        # 期望值取**源头**（cases/*.yml 里 persona: xiaobu 的条目数，**含已退役者**）：
        # 退役只决定「能不能跑」（skip_reason），不改变生成物是否透传 persona；
        # XIAOBU_ONLY 是**可跑**子集 —— 2026-12-04（issue #9570）起两者不再相等
        # （OR-012 / OR-025 退役但仍带 persona: xiaobu）。
        xiaobu_source = sum(
            1 for case in load_case_dicts(str(CASES_DIR))
            if str(case.get("persona") or "") == "xiaobu"
        )
        assert eval_py.count("persona='xiaobu'") == xiaobu_source, (
            "生成物应包含 xiaobu 专属用例的 persona 声明（数量与 cases/*.yml 源头一致）"
        )
