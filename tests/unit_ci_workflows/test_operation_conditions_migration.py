# case_ids: PG-020, PG-039
"""V252（条件 + 特殊选项 expand）静态守卫 + 真库回填判据（issue #10206，总单 #10172）。

守三件事：① 旧 `production_route_rules` 只 SELECT、不 UPDATE/DELETE（expand-only）；
② 条件触发维落 ID、特殊选项对客价 NULL 保留（未定价 ≠ 0），factor 不进条件/选项价；
③ 两遍迁移幂等、旧规则逐字节不动。
"""
from __future__ import annotations

import hashlib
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
             / "V252__expand_operation_conditions_special_options.sql")
SCHEMA = REPO / "backend/admin-api/src/main/resources/db/init/schema.sql"


def test_v252_is_expand_only_and_schema_has_both_tables():
    src = MIGRATION.read_text(encoding="utf-8")
    stripped = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    stripped = re.sub(r"--[^\n]*", "", stripped)
    assert not re.search(
        r"\b(?:UPDATE|DELETE\s+FROM|ALTER\s+TABLE)\s+production_route_rules\b", stripped, re.I)
    assert "RAISE EXCEPTION" in stripped, "未解析规则必须 fail-closed"
    schema = SCHEMA.read_text(encoding="utf-8")
    assert "production_special_options" in schema
    assert "production_operation_conditions" in schema
    assert "chk_operation_condition_one_trigger" in schema


_DDL = """
CREATE TABLE tenants (id BIGINT PRIMARY KEY);
INSERT INTO tenants VALUES (1);
CREATE TABLE production_operation_definitions (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL, name VARCHAR(64) NOT NULL,
    group_name VARCHAR(16) NOT NULL DEFAULT '其他', unit VARCHAR(16) NOT NULL DEFAULT '米',
    scope VARCHAR(16) NOT NULL DEFAULT 'position', unit_price NUMERIC(10,2),
    is_start_marker BOOLEAN NOT NULL DEFAULT FALSE, sort_order INT NOT NULL DEFAULT 0,
    status VARCHAR(16) NOT NULL DEFAULT 'active', source VARCHAR(16),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(), updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE production_operation_definition_versions (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL, operation_id VARCHAR(64) NOT NULL,
    name VARCHAR(64) NOT NULL, group_name VARCHAR(16) NOT NULL DEFAULT '其他',
    unit VARCHAR(16) NOT NULL DEFAULT '米', scope VARCHAR(16) NOT NULL DEFAULT 'position',
    unit_price NUMERIC(10,2), is_start_marker BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 0, status VARCHAR(16) NOT NULL DEFAULT 'active',
    source VARCHAR(16), created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE production_crafts (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL, name VARCHAR(64) NOT NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE, status VARCHAR(16) NOT NULL DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(), updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE processing_categories (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL, name VARCHAR(128) NOT NULL,
    sort_order INT DEFAULT 0, status VARCHAR(32) DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(), updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT DEFAULT 0
);
INSERT INTO processing_categories (id, tenant_id, name, deleted) VALUES ('cat-1', 1, '加工费', 0);
CREATE TABLE processing_items (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL, name VARCHAR(128) NOT NULL,
    category_id VARCHAR(64) NOT NULL REFERENCES processing_categories(id),
    unit VARCHAR(16) DEFAULT '米', min_quantity INTEGER DEFAULT 1, max_quantity INTEGER DEFAULT 999,
    description TEXT, options JSONB DEFAULT '[]', processing_days INTEGER DEFAULT 1,
    ai_recommended BOOLEAN DEFAULT true, status VARCHAR(32) DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(), updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT DEFAULT 0
);
CREATE TABLE production_route_rules (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL,
    trigger_kind VARCHAR(24) NOT NULL, trigger_value VARCHAR(64) NOT NULL,
    position VARCHAR(32), action VARCHAR(16) NOT NULL, operation VARCHAR(64),
    customer_unit_price NUMERIC(12,2), status VARCHAR(16) NOT NULL DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(), updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
INSERT INTO production_operation_definitions VALUES
  ('def-hz',1,'韩褶',0),('def-scb',1,'上车布',0),('def-cs',1,'裁纱',0),
  ('def-dj',1,'打卷',0),('def-pl',1,'配料',0);
INSERT INTO production_crafts (id, tenant_id, name, deleted) VALUES ('craft-hz',1,'韩褶',0);
INSERT INTO processing_items (id, tenant_id, name, category_id, deleted) VALUES ('item-pj',1,'拼接','cat-1',0);
INSERT INTO production_route_rules
  (id, tenant_id, trigger_kind, trigger_value, position, action, operation, customer_unit_price, status, created_at, updated_at, deleted)
VALUES
  ('r-craft',1,'craft','韩褶','布帘','insert','韩褶',NULL,'active','2026-01-01','2026-01-01',0),
  ('r-opt-old',1,'option','绑带',NULL,'insert','上车布',5.00,'active','2026-01-01','2026-01-01',0),
  ('r-opt',1,'option','绑带',NULL,'insert','裁纱',7.50,'active','2026-01-01','2026-01-02',0),
  ('r-opt-factor',1,'option','绑带',NULL,'factor','韩褶',2.00,'active','2026-01-03','2026-01-03',0),
  ('r-opt-null',1,'option','接高',NULL,'insert','配料',NULL,'active','2026-01-04','2026-01-04',0),
  ('r-pos',1,'position','纱帘','纱帘','remove','裁纱',NULL,'active','2026-01-01','2026-01-01',0),
  ('r-sales',1,'sales_form','full_roll',NULL,'insert','打卷',NULL,'active','2026-01-01','2026-01-01',0),
  ('r-item',1,'processing_item','拼接',NULL,'insert','配料',NULL,'active','2026-01-01','2026-01-01',0),
  ('r-deleted',1,'craft','韩褶',NULL,'insert','韩褶',NULL,'active','2026-01-01','2026-01-01',1);
"""


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@pytest.fixture
def psql(tmp_path, realdb_binaries):
    datadir = tmp_path / "pgdata"
    sockdir = Path(tempfile.mkdtemp(prefix="pg10206-"))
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


