# case_ids: MC-015
"""学习闭环使用读数报表（scripts/learning_usage_report.py，F4）。"""

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/learning_usage_report.py"

sys.path.insert(0, str(ROOT / "scripts"))
import learning_usage_report as report  # noqa: E402

SAMPLE = """
2026-12-07 10:00:01 | INFO | app.playbook.capture:capture_message_async:155 - [playbook-capture] captured draft | tenant=1 session=s1 category=price inserted=1
2026-12-07 10:00:02 | INFO | app.playbook.capture:capture_message_async:155 - [playbook-capture] captured draft | tenant=1 session=s2 category=price inserted=1
2026-12-07 10:00:03 | INFO | app.playbook.capture:capture_message_async:155 - [playbook-capture] captured draft | tenant=1 session=s3 category=craft inserted=0
2026-12-07 10:00:04 | DEBUG | app.playbook.capture:capture_message_async:161 - [playbook-capture] skipped | tenant=1 session=s4 reason=not_a_correction
2026-12-07 10:00:05 | WARNING | app.playbook.capture:capture_message_async:166 - [playbook-capture] failed (non-fatal) | tenant=1 session=s5 error=RuntimeError: boom
2026-12-07 10:00:06 | DEBUG | app.playbook.store:load_active:163 - [playbook] loaded 3 active | tenant=1 role=operator
2026-12-07 10:00:07 | DEBUG | app.playbook.store:load_active:163 - [playbook] loaded 2 active | tenant=1 role=-
2026-12-07 10:00:08 | WARNING | app.playbook.prompt:x:162 - [playbook] 跳过不可执行的 trigger | id=pb1 note=bad
2026-12-07 10:00:09 | WARNING | app.playbook.prompt:x:169 - [playbook] 跳过不可执行的反例（反例不可判 = 注释）| id=pb2
2026-12-07 10:00:10 | WARNING | app.playbook.prompt:x:314 - [playbook] 命中计数失败（非致命）: boom
"""


def test_parses_counts():
    stats = report.parse(SAMPLE.splitlines())
    assert stats.captured == 3
    assert stats.inserted == 2
    assert stats.categories["price"] == 2
    assert stats.categories["craft"] == 1
    assert stats.skip_reasons["not_a_correction"] == 1
    assert stats.capture_fail == 1
    assert stats.loads == 2
    assert stats.loaded_cards == 5
    assert stats.bad_trigger == 1
    assert stats.bad_counter == 1
    assert stats.hit_fail == 1


def test_render_contains_metrics():
    text = report.render(report.parse(SAMPLE.splitlines()))
    assert "捕获成功（草稿）次数" in text
    assert "price=2" in text


def test_empty_input_is_undecidable(tmp_path):
    empty = tmp_path / "empty.log"
    empty.write_text("no playbook lines here\n", encoding="utf-8")
    result = subprocess.run(
        [sys.executable, str(SCRIPT), "--file", str(empty)],
        capture_output=True,
        text=True,
    )
    assert result.returncode == report.EXIT_UNDECIDABLE
    assert "不可判定" in result.stderr


def test_cli_prints_table(tmp_path):
    log = tmp_path / "agent.log"
    log.write_text(SAMPLE, encoding="utf-8")
    result = subprocess.run(
        [sys.executable, str(SCRIPT), "--file", str(log)],
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0
    assert "学习闭环使用读数" in result.stdout
