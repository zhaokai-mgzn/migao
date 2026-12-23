package com.migao.admin.service;

// case_ids: OR-001

import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderSessionEvent;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.OrderSessionEventMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 订单会话事件写入（V230，issue #9710）：空会话跳过、字段落全、失败不穿透。 */
@ExtendWith(MockitoExtension.class)
class OrderSessionEventServiceTest {

    private static final long TENANT = 7L;

    @Mock
    private OrderSessionEventMapper orderSessionEventMapper;
    /** 取消事件的归因读路（V228）。 */
    @Mock
    private OrderMapper orderMapper;
    @InjectMocks
    private OrderSessionEventService service;

    @Test
    @DisplayName("无会话（B 端/后台建单）⇒ 不写事件")
    void skipsWithoutSession() {
        service.record(TENANT, null, "created", "PO-1");
        service.record(TENANT, "  ", "created", "PO-1");
        verify(orderSessionEventMapper, never()).insert(any(OrderSessionEvent.class));
    }

    @Test
    @DisplayName("有会话 ⇒ 落 tenant/session/stage/orderNo，事件 ID 32 位")
    void recordsEvent() {
        service.record(TENANT, " s-1 ", "created", "PO-1");

        ArgumentCaptor<OrderSessionEvent> captor = ArgumentCaptor.forClass(OrderSessionEvent.class);
        verify(orderSessionEventMapper).insert(captor.capture());
        OrderSessionEvent event = captor.getValue();
        assertThat(event.getId()).hasSize(32);
        assertThat(event.getTenantId()).isEqualTo(TENANT);
        assertThat(event.getSessionId()).isEqualTo("s-1");
        assertThat(event.getStage()).isEqualTo("created");
        assertThat(event.getOrderNo()).isEqualTo("PO-1");
    }

    @Test
    @DisplayName("写入失败不穿透（事件是旁路，不拖累已建单）")
    void insertFailureDoesNotThrow() {
        when(orderSessionEventMapper.insert(any(OrderSessionEvent.class))).thenThrow(new RuntimeException("db down"));
        assertThatCode(() -> service.record(TENANT, "s-1", "created", "PO-1"))
                .doesNotThrowAnyException();
    }

    @Test
    @DisplayName("取消事件（V230 第二写点）按订单行的 source_session_id 归因，字段落全")
    void cancellationUsesOrderSourceSession() {
        when(orderMapper.selectById("o-1")).thenReturn(Order.builder().sourceSessionId("s-1").build());

        service.recordCancellation(TENANT, "o-1", "PO-1");

        ArgumentCaptor<OrderSessionEvent> captor = ArgumentCaptor.forClass(OrderSessionEvent.class);
        verify(orderSessionEventMapper).insert(captor.capture());
        OrderSessionEvent event = captor.getValue();
        assertThat(event.getTenantId()).isEqualTo(TENANT);
        assertThat(event.getSessionId()).isEqualTo("s-1");
        assertThat(event.getStage()).isEqualTo("cancelled");
        assertThat(event.getOrderNo()).isEqualTo("PO-1");
    }

    @Test
    @DisplayName("无来源会话（B 端 / 表单建单）⇒ 取消事件不写，且不阻断")
    void cancellationWithoutSessionWritesNothing() {
        when(orderMapper.selectById("o-1")).thenReturn(Order.builder().build());

        service.recordCancellation(TENANT, "o-1", "PO-1");

        verify(orderSessionEventMapper, never()).insert(any(OrderSessionEvent.class));
    }

    @Test
    @DisplayName("订单查不到 / 空订单 id ⇒ 不写事件；空 id 不查库")
    void cancellationForUnknownOrderWritesNothing() {
        when(orderMapper.selectById("o-404")).thenReturn(null);

        service.recordCancellation(TENANT, "o-404", "PO-1");
        service.recordCancellation(TENANT, "   ", "PO-1");
        service.recordCancellation(TENANT, null, "PO-1");

        verify(orderMapper, never()).selectById("   ");
        verify(orderSessionEventMapper, never()).insert(any(OrderSessionEvent.class));
    }

    @Test
    @DisplayName("归因读失败不穿透（取消不受影响）")
    void attributionFailureDoesNotThrow() {
        when(orderMapper.selectById("o-1")).thenThrow(new RuntimeException("db down"));

        assertThatCode(() -> service.recordCancellation(TENANT, "o-1", "PO-1"))
                .doesNotThrowAnyException();
    }
}
