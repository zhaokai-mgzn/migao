# case_ids: PG-020, PG-039
"""V253（路线模板子表 + processing_items.craft_id）静态守卫 + 真库回填判据（issue #10207）。"""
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
             / "V253__normalize_route_template_links.sql")
SCHEMA = REPO / "backend/admin-api/src/main/resources/db/init/schema.sql"


def test_v253_is_expand_only_for_old_jsonb_and_schema_has_tables():
    src = MIGRATION.read_text(encoding="utf-8")
    stripped = re.sub(r"--[^\n]*", "", src)
    assert not re.search(r"\b(?:UPDATE|DELETE\s+FROM|ALTER\s+TABLE)\s+production_route_templates\b",
                         stripped, re.I)
    assert not re.search(r"\bSET\s+craft_hint\b", stripped, re.I)
    assert "RAISE EXCEPTION" in stripped
    schema = SCHEMA.read_text(encoding="utf-8")
    for table in ("production_route_template_operations", "production_route_template_positions"):
        assert table in schema
    assert "processing_items ADD COLUMN IF NOT EXISTS craft_id" in schema


_DDL = """
CREATE TABLE tenants (id BIGINT PRIMARY KEY);
INSERT INTO tenants VALUES (1);
CREATE TABLE production_operation_definitions (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL, name VARCHAR(64) NOT NULL, deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE production_crafts (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL, name VARCHAR(64) NOT NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE, status VARCHAR(16) NOT NULL DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(), updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE processing_items (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL, name VARCHAR(64) NOT NULL,
    craft_hint VARCHAR(16), deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE production_route_templates (
    id VARCHAR(64) PRIMARY KEY, tenant_id BIGINT NOT NULL, name VARCHAR(64) NOT NULL,
    mainline JSONB NOT NULL DEFAULT '[]'::jsonb, positions JSONB NOT NULL DEFAULT '[]'::jsonb,
    deleted INT NOT NULL DEFAULT 0
);
INSERT INTO production_operation_definitions VALUES ('def-jc',1,'精裁',0),('def-sb',1,'三边',0);
INSERT INTO production_crafts (id, tenant_id, name, is_default, status) VALUES ('craft-hz',1,'韩褶',TRUE,'active');
INSERT INTO processing_items (id, tenant_id, name, craft_hint, deleted) VALUES
  ('pi-1',1,'打孔','打孔',0),('pi-2',1,'韩褶','韩褶',0),('pi-3',1,'无声明',NULL,0);
INSERT INTO production_route_templates (id, tenant_id, name, mainline, positions, deleted) VALUES
  ('rt-1',1,'窗帘路线','["精裁","三边"]'::jsonb,'["布帘","纱帘"]'::jsonb,0),
  ('rt-del',1,'已删路线','["精裁"]'::jsonb,'["布帘"]'::jsonb,1);
"""


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@pytest.fixture
def psql(tmp_path, realdb_binaries):
    datadir = tmp_path / "pgdata"
    sockdir = Path(tempfile.mkdtemp(prefix="pg10207-"))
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


def test_real_db_backfill_links_craft_id_idempotent_and_keeps_old_jsonb(psql):
    psql(_DDL)
    old_templates = _fingerprint(psql, "production_route_templates")
    old_items = psql("SELECT md5(string_agg(id || '|' || COALESCE(craft_hint,''), '|' ORDER BY id)) "
                     "FROM processing_items;")
    mig = MIGRATION.read_text(encoding="utf-8")
    psql(mig)
    psql(mig)

    assert psql("SELECT route_id || '|' || operation_id FROM production_route_template_operations "
                "ORDER BY route_id, operation_id;").splitlines() == ["rt-1|def-jc", "rt-1|def-sb"]
    assert psql("SELECT route_id || '|' || position FROM production_route_template_positions "
                "ORDER BY route_id, position COLLATE \"C\";").splitlines() == [
        "rt-1|布帘", "rt-1|纱帘"]
    # 软删模板不产生子行
    assert psql("SELECT count(*) FROM production_route_template_operations WHERE route_id='rt-del';") == "0"

    # craft_hint 补工艺词表 + craft_id 回填；无声明保持 NULL
    craft_id = "pc-v253-" + hashlib.md5("1|打孔".encode("utf-8")).hexdigest()
    assert psql("SELECT name || '|' || is_default FROM production_crafts "
                "WHERE name = '打孔';") == "打孔|false"
    rows = psql("SELECT id || '|' || COALESCE(craft_id,'NULL') FROM processing_items "
                "ORDER BY id COLLATE \"C\";").splitlines()
    assert rows == [f"pi-1|{craft_id}", "pi-2|craft-hz", "pi-3|NULL"]

    # 两遍幂等 + 旧 JSONB 一字不动
    assert psql("SELECT count(*) FROM production_route_template_operations;") == "2"
    assert psql("SELECT count(*) FROM production_route_template_positions;") == "2"
    assert _fingerprint(psql, "production_route_templates") == old_templates
    assert psql("SELECT md5(string_agg(id || '|' || COALESCE(craft_hint,''), '|' ORDER BY id)) "
                "FROM processing_items;") == old_items