def test_real_db_backfill_ids_prices_idempotent_and_old_rules_untouched(psql):
    psql(_DDL)
    old_fp = _fingerprint(psql, "production_route_rules")
    migration = MIGRATION.read_text(encoding="utf-8")
    psql(migration)
    psql(migration)

    # 条件 7 条（craft / 3 个 option / position / sales_form / processing_item）；factor 与 deleted 不入
    assert psql("SELECT count(*) FROM production_operation_conditions;") == "7"
    rows = psql("SELECT id || '|' || COALESCE(trigger_kind,'NULL') || '|' || COALESCE(position,'NULL') "
                "|| '|' || COALESCE(craft_id,'') || '|' || COALESCE(special_option_id,'') "
                "|| '|' || COALESCE(processing_item_id,'') || '|' || COALESCE(sales_form,'') "
                "|| '|' || operation_id || '|' || action "
                "FROM production_operation_conditions ORDER BY id COLLATE \"C\";")
    opt_id = "sp-" + hashlib.md5("1|绑带".encode("utf-8")).hexdigest()
    opt2_id = "sp-" + hashlib.md5("1|接高".encode("utf-8")).hexdigest()
    def _row(i, kind, pos, craft, special, item, sales, op, action):
        return "|".join([i, kind or "NULL", pos or "NULL", craft or "", special or "",
                         item or "", sales or "", op, action])
    assert rows.splitlines() == [
        _row("r-craft", "craft", "布帘", "craft-hz", None, None, None, "def-hz", "insert"),
        _row("r-item", "processing_item", None, None, None, "item-pj", None, "def-pl", "insert"),
        _row("r-opt", "special_option", None, None, opt_id, None, None, "def-cs", "insert"),
        _row("r-opt-null", "special_option", None, None, opt2_id, None, None, "def-pl", "insert"),
        _row("r-opt-old", "special_option", None, None, opt_id, None, None, "def-scb", "insert"),
        _row("r-pos", None, "纱帘", None, None, None, None, "def-cs", "remove"),
        _row("r-sales", "sales_form", None, None, None, None, "full_roll", "def-dj", "insert"),
    ], rows

    # 特殊选项：绑带取最近更新的非空价 7.50（factor 的 2.00 不参与）；接高 NULL 保留
    assert psql("SELECT id || '|' || name || '|' || COALESCE(customer_unit_price::text, 'NULL') "
                "FROM production_special_options ORDER BY name COLLATE \"C\";").splitlines() == [
        f"sp-{hashlib.md5('1|接高'.encode()).hexdigest()}|接高|NULL",
        f"{opt_id}|绑带|7.50",
    ]
    assert psql("SELECT count(*) FROM production_special_options;") == "2"

    # 两遍幂等 + 旧规则逐字节未动
    assert psql("SELECT count(*) FROM production_operation_conditions;") == "7"
    assert psql("SELECT count(*) FROM production_special_options;") == "2"
    assert _fingerprint(psql, "production_route_rules") == old_fp


def test_real_db_backfills_missing_route_rule_targets(psql):
    """测试库存量（2026-12-20）：旧规则的目标定义/加工项缺失时，迁移补建而不是整条链失败。

    真值：迁移前 `production_route_rules` 有 3 条悬空规则（tenant 1 裁剪定义缺失；
    tenant 46/48 processing_item 接高缺失），V252 必须让存量数据可迁移；不发明价格、不改旧规则。
    """
    psql(_DDL)
    psql("INSERT INTO production_route_rules "
         "(id, tenant_id, trigger_kind, trigger_value, position, action, operation, status, deleted) VALUES "
         "('r-missing-op',1,'sales_form','full_roll',NULL,'insert','缺失工序', 'active',0),"
         "('r-missing-item',1,'processing_item','缺失加工项',NULL,'insert','韩褶', 'active',0);")
    psql(MIGRATION.read_text(encoding="utf-8"))

    assert psql("SELECT count(*) FROM production_operation_definitions WHERE name = '缺失工序';") == "1"
    assert psql("SELECT count(*) FROM production_operation_definition_versions v "
                "JOIN production_operation_definitions d ON d.id = v.operation_id "
                "WHERE d.name = '缺失工序';") == "1"
    assert psql("SELECT count(*) FROM production_operation_definitions WHERE name = '缺失工序' AND unit_price IS NULL;") == "1"
    item = psql("SELECT id || '|' || category_id || '|' || COALESCE(unit,'') FROM processing_items "
                "WHERE name = '缺失加工项';")
    assert item.startswith("pi-v252-") and item.endswith("|cat-1|米"), item
    assert psql("SELECT count(*) FROM production_operation_conditions "
                "WHERE operation_id = (SELECT id FROM production_operation_definitions WHERE name = '缺失工序');") == "1"
    assert psql("SELECT count(*) FROM production_operation_conditions "
                "WHERE processing_item_id = (SELECT id FROM processing_items WHERE name = '缺失加工项');") == "1"
