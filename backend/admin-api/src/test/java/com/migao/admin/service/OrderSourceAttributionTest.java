// case_ids: OR-014
package com.migao.admin.service;

import com.migao.admin.entity.Order;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 订单来源归因（V228，issue #9690，父单 #9682）：
 * Agent 路径带来源会话（请求头 {@code X-Source-Session-Id}）⇒ {@code source='ai'} +
 * {@code source_session_id}；表单 / 老客户端 / 无会话 ⇒ 两列都不写（NULL = 未采集，不猜）。
 */
class OrderSourceAttributionTest {

    @Test
    @DisplayName("Agent 带会话 ⇒ source=ai + sourceSessionId（去空白）")
    void agentWithSessionIsAttributed() {
        Order order = new Order();

        OrderCreationService.applySourceAttribution(order, "  sess-1  ");

        assertThat(order.getSource()).isEqualTo("ai");
        assertThat(order.getSourceSessionId()).isEqualTo("sess-1");
    }

    @Test
    @DisplayName("无会话 ⇒ 两列都不写（NULL = 未采集）")
    void withoutSessionIsUncollected() {
        Order order = new Order();

        OrderCreationService.applySourceAttribution(order, null);

        assertThat(order.getSource()).isNull();
        assertThat(order.getSourceSessionId()).isNull();
    }

    @Test
    @DisplayName("空串 / 空白 ⇒ 两列都不写（不把空串写成来源）")
    void blankSessionIsUncollected() {
        Order order = new Order();

        OrderCreationService.applySourceAttribution(order, "   ");

        assertThat(order.getSource()).isNull();
        assertThat(order.getSourceSessionId()).isNull();
    }
}
