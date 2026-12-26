// case_ids: OR-083
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.Wrapper;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.time.BusinessClock;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/** 裁剪报工材料消耗标记（V261 / issue #10463）：把「什么时候算消耗」钉在可单测的一处。 */
@ExtendWith(MockitoExtension.class)
class ProductionMaterialConsumptionMarkerTest {

    @Mock
    private OrderItemMapper orderItemMapper;

    private final BusinessClock clock =
            new BusinessClock(Clock.fixed(Instant.parse("2026-12-24T01:00:00Z"), ZoneOffset.UTC));

    private ProcessingPositionOperation op(String name, String orderItemId) {
        return ProcessingPositionOperation.builder()
                .id("op-1").tenantId(1L).operationName(name).orderItemId(orderItemId).build();
    }

    @Test
    @DisplayName("裁剪/精裁 ⇒ 写 material_consumed_at（只填空值，带租户与业务时刻）")
    void cuttingOperatorsMarkMaterialConsumed() {
        for (String name : new String[]{"裁剪", "精裁-布"}) {
            ProductionMaterialConsumptionMarker.markIfCutting(
                    orderItemMapper, op(name, "item-1"), 1L, clock);
        }

        ArgumentCaptor<Wrapper> captor = ArgumentCaptor.forClass(Wrapper.class);
        verify(orderItemMapper, org.mockito.Mockito.times(2)).update(
                org.mockito.ArgumentMatchers.isNull(), captor.capture());
        UpdateWrapper<?> wrapper = (UpdateWrapper<?>) captor.getAllValues().get(0);
        assertThat(wrapper.getSqlSet()).contains("material_consumed_at");
        assertThat(wrapper.getSqlSegment()).contains("tenant_id").contains("material_consumed_at IS NULL");
        assertThat(wrapper.getParamNameValuePairs().values()).contains("item-1", 1L);
        assertThat(wrapper.getParamNameValuePairs().values().stream()
                .filter(OffsetDateTime.class::isInstance)
                .map(v -> ((OffsetDateTime) v).toInstant()))
                .containsExactly(Instant.parse("2026-12-24T01:00:00Z"));
    }

    @Test
    @DisplayName("非裁剪工序 / 无订单行 / 空参数 ⇒ 不写（不猜、不误记）")
    void nonCuttingOrMissingTargetIsSkipped() {
        ProductionMaterialConsumptionMarker.markIfCutting(
                orderItemMapper, op("装袋", "item-1"), 1L, clock);
        ProductionMaterialConsumptionMarker.markIfCutting(
                orderItemMapper, op("裁剪", null), 1L, clock);
        ProductionMaterialConsumptionMarker.markIfCutting(orderItemMapper, null, 1L, clock);
        ProductionMaterialConsumptionMarker.markIfCutting(null, op("裁剪", "item-1"), 1L, clock);

        verify(orderItemMapper, never()).update(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any());
    }
}
