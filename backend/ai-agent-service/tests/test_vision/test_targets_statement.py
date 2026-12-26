# case_ids: FN-008
"""账单流水识别 target（issue #10479）。

账单图片 → 逐行流水（rows JSON 字符串）→ 用户确认；识别只产出草稿，不落库、不改订单。
"""
import json

from app.vision.recognizer import build_messages, extract_fields
from app.vision.targets import TARGET_FIELDS, TARGET_POLICY, TARGET_SIDE_LABEL, field_keys


def test_statement_target_has_rows_field_and_policy():
    assert field_keys("statement") == ("rows",)
    assert TARGET_FIELDS["statement"][0].label == "账单流水行"
    assert TARGET_POLICY["statement"]["min_confidence"] == 0.85
    assert TARGET_SIDE_LABEL["statement"] == "账单侧"


def test_statement_prompt_requires_rows_json_string():
    content = build_messages("statement", ["/api/files/a.png"])[0].content
    text = content[0]["text"]
    assert "rows" in text
    assert "JSON 数组**字符串**" in text
    assert "不推算" in text


def test_statement_list_value_is_normalized_to_json_string():
    payload = {"fields": {"rows": {
        "value": [{"transaction_no": "TX-1", "amount": "100.00"}],
        "confidence": 0.95,
    }}}
    fields = extract_fields("statement", json.dumps(payload))
    rows = fields[0]
    assert rows["key"] == "rows"
    assert isinstance(rows["value"], str)
    assert json.loads(rows["value"])[0]["transaction_no"] == "TX-1"


def test_statement_low_confidence_rows_are_left_empty():
    payload = {"fields": {"rows": {
        "value": [{"transaction_no": "TX-1"}],
        "confidence": 0.4,
    }}}
    fields = extract_fields("statement", json.dumps(payload))
    assert fields[0]["value"] is None
    assert "置信度" in fields[0]["reason"]
