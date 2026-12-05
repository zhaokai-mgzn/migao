// case_ids: KF-058
package com.migao.admin.service.kf;

import com.migao.admin.dto.CreateNotificationRequest;
import com.migao.admin.entity.AgentEmployee;
import com.migao.admin.entity.AgentSession;
import com.migao.admin.mapper.AgentEmployeeMapper;
import com.migao.admin.mapper.AgentSessionMapper;
import com.migao.admin.service.AgentSessionService;
import com.migao.admin.service.NotificationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 转人工后的「按负载分配在线坐席 + 站内信」（issue #9604）。
 *
 * <p>判的是**行为**：选谁（负载最低、满额跳过）、怎么落库（复用 assignSession 的并发/额度闸）、
 * 通知发给谁（坐席 user_id）+ 点开去哪（工作台）+ 重试幂等；以及两条 fail-soft
 * （分配失败不通知、通知失败不回滚分配）—— 这两条决定「转人工会不会 500」。</p>
 */
class KfAutoAssignServiceTest {

    private AgentEmployeeMapper agentEmployeeMapper;
    private AgentSessionMapper agentSessionMapper;
    private AgentSessionService agentSessionService;
    private NotificationService notificationService;
    private KfAutoAssignService service;

    private static final Long TENANT = 1L;

    @BeforeEach
    void setUp() {
        agentEmployeeMapper = mock(AgentEmployeeMapper.class);
        agentSessionMapper = mock(AgentSessionMapper.class);
        agentSessionService = mock(AgentSessionService.class);
        notificationService = mock(NotificationService.class);
        service = new KfAutoAssignService(
                agentEmployeeMapper, agentSessionMapper, agentSessionService, notificationService);
    }

    private static AgentEmployee employee(String id, String userId, String status, Integer max) {
        return AgentEmployee.builder()
                .id(id).tenantId(TENANT).userId(userId).name("坐席-" + id)
                .status(status).maxConcurrentSessions(max).build();
    }

    private static AgentSession waitingSession() {
        return AgentSession.builder()
                .id("s-1").tenantId(TENANT).status("waiting")
                .reason("客户要人工").build();
    }

    @Test
    @DisplayName("选负载最低的在线坐席：分配 + 站内信（收件人=坐席 user_id、落地页=工作台、幂等键=会话）")
    void picksLeastLoadedSeatAndNotifies() {
        when(agentEmployeeMapper.selectList(any())).thenReturn(List.of(
                employee("emp-a", "user-a", AgentEmployee.STATUS_ONLINE, 5),
                employee("emp-b", "user-b", AgentEmployee.STATUS_ONLINE, 5)));
        when(agentSessionMapper.countActiveSessions("emp-a", TENANT)).thenReturn(2);
        when(agentSessionMapper.countActiveSessions("emp-b", TENANT)).thenReturn(0);

        AgentEmployee chosen = service.assignToOnlineSeat(waitingSession());

        assertThat(chosen).isNotNull();
        assertThat(chosen.getId()).isEqualTo("emp-b");
        // 写路径复用 assignSession（#6962 的会话/额度并发闸），不新开一条绕闸路径
        verify(agentSessionService).assignSession("s-1", "emp-b");

        ArgumentCaptor<CreateNotificationRequest> captor = ArgumentCaptor.forClass(CreateNotificationRequest.class);
        verify(notificationService).createNotification(eq(TENANT), captor.capture(), eq("kf-auto-assign:s-1"));
        CreateNotificationRequest sent = captor.getValue();
        assertThat(sent.getRecipientId()).isEqualTo("user-b");
        assertThat(sent.getRecipientType()).isEqualTo("user");
        assertThat(sent.getChannel()).isEqualTo("internal");
        assertThat(sent.getTitle()).isEqualTo("新的转人工会话");
        assertThat(sent.getTargetPath()).isEqualTo("/agent-workspace/human-sessions");
        assertThat(sent.getContent()).contains("客户要人工");
    }

