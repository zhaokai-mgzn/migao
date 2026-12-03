// case_ids: KF-054
package com.migao.admin.service;

import com.migao.admin.dto.AgentSeatView;
import com.migao.admin.entity.AgentEmployee;
import com.migao.admin.entity.User;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.AgentEmployeeMapper;
import com.migao.admin.mapper.AgentSessionMapper;
import com.migao.admin.mapper.UserMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * 坐席懒开通（issue #9567）。
 *
 * <p>为什么需要它：{@code agent_employees} 之前**没有任何写入路径** ⇒ 工作台的接待人、
 * 分配、监控全是死字段。这里判「首次访问建一行、第二次复用、状态可切、名字不泄露整串手机号」。</p>
 */
@ExtendWith(MockitoExtension.class)
class AgentSeatServiceTest {

    @Mock
    private AgentEmployeeMapper agentEmployeeMapper;

    @Mock
    private AgentSessionMapper agentSessionMapper;

    @Mock
    private UserMapper userMapper;

    @InjectMocks
    private AgentSeatService agentSeatService;

    @Test
    @DisplayName("首次访问 ⇒ 按 (tenant,user) 开通坐席：status=online、上限 5、名字取昵称")
    void ensureSeat_FirstVisit_CreatesOnlineSeat() {
        when(agentEmployeeMapper.selectOne(any())).thenReturn(null);
        User user = new User();
        user.setNickname("张敏");
        when(userMapper.selectById("u-1")).thenReturn(user);
        when(agentEmployeeMapper.insert(any(AgentEmployee.class))).thenReturn(1);
        when(agentSessionMapper.countActiveSessions(any(), eq(1L))).thenReturn(0);

        AgentSeatView view = agentSeatService.ensureSeat(1L, "u-1", "13800138000");

        assertThat(view.getName()).isEqualTo("张敏");
        assertThat(view.getStatus()).isEqualTo("online");
        assertThat(view.getMaxConcurrent()).isEqualTo(5);
        ArgumentCaptor<AgentEmployee> captor = ArgumentCaptor.forClass(AgentEmployee.class);
        verify(agentEmployeeMapper).insert(captor.capture());
        assertThat(captor.getValue().getTenantId()).isEqualTo(1L);
        assertThat(captor.getValue().getUserId()).isEqualTo("u-1");
        assertThat(captor.getValue().getStatus()).isEqualTo("online");
    }

    @Test
    @DisplayName("二次访问 ⇒ 复用已有坐席（不再插入），接待量按 active 会话数")
    void ensureSeat_SecondVisit_ReusesSeat() {
        AgentEmployee existing = AgentEmployee.builder()
                .id("seat-1")
                .tenantId(1L)
                .userId("u-1")
                .name("张敏")
                .status("busy")
                .maxConcurrentSessions(3)
                .build();
        when(agentEmployeeMapper.selectOne(any())).thenReturn(existing);
        when(agentSessionMapper.countActiveSessions("seat-1", 1L)).thenReturn(2);

        AgentSeatView view = agentSeatService.ensureSeat(1L, "u-1", "13800138000");

        assertThat(view.getId()).isEqualTo("seat-1");
        assertThat(view.getStatus()).isEqualTo("busy");
        assertThat(view.getActiveCount()).isEqualTo(2);
        assertThat(view.getMaxConcurrent()).isEqualTo(3);
        verify(agentEmployeeMapper, never()).insert(any(AgentEmployee.class));
    }

    @Test
    @DisplayName("没有昵称 ⇒ 只显示手机号尾号（不把整串手机号当坐席名）")
    void ensureSeat_FallsBackToPhoneTail() {
        when(agentEmployeeMapper.selectOne(any())).thenReturn(null);
        User user = new User();
        user.setPhone("13800138000");
        when(userMapper.selectById("u-1")).thenReturn(user);
        when(agentEmployeeMapper.insert(any(AgentEmployee.class))).thenReturn(1);
        when(agentSessionMapper.countActiveSessions(any(), eq(1L))).thenReturn(0);

        AgentSeatView view = agentSeatService.ensureSeat(1L, "u-1", "13900000000");

        assertThat(view.getName()).isEqualTo("客服 8000");
    }

    @Test
    @DisplayName("非法值班状态 ⇒ 校验错误（不是静默接受）")
    void updateStatus_RejectsUnknownStatus() {
        assertThatThrownBy(() -> agentSeatService.updateStatus(1L, "u-1", "13800138000", "sleeping"))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> assertThat(((BusinessException) ex).getCode()).isEqualTo("VALIDATION_ERROR"));
        verify(agentEmployeeMapper, never()).updateById(any(AgentEmployee.class));
    }

    @Test
    @DisplayName("切换值班状态 ⇒ 只更新 status 列，并把新状态回给前端")
    void updateStatus_UpdatesOnlyStatus() {
        AgentEmployee existing = AgentEmployee.builder()
                .id("seat-1")
                .tenantId(1L)
                .userId("u-1")
                .name("张敏")
                .status("online")
                .maxConcurrentSessions(5)
                .build();
        when(agentEmployeeMapper.selectOne(any())).thenReturn(existing);
        when(agentEmployeeMapper.updateById(any(AgentEmployee.class))).thenReturn(1);
        when(agentSessionMapper.countActiveSessions(any(), eq(1L))).thenReturn(1);

        AgentSeatView view = agentSeatService.updateStatus(1L, "u-1", "13800138000", "busy");

        assertThat(view.getStatus()).isEqualTo("busy");
        ArgumentCaptor<AgentEmployee> captor = ArgumentCaptor.forClass(AgentEmployee.class);
        verify(agentEmployeeMapper).updateById(captor.capture());
        assertThat(captor.getValue().getId()).isEqualTo("seat-1");
        assertThat(captor.getValue().getStatus()).isEqualTo("busy");
    }

    @Test
    @DisplayName("坐席列表 ⇒ 每个坐席带接待量与上限（转接选人要知道谁忙）")
    void listSeats_IncludesLoad() {
        when(agentEmployeeMapper.selectList(any())).thenReturn(List.of(
                AgentEmployee.builder().id("seat-1").tenantId(1L).name("张敏").status("online")
                        .maxConcurrentSessions(5).build(),
                AgentEmployee.builder().id("seat-2").tenantId(1L).name("李强").status("offline")
                        .maxConcurrentSessions(5).build()));
        when(agentSessionMapper.countActiveSessions("seat-1", 1L)).thenReturn(1);
        when(agentSessionMapper.countActiveSessions("seat-2", 1L)).thenReturn(0);

        List<AgentSeatView> seats = agentSeatService.listSeats(1L);

        assertThat(seats).hasSize(2);
        assertThat(seats.get(0).getName()).isEqualTo("张敏");
        assertThat(seats.get(0).getActiveCount()).isEqualTo(1);
        assertThat(seats.get(1).getStatus()).isEqualTo("offline");
    }

    @Test
    @DisplayName("缺少登录身份 ⇒ fail-closed（不建无主坐席）")
    void ensureSeat_WithoutIdentity_FailsClosed() {
        assertThatThrownBy(() -> agentSeatService.ensureSeat(1L, " ", "13800138000"))
                .isInstanceOf(BusinessException.class);
        verify(agentEmployeeMapper, never()).insert(any(AgentEmployee.class));
    }
}