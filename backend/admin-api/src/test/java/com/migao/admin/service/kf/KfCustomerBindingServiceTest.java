// case_ids: KF-057
package com.migao.admin.service.kf;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.AgentSessionCustomerView;
import com.migao.admin.dto.KfCustomerCandidate;
import com.migao.admin.dto.KfCustomerCreateRequest;
import com.migao.admin.entity.AgentEmployee;
import com.migao.admin.entity.AgentSession;
import com.migao.admin.entity.CustomerProfile;
import com.migao.admin.entity.KfCustomerBinding;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.entity.Order;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.AgentEmployeeMapper;
import com.migao.admin.mapper.AgentSessionMapper;
import com.migao.admin.mapper.AfterSalesTicketMapper;
import com.migao.admin.mapper.CustomerProfileMapper;
import com.migao.admin.mapper.KfCustomerBindingMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.service.CustomerService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 企微顾客 ↔ 客户档案（issue #9574）。
 *
 * <p>口径：<b>新客户 = 没有客户档案</b>；绑定/新建后 stage=old；绑定要回填该身份下所有会话；
 * 已绑到别人的顾客不许改绑（必须显式解绑，P2）；负责人在线时待接待会话自动归他。</p>
 */
@ExtendWith(MockitoExtension.class)
class KfCustomerBindingServiceTest {

    @Mock private KfCustomerBindingMapper bindingMapper;
    @Mock private KfSessionRemoteMapper remoteMapper;
    @Mock private AgentSessionMapper agentSessionMapper;
    @Mock private CustomerProfileMapper customerProfileMapper;
    @Mock private AgentEmployeeMapper agentEmployeeMapper;
    @Mock private AfterSalesTicketMapper afterSalesTicketMapper;
    @Mock private OrderMapper orderMapper;
    @Mock private CustomerService customerService;

    private KfCustomerBindingService service;

