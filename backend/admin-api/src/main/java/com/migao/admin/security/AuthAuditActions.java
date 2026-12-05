package com.migao.admin.security;

/**
 * 认证域审计的**动作码单一真值**（安全基线 P1-1）。
 *
 * <p><b>为什么必须是一个常量类</b>：读侧 {@code SettingsController#getLoginLogs} 按
 * {@code action='login'} 过滤，写侧 {@code AuthAuditLogger} 落 {@code action='login'} ——
 * 这两处曾各自写字符串字面量，而当时**写侧根本没有实现**，于是页面恒空、且没有任何东西会变红。
 * 两处引用同一常量后，「读侧口径」与「写侧实际动作」在类型层面就不可能漂移。</p>
 *
 * <p>新增动作码时**只在这里加**，不要在 controller / service 里写字面量（判据：
 * {@code tests/unit_ci_workflows/test_auth_login_audit_wiring.py}）。</p>
 */
public final class AuthAuditActions {

    /** 登录成功。读接口 {@code GET /api/admin/settings/login-logs} 按它过滤。 */
    public static final String LOGIN = "login";

    /** 登录失败（含被锁、账号不存在、密码错等；失败原因在 details.reason）。 */
    public static final String LOGIN_FAILED = "login_failed";

    /** 登出。 */
    public static final String LOGOUT = "logout";

    /** 认证域资源类型（{@code audit_logs.resource_type}）。 */
    public static final String RESOURCE_TYPE = "auth";

    private AuthAuditActions() {
    }
}
