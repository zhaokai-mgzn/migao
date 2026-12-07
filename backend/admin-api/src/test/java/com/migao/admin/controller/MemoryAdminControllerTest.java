// case_ids: MC-015
package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.service.MemoryAdminService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 管理端记忆端点：租户上下文取租户、删不到 ⇒ NOT_FOUND（不泄露跨租户存在性）（issue #9725）。
 */
class MemoryAdminControllerTest {

    private final MemoryAdminService service = mock(MemoryAdminService.class);
    private final MemoryAdminController controller = new MemoryAdminController(service);

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    @Test
    void list_usesTenantContextAndPassesFilters() {
        TenantContext.setTenantId(7L);
        when(service.list(7L, "u1", "xiaobu")).thenReturn(List.of(Map.of("id", "m1")));

        ApiResponse<List<Map<String, Object>>> response = controller.list("u1", "xiaobu");

        assertThat(response.isSuccess()).isTrue();
        assertThat(response.getData()).hasSize(1);
        verify(service).list(7L, "u1", "xiaobu");
    }

    @Test
    void stats_usesTenantContext() {
        TenantContext.setTenantId(7L);
        when(service.stats(7L)).thenReturn(Map.of("total", 3L));

        ApiResponse<Map<String, Object>> response = controller.stats();

        assertThat(response.getData()).containsEntry("total", 3L);
        verify(service).stats(7L);
    }

    @Test
    void delete_returnsDeletedFlag() {
        TenantContext.setTenantId(7L);
        when(service.delete(7L, "m1")).thenReturn(true);

        ApiResponse<Map<String, Object>> response = controller.delete("m1");

        assertThat(response.getData()).containsEntry("deleted", true);
    }

    @Test
    void delete_missing_throwsNotFound() {
        TenantContext.setTenantId(7L);
        when(service.delete(7L, "ghost")).thenReturn(false);

        assertThatThrownBy(() -> controller.delete("ghost"))
                .isInstanceOf(BusinessException.class);
    }
}
