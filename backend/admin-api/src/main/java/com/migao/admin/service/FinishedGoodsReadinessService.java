package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.FinishedGoodsStock;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingSetPartToken;
import com.migao.admin.mapper.FinishedGoodsStockMapper;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.ProcessingSetPartTokenMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 「本单全部成品件是否已打包入库」的**唯一读面**（issue #10071）。
 *
 * <p>出库判定（待出库单列表 + 发货前置守卫）：成品帘订单必须**本单全部成品件都已在库**
 * （= 已完成打包入库）才可出库；不再要求全部工序报满，加工单 completed 也不能替代全部入库。
 * 本类只回答「全部成品件在不在库」，不重算工序进度，也不写任何表。</p>
 *
 * <p>粒度与 {@link FinishedGoodsService#receiveOnPack} 的入库口径同源：
 * 有部位码（{@code processing_set_part_tokens}）时，一件 = 套 × 部位（按 {@code set_id + order_item_id} 匹配）；
 * 无部位码（卖布单 / 存量单）时退回订单行粒度（按 {@code order_item_id} 匹配）。</p>
 */
@Service
@RequiredArgsConstructor
public class FinishedGoodsReadinessService {

    private final OrderItemMapper orderItemMapper;
    private final ProcessingSetPartTokenMapper tokenMapper;
    private final FinishedGoodsStockMapper stockMapper;

    /**
     * 成品帘订单出库就绪**三态**（发货前置守卫用）。
     *
     * @return {@code null} = 本单没有部位码（卖布单 / 存量单，非成品帘判定范围，走既有守卫）；
     *         {@code true} = 成品帘订单且本单全部成品件已在库；{@code false} = 未全部在库
     */
    public Boolean finishedCurtainReady(Order order, Long tenantId) {
        if (order == null || tenantId == null || !Objects.equals(order.getTenantId(), tenantId)) {
            return false;
        }
        List<ProcessingSetPartToken> tokens = tokenMapper.selectByOrderId(tenantId, order.getId());
        if (tokens == null || tokens.isEmpty()) {
            return null;
        }
        return allPiecesInStock(order, tenantId, stockMapper.selectInStockByOrder(tenantId, order.getId()));
    }

    /** 查本单在库行后判断是否全部成品件已在库。 */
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
        List<FinishedGoodsStock> rows = inStockRows == null ? List.of() : inStockRows;
        if (rows.isEmpty()) {
            return false;
        }
        List<OrderItem> items = orderItemMapper.selectList(new LambdaQueryWrapper<OrderItem>()
                .eq(OrderItem::getTenantId, tenantId)
                .eq(OrderItem::getOrderId, order.getId())
                .eq(OrderItem::getDeleted, 0));
        if (items == null || items.isEmpty()) {
            return false;
        }
        Set<String> itemIds = items.stream()
                .map(OrderItem::getId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        List<ProcessingSetPartToken> tokens = tokenMapper.selectByOrderId(tenantId, order.getId());
        if (tokens != null && !tokens.isEmpty()) {
            List<ProcessingSetPartToken> expected = tokens.stream()
                    .filter(token -> token != null && itemIds.contains(token.getOrderItemId()))
                    .toList();
            if (!expected.isEmpty()) {
                Set<String> inStockKeys = rows.stream()
                        .filter(row -> row != null && row.getSetId() != null && row.getOrderItemId() != null)
                        .map(row -> row.getSetId() + "|" + row.getOrderItemId())
                        .collect(Collectors.toSet());
                return expected.stream().allMatch(token ->
                        token.getSetId() != null && token.getOrderItemId() != null
                                && inStockKeys.contains(token.getSetId() + "|" + token.getOrderItemId()));
            }
        }
        Set<String> inStockItemIds = rows.stream()
                .filter(Objects::nonNull)
                .map(FinishedGoodsStock::getOrderItemId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        return !itemIds.isEmpty() && itemIds.stream().allMatch(inStockItemIds::contains);
    }
}
