// case_ids: KF-016
package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.kf.KfAiSessionRow;
import com.migao.admin.dto.kf.KfSessionMessageView;
import com.migao.admin.service.kf.KfSessionAdminService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 在线接待工作台「AI 接待中」会话的 3 个端点（issue #9414）。
 *
 * <p>判据钉的是**租户来自登录上下文**（不吃 tenantId 参数）与**不吞服务层结果** ——
 * 越权面与「读失败画成空」这两类缺陷都长在这一层。</p>
 */
class KfSessionAdminControllerTest {

    private KfSessionAdminService service;
    private KfSessionAdminController controller;

    @BeforeEach
    void setUp() {
        service = mock(KfSessionAdminService.class);
        controller = new KfSessionAdminController(service);
        TenantContext.setTenantId(46L);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    @Test
    @DisplayName("GET /ai：租户取登录上下文，limit 透传")
    void aiSessions() {
        KfAiSessionRow row = new KfAiSessionRow();
        row.setSessionId("s1");
        when(service.listAi(46L, 50)).thenReturn(List.of(row));

        ApiResponse<List<KfAiSessionRow>> res = controller.aiSessions(50);

        assertThat(res.getData()).extracting(KfAiSessionRow::getSessionId).containsExactly("s1");
        verify(service).listAi(46L, 50);
    }

    @Test
    @DisplayName("GET /{id}/messages：只读对话按登录租户取")
    void messages() {
        when(service.messages(46L, "s1", 100)).thenReturn(List.of(
                new KfSessionMessageView("user", "在吗", OffsetDateTime.now())));

        ApiResponse<List<KfSessionMessageView>> res = controller.messages("s1", 100);

        assertThat(res.getData()).extracting(KfSessionMessageView::content).containsExactly("在吗");
        verify(service).messages(46L, "s1", 100);
    }

    @Test
    @DisplayName("POST /{id}/takeover：返回人工会话 id")
    void takeover() {
        when(service.takeover(46L, "s1")).thenReturn("as-1");

        ApiResponse<Map<String, String>> res = controller.takeover("s1");

        assertThat(res.getData()).containsEntry("agentSessionId", "as-1");
        verify(service).takeover(46L, "s1");
    }
}
