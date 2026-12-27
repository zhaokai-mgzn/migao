# case_ids: OR-090
"""V270 / issue #10525：成品帘与专属件同套同部位可同时入库的补偿迁移守卫。

背景：V196/V197 的旧唯一索引按 order_item 唯一、不区分 piece_kind；若测试/存量库残留，
同一套同部位的 part 与 option 在 `claimPieceInStock` 的 ON CONFLICT DO NOTHING 处会冲突，
表现为 409 或 `finished_inbound_error`。V260 只重建自己名字的索引，没有 V245 式清理。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from unit_ci_workflows._migration_paths import find_migration  # noqa: E402

MIGRATION_NAME = "V270__repair_finished_goods_piece_unique_indexes.sql"
LEDGER = Path(__file__).resolve().parent / "migration_fingerprints.json"


def _sql() -> str:
    return find_migration(MIGRATION_NAME).read_text()


def test_migration_is_registered_and_cleans_piece_insensitive_order_item_indexes():
    sql = _sql()
    assert "pg_indexes" in sql
    assert "order_item_id" in sql
    assert "NOT ILIKE '%piece_kind%'" in sql
    assert "uk_finished_goods_legacy_item_in_stock" in sql
    assert "DROP INDEX IF EXISTS" in sql
    assert "uk_finished_goods_set_part_in_stock" in sql
    assert "uk_finished_goods_option_in_stock" in sql
    assert "RAISE EXCEPTION" in sql
    ledger = json.loads(LEDGER.read_text())
    assert MIGRATION_NAME in ledger["migrations"], (
        f"{MIGRATION_NAME} 未登记进 migration_fingerprints.json；"
        "请跑 python3 tests/unit_ci_workflows/test_migration_immutability.py --write-ledger"
    )


def test_bootstrap_schema_has_piece_aware_part_and_option_indexes():
    schema = (REPO / "backend/admin-api/src/main/resources/db/init/schema.sql").read_text()
    # V273 / issue #10643：件身份 = 商品行 + 件类型，唯一键不再含 set_id
    assert "uk_finished_goods_part_in_stock" in schema
    assert "uk_finished_goods_option_in_stock" in schema
    assert "uk_finished_goods_set_part_in_stock" not in schema
    assert "piece_kind = 'part'" in schema
    assert "piece_kind = 'option'" in schema
    assert "uk_finished_goods_order_item_in_stock" not in schema
