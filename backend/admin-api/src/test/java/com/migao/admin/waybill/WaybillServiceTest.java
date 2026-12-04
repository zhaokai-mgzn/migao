// case_ids: MC-216, MC-219, MC-400
package com.migao.admin.waybill;

import com.migao.admin.entity.Order;
import com.migao.admin.entity.WaybillOrder;
import com.migao.admin.exception.BusinessException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Field;
import java.lang.reflect.RecordComponent;
import java.math.BigDecimal;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 取号编排判据（issue #8698 P0 + P1a 就绪门禁 / 回放，issue #9573）。
 *
 * <p>🔴 <b>判据 1 = 取号不改变订单状态</b>：① 结构判据（字段类型里没有订单依赖）
 * + ② 行为判据（成功路径后订单 status 逐字不变），二者都会红。</p>
 *
 * <p>P1a 新增判据（MC-400）：</p>
 * <ul>
 *   <li>就绪门禁（未授权 / 未配置 / 未验证）⇒ 422 具名原因 + <b>provider 零调用</b>；</li>
 *   <li>请求里的 {@code carrierCode} 覆盖租户配置；</li>
 *   <li>已有活跃运单 ⇒ <b>回放</b>（provider 零调用，也不再判就绪）；</li>
 *   <li>结果带 {@code waybillId} 且**没有** status 字段。</li>
 * </ul>
 *
 * <p>红证形态：把就绪门禁那一行删掉 ⇒ 「未授权 ⇒ 422 + 零外呼」红；
 * 把回放改成「先调 provider」⇒ 回放用例的零调用断言红；把 {@code assertCreatable()} 移到
 * {@code provider.create()} 之后 ⇒ 脏地址用例的零调用断言红。</p>
 */
@DisplayName("WaybillService 取号编排（P0 取号≠发货 + P1a 就绪门禁）")
class WaybillServiceTest {

    private static final Long TENANT = 9L;

    private TenantLogisticsConfigService config;
    private TenantWaybillReadinessService readiness;
    private WaybillOrderStore store;

    /** 记录调用次数的替身 provider（用于证明「门禁拦下时不产生任何外呼」）。 */
    private static final class RecordingProvider implements WaybillProvider {
        final AtomicInteger createCalls = new AtomicInteger();

        @Override
        public String carrierCode() {
            return "sf";
        }

        @Override
        public boolean canCreate() {
            return true;
        }

        @Override
        public boolean canCancel() {
            return false;
        }

        @Override
        public WaybillCreateResult create(WaybillCreateRequest request) {
            createCalls.incrementAndGet();
            return new WaybillCreateResult("SF" + request.orderId(), "sf", "顺丰速运", null);
        }
    }

    /** 声明 ∧ 实现都在场的注册表（= P1 接入顺丰之后的形态；P1a 生产目录仍全 false）。 */
    private static CarrierRegistry registryWithCapableSf(WaybillProvider provider) {
        List<CarrierCatalogue.Entry> catalogue = List.of(
                new CarrierCatalogue.Entry("sf", "顺丰速运", "express", true, false));
        return new CarrierRegistry(catalogue, List.of(provider, new ManualWaybillProvider()));
    }

    /** 生产形态注册表：只有 manual provider（P1a 的生产目录 canCreate 全 false）。 */
    private static CarrierRegistry productionRegistry() {
        return new CarrierRegistry(List.of(new ManualWaybillProvider()));
    }

    private static WaybillCreateRequest validRequest(String orderId) {
        return new WaybillCreateRequest(orderId, "张三", "13800000000",
                "杭州市西湖区文三路 1 号 3 幢", 1, new BigDecimal("1.0"), null);
    }

    private WaybillService serviceWith(CarrierRegistry registry) {
        return new WaybillService(registry, config, readiness, store);
    }

    private void stubWaybillRow(String waybillId) {
        when(store.create(anyLong(), anyString(), anyString(), anyString(), anyString(), any(), any()))
                .thenAnswer(invocation -> WaybillOrder.builder()
                        .id(waybillId)
                        .tenantId(TENANT)
                        .orderId(invocation.getArgument(1))
                        .carrierCode(invocation.getArgument(2))
                        .trackingNo(invocation.getArgument(4))
                        .status(WaybillOrder.STATUS_CREATED)
                        .build());
    }

