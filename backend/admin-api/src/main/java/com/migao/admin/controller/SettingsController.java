package com.migao.admin.controller;

import com.migao.admin.config.IndustryCodes;
import com.migao.admin.config.TenantContext;
import com.migao.admin.security.AuthAuditActions;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.entity.AuditLog;
import com.migao.admin.entity.Tenant;
import com.migao.admin.entity.TenantAiConfig;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.TenantAiConfigMapper;
import com.migao.admin.mapper.TenantMapper;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.AuditLogService;
import com.migao.admin.service.PaymentQrcodeImageService;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.support.LoginIdentifiers;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import lombok.Data;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.*;

import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 系统设置控制器
 * 提供系统设置、AI 配置、修改密码、登录日志等接口
 *
 * 前端对齐：settingsApi (frontend/admin-web/src/lib/api.ts)
 * - GET  /api/admin/settings              → getSettings
 * - PUT  /api/admin/settings              → updateSettings
 * - GET  /api/admin/tenant/ai-config      → getAiConfig
 * - PUT  /api/admin/tenant/ai-config      → updateAiConfig
 * - PUT  /api/admin/settings/password     → changePassword
 * - GET  /api/admin/settings/login-logs   → getLoginLogs
 */
@Slf4j
@RestController
@RequiredArgsConstructor
public class SettingsController {

    private final TenantMapper tenantMapper;
    private final TenantAiConfigMapper tenantAiConfigMapper;
    private final AuditLogService auditLogService;
    private final UserMapper userMapper;
    private final PasswordEncoder passwordEncoder;
    private final com.migao.admin.mapper.TenantPaymentQrcodeMapper paymentQrcodeMapper;
    private final PaymentQrcodeImageService paymentQrcodeImageService;

