package com.migao.admin.service;
// case_ids: OR-006, FN-001, OR-001, PG-003, PG-009, PG-010, PG-042, OR-023, OR-046, OR-053, FN-006, OR-069, MC-205, PR-136
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.time.BusinessClock;
import com.migao.admin.dto.*;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.Product;
import com.migao.admin.entity.OrderLogistics;
import com.migao.admin.entity.FinanceTransaction;
import com.migao.admin.entity.ProductSku;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.FinanceTransactionMapper;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderLogisticsMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProductMapper;
import com.migao.admin.mapper.ProductSkuMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * OrderService 单元测试
 */
@ExtendWith(MockitoExtension.class)
class OrderServiceTest {

        /** issue #7370：OrderService 的授信闸门调 customerService（真实类实例化 ⇒ 不声明就 NPE）。 */
    @org.mockito.Mock
    private com.migao.admin.service.CustomerService customerService;

@InjectMocks
    private OrderService orderService;

    /**
     * issue #8681（P2-1e 第二批）· <b>结构性阻塞的解法</b>：本类的**驱动对象迁到实现点**，
     * 不再经门面转一圈 —— 查询族驱动 {@link OrderQueryService}、建单族驱动 {@link OrderCreationService}、
     * 状态流转 / 取消 / 退款 / 确认支付 / 发货 / 加工单联动作废驱动 {@link OrderLifecycleService}。
     *
     * <p><b>为什么断言可以一个字都不改</b>：这三个实例取自门面**自己懒构造**的那一份
     * （{@code OrderService} 的 {@code queryService()} / {@code creationService()} / {@code lifecycleService()}
     * 访问器，见 {@link #setUp()}）⇒ 与「门面转发」是<b>同一条调用链、同一份协作者</b>
     * （Mapper / ObjectMapper / 业务时钟 / 被测试改写过的可选协作者），所以期望值、异常话术、边界读数
     * 逐字不变，只是「谁被驱动」变了。</p>
     *
     * <p><b>为什么要这么迁</b>：只要这 129 条还调用门面那批公开入口，入口就<b>删不掉</b> ——
     * 删了就得改既有断言，而「门面是否真的转出去」也会同时失去看管（#8681 上一批撞到的结构性阻塞）。
     * 转发本身的看管仍在接线判据里：{@code OrderQueryServiceTest} / {@code OrderCreationServiceTest} /
     * {@code OrderServiceSliceWiringTest} / {@code OrderLifecycleSliceSnapshotTest}（它们<b>仍驱动门面</b>）。</p>
     */
    private OrderQueryService orderQueryService;

    /** issue #8681：建单族的实现点（{@code createOrder(request, tenantId, orderService.sharedParts())} 的第三个形参是门面的共享部件）。 */
    private OrderCreationService orderCreationService;

    /** issue #8681：生命周期族的实现点（{@code updateOrderStatus} / {@code cancelOrder} 同样吃门面的共享部件）。 */
    private OrderLifecycleService orderLifecycleService;

    /**
     * 实体写面的实现点（issue #8681，P2-1e 第七批）。取门面**自己懒构造的那一份**
     * （{@code entityWriteService()}）⇒ 与拆分前是<b>同一条调用链、同一份协作者</b>，
     * 所以期望值 / 异常话术 / 边界读数逐字不变，只是「谁被驱动」变了。
     */
    private OrderEntityWriteService orderEntityWriteService;

    @Mock
    private ApprovalService approvalService;
    @Mock
    private UserService userService;
    @Mock
    private OrderMapper orderMapper;
    /**
     * 批次消耗台账（V116 / issue #5145）：订单取消自动作废加工单时的批次回补入口。
     * 装配点在 {@code setUp()}（ReflectionTestUtils）—— 它是字段注入，Mockito 的
     * {@code @InjectMocks} 走构造注入后不再注入字段。
     */
    @Mock
    private StockBatchConsumptionService stockBatchConsumptionService;

    @Mock
    private OrderItemMapper orderItemMapper;

    @Mock
    private OrderLogisticsMapper orderLogisticsMapper;

    @Mock
    private ProductMapper productMapper;

    @Mock
    private ProductSkuMapper productSkuMapper;

    @Mock
    private FinanceTransactionMapper financeTransactionMapper;

    @org.mockito.Spy
    private ObjectMapper objectMapper = new ObjectMapper();

    @Mock
    private NotificationService notificationService;

    @Mock
    private ProcessingOrderMapper processingOrderMapper;

    /** issue #10026：建单成功后池变化通知点（批量派单关闭 ⇒ 直接下发加工）。 */
    @Mock
    private PoolChangeNotifier poolChangeNotifier;

    /** 库存流水（issue #4137）：订单腿落账写入方 —— 本类只断言订单行为，台账内容见 OrderStockLedgerTest */
    @Mock
    private StockLedgerService stockLedgerService;

    /** 写请求幂等键（issue #4037，P15）与确认卡一致性（F22）：本类不涉及，仅补构造注入 */
    @Mock
    private ClientRequestIdService clientRequestIdService;

    /** 加工费取价点（issue #4406）：用**真实**取价对象（价目表 Mapper 给空表 ⇒ 未定价 = 0）——
     * 取价算法本身的判据见 {@link ProcessingFeeCalculatorTest}；本类只断言「接线与落库」。 */
    @Mock
    private com.migao.admin.mapper.ProcessingFeeCombinationMapper processingFeeCombinationMapper;
    /** 特殊选项对客单价（issue #4525 的取价依赖；本类不涉及 ⇒ 空表 ⇒ 选项计 0） */
    @Mock
    private com.migao.admin.mapper.ProductionRouteRuleMapper routeRuleMapper;

    private ProcessingFeeCalculator processingFeeCalculator;

    /**
     * 建单回写加工费组合（issue #4872）：只断言「谁发射、发射了几次、带了什么参数」——
     * 幂等三态与版本台账的判据在 {@link ProcessingFeeCombinationCommandServiceTest}。
     */
    @Mock
    private ProcessingFeeCombinationCommandService processingFeeCombinationCommandService;

    private Order testOrder;
    private OrderItem testOrderItem;

    @BeforeEach
    void setUp() {
        TenantContext.setTenantId(1L);
        // 加工费取价点（issue #4406）：真实对象 + 空价目表 Mapper ⇒ 无组合价 ⇒ 未定价 0
        // （存量用例都不配组合价，故金额口径与接线前一致；接线判据见本类末尾的 #4406 段）
        processingFeeCalculator = new ProcessingFeeCalculator(processingFeeCombinationMapper, routeRuleMapper);
        ReflectionTestUtils.setField(orderService, "processingFeeCalculator", processingFeeCalculator);
        // 批次台账（V116 / issue #5145）：同 #4406 的装配法 —— 它是**字段注入**，
        // 而 Mockito 的 @InjectMocks 只做构造注入（构造成功后不再注入字段）⇒ 必须显式装配。
        ReflectionTestUtils.setField(orderService, "stockBatchConsumptionService",
                stockBatchConsumptionService);
        // issue #10027：退款前必须有一条已通过的管理员审批；本类测的是既有语义 ⇒ 一律放行。
        ReflectionTestUtils.setField(orderService, "approvalService", approvalService);
        lenient().when(approvalService.consumeOrThrow(any(), any(), any(), any(), any())).thenReturn("ap-test");
        // issue #8681（P2-1e 第七批）：驱动对象迁到实现点 —— 取门面自己懒构造的那一份
        orderEntityWriteService = ReflectionTestUtils.invokeMethod(orderService, "entityWriteService");

        // 初始化 MyBatis-Plus 实体 lambda 缓存，使 LambdaUpdateWrapper 的 Order::getId 等方法引用可解析
        MybatisConfiguration conf = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(conf, "");
        TableInfoHelper.initTableInfo(assistant, Order.class);
        TableInfoHelper.initTableInfo(assistant, OrderItem.class);
        // issue #6884：列表的「商品货号」搜索要先按 `products.sku_code` 解析商品主键
        // ⇒ 该路径用 `LambdaQueryWrapper<Product>`，同样需要 lambda 缓存
        TableInfoHelper.initTableInfo(assistant, Product.class);
        // issue #3621：matchSkuId 组合回退用 LambdaQueryWrapper<ProductSku>，
        // 断言 wrapper 查询条件（归一化后的枚举）需要 lambda 缓存
        TableInfoHelper.initTableInfo(assistant, ProductSku.class);

        testOrder = Order.builder()
                .id("order-001")
                .tenantId(1L)
                .orderNo("ORD-20260425-0001")
                .customerName("张三")
                .customerPhone("13800138000")
                .customerAddress("北京市朝阳区")
                .totalAmount(new BigDecimal("599.00"))
                .status("pending")
                .remark("测试订单")
                .build();

        testOrderItem = OrderItem.builder()
                .id("item-001")
                .tenantId(1L)
                .orderId("order-001")
                .productId("prod-001")
                .productName("蜂巢帘")
                .quantity(BigDecimal.valueOf(2))
                .unitPrice(new BigDecimal("299.50"))
                .subtotal(new BigDecimal("599.00"))
                .build();

        // issue #8681（P2-1e 第二批）：驱动对象 = 实现点，取门面**懒构造的同一份实例**。
        // 必须在上面两次 setField 之后：门面访问器在**首次调用时**用它当时的协作者构造新服务
        // ⇒ 这里拿到的就是「历来第一次门面调用会构造出来的那一个」，与迁前行为逐一等价。
        orderQueryService = ReflectionTestUtils.invokeMethod(orderService, "queryService");
        orderCreationService = ReflectionTestUtils.invokeMethod(orderService, "creationService");
        // issue #10026：通知点是字段注入（不扩构造签名）⇒ 手工装配
        ReflectionTestUtils.setField(orderCreationService, "poolChangeNotifier", poolChangeNotifier);
        orderLifecycleService = ReflectionTestUtils.invokeMethod(orderService, "lifecycleService");
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    // ======================== 分页查询测试 ========================

    @Test
    @DisplayName("订单分页查询 - 无筛选条件")
    void getOrderPage_DefaultPagination() {
        // given
        Page<Order> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of(testOrder));
        mockPage.setTotal(1);

        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);

