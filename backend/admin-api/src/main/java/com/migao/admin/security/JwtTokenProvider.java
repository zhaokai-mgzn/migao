package com.migao.admin.security;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.ExpiredJwtException;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.JwtBuilder;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.io.Decoders;
import jakarta.annotation.PostConstruct;
import lombok.Getter;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.core.io.ResourceLoader;
import org.springframework.stereotype.Component;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.stream.Collectors;

/**
 * JWT Token 提供者
 * 仅支持 RS256 (RSA) 签名——与 ai-agent-service 的验签契约（algorithms=["RS256"]）对齐。
 * RSA 密钥缺失/加载失败时 fail-fast 抛出 IllegalStateException，禁止静默回退 HS256。
 */
@Slf4j
@Component
public class JwtTokenProvider {

    @Value("${jwt.private-key:classpath:rsa/private.pem}")
    private String privateKeyPath;

    @Value("${jwt.public-key:classpath:rsa/public.pem}")
    private String publicKeyPath;

    /**
     * PEM 内容直接注入（优先级高于文件路径）
     * 设置后将跳过 classpath 文件加载，用于生产环境密钥管理
     */
    @Value("${jwt.private-key-pem:#{null}}")
    private String privateKeyPem;

    @Value("${jwt.public-key-pem:#{null}}")
    private String publicKeyPem;

    @Value("${jwt.access-token-expiration:7200}")
    @Getter
    private long accessTokenExpiration;

    // 🔴 兜底值必须与 application.yml 的 jwt.refresh-token-expiration 同值（issue #7249）：
    // 两处漂移 ⇒ 没有该配置项的环境会静默回到旧值（判据 = tests/unit_ci_workflows/test_refresh_token_lifetime.py）
    @Value("${jwt.refresh-token-expiration:604800}")
    @Getter
    private long refreshTokenExpiration;

    /**
     * 扫码登录票据有效期（秒，issue #7825）：默认 **120 秒**。
     *
     * <p>票据是**短期持有凭证**（截图 / 转发二维码的人可在窗口内抢先用一次）⇒ 窗口要短，
     * 且兑换即吊销 jti（单次有效）。它**不是**会话：会话由兑换后的 access / refresh 双令牌承担。</p>
     */
    @Value("${jwt.qr-login-ticket-expiration:120}")
    @Getter
    private long qrLoginTicketExpiration;

    private final ResourceLoader resourceLoader;

    private PrivateKey rsaPrivateKey;
    private PublicKey rsaPublicKey;

    // JWT Claims 常量
    public static final String CLAIM_USER_ID = "userId";
    public static final String CLAIM_TENANT_ID = "tenantId";
    public static final String CLAIM_USERNAME = "username";
    public static final String CLAIM_ROLES = "roles";
    public static final String CLAIM_PERMISSIONS = "permissions";
    /**
     * 首登强制改密 claim（issue #5485 不变式 I4）。
     *
     * <p>⚠️ 这是**内部** claim 名（snake_case，随 JWT 走）；对外 DTO 字段是
     * {@code mustChangePassword}（camelCase）。两套命名**有意分开**，不要合并成一个字面量 ——
     * 前端只看得见 DTO 字段名，claim 名改动不该被当成对外契约变更。</p>
     *
     * <p>签发侧（登录 + **刷新**）按数据库当前 {@code users.must_change_password} 计算；
     * 拦截侧见 {@link PasswordChangeRequiredFilter}。</p>
     */
    public static final String CLAIM_PWD_CHANGE_REQUIRED = "pwd_change_required";
    public static final String CLAIM_TOKEN_TYPE = "tokenType";
    public static final String TOKEN_TYPE_ACCESS = "access";
    public static final String TOKEN_TYPE_REFRESH = "refresh";
    /**
     * 扫码登录票据类型（issue #7825）：只能用于 {@code POST /api/auth/qr/exchange}。
     *
     * <p>🔴 与 access / refresh **互不可用**：票据过不了 {@code JwtAuthenticationFilter}
     * （它只认 {@link #TOKEN_TYPE_ACCESS}），access / refresh 也过不了兑换端点
     * （它只认本类型）—— 三个方向的混用都有判据（{@code QrLoginTicketTest}）。</p>
     */
    public static final String TOKEN_TYPE_QR_LOGIN = "qr_login";

