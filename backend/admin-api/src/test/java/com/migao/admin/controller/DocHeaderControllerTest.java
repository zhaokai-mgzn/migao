// case_ids: ST-001, ST-003
package com.migao.admin.controller;

import com.migao.admin.dto.DocHeaderDtos.DocHeaderRequest;
import com.migao.admin.dto.DocHeaderDtos.DocHeaderView;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.service.DocHeaderService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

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
 * 单据抬头端点（V255，issue #10373）：打印面 / 管理面两个读面 + 增改删写面。
 * 权限注解由 RBAC 快照守卫覆盖；这里判租户只从 TenantContext 取、读写语义接线与 422 透传。
 */
@DisplayName("单据抬头端点（V255，issue #10373）")
class DocHeaderControllerTest extends BaseControllerTest {

    private DocHeaderService service;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        service = mock(DocHeaderService.class);
        mockMvc = buildMockMvc(new DocHeaderController(service));
    }

    private static DocHeaderView view(long id, boolean isDefault) {
        return new DocHeaderView(id, "米高布艺", "杭州市西湖区", "0571-12345678", isDefault);
    }

    @Test
    void listForPrint_usesCurrentTenant() throws Exception {
        when(service.listForPrint(TEST_TENANT_ID)).thenReturn(List.of(view(1L, true)));

        mockMvc.perform(get("/api/admin/doc-headers"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].id").value(1))
                .andExpect(jsonPath("$.data[0].companyName").value("米高布艺"))
                .andExpect(jsonPath("$.data[0].address").value("杭州市西湖区"))
                .andExpect(jsonPath("$.data[0].phone").value("0571-12345678"))
                .andExpect(jsonPath("$.data[0].isDefault").value(true));

        verify(service).listForPrint(TEST_TENANT_ID);
    }

    @Test
    void listForManage_usesCurrentTenant() throws Exception {
        when(service.list(TEST_TENANT_ID)).thenReturn(List.of(view(1L, true), view(2L, false)));

        mockMvc.perform(get("/api/admin/settings/doc-headers"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(2));

        verify(service).list(TEST_TENANT_ID);
    }

    @Test
    void create_passesTenantAndRequest() throws Exception {
        when(service.create(eq(TEST_TENANT_ID), any())).thenReturn(view(3L, false));

        mockMvc.perform(post("/api/admin/settings/doc-headers")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"companyName\":\"门店 A\",\"address\":\"杭州\",\"phone\":\"13800138000\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(3))
                .andExpect(jsonPath("$.data.isDefault").value(false));

        verify(service).create(TEST_TENANT_ID,
                new DocHeaderRequest("门店 A", "杭州", "13800138000", null));
    }

    @Test
    void update_passesIdAndRequest() throws Exception {
        when(service.update(eq(TEST_TENANT_ID), eq(3L), any())).thenReturn(view(3L, true));

        mockMvc.perform(put("/api/admin/settings/doc-headers/3")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"companyName\":\"门店 A\",\"isDefault\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.isDefault").value(true));

        verify(service).update(TEST_TENANT_ID, 3L,
                new DocHeaderRequest("门店 A", null, null, true));
    }

    @Test
    void defaultConflictReceiptIs422Not500() throws Exception {
        // 端点级回执语义（issue #10373）：并发设默认撞部分唯一索引 ⇒ 服务层映射成 VALIDATION_ERROR
        // → 端点必须回 422 + 可读文案，**不是** 500（GlobalExceptionHandler 对裸异常给 500）。
        org.mockito.Mockito.doThrow(BusinessException.validationError("默认抬头刚被其他操作修改，请刷新后重试"))
                .when(service).create(eq(TEST_TENANT_ID), any());

        mockMvc.perform(post("/api/admin/settings/doc-headers")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"companyName\":\"门店 A\",\"isDefault\":true}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.error.message").value("默认抬头刚被其他操作修改，请刷新后重试"));
    }

    @Test
    void delete_reportsValidationErrorAs422() throws Exception {
        org.mockito.Mockito.doThrow(BusinessException.validationError("至少保留一个单据抬头"))
                .when(service).delete(TEST_TENANT_ID, 3L);

        mockMvc.perform(delete("/api/admin/settings/doc-headers/3"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.error.message").value("至少保留一个单据抬头"));
    }
}
