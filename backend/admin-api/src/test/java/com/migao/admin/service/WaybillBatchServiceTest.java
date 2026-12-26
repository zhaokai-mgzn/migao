// case_ids: MC-401
package com.migao.admin.service;

import com.migao.admin.entity.WaybillOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.waybill.WaybillCreateRequest;
import com.migao.admin.waybill.WaybillCreateResult;
import com.migao.admin.waybill.WaybillOrderStore;
import com.migao.admin.waybill.WaybillService;
import com.migao.admin.waybill.WaybillUnsupportedException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Field;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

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
 * 批量预绑定判据（issue #9573 P1a / MC-401）。
 *
 * <ul>
 *   <li><b>部分成功</b>：一单成功、一单不可发货被跳过、一单已有活跃运单被复用；</li>
 *   <li><b>上限 20</b>：超限 ⇒ 422，且**零调用**（不先跑前 20 单再报错）；</li>
 *   <li><b>不改订单状态</b>：本服务结构性不持有任何订单写入口（OrderMapper / OrderService /
 *       OrderLifecycleService / OrderShipmentService），订单只经 {@link WaybillOrderContextService} 读。</li>
 * </ul>
 *
 * <p>红证：把上限判断删掉 ⇒ 超限用例红；把 {@code reused} 判定删掉 ⇒ 部分成功用例的
 * status 断言红；给本类加一个 {@code OrderMapper} 字段 ⇒ 结构判据红并具名。</p>
 */
@DisplayName("WaybillBatchService 批量预绑定（issue #9573 P1a）")
class WaybillBatchServiceTest {

    private static final Long TENANT = 3L;

    private WaybillOrderContextService contextService;
    private WaybillService waybillService;
    private WaybillOrderStore orderStore;
    private WaybillBatchService service;

    @BeforeEach
    void setUp() {
        contextService = mock(WaybillOrderContextService.class);
        waybillService = mock(WaybillService.class);
        orderStore = mock(WaybillOrderStore.class);
        service = new WaybillBatchService(contextService, waybillService, orderStore);
    }

    private static WaybillOrderContextService.OrderContext context(String orderId) {
        return new WaybillOrderContextService.OrderContext(orderId, "张三", "13800000000",
                "杭州市西湖区文三路 1 号 3 幢", "顺丰速运", "express", "confirmed");
    }

    @Test
    @DisplayName("部分成功：created + skipped（不可发货）+ reused（已有活跃运单）")
    void partialSuccessSkipsAndReuses() {
        when(contextService.load(TENANT, "o1")).thenReturn(context("o1"));
        when(contextService.load(TENANT, "o2")).thenThrow(new BusinessException(
                WaybillOrderContextService.ORDER_NOT_SHIPPABLE, "订单当前状态（cancelled）不可取号", 422));
        when(contextService.load(TENANT, "o3")).thenReturn(context("o3"));
        when(orderStore.findActive(TENANT, "o3")).thenReturn(WaybillOrder.builder()
                .id("w3").tenantId(TENANT).orderId("o3").carrierCode("sf")
                .trackingNo("T3").status(WaybillOrder.STATUS_CREATED).build());
        when(waybillService.create(eq(TENANT), eq("o1"), any(WaybillCreateRequest.class)))
                .thenReturn(new WaybillCreateResult("T1", "sf", "顺丰速运", "w1"));
        when(waybillService.create(eq(TENANT), eq("o3"), any(WaybillCreateRequest.class)))
                .thenReturn(new WaybillCreateResult("T3", "sf", "顺丰速运", "w3"));

        WaybillBatchService.BatchResult result = service.create(
                TENANT, List.of("o1", "o2", "o3"), "sf", 1, new BigDecimal("2.5"));

        assertThat(result.total()).isEqualTo(3);
        assertThat(result.succeeded()).isEqualTo(2);
        assertThat(result.skipped()).isEqualTo(1);
        assertThat(result.failed()).isZero();
        assertThat(result.items()).extracting(WaybillBatchService.BatchItem::status)
                .containsExactly("created", "skipped", "reused");
        assertThat(result.items().get(0).waybillId()).isEqualTo("w1");
        assertThat(result.items().get(1).reason()).isEqualTo(WaybillOrderContextService.ORDER_NOT_SHIPPABLE);
        assertThat(result.items().get(2).trackingNo()).isEqualTo("T3");
    }

