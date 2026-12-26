# case_ids: PG-020, PG-039
"""生产配置域 P3 旧对象清理**前置守卫**（issue #10212）。

P3 的前置停止条件写在 issue 正文里：

> 重启条件：P2b 合并并经过一个完整发布周期（生产读面不再依赖旧表/旧 JSONB/旧 craft_hint
> 或已有显式兼容层证据）。
> 未到重启条件前不得删旧表/旧列。

本文件把该停止条件与 issue 第 4 条守卫落成机械判据：

1. **先列清单**：`production_legacy_cleanup_ledger.json` 登记每个待清旧对象（表 / 列）、
   当前状态与消费者文件；
2. **未登记即红**：生产源码里出现某个旧对象的访问路径（SQL 子句 / `@TableName` /
   Mapper 引用 / 旧列 getter·setter）却不在台账 ⇒ 红；
3. **消费者未清就删即红**：某个旧对象状态是 `retained` 但活迁移里出现 DROP ⇒ 红；
4. **台账不许空转**：`retained` 的消费者集合必须与现取访问路径**双向相等**
   （新增未登记 / 已消失的陈旧条目都红）；
5. **清表迁移边界**：`dropped` 对象必须消费者为空、访问路径为空、且活迁移里有
   **幂等** DROP（`DROP TABLE IF EXISTS` / `DROP COLUMN IF EXISTS`）；迁移内必须有
   「旧对象清单」审计注释块。

红证（内存注入，不写盘）：给 retained 对象伪造一条 DROP / 给 consumers 注入未登记文件 /
把 dropped 对象的 consumers 留非空 ⇒ 判定函数各自报红；同一夹具不注入则不报。
"""

from __future__ import annotations

import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
LEDGER = Path(__file__).resolve().parent / "production_legacy_cleanup_ledger.json"
MIGRATION_DIR = REPO / "backend/admin-api/src/main/resources/db/migration"
SOURCE_TREES = (
    REPO / "backend/admin-api/src/main/java",
    REPO / "backend/ai-agent-service/app",
    REPO / "frontend/admin-web/src",
)
SOURCE_SUFFIXES = {".java", ".py", ".ts", ".tsx", ".js", ".jsx"}

#: 表对象 → 额外识别其 Mapper 类型的符号（Mapper 本身与引用它的服务都算访问路径）。
TABLE_MAPPERS = {
    "production_operation_positions": "ProductionOperationPositionMapper",
    "production_route_rules": "ProductionRouteRuleMapper",
    "production_routings": "ProductionRoutingMapper",
    "production_route_signals": "ProductionRouteSignalMapper",
}

#: 列对象 → 生产源码里的访问路径形态。
COLUMN_PATTERNS = {
    ("processing_items", "craft_hint"): re.compile(r"\b(?:get|set)CraftHint\s*\("),
    ("production_route_templates", "mainline"): re.compile(
        r"(?:get|set)Mainline\s*\(|private\s+Object\s+mainline\b"),
    ("production_route_templates", "positions"): re.compile(
        r"(?:get|set)Positions\s*\(|private\s+Object\s+positions\b"),
}

#: 实体字段声明本身也是旧列映射（DTO 的同名字段是 API 契约，不算）。
ENTITY_COLUMN_MARKERS = {
    ("processing_items", "craft_hint"): re.compile(r"private\s+String\s+craftHint\b"),
}

#: 列访问路径只扫后端主源码：DTO / Agent 工具 / 前端的 craftHint 是 API 契约字段，
#: 不是旧数据库列的访问路径（避免把接口字段误判成列消费）。
COLUMN_SOURCE_TREE = REPO / "backend/admin-api/src/main/java"


def strip_source_comments(text: str) -> str:
    """去掉块注释与整行行注释（与 test_dropped_db_objects.py 同口径）。"""
    text = re.sub(r"/\*[\s\S]*?\*/", " ", text)
    return "\n".join(
        line for line in text.splitlines()
        if not line.lstrip().startswith(("//", "#", "*"))
    )


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="ignore")


def _rel(path: Path) -> str:
    return path.relative_to(REPO).as_posix()


