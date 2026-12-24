package com.migao.admin.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.StatementRecognizedRow;
import com.migao.admin.dto.StatementRowRequest;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 账单识别结果解析与原始行 JSON（issue #10479）。 */
final class StatementRecognitionParser {

    private static final int MAX_ROWS = 200;

    private StatementRecognitionParser() {
    }

    static List<StatementRecognizedRow> parse(String raw, ObjectMapper objectMapper) throws Exception {
        String cleaned = raw.trim();
        if (cleaned.startsWith("```")) {
            cleaned = cleaned.replaceFirst("^```(?:json)?", "").replaceFirst("```$", "").trim();
        }
        JsonNode root = objectMapper.readTree(cleaned);
        JsonNode array = root.isArray() ? root : root.path("rows");
        if (!array.isArray()) {
            return List.of();
        }
        List<StatementRecognizedRow> rows = new ArrayList<>();
        for (JsonNode node : array) {
            if (rows.size() >= MAX_ROWS) {
                break;
            }
            if (!node.isObject()) {
                continue;
            }
            BigDecimal amount = amountOf(node.get("amount"));
            String time = textOf(node, "transaction_time", "transactionTime", "time");
            String txnNo = textOf(node, "transaction_no", "transactionNo");
            String payerName = textOf(node, "payer_name", "payerName");
            String payerAccount = textOf(node, "payer_account", "payerAccount");
            String payerAccountHash = StatementSupport.hashAccount(payerAccount);
            String summary = textOf(node, "summary", "remark", "memo");
            String direction = StatementSupport.normalizeDirection(textOf(node, "direction", "type"));
            Double confidence = confidenceOf(node.get("confidence"));
            List<String> warnings = new ArrayList<>();
            if (amount == null || amount.compareTo(BigDecimal.ZERO) <= 0) {
                warnings.add("金额未识别，请手工填写");
            }
            if (StatementSupport.parseTime(time) == null) {
                warnings.add("交易时间未识别，无法自动匹配");
            }
            if (txnNo == null && payerName == null) {
                warnings.add("缺少交易号和付款人，只能人工认领");
            }
            if ("expense".equals(direction)) {
                warnings.add("支出流水不参与收款匹配");
            }
            boolean low = confidence == null || confidence < 0.85;
            if (low) {
                warnings.add("识别把握不足，请重点核对");
            }
            rows.add(StatementRecognizedRow.builder()
                    .transactionTime(time)
                    .transactionNo(txnNo)
                    .amount(amount)
                    .direction(direction)
                    .payerName(payerName)
                    .payerAccount(StatementSupport.maskAccount(payerAccount))
                    .payerAccountHash(payerAccountHash)
                    .summary(summary)
                    .confidence(confidence)
                    .lowConfidence(low)
                    .warnings(warnings)
                    .build());
        }
        return rows;
    }

    static Map<String, Object> rawJsonOf(StatementRowRequest row) {
        Map<String, Object> raw = new LinkedHashMap<>();
        raw.put("transactionTime", row.getTransactionTime());
        raw.put("transactionNo", row.getTransactionNo());
        raw.put("amount", row.getAmount());
        raw.put("direction", row.getDirection());
        raw.put("payerName", row.getPayerName());
        raw.put("payerAccount", StatementSupport.maskAccount(row.getPayerAccount()));
        raw.put("payerAccountHash", row.getPayerAccountHash());
        raw.put("summary", row.getSummary());
        raw.put("confidence", row.getConfidence());
        return raw;
    }

    private static String textOf(JsonNode node, String... keys) {
        for (String key : keys) {
            JsonNode v = node.get(key);
            if (v != null && !v.isNull()) {
                String text = v.asText();
                if (text != null && !text.isBlank()) {
                    return text.trim();
                }
            }
        }
        return null;
    }

    private static BigDecimal amountOf(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.isNumber()) {
            return node.decimalValue().setScale(2, RoundingMode.HALF_UP);
        }
        return StatementSupport.parseAmount(node.asText());
    }

    private static Double confidenceOf(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.isNumber()) {
            return node.asDouble();
        }
        try {
            return Double.parseDouble(node.asText());
        } catch (Exception e) {
            return null;
        }
    }
}
