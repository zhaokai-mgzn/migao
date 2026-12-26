// case_ids: FN-008

package com.migao.admin.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.StatementRecognizedRow;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 账单识别结果解析（issue #10479）。 */
@DisplayName("StatementRecognitionParser")
class StatementRecognitionParserTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    @DisplayName("rows JSON 字符串 → 逐行流水；账号脱敏；低置信度/缺字段给提示")
    void parsesRowsAndWarns() throws Exception {
        String raw = "[{\"transaction_time\":\"2026-12-24 10:30:00\",\"transaction_no\":\"TX-1\","
                + "\"amount\":\"100.00\",\"payer_name\":\"王老板\",\"payer_account\":\"6222020200001234\","
                + "\"summary\":\"订单 ORD-1\",\"confidence\":0.6}]";
        List<StatementRecognizedRow> rows = StatementRecognitionParser.parse(raw, objectMapper);
        assertThat(rows).hasSize(1);
        StatementRecognizedRow row = rows.get(0);
        assertThat(row.getTransactionNo()).isEqualTo("TX-1");
        assertThat(row.getPayerAccount()).isEqualTo("****1234");
        assertThat(row.isLowConfidence()).isTrue();
        assertThat(row.getWarnings()).anyMatch(w -> w.contains("把握不足"));
    }

    @Test
    @DisplayName("围栏 JSON 可解析；完全无法定位的行给出金额/时间/身份提示")
    void parsesFencedAndWarnsMissing() throws Exception {
        String raw = "```json\n[{\"partner\":\"x\"}]\n```";
        List<StatementRecognizedRow> rows = StatementRecognitionParser.parse(raw, objectMapper);
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).getWarnings()).anyMatch(w -> w.contains("金额未识别"));
        assertThat(rows.get(0).getWarnings()).anyMatch(w -> w.contains("交易时间未识别"));
    }
}
