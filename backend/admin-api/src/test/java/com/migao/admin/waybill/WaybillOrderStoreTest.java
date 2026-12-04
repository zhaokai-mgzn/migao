// case_ids: MC-400
package com.migao.admin.waybill;

import com.migao.admin.entity.WaybillOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.WaybillRecordMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DuplicateKeyException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 运单记录写面判据（issue #9573 P1a / MC-400）。
 *
 * <p>核心不变式 = <b>一单一条活跃运单</b>：先查后写；并发撞唯一键 ⇒ 回读既有行；
 * 回读不到 ⇒ 原样抛出（绝不吞成「成功」）。发货绑定只允许 {@code created} ⇒ {@code shipped} 一次。</p>
 *
 * <p>红证：把 {@code create} 里的「先查活跃」删掉 ⇒ 回放用例红；把 {@code DuplicateKeyException}
 * 的 catch 删掉 ⇒ 撞键回读用例红。</p>
 */
@DisplayName("WaybillOrderStore 运单写面（issue #9573 P1a）")
class WaybillOrderStoreTest {

    private static final Long TENANT = 5L;

    private WaybillRecordMapper mapper;
    private WaybillOrderStore store;

    @BeforeEach
    void setUp() {
        mapper = mock(WaybillRecordMapper.class);
        store = new WaybillOrderStore(mapper);
    }

    private static WaybillOrder row(String id, String status) {
        return WaybillOrder.builder()
                .id(id)
                .tenantId(TENANT)
                .orderId("o-1")
                .carrierCode("sf")
                .provider("sf")
                .trackingNo("SF0001")
                .status(status)
                .deleted(0)
                .build();
    }

    @Test
    @DisplayName("无活跃运单 ⇒ 插入一条 created（deleted=0）")
    void createInsertsWhenNoActiveWaybill() {
        when(mapper.selectActiveByOrder(TENANT, "o-1")).thenReturn(null);

        WaybillOrder created = store.create(TENANT, "o-1", "sf", "sf", "SF0001", "req", "resp");

        assertThat(created.getStatus()).isEqualTo(WaybillOrder.STATUS_CREATED);
        assertThat(created.getDeleted()).isZero();
        assertThat(created.getTrackingNo()).isEqualTo("SF0001");
        assertThat(created.getRequestSnapshot()).isEqualTo("req");
        ArgumentCaptor<WaybillOrder> captor = ArgumentCaptor.forClass(WaybillOrder.class);
        verify(mapper).insert(captor.capture());
        assertThat(captor.getValue().getTenantId()).isEqualTo(TENANT);
    }

    @Test
    @DisplayName("已有活跃运单 ⇒ 直接回放，不再 insert（重复取号 = 重复计费）")
    void createReplaysExistingActiveWaybill() {
        WaybillOrder existing = row("w-existing", WaybillOrder.STATUS_CREATED);
        when(mapper.selectActiveByOrder(TENANT, "o-1")).thenReturn(existing);

        WaybillOrder result = store.create(TENANT, "o-1", "sf", "sf", "SF9999", "req", "resp");

        assertThat(result.getId()).isEqualTo("w-existing");
        verify(mapper, never()).insert(any(WaybillOrder.class));
    }

    @Test
    @DisplayName("并发撞唯一键 ⇒ 回读既有行返回（不是报错、也不是再写一条）")
    void createReloadsAfterDuplicateKey() {
        WaybillOrder raced = row("w-raced", WaybillOrder.STATUS_CREATED);
        when(mapper.selectActiveByOrder(TENANT, "o-1")).thenReturn(null, raced);
        when(mapper.insert(any(WaybillOrder.class))).thenThrow(new DuplicateKeyException("uk_waybill_orders_active_order"));

        WaybillOrder result = store.create(TENANT, "o-1", "sf", "sf", "SF0001", "req", "resp");

        assertThat(result.getId()).isEqualTo("w-raced");
    }

    @Test
    @DisplayName("撞唯一键但回读仍空（极窄窗口被软删）⇒ 原样抛出，绝不吞成成功")
    void createRethrowsWhenReloadStillEmpty() {
        when(mapper.selectActiveByOrder(TENANT, "o-1")).thenReturn(null);
        when(mapper.insert(any(WaybillOrder.class))).thenThrow(new DuplicateKeyException("uk_waybill_orders_active_order"));

        assertThatThrownBy(() -> store.create(TENANT, "o-1", "sf", "sf", "SF0001", "req", "resp"))
                .isInstanceOf(DuplicateKeyException.class);
    }

    @Test
    @DisplayName("发货绑定：created ⇒ shipped + 回填 shipmentId")
    void markShippedMovesCreatedToShipped() {
        WaybillOrder existing = row("w-1", WaybillOrder.STATUS_CREATED);
        when(mapper.selectById("w-1")).thenReturn(existing);

        WaybillOrder result = store.markShipped(TENANT, "w-1", "ship-1");

        assertThat(result.getStatus()).isEqualTo(WaybillOrder.STATUS_SHIPPED);
        assertThat(result.getShipmentId()).isEqualTo("ship-1");
        verify(mapper).updateById(existing);
    }

    @Test
    @DisplayName("发货绑定：非 created ⇒ 422，不写库（一张运单不许绑两次）")
    void markShippedRejectsNonCreated() {
        when(mapper.selectById("w-1")).thenReturn(row("w-1", WaybillOrder.STATUS_SHIPPED));

        assertThatThrownBy(() -> store.markShipped(TENANT, "w-1", "ship-2"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "WAYBILL_STATE_INVALID")
                .hasFieldOrPropertyWithValue("httpStatus", 422);
        verify(mapper, never()).updateById(any(WaybillOrder.class));
    }

    @Test
    @DisplayName("租户隔离：别的租户的运单 ⇒ findById 返回 null（不泄露存在性）")
    void findByIdIsTenantScoped() {
        WaybillOrder other = row("w-1", WaybillOrder.STATUS_CREATED);
        other.setTenantId(999L);
        when(mapper.selectById("w-1")).thenReturn(other);

        assertThat(store.findById(TENANT, "w-1")).isNull();
        assertThat(store.findById(999L, "w-1").getTenantId()).isEqualTo(999L);
    }
}
