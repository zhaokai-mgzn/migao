package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.dto.AgentSeatView;
import com.migao.admin.entity.AgentEmployee;
import com.migao.admin.entity.User;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.AgentEmployeeMapper;
import com.migao.admin.mapper.AgentSessionMapper;
import com.migao.admin.mapper.UserMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.util.List;
import java.util.Objects;
import java.util.Set;

/**
 * 工作台坐席（issue #9567）。
 *
 * <p><b>为什么是「懒开通」而不是先做一套客服员工管理页</b>：门店通常 1~3 个客服，
 * 而 {@code agent_employees} 此前**没有任何写入路径** ⇒ 分配/监控/接待人全是死字段。
 * 产品的真实语义是「有接待权限的员工 = 坐席」，因此首次进入工作台时按
 * {@code (tenant_id, user_id)} 建一行即可；要独立管理（排班/技能组）时再加后台，不提前建设。</p>
 *
 * <p><b>唯一性</b>：迁移 {@code V223__agent_employee_unique_user.sql} 上部分唯一索引；
 * 并发首访撞索引时回读已有行（不把「两个人同时点进来」变成 500）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AgentSeatService {

    /** 与 {@code agent_employees.status} 的 CHECK 口径一致（online 才参与接单）。 */
    static final Set<String> VALID_STATUSES = Set.of(
            AgentEmployee.STATUS_ONLINE, AgentEmployee.STATUS_BUSY, AgentEmployee.STATUS_OFFLINE);
    private static final int DEFAULT_MAX_CONCURRENT = 5;
    private static final int MAX_SEATS = 50;

    private final AgentEmployeeMapper agentEmployeeMapper;
    private final AgentSessionMapper agentSessionMapper;
    private final UserMapper userMapper;

    /** 取当前登录人的坐席；没有就按需开通（status=online）。 */
    @Transactional
    public AgentSeatView ensureSeat(Long tenantId, String userId, String fallbackName) {
        if (tenantId == null || !StringUtils.hasText(userId)) {
            throw BusinessException.validationError("缺少登录身份，无法确定坐席");
        }
        AgentEmployee seat = findSeat(tenantId, userId);
        if (seat == null) {
            seat = createSeat(tenantId, userId, fallbackName);
        }
        return toView(seat, tenantId);
    }

    /** 切换值班状态（online / busy / offline）。 */
    @Transactional
    public AgentSeatView updateStatus(Long tenantId, String userId, String fallbackName, String status) {
        String normalized = status == null ? "" : status.trim().toLowerCase();
        if (!VALID_STATUSES.contains(normalized)) {
            throw BusinessException.validationError(
                    "无效的值班状态: " + status + "，合法值: online/busy/offline");
        }
        AgentSeatView seat = ensureSeat(tenantId, userId, fallbackName);
        AgentEmployee update = new AgentEmployee();
        update.setId(seat.getId());
        update.setStatus(normalized);
        agentEmployeeMapper.updateById(update);
        log.info("[agent-seat] 值班状态变更 tenant={} seat={} status={}", tenantId, seat.getId(), normalized);
        seat.setStatus(normalized);
        return seat;
    }

    /** 本租户的坐席列表（转接用；按创建时间升序，最多 50 个）。 */
    public List<AgentSeatView> listSeats(Long tenantId) {
        if (tenantId == null) {
            return List.of();
        }
        return agentEmployeeMapper.selectList(new LambdaQueryWrapper<AgentEmployee>()
                        .eq(AgentEmployee::getTenantId, tenantId)
                        .orderByAsc(AgentEmployee::getCreatedAt)
                        .last("LIMIT " + MAX_SEATS))
                .stream()
                .map(seat -> toView(seat, tenantId))
                .toList();
    }

    private AgentEmployee findSeat(Long tenantId, String userId) {
        return agentEmployeeMapper.selectOne(new LambdaQueryWrapper<AgentEmployee>()
                .eq(AgentEmployee::getTenantId, tenantId)
                .eq(AgentEmployee::getUserId, userId)
                .orderByAsc(AgentEmployee::getCreatedAt)
                .last("LIMIT 1"));
    }

    private AgentEmployee createSeat(Long tenantId, String userId, String fallbackName) {
        AgentEmployee seat = AgentEmployee.builder()
                .tenantId(tenantId)
                .userId(userId)
                .name(displayName(userMapper.selectById(userId), fallbackName))
                .status(AgentEmployee.STATUS_ONLINE)
                .maxConcurrentSessions(DEFAULT_MAX_CONCURRENT)
                .build();
        try {
            agentEmployeeMapper.insert(seat);
            log.info("[agent-seat] 首次进入工作台，开通坐席 tenant={} seat={} user={}",
                    tenantId, seat.getId(), userId);
            return seat;
        } catch (DuplicateKeyException e) {
            AgentEmployee existing = findSeat(tenantId, userId);
            if (existing != null) {
                return existing;
            }
            throw e;
        }
    }

    private AgentSeatView toView(AgentEmployee seat, Long tenantId) {
        Integer active = Objects.requireNonNullElse(
                agentSessionMapper.countActiveSessions(seat.getId(), tenantId), 0);
        return AgentSeatView.builder()
                .id(seat.getId())
                .name(seat.getName())
                .status(seat.getStatus())
                .activeCount(active)
                .maxConcurrent(seat.getMaxConcurrentSessions() == null
                        ? DEFAULT_MAX_CONCURRENT : seat.getMaxConcurrentSessions())
                .build();
    }

    /**
     * 坐席显示名：昵称优先；没有昵称取手机号尾号（**不把整串手机号上屏**）。
     * 兜底名是登录名（手机号），同样只取尾号。
     */
    private static String displayName(User user, String fallbackName) {
        if (user != null && StringUtils.hasText(user.getNickname())) {
            return user.getNickname().trim();
        }
        String phone = user != null ? user.getPhone() : null;
        if (!StringUtils.hasText(phone)) {
            phone = fallbackName;
        }
        if (StringUtils.hasText(phone) && phone.length() >= 4) {
            return "客服 " + phone.substring(phone.length() - 4);
        }
        return "客服";
    }
}