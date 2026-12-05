// case_ids: AU-001, AU-003, AU-005, AU-011
package com.migao.admin.security;

import com.migao.admin.service.AuditLogService;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/**
 * 认证域审计写入器（安全基线 P1-1，issue #9591）。
 *
 * <p>红证形态（删任一条实现即红）：</p>
 * <ul>
 *   <li>把 {@code loginSucceeded} 的 action 改成非 {@link AuthAuditActions#LOGIN} ⇒ 第一条必红
 *       （这正是「读侧按 login 过滤、写侧不写 login」导致页面恒空的原始病灶）；</li>
 *   <li>去掉 {@link AuthAuditLogger#maskPhoneLike} ⇒ 手机号明文落审计，第二条必红；</li>
 *   <li>去掉 try/catch ⇒ 审计库一抖就登录失败，第四条必红；</li>
 *   <li>去掉 UA 截断 ⇒ 超长 UA 触发列宽错误，第五条必红。</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("认证审计写入（登录/失败/登出）")
class AuthAuditLoggerTest {

    @Mock
    private AuditLogService auditLogService;

    @Spy
    private SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();

    @InjectMocks
    private AuthAuditLogger authAuditLogger;

    private MockHttpServletRequest request;

    @BeforeEach
    void bindRequest() {
        request = new MockHttpServletRequest();
        request.addHeader("X-Real-IP", "203.0.113.7");
        request.addHeader("User-Agent", "Mozilla/5.0 (Macintosh)");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    @AfterEach
    void unbindRequest() {
        RequestContextHolder.resetRequestAttributes();
    }

    @Test
    @DisplayName("登录成功 → action=login（读接口过滤的那个码）+ resource_type=auth + IP/UA 落库")
    @SuppressWarnings("unchecked")
    void loginSucceeded_writesLoginActionWithIpAndUserAgent() {
        ArgumentCaptor<Object> details = ArgumentCaptor.forClass(Object.class);

        authAuditLogger.loginSucceeded(1L, "user-A", "张三", "employee");

        verify(auditLogService).recordLog(
                eq(1L), eq("user-A"), eq("张三"),
                eq(AuthAuditActions.LOGIN), eq(AuthAuditActions.RESOURCE_TYPE),
                any(), any(), any(),
                details.capture(),
                eq("203.0.113.7"), eq("Mozilla/5.0 (Macintosh)"));

        assertThat((Map<String, Object>) details.getValue())
                .containsEntry("method", "employee");
    }

    @Test
    @DisplayName("登录失败 → action=login_failed + details.reason；手机号标识脱敏后落库")
    @SuppressWarnings("unchecked")
    void loginFailed_writesReasonAndMasksPhone() {
        ArgumentCaptor<Object> details = ArgumentCaptor.forClass(Object.class);

        authAuditLogger.loginFailed(1L, "13800138000", "sms", "bad_password");

        verify(auditLogService).recordLog(
                eq(1L), eq("138****8000"), isNull(),
                eq(AuthAuditActions.LOGIN_FAILED), eq(AuthAuditActions.RESOURCE_TYPE),
                any(), any(), any(),
                details.capture(),
                any(), any());

        assertThat((Map<String, Object>) details.getValue())
                .containsEntry("method", "sms")
                .containsEntry("reason", "bad_password");
    }

    @Test
    @DisplayName("登出 → action=logout")
    void logout_writesLogoutAction() {
        authAuditLogger.logout(2L, "user-B", "李四");

        verify(auditLogService).recordLog(
                eq(2L), eq("user-B"), eq("李四"),
                eq(AuthAuditActions.LOGOUT), eq(AuthAuditActions.RESOURCE_TYPE),
                any(), any(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("审计写库抛异常 ⇒ 不向上抛（不阻断登录），但计数器 +1（不静默丢）")
    void writeFailure_isSwallowedButCounted() {
        doThrow(new IllegalStateException("db down")).when(auditLogService)
                .recordLog(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any());

        assertThatCode(() -> authAuditLogger.loginSucceeded(1L, "user-A", "张三", "employee"))
                .doesNotThrowAnyException();

        assertThat(meterRegistry.counter(AuthAuditLogger.WRITE_FAILED_METRIC, "action", "login").count())
                .isEqualTo(1.0);
    }

    @Test
    @DisplayName("超长 UA 按列宽截断到 512（否则插入会因列宽失败）")
    void longUserAgent_isTruncated() {
        request.removeHeader("User-Agent");
        request.addHeader("User-Agent", "x".repeat(4000));

        ArgumentCaptor<String> ua = ArgumentCaptor.forClass(String.class);
        authAuditLogger.loginSucceeded(1L, "user-A", "张三", "employee");

        verify(auditLogService).recordLog(
                any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), ua.capture());
        assertThat(ua.getValue()).hasSize(512);
    }

    @Test
    @DisplayName("无 Web 上下文（定时任务/单测）⇒ 仍落库，IP/UA 为 null，不抛")
    void withoutRequest_stillWritesWithNullIp() {
        RequestContextHolder.resetRequestAttributes();

        authAuditLogger.loginSucceeded(1L, "user-A", "张三", "employee");

        verify(auditLogService).recordLog(
                eq(1L), eq("user-A"), eq("张三"),
                eq(AuthAuditActions.LOGIN), eq(AuthAuditActions.RESOURCE_TYPE),
                any(), any(), any(), any(), isNull(), isNull());
    }

    @Test
    @DisplayName("不可归因（无租户行可写）⇒ 不写 audit_logs，但计数器 +1 且 WARN 留痕")
    void unattributed_countsInsteadOfSilentlySkipping() {
        authAuditLogger.unattributed("employee", "tenant_unavailable");

        verify(auditLogService, never()).recordLog(
                any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
        assertThat(meterRegistry
                .counter(AuthAuditLogger.UNATTRIBUTED_METRIC, "method", "employee", "reason", "tenant_unavailable")
                .count())
                .isEqualTo(1.0);
    }
}
