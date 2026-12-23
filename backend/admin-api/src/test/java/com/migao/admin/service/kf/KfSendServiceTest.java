// case_ids: KF-015, KF-043
package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.entity.Session;
import com.migao.admin.mapper.KfOutboxMapper;
import com.migao.admin.mapper.KfSendBudgetMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import com.migao.admin.mapper.SessionMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class KfSendServiceTest {

    private SessionMapper sessionMapper;
    private KfSessionRemoteMapper remoteMapper;
    private KfSendBudgetMapper budgetMapper;
    private KfOutboxMapper outboxMapper;
    private KfStateRefresher stateRefresher;
    private KfSendService service;

    @BeforeEach
    void setUp() {
        sessionMapper = mock(SessionMapper.class);
        remoteMapper = mock(KfSessionRemoteMapper.class);
        budgetMapper = mock(KfSendBudgetMapper.class);
        outboxMapper = mock(KfOutboxMapper.class);
        stateRefresher = mock(KfStateRefresher.class);
        service = new KfSendService(sessionMapper, remoteMapper, budgetMapper, outboxMapper,
                new ObjectMapper(), stateRefresher);
    }

    @Test
    @DisplayName("正常入队：校验会话 → 扣预算 → outbox 一条")
    void enqueueOk() {
        when(sessionMapper.selectById("s1")).thenReturn(Session.builder()
                .id("s1").tenantId(1L).channel("wechat_kf").build());
        when(remoteMapper.selectBySessionId("s1"))
                .thenReturn(KfSessionRemote.builder().sessionId("s1").openKfid("wk").build());
        when(budgetMapper.tryConsume("s1", 1L)).thenReturn(1);

        String msgid = service.enqueueReply(1L, "s1", "你好");

        assertThat(msgid).hasSize(32);
        verify(outboxMapper).enqueue(eq(1L), eq("s1"), eq(msgid), anyString());
    }

    @Test
    @DisplayName("预算耗尽 ⇒ 429 语义异常，不写 outbox")
    void budgetExhausted() {
        when(sessionMapper.selectById("s1")).thenReturn(Session.builder()
                .id("s1").tenantId(1L).channel("wechat_kf").build());
        when(remoteMapper.selectBySessionId("s1"))
                .thenReturn(KfSessionRemote.builder().sessionId("s1").openKfid("wk").build());
        when(budgetMapper.tryConsume("s1", 1L)).thenReturn(0);

        assertThatThrownBy(() -> service.enqueueReply(1L, "s1", "你好"))
                .isInstanceOf(KfBudgetExhaustedException.class);
        verify(outboxMapper, never()).enqueue(anyLong(), anyString(), anyString(), anyString());
    }

    @Test
    @DisplayName("企微侧 2/3/4（排队等人工 / 由人工接待 / 已结束）⇒ **入队前**拒绝：不扣额度、不写 outbox（issue #9494）")
    void blockedByWecomState() {
        when(sessionMapper.selectById("s1")).thenReturn(Session.builder()
                .id("s1").tenantId(1L).channel("wechat_kf").build());
        KfSessionRemote remote = KfSessionRemote.builder().sessionId("s1").openKfid("wk").build();
        when(remoteMapper.selectBySessionId("s1")).thenReturn(remote);

        // 判据本体：本地想发，但企微说 3（由人工接待）⇒ 发出去必被拒（95018）
        when(stateRefresher.refresh(remote)).thenReturn(3);
        assertThatThrownBy(() -> service.enqueueReply(1L, "s1", "你好"))
                .isInstanceOf(KfStateBlockedException.class)
                .hasMessageContaining("企微那边的人工客服接待")
                .hasMessageContaining("结束本段");
        verify(budgetMapper, never()).tryConsume(anyString(), anyLong());
        verify(outboxMapper, never()).enqueue(anyLong(), anyString(), anyString(), anyString());

        // 2（排队等人工）同样拦，且文案说得清"在排队"
        when(stateRefresher.refresh(remote)).thenReturn(2);
        assertThatThrownBy(() -> service.enqueueReply(1L, "s1", "你好"))
                .isInstanceOf(KfStateBlockedException.class)
                .hasMessageContaining("排队等待人工接入");

        // 4（已结束）同样拦：本地 closed_at 可能还没补上（#9556），不能靠它兜底
        when(stateRefresher.refresh(remote)).thenReturn(4);
        assertThatThrownBy(() -> service.enqueueReply(1L, "s1", "你好"))
                .isInstanceOf(KfStateBlockedException.class)
                .hasMessageContaining("已结束");
        verify(budgetMapper, never()).tryConsume(anyString(), anyLong());
    }

    @Test
    @DisplayName("企微探测不可用 ⇒ 不拦（fail-open：不能因探测抖动把坐席挡死）")
    void stateProbeFailureDoesNotBlock() {
        when(sessionMapper.selectById("s1")).thenReturn(Session.builder()
                .id("s1").tenantId(1L).channel("wechat_kf").build());
        KfSessionRemote remote = KfSessionRemote.builder().sessionId("s1").openKfid("wk").state(1).build();
        when(remoteMapper.selectBySessionId("s1")).thenReturn(remote);
        when(stateRefresher.refresh(remote)).thenReturn(1);
        when(budgetMapper.tryConsume("s1", 1L)).thenReturn(1);

        assertThat(service.enqueueReply(1L, "s1", "你好")).hasSize(32);
        verify(outboxMapper).enqueue(eq(1L), eq("s1"), anyString(), anyString());
    }

    @Test
    @DisplayName("非微信客服会话 / 超 2048 字节 ⇒ 拒绝")
    void rejectsInvalid() {
        when(sessionMapper.selectById("s1")).thenReturn(Session.builder()
                .id("s1").tenantId(1L).channel("wechat_h5").build());
        assertThatThrownBy(() -> service.enqueueReply(1L, "s1", "你好"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.enqueueReply(1L, "s1", "x".repeat(2049)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("图片入队：与文本同一条链路（扣预算 + outbox parts 是 image）（issue #9628）")
    void enqueueImageConsumesBudgetAndWritesImagePart() throws Exception {
        when(sessionMapper.selectById("s1")).thenReturn(Session.builder()
                .id("s1").tenantId(1L).channel("wechat_kf").build());
        when(remoteMapper.selectBySessionId("s1")).thenReturn(KfSessionRemote.builder()
                .sessionId("s1").openKfid("wk").externalUserid("wm").build());
        when(budgetMapper.tryConsume("s1", 1L)).thenReturn(1);

        String msgid = service.enqueueImage(1L, "s1", "out/a.jpg");

        assertThat(msgid).hasSize(32);
        verify(budgetMapper).tryConsume("s1", 1L);
        org.mockito.ArgumentCaptor<String> parts = org.mockito.ArgumentCaptor.forClass(String.class);
        verify(outboxMapper).enqueue(eq(1L), eq("s1"), eq(msgid), parts.capture());
        assertThat(parts.getValue()).contains("\"type\":\"image\"").contains("out/a.jpg");
    }
}
