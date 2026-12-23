# case_ids: PG-018, PG-023
"""issue #10372：定型去默认主线、改 `加工项=定型` 触发（V255 真库 + 静态守卫）。

守四件事：
1. 存量默认路线（JSONB 兼容镜像 + 关系化真值源）都去掉定型；非默认自定义路线不动；
2. 有活跃定型加工项 + 定型定义 + 默认路线的租户，同时补 route_rules（兼容镜像）与
   production_operation_conditions（运行面真值源）；没有加工项的租户不补；
3. 已有同业务键 rule/condition 的租户不重复补；迁移两遍幂等；
4. 既有 `穿杆 → remove 定型` 规则原样保留。
"""
from __future__ import annotations

import shutil
import socket
import subprocess
import tempfile
from pathlib import Path

from unit_ci_workflows import pg_cluster

REPO = Path(__file__).resolve().parents[2]
MIGRATION = (REPO / "backend/admin-api/src/main/resources/db/migration"
             / "V255__move_dingxing_to_processing_item_rule.sql")
SCHEMA = REPO / "backend/admin-api/src/main/resources/db/init/schema.sql"
ROUTING_PY = REPO / "backend/ai-agent-service/app/production/routing.py"
SEED_SERVICE = (REPO / "backend/admin-api/src/main/java/com/migao/admin/service"
                / "ProductionSeedTemplateService.java")


def test_schema_and_python_truth_have_no_dingxing_in_mainline():
    schema = SCHEMA.read_text(encoding="utf-8")
    # 终态种子：默认路线字面量与 V72 回填（unnest 数组）都不含定型
    assert "定型" not in (schema.split("INSERT INTO production_route_templates", 1)[1]
                          .split("INSERT INTO production_route_rules", 1)[0])
    py = ROUTING_PY.read_text(encoding="utf-8")
    start = py.rindex("ROUTE_MAINLINE_STEPS: List[str] = [")
    end = py.index("]", start)
    assert "定型" not in py[start:end], "routing.py 的默认窗帘主线仍含定型"
    java = SEED_SERVICE.read_text(encoding="utf-8")
    start = java.index("List<String> ROUTE_MAINLINE_STEPS = List.of(")
    end = java.index(");", start)
    assert "定型" not in java[start:end], "Java 开租播种默认主线仍含定型"
    assert '"定型"' in java and "insert" in java, "Java 种子缺定型加工项触发规则"


