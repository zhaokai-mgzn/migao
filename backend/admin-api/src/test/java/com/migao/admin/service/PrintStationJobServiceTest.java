// case_ids: ST-019, ST-020, ST-025
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.print.PrintStationDtos.AgentJobResultRequest;
import com.migao.admin.dto.print.PrintStationDtos.CreateJobRequest;
import com.migao.admin.dto.print.PrintStationDtos.CreateLocalPrintPageRequest;
import com.migao.admin.dto.print.PrintStationDtos.LocalPrintPageResponse;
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
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 打印站任务判据（issue #9871 切片 2）。
 *
 * <ol>
 *   <li>建任务：打印站必须在线（离线 409、不落库）、打印机必须在该站清单里（不在 409）、
 *       单据位/纸型/订单必填校验 422；成功 → 落库 pending → SSE 推 job（URL 带一次性 token）→ dispatched</li>
 *   <li>回报：dispatched → printing → succeeded；failed 记错误（截断 500）；终态重复同态幂等、
 *       终态互改 409；别的打印站的任务 404</li>
 *   <li>打印页 token：未知 404、过期 410、已用（consume=0）410；有效则原子消费并返回单据描述</li>
 * </ol>
 */
@DisplayName("PrintStationJobService 打印站任务（issue #9871）")
class PrintStationJobServiceTest {

    private static final String BASE = "https://merchant.migaozn.com/print";

