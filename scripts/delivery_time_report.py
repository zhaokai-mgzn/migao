#!/usr/bin/env python3
"""delivery_time_report — 交付时延归因：慢在「等 CI / 本地重活 / 模型往返 / 人不在」哪一桶。

## 为什么需要它（issue #9904）

用户 2026-12-15 下午问「DSH 交付特别慢，是 CI 慢还是其他原因」。同一时间窗（12:00–17:00）扫 **12 个并行会话**
+ 当天 **19 次** `PR Check`，读数（复算命令 = 本脚本 + `gh run list`）：

| 去向 | 合计（跨会话） | 判读 |
|---|---|---|
| 阻塞等后台 job（`job_output`，几乎全是盯 CI） | ~264 min | 主因 |
| `sleep N` 轮询（76 次） | ~166 min | 纯空等，可归零 |
| 本地命令（测试/构建/grep） | ~114 min | 正常 |
| 模型生成（1830 步 × 中位 6 s） | ~188 min | **不是瓶颈** |

⇒ 「下午交付慢」的归因是**等 CI**（重复推送 + 并发挤爆），不是模型、也不是本机重活锁。
但当时**没有任何一条命令**能把这件事一次量出来 —— 全靠手工翻会话日志 + 逐个 `gh run view`。
本脚本就是那台机器：**零 LLM、只读、秒级**，把「慢在哪」变成**一段可引用的读数**。

## 它**不**做什么（诚实登记，防被读成门禁）

- **不阻塞**：指标再差也 `exit 0` —— 报告型（同 `roundtrip_report.py` 的定位）；
- **不判**「这次交付是否合格」：时延**因任务而异**，本脚本只给**分桶计数**，不设阈值、不建基线；
- **不改任何门禁的通过条件**、不新增 required check。

## 口径（引用数值必须连口径一起给）

- 会话侧六桶，按 DSH 会话记录的**类型**切（全部按**记录时间**裁到时间窗；跨窗口的配对不切分）：
  · `model` = `assistant/message` − `step/start`（同一 `turn`+`step` 配对）；0 ≤ Δ < 3600s
  · `wait_bgjob` = `tool/result` − `tool/call`，且工具名 = `job_output`（**阻塞等后台 job**，含等 CI）
  · `sleep_poll` = `bash` 且 command 匹配 `\\bsleep\\s+\\d+`（**纯空等**，§21 P7 的反模式）
  · `ci_watch` = `bash` 且 command 匹配 `wait-checks` / `gh run watch|list|view` / `gh pr checks` / `gh api …/runs`
  · `local` = 其余前台工具执行（本地测试 / 构建 / grep）
  · `human` = `turn/end` → 下一个 `turn/start`（**人不在这台机器前**）
- **会话是并行的** ⇒ 六桶是**跨会话合计**，**不是墙钟**（12 个会话同时在跑）；只有 CI 侧的
  run 数 / 每分支轮次 / 空档是可直接引用的绝对量。
- CI 侧「空档」= `max(completed) − min(started) − 最长单个 job`（`--deep` 时逐 run 现取 jobs）——
  它把「测试慢」与「排在队里没人跑」分开：**空档大 = 并发容量**，**最长 job 大 = 真慢**。

## 判据（不可判定 ≠ 通过）

- 解析不出任何**步**（会话日志格式漂移 / 目录空）⇒ 打印「不可判定」并 `exit 3`；
  ⚠️ 窗口选在**未来**也会 0 步：会话是用 `mtime >= since` 预筛的（不预筛要解压历史上千份日志）⇒ 先别拿未来窗口判断「没数据」；
- `gh` 不可用 / 读不到 run ⇒ **CI 段**标「不可判定」并保持 `exit 0`（会话侧仍可判）；
  显式 `--ci required` 时改成 `exit 3`（**绝不把读不到写成 0**）；
- 坏行 / 未配对的 `tool/call` **计数上报**，不静默丢弃；
- 用法错误 ⇒ `exit 2`。

## 用法

    python3 scripts/delivery_time_report.py                       # 今天 00:00 → 现在
    python3 scripts/delivery_time_report.py --since 12:00 --until 17:00
    python3 scripts/delivery_time_report.py --date 2026-12-15 --since 12:00
    python3 scripts/delivery_time_report.py --deep --no-ci        # 只看会话侧；--deep 逐 run 取 jobs（慢）
    python3 scripts/delivery_time_report.py --json                # 机读形态
"""