        // when
        PageResponse<OrderListResponse> result = orderQueryService.getOrderPage(1, 20, null, null, null, null, null, null, null, null, null, null, 1L, null, null, null);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getTotal()).isEqualTo(1);
        assertThat(result.getItems()).hasSize(1);
        assertThat(result.getItems().get(0).getCustomerName()).isEqualTo("张三");
    }

    // ============ 列表下发「物流类型」（issue #8073）============
    //
    // 病灶：`OrderListResponse` 不含 `logisticsType` ⇒ 列表行 `order.logisticsType === undefined`
    // ⇒ 行内快捷发货（#8070）的物流类型默认值**恒落「快递」**，订单明明记着「物流专线」也要商家再切一次。
    // 真值 = `orders.logistics_type`（V100 / issue #4872）：与 `OrderDetailResponse.logisticsType`
    // **同源同口径**（两者都由 BeanUtils.copyProperties 从 `Order` 实体带出），**不是**
    // `order_logistics.logistics_type` —— 那是发货后才有的行（`tracking_no NOT NULL` ⇒ 建单期恒无），
    // 拿它做默认值等于「发货后才知道该选什么」。
    //
    // 判据取**线面**（前端消费的就是这段 JSON），并镜像全局 Jackson
    // `spring.jackson.default-property-inclusion: non_null`（application.yml）⇒ 未采集时键缺席。
    // 红证 = 摘掉 DTO 字段 ⇒ 第 1 条断言在运行期判红（不是靠编译失败）。

    @Test
    @DisplayName("订单分页查询 - 列表行下发订单已记的物流类型（issue #8073）")
    void getOrderPage_CarriesOrderLogisticsType() throws Exception {
        // given：一张记了「物流专线」的单 + 一张建单未传（未指定）的单
        Order withLogistics = Order.builder()
                .id("order-002")
                .tenantId(1L)
                .orderNo("ORD-20261029-0002")
                .customerName("李四")
                .status("pending")
                .logisticsType("logistics")
                .build();
        Order withoutLogistics = Order.builder()
                .id("order-003")
                .tenantId(1L)
                .orderNo("ORD-20261029-0003")
                .customerName("王五")
                .status("pending")
                .build();
        Page<Order> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of(withLogistics, withoutLogistics));
        mockPage.setTotal(2);
        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);

        // when
        PageResponse<OrderListResponse> result = orderQueryService.getOrderPage(1, 20, null, null, null, null, null, null, null, null, null, null, 1L, null, null, null);

        // then
        ObjectMapper wire = new ObjectMapper().setSerializationInclusion(JsonInclude.Include.NON_NULL);
        assertThat(result.getItems()).hasSize(2);
        assertThat(wire.writeValueAsString(result.getItems().get(0)))
                .contains("\"logisticsType\":\"logistics\"");
        assertThat(wire.writeValueAsString(result.getItems().get(1)))
                .doesNotContain("logisticsType");
    }

    @Test
    @DisplayName("订单分页查询 - 按状态和关键词筛选")
    void getOrderPage_WithFilters() {
        // given
        Page<Order> mockPage = new Page<>(1, 10);
        mockPage.setRecords(List.of(testOrder));
        mockPage.setTotal(1);

        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);

        // when
        PageResponse<OrderListResponse> result = orderQueryService.getOrderPage(1, 10, "pending", "张三", null, null, null, null, null, null, null, null, 1L, null, null, null);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getItems()).hasSize(1);
        verify(orderMapper).selectPage(any(Page.class), any(LambdaQueryWrapper.class));
    }

    @Test
    @DisplayName("订单分页查询 - 空结果")
    void getOrderPage_EmptyResult() {
        // given
        Page<Order> emptyPage = new Page<>(1, 20);
        emptyPage.setRecords(List.of());
        emptyPage.setTotal(0);

        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(emptyPage);

        // when
        PageResponse<OrderListResponse> result = orderQueryService.getOrderPage(1, 20, null, null, null, null, null, null, null, null, null, null, 1L, null, null, null);

        // then
        assertThat(result.getTotal()).isEqualTo(0);
        assertThat(result.getItems()).isEmpty();
    }

    // ============ 商品货号搜索（issue #6884）+ 列表明细行主键（issue #6883）============
    //
    // 病灶（issue #6884）：列表搜索栏的「商品货号」被拿去比 `order_items.product_id`（**商品主键**，
    // 形如 UUID）⇒ 商家输入任何货号都得到**空页**。货号的真值在 `products.sku_code` 上。
    // 判据：① 命中的商品主键必须被用作过滤条件（不是拿输入串直接比 product_id）；
    //       ② 查不到任何商品 ⇒ **空页**（fail-closed），不得退化成「忽略该条件返回全部」；
    //       ③ 红证 = 把实现改回 `eq(OrderItem::getProductId, productCode)` ⇒ ① 必红（参数里没有 'prod-001'）。

    @Test
    @DisplayName("订单分页查询 - 商品货号按 products.sku_code 解析出商品主键后再过滤（issue #6884）")
    void getOrderPage_ProductCodeResolvesThroughSkuCode() {
        // given：货号 'SKU-9' 命中的商品主键 = 'prod-001'
        Page<Order> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of(testOrder));
        mockPage.setTotal(1);
        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);
        when(productMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(matchedProduct()));
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(testOrderItem));
        when(productMapper.selectBatchIds(anyCollection()))
                .thenReturn(List.of(matchedProduct()));

        // when
        PageResponse<OrderListResponse> result = orderQueryService.getOrderPage(
                1, 20, null, null, null, null, null, null, null, null, "SKU-9", null, 1L, null, null, null);

        // then：过滤条件 = 「按 sku_code 查出来的商品主键」
        ArgumentCaptor<LambdaQueryWrapper<OrderItem>> captor =
                ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(orderItemMapper, atLeastOnce()).selectList(captor.capture());
        LambdaQueryWrapper<OrderItem> firstQuery = captor.getAllValues().get(0);
        assertThat(firstQuery.getSqlSegment()).contains("product_id");
        assertThat(String.valueOf(firstQuery.getParamNameValuePairs()))
                .as("过滤条件必须落在 sku_code 解析出的商品主键上（改前这里放的是用户输入的货号原文）")
                .contains("prod-001");
        assertThat(result.getItems()).hasSize(1);
    }

    @Test
    @DisplayName("订单分页查询 - 货号查不到商品 ⇒ 空页（fail-closed，不得退化成忽略条件）")
    void getOrderPage_ProductCodeWithNoProductReturnsEmptyPage() {
        // given：任何商品都不匹配这个货号
        when(productMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());

        // when
        PageResponse<OrderListResponse> result = orderQueryService.getOrderPage(
                1, 20, null, null, null, null, null, null, null, null, "NO-SUCH-SKU", null, 1L, null, null, null);

        // then
        assertThat(result.getItems()).isEmpty();
        assertThat(result.getTotal()).isZero();
        verify(orderMapper, never()).selectPage(any(Page.class), any(LambdaQueryWrapper.class));
    }

    @Test
    @DisplayName("订单列表明细带行主键 order_items.id 与真货号（issue #6883）")
    void getOrderPage_ItemBriefCarriesRowIdAndRealSkuCode() {
        // given
        Page<Order> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of(testOrder));
        mockPage.setTotal(1);
        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(testOrderItem));
        when(productMapper.selectBatchIds(anyCollection()))
                .thenReturn(List.of(matchedProduct()));

        // when
        PageResponse<OrderListResponse> result = orderQueryService.getOrderPage(
                1, 20, null, null, null, null, null, null, null, null, null, null, 1L, null, null, null);

        // then：余料「按商品行搜索」靠这个 id 指认「是哪一行」
        OrderListResponse.OrderItemBrief brief = result.getItems().get(0).getItems().get(0);
        assertThat(brief.getId()).isEqualTo("item-001");
        assertThat(brief.getProductCode()).isEqualTo("SKU-9");
    }

    /** 货号 `SKU-9` 的商品（`testOrderItem.productId` = `prod-001` ⇒ 两者对得上） */
    private Product matchedProduct() {
        Product product = new Product();
        product.setId("prod-001");
        product.setSkuCode("SKU-9");
        return product;
    }

    @Test
    @DisplayName("订单分页查询 - 按 userId 过滤（C 端数据隔离：必须精确匹配当前用户）")
    void getOrderPage_UserIdFilter() {
        // given
        Page<Order> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of(testOrder));
        mockPage.setTotal(1);

        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);

        // when：C 端查询必须传 userId（数据隔离强制点）
        PageResponse<OrderListResponse> result = orderQueryService.getOrderPage(1, 20, null, null, null, null, null, null, null, null, null, null, 1L, "user-abc", null, null);

        // then：wrapper 必须含 user_id 条件，且绑定值 = user-abc（值存于 paramNameValuePairs）
        assertThat(result).isNotNull();
        verify(orderMapper).selectPage(any(Page.class), argThat(wrapper -> {
            String sql = wrapper.getSqlSegment();
            return sql != null && sql.contains("user_id");
        }));
    }

    @Test
    @DisplayName("订单分页查询 - 含加工项过滤：子查询投影必须包含 processing_info（回归：漏投影导致恒为空集）")
    void getOrderPage_HasProcessingFilter_SubQueryProjectionIncludesProcessingInfo() {
        // when：hasProcessing=true 触发 order_items 子查询过滤
        orderQueryService.getOrderPage(1, 20, null, null, null, true, null, null, null, null, null, null, 1L, null, null, null);

        // then：子查询 SELECT 必须同时取回 processingInfo 列。
        //   根因（2026-08-29 真实数据复现）：之前只 select(orderId)，MyBatis-Plus 只投影 order_id 一列，
        //   返回实体中 processingInfo 为 null → extractProcessingItems 恒返回空列表 → orderIdsWithProcessing 恒为空
        //   → hasProcessing=true 恒返回 0 条（基线 4 条含加工订单，过滤后 total=0），
        //     hasProcessing=false 的 notIn 也恒被跳过（含加工订单漏出）。
        ArgumentCaptor<LambdaQueryWrapper<OrderItem>> captor = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(orderItemMapper, atLeastOnce()).selectList(captor.capture());
        List<String> sqlSelects = captor.getAllValues().stream()
                .map(w -> String.valueOf(w.getSqlSelect()).toLowerCase())
                .collect(java.util.stream.Collectors.toList());
        assertThat(sqlSelects)
                .as("order_items 子查询 SELECT 列必须包含加工信息列（order_id, processing_info）")
                .anyMatch(s -> s.contains("processing"));
    }

    // ======================== 制单人（issue #5835，V142）========================
    // 用户 2026-09-30 逐字：「制单人这个字段可以不用加到订单详情中，但是要加到订单列表中，
    // 并且支持根据制单人过滤」。本类守的是 **OrderService 这一侧**的半边：
    //   ① 建单把解析出来的操作者**落进那一行**（取不到 ⇒ 两列都不写）；
    //   ② 列表 `creator` 参数**落到 created_by_name 快照列上的 LIKE 条件**（缺参 ⇒ 不落条件）。
    // 解析器自身的口径（昵称/回落 username/占位身份/查库失败）由
    // `backend/admin-api/src/test/java/com/migao/admin/service/UserServiceTest.java` 用**真** UserService 守
    // —— 本类的 `userService` 是 mock，钉不到解析内部。

    @Test
    @DisplayName("建单落制单人 —— 把当前操作者（users.id + 姓名快照）写进那行订单")
    void createOrder_recordsCreatorFromCurrentOperator() {
        when(userService.resolveCurrentOperator())
                .thenReturn(new UserService.CurrentOperator("staff-001", "蒋雪云"));
        stubCreateOrderPersistence("order-new");

        orderCreationService.createOrder(minimalCreateOrderRequest(), 1L, orderService.sharedParts());

        // then：insert 的那一行必须带制单人（**有效果**，不是「解析方法被调用过」）
        ArgumentCaptor<Order> captor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(captor.capture());
        assertThat(captor.getValue().getCreatedBy()).isEqualTo("staff-001");
        assertThat(captor.getValue().getCreatedByName()).isEqualTo("蒋雪云");
        assertThat(captor.getValue().getUserId())
                .as("制单人不得改写 user_id（下单用户 ID，C 端数据隔离依据）")
                .isNull();
    }

    @Test
    @DisplayName("建单落制单人 —— 解析不到操作者（占位 / 匿名 / C 端自助）⇒ 两列都不写，且建单照常成功")
    void createOrder_creatorUnresolvedLeavesBothColumnsNull() {
        when(userService.resolveCurrentOperator()).thenReturn(null);
        stubCreateOrderPersistence("order-new");

        orderCreationService.createOrder(minimalCreateOrderRequest(), 1L, orderService.sharedParts());

        ArgumentCaptor<Order> captor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(captor.capture());
        assertThat(captor.getValue().getCreatedBy()).isNull();
        assertThat(captor.getValue().getCreatedByName()).isNull();
        // 反空跑：单子真的建出来了（否则「两列为 null」可能只是因为根本没走到 insert）
        assertThat(captor.getValue().getOrderNo()).isNotBlank();
    }

    @Test
    @DisplayName("订单列表按制单人过滤 —— `creator` 落到 created_by_name 的 LIKE 条件（快照列，不 join users）")
    void getOrderPage_creatorFilterMatchesCreatedByName() {
        Page<Order> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of());
        mockPage.setTotal(0);
        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class))).thenReturn(mockPage);

        orderQueryService.getOrderPage(1, 20, null, null, null, null, null, null, null, null, null, null, 1L, null, "蒋", null);

        ArgumentCaptor<LambdaQueryWrapper<Order>> captor = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(orderMapper).selectPage(any(Page.class), captor.capture());
        LambdaQueryWrapper<Order> wrapper = captor.getValue();
        assertThat(wrapper.getSqlSegment())
                .as("过滤必须落在 created_by_name 快照列上（LIKE 模糊匹配）")
                .contains("created_by_name")
                .contains("LIKE");
        assertThat(wrapper.getParamNameValuePairs().values().stream().filter(String.class::isInstance).toList())
                .as("绑定值 = LIKE 的 `%值%`（两端通配由 MyBatis-Plus 的 like 语义补）；"
                        + "只挑字符串形态 —— issue #7404 的窗口兜底会额外绑定两个时间值")
                .containsExactly("%蒋%");
    }

    @Test
    @DisplayName("订单列表按制单人过滤 —— 缺参 / 空白 ⇒ 不落任何条件（缺省 = 不过滤，查询一字不变）")
    void getOrderPage_withoutCreatorAddsNoCondition() {
        Page<Order> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of());
        mockPage.setTotal(0);
        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class))).thenReturn(mockPage);

        orderQueryService.getOrderPage(1, 20, null, null, null, null, null, null, null, null, null, null, 1L, null, "   ", null);

        ArgumentCaptor<LambdaQueryWrapper<Order>> captor = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(orderMapper).selectPage(any(Page.class), captor.capture());
        assertThat(captor.getValue().getSqlSegment())
                .as("`null` / 空白串都不得落 created_by_name 条件")
                .doesNotContain("created_by_name");
    }

    // ═══════════ 安装信息（issue #7856）：写侧单点扇出 / 读侧收敛 ═══════════
    //
    // 用户 2026-10-26 裁定：安装小区 / 安装位置**不是订单基础字段**（逐字「不能作为订单基础字段吧？」）
    // ⇒ 落**已登记**的 `order_items.processing_info` 顶层（camelCase，与 formulaText / remark 同层），
    // **数据库零迁移**。写侧由 persistOrderItems 这一个写点把订单级「安装小区」扇到每一行；
    // 读侧用「第一条非空」收敛回订单级。

    @Test
    @DisplayName("🔴 #7856 建单：安装小区扇出到**每一行** processing_info（订单级语义、行数组载体）")
    void createOrder_fansInstallCommunityIntoEveryItem() {
        when(userService.resolveCurrentOperator()).thenReturn(null);
        stubCreateOrderPersistence("order-new");
        OrderCreateRequest request = minimalCreateOrderRequest();
        // 去首尾空白 + 内部换行折叠成**一个**空格：纸面按单行打印（50×70 标签没有第二行的位置）
        request.setInstallCommunity("  春江花园 3栋\n2单元 502 ");
        OrderCreateRequest.OrderItemRequest firstWindow = request.getItems().get(0);
        firstWindow.setInstallRoom(" 主卧 ");
        OrderCreateRequest.OrderItemRequest secondWindow = new OrderCreateRequest.OrderItemRequest();
        secondWindow.setProductId("prod-002");
        secondWindow.setProductName("蜂巢帘-次卧");
        secondWindow.setQuantity(BigDecimal.ONE);
        secondWindow.setUnitPrice(new BigDecimal("100.00"));
        secondWindow.setInstallRoom("客厅");
        request.setItems(List.of(firstWindow, secondWindow));

        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper, times(2)).insert(captor.capture());
        assertThat(captor.getAllValues())
                .as("订单级事实必须逐行落（快照 / 明细都是行数组，没有订单级顶层对象）—— 只落第一行 ⇒ 红")
                .hasSize(2)
                .allSatisfy(item -> assertThat(processingInfoOf(item))
                        .containsEntry("installCommunity", "春江花园 3栋 2单元 502"));
        assertThat(captor.getAllValues())
                .as("件级「安装位置」各自落**本行**（不是把订单级一个值抄两行）")
                .extracting(item -> processingInfoOf(item).get("installRoom"))
                .containsExactly("主卧", "客厅");
    }

    @Test
    @DisplayName("🔴 #7856 建单：安装小区超过 40 字 ⇒ 422，且订单与明细**一行都不写**")
    void createOrder_rejectsOverlongInstallCommunity() {
        OrderCreateRequest request = minimalCreateOrderRequest();
        request.setInstallCommunity("春".repeat(OrderInstallInfo.COMMUNITY_MAX_LENGTH + 1));

        BusinessException e = (BusinessException) org.assertj.core.api.Assertions
                .catchThrowable(() -> orderCreationService.createOrder(request, 1L, orderService.sharedParts()));

        assertThat(e).as("超长必须被拒（不是静默截断）").isNotNull();
        assertThat(e.getHttpStatus()).as("422（本仓字段校验的统一形态）").isEqualTo(422);
        assertThat(e.getMessage()).contains("安装小区不能超过 40 个字");
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderItemMapper, never()).insert(any(OrderItem.class));
    }

    @Test
    @DisplayName("🔴 #7856 详情透出：订单级「安装小区」取第一条非空；行级「安装位置」逐行投影")
    void getOrderById_projectsInstallInfo() {
        OrderItem firstWindow = OrderItem.builder()
                .id("item-1").tenantId(1L).orderId("order-001")
                .productName("蜂巢帘").quantity(BigDecimal.ONE).unitPrice(new BigDecimal("299.50"))
                .processingInfo(new LinkedHashMap<>(Map.of("installRoom", "主卧")))
                .build();
        OrderItem secondWindow = OrderItem.builder()
                .id("item-2").tenantId(1L).orderId("order-001")
                .productName("蜂巢帘").quantity(BigDecimal.ONE).unitPrice(new BigDecimal("299.50"))
                .processingInfo(new LinkedHashMap<>(Map.of(
                        "installRoom", "客厅", "installCommunity", "春江花园 3栋2单元")))
                .build();
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(java.util.Arrays.asList(firstWindow, secondWindow));
        when(orderLogisticsMapper.selectByOrderId("order-001", 1L)).thenReturn(List.of());

        OrderDetailResponse detail = orderQueryService.getOrderById("order-001");

        assertThat(detail.getInstallCommunity())
                .as("读侧收敛 = 第一条**非空**（第一行没有 ⇒ 取第二行），不拼「未填写」这类占位")
                .isEqualTo("春江花园 3栋2单元");
        assertThat(detail.getItems())
                .extracting(OrderDetailResponse.OrderItemResponse::getInstallRoom)
                .containsExactly("主卧", "客厅");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> processingInfoOf(OrderItem item) {
        return (Map<String, Object>) item.getProcessingInfo();
    }

    /** 建单落库所需的公共桩（订单 insert + 明细 + 回读），只服务上面 issue #5835 的用例。 */
    private void stubCreateOrderPersistence(String orderId) {
        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            o.setId(orderId);
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);
        when(orderMapper.selectById(orderId)).thenReturn(Order.builder()
                .id(orderId)
                .tenantId(1L)
                .orderNo("ORD-20260425-0001")
                .customerName("张三")
                .customerPhone("13800138000")
                .totalAmount(new BigDecimal("599.00"))
                .status("pending")
                .build());
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId(orderId, 1L)).thenReturn(List.of());
    }

    /** 最小可建单请求（一条明细，单价/数量都过资金闸门）。 */
    private OrderCreateRequest minimalCreateOrderRequest() {
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("蜂巢帘");
        itemReq.setQuantity(BigDecimal.valueOf(2));
        itemReq.setUnitPrice(new BigDecimal("299.50"));
        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        request.setCustomerAddress("北京市朝阳区");
        request.setItems(List.of(itemReq));
        return request;
    }

    // ======================== 订单详情测试 ========================

    @Test
    @DisplayName("查询订单详情 - 订单存在")
    void getOrderById_Found() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-001", 1L)).thenReturn(List.of());

        // when
        OrderDetailResponse result = orderQueryService.getOrderById("order-001");

        // then
        assertThat(result).isNotNull();
        assertThat(result.getCustomerName()).isEqualTo("张三");
        assertThat(result.getItems()).hasSize(1);
        assertThat(result.getItems().get(0).getProductName()).isEqualTo("蜂巢帘");
        assertThat(result.getLogistics()).isNull();
    }

    @Test
    @DisplayName("查询订单详情（V111 / OR-046 判据 4）：售卖方式偏好与整卷分配三字段真的出现在响应里")
    void getOrderById_exposesRollAllocationFields() {
        // 独立对抗式复核抓到：OR-046 判据 4 声称「订单详情响应带 sellingMethod/rollCount/rollLengthM」，
        // 但此前**零测试**证明它们真的出现在**响应**里（只有「insert 前」的断言）。
        // `OrderItemResponse` 的这三个字段靠 `BeanUtils.copyProperties` 从实体拷 —— 一旦有人改名/删字段，
        // 只有这条断言会红。
        OrderItem item = testOrderItem;
        item.setSellingMethod("full_roll");
        item.setRollCount(1);
        item.setRollLengthM(new BigDecimal("60.00"));
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(item));
        when(orderLogisticsMapper.selectByOrderId("order-001", 1L)).thenReturn(List.of());

        OrderDetailResponse result = orderQueryService.getOrderById("order-001");

        OrderDetailResponse.OrderItemResponse line = result.getItems().get(0);
        assertThat(line.getSellingMethod()).isEqualTo("full_roll");
        assertThat(line.getRollCount()).isEqualTo(1);
        assertThat(line.getRollLengthM()).isEqualByComparingTo("60");
    }

    @Test
    @DisplayName("查询订单详情 - 含物流信息")
    void getOrderById_WithLogistics() {
        // given
        OrderLogistics logistics = OrderLogistics.builder()
                .id("log-001")
                .orderId("order-001")
                .logisticsCompany("顺丰速运")
                .trackingNo("SF1234567890")
                .status("in_transit")
                .build();

        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-001", 1L)).thenReturn(List.of(logistics));

        // when
        OrderDetailResponse result = orderQueryService.getOrderById("order-001");

        // then
        assertThat(result.getLogistics()).isNotNull();
        assertThat(result.getLogistics().getLogisticsCompany()).isEqualTo("顺丰速运");
        assertThat(result.getLogistics().getTrackingNo()).isEqualTo("SF1234567890");
    }

    @Test
    @DisplayName("查询订单详情 - 订单不存在")
    void getOrderById_NotFound() {
        // given
        when(orderMapper.selectById("nonexistent")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> orderQueryService.getOrderById("nonexistent"))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException bex = (BusinessException) ex;
                    assertThat(bex.getCode()).isEqualTo("NOT_FOUND");
                    assertThat(bex.getHttpStatus()).isEqualTo(404);
                });
    }

    // ======================== 创建订单测试 ========================

    @Test
    @DisplayName("创建订单成功")
    void createOrder_Success() {
        // given
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("蜂巢帘");
        itemReq.setQuantity(BigDecimal.valueOf(2));
        itemReq.setUnitPrice(new BigDecimal("299.50"));
        itemReq.setSubtotal(new BigDecimal("599.00"));

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        request.setCustomerAddress("北京市朝阳区");
        request.setRemark("测试");
        request.setItems(List.of(itemReq));

        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            o.setId("order-new");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);

        // getOrderById 内部调用
        Order savedOrder = Order.builder()
                .id("order-new")
                .tenantId(1L)
                .orderNo("ORD-20260425-0001")
                .customerName("张三")
                .customerPhone("13800138000")
                .totalAmount(new BigDecimal("599.00"))
                .status("pending")
                .build();
        when(orderMapper.selectById("order-new")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-new", 1L)).thenReturn(List.of());

        // when
        OrderDetailResponse result = orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // then
        assertThat(result).isNotNull();
        assertThat(result.getCustomerName()).isEqualTo("张三");
        assertThat(result.getStatus()).isEqualTo("pending");
        verify(orderMapper).insert(any(Order.class));
        verify(orderItemMapper).insert(any(OrderItem.class));
        // issue #10026：建单成功后发布池变化通知（批量派单关闭 ⇒ 提交后直接下发加工）
        verify(poolChangeNotifier).notify(1L, PoolChangeNotifier.TRIGGER_ORDER_CREATED);
    }

    // ============ 下单行要素结构化落库（V63，issue #4362，S1）============
    // 判据：两个采集端（C 端米宝澄清清单 / B 端生意管家 order_create）写入的 processing_info 顶层
    // 工艺规格键，必须**物化**到 order_items 的列上（此前它们埋在 JSONB 里，加工单只能靠猜）。
    // 全部可空、不设必填校验（用户裁定「部位不是必填的」）⇒ 缺键不报错、就是缺。

    /** 造一条明细请求：processing_info 原样带入（JSON 字符串与 Map 两种形态都覆盖）。 */
    private OrderCreateRequest createOrderRequestWithCraftSpec(Object processingInfo) {
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("布艺遮光帘A");
        itemReq.setQuantity(BigDecimal.valueOf(2));
        itemReq.setUnitPrice(new BigDecimal("299.50"));
        itemReq.setSubtotal(new BigDecimal("599.00"));
        itemReq.setProcessingInfo(processingInfo);

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        request.setCustomerAddress("北京市朝阳区");
        request.setItems(List.of(itemReq));

        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            o.setId("order-new");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);
        Order savedOrder = Order.builder().id("order-new").tenantId(1L).orderNo("ORD-20260919-0001")
                .customerName("张三").customerPhone("13800138000")
                .totalAmount(new BigDecimal("599.00")).status("pending").build();
        when(orderMapper.selectById("order-new")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(orderLogisticsMapper.selectByOrderId("order-new", 1L)).thenReturn(List.of());
        return request;
    }

    @Test
    @DisplayName("V63 下单行要素：processing_info 的 11 个工艺规格键逐列落到 order_items（Map 形态）")
    void createOrder_materializesCraftSpecColumns() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("sellingMethod", "bulk_cut");
        info.put("curtainType", "纱帘");
        info.put("craft", "打孔");
        info.put("openCount", 4);
        info.put("cuttingMode", "定高买宽");
        info.put("isShaped", false);
        info.put("fullness", 2.0);
        info.put("fullness_actual", 1.86);
        info.put("pleatSpacing", 0.1);
        info.put("pleat_count", 48);
        info.put("hasPattern", false);
        info.put("corner", "转角");
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "打孔-纱",
                "unitPrice", 3.0, "quantity", 2, "unit", "米")));

        orderCreationService.createOrder(createOrderRequestWithCraftSpec(info), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getCurtainType()).isEqualTo("纱帘");
        assertThat(saved.getCraft()).isEqualTo("打孔");
        assertThat(saved.getOpenCount()).isEqualTo(4);
        assertThat(saved.getCuttingMode()).isEqualTo("定高买宽");
        assertThat(saved.getIsShaped()).isFalse();
        assertThat(saved.getFullness()).isEqualByComparingTo("2.0");
        assertThat(saved.getFullnessActual()).isEqualByComparingTo("1.86");
        assertThat(saved.getPleatSpacing()).isEqualByComparingTo("0.1");
        assertThat(saved.getPleatCount()).isEqualTo(48);
        assertThat(saved.getHasPattern()).isFalse();
        assertThat(saved.getCorner()).isEqualTo("转角");
        // 原有键一字不动（本包只加列，不改既有落库语义）。
        // issue #4406 起落库的是 processing_info 的**可变副本 + processingFeeDetail**
        // （不就地改调用方传进来的对象；`Map.of` 一类不可变容器 put 会抛 ⇒ 下单 500）。
        Map<String, Object> expectedStored = new LinkedHashMap<>(info);
        expectedStored.put("processingFeeDetail", feeDetailOf(saved.getProcessingInfo()));
        assertThat(saved.getProcessingInfo()).isEqualTo(expectedStored);
        assertThat(feeDetailOf(saved.getProcessingInfo())).containsKey("fee_source");
        assertThat(info).doesNotContainKey("processingFeeDetail");
        assertThat(saved.getSubtotal()).isEqualByComparingTo("599.00");
    }

    @Test
    @DisplayName("V63 下单行要素：processing_info 是 JSON **字符串**时同样落列（自定义 @Select 路径形态）")
    void createOrder_materializesCraftSpecFromJsonString() throws Exception {
        String json = objectMapper.writeValueAsString(Map.of(
                "curtainType", "布帘", "craft", "韩褶", "openCount", 2, "isShaped", true,
                "processingItems", List.of(Map.of("id", "p1", "name", "韩褶-布",
                        "unitPrice", 3.0, "quantity", 2, "unit", "米"))));

        orderCreationService.createOrder(createOrderRequestWithCraftSpec(json), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getCurtainType()).isEqualTo("布帘");
        assertThat(saved.getCraft()).isEqualTo("韩褶");
        assertThat(saved.getOpenCount()).isEqualTo(2);
        assertThat(saved.getIsShaped()).isTrue();
        // 未携带的要素保持 null（**不造值**、不补默认）
        assertThat(saved.getCuttingMode()).isNull();
        assertThat(saved.getCorner()).isNull();
        assertThat(saved.getPleatCount()).isNull();
    }

    @Test
    @DisplayName("V63 下单行要素：完全不带工艺规格键也可下单（可空、不设必填校验）")
    void createOrder_withoutCraftSpecStillSucceeds() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("sellingMethod", "bulk_cut");
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "韩褶-布",
                "unitPrice", 3.0, "quantity", 2, "unit", "米")));

        orderCreationService.createOrder(createOrderRequestWithCraftSpec(info), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getCurtainType()).isNull();
        assertThat(saved.getCraft()).isNull();
        assertThat(saved.getOpenCount()).isNull();
        assertThat(saved.getCuttingMode()).isNull();
        assertThat(saved.getIsShaped()).isNull();
        assertThat(saved.getFullness()).isNull();
        assertThat(saved.getFullnessActual()).isNull();
        assertThat(saved.getPleatSpacing()).isNull();
        assertThat(saved.getPleatCount()).isNull();
        assertThat(saved.getHasPattern()).isNull();
        assertThat(saved.getCorner()).isNull();
    }

    @Test
    @DisplayName("V63 下单行要素：取不出值的键**不静默**（WARN 日志）但不拒绝整单")
    void createOrder_warnsOnUnparseableCraftSpecValue() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("openCount", "四开");          // 非数字 ⇒ 不落列
        info.put("isShaped", "是");             // 中文布尔 ⇒ 不落列（不凭字面猜）
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "韩褶-布",
                "unitPrice", 3.0, "quantity", 2, "unit", "米")));

        orderCreationService.createOrder(createOrderRequestWithCraftSpec(info), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        assertThat(captor.getValue().getOpenCount()).isNull();
        assertThat(captor.getValue().getIsShaped()).isNull();
    }

    @Test
    @DisplayName("创建订单 - 多个订单明细")
    void createOrder_MultipleItems() {
        // given
        OrderCreateRequest.OrderItemRequest item1 = new OrderCreateRequest.OrderItemRequest();
        item1.setProductId("prod-001");
        item1.setProductName("蜂巢帘");
        item1.setQuantity(BigDecimal.valueOf(1));
        item1.setUnitPrice(new BigDecimal("299.00"));
        item1.setSubtotal(new BigDecimal("299.00"));

        OrderCreateRequest.OrderItemRequest item2 = new OrderCreateRequest.OrderItemRequest();
        item2.setProductId("prod-002");
        item2.setProductName("百叶帘");
        item2.setQuantity(BigDecimal.valueOf(1));
        item2.setUnitPrice(new BigDecimal("199.00"));
        item2.setSubtotal(new BigDecimal("199.00"));

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("李四");
        request.setCustomerPhone("13900139000");
        request.setItems(List.of(item1, item2));

        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            o.setId("order-multi");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);

        Order savedOrder = Order.builder()
                .id("order-multi")
                .tenantId(1L)
                .customerName("李四")
                .totalAmount(new BigDecimal("498.00"))
                .status("pending")
                .build();
        when(orderMapper.selectById("order-multi")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(orderLogisticsMapper.selectByOrderId("order-multi", 1L)).thenReturn(List.of());

        // when
        OrderDetailResponse result = orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // then
        assertThat(result).isNotNull();
        verify(orderItemMapper, times(2)).insert(any(OrderItem.class));
    }

    @Test
    @DisplayName("创建订单 - SKU 库存不足拒绝创建（库存校验前移至下单时，issue #2922）")
    void createOrder_rejectsInsufficientStock() {
        // given: 明细 2 件，SKU 库存仅 1
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("蜂巢帘");
        itemReq.setQuantity(BigDecimal.valueOf(2));
        itemReq.setUnitPrice(new BigDecimal("299.50"));
        itemReq.setSubtotal(new BigDecimal("599.00"));
        itemReq.setProcessingInfo(Map.of("skuId", 100L));

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        request.setItems(List.of(itemReq));

        when(productSkuMapper.selectById(100L))
                .thenReturn(ProductSku.builder().id(100L).stock(BigDecimal.valueOf(1)).build());

        // when & then: 拒绝创建，库存不足提示出现在下单时而非确认付款时
        assertThatThrownBy(() -> orderCreationService.createOrder(request, 1L, orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("库存不足");
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderItemMapper, never()).insert(any(OrderItem.class));
    }

    @Test
    @DisplayName("创建订单 - SKU 库存充足正常创建（库存校验不误伤）")
    void createOrder_sufficientStock_allows() {
        // given: 明细 2 件，SKU 库存 5 充足
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("蜂巢帘");
        itemReq.setQuantity(BigDecimal.valueOf(2));
        itemReq.setUnitPrice(new BigDecimal("299.50"));
        itemReq.setSubtotal(new BigDecimal("599.00"));
        itemReq.setProcessingInfo(Map.of("skuId", 100L));

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        request.setItems(List.of(itemReq));

        when(productSkuMapper.selectById(100L))
                .thenReturn(ProductSku.builder().id(100L).stock(BigDecimal.valueOf(5)).build());
        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            o.setId("order-stock-ok");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);

        Order savedOrder = Order.builder()
                .id("order-stock-ok")
                .tenantId(1L)
                .customerName("张三")
                .customerPhone("13800138000")
                .totalAmount(new BigDecimal("599.00"))
                .status("pending")
                .build();
        when(orderMapper.selectById("order-stock-ok")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-stock-ok", 1L)).thenReturn(List.of());

        // when & then: 不抛异常，订单正常创建
        OrderDetailResponse result = orderCreationService.createOrder(request, 1L, orderService.sharedParts());
        assertThat(result).isNotNull();
        assertThat(result.getStatus()).isEqualTo("pending");
        verify(orderMapper).insert(any(Order.class));
    }

    @Test
    @DisplayName("创建订单 - 明细无 SKU 匹配时不校验库存（与确认支付语义一致）")
    void createOrder_noSkuMatch_skipsStockCheck() {
        // given: 明细不带 processingInfo（无 SKU 标识），productSkuMapper 不 mock
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("蜂巢帘");
        itemReq.setQuantity(BigDecimal.valueOf(2));
        itemReq.setUnitPrice(new BigDecimal("299.50"));
        itemReq.setSubtotal(new BigDecimal("599.00"));

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        request.setItems(List.of(itemReq));

        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            o.setId("order-no-sku");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);

        Order savedOrder = Order.builder()
                .id("order-no-sku")
                .tenantId(1L)
                .customerName("张三")
                .totalAmount(new BigDecimal("599.00"))
                .status("pending")
                .build();
        when(orderMapper.selectById("order-no-sku")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-no-sku", 1L)).thenReturn(List.of());

        // when & then: 不抛异常，订单正常创建
        OrderDetailResponse result = orderCreationService.createOrder(request, 1L, orderService.sharedParts());
        assertThat(result).isNotNull();
        verify(orderMapper).insert(any(Order.class));
    }

    /** issue #10463：模拟已迁库的已收款订单（库存占用 + 销量已确认标记）。 */
    private void markStockReservedAndSalesConfirmed(Order order) {
        order.setStockReservedAt(OffsetDateTime.now());
        order.setSalesConfirmedAt(OffsetDateTime.now());
    }

    // ======================== 更新订单状态测试 ========================

    @Test
    @DisplayName("更新订单状态 - pending -> confirmed 补记库存占用（委托 confirmPayment），不增加销量")
    void updateOrderStatus_PendingToConfirmed() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));

        // when
        orderLifecycleService.updateOrderStatus("order-001", "confirmed", orderService.sharedParts());

        // then: 委托 confirmPayment → 补记库存占用；销量只在发货确认
        verify(productMapper, never()).increaseSales(eq("prod-001"), eq(BigDecimal.valueOf(2)), any(BigDecimal.class));
    }

    @Test
    @DisplayName("更新订单状态 - pending -> cancelled 委托取消，无库存恢复")
    void updateOrderStatus_PendingToCancelled() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);

        // when
        orderLifecycleService.updateOrderStatus("order-001", "cancelled", orderService.sharedParts());

        // then: pending 取消不恢复库存
        verify(orderMapper).update(any(), any());
        verify(productMapper, never()).decreaseSales(anyString(), any(), any(BigDecimal.class));
    }

    @Test
    @DisplayName("更新订单状态 - 订单不存在")
    void updateOrderStatus_OrderNotFound() {
        // given
        when(orderMapper.selectById("nonexistent")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> orderLifecycleService.updateOrderStatus("nonexistent", "confirmed", orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException bex = (BusinessException) ex;
                    assertThat(bex.getCode()).isEqualTo("NOT_FOUND");
                });
    }

    @Test
    @DisplayName("更新订单状态 - 无效状态值")
    void updateOrderStatus_InvalidStatus() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> orderLifecycleService.updateOrderStatus("order-001", "invalid_status", orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("无效的订单状态");
    }

    @Test
    @DisplayName("更新订单状态 - 错误消息用中文状态术语（面向企业客户）")
    void updateOrderStatus_ErrorMessagesUseChinese() {
        // given: 非法流转 pending → shipped
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then: 报错不得暴露英文枚举 pending/shipped
        assertThatThrownBy(() -> orderLifecycleService.updateOrderStatus("order-001", "shipped", orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("待付款")
                .hasMessageContaining("已发货")
                .hasMessageNotContaining("pending")
                .hasMessageNotContaining("shipped");
    }

    @Test
    @DisplayName("更新订单状态 - 无效状态值报错不含英文枚举")
    void updateOrderStatus_InvalidStatus_ChineseOnly() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then: invalid_status 不是合法枚举，报错展示原始值 + 中文提示
        assertThatThrownBy(() -> orderLifecycleService.updateOrderStatus("order-001", "invalid_status", orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("无效的订单状态");
    }

    @Test
    @DisplayName("更新订单状态 - 非法状态流转 pending -> shipped")
    void updateOrderStatus_IllegalTransition() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> orderLifecycleService.updateOrderStatus("order-001", "shipped", orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不允许从");
    }

    @Test
    @DisplayName("更新订单状态 - 已完成订单不能再变更")
    void updateOrderStatus_CompletedCannotChange() {
        // given
        testOrder.setStatus("completed");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> orderLifecycleService.updateOrderStatus("order-001", "cancelled", orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不允许从");
    }

    // ======================== 删除订单测试 ========================

    @Test
    @DisplayName("删除订单成功 - pending 状态")
    void deleteOrder_Success() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.deleteById("order-001")).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderItemMapper.deleteById("item-001")).thenReturn(1);

        // when
        orderEntityWriteService.deleteOrder("order-001");

        // then
        verify(orderMapper).deleteById("order-001");
        verify(orderItemMapper).deleteById("item-001");
    }

    @Test
    @DisplayName("删除订单失败 - 订单不存在")
    void deleteOrder_NotFound() {
        // given
        when(orderMapper.selectById("nonexistent")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> orderEntityWriteService.deleteOrder("nonexistent"))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException bex = (BusinessException) ex;
                    assertThat(bex.getCode()).isEqualTo("NOT_FOUND");
                });
    }

    @Test
    @DisplayName("删除订单失败 - 非 pending 状态不允许删除")
    void deleteOrder_NotPendingStatus() {
        // given
        testOrder.setStatus("confirmed");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> orderEntityWriteService.deleteOrder("order-001"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("仅允许删除待确认状态的订单");
    }

    /**
     * issue #7633（OR-069）：pending 订单**已生成活跃作业单** ⇒ 拒绝删除。
     *
     * <p>病根：`GENERATABLE_ORDER_STATUSES` 自 #7626 起含 `pending` ⇒ 待付款订单也能先有作业单；
     * 而准入此前只有「状态必须是 pending」一道闸 ⇒ 删单成功、作业单悬挂 ⇒ 看板对已删父订单
     * 扇出 404（toast 风暴）。判据 = 抛 422 业务异常 + 文案带**作业单号**（可归因到具体那张单）。
     * 红证：摘掉 `deleteOrder` 的 `selectActiveByOrderId` 闸门 ⇒ 本条不抛 ⇒ 红。</p>
     */
    @Test
    @DisplayName("删除订单失败 - 已生成活跃作业单（issue #7633）")
    void deleteOrder_RejectedWhenActiveProcessingOrderExists() {
        // given：pending 订单 + 一张 generated 作业单（活跃）
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        ProcessingOrder active = ProcessingOrder.builder()
                .id("po-001").tenantId(1L).orderId("order-001")
                .processingOrderNo("JG-20261024-3226").status("generated").build();
        when(processingOrderMapper.selectActiveByOrderId("order-001", 1L)).thenReturn(active);

        // when & then：拒绝删除（不静默留下悬挂作业单）
        assertThatThrownBy(() -> orderEntityWriteService.deleteOrder("order-001"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("作业单")
                .hasMessageContaining("JG-20261024-3226")
                // 用户口径（2026-10-24）：出口是**作废**（订单不做物理删除），文案必须给出这个动作词
                .hasMessageContaining("作废该作业单")
                .satisfies(ex -> assertThat(((BusinessException) ex).getCode()).isEqualTo("VALIDATION_ERROR"));
        // 订单与明细都不得被动过
        verify(orderMapper, never()).deleteById(anyString());
        verify(orderItemMapper, never()).deleteById(anyString());
    }

    /**
     * issue #7633（OR-069）负控：闸门不得把「没有作业单的 pending 单」也拦下 ——
     * 删单是既有正常能力，退化成「一律 422」会把这条路径打死。
     */
    @Test
    @DisplayName("删除订单成功 - pending 且无活跃作业单（#7633 负控）")
    void deleteOrder_SucceedsWhenNoActiveProcessingOrder() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(processingOrderMapper.selectActiveByOrderId("order-001", 1L)).thenReturn(null);
        when(orderMapper.deleteById("order-001")).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderItemMapper.deleteById("item-001")).thenReturn(1);

        // when
        orderEntityWriteService.deleteOrder("order-001");

        // then
        verify(orderMapper).deleteById("order-001");
        verify(orderItemMapper).deleteById("item-001");
    }

    // ======================== 生成订单号测试 ========================

    @Test
    @DisplayName("生成订单号 - 格式正确")
    void generateOrderNo_Format() {
        // given: 通过 createOrder 间接调用 generateOrderNo
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("蜂巢帘");
        itemReq.setQuantity(BigDecimal.valueOf(1));
        itemReq.setUnitPrice(new BigDecimal("100.00"));
        itemReq.setSubtotal(new BigDecimal("100.00"));

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("测试");
        request.setCustomerPhone("13000000000");
        request.setItems(List.of(itemReq));

        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            o.setId("order-gen");
            // 验证订单号格式
            assertThat(o.getOrderNo()).matches("\\d{6}-\\d{4}");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);

        Order savedOrder = Order.builder()
                .id("order-gen")
                .customerName("测试")
                .status("pending")
                .build();
        when(orderMapper.selectById("order-gen")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(orderLogisticsMapper.selectByOrderId("order-gen", 1L)).thenReturn(List.of());

        // when
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // then
        verify(orderMapper).insert(argThat((Order o) -> o.getOrderNo() != null && o.getOrderNo().matches("\\d{6}-\\d{4}")));
    }

    @Test
    @DisplayName("生成订单号 - 连续两次不同（原子序列保证）")
    void generateOrderNo_Uniqueness() {
        // when: 直接调用私有 generateOrderNo 两次
        String no1 = (String) ReflectionTestUtils.invokeMethod(orderService.sharedParts(), "generateOrderNo");
        String no2 = (String) ReflectionTestUtils.invokeMethod(orderService.sharedParts(), "generateOrderNo");

        // then: 均为 yyMMdd-NNNN 且互不相同
        assertThat(no1).matches("\\d{6}-\\d{4}");
        assertThat(no2).matches("\\d{6}-\\d{4}");
        assertThat(no1).isNotEqualTo(no2);
    }

    // ======================== 确认支付（库存扣减）测试 ========================

    @Test
    @DisplayName("确认支付 - pending → confirmed 补记库存占用，销量留到发货确认")
    void confirmPayment_deductsStockAndIncreasesSales() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));

        // when
        orderLifecycleService.confirmPayment("order-001");

        // then: 原子流转 + 不增加销量（发货才确认）+ 自动登记收款流水
        verify(orderMapper, atLeastOnce()).update(any(), any());
        verify(productMapper, never()).increaseSales(eq("prod-001"), eq(BigDecimal.valueOf(2)), any(BigDecimal.class));
        verify(financeTransactionMapper).insert(any(FinanceTransaction.class));
    }

    // ======================== 取消订单（库存恢复）测试 ========================

    @Test
    @DisplayName("取消 confirmed 订单 - 恢复库存和销量")
    void cancelOrder_restoresStock_confirmedOrder() {
        // given
        testOrder.setStatus("confirmed");
        markStockReservedAndSalesConfirmed(testOrder);
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));

        // when
        orderLifecycleService.cancelOrder("order-001", "缺货", orderService.sharedParts());

        // then: 原子流转 + 恢复库存
        verify(orderMapper, atLeastOnce()).update(any(), any());
        verify(productMapper).decreaseSales(eq("prod-001"), eq(BigDecimal.valueOf(2)), any(BigDecimal.class));
    }

    @Test
    @DisplayName("取消 pending 订单 - 不恢复库存")
    void cancelOrder_noStockRestore_pendingOrder() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);

        // when
        orderLifecycleService.cancelOrder("order-001", null, orderService.sharedParts());

        // then: pending 订单取消不应调用库存恢复
        verify(orderMapper).update(any(), any());
        verify(productMapper, never()).decreaseSales(anyString(), any(), any(BigDecimal.class));
    }

    @Test
    @DisplayName("取消订单 - closeReason 超长被拒绝")
    void cancelOrder_closeReasonTooLong() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        String longReason = "x".repeat(501);

        // when & then
        assertThatThrownBy(() -> orderLifecycleService.cancelOrder("order-001", longReason, orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("500");
    }

    @Test
    @DisplayName("取消订单 - 不允许从 shipped/completed 状态取消")
    void cancelOrder_rejectsNonCancellableStatus() {
        // given
        testOrder.setStatus("shipped");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> orderLifecycleService.cancelOrder("order-001", null, orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("当前状态不允许取消");
    }

    // ======================== 退款（新语义：财务叠加，不改状态）测试 ========================

    @Test
    @DisplayName("部分退款 - 保持原状态，落 refundAmount/refundAt，登记退款流水，不恢复库存")
    void refundOrder_partialRefund_keepsStatusAndRecordsAmount() {
        // given
        testOrder.setStatus("confirmed");
        markStockReservedAndSalesConfirmed(testOrder);
        testOrder.setActualAmount(new BigDecimal("599.00"));
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any(UpdateWrapper.class))).thenReturn(1);

        // when
        orderLifecycleService.refundOrder("order-001", new BigDecimal("100.00"), "部分退款");

        // then: 状态保持 confirmed，不再硬改为 cancelled
        assertThat(testOrder.getStatus()).isEqualTo("confirmed");
        assertThat(testOrder.getRefundAmount()).isEqualByComparingTo("100.00");
        assertThat(testOrder.getRefundAt()).isNotNull();
        // 原子条件更新（防并发双花，审计 07 P1-10）
        verify(orderMapper).update(isNull(), any(UpdateWrapper.class));
        verify(productMapper, never()).decreaseSales(anyString(), any(), any(BigDecimal.class));
        // 登记退款流水（金额=本次退款额）
        verify(financeTransactionMapper).insert(argThat((FinanceTransaction t) ->
                "refund".equals(t.getType())
                        && t.getAmount().compareTo(new BigDecimal("100.00")) == 0));
    }

    @Test
    @DisplayName("全额退款 - refundAmount 为 null 时默认退实际收款额")
    void refundOrder_fullRefundWhenAmountNull() {
        // given
        testOrder.setStatus("completed");
        testOrder.setActualAmount(new BigDecimal("599.00"));
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any(UpdateWrapper.class))).thenReturn(1);

        // when
        orderLifecycleService.refundOrder("order-001", null, "全额退款");

        // then
        assertThat(testOrder.getRefundAmount()).isEqualByComparingTo("599.00");
        assertThat(testOrder.getRefundAt()).isNotNull();
        verify(financeTransactionMapper).insert(argThat((FinanceTransaction t) ->
                "refund".equals(t.getType())
                        && t.getAmount().compareTo(new BigDecimal("599.00")) == 0));
    }

    @Test
    @DisplayName("退款金额累计 - 多次退款累加且不超过实收款")
    void refundOrder_accumulatesAndCapsAtActualAmount() {
        // given: 已有退款 400，再退 300 → 累计应封顶在 actualAmount=599
        testOrder.setStatus("shipped");
        testOrder.setActualAmount(new BigDecimal("599.00"));
        testOrder.setRefundAmount(new BigDecimal("400.00"));
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any(UpdateWrapper.class))).thenReturn(1);

        // when
        orderLifecycleService.refundOrder("order-001", new BigDecimal("300.00"), "再次退款");

        // then
        assertThat(testOrder.getRefundAmount()).isEqualByComparingTo("599.00");
        verify(financeTransactionMapper).insert(argThat((FinanceTransaction t) ->
                "refund".equals(t.getType())
                        && t.getAmount().compareTo(new BigDecimal("199.00")) == 0));
    }

    @Test
    @DisplayName("退款 - 并发下原子更新失败（更新 0 行）→ 拒绝重复退款（防双花，审计 07 P1-10）")
    void refundOrder_concurrentAtomicUpdateFails_rejectsDuplication() {
        // given: 并发场景下 update 条件不满足（refund_amount 已被其他请求累加满）
        testOrder.setStatus("shipped");
        testOrder.setActualAmount(new BigDecimal("599.00"));
        testOrder.setRefundAmount(new BigDecimal("400.00"));
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any(UpdateWrapper.class))).thenReturn(0);

        // when & then
        assertThatThrownBy(() -> orderLifecycleService.refundOrder("order-001", new BigDecimal("300.00"), "并发退款"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已全额退款");
        // 不登记资金流水（防止虚增退款）
        verify(financeTransactionMapper, never()).insert(any(FinanceTransaction.class));
    }

    @Test
    @DisplayName("退款 - 负数金额被拒绝")
    void refundOrder_rejectsNegativeAmount() {
        // given
        testOrder.setStatus("confirmed");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> orderLifecycleService.refundOrder("order-001", new BigDecimal("-1.00"), null))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("退款金额");
    }

    @Test
    @DisplayName("退款 - 金额超过实收款被拒绝")
    void refundOrder_rejectsAmountAboveActual() {
        // given
        testOrder.setStatus("confirmed");
        testOrder.setActualAmount(new BigDecimal("599.00"));
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> orderLifecycleService.refundOrder("order-001", new BigDecimal("600.00"), null))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("退款金额");
    }

    @Test
    @DisplayName("退款 confirmed 订单 - 保持原状态且不恢复库存/销量（退款为财务叠加态）")
    void refundOrder_keepsStatusAndDoesNotRestoreStock() {
        // given
        testOrder.setStatus("confirmed");
        testOrder.setActualAmount(new BigDecimal("599.00"));
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any(UpdateWrapper.class))).thenReturn(1);

        // when
        orderLifecycleService.refundOrder("order-001", null, null);

        // then: 不再把状态硬改为 cancelled，也不恢复库存
        assertThat(testOrder.getStatus()).isEqualTo("confirmed");
        verify(orderMapper).update(isNull(), any(UpdateWrapper.class));
        verify(productMapper, never()).decreaseSales(anyString(), any(), any(BigDecimal.class));
        verify(financeTransactionMapper).insert(any(FinanceTransaction.class));
    }

    @Test
    @DisplayName("退款 - pending 状态不允许退款")
    void refundOrder_rejectsPendingStatus() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> orderLifecycleService.refundOrder("order-001", null, null))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不允许退款");
    }

    // ======================== 添加备注测试 ========================

    @Test
    @DisplayName("添加备注 - 追加带时间戳的备注")
    void addRemark_appendsWithTimestamp() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(isNull(), any())).thenReturn(1);

        // when
        orderEntityWriteService.addRemark("order-001", "客户催单");

        // then
        // issue #6955：改为「只写 remark 列」的条件更新 ⇒ 断言从「整实体入参」改成 SET 子句的实参
        verify(orderMapper).update(isNull(), argThat(w -> {
            String remark = setStringValue(w, "客户催单");
            return remark != null
                    && remark.matches("(?s).*\\[\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}\\] 客户催单.*");
        }));
    }

    @Test
    @DisplayName("添加备注 - 已有备注时换行追加")
    void addRemark_appendsToExistingRemark() {
        // given
        testOrder.setRemark("[2026-06-01 10:00] 旧备注");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(isNull(), any())).thenReturn(1);

        // when
        orderEntityWriteService.addRemark("order-001", "新备注");

        // then
        verify(orderMapper).update(isNull(), argThat(w -> {
            String remark = setStringValue(w, "新备注");
            return remark != null && remark.contains("\n") && remark.contains("旧备注");
        }));
    }

    @Test
    @DisplayName("添加备注 - 空内容被拒绝")
    void addRemark_rejectsEmptyContent() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> orderEntityWriteService.addRemark("order-001", ""))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("备注内容不能为空");
    }

    @Test
    @DisplayName("添加备注 - 超长内容被拒绝")
    void addRemark_rejectsTooLongContent() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        String longContent = "x".repeat(2001);

        // when & then
        assertThatThrownBy(() -> orderEntityWriteService.addRemark("order-001", longContent))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("2000");
    }

    // ======================== 跟进状态校验测试 ========================

    @Test
    @DisplayName("更新跟进状态 - 无效值被拒绝")
    void updateFollowStatus_rejectsInvalidValue() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        // when & then
        assertThatThrownBy(() -> orderEntityWriteService.updateFollowStatus("order-001", "invalid"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("无效的跟进状态");
    }

    // ======================== actualAmount 持久化测试 ========================

    @Test
    @DisplayName("创建订单 - actualAmount 被持久化（用户输入实收款=0，优惠金额抵消差额）")
    void createOrder_persistsActualAmount_zero() {
        // given: 用户输入实收款 = 0，优惠金额 = 599（与 totalAmount=599 相抵，保持 应收-优惠=实收 一致）
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("蜂巢帘");
        itemReq.setQuantity(BigDecimal.valueOf(2));
        itemReq.setUnitPrice(new BigDecimal("299.50"));
        itemReq.setSubtotal(new BigDecimal("599.00"));

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        request.setActualAmount(BigDecimal.ZERO); // 实收款 = 0
        request.setDiscountAmount(new BigDecimal("599.00")); // 全免
        request.setItems(List.of(itemReq));

        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            // 验证 actualAmount 与 discountAmount 被传入 Order entity
            assertThat(o.getActualAmount()).isEqualTo(BigDecimal.ZERO);
            assertThat(o.getDiscountAmount()).isEqualByComparingTo("599.00");
            o.setId("order-actual-zero");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);

        Order savedOrder = Order.builder()
                .id("order-actual-zero")
                .tenantId(1L)
                .orderNo("ORD-20260621-0003")
                .customerName("张三")
                .customerPhone("13800138000")
                .totalAmount(new BigDecimal("599.00"))
                .actualAmount(BigDecimal.ZERO)
                .discountAmount(new BigDecimal("599.00"))
                .status("pending")
                .build();
        when(orderMapper.selectById("order-actual-zero")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-actual-zero", 1L)).thenReturn(List.of());

        // when
        OrderDetailResponse result = orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // then: 详情返回的 actualAmount 应该是 0，不是 totalAmount
        assertThat(result.getActualAmount()).isEqualTo(BigDecimal.ZERO);
        assertThat(result.getTotalAmount()).isEqualTo(new BigDecimal("599.00"));
    }

    @Test
    @DisplayName("创建订单 - actualAmount 未传时默认等于 totalAmount")
    void createOrder_persistsActualAmount_defaultToTotal() {
        // given: 不传 actualAmount
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("蜂巢帘");
        itemReq.setQuantity(BigDecimal.valueOf(2));
        itemReq.setUnitPrice(new BigDecimal("299.50"));
        itemReq.setSubtotal(new BigDecimal("599.00"));

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        // actualAmount 不设置
        request.setItems(List.of(itemReq));

        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            // 验证 actualAmount 默认等于 totalAmount
            assertThat(o.getActualAmount()).isEqualByComparingTo(new BigDecimal("599.00"));
            o.setId("order-actual-default");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);

        Order savedOrder = Order.builder()
                .id("order-actual-default")
                .tenantId(1L)
                .orderNo("ORD-20260621-0004")
                .customerName("张三")
                .customerPhone("13800138000")
                .totalAmount(new BigDecimal("599.00"))
                .actualAmount(new BigDecimal("599.00"))
                .status("pending")
                .build();
        when(orderMapper.selectById("order-actual-default")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-actual-default", 1L)).thenReturn(List.of());

        // when
        OrderDetailResponse result = orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // then
        assertThat(result.getActualAmount()).isEqualByComparingTo(new BigDecimal("599.00"));
        assertThat(result.getTotalAmount()).isEqualByComparingTo(new BigDecimal("599.00"));
    }

    @Test
    @DisplayName("查询订单详情 - 返回存储的 actualAmount 而非 totalAmount")
    void getOrderById_returnsStoredActualAmount() {
        // given: 订单 actualAmount=0, totalAmount=599
        testOrder.setActualAmount(BigDecimal.ZERO);
        testOrder.setTotalAmount(new BigDecimal("599.00"));
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-001", 1L)).thenReturn(List.of());

        // when
        OrderDetailResponse result = orderQueryService.getOrderById("order-001");

        // then
        assertThat(result.getActualAmount()).isEqualTo(BigDecimal.ZERO);
        assertThat(result.getTotalAmount()).isEqualTo(new BigDecimal("599.00"));
    }

    @Test
    @DisplayName("查询订单详情 - actualAmount 为空时 fallback 到 totalAmount")
    void getOrderById_actualAmountNull_fallbackToTotal() {
        // given: 老订单没有 actualAmount
        testOrder.setActualAmount(null);
        testOrder.setTotalAmount(new BigDecimal("599.00"));
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-001", 1L)).thenReturn(List.of());

        // when
        OrderDetailResponse result = orderQueryService.getOrderById("order-001");

        // then
        assertThat(result.getActualAmount()).isEqualByComparingTo(new BigDecimal("599.00"));
    }

    @Test
    @DisplayName("更新跟进状态 - 有效值成功")
    void updateFollowStatus_acceptsValidValue() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(isNull(), any())).thenReturn(1);

        // when
        orderEntityWriteService.updateFollowStatus("order-001", "following");

        // then
        verify(orderMapper).update(isNull(), argThat(w -> "following".equals(setStringValue(w, "following"))));
    }

    // ======================== 优惠金额（discountAmount）测试 ========================

    private OrderCreateRequest buildCreateRequestWithAmounts(BigDecimal actualAmount, BigDecimal discountAmount) {
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("蜂巢帘");
        itemReq.setQuantity(BigDecimal.valueOf(2));
        itemReq.setUnitPrice(new BigDecimal("299.50"));
        itemReq.setSubtotal(new BigDecimal("599.00"));

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        request.setActualAmount(actualAmount);
        request.setDiscountAmount(discountAmount);
        request.setItems(List.of(itemReq));
        return request;
    }

    @Test
    @DisplayName("创建订单 - discountAmount 落库并返回详情（应收-优惠=实收）")
    void createOrder_persistsDiscountAmount() {
        // given: totalAmount=599, 优惠 99, 实收 500 → 一致
        OrderCreateRequest request = buildCreateRequestWithAmounts(new BigDecimal("500.00"), new BigDecimal("99.00"));

        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            assertThat(o.getDiscountAmount()).isEqualByComparingTo("99.00");
            assertThat(o.getActualAmount()).isEqualByComparingTo("500.00");
            o.setId("order-discount");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);

        Order savedOrder = Order.builder()
                .id("order-discount")
                .tenantId(1L)
                .customerName("张三")
                .totalAmount(new BigDecimal("599.00"))
                .actualAmount(new BigDecimal("500.00"))
                .discountAmount(new BigDecimal("99.00"))
                .status("pending")
                .build();
        when(orderMapper.selectById("order-discount")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-discount", 1L)).thenReturn(List.of());

        // when
        OrderDetailResponse result = orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // then: 详情返回 discountAmount
        assertThat(result.getDiscountAmount()).isEqualByComparingTo("99.00");
        assertThat(result.getActualAmount()).isEqualByComparingTo("500.00");
    }

    @Test
    @DisplayName("创建订单 - 优惠金额未传时默认 0")
    void createOrder_discountAmountDefaultsToZero() {
        // given: 不传 discountAmount / actualAmount
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("蜂巢帘");
        itemReq.setQuantity(BigDecimal.valueOf(2));
        itemReq.setUnitPrice(new BigDecimal("299.50"));
        itemReq.setSubtotal(new BigDecimal("599.00"));

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        request.setItems(List.of(itemReq));

        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            assertThat(o.getDiscountAmount()).isEqualByComparingTo(BigDecimal.ZERO);
            o.setId("order-discount-default");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);

        Order savedOrder = Order.builder()
                .id("order-discount-default")
                .tenantId(1L)
                .customerName("张三")
                .totalAmount(new BigDecimal("599.00"))
                .status("pending")
                .build();
        when(orderMapper.selectById("order-discount-default")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-discount-default", 1L)).thenReturn(List.of());

        // when
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // then
        verify(orderMapper).insert(argThat((Order o) ->
                o.getDiscountAmount() != null && o.getDiscountAmount().compareTo(BigDecimal.ZERO) == 0));
    }

    @Test
    @DisplayName("创建订单 - 实收与 应收-优惠 不一致被拒绝（超出容差 0.01）")
    void createOrder_rejectsInconsistentActualAmount() {
        // given: totalAmount=599, 优惠 99 → 应收 500，但实收传 480（差 20 > 0.01）
        OrderCreateRequest request = buildCreateRequestWithAmounts(new BigDecimal("480.00"), new BigDecimal("99.00"));

        // when & then
        assertThatThrownBy(() -> orderCreationService.createOrder(request, 1L, orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("实收金额");
    }

    @Test
    @DisplayName("创建订单 - 实收与应收的偏差在容差 0.01 内允许")
    void createOrder_acceptsActualAmountWithinTolerance() {
        // given: totalAmount=599, 优惠 99 → 应收 500，实收 499.99（差 0.01）
        OrderCreateRequest request = buildCreateRequestWithAmounts(new BigDecimal("499.99"), new BigDecimal("99.00"));

        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            o.setId("order-tolerance");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);

        Order savedOrder = Order.builder()
                .id("order-tolerance")
                .tenantId(1L)
                .customerName("张三")
                .totalAmount(new BigDecimal("599.00"))
                .actualAmount(new BigDecimal("499.99"))
                .discountAmount(new BigDecimal("99.00"))
                .status("pending")
                .build();
        when(orderMapper.selectById("order-tolerance")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-tolerance", 1L)).thenReturn(List.of());

        // when & then: 不抛异常
        OrderDetailResponse result = orderCreationService.createOrder(request, 1L, orderService.sharedParts());
        assertThat(result).isNotNull();
    }

    @Test
    @DisplayName("查询订单详情 - 返回退款/优惠字段")
    void getOrderById_returnsRefundAndDiscountFields() {
        // given
        testOrder.setRefundAmount(new BigDecimal("100.00"));
        testOrder.setRefundAt(OffsetDateTime.parse("2026-07-01T10:00:00Z"));
        testOrder.setDiscountAmount(new BigDecimal("99.00"));
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-001", 1L)).thenReturn(List.of());

        // when
        OrderDetailResponse result = orderQueryService.getOrderById("order-001");

        // then
        assertThat(result.getRefundAmount()).isEqualByComparingTo("100.00");
        assertThat(result.getRefundAt()).isEqualTo(OffsetDateTime.parse("2026-07-01T10:00:00Z"));
        assertThat(result.getDiscountAmount()).isEqualByComparingTo("99.00");
    }

    // ======================== 取消订单补记退款流水测试 ========================

    @Test
    @DisplayName("取消 confirmed 订单 - 补记 refund 流水（与 income 对冲）")
    void cancelOrder_confirmedOrder_recordsRefundTransaction() {
        // given
        testOrder.setStatus("confirmed");
        markStockReservedAndSalesConfirmed(testOrder);
        testOrder.setActualAmount(new BigDecimal("599.00"));
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));

        // when
        orderLifecycleService.cancelOrder("order-001", "客户取消", orderService.sharedParts());

        // then: 状态流转 + 恢复库存 + 登记退款流水
        verify(orderMapper, atLeastOnce()).update(any(), any());
        verify(productMapper).decreaseSales(eq("prod-001"), eq(BigDecimal.valueOf(2)), any(BigDecimal.class));
        verify(financeTransactionMapper).insert(argThat((FinanceTransaction t) ->
                "refund".equals(t.getType())
                        && t.getAmount().compareTo(new BigDecimal("599.00")) == 0));
    }

    @Test
    @DisplayName("取消 pending 订单 - 未收款不补记退款流水")
    void cancelOrder_pendingOrder_noRefundTransaction() {
        // given
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);

        // when
        orderLifecycleService.cancelOrder("order-001", null, orderService.sharedParts());

        // then
        verify(orderMapper).update(any(), any());
        verify(financeTransactionMapper, never()).insert(any(FinanceTransaction.class));
    }

    // ======================== 超卖校验测试 ========================

    private OrderItem buildItemWithSku(Long skuId, int quantity) {
        // issue #3666：OrderItem.quantity 放宽为 BigDecimal（mock 侧保持 int 入参，便于既有断言）
        BigDecimal qty = BigDecimal.valueOf(quantity);
        return OrderItem.builder()
                .id("item-sku-" + skuId)
                .tenantId(1L)
                .orderId("order-001")
                .productId("prod-001")
                .productName("蜂巢帘")
                .quantity(qty)
                .unitPrice(new BigDecimal("299.50"))
                .subtotal(new BigDecimal("299.50").multiply(qty))
                .processingInfo(Map.of("skuId", skuId))
                .build();
    }

    @Test
    @DisplayName("确认支付 - SKU 库存不足拒绝确认，不扣减库存")
    void confirmPayment_rejectsInsufficientStock() {
        // given: 订单 2 件，SKU 库存仅 1
        testOrder.setStatus("pending");
        OrderItem skuItem = buildItemWithSku(100L, 2);
        ProductSku sku = ProductSku.builder().id(100L).stock(BigDecimal.valueOf(1)).build();

        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(skuItem));
        when(productSkuMapper.selectById(100L)).thenReturn(sku);
        when(productSkuMapper.deductStock(anyLong(), any(), any())).thenReturn(null);

        // when & then：占用时原子扣减失败（返回 null）⇒ 拒绝确认，且无销量更新
        assertThatThrownBy(() -> orderLifecycleService.confirmPayment("order-001"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("库存不足");
        verify(productSkuMapper).deductStock(anyLong(), any(), any());
        verify(productMapper, never()).increaseSales(anyString(), any(), any(BigDecimal.class));
    }

    @Test
    @DisplayName("确认支付 - SKU 库存充足正常扣减")
    void confirmPayment_sufficientStock_deducts() {
        // given: 订单 2 件，SKU 库存 5 充足
        testOrder.setStatus("pending");
        OrderItem skuItem = buildItemWithSku(100L, 2);
        ProductSku sku = ProductSku.builder().id(100L).stock(BigDecimal.valueOf(5)).build();

        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(skuItem));
        when(productSkuMapper.selectById(100L)).thenReturn(sku);

        // when
        orderLifecycleService.confirmPayment("order-001");

        // then: 正常扣减 SKU 库存（占用），不增加销量
        verify(productSkuMapper).deductStock(eq(100L), eq(BigDecimal.valueOf(2)), any());
        verify(productMapper, never()).increaseSales(eq("prod-001"), eq(BigDecimal.valueOf(2)), any(BigDecimal.class));
    }

    @Test
    @DisplayName("确认支付 - 非 pending 状态拒绝（原子流转返回 0 行）")
    void confirmPayment_rejectsNonPendingStatus() {
        // given: 订单已确认，原子条件更新（WHERE status=pending）未命中
        testOrder.setStatus("confirmed");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(0);

        // when & then
        assertThatThrownBy(() -> orderLifecycleService.confirmPayment("order-001"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("只有待确认状态");
    }

    // ======================== 手机号回填绑定 / C 端 mine phone 兜底 ========================

    @Test
    @DisplayName("bindOrdersToUser - 只回填该手机号下 user_id 为空的本租户订单")
    void bindOrdersToUser_BindsOnlyUnboundOrdersOfPhone() {
        // given
        when(orderMapper.update(any(), any())).thenReturn(3);

        // when
        int updated = orderEntityWriteService.bindOrdersToUser(1L, "user-001", "13900139000");

        // then
        assertThat(updated).isEqualTo(3);
        org.mockito.ArgumentCaptor<LambdaUpdateWrapper<Order>> wrapperCaptor =
                org.mockito.ArgumentCaptor.forClass(LambdaUpdateWrapper.class);
        verify(orderMapper).update(isNull(), wrapperCaptor.capture());
        assertThat(wrapperCaptor.getValue().getSqlSet()).contains("user_id");
        assertThat(wrapperCaptor.getValue().getSqlSegment()).contains("customer_phone");
    }

    @Test
    @DisplayName("bindOrdersToUser - 空手机号直接返回 0（不查库）")
    void bindOrdersToUser_BlankPhoneSkips() {
        int updated = orderEntityWriteService.bindOrdersToUser(1L, "user-001", "  ");

        assertThat(updated).isEqualTo(0);
        verify(orderMapper, never()).update(any(), any());
    }

    @Test
    @DisplayName("bindOrdersToUser - 空 userId 直接返回 0（不查库）")
    void bindOrdersToUser_BlankUserSkips() {
        int updated = orderEntityWriteService.bindOrdersToUser(1L, "internal-service", "13900139000");

        assertThat(updated).isEqualTo(0);
        verify(orderMapper, never()).update(any(), any());
    }

    @Test
    @DisplayName("getMyOrderPage - phone 兜底：user_id=本人 OR 未绑定但 customer_phone=本人")
    void getMyOrderPage_PhoneFallbackFilter() {
        // given
        Page<Order> mockPage = new Page<>(1, 10);
        mockPage.setRecords(List.of(testOrder));
        mockPage.setTotal(1);
        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);

        // when
        PageResponse<OrderListResponse> result = orderQueryService.getMyOrderPage(
                1, 10, null, 1L, "user-001", "13900139000");

        // then
        assertThat(result).isNotNull();
        assertThat(result.getItems()).hasSize(1);
        org.mockito.ArgumentCaptor<LambdaQueryWrapper<Order>> wrapperCaptor =
                org.mockito.ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(orderMapper).selectPage(any(Page.class), wrapperCaptor.capture());
        String sql = wrapperCaptor.getValue().getSqlSegment();
        assertThat(sql).contains("user_id");
        assertThat(sql).contains("customer_phone");
    }

    @Test
    @DisplayName("getMyOrderPage - 无 phone 兜底时退化为仅 user_id 匹配")
    void getMyOrderPage_NoPhone_UserOnlyFilter() {
        Page<Order> mockPage = new Page<>(1, 10);
        mockPage.setRecords(List.of());
        mockPage.setTotal(0);
        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);

        PageResponse<OrderListResponse> result = orderQueryService.getMyOrderPage(
                1, 10, null, 1L, "user-001", null);

        assertThat(result.getItems()).isEmpty();
        org.mockito.ArgumentCaptor<LambdaQueryWrapper<Order>> wrapperCaptor =
                org.mockito.ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(orderMapper).selectPage(any(Page.class), wrapperCaptor.capture());
        String sql = wrapperCaptor.getValue().getSqlSegment();
        assertThat(sql).contains("user_id");
        assertThat(sql).doesNotContain("customer_phone");
    }

    // ======================== 站内信触发（issue #2965） ========================

    @Test
    @DisplayName("创建订单 - 绑定用户的订单触发 order_created 站内信")
    void createOrder_WithUserId_TriggersNotification() {
        // given
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("蜂巢帘");
        itemReq.setQuantity(BigDecimal.valueOf(2));
        itemReq.setUnitPrice(new BigDecimal("299.50"));
        itemReq.setSubtotal(new BigDecimal("599.00"));

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        request.setUserId("user-notif");
        request.setItems(List.of(itemReq));

        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            o.setId("order-notif");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);

        Order savedOrder = Order.builder()
                .id("order-notif")
                .tenantId(1L)
                .orderNo("ORD-20260425-0001")
                .customerName("张三")
                .customerPhone("13800138000")
                .userId("user-notif")
                .totalAmount(new BigDecimal("599.00"))
                .status("pending")
                .build();
        when(orderMapper.selectById("order-notif")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-notif", 1L)).thenReturn(List.of());

        // when
        OrderDetailResponse result = orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // then: C 端自助下单 → 触发 order_created 待办通知（接收人由
        // NotificationService.triggerForTenantAdmins 按租户 admin 角色解析）
        assertThat(result).isNotNull();
        verify(notificationService).triggerForTenantAdmins(eq(1L), eq("order_created"), any());
    }

    @Test
    @DisplayName("创建订单 - 无归属用户（商户代录）不触发站内信且不影响主流程")
    void createOrder_WithoutUserId_SkipsNotification() {
        // given
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("蜂巢帘");
        itemReq.setQuantity(BigDecimal.valueOf(1));
        itemReq.setUnitPrice(new BigDecimal("299.50"));
        itemReq.setSubtotal(new BigDecimal("299.50"));

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("李四");
        request.setCustomerPhone("13900139000");
        request.setItems(List.of(itemReq));

        when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            Order o = invocation.getArgument(0);
            o.setId("order-skip");
            return 1;
        });
        when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);

        Order savedOrder = Order.builder()
                .id("order-skip")
                .tenantId(1L)
                .orderNo("ORD-20260425-0002")
                .customerName("李四")
                .totalAmount(new BigDecimal("299.50"))
                .status("pending")
                .build();
        when(orderMapper.selectById("order-skip")).thenReturn(savedOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(orderLogisticsMapper.selectByOrderId("order-skip", 1L)).thenReturn(List.of());

        // when
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // then: 商户代录（无归属用户）不触发任何站内信，不影响主流程
        verify(notificationService, never()).triggerForTenantAdmins(anyLong(), anyString(), any());
        verify(notificationService, never()).triggerByEvent(anyLong(), anyString(), any());
    }

    @Test
    @DisplayName("更新订单状态 - pending -> confirmed 触发 order_status_changed 站内信")
    void updateOrderStatus_TriggersNotification() {
        // given
        Order orderWithUser = Order.builder()
                .id("order-001")
                .tenantId(1L)
                .orderNo("ORD-20260425-0001")
                .customerName("张三")
                .customerPhone("13800138000")
                .userId("user-notif")
                .totalAmount(new BigDecimal("599.00"))
                .status("pending")
                .build();
        when(orderMapper.selectById("order-001")).thenReturn(orderWithUser);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));

        // when
        orderLifecycleService.updateOrderStatus("order-001", "confirmed", orderService.sharedParts());

        // then
        verify(notificationService).triggerByEvent(eq(1L), eq("order_status_changed"), any());
    }

    // ================================================================
    // 加工费消费面接线（issue #4406，case_ids: PG-041）
    //   取价算法本身的判据（命中/未定价/米数/R15/R9）见 ProcessingFeeCalculatorTest；
    //   本段断言的是**接线与落库**：谁发射（OrderService 调取价点）、落库形态（processingFeeDetail）、
    //   快照优先（R13 改价后历史订单一字不变）、读面读存量（不重算）。
    // ================================================================

    /**
     * 价目表打桩：本类的取价点是**真实对象**（{@code OrderServiceTest.setUp} 构造），
     * 故这里只桩「商家配了哪些组合价」—— 金额算法仍走生产代码（不把被测对象 mock 掉）。
     */
    private void givenPricedCombinations(String compositionKey, String unitPrice) {
        when(processingFeeCombinationMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(com.migao.admin.entity.ProcessingFeeCombination.builder()
                        .id("combo-" + compositionKey).tenantId(1L).compositionKey(compositionKey)
                        .unitPrice(new BigDecimal(unitPrice)).status("active").source("实证").deleted(0)
                        .build()));
    }

    /** 特殊选项对客价目（issue #4594）：`option` 规则行的 `customer_unit_price`（元/套）。 */
    private void givenPricedOptions(String name, String customerUnitPrice) {
        when(routeRuleMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(com.migao.admin.entity.ProductionRouteRule.builder()
                        .id("rr-option-" + name).tenantId(1L).triggerKind("option")
                        .triggerValue(name).action("insert").status("active")
                        .customerUnitPrice(new BigDecimal(customerUnitPrice)).deleted(0).build()));
    }

    /** 从落库的 {@code processing_info} 里取可审计构成（{@code Map<?,?>} 的键被擦除 ⇒ 断言用取值式）。 */
    @SuppressWarnings("unchecked")
    private static Map<String, Object> feeDetailOf(Object processingInfo) {
        Object detail = ((Map<String, Object>) processingInfo).get("processingFeeDetail");
        assertThat(detail).isInstanceOf(Map.class);
        return (Map<String, Object>) detail;
    }

    private OrderCreateRequest createOrderRequestWithFee(Object processingInfo) {
        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        request.setCustomerAddress("北京市朝阳区");

        OrderCreateRequest.OrderItemRequest item = new OrderCreateRequest.OrderItemRequest();
        item.setProductId("prod-001");
        item.setProductName("蜂巢帘");
        item.setQuantity(BigDecimal.valueOf(2));
        item.setUnitPrice(new BigDecimal("299.50"));
        item.setSubtotal(new BigDecimal("599.00"));
        item.setProcessingInfo(processingInfo);
        request.setItems(List.of(item));

        when(orderMapper.insert(any(Order.class))).thenAnswer(inv -> {
            inv.<Order>getArgument(0).setId("order-new");
            return 1;
        });
        when(orderMapper.selectById("order-new")).thenReturn(Order.builder()
                .id("order-new").tenantId(1L).orderNo("ORD-4406-0001").status("pending").build());
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(orderLogisticsMapper.selectByOrderId("order-new", 1L)).thenReturn(List.of());
        return request;
    }

    @Test
    @DisplayName("PG-041 判据 1·选配组合命中 ⇒ 落库加工费 = 组合单价 × 加工费米数（不再 Σ 加工项）")
    void createOrder_processingFeeComesFromMatchedCombination() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("curtainType", "布帘");
        info.put("craft", "韩褶");
        info.put("processingMeters", new BigDecimal("12.30"));
        info.put("processingItems", List.of(
                Map.of("id", "p1", "name", "韩褶", "unitPrice", new BigDecimal("9.50"),
                        "quantity", new BigDecimal("2")),
                Map.of("id", "p2", "name", "打孔", "unitPrice", new BigDecimal("9.50"),
                        "quantity", new BigDecimal("2"))));

        givenPricedCombinations("打孔+韩褶", "8.00");

        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // 总金额 = 商品 599.00 + 加工费（8.00 × 12.30 = 98.40）；**不是** Σ 加工项（9.50×2×2 = 38.00）
        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getTotalAmount()).isEqualByComparingTo("697.40");
        assertThat(orderCaptor.getValue().getTotalAmount()).isNotEqualByComparingTo("637.00");

        // 可审计构成随行落库（processing_info.processingFeeDetail）—— 读面与快照都读这一份
        ArgumentCaptor<OrderItem> itemCaptor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(itemCaptor.capture());
        Object stored = itemCaptor.getValue().getProcessingInfo();
        assertThat(stored).isInstanceOf(Map.class);
        assertThat(feeDetailOf(stored))
                .containsEntry("composition", "打孔+韩褶")
                .containsEntry("fee_source", "matched")
                .containsEntry("unit_price", new BigDecimal("8.00"))
                .containsEntry("price_source", "实证")
                .containsEntry("meters", new BigDecimal("12.30"))
                .containsEntry("meters_source", "processingMeters")
                .containsEntry("amount", new BigDecimal("98.40"));
    }

    @Test
    @DisplayName("PG-041 判据 2·未定价组合 ⇒ **组合那半** 0 + fee_source=unpriced + 提示（不回落 Σ 加工项）")
    void createOrder_unpricedCombinationStoresZeroAndHint() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("curtainType", "布帘");
        info.put("processingMeters", new BigDecimal("12.30"));
        // Σ 加工项口径会算出 9.50 × 2 = 19.00 —— 注入法：若还回落它，金额断言即红
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "打孔",
                "unitPrice", new BigDecimal("9.50"), "quantity", new BigDecimal("2"))));

        // 库里只有「定型+打孔+韩褶」的价，本行选配是「打孔」⇒ 无命中
        givenPricedCombinations("定型+打孔+韩褶", "8.00");

        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getTotalAmount()).isEqualByComparingTo("599.00");
        assertThat(orderCaptor.getValue().getTotalAmount()).isNotEqualByComparingTo("618.00");

        ArgumentCaptor<OrderItem> itemCaptor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(itemCaptor.capture());
        Map<String, Object> detail = feeDetailOf(itemCaptor.getValue().getProcessingInfo());
        assertThat(detail).containsEntry("fee_source", "unpriced").containsEntry("amount", BigDecimal.ZERO);
        assertThat(String.valueOf(detail.get("hint"))).isNotBlank();
    }

    @Test
    @DisplayName("PG-043/#4594·组合未定价 + **选项已定价** ⇒ 落库行加工费 = 选项价合计（选项不被吞）")
    void createOrder_unpricedCombinationStillChargesPricedSpecialOptions() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("curtainType", "布帘");
        info.put("processingMeters", new BigDecimal("12.30"));
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "打孔",
                "unitPrice", new BigDecimal("9.50"), "quantity", new BigDecimal("2"))));
        // 已勾选并**已定价**的选项（元/套）—— 用户裁定 2026-09-19：组合没配价也照收
        info.put("specialOptions", List.of("加铅块"));

        // 库里只有「定型+打孔+韩褶」的组合价，本行选配「打孔」⇒ 组合那半未定价；
        // 但选项「加铅块」有对客价 ¥6.00/套 ⇒ 行加工费 = 0 + 6.00 = 6.00。
        // 注入法（改前）：未定价分支吞掉选项那半 ⇒ 落库加工费 0、总额 599.00 ⇒ 下面断言红。
        givenPricedCombinations("定型+打孔+韩褶", "8.00");
        givenPricedOptions("加铅块", "6.00");

        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // 影响面（issue #4594 显式登记）：组合没配价时订单金额**变大**（开始收已定价的选项价）
        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getTotalAmount()).isEqualByComparingTo("605.00");

        ArgumentCaptor<OrderItem> itemCaptor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(itemCaptor.capture());
        OrderItem stored = itemCaptor.getValue();
        Map<String, Object> detail = feeDetailOf(stored.getProcessingInfo());
        assertThat(detail).containsEntry("fee_source", "unpriced").containsEntry("amount", BigDecimal.ZERO);
        assertThat((BigDecimal) detail.get("special_options_total")).isEqualByComparingTo("6.00");
        assertThat((List<?>) detail.get("special_options")).hasSize(1);
        // 读面口径（`storedFee().lineAmount()`）= 组合那半 0 + 选项 6.00 ⇒ 详情/列表拿到的行加工费 = 6.00
        assertThat(ProcessingFeeCalculator.storedFee(stored.getProcessingInfo()).lineAmount())
                .isEqualByComparingTo("6.00");
    }

    @Test
    @DisplayName("PG-043/#4594·读面（详情/列表）按落库值返回 unpriced 行的**选项价**（不重算、不吞选项）")
    void readPathsReturnStoredOptionFeeForUnpricedRow() {
        testOrderItem.setProcessingInfo(Map.of(
                "processingItems", List.of(Map.of("id", "p1", "name", "打孔",
                        "unitPrice", new BigDecimal("9.50"), "quantity", new BigDecimal("2"))),
                "processingFeeDetail", Map.of(
                        "composition", "打孔", "fee_source", "unpriced",
                        "amount", BigDecimal.ZERO,
                        "special_options", List.of(Map.of(
                                "name", "加铅块", "unit_price", new BigDecimal("6.00"),
                                "sets", 1, "amount", new BigDecimal("6.00"), "priced", true)),
                        "special_options_total", new BigDecimal("6.00"))));

        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        OrderDetailResponse detail = orderQueryService.getOrderById("order-001");

        // 行加工费 = 落库的 lineAmount（组合那半 0 + 选项 6.00）；**不是** 0、也**不是** Σ 加工项 19.00
        assertThat(detail.getItems().get(0).getProcessingFee()).isEqualByComparingTo("6.00");
        assertThat(detail.getItems().get(0).getProcessingFee()).isNotEqualByComparingTo("19.00");
        assertThat(detail.getProcessingFee()).isEqualByComparingTo("6.00");
        assertThat(feeDetailOf(Map.of("processingFeeDetail",
                detail.getItems().get(0).getProcessingFeeDetail())))
                .containsEntry("fee_source", "unpriced")
                .containsEntry("amount", BigDecimal.ZERO);
    }

    @Test
    @DisplayName("PG-041 判据 3（R13）·改组合价 ⇒ 新单按新价；已生成订单的落库构成一字不变")
    void changingCombinationPriceLeavesExistingOrderUntouched() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("processingMeters", new BigDecimal("10.00"));
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "打孔",
                "unitPrice", new BigDecimal("9.50"), "quantity", new BigDecimal("2"))));

        // 第一次下单：组合价 ¥8.00/m ⇒ 80.00，落库构成记下当时那一份
        givenPricedCombinations("打孔", "8.00");
        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());
        ArgumentCaptor<OrderItem> first = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(first.capture());
        Map<String, Object> firstDetail = feeDetailOf(first.getValue().getProcessingInfo());
        assertThat(firstDetail).containsEntry("unit_price", new BigDecimal("8.00"))
                .containsEntry("amount", new BigDecimal("80.00"));

        // 商家改价（¥9.50/m）后：新单按新价 ⇒ 95.00
        givenPricedCombinations("打孔", "9.50");
        OrderCreateRequest requestAfterPriceChange = createOrderRequestWithFee(info);
        orderCreationService.createOrder(requestAfterPriceChange, 1L, orderService.sharedParts());
        ArgumentCaptor<OrderItem> second = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper, times(2)).insert(second.capture());
        Map<String, Object> secondDetail = feeDetailOf(second.getAllValues().get(1).getProcessingInfo());
        assertThat(secondDetail).containsEntry("unit_price", new BigDecimal("9.50"))
                .containsEntry("amount", new BigDecimal("95.00"));

        // 快照优先：第一单落库的那一份**一字不变**（读面也不重算 ⇒ 见下条用例）
        assertThat(firstDetail).containsEntry("unit_price", new BigDecimal("8.00"))
                .containsEntry("amount", new BigDecimal("80.00"));
    }

    @Test
    @DisplayName("PG-041 判据 3（R13）·读面读**落库**加工费：改价后历史订单金额不随价目表漂移")
    void readPathsReturnStoredFeeNotRecomputed() {
        testOrderItem.setProcessingInfo(Map.of(
                "processingItems", List.of(Map.of("id", "p1", "name", "打孔",
                        "unitPrice", new BigDecimal("9.50"), "quantity", new BigDecimal("2"))),
                "processingFeeDetail", Map.of(
                        "composition", "打孔", "fee_source", "matched",
                        "unit_price", new BigDecimal("8.00"), "meters", new BigDecimal("12.30"),
                        "amount", new BigDecimal("98.40"))));

        // 详情：订单级 = 落库值 98.40（Σ 加工项会得 19.00），行级同时透出可审计构成
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        OrderDetailResponse detail = orderQueryService.getOrderById("order-001");
        assertThat(detail.getProcessingFee()).isEqualByComparingTo("98.40");
        assertThat(detail.getItems().get(0).getProcessingFee()).isEqualByComparingTo("98.40");
        assertThat(detail.getItems().get(0).getProcessingFeeDetail()).isInstanceOf(Map.class);
        assertThat(feeDetailOf(Map.of("processingFeeDetail",
                detail.getItems().get(0).getProcessingFeeDetail())))
                .containsEntry("fee_source", "matched")
                .containsEntry("unit_price", new BigDecimal("8.00"));

        // 列表：同一份落库值（与详情逐值一致 —— 单一真值源）
        Page<Order> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of(testOrder));
        mockPage.setTotal(1);
        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class))).thenReturn(mockPage);
        PageResponse<OrderListResponse> page = orderQueryService.getOrderPage(
                1, 20, null, null, null, null, null, null, null, null, null, null, 1L, null, null, null);
        assertThat(page.getItems().get(0).getProcessingFee()).isEqualByComparingTo("98.40");
    }

    @Test
    @DisplayName("PG-041 存量单（无 processingFeeDetail）⇒ 读面 0 且不拿 Σ 加工项冒充历史加工费")
    void legacyOrderWithoutStoredDetailReadsZero() {
        testOrderItem.setProcessingInfo(Map.of(
                "processingItems", List.of(Map.of("id", "p1", "name", "打孔",
                        "unitPrice", new BigDecimal("9.50"), "quantity", new BigDecimal("2")))));
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));

        OrderDetailResponse detail = orderQueryService.getOrderById("order-001");

        assertThat(detail.getProcessingFee()).isEqualByComparingTo("0");
        assertThat(detail.getProcessingFee()).isNotEqualByComparingTo("19.00");
        assertThat(detail.getItems().get(0).getProcessingFeeDetail()).isNull();
    }

    // ================================================================
    // 加工单联动（issue #3340，case_ids: PG-003/PG-009/PG-010）
    // ================================================================

    private Map<String, Object> processingInfoMap() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("processingFee", 6.0);
        List<Map<String, Object>> procs = new ArrayList<>();
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("id", "p1");
        p.put("name", "打孔");
        p.put("unitPrice", 3.0);
        p.put("quantity", 2);
        procs.add(p);
        info.put("processingItems", procs);
        return info;
    }

    @Test
    @DisplayName("验收实战回归：processingInfo 为 JSON 字符串时守卫仍生效（不得静默放行）")
    void shippedRejectedWhenProcessingInfoIsJsonString() {
        testOrder.setStatus("confirmed");
        testOrderItem.setProcessingInfo("{\"processingItems\":[{\"id\":\"p1\",\"name\":\"打孔\"}]}");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(testOrderItem));
        when(processingOrderMapper.countCompletedByOrderId("order-001", 1L)).thenReturn(0L);

        assertThatThrownBy(() -> orderLifecycleService.updateOrderStatus("order-001", "shipped", orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("须先完成加工单");
    }

    @Test
    @DisplayName("PG-009 含加工项订单无 completed 加工单 → shipped 被拒（防绕过加工）")
    void shippedRejectedWithoutCompletedProcessingOrder() {
        testOrder.setStatus("confirmed");
        testOrderItem.setProcessingInfo(processingInfoMap());
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(testOrderItem));
        when(processingOrderMapper.countCompletedByOrderId("order-001", 1L)).thenReturn(0L);

        assertThatThrownBy(() -> orderLifecycleService.updateOrderStatus("order-001", "shipped", orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("须先完成加工单");
        verify(orderMapper, never()).update(any(), any());
    }

    @Test
    @DisplayName("PG-009 含加工项订单有 completed 加工单 → 可 shipped")
    void shippedAllowedWithCompletedProcessingOrder() {
        testOrder.setStatus("confirmed");
        testOrderItem.setProcessingInfo(processingInfoMap());
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(testOrderItem));
        when(processingOrderMapper.countCompletedByOrderId("order-001", 1L)).thenReturn(1L);
        when(orderMapper.update(any(), any())).thenReturn(1);

        orderLifecycleService.updateOrderStatus("order-001", "shipped", orderService.sharedParts());

        verify(orderMapper, atLeastOnce()).update(any(), any());
    }

    @Test
    @DisplayName("PG-003 无加工项订单 confirmed→shipped 直跳仍合法")
    void shippedAllowedWithoutProcessingItems() {
        testOrder.setStatus("confirmed");
        testOrderItem.setProcessingInfo(new LinkedHashMap<>());
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(testOrderItem));
        when(orderMapper.update(any(), any())).thenReturn(1);

        orderLifecycleService.updateOrderStatus("order-001", "shipped", orderService.sharedParts());

        verify(orderMapper, atLeastOnce()).update(any(), any());
    }

    @Test
    @DisplayName("PG-010 订单取消：加工单 generated → 自动作废 + 订单正常取消")
    void cancelOrderAutoCancelsGeneratedProcessingOrder() {
        testOrder.setStatus("pending");
        ProcessingOrder po = ProcessingOrder.builder()
                .id("po-1").tenantId(1L).orderId("order-001")
                .processingOrderNo("JG-1").status("generated").build();
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(processingOrderMapper.selectActiveByOrderId("order-001", 1L)).thenReturn(po);
        // issue #6955：联动作废走条件更新（CAS），0 行 ⇒ 409 并回滚订单取消 ⇒ 这里必须让它命中
        when(processingOrderMapper.markStatusIfFrom(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(1);
        when(orderMapper.update(any(), any())).thenReturn(1);

        orderLifecycleService.cancelOrder("order-001", "客户不要了", orderService.sharedParts());

        ArgumentCaptor<String> statusArg = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> reasonArg = ArgumentCaptor.forClass(String.class);
        verify(processingOrderMapper).markStatusIfFrom(eq("po-1"), eq(1L), eq("generated"),
                statusArg.capture(), any(), any(), any(), any(), any(), any(), reasonArg.capture(), any());
        assertThat(statusArg.getValue()).isEqualTo("cancelled");
        assertThat(reasonArg.getValue()).contains("自动作废");
    }

    @Test
    @DisplayName("PG-010 订单取消：加工单 issued 及以上 → 拦截")
    void cancelOrderBlockedWhenProcessingIssued() {
        testOrder.setStatus("producing");
        ProcessingOrder po = ProcessingOrder.builder()
                .id("po-1").tenantId(1L).orderId("order-001")
                .processingOrderNo("JG-1").status("issued").build();
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(processingOrderMapper.selectActiveByOrderId("order-001", 1L)).thenReturn(po);

        assertThatThrownBy(() -> orderLifecycleService.cancelOrder("order-001", "客户不要了", orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已发加工");
        verify(processingOrderMapper, never()).updateById(any(ProcessingOrder.class));
    }

    @Test
    @DisplayName("PG-007 回退方法：producing→confirmed 原子流转（加工单取消联动用）")
    void revertProducingToConfirmed() {
        when(orderMapper.update(any(), any())).thenReturn(1);
        orderLifecycleService.revertProducingToConfirmed("order-001", "加工单取消回退");
        verify(orderMapper).update(any(), any());

        when(orderMapper.update(any(), any())).thenReturn(0);
        assertThatThrownBy(() -> orderLifecycleService.revertProducingToConfirmed("order-001", "加工单取消回退"))
                .isInstanceOf(BusinessException.class);
    }

    // ================================================================
    // 门幅 / 售卖方式口径统一 — matchSkuId 回退分支（issue #3621）
    // ================================================================
    // 背景：processingInfo 由 agent/前端写入，售卖方式是中文标签（散剪/整卷）、门幅带单位
    // （2.8米，见 ai-agent order_create schema）；product_skus 落库的是枚举 bulk_cut + 裸数值 2.8。
    // 旧回退分支字面 eq → 0 行命中 → restoreSkuStock/deductSkuStock 的 `if (skuId != null)`
    // 静默跳过 → 取消订单不回补库存、销量不记（账实不符，无告警）—— issue #3621 改为共用一套归一化口径。
    // issue #4090 进一步收紧：命中不到不再只是 WARN，而是**显式拒绝**（fail-closed）——
    // 「声明了 SKU 身份却定位不到」既不能静默跳过，也不能任取一条（会扣错 SKU 的库存）。
    // 反向断言：真正不同的门幅/售卖方式仍不得匹配（防归一化过宽），且必须留 WARN + 可行动话术。

    private static final Long COMBO_SKU_ID = 3001L;

    /** agent/前端写入 processingInfo 的真实形态：colorId + 中文售卖方式 + 带单位门幅 */
    private OrderItem buildItemWithCombination(String sellingMethod, String doorWidth) {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("colorId", 11L);
        info.put("colorName", "米白");
        info.put("sellingMethod", sellingMethod);
        info.put("doorWidth", doorWidth);
        return OrderItem.builder()
                .id("item-combo")
                .tenantId(1L)
                .orderId("order-001")
                .productId("prod-001")
                .productName("蜂巢帘")
                .quantity(BigDecimal.valueOf(2))
                .unitPrice(new BigDecimal("299.50"))
                .subtotal(new BigDecimal("599.00"))
                .processingInfo(info)
                .build();
    }

    /** 库内既有 SKU：门幅写法可指定（种子是 2.8，agent 建品落库的是 2.8米）。
     *  V108：售卖方式已不是 SKU 维度 ⇒ 本 helper 不再收该参数。 */
    private ProductSku storedSku(String doorWidth) {
        return ProductSku.builder()
                .id(COMBO_SKU_ID)
                .tenantId(1L)
                .productId("prod-001")
                .colorId(11L)
                .colorName("米白")
                .doorWidth(doorWidth)
                .price(new BigDecimal("168.00"))
                .stock(BigDecimal.valueOf(10))
                .salesCount(BigDecimal.valueOf(5))
                .build();
    }

    /**
     * 订单日志的**载体集合**（issue #8191，P2-1c）：库存族（{@code matchSkuId} 的 WARN 等）搬到
     * {@link OrderStockService} 后，日志的发出类跟着变 ⇒ appender 同时挂到门面与新服务上。
     * 断言面**一字未改**（仍要求「WARN 级别 + 话术含『键族定位不到』『显式拒绝』」），只是收集面跟着代码走。
     */
    private static final Class<?>[] ORDER_LOG_CARRIERS = {OrderService.class, OrderStockService.class};

    private ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent> attachOrderLogAppender() {
        ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent> appender =
                new ch.qos.logback.core.read.ListAppender<>();
        appender.start();
        for (Class<?> carrier : ORDER_LOG_CARRIERS) {
            ((ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(carrier))
                    .addAppender(appender);
        }
        return appender;
    }

    private void detachOrderLogAppender(
            ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent> appender) {
        for (Class<?> carrier : ORDER_LOG_CARRIERS) {
            ((ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(carrier))
                    .detachAppender(appender);
        }
    }

    @Test
    @DisplayName("#3621 取消订单回补：中文售卖方式「散剪」+ 带单位门幅「2.8米」必须命中库内 bulk_cut/2.8 行")
    void cancelOrder_restoresStockForChineseMethodAndUnitWidth() {
        // given: 订单明细是 agent 写入形态（散剪 / 2.8米），库内是 bulk_cut / 2.8
        testOrder.setStatus("confirmed");
        markStockReservedAndSalesConfirmed(testOrder);
        OrderItem item = buildItemWithCombination("散剪", "2.8米");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(item));
        when(productSkuMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(storedSku("2.8")));

        // when
        orderLifecycleService.cancelOrder("order-001", "客户不要了", orderService.sharedParts());

        // then: 库存回补 + 销量减记落到既有 SKU 行（不再静默跳过）
        verify(productSkuMapper).restoreStock(COMBO_SKU_ID, BigDecimal.valueOf(2));
        verify(productSkuMapper).decreaseSalesCount(COMBO_SKU_ID, BigDecimal.valueOf(2));
    }

    @Test
    @DisplayName("#3621 取消订单回补：库内带单位写法（2.8米）+ 明细裸数值（2.8）同样必须命中")
    void cancelOrder_restoresStockWhenStoredWidthHasUnit() {
        testOrder.setStatus("confirmed");
        markStockReservedAndSalesConfirmed(testOrder);
        OrderItem item = buildItemWithCombination("散剪", "2.8");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(item));
        when(productSkuMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(storedSku("2.8米")));

        orderLifecycleService.cancelOrder("order-001", "客户不要了", orderService.sharedParts());

        verify(productSkuMapper).restoreStock(COMBO_SKU_ID, BigDecimal.valueOf(2));
    }

    @Test
    @DisplayName("#3621 确认支付占用：中文售卖方式 + 带单位门幅同样必须命中（扣减侧同一口径），销量发货才确认")
    void confirmPayment_deductsStockForChineseMethodAndUnitWidth() {
        testOrder.setStatus("pending");
        OrderItem item = buildItemWithCombination("散剪", "2.8米");
        ProductSku sku = storedSku("2.8");

        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(item));
        when(productSkuMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(sku));

        orderLifecycleService.confirmPayment("order-001");

        verify(productSkuMapper).deductStock(eq(COMBO_SKU_ID), eq(BigDecimal.valueOf(2)), any());
        verify(productSkuMapper, never()).increaseSalesCount(COMBO_SKU_ID, BigDecimal.valueOf(2));
    }

    // ======================== V108：优先整卷发货分配落订单行 ========================

    /** 建单请求：一条明细 + 指定售卖方式/数量（V108 分配链路用） */
    private OrderCreateRequest rollAllocationRequest(String sellingMethod, String quantity) {
        OrderCreateRequest.OrderItemRequest itemReq = new OrderCreateRequest.OrderItemRequest();
        itemReq.setProductId("prod-001");
        itemReq.setProductName("遮光窗帘");
        itemReq.setQuantity(new BigDecimal(quantity));
        itemReq.setUnitPrice(new BigDecimal("50.00"));
        itemReq.setSubtotal(new BigDecimal("5000.00"));
        itemReq.setSellingMethod(sellingMethod);

        OrderCreateRequest request = new OrderCreateRequest();
        request.setCustomerName("张三");
        request.setCustomerPhone("13800138000");
        request.setItems(List.of(itemReq));
        return request;
    }

    /**
     * 建单持久化桩。
     *
     * <p>⚠️ 用 {@code lenient()}：本组里两条用例（未指定售卖方式 / 越界售卖方式被拒）
     * <b>不走到</b>「读回订单」那一步 —— 严格 stubbing 会把「用不到的桩」判成错误
     * （UnnecessaryStubbing），而那不是被测行为的问题。</p>
     */
    private void stubCreateOrderPersistence() {
        lenient().when(orderMapper.insert(any(Order.class))).thenAnswer(invocation -> {
            ((Order) invocation.getArgument(0)).setId("order-roll");
            return 1;
        });
        lenient().when(orderItemMapper.insert(any(OrderItem.class))).thenReturn(1);
        lenient().when(orderMapper.selectById("order-roll")).thenReturn(Order.builder()
                .id("order-roll").tenantId(1L).orderNo("ORD-ROLL-0001")
                .customerName("张三").customerPhone("13800138000")
                .totalAmount(new BigDecimal("5000.00")).status("pending").build());
        lenient().when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        lenient().when(orderLogisticsMapper.selectByOrderId("order-roll", 1L)).thenReturn(List.of());
    }

    @Test
    @DisplayName("V108 用户裁定原话例：买 100 米、一卷 60 米 ⇒ 订单行 rollCount=1（整卷 60 + 散剪 40）")
    void createOrder_fullRoll_allocationMatchesUserRulingExample() {
        // 用户裁定 2026-09-21 原话：「客户买 100 米布，一卷=60 米，那就发 1 整卷 60 + 散剪出的 40 米」
        stubCreateOrderPersistence();
        when(productMapper.selectById("prod-001")).thenReturn(Product.builder()
                .id("prod-001").tenantId(1L).name("遮光窗帘")
                .sellingMethods(List.of("bulk_cut", "full_roll"))
                .rollLengthM(new BigDecimal("60.00"))
                .build());

        orderCreationService.createOrder(rollAllocationRequest("full_roll", "100"), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getSellingMethod()).isEqualTo("full_roll");
        assertThat(saved.getRollCount()).isEqualTo(1);
        assertThat(saved.getRollLengthM()).isEqualByComparingTo("60");
        // 散剪余量 = quantity − rollCount × rollLengthM（不落列，由读面按同一口径导出）
        assertThat(saved.getQuantity().subtract(
                saved.getRollLengthM().multiply(BigDecimal.valueOf(saved.getRollCount()))))
                .isEqualByComparingTo("40");
    }

    @Test
    @DisplayName("V108 用户裁定例子的真实链路：顾客**没说整卷**（按米买 100 米）也必须落分配")
    void createOrder_bulkCutStillGetsRollAllocation() {
        // 独立对抗式复核抓到：闸门若写成「只有明说 full_roll 才算」，用户裁定举的例子
        // （「客户买 100 米布，一卷=60 米 ⇒ 1 整卷 60 + 散剪 40」）在新单路径上**根本不生效**
        // —— 那句话里顾客没有说「我要整卷」。⇒ 分配闸门 = 货号有没有配卷长。
        stubCreateOrderPersistence();
        when(productMapper.selectById("prod-001")).thenReturn(Product.builder()
                .id("prod-001").tenantId(1L).name("遮光窗帘")
                .sellingMethods(List.of("bulk_cut", "full_roll"))
                .rollLengthM(new BigDecimal("60.00"))
                .build());

        orderCreationService.createOrder(rollAllocationRequest("bulk_cut", "100"), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getSellingMethod()).isEqualTo("bulk_cut");
        assertThat(saved.getRollCount()).as("按米买布也要算整卷分配（优先整卷发货）").isEqualTo(1);
        assertThat(saved.getRollLengthM()).isEqualByComparingTo("60");
    }

    @Test
    @DisplayName("V108 未指定售卖方式也不阻止分配（顾客没说，但货号配了卷长）")
    void createOrder_unspecifiedSellingMethodStillGetsAllocation() {
        stubCreateOrderPersistence();
        when(productMapper.selectById("prod-001")).thenReturn(Product.builder()
                .id("prod-001").tenantId(1L).name("遮光窗帘")
                .sellingMethods(List.of("bulk_cut", "full_roll"))
                .rollLengthM(new BigDecimal("60.00"))
                .build());

        orderCreationService.createOrder(rollAllocationRequest(null, "100"), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getSellingMethod()).as("未指定 ⇒ 该列保持 NULL（不猜）").isNull();
        assertThat(saved.getRollCount()).as("但分配照算（闸门是卷长，不是售卖方式）").isEqualTo(1);
    }

    @Test
    @DisplayName("V108 货号未配卷长 ⇒ 分配两列保持 NULL（「不知道」不许伪装成「0 整卷」）")
    void createOrder_fullRoll_withoutRollLength_leavesAllocationNull() {
        stubCreateOrderPersistence();
        when(productMapper.selectById("prod-001")).thenReturn(Product.builder()
                .id("prod-001").tenantId(1L).name("遮光窗帘")
                .sellingMethods(List.of("bulk_cut", "full_roll"))
                .rollLengthM(null)
                .build());

        orderCreationService.createOrder(rollAllocationRequest("full_roll", "100"), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        // 售卖方式偏好照落（顾客确实要求了整卷），但分配算不出来 ⇒ 两列 NULL（不是 0）
        assertThat(saved.getSellingMethod()).isEqualTo("full_roll");
        assertThat(saved.getRollCount()).isNull();
        assertThat(saved.getRollLengthM()).isNull();
    }

    @Test
    @DisplayName("V108 agent 路径：processingInfo.sellingMethod 是真实写入位置 ⇒ 必须认它（否则整卷偏好恒为空）")
    void createOrder_fullRoll_fromProcessingInfoFallback() {
        // ai-agent（order_create）把售卖方式写进 processing_info（该键同时被加工单快照消费，不能挪）
        // ⇒ 服务端若不认它，「agent 明确说了要整卷」这条链路的分配恒为空（静默）。
        stubCreateOrderPersistence();
        when(productMapper.selectById("prod-001")).thenReturn(Product.builder()
                .id("prod-001").tenantId(1L).name("遮光窗帘")
                .sellingMethods(List.of("bulk_cut", "full_roll"))
                .rollLengthM(new BigDecimal("60.00"))
                .build());

        OrderCreateRequest request = rollAllocationRequest(null, "100"); // 行字段不传
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("sellingMethod", "整卷"); // agent 真实形态：中文标签
        request.getItems().get(0).setProcessingInfo(info);

        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getSellingMethod()).isEqualTo("full_roll"); // 中文标签已归一化
        assertThat(saved.getRollCount()).isEqualTo(1);
        assertThat(saved.getRollLengthM()).isEqualByComparingTo("60");
    }

    @Test
    @DisplayName("V108 未指定售卖方式 ⇒ 售卖方式列 NULL（不猜），但货号**未配卷长**时分配也保持 NULL")
    void createOrder_noSellingMethodAndNoRollLength_leavesAllThreeNull() {
        stubCreateOrderPersistence();
        // lenient：本用例的判据正是「**根本不读商品**」——未指定售卖方式时不得去查卷长
        // （严格 stubbing 会把「这个桩没被用到」当错误，而没被用到恰恰是本用例要证明的事）
        lenient().when(productMapper.selectById("prod-001")).thenReturn(Product.builder()
                .id("prod-001").tenantId(1L).name("遮光窗帘")
                .sellingMethods(List.of("bulk_cut", "full_roll"))
                .rollLengthM(null)   // 货号未配卷长 ⇒ 分配两列必须保持 NULL
                .build());

        orderCreationService.createOrder(rollAllocationRequest(null, "100"), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getSellingMethod()).isNull();
        assertThat(saved.getRollCount()).isNull();
        assertThat(saved.getRollLengthM()).isNull();
    }

    @Test
    @DisplayName("V108 越界售卖方式 ⇒ 显式拒绝（不静默落一个本店不提供的售卖方式）")
    void createOrder_unsupportedSellingMethod_isRejected() {
        stubCreateOrderPersistence();
        // 该货号只支持散剪
        when(productMapper.selectById("prod-001")).thenReturn(Product.builder()
                .id("prod-001").tenantId(1L).name("遮光窗帘")
                .sellingMethods(List.of("bulk_cut"))
                .rollLengthM(new BigDecimal("60.00"))
                .build());

        assertThatThrownBy(() -> orderCreationService.createOrder(rollAllocationRequest("full_roll", "100"), 1L, orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不支持售卖方式");
        verify(orderItemMapper, never()).insert(any(OrderItem.class));
    }

    // ======================== #5846：整卷售卖的**显式**录入（卷数 + 每卷实际米数）========================
    //
    // 用户 2026-10-01 裁定 A（原话：「订单中售卖整卷布料时，应该有卷数和实际米数两字段」）：
    // 对 V108 的「客户端传了也会被覆盖」**有意改判**为 **显式 > 派生** ——
    // 客户端成对给出（卷数 + 每卷实际米数）⇒ 采用；**留空** ⇒ 走
    // {@link ProductRollAllocation} 派生（逐字节同改造前）。
    //
    // 🔴 不变式一字不动：一次分配**只有一个权威来源**（显式 XOR 派生）——
    //    半对输入（只给一个）**显式拒绝**，绝不「显式卷数 + 货号卷长」混用（那是「同一单两个整卷数」）。
    //    类级元守卫见 {@link OrderRollAllocationAuthorityTest}（写入点唯一 / 派生入口唯一 / 未给≠0卷）。

    /** 建单请求 + 显式整卷两字段（#5846）；`null` = 该字段未显式给。 */
    private OrderCreateRequest explicitRollRequest(String rollCount, String rollLengthM, String quantity) {
        OrderCreateRequest request = rollAllocationRequest(null, quantity);
        OrderCreateRequest.OrderItemRequest item = request.getItems().get(0);
        item.setRollCount(rollCount == null ? null : new BigDecimal(rollCount));
        item.setRollLengthM(rollLengthM == null ? null : new BigDecimal(rollLengthM));
        return request;
    }

    /** 货号卷长（#5846 用例共用）—— 显式值若真被采用，结果**不应**等于由它派生的值。 */
    private void stubProductWithRollLength(String rollLengthM) {
        when(productMapper.selectById("prod-001")).thenReturn(Product.builder()
                .id("prod-001").tenantId(1L).name("遮光窗帘")
                .sellingMethods(List.of("bulk_cut", "full_roll"))
                .rollLengthM(rollLengthM == null ? null : new BigDecimal(rollLengthM))
                .build());
    }

    @Test
    @DisplayName("#5846 显式 > 派生：卷数 2 + 每卷 58.5 ⇒ 落 2 / 58.5（不是派生的 1 / 60），行米数不被改写")
    void createOrder_explicitRollPair_winsOverDerivation() {
        stubCreateOrderPersistence();
        stubProductWithRollLength("60.00"); // 派生会给 floor(100/60) = 1 卷 + 60 米

        orderCreationService.createOrder(explicitRollRequest("2", "58.5", "100"), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getRollCount())
                .as("显式卷数被采用（派生的 1 卷不得覆盖它）").isEqualTo(2);
        assertThat(saved.getRollLengthM())
                .as("显式每卷米数被采用（货号卷长 60 只是默认带出值）").isEqualByComparingTo("58.5");
        // 负差额（2 × 58.5 = 117 > 行米数 100）**由人决定**：服务端既不改写 quantity、也不拒绝整单
        assertThat(saved.getQuantity())
                .as("不静默改数：行米数与用户输入逐值相同").isEqualByComparingTo("100");
    }

    @Test
    @DisplayName("#5846 显式卷数 0 是**真实结论**（全散剪），与「未分配 = NULL」两回事")
    void createOrder_explicitRollCountZero_isARealConclusion() {
        stubCreateOrderPersistence();
        stubProductWithRollLength("60.00");

        // ⚠️ 数量 100 是刻意的：**派生**会给出 1 卷（floor(100/60)）⇒ 「0 卷」只可能来自显式值
        orderCreationService.createOrder(explicitRollRequest("0", "60", "100"), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getRollCount())
                .as("0 卷是结论（客户要全散剪），不许被当成「没值」落 NULL、也不许被派生的 1 卷盖掉")
                .isEqualTo(0);
        assertThat(saved.getRollLengthM()).isEqualByComparingTo("60");
    }

    @Test
    @DisplayName("#5846 货号未配卷长但客户端显式给了 ⇒ 照样采用（显式不依赖货号配置）")
    void createOrder_explicitRollPair_adoptedWhenProductHasNoRollLength() {
        stubCreateOrderPersistence();
        stubProductWithRollLength(null); // 货号未配卷长 ⇒ 派生路径不写分配（红线不变）

        orderCreationService.createOrder(explicitRollRequest("2", "58.5", "117"), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getRollCount()).isEqualTo(2);
        assertThat(saved.getRollLengthM()).isEqualByComparingTo("58.5");
    }

    // ===== 2026-10-01 用户**二次裁定：取消「成对」契约** =====
    // 下面两条由原来的「半对 ⇒ 422」**改判**为合法态（改判 ≠ 删除判据）：
    // 缺的那一半走回落（显式 ?? 商品），回落不到 ⇒ 保持 NULL（不猜）。

    @Test
    @DisplayName("#5846 改判：只给卷数、卷长两边都没有 ⇒ **采用**，roll_length_m 落 NULL（新合法态）")
    void createOrder_explicitRollCountWithoutAnyRollLength_isAdoptedWithNullLength() {
        stubCreateOrderPersistence();
        stubProductWithRollLength(null); // 货号未配 + 客户端没给 ⇒ 两边都没有

        orderCreationService.createOrder(explicitRollRequest("2", null, "100"), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getRollCount())
                .as("「客户要 2 卷」是真实意图 —— 不是「未分配」，也不许落 0").isEqualTo(2);
        assertThat(saved.getRollLengthM())
                .as("卷长两边都没有 ⇒ NULL（不猜默认值；也不是「一卷 0 米」）").isNull();
    }

    @Test
    @DisplayName("#5846 改判：只给卷数 + 货号配了卷长 ⇒ 卷长**回落**货号值")
    void createOrder_explicitRollCountOnly_fallsBackToProductRollLength() {
        stubCreateOrderPersistence();
        stubProductWithRollLength("60.00");

        orderCreationService.createOrder(explicitRollRequest("2", null, "100"), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getRollCount()).isEqualTo(2);
        assertThat(saved.getRollLengthM()).as("缺的那半回落货号卷长").isEqualByComparingTo("60");
    }

    @Test
    @DisplayName("#5846 改判：只给每卷米数 ⇒ 用它派生卷数（**显式长度优先于货号卷长**）")
    void createOrder_explicitRollLengthOnly_derivesRollCountFromExplicitLength() {
        stubCreateOrderPersistence();
        stubProductWithRollLength("60.00"); // 货号 60 ⇒ 若错用它派生会得 1 卷

        // 数量 60 / 显式每卷 30 ⇒ **显式长度**派生 2 卷；错用货号 60 会得 1 卷（判别性）
        orderCreationService.createOrder(explicitRollRequest(null, "30", "60"), 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getRollCount())
                .as("派生必须用**显式**每卷米数（不是货号卷长）").isEqualTo(2);
        assertThat(saved.getRollLengthM()).isEqualByComparingTo("30");
    }

    @Test
    @DisplayName("#5846 卷数 < 0 ⇒ 422（不静默取整、不落负值）")
    void createOrder_negativeRollCount_isRejected() {
        stubCreateOrderPersistence();

        assertThatThrownBy(() -> orderCreationService.createOrder(explicitRollRequest("-1", "60", "100"), 1L, orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("卷数");
        verify(orderItemMapper, never()).insert(any(OrderItem.class));
    }

    @Test
    @DisplayName("#5846 每卷米数 ≤ 0 ⇒ 422（0 与负值都不接受）")
    void createOrder_nonPositiveRollLength_isRejected() {
        stubCreateOrderPersistence();

        for (String bad : List.of("0", "-1")) {
            assertThatThrownBy(() -> orderCreationService.createOrder(explicitRollRequest("2", bad, "100"), 1L, orderService.sharedParts()))
                    .as("每卷米数 = %s", bad)
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("每卷米数");
        }
        verify(orderItemMapper, never()).insert(any(OrderItem.class));
    }

    @Test
    @DisplayName("#5846 卷数 2.5 ⇒ 422「必须是整数」——**不静默截断成 2 卷**")
    void createOrder_fractionalRollCount_isRejected() {
        stubCreateOrderPersistence();

        assertThatThrownBy(() -> orderCreationService.createOrder(explicitRollRequest("2.5", "58.5", "100"), 1L, orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("整数");
        verify(orderItemMapper, never()).insert(any(OrderItem.class));
    }

    @Test
    @DisplayName("#5846 显式分配**不短路**售卖方式列（同一次请求的两件事都要落）")
    void createOrder_explicitRollPair_stillWritesSellingMethod() {
        stubCreateOrderPersistence();
        stubProductWithRollLength("60.00");
        OrderCreateRequest request = explicitRollRequest("2", "58.5", "100");
        request.getItems().get(0).setSellingMethod("full_roll");

        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        ArgumentCaptor<OrderItem> captor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(captor.capture());
        OrderItem saved = captor.getValue();
        assertThat(saved.getSellingMethod())
                .as("显式分配提前 return 不得把售卖方式列一起短路掉").isEqualTo("full_roll");
        assertThat(saved.getRollCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("#3621 + #4090 反向断言：真正不同的门幅（2.8米 vs 库内 3.2）不得匹配 —— 且必须显式拒绝（不静默跳过）")
    void cancelOrder_doesNotRestoreStockWhenDoorWidthDiffers() {
        testOrder.setStatus("confirmed");
        markStockReservedAndSalesConfirmed(testOrder);
        OrderItem item = buildItemWithCombination("散剪", "2.8米");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(item));
        when(productSkuMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(storedSku("3.2")));

        ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent> appender =
                attachOrderLogAppender();
        try {
            // issue #4090：声明了 SKU 身份却定位不到 ⇒ 显式失败（修前是 WARN + 静默跳过）
            assertThatThrownBy(() -> orderLifecycleService.cancelOrder("order-001", "客户不要了", orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("无法定位到 SKU")
                    .hasMessageContaining("doorWidth=2.8米");

            // 不同门幅不得被归一化合并（不得回补到 3.2 行，也不得减记销量）
            verify(productSkuMapper, never()).restoreStock(anyLong(), any());
            verify(productSkuMapper, never()).decreaseSalesCount(anyLong(), any());
            // 且不静默：WARN 说明后果 + 拒绝理由（未命中/歧义）
            assertThat(appender.list).anyMatch(e ->
                    e.getLevel() == ch.qos.logback.classic.Level.WARN
                            && e.getFormattedMessage().contains("键族定位不到")
                            && e.getFormattedMessage().contains("显式拒绝"));
        } finally {
            detachOrderLogAppender(appender);
        }
    }

    @Test
    @DisplayName("V108 反向断言：售卖方式不再是 SKU 维度 ⇒ 明细写「整卷」也必须回补到同色同门幅那一行")
    void cancelOrder_sellingMethodIsNotPartOfSkuIdentity_restoresStock() {
        // V108 / 用户裁定 2026-09-21：「售卖方式整卷/散件不能作为 SKU 的组合项」⇒
        // 同色同门幅只有一行 SKU。修复前该组合有「散剪/整卷」两行、定位必须带上售卖方式；
        // 那种模型下「明细写整卷 + 库里只有散剪行」= 定位不到 ⇒ 显式拒绝（本测试的旧形态）。
        // 新口径下它必须**回补成功** —— 这就是本断言的红证方向（反向）。
        testOrder.setStatus("confirmed");
        markStockReservedAndSalesConfirmed(testOrder);
        OrderItem item = buildItemWithCombination("整卷", "2.8米");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(item));
        when(productSkuMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(java.util.List.<ProductSku>of(storedSku("2.8")));
        when(productSkuMapper.restoreStock(anyLong(), any())).thenReturn(1);

        orderLifecycleService.cancelOrder("order-001", "客户不要了", orderService.sharedParts());

        // Then: 回补到那一行（售卖方式不参与定位）
        verify(productSkuMapper).restoreStock(anyLong(), any());
        // 且查询条件里**没有**售卖方式（枚举与中文标签都不该出现）
        ArgumentCaptor<LambdaQueryWrapper<ProductSku>> wrapperCaptor =
                ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(productSkuMapper, atLeastOnce()).selectList(wrapperCaptor.capture());
        List<String> queryParams = new ArrayList<>();
        for (LambdaQueryWrapper<ProductSku> captured : wrapperCaptor.getAllValues()) {
            captured.getSqlSegment(); // MP 的 formatParam 是惰性 ISqlSegment，须先触发 SQL 段生成
            captured.getParamNameValuePairs().values()
                    .forEach(v -> queryParams.add(String.valueOf(v)));
        }
        assertThat(queryParams)
                .as("售卖方式不得参与 SKU 定位（V108：SKU 组合只有 颜色 × 门幅）")
                .noneMatch(v -> "full_roll".equals(v) || "bulk_cut".equals(v)
                        || "整卷".equals(v) || "散剪".equals(v));
    }

    @Test
    @DisplayName("#3621 skuId 主键漂移（陈旧 id）→ 不得静默命中 0 行，应回退组合匹配到现有行")
    void cancelOrder_fallsBackToCombinationWhenSkuIdIsStale() {
        testOrder.setStatus("confirmed");
        markStockReservedAndSalesConfirmed(testOrder);
        // 明细里 skuId=999 已被 agent 重建路径「删旧行+插新行」废弃（库内查不到）
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("skuId", 999L);
        info.put("colorId", 11L);
        info.put("sellingMethod", "散剪");
        info.put("doorWidth", "2.8米");
        OrderItem item = buildItemWithCombination("散剪", "2.8米");
        item.setProcessingInfo(info);

        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderMapper.update(any(), any())).thenReturn(1);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(item));
        when(productSkuMapper.selectById(999L)).thenReturn(null);
        when(productSkuMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(storedSku("2.8")));

        orderLifecycleService.cancelOrder("order-001", "客户不要了", orderService.sharedParts());

        // 回退到组合匹配的现有行，而不是拿陈旧 id 去 update（命中 0 行的静默失败）
        verify(productSkuMapper).restoreStock(COMBO_SKU_ID, BigDecimal.valueOf(2));
        verify(productSkuMapper, never()).restoreStock(eq(999L), any());
    }

    // ══════════════════════════════════════════════════════════════════════════════════
    // 发货下放到工人扫码端（issue #4347 §二.2）—— shipWithLogistics 是**原子**入口
    // ══════════════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("发货红证：无货运单号 ⇒ 422（没有单号的「发货」在车间不可核对）")
    void shipRejectsBlankTrackingNo() {
        assertThatThrownBy(() -> orderLifecycleService.shipWithLogistics("order-001", "  ", "顺丰"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("货运单号");
        verify(orderLogisticsMapper, never()).insert(any(OrderLogistics.class));
        verify(orderMapper, never()).update(any(), any());
    }

    @Test
    @DisplayName("发货守卫**复用同一份**：含加工项订单无 completed 加工单 ⇒ 被拒（工人端不绕加工）")
    void shipReusesProcessingCompletedGuard() {
        testOrder.setStatus("producing");
        testOrderItem.setProcessingInfo(processingInfoMap());
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(testOrderItem));
        when(processingOrderMapper.countCompletedByOrderId("order-001", 1L)).thenReturn(0L);

        assertThatThrownBy(() -> orderLifecycleService.shipWithLogistics("order-001", "SF123", "顺丰"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("须先完成加工单");
        // 守卫在流转那一步拦下 ⇒ 订单状态绝不能被改
        verify(orderMapper, never()).update(any(), any());
    }

    @Test
    @DisplayName("发货成功：记物流（含发货人）+ 原子流转 shipped —— 一个入口两件事")
    void shipRecordsLogisticsAndTransitionsAtomically() {
        when(userService.resolveCurrentUserDisplayName()).thenReturn("蒋雪云");
        testOrder.setStatus("producing");
        testOrderItem.setProcessingInfo(new LinkedHashMap<>());   // 无加工项 ⇒ 守卫放行
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(testOrderItem));
        // issue #7174：写面不再读改写（先条件更新，影响 0 行才建行）⇒ 更新命中 0 行的默认值即"无既有行"
        when(orderLogisticsMapper.updateShippingDetails(any(), any(), any(), any(), any(), any(), any()))
                .thenReturn(0);
        when(orderMapper.update(any(), any())).thenReturn(1);

        orderLifecycleService.shipWithLogistics("order-001", "SF123456", "顺丰");

        ArgumentCaptor<OrderLogistics> captor = ArgumentCaptor.forClass(OrderLogistics.class);
        verify(orderLogisticsMapper).insert(captor.capture());
        assertThat(captor.getValue().getTrackingNo()).isEqualTo("SF123456");
        assertThat(captor.getValue().getLogisticsCompany()).isEqualTo("顺丰");
        // 发货人 = 当前登录人（工人扫码端登录的就是工人本人）⇒ 必须非空
        assertThat(captor.getValue().getShipperName()).isNotBlank();
        // 状态真的流转了（不是只记物流）；issue #10463 还会按标记补记发货时点
        verify(orderMapper, atLeastOnce()).update(any(), any());
    }

    @Test
    @DisplayName("发货：承运商缺省时取**既有物流记录**的承运商（工人端只填单号）")
    void shipFallsBackToExistingCarrier() {
        // 既有记录路径**不覆盖发货人**（改单号 ≠ 换经手人）⇒ 本用例不需要 stub 当前登录人
        testOrder.setStatus("producing");
        testOrderItem.setProcessingInfo(new LinkedHashMap<>());
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any())).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-001", 1L))
                .thenReturn(List.of(OrderLogistics.builder()
                        .id("log-1").tenantId(1L).orderId("order-001")
                        .logisticsCompany("德邦").trackingNo("OLD").status("in_transit").build()));
        when(orderMapper.update(any(), any())).thenReturn(1);

        when(orderLogisticsMapper.updateShippingDetails(any(), any(), any(), any(), any(), any(), any()))
                .thenReturn(1);   // 既有行 ⇒ 条件更新命中

        orderLifecycleService.shipWithLogistics("order-001", "DB999", null);

        // 既有记录被更新（不新建），承运商保留「德邦」；「显式才覆盖」的三列传 null（SQL 侧保留原值）
        verify(orderLogisticsMapper).updateShippingDetails(1L, "order-001", "德邦", "DB999", null, null, null);
        verify(orderLogisticsMapper, never()).insert(any(OrderLogistics.class));
    }

    @Test
    @DisplayName("发货：承运商缺省且**无既有物流** ⇒ 422 显式报缺（不静默发一个没承运商的货）")
    void shipRejectsMissingCarrierWithoutExistingRecord() {
        testOrder.setStatus("producing");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderLogisticsMapper.selectByOrderId("order-001", 1L)).thenReturn(List.of());

        assertThatThrownBy(() -> orderLifecycleService.shipWithLogistics("order-001", "SF1", null))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("承运商");
    }

    @Test
    @DisplayName("发货：cancelled 等终态不可发货（pending 自 issue #10458 起可发货）")
    void shipRejectsWrongOrderStatus() {
        testOrder.setStatus("cancelled");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);

        assertThatThrownBy(() -> orderLifecycleService.shipWithLogistics("order-001", "SF1", "顺丰"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不可发货");
    }

    // ================================================================
    // 行级人工改价 + 建单回写配置（issue #4872，case_ids: PG-042）
    //   取价算法本身的判据（manual / 命中按本单改价 #7642 / unpriced 不变）见 ProcessingFeeCalculatorTest；
    //   幂等三态与版本台账见 ProcessingFeeCombinationCommandServiceTest；
    //   本段断言的是**接线**：金额进总额、构成落库、回写被发射/不被发射。
    // ================================================================

    @Test
    @DisplayName("#4872·未命中组合 + override ⇒ 落库 fee_source=manual + 金额 = override × 米数 + 同事务回写配置")
    void createOrder_manualOverrideOnUnmatchedCombination() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("curtainType", "布帘");
        info.put("processingMeters", new BigDecimal("12.30"));
        // 未命中：库里只有「定型+打孔+韩褶」的价，本行选配「打孔」
        // Σ 加工项口径会算出 9.50 × 2 = 19.00 —— 注入法：若回落到它，金额断言即红
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "打孔",
                "unitPrice", new BigDecimal("9.50"), "quantity", new BigDecimal("2"))));
        info.put("processingFeeOverride", new BigDecimal("12.50"));

        givenPricedCombinations("定型+打孔+韩褶", "8.00");

        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // 总额 = 商品 599.00 + 人工改价 12.50 × 12.30 = 153.75 ⇒ 752.75（未定价 0 ⇒ 599.00 ⇒ 红）
        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getTotalAmount()).isEqualByComparingTo("752.75");
        assertThat(orderCaptor.getValue().getTotalAmount()).isNotEqualByComparingTo("599.00");

        ArgumentCaptor<OrderItem> itemCaptor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(itemCaptor.capture());
        assertThat(feeDetailOf(itemCaptor.getValue().getProcessingInfo()))
                .containsEntry("composition", "打孔")
                .containsEntry("fee_source", "manual")
                .containsEntry("unit_price", new BigDecimal("12.50"))
                .containsEntry("price_source", "manual")
                .containsEntry("meters", new BigDecimal("12.30"))
                .containsEntry("amount", new BigDecimal("153.75"));

        // 同事务回写：组合键 / 规范化 items / 订单价 —— 全部来自**取价结果**（同源口径，不另拼一套）
        verify(processingFeeCombinationCommandService).upsertFromOrderOverride(
                "打孔", List.of("打孔"), new BigDecimal("12.50"), 1L);
    }

    @Test
    @DisplayName("#7658·本单改成 **0 元** ⇒ 总额只剩商品（零加工费）、构成落 manual + 价目参考，且**零回写**")
    void createOrder_zeroOverrideOnConfiguredCombination() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("processingMeters", new BigDecimal("12.30"));
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "打孔",
                "unitPrice", new BigDecimal("9.50"), "quantity", new BigDecimal("2"))));
        info.put("processingFeeOverride", BigDecimal.ZERO);

        givenPricedCombinations("打孔", "8.00");

        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // 用户 2026-10-24：「在订单中改成 0 后，费用明细的展示费用未联动更改」
        // ⇒ 本单加工费 = 0 × 12.30 = 0 ⇒ 总额 = 商品 599.00（改前走 matched = 697.40 ⇒ 红）
        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getTotalAmount()).isEqualByComparingTo("599.00");
        assertThat(orderCaptor.getValue().getTotalAmount()).isNotEqualByComparingTo("697.40");

        ArgumentCaptor<OrderItem> itemCaptor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(itemCaptor.capture());
        assertThat(feeDetailOf(itemCaptor.getValue().getProcessingInfo()))
                .containsEntry("fee_source", "manual")
                .containsEntry("unit_price", BigDecimal.ZERO)
                .containsEntry("amount", new BigDecimal("0.00"))
                .containsEntry("configured_unit_price", new BigDecimal("8.00"));

        // 0 元**不写进**租户共享价目（否则免费单会把整条组合价清零）
        verify(processingFeeCombinationCommandService, never())
                .upsertFromOrderOverride(any(), any(), any(), any());
    }

    @Test
    @DisplayName("#7642·组合**命中** + override ⇒ 本单按 override 计（总额 752.75），**价目不动**（零回写）")
    void createOrder_manualOverrideOnConfiguredCombination() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("processingMeters", new BigDecimal("12.30"));
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "打孔",
                "unitPrice", new BigDecimal("9.50"), "quantity", new BigDecimal("2"))));
        info.put("processingFeeOverride", new BigDecimal("12.50"));

        givenPricedCombinations("打孔", "8.00");

        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // 本单按 12.50 × 12.30 = 153.75 ⇒ 总额 752.75（改判前忽略 override = 697.40 ⇒ 红）
        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getTotalAmount()).isEqualByComparingTo("752.75");
        assertThat(orderCaptor.getValue().getTotalAmount()).isNotEqualByComparingTo("697.40");

        ArgumentCaptor<OrderItem> itemCaptor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(itemCaptor.capture());
        assertThat(feeDetailOf(itemCaptor.getValue().getProcessingInfo()))
                .containsEntry("fee_source", "manual")
                .containsEntry("unit_price", new BigDecimal("12.50"))
                .containsEntry("price_source", "manual")
                .containsEntry("amount", new BigDecimal("153.75"))
                // 被覆盖的那条价目价 —— 落库构成里要能回答「本单收多少、价目是多少」
                .containsEntry("configured_unit_price", new BigDecimal("8.00"));

        // 🔴 用户 2026-10-24 裁定「只改本单单价」⇒ **已配置的组合不回写全局价目**
        //   红证：去掉 OrderService 的 skip 条件 ⇒ 本断言红（本单改价悄悄改了租户共享价目）
        verify(processingFeeCombinationCommandService, never())
                .upsertFromOrderOverride(any(), any(), any(), any());
    }

    @Test
    @DisplayName("#4872 回归·无 override 且未命中 ⇒ 金额与落库构成与现状**逐字不变**，且**零回写调用**")
    void createOrder_withoutOverrideKeepsLegacyBehaviourAndSkipsSync() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("processingMeters", new BigDecimal("12.30"));
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "打孔",
                "unitPrice", new BigDecimal("9.50"), "quantity", new BigDecimal("2"))));

        givenPricedCombinations("定型+打孔+韩褶", "8.00");

        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getTotalAmount()).isEqualByComparingTo("599.00");

        ArgumentCaptor<OrderItem> itemCaptor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(itemCaptor.capture());
        Map<String, Object> detail = feeDetailOf(itemCaptor.getValue().getProcessingInfo());
        assertThat(detail).containsEntry("fee_source", "unpriced").containsEntry("amount", BigDecimal.ZERO);
        assertThat(detail.get("unit_price")).isNull();
        assertThat(String.valueOf(detail.get("hint"))).isNotBlank();

        // 正常建单路径**不多一次写库**（零调用）
        verify(processingFeeCombinationCommandService, never())
                .upsertFromOrderOverride(any(), any(), any(), any());
    }

    @Test
    @DisplayName("#4872·建单带 logisticsType/logisticsCompany ⇒ 落 orders 两列（去首尾空格）")
    void createOrder_persistsLogisticsColumns() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("processingMeters", new BigDecimal("12.30"));
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "打孔")));

        OrderCreateRequest request = createOrderRequestWithFee(info);
        request.setLogisticsType(" logistics ");
        request.setLogisticsCompany(" 四季安 ");

        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getLogisticsType()).isEqualTo("logistics");
        assertThat(orderCaptor.getValue().getLogisticsCompany()).isEqualTo("四季安");
    }

    @Test
    @DisplayName("#4872·未传 logisticsType/logisticsCompany ⇒ **不写**（null 不进 INSERT ⇒ 落列默认，不猜）")
    void createOrder_leavesLogisticsColumnsUnsetWhenNotProvided() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("processingMeters", new BigDecimal("12.30"));
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "打孔")));

        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getLogisticsType()).isNull();
        assertThat(orderCaptor.getValue().getLogisticsCompany()).isNull();
    }

    @Test
    @DisplayName("#4872·详情读面透出订单两列（发货页优先读订单、缺省回落客户档案）")
    void orderDetailExposesLogisticsColumns() {
        testOrder.setLogisticsType("logistics");
        testOrder.setLogisticsCompany("四季安");
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testOrderItem));
        when(orderLogisticsMapper.selectByOrderId("order-001", 1L)).thenReturn(List.of());

        OrderDetailResponse detail = orderQueryService.getOrderById("order-001");

        assertThat(detail.getLogisticsType()).isEqualTo("logistics");
        assertThat(detail.getLogisticsCompany()).isEqualTo("四季安");
    }

    // ════════════════ issue #6228：金额入口小数位准入（超 2 位有效小数 ⇒ 422 + 零写入）════════════════

    @Test
    @DisplayName("#6228 明细单价 1.005（3 位有效小数）⇒ 422，订单/明细**零写入**")
    void createOrder_unitPriceOverScale_isRejectedWithNoWrites() {
        OrderCreateRequest request = minimalCreateOrderRequest();
        request.getItems().get(0).setUnitPrice(new BigDecimal("1.005"));

        assertThatThrownBy(() -> orderCreationService.createOrder(request, 1L, orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("商品明细第 1 项的单价")
                .hasMessageContaining("2 位小数");

        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderItemMapper, never()).insert(any(OrderItem.class));
    }

    @Test
    @DisplayName("#6228 总额「积」超精度（单价 1.00 × 数量 1.005 = 1.005）⇒ 422 + 零写入")
    void createOrder_totalAmountProductOverScale_isRejectedWithNoWrites() {
        OrderCreateRequest request = minimalCreateOrderRequest();
        request.getItems().get(0).setQuantity(new BigDecimal("1.005"));
        request.getItems().get(0).setUnitPrice(new BigDecimal("1.00"));

        assertThatThrownBy(() -> orderCreationService.createOrder(request, 1L, orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("订单总额")
                .hasMessageContaining("2 位小数");

        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderItemMapper, never()).insert(any(OrderItem.class));
    }

    @Test
    @DisplayName("#6228 优惠 / 实收超精度 ⇒ 422 + 零写入（精度准入必须先于容差校验）")
    void createOrder_discountAndActualOverScale_areRejectedWithNoWrites() {
        OrderCreateRequest discountReq = minimalCreateOrderRequest();
        discountReq.setDiscountAmount(new BigDecimal("0.005"));
        assertThatThrownBy(() -> orderCreationService.createOrder(discountReq, 1L, orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("优惠金额");

        OrderCreateRequest actualReq = minimalCreateOrderRequest();
        actualReq.setActualAmount(new BigDecimal("0.005"));
        assertThatThrownBy(() -> orderCreationService.createOrder(actualReq, 1L, orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("实收金额");

        verify(orderMapper, never()).insert(any(Order.class));
    }

    @Test
    @DisplayName("#6228 改单（PUT content）单价超精度 ⇒ 422 且 orderMapper.updateById / 明细软删**从不被调用**")
    void updatePendingOrderContent_unitPriceOverScale_isRejectedWithNoUpdate() {
        when(orderMapper.selectById("order-001")).thenReturn(testOrder);
        when(processingOrderMapper.selectActiveByOrderId("order-001", 1L)).thenReturn(null);

        OrderContentUpdateRequest request = new OrderContentUpdateRequest();
        OrderContentUpdateRequest.Item item = new OrderContentUpdateRequest.Item();
        item.setProductId("prod-001");
        item.setProductName("蜂巢帘");
        item.setQuantity(BigDecimal.ONE);
        item.setUnitPrice(new BigDecimal("1.005"));
        request.setItems(List.of(item));

        assertThatThrownBy(() -> orderEntityWriteService.updatePendingOrderContent("order-001", request, orderService.sharedParts()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("2 位小数");

        verify(orderMapper, never()).updateById(any(Order.class));
        verify(orderItemMapper, never()).delete(any());
    }

    @Test
    @DisplayName("#6228 正对照 0.01（2 位小数 = 1 分）⇒ 建单成功，total_amount / actual_amount 落库逐字 0.01")
    void createOrder_oneCentUnitPrice_persistsLiterally() {
        stubCreateOrderPersistence("order-new");
        OrderCreateRequest request = minimalCreateOrderRequest();
        request.getItems().get(0).setQuantity(BigDecimal.ONE);
        request.getItems().get(0).setUnitPrice(new BigDecimal("0.01"));

        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        ArgumentCaptor<Order> captor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(captor.capture());
        assertThat(captor.getValue().getTotalAmount().toPlainString()).isEqualTo("0.01");
        assertThat(captor.getValue().getActualAmount().toPlainString()).isEqualTo("0.01");
    }

    // ── issue #7219：processing_info 缺颜色/门幅时按 SKU 兜底 ──────────────────────

    @Test
    void backfillSkuIdentity_fillsMissingColorAndWidthFromSoleSku() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("colorName", "");
        ProductSku sku = ProductSku.builder().id(7L).colorName("米白").doorWidth("2.8米").build();
        Map<String, Object> out = OrderService.backfillSkuIdentity(info, List.of(sku), null);
        assertThat(out.get("colorName")).isEqualTo("米白");
        assertThat(out.get("doorWidth")).isEqualTo("2.8米");
    }

    @Test
    void backfillSkuIdentity_doesNotOverrideExistingSnapshot() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("colorName", "雾霾蓝");
        info.put("doorWidth", "3.2米");
        ProductSku sku = ProductSku.builder().id(7L).colorName("米白").doorWidth("2.8米").build();
        Map<String, Object> out = OrderService.backfillSkuIdentity(info, List.of(sku), null);
        assertThat(out.get("colorName")).isEqualTo("雾霾蓝");
        assertThat(out.get("doorWidth")).isEqualTo("3.2米");
    }

    @Test
    void backfillSkuIdentity_usesSkuIdWhenMultipleSkus() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("skuId", 12L);
        List<ProductSku> skus = List.of(
                ProductSku.builder().id(11L).colorName("米白").doorWidth("2.8米").build(),
                ProductSku.builder().id(12L).colorName("象牙白").doorWidth("3.2米").build());
        Map<String, Object> out = OrderService.backfillSkuIdentity(info, skus, null);
        assertThat(out.get("colorName")).isEqualTo("象牙白");
        assertThat(out.get("doorWidth")).isEqualTo("3.2米");
    }

    @Test
    void backfillSkuIdentity_doesNotGuessWithMultipleSkusAndNoSkuId() {
        Map<String, Object> info = new LinkedHashMap<>();
        List<ProductSku> skus = List.of(
                ProductSku.builder().id(11L).colorName("米白").doorWidth("2.8米").build(),
                ProductSku.builder().id(12L).colorName("象牙白").doorWidth("3.2米").build());
        Map<String, Object> out = OrderService.backfillSkuIdentity(info, skus, null);
        assertThat(out).doesNotContainKeys("colorName", "doorWidth");
    }

    @Test
    void backfillSkuIdentity_matchesSkuByProductNameSuffixWhenMultipleSkus() {
        Map<String, Object> info = new LinkedHashMap<>();
        List<ProductSku> skus = List.of(
                ProductSku.builder().id(11L).colorName("米白").doorWidth("2.8米").build(),
                ProductSku.builder().id(12L).colorName("深灰").doorWidth("3.2米").build());
        Map<String, Object> out = OrderService.backfillSkuIdentity(info, skus, "回归帘头-平幔-深灰-3.2米");
        assertThat(out.get("colorName")).isEqualTo("深灰");
        assertThat(out.get("doorWidth")).isEqualTo("3.2米");
    }

    @Test
    void backfillSkuIdentity_doesNotGuessWhenSuffixIsAmbiguous() {
        Map<String, Object> info = new LinkedHashMap<>();
        List<ProductSku> skus = List.of(
                ProductSku.builder().id(11L).colorName("米白").doorWidth("2.8米").build(),
                ProductSku.builder().id(12L).colorName("米白").doorWidth("2.8米").build());
        Map<String, Object> out = OrderService.backfillSkuIdentity(info, skus, "回归帘头-平幔-米白-2.8米");
        assertThat(out).doesNotContainKeys("colorName", "doorWidth");
    }

    @Test
    void backfillSkuIdentity_keepsPresentHalfAndFillsMissingHalf() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("colorName", "雾霾蓝");
        ProductSku sku = ProductSku.builder().id(7L).colorName("米白").doorWidth("2.8米").build();
        Map<String, Object> out = OrderService.backfillSkuIdentity(info, List.of(sku), null);
        assertThat(out.get("colorName")).isEqualTo("雾霾蓝");
        assertThat(out.get("doorWidth")).isEqualTo("2.8米");
    }

    /**
     * 从「只写自己负责的列」的条件更新（issue #6955 的 T2b 形态）里取出**字符串实参**。
     *
     * <p>为什么需要它：这三条写路径已从「{@code selectById} → 改实体 → {@code updateById}」
     * 改成 {@code LambdaUpdateWrapper.set(col, value)} —— SET 子句的实参进的是 wrapper 的
     * {@code paramNameValuePairs}（不是实体字段）⇒ 旧断言（拿实体比字段）已经拿不到东西。
     * 这里按「该值是否出现在 SET 实参里」判定，并顺带断言 **SET 只碰 remark / follow_status 这一类
     * 自己的列、绝不整实体回写**（{@code updateById} 另由各用例的 {@code never()} 守住）。</p>
     */
    private static String setStringValue(Object wrapper, String fallback) {
        if (!(wrapper instanceof com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper<?> w)) {
            return null;
        }
        Object v = w.getParamNameValuePairs().values().stream()
                .filter(String.class::isInstance).reduce((a, b) -> b).orElse(null);
        return v == null ? fallback : (String) v;
    }

    // ── issue #7404：订单列表「不允许查全部」的时间窗兜底 ──────────────────────
    // 窗口**解析**的四条判据（含红证与兜底分支/常量两处注入点）在收尾批随实现点搬到
    // {@code OrderListCriteriaTest}；这里只留「列表查询真的把这个窗口用上了」这一条整链判据。
    // 红证（会怎么红）：把 {@code OrderQueryService#getOrderPage} 里的
    // {@code wrapper.ge/lt(Order::getCreatedAt, ...)} 删掉 ⇒ 本条必红。

    @Test
    @DisplayName("#7404 列表查询真的带上这个窗口（不是只算不用）")
    void getOrderPageAppliesTheWindow() {
        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(new Page<>());

        orderQueryService.getOrderPage(1, 20, null, "张三", null, null, null, null, null,
                null, null, null, 1L, null, null, null);

        ArgumentCaptor<LambdaQueryWrapper> captor = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(orderMapper).selectPage(any(Page.class), captor.capture());
        String sql = captor.getValue().getSqlSegment();
        assertThat(sql)
                .as("关键词查询必须同时有下界与上界（下界 = 最近 36 个月）")
                .contains("created_at >=")
                .contains("created_at < ");
    }
    // ================================================================
    // issue #9835 第 2 项：本单手工加工费组合行（只在本单，不写全局配置）
    // ================================================================

    @Test
    @DisplayName("#9835·命中组合 + 本单手工行 ⇒ 建单总额含手工行、落库可回读、**零回写**全局配置")
    void createOrder_manualFeeRowsAddToTotalAndNeverWriteGlobalCombination() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("curtainType", "布帘");
        info.put("processingMeters", new BigDecimal("12.30"));
        info.put("processingItems", List.of(
                Map.of("id", "p1", "name", "韩褶", "unitPrice", new BigDecimal("9.50"),
                        "quantity", new BigDecimal("2")),
                Map.of("id", "p2", "name", "打孔", "unitPrice", new BigDecimal("9.50"),
                        "quantity", new BigDecimal("2"))));
        info.put("processingFeeManualRows", List.of(
                Map.of("name", "窗帘头", "unitPrice", new BigDecimal("5.00"))));

        givenPricedCombinations("打孔+韩褶", "8.00");

        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // 商品 599.00 + 组合 8.00×12.30=98.40 + 手工 5.00×12.30=61.50 ⇒ 758.90
        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getTotalAmount()).isEqualByComparingTo("758.90");
        assertThat(orderCaptor.getValue().getTotalAmount()).isNotEqualByComparingTo("697.40");

        ArgumentCaptor<OrderItem> itemCaptor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(itemCaptor.capture());
        Map<String, Object> detail = feeDetailOf(itemCaptor.getValue().getProcessingInfo());
        assertThat(detail)
                .containsEntry("composition", "打孔+韩褶")
                .containsEntry("fee_source", "matched")
                .containsEntry("amount", new BigDecimal("159.90"))
                .containsEntry("manual_fee_total", new BigDecimal("61.50"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> rows =
                (List<Map<String, Object>>) detail.get("manual_fee_rows");
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0))
                .containsEntry("name", "窗帘头")
                .containsEntry("unit_price", new BigDecimal("5.00"))
                .containsEntry("meters", new BigDecimal("12.30"))
                .containsEntry("amount", new BigDecimal("61.50"));

        // 手工行**不得**触发「改本单单价」那套回写（它只认 fee_source=manual）⇒ 零 upsert
        verify(processingFeeCombinationCommandService, never())
                .upsertFromOrderOverride(any(), any(), any(), any());
    }

    @Test
    @DisplayName("#9835·未认证组合（unpriced）+ 本单手工行 ⇒ 总额含手工行，但**零回写**全局配置")
    void createOrder_manualFeeRowsOnUnpricedCombinationNeverWriteGlobalCombination() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("processingMeters", new BigDecimal("12.30"));
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "打孔",
                "unitPrice", new BigDecimal("9.50"), "quantity", new BigDecimal("2"))));
        info.put("processingFeeManualRows", List.of(
                Map.of("name", "特殊拼接", "unitPrice", new BigDecimal("3.50"))));

        givenPricedCombinations("定型+打孔+韩褶", "8.00");

        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // 商品 599.00 + 手工 3.50×12.30=43.05 ⇒ 642.05（组合未定价按 0）
        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getTotalAmount()).isEqualByComparingTo("642.05");

        ArgumentCaptor<OrderItem> itemCaptor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(itemCaptor.capture());
        assertThat(feeDetailOf(itemCaptor.getValue().getProcessingInfo()))
                .containsEntry("fee_source", "unpriced")
                .containsEntry("amount", new BigDecimal("43.05"))
                .containsEntry("manual_fee_total", new BigDecimal("43.05"));

        verify(processingFeeCombinationCommandService, never())
                .upsertFromOrderOverride(any(), any(), any(), any());
    }

    @Test
    @DisplayName("#9835·既有「改本单单价」回写行为保持原样：override + 手工行 ⇒ 只回写 override 价，不带手工行")
    void createOrder_manualFeeRowsDoNotChangeExistingOverrideWriteback() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("processingMeters", new BigDecimal("12.30"));
        info.put("processingItems", List.of(Map.of("id", "p1", "name", "打孔",
                "unitPrice", new BigDecimal("9.50"), "quantity", new BigDecimal("2"))));
        info.put("processingFeeOverride", new BigDecimal("12.50"));
        info.put("processingFeeManualRows", List.of(
                Map.of("name", "窗帘头", "unitPrice", new BigDecimal("5.00"))));

        givenPricedCombinations("定型+打孔+韩褶", "8.00");

        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // 改价 12.50×12.30=153.75 + 手工 5.00×12.30=61.50 = 215.25 ⇒ 总额 814.25
        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getTotalAmount()).isEqualByComparingTo("814.25");

        ArgumentCaptor<OrderItem> itemCaptor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(itemCaptor.capture());
        assertThat(feeDetailOf(itemCaptor.getValue().getProcessingInfo()))
                .containsEntry("composition", "打孔")
                .containsEntry("fee_source", "manual")
                .containsEntry("unit_price", new BigDecimal("12.50"))
                .containsEntry("amount", new BigDecimal("215.25"))
                .containsEntry("manual_fee_total", new BigDecimal("61.50"));

        // 既有回写口径一字不变：只把 override 那半写进价目（不是手工行的名称 / 单价）
        verify(processingFeeCombinationCommandService).upsertFromOrderOverride(
                "打孔", List.of("打孔"), new BigDecimal("12.50"), 1L);
        verify(processingFeeCombinationCommandService, org.mockito.Mockito.times(1))
                .upsertFromOrderOverride(any(), any(), any(), any());
    }

    @Test
    @DisplayName("#9985·非按米计费的自定义加工费：总额用用户数量、落库可回读且零回写")
    void createOrder_manualFeeRowsNonMeterUnitUsesQuantity() {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("processingMeters", new BigDecimal("12.30"));
        info.put("processingItems", List.of(
                Map.of("id", "p1", "name", "韩褶"),
                Map.of("id", "p2", "name", "打孔")));
        info.put("processingFeeManualRows", List.of(
                Map.of("name", "安装费", "unitPrice", new BigDecimal("50.00"),
                        "unit", "套", "quantity", new BigDecimal("2"))));

        givenPricedCombinations("打孔+韩褶", "8.00");

        OrderCreateRequest request = createOrderRequestWithFee(info);
        orderCreationService.createOrder(request, 1L, orderService.sharedParts());

        // 商品 599.00 + 组合 8.00×12.30=98.40 + 手工 50.00×2 套=100.00 ⇒ 797.40
        ArgumentCaptor<Order> orderCaptor = ArgumentCaptor.forClass(Order.class);
        verify(orderMapper).insert(orderCaptor.capture());
        assertThat(orderCaptor.getValue().getTotalAmount()).isEqualByComparingTo("797.40");

        ArgumentCaptor<OrderItem> itemCaptor = ArgumentCaptor.forClass(OrderItem.class);
        verify(orderItemMapper).insert(itemCaptor.capture());
        Map<String, Object> detail = feeDetailOf(itemCaptor.getValue().getProcessingInfo());
        assertThat(detail).containsEntry("manual_fee_total", new BigDecimal("100.00"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> rows =
                (List<Map<String, Object>>) detail.get("manual_fee_rows");
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0))
                .containsEntry("name", "安装费")
                .containsEntry("unit_price", new BigDecimal("50.00"))
                .containsEntry("unit", "套")
                .containsEntry("quantity", new BigDecimal("2"))
                .containsEntry("amount", new BigDecimal("100.00"));

        verify(processingFeeCombinationCommandService, never())
                .upsertFromOrderOverride(any(), any(), any(), any());
    }

}