    @BeforeEach
    void setUp() {
        config = mock(TenantLogisticsConfigService.class);
        readiness = mock(TenantWaybillReadinessService.class);
        store = mock(WaybillOrderStore.class);
        // 默认就绪（各用例按需覆盖成「拦下」）
        when(readiness.reasonFor(anyLong(), anyString())).thenReturn(null);
    }

    @Test
    @DisplayName("判据 4：没配承运商 ⇒ manual 兜底，422 + 可行动文案，且 provider 零调用")
    void unconfiguredTenantFallsBackToManualWithoutAnyCall() {
        when(config.configuredCarrierCode(TENANT)).thenReturn(null);
        RecordingProvider provider = new RecordingProvider();
        WaybillService service = serviceWith(productionRegistry());

        assertThatThrownBy(() -> service.create(TENANT, "o-1", validRequest("o-1")))
                .isInstanceOf(WaybillUnsupportedException.class)
                .hasFieldOrPropertyWithValue("httpStatus", 422)
                .hasMessageContaining("手填单号");
        assertThat(provider.createCalls.get()).as("manual 兜底不得产生任何外呼").isZero();
    }

    @Test
    @DisplayName("判据 4b：配了未接入的承运商（sja）⇒ 同一出口，仍零外呼")
    void configuredButUnconnectedCarrierAlsoFallsBackWithoutAnyCall() {
        when(config.configuredCarrierCode(TENANT)).thenReturn("sja");
        RecordingProvider provider = new RecordingProvider();
        WaybillService service = serviceWith(productionRegistry());

        assertThatThrownBy(() -> service.create(TENANT, "o-2", validRequest("o-2")))
                .isInstanceOf(WaybillUnsupportedException.class)
                .hasMessageContaining("四季安物流")
                .hasMessageContaining("手填单号");
        assertThat(provider.createCalls.get()).isZero();
    }

