package com.migao.admin.service;

import com.migao.admin.time.BusinessClock;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Locale;
import java.util.Set;

/**
 * 账单流水对账的纯函数工具（issue #10479）：归一化、指纹、时间解析、渠道映射。
 *
 * <p>匹配/识别/导入都必须走这一份口径，避免「账号一个地方去空格、另一个地方不去」。</p>
 */
final class StatementSupport {

    static final String CHANNEL_WECHAT = "wechat";
    static final String CHANNEL_ALIPAY = "alipay";
    static final String CHANNEL_BANK = "bank";
    static final String CHANNEL_ALL = "all";
    static final Set<String> STATEMENT_CHANNELS = Set.of(CHANNEL_WECHAT, CHANNEL_ALIPAY, CHANNEL_BANK);
    static final Set<String> IDENTITY_CHANNELS = Set.of(CHANNEL_WECHAT, CHANNEL_ALIPAY, CHANNEL_BANK, CHANNEL_ALL);

    private static final DateTimeFormatter[] DATE_TIME_FORMATS = {
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"),
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"),
            DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm:ss"),
            DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm"),
    };
    private static final DateTimeFormatter[] DATE_FORMATS = {
            DateTimeFormatter.ofPattern("yyyy-MM-dd"),
            DateTimeFormatter.ofPattern("yyyy/MM/dd"),
    };

    private StatementSupport() {
    }

    static String normalizeChannel(String raw) {
        if (raw == null) {
            return null;
        }
        String v = Normalizer.normalize(raw.trim(), Normalizer.Form.NFKC);
        if (v.equalsIgnoreCase("wechat") || v.contains("微信")) {
            return CHANNEL_WECHAT;
        }
        if (v.equalsIgnoreCase("alipay") || v.contains("支付宝")) {
            return CHANNEL_ALIPAY;
        }
        if (v.equalsIgnoreCase("bank") || v.equalsIgnoreCase("bank_transfer") || v.contains("银行")) {
            return CHANNEL_BANK;
        }
        if (v.equalsIgnoreCase("all") || v.contains("全部") || v.contains("通用")) {
            return CHANNEL_ALL;
        }
        return null;
    }

    static String normalizeDirection(String raw) {
        if (raw == null) {
            return "income";
        }
        String v = raw.trim().toLowerCase(Locale.ROOT);
        if (v.contains("expense") || v.contains("out") || v.contains("支出") || v.contains("付款") || v.contains("转账出")) {
            return "expense";
        }
        return "income";
    }

