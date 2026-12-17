// case_ids: APP-001
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.entity.Approval;
import com.migao.admin.entity.Order;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.ApprovalMapper;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 破坏性动作的审批闸门（issue #10027，承接 #10023 的 R2）。
 *
 * <p>三件事各有一格红证：</p>
 * <ol>
 *   <li><b>没批就不许动</b>：退款 / 删单在没有已通过审批时 ⇒ 409，且订单**一个字段都不改**；</li>
 *   <li><b>批了才放行</b>：同一路径在有审批时照常成功；</li>
 *   <li><b>裁决权收口</b>：退款 / 删单的审批只有企业管理员能裁决（`finance:create` 不够）。</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("破坏性动作审批闸门：退款 / 删单必须先有管理员审批")
class DestructiveApprovalGateTest {

    @Mock
    private OrderMapper orderMapper;
    @Mock
    private OrderItemMapper orderItemMapper;
    @Mock
    private ProcessingOrderMapper processingOrderMapper;
    @Mock
    private OrderFeeSupport orderFeeSupport;
    @Mock
    private ApprovalService approvalService;
    @Mock
    private ApprovalMapper approvalMapper;

    @InjectMocks
    private OrderLifecycleService lifecycleService;
    @InjectMocks
    private OrderEntityWriteService entityWriteService;

    private ApprovalService approvalDecisions;

    @BeforeEach
    void init() {
        MybatisConfiguration configuration = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(configuration, "");
        TableInfoHelper.initTableInfo(assistant, Order.class);
        TableInfoHelper.initTableInfo(assistant, Approval.class);
        approvalDecisions = new ApprovalService(approvalMapper);
    }

    private Order order(String status) {
        return Order.builder()
                .id("o-1")
                .tenantId(1L)
                .orderNo("SO-10027")
                .status(status)
                .actualAmount(new BigDecimal("100.00"))
                .build();
    }

    private void gateRejects() {
        when(approvalService.consumeOrThrow(anyString(), anyString(), any(), anyString(), anyString()))
                .thenThrow(BusinessException.conflict(
                        "退款需要企业管理员审批", "请先在「审批中心」提交申请，管理员通过后再执行。"));
    }

