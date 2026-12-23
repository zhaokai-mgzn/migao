# case_ids: MC-012
"""视觉识别使用报表（`scripts/vision_usage_report.py`）单元测试（issue #9720）。

守的是 F4 读数的**口径**：日志里的 `page_fill` 行 → 调用量 / 成功率 / 全空率 / 平均填充格。
不连 DB、不连 LLM、不碰网络；空输入必须 `exit 3`（不可判定，不得当 0 读）。
"""

import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import vision_usage_report as report  # noqa: E402

ORDER_OK = (
    "2026-12-07 08:00:00 | INFO | component=page_fill target=order filled=3 empty=7 "
    "recognized=3 interpreted=0 ambiguous=1 keys=[customer_name,curtain_width]"
)
ORDER_EMPTY = (
    "2026-12-07 08:01:00 | INFO | component=page_fill target=order filled=0 empty=10 "
    "recognized=0 interpreted=0 ambiguous=0 keys=[customer_name]"
)
PRODUCT_OK = (
    "2026-12-07 08:02:00 | INFO | component=page_fill target=product filled=2 empty=4 "
    "recognized=2 interpreted=0 ambiguous=0 keys=[color,price]"
)
NOISE = "2026-12-07 08:03:00 | INFO | unrelated log line"


def test_parse_rows_only_reads_page_fill_lines():
    rows = report.parse_rows([ORDER_OK, NOISE, ORDER_EMPTY, PRODUCT_OK])
    assert [(r.target, r.filled, r.empty, r.ambiguous) for r in rows] == [
        ("order", 3, 7, 1),
        ("order", 0, 10, 0),
        ("product", 2, 4, 0),
    ]


def test_summarize_by_target():
    summary = report.summarize([report.Row("order", 3, 7, 3, 0, 1),
                                report.Row("order", 0, 10, 0, 0, 0),
                                report.Row("product", 2, 4, 2, 0, 0)])
    assert summary["order"]["calls"] == 2
    assert summary["order"]["success"] == 1
    assert summary["order"]["success_rate"] == 0.5
    assert summary["order"]["empty_rate"] == 0.5
    assert summary["order"]["avg_filled"] == 1.5
    assert summary["order"]["ambiguous"] == 1
    assert summary["product"]["success_rate"] == 1.0


def test_render_contains_markdown_table():
    text = report.render(report.summarize([report.Row("order", 3, 7, 3, 0, 1),
                                           report.Row("product", 2, 4, 2, 0, 0)]))
    assert "| target | 调用 |" in text
    assert "| order | 1 | 1 | 100.00% | 0.00% | 3.00 | 1 |" in text
    assert "| **合计** | 2 | 2 | 100.00% | 0.00% | 2.50 | 1 |" in text


def test_main_returns_zero_and_prints_table(tmp_path, capsys):
    log = tmp_path / "vision.log"
    log.write_text("\n".join([ORDER_OK, ORDER_EMPTY, PRODUCT_OK]), encoding="utf-8")
    assert report.main(["--file", str(log)]) == 0
    out = capsys.readouterr().out
    assert "| order | 2 | 1 | 50.00% |" in out


def test_main_returns_undecidable_on_empty_input(tmp_path, capsys):
    log = tmp_path / "empty.log"
    log.write_text(NOISE, encoding="utf-8")
    assert report.main(["--file", str(log)]) == 3
    assert "不可判定" in capsys.readouterr().err
