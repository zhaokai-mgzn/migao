// case_ids: ST-015, ST-016, ST-027
package com.migao.admin.service;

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
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DuplicateKeyException;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 打印站服务判据（issue #9871）。
 *
 * <ol>
 *   <li>配对码：6 位、去易混字符、10 分钟有效、绑定租户；碰撞可重试</li>
 *   <li>配对：未知/已用/过期/并发输掉（consume=0）一律拒绝且不建设备；成功则 token 只存 SHA-256
 *       （明文不回库），插设备时租户上下文 = 码行里的租户，结束后恢复</li>
 *   <li>认证：按 token 哈希查（不拿明文查库）；空 token 不查库</li>
 *   <li>上报：打印机按名字去重、空名字 / 超 50 台 422；在线态取自 SSE 通道</li>
 *   <li>撤销：跨租户 404、不调断开；本租户置 deleted=1 + revokedAt 并断开连接</li>
 * </ol>
 */
@DisplayName("PrintStationService 打印站配对/认证/上报/撤销（issue #9871）")
class PrintStationServiceTest {

    private PrintStationMapper stationMapper;
    private PrintStationPairCodeMapper pairCodeMapper;
    private PrintStationChannel channel;
    private PrintStationService service;

    @BeforeEach
    void initTableInfo() {
        // LambdaUpdateWrapper 的 `::getDeleted` 需要 MyBatis-Plus 的 lambda 缓存；
        // 纯 Mockito 单测里没有 MyBatis 上下文 ⇒ 手动初始化一次（同 BriefingActionMapperTest 的口径）。
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(
                new org.apache.ibatis.builder.MapperBuilderAssistant(
                        new com.baomidou.mybatisplus.core.MybatisConfiguration(), ""),
                PrintStation.class);
    }

