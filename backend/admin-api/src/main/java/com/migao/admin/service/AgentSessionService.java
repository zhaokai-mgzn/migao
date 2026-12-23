package com.migao.admin.service;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.*;
import com.migao.admin.entity.AgentEmployee;
import com.migao.admin.entity.AgentMessage;
import com.migao.admin.entity.AgentSession;
import com.migao.admin.entity.CustomerProfile;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.AgentEmployeeMapper;
import com.migao.admin.mapper.AgentMessageMapper;
import com.migao.admin.mapper.AgentSessionMapper;
import com.migao.admin.mapper.CustomerProfileMapper;
import com.migao.admin.service.kf.KfSendService;
import com.migao.admin.service.kf.KfStateBlockedException;
import com.migao.admin.service.kf.KfSessionStatusProvider;
import com.migao.admin.service.kf.KfCustomerProfileService;
import com.migao.admin.time.BusinessClock;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.OffsetDateTime;
import java.util.*;
import java.util.stream.Collectors;

/**
 * 人工客服会话服务类
 * 处理客服工作台会话管理、分配、结束、监控等业务逻辑
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AgentSessionService extends ServiceImpl<AgentSessionMapper, AgentSession> {

    /** 业务时钟（issue #3802）：业务「今天」的唯一来源。Spring 注入单例；**不扫描 @Component 的切片上下文**
     * （@WebMvcTest / ApplicationContextRunner）与直接 new 构造的既有单测没有该 bean ⇒ required=false +
     * 默认实例（同为 +08 口径，行为一致），不因引入时钟让任何既有上下文启动失败（实测 OssEmptyConfigContextTest）。 */
    @Autowired(required = false)
    private BusinessClock businessClock = new BusinessClock();

    /** 微信客服通道（issue #9187）：工作台坐席回复同步入 kf_outbox；未启用时为 null。 */
    @Autowired(required = false)
    private KfSendService kfSendService;

    /** 微信客服会话状态装饰（issue #9198）：渠道标识 / 发送状态 / 48h 预算；未启用时为 null。 */
    @Autowired(required = false)
    private KfSessionStatusProvider kfSessionStatusProvider;

    /** 微信顾客昵称/头像（issue #9574）：企微 kf/customer/batchget；未启用时为 null。 */
    @Autowired(required = false)
    private KfCustomerProfileService kfCustomerProfileService;

    private final AgentSessionMapper agentSessionMapper;
    private final AgentMessageMapper agentMessageMapper;
    private final AgentEmployeeMapper agentEmployeeMapper;
    private final CustomerProfileMapper customerProfileMapper;
    private final org.springframework.context.ApplicationEventPublisher eventPublisher;

    /**
     * 合法的状态流转定义
     */
    private static final Map<String, Set<String>> STATUS_TRANSITIONS = Map.of(
            "waiting", Set.of("active", "ended"),
            "active", Set.of("ended", "transferred"),
            "ended", Set.of(),
            "transferred", Set.of()
    );

    /**
     * 分页查询会话列表
     */
    public PageResponse<AgentSessionListResponse> getSessionPage(
            long page, long size, String status, String employeeId, String keyword, Long tenantId) {

        LambdaQueryWrapper<AgentSession> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(AgentSession::getTenantId, tenantId);

        if (StringUtils.hasText(status)) {
            // `open` = 工作台「未结案」口径（issue #9567）：待接待 + 接待中一次取回，
            // 避免前端分两次拉取后还要去重（也让「已结束」不再挤占未结案列表的 limit）。
            if ("open".equals(status)) {
                wrapper.in(AgentSession::getStatus, List.of("waiting", "active"));
            } else {
                wrapper.eq(AgentSession::getStatus, status);
            }
        }
        if (StringUtils.hasText(employeeId)) {
            wrapper.eq(AgentSession::getEmployeeId, employeeId);
        }
        if (StringUtils.hasText(keyword)) {
            wrapper.like(AgentSession::getReason, keyword);
        }

        wrapper.orderByDesc(AgentSession::getCreatedAt);

        Page<AgentSession> sessionPage = new Page<>(page, size);
        Page<AgentSession> resultPage = agentSessionMapper.selectPage(sessionPage, wrapper);

        // 批量查关联员工信息
        Set<String> employeeIds = resultPage.getRecords().stream()
                .map(AgentSession::getEmployeeId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<String, AgentEmployee> employeeMap = new HashMap<>();
        if (!employeeIds.isEmpty()) {
            List<AgentEmployee> employees = agentEmployeeMapper.selectBatchIds(employeeIds);
            employeeMap = employees.stream()
                    .collect(Collectors.toMap(AgentEmployee::getId, e -> e, (a, b) -> a));
        }

        // 批量查关联客户信息
        Set<String> customerIds = resultPage.getRecords().stream()
                .map(AgentSession::getCustomerId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<String, CustomerProfile> customerMap = new HashMap<>();
        if (!customerIds.isEmpty()) {
            List<CustomerProfile> customers = customerProfileMapper.selectBatchIds(customerIds);
            customerMap = customers.stream()
                    .collect(Collectors.toMap(CustomerProfile::getId, c -> c, (a, b) -> a));
        }

        // 批量查每个会话的消息数量
        Map<String, Integer> messageCountMap = new HashMap<>();
        for (AgentSession session : resultPage.getRecords()) {
            LambdaQueryWrapper<AgentMessage> msgWrapper = new LambdaQueryWrapper<>();
            msgWrapper.eq(AgentMessage::getSessionId, session.getId());
            Long count = agentMessageMapper.selectCount(msgWrapper);
            messageCountMap.put(session.getId(), count.intValue());
        }

        // 转换为响应DTO
        Map<String, AgentEmployee> finalEmployeeMap = employeeMap;
        Map<String, CustomerProfile> finalCustomerMap = customerMap;
        List<AgentSessionListResponse> responses = resultPage.getRecords().stream()
                .map(session -> {
                    AgentEmployee emp = finalEmployeeMap.get(session.getEmployeeId());
                    CustomerProfile cust = finalCustomerMap.get(session.getCustomerId());
                    return AgentSessionListResponse.builder()
                            .id(session.getId())
                            .customerId(session.getCustomerId())
                            .customerName(cust != null ? cust.getWechatNickname() : null)
                            .employeeId(session.getEmployeeId())
                            .employeeName(emp != null ? emp.getName() : null)
                            .aiSessionId(session.getAiSessionId())
                            .status(session.getStatus())
                            .priority(session.getPriority())
                            .reason(session.getReason())
                            .queuePosition(session.getQueuePosition())
                            .messageCount(messageCountMap.getOrDefault(session.getId(), 0))
                            .startedAt(session.getStartedAt())
                            .createdAt(session.getCreatedAt())
                            // 结束时刻（issue #9731）：工作台「已结束」的「结束于 …」与排序都读它；
                            // 未结束时实体为 null ⇒ 原样下发 null，不拿 createdAt 冒充。
                            .endedAt(session.getEndedAt())
                            .build();
                })
                .collect(Collectors.toList());

        // 微信客服来源的会话补渠道标识 / 发送状态 / 48h 预算余量（issue #9198）。
        // 装饰失败**不得**让工作台列表打不开 —— 列表可用性优先于附加状态。
        if (kfSessionStatusProvider != null) {
            try {
                kfSessionStatusProvider.decorate(responses);
            } catch (Exception e) {
                log.warn("微信客服状态装饰失败（列表照常返回）: {}", e.getMessage());
            }
        }

        // 顾客昵称/头像（issue #9574）：必须在状态装饰之后 —— 它依赖 decorate 填好的 open_kfid / external_userid。
        // 失败**不得**让列表打不开：昵称只是锦上添花，回落尾号仍可用。
        if (kfCustomerProfileService != null) {
            try {
                kfCustomerProfileService.decorateNames(responses);
            } catch (Exception e) {
                log.warn("微信顾客昵称装饰失败（列表照常返回）: {}", e.getMessage());
            }
        }

        return PageResponse.of(resultPage.getTotal(), resultPage.getCurrent(), resultPage.getSize(), responses);
    }

    /**
     * 根据 AI 会话 ID 查询人工客服会话（用户端：转人工后查看客服回复）
     *
     * 校验 customerId 归属（用户只能看自己的会话）。
     * 顾客端视角：**不含 aiContext 快照**（避免轮询载荷放大与重复展示），
     * 且过滤 isInternal 内部备注（GB/T 47746-2026 隐私口径，issue #2776）。
     *
     * @param aiSessionId AI 会话 ID（sessions 表）
     * @param customerId 客户 ID（当前登录用户）
     * @return 会话详情（含客服消息，不含 AI 上下文与内部备注）
     */
    public AgentSessionDetailResponse getSessionByAiSessionId(String aiSessionId, String customerId) {
        if (!StringUtils.hasText(aiSessionId)) {
            throw BusinessException.validationError("AI 会话 ID 不能为空");
        }
        LambdaQueryWrapper<AgentSession> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(AgentSession::getAiSessionId, aiSessionId)
                .eq(AgentSession::getCustomerId, customerId)
                .orderByDesc(AgentSession::getCreatedAt)
                .last("LIMIT 1");
        AgentSession session = agentSessionMapper.selectOne(wrapper);
        if (session == null) {
            throw BusinessException.notFound("人工客服会话");
        }
        return buildSessionDetail(session, false, true);
    }

    /**
     * 获取会话详情（管理端/客服工作台视角）
     *
     * 含转人工前 AI 对话快照（aiContextSummary/aiContext），内部备注对客服可见。
     */
    public AgentSessionDetailResponse getSessionDetail(String id) {
        AgentSession session = agentSessionMapper.selectById(id);
        if (session == null) {
            throw BusinessException.notFound("客服会话");
        }
        // 租户隔离校验：禁止跨租户访问
        Long currentTenantId = TenantContext.getTenantId();
        if (!session.getTenantId().equals(currentTenantId)) {
            throw BusinessException.notFound("客服会话");
        }
        AgentSessionDetailResponse detail = buildSessionDetail(session, true, false);
        // 微信客服 48h 窗口（issue #9375）：坐席要看到「还剩几条 / 窗口何时关」，
        // 而不是写完再发送失败才发现。装饰失败**不得**让详情打不开（与列表同一口径）。
        if (kfSessionStatusProvider != null) {
            try {
                kfSessionStatusProvider.decorateDetail(detail);
            } catch (Exception e) {
                log.warn("微信客服状态装饰失败（详情照常返回）: {}", e.getMessage());
            }
        }

        if (kfCustomerProfileService != null) {
            try {
                kfCustomerProfileService.decorateDetail(detail);
            } catch (Exception e) {
                log.warn("微信顾客昵称装饰失败（详情照常返回）: {}", e.getMessage());
            }
        }
        return detail;
    }

    /**
     * 组装会话详情响应（管理端/顾客端共用，参数控制 AI 上下文与内部备注可见性）
     *
     * @param session         已通过租户/归属校验的会话
     * @param includeAiContext true=管理端：返回 aiContextSummary/aiContext；false=顾客端
     * @param filterInternal   true=顾客端：过滤 isInternal=true 的内部备注
     */
    private AgentSessionDetailResponse buildSessionDetail(
            AgentSession session, boolean includeAiContext, boolean filterInternal) {

        // 查询关联消息（按创建时间正序）
        LambdaQueryWrapper<AgentMessage> msgWrapper = new LambdaQueryWrapper<>();
        msgWrapper.eq(AgentMessage::getSessionId, session.getId())
                .orderByAsc(AgentMessage::getCreatedAt);
        List<AgentMessage> messages = agentMessageMapper.selectList(msgWrapper);
        if (filterInternal) {
            messages = messages.stream()
                    .filter(m -> !Boolean.TRUE.equals(m.getIsInternal()))
                    .collect(Collectors.toList());
        }

        // 查询客户信息
        final CustomerProfile customer = StringUtils.hasText(session.getCustomerId())
                ? customerProfileMapper.selectById(session.getCustomerId()) : null;

        // 查询员工信息
        AgentEmployee employee = null;
        if (StringUtils.hasText(session.getEmployeeId())) {
            employee = agentEmployeeMapper.selectById(session.getEmployeeId());
        }

        // 构建消息响应列表
        AgentEmployee finalEmployee = employee;
        List<AgentMessageResponse> messageResponses = messages.stream()
                .map(msg -> {
                    String senderName = null;
                    if ("agent".equals(msg.getSenderType()) && finalEmployee != null) {
                        senderName = finalEmployee.getName();
                    } else if ("customer".equals(msg.getSenderType()) && customer != null) {
                        senderName = customer.getWechatNickname();
                    } else if ("system".equals(msg.getSenderType())) {
                        senderName = "系统";
                    }
                    return AgentMessageResponse.builder()
                            .id(msg.getId())
                            .senderType(msg.getSenderType())
                            .senderId(msg.getSenderId())
                            .senderName(senderName)
                            .contentType(msg.getContentType())
                            .content(msg.getContent())
                            .isInternal(msg.getIsInternal())
                            .createdAt(msg.getCreatedAt())
                            .build();
                })
                .collect(Collectors.toList());

        return AgentSessionDetailResponse.builder()
                .id(session.getId())
                .customerId(session.getCustomerId())
                .customerName(customer != null ? customer.getWechatNickname() : null)
                .employeeId(session.getEmployeeId())
                .employeeName(employee != null ? employee.getName() : null)
                .aiSessionId(session.getAiSessionId())
                .status(session.getStatus())
                .priority(session.getPriority())
                .reason(session.getReason())
                .queuePosition(session.getQueuePosition())
                .messageCount(messages.size())
                .startedAt(session.getStartedAt())
                .createdAt(session.getCreatedAt())
                .endedAt(session.getEndedAt())
                .messages(messageResponses)
                .aiContextSummary(includeAiContext ? session.getAiContextSummary() : null)
                .aiContext(includeAiContext ? mapAiContext(session.getAiContextMessages()) : null)
                .customerPhone(customer != null ? customer.getPhone() : null)
                .customerAvatarUrl(customer != null ? customer.getAvatarUrl() : null)
                .build();
    }

    /**
     * 把 JSONB 快照（List<Map>/List<AgentAiContextMessage>）映射为响应 DTO；
     * 空/异常一律返回 null，不抛错。
     */
    private List<AgentAiContextMessage> mapAiContext(Object raw) {
        if (!(raw instanceof List)) {
            return null;
        }
        List<AgentAiContextMessage> out = new ArrayList<>();
        for (Object item : (List<?>) raw) {
            if (item == null) {
                continue;
            }
            if (item instanceof AgentAiContextMessage m) {
                out.add(m);
            } else if (item instanceof Map<?, ?> map) {
                out.add(AgentAiContextMessage.builder()
                        .role(anyToString(map.get("role")))
                        .content(anyToString(map.get("content")))
                        .contentType(anyToString(map.get("contentType")))
                        .createdAt(anyToString(map.get("createdAt")))
                        .build());
            }
        }
        return out.isEmpty() ? null : out;
    }

    private static String anyToString(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    /**
     * 手动分配会话给员工。
     *
     * <p><b>并发闸 = 两段条件更新（issue #6962 P5-①）</b>。修前是「读-判-写」三段无互斥：
     * ① 同一个 {@code sessionId} 并发分配 ⇒ 两个请求都过 {@code status='waiting'} 判、都
     * {@code updateById}（WHERE 仅主键）⇒ 后写者覆盖先写者，两个 200 里有一个是谎话；
     * ② 同一个员工的并发额度：N 个请求各自读到的 {@code activeCount} 都是分配前的值 ⇒
     * 各自都判「未超额」⇒ {@code max_concurrent_sessions} 被突破（上限 3 时 6 个并发全落 active）。
     * 修后 ① 走 {@link AgentSessionMapper#markAssignedIfWaiting}（谓词
     * {@code id + tenant_id + status='waiting' + deleted=0}，按<b>影响行数</b>判归属）、
     * ② 走 {@link AgentSessionMapper#lockEmployeeForQuota}（{@code FOR UPDATE} 锁员工行）+
     * {@link AgentSessionMapper#countActiveSessions}（锁内现取计数）—— 判额度与占额度在同一个
     * 持锁临界区里，后到者阻塞到前者提交后再求值 ⇒ 上限守得住。</p>
     *
     * <p><b>为什么是 {@code FOR UPDATE} 而不是「{@code UPDATE … WHERE current &lt; max}」</b>：
     * 见 {@code AgentSessionMapper#lockEmployeeForQuota} 的类注释（那形态在超额时谓词不成立
     * ⇒ 不取锁 ⇒ 计数照旧读到旧值 ⇒ 上限照样破）。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public void assignSession(String sessionId, String employeeId) {
        AgentSession session = agentSessionMapper.selectById(sessionId);
        if (session == null) {
            throw BusinessException.notFound("客服会话");
        }
        // 租户隔离校验：禁止跨租户操作
        Long currentTenantId = TenantContext.getTenantId();
        if (!session.getTenantId().equals(currentTenantId)) {
            throw BusinessException.notFound("客服会话");
        }

        // 校验会话状态必须为 waiting
        if (!"waiting".equals(session.getStatus())) {
            throw BusinessException.validationError("只有等待中的会话才能分配");
        }
        final Long tenantId = session.getTenantId();

        // 校验员工存在且在线
        AgentEmployee employee = agentEmployeeMapper.selectById(employeeId);
        if (employee == null) {
            throw BusinessException.notFound("客服员工");
        }
        if ("offline".equals(employee.getStatus())) {
            throw BusinessException.validationError("该员工当前不在线，无法分配");
        }
        final int maxConcurrent = employee.getMaxConcurrentSessions() != null
                ? employee.getMaxConcurrentSessions() : 5;

        // 测试探针（生产恒 0）：把「同一员工的并发分配」窗口从微秒级放大成确定性可观测
        if (ASSIGN_PROBE_PAUSE_MILLIS > 0) {
            pauseAssignForProbe(ASSIGN_PROBE_PAUSE_MILLIS);
        }

        // 快路径前置读判（保留修前口径：额度明显已满时给原有文案，不去抢锁）
        LambdaQueryWrapper<AgentSession> activeWrapper = new LambdaQueryWrapper<>();
        activeWrapper.eq(AgentSession::getEmployeeId, employeeId)
                .eq(AgentSession::getStatus, "active");
        Long activeCount = agentSessionMapper.selectCount(activeWrapper);
        if (activeCount >= maxConcurrent) {
            throw BusinessException.validationError("该员工已达到最大并发会话数: " + maxConcurrent);
        }

        // ① 抢会话分配权：条件更新，按影响行数判归属
        OffsetDateTime now = OffsetDateTime.now();
        if (agentSessionMapper.markAssignedIfWaiting(sessionId, tenantId, employeeId, now) == 0) {
            AgentSession fresh = agentSessionMapper.selectById(sessionId);
            throw BusinessException.conflict(
                    "该会话当前状态为「" + statusLabel(fresh != null ? fresh.getStatus() : session.getStatus())
                            + "」，只有等待中的会话才能分配",
                    "会话可能已被另一位客服接手，请刷新工作台后再操作");
        }

        // ② 抢并发额度：FOR UPDATE 锁员工行 + 锁内现取计数 ⇒ 判额度与占额度同一临界区
        if (agentSessionMapper.lockEmployeeForQuota(employeeId, tenantId) == null) {
            throw BusinessException.notFound("客服员工");
        }
        int lockedActive = agentSessionMapper.countActiveSessions(employeeId, tenantId);
        int lockedMax = maxConcurrentFor(employeeId, maxConcurrent);
        if (lockedActive > lockedMax) {
            throw BusinessException.conflict(
                    "该员工已达到最大并发会话数: " + lockedMax + "（当前 " + lockedActive + " 个进行中会话）",
                    "请选择其他客服，或等该员工结束一个会话后再分配");
        }

        // 记录系统消息
        AgentMessage systemMsg = AgentMessage.builder()
                .tenantId(session.getTenantId())
                .sessionId(sessionId)
                .senderType("system")
                .contentType("text")
                .content("会话已分配给" + employee.getName())
                .isInternal(false)
                .build();
        agentMessageMapper.insert(systemMsg);

        log.info("会话分配成功: sessionId={}, employeeId={}, employeeName={}", sessionId, employeeId, employee.getName());
    }

    /** 锁内现取最大并发数（{@code null} 列值 ⇒ 沿用修前 5 的兜底）。 */
    private int maxConcurrentFor(String employeeId, int fallback) {
        Integer max = agentSessionMapper.selectMaxConcurrentSessions(employeeId);
        return max != null ? max : fallback;
    }

    /** 会话状态的中文标签（409 文案只说**实际当前态**，不暴露内部枚举值）。 */
    private static String statusLabel(String status) {
        if (status == null) {
            return "未知";
        }
        return switch (status) {
            case "waiting" -> "等待中";
            case "active" -> "进行中";
            case "ended" -> "已结束";
            case "transferred" -> "已转接";
            default -> status;
        };
    }

    /**
     * <b>测试探针</b>（issue #6962 P5-①，生产恒 {@code 0}）：在 {@link #assignSession} 的
     * 「读会话/员工」之后、「判额度/写」之前暂停指定毫秒。
     *
     * <p>窗口注入是竞态类缺陷的<b>唯一可信证据</b>形态（{@code migao-dev-flow} §28.1）：不注入时
     * 窗口只有微秒级，判据会退化成 flake。探针形态与 {@code InboundOrderService} 的
     * {@code CANCEL_PROBE_PAUSE_MILLIS} 同款（生产恒 0、只在包内可见）。</p>
     */
    static void setAssignProbePauseMillisForTest(long millis) {
        ASSIGN_PROBE_PAUSE_MILLIS = millis;
    }

    /** 探针时长（默认 0 = 不暂停）。 */
    private static volatile long ASSIGN_PROBE_PAUSE_MILLIS = 0L;

    /** 探针**正在**暂停窗口内的信号（测试用它把两个线程钉在确定的时序上）。 */
    private static volatile boolean assignProbePaused = false;

    /** 测试观察点：探针是否已进入暂停窗口；生产不读。 */
    static boolean assignProbePausedForTest() {
        return assignProbePaused;
    }

    /** 进入窗口 ⇒ 置位 → 停 → 清位。 */
    private static void pauseAssignForProbe(long millis) {
        assignProbePaused = true;
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        assignProbePaused = false;
    }

    /**
     * 结束会话
     */
    /**
     * 转人工创建会话（AI 客服 → 人工客服桥接）
     *
     * 用户触发转人工时，创建等待分配的人工会话，并写入系统消息。
     * 会话状态初始为 waiting，客服分配/接待后转 active。
     * GB/T 47746-2026（issue #2776）：同时快照转人工时点 AI 对话上下文
     * （aiContextSummary 摘要 + aiContextMessages 最近 N 轮 user/assistant 文本），
     * 供人工客服工作台展示，避免顾客重复复述。
     *
     * @param aiSessionId AI 会话 ID（sessions 表，用于关联回溯 AI 对话）
     * @param customerId 客户 ID（customer_profiles）
     * @param tenantId 租户 ID
     * @param reason 转人工原因
     * @param aiContextSummary AI 会话上下文摘要（选填，超长截断 500 字符）
     * @param aiContextMessages AI 会话最近 N 轮消息快照（选填，≤20 条、每条 ≤500 字符）
     * @return 创建的会话
     */
    @Transactional(rollbackFor = Exception.class)
    public AgentSession createSessionForHandoff(String aiSessionId, String customerId, Long tenantId, String reason) {
        return createSessionForHandoff(aiSessionId, customerId, tenantId, reason, null, null);
    }

    /**
     * 转人工创建会话（含 AI 上下文快照，见 {@link #createSessionForHandoff(String, String, Long, String)}）
     */
    @Transactional(rollbackFor = Exception.class)
    public AgentSession createSessionForHandoff(String aiSessionId, String customerId, Long tenantId, String reason,
                                                String aiContextSummary, List<AgentAiContextMessage> aiContextMessages) {
        // 服务端兜底：防超大 payload（summary ≤500 字、快照 ≤20 条、每条 content ≤500 字）
        String safeSummary = null;
        if (StringUtils.hasText(aiContextSummary)) {
            safeSummary = aiContextSummary.length() > 500
                    ? aiContextSummary.substring(0, 500) : aiContextSummary;
        }
        List<AgentAiContextMessage> safeMessages = null;
        if (aiContextMessages != null && !aiContextMessages.isEmpty()) {
            safeMessages = new ArrayList<>();
            for (AgentAiContextMessage msg : aiContextMessages) {
                if (safeMessages.size() >= 20) {
                    break;
                }
                if (msg == null) {
                    continue;
                }
                String content = msg.getContent();
                if (content != null && content.length() > 500) {
                    content = content.substring(0, 500);
                }
                safeMessages.add(AgentAiContextMessage.builder()
                        .role(msg.getRole())
                        .content(content)
                        .contentType(msg.getContentType())
                        .createdAt(msg.getCreatedAt())
                        .build());
            }
        }

        AgentSession session = AgentSession.builder()
                .tenantId(tenantId)
                .customerId(customerId)
                .aiSessionId(aiSessionId)
                .status("waiting")
                .priority(1)
                .reason(StringUtils.hasText(reason) ? reason : "客户请求转人工")
                .aiContextSummary(safeSummary)
                .aiContextMessages(safeMessages)
                .queuePosition(0)
                .startedAt(OffsetDateTime.now())
                .build();
        agentSessionMapper.insert(session);

        // 写入系统消息：会话创建记录
        AgentMessage sysMsg = AgentMessage.builder()
                .tenantId(tenantId)
                .sessionId(session.getId())
                .senderType("system")
                .contentType("text")
                .content("客户请求转人工：" + session.getReason())
                .isInternal(false)
                .build();
        agentMessageMapper.insert(sysMsg);

        log.info("[agent-session] 转人工会话创建: sessionId={} aiSessionId={} tenant={} aiContextTurns={}",
                session.getId(), aiSessionId, tenantId,
                safeMessages == null ? 0 : safeMessages.size());
        return session;
    }

    /**
     * 发送人工会话消息（客服或用户）
     *
     * 客服（agent）或用户（customer）在人工会话中发送消息。
     * 会话处于 waiting 时，客服首次回复自动转为 active。
     *
     * @param sessionId 人工会话 ID
     * @param senderType 发送者类型：agent / customer / system
     * @param senderId 发送者 ID
     * @param content 消息内容
     * @param isInternal 是否内部备注（仅客服可见）
     * @return 保存的消息
     */
    /**
     * 坐席发图片（issue #9628）：落库一条 `contentType=image` 的消息，并**与文本走同一条
     * 微信客服出站链路**（`kfSendService.enqueueImage` → outbox → 上传临时素材 + send_msg(image)）。
     *
     * <p>失败口径与文本逐条一致：企微 2/3 态发不出去 ⇒ 抛 validation（回滚本地消息，界面当场看到原因）；
     * 其它入队异常只留日志、不阻塞工作台。图片文件落盘在进这里之前完成（落盘失败不产生假成功）。</p>
     *
     * @param key 本平台落盘的相对 key（`out/<uuid>.<ext>`），也是前端渲染图片的依据
     */
    @Transactional(rollbackFor = Exception.class)
    public AgentMessage sendImageMessage(String sessionId, String senderId, String key) {
        if (!StringUtils.hasText(key)) {
            throw BusinessException.validationError("图片不能为空");
        }
        AgentSession session = agentSessionMapper.selectById(sessionId);
        if (session == null) {
            throw BusinessException.notFound("客服会话");
        }
        Long currentTenantId = TenantContext.getTenantId();
        if (!session.getTenantId().equals(currentTenantId)) {
            throw BusinessException.notFound("客服会话");
        }
        if ("ended".equals(session.getStatus())) {
            throw BusinessException.validationError("会话已结束，无法发送消息");
        }

        AgentMessage msg = AgentMessage.builder()
                .tenantId(session.getTenantId())
                .sessionId(sessionId)
                .senderType("agent")
                .senderId(senderId)
                .contentType("image")
                .content(key)
                .isInternal(false)
                .build();
        agentMessageMapper.insert(msg);

        if (session.getAiSessionId() != null && kfSendService != null) {
            Long prevTenant = TenantContext.getTenantId();
            try {
                kfSendService.enqueueImage(session.getTenantId(), session.getAiSessionId(), key);
            } catch (KfStateBlockedException e) {
                // 2/3 态（企微侧在接待/池中）本平台发不出去 ⇒ 当场告诉坐席原因，并回滚这条本地消息
                throw BusinessException.validationError(e.getMessage());
            } catch (Exception e) {
                log.warn("[agent-session] 微信客服图片入队失败 sessionId={} aiSessionId={}: {}",
                        sessionId, session.getAiSessionId(), e.getMessage());
            } finally {
                if (prevTenant == null) {
                    TenantContext.clear();
                } else {
                    TenantContext.setTenantId(prevTenant);
                }
            }
        }

        if ("waiting".equals(session.getStatus())) {
            AgentSession update = new AgentSession();
            update.setId(sessionId);
            // 单一来源：走实体常量，不写字面量（SW-100 判据 3 的裸字面量基线只许缩短）
            update.setStatus(AgentSession.STATUS_ACTIVE);
            agentSessionMapper.updateById(update);
            log.info("[agent-session] 客服接待（图片），会话 active: sessionId={} employeeId={}", sessionId, senderId);
        }
        return msg;
    }

    @Transactional(rollbackFor = Exception.class)
    public AgentMessage sendMessage(String sessionId, String senderType, String senderId,
                                    String content, Boolean isInternal) {
        if (!StringUtils.hasText(content)) {
            throw BusinessException.validationError("消息内容不能为空");
        }
        AgentSession session = agentSessionMapper.selectById(sessionId);
        if (session == null) {
            throw BusinessException.notFound("客服会话");
        }
        // 租户隔离校验：禁止跨租户操作
        Long currentTenantId = TenantContext.getTenantId();
        if (!session.getTenantId().equals(currentTenantId)) {
            throw BusinessException.notFound("客服会话");
        }
        // 客户消息归属校验（审计 07 P1-3）：customer 只能向自己的会话发消息，
        // 防租户内客户间消息注入/伪造
        if ("customer".equals(senderType) && !session.getCustomerId().equals(senderId)) {
            throw BusinessException.notFound("客服会话");
        }
        if ("ended".equals(session.getStatus())) {
            throw BusinessException.validationError("会话已结束，无法发送消息");
        }

        AgentMessage msg = AgentMessage.builder()
                .tenantId(session.getTenantId())
                .sessionId(sessionId)
                .senderType(senderType)
                .senderId(senderId)
                .contentType("text")
                .content(content)
                .isInternal(Boolean.TRUE.equals(isInternal))
                .build();
        agentMessageMapper.insert(msg);

        // 微信客服：坐席回复同步入 outbox（异步 send_msg）；失败不阻塞工作台，但必须留日志
        if ("agent".equals(senderType) && !Boolean.TRUE.equals(isInternal)
                && session.getAiSessionId() != null && kfSendService != null) {
            Long prevTenant = TenantContext.getTenantId();
            try {
                kfSendService.enqueueReply(session.getTenantId(), session.getAiSessionId(), content);
            } catch (KfStateBlockedException e) {
                // issue #9494：2/3 是**发不出去**（不是暂时故障）⇒ 必须让坐席当场看到原因 + 下一步，
                // 不能只留一行日志然后界面显示「已发送」。抛出即回滚本条本地消息。
                throw BusinessException.validationError(e.getMessage());
            } catch (Exception e) {
                log.warn("[agent-session] 微信客服回复入队失败 sessionId={} aiSessionId={}: {}",
                        sessionId, session.getAiSessionId(), e.getMessage());
            } finally {
                if (prevTenant == null) {
                    TenantContext.clear();
                } else {
                    TenantContext.setTenantId(prevTenant);
                }
            }
        }

        // 客服首次回复：waiting → active
        if ("agent".equals(senderType) && "waiting".equals(session.getStatus())) {
            AgentSession update = new AgentSession();
            update.setId(sessionId);
            update.setStatus("active");
            agentSessionMapper.updateById(update);
            log.info("[agent-session] 客服接待，会话 active: sessionId={} employeeId={}", sessionId, senderId);
        }

        return msg;
    }

    /**
     * 结束会话（issue #9567）：原因可选，写进系统消息留痕。
     *
     * <p>没有原因时保持旧行为（「会话已结束」）；有原因时同一行带上「（原因：…）」，
     * 坐席回看会话能知道**为什么**结束，而不是只有一条无信息的系统消息。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public void endSession(String sessionId, String reason) {
        AgentSession session = agentSessionMapper.selectById(sessionId);
        if (session == null) {
            throw BusinessException.notFound("客服会话");
        }
        // 租户隔离校验：禁止跨租户操作
        Long currentTenantId = TenantContext.getTenantId();
        if (!session.getTenantId().equals(currentTenantId)) {
            throw BusinessException.notFound("客服会话");
        }

        // 校验会话状态为 active 或 waiting
        if (!"active".equals(session.getStatus()) && !"waiting".equals(session.getStatus())) {
            throw BusinessException.validationError("只有进行中或等待中的会话才能结束");
        }

        // 更新状态
        session.setStatus("ended");
        session.setEndedAt(OffsetDateTime.now());
        agentSessionMapper.updateById(session);

        // 记录系统消息（原因截断到 200 字，避免脏输入把消息撑爆）
        String content = "会话已结束";
        if (StringUtils.hasText(reason)) {
            String trimmed = reason.trim();
            if (trimmed.length() > 200) {
                trimmed = trimmed.substring(0, 200);
            }
            content = content + "（原因：" + trimmed + "）";
        }
        AgentMessage systemMsg = AgentMessage.builder()
                .tenantId(session.getTenantId())
                .sessionId(sessionId)
                .senderType("system")
                .contentType("text")
                .content(content)
                .isInternal(false)
                .build();
        agentMessageMapper.insert(systemMsg);

        // 发布会话结束事件 → 事务提交后异步触发知识提炼（#3090，人工会话自动提炼）
        eventPublisher.publishEvent(new com.migao.admin.event.SessionEndedEvent(session.getTenantId(), sessionId));

        log.info("会话结束: sessionId={}, reason={}", sessionId, reason);
    }

    /**
     * 获取监控统计数据
     */
    public AgentMonitorResponse getMonitorStats(Long tenantId) {
        // 查询在线员工数
        LambdaQueryWrapper<AgentEmployee> onlineWrapper = new LambdaQueryWrapper<>();
        onlineWrapper.eq(AgentEmployee::getTenantId, tenantId)
                .in(AgentEmployee::getStatus, List.of("online", "busy"));
        List<AgentEmployee> onlineEmployees = agentEmployeeMapper.selectList(onlineWrapper);

        // 查询活跃会话数
        LambdaQueryWrapper<AgentSession> activeWrapper = new LambdaQueryWrapper<>();
        activeWrapper.eq(AgentSession::getTenantId, tenantId)
                .eq(AgentSession::getStatus, "active");
        Long activeCount = agentSessionMapper.selectCount(activeWrapper);

        // 查询等待中会话数
        LambdaQueryWrapper<AgentSession> waitingWrapper = new LambdaQueryWrapper<>();
        waitingWrapper.eq(AgentSession::getTenantId, tenantId)
                .eq(AgentSession::getStatus, "waiting");
        Long waitingCount = agentSessionMapper.selectCount(waitingWrapper);

        // 查询今日总会话数
        OffsetDateTime todayStart = businessClock.startOfToday();
        LambdaQueryWrapper<AgentSession> todayWrapper = new LambdaQueryWrapper<>();
        todayWrapper.eq(AgentSession::getTenantId, tenantId)
                .ge(AgentSession::getCreatedAt, todayStart);
        Long todayTotal = agentSessionMapper.selectCount(todayWrapper);

        // 构建在线员工状态列表
        List<AgentMonitorResponse.EmployeeStatusInfo> employeeStatusList = onlineEmployees.stream()
                .map(emp -> {
                    LambdaQueryWrapper<AgentSession> empActiveWrapper = new LambdaQueryWrapper<>();
                    empActiveWrapper.eq(AgentSession::getEmployeeId, emp.getId())
                            .eq(AgentSession::getStatus, "active");
                    Long empActiveCount = agentSessionMapper.selectCount(empActiveWrapper);
                    return AgentMonitorResponse.EmployeeStatusInfo.builder()
                            .id(emp.getId())
                            .name(emp.getName())
                            .status(emp.getStatus())
                            .activeSessionCount(empActiveCount.intValue())
                            .maxConcurrentSessions(emp.getMaxConcurrentSessions())
                            .build();
                })
                .collect(Collectors.toList());

        return AgentMonitorResponse.builder()
                .onlineEmployeeCount(onlineEmployees.size())
                .activeSessionCount(activeCount.intValue())
                .waitingSessionCount(waitingCount.intValue())
                .todayTotalSessions(todayTotal.intValue())
                .todayAvgResponseTime(0L)
                .onlineEmployees(employeeStatusList)
                .build();
    }
}
