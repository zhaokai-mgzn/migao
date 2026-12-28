// case_ids: PR-055, PR-066, PR-119
// 批次账只读端点（V116，issue #5145 阶段 1）：GET /api/admin/batch-stock/{batches,distribution,
// reconcile,candidates,consumptions} —— 租户上下文透传、过滤参数原样下传、响应形状、
// 权限点（product:list，复用商品读权限，不新造权限点）。

package com.migao.admin.controller;

import com.migao.admin.dto.BatchLossViews;
import com.migao.admin.dto.BatchStockViews;
import com.migao.admin.dto.BatchStocktakeRequest;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.service.BatchStocktakeService;
import com.migao.admin.service.StockBatchClosureService;
import com.migao.admin.service.StockBatchConsumptionService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * StockBatchController 单元测试（V116 / issue #5145 阶段 1）—— 批次账只读查询端点。
 *
 * <p>四条判据：① **租户上下文**必须逐调用下传（跨租户读 = 数据泄漏，不是分页问题）；
 * ② 过滤参数原样下传（`productId` / `skuId` / `onlyAvailable` / `meters`）；
 * ③ 响应形状与 DTO 字段名一致（前端 `batchStockApi` 直接消费，改名即破契约）；
 * ④ 读面之外**只有一个写端点**（V143 / issue #5865 的 `POST /stocktake` 按批次盘点），
 * 且它不自己写库：服务层把批次分录与 SKU 库存放在同一个事务里（见 `BatchStocktakeService`）。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("StockBatchController 批次账查询")
class StockBatchControllerTest extends BaseControllerTest {

    private static final String BASE = "/api/admin/batch-stock";

    private MockMvc mockMvc;

    @Mock
    private StockBatchConsumptionService stockBatchConsumptionService;

    @Mock
    private BatchStocktakeService batchStocktakeService;

    @Mock
    private StockBatchClosureService stockBatchClosureService;

