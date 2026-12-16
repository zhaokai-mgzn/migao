package com.migao.admin.controller;
// case_ids: CU-006, API-010

import com.migao.admin.config.GlobalExceptionHandler;
import com.migao.admin.config.TenantDomainResolver;
import com.migao.admin.dto.LoginRequest;
import com.migao.admin.dto.LoginResponse;
import com.migao.admin.dto.UserInfoResponse;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.service.AuthService;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.Optional;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * 认证控制器集成测试
 * 覆盖：登录、登出、Token 刷新、获取用户信息、小程序登录
 */
@ExtendWith(MockitoExtension.class)
class AuthIntegrationTest {

    private MockMvc mockMvc;

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Mock
    private AuthService authService;

    @Mock
    private TenantDomainResolver tenantDomainResolver;

    @InjectMocks
    private AuthController authController;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.standaloneSetup(authController)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    // ======================== 登录测试 ========================

    @Test
    @DisplayName("账号密码登录成功 - 返回 Token 和用户信息")
    void testAccountLoginSuccess() throws Exception {
        // Given
        LoginResponse loginResponse = LoginResponse.builder()
                .accessToken("jwt-access-token")
                .refreshToken("jwt-refresh-token")
                .expiresIn(7200L)
                .user(LoginResponse.UserInfo.builder()
                        .id("user-001")
                        .nickname("管理员")
                        .avatar("https://example.com/avatar.png")
                        .role("admin")
                        .identityType("account")
                        .roles(List.of("admin"))
                        .build())
                .build();

        // #375: 密码登录已禁用，应返回 AUTH_FAILED
        LoginRequest request = new LoginRequest();
        request.setUsername("admin");
        request.setPassword("password123");
        request.setTenantId(1L);

        mockMvc.perform(post("/api/auth/admin/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(request)))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.error.code").value("AUTH_FAILED"));
    }

    @Test
    @DisplayName("密码登录已禁用 - 任意账号密码均返回 401")
    void testAccountLoginInvalidPassword() throws Exception {
        // #375: 密码登录已全面禁用，不需要 mock authService
        LoginRequest request = new LoginRequest();
        request.setUsername("admin");
        request.setPassword("wrong-password");
        request.setTenantId(1L);

        mockMvc.perform(post("/api/auth/admin/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(request)))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.error.code").value("AUTH_FAILED"));
    }

    @Test
    @DisplayName("密码登录已禁用 - 不存在用户也返回 401")
    void testAccountLoginNonExistentUser() throws Exception {
        // #375: 密码登录已全面禁用
        LoginRequest request = new LoginRequest();
        request.setUsername("nonexistent");
        request.setPassword("password123");
        request.setTenantId(1L);

        mockMvc.perform(post("/api/auth/admin/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(request)))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.error.code").value("AUTH_FAILED"));
    }

    // ======================== Token 刷新测试 ========================

    @Test
    @DisplayName("Token 刷新成功 - 返回新的 Token")
    void testTokenRefreshSuccess() throws Exception {
        // Given
        LoginResponse refreshed = LoginResponse.builder()
                .accessToken("new-access-token")
                .refreshToken("new-refresh-token")
                .expiresIn(7200L)
                .user(LoginResponse.UserInfo.builder()
                        .id("user-001")
                        .nickname("管理员")
                        .role("admin")
                        .identityType("account")
                        .roles(List.of("admin"))
                        .build())
                .build();

        when(authService.refreshToken(eq("valid-refresh-token"), any(HttpServletResponse.class)))
                .thenReturn(refreshed);

        // When & Then
        mockMvc.perform(post("/api/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"refreshToken\":\"valid-refresh-token\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.accessToken").value("new-access-token"))
                .andExpect(jsonPath("$.data.refreshToken").value("new-refresh-token"));
    }

    @Test
    @DisplayName("过期 Token 刷新失败 - 返回 401")
    void testTokenRefreshWithExpiredToken() throws Exception {
        // Given
        when(authService.refreshToken(eq("expired-refresh-token"), any(HttpServletResponse.class)))
                .thenThrow(BusinessException.authFailed("刷新 Token 已过期"));

        // When & Then
        mockMvc.perform(post("/api/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"refreshToken\":\"expired-refresh-token\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.error.code").value("AUTH_FAILED"));
    }

    // ======================== 登出测试 ========================

    @Test
    @DisplayName("登出成功 - 清除 Cookie")
    void testLogoutClearsCookie() throws Exception {
        // Given
        doNothing().when(authService).logout(any(), any());

        // When & Then
        mockMvc.perform(post("/api/auth/logout")
                        .cookie(new Cookie("access_token", "jwt-token"))
                        .contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true));

