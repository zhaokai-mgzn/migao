# case_ids: MC-067
"""页面变更 ⇒ PR body 必须有「UI 多模态验收」证据（issue #10879）。

用户 2026-12-30 裁定：「Playwright 真实登录多模态验收未跑，这个验收环节要作为页面变更的必选项」。
本判据锁三件事：① 命中页面可见面 ⇒ 证据段必须齐全（被测 SHA 匹配 PR head / 截图或 summary.json /
判定结论）；② 「未覆盖」与「没有 UI 可见面」的边界；③ PR Check 的 required job（Scan Guards）真的接上了这一步。
"""
from __future__ import annotations

import importlib.util
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "ui_acceptance_gate", ROOT / "scripts" / "ui_acceptance_gate.py"
)
assert SPEC and SPEC.loader
GATE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GATE)

HEAD = "abc1234" + "0" * 33
UI_FILE = "frontend/admin-web/src/components/settings/OptionCatalogPanel.tsx"
GOOD_BODY = f"""## UI 多模态验收

- 被测 SHA：{HEAD[:10]}
- 证据：out/ui-acceptance/summary.json（截图：out/ui-acceptance/page.png）
- 判定：卡片 / 表头 / 按钮形态与「加工项」页签一致
- 未覆盖项：无
"""


def test_non_ui_changes_skip():
    code, problems, _ = GATE.judge(
        ["docs/design/ui-button-standard.md", "frontend/admin-web/tests/unit/x.test.tsx"], "", HEAD
    )
    assert code == 0 and problems == []


def test_ui_change_without_evidence_is_red():
    code, problems, _ = GATE.judge([UI_FILE], "", HEAD)
    assert code == 1
    assert any("缺少「## UI 多模态验收」" in p for p in problems)


def test_ui_change_with_complete_evidence_is_green():
    code, problems, _ = GATE.judge([UI_FILE], GOOD_BODY, HEAD)
    assert code == 0 and problems == []


def test_stale_sha_is_red():
    body = GOOD_BODY.replace(HEAD[:10], "deadbee")
    code, problems, _ = GATE.judge([UI_FILE], body, HEAD)
    assert code == 1
    assert any("不是本次 PR head" in p for p in problems)


def test_missing_artifact_is_red():
    body = GOOD_BODY.replace("out/ui-acceptance/summary.json（截图：out/ui-acceptance/page.png）", "已看过")
    code, problems, _ = GATE.judge([UI_FILE], body, HEAD)
    assert code == 1
    assert any("截图 / summary.json" in p for p in problems)


def test_missing_verdict_is_red():
    body = GOOD_BODY.replace("- 判定：卡片 / 表头 / 按钮形态与「加工项」页签一致\n", "")
    code, problems, _ = GATE.judge([UI_FILE], body, HEAD)
    assert code == 1
    assert any("判定" in p for p in problems)


def test_not_covered_is_red():
    body = GOOD_BODY.replace(
        "- 判定：卡片 / 表头 / 按钮形态与「加工项」页签一致",
        "- 判定：未覆盖（本机没有本地栈）",
    )
    code, problems, _ = GATE.judge([UI_FILE], body, HEAD)
    assert code == 1
    assert any("未覆盖" in p for p in problems)

    body2 = GOOD_BODY.replace("- 未覆盖项：无", "- 未覆盖项：本机没有本地栈")
    code2, problems2, _ = GATE.judge([UI_FILE], body2, HEAD)
    assert code2 == 1
    assert any("未覆盖" in p for p in problems2)


def test_no_ui_declaration_exempts():
    code, problems, _ = GATE.judge([UI_FILE], "本次没有任何 UI 可见面", HEAD)
    assert code == 0 and problems == []


def test_workflow_wires_gate_on_body_edits():
    wf = (ROOT / ".github" / "workflows" / "ui-acceptance-gate.yml").read_text(encoding="utf-8")
    assert "name: UI 多模态验收证据" in wf, "workflow 里缺少 UI 多模态验收证据 job"
    assert "scripts/ui_acceptance_gate.py" in wf, "job 没有调用门禁脚本"
    assert "PR_BODY: ${{ github.event.pull_request.body }}" in wf, "没有把 PR body 传给门禁"
    assert "HEAD_SHA: ${{ github.event.pull_request.head.sha }}" in wf, "没有把 PR head sha 传给门禁"
    # 每个 PR 都上报（无 paths 过滤）＋ body 改完立刻重判（edited）
    for t in ("opened", "synchronize", "reopened", "edited"):
        assert t in wf, f"trigger types 缺 {t}"
    assert "paths:" not in wf, "不得加 paths 过滤（否则不碰页面的 PR 永远等不到这个 required 检查）"


def test_cli_exit_codes(tmp_path: Path):
    body_file = tmp_path / "body.md"
    body_file.write_text(GOOD_BODY, encoding="utf-8")
    script = ROOT / "scripts" / "ui_acceptance_gate.py"

    ok = subprocess.run(
        [sys.executable, str(script), "--files", UI_FILE, "--head", HEAD, "--body-file", str(body_file)],
        capture_output=True,
        text=True,
        cwd=ROOT,
    )
    assert ok.returncode == 0, ok.stderr

    red = subprocess.run(
        [sys.executable, str(script), "--files", UI_FILE, "--head", HEAD, "--body-file", str(tmp_path / "missing.md")],
        capture_output=True,
        text=True,
        cwd=ROOT,
    )
    assert red.returncode == 3, "取不到 body 文件 ⇒ 无法判定（3），不得当通过"

    empty = tmp_path / "empty.md"
    empty.write_text("", encoding="utf-8")
    red2 = subprocess.run(
        [sys.executable, str(script), "--files", UI_FILE, "--head", HEAD, "--body-file", str(empty)],
        capture_output=True,
        text=True,
        cwd=ROOT,
    )
    assert red2.returncode == 1, "缺证据 ⇒ 判红（1）"