    @BeforeEach
    void setUp() {
        stationMapper = mock(PrintStationMapper.class);
        pairCodeMapper = mock(PrintStationPairCodeMapper.class);
        channel = mock(PrintStationChannel.class);
        service = new PrintStationService(stationMapper, pairCodeMapper, channel, new ObjectMapper());
        TenantContext.setTenantId(1L);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    // ── 配对码 ─────────────────────────────────────────────────────────────

    @Test
    void createPairCode_insertsCodeForTenantWithTenMinuteTtl() {
        when(pairCodeMapper.insert(any(PrintStationPairCode.class))).thenReturn(1);
        OffsetDateTime earliestExpiry = OffsetDateTime.now().plusMinutes(9);

        PairCodeResponse response = service.createPairCode(7L, "u-1");

        assertThat(response.code()).matches("[A-HJ-NP-Z2-9]{6}");
        assertThat(response.expiresAt()).isAfter(earliestExpiry);
        ArgumentCaptor<PrintStationPairCode> captor = ArgumentCaptor.forClass(PrintStationPairCode.class);
        verify(pairCodeMapper).insert(captor.capture());
        PrintStationPairCode saved = captor.getValue();
        assertThat(saved.getTenantId()).isEqualTo(7L);
        assertThat(saved.getCreatedBy()).isEqualTo("u-1");
        assertThat(saved.getCode()).isEqualTo(response.code());
        assertThat(saved.getExpiresAt()).isEqualTo(response.expiresAt());
        assertThat(saved.getUsedAt()).isNull();
    }

    @Test
    void createPairCode_retriesOnDuplicateCodeCollision() {
        when(pairCodeMapper.insert(any(PrintStationPairCode.class)))
                .thenThrow(new DuplicateKeyException("dup"))
                .thenThrow(new DuplicateKeyException("dup"))
                .thenReturn(1);

        PairCodeResponse response = service.createPairCode(7L, "u-1");

        assertThat(response.code()).hasSize(6);
        verify(pairCodeMapper, times(3)).insert(any(PrintStationPairCode.class));
    }

    // ── 配对 ───────────────────────────────────────────────────────────────

    @Test
    void pair_validCode_createsStationWithHashedTokenAndRestoresTenantContext() {
        PrintStationPairCode row = pairCodeRow("ABC234", OffsetDateTime.now().plusMinutes(5), null);
        when(pairCodeMapper.selectByCode("ABC234")).thenReturn(row);
        when(pairCodeMapper.consume("ABC234")).thenReturn(1);
        List<Long> tenantDuringInsert = new ArrayList<>();
        doAnswer(invocation -> {
            PrintStation station = invocation.getArgument(0);
            station.setId(99L);
            tenantDuringInsert.add(TenantContext.getTenantId());
            return 1;
        }).when(stationMapper).insert(any(PrintStation.class));

        PairResponse response = service.pair(new PairRequest(" abc234 ", "客服6电脑", "windows", "1.0.0"));

        assertThat(response.stationId()).isEqualTo(99L);
        assertThat(response.token()).isNotBlank().isNotEqualTo("ABC234");
        ArgumentCaptor<PrintStation> captor = ArgumentCaptor.forClass(PrintStation.class);
        verify(stationMapper).insert(captor.capture());
        PrintStation saved = captor.getValue();
        assertThat(saved.getTenantId()).isEqualTo(7L);
        assertThat(saved.getName()).isEqualTo("客服6电脑");
        assertThat(saved.getPlatform()).isEqualTo("windows");
        assertThat(saved.getAgentVersion()).isEqualTo("1.0.0");
        assertThat(saved.getTokenHash()).isEqualTo(sha256Hex(response.token()));
        assertThat(saved.getTokenHash()).isNotEqualTo(response.token());
        assertThat(tenantDuringInsert).containsExactly(7L);
        assertThat(TenantContext.getTenantId()).isEqualTo(1L);
    }

    @Test
    void pair_sameNameAndPlatform_reusesExistingStationAndRotatesToken() {
        PrintStationPairCode row = pairCodeRow("ABC234", OffsetDateTime.now().plusMinutes(5), null);
        when(pairCodeMapper.selectByCode("ABC234")).thenReturn(row);
        when(pairCodeMapper.consume("ABC234")).thenReturn(1);
        PrintStation existing = PrintStation.builder()
                .id(42L).tenantId(7L).name("客服6电脑").platform("windows")
                .tokenHash("old-hash").agentVersion("1.0.0").deleted(0).build();
        when(stationMapper.selectOne(any())).thenReturn(existing);
        when(stationMapper.update(isNull(), any())).thenReturn(1);

        PairResponse response = service.pair(new PairRequest("ABC234", "客服6电脑", "windows", "1.0.1"));

        assertThat(response.stationId()).isEqualTo(42L);
        assertThat(response.token()).isNotBlank();
        assertThat(existing.getTokenHash()).isEqualTo(sha256Hex(response.token()));
        assertThat(existing.getTokenHash()).isNotEqualTo("old-hash");
        assertThat(existing.getAgentVersion()).isEqualTo("1.0.1");
        verify(stationMapper, never()).insert(any(PrintStation.class));
        verify(stationMapper).update(isNull(), any());
        assertThat(TenantContext.getTenantId()).isEqualTo(1L);
    }

    @Test
    void pair_blankName_fallsBackToDefaultStationName() {
        PrintStationPairCode row = pairCodeRow("ABC234", OffsetDateTime.now().plusMinutes(5), null);
        when(pairCodeMapper.selectByCode("ABC234")).thenReturn(row);
        when(pairCodeMapper.consume("ABC234")).thenReturn(1);
        when(stationMapper.insert(any(PrintStation.class))).thenReturn(1);

        service.pair(new PairRequest("ABC234", "  ", null, null));

        ArgumentCaptor<PrintStation> captor = ArgumentCaptor.forClass(PrintStation.class);
        verify(stationMapper).insert(captor.capture());
        assertThat(captor.getValue().getName()).isEqualTo("打印站");
    }

    @Test
    void pair_unknownCode_rejectedWithoutCreatingStation() {
        when(pairCodeMapper.selectByCode("ZZZZZZ")).thenReturn(null);

        BusinessException error = assertBusinessError(
                () -> service.pair(new PairRequest("ZZZZZZ", "x", null, null)),
                "PRINT_STATION_PAIR_CODE_INVALID");
        assertThat(error.getMessage())
                .doesNotContain("MIGAO")
                .contains("企业基础设置 → 企业信息 → 打印站");

        verify(pairCodeMapper, never()).consume(anyString());
        verify(stationMapper, never()).insert(any(PrintStation.class));
    }

    @Test
    void pair_usedCode_rejected() {
        when(pairCodeMapper.selectByCode("ABC234"))
                .thenReturn(pairCodeRow("ABC234", OffsetDateTime.now().plusMinutes(5), OffsetDateTime.now()));

        assertBusinessError(() -> service.pair(new PairRequest("ABC234", "x", null, null)),
                "PRINT_STATION_PAIR_CODE_USED");

        verify(pairCodeMapper, never()).consume(anyString());
        verify(stationMapper, never()).insert(any(PrintStation.class));
    }

    @Test
    void pair_expiredCode_rejected() {
        when(pairCodeMapper.selectByCode("ABC234"))
                .thenReturn(pairCodeRow("ABC234", OffsetDateTime.now().minusMinutes(1), null));

        assertBusinessError(() -> service.pair(new PairRequest("ABC234", "x", null, null)),
                "PRINT_STATION_PAIR_CODE_EXPIRED");

        verify(pairCodeMapper, never()).consume(anyString());
        verify(stationMapper, never()).insert(any(PrintStation.class));
    }

    @Test
    void pair_lostConcurrentConsume_rejected() {
        when(pairCodeMapper.selectByCode("ABC234"))
                .thenReturn(pairCodeRow("ABC234", OffsetDateTime.now().plusMinutes(5), null));
        when(pairCodeMapper.consume("ABC234")).thenReturn(0);

        assertBusinessError(() -> service.pair(new PairRequest("ABC234", "x", null, null)),
                "PRINT_STATION_PAIR_CODE_USED");

        verify(stationMapper, never()).insert(any(PrintStation.class));
    }

    @Test
    void pair_emptyCode_rejected() {
        assertBusinessError(() -> service.pair(new PairRequest("   ", "x", null, null)),
                "PRINT_STATION_PAIR_CODE_REQUIRED");

        verify(pairCodeMapper, never()).selectByCode(anyString());
    }

    // ── 认证 ───────────────────────────────────────────────────────────────

    @Test
    void authenticate_looksUpByTokenHashNotPlaintext() {
        PrintStation station = PrintStation.builder().id(5L).tenantId(7L).build();
        when(stationMapper.selectActiveByTokenHash(sha256Hex("dev-token"))).thenReturn(station);

        assertThat(service.authenticate("dev-token")).isSameAs(station);
        verify(stationMapper).selectActiveByTokenHash(sha256Hex("dev-token"));
        verify(stationMapper, never()).selectActiveByTokenHash("dev-token");
    }

    @Test
    void authenticate_blankOrMissingToken_isNullWithoutQuery() {
        assertThat(service.authenticate(null)).isNull();
        assertThat(service.authenticate("   ")).isNull();
        verify(stationMapper, never()).selectActiveByTokenHash(anyString());
    }

    // ── 打印机上报 ─────────────────────────────────────────────────────────

    @Test
    void reportPrinters_dedupesByNameAndUpdatesStation() {
        PrintStation authenticated = PrintStation.builder().id(5L).tenantId(7L).name("客服6电脑").build();
        PrintStation current = PrintStation.builder().id(5L).tenantId(7L).name("客服6电脑").agentVersion("1.0.0").build();
        when(stationMapper.selectById(5L)).thenReturn(current);
        when(channel.isOnline(5L)).thenReturn(true);

        PrintStationView view = service.reportPrinters(authenticated, new ReportPrintersRequest(List.of(
                new PrinterInfo(" HP LaserJet M126a ", true),
                new PrinterInfo("HP LaserJet M126a", false),
                new PrinterInfo("OneNote for Windows 10", false)
        ), "2.0.0"));

        assertThat(view.printers()).extracting(PrinterInfo::name)
                .containsExactly("HP LaserJet M126a", "OneNote for Windows 10");
        assertThat(view.printers().get(0).isDefault()).isTrue();
        assertThat(view.online()).isTrue();
        assertThat(view.agentVersion()).isEqualTo("2.0.0");
        assertThat(current.getAgentVersion()).isEqualTo("2.0.0");
        assertThat(current.getLastSeenAt()).isNotNull();
        verify(stationMapper).update(isNull(), any());
        assertThat(TenantContext.getTenantId()).isEqualTo(1L);
    }

    @Test
    void reportPrinters_blankPrinterName_rejected422() {
        PrintStation authenticated = PrintStation.builder().id(5L).tenantId(7L).build();

        assertBusinessError(() -> service.reportPrinters(authenticated,
                        new ReportPrintersRequest(List.of(new PrinterInfo("  ", false)), "1.0.0")),
                "PRINT_STATION_PRINTER_INVALID");

        verify(stationMapper, never()).updateById(any(PrintStation.class));
    }

    @Test
    void reportPrinters_moreThanFiftyPrinters_rejected422() {
        PrintStation authenticated = PrintStation.builder().id(5L).tenantId(7L).build();
        List<PrinterInfo> tooMany = IntStream.range(0, 51)
                .mapToObj(i -> new PrinterInfo("printer-" + i, false))
                .toList();

        assertBusinessError(() -> service.reportPrinters(authenticated, new ReportPrintersRequest(tooMany, "1.0.0")),
                "PRINT_STATION_TOO_MANY_PRINTERS");

        verify(stationMapper, never()).updateById(any(PrintStation.class));
    }

    // ── 站点默认出纸映射（issue #10665）─────────────────────────────────────

    @Test
    void saveDefaults_normalizesTrimsAndDedupesByDocAndMedia() {
        PrintStation auth = PrintStation.builder().id(5L).tenantId(7L).build();
        PrintStation current = PrintStation.builder().id(5L).tenantId(7L).deleted(0).build();
        when(stationMapper.selectById(5L)).thenReturn(current);

        List<PrintDefault> saved = service.saveDefaults(auth, new SavePrintDefaultsRequest(List.of(
                new PrintDefault(" Sales ", " A4 ", " HP "),
                new PrintDefault("sales", "a4", "HP 2"),
                new PrintDefault("labels", "label-50x140", "TSC"))));

        assertThat(saved).containsExactly(
                new PrintDefault("sales", "a4", "HP 2"),
                new PrintDefault("labels", "label-50x140", "TSC"));
        assertThat(current.getPrintDefaults()).isEqualTo(saved);
        verify(stationMapper).update(isNull(), any());
        assertThat(TenantContext.getTenantId()).isEqualTo(1L);
    }

    @Test
    void saveDefaults_rejectsUnknownDocTarget() {
        PrintStation auth = PrintStation.builder().id(5L).tenantId(7L).build();

        BusinessException error = assertBusinessError(() -> service.saveDefaults(auth,
                new SavePrintDefaultsRequest(List.of(new PrintDefault("unknown", "a4", "HP")))), "PRINT_STATION_DEFAULT_INVALID");

        assertThat(error.getHttpStatus()).isEqualTo(422);
        verify(stationMapper, never()).updateById(any(PrintStation.class));
    }

    @Test
    void saveDefaults_rejectsBlankPrinterName() {
        PrintStation auth = PrintStation.builder().id(5L).tenantId(7L).build();

        BusinessException error = assertBusinessError(() -> service.saveDefaults(auth,
                new SavePrintDefaultsRequest(List.of(new PrintDefault("sales", "a4", "   ")))), "PRINT_STATION_DEFAULT_INVALID");

        assertThat(error.getHttpStatus()).isEqualTo(422);
        verify(stationMapper, never()).updateById(any(PrintStation.class));
    }

    @Test
    void defaultsForTenant_returnsStoredDefaultsAndHidesOtherTenantStation() {
        PrintStation station = PrintStation.builder()
                .id(5L).tenantId(7L).deleted(0)
                .printDefaults(List.of(new PrintDefault("sales", "a4", "HP")))
                .build();
        when(stationMapper.selectById(5L)).thenReturn(station);

        assertThat(service.defaultsForTenant(7L, 5L))
                .containsExactly(new PrintDefault("sales", "a4", "HP"));

        BusinessException error = assertBusinessError(
                () -> service.defaultsForTenant(1L, 5L), "PRINT_STATION_NOT_FOUND");
        assertThat(error.getHttpStatus()).isEqualTo(404);
    }

    // ── 撤销 ───────────────────────────────────────────────────────────────

    /**
     * 撤销 = 软删 + 断长连接。
     *
     * <p>#{@code deleted} 必须走**显式写列**（{@code update(null, LambdaUpdateWrapper…set(deleted, 1))}）：
     * MyBatis-Plus 的全局逻辑删除会把该字段从 {@code updateById} 的 SET 里剔除 ⇒
     * {@code setDeleted(1) + updateById} 是**静默 no-op**（issue #4608；判据
     * {@code test_logic_delete_write_shape}）。所以这里断言的是「确实发出了一条带显式列的 update」。</p>
     */
    @Test
    void revoke_marksStationDeletedAndDisconnectsStream() {
        PrintStation station = PrintStation.builder().id(5L).tenantId(1L).build();
        when(stationMapper.selectById(5L)).thenReturn(station);

        service.revoke(1L, 5L);

        org.mockito.ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.Wrapper<PrintStation>> captor =
                org.mockito.ArgumentCaptor.forClass(com.baomidou.mybatisplus.core.conditions.Wrapper.class);
        verify(stationMapper).update(org.mockito.ArgumentMatchers.isNull(), captor.capture());
        verify(stationMapper, never()).updateById(any(PrintStation.class));
        var update = (com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper<PrintStation>) captor.getValue();
        assertThat(update.getSqlSet()).contains("deleted");
        assertThat(update.getSqlSet()).contains("revoked_at");
        verify(channel).disconnect(5L);
    }

    @Test
    void revoke_otherTenantStation_returns404WithoutDisconnect() {
        PrintStation station = PrintStation.builder().id(5L).tenantId(2L).build();
        when(stationMapper.selectById(5L)).thenReturn(station);

        BusinessException error = assertBusinessError(() -> service.revoke(1L, 5L), "PRINT_STATION_NOT_FOUND");
        assertThat(error.getHttpStatus()).isEqualTo(404);

        verify(stationMapper, never()).updateById(any(PrintStation.class));
        verify(channel, never()).disconnect(anyLong());
    }

    // ── helpers ────────────────────────────────────────────────────────────

    private static PrintStationPairCode pairCodeRow(String code, OffsetDateTime expiresAt, OffsetDateTime usedAt) {
        return PrintStationPairCode.builder()
                .id(3L)
                .tenantId(7L)
                .code(code)
                .expiresAt(expiresAt)
                .usedAt(usedAt)
                .createdBy("u-1")
                .build();
    }

    private static BusinessException assertBusinessError(Runnable action, String expectedCode) {
        Throwable thrown = org.assertj.core.api.Assertions.catchThrowable(action::run);
        assertThat(thrown).isInstanceOf(BusinessException.class);
        BusinessException error = (BusinessException) thrown;
        assertThat(error.getCode()).isEqualTo(expectedCode);
        return error;
    }

    private static String sha256Hex(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