        verify(authService).logout(any(), any());
    }

    // ======================== 获取当前用户信息测试 ========================

    @Test
    @DisplayName("获取当前用户信息 - 返回用户详情")
    void testGetCurrentUserInfo() throws Exception {
        // Given
        UserInfoResponse userInfo = UserInfoResponse.builder()
                .user(UserInfoResponse.UserInfo.builder()
                        .id("user-001")
                        .username("13800138000")
                        .nickname("管理员")
                        .position("运营")
                        .avatar("https://example.com/avatar.png")
                        .tenantId(1L)
                        .status("active")
                        .build())
                .roles(List.of("admin"))
                .permissions(List.of("product:read", "product:write", "order:read"))
                .menus(List.of(
                        UserInfoResponse.MenuItem.builder()
                                .key("dashboard")
                                .name("仪表盘")
                                .path("/dashboard")
                                .build()))
                // 手机端菜单（issue #6570，用户 2026-10-08 裁定「走 B」）：服务端按岗位投影，
                // 控制器只负责把它**原样序列化**出去（字段名是端侧的依赖）
                .mobileSurfaces(List.of(
                        UserInfoResponse.MobileSurface.builder()
                                .key("pool")
                                .title("智能派单")
                                .route("/pages/admin/pool/index")
                                .build(),
                        UserInfoResponse.MobileSurface.builder()
                                .key("production-todos")
                                .title("生产待办")
                                .build()))
                // 底栏 tab（issue #6574，用户 2026-10-08 逐字「1，按权限隐藏」）：同一形状、同一序列化面
                .mobileTabs(List.of(
                        UserInfoResponse.MobileSurface.builder()
                                .key("chat")
                                .title("问生意管家")
                                .route("/pages/chat/index/index")
                                .build(),
                        UserInfoResponse.MobileSurface.builder()
                                .key("profile")
                                .title("我的")
                                .route("/pages/profile/index/index")
                                .build()))
                .build();

        when(authService.getCurrentUser()).thenReturn(userInfo);

        // When & Then
        mockMvc.perform(get("/api/auth/me")
                        .contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.user.id").value("user-001"))
                .andExpect(jsonPath("$.data.user.nickname").value("管理员"))
                .andExpect(jsonPath("$.data.user.position").value("运营"))
                .andExpect(jsonPath("$.data.roles[0]").value("admin"))
                .andExpect(jsonPath("$.data.permissions").isArray())
                .andExpect(jsonPath("$.data.menus[0].key").value("dashboard"))
                // 🔴 字段名 = 端侧依赖（bmini `MeResponse.mobileSurfaces`）：改名/改驼峰即端侧菜单全灭
                .andExpect(jsonPath("$.data.mobileSurfaces[0].key").value("pool"))
                .andExpect(jsonPath("$.data.mobileSurfaces[0].title").value("智能派单"))
                .andExpect(jsonPath("$.data.mobileSurfaces[0].route").value("/pages/admin/pool/index"))
                // 无独立页面的能力位：`route` **缺键**（不是 null、不是空串）—— 端侧据此只开页面内的块
                .andExpect(jsonPath("$.data.mobileSurfaces[1].key").value("production-todos"))
                // 🔴 底栏（issue #6574）：端侧自绘底栏读的就是 `mobileTabs`（字段名/顺序都是端侧依赖）
                .andExpect(jsonPath("$.data.mobileTabs[0].key").value("chat"))
                .andExpect(jsonPath("$.data.mobileTabs[0].route").value("/pages/chat/index/index"))
                .andExpect(jsonPath("$.data.mobileTabs[1].key").value("profile"))
                .andExpect(jsonPath("$.data.mobileTabs[1].title").value("我的"))
                .andExpect(jsonPath("$.data.mobileSurfaces[1].route").doesNotExist());
    }

    // ======================== 小程序登录测试 ========================

    @Test
    @DisplayName("小程序登录成功 - mock 微信 API 返回 Token")
    void testMiniProgramLogin() throws Exception {
        // Given
        LoginResponse miniLoginResponse = LoginResponse.builder()
                .accessToken("mini-jwt-token")
                .refreshToken("mini-refresh-token")
                .expiresIn(7200L)
                .user(LoginResponse.UserInfo.builder()
                        .id("user-mini-001")
                        .nickname("微信用户")
                        .role("customer")
                        .identityType("wechat_mini")
                        .roles(List.of("customer"))
                        .build())
                .build();

        when(authService.miniProgramLogin(eq("wx-login-code"), eq(1L), any(HttpServletResponse.class)))
                .thenReturn(miniLoginResponse);

        // When & Then
        mockMvc.perform(post("/api/auth/mini/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"wx-login-code\",\"tenantId\":1}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.accessToken").value("mini-jwt-token"))
                .andExpect(jsonPath("$.data.user.id").value("user-mini-001"))
                .andExpect(jsonPath("$.data.user.identityType").value("wechat_mini"));

        verify(authService).miniProgramLogin(eq("wx-login-code"), eq(1L), any(HttpServletResponse.class));
    }

    @Test
    @DisplayName("小程序登录 - X-Tenant-Id 域名解析权威于 body tenantId（issue #3011）")
    void testMiniProgramLogin_DomainHeaderWins() throws Exception {
        // Given：nginx 按 <tenantId>.app.migaozn.com 注入 X-Tenant-Id=5，body 传 1（被覆盖）
        when(tenantDomainResolver.resolve(any(HttpServletRequest.class))).thenReturn(Optional.of(5L));
        LoginResponse emptyLogin = LoginResponse.builder().accessToken("t").expiresIn(7200L).build();
        when(authService.miniProgramLogin(anyString(), anyLong(), any(HttpServletResponse.class)))
                .thenReturn(emptyLogin);

        // When & Then
        mockMvc.perform(post("/api/auth/mini/login")
                        .header("X-Tenant-Id", "5")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"wx-login-code\",\"tenantId\":1}"))
                .andExpect(status().isOk());

        // 传给 service 的是域名解析的 5，而不是 body 的 1
        verify(authService).miniProgramLogin(eq("wx-login-code"), eq(5L), any(HttpServletResponse.class));
        verify(authService, never()).miniProgramLogin(eq("wx-login-code"), eq(1L), any(HttpServletResponse.class));
    }

    @Test
    @DisplayName("小程序登录 - 无法识别租户（无域名解析且 body 无 tenantId）→ 422")
    void testMiniProgramLogin_MissingTenantRejected() throws Exception {
        when(tenantDomainResolver.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());

        mockMvc.perform(post("/api/auth/mini/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"wx-login-code\"}"))
                .andExpect(status().isUnprocessableEntity());

        verify(authService, never()).miniProgramLogin(anyString(), anyLong(), any(HttpServletResponse.class));
    }
}
