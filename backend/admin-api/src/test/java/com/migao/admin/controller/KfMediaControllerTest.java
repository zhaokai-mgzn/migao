// case_ids: KF-059
package com.migao.admin.controller;

import com.migao.admin.entity.AgentMessage;
import com.migao.admin.mapper.KfMediaMapper;
import com.migao.admin.service.AgentSessionService;
import com.migao.admin.service.kf.KfMediaException;
import com.migao.admin.service.kf.KfMediaStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 图片消息端点（issue #9628）：发图（multipart）+ 读图（租户隔离 / 越界 404）。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("KfMediaController 图片端点测试")
class KfMediaControllerTest extends BaseControllerTest {

    private MockMvc mockMvc;

    @Mock
    private AgentSessionService agentSessionService;
    @Mock
    private KfMediaStore mediaStore;
    @Mock
    private KfMediaMapper mediaMapper;

    @InjectMocks
    private KfMediaController controller;

    private static final String BASE = "/api/admin/kf/media";

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        mockMvc = buildMockMvc(controller);
    }

    @Test
    @DisplayName("发图：校验 → 落盘（本租户）→ 落库入队 → 回传 key")
    void sendImage() throws Exception {
        MockMultipartFile file = new MockMultipartFile("file", "a.png", "image/png", new byte[]{1, 2, 3});
        when(mediaStore.saveOutboundImage(eq(TEST_TENANT_ID), any(byte[].class), eq("image/png")))
                .thenReturn("out/a.png");
        when(agentSessionService.sendImageMessage(eq("s-1"), any(), eq("out/a.png")))
                .thenReturn(AgentMessage.builder().id("m-1").contentType("image").content("out/a.png").build());

        mockMvc.perform(multipart(BASE + "/images").file(file).param("sessionId", "s-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content").value("out/a.png"));

        verify(agentSessionService).sendImageMessage(eq("s-1"), any(), eq("out/a.png"));
    }

    @Test
    @DisplayName("非图片：直接拒绝，不落盘、不落库")
    void rejectsNonImage() throws Exception {
        MockMultipartFile pdf = new MockMultipartFile("file", "a.pdf", "application/pdf", new byte[]{1});

        mockMvc.perform(multipart(BASE + "/images").file(pdf).param("sessionId", "s-1"))
                .andExpect(status().is4xxClientError());

        verify(mediaStore, never()).saveOutboundImage(any(), any(), any());
        verify(agentSessionService, never()).sendImageMessage(any(), any(), any());
    }

    @Test
    @DisplayName("读入站图：按 租户 + media_id 查归档行后再读文件（同 media_id 不串租户）")
    void servesInbound() throws Exception {
        when(mediaMapper.selectInboundStorageKeyByTenant(TEST_TENANT_ID, "mid-1"))
                .thenReturn("/root/1/mid-1.jpg");
        when(mediaStore.readStorageKey(TEST_TENANT_ID, "/root/1/mid-1.jpg")).thenReturn(new byte[]{9});

        mockMvc.perform(get(BASE).param("key", "in/mid-1"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith("image/jpeg"))
                .andExpect(content().bytes(new byte[]{9}));
    }

    @Test
    @DisplayName("读越界 / 未知前缀 / 归档缺失：一律 404（不回显内部路径）")
    void rejectsBadKeys() throws Exception {
        mockMvc.perform(get(BASE).param("key", "etc/passwd"))
                .andExpect(status().isNotFound());

        when(mediaMapper.selectInboundStorageKeyByTenant(TEST_TENANT_ID, "missing")).thenReturn(null);
        mockMvc.perform(get(BASE).param("key", "in/missing"))
                .andExpect(status().isNotFound());

        when(mediaStore.read(TEST_TENANT_ID, "out/../../etc/passwd"))
                .thenThrow(new KfMediaException("越界"));
        mockMvc.perform(get(BASE).param("key", "out/../../etc/passwd"))
                .andExpect(status().isNotFound());
    }
}
