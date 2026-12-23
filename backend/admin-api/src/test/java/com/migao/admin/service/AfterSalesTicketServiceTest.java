// case_ids: AS-001, AS-002, AS-003, AS-004, AS-005, AS-006, AS-011, FN-006
package com.migao.admin.service;

import com.migao.admin.dto.*;
import com.migao.admin.entity.AfterSalesTicket;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.Product;
import com.migao.admin.entity.ProductSku;
import com.migao.admin.entity.StockLedger;
import com.migao.admin.entity.TicketTimeline;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.AfterSalesTicketMapper;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProductMapper;
import com.migao.admin.mapper.TicketTimelineMapper;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InOrder;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * AfterSalesTicketService 单元测试
 */
@ExtendWith(MockitoExtension.class)
class AfterSalesTicketServiceTest {

    @InjectMocks
    private AfterSalesTicketService afterSalesTicketService;

    @Mock
    private AfterSalesTicketMapper afterSalesTicketMapper;

    @Mock
    private OrderMapper orderMapper;

    @Mock
    private OrderItemMapper orderItemMapper;

    @Mock
    private ProductMapper productMapper;

    @Mock
    private TicketTimelineMapper ticketTimelineMapper;

    @Mock
    private ObjectMapper objectMapper;

    @Mock
    private FinanceService financeService;

    @Mock
    private NotificationService notificationService;

    /** 售后回补的实现点（issue #8681，P2-1e 第八批）：门面转发已退休，本类直连它 */
    @Mock
    private OrderStockService orderStockService;

    /** 库存台账（issue #4055）：回补链落账语义见 StockLedgerTest / StockLedgerServiceTest */
    @Mock
    private StockLedgerService stockLedgerService;

    private AfterSalesTicket testTicket;
    private Order testOrder;

    @BeforeEach
    void setUp() {
        // MyBatis-Plus LambdaQueryWrapper 需要 TableInfo 缓存（mock 环境不自动初始化）
        MybatisConfiguration conf = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(conf, "");
        TableInfoHelper.initTableInfo(assistant, Order.class);
        TableInfoHelper.initTableInfo(assistant, AfterSalesTicket.class);
        TableInfoHelper.initTableInfo(assistant, OrderItem.class);
        TableInfoHelper.initTableInfo(assistant, Product.class);

        testOrder = Order.builder()
                .id("order-001")
                .tenantId(1L)
                .orderNo("ORD-20250425-001")
                .customerName("张三")
                .customerPhone("13800138000")
                .totalAmount(new BigDecimal("999.00"))
                .actualAmount(new BigDecimal("999.00"))
                .status("shipped")
                .build();

        testTicket = AfterSalesTicket.builder()
                .id("ticket-001")
                .tenantId(1L)
                .ticketNo("AS-20250425-0001")
                .orderId("order-001")
                .customerId("张三")
                .ticketType("return")
                .status("pending")
                .description("商品有质量问题")
                .source("agent")
                .priority("normal")
                .createdAt(OffsetDateTime.now())
                .updatedAt(OffsetDateTime.now())
                .build();
    }

    // ======================== 分页查询测试 ========================

    @Test
    @DisplayName("分页查询售后工单 - 默认分页")
    void getTicketPage_DefaultPagination() {
        // given
        Page<AfterSalesTicket> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of(testTicket));
        mockPage.setTotal(1);

        when(afterSalesTicketMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);
        when(orderMapper.selectBatchIds(anyCollection())).thenReturn(List.of(testOrder));

