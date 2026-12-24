package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.*;
import com.migao.admin.entity.*;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.*;
import com.migao.admin.time.BusinessClock;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.util.*;

/**
 * 账单图片导入 + 自动/人工匹配 + 最终确认门（issue #10479）。
 *
 * <p>安全口径：识别/导入/自动匹配/人工匹配都只产生草稿或「建议」，**不修改订单状态**；
 * 只有 {@link #finalizeReconciliation} 经过全量预检后才会把流水置 confirmed，并在勾选时确认收款。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class FinanceStatementService {

    private static final int MAX_IMAGES = 5;
    private static final int MAX_ROWS = 200;

    private final FinanceStatementImportMapper importMapper;
    private final FinanceStatementLineMapper lineMapper;
    private final OrderMapper orderMapper;
    private final CustomerProfileMapper customerProfileMapper;
    private final CustomerPaymentIdentityService identityService;
    private final ImageRecognitionClient imageRecognitionClient;
    private final OrderPaymentService orderPaymentService;
    private final BusinessClock businessClock;
    private final ObjectMapper objectMapper;

    // ── 1. 图片识别（不落库） ────────────────────────────────────────────────

    public StatementRecognitionResponse recognize(String channel, List<String> imageUrls) {
        String normalizedChannel = StatementSupport.normalizeChannel(channel);
        if (normalizedChannel == null || !StatementSupport.STATEMENT_CHANNELS.contains(normalizedChannel)) {
            throw BusinessException.validationError("账单渠道不支持");
        }
        if (imageUrls == null || imageUrls.isEmpty()) {
            throw BusinessException.validationError("请至少选择一张账单图片");
        }
        if (imageUrls.size() > MAX_IMAGES) {
            throw BusinessException.validationError("一次最多识别 " + MAX_IMAGES + " 张图片");
        }
        ImageRecognitionClient.ImageRecognitionResult result =
                imageRecognitionClient.recognize("statement", imageUrls);
        if (result.degraded()) {
            return StatementRecognitionResponse.builder()
                    .degraded(true)
                    .message("没有识别到可用流水，请换一张清晰图片重试，或手工补录")
                    .rows(List.of())
                    .build();
        }
        String rowsJson = null;
        for (Map<String, Object> field : result.fields()) {
            if ("rows".equals(field.get("key"))) {
                Object value = field.get("value");
                if (value != null) {
                    rowsJson = String.valueOf(value);
                }
                break;
            }
        }
        if (rowsJson == null || rowsJson.isBlank()) {
            return StatementRecognitionResponse.builder()
                    .degraded(true)
                    .message("没有识别到流水行，请换一张清晰图片重试，或手工补录")
                    .rows(List.of())
                    .build();
        }
        try {
            List<StatementRecognizedRow> rows = StatementRecognitionParser.parse(rowsJson, objectMapper);
            if (rows.isEmpty()) {
                return StatementRecognitionResponse.builder()
                        .degraded(true)
                        .message("没有识别到流水行，请换一张清晰图片重试，或手工补录")
                        .rows(List.of())
                        .build();
            }
            return StatementRecognitionResponse.builder()
                    .degraded(false)
                    .message("识别完成，请逐条核对后再导入")
                    .rows(rows)
                    .build();
        } catch (Exception e) {
            log.warn("账单流水识别结果解析失败: {}", e.getMessage());
            return StatementRecognitionResponse.builder()
                    .degraded(true)
                    .message("识别结果格式异常，请手工补录")
                    .rows(List.of())
                    .build();
        }
    }

    // ── 2. 确认导入（只生成草稿流水，不改订单） ───────────────────────────────

    @Transactional(rollbackFor = Exception.class)
    public StatementImportResponse importRows(Long tenantId, StatementImportRequest request, String operator) {
        String channel = StatementSupport.normalizeChannel(request.getChannel());
        if (channel == null || !StatementSupport.STATEMENT_CHANNELS.contains(channel)) {
            throw BusinessException.validationError("账单渠道不支持");
        }
        if (request.getRows() == null || request.getRows().isEmpty()) {
            throw BusinessException.validationError("请至少保留一条流水");
        }
        if (request.getRows().size() > MAX_ROWS) {
            throw BusinessException.validationError("一次最多导入 " + MAX_ROWS + " 条流水");
        }
        OffsetDateTime now = businessClock.nowOffset();
        FinanceStatementImport batch = FinanceStatementImport.builder()
                .tenantId(tenantId)
                .channel(channel)
                .imageUrls(request.getImageUrls() == null ? List.of() : request.getImageUrls())
                .importedBy(operator)
                .importedAt(now)
                .recognizedCount(request.getRows().size())
                .insertedCount(0)
                .duplicateCount(0)
                .skippedCount(0)
                .build();
        importMapper.insert(batch);

        int inserted = 0;
        int duplicate = 0;
        int skipped = 0;
        Set<String> seenHashes = new HashSet<>();
        for (StatementRowRequest row : request.getRows()) {
            BigDecimal amount = MoneyScale.requireTwoDecimalsOrNull(row.getAmount(), "账单流水金额 amount");
            if (amount == null || amount.compareTo(BigDecimal.ZERO) <= 0) {
                skipped++;
                continue;
            }
            OffsetDateTime time = StatementSupport.parseTime(row.getTransactionTime());
            String txnNo = trimToNull(row.getTransactionNo());
            String payerName = trimToNull(row.getPayerName());
            String summary = trimToNull(row.getSummary());
            String accountInput = row.getPayerAccount();
            String accountHash = (accountInput == null || accountInput.isBlank() || accountInput.contains("*"))
                    ? trimToNull(row.getPayerAccountHash())
                    : StatementSupport.hashAccount(accountInput);
            String hash = StatementSupport.lineHash(channel, txnNo, time, amount, payerName, summary);
            if (!seenHashes.add(hash)) {
                duplicate++;
                continue;
            }
            Long existing = lineMapper.selectCount(new LambdaQueryWrapper<FinanceStatementLine>()
                    .eq(FinanceStatementLine::getTenantId, tenantId)
                    .eq(FinanceStatementLine::getChannel, channel)
                    .eq(FinanceStatementLine::getLineHash, hash));
            if (existing != null && existing > 0) {
                duplicate++;
                continue;
            }
            FinanceStatementLine line = FinanceStatementLine.builder()
                    .tenantId(tenantId)
                    .importId(batch.getId())
                    .channel(channel)
                    .transactionNo(txnNo)
                    .transactionTime(time)
                    .amount(amount)
                    .direction(StatementSupport.normalizeDirection(row.getDirection()))
                    .payerName(payerName)
                    .payerAccount(StatementSupport.maskAccount(row.getPayerAccount()))
                    .payerAccountHash(accountHash)
                    .summary(summary)
                    .rawJson(StatementRecognitionParser.rawJsonOf(row))
                    .lineHash(hash)
                    .status(FinanceStatementLine.STATUS_DRAFT)
                    .matchStatus(FinanceStatementLine.MATCH_UNMATCHED)
                    .createdBy(operator)
                    .createdAt(now)
                    .updatedAt(now)
                    .build();
            try {
                lineMapper.insert(line);
                inserted++;
            } catch (DuplicateKeyException e) {
                duplicate++;
            }
        }
        batch.setInsertedCount(inserted);
        batch.setDuplicateCount(duplicate);
        batch.setSkippedCount(skipped);
        importMapper.updateById(batch);
        return StatementImportResponse.builder()
                .importId(batch.getId())
                .recognizedCount(request.getRows().size())
                .insertedCount(inserted)
                .duplicateCount(duplicate)
                .skippedCount(skipped)
                .message("已生成草稿流水；自动匹配/人工对账后，还需最终核对确认才会写入订单")
                .build();
    }

    // ── 3. 流水列表 ─────────────────────────────────────────────────────────

    public PageResponse<StatementLineView> list(Long tenantId, long page, long size, String status,
                                                 String channel, String keyword) {
        long safePage = Math.max(1, page);
        long safeSize = Math.min(100, Math.max(1, size));
        Page<FinanceStatementLine> p = new Page<>(safePage, safeSize);
        LambdaQueryWrapper<FinanceStatementLine> wrapper = new LambdaQueryWrapper<FinanceStatementLine>()
                .eq(FinanceStatementLine::getTenantId, tenantId)
                .orderByDesc(FinanceStatementLine::getCreatedAt);
        if (status != null && !status.isBlank()) {
            wrapper.eq(FinanceStatementLine::getStatus, status.trim());
        }
        String normalizedChannel = StatementSupport.normalizeChannel(channel);
        if (normalizedChannel != null) {
            wrapper.eq(FinanceStatementLine::getChannel, normalizedChannel);
        }
        if (keyword != null && !keyword.isBlank()) {
            String kw = keyword.trim();
            wrapper.and(w -> w.like(FinanceStatementLine::getTransactionNo, kw)
                    .or().like(FinanceStatementLine::getPayerName, kw)
                    .or().like(FinanceStatementLine::getSummary, kw));
        }
        Page<FinanceStatementLine> result = lineMapper.selectPage(p, wrapper);
        List<StatementLineView> views = new ArrayList<>();
        for (FinanceStatementLine line : result.getRecords()) {
            views.add(toView(tenantId, line));
        }
        return PageResponse.of(result.getTotal(), safePage, safeSize, views);
    }

    /** 人工对账搜索：不受默认 7 天窗口限制，只取待付款且未收款/未作废的订单。 */
    public List<StatementCandidateView> searchOrders(Long tenantId, String keyword) {
        LambdaQueryWrapper<Order> wrapper = new LambdaQueryWrapper<Order>()
                .eq(Order::getTenantId, tenantId)
                .eq(Order::getStatus, OrderStatusTransitions.PENDING)
                .isNull(Order::getPaidAt)
                .isNull(Order::getVoidedAt)
                .orderByDesc(Order::getCreatedAt)
                .last("LIMIT 20");
        if (keyword != null && !keyword.isBlank()) {
            String kw = keyword.trim();
            wrapper.and(w -> w.like(Order::getOrderNo, kw)
                    .or().like(Order::getCustomerName, kw)
                    .or().like(Order::getCustomerPhone, kw));
        }
        List<Order> orders = orderMapper.selectList(wrapper);
        List<StatementCandidateView> views = new ArrayList<>();
        for (Order order : orders) {
            BigDecimal amount = order.getActualAmount() != null ? order.getActualAmount() : order.getTotalAmount();
            views.add(StatementCandidateView.builder()
                    .orderId(order.getId())
                    .orderNo(order.getOrderNo())
                    .customerName(order.getCustomerName())
                    .amount(amount)
                    .createdAt(order.getCreatedAt())
                    .status(order.getStatus())
                    .score(0)
                    .withinDefaultWindow(false)
                    .reasons(List.of("人工搜索"))
                    .build());
        }
        return views;
    }

    // ── 4. 自动匹配（只产生建议，不改订单） ───────────────────────────────────

    @Transactional(rollbackFor = Exception.class)
    public StatementAutoMatchResponse autoMatch(Long tenantId) {
        OffsetDateTime now = businessClock.nowOffset();
        // 重算前先清空所有草稿的建议（已确认的流水不受影响）
        lineMapper.update(null, new LambdaUpdateWrapper<FinanceStatementLine>()
                .eq(FinanceStatementLine::getTenantId, tenantId)
                .eq(FinanceStatementLine::getStatus, FinanceStatementLine.STATUS_DRAFT)
                .set(FinanceStatementLine::getMatchStatus, FinanceStatementLine.MATCH_UNMATCHED)
                .set(FinanceStatementLine::getMatchedOrderId, null)
                .set(FinanceStatementLine::getMatchMode, null)
                .set(FinanceStatementLine::getMatchScore, null)
                .set(FinanceStatementLine::getMatchReason, null)
                .set(FinanceStatementLine::getUpdatedAt, now));
        List<FinanceStatementLine> lines = lineMapper.selectList(new LambdaQueryWrapper<FinanceStatementLine>()
                .eq(FinanceStatementLine::getTenantId, tenantId)
                .eq(FinanceStatementLine::getStatus, FinanceStatementLine.STATUS_DRAFT));
        int proposed = 0;
        int suggested = 0;
        int unmatched = 0;
        for (FinanceStatementLine line : lines) {
            List<CandidateScore> candidates = evaluateCandidates(tenantId, line, line.getId());
            if (candidates.isEmpty()) {
                unmatched++;
                continue;
            }
            CandidateScore top = candidates.get(0);
            CandidateScore second = candidates.size() > 1 ? candidates.get(1) : null;
            boolean auto = top.amountExact && (top.orderNoHit
                    || (top.score >= 80 && (second == null || top.score - second.score >= 20)));
            if (auto) {
                lineMapper.update(null, new LambdaUpdateWrapper<FinanceStatementLine>()
                        .eq(FinanceStatementLine::getId, line.getId())
                        .eq(FinanceStatementLine::getTenantId, tenantId)
                        .eq(FinanceStatementLine::getStatus, FinanceStatementLine.STATUS_DRAFT)
                        .set(FinanceStatementLine::getMatchStatus, FinanceStatementLine.MATCH_PROPOSED)
                        .set(FinanceStatementLine::getMatchedOrderId, top.orderId)
                        .set(FinanceStatementLine::getMatchMode, FinanceStatementLine.MODE_AUTO)
                        .set(FinanceStatementLine::getMatchScore, top.score)
                        .set(FinanceStatementLine::getMatchReason, String.join("、", top.reasons))
                        .set(FinanceStatementLine::getUpdatedAt, now));
                proposed++;
            } else {
                lineMapper.update(null, new LambdaUpdateWrapper<FinanceStatementLine>()
                        .eq(FinanceStatementLine::getId, line.getId())
                        .eq(FinanceStatementLine::getTenantId, tenantId)
                        .eq(FinanceStatementLine::getStatus, FinanceStatementLine.STATUS_DRAFT)
                        .set(FinanceStatementLine::getMatchStatus, FinanceStatementLine.MATCH_SUGGESTED)
                        .set(FinanceStatementLine::getMatchedOrderId, null)
                        .set(FinanceStatementLine::getMatchMode, null)
                        .set(FinanceStatementLine::getMatchScore, top.score)
                        .set(FinanceStatementLine::getMatchReason, "候选：" + String.join("、", top.reasons))
                        .set(FinanceStatementLine::getUpdatedAt, now));
                suggested++;
            }
        }
        return StatementAutoMatchResponse.builder()
                .total(lines.size())
                .proposed(proposed)
                .suggested(suggested)
                .unmatched(unmatched)
                .message("自动匹配只产生建议，订单状态尚未改变；请人工核对并最终确认")
                .build();
    }

    // ── 5. 人工匹配 / 取消 / 忽略（也只改建议） ───────────────────────────────

    @Transactional(rollbackFor = Exception.class)
    public String manualMatch(Long tenantId, String lineId, StatementManualMatchRequest request, String operator) {
        FinanceStatementLine line = requireDraftLine(tenantId, lineId);
        Order order = orderMapper.selectById(request.getOrderId());
        if (order == null || !tenantId.equals(order.getTenantId())) {
            throw BusinessException.notFound("订单");
        }
        assertOrderMatchable(tenantId, line, order, true);
        String warning = null;
        if (request.isSavePaymentIdentity()) {
            CustomerProfile customer = resolveCustomer(tenantId, order);
            if (customer == null) {
                warning = "未找到客户档案，付款身份未保存";
            } else {
                CustomerPaymentIdentityService.SaveResult saved = identityService.saveLearned(
                        tenantId, customer.getId(), line.getChannel(), line.getPayerName(),
                        line.getPayerAccountHash(), accountTailOf(line), operator);
                if (saved.warning() != null && saved.warning().contains("已绑定其他客户")) {
                    throw BusinessException.validationError(saved.warning());
                }
                warning = saved.warning();
            }
        }
        OffsetDateTime now = businessClock.nowOffset();
        lineMapper.update(null, new LambdaUpdateWrapper<FinanceStatementLine>()
                .eq(FinanceStatementLine::getId, lineId)
                .eq(FinanceStatementLine::getTenantId, tenantId)
                .eq(FinanceStatementLine::getStatus, FinanceStatementLine.STATUS_DRAFT)
                .set(FinanceStatementLine::getMatchStatus, FinanceStatementLine.MATCH_PROPOSED)
                .set(FinanceStatementLine::getMatchedOrderId, order.getId())
                .set(FinanceStatementLine::getMatchMode, FinanceStatementLine.MODE_MANUAL)
                .set(FinanceStatementLine::getMatchScore, 100)
                .set(FinanceStatementLine::getMatchReason, "人工匹配")
                .set(FinanceStatementLine::getUpdatedAt, now));
        String message = "已标记为匹配建议，请在最终核对中确认";
        if (warning != null) {
            message += "；" + warning;
        }
        return message;
    }

    @Transactional(rollbackFor = Exception.class)
    public String unmatch(Long tenantId, String lineId) {
        FinanceStatementLine line = requireLine(tenantId, lineId);
        if (FinanceStatementLine.STATUS_IGNORED.equals(line.getStatus())) {
            throw BusinessException.validationError("已忽略的流水请先恢复后再取消匹配");
        }
        OffsetDateTime now = businessClock.nowOffset();
        lineMapper.update(null, new LambdaUpdateWrapper<FinanceStatementLine>()
                .eq(FinanceStatementLine::getId, lineId)
                .eq(FinanceStatementLine::getTenantId, tenantId)
                .set(FinanceStatementLine::getMatchStatus, FinanceStatementLine.MATCH_UNMATCHED)
                .set(FinanceStatementLine::getMatchedOrderId, null)
                .set(FinanceStatementLine::getMatchMode, null)
                .set(FinanceStatementLine::getMatchScore, null)
                .set(FinanceStatementLine::getMatchReason, null)
                .set(FinanceStatementLine::getUpdatedAt, now));
        return "已取消匹配；已确认的收款不回滚";
    }

    @Transactional(rollbackFor = Exception.class)
    public String ignore(Long tenantId, String lineId) {
        FinanceStatementLine line = requireLine(tenantId, lineId);
        if (FinanceStatementLine.STATUS_CONFIRMED.equals(line.getStatus())) {
            throw BusinessException.validationError("已确认对账的流水不能忽略，请先取消匹配");
        }
        OffsetDateTime now = businessClock.nowOffset();
        lineMapper.update(null, new LambdaUpdateWrapper<FinanceStatementLine>()
                .eq(FinanceStatementLine::getId, lineId)
                .eq(FinanceStatementLine::getTenantId, tenantId)
                .set(FinanceStatementLine::getStatus, FinanceStatementLine.STATUS_IGNORED)
                .set(FinanceStatementLine::getMatchStatus, FinanceStatementLine.MATCH_UNMATCHED)
                .set(FinanceStatementLine::getMatchedOrderId, null)
                .set(FinanceStatementLine::getMatchMode, null)
                .set(FinanceStatementLine::getMatchScore, null)
                .set(FinanceStatementLine::getMatchReason, null)
                .set(FinanceStatementLine::getUpdatedAt, now));
        return "已忽略该流水";
    }

    // ── 6. 最终确认门（唯一写入口：落对账 + 按勾选确认收款） ──────────────────

    @Transactional(rollbackFor = Exception.class)
    public StatementFinalizeResponse finalizeReconciliation(Long tenantId, StatementFinalizeRequest request,
                                                             String operator) {
        if (request.getItems() == null || request.getItems().isEmpty()) {
            throw BusinessException.validationError("请选择要确认的流水");
        }
        Set<String> ids = new LinkedHashSet<>();
        for (StatementFinalizeItem item : request.getItems()) {
            if (!ids.add(item.getLineId())) {
                throw BusinessException.validationError("流水 id 重复");
            }
        }
        Map<String, FinanceStatementLine> lineMap = new HashMap<>();
        for (FinanceStatementLine line : lineMapper.selectList(new LambdaQueryWrapper<FinanceStatementLine>()
                .eq(FinanceStatementLine::getTenantId, tenantId)
                .in(FinanceStatementLine::getId, ids))) {
            lineMap.put(line.getId(), line);
        }
        if (lineMap.size() != ids.size()) {
            throw BusinessException.notFound("账单流水");
        }

        // 先全量预检：任一冲突整批拒绝，不半落库、不改任何订单状态
        Set<String> orderIds = new HashSet<>();
        for (StatementFinalizeItem item : request.getItems()) {
            FinanceStatementLine line = lineMap.get(item.getLineId());
            if (FinanceStatementLine.STATUS_IGNORED.equals(line.getStatus())) {
                throw BusinessException.validationError("已忽略的流水不能确认");
            }
            if (FinanceStatementLine.STATUS_CONFIRMED.equals(line.getStatus())) {
                continue; // 幂等：已确认的流水不重复处理
            }
            if (!FinanceStatementLine.MATCH_PROPOSED.equals(line.getMatchStatus())
                    || line.getMatchedOrderId() == null || line.getMatchedOrderId().isBlank()) {
                throw BusinessException.validationError("流水尚未选定匹配订单，请先完成匹配并核对");
            }
            if (!orderIds.add(line.getMatchedOrderId())) {
                throw BusinessException.validationError("同一张订单被多条流水重复选中");
            }
            Order order = orderMapper.selectById(line.getMatchedOrderId());
            if (order == null || !tenantId.equals(order.getTenantId())) {
                throw BusinessException.notFound("订单");
            }
            assertOrderFinalizable(tenantId, line, order);
        }

        OffsetDateTime now = businessClock.nowOffset();
        int confirmed = 0;
        int paymentConfirmed = 0;
        int identitySaved = 0;
        List<String> warnings = new ArrayList<>();
        for (StatementFinalizeItem item : request.getItems()) {
            FinanceStatementLine line = lineMap.get(item.getLineId());
            if (FinanceStatementLine.STATUS_CONFIRMED.equals(line.getStatus())) {
                confirmed++;
                continue;
            }
            Order order = orderMapper.selectById(line.getMatchedOrderId());
            int updated = lineMapper.update(null, new LambdaUpdateWrapper<FinanceStatementLine>()
                    .eq(FinanceStatementLine::getId, line.getId())
                    .eq(FinanceStatementLine::getTenantId, tenantId)
                    .eq(FinanceStatementLine::getStatus, FinanceStatementLine.STATUS_DRAFT)
                    .eq(FinanceStatementLine::getMatchStatus, FinanceStatementLine.MATCH_PROPOSED)
                    .set(FinanceStatementLine::getStatus, FinanceStatementLine.STATUS_CONFIRMED)
                    .set(FinanceStatementLine::getMatchStatus, FinanceStatementLine.MATCH_MATCHED)
                    .set(FinanceStatementLine::getConfirmedBy, operator)
                    .set(FinanceStatementLine::getConfirmedAt, now)
                    .set(FinanceStatementLine::getUpdatedAt, now));
            if (updated != 1) {
                throw BusinessException.validationError("流水状态已变化，请刷新后重新核对");
            }
            confirmed++;
            if (item.isConfirmPayment()) {
                orderPaymentService.confirmPayment(order.getId(),
                        StatementSupport.paymentMethodOfChannel(line.getChannel()), null);
                paymentConfirmed++;
            }
            if (request.isSavePaymentIdentities()) {
                CustomerProfile customer = resolveCustomer(tenantId, order);
                CustomerPaymentIdentityService.SaveResult saved = identityService.saveLearned(
                        tenantId, customer == null ? null : customer.getId(), line.getChannel(),
                        line.getPayerName(), line.getPayerAccountHash(), accountTailOf(line), operator);
                if (saved.created()) {
                    identitySaved++;
                }
                if (saved.warning() != null && !warnings.contains(saved.warning())) {
                    warnings.add(saved.warning());
                }
            }
        }
        return StatementFinalizeResponse.builder()
                .confirmedCount(confirmed)
                .paymentConfirmedCount(paymentConfirmed)
                .identitySavedCount(identitySaved)
                .warnings(warnings)
                .build();
    }

    // ── 候选评分 ─────────────────────────────────────────────────────────────

    private List<CandidateScore> evaluateCandidates(Long tenantId, FinanceStatementLine line, String excludeLineId) {
        if (line.getTransactionTime() == null || "expense".equals(line.getDirection())) {
            return List.of();
        }
        OffsetDateTime from = line.getTransactionTime().minusDays(7);
        OffsetDateTime to = line.getTransactionTime().plusDays(7);
        List<Order> orders = orderMapper.selectList(new LambdaQueryWrapper<Order>()
                .eq(Order::getTenantId, tenantId)
                .isNull(Order::getPaidAt)
                .isNull(Order::getVoidedAt)
                .ne(Order::getStatus, OrderStatusTransitions.CANCELLED)
                .between(Order::getCreatedAt, from, to));
        if (orders.isEmpty()) {
            return List.of();
        }
        Set<String> occupied = occupiedOrderIds(tenantId, excludeLineId);
        List<CandidateScore> scores = new ArrayList<>();
        for (Order order : orders) {
            if (occupied.contains(order.getId())) {
                continue;
            }
            scores.add(scoreOrder(tenantId, line, order));
        }
        scores.sort(Comparator.comparingInt(CandidateScore::score).reversed()
                .thenComparing(c -> c.createdAt() == null ? OffsetDateTime.MIN : c.createdAt(), Comparator.reverseOrder()));
        return scores;
    }

    private CandidateScore scoreOrder(Long tenantId, FinanceStatementLine line, Order order) {
        int score = 0;
        List<String> reasons = new ArrayList<>();
        BigDecimal orderAmount = order.getActualAmount() != null ? order.getActualAmount() : order.getTotalAmount();
        boolean amountExact = StatementSupport.exactAmount(line.getAmount(), orderAmount);
        if (amountExact) {
            score += 45;
            reasons.add("金额一致");
        } else if (StatementSupport.nearAmount(line.getAmount(), orderAmount)) {
            score += 20;
            reasons.add("金额接近");
        }
        if (order.getStatus() != null && OrderStatusTransitions.PENDING.equals(order.getStatus())) {
            score += 5;
            reasons.add("订单待付款");
        }
        if (line.getTransactionTime() != null && order.getCreatedAt() != null) {
            long days = StatementSupport.daysBetween(order.getCreatedAt(), line.getTransactionTime());
            if (days == 0) {
                score += 25;
                reasons.add("日期同日");
            } else if (days <= 1) {
                score += 20;
                reasons.add("日期相差1天");
            } else if (days <= 3) {
                score += 15;
                reasons.add("日期相差3天内");
            } else if (days <= 7) {
                score += 8;
                reasons.add("日期相差7天内");
            }
        }
        String haystack = String.join(" ",
                line.getSummary() == null ? "" : line.getSummary(),
                line.getTransactionNo() == null ? "" : line.getTransactionNo(),
                line.getPayerName() == null ? "" : line.getPayerName()).toLowerCase(Locale.ROOT);
        boolean orderNoHit = order.getOrderNo() != null && !order.getOrderNo().isBlank()
                && haystack.contains(order.getOrderNo().toLowerCase(Locale.ROOT));
        if (orderNoHit) {
            score += 100;
            reasons.add("摘要/交易号含订单号");
        }
        CustomerProfile customer = resolveCustomer(tenantId, order);
        int identityScore = customer == null ? 0 : identityService.scoreForCustomer(
                tenantId, customer.getId(), line.getChannel(), line.getPayerName(), line.getPayerAccountHash());
        if (identityScore == 60) {
            score += 60;
            reasons.add("付款身份账号命中");
        } else if (identityScore == 35) {
            score += 35;
            reasons.add("付款身份名称命中");
        }
        String payerNorm = StatementSupport.normalizeName(line.getPayerName());
        String customerName = order.getCustomerName() != null
                ? order.getCustomerName()
                : (customer == null ? null : customer.getWechatNickname());
        String customerNorm = StatementSupport.normalizeName(customerName);
        if (!payerNorm.isEmpty() && !customerNorm.isEmpty()) {
            if (payerNorm.equals(customerNorm)) {
                score += 20;
                reasons.add("付款人与客户名一致");
            } else if (payerNorm.length() >= 2 && customerNorm.length() >= 2
                    && (payerNorm.contains(customerNorm) || customerNorm.contains(payerNorm))) {
                score += 10;
                reasons.add("付款人与客户名部分匹配");
            }
        }
        if (order.getCustomerPhone() != null && !order.getCustomerPhone().isBlank()
                && line.getPayerName() != null && line.getPayerName().contains(order.getCustomerPhone())) {
            score += 30;
            reasons.add("手机号一致");
        }
        return new CandidateScore(order.getId(), order.getOrderNo(), order.getCustomerName(),
                orderAmount, order.getCreatedAt(), order.getStatus(), score,
                StatementSupport.withinDefaultWindow(order.getCreatedAt(), line.getTransactionTime()),
                orderNoHit, amountExact, reasons);
    }

    private StatementLineView toView(Long tenantId, FinanceStatementLine line) {
        Order matched = line.getMatchedOrderId() == null ? null : orderMapper.selectById(line.getMatchedOrderId());
        List<StatementCandidateView> candidates = new ArrayList<>();
        if (FinanceStatementLine.STATUS_DRAFT.equals(line.getStatus())) {
            for (CandidateScore c : evaluateCandidates(tenantId, line, line.getId())) {
                if (candidates.size() >= 3) {
                    break;
                }
                candidates.add(StatementCandidateView.builder()
                        .orderId(c.orderId()).orderNo(c.orderNo()).customerName(c.customerName())
                        .amount(c.amount()).createdAt(c.createdAt()).status(c.status())
                        .score(c.score()).withinDefaultWindow(c.withinDefaultWindow())
                        .reasons(c.reasons()).build());
            }
        }
        return StatementLineView.builder()
                .id(line.getId())
                .importId(line.getImportId())
                .channel(line.getChannel())
                .transactionNo(line.getTransactionNo())
                .transactionTime(line.getTransactionTime())
                .amount(line.getAmount())
                .direction(line.getDirection())
                .payerName(line.getPayerName())
                .payerAccount(line.getPayerAccount())
                .summary(line.getSummary())
                .status(line.getStatus())
                .matchStatus(line.getMatchStatus())
                .matchedOrderId(line.getMatchedOrderId())
                .matchedOrderNo(matched == null ? null : matched.getOrderNo())
                .matchedCustomerName(matched == null ? null : matched.getCustomerName())
                .matchMode(line.getMatchMode())
                .matchScore(line.getMatchScore())
                .matchReason(line.getMatchReason())
                .candidates(candidates)
                .confirmedAt(line.getConfirmedAt())
                .build();
    }

    private Set<String> occupiedOrderIds(Long tenantId, String excludeLineId) {
        List<FinanceStatementLine> active = lineMapper.selectList(new LambdaQueryWrapper<FinanceStatementLine>()
                .eq(FinanceStatementLine::getTenantId, tenantId)
                .ne(FinanceStatementLine::getStatus, FinanceStatementLine.STATUS_IGNORED)
                .isNotNull(FinanceStatementLine::getMatchedOrderId));
        Set<String> ids = new HashSet<>();
        for (FinanceStatementLine l : active) {
            if (!l.getId().equals(excludeLineId) && l.getMatchedOrderId() != null) {
                ids.add(l.getMatchedOrderId());
            }
        }
        return ids;
    }

    private void assertOrderMatchable(Long tenantId, FinanceStatementLine line, Order order, boolean checkOccupied) {
        if (!OrderStatusTransitions.PENDING.equals(order.getStatus())) {
            throw BusinessException.validationError("只能匹配待付款订单");
        }
        if (order.getPaidAt() != null) {
            throw BusinessException.validationError("订单已确认收款，不能重复匹配");
        }
        if (order.getVoidedAt() != null) {
            throw BusinessException.validationError("订单已作废，不能匹配");
        }
        BigDecimal orderAmount = order.getActualAmount() != null ? order.getActualAmount() : order.getTotalAmount();
        if (!StatementSupport.exactAmount(line.getAmount(), orderAmount)) {
            throw BusinessException.validationError("流水金额与订单实收金额不一致，当前只支持全额一对一匹配");
        }
        if (checkOccupied) {
            Long count = lineMapper.selectCount(new LambdaQueryWrapper<FinanceStatementLine>()
                    .eq(FinanceStatementLine::getTenantId, tenantId)
                    .eq(FinanceStatementLine::getMatchedOrderId, order.getId())
                    .ne(FinanceStatementLine::getStatus, FinanceStatementLine.STATUS_IGNORED)
                    .ne(FinanceStatementLine::getId, line.getId()));
            if (count != null && count > 0) {
                throw BusinessException.validationError("该订单已被其他流水匹配，请先取消原匹配");
            }
        }
    }

    private void assertOrderFinalizable(Long tenantId, FinanceStatementLine line, Order order) {
        if (!OrderStatusTransitions.PENDING.equals(order.getStatus())) {
            throw BusinessException.validationError("订单「" + order.getOrderNo() + "」当前不是待付款状态，不能确认收款");
        }
        if (order.getPaidAt() != null) {
            throw BusinessException.validationError("订单「" + order.getOrderNo() + "」已确认收款，疑似重复");
        }
        if (order.getVoidedAt() != null) {
            throw BusinessException.validationError("订单「" + order.getOrderNo() + "」已作废");
        }
        BigDecimal orderAmount = order.getActualAmount() != null ? order.getActualAmount() : order.getTotalAmount();
        if (!StatementSupport.exactAmount(line.getAmount(), orderAmount)) {
            throw BusinessException.validationError("订单「" + order.getOrderNo() + "」金额与流水不一致");
        }
        Long occupied = lineMapper.selectCount(new LambdaQueryWrapper<FinanceStatementLine>()
                .eq(FinanceStatementLine::getTenantId, tenantId)
                .eq(FinanceStatementLine::getMatchedOrderId, order.getId())
                .ne(FinanceStatementLine::getStatus, FinanceStatementLine.STATUS_IGNORED)
                .ne(FinanceStatementLine::getId, line.getId()));
        if (occupied != null && occupied > 0) {
            throw BusinessException.validationError("订单「" + order.getOrderNo() + "」已被其他流水占用");
        }
    }

    private FinanceStatementLine requireDraftLine(Long tenantId, String lineId) {
        FinanceStatementLine line = requireLine(tenantId, lineId);
        if (!FinanceStatementLine.STATUS_DRAFT.equals(line.getStatus())) {
            throw BusinessException.validationError("只有草稿流水可以修改匹配建议");
        }
        return line;
    }

    private FinanceStatementLine requireLine(Long tenantId, String lineId) {
        FinanceStatementLine line = lineMapper.selectOne(new LambdaQueryWrapper<FinanceStatementLine>()
                .eq(FinanceStatementLine::getId, lineId)
                .eq(FinanceStatementLine::getTenantId, tenantId)
                .last("LIMIT 1"));
        if (line == null) {
            throw BusinessException.notFound("账单流水");
        }
        return line;
    }

    private CustomerProfile resolveCustomer(Long tenantId, Order order) {
        if (order.getCustomerPhone() != null && !order.getCustomerPhone().isBlank()) {
            CustomerProfile byPhone = customerProfileMapper.findFirstByPhone(tenantId, order.getCustomerPhone());
            if (byPhone != null) {
                return byPhone;
            }
        }
        if (order.getCustomerName() != null && !order.getCustomerName().isBlank()) {
            return customerProfileMapper.selectList(new LambdaQueryWrapper<CustomerProfile>()
                            .eq(CustomerProfile::getTenantId, tenantId)
                            .eq(CustomerProfile::getWechatNickname, order.getCustomerName())
                            .last("LIMIT 1"))
                    .stream().findFirst().orElse(null);
        }
        return null;
    }

    private static String accountTailOf(FinanceStatementLine line) {
        String account = line.getPayerAccount();
        if (account == null) {
            return null;
        }
        String digits = account.replaceAll("[^0-9a-zA-Z]", "");
        return digits.length() <= 4 ? digits : digits.substring(digits.length() - 4);
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String v = value.trim();
        return v.isEmpty() ? null : v;
    }

    private record CandidateScore(String orderId, String orderNo, String customerName, BigDecimal amount,
                                  OffsetDateTime createdAt, String status, int score,
                                  boolean withinDefaultWindow, boolean orderNoHit, boolean amountExact,
                                  List<String> reasons) {
    }
}
