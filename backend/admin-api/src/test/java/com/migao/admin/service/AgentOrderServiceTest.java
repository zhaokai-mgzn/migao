package com.migao.admin.service;
// case_ids: OR-008, OR-011

import com.migao.admin.dto.*;
import com.migao.admin.dto.agent.*;
import com.migao.admin.entity.*;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.*;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * Agent BFF OrderService 方法单元测试
 */
@ExtendWith(MockitoExtension.class)
@org.mockito.junit.jupiter.MockitoSettings(strictness = org.mockito.quality.Strictness.LENIENT)
class AgentOrderServiceTest {

    @InjectMocks private OrderService orderService;
    /** 建单实现点（issue #8681，P2-1e 第八批）：createOrderForAgent 的门面转发已退休 ⇒ 直驱实现点（门面自己懒构造的那一份） */
    /** 改单编排实现点（issue #8681，P2-1e 第八批）：updateOrderForAgent 整体搬到 OrderAgentFacade */
    private OrderAgentFacade orderAgentFacade;
    /** 加工费组合价目表（issue #4406 的取价依赖；本类不涉及加工费口径 ⇒ 空表 ⇒ 未定价 0） */
    @Mock(lenient = true)
    private com.migao.admin.mapper.ProcessingFeeCombinationMapper processingFeeCombinationMapper;
    /** 特殊选项对客单价（issue #4525 的取价依赖；本类不涉及 ⇒ 空表 ⇒ 选项计 0） */
    @Mock(lenient = true)
    private com.migao.admin.mapper.ProductionRouteRuleMapper routeRuleMapper;

    @Mock(lenient = true) private ApprovalService approvalService;
    @Mock private OrderMapper orderMapper;
    @Mock private OrderItemMapper orderItemMapper;
    @Mock private OrderLogisticsMapper orderLogisticsMapper;
    @Mock(lenient = true) private com.migao.admin.service.CustomerService customerService;
    @Mock(lenient = true) private com.migao.admin.mapper.ProductMapper productMapper;
    @Mock(lenient = true) private com.migao.admin.mapper.ProductSkuMapper productSkuMapper;
    @Mock(lenient = true) private com.fasterxml.jackson.databind.ObjectMapper objectMapper;
    @Mock(lenient = true) private FinanceTransactionMapper financeTransactionMapper;
    @Mock(lenient = true) private ProcessingOrderMapper processingOrderMapper;
    /** 发货人兜底（issue #3768）：agent 无独立身份 → 取当前登录用户姓名 */
    @Mock(lenient = true) private UserService userService;

    private Order testOrder;

    @org.junit.jupiter.api.AfterEach
    void clearTenantContext() {
        // ThreadLocal 必须清：否则本类的租户会被**后续测试类**继承（同 JVM / 同线程），
        // 把它们也变成顺序依赖的 flaky 用例（同上注释）。
        com.migao.admin.config.TenantContext.clear();
    }

    /**
     * 建单编排的实现点（issue #8681，P2-1e 第五批）：门面的 {@code createOrder} 转发已删除 ⇒ 驱动对象换成
     * 门面<b>自己懒构造的那一份</b>（同一条调用链、同一份协作者），断言一字未改。
     * 第八批 {@code createOrderForAgent} 的转发同样退休 ⇒ 本字段复用同一份实现点（第三参仍是门面实例）。
     */
    private com.migao.admin.service.OrderCreationService orderCreationService;

    @BeforeEach
    void setUp() {
        // issue #10027：退款闸门走生命周期实现点（门面懒构造那份）⇒ 装桩放行
        ReflectionTestUtils.setField(orderService, "approvalService", approvalService);
        lenient().when(approvalService.consumeOrThrow(any(), any(), any(), any(), any())).thenReturn("ap-test");
        // 🔴 `TenantContext` 是 **ThreadLocal**：`OrderLifecycleService` 的物流写面用的是
        // `TenantContext.getTenantId()`（不是门面入参）⇒ 不显式设置时，本类每个用例的读数取决于
        // 「同一线程上一个测试留下了什么」。实测同一份代码两次跑分别得到 `1L` / `null`
        // ⇒ 那两条 `updateShippingDetails` 判据本身是 flaky 的（2026-11-21，issue #8986 现场）。
        // 这里显式钉成 1L（= 本类各个门面调用里传的租户），`@AfterEach` 再清掉，杜绝外溢。
        com.migao.admin.config.TenantContext.setTenantId(1L);
        // issue #8681（P2-1e 第八批）：改单编排已整体搬到 OrderAgentFacade ⇒ 用**门面自己懒构造的那一份**
        // 生命周期 / 查询实现点构造它（同一条调用链、同一份协作者），断言一字未改。
        // issue #4406：取价点用**真实**对象（只桩价目表 Mapper）—— 金额算法仍走生产代码。
        // 为什么不用 @Mock：@InjectMocks 的构造注入发生在本方法之前 ⇒ 直接塞 mock 会把
        // 「谁发射加工费」这条接线本身也 mock 掉（接线判据就失去意义）。
        ReflectionTestUtils.setField(orderService, "processingFeeCalculator",
                new ProcessingFeeCalculator(processingFeeCombinationMapper, routeRuleMapper));
        // issue #8681（P2-1e 第九批）：第三参已换成**共享部件实例** ⇒ 门面自己懒构造的那一份必须在
        // 上面那处反射改写**之后**创建（否则它拿到的是 null 取价点）。可见性 / 调用链与改前同一条。
        orderAgentFacade = new OrderAgentFacade(orderService.sharedParts(), orderService.lifecycleService(), orderService.queryService());
        orderCreationService = ReflectionTestUtils.invokeMethod(orderService, "creationService");
        MybatisConfiguration conf = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(conf, "");
        TableInfoHelper.initTableInfo(assistant, Order.class);
        TableInfoHelper.initTableInfo(assistant, OrderItem.class);

        testOrder = Order.builder()
                .id("order-uuid-001").orderNo("ORD-20250718001")
                .tenantId(1L).customerName("张三").customerPhone("13800001111")
                .status("confirmed").totalAmount(new BigDecimal("299.00")).build();
    }

