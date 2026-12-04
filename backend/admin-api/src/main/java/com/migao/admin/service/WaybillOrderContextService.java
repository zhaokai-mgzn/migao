package com.migao.admin.service;

import com.migao.admin.entity.Order;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * 取号所需的**订单上下文**（issue #9573 P1a）。
 *
 * <p>为什么在 {@code service} 包而不在 {@code waybill} 包：取号路径结构性不得持有订单依赖
 * （P0 守卫 {@code test_waybill_p0_guards.py} MC-216 + {@code WaybillServiceTest} 的字段类型判据）。
 * 读订单是**取号的前置**，写订单状态仍是发货端点的 owner —— 所以「读」单独放在这里，
 * {@code waybill} 包只拿到一个不可变的 {@link OrderContext} 值对象。</p>
 *
 * <p>三条前置（全部在**任何外呼之前**）：订单存在 / 归属本租户 / 状态可发货。
 * 非本租户一律 404（不泄露「这个 id 存在但不属于你」）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class WaybillOrderContextService {

    /** 错误码：订单当前状态不可取号（仅「可发货」状态可）。 */
    public static final String ORDER_NOT_SHIPPABLE = "ORDER_NOT_SHIPPABLE";

    private final OrderMapper orderMapper;

    /**
     * 取号上下文（**只读快照**，不含任何订单写入口）。
     *
     * @param receiverName    收货人（{@code orders.customer_name}）
     * @param receiverPhone   收货电话（{@code orders.customer_phone}）
     * @param receiverAddress 收货地址（{@code orders.customer_address}）
     * @param logisticsCompany 订单上已选承运商显示名（可能为空）
     * @param logisticsType   快递 / 物流专线（可能为空）
     * @param status          订单当前状态（用于回显与排障）
     */
    public record OrderContext(
            String orderId,
            String receiverName,
            String receiverPhone,
            String receiverAddress,
            String logisticsCompany,
            String logisticsType,
            String status) {
    }

    /**
     * 读并校验取号上下文。
     *
     * @throws BusinessException 404：订单不存在 / 不属于本租户；422：状态不可取号
     */
    public OrderContext load(Long tenantId, String orderId) {
        Order order = orderId == null || orderId.isBlank() ? null : orderMapper.selectById(orderId);
        if (order == null || tenantId == null || !tenantId.equals(order.getTenantId())) {
            throw BusinessException.notFound("订单");
        }
        String status = order.getStatus();
        if (status == null || !OrderShipmentService.SHIPPABLE_FROM.contains(status)) {
            throw new BusinessException(ORDER_NOT_SHIPPABLE,
                    "订单当前状态（" + status + "）不可取号：仅「已确认 / 生产中 / 已打包」可取号",
                    422,
                    "请先把订单推进到可发货状态；已发货的单请直接补记物流，不需要再取号。");
        }
        return new OrderContext(order.getId(), order.getCustomerName(), order.getCustomerPhone(),
                order.getCustomerAddress(), order.getLogisticsCompany(), order.getLogisticsType(), status);
    }
}
