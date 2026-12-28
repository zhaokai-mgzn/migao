package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.migao.admin.dto.*;
import com.migao.admin.entity.FinanceTransaction;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.FinanceTransactionMapper;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.time.BusinessClock;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.beans.BeanUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.io.IOException;
import java.math.BigDecimal;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;

/**
 * 财务对账服务
 *
 * <p>职责：</p>
 * <ul>
 *   <li>资金流水（收款/退款）查询与手动登记</li>
 *   <li>收支汇总（收入/退款/净额 + 按支付方式 + 按日趋势）</li>
 *   <li>应收对账（订单维度应收/实收/已退/差额）</li>
 * </ul>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class FinanceService extends ServiceImpl<FinanceTransactionMapper, FinanceTransaction> {

    /** 业务时钟（issue #3802）：业务「今天」的唯一来源。Spring 注入单例；**不扫描 @Component 的切片上下文**
     * （@WebMvcTest / ApplicationContextRunner）与直接 new 构造的既有单测没有该 bean ⇒ required=false +
     * 默认实例（同为 +08 口径，行为一致），不因引入时钟让任何既有上下文启动失败（实测 OssEmptyConfigContextTest）。 */
    @Autowired(required = false)
    private BusinessClock businessClock = new BusinessClock();

    private final FinanceTransactionMapper financeTransactionMapper;
    private final OrderMapper orderMapper;

    /**
     * 应收对账导出取商品摘要（#10465）。字段注入不扩构造签名（既有单测直接 new FinanceService(2 参)）；
     * 生产 Spring 注入；缺省（单测未装配）时导出降级为空摘要，不阻断导出。
     */
    @Autowired(required = false)
    private OrderItemMapper orderItemMapper;

    /** 应收对账导出列（#10465）：商品摘要一单一行、不展开，避免同一订单金额被 Excel 重复求和。 */
    static final String[] RECONCILIATION_EXPORT_HEADERS = {
            "订单号", "制单人", "下单时间", "收款确认时间", "客户姓名", "客户电话", "商品摘要",
            "收款方式", "应收金额", "优惠金额", "实收金额", "已退金额", "订单状态", "备注"
    };

    private static final Set<String> VALID_TYPES = Set.of("income", "refund");
    private static final Set<String> VALID_METHODS = Set.of("wechat", "alipay", "bank_transfer", "cash", "other");

    // ==================== 资金流水 ====================

    /**
     * 分页查询资金流水
     */
    public PageResponse<FinanceTransactionListResponse> getTransactionPage(
            long page, long size, String type, String paymentMethod, String status,
            String startDate, String endDate, String keyword, Long tenantId) {
        LambdaQueryWrapper<FinanceTransaction> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(FinanceTransaction::getTenantId, tenantId);

        if (StringUtils.hasText(type)) {
            wrapper.eq(FinanceTransaction::getType, type);
        }
        if (StringUtils.hasText(paymentMethod)) {
            wrapper.eq(FinanceTransaction::getPaymentMethod, paymentMethod);
        }
        if (StringUtils.hasText(status)) {
            wrapper.eq(FinanceTransaction::getStatus, status);
        }
        if (StringUtils.hasText(startDate)) {
            wrapper.ge(FinanceTransaction::getOccurredAt, parseDateStart(startDate));
        }
        if (StringUtils.hasText(endDate)) {
            wrapper.lt(FinanceTransaction::getOccurredAt, parseDateEnd(endDate));
        }
        if (StringUtils.hasText(keyword)) {
            wrapper.and(w -> w.like(FinanceTransaction::getTransactionNo, keyword)
                    .or().like(FinanceTransaction::getOrderNo, keyword));
        }

        wrapper.orderByDesc(FinanceTransaction::getOccurredAt)
                .orderByDesc(FinanceTransaction::getCreatedAt);

        Page<FinanceTransaction> txPage = new Page<>(page, size);
        Page<FinanceTransaction> result = financeTransactionMapper.selectPage(txPage, wrapper);

        List<FinanceTransactionListResponse> items = result.getRecords().stream()
                .map(this::toListResponse)
                .collect(Collectors.toList());

        return PageResponse.of(result.getTotal(), result.getCurrent(), result.getSize(), items);
    }

    /**
     * 手动登记一笔收支（线下收款/退款）
     */
    @Transactional(rollbackFor = Exception.class)
    public FinanceTransactionListResponse createTransaction(
            FinanceTransactionCreateRequest request, Long tenantId, String operator) {
        String type = request.getType();
        if (!VALID_TYPES.contains(type)) {
            throw BusinessException.validationError("收支类型无效，可选 income（收款）/ refund（退款）");
        }
        if (request.getAmount() == null || request.getAmount().compareTo(BigDecimal.ZERO) <= 0) {
            throw BusinessException.validationError("金额必须大于 0");
        }
        // 金额精度准入（issue #6228）：`finance_transactions.amount` 是 NUMERIC(12,2)，超 2 位有效小数
        // 会被 PG **静默四舍五入**（流水登记 200、账上金额与请求值不等，且对账会按被改掉的值核）
        // ⇒ 在 insert 之前显式拒绝，不静默取整。
        MoneyScale.requireTwoDecimalsOrNull(request.getAmount(), "金额 amount");
        if (StringUtils.hasText(request.getPaymentMethod()) && !VALID_METHODS.contains(request.getPaymentMethod())) {
            throw BusinessException.validationError("支付方式无效，可选 wechat/alipay/bank_transfer/cash/other");
        }
        if (StringUtils.hasText(request.getRemark()) && request.getRemark().length() > 500) {
            throw BusinessException.validationError("备注不能超过 500 个字符");
        }

        // 关联订单（可选）：支持 UUID 或订单号，校验存在并冗余订单号
        String orderId = null;
        String orderNo = null;
        if (StringUtils.hasText(request.getOrderId())) {
            Order order = resolveOrder(request.getOrderId(), tenantId);
            if (order == null) {
                throw BusinessException.notFound("订单");
            }
            orderId = order.getId();
            orderNo = order.getOrderNo();
        }

        FinanceTransaction txn = FinanceTransaction.builder()
                .tenantId(tenantId)
                .transactionNo(generateTransactionNo(tenantId))
                .orderId(orderId)
                .orderNo(orderNo)
                .type(type)
                .amount(request.getAmount())
                .paymentMethod(StringUtils.hasText(request.getPaymentMethod()) ? request.getPaymentMethod() : "other")
                .status("success")
                .operator(operator)
                .occurredAt(parseOccurredAt(request.getOccurredAt()))
                .remark(request.getRemark())
                .build();

        financeTransactionMapper.insert(txn);
        log.info("登记资金流水成功: transactionNo={}, type={}, amount={}, operator={}",
                txn.getTransactionNo(), type, request.getAmount(), operator);

        return toListResponse(txn);
    }

    /**
     * 登记一笔订单退款流水（type=refund），供售后工单完结联动等业务调用。
     * 金额必须为正；amount ≤ 0 或 order 为空时直接忽略。
     */
    @Transactional(rollbackFor = Exception.class)
    public void recordRefund(Order order, BigDecimal amount, String remark) {
        if (order == null || amount == null || amount.compareTo(BigDecimal.ZERO) <= 0) {
            return;
        }
        // 金额精度准入（issue #6228）：同一列 `finance_transactions.amount`（NUMERIC(12,2)）。
        // 上游（订单退款 / 售后工单）已各自准入一次；这里是**流水这一侧的入口**，独立再判一次
        // —— 换调用方（将来的对账冲正 / 批量导入）不会因为绕开上游而静默舍入。
        MoneyScale.requireTwoDecimalsOrNull(amount, "退款金额 amount");
        FinanceTransaction txn = FinanceTransaction.builder()
                .tenantId(order.getTenantId())
                .transactionNo(generateTransactionNo(order.getTenantId()))
                .orderId(order.getId())
                .orderNo(order.getOrderNo())
                .type("refund")
                .amount(amount)
                .status("success")
                .operator("系统")
                .occurredAt(OffsetDateTime.now())
                .remark(remark)
                .build();
        financeTransactionMapper.insert(txn);
        log.info("登记退款流水: transactionNo={}, amount={}, orderNo={}, remark={}",
                txn.getTransactionNo(), amount, order.getOrderNo(), remark);
    }

    // ==================== 收支汇总 ====================

    /**
     * 收支汇总（按时间范围聚合流水 + 订单维度待收款）
     */
    public FinanceSummaryResponse getSummary(String startDate, String endDate, Long tenantId) {
        LambdaQueryWrapper<FinanceTransaction> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(FinanceTransaction::getTenantId, tenantId);
        if (StringUtils.hasText(startDate)) {
            wrapper.ge(FinanceTransaction::getOccurredAt, parseDateStart(startDate));
        }
        if (StringUtils.hasText(endDate)) {
            wrapper.lt(FinanceTransaction::getOccurredAt, parseDateEnd(endDate));
        }
        List<FinanceTransaction> txns = financeTransactionMapper.selectList(wrapper);

        BigDecimal totalIncome = BigDecimal.ZERO;
        BigDecimal totalRefund = BigDecimal.ZERO;
        long incomeCount = 0;
        long refundCount = 0;
        Map<String, BigDecimal[]> byMethod = new LinkedHashMap<>();
        Map<String, BigDecimal[]> daily = new TreeMap<>();

        for (FinanceTransaction t : txns) {
            if (!"success".equals(t.getStatus())) {
                continue;
            }
            BigDecimal amt = nz(t.getAmount());
            boolean isIncome = "income".equals(t.getType());
            boolean isRefund = "refund".equals(t.getType());
            if (!isIncome && !isRefund) {
                continue;
            }

            if (isIncome) {
                totalIncome = totalIncome.add(amt);
                incomeCount++;
            } else {
                totalRefund = totalRefund.add(amt);
                refundCount++;
            }

            String method = StringUtils.hasText(t.getPaymentMethod()) ? t.getPaymentMethod() : "other";
            byMethod.computeIfAbsent(method, k -> new BigDecimal[]{BigDecimal.ZERO, BigDecimal.ZERO});
            BigDecimal[] methodAcc = byMethod.get(method);
            if (isIncome) {
                methodAcc[0] = methodAcc[0].add(amt);
            } else {
                methodAcc[1] = methodAcc[1].add(amt);
            }

            String date = toDate(t.getOccurredAt() != null ? t.getOccurredAt() : t.getCreatedAt());
            daily.computeIfAbsent(date, k -> new BigDecimal[]{BigDecimal.ZERO, BigDecimal.ZERO});
            BigDecimal[] dailyAcc = daily.get(date);
            if (isIncome) {
                dailyAcc[0] = dailyAcc[0].add(amt);
            } else {
                dailyAcc[1] = dailyAcc[1].add(amt);
            }
        }

        BigDecimal netIncome = totalIncome.subtract(totalRefund);

        List<FinanceSummaryResponse.MethodSummary> methods = byMethod.entrySet().stream()
                .map(e -> FinanceSummaryResponse.MethodSummary.builder()
                        .paymentMethod(e.getKey())
                        .income(e.getValue()[0])
                        .refund(e.getValue()[1])
                        .net(e.getValue()[0].subtract(e.getValue()[1]))
                        .build())
                .collect(Collectors.toList());

        List<FinanceSummaryResponse.DailySummary> dailyList = daily.entrySet().stream()
                .map(e -> FinanceSummaryResponse.DailySummary.builder()
                        .date(e.getKey())
                        .income(e.getValue()[0])
                        .refund(e.getValue()[1])
                        .net(e.getValue()[0].subtract(e.getValue()[1]))
                        .build())
                .collect(Collectors.toList());

        return FinanceSummaryResponse.builder()
                .startDate(startDate)
                .endDate(endDate)
                .totalIncome(totalIncome)
                .totalRefund(totalRefund)
                .netIncome(netIncome)
                .incomeCount(incomeCount)
                .refundCount(refundCount)
                .pendingReceivable(computePendingReceivable(tenantId))
                .byPaymentMethod(methods)
                .dailyTrend(dailyList)
                .build();
    }

    // ==================== 应收对账 ====================

    /**
     * 应收对账（订单维度）—— 保留旧签名（无制单人 / 收款方式筛选）。
     */
    public PageResponse<ReceivableReconciliationResponse> getReconciliation(
            long page, long size, String startDate, String endDate, String keyword, Long tenantId) {
        return getReconciliation(page, size, startDate, endDate, keyword, null, null, tenantId);
    }

    /**
     * 应收对账（订单维度，#10465 起支持制单人 / 收款方式筛选，并排除已取消 / 已作废）。
     */
    public PageResponse<ReceivableReconciliationResponse> getReconciliation(
            long page, long size, String startDate, String endDate, String keyword,
            String creator, String paymentMethod, Long tenantId) {
        LambdaQueryWrapper<Order> wrapper = reconciliationWrapper(
                startDate, endDate, keyword, creator, paymentMethod, tenantId);
        wrapper.orderByDesc(Order::getCreatedAt);

        Page<Order> orderPage = new Page<>(page, size);
        Page<Order> result = orderMapper.selectPage(orderPage, wrapper);

        List<String> orderIds = result.getRecords().stream()
                .map(Order::getId)
                .collect(Collectors.toList());
        OrderMoneyTotals money = sumMoneyByOrder(orderIds, tenantId);

        List<ReceivableReconciliationResponse> items = result.getRecords().stream()
                .map(o -> toReconciliation(o,
                        money.received().getOrDefault(o.getId(), BigDecimal.ZERO),
                        money.refunded().getOrDefault(o.getId(), BigDecimal.ZERO)))
                .collect(Collectors.toList());

        return PageResponse.of(result.getTotal(), result.getCurrent(), result.getSize(), items);
    }

    /**
     * 应收对账导出（#10465）：与列表同一套筛选（日期按下单时间；排除已取消 / 已作废；
     * 「仅看异常」不作用于导出），不分页、全量导出。商品摘要一单一行、合并一格。
     */
    public void exportReconciliation(String startDate, String endDate, String keyword,
                                     String creator, String paymentMethod,
                                     Long tenantId, HttpServletResponse response) throws IOException {
        LambdaQueryWrapper<Order> wrapper = reconciliationWrapper(
                startDate, endDate, keyword, creator, paymentMethod, tenantId);
        wrapper.orderByDesc(Order::getCreatedAt);
        List<Order> orders = orderMapper.selectList(wrapper);

        List<String> orderIds = orders.stream().map(Order::getId).collect(Collectors.toList());
        OrderMoneyTotals money = sumMoneyByOrder(orderIds, tenantId);
        Map<String, String> summaries = orderItemSummaries(orderIds, tenantId);

        String suffix = (StringUtils.hasText(startDate) ? startDate : "") + "_"
                + (StringUtils.hasText(endDate) ? endDate : "");
        String fileName = "订单对账" + (suffix.equals("_") ? "" : "_" + suffix) + ".xlsx";
        String encoded = URLEncoder.encode(fileName, StandardCharsets.UTF_8);
        response.setContentType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        response.setHeader("Content-Disposition", "attachment; filename=" + encoded);

        try (Workbook workbook = new XSSFWorkbook()) {
            Sheet sheet = workbook.createSheet("订单对账");
            CellStyle headerStyle = workbook.createCellStyle();
            Font headerFont = workbook.createFont();
            headerFont.setBold(true);
            headerStyle.setFont(headerFont);
            CellStyle moneyStyle = workbook.createCellStyle();
            moneyStyle.setDataFormat(workbook.createDataFormat().getFormat("0.00"));

            Row header = sheet.createRow(0);
            for (int i = 0; i < RECONCILIATION_EXPORT_HEADERS.length; i++) {
                Cell cell = header.createCell(i);
                cell.setCellValue(RECONCILIATION_EXPORT_HEADERS[i]);
                cell.setCellStyle(headerStyle);
            }
            for (int r = 0; r < orders.size(); r++) {
                Order o = orders.get(r);
                BigDecimal receivable = receivableOf(o);
                BigDecimal received = money.received().getOrDefault(o.getId(), BigDecimal.ZERO);
                BigDecimal refund = money.refunded().getOrDefault(o.getId(), BigDecimal.ZERO);
                Row row = sheet.createRow(r + 1);
                int c = 0;
                row.createCell(c++).setCellValue(o.getOrderNo() == null ? "" : o.getOrderNo());
                row.createCell(c++).setCellValue(o.getCreatedByName() == null ? "" : o.getCreatedByName());
                row.createCell(c++).setCellValue(formatExportTime(o.getCreatedAt()));
                row.createCell(c++).setCellValue(formatExportTime(o.getPaidAt()));
                row.createCell(c++).setCellValue(o.getCustomerName() == null ? "" : o.getCustomerName());
                row.createCell(c++).setCellValue(o.getCustomerPhone() == null ? "" : o.getCustomerPhone());
                row.createCell(c++).setCellValue(summaries.getOrDefault(o.getId(), ""));
                String paymentText = OrderPaymentMethod.displayText(
                        o.getPaymentMethod(), o.getPaymentMethodRemark());
                row.createCell(c++).setCellValue(paymentText == null ? "未指定" : paymentText);
                moneyCell(row, c++, receivable, moneyStyle);
                moneyCell(row, c++, o.getDiscountAmount(), moneyStyle);
                moneyCell(row, c++, received, moneyStyle);
                moneyCell(row, c++, refund, moneyStyle);
                row.createCell(c++).setCellValue(OrderStatusTransitions.label(o.getStatus()));
                row.createCell(c).setCellValue(o.getRemark() == null ? "" : o.getRemark());
            }
            workbook.write(response.getOutputStream());
        }
    }

    private LambdaQueryWrapper<Order> reconciliationWrapper(String startDate, String endDate, String keyword,
                                                            String creator, String paymentMethod, Long tenantId) {
        LambdaQueryWrapper<Order> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(Order::getTenantId, tenantId);
        if (StringUtils.hasText(startDate)) {
            wrapper.ge(Order::getCreatedAt, parseDateStart(startDate));
        }
        if (StringUtils.hasText(endDate)) {
            wrapper.lt(Order::getCreatedAt, parseDateEnd(endDate));
        }
        if (StringUtils.hasText(keyword)) {
            wrapper.and(w -> w.like(Order::getOrderNo, keyword)
                    .or().like(Order::getCustomerName, keyword)
                    .or().like(Order::getCustomerPhone, keyword));
        }
        if (StringUtils.hasText(creator)) {
            wrapper.like(Order::getCreatedByName, creator.trim());
        }
        if (StringUtils.hasText(paymentMethod)) {
            wrapper.eq(Order::getPaymentMethod, paymentMethod.trim());
        }
        // 应收对账与导出一致：不收已取消 / 已作废（作废可能与取消并存，两条件都挡）
        wrapper.ne(Order::getStatus, OrderStatusTransitions.CANCELLED)
                .isNull(Order::getVoidedAt);
        return wrapper;
    }

    private ReceivableReconciliationResponse toReconciliation(Order o, BigDecimal received, BigDecimal refund) {
        BigDecimal receivable = receivableOf(o);
        // 差额 = 应收（优惠后金额）- 实收（成功收入流水）+ 已退（成功退款流水）
        // 净应收口径：退款订单差额不为 0，标识资金未完全收回
        return ReceivableReconciliationResponse.builder()
                .orderId(o.getId())
                .orderNo(o.getOrderNo())
                .createdByName(o.getCreatedByName())
                .customerName(o.getCustomerName())
                .customerPhone(o.getCustomerPhone())
                .status(o.getStatus())
                .paymentMethod(o.getPaymentMethod())
                .paymentMethodRemark(o.getPaymentMethodRemark())
                .paidAt(o.getPaidAt())
                .receivableAmount(receivable)
                .receivedAmount(received)
                .refundAmount(refund)
                .difference(receivable.subtract(received).add(refund))
                .createdAt(o.getCreatedAt())
                .build();
    }

    /** 商品摘要（#10465）：按商品名合并数量，一单一行（同一订单的金额不随商品行重复）。 */
    private Map<String, String> orderItemSummaries(List<String> orderIds, Long tenantId) {
        if (orderItemMapper == null || orderIds.isEmpty()) {
            return new LinkedHashMap<>();
        }
        List<OrderItem> items = orderItemMapper.selectList(
                new LambdaQueryWrapper<OrderItem>()
                        .eq(OrderItem::getTenantId, tenantId)
                        .in(OrderItem::getOrderId, orderIds));
        Map<String, Map<String, BigDecimal>> byOrder = new LinkedHashMap<>();
        for (OrderItem item : items) {
            String name = StringUtils.hasText(item.getProductName()) ? item.getProductName().trim() : "未命名商品";
            Map<String, BigDecimal> perName = byOrder.computeIfAbsent(item.getOrderId(), k -> new LinkedHashMap<>());
            BigDecimal qty = item.getQuantity() == null ? BigDecimal.ZERO : item.getQuantity();
            perName.merge(name, qty, BigDecimal::add);
        }
        Map<String, String> out = new HashMap<>();
        byOrder.forEach((orderId, perName) -> out.put(orderId, perName.entrySet().stream()
                .map(e -> e.getKey() + "×" + e.getValue().stripTrailingZeros().toPlainString())
                .collect(Collectors.joining("；"))));
        return out;
    }

    private static void moneyCell(Row row, int col, BigDecimal value, CellStyle style) {
        Cell cell = row.createCell(col);
        cell.setCellValue(value == null ? 0d : value.doubleValue());
        cell.setCellStyle(style);
    }

    private static String formatExportTime(OffsetDateTime time) {
        return time == null ? "" : time.atZoneSameInstant(BusinessClock.businessZone())
                .format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"));
    }

    // ==================== 私有工具方法 ====================

    /**
     * 订单维度待收款：已收款状态订单中「优惠后应收 > 成功收入流水合计」的差额累计（余额口径，不分时间范围）。
     */
    private BigDecimal computePendingReceivable(Long tenantId) {
        List<Order> orders = orderMapper.selectList(new LambdaQueryWrapper<Order>()
                .eq(Order::getTenantId, tenantId)
                .in(Order::getStatus, OrderStatusTransitions.CONFIRMED, OrderStatusTransitions.PRODUCING, OrderStatusTransitions.SHIPPED, OrderStatusTransitions.COMPLETED)
                .isNull(Order::getVoidedAt));
        if (orders.isEmpty()) {
            return BigDecimal.ZERO;
        }
        List<String> orderIds = orders.stream().map(Order::getId).collect(Collectors.toList());
        OrderMoneyTotals money = sumMoneyByOrder(orderIds, tenantId);
        BigDecimal pending = BigDecimal.ZERO;
        for (Order o : orders) {
            BigDecimal receivable = receivableOf(o);
            BigDecimal received = money.received().getOrDefault(o.getId(), BigDecimal.ZERO);
            if (receivable.compareTo(received) > 0) {
                pending = pending.add(receivable.subtract(received));
            }
        }
        return pending;
    }

    /**
     * 批量统计各订单的成功收款 / 退款流水合计（现金真值源 finance_transactions）。
     */
    private OrderMoneyTotals sumMoneyByOrder(List<String> orderIds, Long tenantId) {
        Map<String, BigDecimal> received = new HashMap<>();
        Map<String, BigDecimal> refunded = new HashMap<>();
        if (orderIds == null || orderIds.isEmpty()) {
            return new OrderMoneyTotals(received, refunded);
        }
        List<FinanceTransaction> rows = financeTransactionMapper.selectList(
                new LambdaQueryWrapper<FinanceTransaction>()
                        .eq(FinanceTransaction::getTenantId, tenantId)
                        .in(FinanceTransaction::getType, "income", "refund")
                        .eq(FinanceTransaction::getStatus, "success")
                        .in(FinanceTransaction::getOrderId, orderIds));
        for (FinanceTransaction t : rows) {
            if (t.getOrderId() == null || !"success".equals(t.getStatus())) {
                continue;
            }
            if ("income".equals(t.getType())) {
                received.merge(t.getOrderId(), nz(t.getAmount()), BigDecimal::add);
            } else if ("refund".equals(t.getType())) {
                refunded.merge(t.getOrderId(), nz(t.getAmount()), BigDecimal::add);
            }
        }
        return new OrderMoneyTotals(received, refunded);
    }

    /** 应收 = 订单金额 - 优惠（优惠后金额）；缺值按 0。 */
    private BigDecimal receivableOf(Order order) {
        return nz(order.getTotalAmount()).subtract(nz(order.getDiscountAmount()));
    }

    /** 订单维度资金流水合计：实收 = 成功收入流水，已退 = 成功退款流水。 */
    private record OrderMoneyTotals(Map<String, BigDecimal> received, Map<String, BigDecimal> refunded) {
    }

    /**
     * 解析订单 ID：UUID 精确匹配 → 订单号匹配
     */
    private Order resolveOrder(String raw, Long tenantId) {
        Order byId = orderMapper.selectOne(new LambdaQueryWrapper<Order>()
                .eq(Order::getId, raw)
                .eq(Order::getTenantId, tenantId));
        if (byId != null) {
            return byId;
        }
        return orderMapper.selectOne(new LambdaQueryWrapper<Order>()
                .eq(Order::getTenantId, tenantId)
                .eq(Order::getOrderNo, raw));
    }

    /**
     * 生成流水号（防重启重复）：FIN-yyMMdd-NNN，从 DB 查当天最大序号 +1
     */
    private String generateTransactionNo(Long tenantId) {
        String prefix = DocNoFormat.prefix("FIN", businessClock.today());
        int nextSeq = 1;
        try {
            FinanceTransaction latest = financeTransactionMapper.selectOne(
                    new LambdaQueryWrapper<FinanceTransaction>()
                            .eq(FinanceTransaction::getTenantId, tenantId)
                            .likeRight(FinanceTransaction::getTransactionNo, prefix)
                            .last("ORDER BY CAST(SUBSTRING(transaction_no, " + (prefix.length() + 1)
                                    + ") AS INTEGER) DESC LIMIT 1"));
            if (latest != null && latest.getTransactionNo() != null) {
                String[] parts = latest.getTransactionNo().split("-");
                if (parts.length == 3) {
                    nextSeq = Integer.parseInt(parts[2]) + 1;
                }
            }
        } catch (Exception e) {
            log.warn("查询最新流水号失败，使用默认序号: {}", e.getMessage());
        }
        return DocNoFormat.withSeq(prefix, nextSeq);
    }

    private FinanceTransactionListResponse toListResponse(FinanceTransaction txn) {
        FinanceTransactionListResponse response = new FinanceTransactionListResponse();
        BeanUtils.copyProperties(txn, response);
        return response;
    }

    private BigDecimal nz(BigDecimal value) {
        return value != null ? value : BigDecimal.ZERO;
    }

    private String toDate(OffsetDateTime time) {
        return time != null ? time.toLocalDate().toString() : "";
    }

    /**
     * 日期窗口的**左界**：该业务日（+08）的 00:00:00（含）。
     *
     * <p>issue #6200：原写法把日期串直接拼成 <b>UTC 日</b>的 00:00 再解析 ⇒ 取的是 <b>UTC 日</b>边界
     * ⇒ 北京 00:00–08:00 的数据被归到前一天 / 月 / 年，且与走 {@link BusinessClock} 的看板 / 趋势
     * <b>互相矛盾</b>（同一笔北京凌晨的单：看板收录、列表不收录）。日界一律走
     * {@link BusinessClock#startOfDay(java.time.LocalDate)}（+08 唯一单源）。</p>
     */
    private OffsetDateTime parseDateStart(String date) {
        return businessClock.startOfDay(java.time.LocalDate.parse(date));
    }

    /**
     * 日期窗口的**右界**：业务日 {@code date} 的次日 00:00:00（<b>不含</b>）。
     *
     * <p>issue #6200：原写法把右界拼成 <b>UTC 日的最后一秒</b>，在 +08 口径下同样是错的 —— 它既漏掉当天
     * 北京 08:00 之后的数据，又把次日凌晨 8 小时算了进来。正确的右界语义 = <b>次日业务日零点</b>：
     * 半开区间 {@code [D 00:00+08, D+1 00:00+08)} 才是「D 一整天」，也不像 {@code 23:59:59} 那样
     * 漏掉最后一秒的亚秒部分。</p>
     */
    private OffsetDateTime parseDateEnd(String date) {
        return businessClock.startOfDay(java.time.LocalDate.parse(date).plusDays(1));
    }

    private OffsetDateTime parseOccurredAt(String value) {
        if (!StringUtils.hasText(value)) {
            return OffsetDateTime.now();
        }
        try {
            return OffsetDateTime.parse(value);
        } catch (DateTimeParseException e) {
            try {
                return LocalDateTime.parse(value, DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"))
                        .atOffset(ZoneOffset.UTC);
            } catch (DateTimeParseException e2) {
                return OffsetDateTime.now();
            }
        }
    }
}
