// case_ids: FN-008

package com.migao.admin.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.*;
import com.migao.admin.entity.*;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.*;
import com.migao.admin.time.BusinessClock;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 账单图片导入/自动匹配/最终确认门（issue #10479）。 */
@ExtendWith(MockitoExtension.class)
@DisplayName("FinanceStatementService 账单流水对账")
class FinanceStatementServiceTest {

    @Mock FinanceStatementImportMapper importMapper;
    @Mock FinanceStatementLineMapper lineMapper;
    @Mock OrderMapper orderMapper;
    @Mock CustomerProfileMapper customerProfileMapper;
    @Mock CustomerPaymentIdentityService identityService;
    @Mock ImageRecognitionClient imageRecognitionClient;
    @Mock OrderPaymentService orderPaymentService;

    @BeforeAll
    static void initTableInfo() {
        var configuration = new com.baomidou.mybatisplus.core.MybatisConfiguration();
        var assistant = new org.apache.ibatis.builder.MapperBuilderAssistant(configuration, "");
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(assistant, FinanceStatementLine.class);
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(assistant, Order.class);
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(assistant, CustomerProfile.class);
    }

    private FinanceStatementService service;
    private final BusinessClock clock = new BusinessClock(Clock.fixed(
            OffsetDateTime.parse("2026-12-24T04:00:00Z").toInstant(), ZoneOffset.UTC));

    @BeforeEach
    void setUp() {
        service = new FinanceStatementService(importMapper, lineMapper, orderMapper,
                customerProfileMapper, identityService, imageRecognitionClient,
                orderPaymentService, clock, new ObjectMapper());
    }

    @Test
    @DisplayName("识别：解析 statement.rows 字符串为逐行流水，低置信度行被标记")
    void recognizeParsesRows() {
        String rows = "[{\"transaction_time\":\"2026-12-24 10:30:00\",\"transaction_no\":\"TX-1\","
                + "\"amount\":\"100.00\",\"payer_name\":\"王老板\",\"confidence\":0.6}]";
        when(imageRecognitionClient.recognize(eq("statement"), anyList()))
                .thenReturn(new ImageRecognitionClient.ImageRecognitionResult(
                        "statement", List.of(Map.of("key", "rows", "value", rows)), false));

        StatementRecognitionResponse result = service.recognize("wechat", List.of("/api/files/a.png"));

        assertThat(result.isDegraded()).isFalse();
        assertThat(result.getRows()).hasSize(1);
        assertThat(result.getRows().get(0).getTransactionNo()).isEqualTo("TX-1");
        assertThat(result.getRows().get(0).getAmount()).isEqualByComparingTo("100.00");
        assertThat(result.getRows().get(0).isLowConfidence()).isTrue();
    }

    @Test
    @DisplayName("识别：ai-agent degraded 时明确降级，不编造流水")
    void recognizeDegraded() {
        when(imageRecognitionClient.recognize(eq("statement"), anyList()))
                .thenReturn(new ImageRecognitionClient.ImageRecognitionResult("statement", List.of(), true));
        StatementRecognitionResponse result = service.recognize("bank", List.of("/api/files/a.png"));
        assertThat(result.isDegraded()).isTrue();
        assertThat(result.getRows()).isEmpty();
    }

    @Test
    @DisplayName("导入：同一请求内重复行只落一条草稿，且不改订单")
    void importDeduplicatesRows() {
        StatementRowRequest row = new StatementRowRequest();
        row.setAmount(new BigDecimal("100.00"));
        row.setTransactionNo("TX-1");
        row.setTransactionTime("2026-12-24 10:30:00");
        row.setPayerAccount("****1234");
        row.setPayerAccountHash("recognized-hash");
        StatementImportRequest request = new StatementImportRequest();
        request.setChannel("wechat");
        request.setRows(List.of(row, row));
        when(lineMapper.selectCount(any())).thenReturn(0L);

        StatementImportResponse result = service.importRows(1L, request, "u1");

        assertThat(result.getInsertedCount()).isEqualTo(1);
        assertThat(result.getDuplicateCount()).isEqualTo(1);
        ArgumentCaptor<FinanceStatementLine> lineCap = ArgumentCaptor.forClass(FinanceStatementLine.class);
        verify(lineMapper, times(1)).insert(lineCap.capture());
        assertThat(lineCap.getValue().getPayerAccountHash()).isEqualTo("recognized-hash");
        assertThat(lineCap.getValue().getPayerAccount()).isEqualTo("****1234");
        verify(orderPaymentService, never()).confirmPayment(any(), any(), any());
    }

