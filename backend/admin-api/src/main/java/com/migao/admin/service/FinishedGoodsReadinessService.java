package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.FinishedGoodsStock;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.mapper.FinishedGoodsStockMapper;
import com.migao.admin.mapper.OrderItemMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 「本单全部成品是否已打包入库」的**唯一读面**（issue #10071 / #10300）。
 *
 * <p>判据只取订单本身：每个商品行一套（与报价单 / 销售单「共 M 套」口径一致），
 * 订单的活跃商品行全部都有在库成品行 ⇒ 就绪。不读生产侧派生 token（套 × 部位）——
 * 订单里只有帘种/商品行，没有「部位」这一维度。</p>
 */
@Service
@RequiredArgsConstructor
public class FinishedGoodsReadinessService {

    private final OrderItemMapper orderItemMapper;
    private final FinishedGoodsStockMapper stockMapper;

    /**
     * 成品帘订单出库就绪三态（发货前置守卫用）。
     *
     * @return {@code null} = 本单没有商品行（无套，非成品帘判定范围，走既有守卫）；
     *         {@code true} = 全部商品行（套）已在库；{@code false} = 未全部在库
     */
    public Boolean finishedCurtainReady(Order order, Long tenantId) {
        if (order == null || tenantId == null || !Objects.equals(order.getTenantId(), tenantId)) {
            return false;
        }
        List<OrderItem> items = itemsOf(order, tenantId);
        if (items.isEmpty()) {
            return null;
        }
        return allItemsInStock(items, stockMapper.selectInStockByOrder(tenantId, order.getId()));
    }

    /** 查本单在库行后判断是否全部成品已在库。 */
    public boolean allPiecesInStock(Order order, Long tenantId) {
        if (order == null || tenantId == null || !Objects.equals(order.getTenantId(), tenantId)) {
            return false;
        }
        return allPiecesInStock(order, tenantId, stockMapper.selectInStockByOrder(tenantId, order.getId()));
    }

    /** 调用方已拿到本单在库行时复用，避免二次查询。 */
    public boolean allPiecesInStock(Order order, Long tenantId, List<FinishedGoodsStock> inStockRows) {
        if (order == null || tenantId == null || !Objects.equals(order.getTenantId(), tenantId)) {
            return false;
        }
        return allItemsInStock(itemsOf(order, tenantId), inStockRows);
    }

    private List<OrderItem> itemsOf(Order order, Long tenantId) {
        List<OrderItem> items = orderItemMapper.selectList(new LambdaQueryWrapper<OrderItem>()
                .eq(OrderItem::getTenantId, tenantId)
                .eq(OrderItem::getOrderId, order.getId())
                .eq(OrderItem::getDeleted, 0));
        return items == null ? List.of() : items;
    }

    private static boolean allItemsInStock(List<OrderItem> items, List<FinishedGoodsStock> rows) {
        if (items == null || items.isEmpty() || rows == null || rows.isEmpty()) {
            return false;
        }
        Set<String> itemIds = items.stream()
                .map(OrderItem::getId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Set<String> inStockItemIds = rows.stream()
                .filter(Objects::nonNull)
                .map(FinishedGoodsStock::getOrderItemId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        return !itemIds.isEmpty() && itemIds.stream().allMatch(inStockItemIds::contains);
    }
}
