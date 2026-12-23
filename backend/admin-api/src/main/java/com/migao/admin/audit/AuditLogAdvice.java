package com.migao.admin.audit;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.security.ClientIpResolver;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.AuditLogService;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * {@link AuditLog} 的落库切面（安全基线 P1-2，issue #9598）。
 *
 * <p><b>三条不变量</b>：</p>
 * <ol>
 *   <li><b>成功与失败都留痕</b>：失败路径往往才是要查的那条（谁试图删了什么却失败了）。
 *       异常原样抛出，业务语义不变。</li>
 *   <li><b>绝不阻断业务</b>：审计写库失败只记 error + 指标 {@link #WRITE_FAILED_METRIC}。</li>
 *   <li><b>不落敏感数据</b>：按**参数名**打码（password / pin / code / token / secret / credential），
 *       PII 再按正则打码，整体超过 {@link #PAYLOAD_MAX_CHARS} 字符即记为「已截断」。</li>
 * </ol>
 *
 * <p><b>没有认证上下文就跳过</b>：`audit_logs.tenant_id` 非空且有外键 ⇒ 匿名 / 平台管理员（tenantId=-1）
 * 没有可写的行，切面直接跳过（不伪造租户，也不写 0）。这类端点应由调用方显式审计。</p>
 *
 * <p><b>事务边界（别在这里加 {@code @Transactional}）</b>：切面在 Controller 方法**外层**，
 * 业务事务（Service 上的 {@code @Transactional}）在 {@code joinPoint.proceed()} 返回 / 抛出时**已经结束**
 * ⇒ 审计写是独立自动提交，天然不随业务回滚，也不会延长业务事务。
 * 加注解不但没用（{@code this.write(...)} 是自调用、代理不生效），还会让人误以为有隔离。</p>
 */
@Slf4j
@Aspect
@Component
@RequiredArgsConstructor
public class AuditLogAdvice {

    /** 审计写失败读数（静默丢审计 = 缺陷，必须可告警）。 */
    public static final String WRITE_FAILED_METRIC = "migao.audit.aspect_write_failed";

    /** 入参快照的字符上限；超限记「已截断」，不把整份请求体塞进审计表。 */
    public static final int PAYLOAD_MAX_CHARS = 4000;

    /** 单个字符串参数的字符上限（防超长文本）。 */
    private static final int VALUE_MAX_CHARS = 500;

    /** 按参数名识别敏感字段（小写比较）。 */
    private static final Set<String> SENSITIVE_KEYS = Set.of(
            "password", "oldpassword", "newpassword", "confirmpassword",
            "pin", "code", "verifycode", "smscode",
            "token", "accesstoken", "refreshtoken", "authorization",
            "secret", "credential", "privatekey");

    /** 独立手机号 / 邮箱（与 C 端脱敏口径同源；数字边界避免吃掉订单号）。 */
    private static final Pattern PHONE = Pattern.compile("(?<!\\d)1[3-9]\\d{9}(?!\\d)");
    private static final Pattern EMAIL = Pattern.compile("[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}");

    /** JSON 级敏感键（DTO 字段路径）：Map 分支按 key 打码，DTO 分支只能按 JSON 键名打码。 */
    private static final Pattern JSON_SECRET = Pattern.compile(
            "(\"(?:password|oldpassword|newpassword|confirmpassword|pin|code|verifycode|smscode|"
                    + "token|accesstoken|refreshtoken|authorization|secret|credential|privatekey)\"\\s*:\\s*)\"[^\"]*\"",
            Pattern.CASE_INSENSITIVE);

    private final AuditLogService auditLogService;
    private final MeterRegistry meterRegistry;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Around("@annotation(com.migao.admin.audit.AuditLog) && @annotation(auditLog)")
    public Object around(ProceedingJoinPoint joinPoint, AuditLog auditLog) throws Throwable {
        Object[] args = joinPoint.getArgs();
        long startedAt = System.nanoTime();
        try {
            Object result = joinPoint.proceed();
            write(joinPoint, auditLog, args, null, startedAt);
            return result;
        } catch (Throwable error) {
            write(joinPoint, auditLog, args, error, startedAt);
            throw error;
        }
    }

    void write(ProceedingJoinPoint joinPoint, AuditLog auditLog, Object[] args,
                      Throwable error, long startedAt) {
        SecurityUser operator = currentOperator();
        if (operator == null || operator.getTenantId() == null || operator.getTenantId() <= 0) {
            // 匿名 / 平台管理员（tenantId=-1）没有可写的租户行 ⇒ 跳过，不伪造
            return;
        }
        try {
            Map<String, Object> details = new LinkedHashMap<>();
            details.put("args", sanitizeArgs(args));
            details.put("success", error == null);
            details.put("durationMs", (System.nanoTime() - startedAt) / 1_000_000L);
            if (error != null) {
                details.put("error", truncate(error.getClass().getSimpleName() + ": " + error.getMessage()));
            }

            auditLogService.recordLog(
                    operator.getTenantId(),
                    operator.getUserId(),
                    operator.getDisplayName(),
                    auditLog.action(),
                    auditLog.resourceType(),
                    null,
                    null,
                    joinPoint.getSignature() == null ? null : joinPoint.getSignature().toShortString(),
                    trimPayload(details),
                    ClientIpResolver.resolve(),
                    ClientIpResolver.userAgent());
        } catch (Exception e) {
            meterRegistry.counter(WRITE_FAILED_METRIC, "action", auditLog.action()).increment();
            log.error("写入审计失败（已降级为不阻断业务）: action={}, resourceType={}",
                    auditLog.action(), auditLog.resourceType(), e);
        }
    }

    private SecurityUser currentOperator() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !authentication.isAuthenticated()) {
            return null;
        }
        return authentication.getPrincipal() instanceof SecurityUser user ? user : null;
    }

    /** 入参 → 可序列化、已脱敏的快照。 */
    private Object sanitizeArgs(Object[] args) {
        if (args == null || args.length == 0) {
            return List.of();
        }
        List<Object> safe = new ArrayList<>(args.length);
        for (Object arg : args) {
            safe.add(sanitizeValue(arg, 0));
        }
        return safe;
    }

    @SuppressWarnings("unchecked")
    private Object sanitizeValue(Object value, int depth) {
        if (value == null) {
            return null;
        }
        if (value instanceof ServletRequest || value instanceof ServletResponse
                || value instanceof InputStream || value instanceof byte[]) {
            return "<omitted>";
        }
        if (value instanceof String text) {
            return truncate(maskPii(text));
        }
        if (value instanceof Number || value instanceof Boolean || value instanceof Enum<?>) {
            return value;
        }
        if (depth >= 3) {
            return "<nested>";
        }
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> copy = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                String key = String.valueOf(entry.getKey());
                copy.put(key, isSensitiveKey(key) ? "***" : sanitizeValue(entry.getValue(), depth + 1));
            }
            return copy;
        }
        if (value instanceof Collection<?> collection) {
            List<Object> copy = new ArrayList<>(collection.size());
            for (Object item : collection) {
                copy.add(sanitizeValue(item, depth + 1));
            }
            return copy;
        }
        if (value.getClass().isArray()) {
            Object[] array = (Object[]) value;
            List<Object> copy = new ArrayList<>(array.length);
            for (Object item : array) {
                copy.add(sanitizeValue(item, depth + 1));
            }
            return copy;
        }
        // 其它 DTO：先 Jackson 序列化，再按**键名**做 JSON 级打码 —— DTO 里的 password 字段
        // 不走 Map 分支，只做 PII 打码会把明文写进审计（issue #9608 的实测缺陷）。
        try {
            return truncate(maskJsonSecrets(maskPii(objectMapper.writeValueAsString(value))));
        } catch (Exception e) {
            return truncate(maskPii(String.valueOf(value)));
        }
    }

    /** 整体快照超过上限 ⇒ 丢弃明细，只留长度与截断标记（保证不把整份请求体塞进审计表）。 */
    private Map<String, Object> trimPayload(Map<String, Object> details) {
        try {
            String json = objectMapper.writeValueAsString(details.get("args"));
            if (json.length() > PAYLOAD_MAX_CHARS) {
                details.put("args", "<truncated:" + json.length() + "chars>");
            }
        } catch (Exception ignored) {
            details.put("args", "<unserializable>");
        }
        return details;
    }

    private static boolean isSensitiveKey(String key) {
        return SENSITIVE_KEYS.contains(key.toLowerCase(Locale.ROOT).replace("_", ""));
    }

    /** 把 JSON 里敏感键的字符串值替换成 `***`（保留键名，便于审计看清「哪个字段被改」）。 */
    private static String maskJsonSecrets(String json) {
        return JSON_SECRET.matcher(json).replaceAll("$1\"***\"");
    }

    private static String maskPii(String text) {
        String masked = PHONE.matcher(text)
                .replaceAll(match -> match.group().substring(0, 3) + "****" + match.group().substring(7));
        return EMAIL.matcher(masked).replaceAll(match -> "***@" + match.group().split("@")[1]);
    }

    private static String truncate(String value) {
        if (value == null) {
            return null;
        }
        return value.length() <= VALUE_MAX_CHARS ? value : value.substring(0, VALUE_MAX_CHARS) + "…";
    }
}
