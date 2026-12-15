// case_ids: OR-077
package com.migao.admin.shipment;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.aliyun.dysmsapi20170525.Client;
import com.aliyun.dysmsapi20170525.models.SendSmsRequest;
import com.aliyun.dysmsapi20170525.models.SendSmsResponse;
import com.aliyun.dysmsapi20170525.models.SendSmsResponseBody;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.config.ShipmentNoticeSmsProperties;
import com.migao.admin.config.SmsConfig;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.OrderShipment;
import com.migao.admin.event.ShipmentShippedEvent;
import com.migao.admin.listener.ShipmentNoticeSmsListener;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderLogisticsMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.OrderShipmentItemMapper;
import com.migao.admin.mapper.OrderShipmentMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.service.ClientRequestIdService;
import com.migao.admin.service.FinishedGoodsService;
import com.migao.admin.service.ImageRecognitionClient;
import com.migao.admin.service.OrderShipmentService;
import com.migao.admin.service.ShipmentNoticeNotifier;
import com.migao.admin.service.SmsService;
import com.migao.admin.worker.WorkerIdentity;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.scheduling.annotation.Async;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.transaction.event.TransactionalEventListenerFactory;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionSynchronizationUtils;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 发货单生成后给订单客户发告知短信（issue #9889，用户 2026-12-15 需求）。
 *
 * <p>用户追加口径逐字：「因为测试环境没有接入短信服务，只有生产环境接入了，这个功能只能在生产环境开启」
 * ⇒ 本类的第一条判据就是 <b>缺省关闭 = 与改前逐字相同</b>。</p>
 *
 * <p>载体：本类是**整条发货通知链**的判据（通知点 {@link ShipmentNoticeNotifier}、AFTER_COMMIT 监听器、
 * 两条发货路的触发点）—— 一类行为一处判据，按 Growth Gate 的「服务类须有同名测试」落在
 * 主要被测类 {@code ShipmentNoticeNotifier} 名下。</p>
 *
 * <p>本类钉住的六件事：</p>
 * <ol>
 *   <li>{@link #disabledByDefaultMeansZeroExternalCalls()}：开关缺省关闭 ⇒ 短信客户端零调用（测试/本地零外部依赖）；</li>
 *   <li>{@link #sendsOneSmsWithTrackingNoAndOrderSummary()}：开启后**恰好一条**，变量含物流单号 + 订单摘要，
 *       值与订单事实逐项一致；</li>
 *   <li>{@link #smsFailureNeverBreaksShipping()}：短信失败**绝不**冒泡（fail-soft）+ incident 留痕；</li>
 *   <li>{@link #invalidOrMissingPhoneIsSkipped()}：客户手机号非法 / 缺失 ⇒ 跳过并留痕（不猜号码、不编「已发送」）；</li>
 *   <li>{@link #summaryIsCappedAtThirtyFiveChars()}：摘要按阿里云模板变量上限截断；</li>
 *   <li>{@link #noticeIsDeliveredAfterCommit()} / {@link #workerShipPathFiresNotice()} /
 *       {@link #merchantShipPathFiresNotice()}：两条发货单生成路径都会触发，且
 *       **事务提交后**才投递（回滚 ⇒ 零短信 —— 商家路在落发货单之后还有取号绑定等步骤）。</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("发货单生成后的客户告知短信链：通知点 / 监听器 / 两条触发点（仅生产开启）")
class ShipmentNoticeNotifierTest {

    private static final Long TENANT = 1L;
    private static final String ORDER_ID = "order-1";
    private static final String ORDER_NO = "ORD-20261215-0001";
    private static final String ITEM_ID = "item-1";
    private static final String WORKER_ID = "worker-zhang";
    private static final String WORKER_NAME = "张三";
    private static final String PHONE = "13800138000";
    private static final String TRACKING_NO = "SF1234567890";
    private static final String COMPANY = "顺丰";
    private static final String TEMPLATE = "SMS_300000000";

    @Mock private StringRedisTemplate redisTemplate;
    @Mock private SmsConfig smsConfig;
    @Mock private Client smsClient;
    @Mock private ApplicationEventPublisher events;

    // 发货链路（只用于「触发点」两条判据）
    @Mock private OrderMapper orderMapper;
    @Mock private OrderItemMapper orderItemMapper;
    @Mock private OrderLogisticsMapper orderLogisticsMapper;
    @Mock private OrderShipmentMapper orderShipmentMapper;
    @Mock private OrderShipmentItemMapper orderShipmentItemMapper;
    @Mock private ProcessingOrderMapper processingOrderMapper;
    @Mock private ClientRequestIdService clientRequestIdService;
    @Mock private ImageRecognitionClient imageRecognitionClient;
    @Mock private ObjectMapper jsonMapper;
    @Mock private FinishedGoodsService finishedGoodsService;
    @Mock private ShipmentNoticeNotifier notifier;

    private SmsService smsService;
    private ShipmentNoticeSmsProperties properties;
    private ShipmentNoticeSmsListener listener;
    private ShipmentShippedEvent event;
    private ListAppender<ILoggingEvent> logs;
    private OrderShipmentService service;

    @BeforeAll
    static void initLambdaCache() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Order.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""),
                OrderShipment.class);
    }

    @BeforeEach
    void setUp() throws Exception {
        when(smsConfig.getSignName()).thenReturn("米高");
        when(smsConfig.getAccessKeyId()).thenReturn("ak");
        when(smsConfig.getAccessKeySecret()).thenReturn("sk");
        when(smsClient.sendSms(any())).thenReturn(new SendSmsResponse()
                .setBody(new SendSmsResponseBody().setCode("OK")));

        smsService = new SmsService(redisTemplate, smsConfig, smsClient);
        properties = new ShipmentNoticeSmsProperties();
        properties.setEnabled(true);
        properties.setTemplateCode(TEMPLATE);
        listener = new ShipmentNoticeSmsListener(properties, smsService);
        event = new ShipmentShippedEvent(TENANT, ORDER_ID, ORDER_NO, "SH20261215120001",
                PHONE, COMPANY, TRACKING_NO, "遮光窗帘 等2项，¥1200.00");

        logs = new ListAppender<>();
        logs.start();
        ((Logger) LoggerFactory.getLogger(ShipmentNoticeSmsListener.class)).addAppender(logs);

        service = buildService();
    }

    @AfterEach
    void tearDown() {
        ((Logger) LoggerFactory.getLogger(ShipmentNoticeSmsListener.class)).detachAppender(logs);
        logs.stop();
    }

    // ── 夹具 ────────────────────────────────────────────────────────────────

    private OrderShipmentService buildService() {
        OrderShipmentService s = new OrderShipmentService(orderMapper, orderItemMapper, orderLogisticsMapper,
                orderShipmentMapper, orderShipmentItemMapper, processingOrderMapper,
                clientRequestIdService, imageRecognitionClient, jsonMapper,
                null, finishedGoodsService);
        org.springframework.test.util.ReflectionTestUtils.setField(s, "shipmentNoticeNotifier", notifier);
        return s;
    }

    private Order order(String status) {
        return Order.builder().id(ORDER_ID).tenantId(TENANT).orderNo(ORDER_NO).status(status)
                .customerName("王女士").customerPhone(PHONE).totalAmount(new BigDecimal("1200.00")).build();
    }

    private OrderItem plainItem() {
        return OrderItem.builder().id(ITEM_ID).orderId(ORDER_ID).tenantId(TENANT)
                .productName("遮光窗帘").quantity(new BigDecimal("12.00")).deleted(0).build();
    }

    private Map<String, Object> shipBody() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("trackingNo", TRACKING_NO);
        body.put("logisticsCompany", COMPANY);
        body.put("items", List.of(new LinkedHashMap<>(Map.of(
                "order_item_id", ITEM_ID,
                "product_name", "遮光窗帘",
                "shipped_quantity", new BigDecimal("10.00"),
                "unit", "米"))));
        return body;
    }

    private void givenWorkerShipPreconditions() {
        when(clientRequestIdService.claim(any(), any(), any())).thenReturn(true);
        when(orderMapper.update(isNull(), any())).thenReturn(1);
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        when(orderItemMapper.selectList(any())).thenReturn(new ArrayList<>(List.of(plainItem())));
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        when(orderShipmentItemMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        when(orderShipmentMapper.insert(any(OrderShipment.class))).thenAnswer(inv -> {
            OrderShipment s = inv.getArgument(0);
            if (s.getId() == null) {
                s.setId("ship-1");
            }
            return 1;
        });
    }

    // ══════════════════════════════════════════════════════════════════════
    // ① 缺省关闭：测试 / 本地环境零外部调用
    // ══════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 开关缺省关闭 ⇒ 一条短信都不发（测试环境没接短信服务，用户 2026-12-15 口径）")
    void disabledByDefaultMeansZeroExternalCalls() {
        assertThat(new ShipmentNoticeSmsProperties().isEnabled())
                .as("缺省必须是关闭：否则合并当天测试/本地就对外发真实短信")
                .isFalse();

        ShipmentNoticeSmsListener offListener =
                new ShipmentNoticeSmsListener(new ShipmentNoticeSmsProperties(), smsService);
        offListener.onShipped(event);

        verifyNoInteractions(smsClient);
    }

    // ══════════════════════════════════════════════════════════════════════
    // ② 开启后：恰好一条，物流单号 + 订单摘要
    // ══════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("开启后恰好发一条：手机号 = 订单客户、模板变量含物流单号与订单摘要")
    void sendsOneSmsWithTrackingNoAndOrderSummary() throws Exception {
        listener.onShipped(event);

        ArgumentCaptor<SendSmsRequest> captor = ArgumentCaptor.forClass(SendSmsRequest.class);
        verify(smsClient).sendSms(captor.capture());
        SendSmsRequest request = captor.getValue();
        assertThat(request.getPhoneNumbers()).isEqualTo(PHONE);
        assertThat(request.getTemplateCode()).isEqualTo(TEMPLATE);
        assertThat(request.getSignName()).isEqualTo("米高");

        JsonNode params = new ObjectMapper().readTree(request.getTemplateParam());
        assertThat(params.get("orderNo").asText()).isEqualTo(ORDER_NO);
        assertThat(params.get("logisticsCompany").asText()).isEqualTo(COMPANY);
        assertThat(params.get("trackingNo").asText()).as("需求要的「物流号」").isEqualTo(TRACKING_NO);
        assertThat(params.get("summary").asText()).as("需求要的「订单摘要信息」").isEqualTo(event.summary());
    }

    @Test
    @DisplayName("手机号带空格 / +86 前缀 ⇒ 归一后发送（不因格式差异静默漏发）")
    void phoneIsNormalizedBeforeSending() throws Exception {
        listener.onShipped(new ShipmentShippedEvent(TENANT, ORDER_ID, ORDER_NO, "SH1",
                "+86 138 0013 8000", COMPANY, TRACKING_NO, "遮光窗帘"));

        ArgumentCaptor<SendSmsRequest> captor = ArgumentCaptor.forClass(SendSmsRequest.class);
        verify(smsClient).sendSms(captor.capture());
        assertThat(captor.getValue().getPhoneNumbers()).isEqualTo(PHONE);
    }

    // ══════════════════════════════════════════════════════════════════════
    // ③ fail-soft：短信失败不影响发货
    // ══════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 短信客户端抛错 ⇒ 不冒泡（发货主流程不受影响）+ incident 留痕")
    void smsFailureNeverBreaksShipping() throws Exception {
        doThrow(new IllegalStateException("短信发送异常：网络超时")).when(smsClient).sendSms(any());

        assertThatCode(() -> listener.onShipped(event)).doesNotThrowAnyException();

        assertThat(logs.list).anySatisfy(e -> assertThat(e.getFormattedMessage())
                .contains(ShipmentNoticeNotifier.INCIDENT_NOTICE_FAILED));
    }

    @Test
    @DisplayName("模板码未配置 ⇒ 不发送 + 留痕（不静默声称已发）")
    void blankTemplateCodeSkipsWithTrace() {
        properties.setTemplateCode("");

        listener.onShipped(event);

        verifyNoInteractions(smsClient);
        assertThat(logs.list).anySatisfy(e -> assertThat(e.getFormattedMessage())
                .contains(ShipmentNoticeSmsListener.INCIDENT_SMS_SKIPPED));
    }

    // ══════════════════════════════════════════════════════════════════════
    // ④ 手机号缺失 / 非法：跳过，不猜、不抛
    // ══════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("客户手机号缺失 / 非法 ⇒ 跳过 + 留痕（不猜号码、不抛）")
    void invalidOrMissingPhoneIsSkipped() {
        for (String bad : new String[]{null, "", "   ", "12345", "1380013800", "23800138000", "abcdefghijk"}) {
            listener.onShipped(new ShipmentShippedEvent(TENANT, ORDER_ID, ORDER_NO, "SH1",
                    bad, COMPANY, TRACKING_NO, "遮光窗帘"));
        }

        verifyNoInteractions(smsClient);
        assertThat(logs.list).anySatisfy(e -> assertThat(e.getFormattedMessage())
                .contains(ShipmentNoticeSmsListener.INCIDENT_SMS_SKIPPED));
    }

    // ══════════════════════════════════════════════════════════════════════
    // ⑤ 摘要：商品 + 项数 + 金额，且按阿里云变量上限截断
    // ══════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("订单摘要 = 首个商品名 + 项数 + 金额；超 35 字截断（阿里云模板变量上限）")
    void summaryIsCappedAtThirtyFiveChars() {
        ShipmentNoticeNotifier realNotifier = new ShipmentNoticeNotifier(events);

        realNotifier.notifyShipped(order("packed"), OrderShipment.builder().id("ship-1")
                        .shipmentNo("SH1").trackingNo(TRACKING_NO).logisticsCompany(COMPANY).build(),
                List.of(plainItem(), OrderItem.builder().id("item-2").productName("纱帘")
                        .quantity(new BigDecimal("3.00")).deleted(0).build()));

        ArgumentCaptor<Object> captor = ArgumentCaptor.forClass(Object.class);
        verify(events).publishEvent(captor.capture());
        ShipmentShippedEvent published = (ShipmentShippedEvent) captor.getValue();
        // 🔴 精确串（issue #9895：「.contains("2")」会被金额里的 1200.00 满足 ⇒ 项数算错也可能绿）
        assertThat(published.summary()).isEqualTo("遮光窗帘等2项，¥1200.00");
        assertThat(published.customerPhone()).isEqualTo(PHONE);
        assertThat(published.trackingNo()).isEqualTo(TRACKING_NO);

        // 长商品名 ⇒ 截断到 35 个字符（阿里云模板变量上限），不是原样塞进去
        String longName = "超长商品名称".repeat(8);
        realNotifier.notifyShipped(order("packed"), OrderShipment.builder().id("ship-2")
                        .shipmentNo("SH2").trackingNo(TRACKING_NO).logisticsCompany(COMPANY).build(),
                List.of(OrderItem.builder().id("item-3").productName(longName).deleted(0).build()));
        verify(events, org.mockito.Mockito.times(2)).publishEvent(captor.capture());
        ShipmentShippedEvent longPublished = (ShipmentShippedEvent) captor.getValue();
        assertThat(longPublished.summary().codePointCount(0, longPublished.summary().length()))
                .isLessThanOrEqualTo(35);
    }

    @Test
    @DisplayName("通知点自身抛错 ⇒ 吞掉 + incident 留痕（notifySafely 是唯一 fail-soft 落点）")
    void notifySafelySwallowsFailures() {
        doThrow(new IllegalStateException("publisher down")).when(notifier)
                .notifyShipped(any(), any(), any());

        assertThatCode(() -> ShipmentNoticeNotifier.notifySafely(notifier, order("packed"),
                OrderShipment.builder().id("ship-1").trackingNo(TRACKING_NO).build(),
                List.of(plainItem()))).doesNotThrowAnyException();
        assertThatCode(() -> ShipmentNoticeNotifier.notifySafely(null, order("packed"),
                OrderShipment.builder().id("ship-1").trackingNo(TRACKING_NO).build(),
                List.of(plainItem()))).doesNotThrowAnyException();
    }

    // ══════════════════════════════════════════════════════════════════════
    // ⑥ 两条发货单生成路径都触发，且只在事务提交后投递
    // ══════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 投递相位 = AFTER_COMMIT（同事务内发短信会在回滚时留下「客户收到了不存在的发货」）")
    void noticeIsDeliveredAfterCommit() throws Exception {
        var method = ShipmentNoticeSmsListener.class
                .getMethod("onShipped", ShipmentShippedEvent.class);
        TransactionalEventListener annotation = method.getAnnotation(TransactionalEventListener.class);
        assertThat(annotation).as("必须是事务事件监听（否则在事务内直接发短信）").isNotNull();
        assertThat(annotation.phase()).isEqualTo(TransactionPhase.AFTER_COMMIT);
        assertThat(annotation.fallbackExecution())
                .as("无事务时也要执行，否则事件静默丢失")
                .isTrue();
        assertThat(method.getAnnotation(Async.class)).as("短信是外部 IO，不阻塞发货响应").isNotNull();
    }

    @Test
    @DisplayName("工人发货路 ⇒ 发货单落成后触发一次通知（物流单号 + 客户手机号取自订单事实）")
    void workerShipPathFiresNotice() {
        givenWorkerShipPreconditions();

        service.ship(ORDER_ID, shipBody(), TENANT, "key-1",
                new WorkerIdentity(WORKER_ID, WORKER_NAME, WorkerIdentity.SOURCE_SERVER_SESSION, "sess-1"));

        ArgumentCaptor<OrderShipment> shipment = ArgumentCaptor.forClass(OrderShipment.class);
        verify(notifier).notifyShipped(any(Order.class), shipment.capture(), any());
        assertThat(shipment.getValue().getTrackingNo()).isEqualTo(TRACKING_NO);
        assertThat(shipment.getValue().getShippedAt()).isNotNull();
    }

    @Test
    @DisplayName("商家发货路 ⇒ 发货单落成后触发一次通知")
    void merchantShipPathFiresNotice() {
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order("packed"));
        when(orderItemMapper.selectList(any())).thenReturn(new ArrayList<>(List.of(plainItem())));
        when(orderShipmentItemMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        when(orderShipmentMapper.selectByOrderId(ORDER_ID, TENANT)).thenReturn(new ArrayList<>());
        when(orderShipmentMapper.insert(any(OrderShipment.class))).thenAnswer(inv -> {
            OrderShipment s = inv.getArgument(0);
            s.setId("ship-1");
            return 1;
        });

        service.recordMerchantShipment(ORDER_ID, TRACKING_NO, COMPANY, TENANT, true);

        verify(notifier).notifyShipped(any(Order.class), any(OrderShipment.class), any());
    }

    @Test
    @DisplayName("通知点抛错 ⇒ 工人发货仍然成功（fail-soft 的**行为**判据，不只是 try/catch 结构）")
    void notifyFailureDoesNotBreakWorkerShip() {
        givenWorkerShipPreconditions();
        doThrow(new IllegalStateException("publisher down")).when(notifier)
                .notifyShipped(any(), any(), any());

        assertThatCode(() -> service.ship(ORDER_ID, shipBody(), TENANT, "key-1",
                new WorkerIdentity(WORKER_ID, WORKER_NAME, WorkerIdentity.SOURCE_SERVER_SESSION, "sess-1")))
                .doesNotThrowAnyException();
        verify(orderShipmentMapper, never()).deleteById(any(String.class));
    }

    // ══════════════════════════════════════════════════════════════════════
    // ⑦ 复核补强（issue #9895）—— 判据要测**行为**，不能只测注解
    // ══════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("🔴 行为：未提交 ⇒ 一条不发；commit 后 ⇒ 才发（回滚零短信的结构性保证）")
    void noticeWaitsForCommit() throws Exception {
        try (AnnotationConfigApplicationContext ctx = noticeContext()) {
            TransactionSynchronizationManager.initSynchronization();
            TransactionSynchronizationManager.setActualTransactionActive(true);
            try {
                ctx.publishEvent(event);
                assertThat(TransactionSynchronizationManager.getSynchronizations())
                        .as("事件必须登记成事务同步，而不是就地发短信")
                        .isNotEmpty();
                verifyNoInteractions(smsClient);

                // Spring 6.2 的 AFTER_COMMIT 相位在 `afterCompletion(STATUS_COMMITTED)` 里处理
                // （`PlatformSynchronization` 没有 afterCommit 覆写 —— 读字节码确认，别凭直觉写）。
                TransactionSynchronizationUtils.invokeAfterCompletion(
                        TransactionSynchronizationManager.getSynchronizations(),
                        TransactionSynchronization.STATUS_COMMITTED);
                verify(smsClient).sendSms(any());
            } finally {
                TransactionSynchronizationManager.clear();
            }
        }
    }

    @Test
    @DisplayName("🔴 行为：回滚（STATUS_ROLLED_BACK）⇒ 零短信（客户不会收到「不存在的发货」）")
    void rollbackSendsNothing() {
        try (AnnotationConfigApplicationContext ctx = noticeContext()) {
            TransactionSynchronizationManager.initSynchronization();
            TransactionSynchronizationManager.setActualTransactionActive(true);
            try {
                ctx.publishEvent(event);
                TransactionSynchronizationUtils.invokeAfterCompletion(
                        TransactionSynchronizationManager.getSynchronizations(),
                        TransactionSynchronization.STATUS_ROLLED_BACK);
                verifyNoInteractions(smsClient);
            } finally {
                TransactionSynchronizationManager.clear();
            }
        }
    }

    @Test
    @DisplayName("无事务上下文 ⇒ fallbackExecution 兜底立即发（事件不静默丢失）")
    void withoutTransactionTheNoticeStillGoesOut() throws Exception {
        TransactionSynchronizationManager.clear();
        try (AnnotationConfigApplicationContext ctx = noticeContext()) {
            ctx.publishEvent(event);
        }
        verify(smsClient).sendSms(any());
    }

    @Test
    @DisplayName("「无需物流」没有运单号 ⇒ 不发短信，但必须留可 grep 的痕迹（不静默跳过）")
    void noTrackingNoLeavesTrace() {
        ListAppender<ILoggingEvent> notifierLogs = new ListAppender<>();
        notifierLogs.start();
        Logger notifierLogger = (Logger) LoggerFactory.getLogger(ShipmentNoticeNotifier.class);
        notifierLogger.addAppender(notifierLogs);
        try {
            new ShipmentNoticeNotifier(events).notifyShipped(order("packed"),
                    OrderShipment.builder().id("ship-9").shipmentNo("SH9").build(), List.of(plainItem()));
        } finally {
            notifierLogger.detachAppender(notifierLogs);
        }

        verifyNoInteractions(events);
        assertThat(notifierLogs.list).anySatisfy(e -> assertThat(e.getFormattedMessage())
                .contains(ShipmentNoticeNotifier.SKIPPED_NO_TRACKING_NO));
    }

    @Test
    @DisplayName("订单金额缺失 ⇒ 摘要不写金额（不填 0：0 是「这单不要钱」的另一个意思）")
    void summaryOmitsUnknownAmount() {
        Order noAmount = Order.builder().id(ORDER_ID).tenantId(TENANT).orderNo(ORDER_NO)
                .customerPhone(PHONE).build();
        new ShipmentNoticeNotifier(events).notifyShipped(noAmount, OrderShipment.builder()
                .id("ship-7").shipmentNo("SH7").trackingNo(TRACKING_NO).logisticsCompany(COMPANY).build(),
                List.of(plainItem()));

        ArgumentCaptor<Object> captor = ArgumentCaptor.forClass(Object.class);
        verify(events).publishEvent(captor.capture());
        assertThat(((ShipmentShippedEvent) captor.getValue()).summary())
                .isEqualTo("遮光窗帘")
                .doesNotContain("0")
                .doesNotContain("¥");
    }

    @Test
    @DisplayName("事件 toString 不含客户手机号全号（PII：一句 log.debug 不该泄露）")
    void eventToStringMasksPhone() {
        assertThat(event.toString()).doesNotContain(PHONE).contains("customerPhone=***");
    }

    /**
     * 轻量容器：**不 @EnableAsync** ⇒ @Async 不生效、监听器同步执行 ⇒ 判据与线程时序无关。
     *
     * <p>必须显式注册 {@link TransactionalEventListenerFactory}：默认容器只有
     * {@code DefaultEventListenerFactory}（order = Integer.MAX_VALUE），而 {@code @TransactionalEventListener}
     * 是 {@code @EventListener} 的元注解 ⇒ 没有前者时它会被当成**普通监听器**（就地发送），
     * 相位语义整段失效 —— 那正是本组判据要抓的形态（issue #9895）。</p>
     */
    private AnnotationConfigApplicationContext noticeContext() {
        AnnotationConfigApplicationContext ctx = new AnnotationConfigApplicationContext();
        ctx.registerBean(ShipmentNoticeSmsProperties.class, () -> properties);
        ctx.registerBean(SmsService.class, () -> smsService);
        ctx.registerBean(TransactionalEventListenerFactory.class);
        ctx.registerBean(ShipmentNoticeSmsListener.class);
        ctx.refresh();
        return ctx;
    }
}
