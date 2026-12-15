package com.migao.admin.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.ApiResponse;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.AuthenticationProvider;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.authorization.AuthorizationManager;
import org.springframework.security.config.annotation.authentication.configuration.AuthenticationConfiguration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.RequestAuthorizationContext;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Spring Security 配置类
 * 配置安全过滤链、认证管理器、密码编码器等
 */
@Configuration
@EnableWebSecurity
@RequiredArgsConstructor
public class SecurityConfig {

    private final JwtAuthenticationFilter jwtAuthenticationFilter;
    private final ServiceTokenFilter serviceTokenFilter;
    /** 工人登录态过滤器（issue #4733）：X-Worker-Session-Id → ROLE_WORKER 认证。 */
    private final WorkerSessionFilter workerSessionFilter;
    /**
     * 首登强制改密拦截器（issue #5485 不变式 I4）：带 {@code pwd_change_required} claim 的会话
     * 除白名单外一律 403。**无依赖** ⇒ 不参与 {@code securityConfig → … → securityConfig} 那条环
     * （见本类 {@code authenticationProvider} 的 javadoc）。
     */
    private final PasswordChangeRequiredFilter passwordChangeRequiredFilter;
    private final UserDetailsService userDetailsService;
    /** 403 响应体序列化（与 @RequirePermission 拒绝同一份措辞，issue #4105 F1）。 */
    private final ObjectMapper objectMapper;

    /**
     * {@code /api/admin/**} **一律拒绝**的角色码集合（issue #4727 权限注解面审计）。
     *
     * <p>C 端顾客 / C 端坐席（customer / agent）自 #4105 起在门禁处拒绝。**工人端身份（worker）**
     * 由 #4716 工人端 H5 设计的冲突登记 C11 追加进同一集合：工人**不得**借既有
     * {@code /api/admin/**} 路径拿到商家能力（用户红线「不许给工人商家权限」）。
     * 工人端落码时走独立路径 {@code /api/worker/**}（不匹配 {@code /api/admin/**} ⇒ 落到
     * {@code anyRequest().authenticated()}），本集合只做「误用既有路径」的兜底闸。</p>
     *
     * <p>⚠️ 与 {@code RoleService} 的岗位码是**开放集合**（「岗位权限」页可创建任意岗位码）
     * 存在一个已知的碰撞面：若某租户自建了 code 恰为 {@code worker} 的岗位，其员工会被本集合
     * 拒绝进入管理后台。当前全仓无 {@code worker} 岗位种子（见 #4727 审计表「残余风险」），
     * 属有意取舍 —— 工人端落地后 {@code worker} 是**保留码**，租户不应再自建同名岗位。</p>
     */
    private static final Set<String> ADMIN_API_REJECTED_ROLES = Set.of("customer", "agent", "worker");

    /**
     * CORS 允许的域名列表（从 .env / 环境变量注入，支持 Spring 属性解析）
     */
    @Value("${CORS_ALLOWED_ORIGINS:}")
    private String corsAllowedOrigins;

    /**
     * 站点对外域名（与 nginx 的 server_name、印刷品码域**同一条**来源，issue #9894）。
     *
     * <p>只用于「{@code CORS_ALLOWED_ORIGINS} 未配置」时那条**兜底白名单**：兜底里原先写死的是
     * {@code *.migaozn.com}（**测试域**）⇒ 生产若漏配该环境变量，浏览器会拿生产页面的 Origin
     * 去比一张测试域白名单（症状是**可见的 403**，不是静默串环境，但排障会绕远）。
     * 缺省值下（{@code migaozn.com}）兜底清单与改前**逐字相同**。</p>
     */
    @Value("${migao.public-domain:migaozn.com}")
    private String publicDomain;

