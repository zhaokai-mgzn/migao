package com.migao.admin.controller;

import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.BminiLoginRequest;
import com.migao.admin.dto.ChangePasswordRequest;
import com.migao.admin.dto.EmployeeLoginRequest;
import com.migao.admin.dto.LoginRequest;
import com.migao.admin.dto.LoginResponse;
import com.migao.admin.dto.MiniPhoneBindRequest;
import com.migao.admin.dto.QrExchangeRequest;
import com.migao.admin.dto.QrTicketResponse;
import com.migao.admin.dto.MiniLoginRequest;
import com.migao.admin.dto.RefreshTokenRequest;
import com.migao.admin.dto.SmsLoginRequest;
import com.migao.admin.dto.UserInfoResponse;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.AuthService;
import com.migao.admin.service.MiniPhoneBindService;
import com.migao.admin.service.QrLoginTicketService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.util.StringUtils;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

/**
 * 认证控制器
 * 处理登录、登出、Token 刷新、获取当前用户信息等认证相关接口
 */
@Slf4j
@RestController
@RequestMapping("/api/auth")
@RequiredArgsConstructor
public class AuthController {

    private final AuthService authService;
    private final com.migao.admin.service.MiniPhoneBindService miniPhoneBindService;
    /** 扫码即登录票据（issue #7825）：签发需已登录，兑换端点公开（凭据 = 120 秒单次票据）。 */
    private final QrLoginTicketService qrLoginTicketService;
    private final com.migao.admin.config.TenantDomainResolver tenantDomainResolver;

    // ======================== 账号密码登录 ========================

    /**
     * 管理后台登录 — 已禁用
     *
     * POST /api/auth/admin/login
     *
     * 密码登录入口已于 2026-06-15 禁用（#375）。
     * 请改用 POST /api/auth/sms/login（短信验证码登录）。
     *
     * @deprecated 使用短信验证码登录替代
     */
    @Deprecated
    @PostMapping("/admin/login")
    public ApiResponse<Void> adminLogin(
            @Valid @RequestBody LoginRequest request,
            HttpServletResponse response) {
        log.warn("密码登录已禁用 (#375), username={}", request.getUsername());
        throw BusinessException.authFailed("密码登录已禁用，请使用短信验证码登录");
    }

    // ======================== 员工登录（用户名@企业编码 + 密码，issue #5485） ========================

    /**
     * 员工登录
     *
     * POST /api/auth/employee/login
     *
     * Request: { "identifier": "zhangsan@acme", "password": "..." }
     * Response: { "success": true, "data": { "user": {..., "mustChangePassword": false}, "accessToken": "..." } }
     *
     * <p>租户由 {@code identifier} 里的企业编码解析（**不由 body 传入**）：企业编码不存在 /
     * 用户名不存在 / 密码错误 / 状态非 active / 标识格式不合法 —— 一律**同一 401 同一文案**
     * （反枚举，不泄露是哪一项错）。失败文案的唯一来源 = {@code LoginIdentifiers.AUTH_FAILED_MESSAGE}。</p>
     */
    @PostMapping("/employee/login")
    public ApiResponse<LoginResponse> employeeLogin(
            @Valid @RequestBody EmployeeLoginRequest request,
            HttpServletResponse response) {
        log.info("员工登录请求");
        LoginResponse loginResponse = authService.loginByEmployee(
                request.getIdentifier(), request.getPassword(), response);
        return ApiResponse.success(loginResponse);
    }

    // ======================== 自助改密（首登强制改密的出口，issue #5485） ========================

