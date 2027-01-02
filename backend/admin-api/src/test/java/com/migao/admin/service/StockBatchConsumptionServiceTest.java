package com.migao.admin.service;

// case_ids: PR-055, PR-065, PR-063, PR-066, OR-085, PG-103

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.migao.admin.dto.BatchStockViews;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProductSku;
import com.migao.admin.entity.StockBatch;
import com.migao.admin.entity.StockBatchConsumption;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.ProductSkuMapper;
import com.migao.admin.mapper.StockBatchConsumptionMapper;
import com.migao.admin.mapper.StockBatchMapper;
import com.migao.admin.mapper.StockLedgerMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 批次消耗台账服务（V116，issue #5145 阶段 1）。
 *
 * <p>本文件是「派工即扣 / 不重复扣 / 对称回补 / 缺料不静默 / 对账可读 / 分布可算」六条判据的
 * **算账面**判据（装配与顺序在 {@code ProcessingOrderServiceTest}）。
 * 全部用**小数**夹具（2.7 / 0.5 / 0.2）：整数场景是这些判据的退化情形，
 * 只测整数等于没测（#5063 / V115 的教训）。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("批次消耗台账服务（V116 / issue #5145 阶段 1）")
class StockBatchConsumptionServiceTest {

    private static final Long TENANT = 1L;
    private static final Long SKU_ID = 12L;
    private static final String PRODUCT_ID = "prod-1";

    @Mock private StockBatchMapper stockBatchMapper;
    @Mock private StockBatchConsumptionMapper consumptionMapper;
    @Mock private ProductSkuMapper productSkuMapper;
    @Mock private StockLedgerMapper stockLedgerMapper;
    /** 排料定尺要一个「上下卷边」—— 走算料配置的**单一读面**（V119 / issue #5158）。 */
    @Mock private CraftCalcConfigService craftCalcConfigService;
    @Mock private OrderItemMapper orderItemMapper;
    @Mock private RawMaterialScrapService rawMaterialScrapService;

    @InjectMocks private StockBatchConsumptionService service;

    // ── 夹具 ──────────────────────────────────────────────────────────────────

    private StockBatch batch(long id, String batchNo, String meters) {
        return StockBatch.builder()
                .id(id).tenantId(TENANT).batchNo(batchNo).productId(PRODUCT_ID)
                .skuId(SKU_ID).skuCode("SKU-A").inboundNo("RK-1").dyeLot("L1")
                // 当时均价 12.5 元/米（V119 的快照源；saved_amount = saved_meters × 它）
                .unitCost(new BigDecimal("12.5"))
                .quantity(new BigDecimal(meters)).receivedDate(LocalDate.of(2026, 9, 1))
                .build();
    }

    private void stubBatches(StockBatch... batches) {
        when(stockBatchMapper.selectList(any())).thenReturn(List.of(batches));
    }

