// case_ids: MC-400
package com.migao.admin.service;

import com.migao.admin.entity.Order;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 取号订单上下文判据（issue #9573 P1a）。
 *
 * <p>三条前置逐条钉住：订单不存在 / 不属于本租户 ⇒ <b>404</b>（不泄露存在性）；
 * 状态不在 {@code OrderShipmentService.SHIPPABLE_FROM} ⇒ <b>422 ORDER_NOT_SHIPPABLE</b>；
 * 成立时把收货人 / 电话 / 地址 / 承运商一起交出来（控制器据此补全取号请求）。</p>
 *
 * <p>红证：把租户校验删掉 ⇒ 跨租户用例红；把状态判断删掉 ⇒ 不可发货用例红。</p>
 */
@DisplayName("WaybillOrderContextService 取号订单上下文（issue #9573 P1a）")
class WaybillOrderContextServiceTest {

    private static final Long TENANT = 21L;

    private OrderMapper orderMapper;
    private WaybillOrderContextService service;

    @BeforeEach
    void setUp() {
        orderMapper = mock(OrderMapper.class);
        service = new WaybillOrderContextService(orderMapper);
    }

    private static Order order(String id, Long tenantId, String status) {
        Order order = new Order();
        order.setId(id);
        order.setTenantId(tenantId);
        order.setStatus(status);
        order.setCustomerName("张三");
        order.setCustomerPhone("13800000000");
        order.setCustomerAddress("杭州市西湖区文三路 1 号 3 幢");
        order.setLogisticsCompany("顺丰速运");
        order.setLogisticsType("express");
        return order;
    }

    @Test
    @DisplayName("可发货订单 ⇒ 返回收货信息 / 承运商 / 状态（控制器据此补全请求）")
    void loadsContextForShippableOrder() {
        when(orderMapper.selectById("o-1")).thenReturn(order("o-1", TENANT, "confirmed"));

        WaybillOrderContextService.OrderContext context = service.load(TENANT, "o-1");

        assertThat(context.orderId()).isEqualTo("o-1");
        assertThat(context.receiverName()).isEqualTo("张三");
        assertThat(context.receiverPhone()).isEqualTo("13800000000");
        assertThat(context.receiverAddress()).isEqualTo("杭州市西湖区文三路 1 号 3 幢");
        assertThat(context.logisticsCompany()).isEqualTo("顺丰速运");
        assertThat(context.logisticsType()).isEqualTo("express");
        assertThat(context.status()).isEqualTo("confirmed");
    }

    @Test
    @DisplayName("订单不存在 ⇒ 404（不编默认上下文）")
    void missingOrderIs404() {
        when(orderMapper.selectById("o-x")).thenReturn(null);

        assertThatThrownBy(() -> service.load(TENANT, "o-x"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "NOT_FOUND")
                .hasFieldOrPropertyWithValue("httpStatus", 404);
    }

    @Test
    @DisplayName("跨租户 ⇒ 404（不泄露「这个 id 存在」）")
    void otherTenantOrderIs404() {
        when(orderMapper.selectById("o-2")).thenReturn(order("o-2", 999L, "confirmed"));

        assertThatThrownBy(() -> service.load(TENANT, "o-2"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "NOT_FOUND")
                .hasFieldOrPropertyWithValue("httpStatus", 404);
    }

    @Test
    @DisplayName("待付款可发货（issue #10458）；cancelled / completed 不可发货")
    void pendingIsShippableButTerminalStatesAreNot() {
        when(orderMapper.selectById("o-3")).thenReturn(order("o-3", TENANT, "pending"));
        when(orderMapper.selectById("o-4")).thenReturn(order("o-4", TENANT, "cancelled"));
        when(orderMapper.selectById("o-5")).thenReturn(order("o-5", TENANT, "completed"));

        assertThat(service.load(TENANT, "o-3").status()).isEqualTo("pending");
        assertThatThrownBy(() -> service.load(TENANT, "o-4"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", WaybillOrderContextService.ORDER_NOT_SHIPPABLE);
        assertThatThrownBy(() -> service.load(TENANT, "o-5"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", WaybillOrderContextService.ORDER_NOT_SHIPPABLE);
    }
}