    /**
     * 商品级权威价桩（issue #3881 缺陷二 / #4025 F11，本 PR）：**没有 SKU 身份键**的明细行
     * 改由「商品级唯一权威价」核对（改前是静默放过）。本类锁的用例含**数量/单价闸门**，
     * 故把权威价桩成与输入同值 —— 让被测闸门成为唯一的拒绝来源，判据不被新守卫抢答。
     */
    private void stubProductAuthority(BigDecimal price) {
        when(productMapper.selectById("p-qty-3622")).thenReturn(Product.builder()
                .id("p-qty-3622").tenantId(1L).name("遮光窗帘").basePrice(price).build());
    }

    @Nested
    @DisplayName("Agent 创建订单")
    class CreateOrderForAgent {

        @Test
        @DisplayName("基本创建成功")
        void basicCreate() {
            AgentOrderCreateRequest req = new AgentOrderCreateRequest();
            req.setCustomerName("张三");
            req.setCustomerPhone("13800001111");
            OrderCreateRequest.OrderItemRequest item = new OrderCreateRequest.OrderItemRequest();
            item.setProductId("p-basic-3881");
            item.setProductName("窗帘"); item.setQuantity(BigDecimal.valueOf(2));
            item.setUnitPrice(new BigDecimal("150"));
            item.setSubtotal(new BigDecimal("300.00"));
            req.setItems(List.of(item));
            // 商品级权威价桩（issue #3881 / #4025 F11）：本用例锁「基本创建成功」，
            // 无 SKU 身份键的行改由**商品级唯一权威价**核对 ⇒ 权威价 = 明细单价，创建照旧成功。
            when(productMapper.selectById("p-basic-3881")).thenReturn(Product.builder()
                    .id("p-basic-3881").tenantId(1L).name("窗帘")
                    .basePrice(new BigDecimal("150")).build());

            when(orderMapper.insert(any(Order.class))).thenAnswer(inv -> {
                Order o = inv.getArgument(0); o.setId("order-new"); return 1;
            });
            when(orderMapper.selectById("order-new")).thenReturn(
                    Order.builder().id("order-new").orderNo("ORD-new")
                            .customerName("张三").status("pending")
                            .totalAmount(new BigDecimal("300.00")).build());
            when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());

