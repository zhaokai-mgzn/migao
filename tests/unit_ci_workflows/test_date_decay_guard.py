# case_ids: KF-040
"""日期衰减守卫（issue #9452）：别让"到点自动炸"的守卫再无声引爆。

## 为什么（2026-12-01 同一天炸了两颗）

1. `.github/skip-exemption-baseline.json` 的 `pending_expires: 2026-11-30` 到期 ⇒
   `test_skip_exemption_gate` 红 ⇒ **main 上所有 PR 一起红**；
2. `tests/test_customer_manage.py` 的 fixture 写死 `2026-09-01`，而窗口常量
   `VALUE_VIEW_WINDOW_DAYS = 90` ⇒ 第 91 天订单落到窗口外 ⇒ 断言失败，
   **看起来像业务聚合 bug**，实际是日期过期。

两次都是"日期一到就红"，到期前**没有任何信号**。

## 判据（判定逻辑在 `date_decay_scan.py`，本文件只做断言 —— 单一源，勿复制）

1. **到期日看护**：已过期 ⇒ 红；14 天内到期 ⇒ 打印预警（不阻断）。
2. **fixture 窗口日期**：声明了命名窗口常量又写绝对日期 ⇒ 距今不得大于该窗口 ⇒ 否则红。

## 边界

- 只查**命名窗口常量**（不是任意 `timedelta(days=1)`）—— 否则误报会淹没真信号；
- 不判"日期是否合理"，只判"是否已越过它自己声明的窗口"；
- 预警不阻断，**只有真过期/真越窗才红**。
"""
from __future__ import annotations

import datetime
import json
import os
import subprocess
from pathlib import Path

import yaml

from tests.unit_ci_workflows.date_decay_scan import (
    expiry_findings,
    report,
    to_markdown,
    window_fixture_findings,
)


def test_no_expired_ledger_dates() -> None:
    """判据 1：台账到期日**已过** ⇒ 红（提前 14 天只预警，见下一条）。"""
    expired, _ = expiry_findings(datetime.date.today())
    assert not expired, (
        "以下到期日已经过了（它们会让 main 直接变红，且与代码无关）：\n  "
        + "\n  ".join(expired)
        + "\n处置：顺延到期日或完成收敛（分类/清理），不要等到炸了才处理。"
    )


def test_expiring_ledger_dates_are_announced(tmp_path: Path) -> None:
    """判据 2：14 天内到期的**提前打印预警**（不红）—— 让下次不再无声引爆。"""
    today = datetime.date(2026, 12, 1)
    (tmp_path / ".github").mkdir(parents=True)
    (tmp_path / ".github" / "ledger.json").write_text(
        json.dumps({"pending_expires": (today + datetime.timedelta(days=10)).isoformat()}),
        encoding="utf-8",
    )
    expired, soon = expiry_findings(today, tmp_path)
    assert expired == [], "10 天后才到期的台账字段不得被判成已过期"
    assert len(soon) == 1 and "pending_expires" in soon[0], (
        "14 天内的到期日必须出现在预警清单里，否则到点前没有任何信号"
    )
    assert report(today, tmp_path)["ok"] is True, "预警不得阻断（阻断只由已过期 / 越窗承担）"


def test_fixture_dates_stay_inside_their_window() -> None:
    """判据 3：fixture 绝对日期不得越过自己声明的窗口（2026-12-01 炸过的那类）。"""
    bad = window_fixture_findings(datetime.date.today())
    assert not bad, "以下 fixture 日期已越过窗口，等于静默时间炸弹：\n  " + "\n  ".join(bad)


def test_guard_detects_a_planted_bomb(tmp_path: Path) -> None:
    """红证：内存造假 —— 炸弹必红、相对日期不误伤、过期台账必红（判据不是空壳）。"""
    today = datetime.date(2026, 12, 1)
    bomb = tmp_path / "bomb" / "tests"
    bomb.mkdir(parents=True)
    (bomb / "test_bomb.py").write_text(
        'WINDOW_DAYS = 90\nORDER_DATE = "2026-09-01T10:00:00+08:00"\n', encoding="utf-8")
    assert window_fixture_findings(today, root=tmp_path / "bomb"), \
        "写死日期越过窗口必须被抓到（且日期紧贴时间时也要能解析）"

    clean = tmp_path / "clean" / "tests"
    clean.mkdir(parents=True)
    (clean / "test_ok.py").write_text(
        'WINDOW_DAYS = 90\nORDER_DATE = (today - timedelta(days=10))\n', encoding="utf-8")
    assert not window_fixture_findings(today, root=tmp_path / "clean"), "相对日期不得误伤"

    ledger = tmp_path / "ledger" / ".github"
    ledger.mkdir(parents=True)
    (ledger / "gate.json").write_text(json.dumps({"pending_expires": "2026-11-30"}),
                                      encoding="utf-8")
    expired, _ = expiry_findings(today, root=tmp_path / "ledger")
    assert expired, "已过期的到期日必须被抓到"


def test_summary_renders_both_sections(tmp_path: Path) -> None:
    """CI 汇总面：markdown 必须同时列出"阻断"与"预警"两类，不能只剩一个绿字。"""
    md = to_markdown(report(datetime.date(2026, 12, 1), root=tmp_path))
    assert "日期衰减看护" in md and "14 天内到期" in md


def _date_decay_scan_step_script() -> str:
    root = Path(__file__).resolve().parents[2]
    workflow = yaml.safe_load(
        (root / ".github" / "workflows" / "drift-audit.yml").read_text(encoding="utf-8")
    )
    steps = workflow["jobs"]["date-decay"]["steps"]
    return next(step["run"] for step in steps if step.get("id") == "scan")


def test_workflow_scan_step_propagates_nonzero_exit_code(tmp_path: Path) -> None:
    """红证：扫描器 rc=1 时 workflow step 也必须非零（只写 GITHUB_OUTPUT 会假绿，issue #9453）。"""
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake_python = fake_bin / "python3"
    fake_python.write_text(
        "#!/bin/sh\necho '已到期：fixture 越过窗口'\nexit 1\n", encoding="utf-8"
    )
    fake_python.chmod(0o755)
    summary = tmp_path / "summary.md"
    output = tmp_path / "github-output.txt"
    summary.write_text("", encoding="utf-8")
    output.write_text("", encoding="utf-8")
    env = os.environ.copy()
    env["PATH"] = f"{fake_bin}{os.pathsep}{env['PATH']}"
    env["GITHUB_OUTPUT"] = str(output)
    env["GITHUB_STEP_SUMMARY"] = str(summary)
    script = _date_decay_scan_step_script().replace(
        "/tmp/date-decay.md", str(tmp_path / "date-decay.md")
    )
    proc = subprocess.run(
        ["bash", "-c", script], cwd=tmp_path, env=env, text=True, capture_output=True
    )
    assert proc.returncode != 0, (
        "扫描器已返回 1，workflow step 仍以 0 结束 ⇒ date-decay job 会假绿：\n"
        f"{proc.stdout}"
    )
    assert "rc=1" in output.read_text(encoding="utf-8"), "rc 必须仍写入 GITHUB_OUTPUT 供读数"