def scan_sources() -> dict:
    """现取生产源码里的旧对象访问路径 → {object_key: {file, ...}}。"""
    rows = []
    for tree in SOURCE_TREES:
        if not tree.is_dir():
            continue
        for path in sorted(tree.rglob("*")):
            if path.suffix in SOURCE_SUFFIXES and path.is_file():
                rows.append((path, strip_source_comments(_read(path))))

    out: dict = {}

    def add(key: str, file: Path) -> None:
        out.setdefault(key, set()).add(_rel(file))

    for table, mapper in TABLE_MAPPERS.items():
        patterns = [
            re.compile(
                rf"\b(?:FROM|JOIN|INTO|UPDATE|DELETE\s+FROM|ALTER\s+TABLE|DROP\s+TABLE)\s+{table}\b",
                re.I),
            re.compile(rf'@TableName\(\s*(?:value\s*=\s*)?"{table}"', re.I),
            re.compile(rf"\b{mapper}\b"),
        ]
        key = f"table:{table}"
        for path, code in rows:
            if any(p.search(code) for p in patterns):
                add(key, path)

    for (table, column), pattern in COLUMN_PATTERNS.items():
        key = f"column:{table}.{column}"
        entity_marker = ENTITY_COLUMN_MARKERS.get((table, column))
        for path, code in rows:
            if COLUMN_SOURCE_TREE not in path.parents:
                continue
            entity_hit = (entity_marker is not None
                          and path.parent.name == "entity"
                          and path.stem == "ProcessingItem"
                          and entity_marker.search(code))
            if pattern.search(code) or entity_hit:
                add(key, path)
    return out


def drop_statements(migrations: dict) -> dict:
    """活迁移里各旧对象的 DROP 语句 → {object_key: [migration_name, ...]}。"""
    out: dict = {}
    table_drop = re.compile(
        r"\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?\"?([a-z_][a-z0-9_]*)\"?", re.I)
    column_drop = re.compile(
        r"\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?\"?([a-z_][a-z0-9_]*)\"?[\s\S]*?"
        r"\bDROP\s+COLUMN\s+(?:IF\s+EXISTS\s+)?\"?([a-z_][a-z0-9_]*)\"?", re.I)
    for name, sql in migrations.items():
        for m in table_drop.finditer(sql):
            out.setdefault(f"table:{m.group(1).lower()}", []).append(name)
        for m in column_drop.finditer(sql):
            out.setdefault(f"column:{m.group(1).lower()}.{m.group(2).lower()}", []).append(name)
    return out


def non_idempotent_drop(sql: str, key: str) -> bool:
    kind, _, rest = key.partition(":")
    if kind == "table":
        return bool(re.search(
            rf"\bDROP\s+TABLE\s+\"?{re.escape(rest)}\"?", sql, re.I)) and not bool(
            re.search(rf"\bDROP\s+TABLE\s+IF\s+EXISTS\s+\"?{re.escape(rest)}\"?", sql, re.I))
    table, _, column = rest.partition(".")
    return bool(re.search(
        rf"\bDROP\s+COLUMN\s+\"?{re.escape(column)}\"?", sql, re.I)) and not bool(
        re.search(rf"\bDROP\s+COLUMN\s+IF\s+EXISTS\s+\"?{re.escape(column)}\"?", sql, re.I))


