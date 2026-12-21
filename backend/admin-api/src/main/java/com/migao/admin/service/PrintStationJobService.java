package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.print.PrintStationDtos.AgentJobResultRequest;
import com.migao.admin.dto.print.PrintStationDtos.CreateJobRequest;
import com.migao.admin.dto.print.PrintStationDtos.CreateLocalPrintPageRequest;
import com.migao.admin.dto.print.PrintStationDtos.LocalPrintPageResponse;
import com.migao.admin.dto.print.PrintStationDtos.PrinterInfo;
import com.migao.admin.dto.print.PrintStationDtos.PrintPageInfo;
import com.migao.admin.dto.print.PrintStationDtos.PrintStationJobView;
import com.migao.admin.entity.PrintStation;
import com.migao.admin.entity.PrintStationJob;
import com.migao.admin.entity.TenantDocHeader;
import com.migao.admin.entity.User;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.PrintStationJobMapper;
import com.migao.admin.mapper.PrintStationMapper;
import com.migao.admin.mapper.TenantDocHeaderMapper;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.security.JwtTokenProvider;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 打印站任务（issue #9871，切片 2）：建任务 → SSE 下发 → 打印站回报 → 打印页 token 换描述。
 *
 * <p><b>不是数据库队列</b>：建任务时打印站必须**在线**（SSE 长连接在），否则直接 409 拒绝；
 * 任务沿连接推给打印站，状态机 {@code pending → dispatched → printing → succeeded / failed}。</p>
 *
 * <p><b>打印页 token</b>：32 字节随机（Base64URL），库里只存 SHA-256；10 分钟过期 + 一次性
 * （{@code consumePrintToken} 原子消费）。明文**只**进 SSE 下发的那条 URL。</p>
 */
@Slf4j
@Service
public class PrintStationJobService {

    private static final Set<String> DOC_TARGETS = Set.of("quotation", "sales", "processing", "labels");
    private static final Set<String> AGENT_STATUSES = Set.of(
            PrintStationJob.STATUS_PRINTING, PrintStationJob.STATUS_SUCCEEDED, PrintStationJob.STATUS_FAILED);
    private static final Pattern MEDIA_ID = Pattern.compile("[a-z0-9][a-z0-9-]{0,63}");
    private static final Duration TOKEN_TTL = Duration.ofMinutes(10);
    private static final int MAX_ERROR_CHARS = 500;
    private static final int MAX_ORDER_ID_CHARS = 64;
    private static final int MAX_JOBS = 100;
    private static final int DEFAULT_JOBS = 20;
    private static final long PRINT_ACCESS_TTL_SECONDS = 300;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final PrintStationJobMapper jobMapper;
    private final PrintStationMapper stationMapper;
    private final PrintStationChannel channel;
    private final ObjectMapper objectMapper;
    private final UserMapper userMapper;
    private final UserService userService;
    private final RoleService roleService;
    private final JwtTokenProvider jwtTokenProvider;
    private final TenantDocHeaderMapper docHeaderMapper;
    private final String pageBaseUrl;

    public PrintStationJobService(
            PrintStationJobMapper jobMapper,
            PrintStationMapper stationMapper,
            PrintStationChannel channel,
            ObjectMapper objectMapper,
            UserMapper userMapper,
            UserService userService,
            RoleService roleService,
            JwtTokenProvider jwtTokenProvider,
            TenantDocHeaderMapper docHeaderMapper,
            @Value("${print.station.page-base-url:}") String pageBaseUrl) {
        this.jobMapper = jobMapper;
        this.stationMapper = stationMapper;
        this.channel = channel;
        this.objectMapper = objectMapper;
        this.userMapper = userMapper;
        this.userService = userService;
        this.roleService = roleService;
        this.jwtTokenProvider = jwtTokenProvider;
        this.docHeaderMapper = docHeaderMapper;
        this.pageBaseUrl = stripTrailingSlash(pageBaseUrl);
    }

