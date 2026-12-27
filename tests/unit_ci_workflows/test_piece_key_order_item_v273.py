# case_ids: PG-099
"""V273 / issue #10643：「件 = 商品行 + 件类型」——件键不再以「套号 × 部位」定义。

判据：
  ① 活迁移 V273 存在且已登记进 migration_fingerprints.json；
  ② 件码 / 成品仓在库 / 车间返工未完结唯一 / 质检件级索引都按 order_item_id 定件（旧索引被替换）；
  ③ 建库脚本 schema.sql 同步终态（新建库不跑迁移链）。
"""
from __future__ import annotations

import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MIGRATION = REPO / "backend/admin-api/src/main/resources/db/migration/V273__piece_key_order_item.sql"
SCHEMA = REPO / "backend/admin-api/src/main/resources/db/init/schema.sql"
LEDGER = Path(__file__).resolve().parent / "migration_fingerprints.json"


def _migration_sql() -> str:
    return MIGRATION.read_text(encoding="utf-8")


def _schema_sql() -> str:
    return SCHEMA.read_text(encoding="utf-8")


def test_v273_migration_defines_piece_identity_by_order_item():
    sql = _migration_sql()
    # 件码：唯一键按 (tenant_id, order_item_id) / (+ option_name)
    assert "ON processing_set_part_tokens (tenant_id, order_item_id)" in sql
    assert "ON processing_set_part_tokens (tenant_id, order_item_id, option_name)" in sql
    assert "DROP INDEX IF EXISTS uk_set_part_tokens_part" in sql
    assert "DROP INDEX IF EXISTS uk_set_part_tokens_option" in sql
    # 成品仓：part 唯一按商品行；旧的 set_part 索引被替换
    assert "DROP INDEX IF EXISTS uk_finished_goods_set_part_in_stock" in sql
    assert "uk_finished_goods_part_in_stock" in sql
    assert "ON finished_goods_stock (tenant_id, order_item_id)" in sql
    # 质检：带 set_no 的件级索引退场
    assert "DROP INDEX IF EXISTS idx_quality_inspections_piece" in sql
    # 车间返工未完结唯一：不再含 set_no
    assert "DROP INDEX IF EXISTS uk_rework_orders_open_per_piece" in sql
    assert "ON rework_orders (tenant_id, order_item_id)" in sql
    # 终态对账
    assert "RAISE EXCEPTION" in sql


def test_v273_is_registered_in_ledger():
    ledger = json.loads(LEDGER.read_text(encoding="utf-8"))
    assert MIGRATION.name in ledger["migrations"], (
        f"{MIGRATION.name} 未登记进 migration_fingerprints.json；"
        "请跑 python3 tests/unit_ci_workflows/test_migration_immutability.py --write-ledger"
    )


def test_bootstrap_schema_matches_v273_terminal_state():
    schema = _schema_sql()
    assert "ON processing_set_part_tokens (tenant_id, order_item_id)\n    WHERE deleted = 0 AND piece_kind = 'part'" in schema
    assert "ON processing_set_part_tokens (tenant_id, order_item_id, option_name)\n    WHERE deleted = 0 AND piece_kind = 'option'" in schema
    assert "uk_finished_goods_set_part_in_stock" not in schema
    assert "uk_finished_goods_part_in_stock" in schema
    assert "CREATE INDEX IF NOT EXISTS idx_quality_inspections_piece" not in schema
    assert "ON rework_orders (tenant_id, order_item_id)\n    WHERE source = 'worker'" in schema
