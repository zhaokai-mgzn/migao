package com.migao.admin.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.config.IndustryCodes;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.dto.RegistrationRequest;
import com.migao.admin.dto.RegistrationResponse;
import com.migao.admin.entity.Tenant;
import com.migao.admin.entity.TenantApplication;
import com.migao.admin.entity.User;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.support.LoginIdentifiers;
import com.migao.admin.entity.Permission;
import com.migao.admin.entity.Role;
import com.migao.admin.entity.RolePermission;
import com.migao.admin.mapper.PermissionMapper;
import com.migao.admin.mapper.RoleMapper;
import com.migao.admin.mapper.RolePermissionMapper;
import com.migao.admin.mapper.TenantApplicationMapper;
import com.migao.admin.mapper.TenantMapper;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.time.BusinessClock;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.security.SecureRandom;
import java.text.Normalizer;
import java.time.Duration;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;

/**
 * 企业入驻申请服务（AI 自动甄别版）
 *
 * 流程：提交申请 → 短信验证 → 频率/重复防护 → 落库 → 调用 ai-agent-service
 * AI 合规甄别（规则层 + 大模型层）→ 合法合规无敏感信息自动通过（创建租户+管理员），
 * 否则自动驳回（记录驳回原因与风险标记）。
 *
 * 防护面（防同一公司/手机号/IP 重复提交等攻击）：
 * 1. 蜜罐字段：隐藏字段被填充 → 判定自动化脚本，静默忽略不落库
 * 2. 频率限制：每手机号每日提交上限、每 IP 每小时提交上限（Redis 计数）
 * 3. 手机号查重：pending/approved 拦截；AI 驳回后 24h 冷却（system 降级驳回不冷却）
 * 4. 企业名称查重：规范化名称（去空格/括号/后缀）精确匹配，pending/approved 拦截
 *
 * 降级语义：AI 甄别服务不可达 → fail-closed 系统繁忙驳回（review_source=system），
 * 绝不在甄别服务不可用时放行；该驳回不进入 24h 冷却，用户可稍后重试。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RegistrationService {

    /** 业务时钟（issue #3802）：业务「今天」的唯一来源。Spring 注入单例；**不扫描 @Component 的切片上下文**
     * （@WebMvcTest / ApplicationContextRunner）与直接 new 构造的既有单测没有该 bean ⇒ required=false +
     * 默认实例（同为 +08 口径，行为一致），不因引入时钟让任何既有上下文启动失败（实测 OssEmptyConfigContextTest）。 */
    @Autowired(required = false)
    private BusinessClock businessClock = new BusinessClock();

    private final TenantApplicationMapper applicationMapper;
    private final TenantMapper tenantMapper;
    private final UserService userService;
    private final SmsService smsService;
    private final UserMapper userMapper;
    private final RoleMapper roleMapper;
    private final PermissionMapper permissionMapper;
    private final RolePermissionMapper rolePermissionMapper;
    private final RegistrationReviewClient reviewClient;
    private final StringRedisTemplate redisTemplate;
    /**
     * 行业生产种子模板（issue #4361 交付物 3）：开租建租户后按 {@code industry} 套用
     * —— 修掉 #4316「非 1 号租户工序库/路线库为空 ⇒ 建单 fail-closed 422」。
     */
    private final ProductionSeedTemplateService productionSeedTemplateService;
    /**
     * 开租默认商品分类（issue #6295）：不种 ⇒ 新租户分类表为空，而建商品（非草稿）要求
     * {@code categoryId} 非空 ⇒ 开箱首建商品必撞 422「分类ID不能为空」。
     * 与 {@link #productionSeedTemplateService} 同属 {@link OnboardingInitialData#REQUIRED}
     * （开租必需初始数据清单）—— 清单是单一真值源，漏种 / 漏登记由
     * `tests/unit_ci_workflows/test_onboarding_required_seed_guard.py` 判红。
     */
    private final ProductCategorySeedService productCategorySeedService;
    /**
     * 开租默认加工项目录（issue #7148）：加工项目录的两条历史种子路径（V83 迁移 / 建库脚本）
     * 都只覆盖「当时的租户」⇒ 不种 ⇒ 新租户的「加工项与分类」是空的，
     * 下单页选不到任何加工项、加工费组合配不出来。同属 {@link OnboardingInitialData#REQUIRED}。
     */
    private final ProcessingItemSeedService processingItemSeedService;
    /**
     * 开租默认主仓（issue #7592）：不种 ⇒ {@code warehouses} 为空 ⇒ 盘点单「出盘点任务」的
     * 仓库下拉只有占位项，一张盘点单也出不了（商家面又没有建仓入口）。同属
     * {@link OnboardingInitialData#REQUIRED}。
     */
    private final WarehouseSeedService warehouseSeedService;

    /**
     * 特殊选项目录补齐（V255，issue #10393）：新租户也需要 17 个语义项（19 个 join key），
     * 否则升级后置的「下单可选」过滤会把内置选项全部藏掉。字段注入：既有直接 new 的单测装配不动。
     */
    @Autowired(required = false)
    private ProductionSpecialOptionService productionSpecialOptionService;

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();

    // ===== 防重复/防刷阈值（可审计常量） =====
    private static final long PHONE_DAILY_SUBMIT_LIMIT = 3;    // 每手机号每日提交上限
    private static final long IP_HOURLY_SUBMIT_LIMIT = 5;      // 每 IP 每小时提交上限
    private static final long REJECTED_COOLDOWN_HOURS = 24;    // AI 驳回后冷却时长
    private static final List<String> PENDING_OR_APPROVED = List.of("pending", "approved");

    // ===== 甄别来源常量 =====
    // 注：AI/系统自动审核的 reviewed_by 传 null（该列有 FK REFERENCES users(id)，
    // 审核来源由 review_source 列记录：ai / system / manual）。
    private static final String REVIEW_SOURCE_AI = "ai";
    private static final String REVIEW_SOURCE_SYSTEM = "system";

    // ===== Redis key 前缀 =====
    private static final String REG_PHONE_KEY = "reg:submit:phone:";
    private static final String REG_IP_KEY = "reg:submit:ip:";

    // ==================== 提交申请（AI 自动甄别） ====================

    /**
     * 提交企业入驻申请并自动完成 AI 甄别开通/驳回
     *
     * @param dto      入驻申请请求
     * @param clientIp 客户端 IP（频率限制用）
     * @return 申请结果（status: approved / rejected）
     */
    @Transactional(rollbackFor = Exception.class)
    public RegistrationResponse submitApplication(RegistrationRequest dto, String clientIp) {
        log.info("提交企业入驻申请: companyName={}, phone={}, ip={}",
                dto.getCompanyName(), dto.getPhone(), clientIp);

        // 0. 蜜罐：隐藏字段被填充 → 疑似自动化脚本，静默返回成功但不落库、不调 AI
        if (StringUtils.hasText(dto.getWebsite())) {
            log.warn("入驻申请命中蜜罐字段（疑似自动化脚本），已忽略: phone={}, ip={}", dto.getPhone(), clientIp);
            return RegistrationResponse.builder()
                    .applicationId(0L)
                    .status("pending")
                    .message("申请已提交，请耐心等待")
                    .build();
        }

        // 1. 校验短信验证码
        boolean verified = smsService.verifyCode(dto.getPhone(), dto.getSmsCode());
        if (!verified) {
            throw BusinessException.validationError("短信验证码错误或已过期");
        }

        // 2. 频率限制（Redis 防刷）
        checkRateLimits(dto.getPhone(), clientIp);

        // 3. 重复提交防护（手机号 + 企业名称）
        checkPhoneDuplicates(dto.getPhone());
        checkCompanyDuplicates(dto.getCompanyName());

        // 4. 落库（先落 pending，AI 甄别后置为终态）
        TenantApplication application = TenantApplication.builder()
                .companyName(dto.getCompanyName().trim())
                .companyNameNorm(normalizeCompanyName(dto.getCompanyName()))
                .contactName(dto.getContactName().trim())
                .phone(dto.getPhone())
                .businessLicenseUrl(dto.getBusinessLicenseUrl())
                .industry(dto.getIndustry())
                .address(dto.getAddress())
                .description(dto.getDescription())
                .status("pending")
                .build();
        applicationMapper.insert(application);
        log.info("企业入驻申请已落库: applicationId={}", application.getId());

        // 5. 调用 AI 合规甄别（ai-agent-service：规则层 + 大模型层）
        RegistrationReviewClient.ReviewVerdict verdict = reviewClient.review(dto);

        // 6. 甄别通过 → 自动开通（创建租户 + 管理员 + 默认角色权限）
        if (verdict != null && "approve".equals(verdict.decision())) {
            log.info("AI 甄别通过，自动开通入驻: applicationId={}", application.getId());
            approveApplication(application.getId(), null,
                    ApplicationReview.of(verdict, REVIEW_SOURCE_AI));
            return RegistrationResponse.builder()
                    .applicationId(application.getId())
                    .status("approved")
                    .message("AI 甄别通过，欢迎入驻生意管家平台")
                    .build();
        }

        // 7. 甄别驳回 → 自动驳回（记录 AI 驳回原因与风险标记）
        if (verdict != null && "reject".equals(verdict.decision())) {
            String reason = StringUtils.hasText(verdict.reason())
                    ? verdict.reason()
                    : "申请资料不符合入驻要求";
            log.info("AI 甄别驳回: applicationId={}, reason={}", application.getId(), reason);
            rejectApplication(application.getId(), null, reason,
                    ApplicationReview.of(verdict, REVIEW_SOURCE_AI));
            return RegistrationResponse.builder()
                    .applicationId(application.getId())
                    .status("rejected")
                    .message("AI 甄别未通过")
                    .rejectReason(reason)
                    .build();
        }

        // 8. AI 服务不可达 → fail-closed：系统繁忙驳回（不进入 24h 冷却，可稍后重试）
        log.error("AI 甄别服务不可用（reviewClient 返回 null），fail-closed 拒绝: applicationId={}",
                application.getId());
        String busyReason = "入驻审核系统繁忙，请稍后重试";
        rejectApplication(application.getId(), null, busyReason,
                ApplicationReview.builder()
                        .source(REVIEW_SOURCE_SYSTEM)
                        .summary("AI 甄别服务不可用，系统兜底拒绝")
                        .build());
        return RegistrationResponse.builder()
                .applicationId(application.getId())
                .status("rejected")
                .message("系统繁忙")
                .rejectReason(busyReason)
                .build();
    }

    // ==================== 防刷/防重复 ====================

    /**
     * 频率限制：手机号每日提交上限 + IP 每小时提交上限（Redis 原子计数）
     */
    private void checkRateLimits(String phone, String clientIp) {
        // 手机号每日上限
        String phoneKey = REG_PHONE_KEY + phone;
        Long phoneCount = redisTemplate.opsForValue().increment(phoneKey);
        if (phoneCount != null && phoneCount == 1) {
            Duration ttl = Duration.between(businessClock.now(),
                    businessClock.today().plusDays(1).atTime(LocalTime.MIDNIGHT));
            redisTemplate.expire(phoneKey, ttl);
        }
        if (phoneCount != null && phoneCount > PHONE_DAILY_SUBMIT_LIMIT) {
            throw BusinessException.validationError("提交过于频繁，请明日再试");
        }

        // IP 每小时上限
        String safeIp = StringUtils.hasText(clientIp) ? clientIp : "unknown";
        String ipKey = REG_IP_KEY + safeIp;
        Long ipCount = redisTemplate.opsForValue().increment(ipKey);
        if (ipCount != null && ipCount == 1) {
            redisTemplate.expire(ipKey, Duration.ofHours(1));
        }
        if (ipCount != null && ipCount > IP_HOURLY_SUBMIT_LIMIT) {
            throw BusinessException.validationError("提交过于频繁，请稍后重试");
        }
    }

    /**
     * 手机号查重：pending/approved 拦截；AI 驳回后 24h 冷却（system 降级驳回不冷却）
     */
    private void checkPhoneDuplicates(String phone) {
        LambdaQueryWrapper<TenantApplication> pendingWrapper = new LambdaQueryWrapper<>();
        pendingWrapper.eq(TenantApplication::getPhone, phone)
                .in(TenantApplication::getStatus, PENDING_OR_APPROVED);
        if (applicationMapper.selectCount(pendingWrapper) > 0) {
            throw BusinessException.validationError("该手机号已有入驻申请，请勿重复提交");
        }

        LambdaQueryWrapper<TenantApplication> rejectedWrapper = new LambdaQueryWrapper<>();
        rejectedWrapper.eq(TenantApplication::getPhone, phone)
                .eq(TenantApplication::getStatus, "rejected")
                .orderByDesc(TenantApplication::getReviewedAt)
                .last("LIMIT 1");
        TenantApplication lastRejected = applicationMapper.selectOne(rejectedWrapper);
        if (isAiRejectionInCooldown(lastRejected)) {
            throw BusinessException.validationError(cooldownMessage(lastRejected.getReviewedAt()));
        }
    }

    /**
     * 企业名称查重：规范化名称（去空格/括号/后缀）精确匹配，
     * pending/approved 拦截；AI 驳回后 24h 冷却
     */
    private void checkCompanyDuplicates(String companyName) {
        String norm = normalizeCompanyName(companyName);
        if (!StringUtils.hasText(norm)) {
            throw BusinessException.validationError("企业名称格式不合法");
        }

        LambdaQueryWrapper<TenantApplication> activeWrapper = new LambdaQueryWrapper<>();
        activeWrapper.eq(TenantApplication::getCompanyNameNorm, norm)
                .in(TenantApplication::getStatus, PENDING_OR_APPROVED);
        if (applicationMapper.selectCount(activeWrapper) > 0) {
            throw BusinessException.validationError("该企业已有入驻申请，请勿重复提交");
        }

        LambdaQueryWrapper<TenantApplication> rejectedWrapper = new LambdaQueryWrapper<>();
        rejectedWrapper.eq(TenantApplication::getCompanyNameNorm, norm)
                .eq(TenantApplication::getStatus, "rejected")
                .orderByDesc(TenantApplication::getReviewedAt)
                .last("LIMIT 1");
        TenantApplication lastRejected = applicationMapper.selectOne(rejectedWrapper);
        if (isAiRejectionInCooldown(lastRejected)) {
            throw BusinessException.validationError(cooldownMessage(lastRejected.getReviewedAt()));
        }
    }

    /**
     * AI 驳回且处于冷却期？（system 降级驳回 / 超时驳回不冷却，允许立即重试）
     */
    private boolean isAiRejectionInCooldown(TenantApplication lastRejected) {
        if (lastRejected == null || lastRejected.getReviewedAt() == null) {
            return false;
        }
        if (REVIEW_SOURCE_SYSTEM.equals(lastRejected.getReviewSource())) {
            return false;
        }
        return lastRejected.getReviewedAt()
                .isAfter(OffsetDateTime.now().minusHours(REJECTED_COOLDOWN_HOURS));
    }

    private String cooldownMessage(OffsetDateTime reviewedAt) {
        long elapsedHours = Math.max(0, ChronoUnit.HOURS.between(reviewedAt, OffsetDateTime.now()));
        long leftHours = Math.max(1, REJECTED_COOLDOWN_HOURS - elapsedHours);
        return "该申请已被驳回，请约 " + leftHours + " 小时后重新提交";
    }

    /**
     * 企业名称规范化：NFKC 全角→半角，去空白/括号/连字符，迭代去除企业后缀
     * 用于「同一家公司不同写法/不同手机号重复提交」的精确识别
     */
    static String normalizeCompanyName(String name) {
        if (name == null) {
            return "";
        }
        String s = Normalizer.normalize(name.trim().toLowerCase(), Normalizer.Form.NFKC);
        s = s.replaceAll("[\\s　（）()【】\\[\\]\\-—_·.,。]", "");
        String prev;
        do {
            prev = s;
            s = s.replaceAll("(股份有限公司|有限责任公司|有限公司|公司|集团|股份)$", "");
        } while (!s.equals(prev));
        return s;
    }

    // ==================== 超管查询 ====================

    /**
     * 分页查询入驻申请列表（超管使用）
     *
     * @param status 状态筛选（可选）
     * @param page   页码
     * @param size   每页大小
     * @return 分页结果
     */
    public PageResponse<TenantApplication> getApplications(String status, int page, int size) {
        LambdaQueryWrapper<TenantApplication> wrapper = new LambdaQueryWrapper<>();

        if (StringUtils.hasText(status)) {
            wrapper.eq(TenantApplication::getStatus, status);
        }

        wrapper.orderByDesc(TenantApplication::getCreatedAt);

        Page<TenantApplication> appPage = new Page<>(page, size);
        Page<TenantApplication> resultPage = applicationMapper.selectPage(appPage, wrapper);

        return PageResponse.of(resultPage.getTotal(), resultPage.getCurrent(), resultPage.getSize(), resultPage.getRecords());
    }

    /**
     * 查询申请详情
     *
     * @param id 申请ID
     * @return 申请实体
     */
    public TenantApplication getApplicationDetail(Long id) {
        TenantApplication application = applicationMapper.selectById(id);
        if (application == null) {
            throw BusinessException.notFound("入驻申请");
        }
        return application;
    }

    // ==================== 审批操作 ====================

    /**
     * 审批通过（人工兜底 API 入口）
     * 自动创建租户 + 管理员用户 + 分配角色
     *
     * @param id         申请ID
     * @param reviewerId 审核人用户ID
     */
    @Transactional(rollbackFor = Exception.class)
    public void approveApplication(Long id, String reviewerId) {
        approveApplication(id, reviewerId, null);
    }

    /**
     * 审批通过（内部，AI 自动开通时携带甄别元数据）
     *
     * @param id         申请ID
     * @param reviewerId 审核人标识（ai / 超管 userId）
     * @param review     甄别元数据（reviewSource/riskFlags/summary），可为 null
     */
    @Transactional(rollbackFor = Exception.class)
    public void approveApplication(Long id, String reviewerId, ApplicationReview review) {
        log.info("审批通过入驻申请: id={}, reviewerId={}", id, reviewerId);

        // 1. 查找申请（读判只是**快速路径**：给已审结的单**与 CAS 落空同码**的 409 + 当前状态；
        //    并发下的**唯一权威判定**在下面第 2 步的 CAS —— 见 issue #6954 / #7931）
        TenantApplication application = getApplicationDetail(id);
        requirePendingForApprove(application);

        // 2. 🔴 审批通过权 = DB 原子条件更新（CAS，issue #6954）—— **必须在任何副作用之前**
        //    （派单口径逐字：「先建后判 = 窗口白留，伤害已经发生」）。
        //    为什么必须在前面：改前这里是「读判 pending → 404-455 先建租户 + 管理员 + 初始数据
        //    → 457 无条件 updateById 收尾」。并发的第二个请求读到同一个 pending 并通过判断
        //    ⇒ 两边的租户都真的建出来，后写覆盖前写 ⇒ 一个**无主租户**（不可逆）。
        //    CAS 把「判断」与「写入」压进同一条语句 ⇒ 后者阻塞到前者提交后按新版本行重估
        //    status='pending' ⇒ 0 行 ⇒ 抛冲突（不再建第二个租户）。
        //    锁的持有范围 = 本方法事务结束 ⇒ 副作用全在闸内（建租户 / 管理员 / 初始数据）。
        OffsetDateTime reviewedAt = OffsetDateTime.now();
        if (applicationMapper.approveIfPending(id, reviewerId, reviewedAt,
                review == null ? null : review.source(),
                review == null ? null : review.riskFlagsJson(),
                review == null ? null : review.summary()) == 0) {
            throw conflictForApprove(id);
        }

        // 3. 创建新租户
        String tenantCode = generateTenantCode(application.getCompanyName());
        Tenant tenant = Tenant.builder()
                .name(application.getCompanyName())
                .code(tenantCode)
                // 行业**归一为受控 code**（issue #4361 交付物 1）：申请单里是自由文本
                // （注册页 type="text"），而「开租按行业套用生产模板」要求它能当模板键
                // ⇒ 不归一 = 同一行业四种写法里三种取不到模板（静默落空库）。
                .industry(IndustryCodes.normalize(application.getIndustry()))
                .status("active")
                .build();
        tenantMapper.insert(tenant);
        log.info("创建租户成功: tenantId={}, code={}, industry={}",
                tenant.getId(), tenantCode, tenant.getIndustry());

        // 2.5 为新租户初始化默认角色和权限
        initializeDefaultRolesAndPermissions(tenant.getId());

        // 3. 创建管理员用户（需要设置租户上下文以通过多租户拦截器）
        Long previousTenantId = TenantContext.getTenantId();
        try {
            TenantContext.setTenantId(tenant.getId());

            // 生成随机初始密码（主要通过短信验证码登录，密码仅作备用）
            String initialPassword = generateRandomPassword();
            User adminUser = userService.createUser(
                    application.getPhone(),
                    initialPassword,
                    application.getContactName(),
                    "admin",
                    "管理员",
                    null,
                    tenant.getId()
            );
            log.info("创建企业管理员成功: userId={}, phone={}", adminUser.getId(), application.getPhone());

            // 3.5 开租必需初始数据（issue #6295 把「漏种」这件事清单化收口：
            //     清单 = OnboardingInitialData.REQUIRED，逐条播种 + 后置条件现取校验）
            seedRequiredInitialData(tenant);
        } finally {
            // 恢复之前的租户上下文
            if (previousTenantId != null) {
                TenantContext.setTenantId(previousTenantId);
            } else {
                TenantContext.clear();
            }
        }

        // 4. 收尾：状态迁移**已在第 2 步的 CAS 里与副作用同事务写掉**（issue #6954）——
        //   这里**不再**回写整个实体：`updateById` 的 WHERE 只有主键、且会把内存里的旧 status
        //   一起写回（F1 的全实体回写根因）⇒ 那正是本单要消灭的形态。
        log.info("入驻申请审批通过: applicationId={}, tenantId={}", id, tenant.getId());
    }

    /**
     * 审批通过前的**快速路径**读判（并发下的唯一权威判定是 {@code approveIfPending} 的 CAS）。
     *
     * <p>🔴 issue #7931 / #8408：这里的拒绝**必须与 CAS 落空同码同因**（{@code conflictForApprove} ⇒ 409）。
     * 改前这里抛 {@code validationError}（422），而 CAS 落空抛 409 —— <b>同一个终态</b>（「该申请已审结」）
     * 却因**时序**不同给两个状态码：并发审批的落败方谁走快速路径、谁走 CAS 是随机的
     * （实测一次 {@code [200,409,409,409,422,422]}）⇒ 调用方无法按状态码写任何正确逻辑，
     * 真库判据里「落败方必须是 409」也随之随机红（flaky 的机制就在这一行）。</p>
     */
    private void requirePendingForApprove(TenantApplication application) {
        if (!"pending".equals(application.getStatus())) {
            throw conflictForApprove(application.getId());
        }
    }

    /**
     * 驳回前的**快速路径**读判 —— 与 {@link #requirePendingForApprove} 同款（issue #7931 / #8408）：
     * 拒绝与 CAS 落空同码（{@code conflictForReject} ⇒ 409），不再按「参数校验错误」拒。
     */
    private void requirePendingForReject(TenantApplication application) {
        if (!"pending".equals(application.getStatus())) {
            throw conflictForReject(application.getId());
        }
    }

    /**
     * CAS 落空（影响行数 0）时的**冲突**异常 —— 文案带**实际当前态**（issue #6954：
     * 判红必须可归因；「已被处理」而不说当前是什么状态，操作者无法判断该刷新还是该找别人）。
     */
    private BusinessException conflictForApprove(Long id) {
        String current = currentStatusOrUnknown(id);
        return BusinessException.conflict(
                "该入驻申请已被审结，当前状态: " + current,
                "并发审批只会有一个生效（先到先审结）。请刷新列表查看当前状态；"
                        + "若显示 approved，企业已开通、无需重复审批。");
    }

    /**
     * CAS 落空时的**驳回侧**冲突文案（带实际当前态）。与 {@link #conflictForApprove} 分开，
     * 是为了让「你被谁抢先」可区分：先到的是**通过**还是**驳回**，处置完全不同。
     */
    private BusinessException conflictForReject(Long id) {
        String current = currentStatusOrUnknown(id);
        return BusinessException.conflict(
                "该入驻申请已被审结，当前状态: " + current,
                "并发审批只会有一个生效（先到先审结）。请刷新列表查看当前状态；"
                        + "若显示 approved，企业已开通，不能再驳回。");
    }

    /** 现取申请单**实际**当前态（只为冲突文案可归因；查不到时如实说"未知"而不是编一个状态）。 */
    private String currentStatusOrUnknown(Long id) {
        TenantApplication current = applicationMapper.selectById(id);
        return current == null || current.getStatus() == null ? "未知" : current.getStatus();
    }

    /**
     * 开租必需初始数据（issue #6295 的清单化收口）—— 播种 + 后置条件校验。
     *
     * <p>清单真值源 = {@link OnboardingInitialData#REQUIRED}；本方法是它的**唯一消费点**。
     * 新增一项必需初始数据 ⇒ 在这里加播种调用 + 在清单登记，否则
     * `tests/unit_ci_workflows/test_onboarding_required_seed_guard.py` 当场判红（未登记即红）。</p>
     */
    private void seedRequiredInitialData(Tenant tenant) {
        // ① 默认商品分类（issue #6295）：不种 ⇒ 新租户第一次建商品必撞 422「分类ID不能为空」。
        //    与生产模板**有意不同**：这里是单行、无合法「不种」分支的硬约束 ⇒ 不吞异常，
        //    落库失败就让开租整体回滚（宁可让申请人重试，也不要产出「开箱不可用」的租户）。
        productCategorySeedService.seedDefaultCategory(tenant.getId());

        // ② 默认加工项目录（issue #7148）：不种 ⇒ 新租户开箱时「加工项与分类」是空的
        //    （下单页选不到加工项、加工费组合配不出来）。同属「单行/整份、无合法不种分支」的硬约束
        //    ⇒ 同样不吞异常（落库失败就让开租整体回滚）。
        processingItemSeedService.seedDefaultCatalog(tenant.getId());

        // ③ 按行业套用生产种子模板（issue #4361 交付物 3；收口 #4316）
        //    不做这件事的后果（#4316 取证）：种子只种 tenant_id = 1 ⇒ 新租户工序库/路线库为空
        //    ⇒ resolveRoute 两次都不命中 ⇒ 抛 ERR_ROUTING_NOT_FOUND（422）⇒ **一张加工单也生成不了**。
        applyProductionSeedTemplate(tenant);

        // ④ 默认主仓（issue #7592）：不种 ⇒ 盘点单「出盘点任务」的仓库下拉为空（商家面没有建仓入口）
        //    ⇒ 一张盘点单也出不了。与默认分类/加工项目录同属「无合法不种分支」的硬约束 ⇒ 不吞异常。
        warehouseSeedService.seedDefaultWarehouse(tenant.getId());

        // ⑤ 后置条件校验（fail-closed）：清单里 enforced 的项逐条现取校验，缺一 ⇒ 开租失败
        assertRequiredInitialData(tenant);
    }

    /**
     * 入驻**后置条件**的元守卫（issue #6295）：清单里 {@code enforced=true} 的必需初始数据
     * 逐条<b>现取</b>校验（不读缓存、不读常量推断），缺一 ⇒ 抛异常让整个开租事务回滚。
     *
     * <p>为什么它比「播种那行代码在不在」更可靠：播种调用可能被后来的重构搬走 / 条件化 /
     * 吞掉异常，而**后置条件校验直接读库**。它把「入驻链路漏种必需初始数据」这一族缺陷
     * 从**静默**（新租户开箱不可用、无人知道）改成**开租当场失败**（申请人重试 + 报障可归因）。</p>
     *
     * <p>副作用口径（有意）：本方法抛异常 ⇒ 已建的租户 / 管理员 / 角色权限一起回滚。
     * 这里与生产种子模板的「尽力而为、error 日志」口径**相反**是有意的 —— 那一条有合法的
     * 「本行业没有模板」分支，而默认商品分类与默认加工项目录没有：缺了就是缺了，租户开箱不可用。</p>
     */
    private void assertRequiredInitialData(Tenant tenant) {
        List<String> missing = new ArrayList<>();
        if (productCategorySeedService.countCategories(tenant.getId()) == 0) {
            missing.add(OnboardingInitialData.PRODUCT_CATEGORY_KEY);
        }
        if (processingItemSeedService.countProcessingItems(tenant.getId()) == 0) {
            missing.add(OnboardingInitialData.PROCESSING_CATALOG_KEY);
        }
        if (warehouseSeedService.countWarehouses(tenant.getId()) == 0) {
            missing.add(OnboardingInitialData.WAREHOUSE_KEY);
        }
        if (!missing.isEmpty()) {
            String message = "开通失败：新租户缺少必需初始数据 " + missing
                    + "（请稍后重试；若持续失败请联系平台，本单为 #6295 的后置条件校验）";
            log.error("开租后置条件校验失败: tenantId={}, missing={}", tenant.getId(), missing);
            throw new BusinessException("ONBOARDING_REQUIRED_DATA_MISSING", message, 500);
        }
    }

    /**
     * 按行业套用生产种子模板（issue #4361 交付物 3；收口 #4316）。
     *
     * <p><b>失败语义：捕获 + 记录 + 可补套 —— 不让开租整体回滚</b>（本单按最少代码选定的
     * 显式语义，理由如下）：</p>
     * <ul>
     *   <li><b>为什么不让它回滚</b>：本方法跑在 {@code approveApplication} 的
     *       {@code @Transactional} 里。种子套用失败若上抛，会把**已建好的租户、默认角色权限、
     *       管理员用户**一起回滚 ⇒ 客户拿不到账号、申请单仍停在 pending ⇒ 比「工序库为空」严重得多
     *       （后者只是建不了单，且有补救路径）。「开租可用」优先于「种子齐全」。</li>
     *   <li><b>为什么不是静默吞掉</b>：捕获后打 {@code error} 日志（点名 tenantId + industry + 异常）——
     *       这条日志是「租户工序库为空」与「有人知道为什么」之间的唯一联系。
     *       ⚠️ 商家面的「补套」入口已整体退场（issue #5874）⇒ 补救动作**落回运营**（人工重跑开租套用）。</li>
     *   <li><b>{@code other} 行业不是异常</b>：{@code applyTemplate} 会返回
     *       {@code applied=false} + 原因并自己记 warn，本方法照常放行（这是正常业务分支）。</li>
     * </ul>
     */
    private void applyProductionSeedTemplate(Tenant tenant) {
        try {
            Map<String, Object> applied = productionSeedTemplateService
                    .applyTemplate(tenant.getId(), tenant.getIndustry());
            log.info("开租套用生产种子模板: tenantId={}, industry={}, applied={}, operations={}, "
                            + "routings={}, skipped={}, reason={}",
                    tenant.getId(), tenant.getIndustry(), applied.get("applied"),
                    applied.get("created_operations"), applied.get("created_routings"),
                    applied.get("skipped"), applied.get("reason"));
        } catch (RuntimeException e) {
            // 显式降级：开租成功但种子未套用（可补套）。**不要**把异常吞掉不说 ——
            // 这条 error 日志是「库里工序为空」与「有人知道为什么」之间的唯一联系。
            log.error("开租套用生产种子模板失败（租户已建、工序库为空 ⇒ 需运营人工重跑套用）: "
                            + "tenantId={}, industry={}",
                    tenant.getId(), tenant.getIndustry(), e);
        }
        // 特殊选项目录与模板无关（即使本行业没有生产模板，订单页也要能看到/管理内置特殊选项）。
        try {
            if (productionSpecialOptionService != null) {
                productionSpecialOptionService.ensureBuiltinCatalog(tenant.getId());
            }
        } catch (RuntimeException e) {
            log.error("开租补齐特殊选项目录失败（租户已建；可重跑或由运营补齐）: tenantId={}",
                    tenant.getId(), e);
        }
    }

    /**
     * 驳回申请（人工兜底 API 入口）
     *
     * @param id         申请ID
     * @param reviewerId 审核人用户ID
     * @param reason     驳回原因
     */
    @Transactional(rollbackFor = Exception.class)
    public void rejectApplication(Long id, String reviewerId, String reason) {
        rejectApplication(id, reviewerId, reason, null);
    }

    /**
     * 驳回申请（内部，AI 自动驳回时携带甄别元数据）
     */
    @Transactional(rollbackFor = Exception.class)
    public void rejectApplication(Long id, String reviewerId, String reason, ApplicationReview review) {
        log.info("驳回入驻申请: id={}, reviewerId={}, reason={}", id, reviewerId, reason);

        // 1. 查找申请（读判只是**快速路径**；并发下的唯一权威判定在下面的 CAS，见 issue #6954）
        //    拒绝同码（issue #7931 / #8408）：快速路径与 CAS 落空都是 409 CONFLICT。
        TenantApplication application = getApplicationDetail(id);
        requirePendingForReject(application);

        // 2. 🔴 驳回权 = 与通过**同款**的 DB 原子条件更新（CAS，issue #6954）——
        //    两者争的是同一份审批权。改前这里是「读判 pending → 无条件 updateById」⇒
        //    并发 approve × reject 时 reject 会覆写已通过的审结 ⇒ 终态 rejected 而
        //    租户 / 管理员 / 初始数据**已经建在库里**（自相矛盾的终态、且无人能登录）。
        if (applicationMapper.rejectIfPending(id, reviewerId, reason, OffsetDateTime.now(),
                review == null ? null : review.source(),
                review == null ? null : review.riskFlagsJson(),
                review == null ? null : review.summary()) == 0) {
            throw conflictForReject(id);
        }

        log.info("入驻申请已驳回: applicationId={}", id);
    }

    // ==================== 内部辅助方法 ====================

    /**
     * 为新租户生成**可读、合规、唯一**的默认企业编码（issue #5485）。
     *
     * <p>淘汰的旧形态：{@code tenant_%06d%04d}（时间戳拼随机数）—— 它含下划线，
     * **不满足**登录标识对企业编码的格式 {@code ^[a-z0-9][a-z0-9-]{1,31}$}，
     * 而且既不可读也不可改。新形态 = {@code <企业名 slug>-<4 位随机>}
     * （如 {@code acme-fabric-3k9z}；纯中文企业名 slug 退化为 {@code shop}），
     * 管理员之后可在「企业基础信息」里自行设置。</p>
     *
     * <p><b>唯一性</b>：先查库（{@code tenants.code} 全局查重）+ 重试；最终兜底是数据库
     * {@code UNIQUE(tenants.code)}。⚠️ 并发下的取舍如实登记：同时有两个请求落到同一候选值时，
     * 唯一约束会让**后到的那次注册整体失败**（事务已中止，PG 里不能在事务内重试），
     * 而不是静默撞号 —— fail-closed，管理员重试即可。9 位随机（36^4 ≈ 168 万）叠加
     * 查重使该概率可忽略。</p>
     */
    private String generateTenantCode(String companyName) {
        for (int attempt = 0; attempt < 10; attempt++) {
            String candidate = LoginIdentifiers.defaultTenantCode(companyName, RANDOM);
            LambdaQueryWrapper<Tenant> wrapper = new LambdaQueryWrapper<>();
            wrapper.eq(Tenant::getCode, candidate);
            if (tenantMapper.selectCount(wrapper) == 0) {
                return candidate;
            }
            log.warn("默认企业编码候选已被占用，重试: attempt={}", attempt);
        }
        throw new BusinessException("TENANT_CODE_EXHAUSTED", "企业编码生成失败，请重试", 500);
    }

    /**
     * 为新租户初始化默认岗位（**八岗**：五岗 + P6 正式定义的两个历史岗位码 + #5652 的质检员）和权限
     *
     * 岗位=角色体系（#2969）：每个岗位在 roles 表落一条记录，role_permissions 即岗位默认权限。
     * 创建员工时选岗位 → 前端预填该岗位默认权限 → 保存为员工个人权限快照。
     */
    private void initializeDefaultRolesAndPermissions(Long tenantId) {
        log.info("初始化新租户默认岗位和权限: tenantId={}", tenantId);

        // 创建默认岗位（**八岗**：管理员/客服/运营/销售/财务 + 商品管理员/知识编辑 + 质检员 —— 后三个分别由 P6 正式定义 / #5652 新增）
        Role adminRole = Role.builder()
                .tenantId(tenantId)
                .name("管理员")
                .code("admin")
                .description("职责：企业最高管理岗位，负责员工、岗位与权限配置以及企业基础信息维护，统筹商品、客户、订单、生产、仓储与财务各模块的审核与异常处理。")
                .status("active")
                .build();
        roleMapper.insert(adminRole);

        Role csRole = Role.builder()
                .tenantId(tenantId)
                .name("客服")
                .code("customer_service")
                .description("职责：在线接待客户咨询与投诉，跟进订单进度，处理售后工单与退款，维护客户档案与知识库内容，并承担成品帘加工执行（建加工单、报工、打任务卡、发货）。")
                .status("active")
                .build();
        roleMapper.insert(csRole);

        Role operatorRole = Role.builder()
                .tenantId(tenantId)
                .name("运营")
                .code("operator")
                .description("职责：统筹日常经营：建单、改单、退款与售后处理，维护客户档案、商品与分类，管理加工项与入库单，登记财务流水，并兼顾在线接待。")
                .status("active")
                .build();
        roleMapper.insert(operatorRole);

        Role salesRole = Role.builder()
                .tenantId(tenantId)
                .name("销售")
                .code("sales")
                .description("职责：接待客户并促成下单，负责新建订单、订单跟进与详情核对，跟踪生产与发货进度，维护客户档案。")
                .status("active")
                .build();
        roleMapper.insert(salesRole);

        Role financeRole = Role.builder()
                .tenantId(tenantId)
                .name("财务")
                .code("finance")
                .description("职责：登记与核对收支流水，跟踪订单收款与对账差异，核对入库、发货与加工工价的成本口径，并按需执行加工单与报工操作。")
                .status("active")
                .build();
        roleMapper.insert(financeRole);

        // 两个**历史岗位码**的正式定义（issue #5699 的 **P6**，出口 (i)：正式定义 —— 人类 2026-09-27 裁定）。
        // 此前它们**不是岗位**：不在种子里、迁移链一条谓词都不提（⇒ 无 `roles` 行）、岗位权限页无法编辑，
        // 只靠 `RoleService.getPermissionCodesForRole` 的 `switch` 一行 `case` 拿码（"幽灵角色码"）。
        // 本单把它们**写进种子矩阵**（与回退 switch **逐值相等**，由判据 14 与镜像判据同时守着）⇒
        // ① 岗位权限页首次能编辑它们；② 员工弹窗首次能选它们；③ 存量租户由 `V137` 建行授权。
        // 🔴 **账号的有效权限集合逐值不变**（码集一字未改）—— 变的是**可管理性 / 可分配性**（产品面，人已裁定）。
        Role productManagerRole = Role.builder()
                .tenantId(tenantId)
                .name("商品管理员")
                .code("product_manager")
                .description("职责：维护商品资料、分类与上下架，管理加工项与加工费口径，为智能派单、生产看板与库存、省料分析提供准确的商品与工序数据。")
                .status("active")
                .build();
        roleMapper.insert(productManagerRole);

        Role knowledgeEditorRole = Role.builder()
                .tenantId(tenantId)
                .name("知识编辑")
                .code("knowledge_editor")
                .description("职责：维护客服知识库，新增、修订与下线知识卡片，按商品资料校对对外答复口径，保证客服答复准确一致。")
                .status("active")
                .build();
        roleMapper.insert(knowledgeEditorRole);

        // 第 8 个岗位：**质检员 `inspector`**（issue #5652：质检记录 / 返工报废）。
        // 用户裁定「录入者 = B 独立质检员」⇒ 成品帘质检由**独立岗位**录入，不复用生产/客服岗位。
        // 码 = `production:view`（看生产面）+ **新写码 `production:inspect`**（质检判定录入）——
        // 🔴 为什么**不**复用 `production:execute`：那个码由 5 个岗位持有（admin/客服/运营/销售/财务）
        // ⇒ 复用它 = 客服/运营/销售/财务**都能**做质检录入，与「**独立**质检员」的裁定直接冲突
        // （`QualityCheckPermissionTest` 的声明面判据逐字判红：`production:execute` 的持码岗位 ≠ 只有 inspector）。
        // 存量租户由 `V158__create_inspector_role.sql` 建行授权（渲染输入 = 活清单，见 `rbac/generate_migration.py`），
        // 与回退 switch 的 `case "inspector"` **逐值相等**（判据 14 + 本单新增的收敛判据守着）。
        Role inspectorRole = Role.builder()
                .tenantId(tenantId)
                .name("质检员")
                .code("inspector")
                .description("职责：负责成品帘质检判定录入（合格、返工、报废），核对计件工价与工序数据，为返工与报废的结算提供依据。")
                .status("active")
                .build();
        roleMapper.insert(inspectorRole);

        // 创建默认权限目录（RBAC 修复：与代码 @RequirePermission / 前端菜单树 / 内置角色映射
        // 全量对齐——此前仅 5 条大类码，角色管理页无法授予 order:list / employee:create 等细粒度码，
        // 自定义角色形同虚设。旧粗码 product:manage 已于 issue #7282 删除）
        String[][] defaultPermissions = {
                {"仪表板查看", "dashboard:view", "dashboard", "view", "查看数据概览"},
                {"商品管理", "product:list", "product", "list", "查看商品管理"},
                {"新增商品", "product:create", "product", "create", "新增/编辑/上下架商品"},
                {"商品分类", "product:category", "product", "category", "管理商品分类"},
                // 商品分类**读**码（issue #5291）：分类读端点（`CategoryController.getCategoryTree`）
                // 与只读工具 `category_manage` 同批改挂本码 —— 此前读端点在类级 `product:category` 上
                // ⇒ 只读工具不得不持**写**码（例外表 10 条之一）。写面仍是 `product:category`。
                {"商品分类查看", "product:category:view", "product", "view", "查看商品分类"},
                {"加工管理", "processing:manage", "processing", "manage", "管理加工项"},
                {"加工单查看", "processing:view", "processing-order", "view", "查看加工单"},
                {"加工单操作", "processing:update", "processing-order", "update", "生成/发加工/取消加工单"},
                // 生产域**读**码（issue #5291）：同批改挂本码的是**三件不同的事**，逐件点名 ——
                //   ① **三个侧边栏节点**（生产看板 / 计件工资 / 企业基础设置）的 permissionCode ——
                //      🔴 2026-10-09（issue #6580）：原第 2、3 项「加工项管理」「工艺配置」两个**菜单项已移除**
                //      （功能体并入 `/settings` 企业基础设置页内的配置域），原第 5 项「参数总览」一级项
                //      同日撤掉 ⇒ 节点由 5 → **3**；而「企业基础设置」是本域**合并后唯一入口**，
                //      其节点码由 `system:manage` 改为本读码（真实配置者 operator / product_manager 持它）。
                //   ② **两个**只读端点：`/operations-catalog`、`/routings`（逐字同 `ProductionController`
                //      类注记的「两个**只读**端点」）。⚠️ **不是**「该四个页面的读端点」：工艺配置页第一屏的
                //      配置族读端点（`/route-rules` 等）今天仍由方法级 `processing:manage` 把守，且那是有
                //      断言记录的族级决定（`ProductionRoutingReadControllerTest#endpointsDeclareManagePermission`）。
                //   ③ 承载本码的**只读工具**（`backend/ai-agent-service/app/tools/` 下声明 `production:view` 者）——
                //      **不写死条数**：工具会增删，写死的数字只会腐烂（判据 1/2/5/10 逐条覆盖它们）。
                // ⚠️ 本段曾写「四个侧边栏节点、四个页面的读端点、以及 8 个只读工具同批改挂本码」：把「节点」
                //    与「端点」混成一句（过宽/歧义），#5675 据此把计件端点的归因误写成「#5291 漏改」——
                //    #5675 收口包复核后已证伪并同批改准（见 `ProductionController` 的「归因更正」段）。
                // 写面仍是 `processing:manage`。
                {"生产查看", "production:view", "production", "view", "查看生产看板/加工项/工艺配置/计件"},
                // 生产执行**写**码（issue #5699 的 **I4**）：把守四个**真写**端点 —— 建加工单 / 报工 / 打任务卡 / 发货。
                // 它们此前**只由类级读码** `order:list` 把守（`ProductionController` 的类级注解）⇒「写动作由读码把守」
                // （判据 5 的射程只有工具层 ⇒ 端点层这一族此前没有任何判据看得见）。
                // 🔴 授给**今日持 `order:list`** 的四个岗位（客服/运营/销售/财务）⇒ **有效权限集合逐值不变**；
                // 新码**只**挂这四个端点（别处一律不挂）⇒ 不放宽任何别的面（逐端点读数见
                // tests/unit_ci_workflows/test_rbac_endpoint_write_codes.py 的 I4 台账）。
                {"生产执行", "production:execute", "production", "execute", "建加工单/报工/打任务卡/发货"},
                // 质检录入**写**码（issue #5652）：把守成品帘质检的判定录入端点（`ProductionInspectionController`）。
                // 🔴 **只授给 `inspector`（质检员）**——「录入者 = 独立质检员」是用户裁定：客服/运营/销售/财务
                // **不得**做质检录入 ⇒ 因此**不能**复用 `production:execute`（它由那四个岗位 + admin 持有）。
                // 本码无菜单节点（质检录入是**动作**不是页面）⇒ 页面/可见性台账里没有它，属**有意**（同 `order:refund` /
                // `finance:create` / `inbound:create` 的写码先例）。
                {"质检录入", "production:inspect", "production", "inspect", "成品帘质检判定录入（独立质检员）"},
                // 入库单（V111，issue #5034）：与 V111 迁移的存量租户权限补齐**同源同码**
                {"入库单查看", "inbound:view", "inbound-order", "view", "查看入库单/批次"},
                // 🔴 issue #8087（用户 2026-10-29 裁定 C）：把「入库单查看」上背着的三类负载拆成独立读码 ——
                // 供应商档案 / 采购单 / 库存单证（盘点单 + 出库单）各一把，互不牵连。
                {"供应商查看", "supplier:view", "supplier", "view", "查看供应商档案（联系人与账期）"},
                {"采购单查看", "purchase:view", "purchase-order", "view", "查看采购单与到货进度"},
                {"库存单证查看", "stock:view", "stock-document", "view", "查看盘点单与出库单"},
                {"入库单操作", "inbound:create", "inbound-order", "create", "建单/过账/作废入库单"},
                {"知识库管理", "knowledge:manage", "knowledge", "manage", "管理知识库"},
                // 知识库查看（issue #5246）：知识库的**读**码。此前读（列表/搜索/待确认队列/模板）
                // 与写（增删改/发布/归档/采纳/提炼）共用 knowledge:manage ⇒ 只想看看知识卡片的
                // 客服/运营必须被授予写权才进得去。本次按读写拆开：读 = knowledge:view，写仍 = knowledge:manage。
                {"知识库查看", "knowledge:view", "knowledge", "view", "查看知识卡片"},
                {"订单列表", "order:list", "order", "list", "查看订单列表"},
                {"订单详情", "order:detail", "order", "detail", "查看订单详情"},
                // 订单写码（issue #5246 追加单）：把「改订单」从读码 order:list 上摘下来 ——
                // 此前状态/物流/支付/取消/备注/跟进/删除全挂在 order:list 上 ⇒ **只读持有者拿到写能力**
                // （表单路径与 agent 路径同一形态）。order:create 与 order:update 分列：
                // 建单与改单是两种授权粒度（先下单 vs 改既有单）。
                {"订单操作", "order:update", "order", "update", "改订单状态/物流/备注/跟进/取消"},
                {"新增订单", "order:create", "order", "create", "创建订单"},
                {"订单退款", "order:refund", "order", "refund", "处理退款/售后工单"},
                // RBAC v2（issue #10023）：订单模块两态码。旧码保留为 legacy（存量快照不重写）。
                {"订单查看", "order:view", "order", "view", "查看订单列表与详情（只读）"},
                {"订单管理", "order:manage", "order", "manage", "订单全部写操作（建单/改单/收款/退款/删单）"},
                {"商品查看", "product:view", "product", "view", "查看商品列表与详情（只读）"},
                {"商品维护", "product:manage", "product", "manage", "商品全部写操作（建品/分类/上下架/导入/删除）"},
                {"客户维护", "customer:manage", "customer", "manage", "客户创建与维护（全部写操作）"},
                {"入库单操作", "inbound:manage", "inbound", "manage", "入库/出库/采购/盘点/调拨全部写操作"},
                {"生产执行", "production:manage", "production", "manage", "建加工单/报工/打印/发货（全部写操作）"},
                {"财务操作", "finance:manage", "finance", "manage", "记账/收款/付款/审批全部写操作"},
                {"员工列表", "employee:view", "employee", "view", "查看员工列表（只读）"},
                {"员工维护", "employee:manage", "employee", "manage", "员工创建/编辑/重置密码/停用（全部写操作）"},
                {"会话监控", "agent:session:view", "agent-session", "view", "查看会话列表与详情（只读）"},
                {"售后操作", "after_sales:manage", "after-sales", "manage", "售后工单建单/改状态/退款（全部写操作）"},
                // 售后查看（issue #5246）：售后工单的**读**码。此前工单列表/详情与建单/改状态
                // 同用 order:refund，而 order:refund 是**处理退款**（写）语义 ⇒ 拆出读码后
                // 「能看工单」与「能退款/建单」成为两件事（侧边栏节点也改用本码，见 config/menu.ts）。
                {"售后查看", "after_sales:view", "after-sales", "view", "查看售后工单"},
                {"客户管理", "customer:view", "customer", "view", "查看客户"},
                // 客户写码（issue #5246 追加单）：编辑/删除客户与标签此前挂在读码 customer:view 上。
                {"客户维护", "customer:create", "customer", "create", "编辑/删除客户与标签"},
                {"财务对账", "finance:view", "finance", "view", "查看财务流水/对账"},
                // 财务写码（issue #5246 追加单）：登记收支流水此前挂在读码 finance:view 上
                // ⇒ 「能看账」等于「能记账」。
                {"财务操作", "finance:create", "finance", "create", "登记收支流水"},
                // 🔴 描述更正（issue #5642 功能⑤）：原文「生意管家对话/会话监控/在线接待」里的**生意管家对话**
                // 那截是 aspirational 的 —— 本码实测只管 `/api/admin/agent-sessions/*`（= 在线接待，
                // `AgentSessionController` 的**类级**码），从不曾施加在对话入口上。若不更正，目录里会
                // 同时存在两个「自称管生意管家对话」的码（本行 + 新增的 agent:chat），评审必问是否重复。
                // 存量租户的同一行由 `V132__add_agent_chat_permission.sql` 的 ③ UPDATE 回填。
                {"会话监控", "agent:session", "agent", "session", "在线接待/会话监控"},
                // 会话写码（issue #5246 追加单）：转接/结束/发消息此前挂在读码 agent:session 上
                // ⇒ 只看会话的人能替客服转接与发言。
                {"会话操作", "agent:session:manage", "agent", "manage", "转接/结束会话/发消息"},
                // 生意管家唤出码（issue #5642 功能⑤）：与上面两个**坐席**码互不蕴含 ——
                // 持 agent:session **不**自动获得生意管家唤出权（客服默认不可唤，符合裁定⓪）；
                // 管理员靠 `AdminGate.ADMIN_PERMISSION_CODES` 的三码全持（或其 `"*"` 通配）默认可唤，
                // 其他员工由企业管理员在「员工管理」里勾本码授权。
                {"生意管家对话", "agent:chat", "agent", "chat", "唤出生意管家对话（管理员默认/员工需授权）"},
                {"员工列表", "employee:list", "employee", "list", "查看员工列表"},
                {"新增员工", "employee:create", "employee", "create", "新增/编辑/删除员工"},
                // 岗位权限**读**码（issue #5291）：权限目录读端点（`AdminPermissionController`）与只读
                // 工具 `role_manage` 同批改挂本码；「岗位权限」侧边栏节点也改用本码。写面仍是 `system:manage`。
                {"岗位权限查看", "system:view", "system", "view", "查看岗位与权限目录"},
                {"系统管理", "system:manage", "system", "manage", "企业信息/岗位权限/系统设置"}
        };

        Map<String, Permission> permissionByCode = new java.util.HashMap<>();
        for (String[] perm : defaultPermissions) {
            Permission permission = Permission.builder()
                    .tenantId(tenantId)
                    .name(perm[0])
                    .code(perm[1])
                    .resourceType(perm[2])
                    .action(perm[3])
                    .description(perm[4])
                    .status("active")
                    .build();
            permissionMapper.insert(permission);
            permissionByCode.put(perm[1], permission);
        }

        // 岗位默认权限（role_permissions 预置）：
        // 管理员=全部；客服=会话+客户+订单查看+售后/知识库查看；运营=看板/订单/商品/加工/客户/财务/会话/员工列表；
        // 销售=看板/商品/订单查看/客户；财务=看板/订单查看/财务。
        // ⚠️ 本段是**新租户**的岗位默认权限（seed 口径）。它与回退路径
        // （`backend/admin-api/src/main/java/com/migao/admin/service/RoleService.java` 的
        // `getPermissionCodesForRole`）之间的**逐值差异**必须具名登记 + 只许缩短，判据见
        // `tests/unit_ci_workflows/test_agent_permission_parity.py` 的判据 14
        // （另有 `backend/ai-agent-service/tests/test_tool_permission_codes.py` 的镜像口径判据守着工具层）。
        // issue #5246：客服与运营加授两个**读**码（after_sales:view / knowledge:view）——
        // 两者本就是售后工单与知识库的日常使用方，此前因读写同码只能靠 order:refund / knowledge:manage
        // 才能看到菜单（= 顺带拿到写权）⇒ 本次给读码即恢复「看得见」，写权不再被动外溢。
        // issue #5246 追加单（写码落地）：**有意收窄**——写码只给「岗位职责本来就包含它」的岗位，
        // 且逐项登记（不多授一个）：
        //   · operator（运营）：order:update / order:create / customer:create / finance:create /
        //     agent:session:manage —— 运营本就是「改单、建单、维护客户、记账、转接会话」的执行方；
        //   · finance（财务）：finance:create —— 只有**登记流水**是财务本职（其余写码不给）；
        //   · customer_service（客服）：agent:session:manage —— 客服本就是转接/结束会话的**唯一**执行方
        //     （此前它靠 agent:session 这个**读**码就能转接，正是本次要关掉的口子）。
        //   · sales：**一个写码都不给**（有意：销售的动线是看，改单/记账归运营与财务）。
        // 收窄方向可复算：`git diff` 里 finance/sales 列表**没有新增任何码**。
        attachDefaultPermissions(tenantId, adminRole, permissionByCode.keySet(), permissionByCode);
        attachDefaultPermissions(tenantId, csRole, List.of(
                "product:manage",
                "product:view", "after_sales:manage", "agent:session:view", "production:manage",
                "order:manage",  // RBAC v2（#10023）两态码
                "dashboard:view", "order:list", "order:detail", "customer:view", "agent:session",
                "processing:view", "inbound:view", "after_sales:view", "knowledge:view",
                "agent:session:manage",
                // issue #5699 的 I4：生产执行写码（今日持 order:list ⇒ 建加工单/报工/打印/发货本来就过得了）
                "production:execute",
                // issue #5988（人类 2026-10-02 裁定「应允许」）：客服处理售后 = 本职（说明见 RoleService 同码）
                "order:refund",
                // 🔴 issue #9893（人类 2026-12-15 裁定 B）：客服**确认收款** = 本职（说明与四源同步见 RoleService 同码）
                "order:update"), permissionByCode);
        attachDefaultPermissions(tenantId, operatorRole, List.of(
                "product:view", "product:manage", "customer:manage", "inbound:manage", "production:manage", "finance:manage", "employee:view", "agent:session:view", "after_sales:manage",
                "order:manage",  // RBAC v2（#10023）两态码
                "dashboard:view", "order:list", "order:detail", "order:refund",
                "product:list", "product:create", "product:category", "product:category:view",
                // issue #5291：operator 是原持 `product:category` / `processing:manage` 的岗位
                // ⇒ 同批回填三个域读码中的两个（第三个 `system:view` **不给** —— 它属 admin 专属，
                //   多授 = 让运营看见「岗位权限」页并读到权限目录，属**放宽**，本单不做）。
                "processing:manage", "production:view",
                "processing:view", "processing:update", "inbound:view", "inbound:create",
                // 🔴 issue #8087（用户裁定 C）：只有**管理员与运营**保留供应商 / 采购 / 库存单证三把读码；
                // 客服 / 销售 / 财务 / 商品管理员不再经 `inbound:view` 顺带看到这三类（见各岗列表：一字未加）。
                "supplier:view", "purchase:view", "stock:view",
                "customer:view", "finance:view", "agent:session", "employee:list",
                "after_sales:view", "knowledge:view",
                "order:update", "order:create", "customer:create", "finance:create",
                "agent:session:manage",
                // issue #5699 的 I4：生产执行写码（同上，四个端点今日对运营就是放行的）
                "production:execute"), permissionByCode);
        attachDefaultPermissions(tenantId, salesRole, List.of(
                "product:view", "production:manage",
                "order:manage",  // RBAC v2（#10023）两态码
                "dashboard:view", "product:list", "order:list", "order:detail", "customer:view",
                "processing:view", "inbound:view",
                // issue #5699 的 I4：生产执行写码（销售今日持 order:list ⇒ 这 4 个端点本来就放行）
                "production:execute",
                // issue #5988（人类 2026-10-02 裁定「应允许」）：销售下单 = 本职
                "order:create"), permissionByCode);
        attachDefaultPermissions(tenantId, financeRole, List.of(
                "production:manage", "finance:manage",
                "order:view",  // RBAC v2（#10023）两态码
                "dashboard:view", "order:list", "order:detail", "finance:view",
                "processing:view", "inbound:view", "finance:create",
                // issue #5699 的 I4：生产执行写码（财务今日持 order:list ⇒ 同上）
                "production:execute",
                // issue #5988（人类 2026-10-02 裁定「应允许」）：财务对账要读客户
                "customer:view"), permissionByCode);

        // ── P6（issue #5699 出口 (i)）：两个历史岗位码的默认码**逐值取自回退 switch**（不增不减）──
        attachDefaultPermissions(tenantId, productManagerRole, List.of(
                "product:view", "product:manage",
                "dashboard:view", "product:list", "product:create", "product:category",
                "product:category:view", "processing:manage", "production:view",
                "processing:view"), permissionByCode);
        // issue #5979（人类 2026-10-02 裁定「应允许」）：知识编辑**维护知识库**是本职 ⇒
        // 读码（菜单可见性 / 列表 / 检索）+ 写码（创建 / 编辑 / 删除 / 发布 / 归档）两码一起给。
        attachDefaultPermissions(tenantId, knowledgeEditorRole, List.of(
                "product:view",
                "dashboard:view", "product:list", "knowledge:view", "knowledge:manage"), permissionByCode);
        // issue #5652：质检员的默认码**逐值取自清单 `roles.seed.inspector`**（不增不减）——
        // `production:view`（生产面读）+ **`production:inspect`**（质检录入写，新码，只授给本岗位）。
        attachDefaultPermissions(tenantId, inspectorRole, List.of("production:inspect", "production:view"), permissionByCode);

        log.info("新租户默认岗位和权限初始化完成: tenantId={}, roles=8, permissions={}", tenantId, defaultPermissions.length);
    }

    /**
     * 为岗位（角色）关联默认权限，落库 role_permissions。
     * 管理员岗位也预置全部权限码（岗位权限页回显「全部权限」、员工弹窗选管理员岗位全选），
     * 运行时 getUserPermissions 对 admin 仍特判返回 ["*"]。
     */
    private void attachDefaultPermissions(Long tenantId, Role role, Collection<String> permissionCodes,
                                          Map<String, Permission> permissionByCode) {
        for (String code : permissionCodes) {
            Permission permission = permissionByCode.get(code);
            if (permission == null) {
                continue; // 权限目录演进防御：跳过不存在的码
            }
            RolePermission rp = RolePermission.builder()
                    .tenantId(tenantId)
                    .roleId(role.getId())
                    .permissionId(permission.getId())
                    .build();
            rolePermissionMapper.insert(rp);
        }
    }

    /**
     * 生成随机初始密码（12位，含大小写字母和数字）
     */
    private String generateRandomPassword() {
        String chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
        StringBuilder sb = new StringBuilder(12);
        for (int i = 0; i < 12; i++) {
            sb.append(chars.charAt(RANDOM.nextInt(chars.length())));
        }
        return sb.toString();
    }

    /**
     * AI 甄别元数据（落库到 tenant_applications 的 review_* 列）
     */
    public record ApplicationReview(String source, String riskFlagsJson, String summary) {

        static ApplicationReview of(RegistrationReviewClient.ReviewVerdict verdict, String source) {
            String flagsJson = null;
            if (verdict.riskFlags() != null && !verdict.riskFlags().isEmpty()) {
                try {
                    flagsJson = OBJECT_MAPPER.writeValueAsString(verdict.riskFlags());
                } catch (JsonProcessingException e) {
                    log.warn("序列化风险标记失败: {}", e.getMessage());
                }
            }
            return new ApplicationReview(source, flagsJson, verdict.summary());
        }

        static Builder builder() {
            return new Builder();
        }

        static final class Builder {
            private String source;
            private String riskFlagsJson;
            private String summary;

            Builder source(String source) {
                this.source = source;
                return this;
            }

            Builder riskFlagsJson(String riskFlagsJson) {
                this.riskFlagsJson = riskFlagsJson;
                return this;
            }

            Builder summary(String summary) {
                this.summary = summary;
                return this;
            }

            ApplicationReview build() {
                return new ApplicationReview(source, riskFlagsJson, summary);
            }
        }
    }
}
