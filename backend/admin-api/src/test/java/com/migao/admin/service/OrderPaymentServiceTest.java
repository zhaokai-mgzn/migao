// case_ids: OR-079, OR-084
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.dto.OrderPaymentMethodOption;
import com.migao.admin.entity.FinanceTransaction;
import com.migao.admin.entity.Order;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.FinanceTransactionMapper;
import com.migao.admin.mapper.OrderMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 确认收款 + 收款方式（issue #10357 / #10465）：
 * 非法方式不得进入已收款态；本次传了方式 ⇒ 先落订单再确认收款（本次收入流水读订单现值）；
 * 未传 ⇒ 继承订单已有方式；不再回头批量改该单的历史流水。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("确认收款 + 收款方式（issue #10357 / #10465）")
class OrderPaymentServiceTest {

    @Mock private OrderMapper orderMapper;
    @Mock private FinanceTransactionMapper financeTransactionMapper;
    @Mock private OrderLifecycleService orderLifecycleService;

    @InjectMocks
    private OrderPaymentService orderPaymentService;

    @BeforeEach
    void initLambdaCache() {
        // LambdaUpdateWrapper 的列名解析需要实体元数据（与 OrderContentEditTest 同款夹具）
        MybatisConfiguration conf = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(conf, "");
        TableInfoHelper.initTableInfo(assistant, Order.class);
        TableInfoHelper.initTableInfo(assistant, FinanceTransaction.class);
    }

    @Test
    @DisplayName("🔴 本次传了方式：先归一、落订单，再确认收款；不批量改历史流水")
    void confirmPaymentPersistsMethod() {
        when(orderMapper.selectById("order-1")).thenReturn(
                Order.builder().id("order-1").status("pending").paymentMethod("wechat").build());

        orderPaymentService.confirmPayment("order-1", "bank_transfer", " 郑州银行 ");

        InOrder order = inOrder(orderMapper, orderLifecycleService);
        ArgumentCaptor<LambdaUpdateWrapper<Order>> orderCaptor =
                ArgumentCaptor.forClass(LambdaUpdateWrapper.class);
        order.verify(orderMapper).update(isNull(), orderCaptor.capture());
        order.verify(orderLifecycleService).confirmPayment("order-1");
        assertThat(orderCaptor.getValue().getSqlSet())
                .contains("payment_method", "payment_method_remark");
        assertThat(orderCaptor.getValue().getParamNameValuePairs().values())
                .contains("bank_transfer", "郑州银行");
        verifyNoInteractions(financeTransactionMapper);
    }

    @Test
    @DisplayName("非法收款方式 ⇒ 422，且确认收款与写库都不发生")
    void invalidMethodStopsBeforeConfirm() {
        assertThatThrownBy(() -> orderPaymentService.confirmPayment("order-1", "unknown", null))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("收款方式");

        verifyNoInteractions(orderLifecycleService, orderMapper, financeTransactionMapper);
    }

    @Test
    @DisplayName("#10465 未传方式 ⇒ 沿用订单已有收款方式，不重写订单、不碰历史流水")
    void omittedMethodInheritsOrderValue() {
        when(orderMapper.selectById("order-1")).thenReturn(
                Order.builder().id("order-1").status("pending")
                        .paymentMethod("bank_transfer").paymentMethodRemark("郑州银行").build());

        orderPaymentService.confirmPayment("order-1", null, null);

        verify(orderLifecycleService).confirmPayment("order-1");
        verify(orderMapper, never()).update(isNull(), any());
        verifyNoInteractions(financeTransactionMapper);
    }

    @Test
    @DisplayName("#10465 空串同未传（确认弹窗选「未指定」不清掉订单已有方式）")
    void emptyMethodInheritsOrderValue() {
        when(orderMapper.selectById("order-1")).thenReturn(
                Order.builder().id("order-1").status("pending").paymentMethod("cash").build());

        orderPaymentService.confirmPayment("order-1", "", null);

        verify(orderLifecycleService).confirmPayment("order-1");
        verify(orderMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("历史候选：去重并保留「银行转账 + 郑州银行」，未知历史值不返回")
    void historyOptionsAreDedupedAndFiltered() {
        Order bank = Order.builder().paymentMethod("bank_transfer").paymentMethodRemark("郑州银行").build();
        Order duplicate = Order.builder().paymentMethod("bank_transfer").paymentMethodRemark("郑州银行").build();
        Order unknown = Order.builder().paymentMethod("legacy_unknown").build();
        when(orderMapper.selectPaymentMethodHistory(7L)).thenReturn(List.of(bank, duplicate, unknown));

        assertThat(orderPaymentService.listHistoryOptions(7L))
                .containsExactly(new OrderPaymentMethodOption("bank_transfer", "郑州银行"));
    }
}
