# case_ids: MC-045
"""端点权限码基线快照的新鲜度判据（RBAC v2 P1a，issue #10023）。

## 为什么有这个判据

issue #10023 要把 35 个细粒度权限码收敛成「模块 × 两态（view / manage）」，并按模块逐个切换端点。
切换的唯一真风险：**存量员工的权限快照（`users.permissions`）里存的是旧码** —— 端点改判新码后，
旧快照持有者当场 403（`RoleService#getUserPermissions` 快照优先；设计稿
`docs/design/rbac-two-state-permission-model.md` §4）。

⇒ 切换前必须把「**每个端点今天认哪个码**」冻结成基线，切换时按基线逐端点保留旧码，
并由判据证明「切换前后放行结果逐位相等」（P3 的等价性判据将以本快照为**改前侧**）。

## 本判据判什么（每条都有红证）

| 断言 | 形态 |
|---|---|
| 快照 == 现取（逐端点） | `compare()` 逐键 × 逐列；缺端点 / 多端点 / 码不一致**分别具名** |
| 判别力（会红） | 内存注入「改一个码」⇒ `compare()` 非空；注入「删一个端点」⇒ 非空 |
| 不记行号 | 快照文本不得含 `"line"` —— 加一行注释就让行号漂移，那是噪声不是授权变更 |
| 覆盖不假装 | 端点总数 > 0，且「无生效码」的端点**显式记 null**（不是静默省略） |

覆盖边界（照实登记）：本判据只覆盖 `backend/ai-agent-service/tests/tool_http_attribution.py`
能解析的 controller 形态（注解式 `@XxxMapping` + `@RequirePermission`）；命令式校验靠
`imperative_permissions` 列记录，但**方法体内动态拼出的码**读不到（与既有 parity 判据同口径）。
"""
from __future__ import annotations

import copy
import importlib.util
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SNAPSHOT = REPO_ROOT / "rbac" / "endpoint-permissions.json"
GENERATOR = REPO_ROOT / "scripts" / "derive_endpoint_permissions.py"


def _load_generator():
    """加载生成器（唯一实现；本判据不另写第二套解析）。"""
    assert GENERATOR.is_file(), f"生成器不存在：{GENERATOR}"
    name = "_derive_endpoint_permissions_for_test"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, GENERATOR)
    assert spec and spec.loader, "无法为生成器建立加载器（fail-closed）"
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def test_snapshot_is_fresh():
    """快照必须与代码现取逐端点一致；不一致 ⇒ 具名报出。"""
    gen = _load_generator()
    expected = gen.build_snapshot()
    assert SNAPSHOT.is_file(), f"快照不存在：{SNAPSHOT}（重跑 python3 scripts/derive_endpoint_permissions.py）"
    actual = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    problems = gen.compare(expected, actual)
    assert not problems, (
        "端点权限码基线已漂移 —— 改控制器权限注解必须重跑 python3 scripts/derive_endpoint_permissions.py：\n"
        + "\n".join(f"  · {p}" for p in problems)
    )


def test_snapshot_does_not_track_line_numbers():
    """行号会随无关改动漂移 ⇒ 快照里不得出现。"""
    text = SNAPSHOT.read_text(encoding="utf-8")
    assert '"line"' not in text, "快照记录了行号：任何注释掉一行都会让它判红（噪声不是授权变更）"


def test_snapshot_covers_endpoints_and_keeps_unannotated_visible():
    """覆盖不假装：端点总数 > 0；无生效码的端点显式 null（不静默省略）。"""
    data = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    endpoints = data["endpoints"]
    assert len(endpoints) > 0, "快照为空 ⇒ 判据会空跑（fail-closed）"
    unannotated = [k for k, eps in endpoints.items() if all(e["effective"] is None for e in eps)]
    assert unannotated, (
        "快照里没有任何 `effective = null` 的端点 —— admin-api 的 `/api/admin/**` 不可能全都有码，"
        "这通常意味着解析面塌了（例如解析器只读到带注解的端点）"
    )
    for key, eps in endpoints.items():
        assert " " in key and key.split(" ", 1)[0].isupper(), f"端点键形态不对：{key}"
        assert eps, f"端点没有任何条目：{key}"
        for ep in eps:
            assert set(ep) == {"controller", "class", "method", "effective", "imperative"}, (
                f"端点条目列漂移：{key} ⇒ {sorted(ep)}"
            )


def test_compare_detects_a_changed_code():
    """红证 ①：改一个端点的生效码 ⇒ compare 必须非空且点名该端点。"""
    gen = _load_generator()
    base = gen.build_snapshot()
    mutated = copy.deepcopy(base)
    key = next(iter(mutated["endpoints"]))
    mutated["endpoints"][key][0]["effective"] = "__injected__"
    problems = gen.compare(base, mutated)
    assert problems and any(key in p for p in problems), f"改码未被判红：{problems}"


def test_compare_detects_a_dropped_endpoint():
    """红证 ②：删一个端点 ⇒ compare 必须非空且点名。"""
    gen = _load_generator()
    base = gen.build_snapshot()
    mutated = copy.deepcopy(base)
    key = next(iter(mutated["endpoints"]))
    del mutated["endpoints"][key]
    problems = gen.compare(base, mutated)
    assert problems and any(key in p for p in problems), f"删端点未被判红：{problems}"