    @InjectMocks
    private StockBatchController stockBatchController;

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        mockMvc = buildMockMvc(stockBatchController);
    }

    @AfterEach
    void tearDown() {
        super.baseTearDown();
    }

    @Test
    @DisplayName("GET /batches —— 200 返回余量列表（租户 + 过滤参数下传）")
    void batchesOk() throws Exception {
        when(stockBatchConsumptionService.remaining(TEST_TENANT_ID, "prod-1", 12L, true))
                .thenReturn(List.of(new BatchStockViews.BatchRemaining(77L, "PC-20260923-0001", "prod-1",
                        12L, "SKU-A", "RK-1", "L1", LocalDate.of(2026, 9, 1), new BigDecimal("12.5"),
                        new BigDecimal("60"), new BigDecimal("2.7"), new BigDecimal("57.3"))));

        mockMvc.perform(get(BASE + "/batches")
                        .param("productId", "prod-1").param("skuId", "12").param("onlyAvailable", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data[0].batchNo").value("PC-20260923-0001"))
                .andExpect(jsonPath("$.data[0].inboundMeters").value(60))
                .andExpect(jsonPath("$.data[0].consumedMeters").value(2.7))
                .andExpect(jsonPath("$.data[0].remainingMeters").value(57.3));
        verify(stockBatchConsumptionService).remaining(TEST_TENANT_ID, "prod-1", 12L, true);
    }

    @Test
    @DisplayName("GET /batches/page —— 200 分页信封（page/size/keyword 原样下传；items/total/page/size 四字段）")
    void batchesPageOk() throws Exception {
        when(stockBatchConsumptionService.remainingPage(TEST_TENANT_ID, null, null, "PC-20261001", 2L, 1L))
                .thenReturn(PageResponse.of(3L, 2L, 1L, List.of(new BatchStockViews.BatchRemaining(
                        77L, "PC-20261001-0001", "prod-1", 12L, "SKU-A", "RK-1", "L1",
                        LocalDate.of(2026, 10, 1), new BigDecimal("24.8"),
                        new BigDecimal("67.0"), new BigDecimal("20.0"), new BigDecimal("46.5")))));

        mockMvc.perform(get(BASE + "/batches/page")
                        .param("keyword", "PC-20261001").param("page", "2").param("size", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.total").value(3))
                .andExpect(jsonPath("$.data.page").value(2))
                .andExpect(jsonPath("$.data.size").value(1))
                .andExpect(jsonPath("$.data.items[0].batchNo").value("PC-20261001-0001"))
                .andExpect(jsonPath("$.data.items[0].remainingMeters").value(46.5));
        verify(stockBatchConsumptionService).remainingPage(TEST_TENANT_ID, null, null, "PC-20261001", 2L, 1L);
    }

    @Test
    @DisplayName("PR-119 GET /loss-stats —— 200：租户 + 商品/SKU 过滤下传，响应回汇总与逐批次损耗行")
    void lossStatsOk() throws Exception {
        when(stockBatchClosureService.lossStats(TEST_TENANT_ID, "prod-1", 12L))
                .thenReturn(new BatchLossViews.LossStats(1, new BigDecimal("60"),
                        new BigDecimal("55"), new BigDecimal("5"), new BigDecimal("0.0833"),
                        new BigDecimal("50"), 0,
                        List.of(new BatchLossViews.LossRow(7L, "PC-20260901-0001", "prod-1", 12L,
                                "SKU-A", new BigDecimal("60"), new BigDecimal("55"), new BigDecimal("5"),
                                new BigDecimal("0.0833"), new BigDecimal("10"), new BigDecimal("50"),
                                "exhausted", "张三", null, null))));

        mockMvc.perform(get(BASE + "/loss-stats").param("productId", "prod-1").param("skuId", "12"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.closedCount").value(1))
                .andExpect(jsonPath("$.data.totalLossMeters").value(5))
                .andExpect(jsonPath("$.data.rows[0].batchNo").value("PC-20260901-0001"))
                .andExpect(jsonPath("$.data.rows[0].lossRate").value(0.0833))
                .andExpect(jsonPath("$.data.rows[0].closeReason").value("exhausted"));
        verify(stockBatchClosureService).lossStats(TEST_TENANT_ID, "prod-1", 12L);
    }

    @Test
    @DisplayName("PR-119 POST /stocktake —— 200：租户上下文 + 请求体逐值下传，回执按行回盘前/实盘/差异/盘后")
    void stocktakeOk() throws Exception {
        BatchStocktakeRequest request = new BatchStocktakeRequest();
        request.setProductId("prod-1");
        request.setRunId("PD-20261001-0001");
        BatchStocktakeRequest.Line line = new BatchStocktakeRequest.Line();
        line.setBatchId(7L);
        line.setActualMeters(new BigDecimal("58.5"));
        request.setLines(List.of(line));
        when(batchStocktakeService.stocktake(eq(TEST_TENANT_ID), eq("prod-1"), eq("PD-20261001-0001"),
                any())).thenReturn(new BatchStockViews.StocktakeResult("PD-20261001-0001", "prod-1",
                1, 0, 0, new BigDecimal("-1.5"), List.of(new BatchStockViews.StocktakeLineResult(
                7L, "PC-20260901-0001", 12L, "SKU-A", new BigDecimal("60"), new BigDecimal("58.5"),
                new BigDecimal("-1.5"), new BigDecimal("58.5"), BatchStockViews.STOCKTAKE_APPLIED))));

        mockMvc.perform(post(BASE + "/stocktake")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"productId\":\"prod-1\",\"runId\":\"PD-20261001-0001\","
                                + "\"lines\":[{\"batchId\":7,\"actualMeters\":58.5}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.changedCount").value(1))
                .andExpect(jsonPath("$.data.totalDelta").value(-1.5))
                .andExpect(jsonPath("$.data.lines[0].beforeMeters").value(60))
                .andExpect(jsonPath("$.data.lines[0].actualMeters").value(58.5))
                .andExpect(jsonPath("$.data.lines[0].delta").value(-1.5))
                .andExpect(jsonPath("$.data.lines[0].afterMeters").value(58.5))
                .andExpect(jsonPath("$.data.lines[0].status").value("applied"));

        ArgumentCaptor<List<BatchStocktakeRequest.Line>> captor = ArgumentCaptor.forClass(List.class);
        verify(batchStocktakeService).stocktake(eq(TEST_TENANT_ID), eq("prod-1"),
                eq("PD-20261001-0001"), captor.capture());
        assertThat(captor.getValue()).singleElement().satisfies(sent -> {
            assertThat(sent.getBatchId()).isEqualTo(7L);
            assertThat(sent.getActualMeters()).isEqualByComparingTo("58.5");
        });
    }

    @Test
    @DisplayName("PR-119 POST /stocktake —— fail-closed 四条：4xx（状态码逐个核：422/400/422/422）")
    void stocktakeFailClosed() throws Exception {
        String body = "{\"productId\":\"prod-1\",\"runId\":\"PD-1\","
                + "\"lines\":[{\"batchId\":7,\"actualMeters\":58.5}]}";

        // ① runId 缺 ⇒ 422（BusinessException.validationError 的既有口径）
        when(batchStocktakeService.stocktake(eq(TEST_TENANT_ID), eq("prod-1"), eq(""), any()))
                .thenThrow(BusinessException.validationError("盘点运行标识 runId 不能为空"));
        mockMvc.perform(post(BASE + "/stocktake").contentType(MediaType.APPLICATION_JSON)
                        .content(body.replace("\"PD-1\"", "\"\"")))
                .andExpect(status().isUnprocessableEntity());   // 与 javadoc 的「422」逐条对齐

        // ② 实盘为负 ⇒ **400**（显式码 + suggestion）
        when(batchStocktakeService.stocktake(eq(TEST_TENANT_ID), eq("prod-1"), eq("PD-1"), any()))
                .thenThrow(new BusinessException("STOCKTAKE_ACTUAL_NEGATIVE",
                        "批次 7 的实盘米数不能为负：-1", 400, "实盘米数最小是 0"));
        mockMvc.perform(post(BASE + "/stocktake").contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isBadRequest());

        // ③ 超 1 位小数 ⇒ 422（准入判据）
        when(batchStocktakeService.stocktake(eq(TEST_TENANT_ID), eq("prod-1"), eq("PD-1"), any()))
                .thenThrow(BusinessException.validationError(
                        "实盘米数 actualMeters 最多支持 1 位小数（库存按 0.1 米粒度记账）"));
        mockMvc.perform(post(BASE + "/stocktake").contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isUnprocessableEntity());   // requireOneDecimal ⇒ validationError ⇒ 422

        // ④ 盘亏让 SKU 库存变负 ⇒ 422 INSUFFICIENT_STOCK
        when(batchStocktakeService.stocktake(eq(TEST_TENANT_ID), eq("prod-1"), eq("PD-1"), any()))
                .thenThrow(new BusinessException("INSUFFICIENT_STOCK", "盘亏会让 SKU 的库存变负", 422));
        mockMvc.perform(post(BASE + "/stocktake").contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isUnprocessableEntity());
    }

    @Test
    @DisplayName("GET /distribution —— 200 返回恒四档（批次数 + 占比）")
    void distributionOk() throws Exception {
        when(stockBatchConsumptionService.distribution(TEST_TENANT_ID, null))
                .thenReturn(new BatchStockViews.Distribution(6, List.of(
                        new BatchStockViews.Bucket("le_0_2", "≤0.2 米", 3, new BigDecimal("0.5")),
                        new BatchStockViews.Bucket("b0_2_0_5", "0.2~0.5 米", 1, new BigDecimal("0.1667")),
                        new BatchStockViews.Bucket("b0_5_1", "0.5~1 米", 1, new BigDecimal("0.1667")),
                        new BatchStockViews.Bucket("gt_1", ">1 米", 1, new BigDecimal("0.1667")))));

        mockMvc.perform(get(BASE + "/distribution"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalBatches").value(6))
                .andExpect(jsonPath("$.data.buckets.length()").value(4))
                .andExpect(jsonPath("$.data.buckets[0].key").value("le_0_2"))
                .andExpect(jsonPath("$.data.buckets[0].batchCount").value(3))
                .andExpect(jsonPath("$.data.buckets[0].share").value(0.5));
    }

    @Test
    @DisplayName("GET /reconcile —— 200 返回差额与分解腿（含 reconciled 判据）")
    void reconcileOk() throws Exception {
        when(stockBatchConsumptionService.reconcile(TEST_TENANT_ID, "prod-1", null))
                .thenReturn(new BatchStockViews.Reconcile(List.of(new BatchStockViews.ReconcileRow(
                        12L, "SKU-A", "prod-1", new BigDecimal("57.3"), new BigDecimal("60"),
                        new BigDecimal("60"), new BigDecimal("0"), new BigDecimal("2.7"),
                        new BigDecimal("0"), new BigDecimal("0"), new BigDecimal("2.7"),
                        new BigDecimal("2.7"),
                        // V119 / issue #5158：差额拆成「已售未派」+「排料节省」两项（此处无排料 ⇒ 省 0）
                        new BigDecimal("2.7"), new BigDecimal("0"), new BigDecimal("2.7"),
                        true)), new BigDecimal("2.7"), 0,
                BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO));

        mockMvc.perform(get(BASE + "/reconcile").param("productId", "prod-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.rows[0].skuStock").value(57.3))
                .andExpect(jsonPath("$.data.rows[0].batchRemaining").value(60))
                .andExpect(jsonPath("$.data.rows[0].diff").value(2.7))
                .andExpect(jsonPath("$.data.rows[0].reconciled").value(true))
                .andExpect(jsonPath("$.data.unreconciledCount").value(0));
    }

    @Test
    @DisplayName("GET /candidates —— 200 返回候选 + 建议值口径（meters 参数下传）")
    void candidatesOk() throws Exception {
        when(stockBatchConsumptionService.candidates(eq(TEST_TENANT_ID), eq("prod-1"), eq(12L), any(), any()))
                .thenReturn(new BatchStockViews.Candidates(
                        StockBatchConsumptionService.SUGGESTION_RULE_FIFO, "PC-20260923-0001",
                        new BigDecimal("2.7"), List.of(new BatchStockViews.Candidate("PC-20260923-0001",
                        new BigDecimal("57.3"), LocalDate.of(2026, 9, 1), "L1", "RK-1",
                        new BigDecimal("12.5"), true, true))));

        mockMvc.perform(get(BASE + "/candidates")
                        .param("productId", "prod-1").param("skuId", "12").param("meters", "2.7"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.suggestionRule").value("FIFO_RECEIVED_DATE"))
                .andExpect(jsonPath("$.data.suggestedBatchNo").value("PC-20260923-0001"))
                .andExpect(jsonPath("$.data.candidates[0].suggested").value(true))
                .andExpect(jsonPath("$.data.candidates[0].enough").value(true));
    }

    @Test
    @DisplayName("#5167 GET /candidates?assignmentRule=best_fit —— 规则原样下传，读面回 best-fit 口径")
    void candidatesPassesAssignmentRule() throws Exception {
        when(stockBatchConsumptionService.candidates(eq(TEST_TENANT_ID), eq("prod-1"), eq(12L),
                any(), eq("best_fit"))).thenReturn(new BatchStockViews.Candidates(
                        StockBatchConsumptionService.SUGGESTION_RULE_BEST_FIT, "PC-LATE",
                        new BigDecimal("3"), List.of(new BatchStockViews.Candidate("PC-LATE",
                        new BigDecimal("3"), LocalDate.of(2026, 9, 1), "L1", "RK-2",
                        new BigDecimal("12.5"), true, true))));

        mockMvc.perform(get(BASE + "/candidates").param("productId", "prod-1").param("skuId", "12")
                        .param("meters", "3").param("assignmentRule", "best_fit"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.suggestionRule").value("BEST_FIT_REMAINING"))
                .andExpect(jsonPath("$.data.suggestedBatchNo").value("PC-LATE"));

        ArgumentCaptor<String> rule = ArgumentCaptor.forClass(String.class);
        verify(stockBatchConsumptionService).candidates(eq(TEST_TENANT_ID), eq("prod-1"), eq(12L),
                any(), rule.capture());
        assertThat(rule.getValue()).as("请求参数原样下传（控制器不做规则取值判断）").isEqualTo("best_fit");
    }

    @Test
    @DisplayName("🔴 #5167 未知 assignmentRule ⇒ 400（服务侧显式拒绝，不静默回落 fifo）")
    void unknownAssignmentRuleIsRejectedWith400() throws Exception {
        when(stockBatchConsumptionService.candidates(eq(TEST_TENANT_ID), any(), any(), any(), eq("bestfit")))
                .thenThrow(new com.migao.admin.exception.BusinessException(
                        StockBatchConsumptionService.ERR_ASSIGNMENT_RULE_UNKNOWN,
                        "未知的批次指派规则：bestfit", 400, "可选值：fifo / best_fit"));

        mockMvc.perform(get(BASE + "/candidates").param("productId", "prod-1").param("skuId", "12")
                        .param("meters", "3").param("assignmentRule", "bestfit"))
                .andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("GET /consumptions —— 200 返回分页台账（按批次/加工单/订单过滤下传）")
    void consumptionsOk() throws Exception {
        when(stockBatchConsumptionService.consumptionPage(TEST_TENANT_ID, "PC-1", "JG-1", "ORD-1", 1L, 20L))
                .thenReturn(com.migao.admin.dto.PageResponse.of(1L, 1L, 20L, List.of()));

        mockMvc.perform(get(BASE + "/consumptions")
                        .param("batchNo", "PC-1").param("processingOrderNo", "JG-1").param("orderNo", "ORD-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.total").value(1));

        ArgumentCaptor<String> batchNo = ArgumentCaptor.forClass(String.class);
        verify(stockBatchConsumptionService).consumptionPage(
                eq(TEST_TENANT_ID), batchNo.capture(), eq("JG-1"), eq("ORD-1"), eq(1L), eq(20L));
        assertThat(batchNo.getValue()).isEqualTo("PC-1");
    }

    @Test
    @DisplayName("租户隔离：四个读面都拿到当前租户（不得用请求参数充当租户）")
    void tenantIsAlwaysFromContext() throws Exception {
        when(stockBatchConsumptionService.remaining(any(), any(), any(), anyBoolean())).thenReturn(List.of());
        when(stockBatchConsumptionService.distribution(any(), any()))
                .thenReturn(new BatchStockViews.Distribution(0, List.of()));
        when(stockBatchConsumptionService.reconcile(any(), any(), any()))
                .thenReturn(new BatchStockViews.Reconcile(List.of(), BigDecimal.ZERO, 0,
                        BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO));
        when(stockBatchConsumptionService.candidates(any(), any(), any(), any(), any()))
                .thenReturn(new BatchStockViews.Candidates(
                        StockBatchConsumptionService.SUGGESTION_RULE_FIFO, null, BigDecimal.ZERO, List.of()));

        mockMvc.perform(get(BASE + "/batches")).andExpect(status().isOk());
        mockMvc.perform(get(BASE + "/distribution")).andExpect(status().isOk());
        mockMvc.perform(get(BASE + "/reconcile")).andExpect(status().isOk());
        mockMvc.perform(get(BASE + "/candidates")).andExpect(status().isOk());

        verify(stockBatchConsumptionService).remaining(eq(TEST_TENANT_ID), any(), any(), anyBoolean());
        verify(stockBatchConsumptionService).distribution(eq(TEST_TENANT_ID), any());
        verify(stockBatchConsumptionService).reconcile(eq(TEST_TENANT_ID), any(), any());
        verify(stockBatchConsumptionService).candidates(eq(TEST_TENANT_ID), any(), any(), any(), any());
    }
}
