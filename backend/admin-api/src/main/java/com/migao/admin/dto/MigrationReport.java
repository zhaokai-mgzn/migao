package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/**
 * 迁移助手的**通用**逐行报告（issue #9761；客户导入另用既有的 {@code CustomerImportReport}）。
 *
 * <p>为什么库存/订单共用一个 DTO，而不是各造一份：两者都是「源行 N = 成功 M + 跳过 K + 失败 J」，
 * 页面表格与汇总也同形；各写一份会让「合计与明细对不上」这类缺陷只能靠人看。</p>
 *
 * <p>{@code key} / {@code label} / {@code detail} 是给页面展示的**业务三列**
 * （如：货号 / 缸号 / 剩余米数；旧订单号 / 客户 / 金额），后端不把它们固定成某类字段。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class MigrationReport {

    private String mode;

    private int total;

    private int newCount;

    private int updateCount;

    private int skipCount;

    private int errorCount;

    private int warnCount;

    private int createdCount;

    private int updatedCount;

    private int skippedCount;

    private int failedCount;

    /** 库存导入的运行标识（幂等键）；其它资源为 null。 */
    private String runId;

    /** 批次级结论（全或无未写入 / 幂等命中 / 已建账等）。 */
    private String message;

    private List<Row> rows;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Row {

        /** 数据行号（从 1 开始，不含表头）。 */
        private int rowNo;

        /** 主标识（库存=货号；订单=旧订单号）。 */
        private String key;

        /** 次标识（库存=缸号；订单=客户）。 */
        private String label;

        /** 关键读数（库存=剩余米数；订单=金额/行数）。 */
        private String detail;

        /** NEW / SKIP / ERROR（preview）；CREATED / SKIPPED / FAILED（commit）。 */
        private String action;

        private String message;
    }
}