    /** 操作人显示名解析（issue #10742）；字段注入不扩构造签名，旧单测缺它时跳过解析。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.migao.admin.service.OperatorNameResolver operatorNameResolver;

    /** 当前登录者是否为可修改企业编码的超级管理员（企业管理员 admin 或平台 super_admin） */
    private boolean currentUserCanEditTenantCode() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getPrincipal() instanceof SecurityUser user)) {
            return false;
        }
        List<String> roles = user.getRoles();
        return roles != null && roles.stream().anyMatch(
                role -> "admin".equalsIgnoreCase(role) || "super_admin".equalsIgnoreCase(role));
    }

    private boolean isTenantCodeEditable(Tenant tenant) {
        return !Boolean.TRUE.equals(tenant.getCodeEditUsed()) && currentUserCanEditTenantCode();
    }

    // ==================== 基本设置 ====================

    /**
     * 获取系统设置（返回当前租户信息）
     *
     * GET /api/admin/settings
     */
    @RequirePermission("system:manage")
    @GetMapping("/api/admin/settings")
    public ApiResponse<Map<String, Object>> getSettings() {
        Long tenantId = TenantContext.getTenantId();
        log.info("获取系统设置: tenantId={}", tenantId);

        Tenant tenant = tenantMapper.selectById(tenantId);
        if (tenant == null) {
            throw BusinessException.notFound("租户");
        }

        Map<String, Object> settings = new HashMap<>();
        settings.put("tenantId", tenant.getId());
        settings.put("name", tenant.getName());
        settings.put("companyName", tenant.getName());  // 前端用 companyName
        settings.put("logo", tenant.getLogo());         // 企业 Logo（可能为空）
        settings.put("notificationEnabled", Boolean.TRUE.equals(tenant.getNotificationEnabled()));
        settings.put("notificationEmail", tenant.getNotificationEmail());
        settings.put("batchDispatchEnabled", Boolean.TRUE.equals(tenant.getBatchDispatchEnabled()));
        settings.put("code", tenant.getCode());
        settings.put("codeEditUsed", Boolean.TRUE.equals(tenant.getCodeEditUsed()));
        settings.put("codeEditable", isTenantCodeEditable(tenant));
        settings.put("industry", tenant.getIndustry());
        settings.put("status", tenant.getStatus());

        return ApiResponse.success(settings);
    }

    /**
     * 更新系统设置
     *
     * PUT /api/admin/settings
     *
     * <p>issue #5485：接受可选的 {@code code} —— **企业编码由管理员设置**。取值三条校验
     * （格式 / 全平台唯一且大小写不敏感 / 保留字黑名单）全部返回 <b>422 + 明确文案</b>。</p>
     *
     * <p>⚠️ 语义后果（写给后来人）：企业编码就是员工登录标识的后半段
     * （{@code <username>@<tenantCode>}）⇒ <b>改它之后全员要用新编码登录</b>。这是
     * 「编码可由管理员设置」必然带来的，属预期行为（不是缺陷），但不该让人意外。</p>
     */
    @RequirePermission("system:manage")
    @com.migao.admin.audit.AuditLog(action = "update", resourceType = "settings")
    @PutMapping("/api/admin/settings")
    public ApiResponse<Map<String, Object>> updateSettings(@RequestBody Map<String, Object> data) {
        Long tenantId = TenantContext.getTenantId();
        log.info("更新系统设置: tenantId={}", tenantId);

        Tenant tenant = tenantMapper.selectById(tenantId);
        if (tenant == null) {
            throw BusinessException.notFound("租户");
        }

        // 注意：不能使用 updateById（MyBatis-Plus 默认跳过 null 字段），否则用户
        // 清空 Logo / 通知邮箱时 UPDATE 不包含该列，旧值残留。改用 UpdateWrapper
        // 显式 set 提交的字段（null 即清空）。此处用字符串列名而非 Lambda 列名，
        // 避免依赖 MyBatis-Plus TableInfo 缓存（单测环境不可用）。
        var wrapper = new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<com.migao.admin.entity.Tenant>();
        wrapper.eq("id", tenantId);

        // 兼容前端 companyName / name 两种字段名（issue #10996：公司名称不允许修改）
        if (data.containsKey("companyName") || data.containsKey("name")) {
            String name = (String) (data.containsKey("companyName") ? data.get("companyName") : data.get("name"));
            if (name != null && name.isBlank()) {
                throw BusinessException.validationError("公司名称不能为空");
            }
            if (name == null || !name.equals(tenant.getName())) {
                throw BusinessException.validationError("公司名称不允许修改");
            }
            wrapper.set("name", name);
            tenant.setName(name);
        }
        if (data.containsKey("industry")) {
            String industry = (String) data.get("industry");
            // 归一为**受控 code**（issue #4361 交付物 1）：本写面此前接受任意字符串 ⇒
            // 只在注册路径归一会让受控词表**可被绕过**（租户把行业改成自由文本后，
            // 按行业套用生产模板就取不到模板，而失败是静默的）。无法识别 ⇒ other + 显式日志。
            String code = IndustryCodes.normalize(industry);
            wrapper.set("industry", code);
            tenant.setIndustry(code);
        }

        // 品牌与通知设置：此前仅前端 state 保存（刷新即丢），现落库持久化；null/空串即清空
        if (data.containsKey("logo")) {
            String logo = (String) data.get("logo");
            wrapper.set("logo", logo == null || logo.isBlank() ? null : logo);
            tenant.setLogo(logo == null || logo.isBlank() ? null : logo);
        }
        if (data.containsKey("notificationEnabled")) {
            Object val = data.get("notificationEnabled");
            boolean enabled = Boolean.TRUE.equals(val) || "true".equalsIgnoreCase(String.valueOf(val));
            wrapper.set("notification_enabled", enabled);
            tenant.setNotificationEnabled(enabled);
        }
        if (data.containsKey("notificationEmail")) {
            String email = (String) data.get("notificationEmail");
            if (email != null && !email.isBlank()) {
                // 邮箱格式校验（非空时）
                if (!email.matches("^[\\w.+-]+@[\\w-]+(\\.[\\w-]+)+$")) {
                    throw BusinessException.validationError("通知邮箱格式不正确");
                }
            }
            String finalEmail = email == null || email.isBlank() ? null : email;
            wrapper.set("notification_email", finalEmail);
            tenant.setNotificationEmail(finalEmail);
        }

        // 启用批量派单（issue #10026；V242）：默认关闭。关闭 ⇒ 订单创建后直接下发加工；
        // 开启 ⇒ 订单进入批量派单流程。true 才开（null/缺省/其它值一律落 false）。
        if (data.containsKey("batchDispatchEnabled")) {
            Object val = data.get("batchDispatchEnabled");
            boolean enabled = Boolean.TRUE.equals(val) || "true".equalsIgnoreCase(String.valueOf(val));
            wrapper.set("batch_dispatch_enabled", enabled);
            tenant.setBatchDispatchEnabled(enabled);
        }

        // 企业编码（issue #5485）：管理员可设置 —— 它同时是员工登录标识的后半段。
        // 校验口径的唯一实现点 = LoginIdentifiers（格式 / 保留字），这里只补「全平台唯一」。
        // 🔴 不变式：**校验只作用于变更**。管理员在「企业基础信息」**原样保存**时，任何**存量编码**
        //    （旧生成器产出过 `tenant_7478359537` 这种带下划线的形态；生产上还可能有保留字形态）
        //    都不该被自己的新校验拒掉 —— 否则那一页的 name/logo/通知开关会**一起存不了**，
        //    而管理员没有任何自救路径（连登录进不去都改不了编码）。
        if (data.containsKey("code")) {
            String rawCode = (String) data.get("code");
            String code = LoginIdentifiers.normalize(rawCode);
            if (code == null) {
                throw BusinessException.validationError("企业编码不能为空");
            }
            if (!code.equals(LoginIdentifiers.normalize(tenant.getCode()))) {
                // issue #10996：企业编码仅允许超级管理员修改一次，后续不允许再修改
                if (!currentUserCanEditTenantCode()) {
                    throw BusinessException.permissionDenied(
                            "仅超级管理员可修改企业编码", "请联系企业超级管理员");
                }
                if (Boolean.TRUE.equals(tenant.getCodeEditUsed())) {
                    throw BusinessException.validationError("企业编码仅允许修改一次，后续不允许修改");
                }
                String violation = LoginIdentifiers.validateTenantCode(rawCode);
                if (violation != null) {
                    throw BusinessException.validationError(violation);
                }
                // 全平台唯一且**大小写不敏感**（只存小写 ⇒ lower(code) 是等价写法），排除自己
                Tenant conflict = tenantMapper.selectOne(new LambdaQueryWrapper<Tenant>()
                        .apply("lower(code) = {0}", code)
                        .ne(Tenant::getId, tenantId)
                        .last("LIMIT 1"));
                if (conflict != null) {
                    throw BusinessException.validationError(
                            "企业编码「" + code + "」已被其他企业占用，请换一个");
                }
                wrapper.set("code_edit_used", true);
                tenant.setCodeEditUsed(true);
            }
            wrapper.set("code", code);
            tenant.setCode(code);
        }

        try {
            tenantMapper.update(null, wrapper);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            // 数据库 UNIQUE(tenants.code) 是并发下的兜底（应用层校验挡不住两个请求同时通过）：转 422，不裸抛 500
            throw BusinessException.validationError("企业编码已被占用，请换一个");
        }

        // 返回更新后的设置
        Map<String, Object> settings = new HashMap<>();
        settings.put("tenantId", tenant.getId());
        settings.put("name", tenant.getName());
        settings.put("companyName", tenant.getName());
        settings.put("logo", tenant.getLogo());
        settings.put("notificationEnabled", Boolean.TRUE.equals(tenant.getNotificationEnabled()));
        settings.put("notificationEmail", tenant.getNotificationEmail());
        settings.put("batchDispatchEnabled", Boolean.TRUE.equals(tenant.getBatchDispatchEnabled()));
        settings.put("code", tenant.getCode());
        settings.put("codeEditUsed", Boolean.TRUE.equals(tenant.getCodeEditUsed()));
        settings.put("codeEditable", isTenantCodeEditable(tenant));
        settings.put("industry", tenant.getIndustry());
        settings.put("status", tenant.getStatus());

        return ApiResponse.success(settings);
    }

    // ==================== AI 配置 ====================

    /**
     * 获取 AI 配置
     *
     * GET /api/admin/tenant/ai-config
     */
    @GetMapping("/api/admin/tenant/ai-config")
    @RequirePermission("system:manage")  // 审计 07 P1-4: AI 配置属系统设置，补权限门槛
    public ApiResponse<TenantAiConfig> getAiConfig() {
        Long tenantId = TenantContext.getTenantId();
        log.info("获取AI配置: tenantId={}", tenantId);

        LambdaQueryWrapper<TenantAiConfig> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(TenantAiConfig::getTenantId, tenantId).last("LIMIT 1");
        TenantAiConfig config = tenantAiConfigMapper.selectOne(wrapper);

        if (config == null) {
            // 返回默认空配置
            config = TenantAiConfig.builder()
                    .tenantId(tenantId)
                    .build();
        }

        return ApiResponse.success(config);
    }

    /**
     * 更新 AI 配置
     *
     * PUT /api/admin/tenant/ai-config
     */
    @com.migao.admin.audit.AuditLog(action = "update_ai_config", resourceType = "settings")
    @PutMapping("/api/admin/tenant/ai-config")
    @RequirePermission("system:manage")  // 审计 07 P1-4: AI 配置属系统设置，补权限门槛
    public ApiResponse<TenantAiConfig> updateAiConfig(@RequestBody TenantAiConfig config) {
        Long tenantId = TenantContext.getTenantId();
        log.info("更新AI配置: tenantId={}", tenantId);

        LambdaQueryWrapper<TenantAiConfig> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(TenantAiConfig::getTenantId, tenantId).last("LIMIT 1");
        TenantAiConfig existing = tenantAiConfigMapper.selectOne(wrapper);

        if (existing == null) {
            // 创建新配置
            config.setTenantId(tenantId);
            config.setId(null);
            tenantAiConfigMapper.insert(config);
            return ApiResponse.success(config);
        }

        // 更新已有配置
        if (config.getBotName() != null) {
            existing.setBotName(config.getBotName());
        }
        if (config.getGreetingTemplate() != null) {
            existing.setGreetingTemplate(config.getGreetingTemplate());
        }
        if (config.getBusinessHours() != null) {
            existing.setBusinessHours(config.getBusinessHours());
        }
        if (config.getTimezone() != null) {
            existing.setTimezone(config.getTimezone());
        }
        if (config.getAutoHandoffKeywords() != null) {
            existing.setAutoHandoffKeywords(config.getAutoHandoffKeywords());
        }
        if (config.getEmotionHandoff() != null) {
            existing.setEmotionHandoff(config.getEmotionHandoff());
        }
        if (config.getAiFallbackHandoff() != null) {
            existing.setAiFallbackHandoff(config.getAiFallbackHandoff());
        }
        if (config.getAiFallbackThreshold() != null) {
            existing.setAiFallbackThreshold(config.getAiFallbackThreshold());
        }
        if (config.getAfterHoursMode() != null) {
            existing.setAfterHoursMode(config.getAfterHoursMode());
        }
        if (config.getAfterHoursMessage() != null) {
            existing.setAfterHoursMessage(config.getAfterHoursMessage());
        }
        if (config.getRecommendStrategy() != null) {
            existing.setRecommendStrategy(config.getRecommendStrategy());
        }
        if (config.getRecommendCount() != null) {
            existing.setRecommendCount(config.getRecommendCount());
        }
        if (config.getRecommendTrigger() != null) {
            existing.setRecommendTrigger(config.getRecommendTrigger());
        }
        if (config.getQuickReplies() != null) {
            existing.setQuickReplies(config.getQuickReplies());
        }
        // issue #9784：C 端开闸开关此前**没有落库分支**（前端/接口传了也不保存）——
        // 与金额上限同批补；漏这条时页面上关掉再打开会回弹成默认值。
        if (config.getAiOrderingEnabled() != null) {
            existing.setAiOrderingEnabled(config.getAiOrderingEnabled());
        }
        if (config.getMemoryEnabled() != null) {
            existing.setMemoryEnabled(config.getMemoryEnabled());
        }

        tenantAiConfigMapper.updateById(existing);
        return ApiResponse.success(existing);
    }

    // ==================== 修改密码 ====================

    /**
     * 修改当前用户密码
     *
     * PUT /api/admin/settings/password
     *
     * issue #5246（审计裁定「该放行」）：本端点**有意不加权限注解** —— 自助改密只作用于
     * **调用方自己**（userId 取自 SecurityContext，无 userId 入参），任何「有 system:manage
     * 才能改自己密码」的口径都会让普通员工永远改不了密码。
     */
    @com.migao.admin.audit.AuditLog(action = "change_password", resourceType = "settings")
    @PutMapping("/api/admin/settings/password")
    public ApiResponse<Void> changePassword(@RequestBody ChangePasswordRequest request) {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !(authentication.getPrincipal() instanceof SecurityUser securityUser)) {
            throw BusinessException.authFailed("用户未认证");
        }

        String userId = securityUser.getUserId();
        log.info("修改密码: userId={}", userId);

        com.migao.admin.entity.User user = userMapper.selectById(userId);
        if (user == null) {
            throw BusinessException.notFound("用户");
        }

        // 验证旧密码
        if (!passwordEncoder.matches(request.getOldPassword(), user.getPasswordHash())) {
            throw BusinessException.validationError("原密码不正确");
        }

        // 更新密码
        user.setPasswordHash(passwordEncoder.encode(request.getNewPassword()));
        userMapper.updateById(user);

        return ApiResponse.success();
    }

    // ==================== 登录日志 ====================

    /**
     * 查询登录日志
     *
     * GET /api/admin/settings/login-logs?page=1&size=10
     */
    @RequirePermission("system:manage")
    @GetMapping("/api/admin/settings/login-logs")
    public ApiResponse<PageResponse<AuditLog>> getLoginLogs(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "10") long size) {
        Long tenantId = TenantContext.getTenantId();
        log.info("查询登录日志: tenantId={}, page={}, size={}", tenantId, page, size);

        // 查询 action=login 的审计日志
        PageResponse<AuditLog> result = auditLogService.getAuditLogPage(
                page, size, AuthAuditActions.LOGIN, null, null, null, null, tenantId);
        return ApiResponse.success(result);
    }

    // ==================== 操作日志（全量审计，issue #9628）====================

    /**
     * 查询操作日志（全量审计面）
     *
     * <p>GET /api/admin/settings/audit-logs?page=1&size=20&amp;action=create&amp;resourceType=order
     * &amp;userId=u-1&amp;start=2026-12-05T00:00:00%2B08:00&amp;end=...</p>
     *
     * <p>与 {@code login-logs} 的分工：那个是「登录」单一动作的固定视图；本端点给**全量**审计面
     * （登录 / 登出 / 各业务写操作），并支持按动作 / 资源 / 操作人 / 时间范围筛选。</p>
     *
     * <p>边界：{@code size} 夹到 1~100 —— 审计表只增不减，不允许一次拉全；
     * 时间格式错 ⇒ 422（**不静默忽略筛选**，否则用户会以为「这段时间没有记录」）。</p>
     */
    @RequirePermission("system:manage")
    @GetMapping("/api/admin/settings/audit-logs")
    public ApiResponse<PageResponse<AuditLog>> getAuditLogs(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "20") long size,
            @RequestParam(required = false) String action,
            @RequestParam(required = false) String resourceType,
            @RequestParam(required = false) String userId,
            @RequestParam(required = false) String start,
            @RequestParam(required = false) String end,
            @RequestParam(defaultValue = "false") boolean failedOnly) {
        Long tenantId = TenantContext.getTenantId();
        long safePage = Math.max(page, 1);
        long safeSize = Math.min(Math.max(size, 1), 100);
        log.info("查询操作日志: tenantId={}, page={}, size={}, action={}, resourceType={}",
                tenantId, safePage, safeSize, action, resourceType);
        PageResponse<AuditLog> logs = auditLogService.getAuditLogPage(
                safePage, safeSize, action, resourceType, userId,
                parseAuditTime(start), parseAuditTime(end), tenantId, failedOnly);
        // issue #10742：审计行存的 userName 是登录账号/手机号 → 读面解析为员工姓名
        com.migao.admin.service.OperatorNameResolver resolver = operatorNameResolver;
        if (resolver != null && logs != null && logs.getItems() != null) {
            for (AuditLog row : logs.getItems()) {
                String key = StringUtils.hasText(row.getUserName()) ? row.getUserName() : row.getUserId();
                if (key != null) {
                    row.setActorName(resolver.resolve(tenantId, key));
                }
            }
        }
        return ApiResponse.success(logs);
    }

    /** ISO-8601 时间（如 `2026-12-05T10:00:00+08:00`）；空 ⇒ null；格式错 ⇒ 422。 */
    private OffsetDateTime parseAuditTime(String value) {
        if (!StringUtils.hasText(value)) {
            return null;
        }
        try {
            return OffsetDateTime.parse(value);
        } catch (DateTimeParseException e) {
            throw BusinessException.validationError(
                    "时间格式不正确（需 ISO-8601，如 2026-12-05T10:00:00+08:00）");
        }
    }

    // ==================== 收款二维码（issue #3990，M3-F-2）====================

    /**
     * 获取本租户收款二维码（微信/支付宝各一张）
     * GET /api/admin/settings/payment-qrcodes
     * 返回按 payment_type 分组的 map：{wechat: {...}, alipay: {...}}
     */
    // 🔴 读 = `order:list`（issue #7225，用户裁定「销售也要打印带码报价单，不然没意义」）：
    // 收款码是**订单收款信息**（给客户扫的图片 + 收款主体），不是系统配置；销售/客服/运营/财务
    // 四个持 `order:list` 的岗位打印报价单时都必须能读到。与 `AgentPaymentController` 的读码同口径。
    // ⚠️ 写端点（PUT）仍 = `system:manage`：只有管理员能上传/更换。
    @RequirePermission("order:list")
    @GetMapping("/api/admin/settings/payment-qrcodes")
    public ApiResponse<Map<String, Object>> getPaymentQrcodes(
            @RequestParam(name = "inlineImages", defaultValue = "false") boolean inlineImages) {
        Long tenantId = TenantContext.getTenantId();
        var wrapper = new LambdaQueryWrapper<com.migao.admin.entity.TenantPaymentQrcode>()
                .eq(com.migao.admin.entity.TenantPaymentQrcode::getTenantId, tenantId)
                .eq(com.migao.admin.entity.TenantPaymentQrcode::getDeleted, 0);
        Map<String, Object> result = new HashMap<>();
        for (com.migao.admin.entity.TenantPaymentQrcode q : paymentQrcodeMapper.selectList(wrapper)) {
            if (!inlineImages) {
                // 默认口径与改前逐字一致（设置页只要 URL，不把 base64 塞进每次页面加载）
                result.put(q.getPaymentType(), q);
                continue;
            }
            // 🔴 issue #10169：打印 / 截图的取码口带 `inlineImages=true` ⇒ 额外带上
            // `imageDataUrl`（服务端从 OSS 取字节转 data URL）。纸面「复制截图」把这些图
            // 序列化进 SVG foreignObject，外链图在 SVG-as-image 里不会加载；而 OSS 未开
            // CORS ⇒ 前端 fetch 也拿不到。失败 / 非本仓 OSS ⇒ 缺席，前端仍按原 imageUrl
            // 渲染（不因内联失败而少一块）。
            Map<String, Object> item = new HashMap<>();
            item.put("id", q.getId());
            item.put("tenantId", q.getTenantId());
            item.put("paymentType", q.getPaymentType());
            item.put("imageUrl", q.getImageUrl());
            item.put("payeeName", q.getPayeeName());
            item.put("remark", q.getRemark());
            item.put("status", q.getStatus());
            item.put("createdAt", q.getCreatedAt());
            item.put("updatedAt", q.getUpdatedAt());
            item.put("deleted", q.getDeleted());
            String imageDataUrl = paymentQrcodeImageService.dataUrl(q.getImageUrl());
            if (imageDataUrl != null) {
                item.put("imageDataUrl", imageDataUrl);
            }
            result.put(q.getPaymentType(), item);
        }
        return ApiResponse.success(result);
    }

    /**
     * 保存/更新某类型收款二维码（upsert）
     * PUT /api/admin/settings/payment-qrcodes/{type}  body: {imageUrl, payeeName, remark}
     */
    @RequirePermission("system:manage")
    @com.migao.admin.audit.AuditLog(action = "upsert_payment_qrcode", resourceType = "settings")
    @PutMapping("/api/admin/settings/payment-qrcodes/{type}")
    public ApiResponse<com.migao.admin.entity.TenantPaymentQrcode> upsertPaymentQrcode(
            @PathVariable String type,
            @RequestBody java.util.Map<String, String> body) {
        Long tenantId = TenantContext.getTenantId();
        if (!"wechat".equals(type) && !"alipay".equals(type)) {
            throw BusinessException.validationError("收款类型仅支持 wechat/alipay");
        }
        String imageUrl = body.get("imageUrl");
        if (imageUrl == null || imageUrl.isBlank()) {
            throw BusinessException.validationError("imageUrl 不能为空");
        }
        var wrapper = new LambdaQueryWrapper<com.migao.admin.entity.TenantPaymentQrcode>()
                .eq(com.migao.admin.entity.TenantPaymentQrcode::getTenantId, tenantId)
                .eq(com.migao.admin.entity.TenantPaymentQrcode::getPaymentType, type)
                .eq(com.migao.admin.entity.TenantPaymentQrcode::getDeleted, 0);
        // issue #7255：本端点是 PUT（按 (tenant, type) 幂等），写面必须是**一条原子 upsert**。
        // 原先是「selectOne 判空 → insert / updateById」：并发下两个请求都判「不存在」⇒ 都 insert
        // ⇒ 第二个撞部分唯一索引 uk_payment_qrcode_tenant_type ⇒ DuplicateKeyException 冒泡成 500。
        // 现在冲突在语句内部消解（ON CONFLICT … DO UPDATE），两个并发请求都收敛到同一行。
        paymentQrcodeMapper.upsertActive(com.migao.admin.entity.TenantPaymentQrcode.builder()
                .id(java.util.UUID.randomUUID().toString().replace("-", ""))
                .tenantId(tenantId)
                .paymentType(type)
                .imageUrl(imageUrl)
                .payeeName(body.get("payeeName"))
                .remark(body.get("remark"))
                .status("active")
                .deleted(0)
                .build());
        log.info("保存收款二维码: tenantId={} type={}", tenantId, type);
        return ApiResponse.success(paymentQrcodeMapper.selectOne(wrapper));
    }

    // ==================== 请求 DTO ====================

    @Data
    public static class ChangePasswordRequest {
        private String oldPassword;
        private String newPassword;
    }
}
