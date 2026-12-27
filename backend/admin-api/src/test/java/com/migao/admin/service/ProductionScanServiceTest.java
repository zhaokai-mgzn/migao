// case_ids: PG-018, PG-096, PP-011, OR-082
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.Wrapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.entity.ProcessingSetPartToken;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingOrderSetMapper;
import com.migao.admin.mapper.ProcessingPositionOperationMapper;
import com.migao.admin.mapper.ProcessingSetPartTokenMapper;
import com.migao.admin.mapper.ProductionWorkLogMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 扫码解析 + 工序推断（切片 ①，issue #4698；设计 {@code docs/design/set-code-and-scan-loop.md} §2.3 / §2.6 / §3）。
 *
 * <p><b>本测试是行为断言，不是桩断言</b>：{@link ProductionService} 用**真实对象**（只 mock Mapper）
 * —— 四形态订单解析 / {@code isDone} / {@code progressOf} 必须走**同一份**实现，
 * mock 掉它们等于把被测口径换成桩（「绿了但没跑」）。</p>
 *
 * <p><b>红证（改前实测，见 PR body）</b>：① 新码解析不出 (套, 部位)；② 旧码不降级 / 默认取第 1 套；
 * ③ 推断找不到下一道 / 套级不回落；④ 工序未确定却放行。每条都由下面某个测试**反向钉住**
 * （删断言或注入缺陷 ⇒ 必红）。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ProductionScanService 扫码解析 + 工序推断（切片 ①）")
class ProductionScanServiceTest {

    private static final Long TENANT = 1L;
    private static final String ORDER_ID = "order-1";
    private static final String PO_ID = "po-1";
    private static final String PO_NO = "CSO260915-02615";
    private static final String SET_ID = "set-14";
    private static final String SET_NO = PO_NO + "-014";
    private static final String FIRST_SET_ID = "set-1";
    private static final String FIRST_SET_NO = PO_NO + "-001";
    private static final String ITEM_CLOTH = "oi-cloth";
    private static final String ITEM_GAUZE = "oi-gauze";
    /**
     * 码夹具值（新码 / 旧码）。
     *
     * <p>⚠️ 刻意用**非密钥形态**的字面量：32 位 hex 会被 CI 的 gitleaks `generic-api-key` 规则
     * 误判为密钥（实测本单首轮 CI 因此判红）。码**格式**（32 位 UUID 去横线）的判据在迁移/打印侧，
     * 不在本测试；这里只需两个互不相等的可辨识值。</p>
     */
    private static final String NEW_CODE = "new-scan-code-4698";
    private static final String OLD_CODE = "legacy-scan-code-4698";
    /**
     * 人可读短码（8 位 Crockford Base32，设计 {@code worker-h5-scan-and-report.md} §1.4）——
     * 与 {@link #NEW_CODE} 是**同一行记录的两种表示**（token = 机器标识 / short_code = 人可读入口）。
     */
    private static final String SHORT_CODE = "0K3M9QP2";
    /** 同一短码的**手输抄错形态**（小写 + 把 `0` 抄成 `O`）⇒ 归一化后必须命中同一行。 */
    private static final String SHORT_CODE_TYPO = "ok3m9qp2";

    @Mock
    private ProcessingSetPartTokenMapper setPartTokenMapper;
    @Mock
    private ProcessingOrderSetMapper orderSetMapper;
    @Mock
    private ProcessingOrderMapper processingOrderMapper;
    @Mock
    private ProcessingPositionOperationMapper positionOperationMapper;
    @Mock
    private OrderMapper orderMapper;
    @Mock
    private OrderItemMapper orderItemMapper;
    @Mock
    private ProductionOperationQueryService operationQueryService;
    @Mock
    private ProductionWorkLogMapper workLogMapper;
    @Mock
    private ClientRequestIdService clientRequestIdService;
    @Mock
    private FinishedGoodsService finishedGoodsService;

    private ProductionService productionService;
    private ProductionScanService service;

    @BeforeEach
    void setUp() {
        TenantContext.setTenantId(TENANT);
        productionService = new ProductionService(processingOrderMapper, positionOperationMapper,
                workLogMapper, orderMapper, orderItemMapper, clientRequestIdService);
        // 卡点判据（切片 ③，issue #4776）：真实对象（只 mock Mapper）——
        // stalled 键的口径必须走**同一份**实现，mock 掉它等于把被测口径换成桩。
        ProductionStuckPointService stuckPointService = new ProductionStuckPointService(
                productionService, positionOperationMapper, orderSetMapper, 4.0);
        // 套件读面（issue #5247）：**真实对象**（只 mock Mapper）—— `set_overview` 的
        // 单一口径聚合已搬进它（与商家/agent 套件读面同一份），mock 掉它等于把被测口径换成桩。
        service = new ProductionScanService(setPartTokenMapper, orderSetMapper, processingOrderMapper,
                operationQueryService, productionService, stuckPointService,
                new ProcessingSetReadService(orderSetMapper, positionOperationMapper, orderItemMapper,
                        processingOrderMapper, orderMapper, productionService),
                orderMapper);
        when(operationQueryService.operationsByName(TENANT)).thenReturn(catalog());
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    // ============================================================ ① 新码：套 × 部位

    @Test
    @DisplayName("新 token ⇒ 解析出 (套, 部位)；多道待做且未绑定 ⇒ operation=null + alternatives 全部候选（不按顺序猜）")
    void newTokenResolvesSetPositionAndOffersAllPendingWhenMultiple() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        Map<String, Object> result = service.resolve(NEW_CODE, null, TENANT);

        assertThat(result.get("granularity")).isEqualTo("set_position");
        assertThat(result.get("set_no")).isEqualTo(SET_NO);
        assertThat(result.get("set_index")).isEqualTo(14);
        assertThat(result.get("processing_order_no")).isEqualTo(PO_NO);
        // 部位**由码给出**：响应里带部位，且不需要选套/选部位
        assertThat(position(result).get("order_item_id")).isEqualTo(ITEM_CLOTH);
        assertThat(position(result).get("position_kind")).isEqualTo("布帘");
        assertThat(result.get("needs_selection")).isEqualTo(List.of());
        // issue #9851：多道待做且未绑定 ⇒ 服务端不猜「下一道」，operation=null、全部候选进 alternatives
        assertThat(result.get("operation")).isNull();
        assertThat(result.get("completed")).isEqualTo(false);
        // 候选 = 同部位全部待做（op-2 定型 + op-3 复烫 + op-9 套级打卷——套级工序的承载行就是本部位），
        // 不含已完成 op-1
        assertThat(alternatives(result)).extracting(a -> String.valueOf(a.get("operation_id")))
                .containsExactly("op-2", "op-3", "op-9");
        assertThat(progress(result)).containsEntry("total", 5).containsEntry("done", 2)
                .containsEntry("percent", 40);
    }

    @Test
    @DisplayName("issue #9851：部位内恰好剩一道待做 ⇒ 自动选中且 determined_by=only（不按 seq、不叫 inferred）")
    void singlePendingOperationIsChosenAsOnly() {
        stubNewTokenScan(ITEM_CLOTH, List.of(
                op("op-1", ITEM_CLOTH, "布帘", "布艺遮光帘A", 1, "精裁-布", "11", "11"),
                op("op-2", ITEM_CLOTH, "布帘", "布艺遮光帘A", 9, "定型-布", "11", "0")));

        Map<String, Object> result = service.resolve(NEW_CODE, null, TENANT);

        Map<String, Object> operation = operation(result);
        assertThat(operation.get("operation_id")).isEqualTo("op-2");
        assertThat(operation.get("determined_by")).isEqualTo("only");
        assertThat(operation.get("qty")).isEqualTo(new BigDecimal("11"));
        assertThat(operation.get("unit")).isEqualTo("米");
        assertThat(operation.get("unit_price")).isEqualTo(new BigDecimal("3.50"));
        assertThat(operation).doesNotContainKey("seq");
        assertThat(alternatives(result)).isEmpty();
        assertThat(result.get("completed")).isEqualTo(false);
    }

    // ============================================================ ①′ 绑定工人（issue #7749）

