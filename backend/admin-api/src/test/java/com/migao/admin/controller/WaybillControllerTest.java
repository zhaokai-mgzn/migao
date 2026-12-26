// case_ids: MC-217, MC-218, MC-400, MC-401, MC-402
package com.migao.admin.controller;

import com.migao.admin.entity.TenantWaybillSettings;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.WaybillBatchService;
import com.migao.admin.service.WaybillOrderContextService;
import com.migao.admin.waybill.Carrier;
import com.migao.admin.waybill.CarrierRegistry;
import com.migao.admin.waybill.TenantLogisticsConfigService;
import com.migao.admin.waybill.TenantWaybillAccountService;
import com.migao.admin.waybill.TenantWaybillSettingsService;
import com.migao.admin.waybill.WaybillCreateRequest;
import com.migao.admin.waybill.WaybillCreateResult;
import com.migao.admin.waybill.WaybillFeatureGate;
import com.migao.admin.waybill.WaybillService;
import com.migao.admin.waybill.WaybillUnsupportedException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.web.servlet.MockMvc;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 物流取号端点判据（issue #8698 P0 + P1a，issue #9573）。
 *
 * <ol>
 *   <li><b>能力位 + 就绪面是端点的下发字段</b>：{@code GET /carriers} 必须带
 *       {@code canCreate/canCancel/mode} 与 {@code tenantReady/readinessReason/
 *       verifiedCarriers/carrierReadiness} —— 前端不复制判定；</li>
 *   <li><b>租户只来自 {@code TenantContext}</b>：请求体 / 参数都伪造不了租户；</li>
 *   <li><b>取号 ≠ 发货</b>：{@code POST …/waybill} 只返回运单号 + {@code waybillId}，
 *       结果体**没有** status；</li>
 *   <li><b>MC-400 授权 / 账号</b>：PUT/DELETE authorization 带当前用户；账号响应**只含掩码摘要**
 *       （无密文 / 无凭据）；verify 对未接入承运商 ⇒ 422 {@code WAYBILL_CARRIER_UNSUPPORTED}；</li>
 *   <li><b>MC-401 批量</b>：{@code POST /waybills/batch} 把 orderIds / carrierCode / 件数 / 重量
 *       原样交给批服务；</li>
 *   <li><b>权限面</b>：读 {@code production:view} / 写 {@code system:manage} / 取号与批量
 *       {@code order:update}。</li>
 * </ol>
 */
@DisplayName("WaybillController 物流取号端点（P0 + P1a）")
class WaybillControllerTest extends BaseControllerTest {

    private static final String BASE = "/api/admin/logistics";

