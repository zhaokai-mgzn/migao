package com.migao.admin.waybill;

import com.migao.admin.entity.TenantWaybillSettings;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.List;

/**
 * **取号就绪门禁**（issue #9573 P1a）：回答「这家店现在能不能真的自动取号」。
 *
 * <p>就绪 = 三条同时成立：</p>
 * <ol>
 *   <li>{@code settings.authorized_at != null && settings.revoked_at == null}（已签授权且未撤销）；</li>
 *   <li>{@code settings.enabled}（开关打开）；</li>
 *   <li>至少一个面单账号 {@code status = verified}。</li>
 * </ol>
 *
 * <p><b>原因枚举</b>（前端据此渲染可行动出口，不是笼统「服务不可用」）：
 * {@link #NOT_AUTHORIZED} / {@link #DISABLED} / {@link #NO_VERIFIED_ACCOUNT}；
 * 租户就绪但**该承运商**没验证 ⇒ {@link #CARRIER_NOT_VERIFIED}（只出现在按承运商的问法里）。</p>
 *
 * <p>⚠️ 本类只读，不写任何表：授权 / 账号的写面在
 * {@link TenantWaybillSettingsService} / {@link TenantWaybillAccountService}。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class TenantWaybillReadinessService {

    /** 未签授权 / 已撤销。 */
    public static final String NOT_AUTHORIZED = "NOT_AUTHORIZED";
    /** 已授权但租户开关关着。 */
    public static final String DISABLED = "DISABLED";
    /** 已授权但没有任何「已验证」的面单账号。 */
    public static final String NO_VERIFIED_ACCOUNT = "NO_VERIFIED_ACCOUNT";
    /** 租户就绪，但**这一家**承运商没有验证通过的账号。 */
    public static final String CARRIER_NOT_VERIFIED = "CARRIER_NOT_VERIFIED";

    private final TenantWaybillSettingsService settingsService;
    private final TenantWaybillAccountService accountService;

    /**
     * 就绪快照。
     *
     * @param ready            true ⇔ 三条前置同时成立
     * @param reason           {@code ready=false} 时必非 null（原因枚举）；{@code ready=true} 时为 null
     * @param verifiedCarriers 已验证通过的承运商 code（空列表 = 没有）
     */
    public record Readiness(boolean ready, String reason, List<String> verifiedCarriers) {
    }

    /** 本租户的就绪快照（一次查询，调用方不要自己拼三条前置）。 */
    public Readiness readiness(Long tenantId) {
        List<String> verified = accountService.verifiedCarriers(tenantId);
        TenantWaybillSettings settings = settingsService.get(tenantId);
        if (settings == null || settings.getAuthorizedAt() == null || settings.getRevokedAt() != null) {
            return new Readiness(false, NOT_AUTHORIZED, verified);
        }
        if (!Boolean.TRUE.equals(settings.getEnabled())) {
            return new Readiness(false, DISABLED, verified);
        }
        if (verified.isEmpty()) {
            return new Readiness(false, NO_VERIFIED_ACCOUNT, verified);
        }
        return new Readiness(true, null, verified);
    }

    /** 租户就绪 **且** 该承运商已验证 ⇒ 可以真取号。 */
    public boolean isReady(Long tenantId, String carrierCode) {
        return reasonFor(tenantId, carrierCode) == null;
    }

    /**
     * 不能取号的**具名原因**；{@code null} ⇒ 可以取号。
     *
     * <p>租户级原因优先于承运商级：先告诉商家「你还没授权」比「这家没验证」更接近他要做的动作。</p>
     */
    public String reasonFor(Long tenantId, String carrierCode) {
        Readiness snapshot = readiness(tenantId);
        if (!snapshot.ready()) {
            return snapshot.reason();
        }
        return snapshot.verifiedCarriers().contains(carrierCode) ? null : CARRIER_NOT_VERIFIED;
    }
}
