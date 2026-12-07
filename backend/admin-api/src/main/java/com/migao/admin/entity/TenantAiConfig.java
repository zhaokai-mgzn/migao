package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

/**
 * 租户AI配置实体类
 * 对应表：tenant_ai_configs
 * 说明：存储AI客服的自我介绍、营业时间、转人工关键词等配置
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName(value = "tenant_ai_configs", autoResultMap = true)
public class TenantAiConfig {

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    private String botName;

    private String greetingTemplate;

    @TableField(typeHandler = com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler.class)
    private Object businessHours;

    private String timezone;

    @TableField(typeHandler = com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler.class)
    private Object autoHandoffKeywords;

    private Boolean emotionHandoff;

    private Boolean aiFallbackHandoff;

    private Integer aiFallbackThreshold;

    private String afterHoursMode;

    private String afterHoursMessage;

    private String recommendStrategy;

    private Integer recommendCount;

    private String recommendTrigger;

    @TableField(typeHandler = com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler.class)
    private Object quickReplies;

    /**
     * 渠道配置（JSON）
     * {
     *   "wechat_mini": {"greeting": "...", "capabilities": "..."},
     *   "douyin_mini": {"greeting": "..."}
     * }
     * 覆盖默认渠道配置，不配置则使用系统默认值。
     */
    @TableField(typeHandler = com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler.class)
    private Object channelConfigs;

    /**
     * AI 自主下单开闸门槛（issue #9700，V229）：近 7 天最少会话数 / 最低建单率 / 最低支付率。
     * 缺省 = 100 / 0.2 / 0.4（与前端默认值同源）；企业可配。
     */
    private Integer orderingGateSessions;

    private java.math.BigDecimal orderingGateAiOrderRate;

    private java.math.BigDecimal orderingGateAiPaidRate;

    /** AI 自主下单开关（#9700/#9704）：开启后 KF 语义升级不转人工（AI 先处理）；下单行为不变。 */
    private Boolean aiOrderingEnabled;

    /** 单笔金额上限（issue #9734）：开闸后 C 端建单不得超过；默认 5000，平台上限 20000。 */
    private java.math.BigDecimal aiOrderingMaxAmount;
    /** AI 长期记忆开关（issue #9725 F2）：默认开；关后不写入、不注入（存量仍可查看/删除）。 */
    private Boolean memoryEnabled;

    @TableField(fill = FieldFill.INSERT)
    private OffsetDateTime createdAt;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private OffsetDateTime updatedAt;

    @TableLogic
    private Integer deleted;
}