            OrderDetailResponse result = orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts());
            assertThat(result).isNotNull();
            assertThat(result.getCustomerName()).isEqualTo("张三");
        }

        @Test
        @DisplayName("手机号格式错误 → 抛异常")
        void invalidPhone() {
            AgentOrderCreateRequest req = new AgentOrderCreateRequest();
            req.setCustomerName("张三"); req.setCustomerPhone("12345");
            assertThatThrownBy(() -> orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class);
        }

        @Test
        @DisplayName("缺少客户姓名 → 抛异常")
        void missingName() {
            AgentOrderCreateRequest req = new AgentOrderCreateRequest();
            req.setCustomerPhone("13800001111");
            assertThatThrownBy(() -> orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class);
        }

        @Test
        @DisplayName("缺少商品明细 → 抛异常")
        void missingItems() {
            AgentOrderCreateRequest req = new AgentOrderCreateRequest();
            req.setCustomerName("张三"); req.setCustomerPhone("13800001111");
            assertThatThrownBy(() -> orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class);
        }

        // ============ GB/T 47746-2026 M3 服务端取价校验（issue #2806） ============

        /**
         * 取价校验请求构造（issue #4089 收敛后）：规格键（skuCode/colorName）**只在
         * processingInfo 内**——DTO 不再有顶层同类字段（旧 AgentOrderItem 已删）。
         */
        private AgentOrderCreateRequest buildPriceReq(String skuCode, String colorName,
                                                      BigDecimal unitPrice, Object processingInfo) {
            AgentOrderCreateRequest req = new AgentOrderCreateRequest();
            req.setCustomerName("张三"); req.setCustomerPhone("13800001111");
            OrderCreateRequest.OrderItemRequest item = new OrderCreateRequest.OrderItemRequest();
            item.setProductName("遮光窗帘"); item.setProductId("p-001");
            Map<String, Object> info = new java.util.HashMap<>();
            if (processingInfo instanceof Map<?, ?> given) {
                given.forEach((k, v) -> info.put(String.valueOf(k), v));
            }
            if (skuCode != null) { info.put("skuCode", skuCode); }
            if (colorName != null) { info.put("colorName", colorName); }
            item.setProcessingInfo(info.isEmpty() ? null : info);
            item.setQuantity(BigDecimal.valueOf(2)); item.setUnitPrice(unitPrice);
            // subtotal 必填（共享类型 @NotNull；收敛前 agent 侧可选）
            item.setSubtotal(unitPrice == null ? null : unitPrice.multiply(BigDecimal.valueOf(2)));
            req.setItems(List.of(item));
            return req;
        }

        private void mockOrderInsert() {
            when(orderMapper.insert(any(Order.class))).thenAnswer(inv -> {
                Order o = inv.getArgument(0); o.setId("order-new"); return 1;
            });
            when(orderMapper.selectById("order-new")).thenReturn(
                    Order.builder().id("order-new").orderNo("ORD-new")
                            .customerName("张三").status("pending")
                            .totalAmount(new BigDecimal("300.00")).build());
            when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        }

        @Test
        @DisplayName("取价校验：skuCode 可解析且单价一致 → 成功（M3；#4090 后库存校验也真的跑，故 SKU 必须有库存）")
        void priceMatchBySkuCode() {
            AgentOrderCreateRequest req = buildPriceReq("SKU-001", null, new BigDecimal("150"), null);
            // issue #4090：processingInfo 声明了 skuCode（SKU 身份）⇒ 服务端**真的**会定位到 SKU
            // 并执行库存校验 —— mock 的 SKU 行必须带库存，否则「0 库存被拒」才是正确行为（不是回归）；
            // 定位到的 SKU 在库存校验里走 selectById，故一并 stub。
            ProductSku sku = ProductSku.builder()
                    .id(1L).productId("p-001").skuCode("SKU-001")
                    .price(new BigDecimal("150")).stock(BigDecimal.valueOf(10))
                    .build();
            when(productSkuMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(sku));
            when(productSkuMapper.selectById(1L)).thenReturn(sku);
            mockOrderInsert();

            OrderDetailResponse result = orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts());
            assertThat(result).isNotNull();
            // 取价校验 + 库存键族匹配各查一次（同一 processingInfo 键族）
            verify(productSkuMapper, atLeastOnce()).selectList(any(LambdaQueryWrapper.class));
        }

        @Test
        @DisplayName("取价校验：processingInfo 内 colorName 可解析且单价一致 → 成功（M3，兼容 ai-agent 现状）")
        void priceMatchFromProcessingInfo() {
            AgentOrderCreateRequest req = buildPriceReq(null, null, new BigDecimal("150"),
                    Map.of("colorName", "白色"));
            // issue #4090：声明了 SKU 身份的明细现在**真的**会定位到 SKU ⇒ 库存校验会真的执行，
            // mock 的 SKU 行必须与声明一致且**有库存**（0 库存被拒才是正确行为，不是回归）；
            // 而定位到的 SKU 在库存校验里走 selectById，故一并 stub。
            ProductSku sku = ProductSku.builder()
                    .id(1L).productId("p-001").colorName("白色")
                    .price(new BigDecimal("150")).stock(BigDecimal.valueOf(10))
                    .build();
            when(productSkuMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(sku));
            when(productSkuMapper.selectById(1L)).thenReturn(sku);
            mockOrderInsert();

            OrderDetailResponse result = orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts());
            assertThat(result).isNotNull();
            // 取价校验 + 库存匹配各查一次（同一键族，两次都读 processingInfo）
            verify(productSkuMapper, atLeastOnce()).selectList(any(LambdaQueryWrapper.class));
        }

        @Test
        @DisplayName("取价校验：SKU 可解析但单价不一致 → 拒绝并附权威价（M3）")
        void priceMismatchRejected() {
            AgentOrderCreateRequest req = buildPriceReq("SKU-001", null, new BigDecimal("160"), null);
            when(productSkuMapper.selectList(any(LambdaQueryWrapper.class)))
                    .thenReturn(List.of(ProductSku.builder().id(1L).price(new BigDecimal("150")).build()));

            assertThatThrownBy(() -> orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("单价与系统价格不一致")
                    .hasMessageContaining("系统价 150.00");
        }

        @Test
        @DisplayName("取价校验：SKU 无法解析 → 取价仍不拦截（fail-open 不变），但库存路径必须显式拒绝（#4090）")
        void priceUnresolvableSkipsThenStockPathRejects() {
            AgentOrderCreateRequest req = buildPriceReq("SKU-NOPE", null, new BigDecimal("999"), null);
            when(productSkuMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());

            // 行为变更（issue #4090，**不是放宽而是收紧**）：明细声明了 SKU 身份（skuCode=SKU-NOPE）
            // 却在库中定位不到 ⇒ 库存路径 **fail-closed 显式拒绝**（修前是静默跳过：订单成交但
            // 库存不动、销量不涨、台账无行）。取价校验的 fail-open（防误伤）语义保持不变 ——
            // 拒绝话术来自库存判据，不是「单价与系统价格不一致」。
            assertThatThrownBy(() -> orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("无法定位到 SKU")
                    .hasMessageContaining("skuCode=SKU-NOPE")
                    .hasMessageNotContaining("单价与系统价格不一致");
            verify(orderMapper, never()).insert(any(Order.class));
        }

        @Test
        @DisplayName("取价校验：SKU 歧义（命中多条）→ 取价仍不拦截，但库存无法唯一定位必须显式拒绝（#4090）")
        void priceAmbiguousSkipsThenStockPathRejects() {
            AgentOrderCreateRequest req = buildPriceReq(null, "白色", new BigDecimal("150"), null);
            when(productSkuMapper.selectList(any(LambdaQueryWrapper.class)))
                    .thenReturn(List.of(
                            ProductSku.builder().id(1L).price(new BigDecimal("150")).build(),
                            ProductSku.builder().id(2L).price(new BigDecimal("180")).build()));

            // 行为变更（issue #4090）：命中多行 ⇒ 无法唯一确定该扣哪个 SKU ⇒ 显式拒绝，
            // 而不是「取第一条」或「静默跳过」（任取一条会扣错 SKU 的库存，比拒绝更糟）。
            assertThatThrownBy(() -> orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("无法定位到 SKU")
                    .hasMessageContaining("colorName=白色");
            verify(orderMapper, never()).insert(any(Order.class));
        }

        // ============ 参数范围闸门（issue #3622：负数量/负单价不得落库） ============
        //
        // issue #4089 收敛后：agent 路径入参就是 OrderCreateRequest 的子类型（同一组注解），
        // Bean Validation 在控制器层执行；本组锁的是 createOrder() 共享入口的显式判定 ——
        // 它兜的是**绕过 HTTP 的程序化调用方**（不是"手工 new 让注解失效"导致的第二套口径）。

        private AgentOrderCreateRequest buildQtyReq(BigDecimal quantity, BigDecimal unitPrice) {
            AgentOrderCreateRequest req = new AgentOrderCreateRequest();
            req.setCustomerName("张三");
            req.setCustomerPhone("13800001111");
            OrderCreateRequest.OrderItemRequest item = new OrderCreateRequest.OrderItemRequest();
            item.setProductId("p-qty-3622");
            item.setProductName("遮光窗帘");
            item.setQuantity(quantity);
            item.setUnitPrice(unitPrice);
            item.setSubtotal(unitPrice == null ? null
                    : unitPrice.multiply(quantity == null ? BigDecimal.ZERO : quantity));
            req.setItems(List.of(item));
            return req;
        }

        @Test
        @DisplayName("负数量 → 拒绝（不 insert 订单：负金额会污染总额，负需求还绕过库存校验）")
        void negativeQuantityRejected() {
            AgentOrderCreateRequest req = buildQtyReq(BigDecimal.valueOf(-3), new BigDecimal("168"));
            stubProductAuthority(new BigDecimal("168"));

            assertThatThrownBy(() -> orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("数量");

            verify(orderMapper, never()).insert(any(Order.class));
        }

        @Test
        @DisplayName("0 数量 → 拒绝（0 元明细）")
        void zeroQuantityRejected() {
            AgentOrderCreateRequest req = buildQtyReq(BigDecimal.valueOf(0), new BigDecimal("168"));
            stubProductAuthority(new BigDecimal("168"));

            assertThatThrownBy(() -> orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("数量");

            verify(orderMapper, never()).insert(any(Order.class));
        }

        @Test
        @DisplayName("负单价 → 拒绝（负单价 × 数量 = 负金额）")
        void negativeUnitPriceRejected() {
            AgentOrderCreateRequest req = buildQtyReq(BigDecimal.valueOf(3), new BigDecimal("-168"));
            stubProductAuthority(new BigDecimal("-168"));

            assertThatThrownBy(() -> orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("单价");

            verify(orderMapper, never()).insert(any(Order.class));
        }

        @Test
        @DisplayName("0 单价 → 拒绝")
        void zeroUnitPriceRejected() {
            AgentOrderCreateRequest req = buildQtyReq(BigDecimal.valueOf(3), BigDecimal.ZERO);
            stubProductAuthority(BigDecimal.ZERO);

            assertThatThrownBy(() -> orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("单价");

            verify(orderMapper, never()).insert(any(Order.class));
        }

        @Test
        @DisplayName("合法数量/单价 → 仍可下单（防过严：闸门不是「永远下不了单」）")
        void legalQuantityAndPriceStillPass() {
            AgentOrderCreateRequest req = buildQtyReq(BigDecimal.valueOf(3), new BigDecimal("168"));
            stubProductAuthority(new BigDecimal("168"));
            mockOrderInsert();

            OrderDetailResponse result = orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts());

            assertThat(result).isNotNull();
            verify(orderMapper).insert(any(Order.class));
        }
    }

    @Nested
    @DisplayName("createOrder 共享入口的参数闸门（#3622：程序化调用同样拦住）")
    class CreateOrderSharedGuard {

        private OrderCreateRequest buildReq(BigDecimal quantity, BigDecimal unitPrice) {
            OrderCreateRequest req = new OrderCreateRequest();
            req.setCustomerName("张三");
            req.setCustomerPhone("13800001111");
            OrderCreateRequest.OrderItemRequest item = new OrderCreateRequest.OrderItemRequest();
            item.setProductName("遮光窗帘");
            item.setQuantity(quantity);
            item.setUnitPrice(unitPrice);
            item.setSubtotal(unitPrice == null ? null
                    : unitPrice.multiply(quantity == null ? BigDecimal.ZERO : quantity));
            req.setItems(List.of(item));
            return req;
        }

        @Test
        @DisplayName("createOrder（绕过 @Valid 的程序化调用）负数量 → 拒绝且不落库")
        void negativeQuantityRejectedInSharedEntry() {
            OrderCreateRequest req = buildReq(BigDecimal.valueOf(-2), new BigDecimal("100"));

            assertThatThrownBy(() -> orderCreationService.createOrder(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("数量");

            verify(orderMapper, never()).insert(any(Order.class));
        }

        @Test
        @DisplayName("createOrder 负单价 → 拒绝且不落库")
        void negativeUnitPriceRejectedInSharedEntry() {
            OrderCreateRequest req = buildReq(BigDecimal.valueOf(2), new BigDecimal("-100"));

            assertThatThrownBy(() -> orderCreationService.createOrder(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("单价");

            verify(orderMapper, never()).insert(any(Order.class));
        }

        @Test
        @DisplayName("createOrder 合法值 → 照旧成功（防过严）")
        void legalValuesStillPassInSharedEntry() {
            OrderCreateRequest req = buildReq(BigDecimal.valueOf(2), new BigDecimal("100"));
            mockOrderInsert2();

            OrderDetailResponse result = orderCreationService.createOrder(req, 1L, orderService.sharedParts());

            assertThat(result).isNotNull();
            verify(orderMapper).insert(any(Order.class));
        }

        // ── 数量下限 1（issue #3682）：<1 会被库存/销量按 0 件计 → 静默漏扣 ──
        //
        // 为什么 Service 层必须有：本类是「程序化调用」的唯一防线 ——
        // `createOrderForAgent` 手工 new `OrderCreateRequest` 转交 `createOrder()`，
        // 不过 Bean Validation（@DecimalMin 对它无效），故实体判据在 Service 里。

        @Test
        @DisplayName("createOrder 数量 0.5 → 拒绝且不落库（#3682：intValue()->0 → 不扣库存、销量 +0）")
        void subOneQuantityRejectedInSharedEntry() {
            OrderCreateRequest req = buildReq(new BigDecimal("0.5"), new BigDecimal("100"));

            assertThatThrownBy(() -> orderCreationService.createOrder(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("数量")
                    .hasMessageContaining("1");

            verify(orderMapper, never()).insert(any(Order.class));
        }

        @Test
        @DisplayName("createOrder Agent 路径数量 0.5 → 拒绝（createOrderForAgent 同样受影响）")
        void subOneQuantityRejectedOnAgentPath() {
            AgentOrderCreateRequest req = new AgentOrderCreateRequest();
            req.setCustomerName("张三");
            req.setCustomerPhone("13800001111");
            OrderCreateRequest.OrderItemRequest item = new OrderCreateRequest.OrderItemRequest();
            item.setProductId("p-qty-3622");
            item.setProductName("遮光窗帘");
            item.setQuantity(new BigDecimal("0.5"));
            item.setUnitPrice(new BigDecimal("168"));
            item.setSubtotal(new BigDecimal("84.00"));
            req.setItems(List.of(item));
            stubProductAuthority(new BigDecimal("168"));

            assertThatThrownBy(() -> orderCreationService.createOrderForAgent(req, 1L, orderService.sharedParts()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("数量");

            verify(orderMapper, never()).insert(any(Order.class));
        }

        @Test
        @DisplayName("createOrder 数量 1 与 8.4 → 照旧成功（下限不误伤整数与小数，OR-028 口径）")
        void minimumAndDecimalQuantityStillPassInSharedEntry() {
            OrderCreateRequest req = buildReq(new BigDecimal("1"), new BigDecimal("100"));
            mockOrderInsert2();
            assertThat(orderCreationService.createOrder(req, 1L, orderService.sharedParts())).as("数量 1 = 下限值，必须放行").isNotNull();
            verify(orderMapper).insert(any(Order.class));

            OrderCreateRequest decimalReq = buildReq(new BigDecimal("8.4"), new BigDecimal("100"));
            mockOrderInsert2();
            assertThat(orderCreationService.createOrder(decimalReq, 1L, orderService.sharedParts()))
                    .as("数量 8.4（per_area 面积）≥1，必须放行").isNotNull();
            verify(orderMapper, times(2)).insert(any(Order.class));
        }

        private void mockOrderInsert2() {
            when(orderMapper.insert(any(Order.class))).thenAnswer(inv -> {
                Order o = inv.getArgument(0);
                o.setId("order-new");
                return 1;
            });
            when(orderMapper.selectById("order-new")).thenReturn(
                    Order.builder().id("order-new").orderNo("ORD-new")
                            .customerName("张三").status("pending")
                            .totalAmount(new BigDecimal("200.00")).build());
            when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        }
    }

    @Nested
    @DisplayName("订单 ID 解析")
    class ResolveOrderId {

        /**
         * 门面转发已删除（issue #8681，P2-1e）⇒ 判据改为**直测实现点**：真实
         * {@code OrderQueryService}，协作者就是本类已 mock 的那几个 Mapper（不换一套假实现）。
         */
        @Test
        @DisplayName("未找到 → 抛 BusinessException")
        void notFound() {
            when(orderMapper.selectById("notexist")).thenReturn(null);
            when(orderMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());

            com.migao.admin.service.OrderQueryService queryService =
                    new com.migao.admin.service.OrderQueryService(orderMapper, orderItemMapper,
                            orderLogisticsMapper, productMapper, productSkuMapper, objectMapper, null,
                            new com.migao.admin.time.BusinessClock());

            assertThatThrownBy(() -> queryService.resolveOrderId("notexist", 1L))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("未找到匹配的订单：notexist");
        }
    }

    @Nested
    @DisplayName("Agent 统一更新 - update_logistics（发货）")
    class UpdateLogistics {

        private AgentOrderUpdateRequest buildRequest(String company, String trackingNumber) {
            AgentOrderUpdateRequest req = new AgentOrderUpdateRequest();
            req.setAction("update_logistics");
            req.setLogisticsCompany(company);
            req.setTrackingNumber(trackingNumber);
            return req;
        }

        /**
         * 物流类型透传（issue #8080）—— 病：agent 代客发货把这一栏写死 {@code null}
         * ⇒ 用户说「发物流 / 走专线」也只会落列默认 {@code express}，全链路的「区分」在智能体这里断掉。
         *
         * <p>判据钉的是**写面入参**（{@code updateShippingDetails} 第 6 参）：那条 SQL 是
         * {@code logistics_type = COALESCE(NULLIF(#{logisticsType}, ''), logistics_type)}
         * ⇒ 传值 = 覆盖、传 {@code null} = 保留。所以「有没有透传」在这一层就能判死。</p>
         */
        @Test
        @DisplayName("物流类型透传：说了「走物流专线」⇒ 条件更新收到 logisticsType=logistics")
        void forwardsLogisticsType() {
            AgentOrderUpdateRequest req = buildRequest("四季安", "SJA001");
            req.setLogisticsType("logistics");

            OrderLogistics existing = OrderLogistics.builder()
                    .id("log-003").orderId("order-uuid-001").tenantId(1L)
                    .logisticsCompany("顺丰").trackingNo("SFOLD").status("in_transit").build();

            when(orderMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testOrder);
            when(orderLogisticsMapper.selectByOrderId(eq("order-uuid-001"), any())).thenReturn(List.of(existing));
            when(orderLogisticsMapper.updateShippingDetails(any(), any(), any(), any(), any(), any(), any()))
                    .thenReturn(1);
            when(orderMapper.selectById("order-uuid-001")).thenReturn(testOrder);
            when(orderMapper.update(any(), any())).thenReturn(1);
            when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
            when(orderItemMapper.selectByOrderId(any(), any())).thenReturn(List.of());

            orderAgentFacade.updateOrderForAgent("order-uuid-001", req, 1L);

            verify(orderLogisticsMapper).updateShippingDetails(any(),
                    eq("order-uuid-001"), eq("四季安"), eq("SJA001"),
                    org.mockito.ArgumentMatchers.<String>isNull(),
                    eq("logistics"),
                    org.mockito.ArgumentMatchers.<String>isNull());
        }

        /**
         * **不覆盖**负控（issue #8080）：订单已经记着「物流专线」，本次只说改运单号
         * ⇒ 类型那一栏必须传 {@code null}（= 本次没说这件事），由 SQL 的 COALESCE 保留原值。
         * 缺陷形态（猜一个 {@code "express"} 兜底 / 更新时整实体回写）⇒ 本用例红。
         */
        @Test
        @DisplayName("物流类型缺省：既有记录的类型不被覆盖（负控：兜底 express ⇒ 红）")
        void doesNotOverwriteTypeWhenOmitted() {
            AgentOrderUpdateRequest req = buildRequest("中通", "ZT123456");

            OrderLogistics existing = OrderLogistics.builder()
                    .id("log-004").orderId("order-uuid-001").tenantId(1L)
                    .logisticsCompany("四季安").trackingNo("SJA001")
                    .logisticsType("logistics").status("in_transit").build();

            when(orderMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testOrder);
            when(orderLogisticsMapper.selectByOrderId(eq("order-uuid-001"), any())).thenReturn(List.of(existing));
            when(orderLogisticsMapper.updateShippingDetails(any(), any(), any(), any(), any(), any(), any()))
                    .thenReturn(1);
            when(orderMapper.selectById("order-uuid-001")).thenReturn(testOrder);
            when(orderMapper.update(any(), any())).thenReturn(1);
            when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
            when(orderItemMapper.selectByOrderId(any(), any())).thenReturn(List.of());

            orderAgentFacade.updateOrderForAgent("order-uuid-001", req, 1L);

            verify(orderLogisticsMapper).updateShippingDetails(any(),
                    eq("order-uuid-001"), eq("中通"), eq("ZT123456"),
                    org.mockito.ArgumentMatchers.<String>isNull(),
                    org.mockito.ArgumentMatchers.<String>isNull(),
                    org.mockito.ArgumentMatchers.<String>isNull());
            // 整实体回写会让实体里读到的旧值盖掉别处刚写的值 ⇒ 这条路必须一直关着
            verify(orderLogisticsMapper, never()).updateById(any(OrderLogistics.class));
        }

        @Test
        @DisplayName("新建物流行：物流类型落库（此前恒为 null ⇒ 只能吃列默认 express）")
        void insertsRowWithLogisticsType() {
            AgentOrderUpdateRequest req = buildRequest("四季安", "SJA002");
            req.setLogisticsType("logistics");

            when(orderMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testOrder);
            when(orderLogisticsMapper.selectByOrderId(eq("order-uuid-001"), any())).thenReturn(List.of());
            when(orderLogisticsMapper.insert(any(OrderLogistics.class))).thenReturn(1);
            when(orderMapper.selectById("order-uuid-001")).thenReturn(testOrder);
            when(orderMapper.update(any(), any())).thenReturn(1);
            when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
            when(orderItemMapper.selectByOrderId(any(), any())).thenReturn(List.of());

            orderAgentFacade.updateOrderForAgent("order-uuid-001", req, 1L);

            verify(orderLogisticsMapper).insert(org.mockito.ArgumentMatchers.<OrderLogistics>argThat(l ->
                    "logistics".equals(l.getLogisticsType())));
        }

        @Test
        @DisplayName("无物流记录时新建物流并将 confirmed 订单流转为 shipped")
        void createsLogisticsAndShips() {
            AgentOrderUpdateRequest req = buildRequest("顺丰", "SF1234567890");
            // 发货人兜底：agent 透传的 X-User-Id → users.nickname
            when(userService.resolveCurrentUserDisplayName()).thenReturn("李四");

            when(orderMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testOrder); // resolve UUID
            when(orderLogisticsMapper.selectByOrderId(eq("order-uuid-001"), any())).thenReturn(List.of()); // 无物流 → 新建
            when(orderLogisticsMapper.insert(any(OrderLogistics.class))).thenReturn(1);
            when(orderMapper.selectById("order-uuid-001")).thenReturn(testOrder); // 发货联动 + 详情
            when(orderMapper.update(any(), any())).thenReturn(1); // confirmed → shipped 原子流转
            when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
            when(orderItemMapper.selectByOrderId(any(), any())).thenReturn(List.of()); // 加工单守卫：无加工项

            // when
            OrderDetailResponse result = (OrderDetailResponse)
                    orderAgentFacade.updateOrderForAgent("order-uuid-001", req, 1L);

            // then: 创建物流记录（含发货人兜底）+ 状态流转 shipped
            verify(orderLogisticsMapper).insert(org.mockito.ArgumentMatchers.<OrderLogistics>argThat(l ->
                    "顺丰".equals(l.getLogisticsCompany()) && "SF1234567890".equals(l.getTrackingNo())
                            && "李四".equals(l.getShipperName())));
            // issue #10463：发货还会按标记补记库存占用/销量时点，状态流转仍是其中一次
            verify(orderMapper, org.mockito.Mockito.atLeastOnce()).update(any(), any());
            assertThat(result).isNotNull();
        }

        @Test
        @DisplayName("已有物流记录时更新物流信息")
        void updatesExistingLogistics() {
            AgentOrderUpdateRequest req = buildRequest("中通", "ZT123456");
            // 关键判别力：当前操作人**有名字**。若实现用「兜底值」去覆盖已记录的发货人，
            // 这里就会把「李四」改成「王五」→ 断言红。（不 stub 的话兜底恒为 null，
            // 缺陷实现也能"看起来对"——那是无判别力的假绿）
            when(userService.resolveCurrentUserDisplayName()).thenReturn("王五");

            OrderLogistics existing = OrderLogistics.builder()
                    .id("log-001").orderId("order-uuid-001").tenantId(1L)
                    .logisticsCompany("顺丰").trackingNo("SFOLD").shipperName("李四").status("in_transit").build();

            when(orderMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testOrder);
            when(orderLogisticsMapper.selectByOrderId(eq("order-uuid-001"), any())).thenReturn(List.of(existing));
            // issue #7174：写面改为「条件更新优先」（不再整实体 updateById）⇒ 命中 1 行 = 既有记录被更新
            when(orderLogisticsMapper.updateShippingDetails(any(), any(), any(), any(), any(), any(), any()))
                    .thenReturn(1);
            when(orderMapper.selectById("order-uuid-001")).thenReturn(testOrder);
            when(orderMapper.update(any(), any())).thenReturn(1);
            when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
            when(orderItemMapper.selectByOrderId(any(), any())).thenReturn(List.of()); // 加工单守卫：无加工项

            // when
            orderAgentFacade.updateOrderForAgent("order-uuid-001", req, 1L);

            // then: 更新最新物流记录，且**不覆盖**已记录的发货人
            // （改运单号/纠错 ≠ 换发货人；agent 本次操作人不该顶替首发的经手人）
            // 显式给了承运商与运单号 ⇒ 这两个值原样传给条件更新；
            // 发货人**不传**（null）=「本次没说这件事」⇒ SQL 侧 COALESCE 保留「李四」，不被本次操作人顶替
            // tenantId = 本用例调用时显式传的 1L（`updateOrderForAgent(orderId, req, 1L)`），
            // 由 `OrderLogisticsWriter.upsert` 原样透传给条件更新的 WHERE 面 ⇒ 这里是**租户隔离的可判读数**，
            // 不是 null。⚠️ 2026-11-21 更正（issue #8976 的链上顺带修复，main 上已红）：
            // 该期望停留在「tenantId 由 TenantContext 隐式提供 ⇒ 入参 null」的旧实现，自 #8461 起不成立。
            verify(orderLogisticsMapper).updateShippingDetails(org.mockito.ArgumentMatchers.eq(1L),
                    org.mockito.ArgumentMatchers.eq("order-uuid-001"),
                    org.mockito.ArgumentMatchers.eq("中通"),
                    org.mockito.ArgumentMatchers.eq("ZT123456"),
                    org.mockito.ArgumentMatchers.<String>isNull(),
                    org.mockito.ArgumentMatchers.<String>isNull(),
                    org.mockito.ArgumentMatchers.<String>isNull());
            verify(orderLogisticsMapper, never()).updateById(any(OrderLogistics.class));
        }

        @Test
        @DisplayName("存量订单（发货人为空）改运单号：不为历史数据猜经手人")
        void doesNotGuessShipperForLegacyRecord() {
            AgentOrderUpdateRequest req = buildRequest("中通", "ZT123456");
            // 关键判别力：当前操作人**有名字** —— 缺陷实现会把「王五」写进历史订单，
            // 于是纸面上出现一个从未发过这批货的经手人
            when(userService.resolveCurrentUserDisplayName()).thenReturn("王五");

            OrderLogistics legacy = OrderLogistics.builder()
                    .id("log-002").orderId("order-uuid-001").tenantId(1L)
                    .logisticsCompany("顺丰").trackingNo("SFOLD").status("in_transit").build(); // shipperName = null

            when(orderMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testOrder);
            when(orderLogisticsMapper.selectByOrderId(eq("order-uuid-001"), any())).thenReturn(List.of(legacy));
            when(orderLogisticsMapper.updateShippingDetails(any(), any(), any(), any(), any(), any(), any()))
                    .thenReturn(1);
            when(orderMapper.selectById("order-uuid-001")).thenReturn(testOrder);
            when(orderMapper.update(any(), any())).thenReturn(1);
            when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
            when(orderItemMapper.selectByOrderId(any(), any())).thenReturn(List.of());

            // when
            orderAgentFacade.updateOrderForAgent("order-uuid-001", req, 1L);

            // then: 发货人保持 null（宁可空白显示「-」，也不把当次操作人写成历史经手人）
            // 发货人传 null = 本次没说 ⇒ SQL 侧保留原值（历史行本来就是 null ⇒ 仍是 null，不猜一个经手人）
            // tenantId = 当前 TenantContext 的 1L（`setUp()` 显式钉住，`@AfterEach` 清掉）——
            // 物流写面走 `OrderLifecycleService` 的 `TenantContext.getTenantId()` ⇒ 这是**租户隔离**的可判读数
            verify(orderLogisticsMapper).updateShippingDetails(org.mockito.ArgumentMatchers.eq(1L),
                    org.mockito.ArgumentMatchers.eq("order-uuid-001"),
                    org.mockito.ArgumentMatchers.eq("中通"),
                    org.mockito.ArgumentMatchers.eq("ZT123456"),
                    org.mockito.ArgumentMatchers.<String>isNull(),
                    org.mockito.ArgumentMatchers.<String>isNull(),
                    org.mockito.ArgumentMatchers.<String>isNull());
            verify(orderLogisticsMapper, never()).updateById(any(OrderLogistics.class));
        }

        @Test
        @DisplayName("producing 订单记录物流后流转为 shipped")
        void shipsProducingOrder() {
            AgentOrderUpdateRequest req = buildRequest("顺丰", "SF999");

            testOrder.setStatus("producing");
            when(orderMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testOrder);
            when(orderLogisticsMapper.selectByOrderId(eq("order-uuid-001"), any())).thenReturn(List.of());
            when(orderLogisticsMapper.insert(any(OrderLogistics.class))).thenReturn(1);
            when(orderMapper.selectById("order-uuid-001")).thenReturn(testOrder);
            when(orderMapper.update(any(), any())).thenReturn(1);
            when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
            when(orderItemMapper.selectByOrderId(any(), any())).thenReturn(List.of()); // 加工单守卫：无加工项

            // when
            orderAgentFacade.updateOrderForAgent("order-uuid-001", req, 1L);

            // then: 发生状态流转（producing → shipped）；issue #10463 另含时点标记写面
            verify(orderMapper, org.mockito.Mockito.atLeastOnce()).update(any(), any());
        }

        @Test
        @DisplayName("P1 复核修复（PG-009）：含加工项订单经 agent 发货路径无 completed 加工单 → 拒绝")
        void shipsRejectedViaAgentPathWithoutCompletedProcessingOrder() {
            AgentOrderUpdateRequest req = buildRequest("顺丰", "SF001");
            testOrder.setStatus("producing");
            when(orderMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testOrder);
            when(orderMapper.selectById("order-uuid-001")).thenReturn(testOrder);
            when(orderLogisticsMapper.selectByOrderId(eq("order-uuid-001"), any())).thenReturn(List.of());
            when(orderLogisticsMapper.insert(any(OrderLogistics.class))).thenReturn(1);
            // 含加工项 + 无 completed 加工单
            com.migao.admin.entity.OrderItem item = com.migao.admin.entity.OrderItem.builder()
                    .id("item-1").orderId("order-uuid-001").productName("布艺遮光帘A")
                    .processingInfo(Map.of("processingItems", List.of(Map.of("id", "p1", "name", "打孔"))))
                    .build();
            when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(item));
            when(processingOrderMapper.countCompletedByOrderId("order-uuid-001", 1L)).thenReturn(0L);

            // when
            assertThatThrownBy(() -> orderAgentFacade.updateOrderForAgent("order-uuid-001", req, 1L))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("须先完成加工单");

            // then: 未发生 shipped 流转
            verify(orderMapper, never()).update(any(), any());
        }

        @Test
        @DisplayName("缺少快递公司/运单号被拒绝")
        void rejectsMissingFields() {
            when(orderMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testOrder);

            AgentOrderUpdateRequest noCompany = buildRequest(null, "SF123");
            assertThatThrownBy(() -> orderAgentFacade.updateOrderForAgent("order-uuid-001", noCompany, 1L))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("logisticsCompany");

            AgentOrderUpdateRequest noTracking = buildRequest("顺丰", null);
            assertThatThrownBy(() -> orderAgentFacade.updateOrderForAgent("order-uuid-001", noTracking, 1L))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("trackingNumber");
        }

        @Test
        @DisplayName("Agent refund - 传递退款金额到 refundOrder")
        void refundPassesRefundAmount() {
            AgentOrderUpdateRequest req = new AgentOrderUpdateRequest();
            req.setAction("refund");
            req.setRefundAmount(new BigDecimal("100.00"));
            req.setRefundReason("部分退款");

            when(orderMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testOrder);
            when(orderMapper.selectById("order-uuid-001")).thenReturn(testOrder);
            when(orderMapper.update(any(), any(com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper.class))).thenReturn(1);
            when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());

            // when
            orderAgentFacade.updateOrderForAgent("order-uuid-001", req, 1L);

            // then: refundOrder 以 3 参调用，原子累加退款金额（审计 07 P1-10）
            assertThat(testOrder.getRefundAmount()).isEqualByComparingTo("100.00");
            verify(orderMapper).update(isNull(), any(com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper.class));
        }
    }
}