from __future__ import annotations

import argparse
import collections
import datetime as _dt
import json
import os
import re
import subprocess
import sys
from pathlib import Path

#: zstd 帧魔数 —— 用它判「要不要解压」，而不是看扩展名（`.jsonl` 也可能是压缩的）。
ZSTD_MAGIC = b"\x28\xb5\x2f\xfd"

#: 「等待型调用」判据（§21 P7）：bash 里出现 `sleep <数字>` ⇒ 纯空等。
#: 只匹配**独立词** `sleep`（`sleepy 5` / `xsleep 5` 不算）。
BASH_SLEEP_RE = re.compile(r"\bsleep\s+\d+")

#: 盯 CI 的 bash 形态（`wait-checks.sh` 是推荐入口；`gh … runs` 是手工形态）。
CI_WATCH_RE = re.compile(r"wait-checks|gh\s+run\s+(?:watch|list|view)|gh\s+pr\s+checks|gh\s+api\b.*?/runs")

#: 六桶（顺序即报告顺序）。**不设阈值** —— 报告型，指标再差也 `exit 0`。
BUCKETS = ("model", "wait_bgjob", "sleep_poll", "ci_watch", "local", "human")
BUCKET_LABEL = {
    "model": "模型生成（步 × 步延迟）",
    "wait_bgjob": "阻塞等后台 job（job_output）",
    "sleep_poll": "sleep N 轮询（纯空等，§21 P7 反模式）",
    "ci_watch": "盯 CI 的命令（wait-checks / gh run…）",
    "local": "本地命令（测试/构建/grep）",
    "human": "人不在（turn 之间）",
}

EXIT_OK = 0
EXIT_USAGE = 2
EXIT_UNDECIDABLE = 3

#: 处置要求原文 —— 报告里必须原样出现（否则会被读成「仅供参考的统计」，同 `roundtrip_report.py`）。
REQUIRED_ACTION = (
    "命中「等 CI 占主导」（wait_bgjob + sleep_poll + ci_watch > 任一其它桶）⇒ 按 `migao-dev-flow` §21.1 处置："
    "① **一条分支一次推送**（攒批；禁「改一点推一次」—— 每推一轮 CI = 21 个 job；实测 12:00–17:00 有 60 轮 PR Check，其中 29 轮被下一次 push 取消 ≈ 一半）；"
    "② 等 CI 只用 `./scripts/wait-checks.sh <PR>` 或后台 job，**禁** `sleep N` 轮询；"
    "③ **并发推送 ≤3 且错开**（CI 并发容量是共享资源：实测 60–90 条在飞时单轮空档 9–12 min，安静时 0.3 min）。"
    "命中「sleep_poll > 0」⇒ 纯空等，直接删（判据 = 本报告该行）。"
    "命中「local 占主导」⇒ 本机在重复跑全量：包内只跑定点判据、批次只跑一次 `./scripts/batch-gate.sh`（§1）。"
    "命中「model 占主导」⇒ 往返预算 P1~P4（§21），分母用 `./scripts/roundtrip_report.py`。"
)

#: 口径告示 —— 与报告同生，防止「跨会话合计」被当成墙钟。
CAVEAT = (
    "口径：会话侧六桶是**跨并行会话合计**（多个会话同时在跑），**不是墙钟**；"
    "只有 CI 侧的 run 数 / 每分支轮次 / 空档（span − 最长 job）是可直接引用的绝对量。"
)