def ledger_violations(ledger: dict, discovered: dict, drops: dict, migrations: dict) -> list:
    """纯判定本体：返回具名违规清单（空 = 通过），便于内存注入红证。"""
    problems = []
    objects = ledger["objects"]
    for key, entry in sorted(objects.items()):
        status = entry["status"]
        consumers = set(entry["consumers"])
        actual = set(discovered.get(key, set()))
        dropped_by = drops.get(key, [])
        if status == "retained":
            if dropped_by:
                problems.append(
                    f"{key} 仍为 retained 且登记了消费者 {len(consumers)} 个，"
                    f"却在迁移 {dropped_by} 里 DROP —— 有消费者却删")
            missing = sorted(actual - consumers)
            if missing:
                problems.append(f"{key} 有未登记消费者：{missing}")
            stale = sorted(consumers - actual)
            if stale:
                problems.append(f"{key} 台账陈旧（已无访问路径）：{stale}")
            if not consumers:
                problems.append(f"{key} 为 retained 但消费者清单为空")
        elif status == "dropped":
            if consumers:
                problems.append(f"{key} 标 dropped 但消费者未清空：{sorted(consumers)}")
            if actual:
                problems.append(f"{key} 标 dropped 但源码仍有访问路径：{sorted(actual)}")
            if not dropped_by:
                problems.append(f"{key} 标 dropped 但活迁移里没有 DROP")
            for name in dropped_by:
                if non_idempotent_drop(migrations[name], key):
                    problems.append(f"{name} 的 {key} DROP 不是幂等的（缺 IF EXISTS）")
            sql = "\n".join(migrations[n] for n in dropped_by)
            if "旧对象清理清单" not in sql:
                problems.append(f"{key} 的清理迁移缺少「旧对象清理清单」审计段")
        else:
            problems.append(f"{key} 状态非法：{status}")
    known = set(objects)
    for key in sorted(set(discovered) - known):
        problems.append(f"发现未登记的旧对象访问路径：{key} -> {sorted(discovered[key])}")
    return problems


def _migrations() -> dict:
    return {p.name: _read(p) for p in sorted(MIGRATION_DIR.glob("V*.sql"))}


def test_the_restart_condition_is_recorded_with_evidence():
    ledger = json.loads(_read(LEDGER))
    restart = ledger["restart_condition"]
    assert restart["verdict"] == "not_ready_to_drop", (
        "当前生产读面仍有旧对象依赖（见 evidence）；清表前必须先把消费切到真值源并等一个发布周期")
    assert restart["evidence"], "重启条件判定必须带可核对的证据清单"


def test_legacy_ledger_matches_production_sources_and_blocks_premature_drops():
    ledger = json.loads(_read(LEDGER))
    problems = ledger_violations(ledger, scan_sources(), drop_statements(_migrations()), _migrations())
    assert not problems, "P3 旧对象清理未满足停止条件：\n  " + "\n  ".join(problems)


def test_guard_discriminates_in_memory():
    ledger = {
        "objects": {
            "table:old_t": {
                "kind": "table", "name": "old_t", "status": "retained",
                "consumers": ["A.java"], "reason": "x",
            }
        }
    }
    discovered = {"table:old_t": {"A.java"}}
    assert ledger_violations(ledger, discovered, {}, {}) == []

    # ① 有消费者却删 ⇒ 红
    drops = {"table:old_t": ["V999__drop.sql"]}
    migrations = {"V999__drop.sql": "-- 旧对象清理清单\nDROP TABLE IF EXISTS old_t;"}
    assert any("有消费者却删" in p for p in ledger_violations(
        ledger, discovered, drops, migrations))
    # ② 未登记消费者 ⇒ 红
    assert any("未登记消费者" in p for p in ledger_violations(
        ledger, {"table:old_t": {"A.java", "B.java"}}, {}, {}))
    # ③ 台账陈旧 ⇒ 红
    assert any("台账陈旧" in p for p in ledger_violations(
        ledger, {}, {}, {}))
    # ④ dropped 但源码仍访问 / 非幂等 / 缺审计段 ⇒ 红
    dropped = {"objects": {"table:old_t": {
        "kind": "table", "name": "old_t", "status": "dropped",
        "consumers": [], "reason": "x"}}}
    assert any("源码仍有访问路径" in p for p in ledger_violations(
        dropped, discovered, drops, migrations))
    assert any("不是幂等的" in p for p in ledger_violations(
        dropped, {}, {"table:old_t": ["V999__drop.sql"]},
        {"V999__drop.sql": "-- 旧对象清理清单\nDROP TABLE old_t;"}))
    assert any("审计段" in p for p in ledger_violations(
        dropped, {}, {"table:old_t": ["V999__drop.sql"]},
        {"V999__drop.sql": "DROP TABLE IF EXISTS old_t;"}))
    # 反向对照：消费者清零 + 幂等 DROP + 审计段 ⇒ 绿
    assert ledger_violations(
        dropped, {}, {"table:old_t": ["V999__drop.sql"]}, migrations) == []
