package com.migao.admin.service;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;

/**
 * 业务单号对外形态的**唯一**格式化入口（issue #10466）。
 *
 * <p>用户裁定（2026-12-24）：日期保留，只压缩长度 ——
 * 前缀单号 = {@code 前缀-yyMMdd-NNN}（当日序号从 001 起，超 999 自然变 4 位，10 位封顶）；
 * 订单号无前缀 = {@code yyMMdd-NNNN}。历史单号保持原样，仍可搜索。</p>
 */
final class DocNoFormat {

    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("yyMMdd");
    /** 当日序号回绕上限：与既有 yyMMdd-NNN 同口径，只是常规形态少一位数。 */
    static final int DAILY_SEQ_MOD = 10_000;

    private DocNoFormat() {
    }

    static String day(LocalDate date) {
        return date.format(DAY);
    }

    /** 前缀 + 日期 + 分隔符（如 {@code JG-261224-}），用于 LIKE 取当日最大序号。 */
    static String prefix(String code, LocalDate date) {
        return code + "-" + day(date) + "-";
    }

    /** 追加 3 位当日序号（≥1000 时为 4 位，不截断）。 */
    static String withSeq(String prefix, int seq) {
        return prefix + String.format("%03d", seq % DAILY_SEQ_MOD);
    }

    /** 订单号：{@code yyMMdd-NNNN}（当日序号来自全局计数器，不设 10000 回绕）。 */
    static String order(LocalDate date, long seq) {
        return day(date) + "-" + String.format("%04d", seq);
    }

    /** 计数器桶：类型|租户（全局单号为 G）|日期。 */
    static String bucket(String code, Long tenantId, LocalDate date) {
        return code + "|" + (tenantId == null ? "G" : tenantId) + "|" + day(date);
    }
}