    // ── 管理端：发起打印 / 任务列表 ────────────────────────────────────────────

    /** 建任务并沿 SSE 推给打印站（打印站离线 / 打印机不在清单 ⇒ 直接拒绝，不排队）。 */
    public PrintStationJobView createJob(Long tenantId, String createdBy, CreateJobRequest request) {
        if (tenantId == null) {
            throw new BusinessException("PRINT_STATION_TENANT_REQUIRED", "缺少租户上下文");
        }
        ValidatedJobRequest valid = validate(request);
        requireDocHeader(tenantId, valid.docHeaderId());
        PrintStation station = stationMapper.selectById(valid.stationId());
        if (station == null || !tenantId.equals(station.getTenantId()) || station.getRevokedAt() != null) {
            throw new BusinessException("PRINT_STATION_NOT_FOUND", "打印站不存在或已撤销", 404);
        }
        if (!stationHasPrinter(station, valid.printerName())) {
            throw new BusinessException("PRINT_STATION_PRINTER_NOT_FOUND",
                    "打印站里没有这台打印机（可能已被改名），请刷新后重试", 409);
        }
        if (!channel.isOnline(valid.stationId())) {
            throw new BusinessException("PRINT_STATION_OFFLINE",
                    "打印站离线：请确认那台电脑开着「生意管家打印站」并已联网", 409);
        }

        String token = randomToken();
        OffsetDateTime now = OffsetDateTime.now();
        PrintStationJob job = PrintStationJob.builder()
                .tenantId(tenantId)
                .stationId(valid.stationId())
                .printerName(valid.printerName())
                .docTarget(valid.docTarget())
                .orderId(valid.orderId())
                .mediaId(valid.mediaId())
                .printTokenHash(sha256Hex(token))
                .printTokenExpiresAt(now.plus(TOKEN_TTL))
                .status(PrintStationJob.STATUS_PENDING)
                .createdBy(createdBy)
                .docHeaderId(valid.docHeaderId())
                .build();
        jobMapper.insert(job);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("jobId", job.getId());
        payload.put("url", pageBaseUrl + "/" + token);
        payload.put("printerName", valid.printerName());
        payload.put("docTarget", valid.docTarget());
        payload.put("orderId", valid.orderId());
        payload.put("mediaId", valid.mediaId());
        payload.put("expiresAt", job.getPrintTokenExpiresAt().toString());
        boolean sent = channel.dispatch(valid.stationId(), "job", payload);

        if (sent) {
            job.setStatus(PrintStationJob.STATUS_DISPATCHED);
            job.setDispatchedAt(OffsetDateTime.now());
        } else {
            job.setStatus(PrintStationJob.STATUS_FAILED);
            job.setErrorMessage("打印站连接已断开，任务未下发");
            job.setFinishedAt(OffsetDateTime.now());
        }
        jobMapper.updateById(job);
        log.info("打印站任务: tenantId={} stationId={} jobId={} printer={} sent={}",
                tenantId, valid.stationId(), job.getId(), valid.printerName(), sent);
        return toView(job);
    }