    @Test
    @DisplayName("自动匹配：金额/日期/付款身份命中且唯一时只产生建议，不确认收款")
    void autoMatchProducesProposalOnly() {
        OffsetDateTime now = clock.nowOffset();
        FinanceStatementLine line = draftLine(now, "王老板", "TX-1", "100.00");
        Order order = pendingOrder(now, "100.00", "ORD-1");
        CustomerProfile customer = CustomerProfile.builder().id("c1").tenantId(1L)
                .wechatNickname("王老板").phone("13800138000").build();
        when(lineMapper.selectList(any())).thenReturn(List.of(line));
        when(lineMapper.update(any(), any())).thenReturn(1);
        when(orderMapper.selectList(any())).thenReturn(List.of(order));
        when(customerProfileMapper.findFirstByPhone(1L, "13800138000")).thenReturn(customer);
        when(identityService.scoreForCustomer(1L, "c1", "wechat", "王老板", null)).thenReturn(60);

        StatementAutoMatchResponse result = service.autoMatch(1L);

        assertThat(result.getProposed()).isEqualTo(1);
        verify(orderPaymentService, never()).confirmPayment(any(), any(), any());
        ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper<FinanceStatementLine>> cap =
                ArgumentCaptor.forClass(com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper.class);
        verify(lineMapper, atLeastOnce()).update(isNull(), cap.capture());
        assertThat(cap.getAllValues().stream().anyMatch(w -> w.getSqlSet().contains("match_status"))).isTrue();
    }

    @Test
    @DisplayName("最终确认：预检失败整批拒绝，不改流水、不确认收款")
    void finalizeRejectsWhenOrderAlreadyPaid() {
        FinanceStatementLine line = draftLine(clock.nowOffset(), "王老板", "TX-1", "100.00");
        line.setMatchStatus(FinanceStatementLine.MATCH_PROPOSED);
        line.setMatchedOrderId("o1");
        Order order = pendingOrder(clock.nowOffset(), "100.00", "ORD-1");
        order.setPaidAt(clock.nowOffset());
        when(lineMapper.selectList(any())).thenReturn(List.of(line));
        when(orderMapper.selectById("o1")).thenReturn(order);

        StatementFinalizeRequest request = new StatementFinalizeRequest();
        StatementFinalizeItem item = new StatementFinalizeItem();
        item.setLineId("l1");
        item.setConfirmPayment(true);
        request.setItems(List.of(item));

        assertThatThrownBy(() -> service.finalizeReconciliation(1L, request, "u1"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已确认收款");
        verify(lineMapper, never()).update(any(), any());
        verify(orderPaymentService, never()).confirmPayment(any(), any(), any());
    }

    @Test
    @DisplayName("最终确认：勾选确认收款时才调用订单确认；不勾选只落对账关系")
    void finalizeOnlyConfirmsSelectedOrders() {
        FinanceStatementLine line = draftLine(clock.nowOffset(), "王老板", "TX-1", "100.00");
        line.setMatchStatus(FinanceStatementLine.MATCH_PROPOSED);
        line.setMatchedOrderId("o1");
        Order order = pendingOrder(clock.nowOffset(), "100.00", "ORD-1");
        when(lineMapper.selectList(any())).thenReturn(List.of(line));
        when(orderMapper.selectById("o1")).thenReturn(order);
        when(lineMapper.selectCount(any())).thenReturn(0L);
        when(lineMapper.update(any(), any())).thenReturn(1);
        StatementFinalizeRequest request = new StatementFinalizeRequest();
        StatementFinalizeItem item = new StatementFinalizeItem();
        item.setLineId("l1");
        item.setConfirmPayment(false);
        request.setItems(List.of(item));

        StatementFinalizeResponse result = service.finalizeReconciliation(1L, request, "u1");

        assertThat(result.getConfirmedCount()).isEqualTo(1);
        assertThat(result.getPaymentConfirmedCount()).isZero();
        verify(orderPaymentService, never()).confirmPayment(any(), any(), any());
        verify(lineMapper).update(isNull(), any());
    }

    private static FinanceStatementLine draftLine(OffsetDateTime now, String payer, String txn, String amount) {
        return FinanceStatementLine.builder()
                .id("l1").tenantId(1L).channel("wechat").transactionNo(txn)
                .transactionTime(now).amount(new BigDecimal(amount)).direction("income")
                .payerName(payer).payerAccount("****1234").lineHash("h1")
                .status(FinanceStatementLine.STATUS_DRAFT)
                .matchStatus(FinanceStatementLine.MATCH_UNMATCHED)
                .createdAt(now).updatedAt(now).build();
    }

    private static Order pendingOrder(OffsetDateTime now, String amount, String no) {
        return Order.builder().id("o1").tenantId(1L).orderNo(no).customerName("王老板")
                .customerPhone("13800138000").status("pending").totalAmount(new BigDecimal(amount))
                .actualAmount(new BigDecimal(amount)).createdAt(now).build();
    }
}
