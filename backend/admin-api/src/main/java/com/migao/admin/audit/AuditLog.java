package com.migao.admin.audit;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * 写端点审计声明（安全基线 P1-2，issue #9598）。
 *
 * <p><b>为什么要有注解</b>：审计此前靠各 Service 手写 {@code auditLogService.recordLog(...)}——
 * 全仓 248 个写端点只有 5 处调用，新加接口时**没有任何东西会提醒你漏了审计**。注解把「要不要留痕」
 * 从「记得写」变成「声明式 + 机械可查」：漏标注由
 * {@code tests/unit_ci_workflows/test_audit_log_coverage.py} 判红。</p>
 *
 * <p><b>用法</b>：标在 Controller 的写端点方法上（{@code @PostMapping} / {@code @PutMapping} /
 * {@code @DeleteMapping} / {@code @PatchMapping}）。切面 {@link AuditLogAspect} 负责落库，业务代码零侵入。</p>
 *
 * <p><b>会被记录什么</b>：操作人 / 租户（来自 {@code SecurityContext}）、动作、资源类型、脱敏后的入参、
 * 成功与否、耗时、失败原因、IP / UA。**不会**记录密码 / 验证码 / token / secret / pin（按参数名打码）。</p>
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface AuditLog {

    /** 动作**动词**（与 issue #4071 的 `audit_logs.action` 口径一致）：create / update / delete / toggle_status… */
    String action();

    /** 资源类型：employee / worker / product / order / role …（落 `audit_logs.resource_type`）。 */
    String resourceType();
}