    /**
     * 本机直打（issue #10157）：生成一次性打印页，**不绑定打印站、不经 SSE**。
     * 页面 URL 交给这台电脑上运行着的终端本机服务加载并静默出纸 —— 本机不需要配对。
     * 复用打印页 token（一次性、10 分钟）与打印页渲染，不新造模板。
     */
    public LocalPrintPageResponse createLocalPrintPage(
            Long tenantId, String createdBy, CreateLocalPrintPageRequest request) {
        if (tenantId == null) {
            throw new BusinessException("PRINT_STATION_TENANT_REQUIRED", "缺少租户上下文");
        }
        if (request == null) {
            throw new BusinessException("PRINT_STATION_JOB_INVALID", "缺少打印请求", 422);
        }
        ValidatedJobRequest valid = validateTargets(
                null, request.printerName(), request.docTarget(), request.orderId(), request.mediaId(),
                request.docHeaderId());
        requireDocHeader(tenantId, valid.docHeaderId());
        String token = randomToken();
        OffsetDateTime now = OffsetDateTime.now();
        PrintStationJob job = PrintStationJob.builder()
                .tenantId(tenantId)
                .stationId(null)
                .printerName(valid.printerName())
                .docTarget(valid.docTarget())
                .orderId(valid.orderId())
                .mediaId(valid.mediaId())
                .printTokenHash(sha256Hex(token))
                .printTokenExpiresAt(now.plus(TOKEN_TTL))
                .status(PrintStationJob.STATUS_DISPATCHED)
                .createdBy(createdBy)
                .docHeaderId(valid.docHeaderId())
                .build();
        jobMapper.insert(job);
        log.info("本机直打打印页: tenantId={} orderId={} doc={} printer={}",
                tenantId, valid.orderId(), valid.docTarget(), valid.printerName());
        return new LocalPrintPageResponse(pageBaseUrl + "/" + token, job.getPrintTokenExpiresAt());
    }

    /** 本租户的打印任务列表（新→旧，最多 100 条；本机直打页面不混进打印站任务列表）。 */
    public List<PrintStationJobView> list(Long tenantId, Long stationId, Integer limit) {
        int size = limit == null ? DEFAULT_JOBS : Math.max(1, Math.min(limit, MAX_JOBS));
        LambdaQueryWrapper<PrintStationJob> query = new LambdaQueryWrapper<PrintStationJob>()
                .eq(PrintStationJob::getTenantId, tenantId)
                .eq(PrintStationJob::getDeleted, 0)
                .isNotNull(PrintStationJob::getStationId)
                .orderByDesc(PrintStationJob::getId)
                .last("LIMIT " + size);
        if (stationId != null) {
            query.eq(PrintStationJob::getStationId, stationId);
        }
        return jobMapper.selectList(query).stream().map(this::toView).toList();
    }

    // ── 打印站端：回报任务进度 ─────────────────────────────────────────────────

    /**
     * 打印站回报任务进度。
     *
     * <p>状态机：{@code printing}（可重复，幂等）/ {@code succeeded} / {@code failed}；
     * 终态后重复回报**同一终态**幂等返回；终态之间互改 ⇒ 409（不乱改历史）。</p>
     */
    public PrintStationJobView reportResult(PrintStation station, Long jobId, AgentJobResultRequest request) {
        String requested = request == null ? null : trimToNull(request.status());
        if (requested == null || !AGENT_STATUSES.contains(requested)) {
            throw new BusinessException("PRINT_STATION_JOB_INVALID", "不支持的任务状态", 422);
        }
        PrintStationJob[] updated = new PrintStationJob[1];
        withTenant(station.getTenantId(), () -> {
            PrintStationJob job = jobId == null ? null : jobMapper.selectById(jobId);
            if (job == null || !station.getId().equals(job.getStationId())) {
                throw new BusinessException("PRINT_STATION_JOB_NOT_FOUND", "打印任务不存在", 404);
            }
            String current = job.getStatus();
            boolean terminal = PrintStationJob.STATUS_SUCCEEDED.equals(current) || PrintStationJob.STATUS_FAILED.equals(current);
            if (terminal) {
                if (requested.equals(current)) {
                    updated[0] = job;
                    return;
                }
                throw new BusinessException("PRINT_STATION_JOB_STATE_CONFLICT",
                        "打印任务已结束（" + current + "），不能再改为 " + requested, 409);
            }
            OffsetDateTime now = OffsetDateTime.now();
            switch (requested) {
                case PrintStationJob.STATUS_PRINTING -> {
                    job.setStatus(PrintStationJob.STATUS_PRINTING);
                    job.setPrintingAt(now);
                }
                case PrintStationJob.STATUS_SUCCEEDED -> {
                    job.setStatus(PrintStationJob.STATUS_SUCCEEDED);
                    job.setFinishedAt(now);
                }
                default -> {
                    job.setStatus(PrintStationJob.STATUS_FAILED);
                    job.setErrorMessage(truncate(request.error(), MAX_ERROR_CHARS));
                    job.setFinishedAt(now);
                }
            }
            jobMapper.updateById(job);
            updated[0] = job;
        });
        return toView(updated[0]);
    }