    /**
     * 配置 CORS
     *
     * @return CorsConfigurationSource
     */
    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration config = new CorsConfiguration();
        String corsOrigins = corsAllowedOrigins;
        if (corsOrigins != null && !corsOrigins.isEmpty()) {
            List<String> allowedOrigins = Arrays.asList(corsOrigins.split(","));
            config.setAllowedOrigins(allowedOrigins);
        } else {
            // 兜底白名单的 https 三项由站点域名派生（issue #9894）：缺省域下与改前逐字相同，
            // 生产漏配 CORS_ALLOWED_ORIGINS 时也不会把「测试域」当成信任来源。
            config.setAllowedOrigins(List.of(
                    "http://localhost:3000",
                    "http://localhost:3001",
                    "http://127.0.0.1:3000",
                    "http://127.0.0.1:3001",
                    "https://admin." + publicDomain,
                    "https://" + publicDomain,
                    "https://www." + publicDomain
            ));
        }
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"));
        // ⚠️ 本清单是**逐项白名单**：漏一个头 ⇒ 浏览器预检（OPTIONS）不放行该头 ⇒
        // 真实请求根本发不出去（前端只看到 CORS 报错，看不出是「少了一个头」）。
        // 工人端 H5（issue #4716）的登录态载体是 `X-Worker-Session-Id`（#4733 登记的本处缺口）：
        // **不加它 ⇒ 工人登录成功后所有请求被预检拦掉**（现象 = 「登录了但全 401」）。
        // 同一个坑 2026-10-07 又以 `X-Client-Type` 复现（issue #6479）：两个 H5 端 `utils/request.ts`
        // **每个**请求都带它，白名单里没有 ⇒ 跨域形态下全部请求 `net::ERR_FAILED`（本地联调实测）。
        // ⇒ 不再靠「记得加」：判据 = tests/unit_ci_workflows/test_cors_custom_headers_contract.py
        //    （扫前端**实际发送**的自定义头 ⊆ 本清单，漏一个当场具名红）。
        // 只加头；origin 白名单**一字不动**（放宽 origin 才是越权面）。
        config.setAllowedHeaders(List.of(
                "Content-Type",
                "Authorization",
                "X-Service-Token",
                "X-Tenant-Id",
                "X-Request-Timestamp",
                "X-Request-Nonce",
                "X-Request-Id",
                "X-Worker-Session-Id",
                "X-Client-Type",
                "X-Client-Request-Id"
        ));
        config.setAllowCredentials(true);
        config.setMaxAge(3600L);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);
        return source;
    }

    /**
     * 配置安全过滤链
     *
     * @param http HttpSecurity
     * @param passwordEncoder 密码编码器（BCrypt）—— bean 见 {@code PasswordEncoderConfig}（issue #4770）
     * @return SecurityFilterChain
     */
    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http, PasswordEncoder passwordEncoder)
            throws Exception {
        http
                // 安全头
                .headers(headers -> headers
                        .frameOptions(frame -> frame.deny())
                        .httpStrictTransportSecurity(hsts -> hsts
                                .maxAgeInSeconds(31536000)
                                .includeSubDomains(true))
                )

                // 启用 CORS（由 corsConfigurationSource bean 统一管理）
                .cors(cors -> cors.configurationSource(corsConfigurationSource()))

                // 禁用 CSRF（REST API 不需要）
                .csrf(AbstractHttpConfigurer::disable)

                // 配置授权规则
                .authorizeHttpRequests(auth -> auth
                        // 放行路径（不需要认证）
                        .requestMatchers(
                                // 认证接口（公开，不需要认证）
                                "/api/auth/admin/login",
                                // 员工登录（issue #5485）：员工用「用户名@企业编码 + 密码」登录，
                                // 是**公开入口**（还没拿到任何 token）；租户由标识里的企业编码解析，
                                // 不由 body 传入（无「任意 tenantId 即可登录」的捷径）。
                                "/api/auth/employee/login",
                                "/api/auth/mini/login",
                                "/api/auth/bmini/login",
                                "/api/auth/h5/authorize",
                                "/api/auth/h5/callback",
                                "/api/auth/refresh",
                                // 扫码登录**兑换**端点（issue #7825）：公开（手机 H5 扫到二维码时还没有任何会话），
                                // 凭据是 120 秒、单次有效的票据（签名 JWT，类型 qr_login）—— 票据本身不是会话，
                                // 兑换成功才下发 access/refresh 双令牌并写 HttpOnly cookie。
                                // ⚠️ 只放行 exchange；`/api/auth/qr/ticket`（**签发**）必须带有效商家会话
                                // （它等价于「替当前登录用户发一张 120 秒的持有凭证」）。
                                "/api/auth/qr/exchange",
                                // 工人登录（issue #4733）：工号 + PIN 是**公开入口**（工人没有商家账号）
                                // —— 只放行登录本身；/api/worker/** 的其余端点仍需有效工人 session
                                "/api/worker/login",
                                // 工人端稳定短链（issue #4802，设计 #4716 §1.3 / §7.2）：
                                // `GET /s/{短码}` 是**印刷品上的公开入口**（纸上的码对任何持码人等价）
                                // ⇒ 必须 permitAll，否则扫码工具打开它只会拿到 401（短链等于没用）。
                                // ⚠️ 它**不是**身份入口：只回 302 + Location（换 token），不返回工人身份/权限
                                // —— 鉴权由报工页的工人 session 承担（/api/worker/** 那一层）。
                                "/s/**",
                                // 入库标签短码（issue #5052 P2，设计 docs/design/inbound-photo-and-label.md §5.2 / §7.1）：
                                // `GET /i/{短码}` 与 `/s/{短码}` 同族 —— 也是**印刷品上的公开入口**
                                // （标签贴在布卷 / 塑料袋上，纸上的码对任何持码人等价）
                                // ⇒ 必须 permitAll，否则扫码工具打开它只会拿到 401（标签上的码等于没用）。
                                // ⚠️ 两条边界：① 它**不是**身份入口：只回 302 + Location（落地页 + 短码），
                                // 不返回品名/色号/米数/供应商/单号等任何业务字段；
                                // ② `/i/` 与 `/s/` 是**两个码空间**（入库标签 vs 报工短链），
                                // 各自解析自己的表 —— 混用会把「扫标签」变成「进报工页」。
                                "/i/**",
                                // 加工单级短码（issue #6867 / B2，设计 docs/design/worker-h5-scan-and-report.md
                                // §11.3 / §11.6）：`GET /o/{短码}` 与 `/s/`、`/i/` 同族 —— 也是**印刷品上的
                                // 公开入口**（码印在加工单纸上，纸上的码对任何持码人等价）
                                // ⇒ 必须 permitAll，否则扫码工具打开它只会拿到 401（纸上的码等于没用）。
                                // ⚠️ 三条边界：① 它**不是**身份入口：只回 302 + Location（报工页 + token +
                                // 租户），不返回加工单号/客户/工序/价格等任何业务字段；
                                // ② 它**不是**数据入口：真数据在 `/api/worker/**` 上，那一层要求**有效工人
                                // session**（WorkerSessionFilter fail-closed ⇒ 无 session = 401）；
                                // ③ 它是**第三个**码空间（加工单纸 vs 部位纸 vs 入库标签），各自解析自己的表
                                // —— 混用会把「扫加工单纸」变成「进别人的落地页」。
                                "/o/**",
                                // 短信验证码接口（公开）
                                "/api/auth/sms/**",
                                // 企业入驻申请接口（公开）
                                "/api/auth/register",
                                // 版本探针（issue #6951）：**只读、无鉴权**的「线上跑的是哪个 build」读面。
                                // ⚠️ 必须在放行名单里：探针**没有**任何凭据（它就是用来判
                                // 「线上是不是这次构建」的）⇒ 401 会让判据退化成「探不到」。
                                // 为什么不用 /actuator/info：部署形态下 nginx 把 actuator 面整段
                                // `return 404`（deploy/swas/nginx.conf）⇒ 探活面 ≠ 探版本面。
                                // 泄露面 = 5 个非敏感字段（app/sha/tag/builtAt/servedAt），
                                // 判据 = tests/unit_ci_workflows/test_served_version_verify.py 的字段白名单判据。
                                "/api/version",
                                "/api/version/migrations",
                                // 上传存储形态读面（issue #9026 · 集群 P0-3）：`StorageStatusController`
                                // 回答「这台实例的图片写在哪」——`storage=oss` 多实例安全、`storage=local`
                                // 只写本机磁盘（多实例下写 A 读 B 必 404）。
                                // ⚠️ 与 `/api/version*` 同源同性质：只读、无鉴权（运维排障时手上没有凭据；
                                // 401 = 读不到 = 这道护栏在**生产**不可观测）。为什么不用 `/actuator/health`：
                                // 部署形态下 nginx 把 actuator 面整段 `return 404`（见上一条注释）。
                                // 泄露面 = **恰好 4 个**非敏感值（storage/multiInstance/replicas/ossConfigured），
                                // 不含 endpoint / AccessKey / bucket / 本地路径 / 主机名，
                                // 判据 = backend/admin-api 的 StorageStatusControllerTest（字段白名单 + 不泄露凭据）。
                                "/api/version/storage",
                                // 浏览器错误上报（issue #8203 · P0-03）：**必须 permitAll** ——
                                // 登录页/白屏时用户还没有会话，401 就等于「白屏永远不上报」。
                                // 公开面 = 攻击面 ⇒ 三道闸全在端点自己身上：体积上限 8 KiB（413）+
                                // 进程内限流每 IP 30/min & 全局 600/min（429）+ 8 字段白名单校验（400）。
                                // 写面只有一行 SLF4J（不建表 / 不落库 / 不存 PII），
                                // 判据 = ClientErrorControllerTest 的 logLineCarriesNoSecrets。
                                "/api/client-errors",
                                // 企业微信「微信客服」回调（issue #9171）：企业微信服务器不带任何
                                // 登录态；准入靠 msg_signature + AES 解密 + receiveid 校验，
                                // 端点自身 fail-closed（未配置 token/aesKey ⇒ 503）。
                                "/api/kf/callback",
                                // 生意管家打印站（issue #9871）：打印站 agent 不走商家 JWT ——
                                // POST /api/print-stations/pair 凭一次性配对码（无会话）；
                                // /api/print-stations/agent/** 凭设备 token（X-Print-Station-Token）。
                                // 两条的认证都在端点内（PrintStationAgentController），且没有租户上下文
                                // （租户只从码行/设备行读）。
                                "/api/print-stations/pair",
                                "/api/print-stations/agent/**",
                                // 打印页令牌入口（issue #9871 切片 2）：token 换单据描述。
                                // permitAll = 打印站没有商家登录态；凭据就是一次性 token（只存哈希 / 10 分钟 / 用一次即焚）。
                                "/api/print/pages/**",
                                // 健康检查和文档
                                "/actuator/health",
                                "/actuator/info",
                                "/swagger-ui/**",
                                "/v3/api-docs/**",
                                "/webjars/**",
                                "/swagger-ui.html",
                                // 本地文件静态资源（无需认证）
                                "/api/files/static/**"
                        ).permitAll()
                        // 管理后台接口：允许平台管理员(ADMIN/SUPER_ADMIN)、内部服务(SERVICE)
                        // 以及商户员工角色（operator/product_manager/知识编辑/角色管理创建的自定义角色等）
                        // 访问；小程序/B2C 用户（customer/agent）与工人端身份（worker）一律禁止
                        // （垂直越权防护，拒绝集合见 ADMIN_API_REJECTED_ROLES）。
                        // 细粒度权限由 @RequirePermission + PermissionInterceptor 在业务层校验。
                        .requestMatchers("/api/admin/**")
                        .access(adminApiAuthorizationManager())
                        // 工人端（issue #4733）：**新路径**，不匹配 /api/admin/** ⇒ 工人身份到不了管理后台。
                        // 准入判据 = 有效工人 session（由 WorkerSessionService.resolveIdentity 在每个端点上判，
                        // 无 session/已结束/已闲置超时 ⇒ 401）。此处只要求「已认证」，把细粒度留给业务层，
                        // 与 /api/admin/** 的分工一致。
                        .requestMatchers("/api/worker/**").authenticated()
                        // 其他路径需要认证（包括 /api/super-admin/** 超管接口，由业务层校验超管角色）
                        .anyRequest().authenticated()
                )

                // 禁用 Session（无状态）
                .sessionManagement(session ->
                        session.sessionCreationPolicy(SessionCreationPolicy.STATELESS)
                )

                // 添加自定义过滤器
                // Service Token 过滤器在 JWT 过滤器之前，用于内部服务调用
                .addFilterBefore(serviceTokenFilter, UsernamePasswordAuthenticationFilter.class)
                .addFilterBefore(jwtAuthenticationFilter, UsernamePasswordAuthenticationFilter.class)
                // 首登强制改密（issue #5485 I4）**必须排在 JWT 过滤器之后** —— 它的输入是
                // JwtAuthenticationFilter 落下的请求属性（claim 已验签）。排前面 ⇒ 恒不触发（静默失效）。
                .addFilterAfter(passwordChangeRequiredFilter, JwtAuthenticationFilter.class)
                // 工人过滤器在 JWT 之后：**只在 SecurityContext 尚无认证时**设置
                // ⇒ 商家（持 JWT）的请求逐字走既有链路（本过滤器对它是 no-op）
                .addFilterAfter(workerSessionFilter, JwtAuthenticationFilter.class)

                // 配置认证提供者
                .authenticationProvider(authenticationProvider(passwordEncoder))

                // 配置异常处理：未认证请求返回 401 而非 403
                .exceptionHandling(ex -> ex
                        .authenticationEntryPoint((request, response, authException) -> {
                            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
                            response.setContentType("application/json;charset=UTF-8");
                            // 手写裸 JSON 会漏掉 requestId（issue #6957：商家截图里的编号反查不到日志）
                            // ⇒ 与 MVC 面共用同一个信封（ApiResponse 的 requestId 来自 RequestId.current()）。
                            objectMapper.writeValue(response.getWriter(),
                                    ApiResponse.error("UNAUTHORIZED", "未认证，请先登录"));
                        })
                        // 已认证但角色不足时返回统一的 403 JSON（与 401 结构一致）
                        // 响应体走 PermissionDeniedResponse（issue #4105 F1）：与 @RequirePermission
                        // 拒绝同一个 error.code / suggestion 口径，不再手写裸 JSON
                        .accessDeniedHandler((request, response, accessDeniedException) -> {
                            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
                            response.setContentType("application/json;charset=UTF-8");
                            objectMapper.writeValue(response.getWriter(),
                                    PermissionDeniedResponse.of(null));
                        })
                );

        return http.build();
    }

    /**
     * 管理后台接口门禁（/api/admin/**）
     *
     * <p>角色口径：
     * <ul>
     *   <li>平台管理员（admin/super_admin）与内部服务（service）：直接放行；</li>
     *   <li>拒绝集合 {@link #ADMIN_API_REJECTED_ROLES}（小程序/B2C 用户 customer/agent +
     *       <b>工人端身份 worker</b>）：一律拒绝（垂直越权防护，不回归；worker 为 issue #4727
     *       按 #4716 设计 C11 预留，见该常量 javadoc）。<b>issue #4733 复用它</b>（不新造第二套：
     *       本单只落码「工人可达面 = {@code /api/worker/**}」+ 该集合的既有判据的**红证**）；</li>
     *   <li>其余角色视为商户员工角色（含角色管理创建的自定义角色）：允许进入管理后台，
     *       具体接口能否访问由 {@code @RequirePermission} + {@link PermissionInterceptor} 按权限码细粒度校验。</li>
     * </ul>
     *
     * <p>注意（issue #4105 F2）：携带 Service Token 且 {@code X-User-Id} 命中**本租户商户员工**的调用
     * 不再挂 {@code service} 角色（见 {@link ServiceTokenFilter}），因此走的是第三条分支 ——
     * 由 {@code @RequirePermission} 真正校验该员工权限，而不是在这里被整段放行。</p>
     */
    @Bean
    public AuthorizationManager<RequestAuthorizationContext> adminApiAuthorizationManager() {
        return (authenticationSupplier, context) -> {
            Authentication authentication = authenticationSupplier != null ? authenticationSupplier.get() : null;
            if (authentication == null || !authentication.isAuthenticated()
                    || authentication instanceof AnonymousAuthenticationToken) {
                return new AuthorizationDecision(false);
            }
            boolean hasRole = false;
            for (GrantedAuthority authority : authentication.getAuthorities()) {
                String name = authority.getAuthority();
                if (name == null) {
                    continue;
                }
                String role = name.startsWith("ROLE_") ? name.substring(5) : name;
                role = role.toLowerCase(Locale.ROOT);
                // 平台管理员 / 内部服务：放行
                if ("admin".equals(role) || "super_admin".equals(role) || "service".equals(role)) {
                    return new AuthorizationDecision(true);
                }
                // 拒绝集合：C 端顾客/坐席 + 工人端身份（垂直越权防护）。#4727 已预留 worker；
                // #4733 只加红证断言，**不复制第二份判定**（同族口径必须只有一处）
                if (ADMIN_API_REJECTED_ROLES.contains(role)) {
                    return new AuthorizationDecision(false);
                }
                hasRole = true;
            }
            // 其余角色（商户员工，含自定义角色）：允许进入，细粒度权限由业务层校验
            return new AuthorizationDecision(hasRole);
        };
    }

    /**
     * 配置认证提供者
     *
     * <p>🔴 <b>issue #4770（P0 启动期环）</b>：{@code PasswordEncoder} 由**方法参数**注入 ——
     * 它的 {@code @Bean} 已挪到 {@link com.migao.admin.config.PasswordEncoderConfig}。
     * 原先声明在本类里，而本类在**构造期**依赖 {@code WorkerSessionFilter}
     * → {@code WorkerSessionService} → {@code PasswordEncoder} ⇒ 成环：
     * {@code securityConfig → workerSessionFilter → workerSessionService → securityConfig}
     * ⇒ admin-api **每次启动都崩**（{@code Requested bean is currently in creation}）⇒ nginx 502。
     * <b>不要把它挪回本类</b>（判据见 {@code SecurityConfigTest} 的上下文加载用例）。</p>
     *
     * @param passwordEncoder 密码编码器（BCrypt；bean 见 {@code PasswordEncoderConfig}）
     * @return AuthenticationProvider
     */
    @Bean
    public AuthenticationProvider authenticationProvider(PasswordEncoder passwordEncoder) {
        DaoAuthenticationProvider authProvider = new DaoAuthenticationProvider();
        authProvider.setUserDetailsService(userDetailsService);
        authProvider.setPasswordEncoder(passwordEncoder);
        return authProvider;
    }

    /**
     * 配置认证管理器
     *
     * @param config AuthenticationConfiguration
     * @return AuthenticationManager
     */
    @Bean
    public AuthenticationManager authenticationManager(AuthenticationConfiguration config) throws Exception {
        return config.getAuthenticationManager();
    }

    /**
     * 禁止 Spring Boot 自动注册 JwtAuthenticationFilter 为 Servlet Filter
     * 该过滤器仅通过 Spring Security 过滤链管理，避免双重执行
     */
    @Bean
    public FilterRegistrationBean<JwtAuthenticationFilter> jwtFilterRegistration(JwtAuthenticationFilter filter) {
        FilterRegistrationBean<JwtAuthenticationFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    /**
     * 禁止 Spring Boot 自动注册 PasswordChangeRequiredFilter 为 Servlet Filter
     * （只通过 Spring Security 过滤链管理，避免双重执行）
     */
    @Bean
    public FilterRegistrationBean<PasswordChangeRequiredFilter> passwordChangeRequiredFilterRegistration(
            PasswordChangeRequiredFilter filter) {
        FilterRegistrationBean<PasswordChangeRequiredFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    /**
     * 禁止 Spring Boot 自动注册 WorkerSessionFilter 为 Servlet Filter
     * （只通过 Spring Security 过滤链管理，避免双重执行）
     */
    @Bean
    public FilterRegistrationBean<WorkerSessionFilter> workerSessionFilterRegistration(
            WorkerSessionFilter filter) {
        FilterRegistrationBean<WorkerSessionFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    /**
     * 禁止 Spring Boot 自动注册 ServiceTokenFilter 为 Servlet Filter
     * 该过滤器仅通过 Spring Security 过滤链管理，避免双重执行
     */
    @Bean
    public FilterRegistrationBean<ServiceTokenFilter> serviceTokenFilterRegistration(ServiceTokenFilter filter) {
        FilterRegistrationBean<ServiceTokenFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }
}
