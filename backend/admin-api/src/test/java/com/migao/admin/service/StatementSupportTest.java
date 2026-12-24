// case_ids: FN-008

package com.migao.admin.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.OffsetDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/** 账单对账归一化/时间/金额工具（issue #10479）。 */
@DisplayName("StatementSupport")
class StatementSupportTest {

    @Test
    @DisplayName("付款名称去空白/标点/公司后缀，账号去分隔符后只存指纹与尾号")
    void normalizesNameAndAccount() {
        assertThat(StatementSupport.normalizeName(" 郑州某某商贸有限公司 ")).isEqualTo("郑州某某商贸");
        assertThat(StatementSupport.normalizeAccount("6222 0202-0000 1234")).isEqualTo("6222020200001234");
        assertThat(StatementSupport.maskAccount("6222 0202-0000 1234")).isEqualTo("****1234");
        assertThat(StatementSupport.hashAccount("6222 0202-0000 1234")).hasSize(64);
    }

    @Test
    @DisplayName("时间支持日期/日期时间/带偏移；金额去掉货币符号")
    void parsesTimeAndAmount() {
        assertThat(StatementSupport.parseTime("2026-12-24 10:30:00")).isNotNull();
        assertThat(StatementSupport.parseTime("2026-12-24")).isNotNull();
        assertThat(StatementSupport.parseTime("2026-12-24T10:30:00+08:00")).isNotNull();
        assertThat(StatementSupport.parseTime("不是时间")).isNull();
        assertThat(StatementSupport.parseAmount("¥1,234.50")).isEqualByComparingTo("1234.50");
    }

    @Test
    @DisplayName("默认窗口按流水时间前后 7 天；渠道映射到既有收款方式")
    void windowAndChannelMapping() {
        OffsetDateTime stmt = OffsetDateTime.parse("2026-12-24T10:00:00+08:00");
        assertThat(StatementSupport.withinDefaultWindow(stmt.minusDays(7), stmt)).isTrue();
        assertThat(StatementSupport.withinDefaultWindow(stmt.minusDays(8), stmt)).isFalse();
        assertThat(StatementSupport.paymentMethodOfChannel("wechat")).isEqualTo("wechat");
        assertThat(StatementSupport.paymentMethodOfChannel("alipay")).isEqualTo("alipay");
        assertThat(StatementSupport.paymentMethodOfChannel("bank")).isEqualTo("bank_transfer");
        assertThat(StatementSupport.exactAmount(new BigDecimal("100.00"), new BigDecimal("100.004"))).isTrue();
    }
}