    public JwtTokenProvider(ResourceLoader resourceLoader) {
        this.resourceLoader = resourceLoader;
    }

    @PostConstruct
    public void init() {
        loadRsaKeys();
        if (rsaPrivateKey == null || rsaPublicKey == null) {
            // fail-fast：禁止静默回退 HS256。
            // ai-agent-service 只接受 RS256（verify_jwt_token algorithms=["RS256"]），
            // 若此处降级会签发 alg=HS256 的 token，导致生意管家新建会话等链路报
            // TOKEN_INVALID「The specified alg value is not allowed」。
            throw new IllegalStateException(
                    "JWT RSA 密钥加载失败，无法启用 RS256 签名。请配置 "
                    + "JWT_PRIVATE_KEY/JWT_PUBLIC_KEY（classpath:/file: 资源路径）或 "
                    + "JWT_PRIVATE_KEY_PEM/JWT_PUBLIC_KEY_PEM（PEM 内容）。");
        }
        log.info("JWT 使用 RS256 (RSA) 算法");
    }

    /**
     * 加载 RSA 密钥
     * 私钥/公钥各自独立加载，优先级：PEM 内容 > 资源路径（classpath:/file:）
     */
    private void loadRsaKeys() {
        // 私钥
        if (privateKeyPem != null && !privateKeyPem.isEmpty()) {
            try {
                rsaPrivateKey = loadPrivateKey(privateKeyPem);
            } catch (Exception e) {
                log.warn("从 PEM 内容加载 RSA 私钥失败: {}", e.getMessage());
            }
        }
        if (rsaPrivateKey == null && privateKeyPath != null) {
            rsaPrivateKey = loadPrivateKeyFromResource(privateKeyPath);
        }

        // 公钥
        if (publicKeyPem != null && !publicKeyPem.isEmpty()) {
            try {
                rsaPublicKey = loadPublicKey(publicKeyPem);
            } catch (Exception e) {
                log.warn("从 PEM 内容加载 RSA 公钥失败: {}", e.getMessage());
            }
        }
        if (rsaPublicKey == null && publicKeyPath != null) {
            rsaPublicKey = loadPublicKeyFromResource(publicKeyPath);
        }

        if (rsaPrivateKey != null && rsaPublicKey != null) {
            log.info("RSA 密钥加载成功（RS256）");
        }
    }

    /**
     * 从资源路径（classpath:/file:）加载 RSA 私钥
     */
    private PrivateKey loadPrivateKeyFromResource(String location) {
        try {
            String content = readKeyContent(resourceLoader.getResource(location));
            if (content != null && !content.isEmpty()) {
                return loadPrivateKey(content);
            }
        } catch (Exception e) {
            log.warn("从资源路径加载 RSA 私钥失败 {}: {}", location, e.getMessage());
        }
        return null;
    }

    /**
     * 从资源路径（classpath:/file:）加载 RSA 公钥
     */
    private PublicKey loadPublicKeyFromResource(String location) {
        try {
            String content = readKeyContent(resourceLoader.getResource(location));
            if (content != null && !content.isEmpty()) {
                return loadPublicKey(content);
            }
        } catch (Exception e) {
            log.warn("从资源路径加载 RSA 公钥失败 {}: {}", location, e.getMessage());
        }
        return null;
    }

    /**
     * 读取密钥内容（**只走流**，issue #8976）。
     *
     * <p>为什么不能先问 `Resource#exists()`、更不能 `getFile()`：Spring Boot 的可执行 jar 把资源放在
     * {@code jar:nested:/app/app.jar/!BOOT-INF/classes/rsa/public.pem} 这类**嵌套 URL** 下 ——
     * 那里没有「文件」可指（`getFile()` 必失败），而 `exists()` 的实现各资源类型口径不一
     * （能不能解析成文件/URL 不是「内容读不读得到」的判据）。2026-11-21 生产实测：把
     * `JWT_*` 环境变量去掉、退回 `classpath:rsa/*.pem` 兜底时，启动直接报
     * 「JWT RSA 密钥加载失败」⇒ **兜底本身是坏的**，只剩 file: 一条路。</p>
     *
     * <p>读不到 ⇒ 抛（由调用方 {@code warn} 后 fail-fast），**不做任何静默回退**。</p>
     */
    private String readKeyContent(Resource resource) throws Exception {
        try (InputStream in = resource.getInputStream();
             BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            return reader.lines().collect(Collectors.joining("\n"));
        }
    }

