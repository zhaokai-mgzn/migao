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
     * 件码表（V260 / issue #10438）：有专属件码（余料带回 / 绑带）的订单必须连这些件也在库。
     * 字段注入 + required=false（构造签名被既有测试直接装配；未接线时退化为原判据）。
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private ProcessingSetPartTokenMapper tokenMapper;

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
        List<FinishedGoodsStock> rows = stockMapper.selectInStockByOrder(tenantId, order.getId());
        List<ProcessingSetPartToken> optionTokens = tokenMapper == null
                ? List.of() : tokenMapper.selectByOrderId(tenantId, order.getId());
        return allItemsInStock(items, rows) && allOptionPiecesInStock(optionTokens, rows);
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
        List<ProcessingSetPartToken> optionTokens = tokenMapper == null
                ? List.of() : tokenMapper.selectByOrderId(tenantId, order.getId());
        return allPiecesInStock(order, tenantId, inStockRows, itemsOf(order, tenantId), optionTokens);
    }

    /**
     * 调用方已**批量**取到本单订单行与专属件码时复用（issue #10639 待出库列表）：零额外查询。
     *
     * <p>判据与 {@link #allPiecesInStock(Order, Long, List)} 逐字同一份 —— 只换取数方式，不换口径。</p>
     */
    public boolean allPiecesInStock(Order order, Long tenantId, List<FinishedGoodsStock> inStockRows,
                                    List<OrderItem> orderItems, List<ProcessingSetPartToken> optionTokens) {
        if (order == null || tenantId == null || !Objects.equals(order.getTenantId(), tenantId)) {
            return false;
        }
        return allItemsInStock(orderItems == null ? List.of() : orderItems, inStockRows)
                && allOptionPiecesInStock(optionTokens, inStockRows);
    }

    /**
     * 本单的专属件（余料带回 / 绑带…）是否全部已在库（V260 / issue #10438）。
     *
     * <p>专属件在一张订单里可能比「商品行」多：一个商品行会带余料带回 + 绑带两件。
     * 故不能只看订单商品行，必须按件码逐件核对在库行（{@code part_token_id}）。
     * 老订单没有专属件码 / 未装配映射器 ⇒ 不新增要求（保持原行为）。</p>
     */
    private boolean allOptionPiecesInStock(List<ProcessingSetPartToken> tokens,
                                           List<FinishedGoodsStock> rows) {
        if (tokens == null || tokens.isEmpty()) {
            return true;
        }
        Set<String> inStockTokenIds = rows == null ? Set.of() : rows.stream()
                .filter(Objects::nonNull)
                .map(FinishedGoodsStock::getPartTokenId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        return tokens.stream()
                .filter(Objects::nonNull)
                .filter(ProcessingSetPartToken::isOptionPiece)
                .allMatch(token -> inStockTokenIds.contains(token.getId()));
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
        // V260 / issue #10438：专属件与成品帘共用 order_item_id，但专属件在库不代表成品帘在库
        // （#10480：只有余料带回/绑带在库时曾被误算成商品行已入库）⇒ 商品行只认 part 在库行。
        Set<String> inStockItemIds = rows.stream()
                .filter(Objects::nonNull)
                .filter(row -> !FinishedGoodsStock.PIECE_OPTION.equals(row.getPieceKind()))
                .map(FinishedGoodsStock::getOrderItemId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        return !itemIds.isEmpty() && itemIds.stream().allMatch(inStockItemIds::contains);
    }
}
