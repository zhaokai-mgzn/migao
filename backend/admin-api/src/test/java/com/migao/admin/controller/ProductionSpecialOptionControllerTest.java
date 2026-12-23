// case_ids: PG-020, PG-039
package com.migao.admin.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.config.GlobalExceptionHandler;
import com.migao.admin.config.TenantContext;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.OrderLifecycleService;
import com.migao.admin.service.ProcessingOrderService;
import com.migao.admin.service.ProductionOperationCommandService;
import com.migao.admin.service.ProductionOperationQueryService;
import com.migao.admin.service.ProductionRoutingCommandService;
import com.migao.admin.service.ProductionService;
import com.migao.admin.service.ProductionOptionCatalogService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.lang.reflect.Method;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 特殊选项配置端点（V258，issue #10393）：路径、信封、权限码与 body 透传。
 */
@DisplayName("特殊选项配置端点（#10393）")
class ProductionSpecialOptionControllerTest {

    private static final Long TENANT = 1L;

    private MockMvc mockMvc;
    private ProductionOptionCatalogService specialOptionService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @BeforeEach
    void setUp() {
        specialOptionService = mock(ProductionOptionCatalogService.class);
        ProductionController controller = new ProductionController(
                mock(ProductionService.class),
                mock(ProductionOperationQueryService.class),
                mock(ProductionOperationCommandService.class),
                mock(ProductionRoutingCommandService.class),
                mock(ProcessingOrderService.class),
                mock(OrderLifecycleService.class));
        ReflectionTestUtils.setField(controller, "productionSpecialOptionService", specialOptionService);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
        TenantContext.setTenantId(TENANT);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    @Test
    @DisplayName("GET /special-options 返回当前租户的分组列表（production:view）")
    void listReturnsGroups() throws Exception {
        when(specialOptionService.list(TENANT)).thenReturn(List.of(group("余料带回", true, true, "4.00")));

        mockMvc.perform(get("/api/admin/production/special-options"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].key").value("余料带回"))
                .andExpect(jsonPath("$.data[0].order_enabled").value(true))
                .andExpect(jsonPath("$.data[0].wash_label_print").value(true));
    }

    @Test
    @DisplayName("PUT /special-options/{key} 透传语义名与 body（processing:manage）")
    void updatePassesKeyAndBody() throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("order_enabled", false);
        body.put("wash_label_print", true);
        body.put("customer_unit_price", "6.00");
        when(specialOptionService.update(eq(TENANT), eq("加花边"), any())).thenReturn(
                groupWithFlags("加花边", false, true, "6.00"));

        mockMvc.perform(put("/api/admin/production/special-options/{key}", "加花边")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(body)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.key").value("加花边"))
                .andExpect(jsonPath("$.data.order_enabled").value(false))
                .andExpect(jsonPath("$.data.wash_label_print").value(true));

        verify(specialOptionService).update(eq(TENANT), eq("加花边"), any());
    }

    @Test
    @DisplayName("PUT 校验失败由全局异常处理转 422（不静默吞掉）")
    void updateValidationErrorIs422() throws Exception {
        when(specialOptionService.update(eq(TENANT), eq("加花边"), any()))
                .thenThrow(BusinessException.validationError("特殊选项校验未通过",
                        List.of(BusinessException.detail("customer_unit_price", "必须是数字")),
                        "按提示修改后重试"));

        mockMvc.perform(put("/api/admin/production/special-options/{key}", "加花边")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"customer_unit_price\":\"abc\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.error.details[0].field").value("customer_unit_price"));
    }

    @Test
    @DisplayName("POST /special-options 创建特殊选项并透传 body（processing:manage）")
    void createPassesBody() throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("name", "免熨");
        body.put("customer_unit_price", "6.50");
        when(specialOptionService.create(eq(TENANT), any())).thenReturn(
                groupWithFlags("免熨", true, false, "6.50"));

        mockMvc.perform(post("/api/admin/production/special-options")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(body)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.key").value("免熨"));

        verify(specialOptionService).create(eq(TENANT), any());
    }

    @Test
    @DisplayName("DELETE /special-options/{key} 按语义名删除整组（processing:manage）")
    void deletePassesKey() throws Exception {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("key", "加花边");
        result.put("deleted", true);
        when(specialOptionService.delete(TENANT, "加花边")).thenReturn(result);

        mockMvc.perform(delete("/api/admin/production/special-options/{key}", "加花边"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.key").value("加花边"))
                .andExpect(jsonPath("$.data.deleted").value(true));

        verify(specialOptionService).delete(TENANT, "加花边");
    }

    @Test
    @DisplayName("四个端点分别声明读码与写码")
    void endpointsDeclarePermissions() throws Exception {
        Method list = ProductionController.class.getMethod("specialOptions");
        Method update = ProductionController.class.getMethod(
                "updateSpecialOption", String.class, Map.class);
        Method create = ProductionController.class.getMethod("createSpecialOption", Map.class);
        Method remove = ProductionController.class.getMethod("deleteSpecialOption", String.class);
        assertThat(list.getAnnotation(RequirePermission.class).value()).isEqualTo("production:view");
        assertThat(update.getAnnotation(RequirePermission.class).value()).isEqualTo("processing:manage");
        assertThat(create.getAnnotation(RequirePermission.class).value()).isEqualTo("processing:manage");
        assertThat(remove.getAnnotation(RequirePermission.class).value()).isEqualTo("processing:manage");
    }

    private Map<String, Object> group(String key, boolean orderEnabled, boolean washLabelPrint,
                                      String price) {
        return groupWithFlags(key, orderEnabled, washLabelPrint, price);
    }

    private Map<String, Object> groupWithFlags(String key, boolean orderEnabled,
                                               boolean washLabelPrint, String price) {
        Map<String, Object> group = new LinkedHashMap<>();
        group.put("key", key);
        group.put("names", List.of(key));
        group.put("customer_unit_price", price == null ? null : new BigDecimal(price));
        group.put("price_mixed", false);
        group.put("order_enabled", orderEnabled);
        group.put("wash_label_print", washLabelPrint);
        return group;
    }
}