    /**
     * 加载 RSA 私钥
     */
    private PrivateKey loadPrivateKey(String keyContent) throws Exception {
        String privateKeyPEM = keyContent
                .replace("-----BEGIN PRIVATE KEY-----", "")
                .replace("-----END PRIVATE KEY-----", "")
                .replaceAll("\\s", "");

        byte[] encoded = Decoders.BASE64.decode(privateKeyPEM);
        PKCS8EncodedKeySpec keySpec = new PKCS8EncodedKeySpec(encoded);
        KeyFactory keyFactory = KeyFactory.getInstance("RSA");
        return keyFactory.generatePrivate(keySpec);
    }

    /**
     * 加载 RSA 公钥
     */
    private PublicKey loadPublicKey(String keyContent) throws Exception {
        String publicKeyPEM = keyContent
                .replace("-----BEGIN PUBLIC KEY-----", "")
                .replace("-----END PUBLIC KEY-----", "")
                .replaceAll("\\s", "");

        byte[] encoded = Decoders.BASE64.decode(publicKeyPEM);
        X509EncodedKeySpec keySpec = new X509EncodedKeySpec(encoded);
        KeyFactory keyFactory = KeyFactory.getInstance("RSA");
        return keyFactory.generatePublic(keySpec);
    }

    /**
     * 获取签名私钥
     */
    private PrivateKey getSigningKey() {
        return rsaPrivateKey;
    }

    /**
     * 签发 Access Token
     *
     * @param userId   用户ID
     * @param tenantId 租户ID
     * @param username 用户名
     * @param roles    角色列表
     * @return JWT Token
     */
    public String generateAccessToken(String userId, Long tenantId, String username, List<String> roles) {
        return generateAccessToken(userId, tenantId, username, roles, List.of());
    }

    /**
     * 签发 Access Token（含细粒度权限）
     */
    public String generateAccessToken(String userId, Long tenantId, String username, List<String> roles, List<String> permissions) {
        return generateAccessToken(userId, tenantId, username, roles, permissions, false);
    }

    /**
     * 签发**短时效** Access Token —— 打印页专用（issue #9871）。
     *
     * <p>与普通 access token 同一套 claim / 验签链（{@code JwtAuthenticationFilter} 直接认），
     * 只是 TTL 由调用方按打印场景给（{@code PrintStationJobService} 给 300 秒）：打印页在打印站
     * 的隐藏浏览器里读取订单数据，不需要、也不该拿到长时效会话。</p>
     */
    public String generateShortLivedAccessToken(String userId, Long tenantId, String username,
                                                List<String> roles, List<String> permissions, long ttlSeconds) {
        return buildToken(userId, tenantId, TOKEN_TYPE_ACCESS, ttlSeconds, builder -> builder
                .claim(CLAIM_USERNAME, username)
                .claim(CLAIM_ROLES, roles)
                .claim(CLAIM_PERMISSIONS, permissions)
                .claim(CLAIM_PWD_CHANGE_REQUIRED, false));
    }

    /**
     * 签发 Access Token（含细粒度权限 + 首登强制改密标记，issue #5485）。
     *
     * @param passwordChangeRequired ⚠️ 必须由调用方按**数据库当前** {@code users.must_change_password}
     *                               计算 —— 登录与刷新**两条路径都要算**；只在登录时算会被
     *                               「刷新一次 token」绕过（不变式 I4 最容易漏的那条）。
     */
    public String generateAccessToken(String userId, Long tenantId, String username, List<String> roles,
                                      List<String> permissions, boolean passwordChangeRequired) {
        return buildToken(userId, tenantId, TOKEN_TYPE_ACCESS, accessTokenExpiration, builder -> builder
                .claim(CLAIM_USERNAME, username)
                .claim(CLAIM_ROLES, roles)
                .claim(CLAIM_PERMISSIONS, permissions)
                .claim(CLAIM_PWD_CHANGE_REQUIRED, passwordChangeRequired));
    }