    /** Σdelta 桩（负 = 净扣减）；余量 = stock_batches.quantity + Σdelta。 */
    private void stubConsumed(long batchId, String deltaSum) {
        StockBatchConsumptionMapper.BatchDeltaSum sum = new StockBatchConsumptionMapper.BatchDeltaSum();
        sum.setBatchId(batchId);
        sum.setDeltaSum(new BigDecimal(deltaSum));
        when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of(sum));
    }

    private StockBatchConsumption consumption(long batchId, String batchNo, long id,
                                              String orderItemId, String delta, String before, String after,
                                              String reason) {
        BigDecimal signed = new BigDecimal(delta);
        return StockBatchConsumption.builder()
                .id(id).tenantId(TENANT).batchId(batchId).batchNo(batchNo).productId(PRODUCT_ID)
                .skuId(SKU_ID).skuCode("SKU-A")
                .delta(signed).beforeQty(new BigDecimal(before)).afterQty(new BigDecimal(after))
                // 两个米数 = −delta（V119 起的历史行口径）；均价 12.5 = 当时快照
                .formulaMeters(signed.negate()).plannedMeters(signed.negate())
                .unitCost(new BigDecimal("12.5"))
                .reason(reason).processingOrderNo("JG-1").orderNo("ORD-1").orderItemId(orderItemId)
                .operator("u1").build();
    }

    private StockBatchConsumptionService.Designation designation(String itemId, String batchNo, String meters) {
        return new StockBatchConsumptionService.Designation(
                itemId, PRODUCT_ID, "SKU-A", batchNo, new BigDecimal(meters), null, null, null);
    }

    /** **定高买宽**的派工行（一块 = 整窗；占门幅宽 = 窗高 + 上下卷边）。 */
    private StockBatchConsumptionService.Designation fixedHeight(String itemId, String batchNo,
                                                                 String meters, String height) {
        return new StockBatchConsumptionService.Designation(itemId, PRODUCT_ID, "SKU-A", batchNo,
                new BigDecimal(meters), "定高买宽", new BigDecimal(height), null);
    }

    /** **定宽买高**的派工行（一块 = 每一幅；幅数 = 引擎的 `panels` 输出）。 */
    private StockBatchConsumptionService.Designation fixedWidth(String itemId, String batchNo,
                                                                String meters, int panels) {
        return new StockBatchConsumptionService.Designation(itemId, PRODUCT_ID, "SKU-A", batchNo,
                new BigDecimal(meters), "定宽买高", new BigDecimal("1.1"), panels);
    }

    /** 上下卷边桩（引擎默认 0.3）；传 {@code null} = 取不到（fail-soft ⇒ 不排料）。 */
    private void stubHemMargin(String value) {
        when(craftCalcConfigService.hemMarginOrNull(TENANT))
                .thenReturn(value == null ? null : new BigDecimal(value));
    }

    /** 批次 SKU 的门幅（{@code "2.8米"} / {@code "2.8"} 两种存量形态都要能解析）。 */
    private void stubDoorWidth(String doorWidth) {
        when(productSkuMapper.selectList(any())).thenReturn(List.of(ProductSku.builder()
                .id(SKU_ID).tenantId(TENANT).productId(PRODUCT_ID)
                .doorWidth(doorWidth).skuCode("SKU-A").build()));
    }

    // ── 派工扣减：plan（只读校验）─────────────────────────────────────────────

    @Nested
    @DisplayName("plan —— 缺料 fail-closed")
    class Plan {

        @Test
        @DisplayName("不指派任何批次 ⇒ 空计划，一个查询都不发（行为与今天逐字相同）")
        void emptyDesignationsProduceEmptyPlan() {
            assertThat(service.plan(TENANT, List.of())).isEmpty();
            verifyNoInteractions(stockBatchMapper, consumptionMapper);
        }

        @Test
        @DisplayName("余量足够 ⇒ 计划给出该批次的剩余量与扣减米数（2.7 米小数逐值可比）")
        void sufficientBatchPlansDeduction() {
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "-2.7"); // 此前已扣 2.7 ⇒ 余量 57.3

            var plan = service.plan(TENANT, List.of(designation("item-1", "PC-1", "2.7")));

            assertThat(plan).hasSize(1);
            assertThat(plan.get(0).batchNo()).isEqualTo("PC-1");
            assertThat(plan.get(0).meters()).isEqualByComparingTo("2.7");
            assertThat(plan.get(0).remainingBefore()).isEqualByComparingTo("57.3");
            assertThat(plan.get(0).orderItemId()).isEqualTo("item-1");
            assertThat(plan.get(0).skuId()).isEqualTo(SKU_ID);
        }

        @Test
        @DisplayName("余量不足 ⇒ 显式拒绝 + 可行动建议（列出同 SKU 其它可用批次），绝不静默少扣")
        void insufficientBatchFailsClosedWithActionableHint() {
            when(stockBatchMapper.selectList(any()))
                    .thenReturn(List.of(batch(77L, "PC-1", "0.5"), batch(78L, "PC-2", "30")));
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());

            assertThatThrownBy(() -> service.plan(TENANT, List.of(designation("item-1", "PC-1", "2.7"))))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("余量不足")
                    .hasMessageContaining("0.5")
                    .hasMessageContaining("2.7")
                    .extracting(e -> ((BusinessException) e).getCode())
                    .isEqualTo(StockBatchConsumptionService.ERR_BATCH_STOCK_INSUFFICIENT);
            // 建议必须**可行动**：说出还能用哪个批次、剩多少
            assertThatThrownBy(() -> service.plan(TENANT, List.of(designation("item-1", "PC-1", "2.7"))))
                    .extracting(e -> ((BusinessException) e).getSuggestion())
                    .asString()
                    .contains("PC-2").contains("30");
        }

        @Test
        @DisplayName("同一批次被两行指定 ⇒ 按累积判余量（0.5+2.3 > 2.6 ⇒ 拒）")
        void cumulativeJudgementAcrossLines() {
            stubBatches(batch(77L, "PC-1", "2.6"));
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());

            assertThatThrownBy(() -> service.plan(TENANT, List.of(
                    designation("item-1", "PC-1", "0.5"),
                    designation("item-2", "PC-1", "2.3"))))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("余量不足");
        }

        @Test
        @DisplayName("累积足够时逐行递减剩余量（2.6 − 0.5 = 2.1 后，第二行 before = 2.1）")
        void cumulativeRemainingIsDecremented() {
            stubBatches(batch(77L, "PC-1", "2.6"));
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());

            var plan = service.plan(TENANT, List.of(
                    designation("item-1", "PC-1", "0.5"),
                    designation("item-2", "PC-1", "2.1")));

            assertThat(plan.get(0).remainingBefore()).isEqualByComparingTo("2.6");
            assertThat(plan.get(1).remainingBefore()).isEqualByComparingTo("2.1");
        }

        @Test
        @DisplayName("批次不存在 / 不属于该租户 ⇒ 显式拒绝（不静默跳过）")
        void unknownBatchIsRejected() {
            stubBatches();
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());

            assertThatThrownBy(() -> service.plan(TENANT, List.of(designation("item-1", "PC-X", "2.7"))))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("不存在或不属于当前租户")
                    .extracting(e -> ((BusinessException) e).getCode())
                    .isEqualTo(StockBatchConsumptionService.ERR_BATCH_NOT_FOUND);
        }

        @Test
        @DisplayName("批次属于另一个 SKU ⇒ 显式拒绝（指定错了货）")
        void skuMismatchIsRejected() {
            StockBatch other = batch(77L, "PC-1", "60");
            other.setSkuCode("SKU-B");
            stubBatches(other);
            stubConsumed(77L, "0");

            assertThatThrownBy(() -> service.plan(TENANT, List.of(designation("item-1", "PC-1", "2.7"))))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("SKU")
                    .extracting(e -> ((BusinessException) e).getCode())
                    .isEqualTo(StockBatchConsumptionService.ERR_BATCH_SKU_MISMATCH);
        }
    }

    // ── 排料接线（V119 / issue #5158）───────────────────────────────────────────

    /**
     * 「省料」真正产生的地方：扣减米数 = 排料口径。
     *
     * <p>判据全部用**可并排 / 不可并排**的对照读数（不是「调用了哪个方法」）：不接线时
     * 两扇矮窗各扣 3 米（合计 6），接线后合计 3 —— 差额只能来自
     * {@link CuttingPlanCalculator} 的装箱结果。</p>
     */
    @Nested
    @DisplayName("排料接线 —— 扣减按排料结果落账（V119 / issue #5158）")
    class CuttingPlanWiring {

        @Test
        @DisplayName("判据1 并排成立：门幅 2.8 / 窗高各 1.1 / 各需 3 米 ⇒ 合计扣 3 米（不是 6 米）")
        void pairableSmallWindowsAreDeductedOnce() {
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "0");
            stubHemMargin("0.3");
            stubDoorWidth("2.8米");

            var plan = service.plan(TENANT, List.of(
                    fixedHeight("item-1", "PC-1", "3", "1.1"),
                    fixedHeight("item-2", "PC-1", "3", "1.1")));

            assertThat(plan).hasSize(2);
            // 每行：公式 3 米；排料后每行分摊 = 3 × 3/6 = 1.5（组应领 3 = 行长 max(3,3)，两块各占 1.4 门幅）
            assertThat(plan).allSatisfy(d -> {
                assertThat(d.formulaMeters()).isEqualByComparingTo("3");
                assertThat(d.plannedMeters()).isEqualByComparingTo("1.5");
                assertThat(d.meters()).as("实际扣减 = 排料口径").isEqualByComparingTo("1.5");
            });
            BigDecimal deducted = StockQuantity.sum(
                    plan.stream().map(StockBatchConsumptionService.Deduction::meters).toList());
            assertThat(deducted).as("🔴 本单的核心读数：合计扣 3 米（不接线时是 6 米）")
                    .isEqualByComparingTo("3");
            assertThat(StockQuantity.sum(
                    plan.stream().map(StockBatchConsumptionService.Deduction::formulaMeters).toList()))
                    .as("公式口径合计仍是 6（两个米数都要能读出来）").isEqualByComparingTo("6");
        }

        @Test
        @DisplayName("判据1' 定宽买高并排：两扇单开窄窗（各 1.4 米）⇒ 合计扣 1.4 米（不是 2.8）")
        void pairableNarrowWindowsShareOneRow() {
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "0");
            stubHemMargin("0.3");
            stubDoorWidth("2.8");

            var plan = service.plan(TENANT, List.of(
                    fixedWidth("item-1", "PC-1", "1.4", 1),
                    fixedWidth("item-2", "PC-1", "1.4", 1)));

            assertThat(plan).allSatisfy(d -> assertThat(d.formulaMeters()).isEqualByComparingTo("1.4"));
            assertThat(StockQuantity.sum(
                    plan.stream().map(StockBatchConsumptionService.Deduction::meters).toList()))
                    .as("两块各占 1.4 门幅（合计 2.8 ✓）⇒ 1 行 / 领 1.4 米").isEqualByComparingTo("1.4");
        }

        @Test
        @DisplayName("判据2 不倒退：不可并排（窗高 2.7 + 卷边 0.3 > 门幅 2.8）⇒ 逐值等于公式米数、saved = 0")
        void nonPairableKeepsFormulaMetersExactly() {
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "0");
            stubHemMargin("0.3");
            stubDoorWidth("2.8");

            var plan = service.plan(TENANT, List.of(
                    fixedHeight("item-1", "PC-1", "2.7", "2.7"),
                    fixedHeight("item-2", "PC-1", "2.7", "2.7")));

            assertThat(plan).hasSize(2);
            assertThat(plan).allSatisfy(d -> {
                assertThat(d.formulaMeters()).isEqualByComparingTo("2.7");
                assertThat(d.plannedMeters()).as("宁可为 0，不许估").isEqualByComparingTo("2.7");
                assertThat(d.formulaMeters().subtract(d.plannedMeters())).isEqualByComparingTo("0");
            });
        }

        @Test
        @DisplayName("🔴 不虚报：跨批次（不同卷）即使门幅相同也**不得**成组（否则省的是假数）")
        void differentBatchesAreNeverPooledTogether() {
            StockBatch b2 = batch(78L, "PC-2", "60");
            stubBatches(batch(77L, "PC-1", "60"), b2);
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());
            stubHemMargin("0.3");
            stubDoorWidth("2.8");

            var plan = service.plan(TENANT, List.of(
                    fixedHeight("item-1", "PC-1", "3", "1.1"),
                    fixedHeight("item-2", "PC-2", "3", "1.1")));

            assertThat(plan).allSatisfy(d -> assertThat(d.plannedMeters())
                    .as("两块料在两卷上 ⇒ 各自都要单独占一段卷长").isEqualByComparingTo("3"));
        }

        @Test
        @DisplayName("取不到上下卷边 / 工艺未知 / 缺定尺输入 ⇒ 一律退回公式口径（不猜，saved = 0）")
        void missingInputsFallBackToFormula() {
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "0");
            stubDoorWidth("2.8米");

            stubHemMargin(null); // 算料配置取不到 ⇒ 不排料
            assertThat(service.plan(TENANT, List.of(
                    fixedHeight("item-1", "PC-1", "3", "1.1"),
                    fixedHeight("item-2", "PC-1", "3", "1.1"))))
                    .allSatisfy(d -> assertThat(d.plannedMeters()).isEqualByComparingTo("3"));

            stubHemMargin("0.3");
            // 加工类型未知 ⇒ 不猜工艺（猜错会把整窗拆成多幅 ⇒ 少领）
            assertThat(service.plan(TENANT, List.of(
                    designation("item-1", "PC-1", "3"), designation("item-2", "PC-1", "3"))))
                    .allSatisfy(d -> assertThat(d.plannedMeters()).isEqualByComparingTo("3"));
            // 定高买宽缺窗高 ⇒ 定不了尺
            assertThat(service.plan(TENANT, List.of(
                    new StockBatchConsumptionService.Designation("item-1", PRODUCT_ID, "SKU-A", "PC-1",
                            new BigDecimal("3"), "定高买宽", null, null))))
                    .allSatisfy(d -> assertThat(d.plannedMeters()).isEqualByComparingTo("3"));
            // 定宽买高缺幅数（引擎的 panels 输出缺席）⇒ 不自己算 ceil(M/G)
            assertThat(service.plan(TENANT, List.of(
                    new StockBatchConsumptionService.Designation("item-1", PRODUCT_ID, "SKU-A", "PC-1",
                            new BigDecimal("2.8"), "定宽买高", new BigDecimal("1.1"), null))))
                    .allSatisfy(d -> assertThat(d.plannedMeters()).isEqualByComparingTo("2.8"));
        }

        @Test
        @DisplayName("排料省下的米数落在批次余量上 + 当时均价随行落库（saved_amount 可读）")
        void savingStaysOnBatchAndIsAuditable() {
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "0");
            stubHemMargin("0.3");
            stubDoorWidth("2.8米");

            var plan = service.plan(TENANT, List.of(
                    fixedHeight("item-1", "PC-1", "3", "1.1"),
                    fixedHeight("item-2", "PC-1", "3", "1.1")));
            service.apply(TENANT, "JG-1", "ORD-1", plan);

            ArgumentCaptor<StockBatchConsumption> captor =
                    ArgumentCaptor.forClass(StockBatchConsumption.class);
            verify(consumptionMapper, times(2)).insert(captor.capture());
            List<StockBatchConsumption> rows = captor.getAllValues();
            assertThat(StockQuantity.sum(rows.stream().map(StockBatchConsumption::getSavedMeters).toList()))
                    .as("🔴 账面看得见的省钱：省下 3 米留在批次余量上（6 − 3）")
                    .isEqualByComparingTo("3");
            assertThat(StockQuantity.sum(rows.stream().map(StockBatchConsumption::getFormulaMeters).toList()))
                    .isEqualByComparingTo("6");
            assertThat(StockQuantity.sum(rows.stream().map(StockBatchConsumption::getPlannedMeters).toList()))
                    .isEqualByComparingTo("3");
            assertThat(rows.get(0).getSavedAmount())
                    .as("saved_amount = saved_meters × 当时该批次均价（12.5 元/米）")
                    .isEqualByComparingTo("18.75");
        }

        @Test
        @DisplayName("🔴 均价快照的不变量：改掉批次均价 ⇒ 历史单的 saved_amount 一字不变")
        void savedAmountIgnoresLaterBatchPriceChange() {
            StockBatchConsumption row = consumption(77L, "PC-1", 1L, "item-1", "-1.5", "60", "58.5",
                    StockBatchConsumptionService.REASON_PROCESSING_ORDER);
            row.setFormulaMeters(new BigDecimal("3"));
            row.setPlannedMeters(new BigDecimal("1.5"));
            row.setUnitCost(new BigDecimal("12.5"));

            assertThat(row.getSavedAmount()).as("1.5 米 × 12.5 = 18.75").isEqualByComparingTo("18.75");
            // 批次均价被改（调价 / 成本订正）—— 台账行里的快照**不受影响**
            StockBatch repriced = batch(77L, "PC-1", "60");
            repriced.setUnitCost(new BigDecimal("99"));
            assertThat(row.getSavedAmount()).as("用的是**当时**均价 ⇒ 换价后历史数不得变")
                    .isEqualByComparingTo("18.75");
            assertThat(row.getUnitCost()).isEqualByComparingTo("12.5");
        }

        @Test
        @DisplayName("双口径与排料器无关的行：只给公式米数时 planned 逐值等于 formula（`meters()` 仍读得出）")
        void plannedEqualsFormulaWhenNoGeometryGiven() {
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "0");
            stubHemMargin("0.3");
            stubDoorWidth("2.8米");

            var plan = service.plan(TENANT, List.of(designation("item-1", "PC-1", "2.7")));

            assertThat(plan.get(0).formulaMeters()).isEqualByComparingTo("2.7");
            assertThat(plan.get(0).plannedMeters()).isEqualByComparingTo("2.7");
            assertThat(plan.get(0).remainingBefore()).isEqualByComparingTo("60");
        }
    }

    // ── 派工扣减：apply / reverse ─────────────────────────────────────────────

    @Nested
    @DisplayName("apply / reverse —— 派工即扣与对称回补")
    class ApplyAndReverse {

        @Test
        @DisplayName("apply：delta = −米数，before/after 与 delta 三者自洽（2.7 米）")
        void applyWritesConsistentRow() {
            var plan = service.plan(TENANT, List.of());
            assertThat(plan).isEmpty();

            var deduction = new StockBatchConsumptionService.Deduction(
                    77L, "PC-1", PRODUCT_ID, SKU_ID, "SKU-A", "item-1",
                    new BigDecimal("2.7"), new BigDecimal("2.7"), new BigDecimal("12.5"),
                    new BigDecimal("60"));
            service.apply(TENANT, "JG-1", "ORD-1", List.of(deduction));

            ArgumentCaptor<StockBatchConsumption> captor =
                    ArgumentCaptor.forClass(StockBatchConsumption.class);
            verify(consumptionMapper).insert(captor.capture());
            StockBatchConsumption row = captor.getValue();
            assertThat(row.getDelta()).isEqualByComparingTo("-2.7");
            assertThat(row.getBeforeQty()).isEqualByComparingTo("60");
            assertThat(row.getAfterQty()).isEqualByComparingTo("57.3");
            assertThat(row.getAfterQty().subtract(row.getBeforeQty()))
                    .isEqualByComparingTo(row.getDelta());
            // 两个米数 + 当时均价随行落库（V119 / issue #5158）
            assertThat(row.getFormulaMeters()).isEqualByComparingTo("2.7");
            assertThat(row.getPlannedMeters()).isEqualByComparingTo("2.7");
            assertThat(row.getUnitCost()).isEqualByComparingTo("12.5");
            assertThat(row.getSavedMeters()).isEqualByComparingTo("0");
            assertThat(row.getSavedAmount()).isEqualByComparingTo("0.00");
            assertThat(row.getReason()).isEqualTo(StockBatchConsumptionService.REASON_PROCESSING_ORDER);
            assertThat(row.getProcessingOrderNo()).isEqualTo("JG-1");
            assertThat(row.getOrderNo()).isEqualTo("ORD-1");
            assertThat(row.getOrderItemId()).isEqualTo("item-1");
        }

        @Test
        @DisplayName("apply **只动批次账**：不碰 product_skus.stock、不写 SKU 销售账（路线 A 的命门）")
        void applyNeverTouchesSkuStock() {
            var deduction = new StockBatchConsumptionService.Deduction(
                    77L, "PC-1", PRODUCT_ID, SKU_ID, "SKU-A", "item-1",
                    new BigDecimal("2.7"), new BigDecimal("2.7"), null, new BigDecimal("60"));
            service.apply(TENANT, "JG-1", "ORD-1", List.of(deduction));

            verify(consumptionMapper, times(1)).insert(any(StockBatchConsumption.class));
            verifyNoInteractions(productSkuMapper, stockLedgerMapper);
        }

        @Test
        @DisplayName("reverse：回补量 = 原扣减量的相反数，余量回到派工前**逐值相同**（60 → 57.3 → 60）")
        void reverseRestoresExactRemaining() {
            StockBatchConsumption consumed = consumption(77L, "PC-1", 1L, "item-1",
                    "-2.7", "60", "57.3", StockBatchConsumptionService.REASON_PROCESSING_ORDER);
            when(consumptionMapper.selectList(any())).thenReturn(List.of(consumed), List.of());
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "-2.7"); // 当前余量 = 60 − 2.7 = 57.3

            int rows = service.reverse(TENANT, "JG-1", "ORD-1", "作废回补");

            assertThat(rows).isEqualTo(1);
            ArgumentCaptor<StockBatchConsumption> captor =
                    ArgumentCaptor.forClass(StockBatchConsumption.class);
            verify(consumptionMapper).insert(captor.capture());
            StockBatchConsumption back = captor.getValue();
            assertThat(back.getDelta()).isEqualByComparingTo("2.7");
            assertThat(back.getBeforeQty()).isEqualByComparingTo("57.3");
            assertThat(back.getAfterQty()).isEqualByComparingTo("60"); // ← 派工前逐值相同
            // 回补行**逐值对称**：两个米数取相反数（整单净额归零 ⇒ 作废不冒功），均价原样搬运
            assertThat(back.getFormulaMeters()).isEqualByComparingTo("-2.7");
            assertThat(back.getPlannedMeters()).isEqualByComparingTo("-2.7");
            assertThat(back.getUnitCost()).isEqualByComparingTo("12.5");
            assertThat(back.getSavedMeters()).isEqualByComparingTo("0");
            assertThat(back.getReason())
                    .isEqualTo(StockBatchConsumptionService.REASON_PROCESSING_ORDER_CANCELLED);
            assertThat(back.getOrderItemId()).isEqualTo("item-1");
        }

        @Test
        @DisplayName("reverse 幂等可重跑：已回补过的行跳过，第二遍返回 0 且不再插入")
        void reverseIsIdempotent() {
            StockBatchConsumption consumed = consumption(77L, "PC-1", 1L, "item-1",
                    "-2.7", "60", "57.3", StockBatchConsumptionService.REASON_PROCESSING_ORDER);
            StockBatchConsumption already = consumption(77L, "PC-1", 2L, "item-1",
                    "2.7", "57.3", "60", StockBatchConsumptionService.REASON_PROCESSING_ORDER_CANCELLED);
            // V191 / issue #7647 起 reverse 走**净额口径**：一次查出该单全部耗料族行（含已回补行），
            // 净额 = 0 ⇒ 零写入。「重跑幂等」的判据未变，只是不再靠「两次查询 + 去重表」。
            when(consumptionMapper.selectList(any())).thenReturn(List.of(consumed, already));
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "0"); // 已回补 ⇒ 净额 0 ⇒ 余量回到 60

            assertThat(service.reverse(TENANT, "JG-1", "ORD-1", "重跑")).isZero();
            verify(consumptionMapper, never()).insert(any(StockBatchConsumption.class));
        }

        private OrderItem item(String id, boolean consumed) {
            return OrderItem.builder().id(id).tenantId(TENANT).productName("布艺遮光帘A")
                    .materialConsumedAt(consumed ? OffsetDateTime.now() : null).build();
        }

        @Test
        @DisplayName("issue #10469：已裁剪行不回补（即使加工单取消）；停止生产路径不登记报废原料")
        void reverseSkipsConsumedRowWithoutScrap() {
            StockBatchConsumption consumed = consumption(77L, "PC-1", 1L, "item-1",
                    "-2.7", "60", "57.3", StockBatchConsumptionService.REASON_PROCESSING_ORDER);
            when(consumptionMapper.selectList(any())).thenReturn(List.of(consumed));
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "-2.7");
            when(orderItemMapper.selectList(any())).thenReturn(List.of(item("item-1", true)));
            org.springframework.test.util.ReflectionTestUtils.setField(service, "orderItemMapper", orderItemMapper);
            org.springframework.test.util.ReflectionTestUtils.setField(
                    service, "rawMaterialScrapService", rawMaterialScrapService);

            int rows = service.reverse(TENANT, "JG-1", "ORD-1", "停止生产");

            assertThat(rows).isZero();
            verify(consumptionMapper, never()).insert(any(StockBatchConsumption.class));
            verifyNoInteractions(rawMaterialScrapService);
        }

        @Test
        @DisplayName("issue #10469：订单终止时已裁剪行不回补，并登记报废原料（净消耗米数）")
        void reverseForTerminationRecordsScrap() {
            StockBatchConsumption consumed = consumption(77L, "PC-1", 1L, "item-1",
                    "-2.7", "60", "57.3", StockBatchConsumptionService.REASON_PROCESSING_ORDER);
            when(consumptionMapper.selectList(any())).thenReturn(List.of(consumed));
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "-2.7");
            when(orderItemMapper.selectList(any())).thenReturn(List.of(item("item-1", true)));
            org.springframework.test.util.ReflectionTestUtils.setField(service, "orderItemMapper", orderItemMapper);
            org.springframework.test.util.ReflectionTestUtils.setField(
                    service, "rawMaterialScrapService", rawMaterialScrapService);

            int rows = service.reverseForTermination(TENANT, "JG-1", "ORD-1", "订单作废");

            assertThat(rows).isZero();
            verify(consumptionMapper, never()).insert(any(StockBatchConsumption.class));
            verify(rawMaterialScrapService).recordIfAbsent(eq(TENANT), eq("ORD-1"), eq("JG-1"),
                    eq("item-1"), any(StockBatch.class), eq(new BigDecimal("2.7")),
                    eq("布艺遮光帘A"), anyString());
        }

        @Test
        @DisplayName("issue #10469：混合单里未裁剪行仍按原口径回补，已裁剪行只登记报废原料")
        void reverseForTerminationRestoresOnlyUnconsumedRows() {
            StockBatchConsumption cut = consumption(77L, "PC-1", 1L, "item-1",
                    "-2.7", "60", "57.3", StockBatchConsumptionService.REASON_PROCESSING_ORDER);
            StockBatchConsumption uncut = consumption(78L, "PC-2", 2L, "item-2",
                    "-3.5", "60", "56.5", StockBatchConsumptionService.REASON_PROCESSING_ORDER);
            when(consumptionMapper.selectList(any())).thenReturn(List.of(cut, uncut));
            stubBatches(batch(77L, "PC-1", "60"), batch(78L, "PC-2", "60"));
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of(
                    delta(77L, "-2.7"), delta(78L, "-3.5")));
            when(orderItemMapper.selectList(any())).thenReturn(List.of(item("item-1", true), item("item-2", false)));
            org.springframework.test.util.ReflectionTestUtils.setField(service, "orderItemMapper", orderItemMapper);
            org.springframework.test.util.ReflectionTestUtils.setField(
                    service, "rawMaterialScrapService", rawMaterialScrapService);

            int rows = service.reverseForTermination(TENANT, "JG-1", "ORD-1", "订单作废");

            assertThat(rows).isEqualTo(1);
            ArgumentCaptor<StockBatchConsumption> captor = ArgumentCaptor.forClass(StockBatchConsumption.class);
            verify(consumptionMapper).insert(captor.capture());
            assertThat(captor.getValue().getBatchId()).isEqualTo(78L);
            assertThat(captor.getValue().getDelta()).isEqualByComparingTo("3.5");
            verify(rawMaterialScrapService).recordIfAbsent(eq(TENANT), eq("ORD-1"), eq("JG-1"),
                    eq("item-1"), any(StockBatch.class), eq(new BigDecimal("2.7")),
                    eq("布艺遮光帘A"), anyString());
        }

        private StockBatchConsumptionMapper.BatchDeltaSum delta(long batchId, String deltaSum) {
            StockBatchConsumptionMapper.BatchDeltaSum sum = new StockBatchConsumptionMapper.BatchDeltaSum();
            sum.setBatchId(batchId);
            sum.setDeltaSum(new BigDecimal(deltaSum));
            return sum;
        }

        @Test
        @DisplayName("reverse：该单没有批次扣减 ⇒ 0 行（不写空账）")
        void reverseWithoutRowsIsNoop() {
            when(consumptionMapper.selectList(any())).thenReturn(List.of());
            assertThat(service.reverse(TENANT, "JG-1", "ORD-1", "作废")).isZero();
            verify(consumptionMapper, never()).insert(any(StockBatchConsumption.class));
        }
    }

    // ── 读面：余量 / 分布 / 对账 / 候选 ──────────────────────────────────────

    @Nested
    @DisplayName("读面")
    class ReadFaces {

        @Test
        @DisplayName("余量派生：remaining = 入库量 + Σdelta（60 − 2.7 = 57.3）；onlyAvailable 过滤用尽批次")
        void remainingIsDerived() {
            stubBatches(batch(77L, "PC-1", "60"), batch(78L, "PC-2", "0.5"));
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenAnswer(inv -> {
                StockBatchConsumptionMapper.BatchDeltaSum a = new StockBatchConsumptionMapper.BatchDeltaSum();
                a.setBatchId(77L);
                a.setDeltaSum(new BigDecimal("-2.7"));
                StockBatchConsumptionMapper.BatchDeltaSum b = new StockBatchConsumptionMapper.BatchDeltaSum();
                b.setBatchId(78L);
                b.setDeltaSum(new BigDecimal("-0.5"));
                return List.of(a, b);
            });

            var all = service.remaining(TENANT, PRODUCT_ID, SKU_ID, false);
            assertThat(all).hasSize(2);
            assertThat(all.get(0).inboundMeters()).isEqualByComparingTo("60");
            assertThat(all.get(0).consumedMeters()).isEqualByComparingTo("2.7");
            assertThat(all.get(0).remainingMeters()).isEqualByComparingTo("57.3");
            assertThat(all.get(1).remainingMeters()).isEqualByComparingTo("0");

            assertThat(service.remaining(TENANT, PRODUCT_ID, SKU_ID, true)).hasSize(1);
        }

        @Test
        @DisplayName("🔴 分页读面（#7604）：服务端分页（selectPage，不是 selectList 再切片）+ 余量口径与 remaining() 同一个派生点")
        void remainingPageIsServerSidePagedAndSharesDerivation() {
            // 见证批次：入库 67、已消耗 20 ⇒ 服务端余量 46.5（本用例把 67−20 的 47 做成"另一种算法"的反面）
            StockBatch witness = batch(77L, "PC-20261001-0001", "67.0");
            witness.setReceivedDate(LocalDate.of(2026, 10, 1));
            witness.setDyeLot("G-77");
            Page<StockBatch> pageResult = new Page<>(2, 1);
            pageResult.setRecords(List.of(witness));
            pageResult.setTotal(5);
            when(stockBatchMapper.selectPage(any(), any())).thenReturn(pageResult);
            StockBatchConsumptionMapper.BatchDeltaSum sum =
                    new StockBatchConsumptionMapper.BatchDeltaSum();
            sum.setBatchId(77L);
            sum.setDeltaSum(new BigDecimal("-20.5"));
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of(sum));

            PageResponse<BatchStockViews.BatchRemaining> result =
                    service.remainingPage(TENANT, null, null, "  PC-20261001  ", 2, 1);

            assertThat(result.getTotal()).isEqualTo(5);
            assertThat(result.getPage()).isEqualTo(2);
            assertThat(result.getSize()).isEqualTo(1);
            assertThat(result.getItems()).hasSize(1);
            BatchStockViews.BatchRemaining row = result.getItems().get(0);
            assertThat(row.inboundMeters()).isEqualByComparingTo("67");
            assertThat(row.consumedMeters()).isEqualByComparingTo("20.5");
            // 派生 = 入库 + Σdelta（67 − 20.5 = 46.5）—— 与 remaining() 同一个 toRemaining()
            assertThat(row.remainingMeters()).isEqualByComparingTo("46.5");
            assertThat(row.remainingMeters()).isNotEqualByComparingTo("47");

            // 服务端分页：只读**一页**（selectList = 拉全量再内存切片 ⇒ 本断言红）
            verify(stockBatchMapper, never()).selectList(any());
            @SuppressWarnings("unchecked")
            ArgumentCaptor<LambdaQueryWrapper<StockBatch>> captor =
                    ArgumentCaptor.forClass(LambdaQueryWrapper.class);
            verify(stockBatchMapper).selectPage(any(), captor.capture());
            // lambda 列名解析需要一个暖好的 TableInfo（真实运行时由 Mapper 扫描完成）
            TableInfoHelper.initTableInfo(
                    new MapperBuilderAssistant(new MybatisConfiguration(), ""), StockBatch.class);
            String sql = captor.getValue().getSqlSegment();
            assertThat(sql).as("浏览序 = 收货日期倒序、id 倒序，且未记收货日期的排最后（PG 的 DESC 会把 NULL 排最前）")
                    .contains("received_date IS NULL").contains("received_date DESC").contains("id DESC");
            assertThat(sql).as("keyword 是服务端 LIKE（批号 / 缸号 / 入库单 / 货号）")
                    .contains("batch_no LIKE").contains("dye_lot LIKE").contains("inbound_no LIKE");
        }

        @Test
        @DisplayName("分布四档逐值可比：≤0.2 / 0.2~0.5 / 0.5~1 / >1（含负余量归入 ≤0.2 档）")
        void distributionBucketsAreExact() {
            stubBatches(batch(1L, "B1", "0.2"), batch(2L, "B2", "0.1"), batch(3L, "B3", "-0.5"),
                    batch(4L, "B4", "0.5"), batch(5L, "B5", "1"), batch(6L, "B6", "1.1"));
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());

            BatchStockViews.Distribution distribution = service.distribution(TENANT, PRODUCT_ID);

            assertThat(distribution.totalBatches()).isEqualTo(6);
            assertThat(distribution.buckets()).extracting(BatchStockViews.Bucket::key)
                    .containsExactly("le_0_2", "b0_2_0_5", "b0_5_1", "gt_1");
            assertThat(distribution.buckets()).extracting(BatchStockViews.Bucket::batchCount)
                    .containsExactly(3, 1, 1, 1); // 0.2 / 0.1 / −0.5 ⇒ ≤0.2；0.5 ⇒ 第二档；1 ⇒ 第三档；1.1 ⇒ 第四档
            assertThat(distribution.buckets().get(0).share()).isEqualByComparingTo("0.5");
            assertThat(distribution.buckets().get(1).share()).isEqualByComparingTo("0.1667");
        }

        @Test
        @DisplayName("空仓 ⇒ 四档恒在且全 0（前端不必猜「没有这一档」是 0 还是缺数据）")
        void distributionOnEmptyTenant() {
            stubBatches();
            BatchStockViews.Distribution distribution = service.distribution(TENANT, null);
            assertThat(distribution.totalBatches()).isZero();
            assertThat(distribution.buckets()).hasSize(4);
            assertThat(distribution.buckets()).allSatisfy(b -> {
                assertThat(b.batchCount()).isZero();
                assertThat(b.share()).isEqualByComparingTo("0");
            });
        }

        @Test
        @DisplayName("对账：已售未派场景 ⇒ 差额 = 已扣未派米数，且恒等式成立（批次入 60 / 卖 2.7 / 未派工）")
        void reconcileExplainsSoldButNotDispatched() {
            stubBatches(batch(77L, "PC-1", "60"));
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());
            when(consumptionMapper.sumDeltaBySku(eq(TENANT))).thenReturn(List.of());
            when(stockLedgerMapper.sumBySku(eq(TENANT))).thenReturn(List.of(
                    ledgerSum(SKU_ID, "2.7", "0", "57.3"))); // 入库 +60 与销售 −2.7 的净额
            when(productSkuMapper.selectList(any())).thenReturn(List.of(sku("57.3")));

            BatchStockViews.Reconcile reconcile = service.reconcile(TENANT, PRODUCT_ID, SKU_ID);

            assertThat(reconcile.rows()).hasSize(1);
            BatchStockViews.ReconcileRow row = reconcile.rows().get(0);
            assertThat(row.batchRemaining()).isEqualByComparingTo("60");
            assertThat(row.skuStock()).isEqualByComparingTo("57.3");
            assertThat(row.diff()).isEqualByComparingTo("2.7");           // 已售未派
            assertThat(row.dispatchedMeters()).isEqualByComparingTo("0");
            assertThat(row.soldDeductedMeters()).isEqualByComparingTo("2.7");
            assertThat(row.unbatchedMeters()).isEqualByComparingTo("0");
            assertThat(row.explainedDiff()).isEqualByComparingTo("2.7");
            assertThat(row.reconciled()).as("差额必须可解释：diff == explained − unbatched").isTrue();
            assertThat(reconcile.unreconciledCount()).isZero();
        }

        @Test
        @DisplayName("对账：派工之后差额归零（实物账追上销售账）")
        void reconcileAfterDispatchIsZero() {
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "-2.7");
            when(consumptionMapper.sumDeltaBySku(eq(TENANT))).thenReturn(List.of(skuDelta(SKU_ID, "-2.7")));
            when(stockLedgerMapper.sumBySku(eq(TENANT))).thenReturn(List.of(
                    ledgerSum(SKU_ID, "2.7", "0", "57.3")));
            when(productSkuMapper.selectList(any())).thenReturn(List.of(sku("57.3")));

            BatchStockViews.ReconcileRow row = service.reconcile(TENANT, PRODUCT_ID, SKU_ID).rows().get(0);

            assertThat(row.batchRemaining()).isEqualByComparingTo("57.3");
            assertThat(row.dispatchedMeters()).isEqualByComparingTo("2.7");
            assertThat(row.diff()).isEqualByComparingTo("0");
            assertThat(row.explainedDiff()).isEqualByComparingTo("0");
            assertThat(row.reconciled()).isTrue();
        }

        @Test
        @DisplayName("对账：退货回补（aftersales）造成的差额也如实反映，不静默")
        void reconcileShowsOtherLedgerDelta() {
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "-2.7");
            when(consumptionMapper.sumDeltaBySku(eq(TENANT))).thenReturn(List.of(skuDelta(SKU_ID, "-2.7")));
            // 入库 +60、销售 −2.7、退货回补 +2.7 ⇒ 净额 60
            when(stockLedgerMapper.sumBySku(eq(TENANT))).thenReturn(List.of(
                    ledgerSum(SKU_ID, "2.7", "2.7", "60")));
            when(productSkuMapper.selectList(any())).thenReturn(List.of(sku("60")));

            BatchStockViews.ReconcileRow row = service.reconcile(TENANT, PRODUCT_ID, SKU_ID).rows().get(0);

            assertThat(row.otherLedgerDeltaMeters()).isEqualByComparingTo("2.7");
            // 批次账 57.3 vs SKU 账 60 ⇒ 差额 −2.7 = **退货回补没回批次**（实物还在批次账上被扣着）
            assertThat(row.diff()).isEqualByComparingTo("-2.7");
            assertThat(row.explainedDiff()).isEqualByComparingTo("-2.7");
            assertThat(row.reconciled()).isTrue();
        }

        @Test
        @DisplayName("对账不平也能读出来（reconciled=false + unreconciledCount）—— 差额不得静默")
        void reconcileFlagsUnbalancedLedger() {
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "-2.7");
            when(consumptionMapper.sumDeltaBySku(eq(TENANT))).thenReturn(List.of(skuDelta(SKU_ID, "-2.7")));
            // 台账净额与库存对不上（模拟「有变更没落台账」）：库存 57.3 而台账总变化只有 50
            when(stockLedgerMapper.sumBySku(eq(TENANT))).thenReturn(List.of(
                    ledgerSum(SKU_ID, "2.7", "0", "50")));
            when(productSkuMapper.selectList(any())).thenReturn(List.of(sku("57.3")));

            BatchStockViews.Reconcile reconcile = service.reconcile(TENANT, PRODUCT_ID, SKU_ID);

            assertThat(reconcile.rows().get(0).reconciled())
                    .as("恒等式不成立必须判 false（红证：把 reconciled 恒置 true ⇒ 本断言红）").isFalse();
            assertThat(reconcile.unreconciledCount()).isEqualTo(1);
        }

        @Test
        @DisplayName("🔴 对账可拆（V119）：差额拆成「已售未派」+「排料节省」两项且分别可读，拆开后仍平")
        void reconcileSplitsSoldUnbatchedAndPlanSaved() {
            // 批次入 60；卖 6（销售账扣了 6）；派工按排料结果只扣 3 ⇒ 差额 3 应读作**排料节省**
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "-3");
            when(consumptionMapper.sumDeltaBySku(eq(TENANT))).thenReturn(List.of(
                    skuDelta(SKU_ID, "-3", "6")));
            when(stockLedgerMapper.sumBySku(eq(TENANT))).thenReturn(List.of(
                    ledgerSum(SKU_ID, "6", "0", "54")));
            when(productSkuMapper.selectList(any())).thenReturn(List.of(sku("54")));

            BatchStockViews.Reconcile reconcile = service.reconcile(TENANT, PRODUCT_ID, SKU_ID);

            BatchStockViews.ReconcileRow row = reconcile.rows().get(0);
            assertThat(row.batchRemaining()).isEqualByComparingTo("57");   // 60 − 3（排料口径）
            assertThat(row.skuStock()).isEqualByComparingTo("54");         // 60 − 6（公式口径）
            assertThat(row.diff()).isEqualByComparingTo("3");
            assertThat(row.planSavedMeters()).as("🔴 第 2 项：排料节省 = Σ公式 6 − Σ派工扣减 3")
                    .isEqualByComparingTo("3");
            assertThat(row.soldUnbatchedMeters()).as("第 1 项：已售未派 = 0（6 都派了、只是少扣 3）")
                    .isEqualByComparingTo("0");
            assertThat(row.explainedDiff()).isEqualByComparingTo("3");
            assertThat(row.reconciled()).as("拆成两项后恒等式仍成立（不是把一项挪到另一项）").isTrue();
            assertThat(reconcile.totalSavedMeters()).isEqualByComparingTo("3");
            assertThat(reconcile.totalFormulaMeters()).isEqualByComparingTo("6");
            assertThat(reconcile.totalPlannedMeters()).isEqualByComparingTo("3");
        }

        @Test
        @DisplayName("🔴 两项并存且仍平：已售未派 2 + 排料节省 3 = 差额 5（不许一项冒充另一项）")
        void reconcileReadsBothItemsSeparately() {
            // 批次入 60；卖 10（销售账扣 10，其中只派了 5）；派工 5 的公式口径是 8、排料后 5
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "-5");
            when(consumptionMapper.sumDeltaBySku(eq(TENANT))).thenReturn(List.of(
                    skuDelta(SKU_ID, "-5", "8")));
            when(stockLedgerMapper.sumBySku(eq(TENANT))).thenReturn(List.of(
                    ledgerSum(SKU_ID, "10", "0", "50")));
            when(productSkuMapper.selectList(any())).thenReturn(List.of(sku("50")));

            BatchStockViews.ReconcileRow row =
                    service.reconcile(TENANT, PRODUCT_ID, SKU_ID).rows().get(0);

            assertThat(row.diff()).isEqualByComparingTo("5");
            assertThat(row.planSavedMeters()).isEqualByComparingTo("3");   // 8 − 5
            assertThat(row.soldUnbatchedMeters()).isEqualByComparingTo("2"); // 10 − 8
            assertThat(row.explainedDiff()).isEqualByComparingTo("5");
            assertThat(row.reconciled()).isTrue();
        }

        @Test
        @DisplayName("历史行（formula ≡ −delta，无排料）⇒ 排料节省腿恒为 0，差额全部归「已售未派」（不冒功）")
        void historicalRowsHaveNoPlanSaving() {
            stubBatches(batch(77L, "PC-1", "60"));
            stubConsumed(77L, "-2.7");
            when(consumptionMapper.sumDeltaBySku(eq(TENANT))).thenReturn(List.of(
                    skuDelta(SKU_ID, "-2.7", "2.7")));
            when(stockLedgerMapper.sumBySku(eq(TENANT))).thenReturn(List.of(
                    ledgerSum(SKU_ID, "5.4", "0", "54.6")));
            when(productSkuMapper.selectList(any())).thenReturn(List.of(sku("54.6")));

            BatchStockViews.ReconcileRow row =
                    service.reconcile(TENANT, PRODUCT_ID, SKU_ID).rows().get(0);

            assertThat(row.planSavedMeters()).isEqualByComparingTo("0");
            assertThat(row.soldUnbatchedMeters()).isEqualByComparingTo("2.7");
            assertThat(row.diff()).isEqualByComparingTo("2.7");
            assertThat(row.reconciled()).isTrue();
        }

        @Test
        @DisplayName("候选批次：建议值 = 入库日期先进先出且余量够的那一个（朴素口径，非 best-fit）")
        void candidatesSuggestFifoEnoughBatch() {
            StockBatch first = batch(1L, "PC-OLD", "0.5");
            first.setReceivedDate(LocalDate.of(2026, 8, 1));
            StockBatch second = batch(2L, "PC-NEW", "30");
            second.setReceivedDate(LocalDate.of(2026, 9, 1));
            stubBatches(first, second);
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());

            BatchStockViews.Candidates candidates = service.candidates(TENANT, PRODUCT_ID, SKU_ID,
                    new BigDecimal("2.7"));

            assertThat(candidates.suggestionRule())
                    .isEqualTo(StockBatchConsumptionService.SUGGESTION_RULE_FIFO);
            assertThat(candidates.suggestedBatchNo()).as("第一个够用的批次（先进先出）").isEqualTo("PC-NEW");
            assertThat(candidates.candidates()).extracting(BatchStockViews.Candidate::enough)
                    .containsExactly(false, true);
            assertThat(candidates.candidates()).extracting(BatchStockViews.Candidate::suggested)
                    .containsExactly(false, true);
        }

        @Test
        @DisplayName("工人端指派读面：同一行扣减 + 回补 ⇒ 取净额；净额 0 的行不出现")
        void workerAssignmentsAreNetted() {
            when(consumptionMapper.selectList(any())).thenReturn(List.of(
                    consumption(77L, "PC-1", 1L, "item-1", "-2.7", "60", "57.3",
                            StockBatchConsumptionService.REASON_PROCESSING_ORDER),
                    consumption(78L, "PC-2", 2L, "item-2", "-2.7", "60", "57.3",
                            StockBatchConsumptionService.REASON_PROCESSING_ORDER),
                    consumption(78L, "PC-2", 3L, "item-2", "2.7", "57.3", "60",
                            StockBatchConsumptionService.REASON_PROCESSING_ORDER_CANCELLED)));

            var assignments = service.assignmentsOf(TENANT, "JG-1");

            assertThat(assignments).containsOnlyKeys("item-1");
            assertThat(assignments.get("item-1").batchNo()).isEqualTo("PC-1");
            assertThat(assignments.get("item-1").meters()).isEqualByComparingTo("2.7");
        }
    }

    @Nested
    @DisplayName("指派策略 —— best-fit vs FIFO（issue #5167）")
    class AssignmentRule {

        /**
         * **判别性夹具**（两策略结论必然相反）：{@code PC-EARLY} 先入库但余量 30.0、
         * {@code PC-LATE} 后入库但余量正好 3.0（= 需求）⇒ FIFO 挑 EARLY、best-fit 挑 LATE。
         * 若两策略都挑同一个，下面的断言会因 {@code isNotEqualTo} 变红（判据不可判别 = 没测到东西）。
         */
        private void stubTwoBatchesWhereRulesDisagree() {
            StockBatch early = batch(2L, "PC-EARLY", "30");
            early.setReceivedDate(LocalDate.of(2026, 8, 1));
            StockBatch late = batch(1L, "PC-LATE", "3");
            late.setReceivedDate(LocalDate.of(2026, 9, 1));
            // 列表顺序 = 入库日期序（真库的 ORDER BY received_date, id 就是这么给的）
            stubBatches(early, late);
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());
        }

        @Test
        @DisplayName("🔴 判据1 默认不变：不传规则 / 传空 / 显式 fifo ⇒ 候选与建议值**逐值相同**")
        void defaultRuleIsFifoAndIdenticalToExplicitFifo() {
            stubTwoBatchesWhereRulesDisagree();
            BigDecimal need = new BigDecimal("3");

            BatchStockViews.Candidates defaulted = service.candidates(TENANT, PRODUCT_ID, SKU_ID, need);
            BatchStockViews.Candidates blank =
                    service.candidates(TENANT, PRODUCT_ID, SKU_ID, need, "   ");
            BatchStockViews.Candidates explicit =
                    service.candidates(TENANT, PRODUCT_ID, SKU_ID, need, "fifo");

            assertThat(explicit.suggestionRule())
                    .as("口径可判别：读面回当前生效的规则").isEqualTo("FIFO_RECEIVED_DATE");
            assertThat(explicit.suggestedBatchNo()).as("FIFO = 先入库且够用者").isEqualTo("PC-EARLY");
            assertThat(explicit.candidates()).extracting(BatchStockViews.Candidate::batchNo)
                    .containsExactly("PC-EARLY", "PC-LATE");
            // 判据 1 本体：缺省 = fifo **逐值**（含建议值、候选顺序、enough/suggested 标记、米数）
            // 红证：把 normalizeAssignmentRule 的缺省改成 best_fit ⇒ 这里立刻变红（PC-LATE ≠ PC-EARLY）
            assertThat(defaulted).usingRecursiveComparison().isEqualTo(explicit);
            assertThat(blank).usingRecursiveComparison().isEqualTo(explicit);
        }

        @Test
        @DisplayName("🔴 判据2 best-fit 生效且可判别：同一夹具下 FIFO 挑 PC-EARLY、best_fit 挑 PC-LATE")
        void bestFitPicksTheTightestFitBatch() {
            stubTwoBatchesWhereRulesDisagree();
            BigDecimal need = new BigDecimal("3");

            BatchStockViews.Candidates fifo =
                    service.candidates(TENANT, PRODUCT_ID, SKU_ID, need, "fifo");
            BatchStockViews.Candidates bestFit =
                    service.candidates(TENANT, PRODUCT_ID, SKU_ID, need, "best_fit");

            assertThat(fifo.suggestedBatchNo()).as("FIFO = 先入库者（余量 30 的那批）")
                    .isEqualTo("PC-EARLY");
            assertThat(bestFit.suggestedBatchNo()).as("🔴 best-fit = 余量最接近需求者（3.0 用尽）")
                    .isEqualTo("PC-LATE");
            assertThat(bestFit.suggestionRule())
                    .as("口径可判别：best-fit 回自己的规则名，不冒充 FIFO")
                    .isEqualTo(StockBatchConsumptionService.SUGGESTION_RULE_BEST_FIT);
            assertThat(bestFit.suggestedBatchNo()).as("两策略必须结论相反，否则本判据不可判别")
                    .isNotEqualTo(fifo.suggestedBatchNo());
            // 规则只改**建议值**，不改候选集合与顺序（「不得漏候选」是结构性的）
            assertThat(bestFit.candidates()).extracting(BatchStockViews.Candidate::batchNo)
                    .containsExactly("PC-EARLY", "PC-LATE");
            assertThat(bestFit.candidates()).extracting(BatchStockViews.Candidate::suggested)
                    .containsExactly(false, true);
            assertThat(bestFit.candidates()).extracting(BatchStockViews.Candidate::enough)
                    .containsExactly(true, true);
            assertThat(bestFit.requiredMeters()).isEqualByComparingTo(fifo.requiredMeters());
        }

        @Test
        @DisplayName("best-fit 平局裁决：余量相同 ⇒ 先入库者（不引入第二个排序键）")
        void bestFitTiesBreakByFifoOrder() {
            StockBatch early = batch(2L, "PC-EARLY", "3");
            early.setReceivedDate(LocalDate.of(2026, 8, 1));
            StockBatch late = batch(1L, "PC-LATE", "3");
            late.setReceivedDate(LocalDate.of(2026, 9, 1));
            stubBatches(early, late);
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());

            BatchStockViews.Candidates bestFit = service.candidates(TENANT, PRODUCT_ID, SKU_ID,
                    new BigDecimal("3"), "best_fit");

            assertThat(bestFit.suggestedBatchNo()).as("余量打平 ⇒ 入库日期早者（裁决确定、可复算）")
                    .isEqualTo("PC-EARLY");
            // 让「平局」是真平局：两批余量逐值相同
            assertThat(bestFit.candidates()).extracting(BatchStockViews.Candidate::remainingMeters)
                    .allSatisfy(r -> assertThat(r).isEqualByComparingTo("3"));
        }

        @Test
        @DisplayName("🔴 判据3 不倒退：无可满足批次 ⇒ 两策略**同**结论（无建议 + 候选列表完整）")
        void noSatisfiableBatchIsTheSameUnderBothRules() {
            stubTwoBatchesWhereRulesDisagree();
            BigDecimal tooMuch = new BigDecimal("100");

            BatchStockViews.Candidates fifo =
                    service.candidates(TENANT, PRODUCT_ID, SKU_ID, tooMuch, "fifo");
            BatchStockViews.Candidates bestFit =
                    service.candidates(TENANT, PRODUCT_ID, SKU_ID, tooMuch, "best_fit");

            assertThat(fifo.suggestedBatchNo()).as("无建议（不是「挑个最大的」）").isNull();
            assertThat(bestFit.suggestedBatchNo()).as("best-fit 同样无建议").isNull();
            assertThat(bestFit.candidates()).as("候选列表完整：两批都在，一个都不许因策略不同被丢掉")
                    .extracting(BatchStockViews.Candidate::batchNo)
                    .containsExactly("PC-EARLY", "PC-LATE");
            assertThat(bestFit.candidates()).extracting(BatchStockViews.Candidate::enough)
                    .containsExactly(false, false);
            assertThat(bestFit.candidates()).extracting(BatchStockViews.Candidate::suggested)
                    .containsExactly(false, false);
            // 候选集合逐值相同（只是 suggestionRule 不同 —— 那是口径回显，不是结论差异）
            assertThat(bestFit.candidates())
                    .usingRecursiveComparison().isEqualTo(fifo.candidates());
        }

        @Test
        @DisplayName("🔴 判据4 非法规则值 ⇒ 显式拒绝（绝不静默回落 fifo）")
        void unknownRuleIsRejectedExplicitly() {
            stubTwoBatchesWhereRulesDisagree();

            BusinessException failure = catchThrowableOfType(
                    () -> service.candidates(TENANT, PRODUCT_ID, SKU_ID, new BigDecimal("3"), "bestfit"),
                    BusinessException.class);

            assertThat(failure).as("未知取值必须抛错，而不是当成缺省继续给建议").isNotNull();
            assertThat(failure.getCode()).isEqualTo("ASSIGNMENT_RULE_UNKNOWN");
            assertThat(failure.getSuggestion()).as("可行动：把可选值原样告诉调用方")
                    .contains("fifo").contains("best_fit");
            // 归一化函数的取值面（纯函数，直接判；红证 = 去掉 default 分支的 throw ⇒ 立刻变红）
            assertThat(StockBatchConsumptionService.normalizeAssignmentRule(null)).isEqualTo("fifo");
            assertThat(StockBatchConsumptionService.normalizeAssignmentRule("  ")).isEqualTo("fifo");
            assertThat(StockBatchConsumptionService.normalizeAssignmentRule("FIFO")).isEqualTo("fifo");
            assertThat(StockBatchConsumptionService.normalizeAssignmentRule(" best-fit "))
                    .isEqualTo("best_fit");
            assertThat(StockBatchConsumptionService.normalizeAssignmentRule("best_fit"))
                    .isEqualTo("best_fit");
            for (String bad : List.of("bestfit", "best fit", "fifo,best_fit", "1", "自动")) {
                assertThat(catchThrowableOfType(
                        () -> StockBatchConsumptionService.normalizeAssignmentRule(bad),
                        BusinessException.class))
                        .as("非法值 %s 必须显式拒绝", bad).isNotNull();
            }
        }

        @Test
        @DisplayName("自动指派（生成加工单）：建议值按 skuCode 过滤，跨 SKU 的批次不得被挑中")
        void autoAssignSuggestionFiltersBySkuCode() {
            StockBatch early = batch(2L, "PC-EARLY", "30");
            early.setReceivedDate(LocalDate.of(2026, 8, 1));
            StockBatch late = batch(1L, "PC-LATE", "3");
            late.setReceivedDate(LocalDate.of(2026, 9, 1));
            StockBatch otherSku = batch(3L, "PC-OTHER-SKU", "3");
            otherSku.setSkuCode("SKU-B");   // 同商品、不同颜色/门幅 ⇒ 不得被挑中
            otherSku.setReceivedDate(LocalDate.of(2026, 9, 2));
            stubBatches(early, late, otherSku);
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());

            assertThat(service.suggestedBatchNo(TENANT, PRODUCT_ID, "SKU-A", new BigDecimal("3"),
                    "best_fit")).as("best-fit 在 SKU-A 里挑余量最接近需求者（PC-OTHER-SKU 不算）")
                    .isEqualTo("PC-LATE");
            assertThat(service.suggestedBatchNo(TENANT, PRODUCT_ID, "SKU-A", new BigDecimal("3"),
                    "fifo")).as("fifo 在 SKU-A 里挑先入库者").isEqualTo("PC-EARLY");
            assertThat(service.suggestedBatchNo(TENANT, PRODUCT_ID, "SKU-A", new BigDecimal("100"),
                    "best_fit")).as("无候选满足 ⇒ null（调用方 fail-closed，不静默跳过）").isNull();
        }

        @Test
        @DisplayName("🔴 判据6 策略只换批次、不换米数口径：两规则选出的批次上 planned/formula 逐值相同")
        void ruleOnlyChangesTheBatchNotTheMeters() {
            StockBatch early = batch(2L, "PC-EARLY", "30");
            early.setReceivedDate(LocalDate.of(2026, 8, 1));
            StockBatch late = batch(1L, "PC-LATE", "4");
            late.setReceivedDate(LocalDate.of(2026, 9, 1));
            stubBatches(early, late);
            stubConsumed(2L, "0");
            stubConsumed(1L, "0");
            stubHemMargin("0.3");
            stubDoorWidth("2.8米");   // 两扇矮窗（各占 1.4）正好并排 ⇒ 各领 1.5 米（不是 3 米）

            String viaFifo = service.candidates(TENANT, PRODUCT_ID, SKU_ID, new BigDecimal("3"),
                    "fifo").suggestedBatchNo();
            String viaBestFit = service.candidates(TENANT, PRODUCT_ID, SKU_ID, new BigDecimal("3"),
                    "best_fit").suggestedBatchNo();
            var planFifo = service.plan(TENANT, List.of(fixedHeight("i-1", viaFifo, "3", "1.1"),
                    fixedHeight("i-2", viaFifo, "3", "1.1")));
            var planBestFit = service.plan(TENANT, List.of(fixedHeight("i-1", viaBestFit, "3", "1.1"),
                    fixedHeight("i-2", viaBestFit, "3", "1.1")));

            assertThat(viaFifo).isEqualTo("PC-EARLY");
            assertThat(viaBestFit).isEqualTo("PC-LATE");
            assertThat(planBestFit).extracting(StockBatchConsumptionService.Deduction::batchNo)
                    .as("落账批次 = 规则选出的那个").containsExactly("PC-LATE", "PC-LATE");
            // 米数口径与规则无关：逐行两个米数逐值相同（排料口径 = 1.5、公式口径 = 3.0）
            assertThat(planBestFit).extracting(StockBatchConsumptionService.Deduction::plannedMeters)
                    .usingRecursiveComparison()
                    .isEqualTo(planFifo.stream()
                            .map(StockBatchConsumptionService.Deduction::plannedMeters).toList());
            assertThat(planBestFit).extracting(StockBatchConsumptionService.Deduction::formulaMeters)
                    .usingRecursiveComparison()
                    .isEqualTo(planFifo.stream()
                            .map(StockBatchConsumptionService.Deduction::formulaMeters).toList());
            assertThat(planBestFit).extracting(StockBatchConsumptionService.Deduction::plannedMeters)
                    .as("🔴 扣减仍按**排料结果**（#5158 口径不得因换规则而回退到公式米数）")
                    .allSatisfy(m -> assertThat(m).isEqualByComparingTo("1.5"));
            assertThat(planBestFit).extracting(StockBatchConsumptionService.Deduction::formulaMeters)
                    .allSatisfy(m -> assertThat(m).isEqualByComparingTo("3"));
        }
    }

    private StockLedgerMapper.SkuLedgerSum ledgerSum(Long skuId, String sold, String other, String total) {
        StockLedgerMapper.SkuLedgerSum sum = new StockLedgerMapper.SkuLedgerSum();
        sum.setSkuId(skuId);
        sum.setSoldDeducted(new BigDecimal(sold));
        sum.setOtherDelta(new BigDecimal(other));
        sum.setTotalDelta(new BigDecimal(total));
        return sum;
    }

    private StockBatchConsumptionMapper.SkuDeltaSum skuDelta(Long skuId, String delta) {
        // 历史行口径：formula_meters = −delta（V119 的回填值）⇒ 排料节省腿为 0
        return skuDelta(skuId, delta, new BigDecimal(delta).negate().toPlainString());
    }

    /**
     * 逐 SKU 汇总桩。{@code formulaSum} = **公式口径**净额（V119，扣减行为正）
     * —— 单参版即历史行口径（= −delta ⇒ 排料节省为 0）。
     */
    private StockBatchConsumptionMapper.SkuDeltaSum skuDelta(Long skuId, String delta, String formulaSum) {
        StockBatchConsumptionMapper.SkuDeltaSum sum = new StockBatchConsumptionMapper.SkuDeltaSum();
        sum.setSkuId(skuId);
        sum.setDeltaSum(new BigDecimal(delta));
        sum.setFormulaSum(new BigDecimal(formulaSum));
        return sum;
    }

    private ProductSku sku(String stock) {
        return ProductSku.builder().id(SKU_ID).tenantId(TENANT).productId(PRODUCT_ID)
                .skuCode("SKU-A").stock(new BigDecimal(stock)).build();
    }

    // ==================== 缺 productId 的「假绿灯」防护（issue #5985）====================

    /** 允许「缺参 ⇒ 全量」而无须守卫的方法名（**当前为空**；新增须写明理由，台账只许缩短）。 */
    private static final java.util.Set<String> ALLOWED_WITHOUT_BLANK_GUARD = java.util.Set.of();

    @Test
    @DisplayName("对账读面缺 productId ⇒ 显式拒绝（不得把「没查」读成「没差异」）")
    void reconcileWithoutProductIdIsRejectedExplicitly() {
        // 旧行为：SKU 过滤无条件 .eq(getProductId, productId) ⇒ productId=null 时 SQL 成
        // product_id = NULL（永不成立）⇒ skus 为空 ⇒ rows:[] / totalDiff:0 / unreconciledCount:0
        // —— 看着「账全平」，其实一条都没查。审计读面宁可报错，也不许给出零差异的错觉。
        BusinessException missing = catchThrowableOfType(
                () -> service.reconcile(TENANT, null, null), BusinessException.class);
        assertThat(missing).as("缺 productId 必须显式拒绝（旧行为 = 返回空行的假绿灯）").isNotNull();
        assertThat(missing.getMessage()).as("报错必须点名 productId").contains("productId");

        BusinessException blank = catchThrowableOfType(
                () -> service.reconcile(TENANT, "   ", null), BusinessException.class);
        assertThat(blank).as("空白串按缺参处理（hasText 语义）").isNotNull();

        BusinessException withProduct = catchThrowableOfType(
                () -> service.reconcile(TENANT, PRODUCT_ID, null), BusinessException.class);
        assertThat(withProduct).as("给了 productId 时不得被这条守卫误伤").isNull();
    }

    @Test
    @DisplayName("类级元守卫：按 productId 过滤 product_sku 的读面必须有缺参守卫（未登记即红）")
    void productSkuFiltersRequireBlankProductIdGuard() throws Exception {
        java.nio.file.Path src = java.nio.file.Paths.get("src", "main", "java", "com", "migao", "admin",
                "service", "StockBatchConsumptionService.java");
        assertThat(java.nio.file.Files.exists(src)).as("源码必须在：%s", src.toAbsolutePath()).isTrue();
        String text = java.nio.file.Files.readString(src);
        // 🔴 扫描前**先剥注释**：本守卫要抓的是**代码里的**过滤形态，而解释这条缺陷的注释里必然要引用同一个串
        //    （实测踩过：guard 注释里写了那个 `.eq(...)` ⇒ 扫描把它当成第二处「无守卫的过滤」⇒ 假红）。
        //    与仓内既有口径一致（#5944 lint-comment-aware）。
        String code = text.replaceAll("(?s)/\\*.*?\\*/", "").replaceAll("(?m)//.*$", "");

        // 归因单位 = 方法区间（4 空格缩进的可见性前缀即方法起点；签名跨行也适用）
        java.util.List<Integer> starts = new java.util.ArrayList<>();
        java.util.List<String> names = new java.util.ArrayList<>();
        java.util.regex.Matcher sig = java.util.regex.Pattern
                .compile("(?m)^    (?:public|private|protected)\\s").matcher(code);
        while (sig.find()) {
            String seg = code.substring(sig.start(), Math.min(code.length(), sig.start() + 200));
            java.util.regex.Matcher nm = java.util.regex.Pattern.compile("(\\w+)\\s*\\(").matcher(seg);
            String n = "(未知)";
            while (nm.find()) {
                n = nm.group(1);
                break;
            }
            starts.add(sig.start());
            names.add(n);
        }

        java.util.List<String> offenders = new java.util.ArrayList<>();
        String needle = ".eq(ProductSku::getProductId, productId)";
        int idx = code.indexOf(needle);
        while (idx >= 0) {
            int m = -1;
            for (int i = 0; i < starts.size(); i++) {
                if (starts.get(i) < idx) {
                    m = i;
                }
            }
            String method = m < 0 ? "(未知)" : names.get(m);
            int from = m < 0 ? 0 : starts.get(m);
            if (!code.substring(from, idx).contains("hasText(productId)")
                    && !ALLOWED_WITHOUT_BLANK_GUARD.contains(method)) {
                offenders.add(method);
            }
            idx = code.indexOf(needle, idx + 1);
        }
        assertThat(offenders)
                .as("这些方法按 productId 过滤 product_sku 却没有缺参守卫 —— 缺参会被读成空结果（假绿灯）：%s",
                        offenders)
                .isEmpty();
    }

    @Nested
    @DisplayName("整卷面料扫码出库（issue #11062）")
    class FullRollOutbound {

        private StockBatch rollBatch(long id, String batchNo, String meters, String rollLengthM) {
            StockBatch b = batch(id, batchNo, meters);
            b.setRollLengthM(new BigDecimal(rollLengthM));
            return b;
        }

        @Test
        @DisplayName("按卷校验：同一批次多卷累积判余量，扣减 = 批次每卷米数")
        void planFullRollUsesBatchRollLengthAndCumulatesSameBatch() {
            stubBatches(rollBatch(1L, "PC-1", "200", "70"));
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());

            List<StockBatchConsumptionService.Deduction> plan = service.planFullRoll(TENANT, List.of(
                    new StockBatchConsumptionService.FullRollDesignation(
                            "item-1", PRODUCT_ID, "SKU-A", "PC-1", new BigDecimal("70")),
                    new StockBatchConsumptionService.FullRollDesignation(
                            "item-1", PRODUCT_ID, "SKU-A", "PC-1", new BigDecimal("70"))));

            assertThat(plan).hasSize(2);
            assertThat(plan.get(0).meters()).isEqualByComparingTo("70");
            assertThat(plan.get(0).remainingBefore()).isEqualByComparingTo("200");
            assertThat(plan.get(1).remainingBefore()).isEqualByComparingTo("130");
            assertThat(plan.get(1).remainingBefore().subtract(plan.get(1).meters()))
                    .isEqualByComparingTo("60");
        }

        @Test
        @DisplayName("整卷出库落账：reason=full_roll_outbound，操作人来自工人身份")
        void applyFullRollOutboundWritesFullRollReason() {
            stubBatches(rollBatch(1L, "PC-1", "200", "70"));
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());
            List<StockBatchConsumptionService.Deduction> plan = service.planFullRoll(TENANT, List.of(
                    new StockBatchConsumptionService.FullRollDesignation(
                            "item-1", PRODUCT_ID, "SKU-A", "PC-1", new BigDecimal("70"))));

            service.applyFullRollOutbound(TENANT, "JG-1", "SO-1", plan, "张三");

            ArgumentCaptor<StockBatchConsumption> captor = ArgumentCaptor.forClass(StockBatchConsumption.class);
            verify(consumptionMapper).insert(captor.capture());
            StockBatchConsumption row = captor.getValue();
            assertThat(row.getReason()).isEqualTo(StockBatchConsumption.REASON_FULL_ROLL_OUTBOUND);
            assertThat(row.getDelta()).isEqualByComparingTo("-70");
            assertThat(row.getBeforeQty()).isEqualByComparingTo("200");
            assertThat(row.getAfterQty()).isEqualByComparingTo("130");
            assertThat(row.getOperator()).isEqualTo("张三");
        }

        @Test
        @DisplayName("候选批次：带余量与每卷米数（工人端按卷选择）")
        void candidatesExposeRemainingAndRollLength() {
            stubBatches(rollBatch(1L, "PC-1", "200", "70"));
            when(consumptionMapper.sumDeltaByBatchIds(eq(TENANT), any())).thenReturn(List.of());

            List<StockBatchConsumptionService.FullRollBatch> rows =
                    service.fullRollCandidates(TENANT, PRODUCT_ID, SKU_ID);

            assertThat(rows).hasSize(1);
            assertThat(rows.get(0).batchNo()).isEqualTo("PC-1");
            assertThat(rows.get(0).remainingMeters()).isEqualByComparingTo("200");
            assertThat(rows.get(0).rollLengthM()).isEqualByComparingTo("70");
        }
    }
}
