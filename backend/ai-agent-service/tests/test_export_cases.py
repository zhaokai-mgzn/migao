# case_ids: AG-017
"""线上学习工件 → 回归用例草稿（issue #9528）。

判据全部落在**纯函数**上：不跑网络、不写生产；草稿是否「可执行」由 `casegen` 决定，
本层只负责映射 / 去重 / 拒绝登记 / 幂等。
"""

from pathlib import Path

import yaml

from app.playbook.export_cases import (
    draft_from_playbook,
    gap_draft,
    parse_existing_ids,
    to_yaml,
    write_drafts,
)

TRIGGER = {"field": "intent", "op": "in", "value": ["quote"]}
COUNTER = {"field": "user_text", "op": "contains", "value": "零裁"}


def row(**overrides):
    base = {
        "id": "pb_1",
        "tenantId": 1,
        "scope": "tenant",
        "scopeRole": None,
        "triggerJson": __import__("json").dumps(TRIGGER),
        "correctText": "报价默认按整卷走",
        "counterJson": __import__("json").dumps(COUNTER),
        "sourceSessionId": "sess-1",
        "sourceTurn": 3,
        "state": "active",
    }
    base.update(overrides)
    return base


def test_active_playbook_generates_executable_draft():
    draft, disposition = draft_from_playbook(row())

    assert disposition == "generated"
    assert draft["id"] == "PB-pb_1"
    assert draft["traces"]["playbook"]["has_counter"] is True
    assert draft["traces"]["playbook"]["trigger_context"]
    assert "报价默认按整卷走" in draft["title"]
    # 生成物必须是可解析的用例 YAML（不是 Python repr）
    assert yaml.safe_load(to_yaml(draft))["id"] == "PB-pb_1"


def test_draft_or_retired_is_skipped_not_generated():
    for state in ("draft", "retired"):
        draft, disposition = draft_from_playbook(row(state=state))
        assert draft is None
        assert disposition == "state_not_active"


def test_unexecutable_trigger_is_refused_with_reason():
    draft, disposition = draft_from_playbook(
        row(triggerJson=__import__("json").dumps({"field": "intent", "op": "nonsense", "value": ["quote"]}))
    )
    assert draft is None
    assert disposition.startswith("refused:")
    # 拒绝必须**具名**（不能静默丢弃）
    assert "trigger" in disposition or "算子" in disposition or "不可执行" in disposition


def test_already_promoted_id_is_skipped():
    draft, disposition = draft_from_playbook(row(), existing_ids={"PB-pb_1"})
    assert draft is None
    assert disposition == "already_promoted"


def test_gap_threshold_and_pii_and_stable_id():
    below, reason = gap_draft({"queryText": "雪尼尔会起球吗", "hitCount": 2}, min_hits=3)
    assert below is None and reason == "below_threshold"

    pii, reason = gap_draft({"queryText": "联系 13800138000", "hitCount": 9}, min_hits=1)
    assert pii is None and reason == "invalid_query"

    ok, reason = gap_draft({"queryText": "雪尼尔会起球吗", "hitCount": 6}, min_hits=3)
    assert reason == "generated"
    again, _ = gap_draft({"queryText": " 雪尼尔会起球吗 ", "hitCount": 6}, min_hits=3)
    assert ok["id"] == again["id"]
    assert ok["user_inputs"] == ["雪尼尔会起球吗"]
    assert "待补" in ok["data_checks"][0]
    assert "13800138000" not in to_yaml(ok)


def test_write_is_idempotent_and_dry_run_touches_nothing(tmp_path: Path):
    draft, _ = gap_draft({"queryText": "雪尼尔会起球吗", "hitCount": 6}, min_hits=3)
    out = tmp_path / "drafts"

    dry = write_drafts([draft], out, write=False)
    assert dry["written"] == [draft["id"]]
    assert not out.exists()

    first = write_drafts([draft], out, write=True)
    assert first["written"] == [draft["id"]]
    before = (out / f"{draft['id']}.yml").read_bytes()

    second = write_drafts([draft], out, write=True)
    assert second["unchanged"] == [draft["id"]]
    assert (out / f"{draft['id']}.yml").read_bytes() == before


def test_parse_existing_ids_reads_only_id_lines(tmp_path: Path):
    cases = tmp_path / "cases"
    cases.mkdir()
    (cases / "a.yml").write_text(
        "cases:\n  - id: UI-001\n    title: 不是 id 行\n  - legacy_id: X\n", encoding="utf-8"
    )
    (cases / "b.yml").write_text("  - id: \"PB-pb_9\"\n", encoding="utf-8")
    assert parse_existing_ids(cases) == {"UI-001", "PB-pb_9"}