    /**
     * 签发 Refresh Token
     *
     * @param userId   用户ID
     * @param tenantId 租户ID
     * @return JWT Token
     */
    public String generateRefreshToken(String userId, Long tenantId) {
        return buildToken(userId, tenantId, TOKEN_TYPE_REFRESH, refreshTokenExpiration, null);
    }

    /**
     * 签发**扫码登录票据**（issue #7825）。
     *
     * <p>用途单一：PC 已登录时给「手机端」二维码换一张 120 秒、单次有效的持有凭证，
     * 手机 H5 扫码后凭它换出自己的会话（{@code POST /api/auth/qr/exchange}）。
     * 票据只承载「哪个用户 + 哪个租户」，**不含角色/权限** —— 权限在兑换时按数据库当前值重算
     * （与刷新同一纪律：权限变更不能靠一张旧票据续命）。</p>
     *
     * @param userId   票据唯一指向的账号
     * @param tenantId 租户（兑换时与用户**当前**租户比对，防跨租户复用）
     * @return 票据 JWT
     */
    public String generateQrLoginTicket(String userId, Long tenantId) {
        return buildToken(userId, tenantId, TOKEN_TYPE_QR_LOGIN, qrLoginTicketExpiration, null);
    }

    /**
     * 三种令牌的**公共骨架**（subject / userId / tenantId / tokenType / 签发时刻 / 过期 / jti / audience / 签名）。
     *
     * <p>抽出来的原因不只是「少抄一遍」：绝对时刻读取（{@code Instant#now}）在仓内受
     * {@code BusinessClockSourceGuardTest} 的**只许缩短**台账约束（issue #3802 / #6200）——
     * 每多一条绝对时刻读取点就要多一条豁免。三种令牌共用**一个**读取点，既是最小实现，
     * 也让那个台账**变短**而不是变长（issue #7825）。</p>
     */
    private String buildToken(String userId, Long tenantId, String tokenType, long ttlSeconds,
                              Consumer<JwtBuilder> extraClaims) {
        Instant now = Instant.now();
        Instant expiration = now.plusSeconds(ttlSeconds);

        JwtBuilder builder = Jwts.builder()
                .subject(userId)
                .claim(CLAIM_USER_ID, userId)
                .claim(CLAIM_TENANT_ID, tenantId)
                .claim(CLAIM_TOKEN_TYPE, tokenType)
                .issuedAt(Date.from(now))
                .expiration(Date.from(expiration))
                .id(UUID.randomUUID().toString())
                .audience()
                    .add("migao")
                    .and();
        if (extraClaims != null) {
            extraClaims.accept(builder);
        }
        return builder.signWith(getSigningKey()).compact();
    }

    /**
     * 判断 Token 是否为扫码登录票据（issue #7825）。
     *
     * @param token JWT Token
     * @return 是否为票据
     */
    public boolean isQrLoginTicket(String token) {
        return TOKEN_TYPE_QR_LOGIN.equals(getTokenType(token));
    }

    /**
     * 验证并解析 Token
     *
     * @param token JWT Token
     * @return Claims
     */
    public Claims validateAndParseToken(String token) {
        try {
            return Jwts.parser()
                    .verifyWith(rsaPublicKey)
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();
        } catch (ExpiredJwtException e) {
            log.warn("JWT Token 已过期");
            throw e;
        } catch (JwtException e) {
            log.warn("JWT Token 验证失败: {}", e.getMessage());
            throw e;
        }
    }

    /**
     * 验证 Token 是否有效
     *
     * @param token JWT Token
     * @return 是否有效
     */
    public boolean validateToken(String token) {
        try {
            validateAndParseToken(token);
            return true;
        } catch (ExpiredJwtException e) {
            log.debug("JWT Token 已过期");
            return false;
        } catch (JwtException | IllegalArgumentException e) {
            log.warn("JWT Token 验证失败: {}", e.getMessage());
            return false;
        }
    }