    private WaybillService waybillService;
    private TenantLogisticsConfigService configService;
    private WaybillOrderContextService orderContextService;
    private WaybillBatchService batchService;
    private TenantWaybillSettingsService settingsService;
    private TenantWaybillAccountService accountService;
    private CarrierRegistry registry;
    private WaybillFeatureGate featureGate;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        waybillService = mock(WaybillService.class);
        configService = mock(TenantLogisticsConfigService.class);
        orderContextService = mock(WaybillOrderContextService.class);
        batchService = mock(WaybillBatchService.class);
        settingsService = mock(TenantWaybillSettingsService.class);
        accountService = mock(TenantWaybillAccountService.class);
        registry = mock(CarrierRegistry.class);
        featureGate = new WaybillFeatureGate(true);
        mockMvc = mockMvcWithFeature(true);
    }

    /** 用**真**开关（不是 mock）装配：开关判定本身要被测到，mock 掉它等于没测。 */
    private MockMvc mockMvcWithFeature(boolean featureEnabled) {
        featureGate = new WaybillFeatureGate(featureEnabled);
        return buildMockMvc(new WaybillController(waybillService, configService, orderContextService,
                batchService, settingsService, accountService, registry, featureGate));
    }

    private static Carrier carrier(String code, String name, boolean canCreate) {
        return new Carrier(code, name, "express", canCreate, false,
                canCreate ? Carrier.MODE_API : Carrier.MODE_MANUAL);
    }

    private static WaybillService.WaybillCapabilities capabilities(boolean tenantReady, String reason) {
        Carrier sf = carrier("sf", "顺丰速运", false);
        return new WaybillService.WaybillCapabilities(
                List.of(Carrier.MANUAL, sf), "sf", sf, tenantReady, reason,
                tenantReady ? List.of("sf") : List.of(),
                Map.of("sf", new WaybillService.CarrierReadiness(tenantReady, reason),
                        "manual", new WaybillService.CarrierReadiness(false,
                                tenantReady ? "CARRIER_NOT_VERIFIED" : reason)));
    }

    private static WaybillOrderContextService.OrderContext context(String orderId) {
        return new WaybillOrderContextService.OrderContext(orderId, "李四", "13900000000",
                "杭州市余杭区文一西路 8 号", "顺丰速运", "express", "confirmed");
    }

    private static TenantWaybillSettings authorizedSettings() {
        return TenantWaybillSettings.builder()
                .tenantId(TEST_TENANT_ID).authorizedAt(OffsetDateTime.now()).authorizedBy(TEST_USER_ID)
                .termsVersion("v1").enabled(true).build();
    }

    @Test
    @DisplayName("判据 1 + MC-400：GET /carriers 下发能力位 + 生效承运商 + 兜底标记 + 就绪面")
    void carriersExposeCapabilityBitsAndReadiness() throws Exception {
        when(waybillService.capabilities(TEST_TENANT_ID)).thenReturn(
                capabilities(false, "NOT_AUTHORIZED"));

        mockMvc.perform(get(BASE + "/carriers"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.carriers[1].code").value("sf"))
                .andExpect(jsonPath("$.data.carriers[1].canCreate").value(false))
                .andExpect(jsonPath("$.data.carriers[1].mode").value("manual"))
                .andExpect(jsonPath("$.data.configuredCarrier").value("sf"))
                .andExpect(jsonPath("$.data.manualFallback").value(true))
                .andExpect(jsonPath("$.data.tenantReady").value(false))
                .andExpect(jsonPath("$.data.readinessReason").value("NOT_AUTHORIZED"))
                .andExpect(jsonPath("$.data.verifiedCarriers").isEmpty())
                .andExpect(jsonPath("$.data.carrierReadiness.sf.ready").value(false))
                .andExpect(jsonPath("$.data.carrierReadiness.sf.reason").value("NOT_AUTHORIZED"))
                .andExpect(jsonPath("$.data.carrierReadiness.manual.reason").value("NOT_AUTHORIZED"))
                .andExpect(jsonPath("$.data.featureEnabled").value(true));
    }

    @Test
    @DisplayName("判据 2：租户只来自 TenantContext（请求体伪造 tenantId 不生效）")
    void tenantComesFromContextOnly() throws Exception {
        when(waybillService.capabilities(TEST_TENANT_ID)).thenReturn(capabilities(true, null));

        mockMvc.perform(put(BASE + "/carrier-config")
                        .contentType(APPLICATION_JSON)
                        .content("{\"carrierCode\":\"sf\",\"tenantId\":999999}"))
                .andExpect(status().isOk());

        verify(configService).put(eq(TEST_TENANT_ID), eq("sf"));
        verify(configService, never()).put(eq(999999L), any());
    }

    @Test
    @DisplayName("判据 3：PUT carrier-config 把 carrierCode 原样交给服务（缺键 ⇒ null）")
    void putHandsCarrierCodeVerbatim() throws Exception {
        when(waybillService.capabilities(TEST_TENANT_ID)).thenReturn(capabilities(true, null));

        mockMvc.perform(put(BASE + "/carrier-config").contentType(APPLICATION_JSON).content("{}"))
                .andExpect(status().isOk());
        ArgumentCaptor<String> code = ArgumentCaptor.forClass(String.class);
        verify(configService).put(eq(TEST_TENANT_ID), code.capture());
        assertThat(code.getValue()).isNull();

        mockMvc.perform(put(BASE + "/carrier-config").contentType(APPLICATION_JSON)
                        .content("{\"carrierCode\":\"sja\"}"))
                .andExpect(status().isOk());
        verify(configService).put(TEST_TENANT_ID, "sja");
    }

    @Test
    @DisplayName("MC-400：取号先用订单补全收货信息，再交给取号编排（结果含 waybillId、无 status）")
    void createFillsReceiverFromOrderAndReturnsWaybillId() throws Exception {
        when(orderContextService.load(TEST_TENANT_ID, "o-1")).thenReturn(context("o-1"));
        when(waybillService.create(eq(TEST_TENANT_ID), eq("o-1"), any(WaybillCreateRequest.class)))
                .thenReturn(new WaybillCreateResult("SF0001", "sf", "顺丰速运", "w-1"));

        mockMvc.perform(post(BASE + "/orders/o-1/waybill").contentType(APPLICATION_JSON)
                        .content("{\"carrierCode\":\"sf\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.trackingNo").value("SF0001"))
                .andExpect(jsonPath("$.data.waybillId").value("w-1"))
                .andExpect(jsonPath("$.data.status").doesNotExist())
                .andExpect(jsonPath("$.data.orderStatus").doesNotExist());

        ArgumentCaptor<WaybillCreateRequest> captor = ArgumentCaptor.forClass(WaybillCreateRequest.class);
        verify(waybillService).create(eq(TEST_TENANT_ID), eq("o-1"), captor.capture());
        WaybillCreateRequest request = captor.getValue();
        assertThat(request.receiverName()).isEqualTo("李四");
        assertThat(request.receiverPhone()).isEqualTo("13900000000");
        assertThat(request.receiverAddress()).isEqualTo("杭州市余杭区文一西路 8 号");
        assertThat(request.carrierCode()).isEqualTo("sf");
    }

    @Test
    @DisplayName("MC-400：订单不可发货 ⇒ 422 ORDER_NOT_SHIPPABLE（不发任何外呼）")
    void createRejectsNonShippableOrder() throws Exception {
        when(orderContextService.load(TEST_TENANT_ID, "o-2")).thenThrow(new BusinessException(
                WaybillOrderContextService.ORDER_NOT_SHIPPABLE, "订单当前状态（cancelled）不可取号", 422));

        mockMvc.perform(post(BASE + "/orders/o-2/waybill").contentType(APPLICATION_JSON).content("{}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.error.code").value(WaybillOrderContextService.ORDER_NOT_SHIPPABLE));
        verify(waybillService, never()).create(anyLong(), any(), any());
    }

    @Test
    @DisplayName("判据 4b：未接入 ⇒ 422 + 可行动文案（不吞成 500）")
    void unsupportedCarrierReturns422() throws Exception {
        when(orderContextService.load(TEST_TENANT_ID, "o-3")).thenReturn(context("o-3"));
        when(waybillService.create(eq(TEST_TENANT_ID), eq("o-3"), any(WaybillCreateRequest.class)))
                .thenThrow(WaybillUnsupportedException.manualFallback("四季安物流"));

        mockMvc.perform(post(BASE + "/orders/o-3/waybill").contentType(APPLICATION_JSON).content("{}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.error.code").value(WaybillUnsupportedException.CODE))
                .andExpect(jsonPath("$.error.message")
                        .value(org.hamcrest.Matchers.containsString("手填单号")));
    }

    @Test
    @DisplayName("MC-401：POST /waybills/batch 透传 orderIds / carrierCode / packageCount / weightKg")
    void batchCreateDelegatesVerbatim() throws Exception {
        WaybillBatchService.BatchResult result = new WaybillBatchService.BatchResult(2, 1, 0, 1,
                List.of(new WaybillBatchService.BatchItem("o1", "created", "T1", "sf", "w1", null, null),
                        new WaybillBatchService.BatchItem("o2", "skipped", null, null, null,
                                "ORDER_NOT_SHIPPABLE", "不可发货")));
        when(batchService.create(TEST_TENANT_ID, List.of("o1", "o2"), "sf", 2, new java.math.BigDecimal("3.5")))
                .thenReturn(result);

        mockMvc.perform(post(BASE + "/waybills/batch").contentType(APPLICATION_JSON)
                        .content("{\"orderIds\":[\"o1\",\"o2\"],\"carrierCode\":\"sf\","
                                + "\"packageCount\":2,\"weightKg\":3.5}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.total").value(2))
                .andExpect(jsonPath("$.data.succeeded").value(1))
                .andExpect(jsonPath("$.data.skipped").value(1))
                .andExpect(jsonPath("$.data.items[0].status").value("created"))
                .andExpect(jsonPath("$.data.items[0].waybillId").value("w1"))
                .andExpect(jsonPath("$.data.items[1].reason").value("ORDER_NOT_SHIPPABLE"));

        verify(batchService).create(TEST_TENANT_ID, List.of("o1", "o2"), "sf", 2,
                new java.math.BigDecimal("3.5"));
    }

    @Test
    @DisplayName("MC-400：GET /authorization 缺行 ⇒ authorized=false（不是 204 / 不是 404）")
    void authorizationReadShowsUnAuthorized() throws Exception {
        when(settingsService.get(TEST_TENANT_ID)).thenReturn(null);

        mockMvc.perform(get(BASE + "/authorization"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.authorized").value(false))
                .andExpect(jsonPath("$.data.enabled").value(false));
    }

    @Test
    @DisplayName("MC-400：PUT /authorization 记录当前用户 + 条款版本；DELETE 撤销")
    void authorizationWriteAndRevokeUseCurrentUser() throws Exception {
        when(settingsService.get(TEST_TENANT_ID)).thenReturn(authorizedSettings());

        mockMvc.perform(put(BASE + "/authorization").contentType(APPLICATION_JSON)
                        .content("{\"termsVersion\":\"v1\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.authorized").value(true))
                .andExpect(jsonPath("$.data.termsVersion").value("v1"));
        verify(settingsService).authorize(TEST_TENANT_ID, TEST_USER_ID, "v1");

        mockMvc.perform(delete(BASE + "/authorization")).andExpect(status().isOk());
        verify(settingsService).revoke(TEST_TENANT_ID, TEST_USER_ID);
    }

    @Test
    @DisplayName("MC-400：GET /accounts 只下发掩码摘要（无密文 / 无凭据）")
    void accountsAreMasked() throws Exception {
        when(accountService.list(TEST_TENANT_ID)).thenReturn(List.of(
                new TenantWaybillAccountService.AccountSummary("sf", "kuaidi100", "default", "verified",
                        OffsetDateTime.now())));

        mockMvc.perform(get(BASE + "/accounts"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accounts[0].carrierCode").value("sf"))
                .andExpect(jsonPath("$.data.accounts[0].status").value("verified"))
                .andExpect(jsonPath("$.data.accounts[0].credentialCiphertext").doesNotExist())
                .andExpect(jsonPath("$.data.accounts[0].credentials").doesNotExist());
    }

    @Test
    @DisplayName("MC-400：POST /accounts 把 carrierCode + credentials 交给服务，响应仍只掩码")
    void upsertAccountPassesCredentialsButNeverEchoesThem() throws Exception {
        when(accountService.upsert(eq(TEST_TENANT_ID), eq("sf"), eq("kuaidi100"), eq("default"), any()))
                .thenReturn(new TenantWaybillAccountService.AccountSummary("sf", "kuaidi100", "default",
                        "unverified", null));

        mockMvc.perform(post(BASE + "/accounts").contentType(APPLICATION_JSON)
                        .content("{\"carrierCode\":\"sf\",\"provider\":\"kuaidi100\",\"accountKind\":\"default\","
                                + "\"credentials\":{\"apiKey\":\"k-1\",\"apiSecret\":\"s-1\"}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("unverified"))
                .andExpect(jsonPath("$.data.credentials").doesNotExist())
                .andExpect(jsonPath("$.data.credentialCiphertext").doesNotExist());

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, Object>> captor = ArgumentCaptor.forClass(Map.class);
        verify(accountService).upsert(eq(TEST_TENANT_ID), eq("sf"), eq("kuaidi100"), eq("default"),
                captor.capture());
        assertThat(captor.getValue()).containsEntry("apiKey", "k-1").containsEntry("apiSecret", "s-1");
    }

    @Test
    @DisplayName("MC-400：DELETE /accounts/{carrier} 软删")
    void deleteAccountDelegates() throws Exception {
        mockMvc.perform(delete(BASE + "/accounts/sf"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.deleted").value(true));
        verify(accountService).delete(TEST_TENANT_ID, "sf");
    }

    @Test
    @DisplayName("MC-400：verify 对未接入承运商 ⇒ 422 WAYBILL_CARRIER_UNSUPPORTED，不标 verified")
    void verifyRejectsUnsupportedCarrier() throws Exception {
        when(registry.carrierOf("sf")).thenReturn(carrier("sf", "顺丰速运", false));

        mockMvc.perform(post(BASE + "/accounts/sf/verify"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.error.code")
                        .value(WaybillUnsupportedException.CODE_CARRIER_UNSUPPORTED));
        verify(accountService, never()).markVerified(anyLong(), any());
    }

    @Test
    @DisplayName("MC-400：verify 对已接入承运商 ⇒ markVerified（真实探测留 P1b）")
    void verifyMarksSupportedCarrierVerified() throws Exception {
        when(registry.carrierOf("sf")).thenReturn(carrier("sf", "顺丰速运", true));
        when(accountService.markVerified(TEST_TENANT_ID, "sf")).thenReturn(
                new TenantWaybillAccountService.AccountSummary("sf", "kuaidi100", "default", "verified",
                        OffsetDateTime.now()));

        mockMvc.perform(post(BASE + "/accounts/sf/verify"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("verified"));
        verify(accountService).markVerified(TEST_TENANT_ID, "sf");
    }

    @Test
    @DisplayName("隐藏开关：GET /carriers 仍可读但下发 featureEnabled=false（能力位照常）")
    void carriersReportFeatureDisabledWhileStayingReadable() throws Exception {
        when(waybillService.capabilities(TEST_TENANT_ID)).thenReturn(capabilities(false, "NOT_AUTHORIZED"));
        MockMvc disabled = mockMvcWithFeature(false);

        disabled.perform(get(BASE + "/carriers"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.featureEnabled").value(false))
                .andExpect(jsonPath("$.data.carriers").isNotEmpty())
                .andExpect(jsonPath("$.data.canCreate").doesNotExist());
        verify(waybillService).capabilities(TEST_TENANT_ID);
    }

    @Test
    @DisplayName("隐藏开关：所有写面 404 WAYBILL_FEATURE_DISABLED，且在任何依赖调用之前拦下")
    void featureDisabledBlocksEveryWriteEndpointBeforeAnyDependency() throws Exception {
        MockMvc disabled = mockMvcWithFeature(false);

        String[][] endpoints = {
                {"POST", "/orders/o-1/waybill"},
                {"POST", "/waybills/batch"},
                {"GET", "/authorization"},
                {"PUT", "/authorization"},
                {"DELETE", "/authorization"},
                {"GET", "/accounts"},
                {"POST", "/accounts"},
                {"DELETE", "/accounts/sf"},
                {"POST", "/accounts/sf/verify"},
                {"PUT", "/carrier-config"},
        };
        for (String[] endpoint : endpoints) {
            var request = switch (endpoint[0]) {
                case "POST" -> post(BASE + endpoint[1]).contentType(APPLICATION_JSON).content("{}");
                case "PUT" -> put(BASE + endpoint[1]).contentType(APPLICATION_JSON).content("{}");
                case "DELETE" -> delete(BASE + endpoint[1]);
                default -> get(BASE + endpoint[1]);
            };
            disabled.perform(request)
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.error.code")
                            .value(WaybillFeatureGate.CODE_FEATURE_DISABLED));
        }
        verifyNoInteractions(waybillService, batchService, settingsService, accountService,
                configService, orderContextService, registry);
    }

    @Test
    @DisplayName("判据 5：权限面 —— 读 production:view / 写 system:manage / 取号与批量 order:update")
    void permissionSurfaceIsExplicit() throws Exception {
        assertThat(WaybillController.class.getMethod("carriers").getAnnotation(RequirePermission.class).value())
                .isEqualTo("production:view");
        assertThat(WaybillController.class.getMethod("updateCarrierConfig", Map.class)
                .getAnnotation(RequirePermission.class).value()).isEqualTo("system:manage");
        assertThat(WaybillController.class.getMethod("create", String.class, Map.class)
                .getAnnotation(RequirePermission.class).value()).isEqualTo("order:update");
        assertThat(WaybillController.class.getMethod("batchCreate", Map.class)
                .getAnnotation(RequirePermission.class).value()).isEqualTo("order:update");
        assertThat(WaybillController.class.getMethod("authorization")
                .getAnnotation(RequirePermission.class).value()).isEqualTo("production:view");
        assertThat(WaybillController.class.getMethod("authorize", Map.class)
                .getAnnotation(RequirePermission.class).value()).isEqualTo("system:manage");
        assertThat(WaybillController.class.getMethod("revokeAuthorization")
                .getAnnotation(RequirePermission.class).value()).isEqualTo("system:manage");
        assertThat(WaybillController.class.getMethod("accounts")
                .getAnnotation(RequirePermission.class).value()).isEqualTo("production:view");
        assertThat(WaybillController.class.getMethod("upsertAccount", Map.class)
                .getAnnotation(RequirePermission.class).value()).isEqualTo("system:manage");
        assertThat(WaybillController.class.getMethod("deleteAccount", String.class)
                .getAnnotation(RequirePermission.class).value()).isEqualTo("system:manage");
        assertThat(WaybillController.class.getMethod("verifyAccount", String.class)
                .getAnnotation(RequirePermission.class).value()).isEqualTo("system:manage");
    }
}
