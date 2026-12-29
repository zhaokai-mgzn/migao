package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.entity.ProductionWorkLog;
import com.migao.admin.entity.ReworkOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.mapper.ProductionWorkLogMapper;
import com.migao.admin.mapper.ReworkOrderMapper;
import com.migao.admin.worker.WorkerIdentity;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 工人报返工（issue #7860，用户 2026-10-26 裁定）。
 *
 * <h3>口径（用户逐字）</h3>
 * <ul>
 *   <li>「质检不能绑定死打包工序，需要允许任一工序工人报返工」——报返工**不看**打包工序、
 *       也**不看**工人档案里的 {@code inspect} 页；准入 = 有效工人 session；</li>
 *   <li>「报返工的那个工序不能计件的，只报返工，生成返工单」——这一笔**不计件**；</li>
 *   <li>「把刚自动记的那一笔改记为返工（回退进度与计件）」——用户在同日追问里明确选了「改记」
 *       而不是「另记一笔」。</li>
 * </ul>
 *
 * <h3>一次报返工做的四件事（同一事务：要么全成，要么全不成）</h3>
 * <ol>
 *   <li><b>改记报工明细</b>：把这件这道工序、这位工人**最近一笔 {@code normal}** 报工改成
 *       {@code work_type='rework'} 且 {@code qualified_qty=0}。计件聚合只算 {@code normal}
 *       （{@code ProductionService.aggregate} 的既有口径）⇒ 这一笔**自然不再计件**，不需要另算一次钱。
 *       明细**不删**（连同单价快照一起留痕，改的是分类而不是事实）；</li>
 *   <li><b>回退进度</b>：{@code done_qty} 减掉该笔的合格数、{@code done_at} 清空、状态回 {@code pending}
 *       （CAS：读到的旧值不成立 ⇒ 409，绝不静默覆盖别人的提交）；</li>
 *   <li><b>重开加工单</b>：回退后若不再全绿，{@code completed → in_processing}
 *       （否则「单子已完工、工序却没做满」自相矛盾）；</li>
 *   <li><b>生成返工单</b>：{@code source='worker'} 的一行（PC「返工单」列表可见）。</li>
 * </ol>
 *
 * <h3>🔴 为什么改记是「最近一笔 normal」而不是让客户端传 id</h3>
 * <p>工人是「扫完码发现这件不对」——手上没有报工流水号。服务端按
 * (租户, 加工单, 工序, 工人) 取本人最近一笔 {@code normal}：这是**唯一**能自动化的、又不会改到别人账上的锚点
 * （工人只可能改记自己刚报的那一笔；别人的报工一行都碰不到）。每次改记消费一笔 {@code normal}
 * ⇒ 同一笔不会被改两次（第二道保险 = {@code UPDATE ... WHERE work_type='normal'} 的 CAS）。</p>
 *
 * <h3>边界（照实登记）</h3>
 * <ul>
 *   <li><b>成品入库不因返工自动回退</b>：打包已生成的成品入库单是库存事实，回退属「撤销入库」动线
 *       （商家侧），本服务一个字都不碰库存；</li>
 *   <li>被改记的那一笔如果是「领活」时写的（{@code started_at} / {@code worker_id} 已落），
 *       这两列**保留** —— 返工改的是「这块布算不算做出来了」，不是「谁领的活」；</li>
 *   <li>报工明细「不可变」在本仓出现**唯一**例外：同日用户裁定「改记」。可改的列只有
 *       {@code work_type} / {@code qualified_qty}，数量、单价快照、报工人一律不动。</li>
 * </ul>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProductionReworkService {

    /**
     * 幂等端点标识（诊断用；与 Controller 路径逐字一致 —— 改路径必须同改此处）。
     * 与 {@code ProductionScanCompleteService.ENDPOINT_SCAN_COMPLETE} 是**两个**端点
     * ⇒ 同键跨端点复用会在 {@code client_request_keys.endpoint} 留证。
     */
    public static final String ENDPOINT_REWORK = "POST /api/worker/production/rework";

    /** 返工原因长度上限（与迁移 V199 的 {@code reason VARCHAR(500)} 同宽）。 */
    private static final int REASON_MAX = 500;

    /** 未完结 = 这两态（与件级部分唯一索引 {@code uk_rework_orders_open_per_piece} 的谓词逐字一致）。 */
    private static final Set<String> OPEN_STATUSES = Set.of(ReworkState.DRAFT, ReworkState.IN_PROGRESS);

    /** 件级记录读面上限（§31 P1 常驻面克制：一屏最多 20 条，更早的历史去 PC「返工单」看）。 */
    private static final int PIECE_RECORD_LIMIT = 20;

    private final ProductionScanService scanService;
    private final ProductionService productionService;
    private final WorkerAdminService workerAdminService;
    private final ProductionWorkLogMapper workLogMapper;
    private final ProcessingPositionOperationMapper positionOperationMapper;
    private final ProcessingOrderMapper processingOrderMapper;
    private final ReworkOrderMapper reworkOrderMapper;
    private final OrderMapper orderMapper;
    private final ReworkOrderService reworkOrderService;
    private final ClientRequestIdService clientRequestIdService;

    /** 统一进度服务（V279，issue #10813）：作废计件结算单 / carry 返工；字段注入以不动既有构造装配。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    ProductionProgressService progressService;

    /** 业务时钟（V279）：carry 返工的 work_date；缺省用系统本地日期（单测不装配时）。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.migao.admin.time.BusinessClock businessClock;

    /**
     * 报返工（唯一写入口）：幂等占位 → 同一事务改记 + 回退 + 开单 → 结果快照。
     *
     * <p>🔴 {@code @Transactional} 覆盖幂等占位/快照（与扫码报工的差别，刻意）：
     * 那里「报工已落库但快照写失败」必须 fail-closed 占住键；这里整笔是一个事务
     * ⇒ 失败时占位与改记一起回滚，客户端换键重试是**合法**的（什么都没发生）。</p>
     *
     * @param body            {@code token}（必填）+ {@code reason}（必填）+ 可选 {@code operation_id} / {@code qty}
     * @param identity        🔴 服务端从工人 session 解（body 里的 worker_id 一个字节都不读）
     * @param clientRequestId {@code X-Client-Request-Id}（缺失 ⇒ 不去重，与既有端点同口径）
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> report(Map<String, Object> body, Long tenantId,
                                      String clientRequestId, WorkerIdentity identity) {
        if (!clientRequestIdService.claim(tenantId, clientRequestId, ENDPOINT_REWORK)) {
            Map<String, Object> replayed = productionService.replayFirstResult(tenantId, clientRequestId);
            log.info("[报返工幂等] 同键重复请求：跳过执行，回放首次结果 tenantId={}", tenantId);
            return replayed;
        }
        return doReport(body, tenantId, identity);
    }

    /** 解析 → 定位 → 改记 + 回退 + 开单（占位成功后执行）。 */
    private Map<String, Object> doReport(Map<String, Object> body, Long tenantId, WorkerIdentity identity) {
        String token = ProductionService.str(body == null ? null : body.get("token"));
        if (!StringUtils.hasText(token)) {
            throw BusinessException.validationError("扫码内容不能为空（token 缺失）");
        }
        String reason = ProductionService.str(body == null ? null : body.get("reason"));
        if (!StringUtils.hasText(reason)) {
            throw BusinessException.validationError(
                    "报返工必须写明原因（哪件、什么问题）—— 这行字是返工单上唯一的问题线索");
        }
        if (reason.trim().length() > REASON_MAX) {
            throw BusinessException.validationError("返工原因最多 " + REASON_MAX + " 个字，请精简后再提交");
        }

        // 解析 + 推断：与扫码报工**同一份**实现（绑定工人 ⇒ 只看他那道工序）
        Map<String, Object> scan = scanService.resolve(token,
                ProductionService.str(body.get("operation_id")), null, null, tenantId, boundOperationsOf(identity));
        if (ProductionScanService.GRANULARITY_ORDER.equals(scan.get("granularity"))) {
            throw new BusinessException("SCAN_NEEDS_SELECTION",
                    "这是加工单级旧码（不含套号/部位），无法确定返工的是哪一件 ⇒ 拒绝记账",
                    422,
                    "请扫部位级水洗唛（码上带套号 + 部位）；旧码不默认取第 1 套，那会把返工记到错的窗上");
        }
        Order order = productionService.resolveOrder(String.valueOf(scan.get("order_id")), tenantId);
        ProcessingOrder po = productionService.requireActiveProcessingOrder(order, tenantId);

        // ① 锚点 = 「这件的这道活、本人最近一笔『正常』报工」。
        //    先按解析面给的待做工序找；找不到走回退路径 —— 典型形态正是本单要治的那一个：
        //    **师傅刚扫完码被自动报了工 ⇒ 他那道已经做完，解析面的 operation 是 null**，
        //    这时若直接拒，工人就永远改记不了「刚记的那一笔」。
        AmendTarget target = resolveAmendTarget(tenantId, po.getId(), scan, identity);
        if (target == null) {
            // V279（issue #10813）：截停继承的进度没有本单 normal 流水 ⇒ 以 carry 为目标返工。
            Map<String, Object> carryResult = reportCarryRework(body, tenantId, identity, scan, order, po, reason);
            if (carryResult != null) {
                return carryResult;
            }
            throw new BusinessException("REWORK_NO_REPORT_TO_AMEND",
                    "这项工作还没有可改记的报工（本次未记账）",
                    422,
                    "先扫这张水洗唛完成报工，再来报返工；如果刚报过工，刷新后重扫同一张码再试");
        }
        ProcessingPositionOperation op = target.op();
        ProductionWorkLog normalLog = target.log();
        // 「质检」工序照旧没有报工动作（issue #7186）：与扫码报工同一份判据
        DocumentOperationLinkage.rejectManualReport(op);
        // 件级闭环（issue #7973）：同一件还有未完结返工单 ⇒ 不再受理新报（页面同时收起入口）。
        // DB 的 uk_rework_orders_open_per_piece 仍是最后一道；这里先给可行动的人话，不让工人拿到 500/重复键。
        requireNoOpenRework(tenantId, op);
        BigDecimal revertQty = nz(normalLog.getQualifiedQty());
        if (revertQty.signum() <= 0) {
            throw new BusinessException("REWORK_NO_REPORT_TO_AMEND",
                    "这一笔报工没有可回退的合格数量（本次未记账）", 422,
                    "请让管理员在「生产 → 报工流水」核对这条记录后再处理");
        }
        BigDecimal qty = ProductionService.bd(body.get("qty"), normalLog.getQty());
        if (qty == null || qty.signum() <= 0) {
            throw BusinessException.validationError("返工数量必须大于 0");
        }

        // ② 回退进度（CAS：读到的旧值不成立 ⇒ 409）
        BigDecimal expectedDone = nz(op.getDoneQty());
        String expectedStatus = op.getStatus() == null ? "pending" : op.getStatus();
        BigDecimal newDone = expectedDone.subtract(revertQty);
        if (newDone.signum() < 0) {
            newDone = BigDecimal.ZERO;
        }
        String newStatus = newDone.compareTo(nz(op.getQty())) >= 0 ? "done" : "pending";
        OffsetDateTime now = OffsetDateTime.now();
        int rows = positionOperationMapper.revertDoneQtyIfUnchanged(op.getId(), tenantId,
                expectedDone, expectedStatus, newDone, newStatus, now);
        if (rows == 0) {
            throw new BusinessException("REWORK_AMEND_CONFLICT",
                    "工序「" + op.getOperationName() + "」的进度刚被另一次提交改过（本次未记账）",
                    409,
                    "下拉刷新本件工序进度后再点一次「报返工」；重复提交不会多记，服务端有幂等与条件更新兜底");
        }

        // ③ 报工明细改记为返工（CAS：只改还处在 normal 的那一笔 ⇒ 同一笔不会被改两次）
        int amended = workLogMapper.update(null, new LambdaUpdateWrapper<ProductionWorkLog>()
                .eq(ProductionWorkLog::getId, normalLog.getId())
                .eq(ProductionWorkLog::getTenantId, tenantId)
                .eq(ProductionWorkLog::getDeleted, 0)
                .isNull(ProductionWorkLog::getVoidedAt)
                .eq(ProductionWorkLog::getWorkType, "normal")
                .set(ProductionWorkLog::getWorkType, "rework")
                .set(ProductionWorkLog::getQualifiedQty, BigDecimal.ZERO));
        if (amended == 0) {
            throw new BusinessException("REWORK_ALREADY_AMENDED",
                    "这一笔报工刚被改记过（本次未重复改记）", 409,
                    "刷新后到「返工记录」列表确认；同一笔报工只会被改记一次");
        }

        // ④ 加工单若因此不再全绿 ⇒ 回到加工中（completed 是终态的唯一补偿路径，见 mapper 注释）
        boolean reopened = "completed".equals(po.getStatus())
                && processingOrderMapper.reopenCompletedIfAny(po.getId(), tenantId, now) > 0;
        if (reopened) {
            log.info("[报返工] 加工单由已完成回到加工中: po={}", po.getProcessingOrderNo());
        }

        // ⑤ 生成返工单（source='worker'）
        var rework = reworkOrderService.createWorkerRework(tenantId, order.getId(), po.getId(),
                op.getId(), op.getOperationName(), qty, reason.trim(),
                identity.workerId(), identity.workerName(), normalLog.getId(),
                // 件身份（V273 / issue #10643）：商品行 id；套号/部位只作展示快照（为 null = 存量实例，不猜）
                op.getOrderItemId(), op.getSetId(), op.getSetNo(), op.getPositionName());
        // V279（issue #10813）：返工单记录回退数量/来源；原流水指向返工单，取消时可还原。
        if (rework != null && StringUtils.hasText(rework.getId())) {
            reworkOrderMapper.update(null, new LambdaUpdateWrapper<ReworkOrder>()
                    .eq(ReworkOrder::getId, rework.getId())
                    .eq(ReworkOrder::getTenantId, tenantId)
                    .eq(ReworkOrder::getDeleted, 0)
                    .set(ReworkOrder::getRevertedQty, revertQty)
                    .set(ReworkOrder::getRevertedFrom, "work_log"));
            workLogMapper.update(null, new LambdaUpdateWrapper<ProductionWorkLog>()
                    .eq(ProductionWorkLog::getId, normalLog.getId())
                    .eq(ProductionWorkLog::getTenantId, tenantId)
                    .eq(ProductionWorkLog::getDeleted, 0)
                    .set(ProductionWorkLog::getReworkOrderId, rework.getId()));
        }
        // V279：返工回退计件 ⇒ 作废命中的活跃结算单（结算单是冻结快照，只能作废重开）。
        if (progressService != null) {
            progressService.voidSettlements(java.util.List.of(normalLog), tenantId,
                    identity.workerId(), "报返工", now);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("rework_no", rework.getReworkNo());
        result.put("operation_id", op.getId());
        // 件键回执（issue #7945）：界面据此确认「返的是哪一件」；null = 未定位，不编值
        result.put("order_item_id", rework.getOrderItemId());
        result.put("set_no", rework.getSetNo());
        result.put("position_name", rework.getPositionName());
        // 读面成对给出逻辑工序名（守卫 `test_op_name_registry_guard` ③）：`operation_name` 是工人端
        // **快照名**（可能是变体名，如 `精裁-布`）；只给快照名 ⇒ 消费面拼不出统一显示名。
        result.put("operation_name", op.getOperationName());
        result.put("logical_name", ProductionOperationQueryService.logicalOperationName(op.getOperationName()));
        result.put("qty", qty);
        result.put("done_qty", newDone);
        result.put("status", newStatus);
        result.put("order_completed", false);
        result.put("amended_work_log_id", normalLog.getId());
        result.put("reverted_from", "work_log");
        result.put("reverted_qty", revertQty);
        return result;
    }

    /**
     * 「报返工的加工单列表」（工人端「返工记录」页的数据面，issue #7860）。
     *
     * <p>口径：一行 = 一张加工单，来源 = {@code production_work_logs.work_type='rework'} 的**全部**明细
     * （不只本服务开出来的那些：工人用报工三态「返工」记的也算）⇒ 车间看到的就是「谁报过返工」这件事本身。
     * 行内给：加工单号 / 订单号 / 加工单状态 / 返工笔数 / 返工数量合计 / 最近返工时间 / 提示原因 /
     * 涉及工序（同名合并，数量累加）。</p>
     *
     * <p>🔴 不重算任何计件金额、不改写任何报工行：这是**只读聚合**，金额口径仍在
     * {@code ProductionService.aggregate}（返工/报废不计件）。</p>
     */
    public Map<String, Object> reworkOrders(Long tenantId) {
        List<ProductionWorkLog> logs = workLogMapper.selectList(new LambdaQueryWrapper<ProductionWorkLog>()
                .eq(ProductionWorkLog::getTenantId, tenantId)
                .eq(ProductionWorkLog::getWorkType, "rework")
                .eq(ProductionWorkLog::getDeleted, 0)
                .isNull(ProductionWorkLog::getVoidedAt)
                .orderByDesc(ProductionWorkLog::getCreatedAt));
        Map<String, Map<String, Object>> byOrder = new LinkedHashMap<>();
        Map<String, Map<String, Map<String, Object>>> opsByOrder = new LinkedHashMap<>();
        for (ProductionWorkLog logRow : logs) {
            String poId = logRow.getProcessingOrderId();
            if (!StringUtils.hasText(poId)) {
                continue;
            }
            Map<String, Object> row = byOrder.computeIfAbsent(poId, k -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("processing_order_id", k);
                m.put("processing_order_no", null);
                m.put("order_no", null);
                m.put("processing_status", null);
                m.put("rework_count", 0);
                m.put("rework_qty", BigDecimal.ZERO);
                m.put("latest_rework_at", null);
                m.put("latest_reason", null);
                return m;
            });
            row.put("rework_count", (Integer) row.get("rework_count") + 1);
            row.put("rework_qty", ((BigDecimal) row.get("rework_qty")).add(nz(logRow.getQty())));
            if (row.get("latest_rework_at") == null) {
                row.put("latest_rework_at", logRow.getCreatedAt());
            }
            String name = StringUtils.hasText(logRow.getOperationName()) ? logRow.getOperationName() : "未记工序";
            Map<String, Map<String, Object>> ops =
                    opsByOrder.computeIfAbsent(poId, k -> new LinkedHashMap<>());
            Map<String, Object> opRow = ops.computeIfAbsent(name, k -> {
                Map<String, Object> m = new LinkedHashMap<>();
                // 成对给出逻辑名（同上报酬：快照名可能是变体名，消费面只认逻辑名）
                m.put("operation_name", k);
                m.put("logical_name", ProductionOperationQueryService.logicalOperationName(k));
                m.put("qty", BigDecimal.ZERO);
                m.put("count", 0);
                return m;
            });
            opRow.put("qty", ((BigDecimal) opRow.get("qty")).add(nz(logRow.getQty())));
            opRow.put("count", (Integer) opRow.get("count") + 1);
        }
        // 加工单号 / 订单号 / 状态（取不到 ⇒ 保持 null，界面渲染 —）
        for (Map.Entry<String, Map<String, Object>> entry : byOrder.entrySet()) {
            ProcessingOrder po = processingOrderMapper.selectById(entry.getKey());
            if (po == null) {
                continue;
            }
            entry.getValue().put("processing_order_no", po.getProcessingOrderNo());
            entry.getValue().put("processing_status", po.getStatus());
            Order salesOrder = po.getOrderId() == null ? null : orderMapper.selectById(po.getOrderId());
            entry.getValue().put("order_no", salesOrder == null ? null : salesOrder.getOrderNo());
        }
        // 提示原因 = 该加工单**最新**一张车间返工单的 reason（没有 ⇒ null，界面不摆占位）
        if (!byOrder.isEmpty()) {
            List<ReworkOrder> reworks = reworkOrderMapper.selectList(new LambdaQueryWrapper<ReworkOrder>()
                    .eq(ReworkOrder::getTenantId, tenantId)
                    .eq(ReworkOrder::getSource, ReworkOrderService.SOURCE_WORKER)
                    .eq(ReworkOrder::getDeleted, 0)
                    .isNull(ReworkOrder::getVoidedAt)
                    .in(ReworkOrder::getProcessingOrderId, byOrder.keySet())
                    .orderByDesc(ReworkOrder::getCreatedAt));
            for (ReworkOrder rework : reworks) {
                byOrder.get(rework.getProcessingOrderId()).putIfAbsent("latest_reason", rework.getReason());
            }
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map.Entry<String, Map<String, Object>> entry : byOrder.entrySet()) {
            Map<String, Object> row = entry.getValue();
            row.put("operations", new ArrayList<>(opsByOrder.get(entry.getKey()).values()));
            rows.add(row);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("orders", rows);
        return out;
    }

    /**
     * 这一件（商品行，V273 #10643）的返工记录（issue #7973）—— 工人扫码屏「返工记录（布料）」块的**唯一**数据源。
     *
     * <p>口径：只取车间来源（{@code source='worker'}）；最新在前；上限 {@link #PIECE_RECORD_LIMIT} 条。
     * V273 / issue #10643：件身份 = 商品行（{@code order_item_id}）；{@code setNo} 仅供旧调用方兼容，
     * 读面忽略（套号只作展示快照）。存量行没有件键（#7945 之前）⇒ 不在本读面出现，
     * 但仍可在 PC「返工单」列表看到（**不猜、不回填**）。</p>
     *
     * @return 每行 {@code rework_no / operation_name / logical_name / qty / reason / status /
     *         worker_name / created_at / position_name}；没有记录 ⇒ 空列表（页面据此渲染空态）
     */
    public List<Map<String, Object>> pieceRecords(Long tenantId, String setNo, String orderItemId) {
        if (!StringUtils.hasText(orderItemId)) {
            return List.of();
        }
        LambdaQueryWrapper<ReworkOrder> wrapper = new LambdaQueryWrapper<ReworkOrder>()
                .eq(ReworkOrder::getTenantId, tenantId)
                .eq(ReworkOrder::getSource, ReworkOrderService.SOURCE_WORKER)
                .eq(ReworkOrder::getDeleted, 0)
                .isNull(ReworkOrder::getVoidedAt)
                .eq(ReworkOrder::getOrderItemId, orderItemId.trim())
                .orderByDesc(ReworkOrder::getCreatedAt);
        List<ReworkOrder> rows = reworkOrderMapper.selectList(wrapper);
        List<Map<String, Object>> out = new ArrayList<>();
        for (ReworkOrder row : rows) {
            if (out.size() >= PIECE_RECORD_LIMIT) {
                break;
            }
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("rework_no", row.getReworkNo());
            // 成对给出逻辑名（与返工列表同一份口径：快照名可能是变体名）
            m.put("operation_name", row.getOperationName());
            m.put("logical_name", ProductionOperationQueryService.logicalOperationName(row.getOperationName()));
            m.put("qty", row.getQty());
            m.put("reason", row.getReason());
            m.put("status", row.getStatus());
            m.put("worker_name", row.getWorkerName());
            m.put("created_at", row.getCreatedAt());
            m.put("position_name", row.getPositionName());
            out.add(m);
        }
        return out;
    }

    /**
     * 件级门禁（issue #7973）：这一件已有未完结返工单 ⇒ 409，点名那张单 + 状态。
     *
     * <p>V273 / issue #10643：件身份 = 商品行（{@code order_item_id}）—— 套号只作展示快照、不再作为
     * 门禁条件；存量实例没有 {@code order_item_id} ⇒ 无法判件（DB 部分唯一索引对 NULL 也不生效）
     * ⇒ 保持既有行为，不在这里误挡。</p>
     */
    private void requireNoOpenRework(Long tenantId, ProcessingPositionOperation op) {
        if (op == null || !StringUtils.hasText(op.getOrderItemId())) {
            return;
        }
        List<ReworkOrder> open = reworkOrderMapper.selectList(new LambdaQueryWrapper<ReworkOrder>()
                .eq(ReworkOrder::getTenantId, tenantId)
                .eq(ReworkOrder::getSource, ReworkOrderService.SOURCE_WORKER)
                .eq(ReworkOrder::getDeleted, 0)
                .isNull(ReworkOrder::getVoidedAt)
                .eq(ReworkOrder::getOrderItemId, op.getOrderItemId())
                .in(ReworkOrder::getStatus, OPEN_STATUSES)
                .orderByDesc(ReworkOrder::getCreatedAt));
        if (open == null || open.isEmpty()) {
            return;
        }
        ReworkOrder row = open.get(0);
        throw new BusinessException("REWORK_OPEN_EXISTS",
                "这一件还有一张未处理完的返工单（" + row.getReworkNo() + " · "
                        + reworkStatusLabel(row.getStatus()) + "）",
                409,
                "等车间把这张返工单处理完（完成或取消）后再报；同一件同时只能有一张未完结的返工单");
    }

    /** 返工单状态的人话（未完结两态；未知值如实回 null，不猜）。 */
    private static String reworkStatusLabel(String status) {
        if (status == null) {
            return null;
        }
        return switch (status) {
            case ReworkState.DRAFT -> "待处理";
            case ReworkState.IN_PROGRESS -> "处理中";
            default -> null;
        };
    }

    /** 改记目标 = 工序实例 + 那一笔要改记的报工（同一对，拆开传必漂）。 */
    private record AmendTarget(ProcessingPositionOperation op, ProductionWorkLog log) {
    }

    /**
     * 截停继承进度（carry）的返工（V279，issue #10813）：没有本单 normal 流水可改记时，
     * 把 carry 当目标回退；不追溯旧单工资，取消返工按 carry 还原。
     */
    private Map<String, Object> reportCarryRework(Map<String, Object> body, Long tenantId,
                                                   WorkerIdentity identity, Map<String, Object> scan,
                                                   Order order, ProcessingOrder po, String reason) {
        if (progressService == null) {
            return null;
        }
        ProcessingPositionOperation carryOp = resolveCarryOperation(tenantId, po.getId(), scan, identity);
        if (carryOp == null || nz(carryOp.getCarriedQty()).signum() <= 0) {
            return null;
        }
        DocumentOperationLinkage.rejectManualReport(carryOp);
        requireNoOpenRework(tenantId, carryOp);
        BigDecimal carryQty = nz(carryOp.getCarriedQty());
        BigDecimal qty = ProductionService.bd(body.get("qty"), carryQty);
        if (qty == null || qty.signum() <= 0) {
            throw BusinessException.validationError("返工数量必须大于 0");
        }
        BigDecimal revertQty = qty.min(carryQty);
        var rework = reworkOrderService.createWorkerRework(tenantId, order.getId(), po.getId(),
                carryOp.getId(), carryOp.getOperationName(), qty, reason.trim(),
                identity.workerId(), identity.workerName(), null,
                carryOp.getOrderItemId(), carryOp.getSetId(), carryOp.getSetNo(), carryOp.getPositionName());
        if (rework != null && StringUtils.hasText(rework.getId())) {
            reworkOrderMapper.update(null, new LambdaUpdateWrapper<ReworkOrder>()
                    .eq(ReworkOrder::getId, rework.getId())
                    .eq(ReworkOrder::getTenantId, tenantId)
                    .eq(ReworkOrder::getDeleted, 0)
                    .set(ReworkOrder::getRevertedQty, revertQty)
                    .set(ReworkOrder::getRevertedFrom, "carry"));
            // 让工人端「返工记录」聚合（按 work_type='rework' 流水）也能看到这笔 carry 返工；
            // 它不计进度/计件（recompute 只累加 normal），取消返工时随返工单一起作废。
            workLogMapper.insert(ProductionWorkLog.builder()
                    .tenantId(tenantId)
                    .processingOrderId(po.getId())
                    .operationId(carryOp.getId())
                    .operationName(carryOp.getOperationName())
                    .workerId(identity.workerId())
                    .workerName(identity.workerName())
                    .qty(qty)
                    .qualifiedQty(BigDecimal.ZERO)
                    .workType("rework")
                    .workDate(businessClockToday())
                    .createdAt(OffsetDateTime.now())
                    .source("rework")
                    .reworkOrderId(rework.getId())
                    .deleted(0)
                    .build());
        }
        OffsetDateTime now = OffsetDateTime.now();
        int rows = positionOperationMapper.update(null, new LambdaUpdateWrapper<ProcessingPositionOperation>()
                .eq(ProcessingPositionOperation::getId, carryOp.getId())
                .eq(ProcessingPositionOperation::getTenantId, tenantId)
                .eq(ProcessingPositionOperation::getDeleted, 0)
                .eq(ProcessingPositionOperation::getCarriedQty, carryQty)
                .set(ProcessingPositionOperation::getCarriedQty, carryQty.subtract(revertQty))
                .set(ProcessingPositionOperation::getUpdatedAt, now));
        if (rows == 0) {
            throw new BusinessException("REWORK_AMEND_CONFLICT",
                    "工序「" + carryOp.getOperationName() + "」的进度刚被另一次提交改过（本次未记账）",
                    409, "请刷新后再试");
        }
        ProcessingPositionOperation updated = progressService.recomputeOperation(carryOp.getId(), tenantId);
        progressService.recomputeProcessingOrder(po.getId(), tenantId);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("rework_no", rework == null ? null : rework.getReworkNo());
        result.put("operation_id", carryOp.getId());
        result.put("order_item_id", rework == null ? carryOp.getOrderItemId() : rework.getOrderItemId());
        result.put("set_no", rework == null ? carryOp.getSetNo() : rework.getSetNo());
        result.put("position_name", rework == null ? carryOp.getPositionName() : rework.getPositionName());
        result.put("operation_name", carryOp.getOperationName());
        result.put("logical_name", ProductionOperationQueryService.logicalOperationName(carryOp.getOperationName()));
        result.put("qty", qty);
        result.put("done_qty", nz(updated.getDoneQty()));
        result.put("status", updated.getStatus());
        result.put("order_completed", false);
        result.put("amended_work_log_id", null);
        result.put("reverted_from", "carry");
        result.put("reverted_qty", revertQty);
        return result;
    }

    /** 在截停继承的工序里找 carry 目标（优先扫码给的工序；否则按件 + 绑定工序 + carry>0 唯一匹配）。 */
    private ProcessingPositionOperation resolveCarryOperation(Long tenantId, String processingOrderId,
                                                               Map<String, Object> scan, WorkerIdentity identity) {
        @SuppressWarnings("unchecked")
        Map<String, Object> operationView = (Map<String, Object>) scan.get("operation");
        if (operationView != null) {
            ProcessingPositionOperation op = productionService.requireActiveOperation(
                    processingOrderId, String.valueOf(operationView.get("operation_id")), tenantId);
            return nz(op.getCarriedQty()).signum() > 0 ? op : null;
        }
        String itemId = itemIdOf(scan);
        if (!StringUtils.hasText(itemId)) {
            return null;
        }
        List<String> bound = boundOperationsOf(identity);
        List<ProcessingPositionOperation> ops = positionOperationMapper.selectList(
                new LambdaQueryWrapper<ProcessingPositionOperation>()
                        .eq(ProcessingPositionOperation::getTenantId, tenantId)
                        .eq(ProcessingPositionOperation::getProcessingOrderId, processingOrderId)
                        .eq(ProcessingPositionOperation::getOrderItemId, itemId)
                        .eq(ProcessingPositionOperation::getDeleted, 0)
                        .isNull(ProcessingPositionOperation::getVoidedAt));
        ProcessingPositionOperation found = null;
        if (ops != null) {
            for (ProcessingPositionOperation op : ops) {
                if (nz(op.getCarriedQty()).signum() <= 0) {
                    continue;
                }
                if (!bound.isEmpty() && !bound.contains(
                        ProductionOperationQueryService.logicalOperationName(op.getOperationName()))) {
                    continue;
                }
                if (found != null) {
                    return null; // 多道 carry 工序 ⇒ 不猜
                }
                found = op;
            }
        }
        return found;
    }

    /**
     * 找出「这件的这道活、本人最近一笔『正常』报工」。
     *
     * <p>🔴 两条路径（顺序即优先级）：</p>
     * <ol>
     *   <li><b>解析面给的待做工序</b>（与报工写面同一份口径）：这道还没做完 ⇒ 直接看它；</li>
     *   <li><b>回退路径</b>（本单真正的现场形态）：工人扫码即自动报工 ⇒ 他那道**已经做完**，
     *       解析面给的 {@code operation} 是 {@code null}。此时按
     *       「本加工单 + 本工人 + 绑定工序 + **同一部位**」反查最近一笔 normal
     *       —— 部位必须对上，否则会改到同一单里**另一樘窗**的账。</li>
     * </ol>
     *
     * <p>绑定工序（{@code users.worker_operations}，issue #9822）非空时只认**集合内**那几道：
     * 不绑定就没有「哪道是你的活」的唯一答案，改记别人的工序是改工资账（与扫码报工同一条纪律）。
     * 多道 = 允许其中任一道（本单要治的形态正是「师傅做多道、返工时改记自己刚报的那道」）。</p>
     */
    private AmendTarget resolveAmendTarget(Long tenantId, String processingOrderId,
                                           Map<String, Object> scan, WorkerIdentity identity) {
        @SuppressWarnings("unchecked")
        Map<String, Object> operationView = (Map<String, Object>) scan.get("operation");
        if (operationView != null) {
            ProcessingPositionOperation op = productionService.requireActiveOperation(
                    processingOrderId, String.valueOf(operationView.get("operation_id")), tenantId);
            ProductionWorkLog logRow = latestNormalLog(tenantId, processingOrderId, op.getId(), identity.workerId());
            if (logRow != null) {
                return new AmendTarget(op, logRow);
            }
        }
        String itemId = itemIdOf(scan);
        List<String> workerOperations = boundOperationsOf(identity);
        List<ProductionWorkLog> logs = workLogMapper.selectList(new LambdaQueryWrapper<ProductionWorkLog>()
                .eq(ProductionWorkLog::getTenantId, tenantId)
                .eq(ProductionWorkLog::getProcessingOrderId, processingOrderId)
                .eq(ProductionWorkLog::getWorkerId, identity.workerId())
                .eq(ProductionWorkLog::getWorkType, "normal")
                .eq(ProductionWorkLog::getDeleted, 0)
                .isNull(ProductionWorkLog::getVoidedAt)
                .orderByDesc(ProductionWorkLog::getCreatedAt));
        if (logs.isEmpty()) {
            return null;
        }
        Map<String, ProcessingPositionOperation> opById = new LinkedHashMap<>();
        for (ProcessingPositionOperation row : positionOperationMapper.selectList(
                new LambdaQueryWrapper<ProcessingPositionOperation>()
                        .eq(ProcessingPositionOperation::getTenantId, tenantId)
                        .eq(ProcessingPositionOperation::getProcessingOrderId, processingOrderId)
                        .eq(ProcessingPositionOperation::getDeleted, 0)
                        .isNull(ProcessingPositionOperation::getVoidedAt))) {
            opById.put(row.getId(), row);
        }
        for (ProductionWorkLog logRow : logs) {
            ProcessingPositionOperation op = opById.get(logRow.getOperationId());
            if (op == null) {
                continue;                       // 工序实例已软删（重新实例化过）⇒ 不能改它
            }
            if (itemId != null && !itemId.equals(op.getOrderItemId())) {
                continue;                       // 同一单里的另一樘窗 ⇒ 不是这件
            }
            if (!workerOperations.isEmpty() && !workerOperations.contains(
                    ProductionOperationQueryService.logicalOperationName(op.getOperationName()))) {
                continue;                       // 不是这位工人的活（集合外的工序一律不认）
            }
            return new AmendTarget(op, logRow);
        }
        return null;
    }

    /** 扫码结果里的「这一件」= {@code position.order_item_id}（旧码 / 缺键 ⇒ null，不猜）。 */
    private static String itemIdOf(Map<String, Object> scan) {
        Object position = scan.get("position");
        if (!(position instanceof Map<?, ?> map)) {
            return null;
        }
        Object itemId = map.get("order_item_id");
        return itemId == null || String.valueOf(itemId).isBlank() ? null : String.valueOf(itemId);
    }

    /**
     * 这位工人在本件本工序**最近一笔「正常」报工**（可改记的锚点）；没有 ⇒ {@code null}。
     *
     * <p>🔴 只认 {@code work_type='normal'}：返工/报废那两种本来就不计件，改记它们没有意义；
     * 且每次改记会把一笔 normal 变成 rework ⇒ 同一笔不会被二次改记（CAS 是第二道保险）。</p>
     */
    private ProductionWorkLog latestNormalLog(Long tenantId, String processingOrderId,
                                              String operationId, String workerId) {
        List<ProductionWorkLog> rows = workLogMapper.selectList(new LambdaQueryWrapper<ProductionWorkLog>()
                .eq(ProductionWorkLog::getTenantId, tenantId)
                .eq(ProductionWorkLog::getProcessingOrderId, processingOrderId)
                .eq(ProductionWorkLog::getOperationId, operationId)
                .eq(ProductionWorkLog::getWorkerId, workerId)
                .eq(ProductionWorkLog::getWorkType, "normal")
                .eq(ProductionWorkLog::getDeleted, 0)
                .isNull(ProductionWorkLog::getVoidedAt)
                .orderByDesc(ProductionWorkLog::getCreatedAt)
                .last("LIMIT 1"));
        return rows.isEmpty() ? null : rows.get(0);
    }

    /** 工人档案上绑定的逻辑工序集合（issue #9822）；未绑定 / 读不到 ⇒ 空列表（旧行为）。 */
    private List<String> boundOperationsOf(WorkerIdentity identity) {
        if (identity == null) {
            return List.of();
        }
        var worker = workerAdminService.findOwnedWorker(identity.workerId());
        return worker == null
                ? List.of()
                : com.migao.admin.worker.WorkerOperations.storedList(worker.getWorkerOperations());
    }

    private java.time.LocalDate businessClockToday() {
        return businessClock == null ? java.time.OffsetDateTime.now().toLocalDate() : businessClock.today();
    }

    private static BigDecimal nz(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }
}
