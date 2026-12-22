"""
Test eval-case smoke tier membership (issue #2786).

背景：OR-010 / PR-010（创建订单 / 商品全生命周期多轮工具流）是已知真实 LLM
模型漂移用例（2026-09-03 起 agent-eval-smoke 连续失败阻塞全部 PR 合并）。
修复：将两者从 smoke 降级至 normal（每日回归仍覆盖，但不再阻塞 PR 门禁）。
本测试锁定 smoke 集合，防止漂移用例被误改回 smoke。
"""
# case_ids: OR-010, PR-010, OR-031
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / ".github"))

from render_cases import load_case_dicts  # noqa: E402

CASES_DIR = REPO_ROOT / ".github" / "cases"

# 已知模型漂移用例（issue #2786）：agent-eval-smoke 若包含它们将单点阻塞 PR
# ⚠️ 2026-09-24（issue #5247，用户裁定 2026-09-23「B 端生意管家只读化」）：**OR-010 已从本表移除** ——
# 它断言的是 B 端**经对话建单**（`order_create`），该能力已从 B 端全部 skill 解绑 ⇒ 用例退役
# （`skip_reason` 写明理由，条目不删除）。「漂移用例不得回 smoke」这条判据对**已退役**用例
# 不再有对象；`PR-010` 保留（它已按新事实改判为**只读查询链路**，仍是活跃的 normal 档用例，
# 仍受本条守卫约束）。
DRIFT_PATHS = ["PR-010"]

# 降级后 smoke 集合（9 → 7）：全部为稳定单轮/双轮查询类用例
# ⚠️ 2026-09-24（issue #5247）：**OR-031 已从 smoke 集合移除** —— 它是 2026-09-18（用户裁定 2 / F17，
# issue #4095）为补「下单主链路」而加入的**写**用例，写能力随 #5247 从 B 端下线 ⇒ 用例退役。
# 该裁定随之失去对象：smoke 档 B 端回到**全是只读**（订单域由 OR-001 只读查询承载）。
EXPECTED_SMOKE = {
    "AS-001", "CU-001", "HR-001", "HR-004", "OR-001", "PR-001", "PR-003", "KN-001", "KN-003",
    # ── 2026-10-29（issue #8116，P0 修尺子）：smoke 档补**写路径**代表 ─────────────
    # 加它们之前，B 端 smoke 的 8 条**全是只读列表/查询**（OR-031 是 C 端下单）⇒ 写链路
    # （校验 → 确认卡 → 落库 → 复位）只能等 normal 档 48 分钟才发现，违反"冒烟档要能在
    # PR 上拦住写坏"的目的（同 #4095 给 OR-031 加 smoke 的理由）。三条各覆盖一类写面：
    #   · PR-133 —— 改价：`product_update` + 改前价必填 + 确认卡 + `product_price_restore` 复位；
    #   · ST-013 —— 通知标记已读：写确认门禁 + 首轮不得先声张（`forbidden_text` 轮次作用域）；
    #   · CH-053 —— 定时提醒：建 + 确认卡 + 取消（可逆写闭环，第 3 轮就地回收）。
    # 成本口径：都按冒烟取舍（单句诉求 + 最多 3 轮），**不是**把 normal 的多轮长用例搬来。
    "CH-053", "PR-133", "ST-013",
}
# KN-001/003：双端知识问答冒烟（issue #3059）
# ── OR-031 于 2026-09-18 加入 smoke（用户裁定 2 / F17，issue #4095）──
# ⚠️ 编号说明：本用例原拟 OR-030，该号已被同批「#4082 用例库维护」包**先合并**占用
#    （B 端校验失败后禁止写，tier=normal）⇒ 本用例改号 **OR-031**（编号撞车按"先合并者胜"）。
# 裁定原话：「给 smoke 档加下单用例（订单域现只有 OR-001 只读查询）」。
# 加它之前本档 9 条**全是只读**，下单主链路（校验→确认卡→落库）在冒烟档零覆盖。
# 取舍已按冒烟档的成本口径做过（不是把 normal 档的多轮下单用例直接搬过来）：
#   · persona=mibao（代客下单免短信验证码 ⇒ 链路最短）；
#   · 一句话给全 + `repeat_until` 协作轮（目标工具成功即停）⇒ 实跑单条 **33.1s**
#     （run 35255192969：total=1 passed=1，must_succeed/db_verify 均真触发）；
#   · 本测试是**冻结守卫**：下次再动 smoke 集合必须同样显式改这里 + 写明理由。
# ── OR-012 / AS-008 于 2026-09-13 由 smoke 提为 normal（issue #3367 覆盖审计）──
# 原判断（issue #3266）是"升 smoke 以补 C 端覆盖缺口"，但 smoke 档对 C 端**根本没人跑**：
#   · pr-check 的 agent-eval-smoke 打的是共享 B 端环境、未设 PERSONA（默认生意管家）
#     → persona: xiaobu 的用例被 persona 过滤排除（见下条 test_mibao_smoke_excludes_xiaobu_only）；
#   · xiaobu-acceptance 由 CI 以 tier=normal 派发。
# 结果：这两条（物流查询、售后进度查询，且带"仅限本人/拒绝越权直查"数据隔离断言）
# 成了**谁都不跑**的用例 —— 该能力在每日回归里零观测。提为 normal 后由 C 端每日回归承担。
# KN-001 仍是 smoke（其能力已被 normal 档的 KN-002/007/008 覆盖，不构成盲区）。
XIAOBU_ONLY_SMOKE = {"KN-001"}


def _active_smoke_ids():
    cases = load_case_dicts(str(CASES_DIR))
    return {
        c["id"]
        for c in cases
        if c.get("tier") == "smoke" and not c.get("skip_reason")
    }


class TestSmokeTierFreeze:
    """smoke tier 集合锁定（防漂移用例回流阻塞 PR）"""

    def test_drift_paths_not_in_smoke(self):
        smoke = _active_smoke_ids()
        for cid in DRIFT_PATHS:
            assert cid not in smoke, f"{cid} 是已知漂移用例（#2786），不应在 smoke 档"

    def test_drift_paths_still_active_normal(self):
        cases = load_case_dicts(str(CASES_DIR))
        by_id = {c["id"]: c for c in cases}
        for cid in DRIFT_PATHS:
            assert cid in by_id, f"{cid} 不存在"
            assert not by_id[cid].get("skip_reason"), f"{cid} 不应被 skip（每日回归仍需覆盖）"
            assert by_id[cid].get("tier") == "normal", f"{cid} 应降级为 normal（仍跑每日回归）"

    def test_smoke_set_exact(self):
        assert _active_smoke_ids() == EXPECTED_SMOKE
    def test_mibao_smoke_excludes_xiaobu_only(self):
        """B 端 smoke 档不得含 C 端专属用例（issue #2855 persona 过滤）"""
        from render_cases import filter_by_persona  # noqa: E402
        mibao_smoke = {
            c["id"] for c in filter_by_persona(load_case_dicts(str(CASES_DIR)), "mibao")
            if c.get("tier") == "smoke" and not c.get("skip_reason")
        }
        leaked = mibao_smoke & XIAOBU_ONLY_SMOKE
        assert not leaked, f"B 端 smoke 混入 C 端专属用例: {sorted(leaked)}"