    /** 付款名称归一化：全半角、大小写、空白/常见标点、公司后缀。 */
    static String normalizeName(String raw) {
        if (raw == null) {
            return "";
        }
        String v = Normalizer.normalize(raw.trim(), Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        v = v.replaceAll("[\\s\\p{Punct}，。、；：（）【】《》「」『』]", "");
        v = v.replaceAll("(有限责任公司|有限公司|公司)$", "");
        return v;
    }

    /** 账号归一化：只留字母数字（去掉空格/横线/分隔符），小写。 */
    static String normalizeAccount(String raw) {
        if (raw == null) {
            return "";
        }
        String v = Normalizer.normalize(raw.trim(), Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        return v.replaceAll("[^0-9a-z]", "");
    }

    static String hashAccount(String raw) {
        String normalized = normalizeAccount(raw);
        return normalized.isEmpty() ? null : sha256(normalized);
    }

    static String maskAccount(String raw) {
        String normalized = normalizeAccount(raw);
        if (normalized.isEmpty()) {
            return null;
        }
        String tail = normalized.length() <= 4 ? normalized : normalized.substring(normalized.length() - 4);
        return "****" + tail;
    }

    static String accountTail(String raw) {
        String normalized = normalizeAccount(raw);
        if (normalized.isEmpty()) {
            return null;
        }
        return normalized.length() <= 4 ? normalized : normalized.substring(normalized.length() - 4);
    }

    /** 解析识别/输入时间；无法解析返回 null（后续人工修正）。 */
    static OffsetDateTime parseTime(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String v = raw.trim();
        try {
            return OffsetDateTime.parse(v, DateTimeFormatter.ISO_OFFSET_DATE_TIME);
        } catch (DateTimeParseException ignored) {
            // try local formats
        }
        for (DateTimeFormatter f : DATE_TIME_FORMATS) {
            try {
                return LocalDateTime.parse(v, f).atZone(BusinessClock.businessZone()).toOffsetDateTime();
            } catch (DateTimeParseException ignored) {
                // try next format
            }
        }
        for (DateTimeFormatter f : DATE_FORMATS) {
            try {
                return LocalDate.parse(v, f).atStartOfDay(BusinessClock.businessZone()).toOffsetDateTime();
            } catch (DateTimeParseException ignored) {
                // try next format
            }
        }
        return null;
    }

    static BigDecimal parseAmount(String raw) {
        if (raw == null) {
            return null;
        }
        String v = Normalizer.normalize(raw, Normalizer.Form.NFKC)
                .replaceAll("[^0-9.\\-]", "");
        if (v.isEmpty() || "-".equals(v) || ".".equals(v)) {
            return null;
        }
        try {
            return new BigDecimal(v).setScale(2, RoundingMode.HALF_UP);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    static String sha256(String raw) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] bytes = digest.digest(raw.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(bytes.length * 2);
            for (byte b : bytes) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 不可用", e);
        }
    }

    /**
     * 去重指纹：有交易号时只按渠道+交易号；否则按渠道+时间+金额+付款人+摘要。
     * 银行流水号也做此键（只用于幂等，不用于匹配）。
     */
    static String lineHash(String channel, String transactionNo, OffsetDateTime time, BigDecimal amount,
                           String payerName, String summary) {
        if (transactionNo != null && !transactionNo.isBlank()) {
            return sha256(channel + "|txn|" + transactionNo.trim());
        }
        String timePart = time == null ? "" : time.toInstant().toString();
        String amountPart = amount == null ? "" : amount.setScale(2, RoundingMode.HALF_UP).toPlainString();
        return sha256(channel + "|row|" + timePart + "|" + amountPart + "|"
                + normalizeName(payerName) + "|" + (summary == null ? "" : summary.trim()));
    }

    static String paymentMethodOfChannel(String channel) {
        if (CHANNEL_WECHAT.equals(channel)) {
            return "wechat";
        }
        if (CHANNEL_ALIPAY.equals(channel)) {
            return "alipay";
        }
        return "bank_transfer";
    }

    static boolean withinDefaultWindow(OffsetDateTime orderCreatedAt, OffsetDateTime statementTime) {
        if (orderCreatedAt == null || statementTime == null) {
            return false;
        }
        return !orderCreatedAt.isBefore(statementTime.minusDays(7))
                && !orderCreatedAt.isAfter(statementTime.plusDays(7));
    }

    static long daysBetween(OffsetDateTime orderCreatedAt, OffsetDateTime statementTime) {
        if (orderCreatedAt == null || statementTime == null) {
            return Long.MAX_VALUE;
        }
        LocalDate a = orderCreatedAt.atZoneSameInstant(BusinessClock.businessZone()).toLocalDate();
        LocalDate b = statementTime.atZoneSameInstant(BusinessClock.businessZone()).toLocalDate();
        return Math.abs(java.time.temporal.ChronoUnit.DAYS.between(a, b));
    }

    static boolean exactAmount(BigDecimal a, BigDecimal b) {
        return a != null && b != null && a.subtract(b).abs().compareTo(new BigDecimal("0.01")) <= 0;
    }

    static boolean nearAmount(BigDecimal a, BigDecimal b) {
        if (a == null || b == null) {
            return false;
        }
        BigDecimal diff = a.subtract(b).abs();
        BigDecimal tolerance = b.abs().multiply(new BigDecimal("0.01")).max(new BigDecimal("10"));
        return diff.compareTo(tolerance) <= 0;
    }

    static LocalTime startOfDay() {
        return LocalTime.MIN;
    }
}
