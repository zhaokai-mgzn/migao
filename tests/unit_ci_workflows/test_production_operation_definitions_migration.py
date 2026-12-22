# case_ids: PG-020, PG-039
"""V249（工序定义单一身份）迁移的静态守卫 + 真库回填判据（issue #10174，总单 #10172）。

## 被守护的两件事

1. **逻辑名映射不能出现第三份漂移**：V249 内联的 39 条旧名→逻辑名映射必须与
   `ProductionOperationQueryService#logicalNamePairs()`（35 条）+ `withSheerVariants`（4 条）
   逐条一致；否则旧库回填会把一道工序拆成两道或并错。
2. **V249 只是 expand**：只新增 `production_operation_definitions` / `_versions` 两张表并回填；
   旧 `production_operations` / `production_operation_positions` 一行不改；未定价保持 NULL、
   显式 0 仍是 0；迁移两遍幂等；每道旧工序恰好映射到一条定义。

真库判据用临时 PG 集群跑（缺 PG 时按仓库 `pg_cluster` 口径：CI 红 / 本机显式 skip）。
"""
from __future__ import annotations

import re
import shutil
import socket
import subprocess
import tempfile
from pathlib import Path

import pytest

from unit_ci_workflows import pg_cluster

REPO = Path(__file__).resolve().parents[2]
MIGRATION = (REPO / "backend/admin-api/src/main/resources/db/migration"
             / "V249__expand_operation_definitions.sql")
ROLL_UNIT_MIGRATION = (REPO / "backend/admin-api/src/main/resources/db/migration"
                        / "V259__restore_fabric_outbound_roll_unit.sql")
JAVA = (REPO / "backend/admin-api/src/main/java/com/migao/admin/service"
        / "ProductionOperationQueryService.java")
SCHEMA = REPO / "backend/admin-api/src/main/resources/db/init/schema.sql"


def _java_logical_map() -> dict:
    src = JAVA.read_text(encoding="utf-8")
    pairs = dict(re.findall(
        r'names\.put\("([^"]+)",\s*"([^"]+)"\);',
        src[src.index("private static Map<String, String> logicalNamePairs()"):]))
    sheer = dict(re.findall(
        r'out\.put\("([^"]+)",\s*"([^"]+)"\);',
        src[src.index("private static Map<String, String> withSheerVariants("):]))
    return {**pairs, **sheer}


def _migration_logical_map() -> dict:
    src = MIGRATION.read_text(encoding="utf-8")
    blocks = re.findall(
        r"VALUES\n(.*?)\n\s*\) AS m\(variant, logical_name\)", src, flags=re.S)
    assert blocks, "V249 的内联逻辑名映射块没找到"
    maps = [dict(re.findall(r"\('([^']+)', '([^']+)'\)", b)) for b in blocks]
    assert all(m == maps[0] for m in maps), "V249 内两处逻辑名映射不一致"
    return maps[0]


# ── 静态：映射同源 + expand-only ───────────────────────────────────────────────

def test_migration_alias_map_matches_java_truth_source():
    assert _migration_logical_map() == _java_logical_map()


def test_migration_is_expand_only_and_keeps_unpriced_nullable():
    src = MIGRATION.read_text(encoding="utf-8")
    stripped = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    stripped = re.sub(r"--[^\n]*", "", stripped)
    # 旧配置表只许 SELECT，不许 UPDATE/DELETE/ALTER
    for old in ("production_operations", "production_operation_positions"):
        assert not re.search(
            rf"\b(?:UPDATE|DELETE\s+FROM|ALTER\s+TABLE)\s+{old}\b", stripped, re.I), \
            f"V249 是 expand-only，不许改旧表 {old}"
    # 新真值源单价可空；定义表无 position 列
    defs_ddl = stripped.split("CREATE TABLE IF NOT EXISTS production_operation_definitions", 1)[1].split(";", 1)[0]
    assert re.search(r"\bunit_price\s+NUMERIC\(10,2\)\s*,", defs_ddl)
    assert not re.search(r"\n\s*position\s+VARCHAR", defs_ddl, re.I)
    # bootstrap 终态也建出两张表
    schema = SCHEMA.read_text(encoding="utf-8")
    assert "production_operation_definitions" in schema
    assert "production_operation_definition_versions" in schema


