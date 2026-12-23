# case_ids: WH-010
"""成品仓「一仓多件」的迁移漂移护栏（issue #10074 / WH-010）。

## 为什么需要它

线上/测试环境的 `schema_migrations` 台账按**文件名**记已应用迁移（`MigrationRunner`），
存量库若曾从旧快照恢复、或迁移在旧版本里被记为已应用，**V198 里那条
`DROP INDEX uk_finished_goods_bin_in_stock` 不会再跑**。于是代码里是「一仓多件」，
而真库里旧的 bin 级部分唯一索引仍在：同一仓位已有在库件时，第二件 `claimInStock`
`ON CONFLICT DO NOTHING` 返回空 ⇒ 打包报工成功但成品入库单不生成。

2026-12-18 手持机真机验证（测试环境）实测：A-01 有在库件时订单 D/E/F 连续失败，
空出 A-01 后成功；A-01 容量改成 1 后新仓 A-02 成功 —— 行为与旧唯一索引一致。

本守卫钉三件事（每条都能单独变红）：
1. 终态 `schema.sql` 不得再出现 `finished_goods_stock` 的 bin 级唯一索引；
2. V198 之后必须有一条**前向清理**迁移（`pg_indexes` 扫描 + `DROP INDEX IF EXISTS`），
   不能只靠改已发布的 V198（台账跳过 + 迁移不可变）；
3. V198 之后不得再有迁移重新建出 bin 级唯一索引。
"""
from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MIGRATION_DIR = REPO / "backend/admin-api/src/main/resources/db/migration"
SCHEMA = REPO / "backend/admin-api/src/main/resources/db/init/schema.sql"
V198 = 198


def _version(path: Path) -> int:
    m = re.match(r"^V(\d+)__", path.name)
    return int(m.group(1)) if m else 1 << 30


def _live() -> list[Path]:
    return sorted(MIGRATION_DIR.glob("V*__*.sql"), key=_version)


def _without_comments_and_strings(sql: str) -> str:
    sql = re.sub(r"/\*[\s\S]*?\*/", "", sql)
    sql = re.sub(r"--[^\n]*", "", sql)
    return re.sub(r"'(?:''|[^'])*'", "''", sql)


def _is_unique_bin_index(statement: str) -> bool:
    code = _without_comments_and_strings(statement)
    lower = code.lower()
    return bool(
        re.match(r"\s*CREATE\s+UNIQUE\s+INDEX", code, re.I)
        and "finished_goods_stock" in lower
        and "bin_code" in lower
    )


def test_schema_has_non_unique_bin_index_and_no_bin_unique_index():
    schema = SCHEMA.read_text(encoding="utf-8")
    assert "idx_finished_goods_bin_in_stock" in schema, "终态缺水位计数用的非唯一 bin 索引"
    assert "uk_finished_goods_bin_in_stock" not in schema, "终态不得再有旧 bin 唯一索引"
    bad = [stmt.strip() for stmt in schema.split(";") if _is_unique_bin_index(stmt)]
    assert bad == [], f"schema.sql 又建了 bin 级唯一索引（一仓多件会被挡住）: {bad[:1]}"


def test_forward_cleanup_drops_stale_bin_unique_index():
    after = [p for p in _live() if _version(p) > V198]
    cleanups = []
    for path in after:
        sql = path.read_text(encoding="utf-8")
        has_known = re.search(r"DROP\s+INDEX\s+IF\s+EXISTS\s+uk_finished_goods_bin_in_stock", sql, re.I)
        has_scan = "pg_indexes" in sql and "bin_code" in sql
        if has_known and has_scan:
            cleanups.append(path.name)
    assert cleanups, (
        "V198 之后没有前向清理迁移：存量库若 V198 已被台账跳过，旧 bin 唯一索引仍在，"
        "一仓多件会继续失败（issue #10074）"
    )


def test_no_forward_migration_recreates_bin_unique_index():
    bad = []
    for path in _live():
        if _version(path) <= V198:
            continue
        sql = path.read_text(encoding="utf-8")
        for stmt in sql.split(";"):
            if _is_unique_bin_index(stmt):
                bad.append(path.name)
                break
    assert bad == [], f"V198 之后又有迁移重建 bin 级唯一索引（一仓多件回退）: {bad}"
