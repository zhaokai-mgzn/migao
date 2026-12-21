// case_ids: OR-079
package com.migao.admin.service;

import com.migao.admin.exception.BusinessException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 订单收款方式词表（issue #10357）：复用财务支付方式五个值；银行 / 其他可带备注；非法值 422。
 * 归一实现点唯一 = {@link OrderPaymentMethod#normalize(String, String)}。
 */
@DisplayName("订单收款方式词表（issue #10357）")
class OrderPaymentMethodTest {

    @Test
    @DisplayName("五个财务支付方式都被接受；非银行/其他时备注一律丢弃")
    void presetValuesAreAccepted() {
        assertThat(OrderPaymentMethod.normalize("wechat", "ignored"))
                .isEqualTo(new OrderPaymentMethod.Value("wechat", null));
        assertThat(OrderPaymentMethod.normalize("alipay", null))
                .isEqualTo(new OrderPaymentMethod.Value("alipay", null));
        assertThat(OrderPaymentMethod.normalize("cash", null))
                .isEqualTo(new OrderPaymentMethod.Value("cash", null));
        assertThat(OrderPaymentMethod.normalize("bank_transfer", " 招商银行 "))
                .isEqualTo(new OrderPaymentMethod.Value("bank_transfer", "招商银行"));
        assertThat(OrderPaymentMethod.normalize(" other ", " 承兑汇票 "))
                .isEqualTo(new OrderPaymentMethod.Value("other", "承兑汇票"));
    }

    @Test
    @DisplayName("空 / 空白 = 未采集（NULL），不猜默认值")
    void blankMeansNotCollected() {
        assertThat(OrderPaymentMethod.normalize(null, "x"))
                .isEqualTo(new OrderPaymentMethod.Value(null, null));
        assertThat(OrderPaymentMethod.normalize("  ", "x"))
                .isEqualTo(new OrderPaymentMethod.Value(null, null));
    }

    @Test
    @DisplayName("银行 / 其他备注可空；超过 64 字 ⇒ 422")
    void remarkIsOptionalButBounded() {
        assertThat(OrderPaymentMethod.normalize("other", null))
                .isEqualTo(new OrderPaymentMethod.Value("other", null));
        assertThat(OrderPaymentMethod.normalize("bank_transfer", "   "))
                .isEqualTo(new OrderPaymentMethod.Value("bank_transfer", null));
        assertThatThrownBy(() -> OrderPaymentMethod.normalize("bank_transfer", "长".repeat(65)))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("64");
    }

    @Test
    @DisplayName("未登记的值 ⇒ 422（不静默落库）")
    void unknownValueIsRejected() {
        assertThatThrownBy(() -> OrderPaymentMethod.normalize("logistics_collect", null))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("收款方式");
    }
}
