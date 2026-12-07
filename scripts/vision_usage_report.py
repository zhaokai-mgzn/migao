#!/usr/bin/env python3
"""视觉识别使用读数报表（订单/商品识图 F4，issue #9720）。

## 输入

ai-agent 的 `log_summary()` 行（`backend/ai-agent-service/app/vision/deep_channel.py`），例如：

    component=page_fill target=order filled=3 empty=7 recognized=3 interpreted=0 ambiguous=1 keys=[...]

`log_summary` **只打计数与键名、值一律不进日志**（PII 纪律）——本报表因此也只读计数。

## 输出

按 target 的调用量 / 成功率（filled > 0）/ 全空率 / 平均填充格数 / 歧义格数（Markdown 表格）。

**为什么是脚本而不是页面**：先把 F4 的**数据源与口径**钉住（日志是已有唯一真值），
页面读数另单（见产品化台账 #9718 的 F4 定义）。脚本可复算、可进验收证据链。

## 退出码

- `0` = 成功；
- `3` = 输入里没有可解析行（**不可判定**，不得当 0 读）。

## 用法

    docker logs <ai-agent> 2>&1 | python3 scripts/vision_usage_report.py
    python3 scripts/vision_usage_report.py --file /tmp/vision.log
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass
from typing import Dict, Iterable, List, Optional

#: `log_summary()` 的固定形态；target 限定为 vision 的五个目标（新增 target 要同步这里）
_LINE = re.compile(
    r"component=page_fill\s+target=(?P<target>order|product|inbound|shipment|batch)\s+"
    r"filled=(?P<filled>\d+)\s+empty=(?P<empty>\d+)\s+"
    r"recognized=(?P<recognized>\d+)\s+interpreted=(?P<interpreted>\d+)\s+"
    r"ambiguous=(?P<ambiguous>\d+)"
)

EXIT_OK = 0
EXIT_UNDECIDABLE = 3


@dataclass(frozen=True)
class Row:
    target: str
    filled: int
    empty: int
    recognized: int
    interpreted: int
    ambiguous: int


def parse_rows(lines: Iterable[str]) -> List[Row]:
    """从日志行里抽出可解析的 page_fill 读数；其余行忽略。"""
    rows: List[Row] = []
    for line in lines:
        match = _LINE.search(line or "")
        if not match:
            continue
        rows.append(
            Row(
                target=match.group("target"),
                filled=int(match.group("filled")),
                empty=int(match.group("empty")),
                recognized=int(match.group("recognized")),
                interpreted=int(match.group("interpreted")),
                ambiguous=int(match.group("ambiguous")),
            )
        )
    return rows


def summarize(rows: Iterable[Row]) -> Dict[str, Dict[str, float]]:
    """按 target 汇总；百分比保留 4 位小数，便于逐字节比对。"""
    per_target: Dict[str, Dict[str, float]] = {}
    for row in rows:
        stat = per_target.setdefault(
            row.target,
            {"calls": 0, "filled": 0, "empty": 0, "success": 0, "ambiguous": 0},
        )
        stat["calls"] += 1
        stat["filled"] += row.filled
        stat["empty"] += row.empty
        stat["ambiguous"] += row.ambiguous
        if row.filled > 0:
            stat["success"] += 1
    for stat in per_target.values():
        calls = stat["calls"]
        stat["success_rate"] = round(stat["success"] / calls, 4)
        stat["empty_rate"] = round((calls - stat["success"]) / calls, 4)
        stat["avg_filled"] = round(stat["filled"] / calls, 2)
    return per_target


def render(summary: Dict[str, Dict[str, float]]) -> str:
    """Markdown 表格（按 target 字典序；含合计行）。"""
    lines = [
        "| target | 调用 | 成功（≥1 格） | 成功率 | 全空率 | 平均填充格 | 歧义格 |",
        "|---|---|---|---|---|---|---|",
    ]
    total_calls = total_success = total_filled = total_empty = total_amb = 0
    for target in sorted(summary):
        stat = summary[target]
        lines.append(
            f"| {target} | {int(stat['calls'])} | {int(stat['success'])} | "
            f"{stat['success_rate']:.2%} | {stat['empty_rate']:.2%} | "
            f"{stat['avg_filled']:.2f} | {int(stat['ambiguous'])} |"
        )
        total_calls += int(stat["calls"])
        total_success += int(stat["success"])
        total_filled += int(stat["filled"])
        total_empty += int(stat["empty"])
        total_amb += int(stat["ambiguous"])
    if total_calls:
        lines.append(
            f"| **合计** | {total_calls} | {total_success} | "
            f"{total_success / total_calls:.2%} | {(total_calls - total_success) / total_calls:.2%} | "
            f"{total_filled / total_calls:.2f} | {total_amb} |"
        )
    return "\n".join(lines)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="视觉识别使用读数（issue #9720）")
    parser.add_argument("--file", help="日志文件路径；缺省从 stdin 读")
    args = parser.parse_args(argv)

    if args.file:
        with open(args.file, encoding="utf-8", errors="replace") as handle:
            rows = parse_rows(handle)
    else:
        rows = parse_rows(sys.stdin)

    if not rows:
        print("无可用读数（没有 page_fill 日志行）——不可判定，不得当 0 读", file=sys.stderr)
        return EXIT_UNDECIDABLE

    print(render(summarize(rows)))
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
