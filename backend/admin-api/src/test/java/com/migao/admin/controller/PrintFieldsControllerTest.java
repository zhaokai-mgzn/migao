// case_ids: UI-189
package com.migao.admin.controller;

import com.migao.admin.mapper.TenantPrintFieldsMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("打印字段自定义端点（issue #10475）")
class PrintFieldsControllerTest extends BaseControllerTest {

    private TenantPrintFieldsMapper printFieldsMapper;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        printFieldsMapper = mock(TenantPrintFieldsMapper.class);
        mockMvc = buildMockMvc(new PrintFieldsController(printFieldsMapper, objectMapper));
    }

    @Test
    void get_returnsSavedConfigNormalized() throws Exception {
        when(printFieldsMapper.selectConfig(TEST_TENANT_ID)).thenReturn(
                "{\"quotation\":[\"customer\",\"col.code\"],\"unknown\":[\"x\"]}");

        mockMvc.perform(get("/api/admin/print-fields"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quotation[0]").value("customer"))
                .andExpect(jsonPath("$.data.quotation[1]").value("col.code"))
                .andExpect(jsonPath("$.data.unknown").doesNotExist());
    }

    @Test
    void get_returnsFabricConfigSeparatelyFromProcessing() throws Exception {
        when(printFieldsMapper.selectConfig(TEST_TENANT_ID)).thenReturn(
                "{\"processing\":[\"customer\",\"col.code\"],\"fabric\":[\"phone\",\"col.code\"]}");

        mockMvc.perform(get("/api/admin/print-fields"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.processing[0]").value("customer"))
                .andExpect(jsonPath("$.data.fabric[0]").value("phone"));
    }

    @Test
    void put_acceptsFabricDocKey() throws Exception {
        mockMvc.perform(put("/api/admin/print-fields")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fabric\":[\"customer\",\"col.code\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.fabric[0]").value("customer"))
                .andExpect(jsonPath("$.data.fabric[1]").value("col.code"));

        verify(printFieldsMapper).upsert(eq(TEST_TENANT_ID), eq("{\"fabric\":[\"customer\",\"col.code\"]}"));
    }

    @Test
    void get_blankConfigReturnsEmptyObject() throws Exception {
        when(printFieldsMapper.selectConfig(TEST_TENANT_ID)).thenReturn(null);

        mockMvc.perform(get("/api/admin/print-fields"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").isMap())
                .andExpect(jsonPath("$.data.quotation").doesNotExist());
    }

    @Test
    void getForManage_usesSameTenantConfig() throws Exception {
        when(printFieldsMapper.selectConfig(TEST_TENANT_ID)).thenReturn("{\"sales\":[\"customer\"]}");

        mockMvc.perform(get("/api/admin/settings/print-fields"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.sales[0]").value("customer"));
    }

    @Test
    void put_normalizesAndPersistsTenantScoped() throws Exception {
        mockMvc.perform(put("/api/admin/print-fields")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sales\":[\"customer\",\"customer\",123],\"bogus\":[\"x\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.sales[0]").value("customer"))
                .andExpect(jsonPath("$.data.sales.length()").value(1))
                .andExpect(jsonPath("$.data.bogus").doesNotExist());

        verify(printFieldsMapper).upsert(eq(TEST_TENANT_ID), eq("{\"sales\":[\"customer\"]}"));
    }
}