    /**
     * 从 Token 中提取 Claims
     *
     * @param token JWT Token
     * @return Claims
     */
    public Claims getClaimsFromToken(String token) {
        return validateAndParseToken(token);
    }

    /**
     * 从 Token 中提取用户ID
     *
     * @param token JWT Token
     * @return 用户ID
     */
    public String getUserIdFromToken(String token) {
        Claims claims = getClaimsFromToken(token);
        return claims.get(CLAIM_USER_ID, String.class);
    }

    /**
     * 从 Token 中提取租户ID
     *
     * @param token JWT Token
     * @return 租户ID
     */
    public Long getTenantIdFromToken(String token) {
        Claims claims = getClaimsFromToken(token);
        Object tenantIdObj = claims.get(CLAIM_TENANT_ID);
        if (tenantIdObj instanceof Number) {
            return ((Number) tenantIdObj).longValue();
        }
        return tenantIdObj != null ? Long.valueOf(tenantIdObj.toString()) : null;
    }

    /**
     * 从 Token 中提取用户名
     *
     * @param token JWT Token
     * @return 用户名
     */
    public String getUsernameFromToken(String token) {
        Claims claims = getClaimsFromToken(token);
        return claims.get(CLAIM_USERNAME, String.class);
    }

    /**
     * 从 Token 中提取角色列表
     *
     * @param token JWT Token
     * @return 角色列表
     */
    @SuppressWarnings("unchecked")
    public List<String> getRolesFromToken(String token) {
        Claims claims = getClaimsFromToken(token);
        return claims.get(CLAIM_ROLES, List.class);
    }

    /**
     * 从 Token 中提取 Token 类型
     *
     * @param token JWT Token
     * @return Token 类型
     */
    public String getTokenType(String token) {
        Claims claims = getClaimsFromToken(token);
        return claims.get(CLAIM_TOKEN_TYPE, String.class);
    }

    /**
     * 判断 Token 是否为 Access Token
     *
     * @param token JWT Token
     * @return 是否为 Access Token
     */
    public boolean isAccessToken(String token) {
        return TOKEN_TYPE_ACCESS.equals(getTokenType(token));
    }

    /**
     * 判断 Token 是否为 Refresh Token
     *
     * @param token JWT Token
     * @return 是否为 Refresh Token
     */
    public boolean isRefreshToken(String token) {
        return TOKEN_TYPE_REFRESH.equals(getTokenType(token));
    }

    /**
     * 获取 Token 过期时间（毫秒）
     *
     * @param token JWT Token
     * @return 过期时间
     */
    public Date getExpirationDate(String token) {
        Claims claims = getClaimsFromToken(token);
        return claims.getExpiration();
    }

    /**
     * 检查 Token 是否即将过期
     *
     * @param token       JWT Token
     * @param thresholdMs 阈值（毫秒）
     * @return 是否即将过期
     */
    public boolean isTokenExpiringSoon(String token, long thresholdMs) {
        Date expiration = getExpirationDate(token);
        return (expiration.getTime() - System.currentTimeMillis()) < thresholdMs;
    }

    /**
     * 刷新 Access Token
     *
     * @param refreshToken Refresh Token
     * @param username     用户名
     * @param roles        角色列表
     * @return 新的 Access Token
     */
    public String refreshAccessToken(String refreshToken, String username, List<String> roles) {
        if (!validateToken(refreshToken) || !isRefreshToken(refreshToken)) {
            throw new IllegalArgumentException("无效的 Refresh Token");
        }

        Claims claims = getClaimsFromToken(refreshToken);
        String userId = claims.get(CLAIM_USER_ID, String.class);
        Object tenantIdObj = claims.get(CLAIM_TENANT_ID);
        Long tenantId = tenantIdObj instanceof Number ? ((Number) tenantIdObj).longValue() : Long.valueOf(tenantIdObj.toString());

        return generateAccessToken(userId, tenantId, username, roles);
    }
}
