package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.ProcessingOrderSetMapper;
import com.migao.admin.worker.WorkerIdentity;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 整单批量裁剪码（`/s/b/<加工单短码>`）的读面与批量报工（issue #10453）。
 *
 * <p>纸上的码属于**加工单**；页面列出全部成品套帘及其裁剪工序。扫码只带出清单与默认勾选，
 * 真正的记账是工人点“批量报工”之后这一次服务端事务。一次请求只处理当前工人可报、仍待报的
 * 裁剪工序（分组=裁剪，或逻辑工序名=裁剪，见 {@link #isCutOperation}，issue #10694）；
 * 每道工序仍走既有的 {@link ProductionService#applyScanComplete}，计件/批次核对/
 * CAS/完工判定一字不放宽。</p>
 *
 * <h2>为什么不复用扫码解析的旧“选套”路径</h2>
 * <ol>
 *   <li>{@code /s/b/} 是新的整单码路径，和既有部位码 {@code /s/<短码>} 不同空间，避免同一 URL
 *       两种解释；</li>
 *   <li>一个整单码不能默认选第一套；批量页把全部套列出来，默认只勾选当前工人**可报且待报**的套；</li>
 *   <li>批量写必须走服务端一次事务：任何一项校验失败整批不记，不能把半截报工留给别人补。</li>
 * </ol>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProductionCutBatchService {

    /** 幂等端点标识（与控制器路径逐字一致）。 */
    public static final String ENDPOINT_CUT_BATCH_REPORT = "POST /api/worker/production/cut-batch/report";
    /** 整卷面料单扫码出库端点（issue #11062）。 */
    public static final String ENDPOINT_FULL_ROLL_OUTBOUND = "POST /api/worker/production/cut-batch/full-roll-outbound";

    /** 车间工位分组（schema：裁剪/车位/后道/其他）。 */
    private static final String CUT_GROUP = "裁剪";

    /**
     * 逻辑裁剪工序名（issue #10694；用户 2026-12-27 裁定「裁剪就是裁剪，精裁是精裁」）。
     *
     * <p>工序库允许商家自建分组：group 不是「裁剪」但逻辑名为「裁剪」的工序同样是整单裁剪页可处理的
     * 裁剪工序；而「精裁」是另一道独立逻辑工序，不得用本常量把它并入。</p>
     */
    private static final String CUT_LOGICAL_NAME = "裁剪";

    private final ProcessingOrderShortLinkService processingOrderShortLinkService;
    private final ProcessingOrderSetMapper orderSetMapper;
    private final ProcessingSetReadService processingSetReadService;
    private final ProductionService productionService;
    private final ClientRequestIdService clientRequestIdService;
    private final FullRollOutboundService fullRollOutboundService;

    /** 批次结清终态守卫（V277 / issue #10745）：已结清批次不能再裁剪报工；未接线 ⇒ 跳过。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private StockBatchClosureService stockBatchClosureService;

    /**
     * 读面：本单全部成品套帘 + 裁剪工序 + 批次要求。
     *
     * @param rawCode        纸上的 `/s/b/<短码>` 里的短码（service 自己归一化）
     * @param tenantId       当前工人会话的租户
     * @param workerOperations 工人档案绑定的逻辑工序；空 = 未绑定（沿用既有“可报任意待做”）
     */
    public Map<String, Object> read(String rawCode, Long tenantId, List<String> workerOperations) {
        ProcessingOrder po = requireBatchOrder(rawCode, tenantId);
        boolean fabric = ProcessingOrderService.ORDER_KIND_OUTBOUND.equals(po.getOrderKind());
        List<ProcessingOrderSet> sets = fabric
                ? List.of(fabricVirtualSet(po))
                : setsOf(po, tenantId);
        List<String> workerOps = workerOperations == null ? List.of() : workerOperations;

        // 整单报工页的订单头部与套行明细（issue #10700）：客户 / 订单号 / 制单人 + 每套商品规格。
        // 规格与批次都走既有单一取数（ProductionService#orderSpecByItemId + stampBatchAssignments），
        // 不在这里另写第二份口径；读不到订单/规格时降级为空，不拦裁剪清单。
        Order order = orderOf(po, tenantId);
        // 整卷面料单（issue #11062）：无裁剪工序，走「按卷指定批次 → 登记出库」的专用读面/写面。
        // 混合单（整卷 + 散剪）不能提前 return：下面还要返回散剪行的裁剪工序。
        Map<String, Object> fullRollData = order != null && fullRollOutboundService.isFullRoll(po, tenantId)
                ? fullRollOutboundService.read(po, order, tenantId) : null;
        Map<String, Map<String, Object>> specByItemId = order == null
                ? Map.of() : productionService.orderSpecByItemId(order, tenantId);
        if (specByItemId == null) {
            specByItemId = Map.of();
        }
        if (!specByItemId.isEmpty()) {
            productionService.stampBatchAssignments(specByItemId, po, tenantId);
        }

        List<Map<String, Object>> setViews = new ArrayList<>();
        int cutSets = 0;
        int pendingSets = 0;
        int completedSets = 0;
        int selectableSets = 0;
        int eligibleOperations = 0;

        for (ProcessingOrderSet set : sets) {
            List<ProcessingPositionOperation> setOperations = fabric
                    ? processingSetReadService.listOrderOperations(po.getId(), tenantId)
                    : processingSetReadService.listSetOperations(po.getId(), set.getId(), tenantId);
            List<Map<String, Object>> cutOperations = new ArrayList<>();
            boolean anyCut = false;
            boolean allDone = true;
            boolean someDone = false;
            boolean hasEligiblePending = false;

            for (ProcessingPositionOperation op : setOperations) {
                if (!isCutOperation(op)) {
                    continue;
                }
                anyCut = true;
                boolean done = productionService.isDone(op);
                String logicalName = ProductionOperationQueryService.logicalOperationName(op.getOperationName());
                boolean workerAllowed = workerOps.isEmpty() || workerOps.contains(logicalName);
                boolean eligible = !done && workerAllowed;

                Map<String, Object> row = new LinkedHashMap<>();
                row.put("operation_id", op.getId());
                row.put("logical_name", logicalName);
                row.put("operation_name", op.getOperationName());
                row.put("position_kind", op.getPositionKind());
                row.put("position_name", op.getPositionName());
                row.put("position", ProductionOperationQueryService.displayPosition(
                        op.getOperationName(), op.getPositionKind()));
                row.put("order_item_id", op.getOrderItemId());
                row.put("qty", op.getQty());
                row.put("done_qty", op.getDoneQty());
                row.put("unit", ProductionOperationQueryService.displayUnit(op.getUnit()));
                row.put("status", done ? "done" : "pending");
                row.put("eligible", eligible);
                row.put("worker_allowed", workerAllowed);
                // 批次三键与记账面同源（ProductionService#cuttingBatchView）：
                // 读面只展示/预填，真正的批次必填校验由写入面的 applyScanComplete 再做一次。
                row.putAll(productionService.cuttingBatchView(po, op.getOrderItemId(), op, tenantId));
                cutOperations.add(row);

                if (!done) {
                    allDone = false;
                    if (eligible) {
                        hasEligiblePending = true;
                        eligibleOperations++;
                    }
                } else {
                    someDone = true;
                }
            }

            if (anyCut) {
                cutSets++;
                if (!allDone) {
                    pendingSets++;
                } else {
                    completedSets++;
                }
                if (hasEligiblePending) {
                    selectableSets++;
                }
            }

            Map<String, Object> setView = new LinkedHashMap<>();
            setView.put("set_id", set.getId());
            setView.put("set_no", set.getSetNo());
            setView.put("set_index", set.getSetIndex());
            setView.put("status", !anyCut ? "no_cut" : (allDone ? "done" : (someDone ? "partial" : "pending")));
            setView.put("selectable", hasEligiblePending);
            setView.put("pending_count", cutOperations.stream()
                    .filter(row -> "pending".equals(row.get("status"))).count());
            setView.put("eligible_count", cutOperations.stream()
                    .filter(row -> Boolean.TRUE.equals(row.get("eligible"))).count());
            setView.put("cut_operations", cutOperations);
            setView.put("items", itemViews(set, cutOperations, specByItemId));
            setViews.add(setView);
        }

        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("total_sets", sets.size());
        summary.put("cut_sets", cutSets);
        summary.put("pending_sets", pendingSets);
        summary.put("completed_sets", completedSets);
        summary.put("selectable_sets", selectableSets);
        summary.put("eligible_operations", eligibleOperations);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("processing_order_id", po.getId());
        result.put("processing_order_no", po.getProcessingOrderNo());
        result.put("order_id", po.getOrderId());
        result.put("order_no", order == null ? null : order.getOrderNo());
        result.put("customer_name", order == null ? null : order.getCustomerName());
        result.put("created_by_name", order == null ? null : order.getCreatedByName());
        result.put("order_kind", po.getOrderKind());
        result.put("sets", setViews);
        result.put("summary", summary);
        result.put("worker_operations", workerOps);
        if (fullRollData != null) {
            boolean hasCut = setViews.stream().anyMatch(view -> {
                Object ops = view.get("cut_operations");
                return ops instanceof List<?> list && !list.isEmpty();
            });
            if (!hasCut) {
                // 纯整卷（无裁剪工序）：直接返回整卷出库读面（mode=full_roll）。
                return fullRollData;
            }
            // 混合单：既有裁剪工序 + 整卷按卷批次出库，同一张面料单一次扫码处理。
            result.put("mode", "mixed");
            result.put("full_roll_items", fullRollData.get("full_roll_items"));
            result.put("outbound_registered", fullRollData.get("outbound_registered"));
            result.put("outbound_no", fullRollData.get("outbound_no"));
        }
        return result;
    }

    /**
     * 批量报工：服务端按所选套重新解析“当前工人可报且待报的裁剪项”，一次事务全部落账。
     *
     * @param rawCode          纸上的整单短码
     * @param setIds           工人勾选的套 id（服务端按单校验归属）
     * @param batches          工人确认的实际裁剪批次（operation_id → batch_no）；必填项必须给出
     * @param tenantId         当前工人会话租户
     * @param identity         由服务端从工人 session 解出的身份
     * @param workerOperations 工人绑定工序（空 = 未绑定）
     * @param clientRequestId  X-Client-Request-Id（整批一个幂等键）
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> report(String rawCode, List<String> setIds, Map<String, String> batches,
                                      Long tenantId, WorkerIdentity identity, List<String> workerOperations,
                                      String clientRequestId) {
        // ① 整批一个幂等键：占位、执行、写回执都在同一个事务里；失败整批回滚（含占位）
        if (!clientRequestIdService.claim(tenantId, clientRequestId, ENDPOINT_CUT_BATCH_REPORT)) {
            return productionService.replayFirstResult(tenantId, clientRequestId);
        }

        if (setIds == null || setIds.isEmpty()) {
            throw BusinessException.validationError("请至少选择一套要报工的裁剪");
        }
        if (identity == null) {
            throw BusinessException.authFailed("尚未登录工人身份，请先用工号 + PIN 登录后再报工");
        }
        ProcessingOrder po = requireBatchOrder(rawCode, tenantId);
        boolean fabric = ProcessingOrderService.ORDER_KIND_OUTBOUND.equals(po.getOrderKind());
        Order order = productionService.resolveOrder(po.getOrderId(), tenantId);
        List<String> workerOps = workerOperations == null ? List.of() : workerOperations;
        Map<String, String> actualBatches = batches == null ? Map.of() : batches;

        Set<String> uniqueSetIds = new LinkedHashSet<>();
        for (String raw : setIds) {
            String setId = ProductionService.str(raw);
            if (!StringUtils.hasText(setId)) {
                throw BusinessException.validationError("set_ids 里有空的套 id");
            }
            uniqueSetIds.add(setId);
        }

        List<ApplyItem> applyItems = new ArrayList<>();
        for (String setId : uniqueSetIds) {
            ProcessingOrderSet set = requireSet(po, setId, tenantId, fabric);
            List<ProcessingPositionOperation> ops = fabric
                    ? processingSetReadService.listOrderOperations(po.getId(), tenantId)
                    : processingSetReadService.listSetOperations(po.getId(), set.getId(), tenantId);
            int added = 0;
            for (ProcessingPositionOperation op : ops) {
                if (!isCutOperation(op) || productionService.isDone(op)) {
                    continue;
                }
                String logicalName = ProductionOperationQueryService.logicalOperationName(op.getOperationName());
                if (!workerOps.isEmpty() && !workerOps.contains(logicalName)) {
                    continue;
                }
                BigDecimal remaining = remainingOf(op);
                if (remaining.signum() <= 0) {
                    continue;
                }
                Map<String, Object> batchView = productionService.cuttingBatchView(
                        po, op.getOrderItemId(), op, tenantId);
                String batchNo = ProductionService.str(actualBatches.get(op.getId()));
                if (Boolean.TRUE.equals(batchView.get("batch_required")) && !StringUtils.hasText(batchNo)) {
                    throw new BusinessException(StockBatchConsumptionService.ERR_BATCH_REQUIRED,
                            "第 " + set.getSetIndex() + " 套的「" + logicalName + " · " + op.getPositionKind()
                                    + "」还没有确认实际裁剪批次（本次未记账）",
                            422,
                            "请在批量页里按卷上印的批次号确认/修改实际批次后再提交");
                }
                applyItems.add(new ApplyItem(set, op, logicalName, remaining, batchNo));
                added++;
            }
            if (added == 0) {
                throw new BusinessException("CUT_BATCH_NOTHING_TO_REPORT",
                        "第 " + set.getSetIndex() + " 套没有你当前可报的待裁剪项（本次未记账）",
                        422,
                        "请刷新页面后重新选择要报工的套；已完成或不属于你的工序不能被代报");
            }
        }

        List<Map<String, Object>> items = new ArrayList<>();
        for (ApplyItem item : applyItems) {
            if (stockBatchClosureService != null) {
                stockBatchClosureService.rejectIfClosed(tenantId, item.batchNo);
            }
            Map<String, Object> applied = productionService.applyScanComplete(
                    order, po, item.operation, item.qty, item.qty, "normal",
                    identity, tenantId, item.batchNo);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("set_id", item.set.getId());
            row.put("set_no", item.set.getSetNo());
            row.put("operation_id", item.operation.getId());
            row.put("logical_name", item.logicalName);
            row.put("position", ProductionOperationQueryService.displayPosition(
                    item.operation.getOperationName(), item.operation.getPositionKind()));
            row.put("qty", item.qty);
            row.put("unit", ProductionOperationQueryService.displayUnit(item.operation.getUnit()));
            row.put("actual_batch_no", applied.get("actual_batch_no"));
            items.add(row);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("processing_order_id", po.getId());
        result.put("processing_order_no", po.getProcessingOrderNo());
        result.put("reported_sets", uniqueSetIds.size());
        result.put("reported_operations", applyItems.size());
        result.put("items", items);
        // 结果快照必须和流水同事务：快照写失败则整批回滚，不能出现「已记工却回放失败」
        clientRequestIdService.complete(tenantId, clientRequestId, result);
        log.info("[整单批量裁剪报工] tenantId={}, po={}, sets={}, operations={}, worker={}",
                tenantId, po.getProcessingOrderNo(), uniqueSetIds.size(), applyItems.size(),
                identity.workerId());
        return result;
    }

    /**
     * 整卷面料单扫码出库（issue #11062）：工人按卷指定批次后登记出库。
     * 幂等键、短码校验、工人身份与订单归属都沿用整单报工的同一套；订单保持待发货。
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> reportFullRoll(String rawCode,
                                              List<FullRollOutboundService.RollSelection> rolls,
                                              Long tenantId, WorkerIdentity identity,
                                              String clientRequestId) {
        if (!clientRequestIdService.claim(tenantId, clientRequestId, ENDPOINT_FULL_ROLL_OUTBOUND)) {
            return productionService.replayFirstResult(tenantId, clientRequestId);
        }
        if (identity == null) {
            throw BusinessException.authFailed("尚未登录工人身份，请先用工号 + PIN 登录后再登记出库");
        }
        ProcessingOrder po = requireBatchOrder(rawCode, tenantId);
        Order order = productionService.resolveOrder(po.getOrderId(), tenantId);
        if (order == null) {
            throw BusinessException.notFound("订单");
        }
        Map<String, Object> result = fullRollOutboundService.register(po, order, rolls, identity, tenantId);
        clientRequestIdService.complete(tenantId, clientRequestId, result);
        log.info("[整卷面料单扫码出库] tenantId={}, po={}, rolls={}, worker={}",
                tenantId, po.getProcessingOrderNo(),
                result.get("registered_rolls"), identity.workerId());
        return result;
    }

    // ────────────────────────────────────────────── 定位与校验

    /** 读面订单（缺订单/取不到时降级）：只用于整单报工页头部与规格，不参与码校验。 */
    private Order orderOf(ProcessingOrder po, Long tenantId) {
        if (!StringUtils.hasText(po.getOrderId())) {
            return null;
        }
        try {
            return productionService.resolveOrder(po.getOrderId(), tenantId);
        } catch (BusinessException e) {
            log.warn("[整单报工读面] 订单不可取，头部/规格降级 po={}: {}", po.getProcessingOrderNo(), e.getMessage());
            return null;
        }
    }

    /**
     * 套行明细（issue #10700）：本套各部位的商品/尺寸/加工项/特殊选项/布料批次号。
     *
     * <p>明细键全部复用 {@link PositionDetailFields}（与扫码报工页同一份键清单与取值口径）；
     * 本方法只负责把「这套有哪些部位」按套内顺序铺出来，不重算任何规格或批次。</p>
     */
    private List<Map<String, Object>> itemViews(ProcessingOrderSet set,
                                                List<Map<String, Object>> cutOperations,
                                                Map<String, Map<String, Object>> specByItemId) {
        Map<String, String> positionNames = new LinkedHashMap<>();
        Map<String, String> positionKinds = new LinkedHashMap<>();
        for (Map<String, Object> operation : cutOperations) {
            String id = ProductionService.str(operation.get("order_item_id"));
            if (!StringUtils.hasText(id)) {
                continue;
            }
            positionNames.putIfAbsent(id, ProductionService.str(operation.get("position_name")));
            positionKinds.putIfAbsent(id, ProductionService.str(operation.get("position_kind")));
        }
        LinkedHashSet<String> itemIds = new LinkedHashSet<>();
        if (set.getPositionItemIds() != null) {
            for (String id : set.getPositionItemIds()) {
                if (StringUtils.hasText(id)) {
                    itemIds.add(id);
                }
            }
        }
        itemIds.addAll(positionNames.keySet());

        List<Map<String, Object>> items = new ArrayList<>();
        for (String itemId : itemIds) {
            Map<String, Object> spec = specByItemId.get(itemId);
            Map<String, Object> view = new LinkedHashMap<>();
            view.put("order_item_id", itemId);
            view.put("position_kind", positionKinds.get(itemId));
            view.put("position_name", StringUtils.hasText(positionNames.get(itemId))
                    ? positionNames.get(itemId)
                    : (spec == null ? null : ProductionService.str(spec.get("product_name"))));
            PositionDetailFields.fillDetailKeys(view, spec);
            items.add(view);
        }
        return items;
    }

    /**
     * 短码 ⇒ 本租户的作业单（成品帘加工单 / 面料单）。码 revoked（{@code qr_token} 为空）/
     * 已作废一律拒绝；面料单只有一个虚拟套（无成品套帘，issue #10397 复用本页报裁剪）。
     * 公开码本身不带身份，因此租户必须来自工人会话，并逐字相等（不跨租户解析）。
     */
    private ProcessingOrder requireBatchOrder(String rawCode, Long tenantId) {
        if (!StringUtils.hasText(rawCode)) {
            throw BusinessException.validationError("扫码内容不能为空");
        }
        ProcessingOrder po = processingOrderShortLinkService.resolve(rawCode.trim());
        if (po == null || !tenantId.equals(po.getTenantId())
                || Integer.valueOf(1).equals(po.getDeleted())) {
            throw BusinessException.notFound("加工单", "这张整单码不属于当前企业或已经失效");
        }
        if (!StringUtils.hasText(po.getQrToken())) {
            throw new BusinessException("SCAN_CODE_REVOKED",
                    "这张整单码已作废，请让商家重新打印后再扫", 410,
                    "已撤销的码不会再解析到别的单；请用最新打印的加工单");
        }
        if (po.getVoidedAt() != null || OrderStatusTransitions.CANCELLED.equals(po.getStatus())) {
            throw new BusinessException("CUT_BATCH_ORDER_UNAVAILABLE",
                    "这张加工单已作废/取消，不能继续裁剪报工", 409,
                    "请刷新订单状态；如仍需加工，请让商家重新生成加工单并打印");
        }
        return po;
    }

    /** 面料单无成品套帘（issue #10390）：给批量裁剪页一个**虚拟套**（不落库，只用于页面与回执）。 */
    private ProcessingOrderSet fabricVirtualSet(ProcessingOrder po) {
        return ProcessingOrderSet.builder()
                .id(po.getId())
                .tenantId(po.getTenantId())
                .processingOrderId(po.getId())
                .setIndex(1)
                .setNo(po.getProcessingOrderNo())
                .deleted(0)
                .build();
    }

    private List<ProcessingOrderSet> setsOf(ProcessingOrder po, Long tenantId) {
        List<ProcessingOrderSet> sets = orderSetMapper.selectList(new LambdaQueryWrapper<ProcessingOrderSet>()
                .eq(ProcessingOrderSet::getProcessingOrderId, po.getId())
                .eq(ProcessingOrderSet::getTenantId, tenantId)
                .eq(ProcessingOrderSet::getDeleted, 0)
                .isNull(ProcessingOrderSet::getVoidedAt)
                .orderByAsc(ProcessingOrderSet::getSetIndex));
        return sets == null ? List.of() : sets;
    }

    private ProcessingOrderSet requireSet(ProcessingOrder po, String setId, Long tenantId, boolean fabric) {
        ProcessingOrderSet set = fabric
                ? (po.getId().equals(setId) ? fabricVirtualSet(po) : null)
                : orderSetMapper.selectById(setId);
        if (set == null || !tenantId.equals(set.getTenantId())
                || !po.getId().equals(set.getProcessingOrderId())
                || Integer.valueOf(1).equals(set.getDeleted()) || set.getVoidedAt() != null) {
            throw new BusinessException("SCAN_SELECTION_NOT_IN_ORDER",
                    "所选套不属于本次扫码的加工单 ⇒ 拒绝整批报工", 422,
                    "请刷新页面，从本单列出的套里重新选择");
        }
        return set;
    }

    /**
     * 整单裁剪页读面与批量报工写面共用的裁剪工序判定（issue #10694）。
     *
     * <p>命中任一条件即视为裁剪工序：① 车间工位分组为「裁剪」（含「精裁」等既有裁剪组工序）；
     * ② 逻辑工序名为「裁剪」（测试租户原路线 `验收默认路线-1024` 的 `裁剪` 是 group=其他）。
     * 读面筛选与报工写面筛选必须共用本方法，不得各写一份（只改一面就会出现「列得出、报不了」）。
     * 非裁剪工序（韩褶 / 上车布 / 定型 / 打包 / 质检 / 出库等）两个条件都不命中，仍被排除。</p>
     */
    private static boolean isCutOperation(ProcessingPositionOperation op) {
        return CUT_GROUP.equals(op.getGroupName())
                || CUT_LOGICAL_NAME.equals(
                        ProductionOperationQueryService.logicalOperationName(op.getOperationName()));
    }

    private static BigDecimal remainingOf(ProcessingPositionOperation op) {
        BigDecimal planned = op.getQty() == null ? BigDecimal.ZERO : op.getQty();
        BigDecimal done = op.getDoneQty() == null ? BigDecimal.ZERO : op.getDoneQty();
        BigDecimal remaining = planned.subtract(done);
        return remaining.signum() < 0 ? BigDecimal.ZERO : remaining;
    }

    private record ApplyItem(ProcessingOrderSet set, ProcessingPositionOperation operation,
                             String logicalName, BigDecimal qty, String batchNo) {
    }
}
