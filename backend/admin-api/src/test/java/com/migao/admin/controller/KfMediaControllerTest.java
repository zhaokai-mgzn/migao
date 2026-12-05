// case_ids: KF-059
package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.entity.AgentMessage;
import com.migao.admin.mapper.KfMediaMapper;
import com.migao.admin.service.AgentSessionService;
import com.migao.admin.service.kf.KfMediaException;
import com.migao.admin.service.kf.KfMediaStore;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 图片消息端点（issue #9628）：发图（multipart）+ 读图（租户隔离 / 越界 404）。
 */
class KfMediaControllerTest {

    private AgentSessionService agentSessionService;
    private KfMediaStore mediaStore;
    private KfMediaMapper mediaMapper;
    private KfMediaController controller;

    @BeforeEach
    void setUp() {
        agentSessionService = mock(AgentSessionService.class);
        mediaStore = mock(KfMediaStore.class);
        mediaMapper = mock(KfMediaMapper.class);
        controller = new KfMediaController(agentSessionService, mediaStore, mediaMapper);
        TenantContext.setTenantId(1L);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    @Test
    @DisplayName("发图：校验 → 落盘（本租户）→ 落库入队 → 回传 key")
    void sendImage() {
        MockMultipartFile file = new MockMultipartFile("file", "a.png", "image/png", new byte[]{1, 2, 3});
        when(mediaStore.saveOutboundImage(eq(1L), any(byte[].class), eq("image/png")))
                .thenReturn("out/a.png");
        when(agentSessionService.sendImageMessage(eq("s-1"), any(), eq("out/a.png")))
                .thenReturn(AgentMessage.builder().id("m-1").contentType("image").content("out/a.png").build());

        ApiResponse<Map<String, String>> res = controller.sendImage("s-1", file);

        assertThat(res.getData()).containsEntry("content", "out/a.png");
        verify(agentSessionService).sendImageMessage(eq("s-1"), any(), eq("out/a.png"));
    }

    @Test
    @DisplayName("非图片：直接拒绝，不落盘、不落库")
    void rejectsNonImage() {
        MockMultipartFile pdf = new MockMultipartFile("file", "a.pdf", "application/pdf", new byte[]{1});

        assertThatThrownBy(() -> controller.sendImage("s-1", pdf))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("png");
        verify(mediaStore, never()).saveOutboundImage(any(), any(), any());
        verify(agentSessionService, never()).sendImageMessage(any(), any(), any());
    }

    @Test
    @DisplayName("读入站图：按 租户 + media_id 查归档行后再读文件（同 media_id 不串租户）")
    void servesInbound() {
        when(mediaMapper.selectInboundStorageKeyByTenant(1L, "mid-1")).thenReturn("/root/1/mid-1.jpg");
        when(mediaStore.readStorageKey(1L, "/root/1/mid-1.jpg")).thenReturn(new byte[]{9});

        ResponseEntity<byte[]> res = controller.media("in/mid-1");

        assertThat(res.getStatusCode().value()).isEqualTo(200);
        assertThat(res.getBody()).containsExactly(9);
        assertThat(res.getHeaders().getContentType().toString()).isEqualTo("image/jpeg");
    }

    @Test
    @DisplayName("读越界 / 未知前缀 / 归档缺失：一律 404（不回显内部路径）")
    void rejectsBadKeys() {
        assertThat(controller.media("etc/passwd").getStatusCode().value()).isEqualTo(404);
        when(mediaMapper.selectInboundStorageKeyByTenant(1L, "missing")).thenReturn(null);
        assertThat(controller.media("in/missing").getStatusCode().value()).isEqualTo(404);
        when(mediaStore.read(1L, "out/../../etc/passwd")).thenThrow(new KfMediaException("越界"));
        assertThat(controller.media("out/../../etc/passwd").getStatusCode().value()).isEqualTo(404);
    }
}
