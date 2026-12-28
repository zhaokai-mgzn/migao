package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.FinishedGoodsStock;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.ProcessingSetPartToken;
import com.migao.admin.mapper.FinishedGoodsStockMapper;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderSetMapper;
import com.migao.admin.mapper.ProcessingSetPartTokenMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 工人端发货页的「全部套都完工」待发货列表（issue #7761）—— <b>只读聚合面</b>。
 *
 * <h2>用户裁定（2026-10-25 逐字）</h2>
 * <p>「发货工人要能看到全部完结的订单列表，即订单内的多套窗帘全完工的数据。支持工人对完工的订单
 * 进行发货标签打印，包含客户的收货信息，走哪个物流/快递方式和公司」</p>
 *
 * <h2>判据都**直接消费既有单一实现**（本类不新增任何判据）</h2>
 * <table border="1">
 *   <caption>口径来源</caption>
 *   <tr><th>这一行能不能出现在列表里</th><th>判据出处（唯一一份）</th></tr>
 *   <tr><td>订单处于**可发货状态**（{@code pending/confirmed/producing/packed}）</td>
 *       <td>{@link OrderShipmentService#SHIPPABLE_FROM}（与工人发货端点、商家发货路**同一份**；
 *           issue #10458：未付款也可出库）</td></tr>
 *   <tr><td>**本单全部成品件已在库**（套 × 部位全部入库；issue #10071 起不再看工序完工）</td>
 *       <td>{@link FinishedGoodsReadinessService#allPiecesInStock}</td></tr>
 * </table>
 * <p>⇒ <b>「看得见 = 发得出去」</b>：列表就是发货端点会接受的集合，再按「全部成品入库」收窄。
 * 列表行按**订单粒度**（多套仍是一行，不展示各套细节）。
 * 反过来，可见列表里出现一张发不出去的单（或反过来有单可发却不在列表里），都意味着上面两处之一被改了。</p>
 *
 * <h2>不再要求「活跃加工单 / 套数 &gt; 0」</h2>
 * <p>issue #10458 起出库事实源 = 本单全部成品件在库；加工单已取消、或订单仍待付款时，
 * 只要成品在库就应出现在待出库列表。{@code total_sets} 仅作为展示读数，不再是否决条件。</p>
 *
 * <h2>边界（如实登记）</h2>
 * <ul>
 *   <li><b>候选扫描有上限</b>（{@link #CANDIDATE_SCAN_LIMIT}）：响应带
 *       {@code scan.truncated}，**截断不静默**（与 {@code ProductionTodoService} 同纪律）。</li>
 *   <li>出库判定只看**本单全部成品件已在库**（{@link FinishedGoodsReadinessService}）；工序是否报满 /
 *       加工单是否 completed 不再影响出库判定（issue #10071）。</li>
 *   <li>不做关键词筛选 / 分页：本租户同时处于 {@code pending/confirmed/producing/packed} 的单量级是「几十」，
 *       一次全给比翻页更好用（工人现场要的是"今天能发哪些"）；超出扫描上限时按最新在前截断并显式标记。</li>
 * </ul>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class WorkerShipmentReadyService {

    /** 候选订单扫描上限（与 {@code ProductionTodoService} 同量级；超出 ⇒ {@code scan.truncated = true}）。 */
    public static final int CANDIDATE_SCAN_LIMIT = 200;

    /**
     * 物流类型 → 中文展示名（V47 / issue #3984 的列词汇：{@code express} 快递 / {@code logistics} 物流专线）。
     *
     * <p>为什么由服务端给：发货标签是**工人看得懂的纸面**，{@code express} 这类内部键不得上屏
     * （商家可见面的同一条纪律，见 {@code docs/design/user-facing-copy-standard.md}）。
     * 前端的同名字典（{@code frontend/admin-web/src/lib/logistics.ts}）服务的是商家侧表单选项，
     * 与这里是**同一份列词汇的两个投影** —— 出现第三个取值时两侧都要补，判据见
     * {@code WorkerShipmentReadyOrdersTest} 的「未知取值不编造」。</p>
     */
    private static final Map<String, String> LOGISTICS_TYPE_LABELS = Map.of(
            "express", "快递",
            "logistics", "物流专线");

    private final OrderMapper orderMapper;
    private final ProcessingSetReadService processingSetReadService;
    /** 出库页面「套数商品摘要」（issue #10270）：按 processing_order_sets 列出本单全部套及其商品。 */
    private final ProcessingOrderSetMapper processingOrderSetMapper;
    /**
     * 订单明细（issue #7856）：50×70 发货标签要印**帘种**与**安装信息**，两者都是**部位级**事实
     * （一行 = 一扇窗）⇒ 必须取明细；与 {@code ProcessingOrderService} / {@code OrderShipGuard}
     * 同一条取数路径（走 BaseMapper，{@code processing_info} 才会经 {@code JacksonTypeHandler} 反序列化成 Map）。
     */
    private final OrderItemMapper orderItemMapper;
    /** {@code processing_info} 可能是 JSON **字符串**（自定义 {@code @Select} 路径）⇒ 复用既有归一实现。 */
    private final ObjectMapper objectMapper;
    /** 成品在库行：批量取本单在库行用于「全部成品件已在库」出库判定（issue #10071）。 */
    private final FinishedGoodsStockMapper finishedGoodsStockMapper;

    /**
     * 出库判定（issue #10071）：本单全部成品件已在库（= 已打包入库）⇒ 可出库，
     * 即使工序没有全部报满 / 加工单尚未 completed。
     */
    private final FinishedGoodsReadinessService finishedGoodsReadinessService;

    /**
     * 专属件码（V260 / issue #10438；#10480）：出库详情的套数摘要要按本套应有专属件核对在库。
     * 字段注入 + required=false（构造签名被既有测试直接装配；未接线时退化为只看在库行）。
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private ProcessingSetPartTokenMapper tokenMapper;

    /**
     * 待出库单列表（issue #10071：本单全部成品件已打包入库 ⇒ 可出库；订单内多套仍按**订单粒度**一行）。
     *
     * <pre>
     * {
     *   "total": 2,
     *   "items": [{
     *     "order_id", "order_no", "status", "status_label", "created_at",
     *     "customer_name", "customer_phone", "customer_address",     // 收货信息（建单时采集，纸面直接可打）
     *     "logistics_type", "logistics_type_label", "logistics_company",
     *     "total_sets",
     *     "processing_order_no", "remark",
     *     "curtain_types", "install_community", "install_rooms",  // 安装信息（issue #7856；缺值不下发）
     *     "finished_curtains": [{"set_no", "set_index", "product_name", "inbound_no", "bin_code"}]
     *       // 订单内全部成品帘明细（issue #10122；详情展示，列表仍订单粒度）
     *   }],
     *   "scan": {"limit": 200, "truncated": false}
     * }
     * </pre>
     */
    public Map<String, Object> listReadyOrders(Long tenantId) {
        List<Order> candidates = candidates(tenantId);
        boolean truncated = candidates.size() > CANDIDATE_SCAN_LIMIT;
        if (truncated) {
            candidates = new ArrayList<>(candidates.subList(0, CANDIDATE_SCAN_LIMIT));
        }
        List<String> candidateIds = candidates.stream().map(Order::getId).toList();
        // 列表只要「加工单号 + 套数」（completed_sets 只在单订单详情用）⇒ 轻量套摘要读面
        // （不逐单查工序，issue #10639）。
        Map<String, Map<String, Object>> completion = processingSetReadService.setSummaryByOrderIds(
                candidateIds, tenantId);
        // 成品在库行服务出库判定（issue #10071：本单全部成品件已在库 ⇒ 可出库）⇒ 一次批量取全候选。
        Map<String, List<FinishedGoodsStock>> stockByOrder = loadStockByOrder(candidateIds, tenantId);
        // 出库判定要订单行 / 专属件码；发货标签也要订单行 ⇒ 都**一次批量取全候选**
        // （不逐单查 = 不 N+1，issue #10639）。
        Map<String, List<OrderItem>> itemsByOrder = loadOrderItemsByOrder(candidateIds, tenantId);
        Map<String, List<ProcessingSetPartToken>> optionTokensByPo =
                loadOptionTokensByProcessingOrder(candidateIds, tenantId);

        List<Map<String, Object>> items = new ArrayList<>();
        List<Order> listed = new ArrayList<>();
        for (Order order : candidates) {
            Map<String, Object> sets = completion.getOrDefault(order.getId(), Map.of());
            Object poId = sets.get("processing_order_id");
            List<ProcessingSetPartToken> optionTokens = poId == null
                    ? List.of() : optionTokensByPo.getOrDefault(String.valueOf(poId), List.of());
            if (!allPiecesInStockForOutbound(order,
                    stockByOrder.getOrDefault(order.getId(), List.of()),
                    itemsByOrder.getOrDefault(order.getId(), List.of()),
                    optionTokens, tenantId)) {
                continue;
            }
            listed.add(order);
        }
        for (Order order : listed) {
            items.add(rowView(order, completion.getOrDefault(order.getId(), Map.of()),
                    itemsByOrder.getOrDefault(order.getId(), List.of()),
                    stockByOrder.getOrDefault(order.getId(), List.of())));
        }

        Map<String, Object> scan = new LinkedHashMap<>();
        scan.put("limit", CANDIDATE_SCAN_LIMIT);
        scan.put("truncated", truncated);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("total", items.size());
        result.put("items", items);
        result.put("scan", scan);
        return result;
    }

    /**
     * 出库页面的**单订单详情**（issue #10270）：入库标签二维码扫进来后看这一单。
     *
     * <p>与待出库列表行**同一份 rowView**（订单详情 / 收货信息 / 成品帘明细含入库标签号与仓位号），
     * 另带 {@code completed_sets}（已完成套数）与 {@code all_pieces_in_stock}（能否出库）。
     * 不按「可发货状态 / 全部入库」过滤 —— 还没齐的单也要能看进度与在库位置。</p>
     *
     * @return 订单不存在（或不属于本租户）⇒ {@code null}
     */
    public Map<String, Object> orderOutboundView(Long tenantId, String orderId) {
        if (tenantId == null || orderId == null || orderId.isBlank()) {
            return null;
        }
        Order order = orderMapper.selectOne(new LambdaQueryWrapper<Order>()
                .eq(Order::getId, orderId)
                .eq(Order::getTenantId, tenantId)
                .eq(Order::getDeleted, 0)
                .last("LIMIT 1"));
        // issue #10712：成品标签二维码改用订单号（内容更短、弱光更好扫）⇒
        // 深链 / 已发货重扫可能带订单号进来，按 id 查不到时再按订单号解析；下游统一用真实 id。
        if (order == null) {
            order = orderMapper.selectOne(new LambdaQueryWrapper<Order>()
                    .eq(Order::getOrderNo, orderId)
                    .eq(Order::getTenantId, tenantId)
                    .eq(Order::getDeleted, 0)
                    .last("LIMIT 1"));
        }
        if (order == null) {
            return null;
        }
        String resolvedOrderId = order.getId();
        Map<String, Map<String, Object>> completion = processingSetReadService.setCompletionByOrderIds(
                List.of(resolvedOrderId), tenantId);
        Map<String, Object> sets = completion.getOrDefault(resolvedOrderId, Map.of());
        List<FinishedGoodsStock> stockRows = loadStockByOrder(List.of(resolvedOrderId), tenantId)
                .getOrDefault(resolvedOrderId, List.of());
        List<OrderItem> orderItems = loadOrderItemsByOrder(List.of(resolvedOrderId), tenantId)
                .getOrDefault(resolvedOrderId, List.of());
        Map<String, List<ProcessingSetPartToken>> optionTokensByItem =
                loadOptionTokensByItem(tenantId, resolvedOrderId);
        Map<String, Object> row = rowView(order, sets, orderItems, stockRows);
        row.put("completed_sets", sets.get("completed_sets"));
        row.put("all_pieces_in_stock", allPiecesInStockForOutbound(order, stockRows, tenantId));
        row.put("order_sets", orderSetsOf(tenantId, sets, orderItems, stockRows, optionTokensByItem));
        return row;
    }

    /**
     * 订单内套数的商品摘要（issue #10270）：每套列出商品（帘种 + 品名）与是否已入库；
     * 未入库的套同样列出（由订单商品行补齐），便于一眼看出哪套还没完成。
     */
    private List<Map<String, Object>> orderSetsOf(Long tenantId, Map<String, Object> sets,
                                                  List<OrderItem> orderItems,
                                                  List<FinishedGoodsStock> stockRows,
                                                  Map<String, List<ProcessingSetPartToken>> optionTokensByItem) {
        Map<String, OrderItem> itemById = new LinkedHashMap<>();
        if (orderItems != null) {
            for (OrderItem item : orderItems) {
                if (item != null && item.getId() != null) {
                    itemById.put(item.getId(), item);
                }
            }
        }
        // 一个商品行下可有多件成品：成品帘 + 余料带回/绑带等专属件（V260 / issue #10438）
        // ⇒ 不能 putIfAbsent 只留第一件（那会把专属件从出库详情里藏掉）。
        Map<String, List<FinishedGoodsStock>> stocksByItem = new LinkedHashMap<>();
        if (stockRows != null) {
            for (FinishedGoodsStock stock : stockRows) {
                if (stock != null && stock.getOrderItemId() != null) {
                    stocksByItem.computeIfAbsent(stock.getOrderItemId(), key -> new ArrayList<>()).add(stock);
                }
            }
        }
        Map<String, List<ProcessingSetPartToken>> expectedByItem = optionTokensByItem == null
                ? Map.of() : optionTokensByItem;
        List<Map<String, Object>> out = new ArrayList<>();
        Object processingOrderId = sets == null ? null : sets.get("processing_order_id");
        List<ProcessingOrderSet> setRows = processingOrderId == null ? List.of()
                : processingOrderSetMapper.selectList(new LambdaQueryWrapper<ProcessingOrderSet>()
                        .eq(ProcessingOrderSet::getTenantId, tenantId)
                        .eq(ProcessingOrderSet::getProcessingOrderId, String.valueOf(processingOrderId))
                        .eq(ProcessingOrderSet::getDeleted, 0)
                        .orderByAsc(ProcessingOrderSet::getSetNo)
                        .orderByAsc(ProcessingOrderSet::getId));
        if (setRows != null) {
            for (ProcessingOrderSet set : setRows) {
                if (set == null) {
                    continue;
                }
                List<Map<String, Object>> products = new ArrayList<>();
                boolean allInStock = true;
                List<String> itemIds = set.getPositionItemIds();
                if (itemIds != null) {
                    for (String itemId : itemIds) {
                        OrderItem item = itemById.get(itemId);
                        List<FinishedGoodsStock> stocks = stocksByItem.get(itemId);
                        if (item == null && (stocks == null || stocks.isEmpty())) {
                            continue;
                        }
                        List<Map<String, Object>> itemProducts = new ArrayList<>();
                        boolean complete = addItemProducts(itemProducts, itemId, item, stocks,
                                expectedByItem.getOrDefault(itemId, List.of()));
                        products.addAll(itemProducts);
                        if (!complete) {
                            allInStock = false;
                        }
                    }
                }
                Map<String, Object> one = new LinkedHashMap<>();
                one.put("set_no", set.getSetNo());
                one.put("set_index", set.getSetIndex());
                one.put("products", products);
                one.put("all_in_stock", !products.isEmpty() && allInStock);
                out.add(one);
            }
        }
        if (out.isEmpty()) {
            // 无加工单/无套的订单也给出商品摘要：按订单商品行列出（不因没有套数据就整块消失）。
            int index = 1;
            for (OrderItem item : orderItems == null ? List.<OrderItem>of() : orderItems) {
                if (item == null) {
                    continue;
                }
                List<FinishedGoodsStock> stocks = stocksByItem.get(item.getId());
                List<Map<String, Object>> itemProducts = new ArrayList<>();
                boolean complete = addItemProducts(itemProducts, item.getId(), item, stocks,
                        expectedByItem.getOrDefault(item.getId(), List.of()));
                Map<String, Object> one = new LinkedHashMap<>();
                one.put("set_no", null);
                one.put("set_index", index++);
                one.put("products", itemProducts);
                one.put("all_in_stock", !itemProducts.isEmpty() && complete);
                out.add(one);
            }
        }
        return out;
    }

    /**
     * 一个订单行（一套里的一个部位）的成品摘要：成品帘（part）+ 该行应有的专属件
     * （余料带回 / 绑带…，V260 / issue #10438）。缺失的件也列出（in_stock=false），
     * 有任一件不在库 ⇒ 返回 false（#10480：此前只看当前在库行，余料带回 / 绑带未入库也标「已入库」）。
     */
    private static boolean addItemProducts(List<Map<String, Object>> products, String itemId,
                                           OrderItem item, List<FinishedGoodsStock> stocks,
                                           List<ProcessingSetPartToken> expectedOptions) {
        boolean complete = true;
        if (!hasPartStock(stocks)) {
            // 只有专属件在库、成品帘还没入库 ⇒ 这一套不能标「已入库」
            products.add(productSummary(itemId, item, null));
            complete = false;
        }
        Set<String> inStockTokenIds = new HashSet<>();
        if (stocks != null) {
            for (FinishedGoodsStock stock : stocks) {
                if (stock != null && stock.getPartTokenId() != null) {
                    inStockTokenIds.add(stock.getPartTokenId());
                }
            }
        }
        if (expectedOptions != null) {
            for (ProcessingSetPartToken option : expectedOptions) {
                if (option != null && !inStockTokenIds.contains(option.getId())) {
                    products.add(missingOptionSummary(option));
                    complete = false;
                }
            }
        }
        if (stocks != null) {
            for (FinishedGoodsStock stock : stocks) {
                products.add(productSummary(itemId, item, stock));
            }
        }
        return complete;
    }

    /** 应有但尚未入库的专属件（套数摘要里也要看得见，不静默消失）。 */
    private static Map<String, Object> missingOptionSummary(ProcessingSetPartToken option) {
        Map<String, Object> product = new LinkedHashMap<>();
        product.put("order_item_id", option.getOrderItemId());
        product.put("product_name", option.getOptionName());
        product.put("curtain_type", null);
        product.put("piece_kind", FinishedGoodsStock.PIECE_OPTION);
        product.put("option_name", option.getOptionName());
        product.put("in_stock", false);
        product.put("inbound_no", null);
        product.put("bin_code", null);
        return product;
    }

    /** 本单当前活跃专属件码按订单行分组（V260 / issue #10438）；映射器未装配 / 无码 ⇒ 空表。 */
    private Map<String, List<ProcessingSetPartToken>> loadOptionTokensByItem(Long tenantId, String orderId) {
        Map<String, List<ProcessingSetPartToken>> grouped = new LinkedHashMap<>();
        if (tokenMapper == null) {
            return grouped;
        }
        List<ProcessingSetPartToken> rows = tokenMapper.selectByOrderId(tenantId, orderId);
        if (rows != null) {
            for (ProcessingSetPartToken row : rows) {
                if (row != null && row.isOptionPiece() && row.getOrderItemId() != null) {
                    grouped.computeIfAbsent(row.getOrderItemId(), key -> new ArrayList<>()).add(row);
                }
            }
        }
        return grouped;
    }

    private static boolean hasPartStock(List<FinishedGoodsStock> stocks) {
        return stocks != null && stocks.stream()
                .anyMatch(stock -> stock != null
                        && !FinishedGoodsStock.PIECE_OPTION.equals(stock.getPieceKind()));
    }

    private static Map<String, Object> productSummary(String itemId, OrderItem item, FinishedGoodsStock stock) {
        Map<String, Object> product = new LinkedHashMap<>();
        product.put("order_item_id", itemId);
        boolean optionPiece = stock != null
                && FinishedGoodsStock.PIECE_OPTION.equals(stock.getPieceKind());
        product.put("product_name", optionPiece
                ? stock.getProductName()
                : (item != null && item.getProductName() != null
                        ? item.getProductName() : (stock == null ? null : stock.getProductName())));
        product.put("curtain_type", optionPiece || item == null ? null : item.getCurtainType());
        product.put("piece_kind", optionPiece ? FinishedGoodsStock.PIECE_OPTION : FinishedGoodsStock.PIECE_PART);
        product.put("option_name", optionPiece ? stock.getOptionName() : null);
        product.put("in_stock", stock != null);
        product.put("inbound_no", stock == null ? null : stock.getInboundNo());
        product.put("bin_code", stock == null ? null : stock.getBinCode());
        return product;
    }

    /**
     * 出库判定（issue #10071）：本单全部成品件已完成打包入库（在库）。
     *
     * <p>列表只认这一条路径；工序是否报满 / 加工单是否 completed 不再影响出库判定。
     * 没有活跃加工单/套数的订单也走本路径（issue #10458）；成品在库是唯一判据。</p>
     */
    private boolean allPiecesInStockForOutbound(Order order, List<FinishedGoodsStock> stockRows,
                                                Long tenantId) {
        if (finishedGoodsReadinessService == null) {
            return false;
        }
        // issue #10458：出库唯一事实源 = 本单全部成品件已在库。active PO/套数（sets）不再是否决条件：
        // 加工单已取消、或订单仍 pending 时，只要成品在库就应可出库。
        return finishedGoodsReadinessService.allPiecesInStock(order, tenantId, stockRows);
    }

    /** 批量版 readiness 判定（issue #10639）：订单行 / 专属件码由列表一次取好传入，零额外查询。 */
    private boolean allPiecesInStockForOutbound(Order order, List<FinishedGoodsStock> stockRows,
                                                List<OrderItem> orderItems,
                                                List<ProcessingSetPartToken> optionTokens,
                                                Long tenantId) {
        if (finishedGoodsReadinessService == null) {
            return false;
        }
        return finishedGoodsReadinessService.allPiecesInStock(
                order, tenantId, stockRows, orderItems, optionTokens);
    }

    /** 候选 = 本租户、未软删、处于可发货状态的订单（最新在前；多取一条用于判定截断）。 */
    private List<Order> candidates(Long tenantId) {
        if (tenantId == null) {
            return List.of();
        }
        QueryWrapper<Order> wrapper = new QueryWrapper<Order>()
                .eq("tenant_id", tenantId)
                .eq("deleted", 0)
                .in("status", OrderShipmentService.SHIPPABLE_FROM)
                .orderByDesc("created_at")
                .orderByDesc("id")
                .last("LIMIT " + (CANDIDATE_SCAN_LIMIT + 1));
        List<Order> rows = orderMapper.selectList(wrapper);
        return rows == null ? List.of() : rows;
    }

    /**
     * 一行 = 一张单的全部纸面事实（发货标签读的就是这些键，不再回查）。
     *
     * <h3>50×70 发货标签的安装信息三键（issue #7856；用户 2026-10-26 逐字需求）</h3>
     * <p>「水洗唛，成品出库单，发货联上还缺了一个信息，窗帘的安装位置…还有客户要求我们备注窗帘未来
     * 安装给哪个小区」｜「这些水洗唛，入库单，发货联标签都要加上帘种，和安装信息」。</p>
     * <table border="1">
     *   <caption>键与口径</caption>
     *   <tr><th>键</th><th>值</th><th>来源 / 顺序</th></tr>
     *   <tr><td>{@code curtain_types}</td>
     *       <td>该单**全部部位**的帘种，去重后 {@code /} 连接（例 {@code 布帘/纱帘}）</td>
     *       <td>列 {@code order_items.curtain_type}，顺序 = **部位序**</td></tr>
     *   <tr><td>{@code install_community}</td>
     *       <td>安装小区（订单级语义）</td>
     *       <td>{@code processing_info.installCommunity}，**读侧收敛取第一条非空**（写侧扇出到每行同值）</td></tr>
     *   <tr><td>{@code install_rooms}</td>
     *       <td>该单全部部位的安装位置，去重后 {@code /} 连接（例 {@code 主卧/客厅/阳台}）</td>
     *       <td>{@code processing_info.installRoom}（件级），顺序 = **部位序**</td></tr>
     * </table>
     * <p>🔴 <b>缺值不下发该键</b>（不是空串、不是 {@code —}）⇒ 前端「缺值不印」：不印空行，
     * 也不印孤立的分隔符（{@code /主卧} 这类）。顺序**只由部位序决定**（去重保留首次出现的位置），
     * 不排序 —— 纸面要与加工单上的部位顺序一致，排序就是第二份口径。</p>
     */
    private Map<String, Object> rowView(Order order, Map<String, Object> sets, List<OrderItem> orderItems,
                                       List<FinishedGoodsStock> stockRows) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("order_id", order.getId());
        row.put("order_no", order.getOrderNo());
        row.put("status", order.getStatus());
        row.put("status_label", OrderStatusTransitions.label(order.getStatus()));
        row.put("created_at", order.getCreatedAt());
        // 收货信息（建单采集；缺值原样 null —— 纸面按「—」处理，绝不补默认值）
        row.put("customer_name", order.getCustomerName());
        row.put("customer_phone", order.getCustomerPhone());
        row.put("customer_address", order.getCustomerAddress());
        row.put("logistics_type", order.getLogisticsType());
        row.put("logistics_type_label", logisticsTypeLabel(order.getLogisticsType()));
        row.put("logistics_company", order.getLogisticsCompany());
        row.put("total_sets", totalSetsOf(sets, stockRows));
        row.put("processing_order_no", sets == null ? null : sets.get("processing_order_no"));
        row.put("remark", order.getRemark());
        // 安装信息（issue #7856）：服务端拼装好的**展示串**（前端只渲染，缺值不印）。
        putIfPresent(row, "curtain_types", joinDistinct(curtainTypesOf(orderItems)));
        putIfPresent(row, "install_community", OrderInstallInfo.firstCommunity(orderItems, objectMapper));
        putIfPresent(row, "install_rooms", joinDistinct(installRoomsOf(orderItems)));
        row.put("finished_curtains", finishedCurtainsOf(stockRows));
        return row;
    }

    /**
     * 套数读数：有活跃加工单时取它；没有（如加工单已取消）时从在库成品行按 set_no 去重回读。
     * 不造数：在库行也没有就仍然 null（前端按「缺值」显示）。
     */
    private static Object totalSetsOf(Map<String, Object> sets, List<FinishedGoodsStock> stockRows) {
        Object total = sets == null ? null : sets.get("total_sets");
        if (total instanceof Number number && number.intValue() > 0) {
            return number;
        }
        if (stockRows == null || stockRows.isEmpty()) {
            return total;
        }
        long count = stockRows.stream()
                .filter(stock -> stock != null && stock.getSetNo() != null)
                .map(FinishedGoodsStock::getSetNo)
                .distinct()
                .count();
        return count > 0 ? (int) count : total;
    }

    /**
     * 订单内全部成品帘明细（issue #10122）：一件一行（套 × 部位），带入库标签号与仓位号。
     * 列表本身仍是订单粒度；本明细只给详情展示，**不进 50×70 打印纸面**。
     */
    private static List<Map<String, Object>> finishedCurtainsOf(List<FinishedGoodsStock> stockRows) {
        List<Map<String, Object>> rows = new ArrayList<>();
        if (stockRows == null) {
            return rows;
        }
        for (FinishedGoodsStock stock : stockRows) {
            if (stock == null) {
                continue;
            }
            Map<String, Object> one = new LinkedHashMap<>();
            one.put("set_no", stock.getSetNo());
            one.put("set_index", stock.getSetIndex());
            one.put("product_name", stock.getProductName());
            one.put("piece_kind", FinishedGoodsStock.PIECE_OPTION.equals(stock.getPieceKind())
                    ? FinishedGoodsStock.PIECE_OPTION : FinishedGoodsStock.PIECE_PART);
            one.put("option_name", FinishedGoodsStock.PIECE_OPTION.equals(stock.getPieceKind())
                    ? stock.getOptionName() : null);
            one.put("inbound_no", stock.getInboundNo());
            one.put("bin_code", stock.getBinCode());
            rows.add(one);
        }
        return rows;
    }

    /**
     * 批量取候选订单的专属件码并按活跃加工单分组（issue #10639）：未装配码表 / 空集 ⇒ 空表。
     */
    private Map<String, List<ProcessingSetPartToken>> loadOptionTokensByProcessingOrder(
            List<String> orderIds, Long tenantId) {
        Map<String, List<ProcessingSetPartToken>> grouped = new LinkedHashMap<>();
        if (tokenMapper == null || orderIds == null || orderIds.isEmpty()) {
            return grouped;
        }
        List<ProcessingSetPartToken> rows = tokenMapper.selectByOrderIds(tenantId, orderIds);
        if (rows != null) {
            for (ProcessingSetPartToken row : rows) {
                if (row != null && row.isOptionPiece() && row.getProcessingOrderId() != null) {
                    grouped.computeIfAbsent(row.getProcessingOrderId(), key -> new ArrayList<>()).add(row);
                }
            }
        }
        return grouped;
    }

    /** 批量取在库行并按订单分组（保持取数序；空集给**可变**表，理由同 {@link #loadOrderItemsByOrder}）。 */
    private Map<String, List<FinishedGoodsStock>> loadStockByOrder(List<String> orderIds, Long tenantId) {
        Map<String, List<FinishedGoodsStock>> grouped = new LinkedHashMap<>();
        if (orderIds == null || orderIds.isEmpty()) {
            return grouped;
        }
        List<FinishedGoodsStock> rows = finishedGoodsStockMapper.selectInStockByOrderIds(tenantId, orderIds);
        if (rows != null) {
            for (FinishedGoodsStock row : rows) {
                grouped.computeIfAbsent(row.getOrderId(), key -> new ArrayList<>()).add(row);
            }
        }
        return grouped;
    }

    /**
     * 批量取明细并按订单分组（保持取数序）。
     *
     * <p>⚠️ <b>不加 {@code ORDER BY}</b>：本列表的「部位序」必须与加工单快照同一份取数序
     * （{@code ProcessingOrderService.loadOrderItems} 与 {@code OrderShipGuard.loadOrderItems}
     * 都只按 {@code order_id + tenant_id + deleted} 过滤）—— 这里另加一种排序，标签上的帘种 / 位置
     * 顺序就会与加工单上的部位顺序不一致，而那是「两张纸对不上」的静默错误。</p>
     */
    private Map<String, List<OrderItem>> loadOrderItemsByOrder(List<String> orderIds, Long tenantId) {
        if (orderIds == null || orderIds.isEmpty()) {
            // 空集也给**可变**表：`Map.of()` 是空不可变表 ⇒ 调用方按空键索引会 NPE（issue #6219 守卫）
            return new LinkedHashMap<>();
        }
        List<OrderItem> rows = orderItemMapper.selectList(new LambdaQueryWrapper<OrderItem>()
                .in(OrderItem::getOrderId, orderIds)
                .eq(OrderItem::getTenantId, tenantId)
                .eq(OrderItem::getDeleted, 0));
        Map<String, List<OrderItem>> grouped = new LinkedHashMap<>();
        if (rows != null) {
            for (OrderItem row : rows) {
                grouped.computeIfAbsent(row.getOrderId(), key -> new ArrayList<>()).add(row);
            }
        }
        return grouped;
    }

    /** 该单全部部位的帘种（部位序；缺值原样进列表，由 {@link #joinDistinct} 丢弃）。 */
    private static List<String> curtainTypesOf(List<OrderItem> orderItems) {
        List<String> types = new ArrayList<>();
        for (OrderItem item : orderItems) {
            types.add(item.getCurtainType());
        }
        return types;
    }

    /** 该单全部部位的安装位置（部位序；件级 = 一扇窗一个值）。 */
    private List<String> installRoomsOf(List<OrderItem> orderItems) {
        List<String> rooms = new ArrayList<>();
        for (OrderItem item : orderItems) {
            rooms.add(OrderInstallInfo.valueOf(item.getProcessingInfo(),
                    OrderInstallInfo.KEY_INSTALL_ROOM, objectMapper));
        }
        return rooms;
    }

    /**
     * 去重 + {@code /} 连接（**顺序 = 部位序**，去重保留首次出现的位置）。
     *
     * <p>空白 / 缺值不占位；全空 ⇒ {@code null}（调用方据此**不下发该键**）。</p>
     */
    static String joinDistinct(List<String> values) {
        LinkedHashSet<String> distinct = new LinkedHashSet<>();
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                distinct.add(value.trim());
            }
        }
        return distinct.isEmpty() ? null : String.join("/", distinct);
    }

    /** 只在有值时才放键（缺值不下发 —— 前端据此「不印」，而不是印一行空的）。 */
    private static void putIfPresent(Map<String, Object> row, String key, String value) {
        if (value != null && !value.isBlank()) {
            row.put(key, value);
        }
    }

    /**
     * 物流类型 → 中文（{@code null} / 未知取值 ⇒ {@code null}，**不编造**成「快递」）。
     *
     * <p>为什么不沿用前端 {@code logistics.ts} 的「未知回退快递」：那是**表单默认值**的语义
     * （新建物流记录时给个可改的初值）；纸面不同 —— 把没采集的物流方式印成「快递」，
     * 现场就会按快递发，而客户要的是物流专线（四季安等）。</p>
     */
    public static String logisticsTypeLabel(String logisticsType) {
        return logisticsType == null ? null : LOGISTICS_TYPE_LABELS.get(logisticsType);
    }
}
