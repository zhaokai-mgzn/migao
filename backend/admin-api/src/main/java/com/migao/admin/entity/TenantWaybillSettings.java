package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

/**
 * 物流取号**租户级授权 / 开关**（issue #9573 P1a）。对应表：{@code tenant_waybill_settings}（V226）。
 *
 * <p><b>缺行 = 未授权</b>（不做开租播种、不编默认值）：授权是**事实**，不是配置默认值。
 * 撤销 = 写 {@code revoked_at/revoked_by} 且关 {@code enabled}，<b>不删行</b>（法务留痕）。</p>
 *
 * <p>就绪门禁的三条前置里，本表占两条：{@code authorized_at != null && revoked_at == null}（已授权）
 * 与 {@code enabled}（开关打开）—— 见 {@code TenantWaybillReadinessService}。</p>
 *
 * <p>⚠️ 本表不存任何凭据：面单账号与密文在 {@link TenantWaybillAccount}。</p>
 */
@Data
@Builder(toBuilder = true)
@NoArgsConstructor
@AllArgsConstructor
@TableName("tenant_waybill_settings")
public class TenantWaybillSettings {

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    /** 签授权的人（用户 id；调用方取不到时记 {@code unknown}，不编造）。 */
    private String authorizedBy;

    /** 签授权的时间。{@code null} ⇒ 未授权。 */
    private OffsetDateTime authorizedAt;

    /** 授权条款版本（法务口径：签的是哪一版）。 */
    private String termsVersion;

    /** 租户开关：授权后为 true；单独关掉 ⇒ 就绪门禁 reason=DISABLED。 */
    private Boolean enabled;

    /** 撤销时间。非 null ⇒ 授权已撤销（就绪门禁 reason=NOT_AUTHORIZED）。 */
    private OffsetDateTime revokedAt;

    private String revokedBy;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;

    private Integer deleted;
}
