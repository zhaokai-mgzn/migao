#!/usr/bin/env python3
"""AI 长期记忆使用读数报表（记忆 F4，issue #9725）。

## 输入

ai-agent 的记忆日志行（只含计数与标识，不含记忆值与 PII）：

    [user-memory] Loaded 3 memories | tenant=1 user=u1 agent=xiaobu
    [user-memory] 企业已关闭记忆，跳过注入 | tenant=1
    [memory-extractor] Extracted 2 memories | session=s1 keys=[...]
    [memory-extractor] Saved 2/2 memories | tenant=1 user=u1 agent=xiaobu
    [memory-extractor] Flushed 1/2 memories | session=s1 agent=xiaobu

## 输出

Markdown 表格：注入次数/累计条数、关闭跳过（注入/写入/批量）、配置读取失败、
抽取与落库尝试/成功数、三类失败计数。

**为什么是脚本而不是页面**：先把 F4 的**数据源与口径**钉住（日志是已有唯一真值）；
页面读数另单。空数据 = **不可判定**，不得显示 0 假装健康。

## 退出码

- `0` = 成功；
- `3` = 输入里没有可解析的记忆行（**不可判定**，不得当 0 读）。

## 用法

    docker logs <ai-agent> 2>&1 | python3 scripts/memory_usage_report.py
    python3 scripts/memory_usage_report.py --file /tmp/agent.log
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass, field
from typing import Iterable, List

EXIT_OK = 0
EXIT_UNDECIDABLE = 3

_LOADED = re.compile(
    r"\[user-memory\] Loaded (?P<n>\d+) memories \| tenant=(?P<tenant>\d+) "
    r"user=(?P<user>\S+) agent=(?P<agent>\w+)"
)
_DISABLED = re.compile(r"\[user-memory\] 企业已关闭记忆，跳过(?P<kind>注入|写入|批量写入)")
_CFG_FAIL = re.compile(r"\[user-memory\] 读取 memory_enabled 失败")
_EXTRACTED = re.compile(r"\[memory-extractor\] Extracted (?P<n>\d+) memories")
_SAVED = re.compile(r"\[memory-extractor\] Saved (?P<count>\d+)/(?P<total>\d+) memories")
_FLUSHED = re.compile(r"\[memory-extractor\] Flushed (?P<count>\d+)/(?P<total>\d+) memories")
_EXTRACT_FAIL = re.compile(r"\[memory-extractor\] Extraction failed")
_SAVE_FAIL = re.compile(r"\[memory-extractor\] Save failed")
_FLUSH_FAIL = re.compile(r"\[memory-extractor\] Flush failed")


@dataclass
class Stats:
    injections: int = 0
    injected_memories: int = 0
    disabled_inject: int = 0
    disabled_write: int = 0
    disabled_batch: int = 0
    config_read_fail: int = 0
    extract_attempts: int = 0
    extracted: int = 0
    save_attempts: int = 0
    saved: int = 0
    flush_attempts: int = 0
    flushed: int = 0
    extract_fail: int = 0
    save_fail: int = 0
    flush_fail: int = 0
    recognized: int = field(default=0)

    def merge(self, other: "Stats") -> None:
        for name in self.__dataclass_fields__:
            setattr(self, name, getattr(self, name) + getattr(other, name))


def parse(lines: Iterable[str]) -> Stats:
    stats = Stats()
    for line in lines:
        if m := _LOADED.search(line):
            stats.injections += 1
            stats.injected_memories += int(m.group("n"))
            stats.recognized += 1
        elif m := _DISABLED.search(line):
            kind = m.group("kind")
            if kind == "注入":
                stats.disabled_inject += 1
            elif kind == "写入":
                stats.disabled_write += 1
            else:
                stats.disabled_batch += 1
            stats.recognized += 1
        elif _CFG_FAIL.search(line):
            stats.config_read_fail += 1
            stats.recognized += 1
        elif m := _EXTRACTED.search(line):
            stats.extract_attempts += 1
            stats.extracted += int(m.group("n"))
            stats.recognized += 1
        elif m := _SAVED.search(line):
            stats.save_attempts += 1
            stats.saved += int(m.group("count"))
            stats.recognized += 1
        elif m := _FLUSHED.search(line):
            stats.flush_attempts += 1
            stats.flushed += int(m.group("count"))
            stats.recognized += 1
        elif _EXTRACT_FAIL.search(line):
            stats.extract_fail += 1
            stats.recognized += 1
        elif _SAVE_FAIL.search(line):
            stats.save_fail += 1
            stats.recognized += 1
        elif _FLUSH_FAIL.search(line):
            stats.flush_fail += 1
            stats.recognized += 1
    return stats


def render(stats: Stats) -> str:
    rows: List[tuple[str, str]] = [
        ("注入次数（有记忆）", str(stats.injections)),
        ("累计注入条数", str(stats.injected_memories)),
        ("关闭后跳过注入", str(stats.disabled_inject)),
        ("关闭后跳过写入", str(stats.disabled_write)),
        ("关闭后跳过批量写入", str(stats.disabled_batch)),
        ("配置读取失败（按默认开）", str(stats.config_read_fail)),
        ("抽取尝试 / 抽取条数", f"{stats.extract_attempts} / {stats.extracted}"),
        ("落库尝试 / 成功条数", f"{stats.save_attempts} / {stats.saved}"),
        ("会话末落库尝试 / 成功条数", f"{stats.flush_attempts} / {stats.flushed}"),
        ("失败（抽取 / 落库 / 会话末）", f"{stats.extract_fail} / {stats.save_fail} / {stats.flush_fail}"),
    ]
    out = ["# AI 长期记忆使用读数（F4）", "", "| 指标 | 读数 |", "|---|---|"]
    out += [f"| {label} | {value} |" for label, value in rows]
    out += ["", "> 空数据 = 不可判定；关闭跳过是非错误形态（治理面生效）。"]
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
        print("⚠️ 没有可解析的记忆日志行 ⇒ 不可判定（不是 0）", file=sys.stderr)
        return EXIT_UNDECIDABLE

    print(render(stats))
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
