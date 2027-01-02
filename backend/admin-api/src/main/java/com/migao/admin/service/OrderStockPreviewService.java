package com.migao.admin.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.OrderCreateRequest.OrderItemRequest;
import com.migao.admin.dto.OrderStockPreviewView;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.mapper.ProcessingItemMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.migao.admin.service.ProcessingOrderService.snapshotSkuCode;

/**
 * 下单时的批次库存**只读预览**（issue #10422）——「这一行现在有没有能裁出它的批次」。
 *
 * <p><b>为什么要有它</b>：SKU 总库存在下单时已校验（#2922），但批次余量此前只在订单提交成功后的
 * 自动派单里判；无可用批次时自动派单按既有三级 fail-soft 降级成「不带规则」派单，订单与加工单照常
 * 创建、只是批次为空（水洗唛「布料批次 —」）。⇒ 商家只能在下单之后才发现。本服务把**同一个**
 * 行级判据（{@link StockSatisfiability} / {@link StockBatchConsumptionService#maxRemainingByMaterial}）
 * 提前给下单页：页面按这份读数在下单时提示。</p>
 *
 * <p><b>单一真值（不另写一套口径）</b>：快照行由 {@link ProcessingOrderSnapshotBuilder} 从将要提交的
 * items 现算（与派单同一构建器），需要米数走 {@link StockQuantity#toStockScaleByCeiling}（与派工扣减
 * 同口径），可满足性走 {@link StockSatisfiability}（与派单池 {@code stockSatisfiable} 同源）。
 * 本类**只读**：不写库、不扣批次、不改任何单据。</p>
 *
 * <p><b>范围（与 #7091 同口径）</b>：判据是**行级**的 —— 单个批次最大余量 ≥ 该行需要米数；
 * 不做池级排料 / 多行累计分配（那是派单时 {@code plan} 的事，提交时仍以真实派单结果为准）。
 * 不进入加工单快照的行（整卷面料、无加工项的非卖布行）不需要批次、不出提示。</p>
 */
@Service
@RequiredArgsConstructor
public class OrderStockPreviewService {

    private final ProcessingItemMapper processingItemMapper;
    private final ObjectMapper objectMapper;
    private final StockBatchConsumptionService stockBatchConsumptionService;

    /**
     * 逐行给出批次可满足性读数（与入参 items **同序同长**）。
     *
     * @param items    即将提交的订单明细（与创建订单同一形状）
     * @param tenantId 当前租户（批次读面按租户隔离）
     */
    public OrderStockPreviewView preview(List<OrderItemRequest> items, Long tenantId) {
        if (items == null || items.isEmpty()) {
            return new OrderStockPreviewView(List.of());
        }
        List<OrderItem> drafts = new ArrayList<>(items.size());
        for (int i = 0; i < items.size(); i++) {
            drafts.add(draftItem(items.get(i), i, tenantId));
        }
        // 与派单共用同一个快照构建器：哪些行会进加工单（因而需要批次）由它判定，不在这里重抄一套。
        List<Map<String, Object>> snapshot = new ProcessingOrderSnapshotBuilder(processingItemMapper, objectMapper)
                .buildSnapshot(drafts, tenantId);
        Map<String, Map<String, Object>> rowByItemId = new HashMap<>();
        for (Map<String, Object> row : snapshot) {
            Object itemId = row.get("itemId");
            if (itemId != null) {
                rowByItemId.put(String.valueOf(itemId), row);
            }
        }

        Map<Integer, DemandLine> demandByIndex = new HashMap<>();
        Set<StockSatisfiability.MaterialDemand> demands = new LinkedHashSet<>();
        for (int i = 0; i < drafts.size(); i++) {
            OrderItem draft = drafts.get(i);
            Map<String, Object> row = rowByItemId.get(draft.getId());
            if (row == null) {
                continue;
            }
            // 整卷面料仍不在建单时占批次（issue #11062：批次由工人出库扫码时指定/扣减）⇒ 不提示批次不足。
            if (ProcessingOrderService.isFullRollFabricLine(row)) {
                continue;
            }
            BigDecimal meters = StockQuantity.toStockScaleByCeiling(
                    row.get("quantity") instanceof BigDecimal q ? q : null);
            if (meters.signum() <= 0) {
                continue;
            }
            DemandLine demand = new DemandLine(i, draft.getProductId(), snapshotSkuCode(row), meters);
            demandByIndex.put(i, demand);
            demands.add(new StockSatisfiability.MaterialDemand(demand.productId(), demand.skuCode()));
        }
        Map<StockSatisfiability.MaterialDemand, BigDecimal> maxRemaining = demands.isEmpty()
                ? Map.of()
                : stockBatchConsumptionService.maxRemainingByMaterial(tenantId, demands);

        List<OrderStockPreviewView.Line> lines = new ArrayList<>(items.size());
        for (int i = 0; i < items.size(); i++) {
            OrderItemRequest request = items.get(i);
            String productName = request == null ? null : request.getProductName();
            DemandLine demand = demandByIndex.get(i);
            if (demand == null) {
                lines.add(new OrderStockPreviewView.Line(i, productName, false, null, null, true, null));
                continue;
            }
            BigDecimal available = maxRemaining.getOrDefault(
                    new StockSatisfiability.MaterialDemand(demand.productId(), demand.skuCode()),
                    BigDecimal.ZERO);
            boolean sufficient = available.compareTo(demand.meters()) >= 0;
            String message = sufficient ? null : String.format(
                    "商品「%s」需要 %s 米，当前可用批次最大余量仅 %s 米 —— 下单后无法分配布料批次，"
                            + "请先补货或调整数量",
                    productName == null ? "这一行" : productName,
                    plain(demand.meters()), plain(available));
            lines.add(new OrderStockPreviewView.Line(i, productName, true, demand.meters(),
                    available, sufficient, message));
        }
        return new OrderStockPreviewView(lines);
    }

    /**
     * 把请求明细变成「只读预览用的草稿行」（不落库）。
     *
     * <p>只填快照构建真正会读的字段（id 用来与快照行对齐）；`sellingMethod` 从请求带入，
     * 这样整卷面料（{@code full_roll} 不进生产）的判定与真实建单一致。</p>
     */
    private OrderItem draftItem(OrderItemRequest request, int index, Long tenantId) {
        OrderItem item = new OrderItem();
        // 预览行 id 只需在本次调用内唯一且与快照 itemId 对上。
        item.setId("stock-preview-" + index);
        item.setTenantId(tenantId);
        if (request == null) {
            return item;
        }
        item.setProductId(request.getProductId());
        item.setProductName(request.getProductName());
        item.setQuantity(request.getQuantity());
        item.setWidth(request.getWidth());
        item.setHeight(request.getHeight());
        item.setProcessingInfo(request.getProcessingInfo());
        item.setSellingMethod(request.getSellingMethod());
        // 不写 rollCount / rollLengthM：整卷两列的唯一写面是 OrderSharedParts（类级守卫
        // OrderRollAllocationAuthorityTest）。预览的布料判定由 sellingMethod / saleForm 承担，不落库。
        return item;
    }

    private static String plain(BigDecimal value) {
        return StockQuantity.orZero(value).stripTrailingZeros().toPlainString();
    }

    /** 一条需要批次的行（预览内部用）。 */
    private record DemandLine(int index, String productId, String skuCode, BigDecimal meters) {
    }
}
