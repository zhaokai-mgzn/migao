// case_ids: API-001, CU-006
package com.migao.admin.audit;

import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.AuditLogService;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.Signature;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * {@code @AuditLog} 切面（安全基线 P1-2，issue #9598）。
 *
 * <p>红证形态（删任一实现即红）：</p>
 * <ul>
 *   <li>只在成功路径写 ⇒ 第二条（失败留痕）红；</li>
 *   <li>不去掉敏感字段 ⇒ 第一条断言 {@code password="***"} 红；</li>
 *   <li>把 try/catch 去掉 ⇒ 第五条（审计库抖动不影响业务）红；</li>
 *   <li>没有认证上下文时伪造租户 ⇒ 第三条红。</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("@AuditLog 切面：成功/失败都留痕，且不阻断业务")
class AuditLogAdviceTest {

    @Mock
    private AuditLogService auditLogService;

    private SimpleMeterRegistry meterRegistry;
    private AuditLogAdvice aspect;
    private AuditLog annotation;

    /** DTO 样机（非 Map 入参）：Jackson 会按 getter 序列化出 oldPassword / newPassword。 */
    public static class Credentials {
        private final String oldPassword;
        private final String newPassword;

        public Credentials(String oldPassword, String newPassword) {
            this.oldPassword = oldPassword;
            this.newPassword = newPassword;
        }

        public String getOldPassword() {
            return oldPassword;
        }

        public String getNewPassword() {
            return newPassword;
        }
    }

    /** 注解样机：只为拿到一个真实的 {@link AuditLog} 实例。 */
    static class Sample {
        @AuditLog(action = "create", resourceType = "employee")
        public String create(Map<String, Object> body) {
            return "ok";
        }
    }

    @BeforeEach
    void setUp() throws Exception {
        meterRegistry = new SimpleMeterRegistry();
        aspect = new AuditLogAdvice(auditLogService, meterRegistry);
        annotation = Sample.class.getMethod("create", Map.class).getAnnotation(AuditLog.class);
        authenticateAs(1L);
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    private void authenticateAs(Long tenantId) {
        SecurityUser user = new SecurityUser("user-1", tenantId, "13800138000",
                List.of("admin"), List.of());
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(user, null, user.getAuthorities()));
    }

    private ProceedingJoinPoint joinPoint(Object[] args) {
        ProceedingJoinPoint joinPoint = mock(ProceedingJoinPoint.class);
        // lenient：无认证上下文的用例会提前返回、用不到 signature（不是缺陷，是分支差异）
        Signature signature = mock(Signature.class);
        lenient().when(signature.toShortString()).thenReturn("Sample.create(..)");
        lenient().when(joinPoint.getSignature()).thenReturn(signature);
        when(joinPoint.getArgs()).thenReturn(args);
        return joinPoint;
    }

    @Test
    @DisplayName("成功 ⇒ action/resourceType 落库，密码打码、手机号脱敏")
    @SuppressWarnings("unchecked")
    void success_writesSanitizedPayload() throws Throwable {
        ProceedingJoinPoint joinPoint = joinPoint(new Object[]{
                Map.of("name", "张三", "phone", "13800138000", "password", "s3cret")});
        doReturn("ok").when(joinPoint).proceed();

        assertThat(aspect.around(joinPoint, annotation)).isEqualTo("ok");

        ArgumentCaptor<Object> details = ArgumentCaptor.forClass(Object.class);
        verify(auditLogService).recordLog(
                eq(1L), eq("user-1"), eq("13800138000"), eq("create"), eq("employee"),
                any(), any(), any(), details.capture(), any(), any());

        String payload = String.valueOf(details.getValue());
        assertThat(payload).doesNotContain("s3cret");
        assertThat(payload).contains("138****8000").doesNotContain("13800138000");
    }

    @Test
    @DisplayName("失败 ⇒ 也写一条（success=false + error），异常原样抛给调用方")
    @SuppressWarnings("unchecked")
    void failure_isAuditedAndRethrown() throws Throwable {
        ProceedingJoinPoint joinPoint = joinPoint(new Object[]{Map.of("id", "u-1")});
        doThrow(new IllegalStateException("boom")).when(joinPoint).proceed();

        assertThatThrownBy(() -> aspect.around(joinPoint, annotation))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("boom");

        ArgumentCaptor<Object> details = ArgumentCaptor.forClass(Object.class);
        verify(auditLogService).recordLog(
                any(), any(), any(), eq("create"), eq("employee"),
                any(), any(), any(), details.capture(), any(), any());
        assertThat(String.valueOf(details.getValue())).contains("success=false").contains("IllegalStateException");
    }

    @Test
    @DisplayName("DTO 入参（非 Map）同样按键名打码：改密请求的新旧密码不进审计")
    void dtoArguments_areMaskedByJsonKey() throws Throwable {
        ProceedingJoinPoint joinPoint = joinPoint(new Object[]{new Credentials("old-pass-1", "new-pass-1")});
        doReturn("ok").when(joinPoint).proceed();

        aspect.around(joinPoint, annotation);

        ArgumentCaptor<Object> details = ArgumentCaptor.forClass(Object.class);
        verify(auditLogService).recordLog(
                any(), any(), any(), any(), any(), any(), any(), any(), details.capture(), any(), any());
        String payload = String.valueOf(details.getValue());
        assertThat(payload)
                .doesNotContain("old-pass-1")
                .doesNotContain("new-pass-1")
                .contains("***");
    }

    @Test
    @DisplayName("无认证上下文 ⇒ 不写审计，也不抛（匿名端点不伪造租户）")
    void withoutAuthentication_skipsInsteadOfFakingTenant() throws Throwable {
        SecurityContextHolder.clearContext();
        ProceedingJoinPoint joinPoint = joinPoint(new Object[]{});
        doReturn("ok").when(joinPoint).proceed();

        aspect.around(joinPoint, annotation);

        verify(auditLogService, never()).recordLog(
                any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("平台管理员（tenantId=-1）⇒ 跳过（audit_logs 没有 -1 这个租户行）")
    void platformAdmin_isSkipped() throws Throwable {
        authenticateAs(-1L);
        ProceedingJoinPoint joinPoint = joinPoint(new Object[]{});
        doReturn("ok").when(joinPoint).proceed();

        aspect.around(joinPoint, annotation);

        verify(auditLogService, never()).recordLog(
                any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("审计写库抛异常 ⇒ 业务返回值不受影响，但计数器 +1（不静默丢）")
    void auditFailure_doesNotBreakBusinessButIsCounted() throws Throwable {
        ProceedingJoinPoint joinPoint = joinPoint(new Object[]{});
        doReturn("ok").when(joinPoint).proceed();
        doThrow(new IllegalStateException("db down")).when(auditLogService)
                .recordLog(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any());

        assertThatCode(() -> assertThat(aspect.around(joinPoint, annotation)).isEqualTo("ok"))
                .doesNotThrowAnyException();
        assertThat(meterRegistry.counter(AuditLogAdvice.WRITE_FAILED_METRIC, "action", "create").count())
                .isEqualTo(1.0);
    }
}
