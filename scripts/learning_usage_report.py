#!/usr/bin/env python3
"""学习闭环使用读数报表（学习闭环 F4，issue #9515 / 产品化 #9515 台账）。

## 输入

ai-agent 的口径卡（playbook）日志行（只含计数与标识，不含会话正文 / PII）：

    [playbook-capture] captured draft | tenant=1 session=s1 category=price inserted=1
    [playbook-capture] skipped | tenant=1 session=s1 reason=not_a_correction
    [playbook-capture] failed (non-fatal) | tenant=1 session=s1 error=RuntimeError: boom
    [playbook] loaded 3 active | tenant=1 role=operator
    [playbook] 跳过不可执行的 trigger | id=pb1 ...
    [playbook] 命中计数失败（非致命）: boom

## 输出

Markdown 表格：捕获成功数（按 category 分布）、跳过数（按 reason 分布）、捕获失败数、
加载次数与累计加载卡数、跳过不可执行 trigger 数、命中计数失败数。

**为什么是脚本而不是页面**：先把 F4 的**数据源与口径**钉住（日志是已有唯一真值），
页面读数另单。空数据 = **不可判定**，不得显示 0 假装健康。

## 退出码

- `0` = 成功；
- `3` = 输入里没有可解析的 playbook 行（**不可判定**，不得当 0 读）。

## 用法

    docker logs <ai-agent> 2>&1 | python3 scripts/learning_usage_report.py
    python3 scripts/learning_usage_report.py --file /tmp/agent.log
"""

from __future__ import annotations

import argparse
import re
import sys
from collections import Counter
from dataclasses import dataclass, field
from typing import Iterable, List

EXIT_OK = 0
EXIT_UNDECIDABLE = 3

_CAPTURED = re.compile(
    r"\[playbook-capture\] captured draft \| tenant=(?P<tenant>\d+) "
    r"session=(?P<session>\S+) category=(?P<category>\S+) inserted=(?P<inserted>\d+)"
)
_SKIPPED = re.compile(r"\[playbook-capture\] skipped \| .*?reason=(?P<reason>[\w-]+)")
_FAILED = re.compile(r"\[playbook-capture\] failed \(non-fatal\)")
_LOADED = re.compile(r"\[playbook\] loaded (?P<n>\d+) active \| tenant=(?P<tenant>\d+)")
_BAD_TRIGGER = re.compile(r"\[playbook\] 跳过不可执行的 trigger")
_BAD_COUNTER = re.compile(r"\[playbook\] 跳过不可执行的反例")
_HIT_FAIL = re.compile(r"\[playbook\] 命中计数失败")


@dataclass
class Stats:
    captured: int = 0
    inserted: int = 0
    capture_fail: int = 0
    loads: int = 0
    loaded_cards: int = 0
    bad_trigger: int = 0
    bad_counter: int = 0
    hit_fail: int = 0
    categories: Counter = field(default_factory=Counter)
    skip_reasons: Counter = field(default_factory=Counter)
    recognized: int = 0


def parse(lines: Iterable[str]) -> Stats:
    stats = Stats()
    for line in lines:
        if m := _CAPTURED.search(line):
            stats.captured += 1
            stats.inserted += int(m.group("inserted"))
            stats.categories[m.group("category")] += 1
            stats.recognized += 1
        elif m := _SKIPPED.search(line):
            stats.skip_reasons[m.group("reason")] += 1
            stats.recognized += 1
        elif _FAILED.search(line):
            stats.capture_fail += 1
            stats.recognized += 1
        elif m := _LOADED.search(line):
            stats.loads += 1
            stats.loaded_cards += int(m.group("n"))
            stats.recognized += 1
        elif _BAD_TRIGGER.search(line):
            stats.bad_trigger += 1
            stats.recognized += 1
        elif _BAD_COUNTER.search(line):
            stats.bad_counter += 1
            stats.recognized += 1
        elif _HIT_FAIL.search(line):
            stats.hit_fail += 1
            stats.recognized += 1
    return stats


def _dist(counter: Counter) -> str:
    if not counter:
        return "—"
    return "、".join(f"{k}={v}" for k, v in sorted(counter.items(), key=lambda kv: (-kv[1], kv[0])))


def render(stats: Stats) -> str:
    rows: List[tuple[str, str]] = [
        ("捕获成功（草稿）次数", str(stats.captured)),
        ("累计写入候选卡数", str(stats.inserted)),
        ("按类目分布", _dist(stats.categories)),
        ("跳过次数（非纠正/不满足闸门）", str(sum(stats.skip_reasons.values()))),
        ("按跳过原因分布", _dist(stats.skip_reasons)),
        ("捕获失败（非致命）", str(stats.capture_fail)),
        ("加载活跃卡次数 / 累计卡数", f"{stats.loads} / {stats.loaded_cards}"),
        ("跳过不可执行的 trigger", str(stats.bad_trigger)),
        ("跳过不可执行的反例", str(stats.bad_counter)),
        ("命中计数失败（非致命）", str(stats.hit_fail)),
    ]
    out = ["# 学习闭环使用读数（F4）", "", "| 指标 | 读数 |", "|---|---|"]
    out += [f"| {label} | {value} |" for label, value in rows]
    out += ["", "> 空数据 = 不可判定；跳过与失败都是**非致命**形态（主流程不受影响）。"]
    return "\n".join(out)


def main(argv: List[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", help="日志文件；缺省读 stdin")
    args = parser.parse_args(argv)

    if args.file:
        with open(args.file, encoding="utf-8", errors="replace") as fh:
            stats = parse(fh)
    else:
        stats = parse(sys.stdin)

    if stats.recognized == 0:
        print("⚠️ 没有可解析的 playbook 日志行 ⇒ 不可判定（不是 0）", file=sys.stderr)
        return EXIT_UNDECIDABLE

    print(render(stats))
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
