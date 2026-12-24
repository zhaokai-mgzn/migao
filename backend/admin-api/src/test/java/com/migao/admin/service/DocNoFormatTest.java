// case_ids: OR-001
package com.migao.admin.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

/** 单号压缩形态的唯一格式化入口（issue #10466）。 */
@DisplayName("DocNoFormat：yyMMdd-NNN（订单 yyMMdd-NNNN）")
class DocNoFormatTest {

    private static final LocalDate DAY = LocalDate.of(2026, 12, 24);

    @Test
    @DisplayName("前缀单号：前缀-yyMMdd-NNN（3 位当日序号）")
    void prefixedNoUsesTwoDigitYearAndThreeDigitSeq() {
        assertThat(DocNoFormat.prefix("JG", DAY)).isEqualTo("JG-261224-");
        assertThat(DocNoFormat.withSeq(DocNoFormat.prefix("JG", DAY), 1)).isEqualTo("JG-261224-001");
        assertThat(DocNoFormat.withSeq(DocNoFormat.prefix("PC", DAY), 42)).isEqualTo("PC-261224-042");
        assertThat(DocNoFormat.withSeq(DocNoFormat.prefix("FIN", DAY), 7)).isEqualTo("FIN-261224-007");
    }

    @Test
    @DisplayName("超过 999 自然变 4 位（不截断、不回绕到 000）")
    void seqOver999GrowsToFourDigits() {
        assertThat(DocNoFormat.withSeq("JG-261224-", 1000)).isEqualTo("JG-261224-1000");
        assertThat(DocNoFormat.withSeq("JG-261224-", 999)).isEqualTo("JG-261224-999");
    }

    @Test
    @DisplayName("订单号：yyMMdd-NNNN（4 位当日序号，不设 10000 回绕）")
    void orderNoUsesCompactDateAndFourDigitSeq() {
        assertThat(DocNoFormat.order(DAY, 42)).isEqualTo("261224-0042");
        assertThat(DocNoFormat.order(DAY, 10000)).isEqualTo("261224-10000");
    }

    @Test
    @DisplayName("计数器桶：类型|租户（全局单号为 G）|yyMMdd")
    void bucketEncodesTenantScopeAndDay() {
        assertThat(DocNoFormat.bucket("RG", 7L, DAY)).isEqualTo("RG|7|261224");
        assertThat(DocNoFormat.bucket("ORDER", null, DAY)).isEqualTo("ORDER|G|261224");
    }
}
