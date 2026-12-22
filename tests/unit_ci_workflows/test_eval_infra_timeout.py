# case_ids: PR-135
"""「整轮超时 + 零工具调用」归基础设施（issue #9755）。

红例现场（run 47949070684，mibao 腿 PR-135）：该用例 **R1 一个工具都没调用**，
失败原文是 `product_image_generate 成功返回商品图卡… → expected success but got error:
{'message': '响应超时(…)'}`。它考的是「模型一轮对话 + 外部图片服务能否跑通」，
而现场是**整轮超时** ⇒ agent 行为一次都没被观测到，记进 `deterministic_failures`
就是把基础设施抖动写成「agent 又坏了一条」。

本判据钉四条：
① 零工具 + 纯超时 ⇒ 具名归基础设施（`agent_turn_timeout` 非空 + 进 `infra_timeouts`，**不**阻塞 `ok`）；
② **有工具跑过** ⇒ 不归此族（那是真实行为，必须照旧判红）；
③ 混进任何非超时失败 ⇒ 不归此族（超时不得洗白别的缺陷）；
④ 非阻塞 ≠ 静默：`ok=true` 时 `reason` 里也必须写出「整轮超时 N 条」。
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests" / "agent_eval"))

import local_runner as lr  # noqa: E402

TIMEOUT_MSG = ("product_image_generate 成功返回商品图卡（success=true）；图 URL 取自商品档案主图，"
               "不得编造图片 URL → expected success but got error: {'message': '响应超时(90s)'}")


def _rounds(*, tools=()):
    return [{"__round": 1, "tool_results": [{"tool": t, "result": {"success": True}} for t in tools]}]


def test_zero_tools_pure_timeout_is_infra():
    named = lr.agent_turn_timeout("PR-135", _rounds(), [TIMEOUT_MSG])
    assert "PR-135" in named and "超时" in named


def test_tool_calls_keep_it_a_product_failure():
    assert lr.agent_turn_timeout("PR-135", _rounds(tools=["product_search"]), [TIMEOUT_MSG]) == ""


def test_mixed_failures_are_not_washed_into_infra():
    assert lr.agent_turn_timeout(
        "PR-135", _rounds(), [TIMEOUT_MSG, "forbidden_text: 回复含反模式词「已取消」"]) == ""


def test_verdict_puts_it_in_non_blocking_bucket_and_says_so():
    verdict = lr.completion_verdict([
        {"case_id": "PR-135", "score": 0.0, "classification": "reproducible",
         "infra_timeout": "PR-135: 整轮超时且零工具调用（…）"},
        {"case_id": "DA-001", "score": 1.0, "classification": "pass"},
    ])
    assert verdict["infra_timeouts"] == ["PR-135"]
    assert verdict["deterministic_failures"] == []
    assert verdict["ok"] is True, "基础设施超时不得阻塞判定"
    assert "整轮超时" in verdict["reason"], "非阻塞 ≠ 静默：必须写进 reason"
