package com.migao.admin.security;

import com.migao.admin.service.AuditLogService;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 认证域审计写入（安全基线 P1-1）。
 *
 * <p><b>病灶</b>：读侧 {@code GET /api/admin/settings/login-logs}（按 {@code action='login'} 过滤）
 * 早就存在，而全仓**没有任何一处写入它** ⇒ 页面恒空。登录成功 / 失败（含爆破尝试）/ 登出
 * 全部没有结构化留痕，出事无法回答「谁在何时从哪个 IP 登录或被拒」。</p>
 *
 * <p><b>三条不变量</b>：</p>
 * <ol>
 *   <li><b>不阻断业务</b>：审计写失败只记 error + 计数器 {@link #WRITE_FAILED_METRIC}；
 *       绝不让「审计库写不进去」变成「用户登不进来」。</li>
 *   <li><b>失败也要可见</b>：静默丢审计比不记更危险 ⇒ 计数器 + error 日志是硬要求。</li>
 *   <li><b>不落敏感数据</b>：密码 / 验证码 / token 永不进本类；手机号形态的标识一律脱敏后落库
 *       （{@link #maskPhoneLike}），审计表本身不得成为新的 PII 泄露源。</li>
 * </ol>
 *
 * <p><b>为什么用 {@code REQUIRES_NEW}</b>：登录失败路径是在 {@code @Transactional} 方法里
 * {@code throw} 出去的 —— 若审计加入外层事务，异常回滚会把「这次失败」一起抹掉，
 * 于是**恰好最需要留痕的路径一条都留不下来**。新事务独立提交，外层回滚不影响它。</p>
 *
 * <p><b>不可归因的失败</b>（企业编码不存在 / 手机号无账号 / 平台管理员 {@code tenantId=-1}）：
 * {@code audit_logs.tenant_id NOT NULL REFERENCES tenants(id)} ⇒ 没有租户行可写，落不了库。
 * 这类走 {@link #unattributed}：只记 WARN + 指标 {@link #UNATTRIBUTED_METRIC}，**不假装已审计**。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class AuthAuditLogger {

    /** 审计写失败读数（静默丢失 = 缺陷，必须可告警）。 */
    public static final String WRITE_FAILED_METRIC = "migao.auth.audit_write_failed";

    /** 无法归因到租户、因而未落 audit_logs 的登录事件读数。 */
    public static final String UNATTRIBUTED_METRIC = "migao.auth.audit_unattributed";

    /** 独立手机号（前后不得再是数字，避免吃掉订单号/长数字串）。与 C 端脱敏口径同源。 */
    private static final Pattern PHONE_LIKE = Pattern.compile("(?<!\\d)1[3-9]\\d{9}(?!\\d)");

    private final AuditLogService auditLogService;
    private final MeterRegistry meterRegistry;

    /** 登录成功。 */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void loginSucceeded(Long tenantId, String userId, String userName, String method) {
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("method", method);
        write(tenantId, userId, userName, AuthAuditActions.LOGIN, details);
    }

    /** 登录失败（失败原因 = {@code reason}，只进审计，不对外泄露）。 */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void loginFailed(Long tenantId, String attemptedIdentity, String method, String reason) {
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("method", method);
        details.put("reason", reason);
        write(tenantId, attemptedIdentity, null, AuthAuditActions.LOGIN_FAILED, details);
    }

    /** 登出。 */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void logout(Long tenantId, String userId, String userName) {
        write(tenantId, userId, userName, AuthAuditActions.LOGOUT, Map.of());
    }

    /**
     * 无法归因到租户的认证事件：**不落 audit_logs**，只留 WARN + 指标。
     *
     * <p>调用方必须真的走这条（而不是静默跳过）—— 否则「没有审计」和「审计没写」长得一样。</p>
     */
    public void unattributed(String method, String reason) {
        meterRegistry.counter(UNATTRIBUTED_METRIC, "method", method, "reason", reason).increment();
        log.warn("认证事件无法归因到租户，未落 audit_logs: method={}, reason={}", method, reason);
    }

    private void write(Long tenantId, String userId, String userName, String action,
                       Map<String, Object> details) {
        if (tenantId == null) {
            // 调用方应当走 unattributed；这里兜底成读数，绝不静默丢
            meterRegistry.counter(UNATTRIBUTED_METRIC, "method", "-", "reason", "null_tenant").increment();
            log.warn("审计写入缺少 tenantId，已跳过: action={}", action);
            return;
        }
        try {
            auditLogService.recordLog(
                    tenantId,
                    maskPhoneLike(userId),
                    userName,
                    action,
                    AuthAuditActions.RESOURCE_TYPE,
                    null,
                    null,
                    null,
                    details,
                    ClientIpResolver.resolve(),
                    ClientIpResolver.userAgent());
        } catch (Exception e) {
            meterRegistry.counter(WRITE_FAILED_METRIC, "action", action).increment();
            log.error("写入认证审计失败（已降级为不阻断业务）: action={}, tenantId={}", action, tenantId, e);
        }
    }

    /** 手机号形态的标识脱敏为 {@code 138****8000}；其它形态原样返回。 */
    static String maskPhoneLike(String value) {
        if (value == null) {
            return null;
        }
        return PHONE_LIKE.matcher(value)
                .replaceAll(match -> match.group().substring(0, 3) + "****" + match.group().substring(7));
    }
}
