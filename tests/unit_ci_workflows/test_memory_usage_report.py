# case_ids: MC-015
"""记忆使用读数报表（scripts/memory_usage_report.py，issue #9725 F4）。"""

import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/memory_usage_report.py"

sys.path.insert(0, str(ROOT / "scripts"))
import memory_usage_report as report  # noqa: E402

SAMPLE = """
2026-12-07 11:00:00 | DEBUG | app.memory.user_memory:get_important_memories:88 - [user-memory] Loaded 3 memories | tenant=1 user=u1 agent=xiaobu
2026-12-07 11:00:01 | DEBUG | app.memory.user_memory:get_important_memories:88 - [user-memory] Loaded 2 memories | tenant=1 user=u2 agent=mibao
2026-12-07 11:00:02 | DEBUG | app.memory.user_memory:get_important_memories:84 - [user-memory] 企业已关闭记忆，跳过注入 | tenant=1
2026-12-07 11:00:03 | INFO | app.memory.extractor:extract_and_save:250 - [memory-extractor] Extracted 2 memories | session=s1 keys=['curtain_style']
2026-12-07 11:00:04 | INFO | app.memory.extractor:extract_and_save:301 - [memory-extractor] Saved 2/2 memories | tenant=1 user=u1 agent=xiaobu
2026-12-07 11:00:05 | INFO | app.memory.user_memory:upsert:189 - [user-memory] 企业已关闭记忆，跳过写入 | tenant=1
2026-12-07 11:00:06 | INFO | app.memory.extractor:flush_memories:405 - [memory-extractor] Flushed 1/2 memories | session=s1 agent=xiaobu
2026-12-07 11:00:07 | WARNING | app.memory.user_memory:_memory_enabled:59 - [user-memory] 读取 memory_enabled 失败，按默认开处理 | tenant=1
2026-12-07 11:00:08 | WARNING | app.memory.extractor:extract_and_save:257 - [memory-extractor] Extraction failed | session=s2 error=boom
2026-12-07 11:00:09 | ERROR | app.memory.extractor:extract_and_save:305 - [memory-extractor] Save failed: boom
"""


def test_parses_counts():
    stats = report.parse(SAMPLE.splitlines())
    assert stats.injections == 2
    assert stats.injected_memories == 5
    assert stats.disabled_inject == 1
    assert stats.disabled_write == 1
    assert stats.extract_attempts == 1 and stats.extracted == 2
    assert stats.save_attempts == 1 and stats.saved == 2
    assert stats.flush_attempts == 1 and stats.flushed == 1
    assert stats.config_read_fail == 1
    assert stats.extract_fail == 1
    assert stats.save_fail == 1


def test_render_contains_metrics():
    text = report.render(report.parse(SAMPLE.splitlines()))
    assert "累计注入条数" in text
    assert "| 5 |" in text


def test_empty_input_is_undecidable(tmp_path):
    empty = tmp_path / "empty.log"
    empty.write_text("no memory lines here\n", encoding="utf-8")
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
    assert "AI 长期记忆使用读数" in result.stdout
