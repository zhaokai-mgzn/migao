// case_ids: API-010, CU-006, PG-021, STK-002
package com.migao.admin.service;

import com.migao.admin.dto.LoginRequest;
import com.migao.admin.dto.LoginResponse;
import com.migao.admin.entity.Tenant;
import com.migao.admin.entity.User;
import com.migao.admin.mapper.PlatformAdminMapper;
import com.migao.admin.mapper.TenantMapper;
import com.migao.admin.mapper.UserIdentityMapper;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.security.AuthAuditLogger;
import com.migao.admin.security.JwtTokenProvider;
import com.migao.admin.security.LoginFailureGuard;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import jakarta.servlet.http.HttpServletResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * AuthService 单元测试
 */
@ExtendWith(MockitoExtension.class)
class AuthServiceTest {

    @InjectMocks
    private AuthService authService;

    @Mock
    private UserService userService;

    @Mock
    private RoleService roleService;

    @Mock
    private WechatService wechatService;

    @Mock
    private SmsService smsService;

    @Mock
    private JwtTokenProvider jwtTokenProvider;

    @Mock
    private PasswordEncoder passwordEncoder;

    @Mock
    private StringRedisTemplate redisTemplate;

    /** 真注册表（不是 mock）：断言「吊销检查不可执行」确实留下了可观测读数（issue #4866）。 */
    @Spy
    private SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();

    @Mock
    private ValueOperations<String, String> valueOperations;

    @Mock
    private PlatformAdminMapper platformAdminMapper;

    @Mock
    private UserMapper userMapper;

    /** issue #5792：`Capabilities.aiService` 的租户级判定走它（方案 B） */
    @Mock
    private com.migao.admin.mapper.PermissionMapper permissionMapper;

    @Mock
    private TenantMapper tenantMapper;

    @Mock
    private UserIdentityMapper userIdentityMapper;

    @Mock
    private CustomerService customerService;

    /** 登录失败计数（issue #5531）：本类不测它 ⇒ 用 mock（默认未锁定 ⇒ 既有行为不变）。 */
    @Mock
    private LoginFailureGuard loginFailureGuard;
    /** 认证审计（issue #9591）：本类断言「登录/失败/登出都留痕」；默认无副作用。 */
    @Mock
    private AuthAuditLogger authAuditLogger;

    private User testUser;
    private LoginRequest loginRequest;

    @BeforeEach
    void setUp() {
        // 设置 @Value 字段
        ReflectionTestUtils.setField(authService, "cookieName", "access_token");
        ReflectionTestUtils.setField(authService, "cookieDomain", "");
        ReflectionTestUtils.setField(authService, "cookiePath", "/");
        ReflectionTestUtils.setField(authService, "cookieSecure", true);
        ReflectionTestUtils.setField(authService, "cookieHttpOnly", true);
        ReflectionTestUtils.setField(authService, "cookieSameSite", "strict");

        // 构造测试用户
        testUser = User.builder()
                .id("user-001")
                .tenantId(1L)
                .phone("13800138000")
                .passwordHash("$2a$10$hashedPassword")
                .nickname("测试管理员")
                .avatar("https://example.com/avatar.png")
                .role("admin")
                .status("active")
                .build();

        // 构造登录请求
        loginRequest = new LoginRequest();
        loginRequest.setUsername("13800138000");
        loginRequest.setPassword("password123");
        loginRequest.setTenantId(1L);
    }

    // ======================== 登录测试 ========================

    @Test
    @DisplayName("密码登录已禁用 - 抛出认证异常 (#375)")
    void adminLogin_Disabled() {
        HttpServletResponse response = mock(HttpServletResponse.class);
        assertThatThrownBy(() -> authService.adminLogin(loginRequest, response))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("密码登录已禁用");
    }

    // ======================== Token 刷新测试 ========================

    @Test
    @DisplayName("Token 刷新成功")
    void refreshToken_Success() {
        // Given: 有效的 Refresh Token
        String refreshToken = "valid-refresh-token";
        when(jwtTokenProvider.validateToken(refreshToken)).thenReturn(true);
        when(jwtTokenProvider.isRefreshToken(refreshToken)).thenReturn(true);

        // Mock Claims
        io.jsonwebtoken.Claims mockClaims = mock(io.jsonwebtoken.Claims.class);
        when(mockClaims.getId()).thenReturn("jti-001");
        when(mockClaims.getExpiration()).thenReturn(new java.util.Date(System.currentTimeMillis() + 600000));
        when(jwtTokenProvider.getClaimsFromToken(refreshToken)).thenReturn(mockClaims);

        // Redis 黑名单检查：未吊销
        when(redisTemplate.hasKey("token:blacklist:jti-001")).thenReturn(false);

        when(jwtTokenProvider.getUserIdFromToken(refreshToken)).thenReturn("user-001");
        when(userService.getUserById("user-001")).thenReturn(testUser);
        when(userService.getUserRoles(testUser)).thenReturn(List.of("admin"));
        when(roleService.getUserPermissions("user-001")).thenReturn(List.of("*"));

        // issue #5485：刷新路径必须按数据库当前 must_change_password 重算标记 ⇒ 6 参重载
        when(jwtTokenProvider.generateAccessToken(eq("user-001"), eq(1L), eq("13800138000"),
                anyList(), anyList(), eq(false)))
                .thenReturn("new-access-token");
        when(jwtTokenProvider.generateRefreshToken("user-001", 1L))
                .thenReturn("new-refresh-token");
        when(jwtTokenProvider.getAccessTokenExpiration()).thenReturn(7200L);

        // 旧 Token 黑名单写入
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);

        HttpServletResponse response = mock(HttpServletResponse.class);

        // When: 刷新 Token
        LoginResponse result = authService.refreshToken(refreshToken, response);

