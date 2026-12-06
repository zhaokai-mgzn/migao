package com.migao.admin.dto.agent;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.math.BigDecimal;

/**
 * 更新 AI 自主下单开闸门槛（issue #9700，父单 #9682）。
 *
 * <p>范围注解是**契约文档**；端点没有 `{id}` ⇒ 不用 `@Valid`（不适用 `@TenantOwnedResource`），
 * 实际校验在 `OrderFunnelService.updateThresholds` 里手工做（非法值仍 422，不落库）。
 * 比率用 0..1 的小数（不是百分数），与 `orders`/`funnel` 的比率口径一致。</p>
 */
@Data
public class OrderFunnelGatesRequest {

    /** 近 7 天最少进线会话数（1..100 万）。 */
    @NotNull(message = "样本量门槛不能为空")
    @Min(value = 1, message = "样本量门槛必须 ≥ 1")
    @Max(value = 1_000_000, message = "样本量门槛过大")
    private Integer sessions;

    /** 最低 AI 建单率（0..1）。 */
    @NotNull(message = "AI 建单率门槛不能为空")
    @DecimalMin(value = "0.0", message = "AI 建单率门槛必须 ≥ 0")
    @DecimalMax(value = "1.0", message = "AI 建单率门槛必须 ≤ 1")
    private BigDecimal aiOrderRate;

    /** 最低 AI 订单支付率（0..1）。 */
    @NotNull(message = "AI 支付率门槛不能为空")
    @DecimalMin(value = "0.0", message = "AI 支付率门槛必须 ≥ 0")
    @DecimalMax(value = "1.0", message = "AI 支付率门槛必须 ≤ 1")
    private BigDecimal aiPaidRate;

    /** 可选：不传 = 不改开关（新建时默认 false）。 */
    private Boolean enabled;
}