# ── 真库：回填、NULL 语义、幂等、旧表不动 ─────────────────────────────────────

_DDL = """
CREATE TABLE tenants (id BIGINT PRIMARY KEY);
INSERT INTO tenants VALUES (1), (2);
CREATE TABLE production_operations (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    name VARCHAR(64) NOT NULL, group_name VARCHAR(16) NOT NULL DEFAULT '其他',
    position VARCHAR(16), unit VARCHAR(16) NOT NULL DEFAULT '米',
    unit_price NUMERIC(10,2) NOT NULL DEFAULT 0, is_start_marker BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 0, status VARCHAR(16) NOT NULL DEFAULT 'active',
    source VARCHAR(16), scope VARCHAR(16) NOT NULL DEFAULT 'position',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(), updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE production_operation_positions (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    logical_name VARCHAR(64) NOT NULL, position VARCHAR(16) NOT NULL,
    unit_price NUMERIC(10,2), applicable BOOLEAN NOT NULL DEFAULT TRUE,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(), updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
"""

_SEED = """
INSERT INTO production_operations
  (id, tenant_id, name, group_name, position, unit, unit_price, status, source, deleted) VALUES
  ('t1-jingcai-bu', 1, '精裁-布', '裁剪', '布帘', '米', 99.00, 'active', '占位待确认', 0),
  ('t1-jingcai-sha', 1, '精裁-纱', '裁剪', '纱帘', '米', 98.00, 'active', '占位待确认', 0),
  ('t1-sandian-bu', 1, '布三边', '车位', '布帘', '米', 0.40, 'active', NULL, 0),
  ('t1-sandian-sha', 1, '纱三边', '车位', '纱帘', '米', 0.40, 'active', NULL, 0),
  ('t1-custom', 1, '测试22', '其他', NULL, '个', 0.00, 'active', NULL, 0),
  ('t1-deleted', 1, '已删-布', '其他', '布帘', '米', 0.10, 'active', NULL, 1),
  ('t2-jingcai-bu', 2, '精裁-布', '裁剪', '布帘', '米', 0.40, 'active', NULL, 0);
INSERT INTO production_operation_positions
  (id, tenant_id, logical_name, position, unit_price, applicable, status, deleted) VALUES
  ('p1', 1, '精裁', '纱帘', 0.50, TRUE, 'active', 0),
  ('p2', 1, '精裁', '布帘', 0.40, TRUE, 'active', 0),
  ('p3', 1, '三边', '帘头', 2.00, TRUE, 'active', 0),
  ('p4', 1, '三边', '布帘', NULL, FALSE, 'active', 0),
  ('p5', 1, '测试22', '通用', 0.00, TRUE, 'active', 0),
  ('p6', 2, '精裁', '布帘', NULL, TRUE, 'active', 0);
"""


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@pytest.fixture
def psql(tmp_path, realdb_binaries):
    datadir = tmp_path / "pgdata"
    sockdir = Path(tempfile.mkdtemp(prefix="pg10174-"))
    log = tmp_path / "pg.log"
    port = _free_port()
    pg_cluster.start_cluster(realdb_binaries, datadir, sockdir=sockdir, port=port, log=log)

    def run(sql: str) -> str:
        proc = subprocess.run(
            [realdb_binaries["psql"], "-h", str(sockdir), "-p", str(port), "-U", "postgres",
             "-d", "postgres", "-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1"],
            input=sql, text=True, capture_output=True)
        assert proc.returncode == 0, f"psql 失败：\n{proc.stdout}\n{proc.stderr}"
        return proc.stdout.strip()

    try:
        yield run
    finally:
        pg_cluster.stop_cluster(realdb_binaries["pg_ctl"], datadir)
        shutil.rmtree(sockdir, ignore_errors=True)


def _fingerprint(run, table: str) -> str:
    return run(f"SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM "
               f"(SELECT * FROM {table}) t;")