_DDL = """
CREATE TABLE tenants (
    id BIGINT PRIMARY KEY,
    deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE production_operation_definitions (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    name VARCHAR(64) NOT NULL,
    deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE processing_items (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    name VARCHAR(128) NOT NULL,
    status VARCHAR(32) DEFAULT 'active',
    deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE production_route_templates (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    mainline JSONB NOT NULL,
    deleted INT NOT NULL DEFAULT 0,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
CREATE TABLE production_route_template_operations (
    tenant_id BIGINT NOT NULL,
    route_id VARCHAR(64) NOT NULL,
    operation_id VARCHAR(64) NOT NULL,
    PRIMARY KEY (route_id, operation_id)
);
CREATE TABLE production_route_rules (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    trigger_kind VARCHAR(24) NOT NULL,
    trigger_value VARCHAR(64) NOT NULL,
    position VARCHAR(16),
    action VARCHAR(16) NOT NULL,
    operation VARCHAR(64),
    after_operation VARCHAR(64),
    priority INTEGER NOT NULL DEFAULT 100,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX uk_production_route_rules_tenant_trigger_operation
    ON production_route_rules (tenant_id, trigger_kind, trigger_value,
                              COALESCE(position, ''), action, COALESCE(operation, ''))
    WHERE deleted = 0;
CREATE TABLE production_operation_conditions (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    operation_id VARCHAR(64) NOT NULL,
    trigger_kind VARCHAR(32),
    processing_item_id VARCHAR(64),
    position VARCHAR(32),
    action VARCHAR(16) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);

INSERT INTO tenants (id, deleted) VALUES (1, 0), (2, 0), (3, 0);
INSERT INTO production_operation_definitions (id, tenant_id, name, deleted) VALUES
    ('def-1-dx', 1, '定型', 0), ('def-2-dx', 2, '定型', 0), ('def-3-dx', 3, '定型', 0);
INSERT INTO processing_items (id, tenant_id, name, status, deleted) VALUES
    ('pi-1-dx', 1, '定型', 'active', 0),
    ('pi-2-dx', 2, '定型', 'disabled', 0),
    ('pi-3-dx', 3, '定型', 'active', 0);
-- 每个租户默认主线都带定型；tenant 1 另有一条非默认自定义路线（不应被改）
INSERT INTO production_route_templates (id, tenant_id, is_default, mainline) VALUES
    ('rt-1', 1, TRUE, '["精裁","三边","熨烫","定型","复烫"]'::jsonb),
    ('rt-1-custom', 1, FALSE, '["精裁","定型"]'::jsonb),
    ('rt-2', 2, TRUE, '["精裁","三边","熨烫","定型","复烫"]'::jsonb),
    ('rt-3', 3, TRUE, '["精裁","三边","熨烫","定型","复烫"]'::jsonb);
INSERT INTO production_route_template_operations (tenant_id, route_id, operation_id) VALUES
    (1, 'rt-1', 'def-1-dx'), (1, 'rt-1-custom', 'def-1-dx'),
    (2, 'rt-2', 'def-2-dx'), (3, 'rt-3', 'def-3-dx');
-- 既有规则：tenant 1 的穿杆 remove 定型必须保留；tenant 3 已有加工项=定型规则（不应重复补）
INSERT INTO production_route_rules
    (id, tenant_id, trigger_kind, trigger_value, position, action, operation, status, deleted) VALUES
    ('r-1-cg', 1, 'craft', '穿杆', NULL, 'remove', '定型', 'active', 0),
    ('r-3-dx', 3, 'processing_item', '定型', NULL, 'insert', '定型', 'active', 0);
INSERT INTO production_operation_conditions
    (id, tenant_id, operation_id, trigger_kind, processing_item_id, position, action, status, deleted) VALUES
    ('r-3-dx', 3, 'def-3-dx', 'processing_item', 'pi-3-dx', NULL, 'insert', 'active', 0);
"""


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def test_v255_moves_dingxing_from_default_routes_and_seeds_item_rule(realdb_binaries, tmp_path):
    datadir = tmp_path / "pgdata"
    sockdir = Path(tempfile.mkdtemp(prefix="pg10372-"))
    log = tmp_path / "pg.log"
    port = _free_port()
    pg_cluster.start_cluster(realdb_binaries, datadir, sockdir=sockdir, port=port, log=log)

    def psql(sql: str) -> str:
        proc = subprocess.run(
            [realdb_binaries["psql"], "-h", str(sockdir), "-p", str(port), "-U", "postgres",
             "-d", "postgres", "-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1"],
            input=sql, text=True, capture_output=True)
        assert proc.returncode == 0, f"psql 失败：\n{proc.stdout}\n{proc.stderr}"
        return proc.stdout.strip()

    try:
        psql(_DDL)
        migration = MIGRATION.read_text(encoding="utf-8")
        psql(migration)
        psql(migration)  # 幂等

        # 默认路线 JSONB + 关系表都去掉定型；非默认自定义路线保留
        assert psql("SELECT id FROM production_route_templates "
                    "WHERE is_default AND mainline ? '定型' ORDER BY id;") == ""
        assert psql("SELECT route_id FROM production_route_template_operations "
                    "WHERE operation_id = 'def-1-dx' ORDER BY route_id;") == "rt-1-custom"
        assert psql("SELECT route_id FROM production_route_template_operations "
                    "WHERE operation_id IN ('def-2-dx','def-3-dx');") == ""

        # tenant 1：补一条 rule + 一条 condition；租户 2（定型停用）不补；租户 3 已有不重复
        assert psql("SELECT count(*) FROM production_route_rules "
                    "WHERE tenant_id = 1 AND trigger_kind='processing_item' "
                    "AND trigger_value='定型' AND operation='定型' AND deleted=0;") == "1"
        assert psql("SELECT count(*) FROM production_route_rules "
                    "WHERE tenant_id = 1 AND trigger_kind='processing_item' "
                    "AND trigger_value='定型' AND operation='定型' AND deleted=0 "
                    "AND position IS NULL AND action='insert';") == "1"
        assert psql("SELECT count(*) FROM production_route_rules "
                    "WHERE tenant_id = 2 AND trigger_kind='processing_item' "
                    "AND trigger_value='定型' AND deleted=0;") == "0"
        assert psql("SELECT count(*) FROM production_route_rules "
                    "WHERE tenant_id = 3 AND trigger_kind='processing_item' "
                    "AND trigger_value='定型' AND deleted=0;") == "1"

        assert psql("SELECT count(*) FROM production_operation_conditions "
                    "WHERE tenant_id = 1 AND operation_id='def-1-dx' "
                    "AND trigger_kind='processing_item' AND processing_item_id='pi-1-dx' "
                    "AND position IS NULL AND action='insert' AND deleted=0;") == "1"
        assert psql("SELECT count(*) FROM production_operation_conditions "
                    "WHERE tenant_id = 2 AND operation_id='def-2-dx' AND deleted=0;") == "0"
        assert psql("SELECT count(*) FROM production_operation_conditions "
                    "WHERE tenant_id = 3 AND operation_id='def-3-dx' AND deleted=0;") == "1"

        # 既有穿杆 remove 定型 规则原样保留；全表规则/条件数幂等
        assert psql("SELECT trigger_kind || '|' || action || '|' || operation "
                    "FROM production_route_rules WHERE id='r-1-cg';") == "craft|remove|定型"
        assert psql("SELECT count(*) FROM production_route_rules;") == "3"
        assert psql("SELECT count(*) FROM production_operation_conditions;") == "2"
    finally:
        pg_cluster.stop_cluster(realdb_binaries["pg_ctl"], datadir)
        shutil.rmtree(sockdir, ignore_errors=True)
