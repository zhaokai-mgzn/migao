package com.migao.admin.controller.agent;

// case_ids: OR-001, OR-016

import com.migao.admin.controller.BaseControllerTest;
import com.migao.admin.dto.OrderDetailResponse;
import com.migao.admin.dto.OrderFunnelResponse;
import com.migao.admin.dto.OrderFunnelThresholds;
import com.migao.admin.dto.OrderSessionStageResponse;
import com.migao.admin.dto.agent.AgentOrderCreateRequest;
import com.migao.admin.dto.agent.AgentOrderUpdateRequest;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.service.OrderAgentFacade;
import com.migao.admin.service.OrderCreationService;
import com.migao.admin.service.OrderFunnelService;
import com.migao.admin.service.OrderSessionEventService;
import com.migao.admin.service.OrderQueryService;
import com.migao.admin.service.OrderSharedParts;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Agent 下单端点的幂等键入口契约（issue #4037，F19）。
 *
 * <p>锁两条（都能红）：</p>
 * <ol>
 *   <li>请求头 {@code X-Client-Request-Id} 必须**原样透传**到
 *       {@link AgentOrderCreateRequest#getClientRequestId()}（否则服务层无从去重）；</li>
 *   <li>幂等键**只认请求头**：请求体里的同名 JSON 字段一律忽略
 *       （DTO 上 {@code @JsonIgnore}）—— 否则调用方可自选键绕过「同键只执行一次」；</li>
 *   <li>缺省请求头 ⇒ 不报错、照常下单（向后兼容未升级的 ai-agent）。</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("Agent 下单幂等键入口契约（issue #4037）")
class AgentOrderControllerTest extends BaseControllerTest {

    private static final String URL = "/api/admin/agent/orders";

    /**
     * 建单 / 改单共用的共享部件实现点（issue #8681，P2-1e 第八批）：门面的两个 Agent 转发已退休 ⇒
     * 本类不再经它调用业务入口，它只作为两个实现点入口的**第三参**出现在调用里。
     */
    @Mock
    private OrderSharedParts orderSharedParts;
    /** 建单实现点（issue #8681，P2-1e 第八批）：{@code POST /agent/orders} 直连它 */
    @Mock
    private OrderCreationService orderCreationService;
    /** 改单实现点（issue #8681，P2-1e 第八批）：{@code PATCH /agent/orders/{id}} 直连它 */
    @Mock
    private OrderAgentFacade orderAgentFacade;
    /** 单号解析的实现点（issue #8681，P2-1e）：`/resolve` 直接依赖新服务，门面转发已删除。 */
    @Mock
    private OrderQueryService orderQueryService;
    @Mock
    private UserMapper userMapper;
    /** 下单漏斗只读聚合（issue #9692）：GET /funnel */
    @Mock
    private OrderFunnelService orderFunnelService;
    /** 订单会话事件（V230，issue #9710）：建单成功落 created。 */
    @Mock
    private OrderSessionEventService orderSessionEventService;

    @InjectMocks
    private AgentOrderController controller;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        // 注：BaseControllerTest 的 @BeforeEach（TenantContext + SecurityContext）由 JUnit 自动继承执行，
        // 无需（也无法：跨包不可见）显式调用 super.baseSetUp()
        mockMvc = buildMockMvc(controller);
        OrderDetailResponse detail = new OrderDetailResponse();
        detail.setId("order-1");
        detail.setOrderNo("ORD-1");
        when(orderCreationService.createOrderForAgent(any(AgentOrderCreateRequest.class), eq(TEST_TENANT_ID), eq(orderSharedParts), any()))
                .thenReturn(detail);
    }

    @Test
    @DisplayName("请求头 X-Client-Request-Id 透传到 DTO（服务层据此去重）")
    void headerIsPassedIntoRequest() throws Exception {
        mockMvc.perform(post(URL)
                        .header("X-Client-Request-Id", "req-key-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body(false)))
                .andExpect(status().isOk());

        ArgumentCaptor<AgentOrderCreateRequest> captor =
                ArgumentCaptor.forClass(AgentOrderCreateRequest.class);
        verify(orderCreationService).createOrderForAgent(captor.capture(), eq(TEST_TENANT_ID), eq(orderSharedParts), isNull());
        assertThat(captor.getValue().getClientRequestId()).isEqualTo("req-key-1");
    }

    @Test
    @DisplayName("带 X-Source-Session-Id 的建单落 created 事件（V230，issue #9710）")
    void sourceSessionRecordsCreatedEvent() throws Exception {
        mockMvc.perform(post(URL)
                        .header("X-Source-Session-Id", "sess-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body(false)))
                .andExpect(status().isOk());

        verify(orderSessionEventService).record(TEST_TENANT_ID, "sess-1", "created", "ORD-1");
    }

    @Test
    @DisplayName("请求体里的 clientRequestId 被忽略（幂等键只认请求头，防伪造）")
    void bodyCannotForgeKey() throws Exception {
        mockMvc.perform(post(URL)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body(true)))
                .andExpect(status().isOk());

        ArgumentCaptor<AgentOrderCreateRequest> captor =
                ArgumentCaptor.forClass(AgentOrderCreateRequest.class);
        verify(orderCreationService).createOrderForAgent(captor.capture(), eq(TEST_TENANT_ID), eq(orderSharedParts), isNull());
        assertThat(captor.getValue().getClientRequestId()).isNull();
    }

    @Test
    @DisplayName("无请求头（老调用方）：不报错、照常下单，键为 null")
    void absentHeaderStillCreatesOrder() throws Exception {
        mockMvc.perform(post(URL)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body(false)))
                .andExpect(status().isOk());

        ArgumentCaptor<AgentOrderCreateRequest> captor =
                ArgumentCaptor.forClass(AgentOrderCreateRequest.class);
        verify(orderCreationService).createOrderForAgent(captor.capture(), eq(TEST_TENANT_ID), eq(orderSharedParts), isNull());
        assertThat(captor.getValue().getClientRequestId()).isNull();
    }

    @Test
    @DisplayName("请求头 X-Source-Session-Id 透传到服务层（订单↔会话归因，V228）")
    void sourceSessionHeaderIsPassedIntoService() throws Exception {
        mockMvc.perform(post(URL)
                        .header(AgentOrderController.SOURCE_SESSION_HEADER, "sess-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body(false)))
                .andExpect(status().isOk());

        verify(orderCreationService).createOrderForAgent(any(AgentOrderCreateRequest.class), eq(TEST_TENANT_ID),
                eq(orderSharedParts), eq("sess-1"));
    }

    @Test
    @DisplayName("GET /funnel?days=30 返回漏斗读数（issue #9692）")
    void funnelReturnsStats() throws Exception {
        when(orderFunnelService.funnel(eq(TEST_TENANT_ID), eq(30)))
                .thenReturn(OrderFunnelResponse.builder()
                        .days(30).sessions(100).aiOrders(20).aiPaidOrders(5)
                        .humanSessions(10).unattributedOrders(70)
                        .aiOrderRate(0.2).aiPaidRate(0.25).build());

        mockMvc.perform(get(URL + "/funnel").param("days", "30"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.days").value(30))
                .andExpect(jsonPath("$.data.aiOrders").value(20))
                .andExpect(jsonPath("$.data.aiOrderRate").value(0.2));
    }

    @Test
    @DisplayName("GET /funnel/sessions?days=7 返回每会话阶段（issue #9708）")
    void funnelSessionsReturnsStages() throws Exception {
        when(orderFunnelService.sessions(eq(TEST_TENANT_ID), eq(7), isNull()))
                .thenReturn(List.of(OrderSessionStageResponse.builder()
                        .sessionId("s-1").stage("paid").orderNo("PO-1").humanHandoff(false).build()));

        mockMvc.perform(get(URL + "/funnel/sessions").param("days", "7"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].sessionId").value("s-1"))
                .andExpect(jsonPath("$.data[0].stage").value("paid"));
    }

    @Test
    @DisplayName("PUT /funnel/gates 保存企业门槛（issue #9700）")
    void updateFunnelGates() throws Exception {
        when(orderFunnelService.updateThresholds(eq(TEST_TENANT_ID), any()))
                .thenReturn(OrderFunnelThresholds.builder()
                        .sessions(150).aiOrderRate(0.3).aiPaidRate(0.5).enabled(false).build());

        mockMvc.perform(put(URL + "/funnel/gates")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sessions\":150,\"aiOrderRate\":0.3,\"aiPaidRate\":0.5}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.sessions").value(150))
                .andExpect(jsonPath("$.data.aiOrderRate").value(0.3));
    }

    @Test
    @DisplayName("PUT /funnel/enabled 开闸/关闸（issue #9702）")
    void updateFunnelEnabled() throws Exception {
        when(orderFunnelService.updateEnabled(eq(TEST_TENANT_ID), any()))
                .thenReturn(OrderFunnelThresholds.builder()
                        .sessions(100).aiOrderRate(0.2).aiPaidRate(0.4).enabled(true).build());

        mockMvc.perform(put(URL + "/funnel/enabled")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"enabled\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.enabled").value(true));
    }

    /*
     * 取消链路落 cancelled 事件（V230，issue #9710 的第二个写点）。
     *
     * 判据形状：**事实发生之后**才写（controller 在门面事务返回后调用），且归因只认订单的
     * `orders.source_session_id`（V228）—— 事件表不接收客户端自报的会话 id，空会话由
     * `OrderSessionEventService.record` 内部跳过（不阻断取消）。
     */

    @Test
    @DisplayName("cancel action ⇒ 落 cancelled 事件（归因由事件服务按订单行解析）")
    void cancelRecordsCancelledEvent() throws Exception {
        when(orderAgentFacade.updateOrderForAgent(eq("ORD-1"), any(AgentOrderUpdateRequest.class), eq(TEST_TENANT_ID)))
                .thenReturn(cancelledDetail());

        mockMvc.perform(patch(URL + "/ORD-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"cancel\",\"cancelReason\":\"客户改主意\"}"))
                .andExpect(status().isOk());

        verify(orderSessionEventService).recordCancellation(TEST_TENANT_ID, "order-1", "ORD-1");
    }

    @Test
    @DisplayName("update_status → cancelled 也是取消链路 ⇒ 同样落 cancelled 事件")
    void updateStatusToCancelledRecordsEvent() throws Exception {
        when(orderAgentFacade.updateOrderForAgent(eq("ORD-1"), any(AgentOrderUpdateRequest.class), eq(TEST_TENANT_ID)))
                .thenReturn(cancelledDetail());

        mockMvc.perform(patch(URL + "/ORD-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"update_status\",\"status\":\"cancelled\"}"))
                .andExpect(status().isOk());

        verify(orderSessionEventService).recordCancellation(TEST_TENANT_ID, "order-1", "ORD-1");
    }

    @Test
    @DisplayName("非取消 action（确认收款）不写 cancelled 事件")
    void nonCancelActionDoesNotRecordEvent() throws Exception {
        OrderDetailResponse detail = new OrderDetailResponse();
        detail.setId("order-1");
        detail.setOrderNo("ORD-1");
        detail.setStatus("confirmed");
        when(orderAgentFacade.updateOrderForAgent(eq("ORD-1"), any(AgentOrderUpdateRequest.class), eq(TEST_TENANT_ID)))
                .thenReturn(detail);

        mockMvc.perform(patch(URL + "/ORD-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"confirm_payment\"}"))
                .andExpect(status().isOk());

        verify(orderSessionEventService, never()).recordCancellation(any(), any(), any());
    }

    private static OrderDetailResponse cancelledDetail() {
        OrderDetailResponse detail = new OrderDetailResponse();
        detail.setId("order-1");
        detail.setOrderNo("ORD-1");
        detail.setStatus("cancelled");
        return detail;
    }

    /**
     * 合法下单请求体；{@code withBodyKey} 时额外塞一个 body 里的 clientRequestId（应被忽略）。
     *
     * <p>{@code subtotal} 一并给出（issue #4089 收敛后共享类型 {@code @NotNull} —— 收敛前
     * agent 侧 DTO 可选）。本类锁的是**幂等键入口**语义，subtotal 给一个不干扰该断言的自洽值。</p>
     */
    private static String body(boolean withBodyKey) {
        return """
                {
                  "customerName": "张三",
                  "customerPhone": "13800001111",
                  "customerAddress": "上海市浦东新区",
                  "clientRequestId": %s,
                  "items": [
                    {"productName": "遮光窗帘", "quantity": 2, "unitPrice": 150, "subtotal": 300}
                  ]
                }
                """.formatted(withBodyKey ? "\"body-forged-key\"" : "null");
    }
}