    @Test
    @DisplayName("满额坐席被跳过（active >= max_concurrent ⇒ 不选它）")
    void skipsFullSeat() {
        when(agentEmployeeMapper.selectList(any())).thenReturn(List.of(
                employee("emp-a", "user-a", AgentEmployee.STATUS_ONLINE, 2),
                employee("emp-b", "user-b", AgentEmployee.STATUS_ONLINE, 5)));
        when(agentSessionMapper.countActiveSessions("emp-a", TENANT)).thenReturn(2);
        when(agentSessionMapper.countActiveSessions("emp-b", TENANT)).thenReturn(3);

        AgentEmployee chosen = service.assignToOnlineSeat(waitingSession());

        assertThat(chosen).isNotNull();
        assertThat(chosen.getId()).isEqualTo("emp-b");
        verify(agentSessionService).assignSession("s-1", "emp-b");
    }

    @Test
    @DisplayName("无人在线 ⇒ 不分配、不通知（会话留在待接待，不伪造接待人）")
    void noSeatOnlineLeavesWaiting() {
        when(agentEmployeeMapper.selectList(any())).thenReturn(List.of());

        AgentEmployee chosen = service.assignToOnlineSeat(waitingSession());

        assertThat(chosen).isNull();
        verifyNoInteractions(agentSessionService);
        verifyNoInteractions(notificationService);
    }

    @Test
    @DisplayName("在线坐席全部满额 ⇒ 不分配、不通知")
    void allSeatsFullLeavesWaiting() {
        when(agentEmployeeMapper.selectList(any())).thenReturn(List.of(
                employee("emp-a", "user-a", AgentEmployee.STATUS_ONLINE, 1)));
        when(agentSessionMapper.countActiveSessions("emp-a", TENANT)).thenReturn(1);

        AgentEmployee chosen = service.assignToOnlineSeat(waitingSession());

        assertThat(chosen).isNull();
        verifyNoInteractions(agentSessionService);
        verifyNoInteractions(notificationService);
    }

    @Test
    @DisplayName("分配失败（被抢先 / 额度边缘 / 状态已变）⇒ 不通知，且不把异常抛回主流程")
    void assignFailureDoesNotNotifyAndDoesNotThrow() {
        when(agentEmployeeMapper.selectList(any())).thenReturn(List.of(
                employee("emp-a", "user-a", AgentEmployee.STATUS_ONLINE, 5)));
        when(agentSessionMapper.countActiveSessions("emp-a", TENANT)).thenReturn(0);
        doThrow(new IllegalStateException("会话可能已被另一位客服接手"))
                .when(agentSessionService).assignSession("s-1", "emp-a");

        assertThatCode(() -> assertThat(service.assignToOnlineSeat(waitingSession())).isNull())
                .doesNotThrowAnyException();
        verify(notificationService, never()).createNotification(anyLong(), any(), anyString());
    }

    @Test
    @DisplayName("站内信失败 ⇒ 分配仍生效、不抛出（fail-soft：顾客要的是人工，不是 500）")
    void notifyFailureDoesNotRollbackAssign() {
        when(agentEmployeeMapper.selectList(any())).thenReturn(List.of(
                employee("emp-a", "user-a", AgentEmployee.STATUS_ONLINE, 5)));
        when(agentSessionMapper.countActiveSessions("emp-a", TENANT)).thenReturn(0);
        doThrow(new IllegalStateException("notifications 写入失败"))
                .when(notificationService).createNotification(anyLong(), any(), anyString());

        assertThatCode(() -> assertThat(service.assignToOnlineSeat(waitingSession())).isNotNull())
                .doesNotThrowAnyException();
        verify(agentSessionService).assignSession("s-1", "emp-a");
    }

    @Test
    @DisplayName("坐席没有 user_id ⇒ 仍然分配，但不发一条没有收件人的站内信")
    void seatWithoutUserIdIsAssignedButNotNotified() {
        when(agentEmployeeMapper.selectList(any())).thenReturn(List.of(
                employee("emp-a", null, AgentEmployee.STATUS_ONLINE, 5)));
        when(agentSessionMapper.countActiveSessions("emp-a", TENANT)).thenReturn(0);

        AgentEmployee chosen = service.assignToOnlineSeat(waitingSession());

        assertThat(chosen).isNotNull();
        verify(agentSessionService).assignSession("s-1", "emp-a");
        verifyNoInteractions(notificationService);
    }
}
