// case_ids: MIG-016

package com.migao.admin.controller;

import com.migao.admin.dto.MigrationAnalysis;
import com.migao.admin.dto.MigrationReport;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.InventoryImportService;
import com.migao.admin.service.OrderImportService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 迁移助手 HTTP 契约（issue #9761）：库存/订单各三个端点，权限按资源分开。
 */
@ExtendWith(MockitoExtension.class)
class MigrationControllerTest {

    @Mock
    private InventoryImportService inventoryImportService;

    @Mock
    private OrderImportService orderImportService;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.standaloneSetup(
                new MigrationController(inventoryImportService, orderImportService)).build();
    }

    @Test
    void inventoryAnalyzeReturnsAnalysis() throws Exception {
        when(inventoryImportService.analyze(any())).thenReturn(analysis());

        mockMvc.perform(multipart("/api/admin/migration/inventory/analyze").file(file()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.headers[0]").value("货号"))
                .andExpect(jsonPath("$.data.totalRows").value(1));
        verify(inventoryImportService).analyze(any());
    }

    @Test
    void inventoryPreviewAndCommitPassMapping() throws Exception {
        when(inventoryImportService.preview(any(), anyString())).thenReturn(report("preview", "mig-inv-1"));
        when(inventoryImportService.commit(any(), anyString(), anyString()))
                .thenReturn(report("commit", "mig-inv-1"));
        String mapping = "{\"skuCode\":0,\"quantity\":1}";

        mockMvc.perform(multipart("/api/admin/migration/inventory/preview")
                        .file(file()).param("mapping", mapping))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.mode").value("preview"))
                .andExpect(jsonPath("$.data.runId").value("mig-inv-1"));
        mockMvc.perform(multipart("/api/admin/migration/inventory/commit")
                        .file(file()).param("mapping", mapping))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.mode").value("commit"))
                .andExpect(jsonPath("$.data.createdCount").value(1));

        verify(inventoryImportService).preview(any(), eq(mapping));
        verify(inventoryImportService).commit(any(), eq(mapping), eq("system"));
    }

    @Test
    void orderAnalyzePreviewAndCommit() throws Exception {
        when(orderImportService.analyze(any())).thenReturn(analysis());
        when(orderImportService.preview(any(), anyString())).thenReturn(report("preview", null));
        when(orderImportService.commit(any(), anyString())).thenReturn(report("commit", null));
        String mapping = "{\"externalOrderNo\":0,\"skuCode\":1,\"quantity\":2,\"unitPrice\":3}";

        mockMvc.perform(multipart("/api/admin/migration/orders/analyze").file(file()))
                .andExpect(status().isOk());
        mockMvc.perform(multipart("/api/admin/migration/orders/preview")
                        .file(file()).param("mapping", mapping))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.newCount").value(1));
        mockMvc.perform(multipart("/api/admin/migration/orders/commit")
                        .file(file()).param("mapping", mapping))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.createdCount").value(1));

        verify(orderImportService).preview(any(), eq(mapping));
        verify(orderImportService).commit(any(), eq(mapping));
    }

    @Test
    void permissionsAreSplitByResource() throws Exception {
        assertThat(MigrationController.class
                .getMethod("inventoryAnalyze", MultipartFile.class)
                .getAnnotation(RequirePermission.class).value())
                .isEqualTo("inbound:create");
        assertThat(MigrationController.class
                .getMethod("inventoryPreview", MultipartFile.class, String.class)
                .getAnnotation(RequirePermission.class).value())
                .isEqualTo("inbound:create");
        assertThat(MigrationController.class
                .getMethod("inventoryCommit", MultipartFile.class, String.class)
                .getAnnotation(RequirePermission.class).value())
                .isEqualTo("inbound:create");
        assertThat(MigrationController.class
                .getMethod("orderAnalyze", MultipartFile.class)
                .getAnnotation(RequirePermission.class).value())
                .isEqualTo("order:create");
        assertThat(MigrationController.class
                .getMethod("orderPreview", MultipartFile.class, String.class)
                .getAnnotation(RequirePermission.class).value())
                .isEqualTo("order:create");
        assertThat(MigrationController.class
                .getMethod("orderCommit", MultipartFile.class, String.class)
                .getAnnotation(RequirePermission.class).value())
                .isEqualTo("order:create");
    }

    private static MockMultipartFile file() {
        return new MockMultipartFile("file", "migration.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                new byte[]{1, 2, 3});
    }

    private static MigrationAnalysis analysis() {
        return MigrationAnalysis.builder()
                .headers(List.of("货号", "剩余米数"))
                .samples(List.of(List.of("SKU-1", "1")))
                .totalRows(1)
                .fields(List.of())
                .suggestions(List.of())
                .aiDegraded(false)
                .aiMessage("")
                .build();
    }

    private static MigrationReport report(String mode, String runId) {
        return MigrationReport.builder()
                .mode(mode)
                .total(1)
                .newCount(1)
                .createdCount(1)
                .runId(runId)
                .rows(List.of())
                .build();
    }
}
