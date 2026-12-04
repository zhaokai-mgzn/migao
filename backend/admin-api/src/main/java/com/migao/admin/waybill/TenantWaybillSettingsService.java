package com.migao.admin.waybill;

import com.migao.admin.entity.TenantWaybillSettings;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.TenantWaybillSettingsMapper;
import org.springframework.dao.DuplicateKeyException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;

/**
 * 物流取号**租户级授权 / 开关**（issue #9573 P1a）。
 *
 * <p>三条口径：</p>
 * <ol>
 *   <li><b>缺行 = 未授权</b>：不播种、不编默认值（{@link #get} 返回 {@code null}）；</li>
 *   <li><b>授权 = 签了条款 + 打开开关</b>：{@link #authorize} 写 {@code authorized_at/by/terms_version}
 *       并清空撤销痕迹 + {@code enabled=true} —— 商家点了「同意并开启」就该能用，
 *       让他再点一次开关是把两件事拆成两个坑；单独关闭走 {@link #setEnabled}；</li>
 *   <li><b>撤销留痕不删行</b>：{@link #revoke} 写 {@code revoked_at/revoked_by} 且 {@code enabled=false}。</li>
 * </ol>
 *
 * <p>⚠️ 本服务不碰凭据（见 {@link TenantWaybillAccountService}）；就绪判定见
 * {@link TenantWaybillReadinessService}。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class TenantWaybillSettingsService {

    private final TenantWaybillSettingsMapper mapper;

    /** 本租户授权行；**缺行 ⇒ {@code null}**（= 未授权，不返回默认对象）。 */
    public TenantWaybillSettings get(Long tenantId) {
        return mapper.selectActiveByTenant(tenantId);
    }

    /**
     * 签授权（幂等 upsert）：记录签署人 / 时间 / 条款版本，清空撤销痕迹，并**打开开关**。
     *
     * @param authorizedBy 签署人（取不到登录用户时调用方传 {@code unknown}）
     * @param termsVersion 授权条款版本（必填 —— 法务口径要能回答「签的是哪一版」）
     */
    public TenantWaybillSettings authorize(Long tenantId, String authorizedBy, String termsVersion) {
        String version = termsVersion == null ? "" : termsVersion.trim();
        if (version.isEmpty()) {
            throw BusinessException.validationError("请提供授权条款版本号 termsVersion（授权必须可追溯到具体条款版本）");
        }
        String who = authorizedBy == null || authorizedBy.isBlank() ? "unknown" : authorizedBy.trim();
        OffsetDateTime now = OffsetDateTime.now();
        TenantWaybillSettings existing = mapper.selectActiveByTenant(tenantId);
        if (existing == null) {
            TenantWaybillSettings row = TenantWaybillSettings.builder()
                    .tenantId(tenantId)
                    .authorizedBy(who)
                    .authorizedAt(now)
                    .termsVersion(version)
                    .enabled(true)
                    .createdAt(now)
                    .updatedAt(now)
                    .deleted(0)
                    .build();
            try {
                mapper.insert(row);
            } catch (DuplicateKeyException race) {
                // 并发对手先插入同一 tenant_id ⇒ 回读并收敛为更新（同一租户最终仍只有一行）。
                TenantWaybillSettings raced = mapper.selectActiveByTenant(tenantId);
                if (raced == null) {
                    throw race;
                }
                return applyAuthorize(raced, who, version, now);
            }
            log.info("物流取号授权已签署: tenantId={}, authorizedBy={}, termsVersion={}",
                    tenantId, who, version);
            return row;
        }
        return applyAuthorize(existing, who, version, now);
    }

    /** 授权字段的唯一写面（首次插入后的更新 / 并发撞键后的收敛共用）。 */
    private TenantWaybillSettings applyAuthorize(TenantWaybillSettings row, String who, String version,
                                                 OffsetDateTime now) {
        row.setAuthorizedBy(who);
        row.setAuthorizedAt(now);
        row.setTermsVersion(version);
        row.setEnabled(true);
        row.setRevokedAt(null);
        row.setRevokedBy(null);
        row.setUpdatedAt(now);
        mapper.updateById(row);
        log.info("物流取号授权已更新: tenantId={}, authorizedBy={}, termsVersion={}",
                row.getTenantId(), who, version);
        return row;
    }

    /** 撤销授权：关开关 + 留痕（**不删行** —— 撤销也是事实，要能追溯是谁撤的）。 */
    public TenantWaybillSettings revoke(Long tenantId, String revokedBy) {
        TenantWaybillSettings existing = mapper.selectActiveByTenant(tenantId);
        if (existing == null) {
            throw BusinessException.notFound("物流取号授权",
                    "本店尚未签署物流取号授权，无需撤销。");
        }
        String who = revokedBy == null || revokedBy.isBlank() ? "unknown" : revokedBy.trim();
        OffsetDateTime now = OffsetDateTime.now();
        existing.setRevokedAt(now);
        existing.setRevokedBy(who);
        existing.setEnabled(false);
        existing.setUpdatedAt(now);
        mapper.updateById(existing);
        log.info("物流取号授权已撤销: tenantId={}, revokedBy={}（面单账号与历史运单不受影响）", tenantId, who);
        return existing;
    }

    /** 单独开关（不改变授权本身）：关掉 ⇒ 就绪门禁 reason=DISABLED，但授权记录仍在。 */
    public TenantWaybillSettings setEnabled(Long tenantId, boolean enabled) {
        TenantWaybillSettings existing = mapper.selectActiveByTenant(tenantId);
        if (existing == null) {
            throw BusinessException.notFound("物流取号授权",
                    "请先签署物流取号授权，再打开 / 关闭开关。");
        }
        OffsetDateTime now = OffsetDateTime.now();
        existing.setEnabled(enabled);
        existing.setUpdatedAt(now);
        mapper.updateById(existing);
        log.info("物流取号开关已更新: tenantId={}, enabled={}", tenantId, enabled);
        return existing;
    }
}