# ── 会话日志（只读）────────────────────────────────────────────────────
def read_session_text(path: Path) -> tuple[str | None, str | None]:
    """读会话文本；返回 `(text, 失败原因)`。zstd 帧按魔数识别，先试模块再退 CLI。"""
    try:
        raw = path.read_bytes()
    except OSError as exc:
        return None, f"读不到文件：{exc}"
    if not raw.startswith(ZSTD_MAGIC):
        return raw.decode("utf-8", errors="replace"), None
    try:  # 优先纯 python；本机可能未装 zstandard，故必须保留 CLI 退路。
        import io

        import zstandard  # type: ignore

        # ⚠️ 必须用 stream_reader：DSH 的会话日志是**逐条追加**的 zstd **多帧**文件，
        # `decompress()` 只解第一帧 ⇒ 读数恒为 0（与 roundtrip_report.py 同坑，issue #4428）。
        with zstandard.ZstdDecompressor().stream_reader(io.BytesIO(raw)) as reader:
            text = reader.read().decode("utf-8", errors="replace")
        if not text.strip():
            return None, f"解压得到空内容（zstd 帧损坏或截断？原始 {len(raw)} 字节）"
        return text, None
    except ImportError:
        pass
    except Exception as exc:  # 解压失败也要有原因，不能静默
        return None, f"zstandard 解压失败：{exc}"
    try:
        proc = subprocess.run(["zstd", "-dc", str(path)], capture_output=True)
    except FileNotFoundError:
        return None, "既无 `zstandard` 模块也无 `zstd` CLI —— 无法解压（装其一，或喂未压缩的 .jsonl）"
    if proc.returncode != 0:
        return None, f"`zstd -dc` 退出 {proc.returncode}：{proc.stderr.decode('utf-8', 'replace').strip()}"
    return proc.stdout.decode("utf-8", errors="replace"), None


def iter_events(text: str) -> tuple[list[tuple[int, str, dict]], int]:
    """折成 `[(time_ms, type, data)]`；返回 `(events, 坏行数)`。"""
    out: list[tuple[int, str, dict]] = []
    bad = 0
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            rec = json.loads(line)
        except json.JSONDecodeError:
            bad += 1
            continue
        if not isinstance(rec, dict):
            bad += 1
            continue
        ts = rec.get("time")
        if isinstance(ts, int):
            out.append((ts, str(rec.get("type") or ""), rec.get("data") or {}))
    return out, bad


def classify_bash(command: str) -> str:
    """判据（唯一实现，测试直接打这里）：`sleep N` → sleep_poll；盯 CI → ci_watch；其余 → local。"""
    if BASH_SLEEP_RE.search(command or ""):
        return "sleep_poll"
    if CI_WATCH_RE.search(command or ""):
        return "ci_watch"
    return "local"


def attribute(events: list[tuple[int, str, dict]], lo_ms: int, hi_ms: int) -> dict:
    """把窗口内的事件折成六桶（秒）+ 步数 + 后台 job 段。坏的/未配对的**计数**上报。"""
    buckets: dict[str, float] = {name: 0.0 for name in BUCKETS}
    step_starts: dict[tuple, int] = {}
    calls: dict[str, tuple[int, str, str]] = {}
    job_open: dict[str, tuple[int, str]] = {}
    jobs: list[tuple[int, int | None, str]] = []
    last_turn_end: int | None = None
    steps = 0
    unpaired = 0

    for ts, kind, data in events:
        if not (lo_ms <= ts <= hi_ms):
            continue
        if kind == "step/start":
            step_starts[(data.get("turn"), data.get("step"))] = ts
        elif kind == "assistant/message":
            key = (data.get("turn"), data.get("step"))
            started = step_starts.pop(key, None)
            if started is not None:
                delta = (ts - started) / 1000.0
                if 0 <= delta < 3600:  # 中断/恢复的跨轮配对不算模型时间
                    buckets["model"] += delta
                    steps += 1
        elif kind == "tool/call":
            cid = data.get("callId")
            if isinstance(cid, str):
                name = str(data.get("name") or "?")
                command = ""
                if name == "bash":
                    try:
                        command = str(json.loads(data.get("arguments") or "{}").get("command") or "")
                    except (json.JSONDecodeError, TypeError, AttributeError):
                        command = ""
                calls[cid] = (ts, name, command)
        elif kind == "tool/result":
            src = (data.get("message") or {}).get("source") or {}
            cid = src.get("callId")
            if isinstance(cid, str) and cid in calls:
                started, name, command = calls.pop(cid)
                delta = (ts - started) / 1000.0
                if delta < 0:
                    continue
                if name == "job_output":
                    buckets["wait_bgjob"] += delta
                elif name == "bash":
                    buckets[classify_bash(command)] += delta
                else:
                    buckets["local"] += delta
        elif kind == "turn/end":
            last_turn_end = ts
        elif kind == "turn/start":
            if last_turn_end is not None and ts >= last_turn_end:
                buckets["human"] += (ts - last_turn_end) / 1000.0
            last_turn_end = None
        elif kind == "job/registered":
            jid = data.get("jobId")
            started = data.get("startedAt")
            if isinstance(jid, str) and isinstance(started, int):
                job_open[jid] = (started, str(data.get("label") or ""))
        elif kind == "job/settled":
            jid = data.get("jobId")
            finished = data.get("finishedAt")
            if isinstance(jid, str) and jid in job_open and isinstance(finished, int):
                started, label = job_open.pop(jid)
                jobs.append((started, finished, label))

    unpaired = len(calls) + len(job_open)
    for jid, (started, label) in job_open.items():  # 仍在跑：截止到窗口末端
        jobs.append((started, None, label))
    return {"buckets": buckets, "steps": steps, "unpaired": unpaired, "jobs": jobs}


