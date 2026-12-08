package com.migao.admin.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.MigrationAnalysis;
import com.migao.admin.dto.MigrationReport;
import com.migao.admin.dto.MappingSuggestion;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.Product;
import com.migao.admin.entity.ProductSku;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProductMapper;
import com.migao.admin.mapper.ProductSkuMapper;
import com.migao.admin.time.BusinessClock;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.multipart.MultipartFile;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 历史订单迁移服务（issue #9761）：旧 ERP 订单 Excel（一行一个明细）→ AI/别名映射 →
 * 试运行（只读）→ 逐单幂等写入。
 *
 * <h2>口径（AI 裁定 + 用户 2026-12-08「商品暂不导入」）</h2>
 * <ul>
 *   <li><b>历史归档</b>：{@code status=completed}、{@code follow_status=completed}、
 *       {@code source='migration'}；{@code actual_amount=total_amount}（历史单视为已收）。</li>
 *   <li><b>零副作用</b>：不扣库存、不进生产、不生成应收/待收款 —— 只 {@code insert orders + order_items}。
 *       库存的「剩余量」由并行的期初库存迁移单独登记，两者不互相扣减。</li>
 *   <li><b>幂等</b>：{@code (tenant_id, external_order_no)} 部分唯一索引；同一文件重跑 = 全部跳过。</li>
 *   <li><b>整单原子</b>：任一明细不通过 ⇒ 该单一张都不写；每单一个事务（{@link OrderImportWriter}）。</li>
 *   <li><b>商品不导入</b>：货号必须命中本租户已存在的 SKU；命中不了就逐单报错，不自动建商品。</li>
 * </ul>
 *
 * <h2>为什么不用 {@code OrderCreationService.createOrder}</h2>
 * 那是「今天发生的真实订单」的唯一入口：会做库存前置校验、授信闸门、加工费取价、客户自动建档、
 * 站内信。历史单走它会立刻产生两件错事：① 已收的历史单被当成待付款新单；② 库存已被旧系统扣过，
 * 再校验/扣减就是重复。迁移的写面因此独立且只写快照字段，**不调用任何有副作用的建单服务**。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class OrderImportService {

    /** 订单行通常比主数据多；V1 上限 5000 行（同一份文件全量同步处理，超限明确拒绝）。 */
    static final int MAX_ROWS = 5000;

    private static final String SOURCE_MIGRATION = "migration";
    private static final int CHUNK_SIZE = 500;
    private static final DateTimeFormatter DATE_FORMAT = DateTimeFormatter.ofPattern("yyyy-M-d");

    private final MigrationExcelParser parser;
    private final MigrationAiClient aiClient;
    private final ProductSkuMapper productSkuMapper;
    private final ProductMapper productMapper;
    private final OrderMapper orderMapper;
    private final OrderImportWriter orderImportWriter;
    private final OrderSharedParts orderSharedParts;
    private final BusinessClock businessClock;

    // ==================== 1. 分析（不写库） ====================

    public MigrationAnalysis analyze(MultipartFile file) {
        ParsedMigrationSheet sheet = parser.parse(file, MAX_ROWS);
        List<MappingSuggestion> deterministic =
                MigrationMappingSupport.deterministic(OrderImportFields.ALL, sheet.headers());
        MigrationAiClient.Result ai = aiClient.suggest(
                MigrationResource.ORDER, sheet.headers(),
                MigrationExcelParser.samples(sheet.rows()), OrderImportFields.ALL);
        List<MappingSuggestion> merged = MigrationMappingSupport.merge(
                deterministic, ai, sheet.headers(), OrderImportFields.ALL);
        boolean degraded = ai == null || ai.degraded();
        String message = ai == null
                ? "AI 服务暂时不可用，已按表头规则给出建议；请手工确认列映射"
                : ai.message();
        log.info("[order-import] analyze: tenant={}, headers={}, rows={}, mappings={}, aiDegraded={}",
                TenantContext.getTenantId(), sheet.headers().size(), sheet.totalRows(), merged.size(), degraded);
        return MigrationAnalysis.builder()
                .headers(sheet.headers())
                .samples(MigrationExcelParser.samples(sheet.rows()))
                .totalRows(sheet.totalRows())
                .fields(OrderImportFields.ALL)
                .suggestions(merged)
                .aiDegraded(degraded)
                .aiMessage(message == null ? "" : message)
                .build();
    }

    // ==================== 2. 试运行 / 正式导入 ====================

    public MigrationReport preview(MultipartFile file, String mappingJson) {
        return evaluate(file, mappingJson, false);
    }

    public MigrationReport commit(MultipartFile file, String mappingJson) {
        return evaluate(file, mappingJson, true);
    }

    private MigrationReport evaluate(MultipartFile file, String mappingJson, boolean write) {
        Long tenantId = requireTenant();
        ParsedMigrationSheet sheet = parser.parse(file, MAX_ROWS);
        Map<String, Integer> mapping = MigrationMappingSupport.parseMapping(
                mappingJson, sheet.headers(), OrderImportFields.ALL);
        List<OrderGroup> groups = buildGroups(sheet, mapping);
        SkuIndex skus = loadSkuIndex(groups, tenantId);
        resolveGroups(groups, skus);
        Map<String, Order> existing = loadExisting(tenantId, groups);
        return write ? commitGroups(groups, existing, tenantId) : previewGroups(groups, existing);
    }

    // ==================== 3. 分组 / 校验 ====================

    private List<OrderGroup> buildGroups(ParsedMigrationSheet sheet, Map<String, Integer> mapping) {
        Map<String, OrderGroup> byNo = new LinkedHashMap<>();
        List<OrderGroup> groups = new ArrayList<>();
        for (int i = 0; i < sheet.rows().size(); i++) {
            List<String> values = sheet.rows().get(i);
            int rowNo = i + 2;
            String externalOrderNo = trimToNull(
                    MigrationMappingSupport.value(values, mapping, "externalOrderNo"));
            if (externalOrderNo == null) {
                OrderGroup bad = new OrderGroup();
                bad.firstRowNo = rowNo;
                bad.error = "缺少旧订单号（外部单号是幂等键，没有它无法保证重跑不重复）";
                groups.add(bad);
                continue;
            }
            if (externalOrderNo.length() > 64) {
                OrderGroup bad = new OrderGroup();
                bad.firstRowNo = rowNo;
                bad.error = "旧订单号超过 64 个字符（当前 " + externalOrderNo.length() + " 个）";
                groups.add(bad);
                continue;
            }
            OrderGroup group = byNo.get(externalOrderNo);
            if (group == null) {
                group = new OrderGroup();
                group.externalOrderNo = externalOrderNo;
                group.firstRowNo = rowNo;
                byNo.put(externalOrderNo, group);
                groups.add(group);
            }
            mergeText(group, "客户名称", group.customerName,
                    MigrationMappingSupport.value(values, mapping, "customerName"), rowNo);
            mergeText(group, "客户电话", group.customerPhone,
                    MigrationMappingSupport.value(values, mapping, "customerPhone"), rowNo);
            mergeText(group, "收货地址", group.customerAddress,
                    MigrationMappingSupport.value(values, mapping, "customerAddress"), rowNo);
            mergeText(group, "备注", group.remark,
                    MigrationMappingSupport.value(values, mapping, "remark"), rowNo);
            mergeDate(group, MigrationMappingSupport.value(values, mapping, "orderDate"), rowNo);
            group.lines.add(buildLine(values, mapping, rowNo));
        }
        return groups;
    }

    private static void mergeText(OrderGroup group, String label, String current, String incoming, int rowNo) {
        String value = trimToNull(incoming);
        if (value == null) {
            return;
        }
        if (current == null) {
            switch (label) {
                case "客户名称" -> group.customerName = value;
                case "客户电话" -> group.customerPhone = value;
                case "收货地址" -> group.customerAddress = value;
                case "备注" -> group.remark = value;
                default -> {
                }
            }
        } else if (!current.equals(value)) {
            addError(group, "第 " + rowNo + " 行：" + label + "与同一旧订单号的其他行不一致");
        }
    }

    private static void mergeDate(OrderGroup group, String raw, int rowNo) {
        String text = trimToNull(raw);
        if (text == null) {
            return;
        }
        LocalDate parsed = parseOrderDate(text);
        if (parsed == null) {
            addError(group, "第 " + rowNo + " 行：下单日期「" + text
                    + "」无法识别（支持 2026-01-02 / 2026/1/2 / 2026年1月2日）");
            return;
        }
        if (group.orderDate == null) {
            group.orderDate = parsed;
        } else if (!group.orderDate.equals(parsed)) {
            addError(group, "第 " + rowNo + " 行：下单日期与同一旧订单号的其他行不一致");
        }
    }

    private static Line buildLine(List<String> values, Map<String, Integer> mapping, int rowNo) {
        Line line = new Line();
        line.rowNo = rowNo;
        line.skuCode = trimToNull(MigrationMappingSupport.value(values, mapping, "skuCode"));
        line.declaredProductName = trimToNull(MigrationMappingSupport.value(values, mapping, "productName"));
        if (line.skuCode == null) {
            line.error = "货号不能为空";
            return line;
        }
        if (line.skuCode.length() > 64) {
            line.error = "货号超过 64 个字符";
            return line;
        }
        line.quantity = parseQuantity(MigrationMappingSupport.value(values, mapping, "quantity"), line);
        if (line.error != null) {
            return line;
        }
        line.unitPrice = parseUnitPrice(MigrationMappingSupport.value(values, mapping, "unitPrice"), line);
        if (line.error != null) {
            return line;
        }
        try {
            line.subtotal = MoneyScale.requireTwoDecimalsOrNull(
                    line.quantity.multiply(line.unitPrice), "第 " + rowNo + " 行小计");
        } catch (BusinessException e) {
            line.error = e.getMessage();
        }
        return line;
    }

    private static BigDecimal parseQuantity(String raw, Line line) {
        String text = trimToNull(raw);
        if (text == null) {
            line.error = "数量不能为空";
            return null;
        }
        BigDecimal value;
        try {
            value = new BigDecimal(text);
        } catch (NumberFormatException e) {
            line.error = "数量「" + text + "」不是数字";
            return null;
        }
        if (value.compareTo(BigDecimal.ZERO) <= 0) {
            line.error = "数量必须大于 0（当前 " + text + "）";
            return null;
        }
        if (value.stripTrailingZeros().scale() > 2) {
            line.error = "数量最多 2 位小数（当前 " + text + "）";
            return null;
        }
        return value;
    }

    private static BigDecimal parseUnitPrice(String raw, Line line) {
        String text = trimToNull(raw);
        if (text == null) {
            line.error = "单价不能为空";
            return null;
        }
        BigDecimal value;
        try {
            value = new BigDecimal(text);
        } catch (NumberFormatException e) {
            line.error = "单价「" + text + "」不是数字";
            return null;
        }
        if (value.compareTo(BigDecimal.ZERO) < 0) {
            line.error = "单价不能为负数（当前 " + text + "）";
            return null;
        }
        try {
            // 单价列 NUMERIC(12,2)：超 2 位小数会被 PG 静默四舍五入 ⇒ 显式拒绝（同 #6228 口径）
            return MoneyScale.requireTwoDecimalsOrNull(value, "单价");
        } catch (BusinessException e) {
            line.error = e.getMessage();
            return null;
        }
    }

    private void resolveGroups(List<OrderGroup> groups, SkuIndex skus) {
        for (OrderGroup group : groups) {
            BigDecimal total = BigDecimal.ZERO;
            for (Line line : group.lines) {
                if (line.error == null) {
                    if (skus.ambiguousCodes().contains(line.skuCode)) {
                        line.error = "货号「" + line.skuCode + "」在本租户下对应多个 SKU，无法唯一确定";
                    } else {
                        line.sku = skus.byCode().get(line.skuCode);
                        if (line.sku == null) {
                            line.error = "货号「" + line.skuCode + "」在本租户下不存在 —— "
                                    + "商品本期不支持导入，请先在「商品」里建好 SKU 再重跑";
                        }
                    }
                }
                if (line.error != null) {
                    addError(group, "第 " + line.rowNo + " 行：" + line.error);
                    continue;
                }
                line.resolvedProductName = line.declaredProductName != null
                        ? line.declaredProductName
                        : skus.productNames().getOrDefault(line.sku.getProductId(), line.skuCode);
                if (line.resolvedProductName.length() > 200) {
                    addError(group, "第 " + line.rowNo + " 行：商品名称超过 200 个字符");
                    continue;
                }
                total = total.add(line.subtotal);
            }
            if (group.error != null) {
                continue;
            }
            try {
                group.total = MoneyScale.requireTwoDecimalsOrNull(total, "第 " + group.firstRowNo + " 行所属订单总额");
            } catch (BusinessException e) {
                addError(group, e.getMessage());
            }
            if (group.orderDate == null) {
                group.warning = "缺下单日期：按导入时间记录（历史报表按导入日归属）";
            }
            if (group.total != null && group.lines.stream()
                    .anyMatch(line -> line.unitPrice != null && line.unitPrice.compareTo(BigDecimal.ZERO) == 0)) {
                group.warning = appendWarning(group.warning, "存在 0 元明细（按原样登记）");
            }
        }
    }

    // ==================== 4. 既有单 / SKU 查询 ====================

    private SkuIndex loadSkuIndex(List<OrderGroup> groups, Long tenantId) {
        Set<String> codes = new LinkedHashSet<>();
        for (OrderGroup group : groups) {
            for (Line line : group.lines) {
                if (line.skuCode != null) {
                    codes.add(line.skuCode);
                }
            }
        }
        Map<String, ProductSku> byCode = new HashMap<>();
        Set<String> ambiguous = new HashSet<>();
        for (List<String> chunk : chunk(new ArrayList<>(codes))) {
            List<ProductSku> skus = productSkuMapper.selectList(Wrappers.<ProductSku>lambdaQuery()
                    .eq(ProductSku::getTenantId, tenantId)
                    .in(ProductSku::getSkuCode, chunk));
            if (skus == null) {
                continue;
            }
            Map<String, List<ProductSku>> grouped = new HashMap<>();
            for (ProductSku sku : skus) {
                grouped.computeIfAbsent(sku.getSkuCode(), k -> new ArrayList<>()).add(sku);
            }
            for (Map.Entry<String, List<ProductSku>> entry : grouped.entrySet()) {
                if (entry.getValue().size() > 1) {
                    ambiguous.add(entry.getKey());
                } else {
                    byCode.put(entry.getKey(), entry.getValue().get(0));
                }
            }
        }
        Set<String> productIds = new LinkedHashSet<>();
        for (ProductSku sku : byCode.values()) {
            if (StringUtils.hasText(sku.getProductId())) {
                productIds.add(sku.getProductId());
            }
        }
        Map<String, String> productNames = new HashMap<>();
        for (List<String> chunk : chunk(new ArrayList<>(productIds))) {
            List<Product> products = productMapper.selectList(Wrappers.<Product>lambdaQuery()
                    .eq(Product::getTenantId, tenantId)
                    .in(Product::getId, chunk));
            if (products == null) {
                continue;
            }
            for (Product product : products) {
                if (product.getId() != null && product.getName() != null) {
                    productNames.put(product.getId(), product.getName());
                }
            }
        }
        return new SkuIndex(byCode, ambiguous, productNames);
    }

    private Map<String, Order> loadExisting(Long tenantId, List<OrderGroup> groups) {
        Set<String> numbers = new LinkedHashSet<>();
        for (OrderGroup group : groups) {
            if (StringUtils.hasText(group.externalOrderNo)) {
                numbers.add(group.externalOrderNo);
            }
        }
        Map<String, Order> existing = new HashMap<>();
        for (List<String> chunk : chunk(new ArrayList<>(numbers))) {
            List<Order> orders = orderMapper.selectList(Wrappers.<Order>lambdaQuery()
                    .eq(Order::getTenantId, tenantId)
                    .eq(Order::getDeleted, 0)
                    .in(Order::getExternalOrderNo, chunk));
            if (orders == null) {
                continue;
            }
            for (Order order : orders) {
                if (order.getExternalOrderNo() != null) {
                    existing.put(order.getExternalOrderNo(), order);
                }
            }
        }
        return existing;
    }

    private boolean existsNow(Long tenantId, String externalOrderNo) {
        Order order = orderMapper.selectOne(Wrappers.<Order>lambdaQuery()
                .eq(Order::getTenantId, tenantId)
                .eq(Order::getDeleted, 0)
                .eq(Order::getExternalOrderNo, externalOrderNo)
                .last("LIMIT 1"));
        return order != null;
    }

    // ==================== 5. 报告 / 写入 ====================

    private MigrationReport previewGroups(List<OrderGroup> groups, Map<String, Order> existing) {
        int newCount = 0;
        int skipCount = 0;
        int errorCount = 0;
        int warnCount = 0;
        int lineCount = 0;
        List<MigrationReport.Row> rows = new ArrayList<>(groups.size());
        for (OrderGroup group : groups) {
            lineCount += group.lines.size();
            String action;
            String message;
            if (group.error != null) {
                action = "ERROR";
                message = group.error;
                errorCount++;
            } else if (existing.containsKey(group.externalOrderNo)) {
                action = "SKIP";
                message = "已存在（按旧订单号），未重复导入";
                skipCount++;
            } else {
                action = "NEW";
                message = group.warning == null ? "将导入为历史订单（已完成、不扣库存）" : group.warning;
                newCount++;
                if (group.warning != null) {
                    warnCount++;
                }
            }
            rows.add(reportRow(group, action, message));
        }
        String message = "共 " + groups.size() + " 张订单（" + lineCount + " 行）：新建 " + newCount
                + " 张、已存在跳过 " + skipCount + " 张、有错误 " + errorCount + " 张。"
                + "历史归档：不扣库存、不进生产、不生成待收款。";
        return MigrationReport.builder()
                .mode("preview")
                .total(groups.size())
                .newCount(newCount)
                .skipCount(skipCount)
                .errorCount(errorCount)
                .warnCount(warnCount)
                .message(message)
                .rows(rows)
                .build();
    }

    private MigrationReport commitGroups(List<OrderGroup> groups, Map<String, Order> existing, Long tenantId) {
        int createdCount = 0;
        int skippedCount = 0;
        int failedCount = 0;
        List<MigrationReport.Row> rows = new ArrayList<>(groups.size());
        for (OrderGroup group : groups) {
            String action;
            String message;
            if (group.error != null) {
                action = "FAILED";
                message = group.error;
                failedCount++;
            } else if (existing.containsKey(group.externalOrderNo)) {
                action = "SKIPPED";
                message = "已存在（按旧订单号），未重复导入";
                skippedCount++;
            } else {
                try {
                    boolean created = orderImportWriter.write(
                            buildOrder(group, tenantId), buildItems(group, tenantId));
                    if (created) {
                        action = "CREATED";
                        message = "已导入为历史订单（已完成；未扣库存、未进生产）";
                        createdCount++;
                    } else if (existsNow(tenantId, group.externalOrderNo)) {
                        // 冲突处理在写入点里（同文件可归因）；这里只把「撞键」翻译成业务语义
                        action = "SKIPPED";
                        message = "已存在（按旧订单号），未重复导入";
                        skippedCount++;
                    } else {
                        action = "FAILED";
                        message = "订单号冲突，请重试该单";
                        failedCount++;
                    }
                } catch (Exception e) {
                    action = "FAILED";
                    message = safeMessage(e);
                    failedCount++;
                }
            }
            rows.add(reportRow(group, action, message));
        }
        String message = "已导入 " + createdCount + " 张历史订单（已完成、来源=迁移；未扣库存、未进生产），"
                + "跳过 " + skippedCount + " 张，失败 " + failedCount + " 张。";
        log.info("[order-import] commit: tenant={}, total={}, created={}, skipped={}, failed={}",
                tenantId, groups.size(), createdCount, skippedCount, failedCount);
        return MigrationReport.builder()
                .mode("commit")
                .total(groups.size())
                .createdCount(createdCount)
                .skippedCount(skippedCount)
                .failedCount(failedCount)
                .message(message)
                .rows(rows)
                .build();
    }

    private Order buildOrder(OrderGroup group, Long tenantId) {
        Order order = new Order();
        order.setTenantId(tenantId);
        order.setOrderNo(orderSharedParts.generateOrderNo());
        order.setExternalOrderNo(group.externalOrderNo);
        order.setCustomerName(group.customerName);
        order.setCustomerPhone(group.customerPhone);
        order.setCustomerAddress(group.customerAddress);
        order.setTotalAmount(group.total);
        order.setActualAmount(group.total);
        order.setDiscountAmount(BigDecimal.ZERO);
        order.setRefundAmount(BigDecimal.ZERO);
        order.setStatus(OrderStatusTransitions.COMPLETED);
        order.setFollowStatus("completed");
        order.setSource(SOURCE_MIGRATION);
        order.setRemark(group.remark);
        order.setIsUrgent(false);
        order.setIsOutsourced(false);
        if (group.orderDate != null) {
            // 历史单按原下单日归属：列表/报表的时间口径才不是「全部导入到同一天」
            OffsetDateTime createdAt = businessClock.startOfDay(group.orderDate);
            order.setCreatedAt(createdAt);
            // 已完成 + 实收款=订单金额 ⇒ 支付时间不能空着（issue #9772 真机现场：
            // 详情页「实收款 ¥1,470.00」与「支付时间 -」并存，看起来像收错了钱）。
            // 历史单的支付发生在旧系统里、拿不到真实时点 ⇒ 以旧单日期归档，并在文档里写明口径。
            order.setPaidAt(createdAt);
        }
        return order;
    }

    private List<OrderItem> buildItems(OrderGroup group, Long tenantId) {
        List<OrderItem> items = new ArrayList<>(group.lines.size());
        for (Line line : group.lines) {
            OrderItem item = new OrderItem();
            item.setTenantId(tenantId);
            item.setProductId(line.sku.getProductId());
            item.setSkuId(line.sku.getId());
            item.setSkuCode(line.skuCode);
            item.setPriceSource("client");
            item.setProductName(line.resolvedProductName);
            item.setQuantity(line.quantity);
            item.setUnitPrice(line.unitPrice);
            item.setSubtotal(line.subtotal);
            items.add(item);
        }
        return items;
    }

    private static MigrationReport.Row reportRow(OrderGroup group, String action, String message) {
        String label = group.customerName != null
                ? group.customerName
                : (group.customerPhone != null ? group.customerPhone : "");
        String detail = group.lines.size() + " 行"
                + (group.total == null ? "" : " · ¥"
                        + group.total.setScale(2, java.math.RoundingMode.HALF_UP).toPlainString());
        return MigrationReport.Row.builder()
                .rowNo(group.firstRowNo)
                .key(group.externalOrderNo == null ? "" : group.externalOrderNo)
                .label(label)
                .detail(detail)
                .action(action)
                .message(message == null ? "" : message)
                .build();
    }

    // ==================== 6. 工具 ====================

    private Long requireTenant() {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            throw BusinessException.validationError("租户上下文缺失，请重新登录");
        }
        return tenantId;
    }

    /** 解析「日期」列；无法识别 ⇒ {@code null}（调用方把它变成逐单错误，不猜成今天）。 */
    static LocalDate parseOrderDate(String raw) {
        String text = trimToNull(raw);
        if (text == null) {
            return null;
        }
        String cleaned = text.replace('年', '-').replace('月', '-').replace("日", "")
                .replace('/', '-').replace('.', '-').trim();
        int cut = cleaned.indexOf(' ');
        int tab = cleaned.indexOf('\t');
        if (cut < 0 || (tab >= 0 && tab < cut)) {
            cut = tab;
        }
        if (cut > 0) {
            cleaned = cleaned.substring(0, cut);
        }
        int t = cleaned.indexOf('T');
        if (t > 0) {
            cleaned = cleaned.substring(0, t);
        }
        cleaned = cleaned.replaceAll("-+", "-");
        if (cleaned.startsWith("-")) {
            cleaned = cleaned.substring(1);
        }
        if (cleaned.endsWith("-")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1);
        }
        try {
            return LocalDate.parse(cleaned, DATE_FORMAT);
        } catch (DateTimeParseException e) {
            return null;
        }
    }

    private static void addError(OrderGroup group, String message) {
        if (group.error == null) {
            group.error = message;
        } else if (!group.error.contains(message)) {
            group.error = group.error + "；" + message;
        }
    }

    private static String appendWarning(String current, String warning) {
        return current == null ? warning : current + "；" + warning;
    }

    private static String trimToNull(String value) {
        return StringUtils.hasText(value) ? value.trim() : null;
    }

    private static String safeMessage(Exception e) {
        String message = e.getMessage();
        if (!StringUtils.hasText(message)) {
            return "写入失败（未知错误）";
        }
        return message.length() > 200 ? message.substring(0, 200) : message;
    }

    private static <T> List<List<T>> chunk(List<T> source) {
        List<List<T>> chunks = new ArrayList<>();
        for (int i = 0; i < source.size(); i += CHUNK_SIZE) {
            chunks.add(source.subList(i, Math.min(i + CHUNK_SIZE, source.size())));
        }
        return chunks;
    }

    // ==================== 7. 中间态 ====================

    private static final class OrderGroup {
        String externalOrderNo;
        int firstRowNo;
        String customerName;
        String customerPhone;
        String customerAddress;
        String remark;
        LocalDate orderDate;
        BigDecimal total;
        String error;
        String warning;
        final List<Line> lines = new ArrayList<>();
    }

    private static final class Line {
        int rowNo;
        String skuCode;
        String declaredProductName;
        String resolvedProductName;
        BigDecimal quantity;
        BigDecimal unitPrice;
        BigDecimal subtotal;
        ProductSku sku;
        String error;
    }

    private record SkuIndex(Map<String, ProductSku> byCode,
                            Set<String> ambiguousCodes,
                            Map<String, String> productNames) {
    }
}
