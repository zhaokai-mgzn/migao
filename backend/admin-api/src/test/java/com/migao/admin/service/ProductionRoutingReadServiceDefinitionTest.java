// case_ids: PG-020, PG-039
package com.migao.admin.service;

import com.migao.admin.mapper.ProcessingItemMapper;
import com.migao.admin.mapper.ProductionOperationPositionMapper;
import com.migao.admin.mapper.ProductionRouteRuleMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** 读面接线判据：生产装配下 {@code GET /operation-positions} 必须走定义真值源，不读旧矩阵。 */
@ExtendWith(MockitoExtension.class)
@DisplayName("ProductionRoutingReadService 定义源接线")
class ProductionRoutingReadServiceDefinitionTest {

    private static final Long TENANT = 1L;

    @Mock
    private ProductionOperationPositionMapper positionMapper;
    @Mock
    private ProductionRouteRuleMapper ruleMapper;
    @Mock
    private ProductionOperationQueryService queryService;
    @Mock
    private ProcessingItemMapper itemMapper;
    @Mock
    private ProductionOperationDefinitionService definitionService;

    @Test
    @DisplayName("operationPositions 一旦装配定义源，就不再读旧部位价目表")
    void operationPositionsDelegatesToDefinitionsWhenWired() {
        ProductionRoutingReadService read = new ProductionRoutingReadService(
                positionMapper, ruleMapper, queryService, itemMapper);
        ReflectionTestUtils.setField(read, "productionOperationDefinitionService", definitionService);
        List<Map<String, Object>> rows = List.of(Map.of("id", "d1", "operation", "精裁", "unit_price", "0.40"));
        when(definitionService.operationPositions(TENANT)).thenReturn(rows);

        assertThat(read.operationPositions(TENANT)).isEqualTo(rows);
        verifyNoInteractions(positionMapper);
    }
}