def jobs_minutes(jobs, lo_ms: int, hi_ms: int, top: int = 5) -> list[tuple[float, int, str]]:
    """后台 job 段（与窗口求交后合并）—— 只用于「谁在占后台」排序，不是墙钟。"""
    spans = []
    for started, finished, label in jobs:
        end = finished if finished is not None else hi_ms
        lo, hi = max(started, lo_ms), min(end, hi_ms)
        if hi > lo:
            spans.append((lo, hi, label))
    spans.sort()
    merged: list[list] = []
    for lo, hi, label in spans:
        if merged and lo <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], hi)
            merged[-1][2].append(label)
        else:
            merged.append([lo, hi, [label]])
    out = []
    for lo, hi, labels in merged:
        counter = collections.Counter(labels)
        label = max(counter, key=counter.get)
        out.append(((hi - lo) / 1000.0 / 60.0, len(labels), label[:70]))
    out.sort(key=lambda r: -r[0])
    return out[:top]


# ── CI 侧（gh，可注入替身）──────────────────────────────────────────────
def _gh_json(args: list[str], gh_bin: str) -> tuple[object | None, str | None]:
    try:
        proc = subprocess.run([gh_bin, *args], capture_output=True, text=True)
    except FileNotFoundError:
        return None, f"找不到 `{gh_bin}`（CI 段不可判定）"
    if proc.returncode != 0:
        return None, f"`{gh_bin} {' '.join(args)}` 退出 {proc.returncode}：{(proc.stderr or '').strip()[:200]}"
    try:
        return json.loads(proc.stdout), None
    except json.JSONDecodeError as exc:
        return None, f"`{gh_bin}` 输出不是 JSON：{exc}"