    @Test
    @DisplayName("上限 20：超限 ⇒ 422 + 可行动文案，且一条都不处理（零调用）")
    void rejectsMoreThanMaxBatchWithoutAnyWork() {
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < WaybillBatchService.MAX_BATCH + 1; i++) {
            ids.add("o" + i);
        }

        assertThatThrownBy(() -> service.create(TENANT, ids, null, null, null))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", WaybillBatchService.BATCH_TOO_LARGE)
                .hasFieldOrPropertyWithValue("httpStatus", 422)
                .hasMessageContaining("单批最多 20 单");
        verify(contextService, never()).load(anyLong(), anyString());
        verify(waybillService, never()).create(anyLong(), anyString(), any());
    }

    @Test
    @DisplayName("空列表 ⇒ 422（不是静默成功）")
    void emptyOrderIdsRejected() {
        assertThatThrownBy(() -> service.create(TENANT, List.of(), null, null, null))
                .isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> service.create(TENANT, null, null, null, null))
                .isInstanceOf(BusinessException.class);
    }

    @Test
    @DisplayName("订单不存在 ⇒ failed + ORDER_NOT_FOUND（不中断整批）")
    void missingOrderIsFailedButBatchContinues() {
        when(contextService.load(TENANT, "o-missing")).thenThrow(BusinessException.notFound("订单"));
        when(contextService.load(TENANT, "o-ok")).thenReturn(context("o-ok"));
        when(waybillService.create(eq(TENANT), eq("o-ok"), any())).thenReturn(
                new WaybillCreateResult("T2", "sf", "顺丰速运", "w2"));

        WaybillBatchService.BatchResult result = service.create(
                TENANT, List.of("o-missing", "o-ok"), null, null, null);

        assertThat(result.failed()).isEqualTo(1);
        assertThat(result.succeeded()).isEqualTo(1);
        assertThat(result.items().get(0).status()).isEqualTo("failed");
        assertThat(result.items().get(0).reason()).isEqualTo("ORDER_NOT_FOUND");
    }

    @Test
    @DisplayName("地址不全 ⇒ skipped（不是 failed：缺信息可修复）")
    void addressIncompleteIsSkipped() {
        when(contextService.load(TENANT, "o1")).thenReturn(context("o1"));
        when(waybillService.create(eq(TENANT), eq("o1"), any()))
                .thenThrow(new BusinessException("WAYBILL_ADDRESS_INCOMPLETE", "地址过短", 422));

        WaybillBatchService.BatchResult result = service.create(TENANT, List.of("o1"), null, null, null);

        assertThat(result.skipped()).isEqualTo(1);
        assertThat(result.items().get(0).status()).isEqualTo("skipped");
        assertThat(result.items().get(0).reason()).isEqualTo("WAYBILL_ADDRESS_INCOMPLETE");
    }

    @Test
    @DisplayName("未就绪 ⇒ skipped + 具名就绪原因（前端能直接给下一步动作）")
    void notReadyIsSkippedWithNamedReason() {
        when(contextService.load(TENANT, "o1")).thenReturn(context("o1"));
        when(waybillService.create(eq(TENANT), eq("o1"), any()))
                .thenThrow(WaybillUnsupportedException.notReady("NOT_AUTHORIZED"));

        WaybillBatchService.BatchResult result = service.create(TENANT, List.of("o1"), null, null, null);

        assertThat(result.items().get(0).status()).isEqualTo("skipped");
        assertThat(result.items().get(0).reason()).isEqualTo("NOT_AUTHORIZED");
    }

    @Test
    @DisplayName("结构：批量服务不持有任何订单写入口（订单只读、不改状态）")
    void batchServiceHoldsNoOrderWriteEntry() {
        Set<String> forbidden = Set.of("OrderMapper", "OrderService", "OrderLifecycleService",
                "OrderShipmentService", "OrderShipmentOutcome");
        for (Field field : WaybillBatchService.class.getDeclaredFields()) {
            assertThat(field.getType().getSimpleName())
                    .as("批量取号不得持有订单写入口字段 %s（类型 %s）", field.getName(),
                            field.getType().getSimpleName())
                    .isNotIn(forbidden);
        }
        assertThat(WaybillBatchService.class.getDeclaredFields())
                .extracting(field -> field.getName())
                .doesNotContain("orderMapper", "orderService");
    }
}
