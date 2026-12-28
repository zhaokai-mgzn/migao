// case_ids: FN-007, FN-009
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.migao.admin.entity.FinanceTransaction;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.mapper.FinanceTransactionMapper;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockHttpServletResponse;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@DisplayName("#10465 应收对账筛选与导出 Excel")
class FinanceReconciliationExportTest {

    @Mock private FinanceTransactionMapper financeTransactionMapper;
    @Mock private OrderMapper orderMapper;
    @Mock private OrderItemMapper orderItemMapper;

    @InjectMocks
    private FinanceService financeService;

    @BeforeEach
    void initLambdaCache() {
        org.springframework.test.util.ReflectionTestUtils.setField(financeService, "orderItemMapper", orderItemMapper);
        MybatisConfiguration conf = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(conf, "");
        TableInfoHelper.initTableInfo(assistant, Order.class);
        TableInfoHelper.initTableInfo(assistant, OrderItem.class);
        TableInfoHelper.initTableInfo(assistant, FinanceTransaction.class);
    }

    private static Order order() {
        return Order.builder()
                .id("o1").tenantId(1L).orderNo("MG-001").createdByName("蒋雪云")
                .customerName("张先生").customerPhone("13800138000")
                .paymentMethod("bank_transfer").paymentMethodRemark("郑州银行")
                .totalAmount(new BigDecimal("200.00")).discountAmount(new BigDecimal("10.00"))
                .actualAmount(new BigDecimal("190.00"))
                .status("confirmed")
                .createdAt(OffsetDateTime.parse("2026-12-01T10:00:00+08:00"))
                .paidAt(OffsetDateTime.parse("2026-12-02T09:30:00+08:00"))
                .remark("备注")
                .build();
    }

    @Test
    @DisplayName("列表筛选：制单人模糊 + 收款方式等值；排除已取消、已作废（与导出一套 wrapper）")
    void reconciliationFiltersExcludeCancelledAndVoided() {
        Page<Order> page = new Page<>(1, 20);
        page.setRecords(List.of(order()));
        page.setTotal(1);
        when(orderMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class))).thenReturn(page);
        when(financeTransactionMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());

        var result = financeService.getReconciliation(1, 20, "2026-12-01", "2026-12-31",
                "张", "蒋雪云", "bank_transfer", 1L);

        assertThat(result.getItems()).hasSize(1);
        assertThat(result.getItems().get(0).getCreatedByName()).isEqualTo("蒋雪云");
        assertThat(result.getItems().get(0).getPaymentMethod()).isEqualTo("bank_transfer");
        assertThat(result.getItems().get(0).getPaymentMethodRemark()).isEqualTo("郑州银行");
        assertThat(result.getItems().get(0).getPaidAt()).isNotNull();

        ArgumentCaptor<LambdaQueryWrapper<Order>> captor = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(orderMapper).selectPage(any(Page.class), captor.capture());
        String sql = captor.getValue().getSqlSegment();
        assertThat(sql).contains("created_by_name").contains("payment_method")
                .contains("voided_at IS NULL").contains("status <>");
        assertThat(captor.getValue().getParamNameValuePairs().values())
                .contains("%蒋雪云%", "bank_transfer", "cancelled");
    }

    @Test
    @DisplayName("导出：表头固定、一单一行、商品摘要合并一格、收款方式中文（含备注）、金额为数字")
    void exportWorkbookHasExpectedRows() throws Exception {
        when(orderMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(order()));
        when(financeTransactionMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(
                FinanceTransaction.builder().id("i1").tenantId(1L).orderId("o1").type("income")
                        .amount(new BigDecimal("190.00")).status("success").build()));
        OrderItem item = OrderItem.builder()
                .orderId("o1").tenantId(1L).productName("遮光窗帘")
                .quantity(new BigDecimal("2.00")).build();
        when(orderItemMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(item));

        MockHttpServletResponse response = new MockHttpServletResponse();
        financeService.exportReconciliation("2026-12-01", "2026-12-31", null, null, null, 1L, response);

        assertThat(response.getContentType()).contains("spreadsheetml");
        assertThat(response.getHeader("Content-Disposition")).contains("attachment");
        try (XSSFWorkbook wb = new XSSFWorkbook(new ByteArrayInputStream(response.getContentAsByteArray()))) {
            Sheet sheet = wb.getSheet("订单对账");
            assertThat(sheet).isNotNull();
            Row header = sheet.getRow(0);
            assertThat(header.getLastCellNum()).isEqualTo((short) 14);
            assertThat(header.getCell(0).getStringCellValue()).isEqualTo("订单号");
            assertThat(header.getCell(2).getStringCellValue()).isEqualTo("下单时间");
            assertThat(header.getCell(6).getStringCellValue()).isEqualTo("商品摘要");
            Row row = sheet.getRow(1);
            assertThat(row.getCell(0).getStringCellValue()).isEqualTo("MG-001");
            assertThat(row.getCell(1).getStringCellValue()).isEqualTo("蒋雪云");
            assertThat(row.getCell(2).getStringCellValue()).isEqualTo("2026-12-01 10:00");
            assertThat(row.getCell(3).getStringCellValue()).isEqualTo("2026-12-02 09:30");
            assertThat(row.getCell(6).getStringCellValue()).isEqualTo("遮光窗帘×2");
            assertThat(row.getCell(7).getStringCellValue()).isEqualTo("银行转账（郑州银行）");
            // #10778：应收取优惠后金额（200-10=190），实收取成功收款流水合计（190），不是订单 actual_amount
            assertThat(row.getCell(8).getNumericCellValue()).isEqualTo(190.00);
            assertThat(row.getCell(9).getNumericCellValue()).isEqualTo(10.00);
            assertThat(row.getCell(10).getNumericCellValue()).isEqualTo(190.00);
            assertThat(row.getCell(11).getNumericCellValue()).isEqualTo(0.00);
            assertThat(row.getCell(12).getStringCellValue()).isEqualTo("已确认");
            assertThat(row.getCell(13).getStringCellValue()).isEqualTo("备注");
        }
    }
}
