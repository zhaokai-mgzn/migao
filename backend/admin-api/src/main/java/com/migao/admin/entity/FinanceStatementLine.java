package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.Map;

/**
 * 账单流水行（V264，issue #10479）。
 *
 * <p>status=draft 时只是待核对草稿，订单状态不变；最终确认门通过后才置 confirmed，
 * 并在用户勾选时确认收款。match_status=proposed 只是建议，不等于已匹配。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName(value = "finance_statement_lines", autoResultMap = true)
public class FinanceStatementLine {

    public static final String STATUS_DRAFT = "draft";
    public static final String STATUS_CONFIRMED = "confirmed";
    public static final String STATUS_IGNORED = "ignored";

    public static final String MATCH_UNMATCHED = "unmatched";
    public static final String MATCH_SUGGESTED = "suggested";
    public static final String MATCH_PROPOSED = "proposed";
    public static final String MATCH_MATCHED = "matched";

    public static final String MODE_AUTO = "auto";
    public static final String MODE_MANUAL = "manual";

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;
    private String importId;
    private String channel;
    private String transactionNo;
    private OffsetDateTime transactionTime;
    private BigDecimal amount;
    private String direction;
    private String payerName;
    /** 展示用（脱敏），匹配用 payerAccountHash */
    private String payerAccount;
    private String payerAccountHash;
    private String summary;

    @TableField(typeHandler = JacksonTypeHandler.class)
    private Map<String, Object> rawJson;

    private String lineHash;
    private String status;
    private String matchStatus;
    private String matchedOrderId;
    private String matchMode;
    private Integer matchScore;
    private String matchReason;
    private String confirmedBy;
    private OffsetDateTime confirmedAt;
    private String createdBy;
    private OffsetDateTime createdAt;
    private OffsetDateTime updatedAt;
}
