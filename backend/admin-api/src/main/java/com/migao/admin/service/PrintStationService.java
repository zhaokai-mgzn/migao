package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.print.PrintStationDtos.PairCodeResponse;
import com.migao.admin.dto.print.PrintStationDtos.PairRequest;
import com.migao.admin.dto.print.PrintStationDtos.PairResponse;
import com.migao.admin.dto.print.PrintStationDtos.PrinterInfo;
import com.migao.admin.dto.print.PrintStationDtos.PrintDefault;
import com.migao.admin.dto.print.PrintStationDtos.PrintStationView;
import com.migao.admin.dto.print.PrintStationDtos.ReportPrintersRequest;
import com.migao.admin.dto.print.PrintStationDtos.SavePrintDefaultsRequest;
import com.migao.admin.entity.PrintStation;
import com.migao.admin.entity.PrintStationPairCode;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.PrintStationMapper;
import com.migao.admin.mapper.PrintStationPairCodeMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 生意管家打印站（issue #9871）：配对码 / 设备 token / 打印机上报 / 管理读面。
 *
 * <p><b>设备身份，不是账号</b>：token 是打印站这一台设备的长期凭据（库里只存 SHA-256）；
 * 商家 JWT 只用于管理面（生成配对码 / 看列表 / 撤销），**不**用于打印站认证。</p>
 *
 * <p><b>跨租户面的两处</b>（配对码兑换、token 认证）没有租户上下文 ⇒ mapper 手写 SQL 标了
 * {@code @InterceptorIgnore}，租户只从码行 / 设备行读出，**从不**接受请求参数传入；
 * 拿到租户后再用 {@code withTenant} 把后续 MyBatis-Plus 读写放回正确租户上下文，并恢复原值。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class PrintStationService {

    /** 配对码字母表：去掉易混的 0 / O / 1 / I */
    private static final String CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final int CODE_LENGTH = 6;
    private static final Duration PAIR_CODE_TTL = Duration.ofMinutes(10);

    private static final int MAX_STATION_NAME_CHARS = 64;
    private static final int MAX_TOKEN_AGENT_VERSION_CHARS = 32;
    private static final int MAX_PRINTERS = 50;
    private static final int MAX_PRINTER_NAME_CHARS = 200;
    private static final int MAX_PRINT_DEFAULTS = 64;
    private static final int MAX_MEDIA_ID_CHARS = 64;

    /** 与 PrintStationJobService 的 docTarget 同一套取值（issue #10665）。 */
    private static final Set<String> PRINT_DEFAULT_DOC_TARGETS =
            Set.of("quotation", "sales", "processing", "labels");

    private static final SecureRandom RANDOM = new SecureRandom();

    private final PrintStationMapper printStationMapper;
    private final PrintStationPairCodeMapper pairCodeMapper;
    private final PrintStationChannel printStationChannel;
    private final ObjectMapper objectMapper;

    // ── 管理面（商家 JWT）──────────────────────────────────────────────────────

    /** 生成一次性配对码（10 分钟有效；打印站配对时用它换设备 token）。 */
    public PairCodeResponse createPairCode(Long tenantId, String createdBy) {
        if (tenantId == null) {
            throw new BusinessException("PRINT_STATION_TENANT_REQUIRED", "缺少租户上下文");
        }
        OffsetDateTime expiresAt = OffsetDateTime.now().plus(PAIR_CODE_TTL);
        for (int attempt = 0; attempt < 5; attempt++) {
            String code = randomCode();
            try {
                pairCodeMapper.insert(PrintStationPairCode.builder()
                        .tenantId(tenantId)
                        .code(code)
                        .expiresAt(expiresAt)
                        .createdBy(createdBy)
                        .build());
                return new PairCodeResponse(code, expiresAt);
            } catch (DuplicateKeyException e) {
                log.info("打印站配对码碰撞，重试第 {} 次", attempt + 1);
            }
        }
        throw new BusinessException("PRINT_STATION_PAIR_CODE_FAILED", "生成配对码失败，请重试", 500);
    }

    /** 本租户的打印站列表（含在线态：SSE 长连接在不在）。 */
    public List<PrintStationView> list(Long tenantId) {
        List<PrintStation> rows = printStationMapper.selectList(new LambdaQueryWrapper<PrintStation>()
                .eq(PrintStation::getTenantId, tenantId)
                .isNull(PrintStation::getRevokedAt)
                .eq(PrintStation::getDeleted, 0)
                .orderByDesc(PrintStation::getCreatedAt));
        return rows.stream().map(this::toView).toList();
    }

    /**
     * 员工只读面：本租户某个打印站的默认出纸映射（issue #10665）。
     * 只校验「本租户 + 未撤销」，不要求 {@code system:manage}；调用方是已认证商户员工。
     */
    public List<PrintDefault> defaultsForTenant(Long tenantId, Long stationId) {
        if (tenantId == null) {
            throw new BusinessException("PRINT_STATION_TENANT_REQUIRED", "缺少租户上下文");
        }
        if (stationId == null) {
            throw new BusinessException("PRINT_STATION_NOT_FOUND", "打印站不存在", 404);
        }
        PrintStation station = printStationMapper.selectById(stationId);
        if (station == null
                || !tenantId.equals(station.getTenantId())
                || station.getRevokedAt() != null
                || Integer.valueOf(1).equals(station.getDeleted())) {
            throw new BusinessException("PRINT_STATION_NOT_FOUND", "打印站不存在", 404);
        }
        return readDefaults(station);
    }

    /** 打印站设备面：读取自己的默认出纸映射（设备 token 已在控制器认证）。 */
    public List<PrintDefault> defaultsForStation(PrintStation station) {
        return readDefaults(station);
    }

    /** 打印站设备面：整份保存自己的默认出纸映射。 */
    public List<PrintDefault> saveDefaults(PrintStation station, SavePrintDefaultsRequest request) {
        if (station == null) {
            throw new BusinessException("PRINT_STATION_UNAUTHORIZED", "打印站凭证无效，请重新配对", 401);
        }
        List<PrintDefault> normalized = normalizeDefaults(request);
        List<PrintDefault>[] saved = new List[1];
        withTenant(station.getTenantId(), () -> {
            PrintStation current = printStationMapper.selectById(station.getId());
            if (current == null || current.getRevokedAt() != null) {
                throw new BusinessException("PRINT_STATION_NOT_FOUND", "打印站不存在或已撤销", 404);
            }
            current.setPrintDefaults(normalized);
            OffsetDateTime now = OffsetDateTime.now();
            current.setUpdatedAt(now);
            // 只写 print_defaults：上报打印机 / SSE touch 也会写同一行，整行 updateById 会互相覆盖
            // （终端刚保存的默认出纸可能被一条在途上报写回旧值）。
            printStationMapper.update(null, new LambdaUpdateWrapper<PrintStation>()
                    .eq(PrintStation::getId, current.getId())
                    .eq(PrintStation::getTenantId, current.getTenantId())
                    .set(PrintStation::getUpdatedAt, now)
                    .setSql("print_defaults = CAST({0} AS jsonb)", toJson(normalized)));
            saved[0] = normalized;
        });
        log.info("打印站默认出纸已保存: tenantId={} stationId={} count={}",
                station.getTenantId(), station.getId(), normalized.size());
        return saved[0];
    }

    /** 撤销一台打印站（软删 + 断开它的 SSE 长连接）。 */
    public void revoke(Long tenantId, Long stationId) {
        PrintStation station = printStationMapper.selectById(stationId);
        if (station == null || (tenantId != null && !tenantId.equals(station.getTenantId()))) {
            throw new BusinessException("PRINT_STATION_NOT_FOUND", "打印站不存在", 404);
        }
        OffsetDateTime now = OffsetDateTime.now();
        // 软删必须**显式写列**：MyBatis-Plus 的全局逻辑删除会把 deleted 从 updateById 的 SET 里剔除
        // ⇒ `setDeleted(1) + updateById` 是**静默 no-op**（issue #4608；判据 test_logic_delete_write_shape）。
        printStationMapper.update(null, new LambdaUpdateWrapper<PrintStation>()
                .eq(PrintStation::getId, stationId)
                .set(PrintStation::getRevokedAt, now)
                .set(PrintStation::getUpdatedAt, now)
                .set(PrintStation::getDeleted, 1));
        printStationChannel.disconnect(stationId);
        log.info("打印站已撤销: tenantId={} stationId={}", station.getTenantId(), stationId);
    }

    // ── 打印站面（配对码 / 设备 token；无租户上下文）──────────────────────────────

    /**
     * 用配对码换设备 token（一次性、短时效）。
     *
     * <p>顺序 = 先查码行拿到租户（只从库里读，不信任请求参数）→ 原子消费（{@code consume} 返回 1
     * 才算赢）→ 生成 token、**只存哈希** → 插设备行。并发兑换只有一方成功。</p>
     */
    public PairResponse pair(PairRequest request) {
        String code = normalizeCode(request == null ? null : request.code());
        if (code.isEmpty()) {
            throw new BusinessException("PRINT_STATION_PAIR_CODE_REQUIRED", "请输入配对码");
        }
        PrintStationPairCode row = pairCodeMapper.selectByCode(code);
        OffsetDateTime now = OffsetDateTime.now();
        if (row == null) {
            throw new BusinessException("PRINT_STATION_PAIR_CODE_INVALID", "配对码无效，请在商家后台「企业基础设置 → 企业信息 → 打印站」重新生成");
        }
        if (row.getUsedAt() != null) {
            throw new BusinessException("PRINT_STATION_PAIR_CODE_USED", "配对码已被使用，请在商家后台「企业基础设置 → 企业信息 → 打印站」重新生成");
        }
        if (row.getExpiresAt() == null || !row.getExpiresAt().isAfter(now)) {
            throw new BusinessException("PRINT_STATION_PAIR_CODE_EXPIRED", "配对码已过期，请在商家后台「企业基础设置 → 企业信息 → 打印站」重新生成");
        }
        if (pairCodeMapper.consume(code) == 0) {
            throw new BusinessException("PRINT_STATION_PAIR_CODE_USED", "配对码已被使用，请在商家后台「企业基础设置 → 企业信息 → 打印站」重新生成");
        }

        String stationName = safeName(request == null ? null : request.name());
        String platform = truncate(request == null ? null : request.platform(), MAX_TOKEN_AGENT_VERSION_CHARS);
        String agentVersion = truncate(request == null ? null : request.version(), MAX_TOKEN_AGENT_VERSION_CHARS);
        String token = randomToken();

        // 同一台电脑重复配对（重装 / 换版本 / 重新点配对）复用原设备行，不新增记录。
        // 设备身份暂用「租户 + 名称 + 平台」：终端默认名称 = 电脑名，重装后不变；
        // 稳定 machineKey 见 issue #9963（跨旧程序名/改名的去重需要它）。
        PrintStation[] existingHolder = new PrintStation[1];
        withTenant(row.getTenantId(), () -> existingHolder[0] = printStationMapper.selectOne(
                new LambdaQueryWrapper<PrintStation>()
                        .eq(PrintStation::getTenantId, row.getTenantId())
                        .eq(PrintStation::getName, stationName)
                        .eq(platform != null, PrintStation::getPlatform, platform)
                        .isNull(platform == null, PrintStation::getPlatform)
                        .isNull(PrintStation::getRevokedAt)
                        .eq(PrintStation::getDeleted, 0)
                        .orderByDesc(PrintStation::getCreatedAt)
                        .last("limit 1")));

        PrintStation existing = existingHolder[0];
        if (existing != null) {
            existing.setTokenHash(sha256Hex(token));
            if (agentVersion != null) {
                existing.setAgentVersion(agentVersion);
            }
            existing.setLastSeenAt(now);
            existing.setUpdatedAt(now);
            withTenant(row.getTenantId(), () -> printStationMapper.update(null,
                    new LambdaUpdateWrapper<PrintStation>()
                            .eq(PrintStation::getId, existing.getId())
                            .eq(PrintStation::getTenantId, existing.getTenantId())
                            .set(PrintStation::getTokenHash, existing.getTokenHash())
                            .set(agentVersion != null, PrintStation::getAgentVersion, agentVersion)
                            .set(PrintStation::getLastSeenAt, now)
                            .set(PrintStation::getUpdatedAt, now)));
            log.info("打印站重复配对，复用原设备: tenantId={} stationId={} name={}", row.getTenantId(), existing.getId(), existing.getName());
            return new PairResponse(existing.getId(), token);
        }

        PrintStation station = PrintStation.builder()
                .tenantId(row.getTenantId())
                .name(stationName)
                .tokenHash(sha256Hex(token))
                .platform(platform)
                .agentVersion(agentVersion)
                .printers(List.of())
                .printDefaults(List.of())
                .lastSeenAt(now)
                .createdBy(row.getCreatedBy())
                .build();
        withTenant(row.getTenantId(), () -> printStationMapper.insert(station));
        log.info("打印站配对成功: tenantId={} stationId={} name={}", row.getTenantId(), station.getId(), station.getName());
        return new PairResponse(station.getId(), token);
    }

    /** 设备 token ⇒ 活着的打印站（无效/撤销/已删 ⇒ {@code null}）。 */
    public PrintStation authenticate(String token) {
        if (token == null || token.isBlank()) {
            return null;
        }
        return printStationMapper.selectActiveByTokenHash(sha256Hex(token.trim()));
    }

    /** 打印站上报本机打印机清单（顺带刷 lastSeen / 版本）。 */
    public PrintStationView reportPrinters(PrintStation station, ReportPrintersRequest request) {
        List<PrinterInfo> printers = normalizePrinters(request == null ? null : request.printers());
        String version = truncate(request == null ? null : request.version(), MAX_TOKEN_AGENT_VERSION_CHARS);
        OffsetDateTime now = OffsetDateTime.now();
        PrintStation[] updated = new PrintStation[1];
        withTenant(station.getTenantId(), () -> {
            PrintStation current = printStationMapper.selectById(station.getId());
            if (current == null || current.getRevokedAt() != null) {
                throw new BusinessException("PRINT_STATION_NOT_FOUND", "打印站不存在或已撤销", 404);
            }
            current.setPrinters(printers);
            if (version != null) {
                current.setAgentVersion(version);
            }
            current.setLastSeenAt(now);
            current.setUpdatedAt(now);
            // 只写本次上报涉及的列，避免覆盖同日另一路刚保存的 print_defaults
            printStationMapper.update(null, new LambdaUpdateWrapper<PrintStation>()
                    .eq(PrintStation::getId, current.getId())
                    .eq(PrintStation::getTenantId, current.getTenantId())
                    .set(version != null, PrintStation::getAgentVersion, version)
                    .set(PrintStation::getLastSeenAt, now)
                    .set(PrintStation::getUpdatedAt, now)
                    .setSql("printers = CAST({0} AS jsonb)", toJson(printers)));
            updated[0] = current;
        });
        return toView(updated[0]);
    }

    /** SSE 连上时刷 lastSeen（让管理读面的「最后在线」有读数）。 */
    public void touch(Long tenantId, Long stationId) {
        withTenant(tenantId, () -> {
            PrintStation current = printStationMapper.selectById(stationId);
            if (current == null) {
                return;
            }
            OffsetDateTime now = OffsetDateTime.now();
            current.setLastSeenAt(now);
            printStationMapper.update(null, new LambdaUpdateWrapper<PrintStation>()
                    .eq(PrintStation::getId, current.getId())
                    .eq(PrintStation::getTenantId, current.getTenantId())
                    .set(PrintStation::getLastSeenAt, now)
                    .set(PrintStation::getUpdatedAt, now));
        });
    }

    // ── 内部 ────────────────────────────────────────────────────────────────

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception e) {
            throw new IllegalStateException("打印站 JSON 序列化失败", e);
        }
    }

    private PrintStationView toView(PrintStation station) {
        List<PrinterInfo> printers = List.of();
        if (station.getPrinters() != null) {
            printers = objectMapper.convertValue(station.getPrinters(), new TypeReference<List<PrinterInfo>>() {
            });
        }
        return new PrintStationView(
                station.getId(),
                station.getName(),
                station.getPlatform(),
                station.getAgentVersion(),
                printers,
                printStationChannel.isOnline(station.getId()),
                station.getLastSeenAt(),
                station.getCreatedAt());
    }

    private List<PrintDefault> readDefaults(PrintStation station) {
        if (station == null || station.getPrintDefaults() == null) {
            return List.of();
        }
        try {
            List<PrintDefault> list = objectMapper.convertValue(
                    station.getPrintDefaults(), new TypeReference<List<PrintDefault>>() {
                    });
            return list == null ? List.of() : list;
        } catch (IllegalArgumentException e) {
            log.warn("打印站默认出纸配置无法解析，按空清单处理: stationId={} err={}", station.getId(), e.getMessage());
            return List.of();
        }
    }

    private List<PrintDefault> normalizeDefaults(SavePrintDefaultsRequest request) {
        if (request == null || request.defaults() == null) {
            return List.of();
        }
        if (request.defaults().size() > MAX_PRINT_DEFAULTS) {
            throw new BusinessException("PRINT_STATION_DEFAULT_TOO_MANY",
                    "默认出纸配置超过上限 " + MAX_PRINT_DEFAULTS + " 条", 422);
        }
        Map<String, PrintDefault> byKey = new LinkedHashMap<>();
        for (PrintDefault raw : request.defaults()) {
            if (raw == null) {
                throw new BusinessException("PRINT_STATION_DEFAULT_INVALID", "默认出纸配置不正确", 422);
            }
            String docTarget = raw.docTarget() == null ? "" : raw.docTarget().trim().toLowerCase(Locale.ROOT);
            if (!PRINT_DEFAULT_DOC_TARGETS.contains(docTarget)) {
                throw new BusinessException("PRINT_STATION_DEFAULT_INVALID", "不支持的单据类型：" + docTarget, 422);
            }
            String mediaId = raw.mediaId() == null ? "" : raw.mediaId().trim().toLowerCase(Locale.ROOT);
            if (mediaId.isEmpty() || mediaId.length() > MAX_MEDIA_ID_CHARS) {
                throw new BusinessException("PRINT_STATION_DEFAULT_INVALID", "纸型不能为空且不超过 " + MAX_MEDIA_ID_CHARS + " 个字符", 422);
            }
            String printerName = raw.printerName() == null ? "" : raw.printerName().trim();
            if (printerName.isEmpty() || printerName.length() > MAX_PRINTER_NAME_CHARS) {
                throw new BusinessException("PRINT_STATION_DEFAULT_INVALID",
                        "打印机名称不能为空且不超过 " + MAX_PRINTER_NAME_CHARS + " 个字符", 422);
            }
            byKey.put(docTarget + "\u0000" + mediaId, new PrintDefault(docTarget, mediaId, printerName));
        }
        return new ArrayList<>(byKey.values());
    }

    private List<PrinterInfo> normalizePrinters(List<PrinterInfo> raw) {
        if (raw == null) {
            return List.of();
        }
        if (raw.size() > MAX_PRINTERS) {
            throw new BusinessException("PRINT_STATION_TOO_MANY_PRINTERS", "打印机数量超过上限 " + MAX_PRINTERS + " 台", 422);
        }
        Map<String, PrinterInfo> byName = new LinkedHashMap<>();
        for (PrinterInfo printer : raw) {
            if (printer == null || printer.name() == null || printer.name().isBlank()) {
                throw new BusinessException("PRINT_STATION_PRINTER_INVALID", "打印机名称不能为空", 422);
            }
            String name = printer.name().trim();
            if (name.length() > MAX_PRINTER_NAME_CHARS) {
                throw new BusinessException("PRINT_STATION_PRINTER_INVALID", "打印机名称过长", 422);
            }
            byName.putIfAbsent(name, new PrinterInfo(name, Boolean.TRUE.equals(printer.isDefault())));
        }
        return new ArrayList<>(byName.values());
    }

    /** 在指定租户上下文里执行并恢复原值（跨租户入口拿到租户后才允许走 MyBatis-Plus 读写）。 */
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

    private static String normalizeCode(String code) {
        return code == null ? "" : code.trim().toUpperCase(Locale.ROOT);
    }

    private static String safeName(String name) {
        String trimmed = name == null ? "" : name.trim();
        if (trimmed.isEmpty()) {
            return "打印站";
        }
        return trimmed.length() > MAX_STATION_NAME_CHARS ? trimmed.substring(0, MAX_STATION_NAME_CHARS) : trimmed;
    }

    private static String truncate(String value, int max) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        return trimmed.length() > max ? trimmed.substring(0, max) : trimmed;
    }

    private static String randomCode() {
        StringBuilder sb = new StringBuilder(CODE_LENGTH);
        for (int i = 0; i < CODE_LENGTH; i++) {
            sb.append(CODE_ALPHABET.charAt(RANDOM.nextInt(CODE_ALPHABET.length())));
        }
        return sb.toString();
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
}
