#!/usr/bin/env python3
"""审计覆盖台账生成器 / 校验器（安全基线 P1-2，issue #9598）。

扫描 `controller/**/*.java` 里的写端点（`@PostMapping` / `@PutMapping` / `@DeleteMapping` /
`@PatchMapping`），判断方法上是否有 `@AuditLog`，输出「当前未标注」的端点清单。

用法：
    python3 scripts/audit_coverage_baseline.py --write   # 重生成台账（补注解后必须跑）
    python3 scripts/audit_coverage_baseline.py --check   # 校验（CI / 判据调用；有漂移即非零退出）

三态退出码：`0` = 无漂移 / `1` = 有新增未标注或台账未缩 / `2` = 输入异常（扫不到文件）。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
CONTROLLER_ROOT = REPO_ROOT / "backend/admin-api/src/main/java/com/migao/admin/controller"
BASELINE_PATH = REPO_ROOT / "tests/unit_ci_workflows/audit_coverage_baseline.json"

MAPPING_RE = re.compile(r"@(Post|Put|Delete|Patch)Mapping\b")
SIGNATURE_RE = re.compile(r"public\s+[A-Za-z0-9_<>,.\[\]\s?]+\s+(\w+)\s*\(")
# 注解可能写成 `@AuditLog(` 也可能写全限定 `@com.migao.admin.audit.AuditLog(`
ANNOTATION_RE = re.compile(r"@(?:[\w.]+\.)?AuditLog\s*\(")
LOOKBACK_LINES = 14
LOOKAHEAD_LINES = 12


def scan_endpoints() -> dict[str, bool]:
    """返回 {`Controller#method`: 是否已标注 @AuditLog}（按路径排序，结果确定）。"""
    if not CONTROLLER_ROOT.is_dir():
        print(f"❌ 找不到 controller 目录：{CONTROLLER_ROOT}", file=sys.stderr)
        sys.exit(2)

    endpoints: dict[str, bool] = {}
    for path in sorted(CONTROLLER_ROOT.rglob("*.java")):
        lines = path.read_text(encoding="utf-8").splitlines()
        for index, line in enumerate(lines):
            if not MAPPING_RE.search(line):
                continue
            name = None
            signature_line = index
            for probe in range(index, min(index + LOOKAHEAD_LINES, len(lines))):
                match = SIGNATURE_RE.search(lines[probe])
                if match:
                    name = match.group(1)
                    signature_line = probe
                    break
            if name is None:
                continue
            window = "\n".join(lines[max(0, index - LOOKBACK_LINES): signature_line + 1])
            endpoints[f"{path.stem}#{name}"] = bool(ANNOTATION_RE.search(window))
    return endpoints


def load_baseline() -> list[str]:
    data = json.loads(BASELINE_PATH.read_text(encoding="utf-8"))
    return list(data["uncovered"])


def write_baseline(uncovered: list[str]) -> None:
    payload = {
        "schema": 1,
        "issue": "#9598",
        "_note": "生成物：`scripts/audit_coverage_baseline.py --write`。只许缩短——补了 @AuditLog 必须从这里删。",
        "uncovered": sorted(uncovered),
    }
    BASELINE_PATH.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="审计覆盖台账")
    parser.add_argument("--write", action="store_true", help="重生成台账")
    parser.add_argument("--check", action="store_true", help="校验漂移（默认动作）")
    args = parser.parse_args()

    endpoints = scan_endpoints()
    uncovered = sorted(key for key, covered in endpoints.items() if not covered)

    if args.write:
        write_baseline(uncovered)
        covered = len(endpoints) - len(uncovered)
        print(f"✅ 台账已重生成：写端点 {len(endpoints)} 个，已标注 {covered} 个，未标注 {len(uncovered)} 个")
        return 0

    baseline = set(load_baseline())
    current = set(uncovered)
    new_offenders = sorted(current - baseline)
    stale = sorted(baseline - current)

    if new_offenders:
        print("❌ 新增写端点未标注 @AuditLog（也不许偷偷塞进台账）：", file=sys.stderr)
        for key in new_offenders:
            print(f"   + {key}", file=sys.stderr)
    if stale:
        print("❌ 台账未缩短：这些端点已补 @AuditLog，但还在台账里：", file=sys.stderr)
        for key in stale:
            print(f"   - {key}", file=sys.stderr)
    if new_offenders or stale:
        print("\n出口：补注解后跑 `python3 scripts/audit_coverage_baseline.py --write`", file=sys.stderr)
        return 1

    print(f"✅ 审计覆盖无漂移：未标注 {len(current)} / 写端点 {len(endpoints)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