def _parse_utc(text: str) -> _dt.datetime | None:
    try:
        return _dt.datetime.fromisoformat(str(text).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None


def load_runs(
    repo: str, lo: _dt.datetime, hi: _dt.datetime, gh_bin: str
) -> tuple[list[dict], str | None, int]:
    """一次 API 取窗口内的 workflow run（run 级；`--deep` 才逐 run 取 jobs）。"""
    stamp = lambda d: d.astimezone(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    # ⚠️ `created` 只支持单边 + 比较符（`>=2026-12-15T04:00:00Z`）；写 `a..b` 会被**静默忽略** ⇒
    #    拉回全量（实测撞到 1000 条分页上限）⇒ 服务端 `>=lo`，客户端再裁 `<=hi`。
    path = f"repos/{repo}/actions/runs?per_page=100&created=>={stamp(lo)}"
    data, err = _gh_json(["api", "--paginate", "--slurp", path], gh_bin)
    if err:
        return [], err, 0
    pages = data if isinstance(data, list) else [data]
    runs = []
    fetched = 0
    for page in pages:
        if isinstance(page, dict) and isinstance(page.get("workflow_runs"), list):
            fetched += len(page["workflow_runs"])
            runs.extend(page["workflow_runs"])
    if not runs and not any(isinstance(p, dict) and "workflow_runs" in p for p in pages):
        return [], "`gh api … /actions/runs` 返回里没有 `workflow_runs`", 0
    out = []
    for item in runs:
        created = _parse_utc(item.get("created_at") or "")
        updated = _parse_utc(item.get("updated_at") or "")
        if created is None or updated is None:
            continue
        if not (lo <= created <= hi):  # 客户端裁剪：`created` 参数只有单边
            continue
        out.append(
            {
                "id": item.get("id"),
                "name": str(item.get("name") or "?"),
                "branch": str(item.get("head_branch") or "?"),
                "created": created,
                "updated": updated,
                "wall_min": (updated - created).total_seconds() / 60.0,
                "conclusion": str(item.get("conclusion") or item.get("status") or "?"),
            }
        )
    out.sort(key=lambda r: r["created"])
    return out, None, fetched


def load_jobs(repo: str, run_id, gh_bin: str) -> list[dict]:
    data, err = _gh_json(["api", f"repos/{repo}/actions/runs/{run_id}/jobs?per_page=100"], gh_bin)
    if err or not isinstance(data, dict):
        return []
    return [j for j in (data.get("jobs") or []) if isinstance(j, dict)]


def job_span_gap(jobs: list[dict]) -> float | None:
    """空档 = (max(completed) − min(started)) − 最长单个 job（分钟）；无读数 ⇒ None。"""
    spans = []
    for job in jobs:
        started = _parse_utc(job.get("started_at") or "")
        completed = _parse_utc(job.get("completed_at") or "")
        if started is None or completed is None:
            continue
        spans.append((started, completed))
    if not spans:
        return None
    first = min(s for s, _ in spans)
    last = max(c for _, c in spans)
    longest = max((c - s).total_seconds() for s, c in spans) / 60.0
    return max(0.0, (last - first).total_seconds() / 60.0 - longest)


#: 关注的那条 required 门禁 —— 别的 run 大多是 0.1 分钟的辅助腿（Auto Merge / Flaky Triage …），
#: 混在一起算「每轮墙钟中位 0.5 min」会把「PR Check 需要 9 分钟」这件事冲掉。
FOCUS_WORKFLOW = "PR Check"


def summarize_runs(runs: list[dict], gaps: dict[int, float] | None = None) -> dict:
    """run 级汇总（纯函数，测试直接打）：按 workflow 分组 + 聚焦 PR Check 的轮次/墙钟/空档。"""
    gaps = gaps or {}
    cycles = collections.Counter(r["branch"] for r in runs if r["name"] == FOCUS_WORKFLOW)
    focus = [r for r in runs if r["name"] == FOCUS_WORKFLOW]
    concurrency = {
        r["id"]: sum(1 for other in runs if abs((other["created"] - r["created"]).total_seconds()) <= 600)
        for r in runs
    }
    return {
        "n": len(runs),
        "by_name": collections.Counter(r["name"] for r in runs),
        "conclusion": collections.Counter(r["conclusion"] for r in runs),
        "focus": {
            "n": len(focus),
            "walls": [r["wall_min"] for r in focus],
            "conclusion": collections.Counter(r["conclusion"] for r in focus),
        },
        "cycles": cycles,
        "walls": [r["wall_min"] for r in focus],
        "concurrency": concurrency,
        "gaps": gaps,
    }


def _median(values: list[float]) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    mid = len(ordered) // 2
    return ordered[mid] if len(ordered) % 2 else (ordered[mid - 1] + ordered[mid]) / 2.0


# ── 报告 ───────────────────────────────────────────────────────────────
def _fmt(minutes: float | None) -> str:
    return "  不可判定" if minutes is None else f"{minutes:8.1f} min"


def verdict_lines(buckets: dict[str, float]) -> list[str]:
    """判读：谁占的份额最大 + CI 侧三项合并（纯函数，测试可打）。入参是**秒**，输出按分钟写。"""
    ci_like = (buckets["wait_bgjob"] + buckets["sleep_poll"] + buckets["ci_watch"]) / 60.0
    others = {
        name: buckets[name] / 60.0 for name in BUCKETS if name not in ("wait_bgjob", "sleep_poll", "ci_watch")
    }
    total = sum(others.values()) + ci_like
    lines = []
    if total <= 0:
        lines.append("  ⚠️ 窗口内没有任何可归因的时长（六桶全 0）—— 目标时间窗选错？")
        return lines
    top = max(others, key=others.get) if others else "local"
    if ci_like > others.get(top, 0):
        lines.append(f"  主因：**等 CI**（{(ci_like / total) * 100:.0f}% of 会话侧合计）；最大单项 = {top}（{others.get(top, 0):.1f} min）")
    else:
        lines.append(f"  主因：**{top}**（{(others[top] / total) * 100:.0f}% of 会话侧合计）；等 CI 合计 {ci_like:.1f} min")
    if buckets["sleep_poll"] > 0:
        lines.append(f"  ⚠️ `sleep N` 轮询仍有 {buckets['sleep_poll'] / 60.0:.1f} min —— 纯空等，§21 P7 明确禁止（每次都是一轮往返）")
    if others.get("human", 0.0) > sum(v for k, v in others.items() if k != "human"):
        lines.append("  ℹ️ 「人不在」占主导 ⇒ 这次慢与 DSH / CI 无关（是会话之间的等待）")
    return lines


def render(report: dict) -> str:
    win_lo, win_hi = report["window"]
    buckets = report["buckets"]
    out = []
    out.append("=" * 78)
    out.append("交付时延归因（delivery_time_report）—— 慢在「等 CI / 本地重活 / 模型往返 / 人不在」哪一桶")
    out.append("=" * 78)
    out.append(f"时间窗：{win_lo:%Y-%m-%d %H:%M} → {win_hi:%H:%M}（本机时区 {win_lo.astimezone().tzname()}）")
    out.append(f"会话：{report['sessions']} 个 / {report['steps']} 步；坏行 {report['malformed']} 行；未配对调用 {report['unpaired']} 个")
    if report.get("sources"):
        top = "、".join(f"{name}×{count}" for name, count in report["sources"])
        out.append(f"来源（按目录）：{top}")
    out.append("")
    out.append("── 会话侧（**跨并行会话合计，不是墙钟**）" + "─" * 30)
    total = sum(buckets.values())
    for name in BUCKETS:
        value = buckets[name]
        share = (value / total * 100) if total else 0.0
        out.append(f"  {name:11s} {value / 60.0:8.1f} min  {share:5.1f}%  {BUCKET_LABEL[name]}")
    out.append("")
    if report.get("job_rows"):
        out.append("── 后台 job（与窗口求交，按占用时长排序；谁在占后台）" + "─" * 18)
        for minutes, count, label in report["job_rows"]:
            out.append(f"  {minutes:8.1f} min  段数={count:4d}  {label}")
        out.append("")
    out.append("── CI 侧（**可直接引用的绝对量**）" + "─" * 34)
    if report.get("ci_error"):
        out.append(f"  不可判定：{report['ci_error']}（**不得**读成「CI 没问题」）")
    elif report.get("ci"):
        ci = report["ci"]
        names = "、".join(f"{name}×{n}" for name, n in ci["by_name"].most_common(6))
        floor = "（**下限**：" + f"拉到 {ci.get('fetched')} 条撞分页上限）" if ci.get("truncated") else ""
        out.append(f"  run 总数 {ci['n']}{floor}（含 0.1 min 的辅助腿）：{names}")
        focus = ci["focus"]
        if focus["n"]:
            walls = focus["walls"]
            out.append(
                f"  {FOCUS_WORKFLOW}（required 门禁）：n={focus['n']}；墙钟中位 {_fmt(_median(walls))}  最长 {_fmt(max(walls))}；"
                f"结论 {dict(focus['conclusion'])}"
            )
        else:
            out.append(f"  {FOCUS_WORKFLOW}：本窗口没有 run（辅助腿之外的结论不适用）")
        if ci["gaps"]:
            gaps = list(ci["gaps"].values())
            out.append(f"  空档（span − 最长 job，deep 取样 n={len(gaps)}）：中位 {_fmt(_median(gaps))}  最大 {_fmt(max(gaps))}  ← 大 = 并发容量，不是测试慢")
        else:
            out.append("  空档：未取（`--deep` 才逐 run 取 jobs）")
        if ci["cycles"]:
            cycles = "、".join(f"{branch}×{n}" for branch, n in ci["cycles"].most_common(8))
            out.append(f"  同分支多轮（= 重复推送；每轮都是 21 个 job）：{cycles}")
    else:
        out.append("  跳过（--no-ci）")
    out.append("")
    out.append("── 判读 " + "─" * 70)
    out.extend(report.get("verdict") or ["  （空）"])
    out.append("")
    out.append("── 处置要求（原文，勿读成「仅供参考的统计」）" + "─" * 22)
    out.append(f"  {REQUIRED_ACTION}")  # 逐字整段（不折行）：折行会让「原文」判据失效
    out.append("")
    out.append("── 边界（照实登记）" + "─" * 58)
    out.append(f"  {CAVEAT}")
    return "\n".join(out)


# ── 入口 ───────────────────────────────────────────────────────────────
def _parse_hhmm(value: str) -> _dt.time:
    try:
        hour, minute = value.split(":")
        return _dt.time(int(hour), int(minute))
    except (ValueError, AttributeError):
        raise ValueError(f"时间格式应为 HH:MM：{value}") from None


def resolve_window(args) -> tuple[_dt.datetime, _dt.datetime]:
    """把 `--date/--since/--until` 折成**本机时区**的 `(lo, hi)`；非法 ⇒ ValueError（→ exit 2）。"""
    base = _dt.date.fromisoformat(args.date) if args.date else _dt.date.today()
    # 一律带本机时区（aware）：`gh` 读回来的 `created_at` 是 UTC aware，naive 侧比较会直接 TypeError。
    lo = _dt.datetime.combine(base, _parse_hhmm(args.since)).astimezone()
    hi = _dt.datetime.combine(base, _parse_hhmm(args.until)).astimezone() if args.until else _dt.datetime.now().astimezone()
    if hi < lo:
        raise ValueError(f"--until（{hi:%H:%M}）早于 --since（{lo:%H:%M}）")
    return lo, hi


def _discover_sessions(root: Path, since: _dt.datetime) -> list[Path]:
    """只看**窗口之后还写过**的会话（`mtime` 预筛）—— 否则要解压历史上千份日志，秒级变分钟级。"""
    if not root.is_dir():
        return []
    cutoff = since.timestamp()
    found = []
    for path in root.glob("**/session*.jsonl*"):
        try:
            if path.stat().st_mtime < cutoff:
                continue
        except OSError:
            continue
        found.append(path)
    return sorted(found, key=lambda p: p.stat().st_mtime)


def _repo_from_git() -> str | None:
    try:
        proc = subprocess.run(["git", "remote", "get-url", "origin"], capture_output=True, text=True)
    except FileNotFoundError:
        return None
    if proc.returncode != 0:
        return None
    url = proc.stdout.strip()
    match = re.search(r"[:/]([^/:]+/[^/]+?)(?:\.git)?$", url)
    return match.group(1) if match else None


def collect(args) -> tuple[dict | None, int]:
    lo, hi = resolve_window(args)
    lo_ms, hi_ms = int(lo.timestamp() * 1000), int(hi.timestamp() * 1000)
    sessions_root = Path(os.path.expanduser(args.sessions))
    files = _discover_sessions(sessions_root, lo)

    buckets = {name: 0.0 for name in BUCKETS}
    steps = malformed = unpaired = 0
    all_jobs: list[tuple[int, int | None, str]] = []
    used = 0
    sources: collections.Counter = collections.Counter()
    for path in files:
        text, err = read_session_text(path)
        if text is None:
            print(f"⚠️ 跳过读不了的会话：{path}（{err}）", file=sys.stderr)
            continue
        events, bad = iter_events(text)
        if not events:
            malformed += bad
            continue
        result = attribute(events, lo_ms, hi_ms)
        if not result["steps"]:
            continue
        used += 1
        sources[path.parent.name[:46]] += 1
        steps += result["steps"]
        malformed += bad
        unpaired += result["unpaired"]
        for name in BUCKETS:
            buckets[name] += result["buckets"][name]
        all_jobs.extend(result["jobs"])

    if steps == 0:
        return {
            "window": (lo, hi),
            "sessions": used,
            "steps": 0,
            "malformed": malformed,
            "unpaired": unpaired,
            "buckets": buckets,
        }, EXIT_UNDECIDABLE

    ci_error = None
    ci = None
    gaps: dict = {}
    if not args.no_ci:
        repo = args.repo or _repo_from_git()
        if not repo:
            ci_error = "取不到仓库（`--repo owner/name` 或 git remote 均无）"
        else:
            runs, ci_error, fetched = load_runs(repo, lo, hi, args.gh)
            if runs:
                if args.deep:
                    for run in sorted(runs, key=lambda r: -r["wall_min"])[: args.deep_limit]:
                        gap = job_span_gap(load_jobs(repo, run["id"], args.gh))
                        if gap is not None:
                            gaps[run["id"]] = gap
                ci = summarize_runs(runs, gaps)
                ci["fetched"] = fetched
                # 撞分页上限**不是**不可判定：数还是真数，只是**下限** ⇒ 标 truncated，别把整段吞掉
                ci["truncated"] = fetched >= 1000

    report = {
        "window": (lo, hi),
        "sessions": used,
        "sources": sources.most_common(5),
        "steps": steps,
        "malformed": malformed,
        "unpaired": unpaired,
        "buckets": buckets,
        "job_rows": jobs_minutes(all_jobs, lo_ms, hi_ms, args.top),
        "ci": ci,
        "ci_error": ci_error,
        "verdict": verdict_lines(buckets),
    }
    if args.ci == "required" and ci_error:
        return report, EXIT_UNDECIDABLE
    return report, EXIT_OK


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="交付时延归因：慢在「等 CI / 本地重活 / 模型往返 / 人不在」哪一桶（报告型，不改门禁）",
    )
    parser.add_argument("--date", help="日期（YYYY-MM-DD，默认今天）")
    parser.add_argument("--since", default="00:00", help="窗口起点 HH:MM（默认 00:00）")
    parser.add_argument("--until", help="窗口终点 HH:MM（默认现在）")
    parser.add_argument(
        "--sessions",
        default=os.environ.get("DTR_SESSIONS_DIR", "~/.dsh/sessions"),
        help="DSH 会话根目录（默认 ~/.dsh/sessions；env DTR_SESSIONS_DIR）",
    )
    parser.add_argument("--repo", help="GitHub 仓库 owner/name（默认取 git remote）")
    parser.add_argument("--gh", default=os.environ.get("DTR_GH_BIN", "gh"), help="gh 替身注入点（测试用）")
    parser.add_argument("--no-ci", action="store_true", help="只看会话侧，不读 CI")
    parser.add_argument(
        "--ci",
        choices=("auto", "required"),
        default="auto",
        help="CI 读不到时：auto=标不可判定仍 exit 0；required=exit 3（默认 auto）",
    )
    parser.add_argument("--deep", action="store_true", help="逐 run 取 jobs 以算空档（慢，N 次 API）")
    parser.add_argument("--deep-limit", type=int, default=10, help="--deep 时最多取几个 run（默认 10）")
    parser.add_argument("--top", type=int, default=5, help="后台 job 榜长度（默认 5）")
    parser.add_argument("--json", action="store_true", help="机读形态")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        report, code = collect(args)
    except ValueError as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return EXIT_USAGE
    if args.json:
        payload = dict(report)
        payload["window"] = [report["window"][0].isoformat(), report["window"][1].isoformat()]
        payload["required_action"] = REQUIRED_ACTION
        payload["caveat"] = CAVEAT
        payload["decidable"] = code == EXIT_OK
        print(json.dumps(payload, ensure_ascii=False, indent=2, default=str))
        return code
    print(render(report))
    if code == EXIT_UNDECIDABLE:
        print("")
        print("不可判定：解析不出任何步 —— 目标时间窗内没有可归因的会话，或日志格式已漂移。")
        print("（**不得**读成「交付不慢」——那是空跑，不是通过。）")
    return code


if __name__ == "__main__":
    sys.exit(main())
