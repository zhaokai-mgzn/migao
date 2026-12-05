package com.migao.admin.service.kf;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.dto.CreateNotificationRequest;
import com.migao.admin.entity.AgentEmployee;
import com.migao.admin.entity.AgentSession;
import com.migao.admin.entity.CustomerProfile;
import com.migao.admin.mapper.AgentEmployeeMapper;
import com.migao.admin.mapper.AgentSessionMapper;
import com.migao.admin.mapper.CustomerProfileMapper;
import com.migao.admin.service.AgentSessionService;
import com.migao.admin.service.NotificationService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.List;

/**
 * 转人工后的**自动分配 + 站内信**（issue #9604）。
 *
 * <h2>为什么要有它</h2>
 * 改前转人工只建一条 {@code waiting} 会话（{@code KfTransferService#transferToHuman}），
 * 之后**只能靠坐席自己在工作台点「认领」**；唯一的"路由"是客户负责人（#9588），
 * 而新顾客没有档案/没有负责人 ⇒ 没人被安排、也没人知道有人等着
 * （用户原话：「当需要客服人工接待时，通过算法安排给某个在线客服后，要发站内信消息通知他」）。
 *
 * <h2>口径（可复算）</h2>
 * <ol>
 *   <li><b>选人（两段）</b>：
 *       ① **客户负责人优先**（issue #9574 的既有口径）：会话带 {@code customerId} 且该客户档案有
 *         {@code owner_user_id}、负责人在线且未满额 ⇒ 直接分给负责人（老客户不该被抢）；
 *       ② 否则在同租户、{@code status='online'}、且「进行中会话数 &lt; max_concurrent_sessions」的坐席中，
 *         取**进行中会话最少**的一个；并列取 {@code updated_at} 最早、再并列取 {@code id}
 *         （查询已按此排序，扫描时用严格小于 ⇒ 先到者胜）⇒ 同一输入必得同一结果。</li>
 *   <li><b>写入</b>：复用 {@link AgentSessionService#assignSession}（#6962 的「条件更新抢会话 +
 *       {@code FOR UPDATE} 锁员工行抢额度」两道闸），**不新开**一条绕开闸的写路径。</li>
 *   <li><b>无人可接</b>（无人在线 / 全部满额）⇒ **不分配**，会话留在「待接待」——
 *       不静默抢单，也不伪造一个接待人。</li>
 *   <li><b>通知</b>：分配成功才发；收件人 = 坐席的 {@code user_id}、{@code channel=internal}、
 *       {@code target_path} = 在线接待工作台；幂等键 {@code kf-auto-assign:<sessionId>}
 *       （转人工重试不重复轰炸）。</li>
 *   <li><b>fail-soft</b>：分配失败 / 通知失败都**不得**让转人工失败（顾客要的是人工，不是 500）；
 *       失败留 warn，会话退回「待接待」由人认领。</li>
 * </ol>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class KfAutoAssignService {

    /** 站内信的落地页（坐席点开直达在线接待工作台）。 */
    public static final String WORKBENCH_PATH = "/agent-workspace/human-sessions";

    /** 站内信标题（唯一取值）。 */
    public static final String NOTIFY_TITLE = "新的转人工会话";

    /** 幂等键前缀：`kf-auto-assign:<agentSessionId>`。 */
    public static final String DEDUPE_PREFIX = "kf-auto-assign:";

    /** 与 {@code AgentSessionService#assignSession} 的兜底同值（列值 null 时）。 */
    static final int DEFAULT_MAX_CONCURRENT = 5;

    private final AgentEmployeeMapper agentEmployeeMapper;
    private final AgentSessionMapper agentSessionMapper;
    private final CustomerProfileMapper customerProfileMapper;
    private final AgentSessionService agentSessionService;
    private final NotificationService notificationService;

    /**
     * 给一条**待接待**会话找在线坐席：找到 ⇒ 分配 + 站内信；找不到 ⇒ 什么都不做。
     *
     * <p>幂等性由 {@code assignSession} 自己保证（{@code markAssignedIfWaiting} 按影响行数判归属）：
     * 会话已被别人接走时它会抛冲突，这里 catch 掉 ⇒ 不会重复通知。</p>
     *
     * @return 被分配的坐席；未分配（无人在线 / 满额 / 被抢先 / 分配异常）⇒ {@code null}
     */
    public AgentEmployee assignToOnlineSeat(AgentSession session) {
        if (session == null || !StringUtils.hasText(session.getId())) {
            return null;
        }
        Long tenantId = session.getTenantId();
        AgentEmployee seat = pickOwner(session, tenantId);
        if (seat == null) {
            seat = pickSeat(tenantId);
        }
        if (seat == null) {
            log.info("[kf-auto-assign] 没有可接的在线坐席，会话保持待接待 session={}", session.getId());
            return null;
        }
        try {
            agentSessionService.assignSession(session.getId(), seat.getId());
        } catch (RuntimeException e) {
            // 并发抢单 / 额度边缘 / 状态已变都落这里：留痕即可，绝不把异常抛回转人工主流程
            log.warn("[kf-auto-assign] 自动分配失败，会话保持待接待 session={} seat={} reason={}",
                    session.getId(), seat.getId(), e.getMessage());
            return null;
        }
        notifySeat(session, seat);
        log.info("[kf-auto-assign] 转人工已自动分配 session={} seat={} seatName={}",
                session.getId(), seat.getId(), seat.getName());
        return seat;
    }

    /**
     * 客户负责人优先（既有口径见 {@code KfCustomerBindingService#routeToOwner} / 用例 KF-057）：
     * 负责人**在线且未满额**才接手 —— 离线/满额/没有负责人 ⇒ 返回 null，回落负载分配。
     */
    AgentEmployee pickOwner(AgentSession session, Long tenantId) {
        if (!StringUtils.hasText(session.getCustomerId())) {
            return null;
        }
        CustomerProfile profile = customerProfileMapper.selectById(session.getCustomerId());
        if (profile == null || !tenantId.equals(profile.getTenantId())
                || !StringUtils.hasText(profile.getOwnerUserId())) {
            return null;
        }
        AgentEmployee owner = agentEmployeeMapper.selectOne(new LambdaQueryWrapper<AgentEmployee>()
                .eq(AgentEmployee::getTenantId, tenantId)
                .eq(AgentEmployee::getUserId, profile.getOwnerUserId())
                .last("LIMIT 1"));
        if (owner == null || !AgentEmployee.STATUS_ONLINE.equals(owner.getStatus())) {
            return null;
        }
        return hasCapacity(owner, tenantId) ? owner : null;
    }

    /** 该坐席还能不能再接一条（进行中会话数 &lt; 上限）。 */
    boolean hasCapacity(AgentEmployee employee, Long tenantId) {
        if (employee == null || !StringUtils.hasText(employee.getId())) {
            return false;
        }
        int max = employee.getMaxConcurrentSessions() == null
                ? DEFAULT_MAX_CONCURRENT : employee.getMaxConcurrentSessions();
        return agentSessionMapper.countActiveSessions(employee.getId(), tenantId) < max;
    }

    /** 负载最低的在线坐席（满额跳过）；没有可接的 ⇒ {@code null}。 */
    AgentEmployee pickSeat(Long tenantId) {
        if (tenantId == null) {
            return null;
        }
        List<AgentEmployee> online = agentEmployeeMapper.selectList(new LambdaQueryWrapper<AgentEmployee>()
                .eq(AgentEmployee::getTenantId, tenantId)
                .eq(AgentEmployee::getStatus, AgentEmployee.STATUS_ONLINE)
                .orderByAsc(AgentEmployee::getUpdatedAt)
                .orderByAsc(AgentEmployee::getId));
        if (online == null || online.isEmpty()) {
            return null;
        }
        AgentEmployee best = null;
        int bestLoad = Integer.MAX_VALUE;
        for (AgentEmployee employee : online) {
            if (employee == null || !StringUtils.hasText(employee.getId())) {
                continue;
            }
            int active = agentSessionMapper.countActiveSessions(employee.getId(), tenantId);
            int max = employee.getMaxConcurrentSessions() == null
                    ? DEFAULT_MAX_CONCURRENT : employee.getMaxConcurrentSessions();
            if (active >= max) {
                continue;
            }
            if (active < bestLoad) {
                best = employee;
                bestLoad = active;
            }
        }
        return best;
    }

    /** 站内信（fail-soft：失败只留痕，分配已生效不回滚）。 */
    private void notifySeat(AgentSession session, AgentEmployee seat) {
        if (!StringUtils.hasText(seat.getUserId())) {
            // 坐席没有绑定登录用户 ⇒ 收件人不存在；分配仍有效（工作台里能看到），但不伪造一条通知
            log.warn("[kf-auto-assign] 坐席没有 user_id，跳过站内信（分配已生效）session={} seat={}",
                    session.getId(), seat.getId());
            return;
        }
        try {
            CreateNotificationRequest request = new CreateNotificationRequest();
            request.setRecipientId(seat.getUserId());
            request.setRecipientType("user");
            request.setChannel("internal");
            request.setTitle(NOTIFY_TITLE);
            request.setContent(contentOf(session));
            request.setTargetPath(WORKBENCH_PATH);
            notificationService.createNotification(
                    session.getTenantId(), request, DEDUPE_PREFIX + session.getId());
        } catch (RuntimeException e) {
            log.warn("[kf-auto-assign] 站内信发送失败（分配已生效，不回滚）session={} seat={} reason={}",
                    session.getId(), seat.getId(), e.getMessage());
        }
    }

    /** 通知正文：说明「为什么分给你」+ 去哪儿看。转人工原因缺失时落人话兜底。 */
    static String contentOf(AgentSession session) {
        String reason = StringUtils.hasText(session.getReason()) ? session.getReason() : "客户请求转人工";
        return "顾客请求转人工，已自动分配给你（" + reason + "）。请到「在线接待」查看并回复。";
    }
}