    /**
     * 修改当前登录用户密码
     *
     * POST /api/auth/password/change
     *
     * Request: { "oldPassword": "...", "newPassword": "..." }
     *
     * <p>需认证。成功后 {@code must_change_password=false}，并**直接换发一份新 access token**
     * （响应体结构与登录一致）—— 客户端拿到的就是「已改密、可正常使用」的凭据，
     * **不需要**额外记得再刷新一次（否则旧 token 仍带 claim ⇒ 改完密码反而全站 403）。</p>
     *
     * <p>本端点与 {@code /api/auth/logout}、{@code /api/auth/me}、{@code /api/auth/refresh}
     * 是强制改密会话的白名单（见 {@code PasswordChangeRequiredFilter}）。</p>
     */
    @PostMapping("/password/change")
    public ApiResponse<LoginResponse> changePassword(@RequestBody ChangePasswordRequest request,
                                                     HttpServletResponse response) {
        log.info("自助修改密码请求");
        LoginResponse loginResponse = authService.changePassword(
                request.getOldPassword(), request.getNewPassword(), response);
        return ApiResponse.success(loginResponse);
    }

    // ======================== 短信验证码登录 ========================

    /**
     * 短信验证码登录
     *
     * POST /api/auth/sms/login
     *
     * Request: { "phone": "13800138000", "code": "123456" }
     * Response: { "success": true, "data": { "user": {...}, "token": "..." } }
     */
    @PostMapping("/sms/login")
    public ApiResponse<LoginResponse> smsLogin(
            @Valid @RequestBody SmsLoginRequest request,
            HttpServletResponse response) {
        log.info("短信验证码登录请求: phone={}", request.getPhone());
        LoginResponse loginResponse = authService.loginBySms(
                request.getPhone(), request.getCode(), request.getTenantId(), response);
        return ApiResponse.success(loginResponse);
    }

    // ======================== 微信小程序登录（占位） ========================

    /**
     * 微信小程序登录
     *
     * POST /api/auth/mini/login
     *
     * Request: { "code": "wx.login()返回的code", "tenantId": "TENANT001" }
     * Response: { "success": true, "data": { "token": "...", "user": {...} } }
     */
    @PostMapping("/mini/login")
    public ApiResponse<LoginResponse> miniProgramLogin(
            @Valid @RequestBody MiniLoginRequest request,
            HttpServletRequest httpRequest,
            HttpServletResponse response) {
        // 租户判定（issue #3011）：域名/网关头解析（<tenantId>.app.migaozn.com）为权威，
        // body tenantId 仅兼容期兜底；均无 → 显式拒绝，不静默落入默认租户
        Long effectiveTenantId = tenantDomainResolver.resolve(httpRequest).orElse(null);
        if (effectiveTenantId == null) {
            if (request.getTenantId() != null) {
                effectiveTenantId = request.getTenantId();
                log.warn("小程序登录使用 body tenantId（兼容期，后续随域名路由移除）: tenantId={}", effectiveTenantId);
            } else {
                throw BusinessException.validationError(
                        // 文案里**不写死任何域名**（issue #9894）：生产（cytda.com）的用户看到的应该是
                        // 自己那套域，而不是测试域；租户子域的基域参数化见 issue #9892。
                        "无法识别租户：请通过租户专属域名访问或提供 tenantId");
            }
        }
        log.info("微信小程序登录请求: effectiveTenantId={}", effectiveTenantId);
        LoginResponse loginResponse = authService.miniProgramLogin(request.getCode(), effectiveTenantId, response);
        return ApiResponse.success(loginResponse);
    }

    // ======================== B 端员工小程序登录（issue #2977） ========================

    /**
     * B 端员工小程序登录（手机号绑定式，非自动建号）
     *
     * POST /api/auth/bmini/login
     *
     * Request: { "code": "wx.login()返回的code", "phoneCode": "open-type=getPhoneNumber授权返回的code(首次必传)" }
     * Response: { "success": true, "data": { "token": "...", "user": {...} } }
     *
     * 流程：code→openid → 查 bmini_app 绑定 → 已绑定直接登录；未绑定则换号匹配员工 → 绑定 → 签发员工 JWT。
     * 语义与 C 端相反：匹配不到员工账号时<b>拒绝且不自动建号</b>（BM-003）。
     *
     * @deprecated issue #5485：员工登录统一为「用户名@企业编码 + 密码」（{@code /api/auth/employee/login}），
     *     微信手机号匹配员工的那条路径已退场。接口**保留**（同 #375 的禁用范式：仍存在、仍抛
     *     AUTH_FAILED，客户端能拿到明确引导文案而不是 404）。
     */
    @PostMapping("/bmini/login")
    public ApiResponse<LoginResponse> bminiLogin(
            @Valid @RequestBody BminiLoginRequest request,
            HttpServletResponse response) {
        log.info("B 端员工小程序登录请求: hasPhoneCode={}", StringUtils.hasText(request.getPhoneCode()));
        LoginResponse loginResponse = authService.bminiLogin(request, response);
        return ApiResponse.success(loginResponse);
    }

