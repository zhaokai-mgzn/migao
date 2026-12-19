package com.migao.admin.service;

import com.migao.admin.dto.*;
import com.migao.admin.entity.AfterSalesTicket;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.Product;
import com.migao.admin.entity.ProductSku;
import com.migao.admin.entity.StockLedger;
import com.migao.admin.entity.TicketTimeline;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.AfterSalesTicketMapper;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProductMapper;
import com.migao.admin.mapper.TicketTimelineMapper;
import com.migao.admin.time.BusinessClock;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Collectors;

/**
 * 售后工单服务类
 * 处理售后工单的增删改查、状态更新等操作
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AfterSalesTicketService extends ServiceImpl<AfterSalesTicketMapper, AfterSalesTicket> {

    /** 业务时钟（issue #3802）：业务「今天」的唯一来源。Spring 注入单例；**不扫描 @Component 的切片上下文**
     * （@WebMvcTest / ApplicationContextRunner）与直接 new 构造的既有单测没有该 bean ⇒ required=false +
     * 默认实例（同为 +08 口径，行为一致），不因引入时钟让任何既有上下文启动失败（实测 OssEmptyConfigContextTest）。 */
    @Autowired(required = false)
    private BusinessClock businessClock = new BusinessClock();

    private final AfterSalesTicketMapper afterSalesTicketMapper;
    private final OrderMapper orderMapper;
    private final OrderItemMapper orderItemMapper;
    private final ProductMapper productMapper;
    private final TicketTimelineMapper ticketTimelineMapper;
    private final FinanceService financeService;
    /**
     * 售后回补的**实现点**（issue #8681，P2-1e 第八批）：{@code restoreStockForReturn} 的门面转发已退休
     * （该转发只转发、零自有点），本类直连 {@link OrderStockService} —— 与取消订单同一条库存恢复路径，
     * 不复制口径。
     *
     * <p>同批把<b>因此失去唯一调用点</b>的 {@code OrderService} 依赖一并移除（本类再无任何一处经门面）：
     * 留一个没人用的注入字段就是「看起来还在用」的假接线。</p>
     */
    private final OrderStockService orderStockService;
    private final ObjectMapper objectMapper;
    private final NotificationService notificationService;
    /** 库存台账（issue #4055）：回补/扣减只在这一处比对落账，变更逻辑本身仍在既有实现点 */
    private final StockLedgerService stockLedgerService;

    // ======================== 工单来源（issue #3686） ========================
    // `source` = 工单的**真实来源**。取值集合取自代码既有事实，勿臆造第四个值：
    //   · SOURCE_CUSTOMER —— 代码既有：实体注释 `customer / agent`、前端 AfterSalesDetail.tsx 渲染分支
    //   · SOURCE_AGENT    —— 同上（既有唯一硬编码值）
    //   · SOURCE_MERCHANT —— 本 issue 补：人工（后台表单）建单。前端同步补渲染分支
    // 消费方只有前端工单详情一处（已 grep 全仓库：无报表/统计/导出按 source 取值分组）。
    /** 顾客发起（C 端米宝 / 顾客自助） */
    public static final String SOURCE_CUSTOMER = "customer";
    /** AI 建单（生意管家等 Agent 工具） */
    public static final String SOURCE_AGENT = "agent";
    /** 人工建单（admin-web 后台表单） */
    public static final String SOURCE_MERCHANT = "merchant";

    /** 来源白名单（未知/空白值一律归一化为入口缺省值，不落脏值） */
    private static final Set<String> VALID_SOURCES = Set.of(SOURCE_CUSTOMER, SOURCE_AGENT, SOURCE_MERCHANT);

    /**
     * 归一化工单来源：大小写无关匹配白名单，命中即用；空白或未知值 → 入口缺省值
     * （缺省也是白名单值，保证落库永不出现未定义取值）。
     *
     * @param source       调用方声明的来源（可空）
     * @param entryDefault 入口缺省来源（Agent BFF 入口用 {@link #SOURCE_AGENT}，表单入口用
     *                     {@link #SOURCE_MERCHANT}）——「服务端无法判定真实来源」时的保守回退
     * @return 白名单内的来源值
     */
    public static String resolveSource(String source, String entryDefault) {
        String fallback = VALID_SOURCES.contains(entryDefault) ? entryDefault : SOURCE_AGENT;
        if (!StringUtils.hasText(source)) {
            return fallback;
        }
        String normalized = source.trim().toLowerCase(Locale.ROOT);
        if (VALID_SOURCES.contains(normalized)) {
            return normalized;
        }
        log.warn("工单来源取值不在白名单 {} 内，回退入口缺省值 {}（调用方需收口）: {}", VALID_SOURCES, fallback, source);
        return fallback;
    }

    /** 归一到默认来源（人工建单）。 */
    private static String resolveSource(String source) {
        return resolveSource(source, SOURCE_MERCHANT);
    }

    /**
     * 合法的状态流转定义
     * key: 当前状态, value: 允许流转到的目标状态集合
     *
     * pending -> closed：产品裁定允许未处理工单直接关闭（误建/线下已处理的工单，
     * 无需先经过并不存在的「处理中」阶段），见 issue #3541。
     */
    private static final Map<String, Set<String>> STATUS_TRANSITIONS = Map.of(
            "pending", Set.of("processing", "rejected", "closed"),
            "processing", Set.of("resolved", "closed"),
            "resolved", Set.of(),
            "rejected", Set.of(),
            "closed", Set.of()
    );

    /**
     * 工单状态 → 中文业务术语（写入 internal_notes 用）。
     * internal_notes 面向企业客户展示，必须用中文（如「待处理 → 处理中」），
     * 英文枚举仅用于内部存储与 timeline 结构化字段。
     */
    private static final Map<String, String> TICKET_STATUS_LABELS = Map.of(
            "pending", "待处理",
            "processing", "处理中",
            "resolved", "已解决",
            "rejected", "已拒绝",
            "closed", "已关闭"
    );

    /**
     * 工单类型 → 中文业务术语（错误消息用，面向企业客户）。
     */
    private static final Map<String, String> TICKET_TYPE_LABELS = Map.of(
            "refund", "退款",
            "return", "退货",
            "exchange", "换货",
            "repair", "维修",
            "complaint", "投诉",
            "other", "其他"
    );

    /**
     * 订单状态 → 中文业务术语（错误消息用，面向企业客户）。
     *
     * <p>键取自 {@link OrderStatusTransitions} 的常量（issue #8198）；<b>但不直接复用</b>
     * {@link OrderStatusTransitions#ORDER_STATUS_LABELS}：那份多一个 {@code packed}（已打包），
     * 复用会让已打包订单的错误文案从「packed」变成「已打包」—— 本单是纯收敛，文案不许变。</p>
     */
    private static final Map<String, String> ORDER_STATUS_LABELS = Map.of(
            OrderStatusTransitions.PENDING, "待付款",
            OrderStatusTransitions.CONFIRMED, "已确认",
            OrderStatusTransitions.PRODUCING, "生产中",
            OrderStatusTransitions.SHIPPED, "已发货",
            OrderStatusTransitions.COMPLETED, "已完成",
            OrderStatusTransitions.CANCELLED, "已取消"
    );

    /**
     * 分页查询售后工单列表
     *
     * @param page       页码
     * @param size       每页大小
     * @param status     工单状态
     * @param ticketType 工单类型
     * @param keyword    搜索关键词（工单号、订单号、客户名）
     * @param tenantId   租户ID
     * @return 分页响应
     */
    public PageResponse<AfterSalesListResponse> getTicketPage(long page, long size, String status,
                                                               String ticketType, String keyword,
                                                               boolean overdue, Long tenantId) {
        LambdaQueryWrapper<AfterSalesTicket> wrapper = new LambdaQueryWrapper<>();

        // 状态筛选
        if (StringUtils.hasText(status)) {
            wrapper.eq(AfterSalesTicket::getStatus, status);
        }

        // 🔴 issue #5792：「只看超时」筛选 —— 口径与看板卡/简报**同源**
        //（`AfterSalesTicketMapper.applyOverdue`）：否则会出现「卡片说 3 条、点进去列表 5 条」。
        if (overdue) {
            AfterSalesTicketMapper.applyOverdue(wrapper, businessClock.nowOffset());
        }

        // 工单类型筛选
        if (StringUtils.hasText(ticketType)) {
            wrapper.eq(AfterSalesTicket::getTicketType, ticketType);
        }

        // 关键词搜索（工单号）
        if (StringUtils.hasText(keyword)) {
            // 先查匹配关键词的订单，获取 orderId 列表
            LambdaQueryWrapper<Order> orderWrapper = new LambdaQueryWrapper<>();
            orderWrapper.like(Order::getOrderNo, keyword)
                    .or()
                    .like(Order::getCustomerName, keyword);
            List<Order> matchedOrders = orderMapper.selectList(orderWrapper);
            List<String> matchedOrderIds = matchedOrders.stream()
                    .map(Order::getId)
                    .collect(Collectors.toList());

            wrapper.and(w -> {
                w.like(AfterSalesTicket::getTicketNo, keyword);
                if (!matchedOrderIds.isEmpty()) {
                    w.or().in(AfterSalesTicket::getOrderId, matchedOrderIds);
                }
            });
        }

        // 按创建时间倒序
        wrapper.orderByDesc(AfterSalesTicket::getCreatedAt);

        // 执行分页查询
        Page<AfterSalesTicket> ticketPage = new Page<>(page, size);
        Page<AfterSalesTicket> resultPage = afterSalesTicketMapper.selectPage(ticketPage, wrapper);

        // 批量查关联订单信息
        Set<String> orderIds = resultPage.getRecords().stream()
                .map(AfterSalesTicket::getOrderId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<String, Order> orderMap = new HashMap<>();
        if (!orderIds.isEmpty()) {
            List<Order> orders = orderMapper.selectBatchIds(orderIds);
            orderMap = orders.stream().collect(Collectors.toMap(Order::getId, o -> o, (a, b) -> a));
        }

        // 转换为响应 DTO
        Map<String, Order> finalOrderMap = orderMap;
        List<AfterSalesListResponse> responses = resultPage.getRecords().stream()
                .map(ticket -> convertToListResponse(ticket, finalOrderMap.get(ticket.getOrderId())))
                .collect(Collectors.toList());

        return PageResponse.of(resultPage.getTotal(), resultPage.getCurrent(), resultPage.getSize(), responses);
    }

    /**
     * C 端「我的售后」分页查询 — 用户级数据隔离强制点。
     *
     * 只返回「当前用户订单产生的售后工单」：以 orders.user_id = userId 反查
     * 用户订单 id 集合，再过滤 after_sales_tickets.order_id ∈ 该集合。
     * 不暴露任何跨用户筛选参数（防绕过）。
     *
     * @param tenantId 租户ID
     * @param userId   当前用户ID（X-User-Id 透传）
     * @param page     页码
     * @param size     每页大小
     * @return 分页响应
     */
    public PageResponse<AfterSalesListResponse> getTicketPageForUser(Long tenantId, String userId,
                                                                     long page, long size) {
        if (userId == null || userId.isBlank() || "internal-service".equals(userId)) {
            log.warn("[after-sales/mine] 拒绝查询: 缺少真实用户标识 tenantId={}", tenantId);
            throw BusinessException.authFailed("缺少用户标识，无法查询售后工单");
        }

        // 1. 反查当前用户订单 id 集合（租户由 TenantLineInnerInterceptor 自动注入）
        List<Order> userOrders = orderMapper.selectList(
                new LambdaQueryWrapper<Order>()
                        .eq(Order::getUserId, userId)
                        .select(Order::getId));
        if (userOrders.isEmpty()) {
            return PageResponse.of(0L, page, size, Collections.emptyList());
        }
        Set<String> userOrderIds = userOrders.stream()
                .map(Order::getId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        if (userOrderIds.isEmpty()) {
            return PageResponse.of(0L, page, size, Collections.emptyList());
        }

        // 2. 只查这些订单上的售后工单
        LambdaQueryWrapper<AfterSalesTicket> wrapper = new LambdaQueryWrapper<>();
        wrapper.in(AfterSalesTicket::getOrderId, userOrderIds);
        wrapper.orderByDesc(AfterSalesTicket::getCreatedAt);

        Page<AfterSalesTicket> ticketPage = new Page<>(page, size);
        Page<AfterSalesTicket> resultPage = afterSalesTicketMapper.selectPage(ticketPage, wrapper);

        // 3. 批量补关联订单信息后转换（与 getTicketPage 共用转换逻辑）
        Set<String> orderIds = resultPage.getRecords().stream()
                .map(AfterSalesTicket::getOrderId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<String, Order> orderMap = new HashMap<>();
        if (!orderIds.isEmpty()) {
            List<Order> orders = orderMapper.selectBatchIds(orderIds);
            orderMap = orders.stream().collect(Collectors.toMap(Order::getId, o -> o, (a, b) -> a));
        }
        Map<String, Order> finalOrderMap = orderMap;
        List<AfterSalesListResponse> responses = resultPage.getRecords().stream()
                .map(ticket -> convertToListResponse(ticket, finalOrderMap.get(ticket.getOrderId())))
                .collect(Collectors.toList());

        return PageResponse.of(resultPage.getTotal(), resultPage.getCurrent(), resultPage.getSize(), responses);
    }

    /**
     * 根据ID查询工单详情
     *
     * @param id 工单ID
     * @return 工单详情响应
     */
    public AfterSalesDetailResponse getTicketById(String id) {
        // 先按 UUID 查
        AfterSalesTicket ticket = afterSalesTicketMapper.selectById(id);
        // UUID 没找到，尝试按 ticket_no 查询（兼容生意管家用 ticket_no 调用 detail 接口）
        if (ticket == null) {
            ticket = afterSalesTicketMapper.selectOne(
                new LambdaQueryWrapper<AfterSalesTicket>()
                    .eq(AfterSalesTicket::getTicketNo, id)
            );
        }
        if (ticket == null) {
            throw BusinessException.notFound("售后工单");
        }

        // 查询关联订单
        Order order = null;
        if (StringUtils.hasText(ticket.getOrderId())) {
            order = orderMapper.selectById(ticket.getOrderId());
        }

        return convertToDetailResponse(ticket, order);
    }

    /**
     * 创建售后工单（来源取缺省 {@link #SOURCE_MERCHANT}）
     *
     * <p>保留 3 参重载以兼容既有调用方与测试；**新代码请用
     * {@link #createTicket(AfterSalesCreateRequest, Long, String, String)} 显式传来源**。
     *
     * @param request  创建请求
     * @param tenantId 租户ID
     * @return 工单详情响应
     */
    @Transactional(rollbackFor = Exception.class)
    public AfterSalesDetailResponse createTicket(AfterSalesCreateRequest request, Long tenantId, String operator) {
        return createTicket(request, tenantId, operator, SOURCE_MERCHANT);
    }

    /**
     * 创建售后工单
     *
     * <p>issue #3686：`source` 表示工单的**真实来源**，不再无条件硬编码（原实现恒写 "agent"，
     * 导致 C 端米宝顾客工单被误标 agent、DDL `DEFAULT 'customer'` 成死默认）。
     * 取值集合（代码中已存在，勿臆造第四个值）：{@link #SOURCE_CUSTOMER} / {@link #SOURCE_AGENT}
     * / {@link #SOURCE_MERCHANT}。唯一消费方是前端工单详情
     * （`AfterSalesDetail.tsx` 按其渲染 客户提交 / 客服创建 / 商家创建）。
     *
     * @param request  创建请求
     * @param tenantId 租户ID
     * @param operator 操作人
     * @param source   真实来源（customer/agent/merchant）；空白或未知值 → 归一化为 {@link #SOURCE_MERCHANT}
     * @return 工单详情响应
     */
    @Transactional(rollbackFor = Exception.class)
    public AfterSalesDetailResponse createTicket(AfterSalesCreateRequest request, Long tenantId, String operator,
                                                 String source) {
        // 金额精度准入（issue #6228）：`after_sales_tickets.refund_amount` 是 NUMERIC(10,2)，
        // 超 2 位有效小数会被 PG **静默四舍五入**（工单创建 200、库内值与请求值不等；完结时
        // 联动退款还会按被改掉的值真退钱）⇒ 入口显式拒绝、不静默取整。
        // 判在本方法开头 = 任何写之前；`null` 原样透传（= 未填，**不得**归一成 0）。
        MoneyScale.requireTwoDecimalsOrNull(request.getRefundAmount(), "退款金额");
        // 投诉类工单可无关联订单（转人工/服务投诉场景）；其余类型必须关联订单
        boolean isComplaint = "complaint".equals(request.getTicketType());
        Order order = null;
        if (!isComplaint) {
            // 校验关联订单ID非空（complaint 之外必须传；DTO 层不再 @NotBlank 一刀切，
            // 避免 selectById(null) 落入 MyBatis 异常而非业务提示）
            if (!StringUtils.hasText(request.getOrderId())) {
                throw BusinessException.validationError("关联订单不能为空");
            }
            // 校验关联订单是否存在
            order = orderMapper.selectById(request.getOrderId());
            if (order == null) {
                throw BusinessException.validationError("关联订单不存在");
            }
            if (order.getVoidedAt() != null) {
                throw BusinessException.validationError("订单已作废，仅供查看，不能创建售后工单");
            }

            // 状态门禁：退款/退货工单仅允许在已确认及以上的订单创建（与 refundOrder 一致）
            boolean isRefundType = "refund".equals(request.getTicketType()) || "return".equals(request.getTicketType());
            if (isRefundType && !Set.of(OrderStatusTransitions.CONFIRMED, OrderStatusTransitions.PRODUCING, OrderStatusTransitions.SHIPPED, OrderStatusTransitions.COMPLETED).contains(order.getStatus())) {
                String orderStatusLabel = ORDER_STATUS_LABELS.getOrDefault(order.getStatus(), order.getStatus());
                throw BusinessException.validationError(
                        String.format("当前订单状态[%s]不允许创建退款/退货工单，仅已确认/生产中/已发货/已完成可创建",
                                orderStatusLabel));
            }

            // 退款金额校验：≥0 且 ≤ 订单实收款
            if (request.getRefundAmount() != null) {
                if (request.getRefundAmount().compareTo(BigDecimal.ZERO) < 0) {
                    throw BusinessException.validationError("退款金额不能为负数");
                }
                BigDecimal effectiveActual = order.getActualAmount() != null ? order.getActualAmount() : order.getTotalAmount();
                if (request.getRefundAmount().compareTo(effectiveActual) > 0) {
                    throw BusinessException.validationError("退款金额不能超过订单实收款 " + effectiveActual);
                }
            }

            // 防重复：检查该订单是否已有活跃工单
            List<AfterSalesTicket> activeTickets = afterSalesTicketMapper.selectList(
                new LambdaQueryWrapper<AfterSalesTicket>()
                    .eq(AfterSalesTicket::getOrderId, request.getOrderId())
                    .in(AfterSalesTicket::getStatus, "pending", "processing")
            );
            if (!activeTickets.isEmpty()) {
                boolean hasSameType = activeTickets.stream()
                    .anyMatch(t -> request.getTicketType().equals(t.getTicketType()));
                if (hasSameType) {
                    String typeLabel = TICKET_TYPE_LABELS.getOrDefault(request.getTicketType(), request.getTicketType());
                    throw BusinessException.validationError(
                        String.format("该订单已有 %s 类型的活跃工单（%s），请先处理后再创建",
                            typeLabel,
                            activeTickets.get(0).getTicketNo()));
                }
                // 不同类型 → 记录警告但不阻止
                log.warn("订单 {} 已有活跃工单 {}（类型={}），新建不同类型工单（{}）",
                    request.getOrderId(),
                    activeTickets.get(0).getTicketNo(),
                    activeTickets.get(0).getTicketType(),
                    request.getTicketType());
            }
        }

        // 创建工单实体
        AfterSalesTicket ticket = new AfterSalesTicket();
        ticket.setTenantId(tenantId);
        ticket.setTicketNo(generateTicketNo());
        ticket.setOrderId(request.getOrderId());
        // TODO: 当前使用客户名称作为关联标识，后续应改为实际客户ID（需客户表支持手机号→ID查询）
        // 投诉类工单无关联订单，客户标识降级为「投诉用户」
        ticket.setCustomerId(order != null ? order.getCustomerName() : "投诉用户");
        ticket.setTicketType(request.getTicketType());
        ticket.setStatus("pending");
        ticket.setDescription(request.getDescription());
        ticket.setSource(resolveSource(source));
        ticket.setPriority(request.getPriority() != null ? request.getPriority() : "normal");
        ticket.setRefundAmount(request.getRefundAmount());

        // 处理图片
        if (request.getImages() != null && !request.getImages().isEmpty()) {
            ticket.setImages(request.getImages());
        }

        afterSalesTicketMapper.insert(ticket);

        // 写入创建时间线记录
        TicketTimeline createdTimeline = new TicketTimeline();
        createdTimeline.setTicketId(ticket.getId());
        createdTimeline.setTenantId(tenantId);
        createdTimeline.setAction("created");
        createdTimeline.setActorType("agent");
        createdTimeline.setActorId(operator);
        Map<String, Object> createdContent = new HashMap<>();
        createdContent.put("remark", "工单创建");
        createdTimeline.setContent(createdContent);
        createdTimeline.setCreatedAt(ticket.getCreatedAt());
        ticketTimelineMapper.insert(createdTimeline);

        log.info("创建售后工单成功: id={}, ticketNo={}, orderId={}, operator={}",
            ticket.getId(), ticket.getTicketNo(), request.getOrderId(), operator);

        // 站内信：新售后工单待处理，通知租户管理员（含转人工投诉工单——最需要人接）
        notifyTicketCreated(tenantId, ticket);

        return getTicketById(ticket.getId());
    }

    /**
     * 更新工单状态
     * 遵循状态流转规则：pending -> processing/rejected/closed, processing -> resolved/closed
     * （resolved/rejected/closed 为终态，不允许再变更；pending -> closed 见 #3541）
     *
     * <p><b>并发语义（issue #6220）</b>：状态流转是**读-判-写**，落库必须是
     * <b>DB 原子条件更新</b>（把读到的旧状态放进 {@code WHERE}）—— 无条件覆盖会让 N 个并发请求
     * （两个管理员同时点「完结」、或慢网络下双击）全部通过校验：同一张工单被写 N 次，
     * 而每个请求各跑一遍副作用（重复回补库存：实测 98→106、台账 4 行、时间线 5 行）。
     * 范式与订单侧同源（{@code OrderService} 的并发改状态/退款都是「条件更新 + 判受影响行数」）。
     * 受影响行为 0 ⇒ 409「状态已被他人变更」，<b>副作用只在条件更新成功的那一次执行</b>。</p>
     *
     * @param id      工单ID
     * @param request 状态更新请求
     */
    @Transactional(rollbackFor = Exception.class)
    public void updateTicketStatus(String id, AfterSalesStatusUpdateRequest request) {
        AfterSalesTicket ticket = afterSalesTicketMapper.selectById(id);
        if (ticket == null) {
            throw BusinessException.notFound("售后工单");
        }

        String newStatus = request.getStatus();

        // 校验状态值
        if (!STATUS_TRANSITIONS.containsKey(newStatus) && !STATUS_TRANSITIONS.values().stream()
                .anyMatch(s -> s.contains(newStatus))) {
            throw BusinessException.validationError("无效的工单状态: " + newStatus);
        }

        // 校验状态流转是否合法
        String currentStatus = ticket.getStatus();
        Set<String> allowedTargets = STATUS_TRANSITIONS.getOrDefault(currentStatus, Set.of());
        if (!allowedTargets.contains(newStatus)) {
            String currentLabel = TICKET_STATUS_LABELS.getOrDefault(currentStatus, currentStatus);
            String newLabel = TICKET_STATUS_LABELS.getOrDefault(newStatus, newStatus);
            throw BusinessException.validationError(
                    String.format("工单状态不允许从 [%s] 变更为 [%s]", currentLabel, newLabel));
        }

        ticket.setStatus(newStatus);

        // 追加备注到 internal_notes（不覆盖历史评论）
        // 状态用中文业务术语：面向企业客户展示，不能用 pending/processing 等英文枚举
        if (StringUtils.hasText(request.getRemark())) {
            String timestamp = OffsetDateTime.now()
                .format(DateTimeFormatter.ofPattern("MM-dd HH:mm"));
            String currentLabel = TICKET_STATUS_LABELS.getOrDefault(currentStatus, currentStatus);
            String newLabel = TICKET_STATUS_LABELS.getOrDefault(newStatus, newStatus);
            String newNote = String.format("[%s] %s → %s: %s",
                timestamp, currentLabel, newLabel, request.getRemark());
            String existing = ticket.getInternalNotes();
            if (StringUtils.hasText(existing)) {
                ticket.setInternalNotes(existing + "\n" + newNote);
            } else {
                ticket.setInternalNotes(newNote);
            }
        }

        // 如果是关闭或拒绝，记录关闭时间和原因
        if ("closed".equals(newStatus) || "rejected".equals(newStatus)) {
            ticket.setClosedAt(OffsetDateTime.now());
            if (StringUtils.hasText(request.getRemark())) {
                ticket.setCloseReason(request.getRemark());
            }
        }

        // 状态流转 = DB 原子条件更新（issue #6220）：把「读到的旧状态」放进 WHERE，只有真正抢到这次
        // 流转的请求能改到行；并发请求受影响行数 = 0 ⇒ 409，且**不会**往下跑副作用。
        // ⚠️ 不要退回 updateById（无条件覆盖）：那等于「并发数 = 副作用执行次数」。
        UpdateWrapper<AfterSalesTicket> transition = new UpdateWrapper<>();
        transition.eq("id", id)
                .eq("tenant_id", ticket.getTenantId())
                .eq("status", currentStatus);
        int transitioned = afterSalesTicketMapper.update(ticket, transition);
        if (transitioned == 0) {
            // 行数 0 的唯一含义：读到旧状态之后、写之前，库里的状态已被另一个请求改掉（并发完结 / 双击）
            String activeLabel = TICKET_STATUS_LABELS.getOrDefault(currentStatus, currentStatus);
            throw BusinessException.conflict(
                    String.format("工单状态已被他人变更（本请求基于「%s」，库中已不是该状态），本次操作未生效", activeLabel),
                    "请刷新工单详情，确认当前状态后再操作");
        }

        // 完结联动：refund/return 工单 resolved 且有退款金额时，累加订单退款并登记退款流水
        if ("resolved".equals(newStatus)
                && ("refund".equals(ticket.getTicketType()) || "return".equals(ticket.getTicketType()))
                && ticket.getRefundAmount() != null
                && ticket.getRefundAmount().compareTo(BigDecimal.ZERO) > 0) {
            linkRefundToOrderAndFinance(ticket);
        }

        // 完结联动：refund/return 工单 resolved 时按商品「退货回补库存」开关（allow_return_restock）
        // 决定是否恢复库存。窗帘行业定制退货不可再售（issue #2991）——默认关闭不回补；
        // 仅当订单全部商品允许回补（标准件/配件等可再售商品）时恢复 SKU 库存。
        if ("resolved".equals(newStatus)
                && ("refund".equals(ticket.getTicketType()) || "return".equals(ticket.getTicketType()))) {
            maybeRestockOnReturn(ticket);
        }

        // 写入时间线记录（每次状态变更都记录）
        TicketTimeline timeline = new TicketTimeline();
        timeline.setTicketId(id);
        timeline.setTenantId(ticket.getTenantId());
        timeline.setAction("status_change");
        timeline.setActorType("system");
        Map<String, Object> content = new HashMap<>();
        content.put("from", currentStatus);
        content.put("to", newStatus);
        content.put("remark", StringUtils.hasText(request.getRemark()) ? request.getRemark() : "");
        timeline.setContent(content);
        timeline.setCreatedAt(OffsetDateTime.now());
        ticketTimelineMapper.insert(timeline);

        log.info("更新工单状态成功: id={}, {} -> {}, remark={}", id, currentStatus, newStatus,
                StringUtils.hasText(request.getRemark()) ? request.getRemark() : "(无)");

        // 站内信：工单状态变更，通知关联订单的归属用户（无关联订单/无归属用户则跳过）
        notifyTicketStatusChanged(ticket, newStatus);
    }

    /**
     * 站内信：新售后工单待处理（after_sales_created 事件）
     *
     * 接收人路由（issue #2965 v2）：工单创建面向「需要去处理的人」——租户管理员
     * （B 端铃铛可见的待办提醒）。与是否关联订单无关：转人工投诉类工单（无关联
     * 订单）同样需要管理员跟进，因此也发送。通知失败不影响工单主流程（旁路容错）。
     */
    private void notifyTicketCreated(Long tenantId, AfterSalesTicket ticket) {
        try {
            Map<String, String> vars = new HashMap<>();
            vars.put("ticketNo", ticket.getTicketNo());
            vars.put("ticketType", TICKET_TYPE_LABELS.getOrDefault(ticket.getTicketType(), ticket.getTicketType()));
            notificationService.triggerForTenantAdmins(tenantId, "after_sales_created", vars);
        } catch (Exception e) {
            log.warn("[notify] 新售后工单站内信发送失败，忽略: ticketId={}, error={}",
                    ticket.getId(), e.getMessage());
        }
    }

    /**
     * 站内信：工单状态变更事件（after_sales_status_changed）
     * 接收人路由（issue #2965 v2）：进度/结果告知面向提交方——关联订单的归属用户
     * （C 端）；无关联订单（投诉类）或订单无归属用户时跳过。
     */
    private void notifyTicketStatusChanged(AfterSalesTicket ticket, String newStatus) {
        if (!StringUtils.hasText(ticket.getOrderId())) {
            return;
        }
        try {
            Order order = orderMapper.selectById(ticket.getOrderId());
            if (order == null || !StringUtils.hasText(order.getUserId())) {
                log.debug("[notify] 工单关联订单无归属用户，跳过进度通知: ticketId={}", ticket.getId());
                return;
            }
            Map<String, String> ctx = new HashMap<>();
            ctx.put("recipientId", order.getUserId());
            ctx.put("recipientType", "user");
            ctx.put("ticketNo", ticket.getTicketNo());
            ctx.put("status", TICKET_STATUS_LABELS.getOrDefault(newStatus, newStatus));
            notificationService.triggerByEvent(ticket.getTenantId(), "after_sales_status_changed", ctx);
        } catch (Exception e) {
            log.warn("[notify] 售后工单状态变更站内信发送失败，忽略: ticketId={}, error={}",
                    ticket.getId(), e.getMessage());
        }
    }

    /**
     * 售后工单完结（resolved）联动：
     * 1. 订单累计已退款金额（封顶实收款，防多次工单超退）并置 refundAt；
     * 2. 通过 FinanceService 登记一条退款流水（type=refund，amount=本次实际退款额）。
     * 订单不存在或已全额退款时仅告警跳过，不影响工单完结主流程。
     */
    private void linkRefundToOrderAndFinance(AfterSalesTicket ticket) {
        if (!StringUtils.hasText(ticket.getOrderId())) {
            return;
        }
        Order order = orderMapper.selectById(ticket.getOrderId());
        if (order == null) {
            log.warn("售后工单完结联动退款失败：订单不存在, ticketNo={}, orderId={}",
                    ticket.getTicketNo(), ticket.getOrderId());
            return;
        }
        if (order.getVoidedAt() != null) {
            log.warn("售后工单完结联动退款跳过：订单已作废, ticketNo={}, orderId={}",
                    ticket.getTicketNo(), ticket.getOrderId());
            return;
        }
        BigDecimal effectiveActual = order.getActualAmount() != null ? order.getActualAmount() : order.getTotalAmount();
        BigDecimal existingRefund = order.getRefundAmount() != null ? order.getRefundAmount() : BigDecimal.ZERO;
        BigDecimal applied = ticket.getRefundAmount().min(effectiveActual.subtract(existingRefund));
        if (applied.compareTo(BigDecimal.ZERO) <= 0) {
            log.warn("售后工单完结联动退款跳过：订单已全额退款, ticketNo={}, orderId={}",
                    ticket.getTicketNo(), ticket.getOrderId());
            return;
        }

        // 原子条件更新：refund_amount 库内累加 + WHERE 上限，防并发工单超退（审计 07 P1-10）
        OffsetDateTime refundAt = OffsetDateTime.now();
        UpdateWrapper<Order> refundWrapper = new UpdateWrapper<>();
        refundWrapper.eq("id", order.getId())
                .eq("tenant_id", order.getTenantId())
                .setSql("refund_amount = COALESCE(refund_amount, 0) + " + applied.toPlainString())
                .set("refund_at", refundAt)
                .and(w -> w.apply("COALESCE(refund_amount, 0) + {0} <= {1}",
                        applied, effectiveActual));
        int updated = orderMapper.update(null, refundWrapper);
        if (updated == 0) {
            log.warn("售后工单完结联动退款跳过：并发下退款条件不满足（已满额）, ticketNo={}, orderId={}",
                    ticket.getTicketNo(), ticket.getOrderId());
            return;
        }
        order.setRefundAmount(existingRefund.add(applied));
        order.setRefundAt(refundAt);

        try {
            financeService.recordRefund(order, applied, "售后工单退款: " + ticket.getTicketNo());
        } catch (Exception e) {
            log.warn("售后工单完结登记退款流水失败（不影响工单主流程）: ticketNo={}, error={}",
                    ticket.getTicketNo(), e.getMessage());
        }
    }

    /**
     * 售后工单完结（resolved，refund/return 类型）按商品「退货回补库存」开关恢复库存。
     *
     * issue #2991：窗帘行业定制退货不可再售——商品开关 allow_return_restock 默认 FALSE，
     * 退货/退款完成不回补库存、不引导重新上架；标准件/配件等可再售商品商家显式开启后，
     * 完结时恢复 SKU 库存（复用 OrderService 的恢复路径）。
     *
     * 判定口径（保守）：订单全部明细商品均允许回补时才整单恢复；任一商品不允许则整单
     * 跳过（宁可少回补不过回补，防止定制商品误入可售库存）。无明细/无订单则跳过。
     * 本方法不影响工单完结主流程与退款流水（旁路容错）。
     */
    private void maybeRestockOnReturn(AfterSalesTicket ticket) {
        if (!StringUtils.hasText(ticket.getOrderId())) {
            return;
        }
        Order ticketOrder = orderMapper.selectById(ticket.getOrderId());
        if (ticketOrder != null && ticketOrder.getVoidedAt() != null) {
            log.info("售后工单完结跳过库存回补：订单已作废, ticketNo={}, orderId={}",
                    ticket.getTicketNo(), ticket.getOrderId());
            return;
        }
        List<OrderItem> items;
        try {
            items = orderItemMapper.selectList(
                    new LambdaQueryWrapper<OrderItem>().eq(OrderItem::getOrderId, ticket.getOrderId()));
        } catch (Exception e) {
            log.warn("售后工单完结查询订单明细失败（跳过库存回补）: ticketNo={}, error={}",
                    ticket.getTicketNo(), e.getMessage());
            return;
        }
        if (items == null || items.isEmpty()) {
            log.debug("售后工单完结无订单明细，跳过库存回补: ticketNo={}", ticket.getTicketNo());
            return;
        }

        // 收集订单全部商品 ID
        Set<String> productIds = items.stream()
                .map(OrderItem::getProductId)
                .filter(StringUtils::hasText)
                .collect(Collectors.toSet());
        if (productIds.isEmpty()) {
            log.debug("售后工单完结订单明细无商品 ID，跳过库存回补: ticketNo={}", ticket.getTicketNo());
            return;
        }

        // 查商品「退货回补库存」开关
        Map<String, Product> productMap;
        try {
            productMap = productMapper.selectBatchIds(productIds).stream()
                    .collect(Collectors.toMap(Product::getId, p -> p, (a, b) -> a));
        } catch (Exception e) {
            log.warn("售后工单完结查询商品开关失败（跳过库存回补）: ticketNo={}, error={}",
                    ticket.getTicketNo(), e.getMessage());
            return;
        }

        // 任一商品不允许回补 → 整单不回补（窗帘定制退货不可再售，安全默认）
        boolean allAllow = productIds.stream().allMatch(pid -> {
            Product p = productMap.get(pid);
            return p != null && Boolean.TRUE.equals(p.getAllowReturnRestock());
        });
        if (!allAllow) {
            List<String> blocked = productIds.stream()
                    .filter(pid -> {
                        Product p = productMap.get(pid);
                        return p == null || !Boolean.TRUE.equals(p.getAllowReturnRestock());
                    })
                    .collect(Collectors.toList());
            log.info("售后工单完结跳过库存回补（商品不允许退货回补）: ticketNo={}, orderId={}, " +
                            "blockedProductIds={}（窗帘行业定制退货不可再售，allow_return_restock 默认关闭）",
                    ticket.getTicketNo(), ticket.getOrderId(), blocked);
            return;
        }

        // 全部商品允许回补 → 复用订单库存恢复路径（恢复 SKU 库存 + 减销量）
        try {
            // 库存台账（issue #4055）：真正的 SKU 改动发生在 OrderStockService.restoreStockForReturn 内部
            // （issue #8681 P2-1e 第八批起本类直连该实现点，不再经 OrderService 的同名转发），
            // 故按「回补前快照 vs 回补后实际值」比对落账 ——
            // 只记真实变化的 SKU，且快照必须取在**调用回补之前**（否则链条首尾接不上）。
            Map<Long, ProductSku> stockBefore = stockLedgerService.snapshotSkus(productIds);
            orderStockService.restoreStockForReturn(ticket.getOrderId());
            int ledgerRows = stockLedgerService.recordChangesAgainstSnapshot(
                    ticket.getTenantId(), stockBefore, StockLedger.REASON_AFTERSALES,
                    ticket.getTicketNo(), "退货回补库存（allow_return_restock=true）");
            log.info("售后工单完结按商品开关回补库存完成: ticketNo={}, orderId={}, productIds={}, 库存流水行数={}",
                    ticket.getTicketNo(), ticket.getOrderId(), productIds, ledgerRows);
        } catch (Exception e) {
            log.warn("售后工单完结回补库存失败（不影响工单主流程）: ticketNo={}, error={}",
                    ticket.getTicketNo(), e.getMessage());
        }
    }

    /**
     * 生成工单号（防重启重复）
     * 格式: AS-yyyyMMdd-XXXX，从 DB 查询当天最大序号 +1
     */
    private String generateTicketNo() {
        String datePart = businessClock.today().format(DateTimeFormatter.ofPattern("yyyyMMdd"));
        String prefix = "AS-" + datePart + "-";

        // 从 DB 查当天最大工单号，防止重启后 AtomicInteger 归零导致重复
        int nextSeq = 1;
        try {
            AfterSalesTicket latest = afterSalesTicketMapper.selectOne(
                new LambdaQueryWrapper<AfterSalesTicket>()
                    .likeRight(AfterSalesTicket::getTicketNo, prefix)
                    .orderByDesc(AfterSalesTicket::getTicketNo)
                    .last("LIMIT 1")
            );
            if (latest != null && latest.getTicketNo() != null) {
                String[] parts = latest.getTicketNo().split("-");
                if (parts.length == 3) {
                    nextSeq = Integer.parseInt(parts[2]) + 1;
                }
            }
        } catch (Exception e) {
            log.warn("查询最新工单号失败，使用默认序号: {}", e.getMessage());
        }

        return String.format("AS-%s-%04d", datePart, nextSeq % 10000);
    }

    /**
     * 转换为列表响应 DTO
     */
    private AfterSalesListResponse convertToListResponse(AfterSalesTicket ticket, Order order) {
        AfterSalesListResponse response = new AfterSalesListResponse();
        response.setId(ticket.getId());
        response.setTicketNo(ticket.getTicketNo());
        response.setOrderId(ticket.getOrderId());
        response.setCustomerId(ticket.getCustomerId());
        response.setTicketType(ticket.getTicketType());
        response.setStatus(ticket.getStatus());
        response.setDescription(ticket.getDescription());
        response.setSource(ticket.getSource());
        response.setPriority(ticket.getPriority());
        response.setHandlerId(ticket.getHandlerId());
        response.setAssignedAt(ticket.getAssignedAt());
        response.setRefundAmount(ticket.getRefundAmount());
        response.setInternalNotes(ticket.getInternalNotes());
        response.setDeadline(ticket.getDeadline());
        response.setClosedAt(ticket.getClosedAt());
        response.setCloseReason(ticket.getCloseReason());
        response.setCreatedAt(ticket.getCreatedAt());
        response.setUpdatedAt(ticket.getUpdatedAt());

        // 处理图片字段（Entity 中为 Object 类型，需转换）
        response.setImages(convertJsonToStringList(ticket.getImages()));
        response.setEvidenceImages(convertJsonToStringList(ticket.getEvidenceImages()));

        // 填充订单信息
        if (order != null) {
            response.setOrderNo(order.getOrderNo());
            response.setCustomerName(order.getCustomerName());
            response.setCustomerPhone(order.getCustomerPhone());
        }

        return response;
    }

    /**
     * 转换为详情响应 DTO
     */
    private AfterSalesDetailResponse convertToDetailResponse(AfterSalesTicket ticket, Order order) {
        AfterSalesDetailResponse response = new AfterSalesDetailResponse();
        response.setId(ticket.getId());
        response.setTicketNo(ticket.getTicketNo());
        response.setOrderId(ticket.getOrderId());
        response.setCustomerId(ticket.getCustomerId());
        response.setTicketType(ticket.getTicketType());
        response.setStatus(ticket.getStatus());
        response.setDescription(ticket.getDescription());
        response.setSource(ticket.getSource());
        response.setPriority(ticket.getPriority());
        response.setHandlerId(ticket.getHandlerId());
        response.setAssignedAt(ticket.getAssignedAt());
        response.setRefundAmount(ticket.getRefundAmount());
        response.setInternalNotes(ticket.getInternalNotes());
        response.setDeadline(ticket.getDeadline());
        response.setClosedAt(ticket.getClosedAt());
        response.setCloseReason(ticket.getCloseReason());
        response.setCreatedAt(ticket.getCreatedAt());
        response.setUpdatedAt(ticket.getUpdatedAt());

        // 处理图片字段
        response.setImages(convertJsonToStringList(ticket.getImages()));
        response.setEvidenceImages(convertJsonToStringList(ticket.getEvidenceImages()));

        // 填充订单信息
        if (order != null) {
            response.setOrderNo(order.getOrderNo());
            response.setCustomerName(order.getCustomerName());
            response.setCustomerPhone(order.getCustomerPhone());
        }

        // 构建状态历史：优先从 ticket_timeline 表读取真实记录
        List<AfterSalesDetailResponse.StatusHistoryItem> history = new ArrayList<>();

        List<TicketTimeline> timelines = ticketTimelineMapper.selectByTicketId(
            ticket.getId(), ticket.getTenantId());
        if (timelines != null && !timelines.isEmpty()) {
            for (TicketTimeline tl : timelines) {
                AfterSalesDetailResponse.StatusHistoryItem item =
                    new AfterSalesDetailResponse.StatusHistoryItem();
                @SuppressWarnings("unchecked")
                Map<String, Object> content = tl.getContent() instanceof Map
                    ? (Map<String, Object>) tl.getContent() : null;
                if (content != null) {
                    String toStatus = String.valueOf(content.getOrDefault("to", ""));
                    // "created" 动作没有 to 状态，默认 pending
                    item.setStatus(toStatus.isEmpty() ? "pending" : toStatus);
                    item.setRemark(String.valueOf(content.getOrDefault("remark", "")));
                }
                if (tl.getActorId() != null) {
                    item.setOperator(tl.getActorId());
                }
                if (tl.getCreatedAt() != null) {
                    item.setTime(tl.getCreatedAt().toString());
                }
                history.add(item);
            }
        } else {
            // 兜底：ticket_timeline 无数据时（仅历史数据），生成简单记录
            if (ticket.getCreatedAt() != null) {
                AfterSalesDetailResponse.StatusHistoryItem created =
                    new AfterSalesDetailResponse.StatusHistoryItem();
                created.setStatus("pending");
                created.setTime(ticket.getCreatedAt().toString());
                created.setOperator("系统");
                created.setRemark("工单创建");
                history.add(created);
            }
        }

        response.setStatusHistory(history);

        return response;
    }

    /**
     * 将 Entity 中的 Object 类型 JSON 字段转换为 List<String>
     */
    @SuppressWarnings("unchecked")
    private List<String> convertJsonToStringList(Object jsonObj) {
        if (jsonObj == null) {
            return null;
        }
        try {
            if (jsonObj instanceof List) {
                return (List<String>) jsonObj;
            }
            if (jsonObj instanceof String) {
                return objectMapper.readValue((String) jsonObj, new TypeReference<List<String>>() {});
            }
            return objectMapper.convertValue(jsonObj, new TypeReference<List<String>>() {});
        } catch (Exception e) {
            log.warn("转换 JSON 到 List<String> 失败: {}", e.getMessage());
            return null;
        }
    }

    // ======================== Agent BFF 方法 ========================

    /**
     * Agent 专用创建售后工单。
     * orderId 可传 UUID 或订单号（ORD-xxx），服务端自动解析。
     */
    @Transactional(rollbackFor = Exception.class)
    public AfterSalesDetailResponse createTicketForAgent(
            com.migao.admin.dto.agent.AgentAfterSalesCreateRequest request,
            Long tenantId, String operator, String source) {

        // 解析 orderId（支持 ORD-xxx → UUID）
        String resolvedOrderId = request.getOrderId();
        if (StringUtils.hasText(resolvedOrderId) && !resolvedOrderId.matches("^[0-9a-fA-F-]{20,}$")) {
            // 非 UUID 格式 → 按订单号搜索
            List<com.migao.admin.entity.Order> orders = orderMapper.selectList(
                    new LambdaQueryWrapper<com.migao.admin.entity.Order>()
                            .eq(com.migao.admin.entity.Order::getTenantId, tenantId)
                            .eq(com.migao.admin.entity.Order::getOrderNo, resolvedOrderId));
            if (orders.isEmpty()) {
                throw new BusinessException("ORDER_NOT_FOUND",
                        "无法找到订单：" + resolvedOrderId + "。请确认订单号正确后重试。", 404);
            }
            resolvedOrderId = orders.get(0).getId();
        } else if (StringUtils.hasText(resolvedOrderId)) {
            // UUID 格式 → 验证订单属于当前租户
            com.migao.admin.entity.Order order = orderMapper.selectOne(
                    new LambdaQueryWrapper<com.migao.admin.entity.Order>()
                            .eq(com.migao.admin.entity.Order::getId, resolvedOrderId)
                            .eq(com.migao.admin.entity.Order::getTenantId, tenantId));
            if (order == null) {
                throw new BusinessException("ORDER_NOT_FOUND",
                        "无法找到订单：" + resolvedOrderId + "。请确认订单号正确后重试。", 404);
            }
        }

        AfterSalesCreateRequest createReq = new AfterSalesCreateRequest();
        createReq.setOrderId(resolvedOrderId);
        createReq.setTicketType(request.getTicketType());
        createReq.setDescription(
                StringUtils.hasText(request.getDescription())
                        ? request.getDescription()
                        : request.getReason());
        createReq.setImages(request.getImages());
        createReq.setPriority(
                StringUtils.hasText(request.getPriority()) ? request.getPriority() : "normal");
        createReq.setRefundAmount(request.getRefundAmount());

        return createTicket(createReq, tenantId, operator, source);
    }
}
