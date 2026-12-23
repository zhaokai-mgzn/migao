// case_ids: OR-081
package com.migao.admin.controller;

import com.migao.admin.dto.OrderCreateRequest;
import com.migao.admin.dto.OrderStockPreviewRequest;
import com.migao.admin.dto.OrderStockPreviewView;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.OrderStockPreviewService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 下单库存预览端点（issue #10422）：
 * {@code POST /api/admin/orders/stock-preview} —— 与创建订单**同形状**的 items 原样转给服务，
 * 返回逐行读数（不落库），租户取自 TenantContext。
 */
@DisplayName("OrderStockPreviewController 下单库存预览（issue #10422）")
class OrderStockPreviewControllerTest extends BaseControllerTest {

    private static final String URL = "/api/admin/orders/stock-preview";

    private OrderStockPreviewService service;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        service = mock(OrderStockPreviewService.class);
        mockMvc = buildMockMvc(new OrderStockPreviewController(service));
    }

    @Test
    @DisplayName("逐行读数原样返回（items 下标对齐、needsBatch / batchSufficient / message）")
    void returnsPerLineAvailability() throws Exception {
        when(service.preview(anyList(), eq(TEST_TENANT_ID))).thenReturn(new OrderStockPreviewView(List.of(
                new OrderStockPreviewView.Line(0, "遮光布", true, new BigDecimal("7.6"),
                        new BigDecimal("5.0"), false, "商品「遮光布」需要 7.6 米，当前可用批次最大余量仅 5 米"),
                new OrderStockPreviewView.Line(1, "整卷布", false, null, null, true, null))));

        mockMvc.perform(post(URL).contentType(MediaType.APPLICATION_JSON).content("""
                        {"items":[
                          {"productId":"p1","productName":"遮光布","quantity":7.6,
                           "processingInfo":{"saleForm":"布料","sellingMethod":"bulk_cut","sku":"SKU-1"}},
                          {"productId":"p2","productName":"整卷布","quantity":72,
                           "processingInfo":{"saleForm":"布料","sellingMethod":"full_roll","sku":"SKU-2"}}
                        ]}
                        """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.items.length()").value(2))
                .andExpect(jsonPath("$.data.items[0].index").value(0))
                .andExpect(jsonPath("$.data.items[0].needsBatch").value(true))
                .andExpect(jsonPath("$.data.items[0].requiredMeters").value(7.6))
                .andExpect(jsonPath("$.data.items[0].maxBatchRemaining").value(5.0))
                .andExpect(jsonPath("$.data.items[0].batchSufficient").value(false))
                .andExpect(jsonPath("$.data.items[0].message").isNotEmpty())
                .andExpect(jsonPath("$.data.items[1].needsBatch").value(false))
                .andExpect(jsonPath("$.data.items[1].batchSufficient").value(true));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<OrderCreateRequest.OrderItemRequest>> captor =
                ArgumentCaptor.forClass(List.class);
        verify(service).preview(captor.capture(), eq(TEST_TENANT_ID));
        assertThat(captor.getValue()).hasSize(2);
        assertThat(captor.getValue().get(0).getProductName()).isEqualTo("遮光布");
        assertThat(captor.getValue().get(0).getQuantity()).isEqualByComparingTo("7.6");
        assertThat(captor.getValue().get(0).getProcessingInfo()).isNotNull();
    }

    @Test
    @DisplayName("缺 items ⇒ 空列表（页面未选商品时本就会问，不 400）")
    void emptyRequestYieldsEmptyResult() throws Exception {
        when(service.preview(eq(null), eq(TEST_TENANT_ID)))
                .thenReturn(new OrderStockPreviewView(List.of()));

        mockMvc.perform(post(URL).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.items.length()").value(0));
    }

    @Test
    @DisplayName("权限：@RequirePermission(\"order:list\")（与订单读域 / 计价预览同权限）")
    void requiresOrderListPermission() throws Exception {
        RequirePermission annotation = OrderStockPreviewController.class
                .getMethod("preview", OrderStockPreviewRequest.class)
                .getAnnotation(RequirePermission.class);
        assertThat(annotation).isNotNull();
        assertThat(annotation.value()).isEqualTo("order:list");
    }
}