def test_real_db_backfill_merges_variants_preserves_prices_and_is_idempotent(psql):
    psql(_DDL + _SEED)
    old_fp = _fingerprint(psql, "production_operations")
    old_matrix_fp = _fingerprint(psql, "production_operation_positions")

    migration = MIGRATION.read_text(encoding="utf-8")
    psql(migration)
    psql(migration)

    # 每租户每逻辑工序一行；旧变体名合并到逻辑名；软删行不复活；自定义工序保留逻辑名
    rows = psql("SELECT tenant_id || '|' || name || '|' || COALESCE(unit_price::text, 'NULL') "
                "FROM production_operation_definitions ORDER BY tenant_id, name COLLATE \"C\";")
    assert rows.splitlines() == [
        "1|三边|2.00",
        "1|测试22|0.00",
        "1|精裁|0.40",
        "2|精裁|NULL",
    ], rows
    defs = psql("SELECT count(*) FROM production_operation_definitions;")
    versions = psql("SELECT count(*) FROM production_operation_definition_versions;")
    assert (defs, versions) == ("4", "4"), (defs, versions)

    # 未定价 NULL 保留（不是 0）；显式 0 保持 0；重跑不追加版本
    assert psql("SELECT unit_price IS NULL FROM production_operation_definitions "
                "WHERE tenant_id = 2 AND name = '精裁';") == "t"
    assert psql("SELECT unit_price = 0 FROM production_operation_definitions "
                "WHERE tenant_id = 1 AND name = '测试22';") == "t"
    assert psql("SELECT count(*) FROM production_operation_definition_versions WHERE deleted = 0;") == "4"

    # 旧表逐字节未动
    assert _fingerprint(psql, "production_operations") == old_fp
    assert _fingerprint(psql, "production_operation_positions") == old_matrix_fp

    # 元数据取代表行（布帘优先 → 分组/单位来自布帘变体）
    assert psql("SELECT group_name || '|' || unit || '|' || status FROM production_operation_definitions "
                "WHERE tenant_id = 1 AND name = '精裁';") == "裁剪|米|active"


def test_v259_restores_only_outbound_roll_unit_and_is_idempotent(psql):
    """#10402：面料单「出库」的卷 ≠ 成品帘的幅；只修当前配置，不碰折/孔/其他/软删行。"""
    psql("""
CREATE TABLE production_operation_definitions (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL, name VARCHAR(64) NOT NULL,
    unit VARCHAR(16) NOT NULL, updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE production_operations (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL, name VARCHAR(64) NOT NULL,
    unit VARCHAR(16) NOT NULL, updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
INSERT INTO production_operation_definitions (id, tenant_id, name, unit, deleted) VALUES
  ('d-out-width', 1, '出库', '幅', 0),
  ('d-out-roll',  1, '出库', '卷', 0),
  ('d-fold',      1, '折',   '幅', 0),
  ('d-hole',      1, '孔',   '幅', 0),
  ('d-other',     1, '其他', '幅', 0),
  ('d-deleted',   1, '出库', '幅', 1);
INSERT INTO production_operations (id, tenant_id, name, unit, deleted) VALUES
  ('l-out-width', 1, '出库', '幅', 0),
  ('l-out-roll',  1, '出库', '卷', 0),
  ('l-fold',      1, '折',   '幅', 0),
  ('l-other',     1, '其他', '幅', 0),
  ('l-deleted',   1, '出库', '幅', 1);
""")
    migration = ROLL_UNIT_MIGRATION.read_text(encoding="utf-8")
    psql(migration)
    psql(migration)

    defs = psql("SELECT string_agg(id || '=' || unit, ',' ORDER BY id) "
                "FROM production_operation_definitions;")
    assert defs == "d-deleted=幅,d-fold=幅,d-hole=幅,d-other=幅,d-out-roll=卷,d-out-width=卷", defs
    legacy = psql("SELECT string_agg(id || '=' || unit, ',' ORDER BY id) "
                  "FROM production_operations;")
    assert legacy == "l-deleted=幅,l-fold=幅,l-other=幅,l-out-roll=卷,l-out-width=卷", legacy
