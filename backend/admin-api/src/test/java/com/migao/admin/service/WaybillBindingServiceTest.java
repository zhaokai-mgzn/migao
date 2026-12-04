// case_ids: MC-402
package com.migao.admin.service;

import com.migao.admin.entity.WaybillOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.waybill.WaybillOrderStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 发货绑定判据（issue #9573 P1a / MC-402）。
 *
 * <p>五条前置逐条钉住：运单存在且本租户（否则 404）/ 订单一致 / 状态 created /
 * 运单号逐字一致 / 承运商显示名一致（{@code CarrierCatalogue.entryOf} 映射）——
 * 任一不成立都 **422 + 不写库**。一致时只调 {@code markShipped}（**零外呼**）。</p>
 *
 * <p>红证：把运单号一致性判断删掉 ⇒ 运单号不一致用例红（且 markShipped 被调用）；
 * 把租户校验去掉（findById 换成 selectById）⇒ 租户隔离用例红。</p>
 */
@DisplayName("WaybillBindingService 发货绑定（issue #9573 P1a）")
class WaybillBindingServiceTest {

    private static final Long TENANT = 11L;

    private WaybillOrderStore store;
    private WaybillBindingService service;

    @BeforeEach
    void setUp() {
        store = mock(WaybillOrderStore.class);
        service = new WaybillBindingService(store);
    }

    private static WaybillOrder row(String status) {
        return WaybillOrder.builder()
                .id("w-1")
                .tenantId(TENANT)
                .orderId("o-1")
                .carrierCode("sf")
                .trackingNo("SF0001")
                .status(status)
                .build();
    }

    @Test
    @DisplayName("一致 ⇒ markShipped（created ⇒ shipped + shipmentId），且只做本地写")
    void bindsWhenEverythingMatches() {
        when(store.findById(TENANT, "w-1")).thenReturn(row(WaybillOrder.STATUS_CREATED));
        when(store.markShipped(TENANT, "w-1", "ship-1"))
                .thenReturn(row(WaybillOrder.STATUS_SHIPPED));

        WaybillOrder bound = service.bind(TENANT, "w-1", "o-1", "SF0001", "顺丰速运", "ship-1");

        assertThat(bound.getStatus()).isEqualTo(WaybillOrder.STATUS_SHIPPED);
        verify(store).markShipped(TENANT, "w-1", "ship-1");
    }

    @Test
    @DisplayName("运单号不一致 ⇒ 422，绝不绑定")
    void trackingMismatchRejected() {
        when(store.findById(TENANT, "w-1")).thenReturn(row(WaybillOrder.STATUS_CREATED));

        assertThatThrownBy(() -> service.bind(TENANT, "w-1", "o-1", "SF-OTHER", "顺丰速运", "ship-1"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "WAYBILL_TRACKING_MISMATCH")
                .hasFieldOrPropertyWithValue("httpStatus", 422);
        verify(store, never()).markShipped(any(), anyString(), anyString());
    }

    @Test
    @DisplayName("订单不一致 ⇒ 422（不许把 A 单的运单记到 B 单）")
    void orderMismatchRejected() {
        when(store.findById(TENANT, "w-1")).thenReturn(row(WaybillOrder.STATUS_CREATED));

        assertThatThrownBy(() -> service.bind(TENANT, "w-1", "o-2", "SF0001", "顺丰速运", "ship-1"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "WAYBILL_ORDER_MISMATCH");
        verify(store, never()).markShipped(any(), anyString(), anyString());
    }

    @Test
    @DisplayName("承运商显示名不一致 ⇒ 422（顺丰的运单不许记成中通）")
    void carrierMismatchRejected() {
        when(store.findById(TENANT, "w-1")).thenReturn(row(WaybillOrder.STATUS_CREATED));

        assertThatThrownBy(() -> service.bind(TENANT, "w-1", "o-1", "SF0001", "中通快递", "ship-1"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "WAYBILL_CARRIER_MISMATCH");
        verify(store, never()).markShipped(any(), anyString(), anyString());
    }

    @Test
    @DisplayName("已发货 / 已取消的运单 ⇒ 422（一张运单不许绑两次）")
    void nonCreatedStateRejected() {
        when(store.findById(TENANT, "w-1")).thenReturn(row(WaybillOrder.STATUS_SHIPPED));

        assertThatThrownBy(() -> service.bind(TENANT, "w-1", "o-1", "SF0001", "顺丰速运", "ship-1"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "WAYBILL_STATE_INVALID");
        verify(store, never()).markShipped(any(), anyString(), anyString());
    }

    @Test
    @DisplayName("租户隔离：别的租户的运单 ⇒ 404（不泄露存在性），不写库")
    void otherTenantWaybillLooksMissing() {
        when(store.findById(TENANT, "w-1")).thenReturn(null);

        assertThatThrownBy(() -> service.bind(TENANT, "w-1", "o-1", "SF0001", "顺丰速运", "ship-1"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "NOT_FOUND")
                .hasFieldOrPropertyWithValue("httpStatus", 404);
        verify(store, never()).markShipped(any(), anyString(), anyString());
    }

    @Test
    @DisplayName("承运商未提交（空）⇒ 跳过显示名校验，但运单号一致性仍强校验")
    void blankCompanySkipsDisplayNameCheckOnly() {
        when(store.findById(TENANT, "w-1")).thenReturn(row(WaybillOrder.STATUS_CREATED));
        when(store.markShipped(TENANT, "w-1", "ship-1"))
                .thenReturn(row(WaybillOrder.STATUS_SHIPPED));

        WaybillOrder bound = service.bind(TENANT, "w-1", "o-1", "SF0001", null, "ship-1");

        assertThat(bound.getStatus()).isEqualTo(WaybillOrder.STATUS_SHIPPED);
        verify(store).markShipped(TENANT, "w-1", "ship-1");
    }
}