    @BeforeAll
    static void initLambdaCache() {
        // 单据抬头校验用 LambdaQueryWrapper（单测没有 MyBatis 容器）
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), TenantDocHeader.class);
    }

    private PrintStationJobMapper jobMapper;
    private PrintStationMapper stationMapper;
    private PrintStationChannel channel;
    private UserMapper userMapper;
    private UserService userService;
    private RoleService roleService;
    private JwtTokenProvider jwtTokenProvider;
    private TenantDocHeaderMapper docHeaderMapper;
    private PrintStationJobService service;

    @BeforeEach
    void setUp() {
        jobMapper = mock(PrintStationJobMapper.class);
        stationMapper = mock(PrintStationMapper.class);
        channel = mock(PrintStationChannel.class);
        userMapper = mock(UserMapper.class);
        userService = mock(UserService.class);
        roleService = mock(RoleService.class);
        jwtTokenProvider = mock(JwtTokenProvider.class);
        docHeaderMapper = mock(TenantDocHeaderMapper.class);
        service = new PrintStationJobService(jobMapper, stationMapper, channel, new ObjectMapper(),
                userMapper, userService, roleService, jwtTokenProvider, docHeaderMapper, BASE + "/");
        TenantContext.setTenantId(1L);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    // ── 建任务 ─────────────────────────────────────────────────────────────

    @Test
    void createJob_success_dispatchesTokenUrlAndMarksDispatched() {
        when(stationMapper.selectById(5L)).thenReturn(station("HP LaserJet Pro MFP M126a", "OneNote"));
        when(channel.isOnline(5L)).thenReturn(true);
        List<Object> dispatched = new ArrayList<>();
        when(channel.dispatch(eq(5L), eq("job"), any())).thenAnswer(invocation -> {
            dispatched.add(invocation.getArgument(2));
            return true;
        });
        doAnswer(invocation -> {
            ((PrintStationJob) invocation.getArgument(0)).setId(77L);
            return 1;
        }).when(jobMapper).insert(any(PrintStationJob.class));

        PrintStationJobView view = service.createJob(1L, "u-1", new CreateJobRequest(
                5L, "HP LaserJet Pro MFP M126a", "processing", "order-1", "a4"));

        assertThat(view.id()).isEqualTo(77L);
        assertThat(view.status()).isEqualTo("dispatched");
        assertThat(view.dispatchedAt()).isNotNull();
        assertThat(view.printerName()).isEqualTo("HP LaserJet Pro MFP M126a");
        assertThat(dispatched).hasSize(1);
        @SuppressWarnings("unchecked")
        Map<String, Object> payload = (Map<String, Object>) dispatched.get(0);
        assertThat(payload.get("printerName")).isEqualTo("HP LaserJet Pro MFP M126a");
        assertThat(payload.get("docTarget")).isEqualTo("processing");
        String url = (String) payload.get("url");
        assertThat(url).startsWith(BASE + "/");
        String token = url.substring((BASE + "/").length());
        ArgumentCaptor<PrintStationJob> captor = ArgumentCaptor.forClass(PrintStationJob.class);
        verify(jobMapper).insert(captor.capture());
        assertThat(captor.getValue().getPrintTokenHash()).isEqualTo(sha256Hex(token));
        assertThat(captor.getValue().getPrintTokenHash()).isNotEqualTo(token);
        assertThat(captor.getValue().getPrintTokenExpiresAt()).isAfter(OffsetDateTime.now().plusMinutes(9));
        verify(jobMapper).updateById(captor.getValue());
    }

    @Test
    void createJob_offlineStation_rejected409WithoutInsert() {
        when(stationMapper.selectById(5L)).thenReturn(station("HP"));
        when(channel.isOnline(5L)).thenReturn(false);

        BusinessException error = assertError(() -> service.createJob(1L, "u-1",
                new CreateJobRequest(5L, "HP", "sales", "order-1", "a4")), "PRINT_STATION_OFFLINE");
        assertThat(error.getHttpStatus()).isEqualTo(409);

        verify(jobMapper, never()).insert(any(PrintStationJob.class));
        verify(channel, never()).dispatch(any(), any(), any());
    }

    @Test
    void createJob_printerNotInStation_rejected409() {
        when(stationMapper.selectById(5L)).thenReturn(station("OneNote"));

        BusinessException error = assertError(() -> service.createJob(1L, "u-1",
                new CreateJobRequest(5L, "HP LaserJet Pro MFP M126a", "sales", "order-1", "a4")),
                "PRINT_STATION_PRINTER_NOT_FOUND");
        assertThat(error.getHttpStatus()).isEqualTo(409);

        verify(jobMapper, never()).insert(any(PrintStationJob.class));
    }

    @Test
    void createJob_unknownStation_rejected404() {
        when(stationMapper.selectById(5L)).thenReturn(null);

        BusinessException error = assertError(() -> service.createJob(1L, "u-1",
                new CreateJobRequest(5L, "HP", "sales", "order-1", "a4")), "PRINT_STATION_NOT_FOUND");
        assertThat(error.getHttpStatus()).isEqualTo(404);
    }

    @Test
    void createJob_invalidDocTargetOrMedia_rejected422() {
        assertError(() -> service.createJob(1L, "u-1",
                new CreateJobRequest(5L, "HP", "unknown-doc", "order-1", "a4")), "PRINT_STATION_JOB_INVALID");
        assertError(() -> service.createJob(1L, "u-1",
                new CreateJobRequest(5L, "HP", "sales", "order-1", "A4!")), "PRINT_STATION_JOB_INVALID");
        assertError(() -> service.createJob(1L, "u-1",
                new CreateJobRequest(5L, "HP", "sales", " ", "a4")), "PRINT_STATION_JOB_INVALID");

        verify(jobMapper, never()).insert(any(PrintStationJob.class));
    }

    @Test
    void createJob_dispatchFailsAfterInsert_marksFailed() {
        when(stationMapper.selectById(5L)).thenReturn(station("HP"));
        when(channel.isOnline(5L)).thenReturn(true);
        when(channel.dispatch(eq(5L), eq("job"), any())).thenReturn(false);
        doAnswer(invocation -> {
            ((PrintStationJob) invocation.getArgument(0)).setId(77L);
            return 1;
        }).when(jobMapper).insert(any(PrintStationJob.class));

        PrintStationJobView view = service.createJob(1L, "u-1",
                new CreateJobRequest(5L, "HP", "sales", "order-1", "a4"));

        assertThat(view.status()).isEqualTo("failed");
        assertThat(view.errorMessage()).isNotBlank();
        assertThat(view.finishedAt()).isNotNull();
    }

    // ── 回报 ───────────────────────────────────────────────────────────────

    @Test
    void reportResult_printingThenSucceeded_updatesStateMachine() {
        PrintStation auth = PrintStation.builder().id(5L).tenantId(1L).build();
        PrintStationJob job = job(77L, 5L, "dispatched");
        when(jobMapper.selectById(77L)).thenReturn(job);

        PrintStationJobView printing = service.reportResult(auth, 77L, new AgentJobResultRequest("printing", null));
        assertThat(printing.status()).isEqualTo("printing");
        assertThat(printing.printingAt()).isNotNull();

        PrintStationJobView succeeded = service.reportResult(auth, 77L, new AgentJobResultRequest("succeeded", null));
        assertThat(succeeded.status()).isEqualTo("succeeded");
        assertThat(succeeded.finishedAt()).isNotNull();
        verify(jobMapper, times(2)).updateById(job);
    }

    @Test
    void reportResult_failed_recordsTruncatedError() {
        PrintStation auth = PrintStation.builder().id(5L).tenantId(1L).build();
        PrintStationJob job = job(77L, 5L, "dispatched");
        when(jobMapper.selectById(77L)).thenReturn(job);

        String longError = "x".repeat(800);
        PrintStationJobView failed = service.reportResult(auth, 77L, new AgentJobResultRequest("failed", longError));

        assertThat(failed.status()).isEqualTo("failed");
        assertThat(failed.errorMessage()).hasSize(500);
        assertThat(failed.finishedAt()).isNotNull();
    }

    @Test
    void reportResult_terminalRepeat_isIdempotentWithoutUpdate() {
        PrintStation auth = PrintStation.builder().id(5L).tenantId(1L).build();
        PrintStationJob job = job(77L, 5L, "succeeded");
        when(jobMapper.selectById(77L)).thenReturn(job);

        PrintStationJobView view = service.reportResult(auth, 77L, new AgentJobResultRequest("succeeded", null));

        assertThat(view.status()).isEqualTo("succeeded");
        verify(jobMapper, never()).updateById(any(PrintStationJob.class));
    }

    @Test
    void reportResult_terminalConflict_rejected409() {
        PrintStation auth = PrintStation.builder().id(5L).tenantId(1L).build();
        PrintStationJob job = job(77L, 5L, "succeeded");
        when(jobMapper.selectById(77L)).thenReturn(job);

        BusinessException error = assertError(() -> service.reportResult(auth, 77L,
                new AgentJobResultRequest("failed", "late")), "PRINT_STATION_JOB_STATE_CONFLICT");
        assertThat(error.getHttpStatus()).isEqualTo(409);
        verify(jobMapper, never()).updateById(any(PrintStationJob.class));
    }

    @Test
    void reportResult_otherStationJob_rejected404() {
        PrintStation auth = PrintStation.builder().id(5L).tenantId(1L).build();
        when(jobMapper.selectById(77L)).thenReturn(job(77L, 6L, "dispatched"));

        BusinessException error = assertError(() -> service.reportResult(auth, 77L,
                new AgentJobResultRequest("succeeded", null)), "PRINT_STATION_JOB_NOT_FOUND");
        assertThat(error.getHttpStatus()).isEqualTo(404);
    }

    @Test
    void reportResult_invalidStatus_rejected422() {
        PrintStation auth = PrintStation.builder().id(5L).tenantId(1L).build();

        assertError(() -> service.reportResult(auth, 77L, new AgentJobResultRequest("done", null)),
                "PRINT_STATION_JOB_INVALID");
    }

    // ── 单据抬头（V255，issue #10373）────────────────────────────────────────

    @Test
    void createJob_withDocHeader_storesHeaderIdOnJob() {
        when(stationMapper.selectById(5L)).thenReturn(station("HP LaserJet Pro MFP M126a"));
        when(channel.isOnline(5L)).thenReturn(true);
        when(channel.dispatch(eq(5L), eq("job"), any())).thenReturn(true);
        when(docHeaderMapper.selectOne(any())).thenReturn(TenantDocHeader.builder()
                .id(9L).tenantId(1L).companyName("门店 A").isDefault(true).build());

        service.createJob(1L, "u-1", new CreateJobRequest(
                5L, "HP LaserJet Pro MFP M126a", "sales", "order-1", "a4", 9L));

        ArgumentCaptor<PrintStationJob> captor = ArgumentCaptor.forClass(PrintStationJob.class);
        verify(jobMapper).insert(captor.capture());
        assertThat(captor.getValue().getDocHeaderId()).isEqualTo(9L);
    }

    @Test
    void createJob_unknownDocHeader_rejected422() {
        when(docHeaderMapper.selectOne(any())).thenReturn(null);

        BusinessException error = assertError(() -> service.createJob(1L, "u-1",
                new CreateJobRequest(5L, "HP", "sales", "order-1", "a4", 404L)), "PRINT_STATION_JOB_INVALID");
        assertThat(error.getHttpStatus()).isEqualTo(422);
        verify(jobMapper, never()).insert(any(PrintStationJob.class));
    }

    // ── 打印页 token ────────────────────────────────────────────────────────

    @Test
    void resolvePrintPage_validToken_consumesAndReturnsDescriptor() {
        PrintStationJob job = job(77L, 5L, "dispatched");
        job.setDocTarget("labels");
        job.setOrderId("order-1");
        job.setMediaId("label-50x140");
        job.setPrinterName("TSC TTP-244 Pro");
        job.setDocHeaderId(9L);
        when(jobMapper.selectByTokenHash(sha256Hex("tok-123"))).thenReturn(job);
        when(jobMapper.consumePrintToken(sha256Hex("tok-123"))).thenReturn(1);
        when(userMapper.selectById("u-1")).thenReturn(User.builder().id("u-1").tenantId(1L).username("yjfz02").build());
        when(userService.getUserRoles(any())).thenReturn(List.of("admin"));
        when(roleService.getUserPermissions("u-1")).thenReturn(List.of("order:detail"));
        when(jwtTokenProvider.generateShortLivedAccessToken("u-1", 1L, "yjfz02", List.of("admin"),
                List.of("order:detail"), 300L)).thenReturn("short-token");

        PrintPageInfo info = service.resolvePrintPage(" tok-123 ");

        assertThat(info.jobId()).isEqualTo(77L);
        assertThat(info.docTarget()).isEqualTo("labels");
        assertThat(info.orderId()).isEqualTo("order-1");
        assertThat(info.mediaId()).isEqualTo("label-50x140");
        assertThat(info.printerName()).isEqualTo("TSC TTP-244 Pro");
        assertThat(info.accessToken()).isEqualTo("short-token");
        assertThat(info.docHeaderId()).isEqualTo(9L);
        verify(jobMapper).consumePrintToken(sha256Hex("tok-123"));
        verify(jwtTokenProvider).generateShortLivedAccessToken("u-1", 1L, "yjfz02", List.of("admin"),
                List.of("order:detail"), 300L);
        assertThat(TenantContext.getTenantId()).isEqualTo(1L);
    }

    @Test
    void resolvePrintPage_publicEntry_switchesTenantBeforeUserLookupAndRestoresIt() {
        PrintStationJob job = job(77L, 5L, "dispatched");
        when(jobMapper.selectByTokenHash(sha256Hex("tok-public"))).thenReturn(job);
        when(jobMapper.consumePrintToken(sha256Hex("tok-public"))).thenReturn(1);
        when(userService.getUserRoles(any())).thenReturn(List.of("admin"));
        when(roleService.getUserPermissions("u-1")).thenReturn(List.of("order:detail"));
        when(jwtTokenProvider.generateShortLivedAccessToken("u-1", 1L, "yjfz02", List.of("admin"),
                List.of("order:detail"), 300L)).thenReturn("short-token");
        TenantContext.clear(); // 公开路径：打印站没有商家登录态 ⇒ 进来就是 null

        when(userMapper.selectById("u-1")).thenAnswer(invocation -> {
            assertThat(TenantContext.getTenantId())
                    .as("读 user 之前必须已切到任务所属租户（否则租户插件抛 Tenant context not initialized）")
                    .isEqualTo(1L);
            return User.builder().id("u-1").tenantId(1L).username("yjfz02").build();
        });

        PrintPageInfo info = service.resolvePrintPage("tok-public");

        assertThat(info.accessToken()).isEqualTo("short-token");
        assertThat(TenantContext.getTenantId()).as("公开路径调用后必须还原为空（不许把登录态带出去）").isNull();
    }

    @Test
    void resolvePrintPage_unknownToken_rejected404() {
        when(jobMapper.selectByTokenHash(sha256Hex("nope"))).thenReturn(null);

        BusinessException error = assertError(() -> service.resolvePrintPage("nope"), "PRINT_PAGE_TOKEN_INVALID");
        assertThat(error.getHttpStatus()).isEqualTo(404);
    }

    @Test
    void resolvePrintPage_expiredToken_rejected410() {
        PrintStationJob job = job(77L, 5L, "dispatched");
        job.setPrintTokenExpiresAt(OffsetDateTime.now().minusMinutes(1));
        when(jobMapper.selectByTokenHash(sha256Hex("old"))).thenReturn(job);

        BusinessException error = assertError(() -> service.resolvePrintPage("old"), "PRINT_PAGE_TOKEN_EXPIRED");
        assertThat(error.getHttpStatus()).isEqualTo(410);
    }

    @Test
    void resolvePrintPage_usedToken_rejected410() {
        PrintStationJob job = job(77L, 5L, "dispatched");
        when(jobMapper.selectByTokenHash(sha256Hex("used"))).thenReturn(job);
        when(jobMapper.consumePrintToken(sha256Hex("used"))).thenReturn(0);

        BusinessException error = assertError(() -> service.resolvePrintPage("used"), "PRINT_PAGE_TOKEN_USED");
        assertThat(error.getHttpStatus()).isEqualTo(410);
    }

    @Test
    void createLocalPrintPage_insertsStationlessJobAndTokenResolves() {
        doAnswer(invocation -> {
            ((PrintStationJob) invocation.getArgument(0)).setId(88L);
            return 1;
        }).when(jobMapper).insert(any(PrintStationJob.class));

        LocalPrintPageResponse page = service.createLocalPrintPage(1L, "u-1",
                new CreateLocalPrintPageRequest("TSC TTP-244 Pro", "labels", "order-1", "label-50x140"));

        String token = page.url().substring((BASE + "/").length());
        ArgumentCaptor<PrintStationJob> captor = ArgumentCaptor.forClass(PrintStationJob.class);
        verify(jobMapper).insert(captor.capture());
        PrintStationJob inserted = captor.getValue();
        assertThat(inserted.getStationId()).isNull();
        assertThat(inserted.getPrinterName()).isEqualTo("TSC TTP-244 Pro");
        assertThat(inserted.getDocTarget()).isEqualTo("labels");
        assertThat(inserted.getPrintTokenHash()).isEqualTo(sha256Hex(token));
        assertThat(inserted.getStatus()).isEqualTo("dispatched");
        assertThat(inserted.getCreatedBy()).isEqualTo("u-1");
        assertThat(page.expiresAt()).isNotNull();

        // 同一个 token 走既有打印页入口：能换到单据描述（复用打印页渲染，不需要第二套模板）
        when(jobMapper.selectByTokenHash(sha256Hex(token))).thenReturn(inserted);
        when(jobMapper.consumePrintToken(sha256Hex(token))).thenReturn(1);
        when(userMapper.selectById("u-1")).thenReturn(User.builder().id("u-1").tenantId(1L).username("yjfz02").build());
        when(userService.getUserRoles(any())).thenReturn(List.of("admin"));
        when(roleService.getUserPermissions("u-1")).thenReturn(List.of("order:detail"));
        when(jwtTokenProvider.generateShortLivedAccessToken("u-1", 1L, "yjfz02", List.of("admin"),
                List.of("order:detail"), 300L)).thenReturn("short-token");
        PrintPageInfo info = service.resolvePrintPage(token);
        assertThat(info.jobId()).isEqualTo(88L);
        assertThat(info.docTarget()).isEqualTo("labels");
        assertThat(info.accessToken()).isEqualTo("short-token");
    }

    // ── helpers ────────────────────────────────────────────────────────────

    private static PrintStation station(String... printerNames) {
        List<Map<String, Object>> printers = Arrays.stream(printerNames)
                .map(name -> Map.<String, Object>of("name", name, "isDefault", false))
                .toList();
        return PrintStation.builder()
                .id(5L).tenantId(1L).name("客服6电脑").printers(printers).build();
    }

    private static PrintStationJob job(Long id, Long stationId, String status) {
        return PrintStationJob.builder()
                .id(id).tenantId(1L).stationId(stationId).printerName("HP")
                .docTarget("sales").orderId("order-1").mediaId("a4")
                .printTokenHash("hash").printTokenExpiresAt(OffsetDateTime.now().plusMinutes(5))
                .createdBy("u-1")
                .status(status).build();
    }

    private static BusinessException assertError(Runnable action, String expectedCode) {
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
