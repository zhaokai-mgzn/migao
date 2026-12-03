# case_ids: MC-399
"""线上失败会话 → 回归用例草稿（issue #9551）。

判据落在纯函数上：不跑网络、不碰生产；草稿的「断言」必须标为待补（不造不会红的假断言）。
"""

import importlib.util
import json
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "case_from_session_under_test", REPO_ROOT / "scripts" / "case_from_session.py"
)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)  # type: ignore[union-attr]


def history(user="多久发货？", reply="知识库里没有收录", with_tool=True):
    assistant = {
        "role": "assistant",
        "content": reply,
        "tool_calls": [{"tool": "knowledge_search", "args": {"query": "发货时效 多久发货"}}] if with_tool else [],
        "tool_results": [{"tool": "knowledge_search", "success": True, "error": None}] if with_tool else [],
    }
    return {"success": True, "data": {"session_id": "sess_1", "messages": [
        {"role": "user", "content": user},
        assistant,
    ]}}


def test_builds_case_with_verbatim_inputs_and_tool_readings():
    case, disposition = MODULE.build_case(history(), session_id="sess_ad959dcccabf4f1c", issue=9547)

    assert disposition == "generated"
    assert case["id"].startswith("FAIL-") and case["id"].endswith("-1")
    assert case["user_inputs"] == ["多久发货？"]
    joined = "\n".join(case["data_checks"])
    assert "多久发货？" in joined
    assert "knowledge_search" in joined and "发货时效 多久发货" in joined
    assert "success=True" in joined
    assert "待补" in joined  # 不生成假断言
    assert case["traces"] == {}
    assert "9547" in case["merge_log"][0]


def test_masks_pii_before_writing_into_repo():
    case, _ = MODULE.build_case(history(user="我电话13800138000，多久发货？"), session_id="sess_1")
    yaml_text = MODULE.to_yaml(case)

    assert "13800138000" not in yaml_text
    assert "138****8000" in yaml_text


def test_refuses_without_reproducible_pair():
    no_user = {"data": {"messages": [{"role": "assistant", "content": "hi"}]}}
    assert MODULE.build_case(no_user, session_id="s") == (None, "no_user_message")

    no_reply = {"data": {"messages": [{"role": "user", "content": "多久发货？"}]}}
    assert MODULE.build_case(no_reply, session_id="s") == (None, "no_assistant_reply")


def test_write_is_idempotent_and_dry_run_touches_nothing(tmp_path: Path):
    case, _ = MODULE.build_case(history(), session_id="sess_1")
    out = tmp_path / "drafts"

    dry = MODULE.write_draft(case, out, write=False)
    assert dry["changed"] is True and not out.exists()

    first = MODULE.write_draft(case, out, write=True)
    assert first["changed"] is True
    before = (out / f"{case['id']}.yml").read_text(encoding="utf-8")

    second = MODULE.write_draft(case, out, write=True)
    assert second["changed"] is False
    assert (out / f"{case['id']}.yml").read_text(encoding="utf-8") == before
    assert "多久发货？" in before
