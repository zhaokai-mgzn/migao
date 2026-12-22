#!/usr/bin/env python3
"""审计覆盖报告生成器 + **核心链路**校验器（安全基线，issue #9598 / #9660）。

扫描 `controller/**/*.java` 里的写端点（`@PostMapping` / `@PutMapping` / `@DeleteMapping` /
`@PatchMapping`），判断方法上是否有 `@AuditLog`。

口径（2026-12-05 用户裁定后）：**不要求全量覆盖** —— 只要求 `audit_core_chain.json` 里声明的
核心链路端点全部带注解；`uncovered` 清单降级为**覆盖报告**（供跟踪，不再是「只许缩短」的台账）。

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
CORE_CHAIN_PATH = REPO_ROOT / "tests/unit_ci_workflows/audit_core_chain.json"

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


def load_core_chain() -> dict[str, list[str]]:
    data = json.loads(CORE_CHAIN_PATH.read_text(encoding="utf-8"))
    return dict(data["flows"])


def core_chain_violations(endpoints: dict[str, bool] | None = None) -> list[str]:
    """核心链路校验：缺失注解 / 端点已不存在 ⇒ 违反项（空 = 通过）。"""
    endpoints = scan_endpoints() if endpoints is None else endpoints
    violations: list[str] = []
    for flow, keys in load_core_chain().items():
        if not keys:
            violations.append(f"流程「{flow}」没有声明任何端点")
        for key in keys:
            if key not in endpoints:
                violations.append(f"「{flow}」{key} 在源码里已不存在")
            elif not endpoints[key]:
                violations.append(f"「{flow}」{key} 没有 @AuditLog")
    return violations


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

    violations = core_chain_violations(endpoints)
    if violations:
        print("❌ 核心链路审计判红（非核心端点不受本判据约束）：", file=sys.stderr)
        for item in violations:
            print(f"   - {item}", file=sys.stderr)
        print("\n出口：给核心链路端点补 @AuditLog；确要调整范围请改 audit_core_chain.json", file=sys.stderr)
        return 1

    total_core = sum(len(keys) for keys in load_core_chain().values())
    print(f"✅ 核心链路全覆盖：{total_core} 个端点 / {len(load_core_chain())} 条流程；"
          f"整体已标注 {len(endpoints) - len(uncovered)} / {len(endpoints)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
