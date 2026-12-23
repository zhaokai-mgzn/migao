// case_ids: OR-079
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
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 确认收款同时记录收款方式（issue #10357）：
 * 非法方式不得进入已收款态；合法方式与确认收款同事务落库，并同步到本次确认收款生成的资金流水。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("确认收款 + 收款方式（issue #10357）")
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
    @DisplayName("🔴 确认收款：先校验 / 归一，再走既有确认收款，最后落订单收款方式 + 资金流水支付方式")
    void confirmPaymentPersistsMethod() {
        orderPaymentService.confirmPayment("order-1", "bank_transfer", " 郑州银行 ");

        verify(orderLifecycleService).confirmPayment("order-1");
        ArgumentCaptor<LambdaUpdateWrapper<Order>> orderCaptor =
                ArgumentCaptor.forClass(LambdaUpdateWrapper.class);
        verify(orderMapper).update(isNull(), orderCaptor.capture());
        assertThat(orderCaptor.getValue().getSqlSet())
                .contains("payment_method", "payment_method_remark");
        assertThat(orderCaptor.getValue().getParamNameValuePairs().values())
                .contains("bank_transfer", "郑州银行");

        ArgumentCaptor<LambdaUpdateWrapper<FinanceTransaction>> txnCaptor =
                ArgumentCaptor.forClass(LambdaUpdateWrapper.class);
        verify(financeTransactionMapper).update(isNull(), txnCaptor.capture());
        assertThat(txnCaptor.getValue().getSqlSet()).contains("payment_method");
        assertThat(txnCaptor.getValue().getParamNameValuePairs().values()).contains("bank_transfer");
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
    @DisplayName("未传收款方式 ⇒ 原确认收款行为不变，不写订单与流水")
    void omittedMethodKeepsOldBehavior() {
        orderPaymentService.confirmPayment("order-1", null, null);

        verify(orderLifecycleService).confirmPayment("order-1");
        verify(orderMapper, never()).update(isNull(), any());
        verify(financeTransactionMapper, never()).update(isNull(), any());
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
