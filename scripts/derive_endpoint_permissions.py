#!/usr/bin/env python3
"""端点权限码基线快照：把 admin-api 每个端点的**生效权限码**冻结成兼容基线（RBAC v2 / issue #10023）。

## 为什么要它

issue #10023 要把 35 个细粒度权限码收敛成「模块 × 两态」，并按模块逐个切换端点（P3）。
切换只有一个真风险：**存量员工的权限快照（`users.permissions`）里存的是旧码** ——
端点一旦改判新码，旧快照持有者当场 403（`RoleService#getUserPermissions` 快照优先，
见 `docs/design/rbac-two-state-permission-model.md` §4）。

⇒ 切换前必须先把「**每个端点今天到底认哪个码**」冻结成可对账的基线；
切换时按基线逐端点保留旧码（端点级双判据），并由判据证明「切换前后放行结果逐位相等」。

本文件 = 该基线的**唯一生成实现**。解析器复用
`backend/ai-agent-service/tests/tool_http_attribution.py`（与 `test_agent_permission_parity.py`
同一份 Java 端点解析器，不另造第二套 —— 本仓 issue #3570 的教训）。

## 不记什么

- **不记行号**：控制器里加一行注释就会让行号整体漂移，把「权限没变」误判成「基线变了」。
- 不记 body / 参数 / POJO 字段：那些不是授权面，记进来只会制造噪声。

## 用法

    python3 scripts/derive_endpoint_permissions.py            # 重写 rbac/endpoint-permissions.json
    python3 scripts/derive_endpoint_permissions.py --check    # 只比对（CI / 本地），不一致 ⇒ 非零退出

判据 = `tests/unit_ci_workflows/test_rbac_endpoint_permission_snapshot.py`。
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
ATTR_DIR = REPO_ROOT / "backend" / "ai-agent-service" / "tests"
SNAPSHOT_PATH = REPO_ROOT / "rbac" / "endpoint-permissions.json"

SCHEMA = 1
GENERATED_BY = "scripts/derive_endpoint_permissions.py"


def _load_attribution():
    """加载 Java 端点解析器（stdlib-only 模块；每次调用都重新 import 以保证 --check 现取）。"""
    attr_dir = str(ATTR_DIR)
    if attr_dir not in sys.path:
        sys.path.insert(0, attr_dir)
    import tool_http_attribution as attr  # noqa: PLC0415 —— 必须先插 sys.path

    return attr


def build_snapshot() -> dict:
    """现取全部 controller 端点 → ``{"VERB /path": [{...}]}``（键排序，逐字节可复现）。"""
    attr = _load_attribution()
    index = attr.JavaEndpointIndex()

    rows: dict[str, list[dict]] = {}
    for (verb, path), endpoints in index.endpoints().items():
        key = f"{verb} {path}"
        rows[key] = [
            {
                "controller": ep.controller,
                "class": ep.class_permission,
                "method": ep.method_permission,
                "effective": ep.permission,
                # 命令式校验（方法体里的 requirePermission(...)）也是授权面，必须一并冻结：
                # 只看注解会把「无注解但方法体内校验」的端点误读成「无授权」。
                "imperative": sorted(ep.imperative_permissions),
            }
            for ep in endpoints
        ]
    return {
        "schema": SCHEMA,
        "generated_by": GENERATED_BY,
        "note": (
            "端点 → 生效权限码的**基线快照**（RBAC v2 / issue #10023 P1a）。"
            "切换端点判据时必须逐端点保留此处的旧码，除非判据证明存量放行结果逐位相等。"
            "改控制器权限注解 ⇒ 必须重跑本脚本；未重跑 ⇒ 判据判红。"
        ),
        "endpoints": dict(sorted(rows.items())),
    }


def compare(expected: dict, actual: dict) -> list[str]:
    """比对两份快照，返回**具名**问题清单（空 = 一致）。

    逐端点比对而不是整份 JSON 比对：整份比对只能报「不一样」，报不出「哪个端点、哪一列」。
    """
    problems: list[str] = []
    exp = expected.get("endpoints", {})
    act = actual.get("endpoints", {})
    for key in sorted(set(exp) - set(act)):
        problems.append(f"快照缺端点：{key}（代码里有、rbac/endpoint-permissions.json 里没有）")
    for key in sorted(set(act) - set(exp)):
        problems.append(f"快照多端点：{key}（代码里已不存在 ⇒ 陈旧条目）")
    for key in sorted(set(exp) & set(act)):
        if exp[key] != act[key]:
            problems.append(f"端点权限码不一致：{key}｜现取 {exp[key]}｜快照 {act[key]}")
    for field in ("schema", "generated_by"):
        if expected.get(field) != actual.get(field):
            problems.append(f"快照头不一致：{field}｜现取 {expected.get(field)!r}｜快照 {actual.get(field)!r}")
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="生成/比对端点权限码基线快照")
    parser.add_argument("--check", action="store_true", help="只比对，不落盘；不一致 ⇒ 退出码 1")
    args = parser.parse_args(argv)

    snapshot = build_snapshot()
    if args.check:
        if not SNAPSHOT_PATH.is_file():
            print(f"❌ 快照不存在：{SNAPSHOT_PATH}", file=sys.stderr)
            return 1
        actual = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
        problems = compare(snapshot, actual)
        if problems:
            print("❌ 端点权限码基线已漂移（重跑 python3 scripts/derive_endpoint_permissions.py）：", file=sys.stderr)
            for p in problems:
                print(f"  · {p}", file=sys.stderr)
            return 1
        print(f"✅ 端点权限码基线一致（{len(snapshot['endpoints'])} 个端点）")
        return 0

    SNAPSHOT_PATH.parent.mkdir(parents=True, exist_ok=True)
    SNAPSHOT_PATH.write_text(
        json.dumps(snapshot, ensure_ascii=False, indent=2, sort_keys=False) + "\n",
        encoding="utf-8",
    )
    print(f"✅ 已写入 {SNAPSHOT_PATH}（{len(snapshot['endpoints'])} 个端点）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