        // Then: 验证新 Token
        assertThat(result).isNotNull();
        assertThat(result.getAccessToken()).isEqualTo("new-access-token");
        assertThat(result.getRefreshToken()).isEqualTo("new-refresh-token");
        assertThat(result.getUser().getId()).isEqualTo("user-001");
    }

    @Test
    @DisplayName("Token 刷新失败 - 无效的 Refresh Token")
    void refreshToken_InvalidToken() {
        // Given: 无效的 Refresh Token
        String refreshToken = "invalid-refresh-token";
        when(jwtTokenProvider.validateToken(refreshToken)).thenReturn(false);

        HttpServletResponse response = mock(HttpServletResponse.class);

        // When & Then: 应抛出异常
        assertThatThrownBy(() -> authService.refreshToken(refreshToken, response))
                .isInstanceOf(BusinessException.class)
                .hasMessage("无效的 Refresh Token");
    }

    @Test
    @DisplayName("Token 刷新失败 - Token 类型不是 Refresh")
    void refreshToken_NotRefreshToken() {
        // Given: Token 有效但不是 Refresh Token
        String accessToken = "access-token";
        when(jwtTokenProvider.validateToken(accessToken)).thenReturn(true);
        when(jwtTokenProvider.isRefreshToken(accessToken)).thenReturn(false);

        HttpServletResponse response = mock(HttpServletResponse.class);

        // When & Then: 应抛出异常
        assertThatThrownBy(() -> authService.refreshToken(accessToken, response))
                .isInstanceOf(BusinessException.class)
                .hasMessage("无效的 Refresh Token");
    }

    @Test
    @DisplayName("Token 刷新失败 - Token 已被吊销")
    void refreshToken_BlacklistedToken() {
        // Given: Token 已在黑名单中
        String refreshToken = "blacklisted-refresh-token";
        when(jwtTokenProvider.validateToken(refreshToken)).thenReturn(true);
        when(jwtTokenProvider.isRefreshToken(refreshToken)).thenReturn(true);

        io.jsonwebtoken.Claims mockClaims = mock(io.jsonwebtoken.Claims.class);
        when(mockClaims.getId()).thenReturn("jti-002");
        when(jwtTokenProvider.getClaimsFromToken(refreshToken)).thenReturn(mockClaims);

        // Redis 返回已存在
        when(redisTemplate.hasKey("token:blacklist:jti-002")).thenReturn(true);

        HttpServletResponse response = mock(HttpServletResponse.class);

        // When & Then: 应抛出已吊销异常
        assertThatThrownBy(() -> authService.refreshToken(refreshToken, response))
                .isInstanceOf(BusinessException.class)
                .hasMessage("Refresh Token 已吊销");
    }

    @Test
    @DisplayName("Token 刷新失败 - Redis 不可用 ⇒ fail-closed 拒绝（503 + 可观测读数）(#4866)")
    void refreshToken_RevocationCheckUnavailable_FailsClosed() {
        // Given: 吊销检查（Redis hasKey）抛异常 ⇒ 吊销状态**不可判定**
        String refreshToken = "valid-refresh-token";
        when(jwtTokenProvider.validateToken(refreshToken)).thenReturn(true);
        when(jwtTokenProvider.isRefreshToken(refreshToken)).thenReturn(true);

        io.jsonwebtoken.Claims mockClaims = mock(io.jsonwebtoken.Claims.class);
        when(mockClaims.getId()).thenReturn("jti-redis-down");
        when(jwtTokenProvider.getClaimsFromToken(refreshToken)).thenReturn(mockClaims);
        when(redisTemplate.hasKey("token:blacklist:jti-redis-down"))
                .thenThrow(new RuntimeException("Redis down"));

        HttpServletResponse response = mock(HttpServletResponse.class);

        // When & Then: 必须拒绝（改回「异常 ⇒ 放行」时本判据必红），且状态码/文案与实际「已吊销」不同
        assertThatThrownBy(() -> authService.refreshToken(refreshToken, response))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "AUTH_UNAVAILABLE")
                .hasFieldOrPropertyWithValue("httpStatus", 503);
        // 且必须留下可观测读数（不许静默）
        assertThat(meterRegistry.counter(AuthService.BLACKLIST_CHECK_UNAVAILABLE_METRIC).count()).isEqualTo(1.0);
    }

    @Test
    @DisplayName("Token 刷新失败 - 用户不存在")
    void refreshToken_UserNotFound() {
        // Given: Token 有效但用户已被删除
        String refreshToken = "valid-refresh-token";
        when(jwtTokenProvider.validateToken(refreshToken)).thenReturn(true);
        when(jwtTokenProvider.isRefreshToken(refreshToken)).thenReturn(true);

        io.jsonwebtoken.Claims mockClaims = mock(io.jsonwebtoken.Claims.class);
        when(mockClaims.getId()).thenReturn(null); // 无 jti
        when(jwtTokenProvider.getClaimsFromToken(refreshToken)).thenReturn(mockClaims);

        when(jwtTokenProvider.getUserIdFromToken(refreshToken)).thenReturn("user-deleted");
        when(userService.getUserById("user-deleted")).thenReturn(null);

        HttpServletResponse response = mock(HttpServletResponse.class);

        // When & Then: 应抛出用户不存在异常
        assertThatThrownBy(() -> authService.refreshToken(refreshToken, response))
                .isInstanceOf(BusinessException.class)
                .hasMessage("用户不存在");
    }

    // ======================== 登出测试 ========================

    @Test
    @DisplayName("登出 - 成功，Token 加入黑名单并清除 Cookie")
    void logout_Success() {
        // Given: 请求包含有效的 Cookie Token
        jakarta.servlet.http.HttpServletRequest request = mock(jakarta.servlet.http.HttpServletRequest.class);
        HttpServletResponse response = mock(HttpServletResponse.class);

        jakarta.servlet.http.Cookie tokenCookie = new jakarta.servlet.http.Cookie("access_token", "valid-token");
        when(request.getCookies()).thenReturn(new jakarta.servlet.http.Cookie[]{tokenCookie});

        io.jsonwebtoken.Claims mockClaims = mock(io.jsonwebtoken.Claims.class);
        when(mockClaims.getId()).thenReturn("jti-logout");
        when(mockClaims.getExpiration()).thenReturn(new java.util.Date(System.currentTimeMillis() + 600000));
        when(jwtTokenProvider.getClaimsFromToken("valid-token")).thenReturn(mockClaims);

        when(redisTemplate.opsForValue()).thenReturn(valueOperations);

        // When: 登出
        authService.logout(request, response);

        // Then: Token 被加入黑名单
        verify(valueOperations).set(eq("token:blacklist:jti-logout"), eq("1"), any(java.time.Duration.class));
    }

    @Test
    @DisplayName("登出 - 无 Token 时仅清除 Cookie")
    void logout_NoToken() {
        // Given: 请求无 Cookie 无 Authorization header
        jakarta.servlet.http.HttpServletRequest request = mock(jakarta.servlet.http.HttpServletRequest.class);
        HttpServletResponse response = mock(HttpServletResponse.class);

        when(request.getCookies()).thenReturn(null);
        when(request.getHeader("Authorization")).thenReturn(null);

        // When: 登出（不应抛异常）
        authService.logout(request, response);

        // Then: 未尝试操作 Redis
        verify(redisTemplate, never()).opsForValue();
    }

    // ======================== 微信公众号 OAuth 占位实现测试 ========================

    @Test
    @DisplayName("微信 H5 授权 URL 构建 - 抛出未实现异常")
    void buildWechatH5AuthorizeUrl_NotImplemented() {
        assertThatThrownBy(() -> authService.buildWechatH5AuthorizeUrl("tenant123", "https://example.com/callback"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("尚未实现");
    }

    @Test
    @DisplayName("微信 H5 OAuth 回调 - 抛出未实现异常")
    void handleWechatH5Callback_NotImplemented() {
        HttpServletResponse response = mock(HttpServletResponse.class);
        assertThatThrownBy(() -> authService.handleWechatH5Callback("auth-code", "state-123", response))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("尚未实现");
    }

    // ======================== 短信登录 - 同手机号跨租户歧义（审计 07 P1-2） ========================

    @Test
    @DisplayName("短信登录 - 同手机号多租户且未指定租户 → 拒绝（防登录落错租户）")
    void loginBySms_MultiTenantAmbiguity_Rejected() {
        User u1 = User.builder().id("u1").tenantId(1L).phone("13800138000").role("admin").status("active").build();
        User u2 = User.builder().id("u2").tenantId(2L).phone("13800138000").role("admin").status("active").build();

        when(smsService.verifyCode("13800138000", "123456")).thenReturn(true);
        when(platformAdminMapper.selectOne(any())).thenReturn(null);
        when(userMapper.selectActiveUsersByPhoneIgnoreTenant("13800138000")).thenReturn(List.of(u1, u2));

        assertThatThrownBy(() -> authService.loginBySms(
                "13800138000", "123456", null, mock(HttpServletResponse.class)))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("多个租户");
    }

    @Test
    @DisplayName("短信登录 - 多租户时按指定 tenantId 精确匹配")
    void loginBySms_MultiTenant_WithTenantId_SelectsCorrectTenant() {
        User u1 = User.builder().id("u1").tenantId(1L).phone("13800138000").role("admin").status("active").build();
        User u2 = User.builder().id("u2").tenantId(2L).phone("13800138000").role("admin").status("active").build();

        when(smsService.verifyCode("13800138000", "123456")).thenReturn(true);
        when(platformAdminMapper.selectOne(any())).thenReturn(null);
        when(userMapper.selectActiveUsersByPhoneIgnoreTenant("13800138000")).thenReturn(List.of(u1, u2));
        when(jwtTokenProvider.generateAccessToken(anyString(), anyLong(), anyString(), anyList(), anyList(), anyBoolean()))
                .thenReturn("jwt-token-2");
        when(jwtTokenProvider.generateRefreshToken(anyString(), anyLong())).thenReturn("refresh-token-2");
        when(jwtTokenProvider.getAccessTokenExpiration()).thenReturn(7200L);
        when(userService.getUserRoles(any())).thenReturn(List.of("admin"));
        when(roleService.getUserPermissions(anyString())).thenReturn(List.of("*"));
        when(tenantMapper.selectById(2L)).thenReturn(null); // 租户名查询可空

        LoginResponse resp = authService.loginBySms(
                "13800138000", "123456", 2L, mock(HttpServletResponse.class));

        assertThat(resp.getUser().getId()).isEqualTo("u2");
        verify(userService).getUserRoles(u2);
        // 审计 07 P1-5：登录响应不下发 refresh token（仅 HttpOnly cookie 承载）
        assertThat(resp.getRefreshToken()).isNull();
    }

    @Test
    @DisplayName("短信登录 - 多租户指定不存在的租户 → 拒绝")
    void loginBySms_MultiTenant_WrongTenantId_Rejected() {
        User u1 = User.builder().id("u1").tenantId(1L).phone("13800138000").role("admin").status("active").build();
        User u2 = User.builder().id("u2").tenantId(2L).phone("13800138000").role("admin").status("active").build();

        when(smsService.verifyCode("13800138000", "123456")).thenReturn(true);
        when(platformAdminMapper.selectOne(any())).thenReturn(null);
        when(userMapper.selectActiveUsersByPhoneIgnoreTenant("13800138000")).thenReturn(List.of(u1, u2));

        assertThatThrownBy(() -> authService.loginBySms(
                "13800138000", "123456", 9L, mock(HttpServletResponse.class)))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("未注册");
    }

    // ======================== 小程序登录（C 端，issue #3011） ========================

    @Test
    @DisplayName("小程序登录 - 新 openid 自动建号并落 CRM 客户档案")
    void miniProgramLogin_NewUser_CreatesCustomerProfile() {
        // given：租户存在且 active
        Tenant tenant = new Tenant();
        tenant.setId(1L);
        tenant.setStatus("active");
        when(tenantMapper.selectById(1L)).thenReturn(tenant);

        // 微信 code2Session 返回 openid
        WechatService.Code2SessionResult sessionResult = new WechatService.Code2SessionResult();
        sessionResult.setOpenid("openid_c_end_001");
        when(wechatService.code2Session("wx-code")).thenReturn(sessionResult);

        // 无既有身份 → 自动建号
        when(userIdentityMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null);
        when(userMapper.insert(any(User.class))).thenAnswer(inv -> {
            inv.getArgument(0, User.class).setId("user-mini-c-001");
            return 1;
        });
        when(userService.getUserRoles(any())).thenReturn(List.of("customer"));
        when(jwtTokenProvider.generateAccessToken(anyString(), anyLong(), anyString(), anyList()))
                .thenReturn("mini-jwt");
        when(jwtTokenProvider.generateRefreshToken(anyString(), anyLong())).thenReturn("mini-rt");
        when(jwtTokenProvider.getAccessTokenExpiration()).thenReturn(7200L);

        // when
        LoginResponse resp = authService.miniProgramLogin(
                "wx-code", 1L, mock(HttpServletResponse.class));

        // then：登录成功 + 自动创建 CRM 客户档案（幂等 upsert，渠道 wechat_mini）
        assertThat(resp).isNotNull();
        assertThat(resp.getUser().getId()).isEqualTo("user-mini-c-001");
        verify(customerService).createFromSession(eq(1L), eq("openid_c_end_001"), any(), eq("wechat_mini"), any());
    }

    @Test
    @DisplayName("小程序登录 - 已有 openid 登录同样刷新客户档案（createFromSession 幂等）")
    void miniProgramLogin_ExistingUser_RefreshesCustomerProfile() {
        // given：租户存在
        Tenant tenant = new Tenant();
        tenant.setId(1L);
        tenant.setStatus("active");
        when(tenantMapper.selectById(1L)).thenReturn(tenant);

        WechatService.Code2SessionResult sessionResult = new WechatService.Code2SessionResult();
        sessionResult.setOpenid("openid_existing");
        when(wechatService.code2Session("wx-code")).thenReturn(sessionResult);

        // 已存在身份 → 返回既有用户
        User existing = User.builder()
                .id("user-existing")
                .tenantId(1L)
                .nickname("微信用户")
                .role("customer")
                .status("active")
                .build();
        when(userIdentityMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(
                com.migao.admin.entity.UserIdentity.builder()
                        .userId("user-existing")
                        .tenantId(1L)
                        .openid("openid_existing")
                        .identityType("mini_program")
                        .build());
        when(userMapper.selectById("user-existing")).thenReturn(existing);
        when(userMapper.updateById(any(User.class))).thenReturn(1);
        when(userService.getUserRoles(any())).thenReturn(List.of("customer"));
        when(jwtTokenProvider.generateAccessToken(anyString(), anyLong(), anyString(), anyList()))
                .thenReturn("mini-jwt");
        when(jwtTokenProvider.generateRefreshToken(anyString(), anyLong())).thenReturn("mini-rt");
        when(jwtTokenProvider.getAccessTokenExpiration()).thenReturn(7200L);

        // when
        authService.miniProgramLogin("wx-code", 1L, mock(HttpServletResponse.class));

        // then：既有用户同样触发建档（刷新 last_active_at 语义）
        verify(customerService).createFromSession(eq(1L), eq("openid_existing"), any(), eq("wechat_mini"), any());
    }

    // ======================== 菜单 IA（issue #5271 七大组重排） ========================

    /**
     * 商户管理员菜单的**真值源**是前端 `frontend/admin-web/src/config/menu.ts` ——
     * 侧边栏由 {@code AuthService.buildMenusByPermissions} 生成，而「员工/岗位权限」页读的是
     * {@code MenuController} 的静态树；两边不同构就会出现「勾了权限却看不到菜单」/「菜单点不进」
     * （issue #4203 交付面表格）。本批用例把 menu.ts 的新 IA **逐组逐项抄成 Java 侧精确期望**。
     */

    /** 以指定权限集取回「商户管理员」的菜单面（即 buildMenusByPermissions 的输出）。 */
    // ── issue #5792：能力位 `aiService`（可插拔指标卡的开关；租户级判定）──

    @Test
    @DisplayName("issue #5792：`capabilities.aiService` 随**租户**是否持 `agent:session` 变 —— 三种情形逐条钉住")
    void capabilitiesExposeAiServiceByTenant() {
        authenticateAs("user-001", 1L);
        when(userService.getUserById("user-001")).thenReturn(testUser);
        when(roleService.getUserPermissions("user-001")).thenReturn(List.of("dashboard:view"));

        // ① 租户有任一岗位持会话读码 ⇒ 启用（看板可渲染 AI 接待占比）
        when(permissionMapper.tenantHasPermissionCode(1L, "agent:session")).thenReturn(true);
        assertThat(authService.getCurrentUser().getCapabilities().getAiService()).isTrue();

        // ② 租户无人持该码 ⇒ 不启用
        when(permissionMapper.tenantHasPermissionCode(1L, "agent:session")).thenReturn(false);
        assertThat(authService.getCurrentUser().getCapabilities().getAiService()).isFalse();

        // ③ 🔴 判定查询**失败** ⇒ 保守按「未启用」（宁可不显示该指标，也不显示来源不明的数字）
        when(permissionMapper.tenantHasPermissionCode(1L, "agent:session"))
                .thenThrow(new RuntimeException("db down"));
        assertThat(authService.getCurrentUser().getCapabilities().getAiService()).isFalse();

        clearAuthentication();
    }

    private List<com.migao.admin.dto.UserInfoResponse.MenuItem> menusForPermissions(String... permissions) {
        authenticateAs("user-001", 1L);
        when(userService.getUserById("user-001")).thenReturn(testUser);
        when(roleService.getUserPermissions("user-001")).thenReturn(List.of(permissions));
        com.migao.admin.dto.UserInfoResponse info = authService.getCurrentUser();
        clearAuthentication();
        return info.getMenus();
    }

    private static com.migao.admin.dto.UserInfoResponse.MenuItem groupByKey(
            List<com.migao.admin.dto.UserInfoResponse.MenuItem> menus, String key) {
        return menus.stream()
                .filter(m -> key.equals(m.getKey()))
                .findFirst()
                .orElseThrow(() -> new AssertionError("菜单缺少组 key = " + key + "（实得 keys = "
                        + menus.stream()
                        .map(com.migao.admin.dto.UserInfoResponse.MenuItem::getKey).toList() + "）"));
    }

    private static List<String> keysOf(List<com.migao.admin.dto.UserInfoResponse.MenuItem> items) {
        return items.stream().map(com.migao.admin.dto.UserInfoResponse.MenuItem::getKey).toList();
    }

    private static List<String> namesOf(List<com.migao.admin.dto.UserInfoResponse.MenuItem> items) {
        return items.stream().map(com.migao.admin.dto.UserInfoResponse.MenuItem::getName).toList();
    }

    private static List<String> pathsOf(List<com.migao.admin.dto.UserInfoResponse.MenuItem> items) {
        return items.stream().map(com.migao.admin.dto.UserInfoResponse.MenuItem::getPath).toList();
    }

    /** 组名 + 全部子项名的扁平表 —— 负控必须看扁平表（只看顶层名会漏掉「组还在、项没了」）。 */
    private static List<String> allNames(List<com.migao.admin.dto.UserInfoResponse.MenuItem> menus) {
        List<String> out = new java.util.ArrayList<>();
        for (com.migao.admin.dto.UserInfoResponse.MenuItem m : menus) {
            out.add(m.getName());
            if (m.getChildren() != null) {
                m.getChildren().forEach(c -> out.add(c.getName()));
            }
        }
        return out;
    }

    @Test
    @DisplayName("全权账号：最前席位「经营报表」+ 八个组 + 尾席位「企业基础设置」（供应链之后）+ 通知中心**逐组逐项**镜像 menu.ts")
    void currentUserMenusMirrorFrontendIaForAllPermissions() {
        List<com.migao.admin.dto.UserInfoResponse.MenuItem> menus = menusForPermissions("*");

        // 🔴 2026-10-17（issue #7087，用户裁定）：「工作台」组**整组撤销** ⇒ 顶层第 0 项 = **最前席位**
        // 一级项「经营看板」（前端 `menu.ts` 的 `standaloneHeadItems` 的对应物），随后才是五个组；
        // 「每日简报」菜单项删除。尾席位沿用 #6457 的口径（**所有分组之后**：商品管理 → 企业基础设置
        // → 通知中心）—— 与前端渲染顺序逐项一致。
        // 🔴 2026-11-09（issue #8852）：「经营概览」+「报表中心」合并为一页「经营报表」⇒
        // 最前席位只剩**一项**（key / path / 码一字不动 ⇒ 零授权 delta）。
        // 🔴 2026-10-29（issue #8086）：新增「基础资料」（客户服务之后）与「质量」（生产管理之后）；
        // 商品管理降入「基础资料」组 ⇒ 尾席位只剩「企业基础设置」。
        // 🔴 2026-11-06（用户裁定「生意管家菜单调整」）：旧「交易管理」+「基础资料」合并为
        // 「订单/商品」（`orders-products`）、新增「财务」（`finance-center`）、「质量」正名
        // 「质量管理」、「仓储与物料」正名「仓储/物料」；尾席位「企业基础设置」改插在
        // **供应链之后、组织管理之前**（不再是「所有分组之后」）。
        assertThat(keysOf(menus)).containsExactly(
                "dashboard", "customer-service", "orders-products",
                "production-center", "quality", "inventory-center", "finance-center",
                "supply-chain", "settings", "org-center", "notifications");
        assertThat(namesOf(menus)).containsExactly(
                "经营报表", "客户服务", "订单/商品",
                "生产管理", "质量管理", "仓储/物料", "财务",
                "供应链", "企业基础设置", "组织管理", "通知中心");

        // 🔴 #7087：最前席位 = 「经营看板」**顶层一级项**（不是组）—— key / name / path 三项逐值，
        // 且 `children` 为空（旧形态是 `workspace` 组，组内两个节点：经营看板 + 每日简报）。
        var dashboard = menus.get(0);
        assertThat(dashboard.getKey()).isEqualTo("dashboard");
        assertThat(dashboard.getName()).isEqualTo("经营报表");
        assertThat(dashboard.getPath()).isEqualTo("/dashboard");
        assertThat(dashboard.getChildren()).isNullOrEmpty();
        // 反向：旧「工作台」组（含空组形态）与「每日简报」项都不再下发
        assertThat(keysOf(menus)).doesNotContain("workspace", "briefing");
        assertThat(allNames(menus)).doesNotContain("工作台", "每日简报");

        // 客户服务组（2026-11-06 用户给定顺序：在线接待 → 售后工单 → 知识库）
        var cs = groupByKey(menus, "customer-service");
        assertThat(keysOf(cs.getChildren()))
                .containsExactly("human-sessions", "after-sales", "knowledge");
        assertThat(pathsOf(cs.getChildren())).containsExactly(
                "/agent-workspace/human-sessions", "/after-sales", "/knowledge");

        // 订单/商品组（2026-11-06 用户给定顺序）：销售订单 → 商品管理 → 价格本 → 客户列表
        var trade = groupByKey(menus, "orders-products");
        assertThat(trade.getName()).isEqualTo("订单/商品");
        assertThat(keysOf(trade.getChildren()))
                .containsExactly("orders", "products", "price-books", "customers");
        assertThat(pathsOf(trade.getChildren())).containsExactly(
                "/orders", "/products", "/price-books", "/customers");

        var production = groupByKey(menus, "production-center");
        // 🔴 2026-10-09（issue #6580）：本组**由 5 项收拢为 3 项** —— 「加工项管理」
        //（`processing`）「工艺配置」（`production-process`）两个菜单项按用户裁定移除
        //（功能体并入一级项「企业基础设置」页内的配置域；旧路径保留为重定向）。
        // 🔴 2026-10-17（issue #7140）：本组新增「质检记录」（`production:inspect`）
        // 🔴 2026-10-23（issue #7377）：本组新增「返工单」（`after_sales:view`，复用售后读码 ⇒ 零授权 delta）
        // 🔴 #8086：质检记录 / 返工单拆到「质量」组
        // 2026-11-06：计件工资移入「财务」组 ⇒ 本组 = 作业单 → 批量派单
        assertThat(keysOf(production.getChildren())).containsExactly(
                "production-board", "production-pool");
        assertThat(pathsOf(production.getChildren())).containsExactly(
                "/production", "/production/pool");

        // 质量组（#8086 新建）：质检记录 / 返工单（拆组不改码）
        var quality = groupByKey(menus, "quality");
        assertThat(quality.getName()).isEqualTo("质量管理");
        assertThat(keysOf(quality.getChildren())).containsExactly(
                "quality-inspections", "rework-orders");

        // 供应链（2026-11-06 用户给定顺序）：采购单 → 供应商（入库单已移回仓储/物料）
        var supplyChain = groupByKey(menus, "supply-chain");
        assertThat(keysOf(supplyChain.getChildren())).containsExactly(
                "purchase-orders", "suppliers");
        // 仓储/物料（2026-11-06 用户给定顺序）：进 → 盘 → 出 → 发 → 账 → 台账 → 分析
        var inventory = groupByKey(menus, "inventory-center");
        assertThat(inventory.getName()).isEqualTo("仓储/物料");
        assertThat(keysOf(inventory.getChildren())).containsExactly(
                "inbound-orders", "stocktakes", "outbound-orders", "shipments", "stock-ledger",
                "production-remnants", "production-saving-board");
        assertThat(pathsOf(inventory.getChildren())).containsExactly(
                "/inbound-orders", "/stocktakes", "/outbound-orders", "/shipments", "/stock-ledger",
                "/production/remnants", "/production/saving-board");
        // 财务（2026-11-06 新建）：财务对账 → 计件工资
        var finance = groupByKey(menus, "finance-center");
        assertThat(finance.getName()).isEqualTo("财务");
        assertThat(keysOf(finance.getChildren())).containsExactly("finance", "production-piecework");
        assertThat(pathsOf(finance.getChildren())).containsExactly("/finance", "/production/piecework");

        var org = groupByKey(menus, "org-center");
        // 🔴 issue #6580：「企业基础设置」由本组**升为顶层一级项**；issue #10561：新增二级菜单「操作日志」
        //（该页经营域的权限码仍在 `MenuController` 的权限树上以 `企业基础设置（经营域）` 节点保留）。
        assertThat(keysOf(org.getChildren())).containsExactly("employees", "roles", "audit-logs");
        assertThat(pathsOf(org.getChildren())).containsExactly("/employees", "/roles", "/settings/audit-logs");

        // #3094/#5271：旧 `chat`「生意管家 · 在线对话」节点已删除；「会话监控」从来不在侧边栏里
        assertThat(allNames(menus)).doesNotContain("生意管家 · 在线对话", "会话监控");
        // #5271/#5778：旧「客户管理」组（`customer-center`）不再存在（本轮新建的是 `customer-service`）
        assertThat(keysOf(menus)).doesNotContain("customer-center", "product-center",
                "smart-customer-service");
        assertThat(allNames(menus)).doesNotContain("客户管理", "商品与加工项", "智能客服");
        // 🔴 #8086：商品管理已进「基础资料」组（不再是顶层一级项），仍在下发菜单里
        assertThat(allNames(menus)).contains("商品管理");
        // 🔴 issue #6580：第 2 个一级项改为「企业基础设置」（原「参数总览」的席位）——同样不在
        // `orgChildren` 里（它是顶层 `menuItem`），路径 = `/settings`。
        assertThat(allNames(menus)).contains("企业基础设置");
        assertThat(pathsOf(menus)).contains("/settings");
    }

    @Test
    @DisplayName("生产管理组（2026-11-06：计件工资移入「财务」）：production:view = 作业单，批量派单 = processing:view")
    void currentUserMenusExposeProductionGroup() {
        // issue #5291：生产域新增**读**码 `production:view` —— 「看得见这一页」与「改得动生产数据」
        // 就此分开；**批量派单**仍按 `processing:manage`（同组不同权，其读端点用 processing:view、
        // 且无 Agent 工具调用 ⇒ 不在本单射程）。
        List<com.migao.admin.dto.UserInfoResponse.MenuItem> readOnly = menusForPermissions("production:view");

        var production = groupByKey(readOnly, "production-center");
        assertThat(production.getName()).isEqualTo("生产管理");
        // 🔴 issue #6580：「加工项管理」「工艺配置」两个菜单项已移除（功能体并入一级项
        // 「企业基础设置」页内的配置域）⇒ 只持 `production:view` 时本组剩「作业看板 + 计件工资」。
        assertThat(namesOf(production.getChildren()))
                .containsExactly("作业单");
        assertThat(pathsOf(production.getChildren())).containsExactly("/production");
        // 计件工资已移入「财务」组 ⇒ 同持 `production:view` 时它在 finance-center 里可见
        assertThat(namesOf(groupByKey(readOnly, "finance-center").getChildren()))
                .containsExactly("计件工资");
        // 同组不同权：批量派单**不**随读码一起出现（拆码没有变成「一组一起放行」）
        assertThat(allNames(readOnly)).doesNotContain("批量派单");
        // 同批：两个已移除的菜单项**不得**再出现在下发菜单里（否则就是「服务端仍发、侧边栏不认」）
        assertThat(allNames(readOnly)).doesNotContain("加工项管理", "工艺配置");
        // 🔴 issue #6580：一级项「企业基础设置」的节点码 = `production:view` ⇒ 持该码即可见
        assertThat(allNames(readOnly)).contains("企业基础设置");

        // 🔴 issue #5699（P4，子菜单粒度）之后**各页按自己的码**门控（不再「同组一起放行」）：
        //   · production:view ⇒ 作业看板 + 计件工资（+ #6580 起的一级项「企业基础设置」）
        //   · processing:view ⇒ 批量派单（其页面读码）
        //   · product:list ⇒ 省料看板（其页面读码）
        // 反向断言（只持 processing:manage）：生产管理组**整组不出现**（该组没有任何节点再挂 manage），
        // 「仓储与物料」组只剩余料台账；入库单（inbound:view）**不出现** —— 证明入库单确实挂在
        // **独立的**权限判定上，而不是被并进 processing:manage。
        List<com.migao.admin.dto.UserInfoResponse.MenuItem> manageOnly = menusForPermissions("processing:manage");
        assertThat(keysOf(manageOnly)).doesNotContain("production-center");
        var inventory = groupByKey(manageOnly, "inventory-center");
        assertThat(namesOf(inventory.getChildren())).containsExactly("余料台账");
        assertThat(allNames(manageOnly)).doesNotContain("入库单", "批量派单", "省料分析", "工艺配置", "企业基础设置");

        // 新码持有者的正向读数（各自只点亮自己那一页 ⇒ 证明节点码 ≡ 页面读码）
        var poolOnly = groupByKey(menusForPermissions("processing:view"), "production-center");
        assertThat(namesOf(poolOnly.getChildren())).containsExactly("批量派单");
        // issue #6404：`product:list` 现在点亮**两页**（省料看板 + 库存明细）—— 与「销售订单 / 发货单」
        // 同取 `order:list` 同式：**同码 ≠ 同权**，两页各自的读端点注解就是这个码。
        // ⚠️ 2026-10-06（issue #6457）：组内顺序变为「进 → 账 → 出 → 台账 → 分析」
        // ⇒ 本权限集（只有这两页可见）的顺序是**库存明细 → 省料看板**。
        var savingOnly = groupByKey(menusForPermissions("product:list"), "inventory-center");
        assertThat(namesOf(savingOnly.getChildren())).containsExactly("库存明细", "省料分析");
    }

    @Test
    @DisplayName("🔴 #7087 + #8852：最前席位「经营报表」；持 dashboard:view 时点亮它 + 通知中心")
    void currentUserMenusExposeDashboardAsTopLevelItem() {
        List<com.migao.admin.dto.UserInfoResponse.MenuItem> menus = menusForPermissions("dashboard:view");

        // 旧形态 = 「工作台」组（组内 经营看板 + 每日简报）；#7087 起组没了、简报项没了。
        // 🔴 #8852：`dashboard:view` 只由一个最前席位一级项承载（经营报表）。
        assertThat(keysOf(menus)).containsExactly("dashboard", "notifications");
        var dashboard = menus.get(0);
        assertThat(dashboard.getName()).isEqualTo("经营报表");
        assertThat(dashboard.getPath()).isEqualTo("/dashboard");
        assertThat(dashboard.getChildren()).isNullOrEmpty();
        // 反向：不得再有「工作台」组 / 「每日简报」项（也不再是「整组消失」的形态）
        assertThat(keysOf(menus)).doesNotContain("workspace", "briefing");
        assertThat(allNames(menus)).doesNotContain("工作台", "每日简报");
    }

    @Test
    @DisplayName("负控：无 dashboard:view ⇒ 经营看板（顶层一级项）**不出现**、且不再有整组消失的形态；无权限的组整组不出现")
    void currentUserMenusHideGroupsWithoutPermission() {
        List<com.migao.admin.dto.UserInfoResponse.MenuItem> menus = menusForPermissions("order:list");

        // 顶层只有「交易管理 + 仓储与物料 + 通知中心」—— 经营看板按 dashboard:view 门控（#5699 P4），
        // 🔴 #7087 起它是**顶层一级项** ⇒ 无该码时**这一项**不出现（旧形态「工作台组整组消失」随组
        // 撤销一并消失；「每日简报」则根本不再下发）。
        // 🔴 #5939：「仓储与物料」在**该权限下可见**了 —— 因为「发货单」取的就是 order:list（与销售订单
        // 同一批人在用）。这不是放宽门禁：该组里**只有**发货单一项，余料台账/省料看板仍各要自己的码
        // （见下方「同组不等于同权」专条）。
        // 🔴 #8086：价格本（order:list）在「基础资料」组 ⇒ 该组也可见（组内只有价格本一项）
        assertThat(keysOf(menus)).containsExactly(
                "orders-products", "inventory-center", "notifications");
        assertThat(keysOf(groupByKey(menus, "inventory-center").getChildren())).containsExactly("shipments");
        assertThat(allNames(menus)).doesNotContain("经营报表", "每日简报", "工作台");
        // 负控（整组不出现，不得漏权限门控）
        assertThat(allNames(menus)).doesNotContain(
                "每日简报", "生产管理", "智能客服", "商品与加工项", "组织管理", "客户服务");
        assertThat(keysOf(menus)).doesNotContain(
                "production-center", "smart-customer-service", "product-center",
                "org-center", "customer-center", "workspace", "dashboard");
    }
    @Test
    @DisplayName("仓储与物料组：入库单落在**独立的** inbound:view 判定里（不得塞进 processing:manage）")
    void currentUserMenusGateInboundOrdersIndependently() {
        // 只有 inbound:view、没有 processing:manage ⇒ 入库单必须可见（否则仓管看不到菜单），
        // 且该组只含它这一族：入库单 / 供应商 / 采购单（issue #7369 两段：档案面与采购面同取 inbound:view）
        List<com.migao.admin.dto.UserInfoResponse.MenuItem> menus = menusForPermissions("inbound:view");

        // #5699 P4：经营看板也按 `dashboard:view` 门控（#7087 起它是**顶层一级项**）⇒ 只持 inbound:view 时
        //**它这一项**不出现（本条因此顺带成为「经营看板不再无条件出现」的负控）。
        // #7373：盘点单也持 inbound:view ⇒ 本权限集下「仓储与物料」组**在**（组内只这一项）
        // 🔴 issue #8087（裁定 C）：`inbound:view` 只开入库单 —— 供应商/采购/盘点/出库各有独立读码
        // 2026-11-06：入库单回到「仓储/物料」组（不再属供应链）
        assertThat(keysOf(menus)).containsExactly("inventory-center", "notifications");
        var supply = groupByKey(menus, "inventory-center");
        assertThat(supply.getName()).isEqualTo("仓储/物料");
        assertThat(namesOf(supply.getChildren())).containsExactly("入库单");
        assertThat(pathsOf(supply.getChildren())).containsExactly("/inbound-orders");
        // 🔴 issue #8087（裁定 C）：盘点单/出库单改挂 `stock:view` ⇒ 只持 inbound:view 时供应链整组不在
        assertThat(keysOf(menus)).doesNotContain("supply-chain");
        // 自证渲染面非空（入库单自己）+ 反向：processing:manage / 拆出的三码都不在
        assertThat(allNames(menus)).contains("入库单");
        assertThat(allNames(menus)).doesNotContain(
                "余料台账", "省料分析", "作业单", "供应商", "采购单", "盘点单", "出库单");
    }

    @Test
    @DisplayName("客户侧归「客户服务」组、财务留在「交易管理」组；旧「客户管理」组（customer-center）不再存在")
    void currentUserMenusAbsorbCustomerCenterIntoTrade() {
        List<com.migao.admin.dto.UserInfoResponse.MenuItem> menus =
                menusForPermissions("customer:view", "finance:view");

        // #5699 P4：经营看板按 `dashboard:view` 门控（#7087 起 = 顶层**一级项**）⇒ 本权限集不含它时该项不出现。
        // 2026-11-06：客户列表在「订单/商品」组、财务对账在「财务」组
        assertThat(keysOf(menus)).containsExactly("orders-products", "finance-center", "notifications");
        var trade = groupByKey(menus, "orders-products");
        assertThat(trade.getName()).isEqualTo("订单/商品");
        assertThat(namesOf(trade.getChildren())).containsExactly("客户列表");
        assertThat(pathsOf(trade.getChildren())).containsExactly("/customers");
        var finance = groupByKey(menus, "finance-center");
        assertThat(finance.getName()).isEqualTo("财务");
        assertThat(namesOf(finance.getChildren())).containsExactly("财务对账");
        assertThat(pathsOf(finance.getChildren())).containsExactly("/finance");
        assertThat(keysOf(menus)).doesNotContain("customer-center", "customers", "finance");
    }

    @Test
    @DisplayName("客户服务组：在线接待 + 客户列表 + 知识库 + 售后工单（旧「生意管家 · 在线对话」节点已删除，无权限则整组不出现）")
    void currentUserMenusDropRemovedChatEntry() {
        List<com.migao.admin.dto.UserInfoResponse.MenuItem> menus =
                // issue #5246（已合入 main）：知识库节点码 = 读码 knowledge:view
                menusForPermissions("agent:session", "knowledge:view");

        var cs = groupByKey(menus, "customer-service");
        assertThat(cs.getName()).isEqualTo("客户服务");
        // 只持这两个码 ⇒ 组内只剩「在线接待 + 知识库」（客户列表/售后工单按下钻码门控）
        assertThat(namesOf(cs.getChildren())).containsExactly("在线接待", "知识库");
        assertThat(pathsOf(cs.getChildren()))
                .containsExactly("/agent-workspace/human-sessions", "/knowledge");
        assertThat(allNames(menus)).doesNotContain("生意管家 · 在线对话", "会话监控");
    }

    private void authenticateAs(String userId, Long tenantId) {
        com.migao.admin.security.SecurityUser securityUser = new com.migao.admin.security.SecurityUser(
                userId, tenantId, "13800138000", List.of("admin"),
                List.of(new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_admin")));
        org.springframework.security.core.Authentication authentication =
                mock(org.springframework.security.core.Authentication.class);
        when(authentication.isAuthenticated()).thenReturn(true);
        when(authentication.getPrincipal()).thenReturn(securityUser);
        org.springframework.security.core.context.SecurityContextHolder.getContext().setAuthentication(authentication);
    }

    // ======================== 登出审计（issue #9591） ========================

    @Test
    @DisplayName("登出 ⇒ 审计 action=logout，tenant/user 来自 token claims")
    void logout_writesLogoutAudit() {
        jakarta.servlet.http.HttpServletRequest request = mock(jakarta.servlet.http.HttpServletRequest.class);
        when(request.getHeader("Authorization")).thenReturn("Bearer tok");

        io.jsonwebtoken.Claims claims = mock(io.jsonwebtoken.Claims.class);
        when(jwtTokenProvider.getClaimsFromToken("tok")).thenReturn(claims);
        // jti 为 null ⇒ 直接跳过黑名单分支（本用例只关心审计归属）
        when(claims.get(com.migao.admin.security.JwtTokenProvider.CLAIM_TENANT_ID)).thenReturn(1L);
        when(claims.getSubject()).thenReturn("user-001");

        authService.logout(request, mock(jakarta.servlet.http.HttpServletResponse.class));

        verify(authAuditLogger).logout(1L, "user-001", null);
    }

    @Test
    @DisplayName("登出（平台管理员 tenantId=-1）⇒ 不落审计（无租户行可写），也不伪造一条")
    void logout_platformAdmin_isNotAudited() {
        jakarta.servlet.http.HttpServletRequest request = mock(jakarta.servlet.http.HttpServletRequest.class);
        when(request.getHeader("Authorization")).thenReturn("Bearer tok");

        io.jsonwebtoken.Claims claims = mock(io.jsonwebtoken.Claims.class);
        when(jwtTokenProvider.getClaimsFromToken("tok")).thenReturn(claims);
        when(claims.get(com.migao.admin.security.JwtTokenProvider.CLAIM_TENANT_ID)).thenReturn(-1L);
        when(claims.getSubject()).thenReturn("platform-1");

        authService.logout(request, mock(jakarta.servlet.http.HttpServletResponse.class));

        verify(authAuditLogger, never()).logout(any(), any(), any());
    }

    private void clearAuthentication() {
        org.springframework.security.core.context.SecurityContextHolder.clearContext();
    }
}