    @Test
    @DisplayName("#7749 绑定工人 ⇒ 自动选中他绑定的那道（determined_by=worker / 无替代项 ⇒ 屏上不出选择器）")
    void boundWorkerOperationIsAutoSelected() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        // 未绑定的同一张码有多道待做（无唯一选中）；绑「复烫」⇒ 必须选 op-3（不是按 seq 猜的那道）
        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT, List.of("复烫"));

        Map<String, Object> operation = operation(result);
        assertThat(operation.get("operation_id")).isEqualTo("op-3");
        assertThat(operation.get("logical_name")).isEqualTo("复烫");
        assertThat(operation.get("determined_by")).isEqualTo("worker");
        assertThat(result.get("worker_operation")).isEqualTo("复烫");
        assertThat(result.get("worker_operation_state")).isNull();
        assertThat(result.get("alternatives"))
                .as("绑定工人不列别的工序：列出来会怂恿他报别人的活（计件记错人）")
                .isEqualTo(List.of());
        assertThat(result.get("completed")).isEqualTo(false);
    }

    @Test
    @DisplayName("#7749 绑定工人的工序在本件**没有** ⇒ operation=null + state=absent（绝不回落成别人的活）")
    void boundWorkerOperationAbsentOnThisItem() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT, List.of("打孔"));

        assertThat(result.get("operation")).isNull();
        assertThat(result.get("worker_operation")).isEqualTo("打孔");
        assertThat(result.get("worker_operation_state")).isEqualTo("absent");
        assertThat(result.get("alternatives")).isEqualTo(List.of());
        // 本件还有别人的活 ⇒ 不能谎报「本套都报完了」（旧的 `chosen == null ⇒ completed` 会）
        assertThat(result.get("completed")).isEqualTo(false);
    }

    @Test
    @DisplayName("#7749 绑定工人的工序**已做完** ⇒ operation=null + state=done")
    void boundWorkerOperationAlreadyDone() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT, List.of("精裁"));

        assertThat(result.get("operation")).isNull();
        assertThat(result.get("worker_operation_state")).isEqualTo("done");
    }

    // ============================================================ ①‴ 多道工序（issue #9822）

    @Test
    @DisplayName("#9822 绑两道且都有活 ⇒ **不自动猜**：operation=null + state=select，候选只含他绑定的两道")
    void multiBoundWorkerWithTwoPendingMustChoose() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT,
                List.of("定型", "复烫"));

        assertThat(result.get("operation"))
                .as("多道都有活 ⇒ 服务端不下结论（猜错就是记错人）")
                .isNull();
        assertThat(result.get("worker_operation")).as("多道时旧单值键不给值").isNull();
        assertThat(result.get("worker_operations")).isEqualTo(List.of("定型", "复烫"));
        assertThat(result.get("worker_operation_state")).isEqualTo("select");
        // 候选**只含他绑定的那几道**：op-2 定型 + op-3 复烫；别人的 op-9（外帘打卷）一条都不列
        assertThat(alternatives(result))
                .extracting(a -> String.valueOf(a.get("operation_id")))
                .containsExactly("op-2", "op-3");
        // 本件还有活 ⇒ 不能谎报「本套都报完了」
        assertThat(result.get("completed")).isEqualTo(false);
    }

    @Test
    @DisplayName("#9822 绑两道但只有一道有活 ⇒ 自动选中那道（与单值口径同一套 determined_by=worker）")
    void multiBoundWorkerWithSinglePendingIsAutoSelected() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT,
                List.of("复烫", "打孔"));

        Map<String, Object> operation = operation(result);
        assertThat(operation.get("operation_id")).isEqualTo("op-3");
        assertThat(operation.get("determined_by")).isEqualTo("worker");
        assertThat(result.get("worker_operation_state")).isNull();
        assertThat(result.get("alternatives"))
                .as("只有一道有活 ⇒ 没有第二个可选（不出选择器）")
                .isEqualTo(List.of());
    }

    @Test
    @DisplayName("#9822 显式 operation_id **不在**自己的集合内 ⇒ 422 拒绝（不静默改报别的工序）")
    void explicitOperationOutsideBoundSetIsRejected() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        // op-2 = 定型（别人的活）；这位工人只绑了「复烫」
        assertThatThrownBy(() -> service.resolve(NEW_CODE, "op-2", null, null, TENANT,
                List.of("复烫")))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "OPERATION_NOT_BOUND_TO_WORKER")
                .hasMessageContaining("定型")
                .hasMessageContaining("复烫")
                .hasMessageContaining("不在你绑定的工序里");
    }

    @Test
    @DisplayName("#9822 显式 operation_id **在**集合内 ⇒ 选中它，候选只列集合内其余项（不列别人的活）")
    void explicitOperationInsideBoundSetIsAccepted() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        Map<String, Object> result = service.resolve(NEW_CODE, "op-2", null, null, TENANT,
                List.of("定型", "复烫"));

        assertThat(operation(result).get("operation_id")).isEqualTo("op-2");
        assertThat(operation(result).get("determined_by")).isEqualTo("picked");
        assertThat(alternatives(result))
                .extracting(a -> String.valueOf(a.get("operation_id")))
                .containsExactly("op-3");
    }

    @Test
    @DisplayName("#10022 多道绑定 ⇒ 本套工序总览仍是**全量**（展示全部工序）；写面仍只认绑定的那几道")
    void multiBoundOverviewListsAllOperationsButWritePathStaysBound() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT,
                List.of("复烫", "打孔"));

        assertThat(overviewPositions(result))
                .as("全量部位（2026-12-17 用户裁定反转 #9822 / #7965 的展示收窄）")
                .hasSize(2);
        List<String> overviewNames = new ArrayList<>();
        for (Map<String, Object> position : overviewPositions(result)) {
            collectLogicalNames(position, overviewNames);
        }
        assertThat(overviewNames)
                .as("本套工序里别人的活也要看得见")
                .contains("精裁", "定型", "复烫");
        assertThat(result.get("worker_operations"))
                .as("写面（谁能报哪道）仍只认绑定集合 —— 展示全量不等于放开别人的活")
                .isEqualTo(List.of("复烫", "打孔"));
    }

    @Test
    @DisplayName("#9822 反向对照：空集合 ⇒ 与未绑定的新语义一致（多道待做 ⇒ 无选中 + 全量候选）")
    void emptyBoundSetFallsBackToAllAlternativesWithoutSelection() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT, List.of());

        assertThat(result.get("operation")).isNull();
        assertThat(result.get("worker_operation")).isNull();
        assertThat(result.get("worker_operations")).isEqualTo(List.of());
        assertThat(alternatives(result))
                .extracting(a -> String.valueOf(a.get("operation_id")))
                .containsExactly("op-2", "op-3", "op-9");
    }

    @Test
    @DisplayName("#10438 绑两道且分属两个部位 ⇒ 选择器必须列出本套自己绑定的全部待做工序（不只剩扫码部位）")
    void multiBoundWorkerCanChooseOwnOperationOnAnotherPosition() {
        List<ProcessingPositionOperation> ops = List.of(
                op("op-1", ITEM_CLOTH, "布帘", "布艺遮光帘A", 1, "精裁-布", "11", "11"),
                op("op-2", ITEM_CLOTH, "布帘", "布艺遮光帘A", 2, "定型-布", "11", "0"),
                op("op-3", ITEM_CLOTH, "布帘", "布艺遮光帘A", 3, "复烫-布", "11", "11"),
                op("op-4", ITEM_GAUZE, "纱帘", "纱帘B", 1, "精裁-纱", "8", "8"),
                op("op-5", ITEM_GAUZE, "纱帘", "纱帘B", 2, "定型-纱", "8", "0"));
        stubNewTokenScan(ITEM_CLOTH, ops);

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT,
                List.of("定型", "复烫"));

        // 旧实现只在本部位候选里找「复烫/定型」：复烫已完成、定型（布）唯一待做 ⇒ 直接自动选中，
        // 纱帘上的「定型-纱」被藏起来。绑定工人应在**本套**范围内选自己那几道。
        assertThat(result.get("operation")).isNull();
        assertThat(result.get("worker_operation_state")).isEqualTo("select");
        assertThat(alternatives(result)).extracting(a -> String.valueOf(a.get("operation_id")))
                .containsExactly("op-2", "op-5");
        // 显式选跨部位但属于自己绑定的工序 ⇒ 允许（写面按同一集合校验）
        Map<String, Object> picked = service.resolve(NEW_CODE, "op-5", null, null, TENANT,
                List.of("定型", "复烫"));
        assertThat(operation(picked).get("operation_id")).isEqualTo("op-5");
    }

    @Test
    @DisplayName("#10438 扫「余料带回」专属唛：无路线工序也给出件级虚拟工序（按专属件报工，不计件）")
    void optionTokenWithoutRoutedOperationGetsVirtualPieceOperation() {
        stubOptionTokenScan(ITEM_CLOTH, standardOps(), optionToken("余料带回"));

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT, List.of());

        assertThat(result.get("piece_kind")).isEqualTo(ProcessingSetPartToken.KIND_OPTION);
        assertThat(result.get("option_name")).isEqualTo("余料带回");
        Map<String, Object> op = operation(result);
        assertThat(op.get("operation_id")).isEqualTo("piece:余料带回");
        assertThat(op.get("determined_by")).isEqualTo("piece");
        assertThat(op.get("logical_name")).isEqualTo("余料带回");
        assertThat(result.get("alternatives")).isEqualTo(List.of());
    }

    @Test
    @DisplayName("#10438 扫「绑带」专属唛：按标签确定绑带工序（绑两道也不会因为不唯一而拒绝自动报工）")
    void optionTokenSelectsBoundTiebackOperationEvenWithTwoBindings() {
        List<ProcessingPositionOperation> ops = new ArrayList<>(standardOps());
        ops.add(op("op-20", ITEM_CLOTH, "布帘", "布艺遮光帘A", 20, "绑带-布", "1", "0"));
        stubOptionTokenScan(ITEM_CLOTH, ops, optionToken("绑带"));

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT,
                List.of("复烫", "绑带"));

        Map<String, Object> op = operation(result);
        assertThat(op.get("operation_id")).isEqualTo("op-20");
        assertThat(op.get("logical_name")).isEqualTo("绑带");
        assertThat(op.get("determined_by")).isEqualTo("piece");
        assertThat(result.get("worker_operation_state")).isNull();
    }

    @Test
    @DisplayName("#10438 专属件已入库 ⇒ 回显入库卡、不再下发虚拟工序（重扫不重复自动报）")
    void scannedOptionTokenAlreadyInStockReturnsInboundAndNoOperation() {
        stubOptionTokenScan(ITEM_CLOTH, standardOps(), optionToken("余料带回"));
        Map<String, Object> inbound = new LinkedHashMap<>();
        inbound.put("already", true);
        inbound.put("bin_code", "A-01");
        when(finishedGoodsService.completedInboundView(TENANT, NEW_CODE)).thenReturn(inbound);
        ReflectionTestUtils.setField(service, "finishedGoodsService", finishedGoodsService);

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT, List.of());

        assertThat(result.get("finished_inbound")).isSameAs(inbound);
        assertThat(result.get("operation")).isNull();
        assertThat(result.get("alternatives")).isEqualTo(List.of());
    }

    @Test
    @DisplayName("🔴 #10690 已发货专属件 ⇒ 不下发虚拟件工序、不自动报工；只读回显 shipped 入库块，completed=true")
    void scannedShippedOptionTokenReturnsReadOnlyShippedBlockAndNoVirtualOperation() {
        stubOptionTokenScan(ITEM_CLOTH, standardOps(), optionToken("余料带回"));
        Map<String, Object> shipped = new LinkedHashMap<>();
        shipped.put("already", true);
        shipped.put("shipped", true);
        shipped.put("bin_code", "A-02");
        shipped.put("inbound_no", "RK-261227-033");
        when(finishedGoodsService.completedInboundView(TENANT, NEW_CODE)).thenReturn(null);
        when(finishedGoodsService.shippedInboundView(TENANT, NEW_CODE)).thenReturn(shipped);
        ReflectionTestUtils.setField(service, "finishedGoodsService", finishedGoodsService);
        try {
            Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT, List.of());

            assertThat(result.get("finished_inbound")).isSameAs(shipped);
            assertThat(result.get("operation")).isNull();
            assertThat(result.get("alternatives")).isEqualTo(List.of());
            assertThat(result.get("completed")).as("无真实待做工序 ⇒ completed（不出现「工序还没确定」的误导）")
                    .isEqualTo(Boolean.TRUE);
        } finally {
            ReflectionTestUtils.setField(service, "finishedGoodsService", null);
        }
    }

    @Test
    @DisplayName("🔴 #10690 已发货订单仍有真实待做路线工序（#10071）⇒ 保留该工序报工能力，非虚拟工序不抑制")
    void scannedShippedOptionTokenStillOffersPendingRoutedOperation() {
        List<ProcessingPositionOperation> ops = new ArrayList<>(standardOps());
        ops.add(op("op-20", ITEM_CLOTH, "布帘", "布艺遮光帘A", 20, "绑带-布", "1", "0"));
        stubOptionTokenScan(ITEM_CLOTH, ops, optionToken("绑带"));
        Map<String, Object> shipped = new LinkedHashMap<>();
        shipped.put("shipped", true);
        when(finishedGoodsService.completedInboundView(TENANT, NEW_CODE)).thenReturn(null);
        when(finishedGoodsService.shippedInboundView(TENANT, NEW_CODE)).thenReturn(shipped);
        ReflectionTestUtils.setField(service, "finishedGoodsService", finishedGoodsService);
        try {
            Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT, List.of());

            assertThat(operation(result).get("operation_id")).isEqualTo("op-20");
            assertThat(result.get("finished_inbound")).isSameAs(shipped);
            assertThat(result.get("completed")).isEqualTo(Boolean.FALSE);
        } finally {
            ReflectionTestUtils.setField(service, "finishedGoodsService", null);
        }
    }

    // ============================================================ ①″ 本套工序**全量**展示（issue #10022，反转 #7965）

    @Test
    @DisplayName("#10022 绑定工人 ⇒ 本套工序**全量**列出（别人的活也在）；精裁输出仍只给裁剪工")
    void boundWorkerOverviewListsAllOperations() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        // 绑「复烫」：写面仍只认他那道；读面（本套工序）必须把整套都摆出来
        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT, List.of("复烫"));

        assertThat(operation(result).get("operation_id"))
                .as("写面仍只给他自己的活（展示全量 ≠ 放开别人的活）")
                .isEqualTo("op-3");
        List<Map<String, Object>> positions = overviewPositions(result);
        assertThat(positions).as("两个部位都在（不再按绑定工序删部位）").hasSize(2);
        assertThat(overviewOperations(positions.get(0)))
                .as("布帘的**全部**工序都在 —— 精裁 / 定型 / 复烫 / 外帘打卷")
                .extracting(o -> String.valueOf(o.get("operation_id")))
                .containsExactly("op-1", "op-2", "op-3", "op-9");
        assertThat(overviewOperations(positions.get(1)))
                .extracting(o -> String.valueOf(o.get("operation_id")))
                .containsExactly("op-4");
        assertThat(cutPlan(result))
                .as("精裁输出是裁床的东西：绑的不是裁剪 ⇒ 仍不下发（#7965 这一段未反转）")
                .isEmpty();
    }

    @Test
    @DisplayName("#10022 绑「裁剪」的工人 ⇒ 精裁输出照旧下发，本套工序仍是全量")
    void boundCuttingWorkerStillSeesCutPlan() {
        List<ProcessingPositionOperation> ops = new ArrayList<>(standardOps());
        ops.add(op("op-0", ITEM_CLOTH, "布帘", "布艺遮光帘A", 0, "裁剪-布", "11", "0"));
        stubNewTokenScan(ITEM_CLOTH, ops);

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT, List.of("裁剪"));

        assertThat(operation(result).get("operation_id")).isEqualTo("op-0");
        assertThat(operation(result).get("logical_name")).isEqualTo("裁剪");
        assertThat(cutPlan(result))
                .as("裁床要「裁多长 × 几片」：绑定裁剪的工人必须看得到（本套两个部位各一行）")
                .hasSize(2);
        assertThat(overviewPositions(result)).as("全量部位，不因绑定裁剪而只剩裁剪行").hasSize(2);
        assertThat(overviewOperations(overviewPositions(result).get(0)))
                .as("op-0 是夹具里最后追加的 ⇒ 不与按 seq 排序的其它行比顺序")
                .extracting(o -> String.valueOf(o.get("operation_id")))
                .containsExactlyInAnyOrder("op-0", "op-1", "op-2", "op-3", "op-9");
    }

    @Test
    @DisplayName("#10022 对照：不设工序 ⇒ 本套工序 / 精裁输出与改前逐字一致（零回归）")
    void unboundWorkerKeepsFullOverviewAndCutPlan() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT, null);

        assertThat(overviewPositions(result)).as("两个部位都在").hasSize(2);
        assertThat(overviewOperations(overviewPositions(result).get(0)))
                .extracting(o -> String.valueOf(o.get("operation_id")))
                .containsExactly("op-1", "op-2", "op-3", "op-9");
        assertThat(cutPlan(result)).hasSize(2);
    }

    @Test
    @DisplayName("#10022 类级：绑定工人的**写面**（operation / alternatives / next_*）仍只含他绑定的那道")
    void boundWorkerWritePathCarriesNoOtherOperationRows() {
        List<ProcessingPositionOperation> ops = new ArrayList<>(standardOps());
        ops.add(op("op-0", ITEM_CLOTH, "布帘", "布艺遮光帘A", 0, "裁剪-布", "11", "0"));
        stubNewTokenScan(ITEM_CLOTH, ops);

        Map<String, Object> result = service.resolve(NEW_CODE, null, null, null, TENANT, List.of("复烫"));

        // 正面证据：读面**确实**是全量（否则下面的“写面只有他”会退化成空断言）
        List<String> overviewNames = new ArrayList<>();
        for (Map<String, Object> position : overviewPositions(result)) {
            collectLogicalNames(position, overviewNames);
        }
        assertThat(overviewNames)
                .as("读面（本套工序）必须能看到别人的活 —— 用户 2026-12-17「把所有工序都展示出来」")
                .contains("精裁", "定型", "复烫");

        // 结构式判据（不点名具体键）：所有**可能被点成报工**的工序行只能是他那道
        // ⇒ 将来谁再往写路径塞一个新的候选键，只要带 logical_name 就会被这条抓住。
        List<String> writeNames = new ArrayList<>();
        for (String key : List.of("operation", "next_operation", "alternatives", "next_alternatives")) {
            collectLogicalNames(result.get(key), writeNames);
        }
        assertThat(writeNames).as("防空跑：写面确实有他这道").isNotEmpty();
        assertThat(writeNames)
                .as("绑定工人不得在写面看到别人的活（裁剪 / 精裁 / 定型 / 外帘打卷）")
                .containsOnly("复烫");
    }

    @Test
    @DisplayName("反向护栏：本部位还有待做 ⇒ **不**回落套级（rerouted=false），即使套级工序待做")
    void positionLevelWinsOverSetLevelWhilePositionPending() {
        // 本部位只剩 op-2 一道待做；套级 op-9 挂纱帘行（扫布帘时不在部位候选里）⇒ 不是回落
        stubNewTokenScan(ITEM_CLOTH, List.of(
                op("op-1", ITEM_CLOTH, "布帘", "布艺遮光帘A", 1, "精裁-布", "11", "11"),
                op("op-2", ITEM_CLOTH, "布帘", "布艺遮光帘A", 2, "定型-布", "11", "0"),
                op("op-9", ITEM_GAUZE, "纱帘", "纱帘B", 9, "外帘打卷", "1", "0")));

        Map<String, Object> result = service.resolve(NEW_CODE, null, TENANT);

        assertThat(operation(result).get("operation_id")).isEqualTo("op-2");
        assertThat(operation(result).get("determined_by")).isEqualTo("only");
        assertThat(operation(result).get("rerouted")).isEqualTo(false);
        assertThat(operation(result)).doesNotContainKey("carrier");
        assertThat(alternatives(result)).isEmpty();
    }

    @Test
    @DisplayName("套级回落：扫「纱帘」而本部位已干完 ⇒ 返回套级工序 + rerouted=true + 承载部位（D4）")
    void setLevelFallbackReroutesWhenPositionDone() {
        stubNewTokenScan(ITEM_GAUZE, standardOps());

        Map<String, Object> result = service.resolve(NEW_CODE, null, TENANT);

        Map<String, Object> operation = operation(result);
        assertThat(operation.get("operation_id")).isEqualTo("op-9");
        assertThat(operation.get("logical_name")).isEqualTo("外帘打卷");
        assertThat(operation.get("rerouted")).isEqualTo(true);
        assertThat(operation.get("determined_by")).isEqualTo("only");
        // 不静默换工序：给出「去哪做」（该套级工序的承载部位 = 主布行）
        assertThat(carrier(operation))
                .containsEntry("order_item_id", ITEM_CLOTH)
                .containsEntry("position_kind", "布帘");
        // 被扫的部位仍是响应里的 position（不是被换成的承载部位）
        assertThat(position(result).get("order_item_id")).isEqualTo(ITEM_GAUZE);
        assertThat(result.get("completed")).isEqualTo(false);
    }

    @Test
    @DisplayName("本套无活可做 ⇒ completed=true（不报错）+ 完成时刻取已完成工序最晚 done_at")
    void completedWhenNoPendingOperationInSet() {
        OffsetDateTime doneAt = OffsetDateTime.parse("2026-09-20T10:00:00+08:00");
        List<ProcessingPositionOperation> ops = List.of(
                op("op-1", ITEM_CLOTH, "布帘", "布艺遮光帘A", 1, "精裁-布", "11", "11", doneAt),
                op("op-4", ITEM_GAUZE, "纱帘", "纱帘B", 1, "精裁-纱", "8", "8", doneAt.plusHours(2)));
        stubNewTokenScan(ITEM_CLOTH, ops);

        Map<String, Object> result = service.resolve(NEW_CODE, null, TENANT);

        assertThat(result.get("completed")).isEqualTo(true);
        assertThat(result.get("operation")).isNull();
        assertThat(result.get("completed_at")).isEqualTo(doneAt.plusHours(2));
        assertThat(alternatives(result)).isEmpty();
    }

    // ============================================================ ③ 硬约束：工序必须确定

    @Test
    @DisplayName("🔴 issue #9851：多道待做（含 seq 撞档）⇒ operation=null + alternatives 全列，**不静默取第一道/不 422**")
    void multiplePendingOperationsAreReturnedAsAlternativesNotPicked() {
        List<ProcessingPositionOperation> ops = List.of(
                op("op-2", ITEM_CLOTH, "布帘", "布艺遮光帘A", 2, "定型-布", "11", "0"),
                op("op-3", ITEM_CLOTH, "布帘", "布艺遮光帘A", 2, "复烫-布", "11", "0"));
        stubNewTokenScan(ITEM_CLOTH, ops);

        Map<String, Object> result = service.resolve(NEW_CODE, null, TENANT);

        assertThat(result.get("operation"))
                .as("无唯一待做 ⇒ 不选（seq 不再是顺序/歧义判据）").isNull();
        assertThat(alternatives(result)).extracting(a -> String.valueOf(a.get("operation_id")))
                .containsExactly("op-2", "op-3");
        assertThat(result.get("completed")).isEqualTo(false);
    }

    @Test
    @DisplayName("一键改：显式 operation_id 属于本部位 ⇒ determined_by=picked（默认下一道仍可改）")
    void pickedOperationWins() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        Map<String, Object> result = service.resolve(NEW_CODE, "op-3", TENANT);

        assertThat(operation(result).get("operation_id")).isEqualTo("op-3");
        assertThat(operation(result).get("determined_by")).isEqualTo("picked");
        assertThat(alternatives(result)).extracting(a -> String.valueOf(a.get("operation_id")))
                .containsExactly("op-2", "op-9");
    }

    @Test
    @DisplayName("一键改：指定**别的部位**的工序 ⇒ 422（不得跨部位报工，D9 同口径）")
    void pickedOtherPositionOperationIsRefused() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        assertThatThrownBy(() -> service.resolve(NEW_CODE, "op-4", TENANT))
                .isInstanceOfSatisfying(BusinessException.class, e -> {
                    assertThat(e.getCode()).isEqualTo("OPERATION_NOT_IN_SCAN_TARGET");
                    assertThat(e.getHttpStatus()).isEqualTo(422);
                });
    }

    @Test
    @DisplayName("新码未命中 ⇒ 回落旧四形态（不是 404）：同一入口兼容存量车间在产的旧码")
    void newTokenMissFallsBackToLegacyForms() {
        stubLegacyQrTokenScan();

        Map<String, Object> result = service.resolve(OLD_CODE, null, TENANT);

        assertThat(result.get("granularity")).isEqualTo("order");
    }

    @Test
    @DisplayName("新码命中但套已软删 ⇒ 404（fail-closed，不静默回落旧路径）")
    void staleTokenFailsClosed() {
        when(setPartTokenMapper.selectOne(any())).thenReturn(partToken(ITEM_CLOTH));
        when(orderSetMapper.selectById(SET_ID)).thenReturn(set(SET_ID, SET_NO, 14, 1));

        assertThatThrownBy(() -> service.resolve(NEW_CODE, null, TENANT))
                .isInstanceOfSatisfying(BusinessException.class,
                        e -> assertThat(e.getCode()).isEqualTo("NOT_FOUND"));
    }

    @Test
    @DisplayName("空白扫码内容 ⇒ 422（不查库）")
    void blankTokenRejected() {
        assertThatThrownBy(() -> service.resolve("   ", null, TENANT))
                .isInstanceOfSatisfying(BusinessException.class,
                        e -> assertThat(e.getCode()).isEqualTo("VALIDATION_ERROR"));
        verify(setPartTokenMapper, never()).selectOne(any());
    }

    // ============================================================ ② 旧码：降级形态

    @Test
    @DisplayName("🔴 旧码降级：granularity=order + 强制选套选部位，**绝不默认取第 1 套**（D10）")
    void legacyTokenDegradesAndNeverDefaultsToFirstSet() {
        stubLegacyQrTokenScan();

        Map<String, Object> result = service.resolve(OLD_CODE, null, TENANT);

        assertThat(result.get("granularity")).isEqualTo("order");
        assertThat(result.get("processing_order_no")).isEqualTo(PO_NO);
        // 🔴 系统明确知道它不知道是哪一件 ⇒ 一律 null（默认 = 静默把进度记到错的件上）
        assertThat(result.get("set_no")).isNull();
        assertThat(result.get("set_index")).isNull();
        assertThat(result.get("position")).isNull();
        assertThat(result.get("operation")).isNull();
        assertThat(result.get("set_progress")).isNull();
        // null = 未知（降级形态判不出是哪一件 ⇒ 判不出完没完），不是 false
        assertThat(result.get("completed")).isNull();
        // V273 / issue #10643：选择单位 = 一件（不再「先选套号再选部位」）
        assertThat(result.get("needs_selection")).isEqualTo(List.of("piece"));
        // 新客户端读扁平的一件一行清单（套号/部位只随行展示）
        List<Map<String, Object>> pieces = pieceSelections(result);
        assertThat(pieces).extracting(p -> String.valueOf(p.get("order_item_id")))
                .containsExactly(ITEM_CLOTH, ITEM_GAUZE);
        assertThat(pieces).extracting(p -> String.valueOf(p.get("set_no")))
                .containsExactly(FIRST_SET_NO, SET_NO);
        // 兼容老页面：selections 原样保留（套 → 候选）
        List<Map<String, Object>> selections = selections(result);
        assertThat(selections).extracting(s -> String.valueOf(s.get("set_no")))
                .containsExactly(FIRST_SET_NO, SET_NO);
        assertThat(positionsOf(selections.get(0)))
                .extracting(p -> String.valueOf(p.get("order_item_id")))
                .containsExactly(ITEM_CLOTH);
        assertThat(positionsOf(selections.get(1)))
                .extracting(p -> String.valueOf(p.get("order_item_id")))
                .containsExactly(ITEM_GAUZE);
    }

    @Test
    @DisplayName("#10162 报工详情带订单信息：订单号 + 客户（软删/跨租户订单不下发）")
    void newTokenViewCarriesOrderInfo() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());
        Order live = order();
        live.setCustomerName("小丽");
        when(orderMapper.selectById(ORDER_ID)).thenReturn(live);

        Map<String, Object> result = service.resolve(NEW_CODE, null, TENANT);

        assertThat(result.get("order_no")).isEqualTo("ORD-20260917-001");
        assertThat(result.get("customer_name")).isEqualTo("小丽");

        Order deleted = order();
        deleted.setCustomerName("不该下发");
        deleted.setDeleted(1);
        when(orderMapper.selectById(ORDER_ID)).thenReturn(deleted);
        Map<String, Object> hidden = service.resolve(NEW_CODE, null, TENANT);
        assertThat(hidden.get("order_no")).isNull();
        assertThat(hidden.get("customer_name")).isNull();
    }

    @Test
    @DisplayName("#10162 旧码降级也带订单信息（选套前就能看到是哪张单）")
    void legacyViewCarriesOrderInfo() {
        stubLegacyQrTokenScan();
        Order withCustomer = order();
        withCustomer.setCustomerName("小丽");
        when(orderMapper.selectById(ORDER_ID)).thenReturn(withCustomer);

        Map<String, Object> result = service.resolve(OLD_CODE, null, TENANT);

        assertThat(result.get("granularity")).isEqualTo("order");
        assertThat(result.get("order_no")).isEqualTo("ORD-20260917-001");
        assertThat(result.get("customer_name")).isEqualTo("小丽");
    }

    @Test
    @DisplayName("旧码四形态**一字不动**：order_id / order_no / qr_token / processing_order_no 全部解析成功")
    void legacyFourFormsAllStillResolve() {
        // ① 内部 order_id
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order());
        assertThat(service.resolve(ORDER_ID, null, TENANT).get("granularity")).isEqualTo("order");

        // ② 订单号 order_no（手输纸质单号）
        when(orderMapper.selectById("ORD-20260917-001")).thenReturn(null);
        when(orderMapper.selectOne(any())).thenReturn(order());
        assertThat(service.resolve("ORD-20260917-001", null, TENANT).get("granularity"))
                .isEqualTo("order");

        // ③ 加工单 qr_token（打印二维码内容）
        when(orderMapper.selectById(anyString())).thenReturn(null);
        when(orderMapper.selectOne(any())).thenReturn(null);
        when(processingOrderMapper.selectOne(argThatWrapper("qr_token"))).thenReturn(processingOrder());
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order());
        assertThat(service.resolve(OLD_CODE, null, TENANT).get("granularity")).isEqualTo("order");

        // ④ 加工单号 processing_order_no（工人端「手输加工单号」兜底）
        when(processingOrderMapper.selectOne(argThatWrapper("qr_token"))).thenReturn(null);
        when(processingOrderMapper.selectOne(argThatWrapper("processing_order_no")))
                .thenReturn(processingOrder());
        assertThat(service.resolve(PO_NO, null, TENANT).get("granularity")).isEqualTo("order");
    }

    // ============================================================ ②′ 旧码收口（issue #4794）

    @Test
    @DisplayName("🔴 旧码收口：选完套 + 部位 ⇒ 部位级视图（与**新码**同一份推断），needs_selection 清空")
    void legacySelectionResolvesToSetPositionView() {
        stubLegacySelectionScan();

        Map<String, Object> result = service.resolve(OLD_CODE, null, SET_ID, ITEM_GAUZE, TENANT);

        // 改前：set_id/order_item_id 无入参可给 ⇒ 恒 `granularity="order"`（D1：无路可走）
        assertThat(result.get("granularity")).isEqualTo("set_position");
        assertThat(result.get("set_no")).isEqualTo(SET_NO);
        assertThat(result.get("processing_order_no")).isEqualTo(PO_NO);
        assertThat(position(result).get("order_item_id")).isEqualTo(ITEM_GAUZE);
        assertThat(result.get("needs_selection")).isEqualTo(List.of());
        // 该部位只剩这一道待做 ⇒ 选中它（determined_by=only；issue #9851 不再按 seq 推断）
        assertThat(operation(result).get("operation_id")).isEqualTo("op-4");
        assertThat(operation(result).get("determined_by")).isEqualTo("only");
        assertThat(result.get("completed")).isEqualTo(false);
    }

    @Test
    @DisplayName("🔴 旧码收口 + 防呆④：所选部位之外的工序（一键改）⇒ 422 OPERATION_NOT_IN_SCAN_TARGET")
    void legacySelectionCrossPositionPickIsRefused() {
        stubLegacySelectionScan();

        assertThatThrownBy(() -> service.resolve(OLD_CODE, "op-1", SET_ID, ITEM_GAUZE, TENANT))
                .isInstanceOfSatisfying(BusinessException.class, e -> {
                    assertThat(e.getCode()).isEqualTo("OPERATION_NOT_IN_SCAN_TARGET");
                    assertThat(e.getHttpStatus()).isEqualTo(422);
                });
    }

    @Test
    @DisplayName("🔴 反向护栏：**新码**不读 setId/orderItemId（码已给出套 × 部位 ⇒ 对已有新码零影响）")
    void newCodeIgnoresSelectionArguments() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        // 硬塞一个**别的**套 + 别的部位 ⇒ 仍按码给的部位解析
        Map<String, Object> result = service.resolve(NEW_CODE, null, "set-hacked", ITEM_GAUZE, TENANT);

        assertThat(result.get("granularity")).isEqualTo("set_position");
        assertThat(position(result).get("order_item_id")).isEqualTo(ITEM_CLOTH);
        assertThat(result.get("set_no")).isEqualTo(SET_NO);
        assertThat(result.get("operation")).isNull();
        assertThat(alternatives(result)).extracting(a -> String.valueOf(a.get("operation_id")))
                .containsExactly("op-2", "op-3", "op-9");
    }

    @Test
    @DisplayName("旧码收口：只给 order_item_id（不给 set_id）也能定位一件（V273 件 = 商品行）")
    void legacySelectionOnlyNeedsOrderItemId() {
        stubLegacySelectionScan();

        Map<String, Object> result = service.resolve(OLD_CODE, null, null, ITEM_GAUZE, TENANT);

        assertThat(result.get("granularity")).isEqualTo("set_position");
        assertThat(position(result).get("order_item_id")).isEqualTo(ITEM_GAUZE);
        assertThat(result.get("needs_selection")).isEqualTo(List.of());
        // 套号只随视图展示（不是定位键）
        assertThat(result.get("set_no")).isEqualTo(SET_NO);
    }

    @Test
    @DisplayName("旧码收口：传别的套号不影响件定位（套号只展示、不参与校验）")
    void foreignSetIdIsIgnoredForPieceIdentity() {
        stubLegacySelectionScan();

        Map<String, Object> result = service.resolve(OLD_CODE, null, "set-other", ITEM_GAUZE, TENANT);

        assertThat(result.get("granularity")).isEqualTo("set_position");
        assertThat(position(result).get("order_item_id")).isEqualTo(ITEM_GAUZE);
        assertThat(result.get("set_no")).isEqualTo(SET_NO);
    }

    @Test
    @DisplayName("🔴 旧码收口（越权面）：所选商品行不在本次扫码的加工单 ⇒ 422（不按别人的单记账）")
    void selectionPositionOutsideOrderIsRefused() {
        stubLegacySelectionScan();

        assertThatThrownBy(() -> service.resolve(OLD_CODE, null, SET_ID, "oi-nope", TENANT))
                .isInstanceOfSatisfying(BusinessException.class,
                        e -> assertThat(e.getCode()).isEqualTo("SCAN_SELECTION_NOT_IN_ORDER"));
    }

    @Test
    @DisplayName("🔴 旧码收口：只给套号（没给商品行）⇒ 仍是降级形态 needs_selection（不静默解析）")
    void halfSelectionStillDegrades() {
        stubLegacySelectionScan();

        Map<String, Object> result = service.resolve(OLD_CODE, null, SET_ID, null, TENANT);

        assertThat(result.get("granularity")).isEqualTo("order");
        assertThat(result.get("needs_selection")).isEqualTo(List.of("piece"));
        assertThat(result.get("set_no")).isNull();
    }

    @Test
    @DisplayName("🔴 旧码收口：解析仍是**只读**（选完套/部位也不写库）")
    void legacySelectionResolveIsReadOnly() {
        stubLegacySelectionScan();

        service.resolve(OLD_CODE, null, SET_ID, ITEM_GAUZE, TENANT);

        verify(orderSetMapper, never()).insert(any(ProcessingOrderSet.class));
        verify(orderSetMapper, never()).updateById(any(ProcessingOrderSet.class));
        verify(positionOperationMapper, never()).insert(any(ProcessingPositionOperation.class));
        verify(positionOperationMapper, never()).updateById(any(ProcessingPositionOperation.class));
        verify(processingOrderMapper, never()).updateById(any(ProcessingOrder.class));
        verify(orderMapper, never()).updateById(any(Order.class));
    }

    @Test
    @DisplayName("五形态全不命中 ⇒ 404（既有行为保留）")
    void unknownCodeIsNotFound() {
        when(orderMapper.selectById(anyString())).thenReturn(null);
        when(orderMapper.selectOne(any())).thenReturn(null);
        when(processingOrderMapper.selectOne(any())).thenReturn(null);

        assertThatThrownBy(() -> service.resolve("NOPE-404", null, TENANT))
                .isInstanceOfSatisfying(BusinessException.class,
                        e -> assertThat(e.getCode()).isEqualTo("NOT_FOUND"));
    }

    // ============================================================ 只读（幂等）

    @Test
    @DisplayName("解析与推断**不写库**（本切片是只读面；报工主闭环 = 切片 ②）")
    void resolveIsReadOnly() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());

        service.resolve(NEW_CODE, null, TENANT);

        verify(setPartTokenMapper, never()).insert(any(ProcessingSetPartToken.class));
        verify(setPartTokenMapper, never()).updateById(any(ProcessingSetPartToken.class));
        verify(setPartTokenMapper, never()).deleteById(anyString());
        verify(orderSetMapper, never()).insert(any(ProcessingOrderSet.class));
        verify(orderSetMapper, never()).updateById(any(ProcessingOrderSet.class));
        verify(positionOperationMapper, never()).insert(any(ProcessingPositionOperation.class));
        verify(positionOperationMapper, never()).updateById(any(ProcessingPositionOperation.class));
        verify(orderItemMapper, never()).insert(any(OrderItem.class));
        verify(orderItemMapper, never()).updateById(any(OrderItem.class));
        verify(processingOrderMapper, never()).insert(any(ProcessingOrder.class));
        verify(processingOrderMapper, never()).updateById(any(ProcessingOrder.class));
        verify(orderMapper, never()).insert(any(Order.class));
        verify(orderMapper, never()).updateById(any(Order.class));
    }

    // ============================================================ 夹具

    @Test
    @DisplayName("§3.1 的 stalled 键（issue #4776 / #9851）：没开工且工序实例创建已超阈值 ⇒ kind=not_started（按 createdAt）")
    void stalledKeyIsEmittedWithCriterion() {
        ProcessingPositionOperation waiting =
                op("op-2", ITEM_CLOTH, "布帘", "布艺遮光帘A", 2, "定型-布", "11", "0");
        waiting.setCreatedAt(OffsetDateTime.now().minusHours(6));
        stubNewTokenScan(ITEM_CLOTH, List.of(
                op("op-1", ITEM_CLOTH, "布帘", "布艺遮光帘A", 1, "精裁-布", "11", "11"),
                waiting));

        Map<String, Object> result = service.resolve(NEW_CODE, null, TENANT);

        Map<String, Object> stalled = stalled(result);
        assertThat(stalled.keySet())
                .as("issue #9851：stalled 只有这 5 个键（无 predecessor_* 键）")
                .containsExactlyInAnyOrder("kind", "state", "stalled_hours", "threshold_hours",
                        "threshold_source");
        assertThat(stalled.get("kind")).isEqualTo(ProductionStuckPointService.KIND_NOT_STARTED);
        assertThat(stalled.get("state")).isEqualTo(ProductionStuckPointService.STATE_NOT_STARTED);
        assertThat(stalled).doesNotContainKeys("predecessor_operation_id", "predecessor_seq",
                "predecessor_done", "predecessor_done_at");
        // 「卡了多久」= now - 本道 createdAt（**不是** updated_at、也不看任何“前道”）
        assertThat((Double) stalled.get("stalled_hours")).isGreaterThan(5.9);
        assertThat(stalled.get("threshold_source")).isEqualTo("default");
    }

    // ============================================================ ④ 码值归一：短码 / 整条 URL（issue #4946）

    @Test
    @DisplayName("🔴 短码（8 位 Crockford）⇒ 与裸 token **逐键相同**的部位级视图（同一行的两种表示）")
    void shortCodeResolvesToSameViewAsBareToken() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());
        when(setPartTokenMapper.selectOne(any())).thenReturn(partTokenWithShortCode(ITEM_CLOTH));
        Map<String, Object> byBareToken = service.resolve(NEW_CODE, null, TENANT);

        // 短码形态：**只有** selectByShortCode 能命中（selectOne 恒 null ⇒ 裸 token 路径不成立，
        // 否则这条判据会被「短码其实走了 token 路径」喂绿）
        when(setPartTokenMapper.selectOne(any())).thenReturn(null);
        when(setPartTokenMapper.selectByShortCode(SHORT_CODE)).thenReturn(partTokenWithShortCode(ITEM_CLOTH));
        Map<String, Object> byShortCode = service.resolve(SHORT_CODE, null, TENANT);

        assertThat(byShortCode).as("短码与裸 token 必须给出同一份视图").isEqualTo(byBareToken);
        assertThat(byShortCode.get("granularity")).isEqualTo("set_position");
        assertThat(position(byShortCode).get("order_item_id")).isEqualTo(ITEM_CLOTH);
        assertThat(byShortCode.get("operation")).isNull();
        assertThat(alternatives(byShortCode))
                .extracting(a -> String.valueOf(a.get("operation_id")))
                .containsExactly("op-2", "op-3", "op-9");
    }

    @Test
    @DisplayName("🔴 短码手输形态：Crockford 别名（O→0）+ 小写 ⇒ 复用既有归一化后命中同一行")
    void shortCodeHandInputIsNormalizedBeforeLookup() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());
        when(setPartTokenMapper.selectOne(any())).thenReturn(null);
        when(setPartTokenMapper.selectByShortCode(SHORT_CODE)).thenReturn(partTokenWithShortCode(ITEM_CLOTH));

        Map<String, Object> result = service.resolve(SHORT_CODE_TYPO, null, TENANT);

        assertThat(result.get("granularity")).isEqualTo("set_position");
        assertThat(position(result).get("order_item_id")).isEqualTo(ITEM_CLOTH);
        verify(setPartTokenMapper).selectByShortCode(SHORT_CODE);
    }

    @Test
    @DisplayName("🔴 整条印刷 URL：`/s/<短码>` 与 `/b/report/?t=<token>&tenant_id=…` 都能解析（小程序直传扫码原文）")
    void printedUrlFormsResolve() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());
        when(setPartTokenMapper.selectOne(any())).thenReturn(null);
        when(setPartTokenMapper.selectByShortCode(SHORT_CODE)).thenReturn(partTokenWithShortCode(ITEM_CLOTH));

        Map<String, Object> shortLink = service.resolve(
                "https://app.migaozn.com/s/" + SHORT_CODE, null, TENANT);
        assertThat(shortLink.get("granularity")).as("纸上的码 = 整条 HTTPS URL（设计 §1.2）")
                .isEqualTo("set_position");
        assertThat(position(shortLink).get("order_item_id")).isEqualTo(ITEM_CLOTH);

        when(setPartTokenMapper.selectOne(any())).thenReturn(partToken(ITEM_CLOTH));
        Map<String, Object> reportPage = service.resolve(
                "https://app.migaozn.com/b/report/?t=" + NEW_CODE + "&tenant_id=3", null, TENANT);
        assertThat(reportPage.get("granularity")).as("query 里的 t/token/code 先取出再解析")
                .isEqualTo("set_position");
        // issue #7899 只换 302 目标、**不改解析面**：旧落点 `/b/?t=`（缓存/历史链接里仍在）照样要能解析
        Map<String, Object> legacyForm = service.resolve(
                "https://app.migaozn.com/b/?t=" + NEW_CODE + "&tenant_id=3", null, TENANT);
        assertThat(legacyForm.get("granularity")).as("旧落点形态继续可用（只加不改）")
                .isEqualTo("set_position");
        assertThat(position(reportPage).get("order_item_id")).isEqualTo(ITEM_CLOTH);

        // 兼容期旧落点（`/b/report/?t=`，issue #7879 之前的 302 目标）：印刷品与聊天记录里都还在 ⇒
        // 解析面**照旧认**（"只换落地面、不换参数"的直接后果）。判据强度只增不减。
        when(setPartTokenMapper.selectOne(any())).thenReturn(partToken(ITEM_CLOTH));
        Map<String, Object> legacyLanding = service.resolve(
                "https://app.migaozn.com/b/report/?t=" + NEW_CODE + "&tenant_id=3", null, TENANT);
        assertThat(legacyLanding.get("granularity")).as("旧落地形态不被新落点挤掉").isEqualTo("set_position");

        // hash 形态（`#t=`）：与前端 helper `parseScanInput` 的接受面**同一份口径**（不产第二份规则）
        when(setPartTokenMapper.selectOne(any())).thenReturn(null);
        when(setPartTokenMapper.selectByShortCode(SHORT_CODE)).thenReturn(partTokenWithShortCode(ITEM_CLOTH));
        Map<String, Object> hashForm = service.resolve(
                "https://app.migaozn.com/b/#t=" + SHORT_CODE, null, TENANT);
        assertThat(hashForm.get("granularity")).isEqualTo("set_position");
    }

    @Test
    @DisplayName("🔴 越权面：别的租户的短码 ⇒ **不解出**（跨租户查询 + fail-closed，回落既有四形态）")
    void shortCodeOfAnotherTenantIsNotResolved() {
        stubLegacyQrTokenScan();
        when(setPartTokenMapper.selectByShortCode(SHORT_CODE)).thenReturn(
                ProcessingSetPartToken.builder()
                        .id("tok-other-tenant").tenantId(999L).processingOrderId(PO_ID)
                        .setId(SET_ID).orderItemId(ITEM_GAUZE).positionKind("纱帘")
                        .token(NEW_CODE).shortCode(SHORT_CODE).deleted(0)
                        .build());

        Map<String, Object> result = service.resolve(SHORT_CODE, null, TENANT);

        verify(setPartTokenMapper).selectByShortCode(SHORT_CODE);
        assertThat(result.get("granularity"))
                .as("别人的码不得解析到本租户的部位 ⇒ 走既有降级路径（绝不按别人的单记账）")
                .isEqualTo("order");
        assertThat(result.get("position")).isNull();
        assertThat(result.get("set_no")).isNull();
    }

    @Test
    @DisplayName("🔴 撤销语义（设计 §1.3.1）：短码行在但 token 已置 NULL ⇒ 不解出（与裸 token 同款）")
    void revokedShortCodeIsNotResolved() {
        stubLegacyQrTokenScan();
        when(setPartTokenMapper.selectByShortCode(SHORT_CODE)).thenReturn(
                ProcessingSetPartToken.builder()
                        .id("tok-revoked").tenantId(TENANT).processingOrderId(PO_ID)
                        .setId(SET_ID).orderItemId(ITEM_CLOTH).positionKind("布帘")
                        .token(null).shortCode(SHORT_CODE).deleted(0)
                        .build());

        Map<String, Object> result = service.resolve(SHORT_CODE, null, TENANT);

        verify(setPartTokenMapper).selectByShortCode(SHORT_CODE);
        assertThat(result.get("granularity"))
                .as("撤销 = 置 NULL ⇒ 解析不到（作废的纸不得还能报工）")
                .isEqualTo("order");
        assertThat(result.get("position")).isNull();
    }

    // ============================================================ 成品入库可见性（issue #10139）

    @Test
    @DisplayName("🔴 非打包工人扫已入库件 ⇒ finished_inbound 为 null（不泄漏入库卡/打印标签），本套工序照旧全量")
    void nonPackWorkerDoesNotSeeFinishedInbound() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());
        when(finishedGoodsService.isPackWorker(TENANT, PO_ID, "w-cut", List.of("下料"))).thenReturn(false);
        ReflectionTestUtils.setField(service, "finishedGoodsService", finishedGoodsService);
        try {
            Map<String, Object> result = service.resolve(
                    NEW_CODE, null, null, null, TENANT, List.of("下料"), "w-cut");

            assertThat(result.get("finished_inbound")).isNull();
            assertThat(overview(result)).as("本套工序不做权限管控，仍要全量可见").isNotNull();
            verify(finishedGoodsService, never()).completedInboundView(anyLong(), anyString());
        } finally {
            ReflectionTestUtils.setField(service, "finishedGoodsService", null);
        }
    }

    @Test
    @DisplayName("打包工序工人扫已入库件 ⇒ finished_inbound 照旧下发（入库单/仓位/标签）")
    void packWorkerStillSeesFinishedInbound() {
        stubNewTokenScan(ITEM_CLOTH, standardOps());
        Map<String, Object> inbound = Map.of("bin_code", "A-01", "inbound_no", "RK-001");
        when(finishedGoodsService.isPackWorker(TENANT, PO_ID, "w-pack", List.of("打包"))).thenReturn(true);
        when(finishedGoodsService.completedInboundView(TENANT, NEW_CODE)).thenReturn(inbound);
        ReflectionTestUtils.setField(service, "finishedGoodsService", finishedGoodsService);
        try {
            Map<String, Object> result = service.resolve(
                    NEW_CODE, null, null, null, TENANT, List.of("打包"), "w-pack");

            assertThat(result.get("finished_inbound")).isEqualTo(inbound);
        } finally {
            ReflectionTestUtils.setField(service, "finishedGoodsService", null);
        }
    }

    @Test
    @DisplayName("类级守卫：成品帘的 finished_inbound 只允许经 isPackWorker 门控；专属件码走另一条独立分支")
    void finishedInboundIsOnlyInjectedBehindPackWorkerGate() throws Exception {
        java.nio.file.Path file = java.nio.file.Path.of(
                "src/main/java/com/migao/admin/service/ProductionScanService.java");
        java.util.List<String> code = java.nio.file.Files.readAllLines(file).stream()
                .filter((line) -> {
                    String trimmed = line.trim();
                    return !trimmed.startsWith("//") && !trimmed.startsWith("*") && !trimmed.startsWith("/*");
                })
                .toList();
        java.util.List<Integer> hits = new ArrayList<>();
        for (int i = 0; i < code.size(); i++) {
            if (code.get(i).contains("put(\"finished_inbound\"")) {
                hits.add(i);
            }
        }
        // 两处：成品部位码（受打包门控） + 专属件码（V260 / #10438：扫专属唛本人要取件入库，不走打包门控）
        assertThat(hits).as("finished_inbound 只允许这两处下发（第三处 = 又绕开权限面）").hasSize(2);
        int gated = 0;
        for (int at : hits) {
            String window = String.join("\n", code.subList(Math.max(0, at - 8), Math.min(code.size(), at + 2)));
            if (window.contains("isPackWorker")) {
                gated++;
                continue;
            }
            assertThat(window).as("未经过 isPackWorker 的那一处必须是专属件码分支")
                    .contains("optionToken.getToken()");
        }
        assertThat(gated).as("成品帘部位码的下发必须保留 isPackWorker 门控").isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 改单作废旧加工单后：旧部位码按订单套数（商品行）映射到新活跃加工单，旧码可继续报工并提示订单被修改（issue #10418）")
    void oldPartTokenAfterOrderEditMapsToActiveProcessingOrder() {
        ProcessingOrder oldPo = processingOrder();
        oldPo.setStatus("cancelled");
        oldPo.setItemsSnapshot(List.of(Map.of("itemId", ITEM_CLOTH)));
        ProcessingOrder activePo = processingOrder();
        activePo.setId("po-new");
        activePo.setProcessingOrderNo("JG-NEW");
        activePo.setStatus("generated");
        activePo.setItemsSnapshot(List.of(Map.of("itemId", "oi-new-cloth")));
        ProcessingOrderSet newSet = ProcessingOrderSet.builder()
                .id("set-new").tenantId(TENANT).processingOrderId("po-new")
                .setIndex(14).setNo("JG-NEW-014").positionItemIds(List.of("oi-new-cloth")).deleted(0).build();
        ProcessingPositionOperation newOp = ProcessingPositionOperation.builder()
                .id("op-new-1").tenantId(TENANT).processingOrderId("po-new").setId("set-new")
                .orderItemId("oi-new-cloth").positionKind("布帘").positionName("布艺遮光帘A")
                .seq(1).operationName("精裁-布").groupName("车位").unit("米")
                .qty(new BigDecimal("11")).doneQty(BigDecimal.ZERO).qtySource("fabric_meters")
                .unitPrice(new BigDecimal("3.50")).isMustFinish(false).isStartMarker(false)
                .status("pending").deleted(0).build();

        when(setPartTokenMapper.selectOne(any())).thenReturn(partToken(ITEM_CLOTH));
        when(orderSetMapper.selectById(SET_ID)).thenReturn(set(SET_ID, SET_NO, 14, 0));
        when(processingOrderMapper.selectById(PO_ID)).thenReturn(oldPo);
        when(processingOrderMapper.selectActiveByOrderId(ORDER_ID, TENANT)).thenReturn(activePo);
        when(orderSetMapper.selectList(any())).thenReturn(List.of(newSet));
        when(positionOperationMapper.selectList(any())).thenReturn(List.of(newOp));
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order());

        Map<String, Object> result = service.resolve(NEW_CODE, null, TENANT);

        assertThat(result.get("processing_order_no")).isEqualTo("JG-NEW");
        assertThat(result.get("set_no")).isEqualTo("JG-NEW-014");
        assertThat(position(result).get("order_item_id")).isEqualTo("oi-new-cloth");
        assertThat(operation(result).get("operation_id")).isEqualTo("op-new-1");
        assertThat(result.get("order_modified")).isEqualTo(Boolean.TRUE);
        assertThat(String.valueOf(result.get("order_modified_notice"))).contains("订单已被修改过");
    }

    @Test
    @DisplayName("🔴 改单后操作员确认截停生产流程 ⇒ 旧码扫码给明确「生产已截停」信息并拒绝（不是 404，issue #10418）")
    void stoppedProductionGivesExplicitMessage() {
        ProcessingOrder stopped = processingOrder();
        stopped.setStatus("cancelled");
        stopped.setCancelledReason(ProcessingOrderService.CANCEL_REASON_ORDER_MODIFIED_STOPPED);
        when(setPartTokenMapper.selectOne(any())).thenReturn(partToken(ITEM_CLOTH));
        when(orderSetMapper.selectById(SET_ID)).thenReturn(set(SET_ID, SET_NO, 14, 0));
        when(processingOrderMapper.selectById(PO_ID)).thenReturn(stopped);

        assertThatThrownBy(() -> service.resolve(NEW_CODE, null, TENANT))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "PRODUCTION_STOPPED")
                .hasFieldOrPropertyWithValue("httpStatus", 409)
                .hasMessageContaining("截停生产流程")
                .hasMessageContaining("不能继续报工");
    }

    /** 标准一套：布帘 3 道（1 已完成 / 2 待做）+ 纱帘 1 道（已完成）+ 套级「外帘打卷」待做。 */
    private List<ProcessingPositionOperation> standardOps() {
        return List.of(
                op("op-1", ITEM_CLOTH, "布帘", "布艺遮光帘A", 1, "精裁-布", "11", "11"),
                op("op-2", ITEM_CLOTH, "布帘", "布艺遮光帘A", 2, "定型-布", "11", "0"),
                op("op-3", ITEM_CLOTH, "布帘", "布艺遮光帘A", 3, "复烫-布", "11", "0"),
                op("op-4", ITEM_GAUZE, "纱帘", "纱帘B", 1, "精裁-纱", "8", "8"),
                op("op-9", ITEM_CLOTH, "布帘", "布艺遮光帘A", 9, "外帘打卷", "1", "0"));
    }

    private void stubNewTokenScan(String scannedItemId, List<ProcessingPositionOperation> ops) {
        when(setPartTokenMapper.selectOne(any())).thenReturn(partToken(scannedItemId));
        when(orderSetMapper.selectById(SET_ID)).thenReturn(set(SET_ID, SET_NO, 14, 0));
        when(processingOrderMapper.selectById(PO_ID)).thenReturn(processingOrder());
        when(positionOperationMapper.selectList(any())).thenReturn(ops);
    }

    /** 旧码（加工单级 qr_token）路径：新码未命中 ⇒ 走**真实**的四形态解析。 */
    private void stubLegacyQrTokenScan() {        when(setPartTokenMapper.selectOne(any())).thenReturn(null);
        when(orderMapper.selectById(OLD_CODE)).thenReturn(null);
        when(orderMapper.selectOne(any())).thenReturn(null);
        when(processingOrderMapper.selectOne(any())).thenReturn(processingOrder());
        when(orderMapper.selectById(ORDER_ID)).thenReturn(order());
        when(processingOrderMapper.selectActiveByOrderId(ORDER_ID, TENANT)).thenReturn(processingOrder());
        when(orderSetMapper.selectList(any())).thenReturn(List.of(
                set(FIRST_SET_ID, FIRST_SET_NO, 1, 0),
                set(SET_ID, SET_NO, 14, 0)));
        when(positionOperationMapper.selectList(any())).thenReturn(List.of(
                op("op-1", ITEM_CLOTH, "布帘", "布艺遮光帘A", 1, "精裁-布", "11", "0", FIRST_SET_ID),
                op("op-4", ITEM_GAUZE, "纱帘", "纱帘B", 1, "精裁-纱", "8", "0", SET_ID)));
    }

    @Test
    @DisplayName("🔴 免选（2026-11-01 用户裁定）：整单只有一套 × 一个部位 ⇒ 直接部位级视图，不进选择屏")
    void legacyTokenAutoResolvesWhenOnlyOneSetAndOnePosition() {
        stubLegacyQrTokenScan();
        when(orderSetMapper.selectList(any())).thenReturn(List.of(set(SET_ID, SET_NO, 14, 0)));
        when(positionOperationMapper.selectList(any())).thenReturn(List.of(
                op("op-4", ITEM_GAUZE, "纱帘", "纱帘B", 1, "精裁-纱", "8", "0", SET_ID)));
        when(orderSetMapper.selectById(SET_ID)).thenReturn(set(SET_ID, SET_NO, 14, 0));

        Map<String, Object> result = service.resolve(OLD_CODE, null, TENANT);

        // 选与不选没有第二个可能 ⇒ 不该再把「选哪一套/哪个部位」推给工人
        assertThat(result.get("granularity")).isEqualTo("set_position");
        assertThat(result.get("needs_selection")).isEqualTo(List.of());
        assertThat(result.get("set_no")).isEqualTo(SET_NO);
    }

    /** 旧码 + 工人选了（套, 部位）：该套的实例行就位（与 `selections` 清单**同一份**来源）。 */
    private void stubLegacySelectionScan() {
        stubLegacyQrTokenScan();
        when(orderSetMapper.selectById(SET_ID)).thenReturn(set(SET_ID, SET_NO, 14, 0));
    }

    private ProcessingSetPartToken partToken(String orderItemId) {
        return ProcessingSetPartToken.builder()
                .id("tok-1").tenantId(TENANT).processingOrderId(PO_ID).setId(SET_ID)
                .orderItemId(orderItemId)
                .positionKind(ITEM_CLOTH.equals(orderItemId) ? "布帘" : "纱帘")
                .pieceKind(ProcessingSetPartToken.KIND_PART)
                .token(NEW_CODE).deleted(0)
                .build();
    }

    /** 专属件码（V260 / issue #10438）：与成品部位码不同行、不同 token。 */
    private ProcessingSetPartToken optionToken(String optionName) {
        return ProcessingSetPartToken.builder()
                .id("tok-option").tenantId(TENANT).processingOrderId(PO_ID).setId(SET_ID)
                .orderItemId(ITEM_CLOTH).positionKind("布帘")
                .pieceKind(ProcessingSetPartToken.KIND_OPTION).optionName(optionName)
                .token(NEW_CODE).deleted(0)
                .build();
    }

    private void stubOptionTokenScan(String scannedItemId, List<ProcessingPositionOperation> ops,
                                     ProcessingSetPartToken token) {
        when(setPartTokenMapper.selectOne(any())).thenReturn(token);
        when(orderSetMapper.selectById(SET_ID)).thenReturn(set(SET_ID, SET_NO, 14, 0));
        when(processingOrderMapper.selectById(PO_ID)).thenReturn(processingOrder());
        when(positionOperationMapper.selectList(any())).thenReturn(ops);
    }

    /** 带**短码**的码行（同一行的两种表示：token + short_code，issue #4946）。 */
    private ProcessingSetPartToken partTokenWithShortCode(String orderItemId) {
        ProcessingSetPartToken row = partToken(orderItemId);
        row.setShortCode(SHORT_CODE);
        return row;
    }

    private ProcessingOrderSet set(String id, String setNo, int index, Integer deleted) {
        return ProcessingOrderSet.builder()
                .id(id).tenantId(TENANT).processingOrderId(PO_ID)
                .setIndex(index).setNo(setNo).deleted(deleted)
                .build();
    }

    private ProcessingPositionOperation op(String id, String itemId, String positionKind,
                                           String positionName, int seq, String operationName,
                                           String qty, String doneQty) {
        return op(id, itemId, positionKind, positionName, seq, operationName, qty, doneQty, null, SET_ID);
    }

    private ProcessingPositionOperation op(String id, String itemId, String positionKind,
                                           String positionName, int seq, String operationName,
                                           String qty, String doneQty, OffsetDateTime doneAt) {
        return op(id, itemId, positionKind, positionName, seq, operationName, qty, doneQty, doneAt, SET_ID);
    }

    private ProcessingPositionOperation op(String id, String itemId, String positionKind,
                                           String positionName, int seq, String operationName,
                                           String qty, String doneQty, String setId) {
        return op(id, itemId, positionKind, positionName, seq, operationName, qty, doneQty, null, setId);
    }

    private ProcessingPositionOperation op(String id, String itemId, String positionKind,
                                           String positionName, int seq, String operationName,
                                           String qty, String doneQty, OffsetDateTime doneAt,
                                           String setId) {
        BigDecimal planned = new BigDecimal(qty);
        BigDecimal done = new BigDecimal(doneQty);
        return ProcessingPositionOperation.builder()
                .id(id).tenantId(TENANT).processingOrderId(PO_ID).setId(setId)
                .orderItemId(itemId).positionKind(positionKind).positionName(positionName)
                .seq(seq).operationName(operationName).groupName("车位").unit("米")
                .qty(planned).doneQty(done).qtySource("fabric_meters")
                .unitPrice(new BigDecimal("3.50"))
                .isMustFinish(false).isStartMarker(false)
                .status(done.compareTo(planned) >= 0 ? "done" : "pending")
                .doneAt(doneAt).deleted(0)
                .build();
    }

    /** 工序库（判部位级 / 套级的唯一来源）：`scope='set'` = 套级。 */
    private Map<String, Map<String, Object>> catalog() {
        Map<String, Map<String, Object>> catalog = new LinkedHashMap<>();
        for (String name : List.of("精裁-布", "定型-布", "复烫-布", "精裁-纱")) {
            catalog.put(name, Map.of("scope", "position"));
        }
        catalog.put("外帘打卷", Map.of("scope", "set"));
        return catalog;
    }

    private Order order() {
        Order o = new Order();
        o.setId(ORDER_ID);
        o.setTenantId(TENANT);
        o.setOrderNo("ORD-20260917-001");
        o.setStatus("producing");
        o.setDeleted(0);
        return o;
    }

    private ProcessingOrder processingOrder() {
        ProcessingOrder po = new ProcessingOrder();
        po.setId(PO_ID);
        po.setTenantId(TENANT);
        po.setOrderId(ORDER_ID);
        po.setProcessingOrderNo(PO_NO);
        po.setStatus("in_processing");
        po.setDeleted(0);
        return po;
    }

    /** 按 WHERE 片段里的列名匹配 QueryWrapper（区分 ③ qr_token 与 ④ processing_order_no）。 */
    private static Wrapper<ProcessingOrder> argThatWrapper(String column) {
        return org.mockito.ArgumentMatchers.argThat(
                w -> w != null && w.getSqlSegment() != null && w.getSqlSegment().contains(column));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> operation(Map<String, Object> result) {
        return (Map<String, Object>) result.get("operation");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> carrier(Map<String, Object> operation) {
        return (Map<String, Object>) operation.get("carrier");
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> positionsOf(Map<String, Object> selection) {
        return (List<Map<String, Object>>) selection.get("positions");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> position(Map<String, Object> result) {
        return (Map<String, Object>) result.get("position");
    }

    /** 一屏输出里的卡点键（切片 ③，issue #4776；设计 §3.1）。 */
    @SuppressWarnings("unchecked")
    private static Map<String, Object> stalled(Map<String, Object> result) {
        return (Map<String, Object>) result.get("stalled");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> progress(Map<String, Object> result) {
        return (Map<String, Object>) result.get("set_progress");
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> alternatives(Map<String, Object> result) {
        return (List<Map<String, Object>>) result.get("alternatives");
    }

    /** 本套工序总览（issue #7965：绑定工人版只留他那道）。 */
    @SuppressWarnings("unchecked")
    private static Map<String, Object> overview(Map<String, Object> result) {
        return (Map<String, Object>) result.get("set_overview");
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> overviewPositions(Map<String, Object> result) {
        return (List<Map<String, Object>>) overview(result).get("positions");
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> overviewOperations(Map<String, Object> position) {
        return (List<Map<String, Object>>) position.get("operations");
    }

    /** 精裁输出清单（给裁床的「裁多长 × 几片」，issue #5693）。 */
    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> cutPlan(Map<String, Object> result) {
        return (List<Map<String, Object>>) overview(result).get("cut_plan");
    }

    /**
     * 递归收集响应里**所有**工序行的 `logical_name`（issue #7965 的类级判据）。
     *
     * <p>为什么按结构扫而不是点名键：本单的缺陷形态是「服务端把全量工序下发给只该看自己那份的角色」，
     * 而响应里可以承载工序行的键会继续新增（`operation` / `positions[].operations[]` 已经两个）
     * ⇒ 点名键的判据抓不住下一个键。这条只认「带 {@code logical_name} 的表」= 工序行的形状。</p>
     */
    private static void collectLogicalNames(Object node, List<String> out) {
        if (node instanceof Map<?, ?> map) {
            Object name = map.get("logical_name");
            if (name != null) {
                out.add(String.valueOf(name));
            }
            for (Object value : map.values()) {
                collectLogicalNames(value, out);
            }
        } else if (node instanceof List<?> list) {
            for (Object item : list) {
                collectLogicalNames(item, out);
            }
        }
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> selections(Map<String, Object> result) {
        return (List<Map<String, Object>>) result.get("selections");
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> pieceSelections(Map<String, Object> result) {
        return (List<Map<String, Object>>) result.get("piece_selections");
    }
}