    @BeforeEach
    void setUp() {
        service = new KfCustomerBindingService(bindingMapper, remoteMapper, agentSessionMapper,
                customerProfileMapper, agentEmployeeMapper, afterSalesTicketMapper, orderMapper, customerService);
        TenantContext.setTenantId(1L);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    @Test
    @DisplayName("没有客户档案 = 新客户（不伪造姓名/手机号）")
    void viewWithoutProfileIsNew() {
        stubSession();
        when(bindingMapper.selectIdentity(1L, "wk-1", "wm-1")).thenReturn(null);

        AgentSessionCustomerView view = service.view("s-1");

        assertThat(view.getStage()).isEqualTo("new");
        assertThat(view.getCustomerId()).isNull();
        assertThat(view.getRecentOrders()).isEmpty();
    }

    @Test
    @DisplayName("关联已有客户：回填该身份所有会话 + 返回老客户档案")
    void bindBackfillsAllSessions() {
        stubSession();
        CustomerProfile profile = profile("c-1", "赵小佩", "13800000000", 2);
        when(customerProfileMapper.selectById("c-1")).thenReturn(profile);
        when(bindingMapper.selectIdentity(1L, "wk-1", "wm-1"))
                .thenReturn(null)
                .thenReturn(bound("c-1"));
        when(agentSessionMapper.backfillCustomerIdByIdentity(1L, "wk-1", "wm-1", "c-1")).thenReturn(3);
        when(afterSalesTicketMapper.selectCount(any())).thenReturn(1L);
        when(orderMapper.selectRecentByPhone(1L, "13800000000", 3)).thenReturn(List.of(order()));

        AgentSessionCustomerView view = service.bind("s-1", "c-1");

        assertThat(view.getStage()).isEqualTo("old");
        assertThat(view.getName()).isEqualTo("赵小佩");
        assertThat(view.getTotalOrders()).isEqualTo(2);
        assertThat(view.getAfterSalesCount()).isEqualTo(1);
        assertThat(view.getRecentOrders()).hasSize(1);
        verify(agentSessionMapper).backfillCustomerIdByIdentity(1L, "wk-1", "wm-1", "c-1");
    }

    @Test
    @DisplayName("跨租户客户档案 ⇒ 404，不泄露存在性")
    void bindRejectsForeignCustomer() {
        stubSession();
        CustomerProfile foreign = profile("c-x", "别家", null, 0);
        foreign.setTenantId(2L);
        when(customerProfileMapper.selectById("c-x")).thenReturn(foreign);

        assertThatThrownBy(() -> service.bind("s-1", "c-x"))
                .isInstanceOf(BusinessException.class);
        verify(agentSessionMapper, never()).backfillCustomerIdByIdentity(anyLong(), any(), any(), any());
    }

    @Test
    @DisplayName("已绑到其他客户 ⇒ 拒绝改绑（P0 不做合并）")
    void bindRejectsRebind() {
        stubSession();
        when(customerProfileMapper.selectById("c-2")).thenReturn(profile("c-2", "新客户", null, 0));
        when(bindingMapper.selectIdentity(1L, "wk-1", "wm-1")).thenReturn(bound("c-1"));

        assertThatThrownBy(() -> service.bind("s-1", "c-2"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已关联其他客户");
    }

    @Test
    @DisplayName("新建客户档案并绑定：新客户一次操作变老客户")
    void createAndBind() {
        stubSession();
        CustomerProfile created = profile("c-new", "张女士", "13900000000", 0);
        when(customerService.createCustomer(any(CustomerProfile.class))).thenReturn(created);
        when(bindingMapper.selectIdentity(1L, "wk-1", "wm-1")).thenReturn(bound("c-new"));
        when(afterSalesTicketMapper.selectCount(any())).thenReturn(0L);
        when(orderMapper.selectRecentByPhone(eq(1L), eq("13900000000"), eq(3))).thenReturn(List.of());

        KfCustomerCreateRequest req = new KfCustomerCreateRequest();
        req.setName("张女士");
        req.setPhone("13900000000");
        AgentSessionCustomerView view = service.createAndBind("s-1", req);

        assertThat(view.getStage()).isEqualTo("old");
        assertThat(view.getCustomerId()).isEqualTo("c-new");
        verify(customerService).createCustomer(any(CustomerProfile.class));
        verify(agentSessionMapper).backfillCustomerIdByIdentity(1L, "wk-1", "wm-1", "c-new");
    }

    @Test
    @DisplayName("关联候选：关键词为空返回空；否则按手机号/姓名查同租户")
    void candidates() {
        stubSession();
        assertThat(service.candidates("s-1", " ")).isEmpty();
        when(customerProfileMapper.selectList(any())).thenReturn(List.of(profile("c-1", "赵小佩", "138", 1)));

        List<KfCustomerCandidate> out = service.candidates("s-1", "赵");
        assertThat(out).hasSize(1);
        assertThat(out.get(0).getCustomerId()).isEqualTo("c-1");
    }

    @Test
    @DisplayName("老客户有负责人在线 ⇒ 待接待会话自动归负责人（P1 路由）")
    void routesToOwner() {
        stubSession();
        CustomerProfile profile = profile("c-1", "赵小佩", "138", 1);
        profile.setOwnerUserId("u-owner");
        when(customerProfileMapper.selectById("c-1")).thenReturn(profile);
        when(bindingMapper.selectIdentity(1L, "wk-1", "wm-1")).thenReturn(null).thenReturn(bound("c-1"));
        when(agentEmployeeMapper.selectOne(any())).thenReturn(AgentEmployee.builder()
                .id("emp-1").name("小王").userId("u-owner").status("online").build());
        when(afterSalesTicketMapper.selectCount(any())).thenReturn(0L);
        when(orderMapper.selectRecentByPhone(anyLong(), any(), eq(3))).thenReturn(List.of());

        service.bind("s-1", "c-1");

        verify(agentSessionMapper).updateById(any(AgentSession.class));
    }

    private void stubSession() {
        AgentSession session = AgentSession.builder()
                .id("s-1").tenantId(1L).aiSessionId("ai-1").status("waiting").build();
        when(agentSessionMapper.selectById("s-1")).thenReturn(session);
        KfSessionRemote remote = new KfSessionRemote();
        remote.setSessionId("ai-1");
        remote.setOpenKfid("wk-1");
        remote.setExternalUserid("wm-1");
        when(remoteMapper.selectBySessionId("ai-1")).thenReturn(remote);
    }

    private CustomerProfile profile(String id, String name, String phone, int orders) {
        return CustomerProfile.builder()
                .id(id).tenantId(1L).wechatNickname(name).phone(phone)
                .totalOrders(orders).lastOrderAt(orders > 0 ? OffsetDateTime.now() : null)
                .build();
    }

    private KfCustomerBinding bound(String customerId) {
        return KfCustomerBinding.builder()
                .tenantId(1L).openKfid("wk-1").externalUserid("wm-1")
                .customerId(customerId).status("bound").boundAt(OffsetDateTime.now()).build();
    }

    private Order order() {
        return Order.builder()
                .orderNo("ORD-1").totalAmount(new BigDecimal("1200")).status("completed")
                .createdAt(OffsetDateTime.now()).build();
    }
}