    // ── 打印页：token 换单据描述 ────────────────────────────────────────────────

    /** 打印页 token ⇒ 单据描述（一次性、10 分钟、只存哈希）。 */
    public PrintPageInfo resolvePrintPage(String token) {
        String normalized = token == null ? "" : token.trim();
        if (normalized.isEmpty()) {
            throw new BusinessException("PRINT_PAGE_TOKEN_INVALID", "打印页链接无效", 404);
        }
        String hash = sha256Hex(normalized);
        PrintStationJob job = jobMapper.selectByTokenHash(hash);
        if (job == null) {
            throw new BusinessException("PRINT_PAGE_TOKEN_INVALID", "打印页链接无效", 404);
        }
        if (job.getPrintTokenExpiresAt() == null
                || !job.getPrintTokenExpiresAt().isAfter(OffsetDateTime.now())) {
            throw new BusinessException("PRINT_PAGE_TOKEN_EXPIRED", "打印页链接已过期", 410);
        }
        if (jobMapper.consumePrintToken(hash) == 0) {
            throw new BusinessException("PRINT_PAGE_TOKEN_USED", "打印页链接已使用", 410);
        }
        return new PrintPageInfo(job.getId(), job.getDocTarget(), job.getOrderId(),
                job.getMediaId(), job.getPrinterName(), issuePrintAccessToken(job), job.getDocHeaderId());
    }

    /**
     * 给发起打印的人签一张 300 秒的短时效会话：打印页在打印站的隐藏浏览器里读订单读面用。
     *
     * <p>拿不到（用户已删 / 缺 created_by）⇒ 返回 {@code null}（打印页显示失败原因，不白屏）。</p>
     */
    private String issuePrintAccessToken(PrintStationJob job) {
        if (job.getCreatedBy() == null) {
            return null;
        }
        // 打印页入口是公开路径（无 JWT）⇒ TenantContext 为空，而 userMapper 走租户插件会拒
        // （2026-12-15 本机联调实测：Tenant context not initialized ⇒ 500 ⇒ 打印页永远显示「链接无效」）。
        // ⇒ 在读 user **之前**就切到任务自己的租户；finally 还原成调用前的值（公开路径仍为 null）。
        Long previous = TenantContext.getTenantId();
        TenantContext.setTenantId(job.getTenantId());
        try {
            User user = userMapper.selectById(job.getCreatedBy());
            if (user == null) {
                return null;
            }
            List<String> roles = userService.getUserRoles(user);
            List<String> permissions = roleService.getUserPermissions(user.getId());
            return jwtTokenProvider.generateShortLivedAccessToken(
                    user.getId(), job.getTenantId(), user.getUsername(), roles, permissions,
                    PRINT_ACCESS_TTL_SECONDS);
        } catch (RuntimeException e) {
            log.warn("打印页短时效会话签发失败: jobId={} userId={} cause={}", job.getId(), job.getCreatedBy(), e.getMessage());
            return null;
        } finally {
            if (previous == null) {
                TenantContext.clear();
            } else {
                TenantContext.setTenantId(previous);
            }
        }
    }

    // ── 内部 ──────────────────────────────────────────────────────────────────

    private ValidatedJobRequest validate(CreateJobRequest request) {
        if (request == null) {
            throw new BusinessException("PRINT_STATION_JOB_INVALID", "缺少打印请求", 422);
        }
        if (request.stationId() == null) {
            throw new BusinessException("PRINT_STATION_JOB_INVALID", "缺少打印站", 422);
        }
        return validateTargets(
                request.stationId(), request.printerName(), request.docTarget(), request.orderId(),
                request.mediaId(), request.docHeaderId());
    }