    /**
     * 微信小程序手机号绑定（需已登录）
     *
     * POST /api/auth/mini/bind-phone
     *
     * Request: { "code": "open-type=getPhoneNumber 授权返回的动态 code" }
     * Response: { "success": true, "data": { "phone": "138****8000", "boundOrders": 2 } }
     *
     * 业务闭环：小程序客户授权手机号 → 换号写 users.phone → 回填名下
     * user_id 为空的商户代录/历史订单（customer_phone=本人手机号）→
     * C 端「我的订单」即可看到名下全部订单。
     */
    @PostMapping("/mini/bind-phone")
    public ApiResponse<MiniPhoneBindService.BindResult> bindMiniPhone(
            @Valid @RequestBody MiniPhoneBindRequest request,
            HttpServletRequest httpRequest) {
        // 从 SecurityContext 取当前认证用户（JWT：customer 角色访问小程序接口）
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !(authentication.getPrincipal() instanceof SecurityUser securityUser)) {
            throw BusinessException.authFailed("请先登录后再绑定手机号");
        }
        log.info("微信小程序手机号绑定请求: userId={}, tenantId={}",
                securityUser.getUserId(), securityUser.getTenantId());
        MiniPhoneBindService.BindResult result = miniPhoneBindService.bind(
                securityUser.getUserId(), securityUser.getTenantId(), request.getCode());
        return ApiResponse.success(result);
    }

    // ======================== 微信公众号 OAuth（占位） ========================

    /**
     * 微信公众号 OAuth 授权跳转
     *
     * GET /api/auth/h5/authorize?tenant_code=TENANT001&redirect_uri=https://...
     *
     * TODO: 接入微信公众号 OAuth 2.0 接口
     */
    @GetMapping("/h5/authorize")
    public void h5Authorize(
            @RequestParam("tenant_code") String tenantCode,
            @RequestParam("redirect_uri") String redirectUri,
            HttpServletResponse response) throws Exception {
        log.info("微信公众号 OAuth 授权跳转: tenantCode={}", tenantCode);
        String oauthUrl = authService.buildWechatH5AuthorizeUrl(tenantCode, redirectUri);
        response.sendRedirect(oauthUrl);
    }

    /**
     * 微信公众号 OAuth 回调
     *
     * GET /api/auth/h5/callback?code=xxx&state=xxx
     *
     * TODO: 接入微信 OAuth 回调处理
     */
    @GetMapping("/h5/callback")
    public void h5Callback(
            @RequestParam String code,
            @RequestParam String state,
            HttpServletResponse response) throws Exception {
        log.info("微信公众号 OAuth 回调: state={}", state);
        String redirectUrl = authService.handleWechatH5Callback(code, state, response);
        response.sendRedirect(redirectUrl);
    }

    // ======================== 扫码登录（issue #7825） ========================

    /**
     * 签发「手机端」二维码票据 —— **需已登录**（`/api/auth/qr/ticket` 不在放行名单里）。
     *
     * <p>POST /api/auth/qr/ticket</p>
     *
     * <p>PC 已登录时给顶栏二维码换一张 **120 秒、单次有效** 的持有凭证；手机扫码后凭它兑换自己的会话
     * （{@link #qrExchange}）。票据只承载「哪个用户 + 哪个租户」，**不含角色/权限**。</p>
     */
    @PostMapping("/qr/ticket")
    public ApiResponse<QrTicketResponse> qrTicket() {
        SecurityUser securityUser = currentSecurityUser("请先登录后再生成手机端二维码");
        QrLoginTicketService.Ticket ticket =
                qrLoginTicketService.issue(securityUser.getUserId(), securityUser.getTenantId());
        return ApiResponse.success(QrTicketResponse.builder()
                .ticket(ticket.ticket())
                .expiresIn(ticket.expiresIn())
                .build());
    }

    /**
     * 兑换「手机端」二维码票据 —— **公开**（放行名单见 `SecurityConfig`）。
     *
     * <p>POST /api/auth/qr/exchange，body {@code {"ticket": "..."}}</p>
     *
     * <p>成功即下发 access / refresh 双令牌（与密码登录同一套 Cookie 收尾），并**消费掉票据**
     * （再换一次 ⇒ 401）。失败文案统一「二维码已过期，请重新扫码」，不区分「过期 / 已用 / 类型不对」。</p>
     */
    @PostMapping("/qr/exchange")
    public ApiResponse<LoginResponse> qrExchange(
            @Valid @RequestBody QrExchangeRequest request,
            HttpServletResponse response) {
        log.info("扫码登录：票据兑换请求");
        QrLoginTicketService.Identity identity = qrLoginTicketService.consume(request.getTicket());
        return ApiResponse.success(authService.loginByQrTicket(identity.userId(), identity.tenantId(), response));
    }

    /** 取当前已认证用户（未认证 ⇒ 401；与其它端点同一口径）。 */
    private SecurityUser currentSecurityUser(String message) {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !(authentication.getPrincipal() instanceof SecurityUser securityUser)) {
            throw BusinessException.authFailed(message);
        }
        return securityUser;
    }

    // ======================== Token 管理 ========================

    /**
     * 刷新 Token
     *
     * POST /api/auth/refresh
     */
    @PostMapping("/refresh")
    public ApiResponse<LoginResponse> refreshToken(
            @RequestBody(required = false) RefreshTokenRequest request,
            HttpServletRequest httpRequest,
            HttpServletResponse response) {
        log.info("刷新 Token 请求");
        // 审计 07 P1-5：优先从 HttpOnly refresh_token cookie 读取（前端不再持有/传输 refresh token），
        // body 传参仅作向后兼容
        String refreshToken = request != null && StringUtils.hasText(request.getRefreshToken())
                ? request.getRefreshToken()
                : extractCookie(httpRequest, "refresh_token");
        if (!StringUtils.hasText(refreshToken)) {
            throw com.migao.admin.exception.BusinessException.authFailed("缺少 Refresh Token");
        }
        LoginResponse loginResponse = authService.refreshToken(refreshToken, response);
        return ApiResponse.success(loginResponse);
    }

    /**
     * 从请求 Cookie 中提取指定名称的值
     */
    private String extractCookie(HttpServletRequest request, String name) {
        jakarta.servlet.http.Cookie[] cookies = request.getCookies();
        if (cookies == null) {
            return null;
        }
        for (jakarta.servlet.http.Cookie cookie : cookies) {
            if (name.equals(cookie.getName())) {
                return cookie.getValue();
            }
        }
        return null;
    }

    /**
     * 登出
     *
     * POST /api/auth/logout
     *
     * 将 Token 加入 Redis 黑名单，清除 Cookie
     */
    @PostMapping("/logout")
    public ApiResponse<Void> logout(HttpServletRequest request, HttpServletResponse response) {
        log.info("登出请求");
        authService.logout(request, response);
        return ApiResponse.success();
    }

    // ======================== 用户信息 ========================

    /**
     * 获取当前登录用户信息
     *
     * GET /api/auth/me
     *
     * 需要认证，返回用户详情（含角色、权限、菜单）
     */
    @GetMapping("/me")
    public ApiResponse<UserInfoResponse> getCurrentUser() {
        UserInfoResponse userInfo = authService.getCurrentUser();
        return ApiResponse.success(userInfo);
    }
}
