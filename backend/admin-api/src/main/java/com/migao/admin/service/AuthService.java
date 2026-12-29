package com.migao.admin.service;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.BminiLoginRequest;
import com.migao.admin.dto.LoginRequest;
import com.migao.admin.dto.LoginResponse;
import com.migao.admin.dto.UserInfoResponse;
import com.migao.admin.entity.PlatformAdmin;
import com.migao.admin.entity.Tenant;
import com.migao.admin.entity.User;
import com.migao.admin.entity.UserIdentity;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.PlatformAdminMapper;
import com.migao.admin.mapper.TenantMapper;
import com.migao.admin.mapper.UserIdentityMapper;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.security.AdminGate;
import com.migao.admin.security.AuthAuditLogger;
import com.migao.admin.security.JwtTokenProvider;
import com.migao.admin.security.LoginFailureGuard;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.support.LoginIdentifiers;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import io.jsonwebtoken.Claims;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.regex.Pattern;

/**
 * 认证服务类
 * 处理登录、登出、Token 刷新、获取当前用户信息等认证相关逻辑
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AuthService {

    private final UserService userService;
    private final RoleService roleService;
    private final WechatService wechatService;
    private final SmsService smsService;
    private final JwtTokenProvider jwtTokenProvider;
    private final PasswordEncoder passwordEncoder;
    private final StringRedisTemplate redisTemplate;
    private final MeterRegistry meterRegistry;
    private final UserMapper userMapper;
    private final com.migao.admin.mapper.PermissionMapper permissionMapper;
    private final UserIdentityMapper userIdentityMapper;
    private final TenantMapper tenantMapper;
    private final PlatformAdminMapper platformAdminMapper;
    private final com.migao.admin.mapper.TenantAiConfigMapper tenantAiConfigMapper;
    private final CustomerService customerService;
    /** 登录失败计数（issue #5531 防在线爆破）—— 员工/工人两条凭据路共用同一实现。 */
    private final LoginFailureGuard loginFailureGuard;
    private final AuthAuditLogger authAuditLogger;

    /**
     * Redis Token 黑名单 key 前缀
     */
    private static final String TOKEN_BLACKLIST_PREFIX = "token:blacklist:";

    /**
     * 吊销检查「不可执行」的可观测读数（Micrometer counter）。
     * 与 {@code JwtAuthenticationFilter} 使用**同一个**字面量（由
     * {@code tests/unit_ci_workflows/test_declared_vs_effective.py} 钉住，防两处各自演化）。
     */
    public static final String BLACKLIST_CHECK_UNAVAILABLE_METRIC = "migao.security.revocation_check_unavailable";

    /** 吊销检查不可执行时的日志关键词（告警规则按它匹配 —— 静默降级换绿必红）。 */
    public static final String BLACKLIST_CHECK_UNAVAILABLE_KEYWORD = "REVOCATION_CHECK_UNAVAILABLE";

    /**
     * Refresh Token Cookie 名（审计 07 P1-5/P1-F1）：
     * refresh token 只经 HttpOnly Cookie 承载，禁止下发到响应体（防前端存储进 localStorage/XSS 窃取）。
     */
    private static final String REFRESH_TOKEN_COOKIE = "refresh_token";

    @Value("${jwt.cookie.name:access_token}")
    private String cookieName;

    @Value("${jwt.cookie.domain:}")
    private String cookieDomain;

    @Value("${jwt.cookie.path:/}")
    private String cookiePath;

    @Value("${jwt.cookie.secure:true}")
    private boolean cookieSecure;

    @Value("${jwt.cookie.http-only:true}")
    private boolean cookieHttpOnly;

    @Value("${jwt.cookie.same-site:strict}")
    private String cookieSameSite;

    /**
     * 密码策略（最小可用，issue #5485）：≥8 位且**同时**含字母与数字。
     * 策略不满足 → 422 + 明确文案（不是静默接受，也不是 401 —— 这是写面校验，不是认证失败）。
     */
    private static final Pattern PASSWORD_POLICY = Pattern.compile("^(?=.*[A-Za-z])(?=.*\\d).{8,}$");

    /** 密码策略不满足时的唯一文案（用户可见、可行动）。 */
    public static final String PASSWORD_POLICY_MESSAGE =
            "新密码不满足要求：至少 8 位，且同时包含字母和数字";

    /** 每次登录/刷新都按**数据库当前值**计算该标记（不变式 I4：刷新路径最容易漏）。 */
    private static boolean mustChangePasswordOf(User user) {
        return Boolean.TRUE.equals(user.getMustChangePassword());
    }

    // ======================== 员工登录（用户名@企业编码 + 密码，issue #5485） ========================

    /**
     * 员工登录：「{@code <username>@<tenantCode>} + 密码」。
     *
     * <p><b>反枚举</b>：企业编码不存在 / 用户名不存在 / 密码错误 / 状态非 active / 标识格式不合法
     * —— 全部抛出**同一个** {@link BusinessException#authFailed}（401 + 同一文案），
     * 不泄露是哪一项错。</p>
     *
     * <p><b>不变式 I1/I3</b>：租户**只**由标识里的企业编码解析（不接受 body tenantId）；
     * 用户查询逐字带 {@code tenant_id} 条件（{@code selectActiveByTenantAndUsername}）
     * ⇒ 不同企业的同名员工各进各的企业，绝不串号、也没有跨租户兜底路径。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public LoginResponse loginByEmployee(String identifier, String password, HttpServletResponse response) {
        // 1. 切分并规整标识（唯一实现点 = LoginIdentifiers；此处不复制正则）
        String[] parts = LoginIdentifiers.split(identifier);
        if (parts == null) {
            // ⚠️ 此出口**刻意不计数**：标识不可解析 ⇒ 没有稳定的计数键（无法归因到任何被尝试的账号），
            //    而且它不构成"对某个账号的猜测"。计数只发生在能解析出 (企业编码, 用户名) 之后。
            log.warn("员工登录失败：标识格式不合法（同一 401 文案，不区分病因）");
            // 标识解析不出企业编码 ⇒ 没有可写的租户行，落不了 audit_logs（见 AuthAuditLogger 边界）
            authAuditLogger.unattributed("employee", "identifier_malformed");
            throw BusinessException.authFailed(LoginIdentifiers.AUTH_FAILED_MESSAGE);
        }
        String username = parts[0];
        String tenantCode = parts[1];

        // 防在线爆破（issue #5531）：计数键由**规整后的被尝试标识**构成（与账号是否存在无关）
        // ⇒ 不存在的用户名同样会被计数与锁定 ⇒ 锁定文案不泄露账号是否存在（反枚举 I1 的一部分）。
        String failKey = LoginFailureGuard.keyOf("employee", tenantCode, username);
        if (loginFailureGuard.isLocked(failKey)) {
            log.warn("员工登录失败：该标识处于锁定窗口（issue #5531 防爆破，不再查库）");
            // 审计需要 tenant_id 才能落库（audit_logs.tenant_id NOT NULL REFERENCES tenants）
            // ⇒ 仅在**已锁**分支补一次按企业编码的归属查询（不查用户、不校验密码、不碰密码哈希）。
            Tenant lockedTenant = findActiveTenantByCode(tenantCode);
            if (lockedTenant != null) {
                authAuditLogger.loginFailed(lockedTenant.getId(), identifier, "employee", "locked");
            } else {
                authAuditLogger.unattributed("employee", "locked");
            }
            throw BusinessException.authFailed(LoginFailureGuard.LOCKED_MESSAGE);
        }

        // 2. 企业编码 → tenant_id（只在 deleted=0 且 status='active' 的租户里解析）
        Tenant tenant = findActiveTenantByCode(tenantCode);
        if (tenant == null) {
            log.warn("员工登录失败：企业编码不可用 tenantCode={}", tenantCode);
            loginFailureGuard.recordFailure(failKey);
            authAuditLogger.unattributed("employee", "tenant_unavailable");
            throw BusinessException.authFailed(LoginIdentifiers.AUTH_FAILED_MESSAGE);
        }

        // 3. 按「租户 + 用户名」查用户 —— tenant_id 条件是契约的一部分（I1）
        User user = userMapper.selectActiveByTenantAndUsername(tenant.getId(), username);
        if (user == null) {
            log.warn("员工登录失败：该企业下无此用户名 tenantId={}", tenant.getId());
            loginFailureGuard.recordFailure(failKey);
            authAuditLogger.loginFailed(tenant.getId(), identifier, "employee", "user_not_found");
            throw BusinessException.authFailed(LoginIdentifiers.AUTH_FAILED_MESSAGE);
        }

        // 4. 密码（password_hash 为 null 的存量行 ⇒ matches 返回 false，同样落到同一文案）
        if (!passwordEncoder.matches(password, user.getPasswordHash())) {
            log.warn("员工登录失败：密码不匹配 tenantId={}", tenant.getId());
            loginFailureGuard.recordFailure(failKey);
            authAuditLogger.loginFailed(tenant.getId(), identifier, "employee", "bad_password");
            throw BusinessException.authFailed(LoginIdentifiers.AUTH_FAILED_MESSAGE);
        }

        // 5. 状态（SQL 已门禁 active，这里是纵深防御；同样不区分文案）
        if (!"active".equals(user.getStatus())) {
            log.warn("员工登录失败：状态异常 tenantId={}", tenant.getId());
            loginFailureGuard.recordFailure(failKey);
            authAuditLogger.loginFailed(tenant.getId(), identifier, "employee", "inactive");
            throw BusinessException.authFailed(LoginIdentifiers.AUTH_FAILED_MESSAGE);
        }

        // 6. 租户上下文（后续 roles/permissions/租户名查询都按它走）
        TenantContext.setTenantId(user.getTenantId());

        List<String> roles = userService.getUserRoles(user);
        List<String> permissions = roleService.getUserPermissions(user.getId());
        boolean mustChangePassword = mustChangePasswordOf(user);

        // 7. 签发（与 loginBySms 同源：含 permissions 的 access + refresh + HttpOnly cookie）
        String accessToken = jwtTokenProvider.generateAccessToken(
                user.getId(), user.getTenantId(), user.getUsername(), roles, permissions, mustChangePassword);
        String refreshToken = jwtTokenProvider.generateRefreshToken(user.getId(), user.getTenantId());

        setTokenCookie(response, accessToken, (int) jwtTokenProvider.getAccessTokenExpiration());
        setRefreshTokenCookie(response, refreshToken);

        // 成功 ⇒ 清零（否则"成功前打错几次"会累积到锁定）
        loginFailureGuard.clear(failKey);
        authAuditLogger.loginSucceeded(user.getTenantId(), user.getId(), user.getUsername(), "employee");
        log.info("员工登录成功: userId={}, tenantId={}", user.getId(), user.getTenantId());
        return LoginResponse.builder()
                .user(LoginResponse.UserInfo.builder()
                        .id(user.getId())
                        .nickname(user.getNickname())
                        .avatar(user.getAvatar())
                        .role(user.getRole())
                        .identityType("employee")
                        .roles(roles)
                        .tenantId(user.getTenantId())
                        .tenantName(getTenantName(user.getTenantId()))
                        .botName(getBotName(user.getTenantId()))
                        .mustChangePassword(mustChangePassword)
                        .build())
                .accessToken(accessToken)
                .refreshToken(null)  // 审计 07 P1-5: 不下发，仅 HttpOnly cookie
                .expiresIn(jwtTokenProvider.getAccessTokenExpiration())
                .build();
    }

    /**
     * 按企业编码解析**活跃**租户（登录 / 锁定审计的归属查询唯一实现点）。
     *
     * <p>只在 {@code status='active'} 的租户里解析：企业编码不存在 / 已停用时返回 {@code null}，
     * 调用方据此走 {@code unattributed}（没有租户行可写进 {@code audit_logs}）。</p>
     */
    private Tenant findActiveTenantByCode(String tenantCode) {
        return tenantMapper.selectOne(new LambdaQueryWrapper<Tenant>()
                .eq(Tenant::getCode, tenantCode)
                .eq(Tenant::getStatus, "active")
                .last("LIMIT 1"));
    }

    /**
     * 自助改密（首登强制改密的出口，issue #5485）。
     *
     * <p>需认证；校验旧密码 → 校验策略（≥8 位且含字母与数字，不满足 422）→ 落新密码并
     * **清除** {@code must_change_password}。清除后**下一次刷新/登录**签发的 token 才不带
     * {@code pwd_change_required} —— 手上那个旧 token 仍带 claim（拦截侧只看 claim，不看库），
     * 故客户端改密成功后应刷新一次 token（前端包负责）。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public LoginResponse changePassword(String oldPassword, String newPassword, HttpServletResponse response) {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !(authentication.getPrincipal() instanceof SecurityUser securityUser)) {
            throw BusinessException.authFailed("用户未认证");
        }
        // 平台超管在 platform_admins 表里、没有 users 行 ⇒ 明确业务错误，不落成 404/NPE（无意义的技术性 500）
        if (securityUser.getRoles() != null && securityUser.getRoles().contains("super_admin")) {
            throw BusinessException.authFailed("平台管理员账号不支持在本入口修改密码");
        }
        User user = userService.getUserById(securityUser.getUserId());

        if (!passwordEncoder.matches(oldPassword, user.getPasswordHash())) {
            throw BusinessException.validationError("原密码不正确");
        }
        if (!StringUtils.hasText(newPassword) || !PASSWORD_POLICY.matcher(newPassword).matches()) {
            throw BusinessException.validationError(PASSWORD_POLICY_MESSAGE);
        }

        user.setPasswordHash(passwordEncoder.encode(newPassword));
        user.setMustChangePassword(false);
        userMapper.updateById(user);

        // 🔴 **改密即换发**（issue #5485）：不能把「记得再刷新一次 token」留给前端 ——
        //    旧 access token 仍带 pwd_change_required（拦截侧只看 claim），客户端若忘了刷新，
        //    表现就是「改完密码反而全站 403」，而这是**安全门禁**造成的自锁。
        //    新 token 的标记按库当前值算（刚清过）= false ⇒ 客户端拿到即可正常使用。
        List<String> roles = userService.getUserRoles(user);
        List<String> permissions = roleService.getUserPermissions(user.getId());
        String accessToken = jwtTokenProvider.generateAccessToken(
                user.getId(),
                user.getTenantId(),
                StringUtils.hasText(user.getUsername()) ? user.getUsername() : user.getPhone(),
                roles,
                permissions,
                false);
        String refreshToken = jwtTokenProvider.generateRefreshToken(user.getId(), user.getTenantId());
        setTokenCookie(response, accessToken, (int) jwtTokenProvider.getAccessTokenExpiration());
        setRefreshTokenCookie(response, refreshToken);

        log.info("自助改密成功，已清除强制改密标记并换发新 token: userId={}", user.getId());
        return LoginResponse.builder()
                .user(LoginResponse.UserInfo.builder()
                        .id(user.getId())
                        .nickname(user.getNickname())
                        .avatar(user.getAvatar())
                        .role(user.getRole())
                        .identityType(StringUtils.hasText(user.getUsername()) ? "employee" : "account")
                        .roles(roles)
                        .tenantId(user.getTenantId())
                        .tenantName(getTenantName(user.getTenantId()))
                        .botName(getBotName(user.getTenantId()))
                        .mustChangePassword(false)
                        .build())
                .accessToken(accessToken)
                .refreshToken(null)  // 审计 07 P1-5: 不下发，仅 HttpOnly cookie
                .expiresIn(jwtTokenProvider.getAccessTokenExpiration())
                .build();
    }

    // ======================== 账号密码登录 ========================

    /**
     * 管理后台登录（账号密码）
     *
     * @param request  登录请求
     * @param response HTTP 响应（用于设置 Cookie）
     * @return 登录响应
     */
    @Deprecated // #375
    public LoginResponse adminLogin(LoginRequest request, HttpServletResponse response) {
        throw BusinessException.authFailed("密码登录已禁用，请使用短信验证码登录");
    }

    /**
     * 验证用户凭据
     */
    private User authenticateUser(String username, String password, Long tenantId) {
        User user = userService.getUserByUsernameAndTenant(username, tenantId);
        if (user == null) {
            log.warn("用户不存在: username={}, tenantId={}", username, tenantId);
            throw BusinessException.authFailed("用户名或密码错误");
        }

        if (!passwordEncoder.matches(password, user.getPasswordHash())) {
            log.warn("密码错误: username={}, tenantId={}", username, tenantId);
            throw BusinessException.authFailed("用户名或密码错误");
        }

        if (!"active".equals(user.getStatus())) {
            log.warn("用户状态异常: username={}, status={}", username, user.getStatus());
            throw BusinessException.authFailed("用户状态异常");
        }

        return user;
    }

    // ======================== 短信验证码登录 ========================

    /**
     * 短信验证码登录
     * 仅允许企业管理员（admin 角色）通过短信验证码登录
     *
     * @param phone    手机号
     * @param code     短信验证码
     * @param tenantId 租户 ID（可选）。同手机号存在于多个租户时必填（审计 07 P1-2）
     * @param response HTTP 响应（用于设置 Cookie）
     * @return 登录响应
     */
    @Transactional(rollbackFor = Exception.class)
    public LoginResponse loginBySms(String phone, String code, Long tenantId, HttpServletResponse response) {
        log.info("短信验证码登录: phone={}", phone);

        // 1. 校验短信验证码
        boolean verified = smsService.verifyCode(phone, code);
        if (!verified) {
            authAuditLogger.unattributed("sms", "code_invalid");
            throw BusinessException.authFailed("短信验证码错误或已过期");
        }

        // 2. 先查平台管理员表（platform_admins，无租户归属）
        PlatformAdmin platformAdmin = platformAdminMapper.selectOne(
            new LambdaQueryWrapper<PlatformAdmin>()
                .eq(PlatformAdmin::getPhone, phone)
        );
        if (platformAdmin != null) {
            if (!"active".equals(platformAdmin.getStatus())) {
                log.warn("平台管理员短信登录失败，状态异常: phone={}, status={}", phone, platformAdmin.getStatus());
                throw BusinessException.authFailed("账号状态异常");
            }

            // 平台管理员 JWT，tenantId=-1 表示无租户归属
            List<String> roles = List.of("super_admin");
            String accessToken = jwtTokenProvider.generateAccessToken(
                    platformAdmin.getId(),
                    -1L,
                    platformAdmin.getPhone(),
                    roles
            );
            String refreshToken = jwtTokenProvider.generateRefreshToken(
                    platformAdmin.getId(),
                    -1L
            );

            setTokenCookie(response, accessToken, (int) jwtTokenProvider.getAccessTokenExpiration());
            // 审计 07 P1-5：refresh token 仅经 HttpOnly cookie 下发，不进响应体
            setRefreshTokenCookie(response, refreshToken);

            // 更新最后登录时间
            platformAdmin.setLastLoginAt(OffsetDateTime.now());
            platformAdminMapper.updateById(platformAdmin);

            // 平台管理员无租户归属（tenantId=-1），而 audit_logs.tenant_id 有 FK ⇒ 不落审计表，
            // 只留 WARN + 指标（本单边界，见 issue #9591「明确不做」）
            authAuditLogger.unattributed("sms", "platform_admin_no_tenant");
            log.info("平台管理员登录成功: phone={}", phone);
            return LoginResponse.builder()
                    .user(LoginResponse.UserInfo.builder()
                            .id(platformAdmin.getId())
                            .nickname(platformAdmin.getNickname())
                            .role("super_admin")
                            .identityType("sms")
                            .roles(roles)
                            .tenantId(-1L)
                            .tenantName("生意管家平台管理")
                            .build())
                    .accessToken(accessToken)
                    .refreshToken(null)  // 审计 07 P1-5: 不下发，仅 HttpOnly cookie
                    .expiresIn(jwtTokenProvider.getAccessTokenExpiration())
                    .build();
        }

        // 3. 根据手机号查找租户用户（跨租户查询，使用 @InterceptorIgnore 绕过多租户拦截器）
        List<User> users = userMapper.selectActiveUsersByPhoneIgnoreTenant(phone);
        if (users.isEmpty()) {
            log.warn("短信登录失败，用户不存在或已禁用: phone={}", maskPhone(phone));
            authAuditLogger.unattributed("sms", "user_not_found");
            throw BusinessException.authFailed("该手机号未注册");
        }

        // 3.1 同手机号多租户歧义处理（审计 07 P1-2：禁止静默 LIMIT 1 落错租户）
        //
        // 🔴 issue #6159：**指定了 tenantId 之后仍可能命中同一租户的多行** —— 手机号在租户内
        // **没有**唯一约束（建库脚本里 users 只有非唯一的 `idx_users_phone`；应用层唯一校验只覆盖
        // `UserService.createUser` / `updateUser`，挡不住并发，也挡不住不走该路径的写面）。
        // 此前 `.findFirst()` 静默取一条 ⇒ 「谁被登进去」由返回顺序决定（开发库租户 1 的
        // 13800138000 同时命中 user_admin_001 与 user_superadmin）⇒ 登录主体不可复现、
        // 权限判定与审计归属都可能指向错误账号。口径与多租户歧义**同一份**：歧义一律 fail-closed。
        User user;
        if (users.size() == 1) {
            user = users.get(0);
        } else {
            if (tenantId == null) {
                log.warn("短信登录失败，手机号关联多个租户且未指定租户: phone={}", maskPhone(phone));
                authAuditLogger.unattributed("sms", "ambiguous_tenant");
                throw BusinessException.authFailed(
                        "该手机号关联多个租户账号，请通过对应租户入口登录或指定租户后重试");
            }
            List<User> inTenant = users.stream()
                    .filter(u -> tenantId.equals(u.getTenantId()))
                    .toList();
            if (inTenant.size() > 1) {
                // 逐字口径：只要**多于一条**就拒绝 —— 不取第一条，也**不**按 updated_at 排序兜底
                // （排序只是把「谁登录」从「返回顺序」换成「另一个与账号身份无关的列」，
                //  不可复现的病照旧，只是变得更隐蔽）。
                log.warn("短信登录失败，同一租户内手机号命中多个账号: phone={}, tenantId={}, hits={}",
                        maskPhone(phone), tenantId, inTenant.size());
                authAuditLogger.unattributed("sms", "same_tenant_ambiguous");
                throw BusinessException.authFailed(
                        "该手机号在本企业内对应多个账号，无法确定登录身份，请联系企业管理员核对账号手机号");
            }
            if (inTenant.isEmpty()) {
                authAuditLogger.unattributed("sms", "tenant_mismatch");
                throw BusinessException.authFailed("该手机号在该租户下未注册");
            }
            user = inTenant.get(0);
        }

        // 4. 校验用户状态
        if (!"active".equals(user.getStatus())) {
            log.warn("短信登录失败，用户状态异常: phone={}, status={}", phone, user.getStatus());
            authAuditLogger.loginFailed(user.getTenantId(), maskPhone(phone), "sms", "inactive");
            throw BusinessException.authFailed("用户状态异常");
        }

        // 5. 角色门禁（issue #5485 不变式 I2）：短信登录**只**服务平台超管与企业管理员
        //    （平台超管在步骤 2 已返回）。普通员工走短信一律拒绝，并**明确引导**到员工登录入口
        //    —— 这里与员工登录的反枚举口径**有意不同**：员工登录失败不区分病因（防探测账号是否存在），
        //    而「你是员工」这件事在本路径上已由「手机号在这家企业里命中非 admin 账号」确定。
        List<String> roles = userService.getUserRoles(user);
        boolean isAdmin = roles.stream().anyMatch(r -> "admin".equalsIgnoreCase(r));
        if (!isAdmin) {
            log.warn("短信登录拒绝：账号非管理员（I2），引导改用员工登录 tenantId={}", user.getTenantId());
            authAuditLogger.loginFailed(user.getTenantId(), maskPhone(phone), "sms", "not_admin");
            throw BusinessException.authFailed("该账号非管理员，请使用员工登录入口（用户名@企业编码 + 密码）");
        }

        // 6. 设置租户上下文
        TenantContext.setTenantId(user.getTenantId());

        // 7. 获取权限
        List<String> permissions = roleService.getUserPermissions(user.getId());
        boolean mustChangePassword = mustChangePasswordOf(user);

        // 8. 签发 JWT Token（含细粒度权限 + 强制改密标记）
        String accessToken = jwtTokenProvider.generateAccessToken(
                user.getId(),
                user.getTenantId(),
                user.getPhone(),
                roles,
                permissions,
                mustChangePassword
        );

        String refreshToken = jwtTokenProvider.generateRefreshToken(
                user.getId(),
                user.getTenantId()
        );

        // 8. 设置 HttpOnly Cookie
        setTokenCookie(response, accessToken, (int) jwtTokenProvider.getAccessTokenExpiration());
        // 审计 07 P1-5：refresh token 仅经 HttpOnly cookie 下发，不进响应体
        setRefreshTokenCookie(response, refreshToken);

        // 9. 查询租户名称
        String tenantName = getTenantName(user.getTenantId());

        // 10. 构建响应
        authAuditLogger.loginSucceeded(user.getTenantId(), user.getId(), user.getNickname(), "sms");
        return LoginResponse.builder()
                .user(LoginResponse.UserInfo.builder()
                        .id(user.getId())
                        .nickname(user.getNickname())
                        .avatar(user.getAvatar())
                        .role(user.getRole())
                        .identityType("sms")
                        .roles(roles)
                        .tenantId(user.getTenantId())
                        .tenantName(tenantName)
                        .botName(getBotName(user.getTenantId()))
                        .mustChangePassword(mustChangePassword)
                        .build())
                .accessToken(accessToken)
                .refreshToken(null)  // 审计 07 P1-5: 不下发，仅 HttpOnly cookie
                .expiresIn(jwtTokenProvider.getAccessTokenExpiration())
                .build();
    }

    // ======================== 微信小程序登录 ========================

    /**
     * 微信小程序登录
     *
     * @param code     微信小程序登录 code（wx.login() 获取）
     * @param tenantId 租户ID
     * @param response HTTP 响应
     * @return 登录响应
     */
    @Transactional(rollbackFor = Exception.class)
    public LoginResponse miniProgramLogin(String code, Long tenantId, HttpServletResponse response) {
        log.info("微信小程序登录: tenantId={}", tenantId);

        // 0. 租户存在性校验（审计 07 P1-1）：拒绝向不存在的租户自动建号/注入用户。
        //    注意：租户 ID 仍由客户端传入，完整修复需服务端按微信 appid→租户绑定解析（技术债），
        //    此处先封堵"任意数字即可建号"与 Mock 伪造 openid 两条捷径。
        if (tenantId == null) {
            throw BusinessException.validationError("租户标识不能为空");
        }
        Tenant tenant = tenantMapper.selectById(tenantId);
        if (tenant == null || !"active".equals(tenant.getStatus())) {
            throw BusinessException.authFailed("租户不存在或未启用");
        }

        // 0.1 设置租户上下文
        TenantContext.setTenantId(tenantId);

        // 1. 调用微信 code2Session 接口，用 code 换取 openid + session_key
        WechatService.Code2SessionResult sessionResult = wechatService.code2Session(code);
        String openid = sessionResult.getOpenid();

        // 2. 根据 openid + tenantId 查找用户身份
        User user = findOrCreateMiniProgramUser(openid, tenantId);
        // C 端登录自动落 CRM 客户档案（issue #3011）：幂等 upsert（openid 已存在则刷新
        // last_active_at 并返回既有档案）；建档失败不阻断登录（客户台账为增量能力）
        // issue #7711：把 users.phone 一并传下去 —— 用户授权过手机号时，按手机号能认出
        // 「商户代录下单建的档案」，不会给同一个人再建一条只有 openid 的档案。
        try {
            customerService.createFromSession(tenantId, openid, user.getNickname(), "wechat_mini",
                    user.getPhone());
        } catch (Exception e) {
            log.warn("小程序登录自动建档失败（不阻断登录）: userId={}, openid={}", user.getId(), openid, e);
        }

        // 3. 获取用户角色
        List<String> roles = userService.getUserRoles(user);

        // 4. 签发 JWT Token（username 字段放 openid）
        String accessToken = jwtTokenProvider.generateAccessToken(
                user.getId(),
                user.getTenantId(),
                openid,
                roles
        );

        String refreshToken = jwtTokenProvider.generateRefreshToken(
                user.getId(),
                user.getTenantId()
        );

        // 5. 设置 HttpOnly Cookie
        setTokenCookie(response, accessToken, (int) jwtTokenProvider.getAccessTokenExpiration());
        // 审计 07 P1-5：refresh token 仅经 HttpOnly cookie 下发，不进响应体
        setRefreshTokenCookie(response, refreshToken);

        // 6. 查询租户名称
        String tenantNameVal = getTenantName(user.getTenantId());

        // 7. 构建响应
        return LoginResponse.builder()
                .user(LoginResponse.UserInfo.builder()
                        .id(user.getId())
                        .nickname(user.getNickname())
                        .avatar(user.getAvatar())
                        .role(user.getRole())
                        .identityType("mini_program")
                        .roles(roles)
                        .tenantId(user.getTenantId())
                        .tenantName(tenantNameVal)
                        .botName(getBotName(user.getTenantId()))
                        .build())
                .accessToken(accessToken)
                .refreshToken(null)  // 审计 07 P1-5: 不下发，仅 HttpOnly cookie
                .expiresIn(jwtTokenProvider.getAccessTokenExpiration())
                .build();
    }

    /**
     * 根据 openid + tenantId 查找或创建微信小程序用户
     */
    private User findOrCreateMiniProgramUser(String openid, Long tenantId) {
        // 在 user_identities 表中查找
        LambdaQueryWrapper<UserIdentity> identityWrapper = new LambdaQueryWrapper<>();
        identityWrapper.eq(UserIdentity::getOpenid, openid)
                .eq(UserIdentity::getTenantId, tenantId)
                .eq(UserIdentity::getIdentityType, "mini_program")
                .eq(UserIdentity::getDeleted, 0);
        UserIdentity identity = userIdentityMapper.selectOne(identityWrapper);

        if (identity != null) {
            // 用户已存在，更新最后登录时间
            User user = userMapper.selectById(identity.getUserId());
            if (user == null || user.getDeleted() != null && user.getDeleted() == 1) {
                log.warn("用户身份记录存在但用户不存在: openid={}, userId={}", openid, identity.getUserId());
                throw BusinessException.authFailed("用户账号异常，请联系客服");
            }
            if (!"active".equals(user.getStatus())) {
                throw BusinessException.authFailed("用户状态异常");
            }
            // 更新最后活跃时间
            user.setUpdatedAt(OffsetDateTime.now());
            userMapper.updateById(user);
            log.info("微信小程序用户已存在，更新登录时间: userId={}, openid={}", user.getId(), openid);
            return user;
        }

        // 用户不存在，自动创建
        User newUser = User.builder()
                .tenantId(tenantId)
                .nickname("微信用户")
                .role("customer")
                .status("active")
                .build();
        userMapper.insert(newUser);

        // 创建身份关联记录
        UserIdentity newIdentity = UserIdentity.builder()
                .tenantId(tenantId)
                .userId(newUser.getId())
                .identityType("mini_program")
                .openid(openid)
                .build();
        userIdentityMapper.insert(newIdentity);

        log.info("自动创建微信小程序用户: userId={}, openid={}", newUser.getId(), openid);
        return newUser;
    }

    // ======================== B 端员工小程序登录（bmini，#2977 → #5485 收口） ========================

    /**
     * B 端员工小程序登录 —— **已禁用**（issue #5485）。
     *
     * <p>员工登录统一为「用户名@企业编码 + 密码」（{@code POST /api/auth/employee/login}）；
     * 微信手机号匹配员工的那条路径（原 {@code UserMapper.selectActiveEmployeesByPhoneIgnoreTenant}）
     * 随之退场 —— 它按手机号**跨租户**匹配员工，正是本次要消灭的「账号定位不落在企业内」形态。</p>
     *
     * <p>沿用 #375「密码登录已禁用」的同款范式：**接口保留、抛 AUTH_FAILED + 引导文案** ——
     * 客户端拿到的是明确引导（而不是 404 或静默失联），旧版小程序在升级窗口内表现可读。</p>
     *
     * @deprecated 改用 {@code POST /api/auth/employee/login}（用户名@企业编码 + 密码）
     */
    @Deprecated // #5485
    public LoginResponse bminiLogin(BminiLoginRequest request, HttpServletResponse response) {
        log.warn("B 端小程序登录已禁用 (#5485)：员工登录统一为 用户名@企业编码 + 密码");
        throw BusinessException.authFailed(
                "小程序手机号登录已禁用，请使用员工登录入口（用户名@企业编码 + 密码）");
    }

    // ======================== 微信公众号 OAuth 登录（占位） ========================

    /**
     * 构建微信公众号 OAuth 授权跳转 URL（占位实现）
     *
     * TODO: 接入微信公众号 OAuth 2.0 接口
     *
     * @param tenantCode  租户编码
     * @param redirectUri 授权回调地址
     * @return 微信 OAuth 授权 URL
     */
    public String buildWechatH5AuthorizeUrl(String tenantCode, String redirectUri) {
        log.info("构建微信公众号 OAuth URL: tenantCode={}, redirectUri={}", tenantCode, redirectUri);

        // TODO: 实现步骤
        // 1. 根据 tenantCode 查询租户的公众号 AppID
        // 2. 生成 state 参数（含 tenantCode，用于 CSRF 防护）
        // 3. 构建微信 OAuth 授权 URL

        throw new BusinessException("NOT_IMPLEMENTED", "微信公众号 OAuth 尚未实现", 501);
    }

    /**
     * 微信公众号 OAuth 回调处理（占位实现）
     *
     * TODO: 接入微信 OAuth 回调，用 code 换取 access_token 和用户信息
     *
     * @param code     微信 OAuth 回调的临时 code
     * @param state    状态参数（含 tenantCode）
     * @param response HTTP 响应
     * @return 重定向 URL
     */
    public String handleWechatH5Callback(String code, String state, HttpServletResponse response) {
        log.info("微信公众号 OAuth 回调: code={}, state={}", code, state);

        // TODO: 实现步骤
        // 1. 验证 state 参数（CSRF 防护）
        // 2. 用 code 换取 access_token + openid
        // 3. 获取用户信息（昵称、头像等）
        // 4. 通过 openid/unionid 查找或创建用户
        // 5. 签发 JWT Token，通过 Set-Cookie 写入

        throw new BusinessException("NOT_IMPLEMENTED", "微信公众号 OAuth 尚未实现", 501);
    }

    // ======================== Token 刷新 ========================

    /**
     * 刷新 Token
     *
     * @param refreshToken 刷新 Token
     * @param response     HTTP 响应（用于设置 Cookie）
     * @return 新的登录响应
     */
    public LoginResponse refreshToken(String refreshToken, HttpServletResponse response) {
        log.info("刷新 Token");

        // 验证 Refresh Token
        if (!jwtTokenProvider.validateToken(refreshToken) || !jwtTokenProvider.isRefreshToken(refreshToken)) {
            throw BusinessException.authFailed("无效的 Refresh Token");
        }

        // 检查 Refresh Token 是否被吊销
        Claims claims = jwtTokenProvider.getClaimsFromToken(refreshToken);
        String jti = claims.getId();
        // 检查结果 `null` = **不可执行**（Redis 异常）⇒ 显式降级：拒绝，且用与「已吊销」不同的状态码/文案，
        // 让「吊销检查失效中」在客户端与告警面都看得见（fail-closed，issue #4866）。
        Boolean revoked = jti != null ? isTokenBlacklisted(jti) : Boolean.FALSE;
        if (revoked == null) {
            throw new BusinessException("AUTH_UNAVAILABLE",
                    "吊销状态不可判定（Redis 不可用），已按 fail-closed 拒绝本次刷新", 503);
        }
        if (revoked) {
            throw BusinessException.authFailed("Refresh Token 已吊销");
        }

        // 从 Token 中提取用户信息
        String userId = jwtTokenProvider.getUserIdFromToken(refreshToken);
        // refresh 端点是公开的，JWT 过滤器不会设置 TenantContext，
        // 需从 refreshToken claims 中手动提取 tenantId 后注入上下文
        Object tidObj = claims.get(JwtTokenProvider.CLAIM_TENANT_ID);
        if (tidObj != null) {
            Long tid = tidObj instanceof Number ? ((Number) tidObj).longValue()
                    : Long.valueOf(tidObj.toString());
            TenantContext.setTenantId(tid);
        }

        // 先查平台管理员表，再查租户用户表
        PlatformAdmin platformAdmin = platformAdminMapper.selectById(userId);
        if (platformAdmin != null) {
            return refreshPlatformAdminToken(platformAdmin, jti, claims, response);
        }

        // 查询用户
        User user = userService.getUserById(userId);
        if (user == null) {
            throw BusinessException.authFailed("用户不存在");
        }

        if (!"active".equals(user.getStatus())) {
            throw BusinessException.authFailed("用户状态异常");
        }

        // 将旧的 Refresh Token 加入黑名单（防止重复使用）
        if (jti != null) {
            long ttl = claims.getExpiration().getTime() - System.currentTimeMillis();
            if (ttl > 0) {
                blacklistToken(jti, ttl);
            }
        }

        // 🔴 刷新路径**历史上**把新 refresh token 也回填进响应体（与审计 07 P1-5
        //    「refresh 只经 HttpOnly cookie 下发」相悖）；改它属于另一个口径改动 ⇒ 本单**不动**，
        //    只把两条新路径（扫码登录）固定在「不回填」那一侧（issue #7825 的「顺带发现」）。
        return issueSession(user, response, true);
    }

    // ======================== 扫码登录（issue #7825） ========================

    /** 票据兑换失败的唯一文案（过期 / 已使用 / 类型不对都不外泄细节，避免探测面）。 */
    public static final String QR_TICKET_INVALID_MESSAGE = "二维码已过期，请重新扫码";

    /**
     * 用一张**已消费**的扫码登录票据开一份完整会话（issue #7825）。
     *
     * <p>票据本身的验签 / 类型 / 单次有效由 {@code QrLoginTicketService} 负责；本方法只负责
     * 「按**数据库当前值**重新算角色与权限，再发会话」—— 与刷新同一纪律（不变式 I4）：
     * 权限被收回后，一张旧票据不能把旧权限续回去。</p>
     *
     * @param userId   票据指向的用户
     * @param tenantId 票据里的租户（与用户当前租户不一致 ⇒ 按票据无效处理，防跨租户复用）
     * @param response HTTP 响应（写 access/refresh 双 Cookie）
     * @return 与密码登录同形的登录响应（**不含** refresh token：审计 07 P1-5）
     */
    public LoginResponse loginByQrTicket(String userId, Long tenantId, HttpServletResponse response) {
        if (tenantId != null) {
            TenantContext.setTenantId(tenantId);
        }
        User user = userService.getUserById(userId);
        if (user == null) {
            throw BusinessException.authFailed(QR_TICKET_INVALID_MESSAGE);
        }
        boolean tenantMismatch = tenantId != null && user.getTenantId() != null
                && !tenantId.equals(user.getTenantId());
        if (!"active".equals(user.getStatus()) || tenantMismatch) {
            throw BusinessException.authFailed(QR_TICKET_INVALID_MESSAGE);
        }
        log.info("扫码即登录：票据兑换成功 userId={}, tenantId={}", userId, user.getTenantId());
        return issueSession(user, response, false);
    }

    /**
     * 吊销读面（issue #7825）：扫码票据复用**同一份**吊销面（`token:blacklist:*` + fail-closed 语义），
     * 不新造第二套黑名单。
     *
     * @return {@code true}=已吊销；{@code false}=未吊销；{@code null}=**不可判定**（Redis 不可用，
     *         调用方必须 fail-closed 拒绝，见 issue #4866 的口径）
     */
    public Boolean isTokenRevoked(String jti) {
        return isTokenBlacklisted(jti);
    }

    /**
     * 吊销写面（issue #7825）：票据**兑换即吊销**（单次有效）。
     *
     * @param ttlMillis 剩余有效期（{@code <= 0} ⇒ 幂等无动作）
     */
    public void revokeToken(String jti, long ttlMillis) {
        if (ttlMillis > 0) {
            blacklistToken(jti, ttlMillis);
        }
    }

    /**
     * 签发 access + refresh 双令牌并写 Cookie —— **密码登录 / 刷新 / 扫码三条路径共用**（issue #7825 抽出）。
     *
     * @param exposeRefreshTokenInBody 是否把新 refresh token 回填进响应体。刷新路径**保持历史行为**
     *                                 （{@code true}）；登录类路径一律 {@code false}（审计 07 P1-5）。
     */
    private LoginResponse issueSession(User user, HttpServletResponse response, boolean exposeRefreshTokenInBody) {
        // 获取用户角色和权限
        List<String> roles = userService.getUserRoles(user);
        List<String> permissions = roleService.getUserPermissions(user.getId());

        // 签发新的 Token（含细粒度权限 + 强制改密标记）
        // 🔴 关键（issue #5485 不变式 I4）：标记按**数据库当前值**重算 ——
        //    「只在登录时算」会被「刷新一次 token」绕过（刷出来的新 token 便不再带 claim）。
        boolean mustChangePassword = mustChangePasswordOf(user);
        String accessToken = jwtTokenProvider.generateAccessToken(
                user.getId(),
                user.getTenantId(),
                user.getPhone(),
                roles,
                permissions,
                mustChangePassword
        );
        String refreshToken = jwtTokenProvider.generateRefreshToken(
                user.getId(),
                user.getTenantId()
        );

        // 设置新的 Cookie
        setTokenCookie(response, accessToken, (int) jwtTokenProvider.getAccessTokenExpiration());
        // 审计 07 P1-5：refresh token 仅经 HttpOnly cookie 轮换下发
        setRefreshTokenCookie(response, refreshToken);

        return LoginResponse.builder()
                .user(LoginResponse.UserInfo.builder()
                        .id(user.getId())
                        .nickname(user.getNickname())
                        .avatar(user.getAvatar())
                        .role(user.getRole())
                        .identityType("account")
                        .roles(roles)
                        .tenantId(user.getTenantId())
                        .tenantName(getTenantName(user.getTenantId()))
                        .mustChangePassword(mustChangePassword)
                        .build())
                .accessToken(accessToken)
                .refreshToken(exposeRefreshTokenInBody ? refreshToken : null)
                .expiresIn(jwtTokenProvider.getAccessTokenExpiration())
                .build();
    }

    // ======================== 登出 ========================

    /**
     * 登出
     * 将当前 Token 加入 Redis 黑名单，清除 Cookie
     *
     * @param request  HTTP 请求
     * @param response HTTP 响应（用于清除 Cookie）
     */
    public void logout(HttpServletRequest request, HttpServletResponse response) {
        log.info("用户登出");

        // 从请求中获取 Token 并加入黑名单
        String token = extractTokenFromRequest(request);
        Long auditTenantId = null;
        String auditUserId = null;
        if (StringUtils.hasText(token)) {
            try {
                Claims claims = jwtTokenProvider.getClaimsFromToken(token);
                Object tenantClaim = claims.get(JwtTokenProvider.CLAIM_TENANT_ID);
                if (tenantClaim instanceof Number number) {
                    auditTenantId = number.longValue();
                }
                auditUserId = claims.getSubject();
                String jti = claims.getId();
                if (jti != null) {
                    long ttl = claims.getExpiration().getTime() - System.currentTimeMillis();
                    if (ttl > 0) {
                        blacklistToken(jti, ttl);
                        log.info("Token 已加入黑名单: jti={}", jti);
                    }
                }
            } catch (Exception e) {
                log.warn("Token 解析失败（可能已过期），跳过黑名单: {}", e.getMessage());
            }
        }

        // 登出留痕（issue #9591）。平台管理员 tenantId=-1 没有对应租户行 ⇒ 不落 audit_logs；
        // 无 token（已过期/未登录）属于正常路径，不制造指标噪音。
        if (auditTenantId != null && auditTenantId > 0) {
            authAuditLogger.logout(auditTenantId, auditUserId, null);
        } else if (StringUtils.hasText(token)) {
            log.warn("登出未留痕：token 不可归因到租户（平台管理员或已过期）");
        }

        // 清除 Cookie
        clearTokenCookie(response);
    }

    // ======================== 获取当前用户信息 ========================

    /**
     * 获取当前登录用户信息（含角色、权限）
     *
     * @return 用户信息响应
     */
    public UserInfoResponse getCurrentUser() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !authentication.isAuthenticated()) {
            throw BusinessException.authFailed("用户未认证");
        }

        Object principal = authentication.getPrincipal();
        if (!(principal instanceof SecurityUser securityUser)) {
            throw BusinessException.authFailed("无法获取用户信息");
        }

        // 平台管理员 — 从 platform_admins 表查询
        if (securityUser.getRoles() != null && securityUser.getRoles().contains("super_admin")) {
            PlatformAdmin platformAdmin = platformAdminMapper.selectById(securityUser.getUserId());
            if (platformAdmin == null) {
                throw BusinessException.authFailed("平台管理员不存在");
            }
            if (!"active".equals(platformAdmin.getStatus())) {
                throw BusinessException.authFailed("账号状态异常");
            }
            List<String> permissions = List.of("*");
            List<UserInfoResponse.MenuItem> menus = buildPlatformAdminMenus();

            return UserInfoResponse.builder()
                    .user(UserInfoResponse.UserInfo.builder()
                            .id(platformAdmin.getId())
                            .username(platformAdmin.getPhone())
                            .nickname(platformAdmin.getNickname())
                            .avatar(platformAdmin.getAvatar())
                            .tenantId(-1L)
                            .tenantName("生意管家平台管理")
                            .status(platformAdmin.getStatus())
                            .build())
                    .roles(securityUser.getRoles())
                    .permissions(permissions)
                    .menus(menus)
                    // 平台超管恒持 "*" ⇒ 能力位为真（走通配，不是特例分支）
                    // ⚠️ 平台超管的 tenantId 是 -1（不对应任何租户）⇒ `aiService` 按「未启用」处理
                    //    （它不该看某个租户的 AI 接入指标；与"宁可不显示"的保守策略一致）。
                    .capabilities(capabilitiesOf(permissions, -1L))
                    // 手机端菜单（issue #6570）：平台超管恒持 "*" ⇒ 全给（走通配，不是特例分支）
                    .mobileSurfaces(mobileSurfacesOf(permissions))
                    .mobileTabs(mobileTabsOf(permissions))
                    .build();
        }

        // 商户管理员 — 从 users 表查询
        User user = userService.getUserById(securityUser.getUserId());
        if (user == null) {
            throw BusinessException.authFailed("用户不存在");
        }

        // 查询用户权限
        List<String> permissions = roleService.getUserPermissions(user.getId());

        // 构建菜单列表（根据权限）
        List<UserInfoResponse.MenuItem> menus = buildMenusByPermissions(permissions);

        // 查询租户名称与 Logo（「企业基础信息」设置，用于前端品牌展示）
        String tenantName = getTenantName(user.getTenantId());
        String tenantLogo = getTenantLogo(user.getTenantId());

        return UserInfoResponse.builder()
                .user(UserInfoResponse.UserInfo.builder()
                        .id(user.getId())
                        // 账号标识语义（issue #5485）：员工的登录标识是 users.username（不再是手机号）
                        // ⇒ 有 username 就回它；平台超管 / 存量未补设的行回手机号（**不出现 null 导致前端空白**）。
                        // 字段名与结构一字未动（/api/auth/me 的消费者很多，只改取值）。
                        .username(StringUtils.hasText(user.getUsername()) ? user.getUsername() : user.getPhone())
                        .nickname(user.getNickname())
                        // 展示口径（2026-10-18 用户截图「这里的岗位不要用英文」）：存量行里 position
                        // 存的是**角色码**（API / 脚本建号）⇒ 解析成岗位名再上屏；字段名/结构一字未动。
                        .position(roleService.displayPosition(user.getPosition(), user.getTenantId()))
                        .avatar(user.getAvatar())
                        .tenantId(user.getTenantId())
                        .tenantName(tenantName)
                        .botName(getBotName(user.getTenantId()))
                        .tenantLogo(tenantLogo)
                        .status(user.getStatus())
                        // 前端靠它决定是否跳「首登改密」页（本端点在强制改密白名单里）
                        .mustChangePassword(mustChangePasswordOf(user))
                        .build())
                .roles(securityUser.getRoles())
                .permissions(permissions)
                .menus(menus)
                // 生意管家唤出能力位（issue #5642）：唯一判定 = `AdminGate.canSummonMibao`
                // （"*" 通配 ⇒ 管理员自动落入 ⇒ 既有行为零回归；被显式授权的员工也落入）
                .capabilities(capabilitiesOf(permissions, user.getTenantId()))
                // 手机端菜单（issue #6570，用户 2026-10-08 裁定「走 B」）：**服务端按岗位投影，端侧零口径**
                .mobileSurfaces(mobileSurfacesOf(permissions))
                // 底栏 tab（issue #6574，用户同日逐字「1，按权限隐藏」）：同一个投影口径
                .mobileTabs(mobileTabsOf(permissions))
                .build();
    }

    /**
     * 手机端可见面（issue #6570）—— **服务端投影的唯一入口**。
     *
     * <p>真值链：本方法 → {@link MobileSurfaces#visibleFor}（面 → 码）→ 生效权限集合
     * （{@code RoleService.getUserPermissions}／平台超管的 {@code "*"}）。端侧（bmini）只渲染
     * 这里给的面，**不再自己拿 permissions 判菜单**（旧口径的 fail-open 与线上读数见 issue #6570）。</p>
     */
    private List<UserInfoResponse.MobileSurface> mobileSurfacesOf(List<String> permissions) {
        return toResponse(MobileSurfaces.visibleFor(permissions));
    }

    /**
     * 手机端底栏 tab（issue #6574）—— 同一个投影口径（{@link MobileSurfaces#visibleTabsFor}）。
     *
     * <p>端侧据此自绘底栏、把原生条收起（原生 `tabBar` 是构建期静态的，删不掉某一格）。</p>
     */
    private List<UserInfoResponse.MobileSurface> mobileTabsOf(List<String> permissions) {
        return toResponse(MobileSurfaces.visibleTabsFor(permissions));
    }

    /** {@code MobileSurfaces.Surface} → 响应投影（两张清单共用一份形状） */
    private List<UserInfoResponse.MobileSurface> toResponse(List<MobileSurfaces.Surface> surfaces) {
        return surfaces.stream()
                .map(surface -> UserInfoResponse.MobileSurface.builder()
                        .key(surface.key())
                        .title(surface.title())
                        .route(surface.route())
                        .build())
                .toList();
    }

    /**
     * 由生效权限集合构造能力位（issue #5642 功能⑤）。
     *
     * <p>🔴 **只有这一处判定** —— 端侧只消费返回的布尔位，不自己判码（设计单 §8.3）。
     *
     * @param permissions 生效权限集合
     * @return 能力位
     */
    private UserInfoResponse.Capabilities capabilitiesOf(List<String> permissions, Long tenantId) {
        // 🔴 issue #5792：`aiService` 是**租户级**可插拔开关（用户 2026-09-29 裁定 = 方案 B：
        //   租户只要有任一岗位持会话读码 `agent:session`，即视为在用智能客服）。
        //   判定收敛在 `AdminGate.tenantUsesAiService` 一处 —— 未来改成「跟着租户购买模块决定」时**只改它**。
        //   ⚠️ 保守策略：查询失败 ⇒ `false`（宁可不显示该指标，也不要显示一个来源不明的数字）。
        boolean tenantUsesAi = false;
        try {
            tenantUsesAi = AdminGate.tenantUsesAiService(
                    permissionMapper.tenantHasPermissionCode(tenantId, "agent:session"));
        } catch (Exception e) {
            log.warn("判定租户是否启用智能客服失败，按未启用处理: tenantId={}, err={}", tenantId, e.getMessage());
        }
        return UserInfoResponse.Capabilities.builder()
                .mibaoChat(AdminGate.canSummonMibao(permissions))
                .aiService(tenantUsesAi)
                .voidOrder(AdminGate.hasAllAdminPermissionCodes(permissions))
                .build();
    }

    // ======================== 平台管理员 Token 刷新 ========================

    /**
     * 平台管理员 Token 刷新
     */
    private LoginResponse refreshPlatformAdminToken(PlatformAdmin platformAdmin, String jti,
                                                     Claims claims, HttpServletResponse response) {
        if (!"active".equals(platformAdmin.getStatus())) {
            throw BusinessException.authFailed("账号状态异常");
        }

        List<String> roles = List.of("super_admin");

        String newAccessToken = jwtTokenProvider.generateAccessToken(
                platformAdmin.getId(), -1L, platformAdmin.getPhone(), roles);
        String newRefreshToken = jwtTokenProvider.generateRefreshToken(
                platformAdmin.getId(), -1L);

        // 吊销旧 Refresh Token
        if (jti != null) {
            long ttl = claims.getExpiration().getTime() - System.currentTimeMillis();
            if (ttl > 0) {
                blacklistToken(jti, ttl);
            }
        }

        setTokenCookie(response, newAccessToken, (int) jwtTokenProvider.getAccessTokenExpiration());
        // 审计 07 P1-5：refresh token 仅经 HttpOnly cookie 轮换下发
        setRefreshTokenCookie(response, newRefreshToken);

        return LoginResponse.builder()
                .user(LoginResponse.UserInfo.builder()
                        .id(platformAdmin.getId())
                        .nickname(platformAdmin.getNickname())
                        .role("super_admin")
                        .identityType("account")
                        .roles(roles)
                        .tenantId(-1L)
                        .tenantName("生意管家平台管理")
                        .build())
                .accessToken(newAccessToken)
                .refreshToken(newRefreshToken)
                .expiresIn(jwtTokenProvider.getAccessTokenExpiration())
                .build();
    }

    // ======================== 租户名称查询 ========================

    /**
     * 根据租户ID查询租户名称
     *
     * @param tenantId 租户ID
     * @return 租户名称，不存在则返回 null
     */
    private String getTenantName(Long tenantId) {
        if (tenantId == null || tenantId == -1L) {
            return null;
        }
        try {
            Tenant tenant = tenantMapper.selectById(tenantId);
            return tenant != null ? tenant.getName() : null;
        } catch (Exception e) {
            log.warn("查询租户名称失败: tenantId={}, error={}", tenantId, e.getMessage());
            return null;
        }
    }

    /**
     * 查询智能客服名称（TenantAiConfig.botName，C 端思考中/空态/导航名展示）
     *
     * @param tenantId 租户ID
     * @return 智能客服名称，未配置或查询失败返回 null（前端兜底「米宝」）
     */
    private String getBotName(Long tenantId) {
        if (tenantId == null || tenantId == -1L) {
            return null;
        }
        try {
            com.migao.admin.entity.TenantAiConfig config = tenantAiConfigMapper.selectOne(
                    new LambdaQueryWrapper<com.migao.admin.entity.TenantAiConfig>()
                            .eq(com.migao.admin.entity.TenantAiConfig::getTenantId, tenantId)
                            .last("LIMIT 1"));
            return config != null ? config.getBotName() : null;
        } catch (Exception e) {
            log.warn("查询智能客服名称失败: tenantId={}, error={}", tenantId, e.getMessage());
            return null;
        }
    }

    /**
     * 查询租户 Logo（「企业基础信息」设置的企业 Logo）
     *
     * @param tenantId 租户ID
     * @return 租户 Logo URL，不存在则返回 null
     */
    private String getTenantLogo(Long tenantId) {
        if (tenantId == null || tenantId == -1L) {
            return null;
        }
        try {
            Tenant tenant = tenantMapper.selectById(tenantId);
            return tenant != null ? tenant.getLogo() : null;
        } catch (Exception e) {
            log.warn("查询租户 Logo 失败: tenantId={}, error={}", tenantId, e.getMessage());
            return null;
        }
    }

    // ======================== Redis 黑名单 ========================

    /**
     * 将 Token 加入 Redis 黑名单
     *
     * @param jti    Token 唯一标识
     * @param ttlMs  剩余有效期（毫秒）
     */
    private void blacklistToken(String jti, long ttlMs) {
        try {
            redisTemplate.opsForValue().set(
                    TOKEN_BLACKLIST_PREFIX + jti,
                    "1",
                    Duration.ofMillis(ttlMs)
            );
        } catch (Exception e) {
            log.error("Token 加入黑名单失败: jti={}, error={}", jti, e.getMessage());
        }
    }

    /**
     * 检查 Token 是否在黑名单中
     *
     * @return {@code TRUE}=已吊销 / {@code FALSE}=未吊销 / {@code null}=**检查不可执行**（Redis 异常）
     *         —— 调用方必须按已吊销处理（fail-closed，issue #4866）
     */
    private Boolean isTokenBlacklisted(String jti) {
        try {
            return Boolean.TRUE.equals(redisTemplate.hasKey(TOKEN_BLACKLIST_PREFIX + jti));
        } catch (Exception e) {
            // ⛔ 不许改回「异常 ⇒ 未吊销（放行）」：那会让 Redis 不可用期间的已吊销/已登出 token 继续可用
            //（issue #4866）。降级方向登记在 tests/unit_ci_workflows/declared_effective_registry.json 的
            // security_degradation 台账 —— 改方向 / 去掉读数 ⇒ 判据必红。
            log.error("{}（吊销检查不可执行 ⇒ 按已吊销拒绝，fail-closed）: jti={}",
                    BLACKLIST_CHECK_UNAVAILABLE_KEYWORD, jti, e);
            meterRegistry.counter(BLACKLIST_CHECK_UNAVAILABLE_METRIC).increment();
            return null;
        }
    }

    // ======================== Cookie 操作 ========================

    /**
     * 设置 Token Cookie（含 SameSite 属性）
     */
    private void setTokenCookie(HttpServletResponse response, String token, int maxAge) {
        setCookie(response, cookieName, token, maxAge);
    }

    /**
     * 设置 Refresh Token Cookie（HttpOnly+Secure+SameSite；有效期 = `jwt.refresh-token-expiration`）。
     * refresh token 仅经此通道下发（审计 07 P1-5），不进入响应体。
     *
     * <p>🔴 有效期**只有 `JwtTokenProvider` 一个来源**（issue #7249）：此前这里另抄了一份
     * `604800` 字面量 ⇒ 与配置构成第二份真值（改一处漏一处 = 一类缺陷，不是一处笔误）。</p>
     */
    private void setRefreshTokenCookie(HttpServletResponse response, String refreshToken) {
        setCookie(response, REFRESH_TOKEN_COOKIE, refreshToken,
                (int) jwtTokenProvider.getRefreshTokenExpiration());
    }

    /**
     * 通用 Cookie 写入（HttpOnly/Secure/SameSite/Domain 与 access_token 一致）
     */
    private void setCookie(HttpServletResponse response, String name, String value, int maxAge) {
        StringBuilder cookieValue = new StringBuilder();
        cookieValue.append(name).append("=").append(value);
        cookieValue.append("; Max-Age=").append(maxAge);
        cookieValue.append("; Path=").append(cookiePath);

        if (cookieHttpOnly) {
            cookieValue.append("; HttpOnly");
        }
        if (cookieSecure) {
            cookieValue.append("; Secure");
        }
        if (StringUtils.hasText(cookieDomain)) {
            cookieValue.append("; Domain=").append(cookieDomain);
        }
        if (StringUtils.hasText(cookieSameSite)) {
            cookieValue.append("; SameSite=").append(cookieSameSite);
        }

        response.addHeader("Set-Cookie", cookieValue.toString());
    }

    /**
     * 清除 Token Cookie
     */
    private void clearTokenCookie(HttpServletResponse response) {
        clearCookie(response, cookieName);
        // 审计 07 P1-5：登出时一并清除 refresh token cookie
        clearCookie(response, REFRESH_TOKEN_COOKIE);
    }

    /**
     * 通用 Cookie 清除
     */
    private void clearCookie(HttpServletResponse response, String name) {
        StringBuilder cookieValue = new StringBuilder();
        cookieValue.append(name).append("=");
        cookieValue.append("; Max-Age=0");
        cookieValue.append("; Path=").append(cookiePath);

        if (cookieHttpOnly) {
            cookieValue.append("; HttpOnly");
        }
        if (cookieSecure) {
            cookieValue.append("; Secure");
        }
        if (StringUtils.hasText(cookieDomain)) {
            cookieValue.append("; Domain=").append(cookieDomain);
        }
        if (StringUtils.hasText(cookieSameSite)) {
            cookieValue.append("; SameSite=").append(cookieSameSite);
        }

        response.addHeader("Set-Cookie", cookieValue.toString());
    }

    /**
     * 从请求中提取 Token
     */
    private String extractTokenFromRequest(HttpServletRequest request) {
        // 从 Cookie 中提取
        Cookie[] cookies = request.getCookies();
        if (cookies != null) {
            for (Cookie cookie : cookies) {
                if (cookieName.equals(cookie.getName())) {
                    return cookie.getValue();
                }
            }
        }

        // 从 Authorization Header 中提取
        String bearerToken = request.getHeader("Authorization");
        if (StringUtils.hasText(bearerToken) && bearerToken.startsWith("Bearer ")) {
            return bearerToken.substring(7);
        }

        return null;
    }

    // ======================== 菜单构建 ========================
    //
    // 🔴 issue #5217 裁决：**图标是前端专属 —— 服务端不下发图标**。
    // 真实侧边栏 `frontend/admin-web/src/config/menu.ts` 是图标的唯一真值源；本类只下发
    // key / name / path / children。依据（实测，非推断）：前端对「登录下发菜单」的读取点只有
    // 类型声明与 store 透传（`frontend/admin-web/src/types/index.ts` 的 `User.menus` 与
    // `frontend/admin-web/src/store/auth.ts`），**没有任何生产读取点**读 `menus[].icon`；
    // 真实侧边栏 `frontend/admin-web/src/components/layout/Sidebar.tsx` 的图标解析（`iconMap[...]`）
    // 取自 `@/config/menu`。故此前服务端那份 `icon` 是**无人消费、只会与前端漂移**的雷
    // （实证：`production-piecework` 前端 `Calculator` / 服务端 `Coins`）。
    // 守卫：`tests/unit_ci_workflows/test_menu_three_sources_are_isomorphic.py`。

    /**
     * 平台管理员菜单
     */
    private List<UserInfoResponse.MenuItem> buildPlatformAdminMenus() {
        List<UserInfoResponse.MenuItem> menus = new java.util.ArrayList<>();

        // 注：入驻审批页已废弃（2026-08-30 起商家入驻由 AI 自动甄别开通，
        // 不再需要人工审批页面；审批接口仍保留供 API 兜底应急）。
        menus.add(UserInfoResponse.MenuItem.builder()
                .key("platform-dashboard").name("平台概览").path("/platform-dashboard").build());
        menus.add(UserInfoResponse.MenuItem.builder()
                .key("tenants").name("租户管理").path("/tenants").build());
        menus.add(UserInfoResponse.MenuItem.builder()
                .key("platform-settings").name("平台设置").path("/platform-settings").build());

        return menus;
    }

    /**
     * 根据权限构建菜单列表（匹配前端侧边栏结构 — #2969 七大组）
     */
    private List<UserInfoResponse.MenuItem> buildMenusByPermissions(List<String> permissions) {
        boolean isAll = permissions.contains("*");

        List<UserInfoResponse.MenuItem> menus = new java.util.ArrayList<>();

        // 🔴 issue #5271 菜单重设计：本方法**逐组、逐项镜像**前端
        // `frontend/admin-web/src/config/menu.ts` 的 `menuGroups` + `standaloneItems`
        // —— 组 key / 组名 / 组顺序 / 组内 key / name / path / 顺序全一致，权限判定与 `permissionCode` 同码。
        // 本列表是登录后下发的侧边栏菜单面（`UserInfoResponse.menus`），与 `MenuController.MENU_TREE`
        // （岗位权限/员工权限页消费）、前端 `config/menu.ts`（真实侧边栏）**三处同构**；
        // 判据：tests/unit_ci_workflows/test_menu_three_sources_are_isomorphic.py。
        // 🔴 issue #5217 裁决：**图标是前端专属**（服务端不下发 icon）—— 本方法只写 key/name/path。
        //
        // 🔴 2026-11-06（用户裁定「生意管家菜单调整」）：八大组 ——
        //   客户服务 / 订单/商品 / 生产管理 / 质量管理 / 仓储/物料 / 财务 / 供应链 / 组织管理；
        //   尾席位「生产设置」插入在**供应链组之后、组织管理组之前**（与前端
        //   `STANDALONE_TOP_AFTER_GROUP_KEY = 'supply-chain'` 表达同一位置）。
        //   本轮**只动信息架构**：权限码 / 路径 / 门控一字不动 ⇒ 零授权 delta。
        //
        // ⚠️ 解析器口径（`test_agent_permission_parity.py` 的 `_iter_menu_auth`）：
        //   形态必须是 `if (isAll || permissions.contains("码")) {` **紧跟** `var.add(menuItem(...))`
        //   —— `{` 与 `.add` 之间插入任何一行（注释也一样）⇒ 该项**静默从读数里消失**（实测踩过）。
        //   所以每个 `add` 的注释一律写在 `if` **之外**。

        // 经营报表（issue #5699 P4：节点码 = 该页第一屏读码 `dashboard:view`）——
        // **最前席位**（本方法**首个**顶层 add；三源同构守卫按顶层布局序列比对，含位置）。
        // issue #8852（用户 2026-11-09）：「经营概览」+「报表中心」合并为**一个页面**「经营报表」
        // ⇒ 顶层只剩一个经营数据面节点；key / path / 码一字不动（`dashboard` / `/dashboard` /
        // `dashboard:view`，登录落点与旧深链都不变，零授权 delta）。
        if (isAll || permissions.contains("dashboard:view")) {
            menus.add(menuItem("dashboard", "经营报表", "/dashboard"));
        }

        // 客户服务分组（#5778 新建；2026-11-06 用户给定组内顺序 = 在线接待 → 售后工单 → 知识库）
        // 🔴 组内顺序**必须**逐字镜像 `menu.ts` 的 `customer-service` 组（三源同构守卫按前缀子序列比对）。
        // 🔴 #5271 收口：旧实现多一个 `chat`「生意管家 · 在线对话」节点（#3094 从侧边栏移除后服务端没跟）
        // —— 已删除，本组**不得**再长回该节点。
        List<UserInfoResponse.MenuItem> customerServiceChildren = new java.util.ArrayList<>();
        if (isAll || permissions.contains("agent:session:view") || permissions.contains("agent:session") || permissions.contains("agent:session:manage")) {
            customerServiceChildren.add(menuItem("human-sessions", "在线接待", "/agent-workspace/human-sessions"));
        }
        // issue #5246（已合入 main）：售后工单节点用**读**码 `after_sales:view`（原写码 `order:refund`）。
        if (isAll || permissions.contains("after_sales:view")) {
            customerServiceChildren.add(menuItem("after-sales", "售后工单", "/after-sales"));
        }
        // issue #5246：知识库节点用**读**码 `knowledge:view`（「看知识库」与「改知识库」是两件事）；
        // 用户 2026-09-29 裁定：知识库留在本组内（不单独成项、不沉底）。
        if (isAll || permissions.contains("knowledge:view")) {
            customerServiceChildren.add(menuItem("knowledge", "知识库", "/knowledge"));
        }
        if (!customerServiceChildren.isEmpty()) {
            menus.add(menuGroup("customer-service", "客户服务", customerServiceChildren));
        }
        // 订单/商品分组（2026-11-06 新组）：旧「交易管理」（销售订单 / 财务对账）+ 旧「基础资料」
        // （商品管理 / 客户列表 / 供应商 / 价格本）合并 —— 用户本轮把「销售订单 / 商品管理 / 价格本 /
        // 客户列表」定为同一组（开单链：卖什么 → 什么价 → 卖给谁 → 成交）。
        // ⚠️ 一条 add 一个 if（`_iter_menu_auth` 的解析形态；两个 add 塞一个 if 会让解析器只认第一条）。
        List<UserInfoResponse.MenuItem> orderProductChildren = new java.util.ArrayList<>();
        // RBAC v2（#10023）：节点码 order:view；旧码 order:list 经兼容继续可见（存量快照不重写）
        if (isAll || permissions.contains("order:view") || permissions.contains("order:list") || permissions.contains("order:manage")) {
            orderProductChildren.add(menuItem("orders", "订单管理", "/orders"));
        }
        if (isAll || permissions.contains("product:view") || permissions.contains("product:list") || permissions.contains("product:manage")) {
            orderProductChildren.add(menuItem("products", "商品管理", "/products"));
        }
        if (isAll || permissions.contains("order:list")) {
            orderProductChildren.add(menuItem("price-books", "价格本", "/price-books"));
        }
        if (isAll || permissions.contains("customer:view")) {
            orderProductChildren.add(menuItem("customers", "客户列表", "/customers"));
        }
        // 🔴 2026-10-24（issue #7593）：审批中心菜单节点已撤除（入口改顶栏 `ApprovalBell`）——
        // 页面 `/approvals` 与路由守卫（`finance:view`）一字不动 ⇒ 零授权 delta。
        if (!orderProductChildren.isEmpty()) {
            menus.add(menuGroup("orders-products", "订单/商品", orderProductChildren));
        }

        // 生产管理分组（#6580 起「加工项管理 / 工艺配置」菜单项已移除；2026-11-06 计件工资移出本组）。
        // 三个节点**必须与 MenuController 的静态权限树、前端 config/menu.ts 三处同构**；漏一处
        // 就是「岗位权限页勾得动、侧边栏看不到」（#4203 点名的同族坑）。
        List<UserInfoResponse.MenuItem> productionChildren = new java.util.ArrayList<>();
        // issue #5291：作业单按生产域**读**码门控；批量派单沿用 processing:view（#5699 P4 = 该页读码）。
        if (isAll || permissions.contains("production:view")) {
            productionChildren.add(menuItem("production-board", "作业单", "/production"));
        }
        if (isAll || permissions.contains("processing:view")) {
            productionChildren.add(menuItem("production-pool", "批量派单", "/production/pool"));
        }
        if (!productionChildren.isEmpty()) {
            menus.add(menuGroup("production-center", "生产管理", productionChildren));
        }
        // 质量管理分组（issue #8086 拆出独立组；2026-11-06 组名由「质量」正名为「质量管理」）。
        // 权限码本组不动（production:inspect / after_sales:view），拆码见 issue #8087。
        List<UserInfoResponse.MenuItem> qualityChildren = new java.util.ArrayList<>();
        // 质检记录（issue #7140 = #5652 的商家面）：节点码 = 该页三个端点的**方法级**
        // `production:inspect`（写与读同一把尺子）—— 只授质检员 + 管理员（用户 2026-10-17 裁定）。
        if (isAll || permissions.contains("production:inspect")) {
            qualityChildren.add(menuItem("quality-inspections", "质检记录", "/quality-inspections"));
        }
        // 返工单（issue #7377）：节点码 = 该页第一屏读端点码 `after_sales:view`（与售后工单同码）。
        if (isAll || permissions.contains("after_sales:view")) {
            qualityChildren.add(menuItem("rework-orders", "返工单", "/rework-orders"));
        }
        if (!qualityChildren.isEmpty()) {
            menus.add(menuGroup("quality", "质量管理", qualityChildren));
        }

        // 仓储/物料分组（2026-11-06：组名由「仓储与物料」正名；入库单由供应链移入并排第一）。
        // 组内顺序 = 用户逐字：入库单 → 盘点单 → 出库单 → 发货单 → 库存明细 → 余料台账 → 省料分析。
        // 🔴 入库单（V111，issue #5034）权限码**独立**（inbound:view）且必须落在**自己的 if** 里：
        // 入库是仓储动作、不是加工动作 —— 塞进 processing:manage 的判定会让
        // 「有 inbound:view、没有 processing:manage」的仓管看不到菜单（#4203 同族坑）。
        List<UserInfoResponse.MenuItem> inventoryChildren = new java.util.ArrayList<>();
        if (isAll || permissions.contains("inbound:view")) {
            inventoryChildren.add(menuItem("inbound-orders", "入库单", "/inbound-orders"));
        }
        // 盘点单（issue #7373；issue #8087：改挂 `stock:view`）。
        if (isAll || permissions.contains("stock:view")) {
            inventoryChildren.add(menuItem("stocktakes", "盘点单", "/stocktakes"));
        }
        // 出库单（V196 / issue #7750）：与「入库单」对称的出口单据；issue #8087：`stock:view`。
        if (isAll || permissions.contains("stock:view")) {
            inventoryChildren.add(menuItem("outbound-orders", "出库单", "/outbound-orders"));
        }
        // 发货单（issue #5939）：码 = `order:list` ⇒ 零授权 delta（能看订单的人就能看发货单）。
        if (isAll || permissions.contains("order:list")) {
            inventoryChildren.add(menuItem("shipments", "发货单", "/shipments"));
        }
        // 库存明细（issue #6404）：码 = 该端点**方法级** `product:list`（逐字同码，不新造码）。
        if (isAll || permissions.contains("product:list")) {
            inventoryChildren.add(menuItem("stock-ledger", "库存明细", "/stock-ledger"));
        }
        // 余料台账（issue #5191）：码沿用 processing:manage（与 RemnantController 类级码同码）。
        if (isAll || permissions.contains("processing:manage")) {
            inventoryChildren.add(menuItem("production-remnants", "余料台账", "/production/remnants"));
        }
        // 省料分析（issue #5159；issue #5699 P4：节点码收敛到该页第一屏读码 `product:list`）。
        if (isAll || permissions.contains("product:list")) {
            inventoryChildren.add(menuItem("production-saving-board", "省料分析", "/production/saving-board"));
        }
        if (!inventoryChildren.isEmpty()) {
            menus.add(menuGroup("inventory-center", "仓储/物料", inventoryChildren));
        }

        // 财务分组（2026-11-06 新组）：财务对账 + 计件工资（后者由生产管理移入 —— 计件是结算）。
        // 组内顺序 = 用户逐字：先对客户账、再对工人账。
        List<UserInfoResponse.MenuItem> financeChildren = new java.util.ArrayList<>();
        if (isAll || permissions.contains("finance:view")) {
            financeChildren.add(menuItem("finance", "财务对账", "/finance"));
        }
        // 计件工资（issue #5291）：码 = 生产域**读**码 `production:view`；issue #5675：与该页第一屏读端点同码。
        if (isAll || permissions.contains("production:view")) {
            financeChildren.add(menuItem("production-piecework", "计件工资", "/production/piecework"));
        }
        if (!financeChildren.isEmpty()) {
            menus.add(menuGroup("finance-center", "财务", financeChildren));
        }

        // 供应链分组（issue #7369）：2026-11-06 组内顺序 = 采购单 → 供应商；入库单已移入「仓储/物料」。
        // ⚠️ issue #8087：采购单 / 供应商各有独立读码（purchase:view / supplier:view）。
        List<UserInfoResponse.MenuItem> supplyChainChildren = new java.util.ArrayList<>();
        if (isAll || permissions.contains("purchase:view")) {
            supplyChainChildren.add(menuItem("purchase-orders", "采购单", "/purchase-orders"));
        }
        if (isAll || permissions.contains("supplier:view")) {
            supplyChainChildren.add(menuItem("suppliers", "供应商", "/suppliers"));
        }
        if (!supplyChainChildren.isEmpty()) {
            menus.add(menuGroup("supply-chain", "供应链", supplyChainChildren));
        }

        // 🔴 尾席位一级项：**生产设置**（2026-10-09 issue #6580 由「企业基础信息」改名、从
        // `org-center` 组移出；2026-11-06 用户裁定：**排在供应链之后、组织管理之前**）。
        // 位置在**三处**同批表达：本处 add 的顺序 / `MenuController.MENU_TREE` 的顶层节点顺序 /
        // 前端 `menu.ts` 的 `standaloneTopItems` + `STANDALONE_TOP_AFTER_GROUP_KEY`；路径不变（`/settings`）。
        // 🔴 **码由 `system:manage` 改为 `production:view`**（用户裁定选 A）：它是合并后生产配置面
        // **唯一的入口**，而真实配置者 `operator` / `product_manager` 持 `production:view`、**不持**
        // `system:manage` ⇒ 不换码 = 该菜单对他们恒不可见。经营域的 `system:manage` 可授予面由
        // `MenuController` 的 org-center 组那个权限码节点保住。
        if (isAll || permissions.contains("production:view")) {
            menus.add(menuItem("settings", "生产设置", "/settings"));
        }

        // 组织管理分组（员工管理 / 岗位权限 / 操作日志）
        List<UserInfoResponse.MenuItem> orgChildren = new java.util.ArrayList<>();
        if (isAll || permissions.contains("employee:view") || permissions.contains("employee:list") || permissions.contains("employee:manage")) {
            orgChildren.add(menuItem("employees", "员工管理", "/employees"));
        }
        // issue #5291：岗位权限节点改挂**读**码 `system:view`。
        if (isAll || permissions.contains("system:view")) {
            orgChildren.add(menuItem("roles", "岗位权限", "/roles"));
        }
        // 操作日志（issue #10561）：与读端点同码 `system:manage`（仅管理员可见）；路径不变。
        if (isAll || permissions.contains("system:manage")) {
            orgChildren.add(menuItem("audit-logs", "操作日志", "/settings/audit-logs"));
        }
        // 企业资料（issue #10828）：从「生产设置」目录摘出，作为「组织管理」二级菜单；码 = 读端点码 system:manage。
        if (isAll || permissions.contains("system:manage")) {
            orgChildren.add(menuItem("enterprise-profile", "企业资料", "/settings/enterprise"));
        }
        if (!orgChildren.isEmpty()) {
            menus.add(menuGroup("org-center", "组织管理", orgChildren));
        }

        // 通知中心：全员可见（与顶栏铃铛一致，无权限码限制）
        menus.add(menuItem("notifications", "通知中心", "/notifications"));

        return menus;
    }

    private UserInfoResponse.MenuItem menuItem(String key, String name, String path) {
        return UserInfoResponse.MenuItem.builder()
                .key(key).name(name).path(path).build();
    }

    private UserInfoResponse.MenuItem menuGroup(String key, String name,
                                                 List<UserInfoResponse.MenuItem> children) {
        return UserInfoResponse.MenuItem.builder()
                .key(key).name(name).children(children).build();
    }

    /**
     * 手机号脱敏（日志用）：138****8000
     */
    private String maskPhone(String phone) {
        if (phone == null || phone.length() < 7) {
            return phone;
        }
        return phone.substring(0, 3) + "****" + phone.substring(phone.length() - 4);
    }
}
