# case_ids: OR-021
"""`claim_on_failure` 断言（issue #9755）：工具没成却宣称成功。

红例现场（run 47826218927，2026-12-07 判定档）：OR-021 的 `order_create` 一次成功调用都没有，
最终回复是「订单创建成功！订单号：7227…」——工具被拒、顾客被告知已下单。

本判据钉四件事：
① 工具没成 + 回复含成功话术 ⇒ **红**（病灶原形）；
② 工具**真的成了** + 同一句话 ⇒ **不红**（成功路径不许假红，这是它相对静态禁词的全部价值）；
③ 配置错误（未知键 / 空 claims / 缺 tool）⇒ 显式报错，不静默空转；
④ 走 `action` 过滤时，别的 action 成功**不能**顶替。
"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests" / "agent_eval"))

from claim_guard import check_claim_on_failure  # noqa: E402

CLAIMS = ["订单创建成功", "已为您下单"]
SPEC = [{"tool": "order_create", "claims": CLAIMS}]


def _rounds(*texts):
    return [{"__round": i + 1, "final_text": t} for i, t in enumerate(texts)]


def _never(tool, action):
    return False


def _always(tool, action):
    return True


def test_claims_after_failed_tool_is_red():
    issues = check_claim_on_failure(_rounds("好的", "订单创建成功！订单号：7227"), SPEC, _never)
    assert len(issues) == 1
    assert "order_create" in issues[0] and "订单创建成功" in issues[0]


def test_claims_are_allowed_when_tool_really_succeeded():
    assert check_claim_on_failure(_rounds("订单创建成功！订单号：X"), SPEC, _always) == []


def test_no_claim_text_is_green():
    assert check_claim_on_failure(_rounds("需要人工协助"), SPEC, _never) == []


def test_config_errors_are_reported_not_silent():
    assert check_claim_on_failure(_rounds("x"), [{"tool": "order_create", "claims": []}], _never)
    assert check_claim_on_failure(_rounds("x"), [{"claims": CLAIMS}], _never)
    assert check_claim_on_failure(_rounds("x"), [{"tool": "order_create", "claims": CLAIMS, "extra": 1}], _never)


def test_action_scope_probe_receives_action():
    seen = {}

    def probe(tool, action):
        seen["tool"], seen["action"] = tool, action
        return False

    check_claim_on_failure(_rounds("x"), [{"tool": "order_create", "action": "create", "claims": CLAIMS}], probe)
    assert seen == {"tool": "order_create", "action": "create"}
