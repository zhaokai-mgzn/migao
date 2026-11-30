// case_ids: KF-016
package com.migao.admin.service.kf;

import com.migao.admin.dto.kf.KfAiSessionRow;
import com.migao.admin.dto.kf.KfSessionMessageView;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.KfOutbox;
import com.migao.admin.entity.SessionMessage;
import com.migao.admin.mapper.KfOutboxMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import com.migao.admin.mapper.SessionMessageMapper;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 在线接待工作台的「AI 接待中」会话（issue #9414）。
 *
 * <p>三个面各一条判据：① 列表口径（**已转人工的不能出现在 AI 列表里**，SQL 级）；
 * ② 只读对话的映射；③ 接管必须走 {@link KfTransferService}（不另起一条转人工链路）。</p>
 */
class KfSessionAdminServiceTest {

    private KfSessionRemoteMapper remoteMapper;
    private SessionMessageMapper messageMapper;
    private KfOutboxMapper outboxMapper;
    private KfTransferService transferService;
    private KfSessionAdminService service;
    private com.migao.admin.mapper.AgentSessionMapper agentSessionMapper;

    @BeforeEach
    void setUp() {
        remoteMapper = mock(KfSessionRemoteMapper.class);
        messageMapper = mock(SessionMessageMapper.class);
        outboxMapper = mock(KfOutboxMapper.class);
        transferService = mock(KfTransferService.class);
        agentSessionMapper = mock(com.migao.admin.mapper.AgentSessionMapper.class);
        service = new KfSessionAdminService(remoteMapper, messageMapper, outboxMapper, transferService,
                new ObjectMapper(), agentSessionMapper);
    }

    @Test
    @DisplayName("列表口径：SQL 必须排除「已有等待/进行中人工会话」的段")
    void aiListExcludesHumanSessions() throws Exception {
        Select select = KfSessionRemoteMapper.class
                .getMethod("selectAiHandled", Long.class, int.class)
                .getAnnotation(Select.class);
        String sql = String.join(" ", select.value());

        assertThat(sql).contains("NOT EXISTS");
        assertThat(sql).contains("agent_sessions");
        assertThat(sql).contains("status IN ('waiting','active')");
        assertThat(sql).contains("closed_at IS NULL");
        assertThat(sql).contains("r.tenant_id = #{tenantId}");
    }

    @Test
    @DisplayName("列表：limit 被夹到 1..200（不吃任意大值）")
    void listClampsLimit() {
        when(remoteMapper.selectAiHandled(any(), any(Integer.class))).thenReturn(List.of());
        service.listAi(46L, 10_000);
        ArgumentCaptor<Integer> cap = ArgumentCaptor.forClass(Integer.class);
        verify(remoteMapper).selectAiHandled(eq(46L), cap.capture());
        assertThat(cap.getValue()).isEqualTo(200);
    }

    @Test
    @DisplayName("只读对话：role / content / createdAt 原样映射")
    void messagesMap() {
        when(messageMapper.selectList(any())).thenReturn(List.of(
                SessionMessage.builder().role("user").content("在吗").createdAt(OffsetDateTime.now()).build(),
                SessionMessage.builder().role("assistant").content("在的～").createdAt(OffsetDateTime.now()).build()));

        List<KfSessionMessageView> rows = service.messages(46L, "s1", 100);

        assertThat(rows).extracting(KfSessionMessageView::role).containsExactly("user", "assistant");
        assertThat(rows).extracting(KfSessionMessageView::content).containsExactly("在吗", "在的～");
    }

    @Test
    @DisplayName("只读对话要把 AI 那半边拼回来：顾客在 session_messages、AI 只在 kf_outbox（issue #9418）")
    void messagesMergeAssistantReplies() {
        when(messageMapper.selectList(any())).thenReturn(List.of(
                SessionMessage.builder().role("user").content("有哪些商品")
                        .createdAt(OffsetDateTime.parse("2026-11-30T09:11:00Z")).build()));
        when(outboxMapper.selectAcceptedBySession(46L, "s1")).thenReturn(List.of(
                KfOutbox.builder().sessionId("s1").status("accepted")
                        .parts("[{\"type\":\"text\",\"content\":\"**窗帘布帘** 有货\"}]")
                        .createdAt(OffsetDateTime.parse("2026-11-30T09:11:05Z")).build()));

        List<KfSessionMessageView> rows = service.messages(46L, "s1", 100);

        assertThat(rows).extracting(KfSessionMessageView::role).containsExactly("user", "assistant");
        // 展示侧过纯文本归一（#9412 同款）：库里 parts 是发送前原文
        assertThat(rows.get(1).content()).isEqualTo("窗帘布帘 有货");
    }

    @Test
    @DisplayName("接管：走 KfTransferService（与顾客「转人工」同一条链路）")
    void takeoverDelegates() {
        when(transferService.transferToHuman(46L, "s1", "坐席在在线接待工作台接管")).thenReturn("as-1");

        assertThat(service.takeover(46L, "s1")).isEqualTo("as-1");
    }

    @Test
    @DisplayName("交还智能客服：切回 state=1 并把在接待中的人工会话标 ended（issue #9436）")
    void returnToAiEndsHumanSessions() {
        when(transferService.returnToAi(1L, "s1")).thenReturn(java.util.Map.of("stateBefore", 2));
        when(agentSessionMapper.selectList(any())).thenReturn(java.util.List.of(
                com.migao.admin.entity.AgentSession.builder().id("as-1").status("active").build()));

        java.util.Map<String, Object> out = service.returnToAi(1L, "s1");

        verify(transferService).returnToAi(1L, "s1");
        ArgumentCaptor<com.migao.admin.entity.AgentSession> cap =
                ArgumentCaptor.forClass(com.migao.admin.entity.AgentSession.class);
        verify(agentSessionMapper).updateById(cap.capture());
        assertThat(cap.getValue().getStatus()).isEqualTo("ended");
        assertThat(out.get("endedHumanSessions")).isEqualTo(1);
    }

    @Test
    @DisplayName("救援失败要把企微错码回给调用方（不许只回 500，issue #9440）")
    void returnToAiSurfacesFailure() {
        when(transferService.returnToAi(1L, "s1"))
                .thenThrow(new com.migao.admin.service.kf.KfApiException(95011, "缺少接待人员"));

        java.util.Map<String, Object> out = service.returnToAi(1L, "s1");

        assertThat(out.get("ok")).isEqualTo(false);
        assertThat(String.valueOf(out.get("error"))).contains("95011");
    }
}
