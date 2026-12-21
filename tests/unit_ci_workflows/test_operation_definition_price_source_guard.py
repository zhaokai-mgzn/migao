# case_ids: PG-020, PG-039
"""配置读面 / 改写面的**定义真值源接线**类级守卫（issue #10181，P1b）。

## 为什么不是只测一个方法

P1b 把「工序目录 / 单价 / 实例化取价」从旧矩阵/旧工序库行切到
`production_operation_definitions`，但保留了旧表作为**执行兼容镜像**。最大回退形态是：
某条读面 / 写面**忘了接定义源**，或又直接读旧 `production_operation_positions` —— 它不会报错，
只会在界面上继续显示旧价 / 残留行（正是 #10160 的可见形态）。本文件用源码级接线判据把
「哪些类必须持有 / 调用定义源」钉住，并禁止新定义服务依赖旧矩阵 mapper。

（只查**存在性 + 顺序**，不查实现细节；行为判据在
`ProductionOperationDefinitionServiceTest` 与 `ProductionRoutingReadServiceDefinitionTest`。）
"""
from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
JAVA = REPO / "backend/admin-api/src/main/java/com/migao/admin"

# (文件, 必须存在的接线片段集)
WIRING = {
    "service/ProductionOperationDefinitionService.java": (
        "production_operation_definitions",
        "definitionMapper",
        "ProductionOperationDefinitionVersion",
    ),
    "service/ProductionRoutingReadService.java": (
        "productionOperationDefinitionService.operationPositions(tenantId)",
    ),
    "service/ProcessingPositionPayloadBuilder.java": (
        "operationDefinitionService.priceRows(tenantId)",
    ),
    "service/ProductionInstanceRepricingService.java": (
        "operationDefinitionService.priceRows(tenantId)",
    ),
    "service/ProductionSeedTemplateService.java": (
        "operationDefinitionService.ensureDefinitions(tenantId)",
    ),
    "service/ConfigReadinessService.java": (
        "productionOperationDefinitionService.catalog(tenantId, false)",
    ),
    "controller/ProductionController.java": (
        "private ProductionOperationDefinitionService productionOperationDefinitionService;",
        "productionOperationDefinitionService.catalog(",
        "productionOperationDefinitionService.create(",
        "productionOperationDefinitionService.update(",
        "productionOperationDefinitionService.delete(",
        "productionOperationDefinitionService.updatePrice(",
    ),
}


def _read(rel: str) -> str:
    return (JAVA / rel).read_text(encoding="utf-8")


def test_every_config_wiring_site_uses_definition_source():
    problems = []
    for rel, anchors in WIRING.items():
        src = _read(rel)
        for anchor in anchors:
            if anchor not in src:
                problems.append(f"{rel}: 缺 `{anchor}`")
    assert not problems, (
        "定义真值源接线缺失（新读面/写面可能退回旧矩阵或旧工序库行）：\n  "
        + "\n  ".join(problems)
    )


def test_definition_service_does_not_inject_legacy_matrix_mapper():
    src = _read("service/ProductionOperationDefinitionService.java")
    assert "ProductionOperationPositionMapper" not in src, (
        "定义服务又直接依赖旧矩阵 mapper —— 取价会重新分叉；旧矩阵只应留在兼容镜像 / "
        "迁移回填路径里"
    )


def test_legacy_price_readers_are_not_the_production_runtime_route():
    """旧矩阵读面只能作为「字段未注入时的单测兼容分支」，不能成为默认分支。"""
    for rel in ("service/ProcessingPositionPayloadBuilder.java",
                "service/ProductionInstanceRepricingService.java"):
        src = _read(rel)
        assert "operationDefinitionService != null" in src, f"{rel}: 缺定义源优先分支"
        # 定义源分支必须出现在旧读面之前（源码顺序即运行时分支顺序）
        assert src.index("operationDefinitionService.priceRows(tenantId)") < src.index(
            "productionOperationQueryService.operationPositions(tenantId)"), (
            f"{rel}: 旧矩阵读面排在定义源之前"
        )


def _mapping_of(sql: str) -> dict:
    blocks = re.findall(
        r"VALUES\n(.*?)\n\s*\) AS m\(variant, logical_name\)", sql, flags=re.S)
    assert blocks, "未找到内联逻辑名映射块"
    maps = [dict(re.findall(r"\('([^']+)', '([^']+)'\)", b)) for b in blocks]
    assert all(m == maps[0] for m in maps), "同一迁移内两处映射不一致"
    return maps[0]


def test_v251_resync_mapping_matches_v249_and_java_truth_source():
    migration = REPO / "backend/admin-api/src/main/resources/db/migration"
    java = (JAVA / "service/ProductionOperationQueryService.java").read_text(encoding="utf-8")
    pairs = dict(re.findall(
        r'names\.put\("([^"]+)",\s*"([^"]+)"\);',
        java[java.index("private static Map<String, String> logicalNamePairs()"):]))
    sheer = dict(re.findall(
        r'out\.put\("([^"]+)",\s*"([^"]+)"\);',
        java[java.index("private static Map<String, String> withSheerVariants("):]))
    expected = {**pairs, **sheer}
    v249 = _mapping_of((migration / "V249__expand_operation_definitions.sql").read_text(encoding="utf-8"))
    v250 = _mapping_of((migration / "V251__resync_operation_definitions.sql").read_text(encoding="utf-8"))
    assert v249 == expected and v250 == expected