    /**
     * 单据位 / 订单 / 纸型 / 打印机名的共同校验（打印站任务与本机直打共用）。
     * {@code docHeaderId} 可省略（null ⇒ 打印页按默认抬头回落）；有值则必须属于本租户且未删除。
     */
    private ValidatedJobRequest validateTargets(
            Long stationId, String printerNameRaw, String docTargetRaw, String orderIdRaw,
            String mediaIdRaw, Long docHeaderId) {
        String printerName = trimToNull(printerNameRaw);
        if (printerName == null || printerName.length() > 200) {
            throw new BusinessException("PRINT_STATION_JOB_INVALID", "缺少打印机", 422);
        }
        String docTarget = trimToNull(docTargetRaw);
        if (docTarget == null || !DOC_TARGETS.contains(docTarget)) {
            throw new BusinessException("PRINT_STATION_JOB_INVALID", "不支持的单据类型", 422);
        }
        String orderId = trimToNull(orderIdRaw);
        if (orderId == null || orderId.length() > MAX_ORDER_ID_CHARS) {
            throw new BusinessException("PRINT_STATION_JOB_INVALID", "缺少订单", 422);
        }
        String mediaId = trimToNull(mediaIdRaw);
        if (mediaId == null || !MEDIA_ID.matcher(mediaId).matches()) {
            throw new BusinessException("PRINT_STATION_JOB_INVALID", "纸型不合法", 422);
        }
        return new ValidatedJobRequest(stationId, printerName, docTarget, orderId, mediaId, docHeaderId);
    }

    /** 指定了抬头 id ⇒ 该抬头必须存在、属于本租户、未删除。 */
    private void requireDocHeader(Long tenantId, Long docHeaderId) {
        if (docHeaderId == null) {
            return;
        }
        TenantDocHeader header = docHeaderMapper.selectOne(
                new LambdaQueryWrapper<TenantDocHeader>()
                        .eq(TenantDocHeader::getId, docHeaderId)
                        .eq(TenantDocHeader::getTenantId, tenantId)
                        .eq(TenantDocHeader::getDeleted, 0)
                        .last("LIMIT 1"));
        if (header == null) {
            throw new BusinessException("PRINT_STATION_JOB_INVALID", "单据抬头不存在或已删除", 422);
        }
    }

    private boolean stationHasPrinter(PrintStation station, String printerName) {
        if (station.getPrinters() == null) {
            return false;
        }
        List<PrinterInfo> printers = objectMapper.convertValue(
                station.getPrinters(), new TypeReference<List<PrinterInfo>>() {
                });
        return printers.stream().anyMatch(p -> printerName.equals(p.name()));
    }

    private PrintStationJobView toView(PrintStationJob job) {
        return new PrintStationJobView(
                job.getId(), job.getStationId(), job.getPrinterName(), job.getDocTarget(),
                job.getOrderId(), job.getMediaId(), job.getStatus(), job.getErrorMessage(),
                job.getCreatedAt(), job.getDispatchedAt(), job.getPrintingAt(), job.getFinishedAt());
    }

    private void withTenant(Long tenantId, Runnable action) {
        Long previous = TenantContext.getTenantId();
        TenantContext.setTenantId(tenantId);
        try {
            action.run();
        } finally {
            if (previous == null) {
                TenantContext.clear();
            } else {
                TenantContext.setTenantId(previous);
            }
        }
    }

    private static String stripTrailingSlash(String value) {
        String v = value == null ? "" : value.trim();
        while (v.endsWith("/")) {
            v = v.substring(0, v.length() - 1);
        }
        return v;
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String truncate(String value, int max) {
        String v = trimToNull(value);
        if (v == null) {
            return null;
        }
        return v.length() > max ? v.substring(0, max) : v;
    }

    private static String randomToken() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String sha256Hex(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 不可用", e);
        }
    }

    private record ValidatedJobRequest(Long stationId, String printerName, String docTarget,
                                       String orderId, String mediaId, Long docHeaderId) {
    }
}
