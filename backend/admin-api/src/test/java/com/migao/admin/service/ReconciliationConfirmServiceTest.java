// case_ids: FN-007
package com.migao.admin.service;

import com.migao.admin.dto.ReconciliationConfirmResult;
import com.migao.admin.entity.Order;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@DisplayName("#10465 应收对账后批量确认收款")
class ReconciliationConfirmServiceTest {

    @Mock private OrderMapper orderMapper;
    @Mock private OrderPaymentService orderPaymentService;

    @InjectMocks
    private ReconciliationConfirmService service;

    @Test
    @DisplayName("逐单独立：待付款单确认成功；非待付款 / 跨租户 / 不存在各自失败并带原因")
    void confirmsPendingAndReportsPerOrderFailures() {
        when(orderMapper.selectById("ok")).thenReturn(Order.builder()
                .id("ok").tenantId(1L).orderNo("MG-OK").status("pending").build());
        when(orderMapper.selectById("done")).thenReturn(Order.builder()
                .id("done").tenantId(1L).orderNo("MG-DONE").status("confirmed").build());
        when(orderMapper.selectById("other-tenant")).thenReturn(Order.builder()
                .id("other-tenant").tenantId(2L).orderNo("MG-X").status("pending").build());
        when(orderMapper.selectById("missing")).thenReturn(null);

        ReconciliationConfirmResult result = service.confirm(
                List.of("ok", "ok", "done", "other-tenant", "missing"), 1L);

        assertThat(result.getSuccessCount()).isEqualTo(1);
        assertThat(result.getFailedCount()).isEqualTo(3);
        assertThat(result.getFailures()).extracting(ReconciliationConfirmResult.Failure::getReason)
                .anyMatch(r -> r.contains("待付款"))
                .anyMatch(r -> r.contains("不存在"));
        verify(orderPaymentService).confirmPayment("ok", null, null);
        verify(orderPaymentService, never()).confirmPayment("done", null, null);
        verify(orderPaymentService, never()).confirmPayment("other-tenant", null, null);
    }

    @Test
    @DisplayName("某单确认收款抛业务异常 ⇒ 记失败原因，不中断其它单")
    void businessFailureIsCollected() {
        when(orderMapper.selectById("a")).thenReturn(Order.builder()
                .id("a").tenantId(1L).orderNo("MG-A").status("pending").build());
        when(orderMapper.selectById("b")).thenReturn(Order.builder()
                .id("b").tenantId(1L).orderNo("MG-B").status("pending").build());
        doThrow(BusinessException.validationError("库存不足")).when(orderPaymentService).confirmPayment("a", null, null);

        ReconciliationConfirmResult result = service.confirm(List.of("a", "b"), 1L);

        assertThat(result.getSuccessCount()).isEqualTo(1);
        assertThat(result.getFailedCount()).isEqualTo(1);
        assertThat(result.getFailures().get(0).getReason()).contains("库存不足");
        verify(orderPaymentService).confirmPayment("b", null, null);
    }
}
