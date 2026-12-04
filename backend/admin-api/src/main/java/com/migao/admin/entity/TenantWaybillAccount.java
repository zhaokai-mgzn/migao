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
 * 每租户 / 每承运商的**面单账号**（issue #9573 P1a）。对应表：{@code tenant_waybill_accounts}（V226）。
 *
 * <p>🔴 <b>凭据面硬约束</b>：{@link #credentialCiphertext} 只存 AES-256-GCM 密文
 * （{@code SecretCipher}，格式 {@code v1:<keyId>:<base64(iv|ct|tag)>}）。
 * <b>明文永不落库、永不进日志、永不进任何响应</b> —— 读面只下发掩码摘要
 * （carrierCode / provider / accountKind / status / verifiedAt）。</p>
 *
 * <p>状态三态：{@code unverified}（录入未验证）/ {@code verified}（验证通过，可自动取号）/
 * {@code invalid}（验证失败，原因见 {@link #lastError}）。凭证变更会**重置回 unverified**
 * —— 换了一套凭据就必须重新验证，不许沿用旧的「已验证」。</p>
 */
@Data
@Builder(toBuilder = true)
@NoArgsConstructor
@AllArgsConstructor
@TableName("tenant_waybill_accounts")
public class TenantWaybillAccount {

    /** 账号状态：录入未验证。 */
    public static final String STATUS_UNVERIFIED = "unverified";
    /** 账号状态：验证通过（就绪门禁只认它）。 */
    public static final String STATUS_VERIFIED = "verified";
    /** 账号状态：验证失败（见 {@code last_error}）。 */
    public static final String STATUS_INVALID = "invalid";

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    /** 承运商 code（{@code CarrierCatalogue} 的登记行；{@code manual} 不允许开户）。 */
    private String carrierCode;

    /** 取号服务提供方标识（直连 / 聚合平台；P1a 只是记录，不据此路由）。 */
    private String provider;

    /** 账号类型（如 default / monthly；由接入方约定，服务端只透传）。 */
    private String accountKind;

    /** 🔴 加密后的凭据 JSON。**任何读面都不得下发此列**。 */
    private String credentialCiphertext;

    /** 加密密钥版本（当前恒 {@code v1}）。 */
    private String keyVersion;

    private String status;

    private OffsetDateTime verifiedAt;

    /** 最近一次验证失败原因（只放错误摘要，**不放凭据**）。 */
    private String lastError;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;

    private Integer deleted;
}
