// case_ids: MC-400
package com.migao.admin.waybill;

import com.migao.admin.entity.TenantWaybillSettings;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 取号就绪门禁判据（issue #9573 P1a / MC-400）。
 *
 * <p>四条前置逐条钉住：缺行 / 已撤销 ⇒ NOT_AUTHORIZED；开关关 ⇒ DISABLED；
 * 没有已验证账号 ⇒ NO_VERIFIED_ACCOUNT；租户就绪而该承运商未验证 ⇒ CARRIER_NOT_VERIFIED。</p>
 *
 * <p>红证：把 {@code enabled} 那一分支删掉 ⇒ DISABLED 用例红；把「至少一个已验证」换成
 * 「有账号即可」⇒ NO_VERIFIED_ACCOUNT 用例红。</p>
 */
@DisplayName("TenantWaybillReadinessService 就绪门禁（issue #9573 P1a）")
class TenantWaybillReadinessServiceTest {

    private static final Long TENANT = 7L;

    private TenantWaybillSettingsService settingsService;
    private TenantWaybillAccountService accountService;
    private TenantWaybillReadinessService service;

    @BeforeEach
    void setUp() {
        settingsService = mock(TenantWaybillSettingsService.class);
        accountService = mock(TenantWaybillAccountService.class);
        service = new TenantWaybillReadinessService(settingsService, accountService);
    }

    private static TenantWaybillSettings settings(boolean enabled, OffsetDateTime authorizedAt,
                                                  OffsetDateTime revokedAt) {
        return TenantWaybillSettings.builder()
                .tenantId(TENANT)
                .authorizedAt(authorizedAt)
                .revokedAt(revokedAt)
                .enabled(enabled)
                .termsVersion("v1")
                .build();
    }

    @Test
    @DisplayName("缺行 ⇒ 未授权（NOT_AUTHORIZED），且 verifiedCarriers 仍如实回显")
    void missingRowIsNotAuthorized() {
        when(settingsService.get(TENANT)).thenReturn(null);
        when(accountService.verifiedCarriers(TENANT)).thenReturn(List.of("sf"));

        TenantWaybillReadinessService.Readiness readiness = service.readiness(TENANT);

        assertThat(readiness.ready()).isFalse();
        assertThat(readiness.reason()).isEqualTo(TenantWaybillReadinessService.NOT_AUTHORIZED);
        assertThat(readiness.verifiedCarriers()).containsExactly("sf");
        assertThat(service.isReady(TENANT, "sf")).isFalse();
    }

    @Test
    @DisplayName("已撤销 ⇒ 未授权（撤销后即使账号还在也不能自动取号）")
    void revokedIsNotAuthorized() {
        when(settingsService.get(TENANT)).thenReturn(settings(true, OffsetDateTime.now(), OffsetDateTime.now()));
        when(accountService.verifiedCarriers(TENANT)).thenReturn(List.of("sf"));

        assertThat(service.readiness(TENANT).reason())
                .isEqualTo(TenantWaybillReadinessService.NOT_AUTHORIZED);
    }

    @Test
    @DisplayName("已授权但开关关着 ⇒ DISABLED")
    void disabledTenantIsReportedAsDisabled() {
        when(settingsService.get(TENANT)).thenReturn(settings(false, OffsetDateTime.now(), null));
        when(accountService.verifiedCarriers(TENANT)).thenReturn(List.of("sf"));

        TenantWaybillReadinessService.Readiness readiness = service.readiness(TENANT);

        assertThat(readiness.ready()).isFalse();
        assertThat(readiness.reason()).isEqualTo(TenantWaybillReadinessService.DISABLED);
    }

    @Test
    @DisplayName("已授权 + 开关开，但没有任何已验证账号 ⇒ NO_VERIFIED_ACCOUNT")
    void noVerifiedAccountIsReported() {
        when(settingsService.get(TENANT)).thenReturn(settings(true, OffsetDateTime.now(), null));
        when(accountService.verifiedCarriers(TENANT)).thenReturn(List.of());

        TenantWaybillReadinessService.Readiness readiness = service.readiness(TENANT);

        assertThat(readiness.ready()).isFalse();
        assertThat(readiness.reason()).isEqualTo(TenantWaybillReadinessService.NO_VERIFIED_ACCOUNT);
        assertThat(service.reasonFor(TENANT, "sf"))
                .isEqualTo(TenantWaybillReadinessService.NO_VERIFIED_ACCOUNT);
    }

    @Test
    @DisplayName("三条前置全满足 ⇒ ready（reason 为 null），逐承运商判定另给 CARRIER_NOT_VERIFIED")
    void readyTenantAndCarrierLevelReason() {
        when(settingsService.get(TENANT)).thenReturn(settings(true, OffsetDateTime.now(), null));
        when(accountService.verifiedCarriers(TENANT)).thenReturn(List.of("sf", "zto"));

        TenantWaybillReadinessService.Readiness readiness = service.readiness(TENANT);

        assertThat(readiness.ready()).isTrue();
        assertThat(readiness.reason()).isNull();
        assertThat(readiness.verifiedCarriers()).containsExactly("sf", "zto");
        assertThat(service.isReady(TENANT, "sf")).isTrue();
        assertThat(service.isReady(TENANT, "yto")).isFalse();
        assertThat(service.reasonFor(TENANT, "yto"))
                .isEqualTo(TenantWaybillReadinessService.CARRIER_NOT_VERIFIED);
    }
}