    @Test
    @DisplayName("退款：没有审批 ⇒ 409，且订单字段一个都不改")
    void refundWithoutApprovalIsRejected() {
        Order order = order("confirmed");
        when(orderMapper.selectById("o-1")).thenReturn(order);
        when(orderFeeSupport.effectiveActualAmount(order)).thenReturn(new BigDecimal("100.00"));
        gateRejects();

        assertThatThrownBy(() -> lifecycleService.refundOrder("o-1", null, "质量问题"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("审批");

        verify(orderMapper, never()).update(any(), any());
    }

    @Test
    @DisplayName("退款：有审批 ⇒ 照常落库（审批额 = 本次实际退款额）")
    void refundWithApprovalProceeds() {
        Order order = order("confirmed");
        when(orderMapper.selectById("o-1")).thenReturn(order);
        when(orderFeeSupport.effectiveActualAmount(order)).thenReturn(new BigDecimal("100.00"));
        when(approvalService.consumeOrThrow(anyString(), anyString(), any(), anyString(), anyString()))
                .thenReturn("ap-1");
        when(orderMapper.update(isNull(), any())).thenReturn(1);

        lifecycleService.refundOrder("o-1", null, "质量问题");

        verify(approvalService).consumeOrThrow(eq(Approval.TYPE_REFUND), eq("SO-10027"),
                eq(new BigDecimal("100.00")), eq("order:o-1"), eq("退款"));
        verify(orderMapper).update(isNull(), any());
    }

    @Test
    @DisplayName("删单：没有审批 ⇒ 409，且订单不被删除")
    void deleteWithoutApprovalIsRejected() {
        Order order = order("pending");
        when(orderMapper.selectById("o-1")).thenReturn(order);
        when(processingOrderMapper.selectActiveByOrderId("o-1", 1L)).thenReturn(null);
        gateRejects();

        assertThatThrownBy(() -> entityWriteService.deleteOrder("o-1"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("审批");

        verify(orderMapper, never()).deleteById(anyString());
    }

    @Test
    @DisplayName("删单：有审批 ⇒ 照常删除")
    void deleteWithApprovalProceeds() {
        Order order = order("pending");
        when(orderMapper.selectById("o-1")).thenReturn(order);
        when(processingOrderMapper.selectActiveByOrderId("o-1", 1L)).thenReturn(null);
        when(approvalService.consumeOrThrow(anyString(), anyString(), any(), anyString(), anyString()))
                .thenReturn("ap-2");
        when(orderMapper.deleteById("o-1")).thenReturn(1);
        when(orderItemMapper.selectList(any())).thenReturn(List.of());

        entityWriteService.deleteOrder("o-1");

        verify(approvalService).consumeOrThrow(eq(Approval.TYPE_ORDER_DELETE), eq("SO-10027"),
                isNull(), eq("order:o-1"), eq("删除订单"));
        verify(orderMapper).deleteById("o-1");
    }

    private Approval pending(String type) {
        return Approval.builder()
                .id("ap-9")
                .tenantId(1L)
                .objectType(type)
                .objectRef("SO-10027")
                .status(ApprovalState.PENDING)
                .requestedBy("u-applicant")
                .requestedByName("申请人")
                .build();
    }

    @Test
    @DisplayName("裁决权：退款 / 删单只能由企业管理员批（非管理员 ⇒ 403）")
    void nonAdminCannotDecideDestructiveTypes() {
        when(approvalMapper.selectById("ap-9")).thenReturn(pending(Approval.TYPE_REFUND));

        assertThatThrownBy(() -> approvalDecisions.decide("ap-9", true, "同意",
                new ApprovalService.Operator("u-finance", "财务", false)))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("企业管理员");
    }

    @Test
    @DisplayName("身份口径：裁决权判定只认企业岗位 admin —— 源码里不得再出现 super_admin")
    void approverRoleIsAdminOnly() throws Exception {
        String src = Files.readString(Path.of(
                "src/main/java/com/migao/admin/controller/ApprovalController.java"));
        // 注释里可以解释「企业侧没有 super_admin」；这里禁的是**把它写进判定**
        assertThat(src).doesNotContain("\"super_admin\".equals");
        assertThat(src).contains("\"admin\"::equals");
    }

    @Test
    @DisplayName("自批例外：管理员本人发起的退款，允许自己批（否则企业只有一名管理员时无人可批）")
    void adminCanSelfApproveDestructive() {
        Approval approval = pending(Approval.TYPE_REFUND); // requestedBy = u-applicant
        when(approvalMapper.selectById("ap-9")).thenReturn(approval);
        when(approvalMapper.update(isNull(), any())).thenReturn(1);

        approvalDecisions.decide("ap-9", true, "同意",
                new ApprovalService.Operator("u-applicant", "管理员", true));

        verify(approvalMapper).update(isNull(), any());
    }

    @Test
    @DisplayName("自批仍禁止：管理员给自己发起的**非破坏性**审批（改价 / 超授信 / 盘点差异）")
    void adminCannotSelfApproveNonDestructive() {
        Approval approval = pending(Approval.TYPE_PRICE_CHANGE);
        when(approvalMapper.selectById("ap-9")).thenReturn(approval);

        assertThatThrownBy(() -> approvalDecisions.decide("ap-9", true, "同意",
                new ApprovalService.Operator("u-applicant", "管理员", true)))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不能审批自己提交的申请");
    }

    @Test
    @DisplayName("裁决权：管理员可以批（其余类型沿用原审批权，不受影响）")
    void adminCanDecideDestructiveTypes() {
        Approval approval = pending(Approval.TYPE_ORDER_DELETE);
        when(approvalMapper.selectById("ap-9")).thenReturn(approval);
        when(approvalMapper.update(isNull(), any())).thenReturn(1);

        approvalDecisions.decide("ap-9", true, "同意",
                new ApprovalService.Operator("u-admin", "管理员", true));

        verify(approvalMapper).update(isNull(), any());
    }
}