    @Test
    @DisplayName("判据 3：脏地址 ⇒ 422，且**在调 provider 之前**就拦住（不拿脏地址下单）")
    void dirtyAddressFailsClosedBeforeProviderIsCalled() {
        when(config.configuredCarrierCode(TENANT)).thenReturn("sf");
        RecordingProvider provider = new RecordingProvider();
        WaybillService service = serviceWith(registryWithCapableSf(provider));

        assertThatThrownBy(() -> service.create(TENANT, "o-3",
                new WaybillCreateRequest("o-3", "张三", "13800000000", "   ", 1, null, null)))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "WAYBILL_ADDRESS_MISSING")
                .hasFieldOrPropertyWithValue("httpStatus", 422);
        assertThatThrownBy(() -> service.create(TENANT, "o-3",
                new WaybillCreateRequest("o-3", "张三", "13800000000", "浙江省", 1, null, null)))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "WAYBILL_ADDRESS_INCOMPLETE");
        assertThat(provider.createCalls.get()).as("脏地址不得产生任何外呼").isZero();
        verify(store, never()).create(anyLong(), anyString(), anyString(), anyString(), anyString(), any(), any());
    }

    @Test
    @DisplayName("MC-400 就绪门禁（未授权）⇒ 422 具名原因，provider 零调用、运单不落库")
    void readinessGateBlocksUnAuthorizedTenantWithoutAnyCall() {
        when(config.configuredCarrierCode(TENANT)).thenReturn("sf");
        when(readiness.reasonFor(TENANT, "sf")).thenReturn(TenantWaybillReadinessService.NOT_AUTHORIZED);
        RecordingProvider provider = new RecordingProvider();
        WaybillService service = serviceWith(registryWithCapableSf(provider));

        assertThatThrownBy(() -> service.create(TENANT, "o-4", validRequest("o-4")))
                .isInstanceOf(WaybillUnsupportedException.class)
                .hasFieldOrPropertyWithValue("code", WaybillUnsupportedException.CODE_NOT_READY)
                .hasFieldOrPropertyWithValue("reason", TenantWaybillReadinessService.NOT_AUTHORIZED)
                .hasFieldOrPropertyWithValue("httpStatus", 422)
                .hasMessageContaining("尚未签署物流取号授权");
        assertThat(provider.createCalls.get()).as("未就绪不得产生任何外呼").isZero();
        verify(store, never()).create(anyLong(), anyString(), anyString(), anyString(), anyString(), any(), any());
    }

    @Test
    @DisplayName("MC-400 就绪门禁（有授权、该承运商未验证）⇒ CARRIER_NOT_VERIFIED，零外呼")
    void readinessGateBlocksUnverifiedCarrierWithoutAnyCall() {
        when(config.configuredCarrierCode(TENANT)).thenReturn("sf");
        when(readiness.reasonFor(TENANT, "sf")).thenReturn(TenantWaybillReadinessService.CARRIER_NOT_VERIFIED);
        RecordingProvider provider = new RecordingProvider();
        WaybillService service = serviceWith(registryWithCapableSf(provider));

        assertThatThrownBy(() -> service.create(TENANT, "o-5", validRequest("o-5")))
                .isInstanceOf(WaybillUnsupportedException.class)
                .hasFieldOrPropertyWithValue("reason", TenantWaybillReadinessService.CARRIER_NOT_VERIFIED);
        assertThat(provider.createCalls.get()).isZero();
    }

    @Test
    @DisplayName("MC-400 请求里的 carrierCode 覆盖租户配置（本次指定优先）")
    void requestCarrierCodeOverridesTenantConfig() {
        when(config.configuredCarrierCode(TENANT)).thenReturn("sja");
        RecordingProvider provider = new RecordingProvider();
        stubWaybillRow("w-sf");
        WaybillService service = serviceWith(registryWithCapableSf(provider));

        WaybillCreateRequest request = new WaybillCreateRequest("o-6", "张三", "13800000000",
                "杭州市西湖区文三路 1 号 3 幢", 1, new BigDecimal("1.0"), "sf");
        WaybillCreateResult result = service.create(TENANT, "o-6", request);

        assertThat(provider.createCalls.get()).isEqualTo(1);
        assertThat(result.carrierCode()).isEqualTo("sf");
        assertThat(result.waybillId()).isEqualTo("w-sf");
        verify(store).create(eq(TENANT), eq("o-6"), eq("sf"), eq("sf"), eq("SFo-6"), any(), any());
    }

    @Test
    @DisplayName("MC-400 已登记但未接入的显式承运商 ⇒ 422（不静默落到 manual）")
    void explicitUnregisteredCarrierIsRejected() {
        when(config.configuredCarrierCode(TENANT)).thenReturn("sf");
        RecordingProvider provider = new RecordingProvider();
        WaybillService service = serviceWith(registryWithCapableSf(provider));

        WaybillCreateRequest request = new WaybillCreateRequest("o-7", "张三", "13800000000",
                "杭州市西湖区文三路 1 号 3 幢", 1, null, "not-a-carrier");
        assertThatThrownBy(() -> service.create(TENANT, "o-7", request))
                .isInstanceOf(WaybillUnsupportedException.class)
                .hasFieldOrPropertyWithValue("code", WaybillUnsupportedException.CODE_CARRIER_UNSUPPORTED);
        assertThat(provider.createCalls.get()).isZero();
    }

    @Test
    @DisplayName("MC-400 已有活跃运单 ⇒ 直接回放（provider 零调用、不再判就绪）")
    void activeWaybillIsReplayedWithoutAnyProviderCall() {
        when(config.configuredCarrierCode(TENANT)).thenReturn("sf");
        when(store.findActive(TENANT, "o-8")).thenReturn(WaybillOrder.builder()
                .id("w-8").tenantId(TENANT).orderId("o-8").carrierCode("sf")
                .trackingNo("SF-EXISTING").status(WaybillOrder.STATUS_CREATED).build());
        RecordingProvider provider = new RecordingProvider();
        WaybillService service = serviceWith(registryWithCapableSf(provider));

        WaybillCreateResult result = service.create(TENANT, "o-8", validRequest("o-8"));

        assertThat(result.trackingNo()).isEqualTo("SF-EXISTING");
        assertThat(result.carrierName()).isEqualTo("顺丰速运");
        assertThat(result.waybillId()).isEqualTo("w-8");
        assertThat(provider.createCalls.get()).as("回放不得再取一次号（重复计费）").isZero();
        verify(readiness, never()).reasonFor(anyLong(), anyString());
        verify(store, never()).create(anyLong(), anyString(), anyString(), anyString(), anyString(), any(), any());
    }

    @Test
    @DisplayName("判据 1（行为）：取号成功路径 ⇒ 订单状态逐字不变（付了款的单仍是 confirmed）")
    void createDoesNotChangeOrderStatus() {
        when(config.configuredCarrierCode(TENANT)).thenReturn("sf");
        RecordingProvider provider = new RecordingProvider();
        stubWaybillRow("w-9");
        WaybillService service = serviceWith(registryWithCapableSf(provider));

        // 观测点：一张「已确认、待发货」的真实订单实体（取号前后状态必须一样）
        Order order = new Order();
        order.setId("o-9");
        order.setStatus("confirmed");
        String before = order.getStatus();

        WaybillCreateResult result = service.create(TENANT, order.getId(), validRequest(order.getId()));

        assertThat(result.trackingNo()).isEqualTo("SFo-9");
        assertThat(result.waybillId()).isEqualTo("w-9");
        assertThat(order.getStatus()).as("取号 ≠ 发货：取号成功不得改订单状态").isEqualTo(before);
        // 结果体里**没有**状态字段（有它就会被「顺手」当成发货依据）；P1a 的 waybillId 不是状态
        assertThat(List.of(WaybillCreateResult.class.getRecordComponents()).stream().map(RecordComponent::getName))
                .contains("waybillId")
                .doesNotContain("status", "orderStatus", "shipped");
    }

    @Test
    @DisplayName("判据 1（结构）：WaybillService 不持有任何订单类型依赖（注入状态写 ⇒ 当场红并具名）")
    void waybillServiceStructurallyCannotWriteOrderStatus() {
        for (Field field : WaybillService.class.getDeclaredFields()) {
            assertThat(field.getType().getSimpleName())
                    .as("取号路径出现了订单依赖字段 %s（类型 %s）—— 取号不得碰订单状态",
                            field.getName(), field.getType().getSimpleName())
                    .doesNotStartWith("Order");
        }
        assertThat(WaybillService.class.getName()).doesNotContain("Order");
    }

    @Test
    @DisplayName("判据 2 + MC-400：能力面同时下发生效承运商、兜底标记与就绪门禁")
    void capabilitiesExposeReadinessAndFallbackFlag() {
        when(config.configuredCarrierCode(TENANT)).thenReturn("sja");
        when(readiness.readiness(TENANT)).thenReturn(new TenantWaybillReadinessService.Readiness(
                false, TenantWaybillReadinessService.NOT_AUTHORIZED, List.of("sf")));
        WaybillService service = serviceWith(productionRegistry());

        WaybillService.WaybillCapabilities caps = service.capabilities(TENANT);

        assertThat(caps.configuredCarrier()).isEqualTo("sja");
        assertThat(caps.effectiveCarrier().displayName()).isEqualTo("四季安物流");
        assertThat(caps.effectiveCarrier().canCreate()).isFalse();
        assertThat(caps.manualFallback()).isTrue();
        assertThat(caps.carriers()).extracting(Carrier::code).contains("manual", "sja", "sf");
        assertThat(caps.tenantReady()).isFalse();
        assertThat(caps.readinessReason()).isEqualTo(TenantWaybillReadinessService.NOT_AUTHORIZED);
        assertThat(caps.verifiedCarriers()).containsExactly("sf");
        assertThat(caps.carrierReadiness()).containsKeys("manual", "sja", "sf");
        assertThat(caps.carrierReadiness().get("sja").ready()).isFalse();
        assertThat(caps.carrierReadiness().get("sja").reason())
                .isEqualTo(TenantWaybillReadinessService.NOT_AUTHORIZED);
    }

    @Test
    @DisplayName("MC-400 租户就绪但某承运商未验证 ⇒ carrierReadiness 给 CARRIER_NOT_VERIFIED")
    void carrierReadinessDistinguishesTenantLevelFromCarrierLevel() {
        when(config.configuredCarrierCode(TENANT)).thenReturn("sf");
        when(readiness.readiness(TENANT)).thenReturn(new TenantWaybillReadinessService.Readiness(
                true, null, List.of("sf")));
        WaybillService service = serviceWith(productionRegistry());

        WaybillService.WaybillCapabilities caps = service.capabilities(TENANT);

        assertThat(caps.tenantReady()).isTrue();
        assertThat(caps.readinessReason()).isNull();
        assertThat(caps.carrierReadiness().get("sf").ready()).isTrue();
        assertThat(caps.carrierReadiness().get("manual").ready()).isFalse();
        assertThat(caps.carrierReadiness().get("manual").reason())
                .isEqualTo(TenantWaybillReadinessService.CARRIER_NOT_VERIFIED);
    }
}
