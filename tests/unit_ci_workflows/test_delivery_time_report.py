# case_ids: MC-012
# （沿用 tests/unit_ci_workflows/** 的既有惯例：CI / 流程结构类 L0 不变式统一挂 MC-012）
"""交付时延归因（`scripts/delivery_time_report.py`）的 L0 守卫 —— issue #9904。

## 为什么给一个「报告型脚本」写 L0 测试

用户 2026-12-15 下午问「DSH 交付特别慢，是 CI 慢还是其他原因」，而当时**没有任何一条命令**
能把「慢在哪一桶」一次量出来 —— 手工翻 12 个会话 + 逐个 `gh run view` 才得到归因。
这个脚本的失效形态与 `roundtrip_report.py` 同族，但**多两个更隐蔽的**：

1. **静默空转**：解析不出步 ⇒ 报告打印得像一份正常账单 ⇒ 读者读成「交付不慢」；
2. **CI 段假绿**：`gh` 不可用 / 读不到 run 时若返回 `0` 条 run ⇒ 报告写「0 次 CI」，
   而真相是**没读到**（`migao-acceptance` 的「空跑」形态）；
3. **把合计当墙钟**：六桶是**跨并行会话合计**，一旦被读成墙钟，所有结论都会错；
4. **偷偷变成门禁**：加一条阈值 `exit 1` ⇒ 没人敢跑它（§21 要的是「把分母摆到台面上」）。

故本文件锁六件事：

1. **分桶判据**：`sleep N` / 盯 CI / 本地命令三分法（`sleepy 5` 不算 `sleep`）；
2. **配对判据**：工具按 `callId` 配对（**不按出现顺序**）；
3. **窗口裁剪**：窗外记录不进桶；
4. **空档口径**：`span − 最长 job`（把「测试慢」与「排队没人跑」分开）；
5. **不可判定 ≠ 通过**：0 步 ⇒ `exit 3`；`gh` 不可用 ⇒ CI 段标不可判定且**不冒充 0 次**；
   `--ci required` 时 ⇒ `exit 3`；
6. **报告型语义**：指标再差也 `exit 0`；报告必须含**处置要求原文**与**「不是墙钟」口径**。

## 红证（每条都能指出反例输入）

| 用例 | 反例输入 / 反向改法 |
|---|---|
| `test_bash_classification_*` | 把 `sleepy 5` 也判成轮询（正则掉 `\b`）⇒ 必红 |
| `test_buckets_are_exact` | 任一桶算错 / 用「墙钟 − 工具」代替分桶 ⇒ 数值不等 ⇒ 必红 |
| `test_tool_pairs_by_call_id_not_order` | 改成按出现顺序 zip ⇒ 两个 bash 的桶互换 ⇒ 必红 |
| `test_window_clipping_drops_outside_events` | 不做窗口裁剪 ⇒ 窗外事件进桶 ⇒ 必红 |
| `test_queue_gap_is_span_minus_longest_job` | 用 span 当空档（不减最长 job）⇒ 必红 |
| `test_summarize_counts_cycles_and_conclusions` | 轮次统计不筛 `PR Check` / 不数 cancelled ⇒ 必红 |
| `test_zero_steps_is_undecidable_and_exits_3` | 0 步时返回 0 / 照打正常报告 ⇒ 必红 |
| `test_gh_unavailable_is_ci_undecidable_not_zero_runs` | `gh` 失败时当成「0 次 CI」⇒ 必红 |
| `test_ci_required_turns_ci_error_into_exit_3` | `--ci required` 仍 `exit 0` ⇒ 必红 |
| `test_bad_metrics_still_exit_0` | 加阈值 `exit 1` ⇒ 必红 |
| `test_report_contains_action_and_caveat` | 删掉「处置要求」或「不是墙钟」⇒ 必红 |

## 边界（照实登记）

- 本文件不测 `--deep` 的真实 `gh` 调用（会联网）：只测 `job_span_gap` / `summarize_runs` 这两个**纯函数**；
- 不测时区换算的「现在」：`--date/--since/--until` 全部显式传，避免依赖当天日期；
- zstd 读取路径复用 `roundtrip_report.py` 已验证过的实现（本单不重复测多帧解压）。
"""

