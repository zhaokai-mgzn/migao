package com.migao.admin.service;

import com.migao.admin.dto.PageResponse;
import com.migao.admin.entity.AuditLog;
import com.migao.admin.security.AuthAuditActions;
import com.migao.admin.mapper.AuditLogMapper;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.time.OffsetDateTime;

/**
 * 审计日志服务类
 * 记录和查询系统操作审计日志
 *
 * TODO: 提供 AOP 注解方式记录日志（如 @AuditLog 注解）
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AuditLogService extends ServiceImpl<AuditLogMapper, AuditLog> {

    private final AuditLogMapper auditLogMapper;

    /**
     * 记录审计日志
     *
     * @param tenantId     租户ID
     * @param userId       操作人ID
     * @param userName     操作人名称
     * @param action       动作**动词**（create/update/delete/login/logout/assign/confirm_payment等；
     *                     issue #4071 裁定 ①：**不含工具名**）
     * @param resourceType 资源类型（product/order/ticket/ai_config/employee/agent_tool等）
     * @param toolName     AI 工具名（仅 resourceType=agent_tool 有值；人工审计传 null）
     * @param resourceId   资源ID
     * @param resourceName 资源名称
     * @param details      操作详情
     * @param ipAddress    IP地址
     * @param userAgent    User-Agent
     */
    public void recordLog(Long tenantId, String userId, String userName,
                          String action, String resourceType, String toolName, String resourceId,
                          String resourceName, Object details,
                          String ipAddress, String userAgent) {
        AuditLog auditLog = AuditLog.builder()
                .tenantId(tenantId)
                .userId(userId)
                .userName(userName)
                .action(action)
                .resourceType(resourceType)
                .toolName(toolName)
                .resourceId(resourceId)
                .resourceName(resourceName)
                .actionDetails(details)
                .ipAddress(ipAddress)
                .userAgent(userAgent)
                .build();

        auditLogMapper.insert(auditLog);
        log.debug("记录审计日志: action={}, resourceType={}, toolName={}, resourceId={}",
                action, resourceType, toolName, resourceId);
    }

    /**
     * 异步记录审计日志（不阻塞主业务流程）
     */
    @Async
    public void recordLogAsync(Long tenantId, String userId, String userName,
                               String action, String resourceType, String toolName, String resourceId,
                               String resourceName, Object details,
                               String ipAddress, String userAgent) {
        try {
            recordLog(tenantId, userId, userName, action, resourceType, toolName,
                    resourceId, resourceName, details, ipAddress, userAgent);
        } catch (Exception e) {
            log.error("异步记录审计日志失败: action={}, resourceType={}, resourceId={}",
                    action, resourceType, resourceId, e);
        }
    }

    /**
     * 记录简化的审计日志（无IP和UA信息）
     *
     * @param tenantId     租户ID
     * @param userId       操作人ID
     * @param userName     操作人名称
     * @param action       动作**动词**
     * @param resourceType 资源类型
     * @param toolName     AI 工具名（人工审计传 null）
     * @param resourceId   资源ID
     * @param resourceName 资源名称
     */
    public void recordLog(Long tenantId, String userId, String userName,
                          String action, String resourceType, String toolName,
                          String resourceId, String resourceName) {
        recordLog(tenantId, userId, userName, action, resourceType, toolName,
                resourceId, resourceName, null, null, null);
    }

    /**
     * 分页查询审计日志
     *
     * @param page         页码
     * @param size         每页大小
     * @param action       操作类型筛选
     * @param resourceType 资源类型筛选
     * @param userId       操作人ID筛选
     * @param startTime    开始时间
     * @param endTime      结束时间
     * @param tenantId     租户ID
     * @return 分页响应
     */
    public PageResponse<AuditLog> getAuditLogPage(long page, long size,
                                                   String action, String resourceType,
                                                   String userId, OffsetDateTime startTime,
                                                   OffsetDateTime endTime, Long tenantId) {
        return getAuditLogPage(page, size, action, resourceType, userId, startTime, endTime, tenantId, false);
    }

    /**
     * 分页查询审计日志（支持「只看失败」，issue #9639 的读侧配套）。
     *
     * <p><b>「失败」的两种来源</b>（必须都算，否则筛选会漏掉一半）：</p>
     * <ol>
     *   <li>切面写的业务失败：{@code action_details.success = false}（#9599）；</li>
     *   <li>登录失败：{@code action = login_failed}，{@code AuthAuditLogger} **不写** success 字段。</li>
     * </ol>
     *
     * <p>为什么用 {@code apply} 写 JSONB 谓词：MyBatis-Plus 的 Lambda wrapper 不表达
     * {@code -> >}，而这里两端都是常量（无用户输入拼接）⇒ 无注入面。
     * 索引面：审计表当前按 {@code created_at} 排序走范围扫描，本筛选是过滤而不是主键定位，
     * 数据量上万后若变慢再考虑表达式索引（见 issue #9639 边界）。</p>
     */
    public PageResponse<AuditLog> getAuditLogPage(long page, long size,
                                                   String action, String resourceType,
                                                   String userId, OffsetDateTime startTime,
                                                   OffsetDateTime endTime, Long tenantId,
                                                   boolean failedOnly) {
        LambdaQueryWrapper<AuditLog> wrapper = new LambdaQueryWrapper<>();

        // 操作类型筛选
        if (StringUtils.hasText(action)) {
            wrapper.eq(AuditLog::getAction, action);
        }

        // 资源类型筛选
        if (StringUtils.hasText(resourceType)) {
            wrapper.eq(AuditLog::getResourceType, resourceType);
        }

        // 操作人筛选
        if (StringUtils.hasText(userId)) {
            wrapper.eq(AuditLog::getUserId, userId);
        }

        // 时间范围筛选
        if (startTime != null) {
            wrapper.ge(AuditLog::getCreatedAt, startTime);
        }
        if (endTime != null) {
            wrapper.le(AuditLog::getCreatedAt, endTime);
        }

        // 只看失败（issue #9639）：业务失败（JSONB success=false）+ 登录失败（无 success 字段）
        if (failedOnly) {
            wrapper.and(w -> w.eq(AuditLog::getAction, AuthAuditActions.LOGIN_FAILED)
                    .or()
                    .apply("(action_details ->> 'success') = 'false'"));
        }

        wrapper.orderByDesc(AuditLog::getCreatedAt);

        Page<AuditLog> logPage = new Page<>(page, size);
        Page<AuditLog> resultPage = auditLogMapper.selectPage(logPage, wrapper);

        return PageResponse.of(resultPage.getTotal(), resultPage.getCurrent(),
                resultPage.getSize(), resultPage.getRecords());
    }

    /**
     * 查询指定资源的操作日志
     *
     * @param resourceType 资源类型
     * @param resourceId   资源ID
     * @param page         页码
     * @param size         每页大小
     * @return 分页响应
     */
    public PageResponse<AuditLog> getResourceLogs(String resourceType, String resourceId,
                                                   long page, long size) {
        LambdaQueryWrapper<AuditLog> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(AuditLog::getResourceType, resourceType)
                .eq(AuditLog::getResourceId, resourceId)
                .orderByDesc(AuditLog::getCreatedAt);

        Page<AuditLog> logPage = new Page<>(page, size);
        Page<AuditLog> resultPage = auditLogMapper.selectPage(logPage, wrapper);

        return PageResponse.of(resultPage.getTotal(), resultPage.getCurrent(),
                resultPage.getSize(), resultPage.getRecords());
    }
}