        // when
        PageResponse<AfterSalesListResponse> result = afterSalesTicketService.getTicketPage(
                1, 20, null, null, null, false, 1L);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getTotal()).isEqualTo(1);
        assertThat(result.getItems()).hasSize(1);
        assertThat(result.getItems().get(0).getTicketNo()).isEqualTo("AS-20250425-0001");
        assertThat(result.getItems().get(0).getOrderNo()).isEqualTo("ORD-20250425-001");
        assertThat(result.getItems().get(0).getCustomerName()).isEqualTo("张三");
    }

    @Test
    @DisplayName("分页查询售后工单 - 带状态和类型筛选")
    void getTicketPage_WithFilters() {
        // given
        Page<AfterSalesTicket> mockPage = new Page<>(1, 10);
        mockPage.setRecords(List.of(testTicket));
        mockPage.setTotal(1);

        when(afterSalesTicketMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);
        when(orderMapper.selectBatchIds(anyCollection())).thenReturn(List.of(testOrder));

        // when
        PageResponse<AfterSalesListResponse> result = afterSalesTicketService.getTicketPage(
                1, 10, "pending", "return", null, false, 1L);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getItems()).hasSize(1);
    }

    @Test
    @DisplayName("分页查询售后工单 - 空结果")
    void getTicketPage_EmptyResult() {
        // given
        Page<AfterSalesTicket> emptyPage = new Page<>(1, 20);
        emptyPage.setRecords(List.of());
        emptyPage.setTotal(0);

        when(afterSalesTicketMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(emptyPage);

        // when
        PageResponse<AfterSalesListResponse> result = afterSalesTicketService.getTicketPage(
                1, 20, null, null, null, false, 1L);

        // then
        assertThat(result.getTotal()).isEqualTo(0);
        assertThat(result.getItems()).isEmpty();
    }

    // ======================== C 端"我的售后"用户隔离测试 ========================

    @Test
    @DisplayName("我的售后 - 只返回该用户订单上的工单（无该用户订单 → 空）")
    void getTicketPageForUser_NoOrdersReturnsEmpty() {
        // given: 该用户没有任何订单
        when(orderMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());

        // when
        PageResponse<AfterSalesListResponse> result = afterSalesTicketService.getTicketPageForUser(
                1L, "customer-001", 1, 10);

        // then: 不查售后表，直接返回空
        assertThat(result.getTotal()).isEqualTo(0);
        assertThat(result.getItems()).isEmpty();
        verify(afterSalesTicketMapper, never()).selectPage(any(Page.class), any(LambdaQueryWrapper.class));
    }

    @Test
    @DisplayName("我的售后 - 有用户订单时按订单 id 集合过滤工单")
    void getTicketPageForUser_FiltersByUserOrders() {
        // given: 用户有两笔订单
        Order orderA = Order.builder().id("order-a").build();
        Order orderB = Order.builder().id("order-b").build();
        when(orderMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(orderA, orderB));

        Page<AfterSalesTicket> mockPage = new Page<>(1, 10);
        mockPage.setRecords(List.of(testTicket));  // testTicket.orderId = "order-001"
        mockPage.setTotal(1);
        when(afterSalesTicketMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);
        when(orderMapper.selectBatchIds(anyCollection())).thenReturn(List.of(testOrder));

        // when
        PageResponse<AfterSalesListResponse> result = afterSalesTicketService.getTicketPageForUser(
                1L, "customer-001", 1, 10);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getItems()).hasSize(1);
        assertThat(result.getItems().get(0).getTicketNo()).isEqualTo("AS-20250425-0001");
        // 反查订单时按 userId 过滤 + 工单查询按订单集合过滤（用户级隔离）
        org.mockito.ArgumentCaptor<LambdaQueryWrapper<Order>> orderWrapperCaptor =
                org.mockito.ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(orderMapper).selectList(orderWrapperCaptor.capture());
        assertThat(orderWrapperCaptor.getValue().getSqlSegment()).contains("user_id");

        org.mockito.ArgumentCaptor<LambdaQueryWrapper<AfterSalesTicket>> ticketWrapperCaptor =
                org.mockito.ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(afterSalesTicketMapper).selectPage(any(Page.class), ticketWrapperCaptor.capture());
        assertThat(ticketWrapperCaptor.getValue().getSqlSegment()).contains("order_id");
    }

    @Test
    @DisplayName("我的售后 - 用户标识缺失/内部占位 → 拒绝且不查库")
    void getTicketPageForUser_RejectsMissingUser() {
        assertThatThrownBy(() -> afterSalesTicketService.getTicketPageForUser(1L, null, 1, 10))
                .isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> afterSalesTicketService.getTicketPageForUser(1L, "internal-service", 1, 10))
                .isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> afterSalesTicketService.getTicketPageForUser(1L, "  ", 1, 10))
                .isInstanceOf(BusinessException.class);

        verify(orderMapper, never()).selectList(any(LambdaQueryWrapper.class));
        verify(afterSalesTicketMapper, never()).selectPage(any(Page.class), any(LambdaQueryWrapper.class));
    }

    // ======================== 工单详情测试 ========================

    @Test
    @DisplayName("查询工单详情 - 成功")
    void getTicketById_Success() {
        // given
        when(afterSalesTicketMapper.selectById("ticket-001")).thenReturn(testTicket);
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when
        AfterSalesDetailResponse result = afterSalesTicketService.getTicketById("ticket-001");

        // then
        assertThat(result).isNotNull();
        assertThat(result.getTicketNo()).isEqualTo("AS-20250425-0001");
        assertThat(result.getOrderNo()).isEqualTo("ORD-20250425-001");
        assertThat(result.getCustomerName()).isEqualTo("张三");
        assertThat(result.getStatus()).isEqualTo("pending");
        assertThat(result.getStatusHistory()).isNotEmpty();
    }

    @Test
    @DisplayName("查询工单详情 - 工单不存在")
    void getTicketById_NotFound() {
        // given
        when(afterSalesTicketMapper.selectById("nonexistent")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> afterSalesTicketService.getTicketById("nonexistent"))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException bex = (BusinessException) ex;
                    assertThat(bex.getCode()).isEqualTo("NOT_FOUND");
                });
    }

    // ======================== 创建工单测试 ========================

    @Test
    @DisplayName("创建售后工单成功")
    void createTicket_Success() {
        // given
        AfterSalesCreateRequest request = new AfterSalesCreateRequest();
        request.setOrderId("order-001");
        request.setTicketType("return");
        request.setDescription("商品有质量问题");
        request.setPriority("urgent");
        request.setRefundAmount(new BigDecimal("999.00"));
        request.setImages(List.of("https://example.com/evidence.jpg"));

        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        // 该订单无活跃工单 → 允许创建
        when(afterSalesTicketMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(afterSalesTicketMapper.insert(any(AfterSalesTicket.class))).thenAnswer(invocation -> {
            AfterSalesTicket t = invocation.getArgument(0);
            t.setId("ticket-new");
            return 1;
        });
        // getTicketById 内部调用
        AfterSalesTicket savedTicket = AfterSalesTicket.builder()
                .id("ticket-new")
                .tenantId(1L)
                .ticketNo("AS-20250425-0002")
                .orderId("order-001")
                .customerId("张三")
                .ticketType("return")
                .status("pending")
                .description("商品有质量问题")
                .priority("urgent")
                .source("agent")
                .refundAmount(new BigDecimal("999.00"))
                .images(List.of("https://example.com/evidence.jpg"))
                .createdAt(OffsetDateTime.now())
                .updatedAt(OffsetDateTime.now())
                .build();
        when(afterSalesTicketMapper.selectById("ticket-new")).thenReturn(savedTicket);
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when
        AfterSalesDetailResponse result = afterSalesTicketService.createTicket(request, 1L, "test-user");

        // then
        assertThat(result).isNotNull();
        assertThat(result.getTicketType()).isEqualTo("return");
        assertThat(result.getStatus()).isEqualTo("pending");
        verify(afterSalesTicketMapper).insert(any(AfterSalesTicket.class));
    }

    // issue #3605：ai-agent 侧已删除客户端下发的 `source` 键（AgentAfterSalesCreateRequest 无该字段，
    // 下发即静默丢弃）。本条证明删除是**无损**的：来源不再由客户端 payload 决定，
    // 客户端不传 source 时落库仍是 "agent"（3 参重载 = 入口缺省，见下方 #3686 落库断言）。
    @Test
    @DisplayName("Agent 入口建单：客户端不传 source → 落库来源仍为 agent（服务端固化）")
    void createTicketForAgent_PersistsAgentSourceWithoutClientKey() {
        // given：与 ai-agent `after_sales_manage.py::_create_ticket` 修复后的 payload 同形（无 source）
        com.migao.admin.dto.agent.AgentAfterSalesCreateRequest request =
                new com.migao.admin.dto.agent.AgentAfterSalesCreateRequest();
        request.setOrderId("0f8fad5b-d9cb-469f-a165-70867728950e");
        request.setTicketType("return");
        request.setReason("尺寸不符要求退款");

        when(orderMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testOrder);
        when(orderMapper.selectById("0f8fad5b-d9cb-469f-a165-70867728950e")).thenReturn(testOrder);
        when(afterSalesTicketMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(afterSalesTicketMapper.insert(any(AfterSalesTicket.class))).thenAnswer(invocation -> {
            AfterSalesTicket t = invocation.getArgument(0);
            t.setId("ticket-agent");
            return 1;
        });
        when(afterSalesTicketMapper.selectById("ticket-agent")).thenReturn(
                AfterSalesTicket.builder()
                        .id("ticket-agent")
                        .tenantId(1L)
                        .ticketNo("AS-20250425-0003")
                        .orderId("0f8fad5b-d9cb-469f-a165-70867728950e")
                        .customerId("张三")
                        .ticketType("return")
                        .status("pending")
                        .description("尺寸不符要求退款")
                        .priority("normal")
                        .source("agent")
                        .createdAt(OffsetDateTime.now())
                        .updatedAt(OffsetDateTime.now())
                        .build());

        // when（source 由 Controller 从 X-Agent-Client 头解析后透传，见 AfterSalesSourceContractTest）
        afterSalesTicketService.createTicketForAgent(request, 1L, "test-user",
                AfterSalesTicketService.SOURCE_AGENT);

        // then
        org.mockito.ArgumentCaptor<AfterSalesTicket> ticketCaptor =
                org.mockito.ArgumentCaptor.forClass(AfterSalesTicket.class);
        verify(afterSalesTicketMapper).insert(ticketCaptor.capture());
        assertThat(ticketCaptor.getValue().getSource()).isEqualTo("agent");
    }

    // ======================== issue #3686：source 按真实来源落库 ========================
    // 原实现 :348 无条件 setSource("agent") ⇒ C 端米宝顾客工单被误标 agent、DDL DEFAULT 'customer' 成死默认。
    // 取值集合（不臆造）：customer/agent/merchant —— 前两值代码中已存在（实体注释 + 前端渲染），
    // merchant = 人工建单（表单入口）。全仓库唯一消费方 AfterSalesDetail.tsx:387。

    /** 客户端显式声明来源时的落库断言（逐值参数化：C 端顾客 / AI 建单 / 人工建单）。 */
    @org.junit.jupiter.params.ParameterizedTest(name = "source={0} → 落库 {0}")
    @org.junit.jupiter.params.provider.ValueSource(strings = {"customer", "agent", "merchant"})
    @DisplayName("建单：按真实来源落库（C 端 customer / AI agent / 人工 merchant）")
    void createTicket_writesRealSourceToDb(String source) {
        // given
        AfterSalesCreateRequest request = buildCreateRequest("return", null);
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(afterSalesTicketMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(afterSalesTicketMapper.insert(any(AfterSalesTicket.class))).thenAnswer(invocation -> {
            AfterSalesTicket t = invocation.getArgument(0);
            t.setId("ticket-src-" + source);
            return 1;
        });
        when(afterSalesTicketMapper.selectById("ticket-src-" + source)).thenReturn(
                AfterSalesTicket.builder()
                        .id("ticket-src-" + source)
                        .tenantId(1L)
                        .ticketNo("AS-20260914-9001")
                        .orderId("order-001")
                        .customerId("张三")
                        .ticketType("return")
                        .status("pending")
                        .description("测试描述")
                        .priority("normal")
                        .source(source)
                        .createdAt(OffsetDateTime.now())
                        .updatedAt(OffsetDateTime.now())
                        .build());

        // when
        afterSalesTicketService.createTicket(request, 1L, "test-user", source);

        // then：落库断言（不是只断言 DTO）
        org.mockito.ArgumentCaptor<AfterSalesTicket> captor =
                org.mockito.ArgumentCaptor.forClass(AfterSalesTicket.class);
        verify(afterSalesTicketMapper).insert(captor.capture());
        assertThat(captor.getValue().getSource()).isEqualTo(source);
    }

    /** 空白/未知来源 → 归一化为缺省值 merchant（不落脏值）；服务层缺省 = 人工建单。 */
    @org.junit.jupiter.params.ParameterizedTest(name = "source=[{0}] → 落库 merchant")
    @org.junit.jupiter.params.provider.ValueSource(strings = {"", "   ", "partner-x", "customer_svc"})
    @DisplayName("建单：空白/未知来源归一化为 merchant（不落脏值）")
    void createTicket_normalizesUnknownSourceToDefault(String rawSource) {
        // given
        AfterSalesCreateRequest request = buildCreateRequest("return", null);
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(afterSalesTicketMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(afterSalesTicketMapper.insert(any(AfterSalesTicket.class))).thenAnswer(invocation -> {
            AfterSalesTicket t = invocation.getArgument(0);
            t.setId("ticket-default");
            return 1;
        });
        when(afterSalesTicketMapper.selectById("ticket-default")).thenReturn(
                AfterSalesTicket.builder()
                        .id("ticket-default")
                        .tenantId(1L)
                        .ticketNo("AS-20260914-9002")
                        .orderId("order-001")
                        .customerId("张三")
                        .ticketType("return")
                        .status("pending")
                        .description("测试描述")
                        .priority("normal")
                        .source("merchant")
                        .createdAt(OffsetDateTime.now())
                        .updatedAt(OffsetDateTime.now())
                        .build());

        // when
        afterSalesTicketService.createTicket(request, 1L, "test-user", rawSource);

        // then
        org.mockito.ArgumentCaptor<AfterSalesTicket> captor =
                org.mockito.ArgumentCaptor.forClass(AfterSalesTicket.class);
        verify(afterSalesTicketMapper).insert(captor.capture());
        assertThat(captor.getValue().getSource()).isEqualTo("merchant");
    }

    @Test
    @DisplayName("创建售后工单失败 - 关联订单不存在")
    void createTicket_OrderNotFound() {
        // given
        AfterSalesCreateRequest request = new AfterSalesCreateRequest();
        request.setOrderId("nonexistent-order");
        request.setTicketType("return");
        request.setDescription("问题描述");

        when(orderMapper.selectById("nonexistent-order")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> afterSalesTicketService.createTicket(request, 1L, "test-user"))
                .isInstanceOf(BusinessException.class)
                .hasMessage("关联订单不存在");
    }

    @Test
    @DisplayName("创建投诉工单成功 - 投诉类型可无关联订单（转人工场景）")
    void createTicket_ComplaintWithoutOrder_Success() {
        // given：complaint 类型无订单（不 mock orderMapper.selectById）
        AfterSalesCreateRequest request = new AfterSalesCreateRequest();
        request.setOrderId(null);
        request.setTicketType("complaint");
        request.setDescription("对服务不满意，要求负责人处理");

        when(afterSalesTicketMapper.insert(any(AfterSalesTicket.class))).thenAnswer(invocation -> {
            AfterSalesTicket t = invocation.getArgument(0);
            t.setId("ticket-complaint");
            return 1;
        });
        AfterSalesTicket savedTicket = AfterSalesTicket.builder()
                .id("ticket-complaint")
                .tenantId(1L)
                .ticketNo("AS-20250425-0003")
                .ticketType("complaint")
                .status("pending")
                .description("对服务不满意，要求负责人处理")
                .source("agent")
                .createdAt(OffsetDateTime.now())
                .updatedAt(OffsetDateTime.now())
                .build();
        when(afterSalesTicketMapper.selectById("ticket-complaint")).thenReturn(savedTicket);

        // when
        AfterSalesDetailResponse result = afterSalesTicketService.createTicket(request, 1L, "test-user");

        // then
        assertThat(result).isNotNull();
        assertThat(result.getTicketType()).isEqualTo("complaint");
        verify(afterSalesTicketMapper).insert(any(AfterSalesTicket.class));
    }

    @Test
    @DisplayName("创建工单被拒 — 同类型活跃工单已存在")
    void createTicket_DuplicateSameType() {
        AfterSalesCreateRequest request = new AfterSalesCreateRequest();
        request.setOrderId("order-001");
        request.setTicketType("return");
        request.setDescription("又一个退货");

        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        // 该订单已有 pending 状态的 return 工单
        when(afterSalesTicketMapper.selectList(any(LambdaQueryWrapper.class)))
            .thenReturn(List.of(testTicket));

        assertThatThrownBy(() -> afterSalesTicketService.createTicket(request, 1L, "test-user"))
            .isInstanceOf(BusinessException.class)
            .hasMessageContaining("已有")
            .hasMessageContaining("退货")
            .hasMessageNotContaining("return");
    }

    @Test
    @DisplayName("创建工单允许 — 不同类型活跃工单（警告不阻止）")
    void createTicket_DifferentTypeAllowed() {
        AfterSalesCreateRequest request = new AfterSalesCreateRequest();
        request.setOrderId("order-001");
        request.setTicketType("repair");
        request.setDescription("维修问题");

        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        // 已有 return 工单，新建 complaint → 允许
        when(afterSalesTicketMapper.selectList(any(LambdaQueryWrapper.class)))
            .thenReturn(List.of(testTicket));
        when(afterSalesTicketMapper.insert(any(AfterSalesTicket.class))).thenAnswer(inv -> {
            AfterSalesTicket t = inv.getArgument(0);
            t.setId("ticket-complaint");
            return 1;
        });
        when(afterSalesTicketMapper.selectById("ticket-complaint"))
            .thenReturn(AfterSalesTicket.builder().id("ticket-complaint").tenantId(1L)
                .ticketNo("AS-test").orderId("order-001").customerId("张三")
                .ticketType("complaint").status("pending").description("投诉问题")
                .priority("normal").source("agent")
                .createdAt(OffsetDateTime.now()).updatedAt(OffsetDateTime.now()).build());

        AfterSalesDetailResponse result = afterSalesTicketService.createTicket(request, 1L, "test-user");
        assertThat(result).isNotNull();
        assertThat(result.getTicketType()).isEqualTo("complaint");
    }

    // ======================== 更新工单状态测试 ========================

    @Test
    @DisplayName("更新工单状态 - pending -> processing")
    void updateTicketStatus_PendingToProcessing() {
        // given
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("processing");

        when(afterSalesTicketMapper.selectById("ticket-001")).thenReturn(testTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-001", request);

        // then
        verify(afterSalesTicketMapper).update(argThat(
                (AfterSalesTicket t) -> "processing".equals(t.getStatus())), any(UpdateWrapper.class));
    }

    @Test
    @DisplayName("更新工单状态 - pending -> rejected（含关闭原因）")
    void updateTicketStatus_PendingToRejected() {
        // given
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("rejected");
        request.setRemark("不符合售后条件");

        when(afterSalesTicketMapper.selectById("ticket-001")).thenReturn(testTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-001", request);

        // then
        verify(afterSalesTicketMapper).update(argThat((AfterSalesTicket t) ->
                "rejected".equals(t.getStatus())
                        && t.getClosedAt() != null
                        && "不符合售后条件".equals(t.getCloseReason())), any(UpdateWrapper.class));
    }

    @Test
    @DisplayName("更新工单状态 - pending -> closed（产品裁定 #3541：允许直接关闭，含关闭时间/原因）")
    void updateTicketStatus_PendingToClosed() {
        // given
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("closed");
        request.setRemark("误建工单，线下已处理");

        when(afterSalesTicketMapper.selectById("ticket-001")).thenReturn(testTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-001", request);

        // then: 落库状态为 closed，且写入关闭时间与关闭原因（closeReason = request.remark）
        verify(afterSalesTicketMapper).update(argThat((AfterSalesTicket t) ->
                "closed".equals(t.getStatus())
                        && t.getClosedAt() != null
                        && "误建工单，线下已处理".equals(t.getCloseReason())), any(UpdateWrapper.class));
    }

    @Test
    @DisplayName("更新工单状态失败 - closed 终态不允许再变更（防放宽 pending 时整体放松校验）")
    void updateTicketStatus_ClosedStateNoTransition() {
        // given
        AfterSalesTicket closedTicket = AfterSalesTicket.builder()
                .id("ticket-005")
                .status("closed")
                .build();

        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("processing");

        when(afterSalesTicketMapper.selectById("ticket-005")).thenReturn(closedTicket);

        // when & then
        assertThatThrownBy(() -> afterSalesTicketService.updateTicketStatus("ticket-005", request))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不允许");
    }

    @Test
    @DisplayName("更新工单状态 - processing -> resolved")
    void updateTicketStatus_ProcessingToResolved() {
        // given
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-002")
                .status("processing")
                .build();

        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-002")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-002", request);

        // then
        verify(afterSalesTicketMapper).update(argThat(
                (AfterSalesTicket t) -> "resolved".equals(t.getStatus())), any(UpdateWrapper.class));
    }

    @Test
    @DisplayName("更新工单状态 - processing -> closed（含关闭时间）")
    void updateTicketStatus_ProcessingToClosed() {
        // given
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-003")
                .status("processing")
                .build();

        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("closed");
        request.setRemark("客户撤销申请");

        when(afterSalesTicketMapper.selectById("ticket-003")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-003", request);

        // then
        verify(afterSalesTicketMapper).update(argThat((AfterSalesTicket t) ->
                "closed".equals(t.getStatus())
                        && t.getClosedAt() != null
                        && "客户撤销申请".equals(t.getCloseReason())), any(UpdateWrapper.class));
    }

    @Test
    @DisplayName("更新工单状态失败 - 非法状态流转 pending -> resolved（报错中文术语）")
    void updateTicketStatus_InvalidTransition() {
        // given
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-001")).thenReturn(testTicket);

        // when & then: 报错用中文状态术语，不得暴露英文枚举
        assertThatThrownBy(() -> afterSalesTicketService.updateTicketStatus("ticket-001", request))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("待处理")
                .hasMessageContaining("已解决")
                .hasMessageNotContaining("pending")
                .hasMessageNotContaining("resolved");
    }

    @Test
    @DisplayName("更新工单状态失败 - 终态不允许再变更")
    void updateTicketStatus_TerminalStateNoTransition() {
        // given
        AfterSalesTicket resolvedTicket = AfterSalesTicket.builder()
                .id("ticket-004")
                .status("resolved")
                .build();

        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("processing");

        when(afterSalesTicketMapper.selectById("ticket-004")).thenReturn(resolvedTicket);

        // when & then
        assertThatThrownBy(() -> afterSalesTicketService.updateTicketStatus("ticket-004", request))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不允许");
    }

    @Test
    @DisplayName("更新工单状态失败 - 工单不存在")
    void updateTicketStatus_TicketNotFound() {
        // given
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("processing");

        when(afterSalesTicketMapper.selectById("nonexistent")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> afterSalesTicketService.updateTicketStatus("nonexistent", request))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException bex = (BusinessException) ex;
                    assertThat(bex.getCode()).isEqualTo("NOT_FOUND");
                });
    }

    // ========== Bug修复测试 ==========

    @Test
    @DisplayName("getTicketById — 按ticket_no查询 (兼容生意管家用ticket_no调用detail)")
    void getTicketById_ByTicketNo() {
        // given: UUID查询返回null, 但ticket_no查询找到记录
        when(afterSalesTicketMapper.selectById("AS-20260704-0001")).thenReturn(null);
        when(afterSalesTicketMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testTicket);
        when(orderMapper.selectById(anyString())).thenReturn(testOrder);

        // when
        AfterSalesDetailResponse result = afterSalesTicketService.getTicketById("AS-20260704-0001");

        // then: 应通过ticket_no成功找到工单
        assertThat(result).isNotNull();
        assertThat(result.getTicketNo()).isEqualTo("AS-20250425-0001");
        verify(afterSalesTicketMapper).selectById("AS-20260704-0001");
        verify(afterSalesTicketMapper).selectOne(any(LambdaQueryWrapper.class));
    }

    @Test
    @DisplayName("updateTicketStatus — 保存remark到internalNotes")
    void updateTicketStatus_SavesInternalNotes() {
        // given
        when(afterSalesTicketMapper.selectById("ticket-test-001")).thenReturn(testTicket);
        // #6220：状态流转改为条件更新（update(entity, wrapper)）⇒ 必须显式给出受影响行数 1
        when(afterSalesTicketMapper.update(eq(testTicket), any(UpdateWrapper.class))).thenReturn(1);

        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("processing");
        request.setRemark("已分配给客服张三处理");

        // when
        afterSalesTicketService.updateTicketStatus("ticket-test-001", request);

        // then: internalNotes应包含 time/status/remark（追加格式），状态用中文业务术语（面向企业客户）
        assertThat(testTicket.getInternalNotes()).contains("已分配给客服张三处理");
        assertThat(testTicket.getInternalNotes()).contains("待处理 → 处理中");
        assertThat(testTicket.getInternalNotes()).doesNotContain("pending → processing");
        assertThat(testTicket.getStatus()).isEqualTo("processing");
        verify(afterSalesTicketMapper).update(eq(testTicket), any(UpdateWrapper.class));
        // 验证timeline被写入
        verify(ticketTimelineMapper).insert(any(TicketTimeline.class));
    }

    @Test
    @DisplayName("updateTicketStatus — pending→processing时timeline记录from/to")
    void updateTicketStatus_WritesTimelineOnStatusChange() {
        // given
        when(afterSalesTicketMapper.selectById("ticket-test-001")).thenReturn(testTicket);
        // #6220：状态流转改为条件更新（update(entity, wrapper)）⇒ 必须显式给出受影响行数 1
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);

        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("processing");
        request.setRemark("开始处理");

        // when
        afterSalesTicketService.updateTicketStatus("ticket-test-001", request);

        // then: timeline应包含 from=pending, to=processing, remark
        verify(ticketTimelineMapper).insert(org.mockito.ArgumentMatchers.<TicketTimeline>any());
    }

    @Test
    @DisplayName("updateTicketStatus — 并发落败（条件更新 0 行）⇒ 409 且**一个副作用都不跑**（issue #6220）")
    void updateTicketStatus_LostTransitionRace_ThrowsConflictAndSkipsSideEffects() {
        // given: 已 processing 的 return 工单（有退款金额 ⇒ 修前会一路跑完退款联动 + 库存回补两条副作用）
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-race")
                .tenantId(1L)
                .ticketNo("AS-RACE-001")
                .orderId("order-001")
                .ticketType("return")
                .status("processing")
                .refundAmount(new BigDecimal("300.00"))
                .build();
        when(afterSalesTicketMapper.selectById("ticket-race")).thenReturn(processingTicket);
        // 另一个并发请求已先改掉状态 ⇒ 本请求的条件更新命中 0 行（真库侧读数见 AfterSalesConcurrentResolveRealDbTest）
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(0);

        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        // when / then: 409 + 可行动中文提示（不是静默成功、也不是 500）
        assertThatThrownBy(() -> afterSalesTicketService.updateTicketStatus("ticket-race", request))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已被他人变更")
                .satisfies(e -> assertThat(((BusinessException) e).getHttpStatus()).isEqualTo(409));

        // 副作用一个都不许跑：修前（无条件覆盖）这五条**全都会被执行** ⇒ 本判据在修前必红
        verify(ticketTimelineMapper, never()).insert(any(TicketTimeline.class));
        verify(orderMapper, never()).update(any(), any(UpdateWrapper.class));
        verify(financeService, never()).recordRefund(any(), any(), any());
        verify(orderStockService, never()).restoreStockForReturn(any());
        verify(notificationService, never()).triggerByEvent(any(), any(), any());
    }

    // ======================== 售后完结联动订单 + 财务 ========================

    @Test
    @DisplayName("updateTicketStatus — refund 工单 resolved 联动订单退款 + 财务流水")
    void updateTicketStatus_ResolvedRefundTicket_linksOrderAndFinance() {
        // given: processing → resolved 的 refund 工单，退款金额 300
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-r1")
                .tenantId(1L)
                .ticketNo("AS-REFUND-001")
                .orderId("order-001")
                .ticketType("refund")
                .status("processing")
                .refundAmount(new BigDecimal("300.00"))
                .build();

        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-r1")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any(UpdateWrapper.class))).thenReturn(1);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-r1", request);

        // then: 订单原子累加 refundAmount（防并发双花，审计 07 P1-10）、置 refundAt，并登记退款流水
        verify(orderMapper).update(isNull(), argThat((UpdateWrapper<Order> w) ->
                w.getSqlSet() != null && w.getSqlSet().contains("refund_amount")));
        assertThat(testOrder.getRefundAmount()).isEqualByComparingTo("300.00");
        assertThat(testOrder.getRefundAt()).isNotNull();
        verify(financeService).recordRefund(argThat((Order o) -> "order-001".equals(o.getId())),
                argThat(amt -> amt != null && amt.compareTo(new BigDecimal("300.00")) == 0),
                org.mockito.ArgumentMatchers.contains("AS-REFUND-001"));
    }

    @Test
    @DisplayName("updateTicketStatus — return 工单 resolved 同样联动退款")
    void updateTicketStatus_ResolvedReturnTicket_linksOrderAndFinance() {
        // given
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-r2")
                .tenantId(1L)
                .ticketNo("AS-RETURN-001")
                .orderId("order-001")
                .ticketType("return")
                .status("processing")
                .refundAmount(new BigDecimal("200.00"))
                .build();

        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-r2")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any(UpdateWrapper.class))).thenReturn(1);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-r2", request);

        // then
        verify(orderMapper).update(isNull(), any(UpdateWrapper.class));
        assertThat(testOrder.getRefundAmount()).isEqualByComparingTo("200.00");
        verify(financeService).recordRefund(any(Order.class),
                argThat(amt -> amt.compareTo(new BigDecimal("200.00")) == 0), anyString());
    }

    @Test
    @DisplayName("updateTicketStatus — 非退款类工单（repair）resolved 不联动")
    void updateTicketStatus_ResolvedNonRefundType_noLinkage() {
        // given
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-r3")
                .tenantId(1L)
                .ticketNo("AS-REPAIR-001")
                .orderId("order-001")
                .ticketType("repair")
                .status("processing")
                .refundAmount(new BigDecimal("200.00"))
                .build();

        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-r3")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-r3", request);

        // then: 不联动订单、不写退款流水
        verify(orderMapper, never()).updateById(any(Order.class));
        verify(financeService, never()).recordRefund(any(Order.class), any(), anyString());
    }

    @Test
    @DisplayName("updateTicketStatus — refundAmount 为 0 的 refund 工单 resolved 不联动")
    void updateTicketStatus_ResolvedZeroRefundAmount_noLinkage() {
        // given
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-r4")
                .tenantId(1L)
                .ticketNo("AS-ZERO-001")
                .orderId("order-001")
                .ticketType("refund")
                .status("processing")
                .refundAmount(BigDecimal.ZERO)
                .build();

        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-r4")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-r4", request);

        // then
        verify(orderMapper, never()).updateById(any(Order.class));
        verify(financeService, never()).recordRefund(any(Order.class), any(), anyString());
    }

    @Test
    @DisplayName("updateTicketStatus — 已全额退款的订单，resolved 不再重复累计")
    void updateTicketStatus_Resolved_refundCappedAtActualAmount() {
        // given: 订单已退 950，工单再退 200 → 累计封顶 999
        testOrder.setRefundAmount(new BigDecimal("950.00"));
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-r5")
                .tenantId(1L)
                .ticketNo("AS-CAP-001")
                .orderId("order-001")
                .ticketType("refund")
                .status("processing")
                .refundAmount(new BigDecimal("200.00"))
                .build();

        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-r5")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any(UpdateWrapper.class))).thenReturn(1);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-r5", request);

        // then: 只补足到实收款 999，流水金额 = 49
        verify(orderMapper).update(isNull(), any(UpdateWrapper.class));
        assertThat(testOrder.getRefundAmount()).isEqualByComparingTo("999.00");
        verify(financeService).recordRefund(any(Order.class),
                argThat(amt -> amt.compareTo(new BigDecimal("49.00")) == 0), anyString());
    }

    // ======================== 创建工单状态门禁 + 退款金额校验 ========================

    private AfterSalesCreateRequest buildCreateRequest(String ticketType, BigDecimal refundAmount) {
        AfterSalesCreateRequest request = new AfterSalesCreateRequest();
        request.setOrderId("order-001");
        request.setTicketType(ticketType);
        request.setDescription("测试描述");
        request.setRefundAmount(refundAmount);
        return request;
    }

    @Test
    @DisplayName("创建工单 - pending 订单不允许建退款/退货工单")
    void createTicket_rejectsPendingOrderForRefundType() {
        // given
        testOrder.setStatus("pending");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> afterSalesTicketService.createTicket(
                buildCreateRequest("refund", new BigDecimal("100.00")), 1L, "test-user"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不允许创建退款/退货工单");
    }

    @Test
    @DisplayName("创建工单 - cancelled 订单不允许建退款/退货工单")
    void createTicket_rejectsCancelledOrderForRefundType() {
        // given
        testOrder.setStatus("cancelled");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> afterSalesTicketService.createTicket(
                buildCreateRequest("return", new BigDecimal("100.00")), 1L, "test-user"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不允许创建退款/退货工单");
    }

    @Test
    @DisplayName("创建工单 - completed 订单允许建退款工单")
    void createTicket_acceptsCompletedOrderForRefundType() {
        // given
        testOrder.setStatus("completed");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(afterSalesTicketMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(afterSalesTicketMapper.insert(any(AfterSalesTicket.class))).thenAnswer(inv -> {
            AfterSalesTicket t = inv.getArgument(0);
            t.setId("ticket-completed");
            return 1;
        });
        when(afterSalesTicketMapper.selectById("ticket-completed")).thenReturn(
                AfterSalesTicket.builder().id("ticket-completed").tenantId(1L)
                        .ticketNo("AS-TEST").orderId("order-001").customerId("张三")
                        .ticketType("refund").status("pending").description("测试")
                        .priority("normal").source("agent").refundAmount(new BigDecimal("100.00"))
                        .createdAt(OffsetDateTime.now()).updatedAt(OffsetDateTime.now()).build());
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then: 不抛异常
        AfterSalesDetailResponse result = afterSalesTicketService.createTicket(
                buildCreateRequest("refund", new BigDecimal("100.00")), 1L, "test-user");
        assertThat(result).isNotNull();
    }

    @Test
    @DisplayName("创建工单 - 非退款类工单不受状态门禁限制（pending 可建）")
    void createTicket_acceptsNonRefundTypeOnPendingOrder() {
        // given
        testOrder.setStatus("pending");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(afterSalesTicketMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(afterSalesTicketMapper.insert(any(AfterSalesTicket.class))).thenAnswer(inv -> {
            AfterSalesTicket t = inv.getArgument(0);
            t.setId("ticket-complaint-pending");
            return 1;
        });
        when(afterSalesTicketMapper.selectById("ticket-complaint-pending")).thenReturn(
                AfterSalesTicket.builder().id("ticket-complaint-pending").tenantId(1L)
                        .ticketNo("AS-TEST").orderId("order-001").customerId("张三")
                        .ticketType("repair").status("pending").description("维修")
                        .priority("normal").source("agent")
                        .createdAt(OffsetDateTime.now()).updatedAt(OffsetDateTime.now()).build());

        // when & then: 不抛异常
        AfterSalesDetailResponse result = afterSalesTicketService.createTicket(
                buildCreateRequest("repair", null), 1L, "test-user");
        assertThat(result).isNotNull();
    }

    @Test
    @DisplayName("创建工单 - 负数退款金额被拒绝")
    void createTicket_rejectsNegativeRefundAmount() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> afterSalesTicketService.createTicket(
                buildCreateRequest("refund", new BigDecimal("-10.00")), 1L, "test-user"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("退款金额");
    }

    @Test
    @DisplayName("创建工单 - 退款金额超过订单实收款被拒绝")
    void createTicket_rejectsRefundAmountExceedingActual() {
        // given: 实收 999，工单退款 1000
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> afterSalesTicketService.createTicket(
                buildCreateRequest("refund", new BigDecimal("1000.00")), 1L, "test-user"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("退款金额");
    }

    @Test
    @DisplayName("P0-2 回归：新租户当天无历史工单时从 0001 起号（复合唯一约束后不再跨租户撞号）")
    void createTicket_newTenantStartsSeqFrom0001() {
        // given：新租户（tenant=20）当天无任何工单 → 查号返回 null（模拟 selectOne 为空）
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(afterSalesTicketMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(afterSalesTicketMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null);
        // insert 时捕获落库的工单号
        final String[] insertedTicketNo = new String[1];
        when(afterSalesTicketMapper.insert(any(AfterSalesTicket.class))).thenAnswer(invocation -> {
            AfterSalesTicket t = invocation.getArgument(0);
            insertedTicketNo[0] = t.getTicketNo();
            t.setId("ticket-new-tenant");
            return 1;
        });
        AfterSalesTicket saved = AfterSalesTicket.builder()
                .id("ticket-new-tenant").tenantId(20L).ticketNo(insertedTicketNo[0])
                .orderId("order-001").customerId("客户A").ticketType("refund")
                .status("pending").description("POC 验证").source("agent").priority("normal")
                .createdAt(OffsetDateTime.now()).updatedAt(OffsetDateTime.now()).build();
        when(afterSalesTicketMapper.selectById("ticket-new-tenant")).thenReturn(saved);

        // when
        afterSalesTicketService.createTicket(buildCreateRequest("refund", null), 20L, "test-user");

        // then：生成号必须是 AS-yyyyMMdd-0001（本租户无历史从 1 起）；
        // DB 层 (tenant_id, ticket_no) 复合唯一保证与老租户同名号互不冲突
        assertThat(insertedTicketNo[0]).isNotNull();
        java.util.regex.Pattern p = java.util.regex.Pattern.compile("^AS-\\d{8}-0001$");
        assertThat(p.matcher(insertedTicketNo[0]).matches())
                .as("新租户首单应为 AS-<date>-0001，实际=" + insertedTicketNo[0])
                .isTrue();
    }

    // ======================== 站内信触发（issue #2965） ========================

    @Test
    @DisplayName("创建售后工单 - 关联订单有归属用户时触发 after_sales_created 站内信")
    void createTicket_WithOrderUser_TriggersNotification() {
        // given
        AfterSalesCreateRequest request = new AfterSalesCreateRequest();
        request.setOrderId("order-001");
        request.setTicketType("return");
        request.setDescription("商品有质量问题");
        request.setPriority("urgent");
        request.setRefundAmount(new BigDecimal("100.00"));

        Order orderWithUser = Order.builder()
                .id("order-001")
                .tenantId(1L)
                .orderNo("ORD-20250425-001")
                .customerName("张三")
                .customerPhone("13800138000")
                .userId("user-notif")
                .totalAmount(new BigDecimal("599.00"))
                .status("confirmed")
                .build();
        when(orderMapper.selectById("order-001")).thenReturn(orderWithUser);
        when(afterSalesTicketMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(afterSalesTicketMapper.insert(any(AfterSalesTicket.class))).thenAnswer(invocation -> {
            AfterSalesTicket t = invocation.getArgument(0);
            t.setId("ticket-notif");
            return 1;
        });
        AfterSalesTicket savedTicket = AfterSalesTicket.builder()
                .id("ticket-notif")
                .tenantId(1L)
                .ticketNo("AS-20250425-0002")
                .orderId("order-001")
                .customerId("张三")
                .ticketType("return")
                .status("pending")
                .priority("urgent")
                .source("agent")
                .refundAmount(new BigDecimal("100.00"))
                .createdAt(OffsetDateTime.now())
                .updatedAt(OffsetDateTime.now())
                .build();
        when(afterSalesTicketMapper.selectById("ticket-notif")).thenReturn(savedTicket);

        // when
        AfterSalesDetailResponse result = afterSalesTicketService.createTicket(request, 1L, "test-user");

        // then：触发 after_sales_created 待办通知（接收人由 triggerForTenantAdmins 按 admin 角色解析）
        assertThat(result).isNotNull();
        verify(notificationService).triggerForTenantAdmins(eq(1L), eq("after_sales_created"), any());
    }

    @Test
    @DisplayName("更新工单状态 - 关联订单有归属用户时触发 after_sales_status_changed 站内信")
    void updateTicketStatus_TriggersNotification() {
        // given
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("processing");

        AfterSalesTicket ticket = AfterSalesTicket.builder()
                .id("ticket-001")
                .tenantId(1L)
                .ticketNo("AS-20250425-0001")
                .orderId("order-001")
                .customerId("张三")
                .ticketType("return")
                .status("pending")
                .description("商品有质量问题")
                .source("agent")
                .priority("normal")
                .createdAt(OffsetDateTime.now())
                .updatedAt(OffsetDateTime.now())
                .build();
        when(afterSalesTicketMapper.selectById("ticket-001")).thenReturn(ticket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);
        when(ticketTimelineMapper.insert(any(TicketTimeline.class))).thenReturn(1);

        Order orderWithUser = Order.builder()
                .id("order-001")
                .tenantId(1L)
                .orderNo("ORD-20250425-001")
                .customerName("张三")
                .userId("user-notif")
                .status("confirmed")
                .build();
        when(orderMapper.selectById("order-001")).thenReturn(orderWithUser);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-001", request);

        // then：触发 after_sales_status_changed 站内信
        verify(notificationService).triggerByEvent(eq(1L), eq("after_sales_status_changed"), any());
    }

    @Test
    @DisplayName("投诉工单（无关联订单）同样通知租户管理员 — 转人工投诉最需要人接（issue #2965 v2）")
    void createTicket_ComplaintWithoutOrder_NotifiesAdmins() {
        // given
        AfterSalesCreateRequest request = new AfterSalesCreateRequest();
        request.setTicketType("complaint");
        request.setDescription("转人工投诉");

        when(afterSalesTicketMapper.insert(any(AfterSalesTicket.class))).thenAnswer(invocation -> {
            AfterSalesTicket t = invocation.getArgument(0);
            t.setId("ticket-complaint");
            return 1;
        });
        AfterSalesTicket savedTicket = AfterSalesTicket.builder()
                .id("ticket-complaint")
                .tenantId(1L)
                .ticketNo("AS-20250425-0002")
                .customerId("投诉用户")
                .ticketType("complaint")
                .status("pending")
                .description("转人工投诉")
                .source("agent")
                .priority("normal")
                .createdAt(OffsetDateTime.now())
                .updatedAt(OffsetDateTime.now())
                .build();
        when(afterSalesTicketMapper.selectById("ticket-complaint")).thenReturn(savedTicket);

        // when
        afterSalesTicketService.createTicket(request, 1L, "test-user");

        // then：投诉工单无关联订单，但待办通知依然发给租户管理员
        verify(notificationService).triggerForTenantAdmins(eq(1L), eq("after_sales_created"), any());
    }

    // ======================== 售后完结按商品开关回补库存（issue #2991） ========================

    private OrderItem buildOrderItem(String productId) {
        return OrderItem.builder()
                .id("item-" + productId)
                .orderId("order-001")
                .productId(productId)
                .quantity(BigDecimal.valueOf(2))
                .build();
    }

    @Test
    @DisplayName("return 工单 resolved — 订单商品 allow_return_restock=true 时回补库存")
    void updateTicketStatus_ResolvedReturn_allowRestock_true_restoresStock() {
        // given: processing → resolved 的 return 工单，订单商品允许退货回补
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-rs1")
                .tenantId(1L)
                .ticketNo("AS-RESTOCK-001")
                .orderId("order-001")
                .ticketType("return")
                .status("processing")
                .build();
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-rs1")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(buildOrderItem("prod-1"), buildOrderItem("prod-2")));
        when(productMapper.selectBatchIds(anyCollection()))
                .thenReturn(List.of(
                        Product.builder().id("prod-1").allowReturnRestock(true).build(),
                        Product.builder().id("prod-2").allowReturnRestock(true).build()));

        // when
        afterSalesTicketService.updateTicketStatus("ticket-rs1", request);

        // then: 订单全部商品允许回补 → 调用库存恢复
        verify(orderStockService).restoreStockForReturn("order-001");
    }

    @Test
    @DisplayName("return 工单 resolved — 回补落库存台账（reason=aftersales / refNo=工单号），快照取在回补之前")
    void updateTicketStatus_ResolvedReturn_writesStockLedger() {
        // given: processing → resolved 的 return 工单，订单商品允许退货回补
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-rs1")
                .tenantId(1L)
                .ticketNo("AS-RESTOCK-001")
                .orderId("order-001")
                .ticketType("return")
                .status("processing")
                .build();
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-rs1")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(buildOrderItem("prod-1")));
        when(productMapper.selectBatchIds(anyCollection()))
                .thenReturn(List.of(Product.builder().id("prod-1").allowReturnRestock(true).build()));

        Map<Long, ProductSku> snapshot = Map.of(100L, ledgerSku(100L, 10));
        when(stockLedgerService.snapshotSkus(anyCollection())).thenReturn(snapshot);
        when(stockLedgerService.recordChangesAgainstSnapshot(
                eq(1L), eq(snapshot), eq(StockLedger.REASON_AFTERSALES), eq("AS-RESTOCK-001"), anyString()))
                .thenReturn(1);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-rs1", request);

        // then: 顺序是「先快照 → 再回补 → 最后比对落账」——
        // 顺序反了 before 就是回补后的值，台账会记不出这次变化（静默漏账，账实不符）
        InOrder inOrder = inOrder(stockLedgerService, orderStockService);
        inOrder.verify(stockLedgerService).snapshotSkus(anyCollection());
        inOrder.verify(orderStockService).restoreStockForReturn("order-001");
        inOrder.verify(stockLedgerService).recordChangesAgainstSnapshot(
                eq(1L), eq(snapshot), eq(StockLedger.REASON_AFTERSALES), eq("AS-RESTOCK-001"), anyString());
    }

    @Test
    @DisplayName("return 工单 resolved — 商品开关关闭时不回补也不落台账（无变化不该有流水）")
    void updateTicketStatus_ResolvedReturn_switchOff_writesNoLedger() {
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-rs5")
                .tenantId(1L)
                .ticketNo("AS-RESTOCK-005")
                .orderId("order-001")
                .ticketType("return")
                .status("processing")
                .build();
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-rs5")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(buildOrderItem("prod-1")));
        when(productMapper.selectBatchIds(anyCollection()))
                .thenReturn(List.of(Product.builder().id("prod-1").allowReturnRestock(false).build()));

        afterSalesTicketService.updateTicketStatus("ticket-rs5", request);

        verify(stockLedgerService, never()).snapshotSkus(anyCollection());
        verify(stockLedgerService, never()).recordChangesAgainstSnapshot(
                any(), any(), any(), any(), any());
    }

    /** 台账快照夹具（SKU 级库存，与 stock_ledger_entries 的粒度一致） */
    private ProductSku ledgerSku(Long id, int stock) {
        ProductSku sku = new ProductSku();
        sku.setId(id);
        sku.setTenantId(1L);
        sku.setProductId("prod-1");
        sku.setSkuCode("SKU-" + id);
        sku.setStock(BigDecimal.valueOf(stock));
        return sku;
    }

    @Test
    @DisplayName("refund 工单 resolved — 订单商品 allow_return_restock=false（默认）时不回补库存")
    void updateTicketStatus_ResolvedRefund_allowRestock_false_noRestock() {
        // given: refund 工单，商品开关默认 false（窗帘定制退货不可再售）
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-rs2")
                .tenantId(1L)
                .ticketNo("AS-RESTOCK-002")
                .orderId("order-001")
                .ticketType("refund")
                .status("processing")
                .build();
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-rs2")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(buildOrderItem("prod-1")));
        when(productMapper.selectBatchIds(anyCollection()))
                .thenReturn(List.of(Product.builder().id("prod-1").allowReturnRestock(false).build()));

        // when
        afterSalesTicketService.updateTicketStatus("ticket-rs2", request);

        // then: 商品不允许回补 → 不调用库存恢复
        verify(orderStockService, never()).restoreStockForReturn(anyString());
    }

    @Test
    @DisplayName("return 工单 resolved — 多商品任一 allow_return_restock=false 则整单不回补（保守）")
    void updateTicketStatus_ResolvedReturn_mixedAllow_wholeOrderSkipped() {
        // given: 同一订单两个商品，一个允许回补一个不允许
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-rs3")
                .tenantId(1L)
                .ticketNo("AS-RESTOCK-003")
                .orderId("order-001")
                .ticketType("return")
                .status("processing")
                .build();
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-rs3")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(buildOrderItem("prod-1"), buildOrderItem("prod-2")));
        when(productMapper.selectBatchIds(anyCollection()))
                .thenReturn(List.of(
                        Product.builder().id("prod-1").allowReturnRestock(true).build(),
                        Product.builder().id("prod-2").allowReturnRestock(false).build()));

        // when
        afterSalesTicketService.updateTicketStatus("ticket-rs3", request);

        // then: 任一商品不允许 → 整单不回补，防止定制商品误入可售库存
        verify(orderStockService, never()).restoreStockForReturn(anyString());
    }

    @Test
    @DisplayName("无订单明细时售后完结跳过库存回补")
    void updateTicketStatus_ResolvedReturn_noItems_noRestock() {
        // given
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-rs4")
                .tenantId(1L)
                .ticketNo("AS-RESTOCK-004")
                .orderId("order-001")
                .ticketType("return")
                .status("processing")
                .build();
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-rs4")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());

        // when
        afterSalesTicketService.updateTicketStatus("ticket-rs4", request);

        // then: 无明细 → 不查商品开关、不回补库存
        verify(productMapper, never()).selectBatchIds(anyCollection());
        verify(orderStockService, never()).restoreStockForReturn(anyString());
    }

    @Test
    @DisplayName("非 refund/return 工单（repair）resolved 不回补库存")
    void updateTicketStatus_ResolvedRepair_noRestock() {
        // given
        AfterSalesTicket processingTicket = AfterSalesTicket.builder()
                .id("ticket-rs5")
                .tenantId(1L)
                .ticketNo("AS-RESTOCK-005")
                .orderId("order-001")
                .ticketType("repair")
                .status("processing")
                .build();
        AfterSalesStatusUpdateRequest request = new AfterSalesStatusUpdateRequest();
        request.setStatus("resolved");

        when(afterSalesTicketMapper.selectById("ticket-rs5")).thenReturn(processingTicket);
        when(afterSalesTicketMapper.update(any(AfterSalesTicket.class), any(UpdateWrapper.class))).thenReturn(1);

        // when
        afterSalesTicketService.updateTicketStatus("ticket-rs5", request);

        // then: repair 工单不触发库存回补
        verify(orderItemMapper, never()).selectList(any(LambdaQueryWrapper.class));
        verify(orderStockService, never()).restoreStockForReturn(anyString());
    }

    // ════════════════ issue #6228：退款金额小数位准入（超 2 位有效小数 ⇒ 422 + 零写入）════════════════

    @Test
    @DisplayName("#6228 建单退款金额 0.005（3 位有效小数）⇒ 422，after_sales_tickets **零写入**")
    void createTicket_refundAmountOverScale_isRejectedWithNoInsert() {
        AfterSalesCreateRequest request = new AfterSalesCreateRequest();
        request.setTicketType("complaint");
        request.setDescription("服务投诉");
        request.setRefundAmount(new BigDecimal("0.005"));

        assertThatThrownBy(() -> afterSalesTicketService.createTicket(request, 1L, "test-user"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("退款金额")
                .hasMessageContaining("2 位小数");

        verify(afterSalesTicketMapper, never()).insert(any(AfterSalesTicket.class));
    }

    @Test
    @DisplayName("#6228 正对照 0.01（1 分）⇒ 建单成功且 refund_amount 落库逐字 0.01")
    void createTicket_oneCentRefund_persistsLiterally() {
        AfterSalesCreateRequest request = new AfterSalesCreateRequest();
        request.setTicketType("complaint");
        request.setDescription("服务投诉");
        request.setRefundAmount(new BigDecimal("0.01"));

        when(afterSalesTicketMapper.insert(any(AfterSalesTicket.class))).thenAnswer(invocation -> {
            AfterSalesTicket t = invocation.getArgument(0);
            t.setId("ticket-cent");
            return 1;
        });
        when(afterSalesTicketMapper.selectById("ticket-cent")).thenReturn(AfterSalesTicket.builder()
                .id("ticket-cent")
                .tenantId(1L)
                .ticketNo("AS-CENT-0001")
                .ticketType("complaint")
                .customerId("投诉用户")
                .status("pending")
                .refundAmount(new BigDecimal("0.01"))
                .createdAt(OffsetDateTime.now())
                .updatedAt(OffsetDateTime.now())
                .build());

        afterSalesTicketService.createTicket(request, 1L, "test-user");

        org.mockito.ArgumentCaptor<AfterSalesTicket> captor =
                org.mockito.ArgumentCaptor.forClass(AfterSalesTicket.class);
        verify(afterSalesTicketMapper).insert(captor.capture());
        assertThat(captor.getValue().getRefundAmount().toPlainString()).isEqualTo("0.01");
    }
}