from __future__ import annotations

import datetime as _dt
import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "delivery_time_report.py"


def _load_module():
    """按路径加载脚本模块（`scripts/` 不是包，不能 import）。"""
    spec = importlib.util.spec_from_file_location("delivery_time_report", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    sys.modules["delivery_time_report"] = module
    spec.loader.exec_module(module)
    return module


mod = _load_module()

# 窗口 = **最近一个完整的、同一天的过去小时**（`--date` + `HH:MM` 不支持跨日）。
# ⚠️ 不能写死「今天 12:00 → 13:00」：CI 跑在 UTC，而脚本的 mtime 预筛只收「窗口之后还写过」的会话
# ⇒ 在 UTC 的上午跑「12:00–13:00」这类**未来窗口**时，刚写出的夹具 mtime < lo 会被跳过 = 0 步 = exit 3
# （实测 CI：3 条测试红，本地 CST 绿 —— 同一份代码两种结果）。
# 🔴 2026-12-16 修（PR #9950 实测）：原实现用「现在 − 3 小时」，在 UTC 00:00–03:00 会跨到**前一天**，
# 而 `--until` 仍是同一天的时刻 ⇒ 脚本 `window()` 判 `until < since` ⇒ exit 2（6 条测试红）。
# 现在显式取「最近一个完整小时」；00:xx 时退到**前一天的 23:00–23:59**（仍是完整窗口、不跨日）。
def _window_base(now: _dt.datetime) -> _dt.datetime:
    """返回一个**完整且不跨日**的过去小时起点。"""
    hour = now.replace(minute=0, second=0, microsecond=0)
    base = hour - _dt.timedelta(hours=1)
    if base.date() != now.date():
        base = (now - _dt.timedelta(days=1)).replace(hour=23, minute=0, second=0, microsecond=0)
    return base


BASE = _window_base(_dt.datetime.now())
LO_MS = int(BASE.timestamp() * 1000)
HI_MS = LO_MS + 60 * 60 * 1000
_UNTIL_TIME = (BASE + _dt.timedelta(minutes=59)).strftime("%H:%M")


def _ms(seconds: float) -> int:
    return LO_MS + int(seconds * 1000)


def _event(kind: str, seconds: float, **data) -> dict:
    return {"type": kind, "time": _ms(seconds), "data": data}


def _call(seconds: float, call_id: str, name: str, **extra) -> dict:
    payload = {"callId": call_id, "name": name}
    payload.update(extra)
    return _event("tool/call", seconds, **payload)


def _result(seconds: float, call_id: str) -> dict:
    return _event("tool/result", seconds, message={"source": {"callId": call_id}})


def _bash_arg(command: str) -> dict:
    return {"arguments": json.dumps({"command": command})}


def _events(items: list[dict]) -> list[tuple[int, str, dict]]:
    return [(item["time"], item["type"], item["data"]) for item in items]


def _write_session(tmp_path: Path, items: list[dict], name: str = "session.v4.jsonl") -> Path:
    target = tmp_path / name
    target.write_text("\n".join(json.dumps(item) for item in items) + "\n", encoding="utf-8")
    return target


def _invoke(tmp_path: Path, *extra: str) -> tuple[int, str]:
    """跑 `main()`，返回 `(exit_code, stdout)`；窗口固定，会话目录指向 `tmp_path`。"""
    import contextlib
    import io

    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = mod.main(
            [
                "--date",
                BASE.date().isoformat(),
                "--since",
                BASE.strftime("%H:%M"),
                "--until",
                _UNTIL_TIME,
                "--sessions",
                str(tmp_path),
                *extra,
            ]
        )
    return code, out.getvalue()


# ── 1. 三分法（`sleep N` / 盯 CI / 本地）──────────────────────────────────
def test_window_base_is_a_complete_same_day_hour_even_around_midnight():
    """窗口必须**完整且同一天**（脚本的 `--date` + `HH:MM` 不支持跨日）。"""
    for hh, mm in ((0, 10), (0, 59), (1, 0), (12, 30), (23, 59)):
        now = _dt.datetime(2026, 12, 16, hh, mm)
        base = _window_base(now)
        assert base < now, f"{now:%H:%M} 的窗口起点必须已经过去"
        assert base.date() == (base + _dt.timedelta(minutes=59)).date(), (
            f"{now:%H:%M} 的窗口跨日了（脚本会 exit 2）"
        )


def test_bash_classification_sleep_is_poll_and_sleepy_is_local():
    assert mod.classify_bash("sleep 540; curl -sS https://api.example.com/health") == "sleep_poll"
    assert mod.classify_bash("sleepy 5") == "local"  # 反例：卖萌不是轮询
    assert mod.classify_bash("xsleep 5") == "local"


def test_bash_classification_ci_watch_forms():
    assert mod.classify_bash("./scripts/wait-checks.sh 9904") == "ci_watch"
    assert mod.classify_bash("gh run watch 494 --exit-status") == "ci_watch"
    assert mod.classify_bash("gh run list --limit 20") == "ci_watch"
    assert mod.classify_bash("gh pr checks 9904") == "ci_watch"
    assert mod.classify_bash("gh api repos/o/r/actions/runs?per_page=5") == "ci_watch"
    assert mod.classify_bash("cd backend/admin-api && ./mvnw -q test") == "local"


# ── 2. 六桶精确值 ────────────────────────────────────────────────────────
def test_buckets_are_exact():
    """手算期望：model 6s；sleep 540s；ci_watch 30s；local 100s；wait_bgjob 60s；human 120s。"""
    items = [
        _event("step/start", 0, turn=1, step=1),
        _event("assistant/message", 6, turn=1, step=1),
        _call(10, "s1", "bash", **_bash_arg("sleep 540")),
        _result(550, "s1"),
        _call(560, "w1", "bash", **_bash_arg("./scripts/wait-checks.sh 1")),
        _result(590, "w1"),
        _call(600, "b1", "bash", **_bash_arg("pytest -q tests/unit_ci_workflows")),
        _result(700, "b1"),
        _call(710, "j1", "job_output"),
        _result(770, "j1"),
        _event("turn/end", 780, turn=1),
        _event("turn/start", 900, turn=2),
    ]
    got = mod.attribute(_events(items), LO_MS, HI_MS)
    assert got["steps"] == 1
    assert got["buckets"]["model"] == 6.0
    assert got["buckets"]["sleep_poll"] == 540.0
    assert got["buckets"]["ci_watch"] == 30.0
    assert got["buckets"]["local"] == 100.0
    assert got["buckets"]["wait_bgjob"] == 60.0
    assert got["buckets"]["human"] == 120.0


# ── 3. 配对按 callId，不按出现顺序 ───────────────────────────────────────
def test_tool_pairs_by_call_id_not_order():
    """c2 的结果先回来：若按顺序 zip，sleep 与 local 的桶会互换 ⇒ 必红。"""
    items = [
        _event("step/start", 0, turn=1, step=1),
        _event("assistant/message", 1, turn=1, step=1),
        _call(10, "c1", "bash", **_bash_arg("pytest -q")),  # 100s
        _call(20, "c2", "bash", **_bash_arg("sleep 60")),  # 60s
        _result(80, "c2"),
        _result(110, "c1"),
    ]
    got = mod.attribute(_events(items), LO_MS, HI_MS)
    assert got["buckets"]["sleep_poll"] == 60.0
    assert got["buckets"]["local"] == 100.0


# ── 4. 窗口裁剪 ──────────────────────────────────────────────────────────
def test_window_clipping_drops_outside_events():
    outside_before = _ms(-600)  # 11:50
    outside_after = _ms(4000)  # 13:06
    items = [
        {"type": "tool/call", "time": outside_before, "data": {"callId": "x", "name": "bash",
                                                               **_bash_arg("sleep 900")}},
        {"type": "tool/result", "time": outside_before + 1000, "data": {"message": {"source": {"callId": "x"}}}},
        _event("step/start", 0, turn=1, step=1),
        _event("assistant/message", 2, turn=1, step=1),
        {"type": "tool/call", "time": outside_after, "data": {"callId": "y", "name": "bash",
                                                              **_bash_arg("sleep 900")}},
        {"type": "tool/result", "time": outside_after + 1000,
         "data": {"message": {"source": {"callId": "y"}}}},
    ]
    got = mod.attribute(_events(items), LO_MS, HI_MS)
    assert got["buckets"]["sleep_poll"] == 0.0  # 窗外的那两次都不进桶
    assert got["buckets"]["model"] == 2.0


# ── 5. 空档口径：span − 最长 job ─────────────────────────────────────────
def _job(start: str, end: str) -> dict:
    return {"started_at": start, "completed_at": end}


def test_queue_gap_is_span_minus_longest_job():
    """A 10:00–10:08（8m）、C 10:18–10:26 ⇒ span 26m，空档 = 26 − 8 = 18m（不是 8m）。"""
    jobs = [
        _job("2026-12-15T02:00:00Z", "2026-12-15T02:08:00Z"),
        _job("2026-12-15T02:18:00Z", "2026-12-15T02:26:00Z"),
    ]
    assert mod.job_span_gap(jobs) == 18.0
    assert mod.job_span_gap([]) is None  # 无读数 ⇒ None（不可判定），不是 0


# ── 6. run 级汇总 ────────────────────────────────────────────────────────
def test_summarize_counts_cycles_and_conclusions():
    def run(run_id, name, branch, conclusion, created_min):
        created = BASE + _dt.timedelta(minutes=created_min)
        return {
            "id": run_id,
            "name": name,
            "branch": branch,
            "created": created,
            "updated": created + _dt.timedelta(minutes=8),
            "wall_min": 8.0,
            "conclusion": conclusion,
        }

    runs = [
        run(1, "PR Check", "feat/a", "success", 0),
        run(2, "PR Check", "feat/a", "cancelled", 2),
        run(3, "PR Check", "feat/b", "failure", 4),
        run(4, "Auto Merge", "feat/a", "success", 5),
    ]
    got = mod.summarize_runs(runs)
    assert got["n"] == 4
    assert got["conclusion"] == {"success": 2, "cancelled": 1, "failure": 1}
    assert got["by_name"] == {"PR Check": 3, "Auto Merge": 1}  # 辅助腿不混进 PR Check 的读数
    assert got["cycles"] == {"feat/a": 2, "feat/b": 1}  # 只数 PR Check
    assert got["concurrency"][1] == 4  # 四个 run 都在 ±10 min 内（含自己）
    assert mod._median([8.0, 10.0]) == 9.0


# ── 7. 不可判定 ≠ 通过 ──────────────────────────────────────────────────
def test_zero_steps_is_undecidable_and_exits_3(tmp_path):
    _write_session(tmp_path, [_call(10, "c1", "bash", **_bash_arg("pytest -q"))])
    code, out = _invoke(tmp_path, "--no-ci")
    assert code == mod.EXIT_UNDECIDABLE
    assert "不可判定" in out


def test_empty_sessions_dir_is_undecidable_and_exits_3(tmp_path):
    code, _ = _invoke(tmp_path, "--no-ci")
    assert code == mod.EXIT_UNDECIDABLE


def test_gh_unavailable_is_ci_undecidable_not_zero_runs(tmp_path):
    items = [
        _event("step/start", 0, turn=1, step=1),
        _event("assistant/message", 3, turn=1, step=1),
    ]
    _write_session(tmp_path, items)
    code, out = _invoke(tmp_path, "--repo", "acme/app", "--gh", "/nonexistent/gh")
    assert code == mod.EXIT_OK  # 会话侧可判 ⇒ 报告型仍 exit 0
    assert "不可判定" in out
    assert "run 数 0" not in out  # 🔴 读不到 ≠ 0 次


def test_ci_required_turns_ci_error_into_exit_3(tmp_path):
    items = [
        _event("step/start", 0, turn=1, step=1),
        _event("assistant/message", 3, turn=1, step=1),
    ]
    _write_session(tmp_path, items)
    code, _ = _invoke(tmp_path, "--repo", "acme/app", "--gh", "/nonexistent/gh", "--ci", "required")
    assert code == mod.EXIT_UNDECIDABLE


# ── 8. 报告型语义 ────────────────────────────────────────────────────────
def test_bad_metrics_still_exit_0(tmp_path):
    """六桶全落在 local（最「难看」的形态）⇒ 仍 exit 0：本脚本不建阈值、不当门禁。"""
    items = [
        _event("step/start", 0, turn=1, step=1),
        _event("assistant/message", 1, turn=1, step=1),
        _call(10, "c1", "bash", **_bash_arg("./verify-all.sh gate")),
        _result(610, "c1"),
    ]
    _write_session(tmp_path, items)
    code, out = _invoke(tmp_path, "--no-ci")
    assert code == mod.EXIT_OK
    assert "主因" in out


def test_report_contains_action_and_caveat(tmp_path):
    items = [
        _event("step/start", 0, turn=1, step=1),
        _event("assistant/message", 1, turn=1, step=1),
        _call(10, "w1", "bash", **_bash_arg("./scripts/wait-checks.sh 1")),
        _result(70, "w1"),
    ]
    _write_session(tmp_path, items)
    code, out = _invoke(tmp_path, "--no-ci")
    assert code == mod.EXIT_OK
    assert mod.REQUIRED_ACTION in out  # 原文逐字出现（删掉即退化成统计表）
    assert "不是墙钟" in out  # 口径告示（防「跨会话合计」被当绝对量）
    assert "一次推送" in out  # §21.1 的核心纪律在处置要求里


# ── 9. CI 读数（gh 替身）：分页 --slurp 两页都要吃进去，不能只看第一页 ──────────
def test_load_runs_flattens_paginated_pages(tmp_path):
    """单页上限 100 ⇒ 必须用 `--paginate --slurp`；只读第一页会**静默少算** run 数。"""
    fake = tmp_path / "gh"
    fake.write_text(
        "#!/bin/sh\n"
        "cat <<'JSON'\n"
        '[{"workflow_runs":[{"id":1,"name":"PR Check","head_branch":"feat/a",'
        '"created_at":"2026-12-15T04:00:00Z","updated_at":"2026-12-15T04:10:00Z","conclusion":"success"}]},'
        '{"workflow_runs":[{"id":2,"name":"PR Check","head_branch":"feat/b",'
        '"created_at":"2026-12-15T04:20:00Z","updated_at":"2026-12-15T04:35:00Z","conclusion":"failure"}]}]\n'
        "JSON\n",
        encoding="utf-8",
    )
    fake.chmod(0o755)
    lo = _dt.datetime(2026, 12, 15, 3, 0, tzinfo=_dt.timezone.utc)
    runs, err, fetched = mod.load_runs("acme/app", lo, lo + _dt.timedelta(hours=2), str(fake))
    # 不写 `assert err is None`（Growth Gate 判「弱断言」）：err 一旦有值，下面两条**强断言**必红
    assert fetched == 2  # 两页都要算进「拉到多少条」（分页上限判据）
    assert [r["id"] for r in runs] == [1, 2]
    assert [round(r["wall_min"], 1) for r in runs] == [10.0, 15.0]
    assert [r["conclusion"] for r in runs] == ["success", "failure"]
