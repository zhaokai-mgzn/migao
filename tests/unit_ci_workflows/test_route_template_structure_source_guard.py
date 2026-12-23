# case_ids: PG-020, PG-039
"""P2b 路线模板结构 / processing_items.craft_id 接线守卫（V253，issue #10207）。

运行面必须优先读子表投影，旧 JSONB 只作兼容 fallback；三个路线写面与种子必须同步子表；
加工项写面必须把 craft_hint 解析成 craft_id；迁移保持 expand-only（旧 JSONB / craft_hint 不改）。
"""
from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
JAVA = REPO / "backend/admin-api/src/main/java/com/migao/admin/service"


def _src(name: str) -> str:
    return (JAVA / name).read_text(encoding="utf-8")


def test_route_template_reads_use_relation_projection_first():
    query = _src("ProductionOperationQueryService.java")
    assert "productionRouteTemplateStructureService.activeTemplates(tenantId)" in query
    first = query.index("productionRouteTemplateStructureService.activeTemplates(tenantId)")
    fallback = query.index("productionRouteTemplateMapper.selectList", first)
    assert fallback > first, "路线模板读面必须先走子表投影，旧 JSONB selectList 只能在 fallback 分支"


def test_every_route_template_write_and_seed_syncs_children():
    routing = _src("ProductionRoutingCommandService.java")
    seed = _src("ProductionSeedTemplateService.java")
    assert routing.count("productionRouteTemplateStructureService.sync(tenantId)") >= 3, \
        "createRouting / updateRouting / deleteRouting 都必须同步子表"
    assert "productionRouteTemplateStructureService.sync(tenantId)" in seed, \
        "新租户种子落模板后必须同步子表"


def test_structure_service_uses_definition_ids_and_fails_closed():
    src = _src("ProductionRouteTemplateLinksService.java")
    assert "defsByName.get(name)" in src
    assert "route_template_operations" not in src, "SQL 只在 mapper 里"
    assert "insertOperationIgnoreConflict" in src
    assert "activeTemplates(Long tenantId)" in src
    assert "IllegalStateException" in src


def test_processing_item_write_resolves_craft_id():
    src = _src("ProcessingItemService.java")
    assert "resolveCraftId(tenantId, item.getCraftHint())" in src
    assert "ProductionCraft::getName" in src
    assert "item.setCraftId" in src


def test_v253_migration_is_expand_only_and_schema_has_children():
    migration = (REPO / "backend/admin-api/src/main/resources/db/migration"
                 / "V253__normalize_route_template_links.sql").read_text(encoding="utf-8")
    schema = (REPO / "backend/admin-api/src/main/resources/db/init/schema.sql").read_text(encoding="utf-8")
    for table in ("production_route_template_operations", "production_route_template_positions"):
        assert table in migration and table in schema
    assert "processing_items ADD COLUMN IF NOT EXISTS craft_id" in schema
    stripped = re.sub(r"--[^\n]*", "", migration)
    assert not re.search(r"\b(?:UPDATE|DELETE\s+FROM|ALTER\s+TABLE)\s+production_route_templates\b",
                         stripped, re.I)
    assert "RAISE EXCEPTION" in stripped
    assert "seq" not in stripped.lower() and "priority" not in stripped.lower()
