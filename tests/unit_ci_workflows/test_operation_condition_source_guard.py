# case_ids: PG-020, PG-039
"""P2a 条件 / 特殊选项真值源接线守卫（V252，issue #10206）。

防的形态：新表建好了，但运行面还偷偷读旧 `production_route_rules.customer_unit_price` / 旧条件名称；
或旧写面改了规则却忘了同步条件（旧表新表两份真相）。这是源码级守卫，真库语义由
`test_operation_conditions_migration.py` 与 Java 真库/单测承担。
"""
from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
JAVA = REPO / "backend/admin-api/src/main/java/com/migao/admin/service"


def _src(name: str) -> str:
    return (JAVA / name).read_text(encoding="utf-8")


def _comma_quoted_values(block: str, quote: str) -> list[str]:
    """常量清单里的字符串字面量：按逗号切分、逐项校验引号；不复用「按引号扫原文」的正则口径。"""
    values: list[str] = []
    for part in block.replace("\r", "\n").replace("\n", " ").split(","):
        token = part.strip()
        if len(token) >= 2 and token.startswith(quote) and token.endswith(quote):
            values.append(token[1:-1])
    return values


def test_runtime_route_reads_use_condition_projection_first():
    query = _src("ProductionOperationQueryService.java")
    read = _src("ProductionRoutingReadService.java")
    calc = _src("ProcessingFeeCalculator.java")
    for name, src, marker in [
        ("ProductionOperationQueryService", query, "return productionRouteConditionService.legacyRules(tenantId);"),
        ("ProductionRoutingReadService", read, "productionRouteConditionService.legacyRules(tenantId)"),
        ("ProcessingFeeCalculator", calc, "return productionRouteConditionService.optionPrices(tenantId);"),
    ]:
        assert marker in src, f"{name} 的运行面读必须切到 P2a 真值源"
        first = src.index(marker)
        legacy = src.find("routeRuleMapper.selectList", first)
        # 同文件里的兼容 fallback 必须在 marker 之后（真值源分支先返回）
        assert legacy == -1 or legacy > first, \
            f"{name} 不得在真值源之前读旧 routeRuleMapper"


def test_every_legacy_write_hook_syncs_conditions_inside_the_same_flow():
    routing = _src("ProductionRoutingCommandService.java")
    seed = _src("ProductionSeedTemplateService.java")
    op_command = _src("ProductionOperationCommandService.java")
    assert routing.count("productionRouteConditionService.sync(tenantId)") >= 3, \
        "createRouteRule / deleteRouteRule / updateRuleCustomerUnitPrice 都必须同步条件"
    assert "productionRouteConditionService.sync(tenantId)" in seed, \
        "新租户种子落规则后必须同步条件/特殊选项"
    assert "productionRouteConditionService.sync(tenantId)" in op_command, \
        "删工序级联软删规则后必须同步条件"


def test_condition_service_projects_ids_and_keeps_legacy_fallback_surface():
    src = _src("ProductionRouteConditionService.java")
    assert "ProductionOperationCondition::getCraftId" in src
    assert "ProductionOperationCondition::getSpecialOptionId" in src
    assert "ProductionOperationCondition::getProcessingItemId" in src
    assert "specialOptionId(tenantId" in src
    assert "legacyRules(Long tenantId)" in src
    assert "optionPrices(Long tenantId)" in src
    assert "customerUnitPrice" in src
    # factor 档已无消费者（#4589）不进入条件/选项映射；同步必须显式处理而不是悄悄保留
    assert 'LEGACY_TRIGGER_OPTION.equals(rule.getTriggerKind())' in src
    assert "factor" not in src.split("public void sync(Long tenantId)")[1].split("legacyRules(Long tenantId)")[0], \
        "sync 文档/实现不得再把 factor 计件系数档映射成条件"


def test_v252_migration_and_schema_both_carry_condition_truth_tables():
    migration = (REPO / "backend/admin-api/src/main/resources/db/migration"
                 / "V252__expand_operation_conditions_special_options.sql").read_text(encoding="utf-8")
    schema = (REPO / "backend/admin-api/src/main/resources/db/init/schema.sql").read_text(encoding="utf-8")
    for table in ("production_operation_conditions", "production_special_options"):
        assert table in migration and table in schema
    assert "production_route_rules" in migration and "INSERT INTO production_operation_conditions" in migration
    assert "ON CONFLICT (id) DO NOTHING" in migration
    assert "RAISE EXCEPTION" in migration
    # 旧表只读（expand-only）：不得出现写旧表的语句
    stripped = re.sub(r"--[^\n]*", "", migration)
    assert not re.search(r"\b(?:UPDATE|DELETE\s+FROM|ALTER\s+TABLE)\s+production_route_rules\b", stripped, re.I)


def test_v257_special_option_management_columns_and_builtin_catalog_match_frontend():
    """V258 / issue #10393：配置列、内置 19 项目录、默认专属水洗唛口径与开租补齐三源一致。"""
    migration = (REPO / "backend/admin-api/src/main/resources/db/migration"
                 / "V258__manage_special_options.sql").read_text(encoding="utf-8")
    schema = (REPO / "backend/admin-api/src/main/resources/db/init/schema.sql").read_text(encoding="utf-8")
    service = (REPO / "backend/admin-api/src/main/java/com/migao/admin/service"
               / "ProductionOptionCatalogService.java").read_text(encoding="utf-8")
    frontend = (REPO / "frontend/admin-web/src/lib/order-craft-fields.ts").read_text(encoding="utf-8")
    registration = (REPO / "backend/admin-api/src/main/java/com/migao/admin/service"
                    / "RegistrationService.java").read_text(encoding="utf-8")
    routing = (REPO / "backend/admin-api/src/main/java/com/migao/admin/service"
               / "ProductionRouteConditionService.java").read_text(encoding="utf-8")

    for column in ("order_enabled", "wash_label_print"):
        assert column in migration and column in schema, f"V258 与 schema.sql 都要有 {column}"
    assert "ensureBuiltinCatalog" in registration, "新租户开租必须补齐特殊选项目录"
    assert "ProductionOptionCatalogService.defaultWashLabelPrint(entry.getKey())" in routing, \
        "旧写面首次同步特殊选项时也要落默认专属水洗唛口径"

    java_block = re.search(r"BUILTIN_OPTION_NAMES\s*=\s*List\.of\((.*?)\);", service, re.S)
    assert java_block, "ProductionOptionCatalogService 必须维护内置 19 项 join key 清单"
    java_names = _comma_quoted_values(java_block.group(1), '"')
    front_block = re.search(r"export const SPECIAL_OPTIONS\s*=\s*\[(.*?)\]\s*as const", frontend, re.S)
    assert front_block, "前端 SPECIAL_OPTIONS 清单必须可读"
    front_names = _comma_quoted_values(front_block.group(1), "'")
    assert java_names == front_names, "Java 内置目录与前端 join key 词表必须逐字同序"
    assert len(java_names) == 19
    for name in java_names:
        assert f"('{name}')" in migration, f"V258 缺少内置特殊选项「{name}」的历史租户补齐"
    for name in ("余料带回-布", "余料带回-纱", "布绑带", "纱绑带"):
        assert name in migration
    assert "wash_label_print = TRUE" in migration
