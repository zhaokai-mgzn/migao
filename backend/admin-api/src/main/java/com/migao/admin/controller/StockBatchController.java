package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.BatchLossViews;
import com.migao.admin.dto.BatchStockViews;
import com.migao.admin.dto.BatchStocktakeRequest;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.dto.SavingMetricViews;
import com.migao.admin.entity.StockBatchConsumption;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.BatchStocktakeService;
import com.migao.admin.service.StockBatchClosureService;
import com.migao.admin.service.StockBatchConsumptionService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.util.List;

/**
 * 批次账只读查询（V116，issue #5145 阶段 1）。
 *
 * <p>**9 个 GET 端点**（逐条可数；⚠️ 原写「四个读面……另有一个消耗台账分页端点」是 #5159 之前的
 * 旧账 —— 两个省料端点长进来后没人改这句。条数现由
 * `tests/unit_ci_workflows/test_agent_permission_parity.py` 判据 13 钉住：**增删端点必须同批改这里**）：
 * ① 批次余量（派生 = 入库量 − Σ消耗）；② 剩余量分布（四档）；③ 对账
 * （{@code Σ批次余量} vs {@code product_skus.stock} 的差额 —— 路线 A 的交换条件）；
 * ④ 派工候选 + 建议值（生成加工单界面用）；⑤ 消耗台账分页（按批次 / 加工单 / 订单都能查回来）；
 * ⑥ 省料度量看板 + ⑦ 省料趋势（issue #5159，见下方两条端点各自的 javadoc）；
 * ⑧ **批次余量分页**（issue #7604，库存明细页首屏的默认列表 —— 与 ① 的分工见该端点 javadoc）；
 * ⑨ **批次损耗统计**（V277 / issue #10745，按批次 + 汇总，口径 = 入库 − 累计裁出，结清时结算）。</p>
 *
 * <p><b>写端点只有 1 个</b>（V143 / issue #5865）：{@code POST /stocktake} 按批次盘点。
 * 它**不自己写库**：差异经 {@code StockBatchConsumptionService#applyStocktake} 落批次分录，
 * 再经 {@code StockLedgerService#record} 落销售台账，两段在 {@code BatchStocktakeService#stocktake}
 * 的**同一个事务**里（批次账其余写入仍是库存变更的既有实现点：加工单生成 / 作废驱动）。</p>
 *
 * <p>权限复用商品域：读面 {@code product:list}、盘点写面 {@code product:create}
 * （批次/库存属于商品管理，不新造权限点 —— 新权限点需要配角色/种子数据，本 issue 不含权限模型变更）。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/batch-stock")
@RequiredArgsConstructor
public class StockBatchController {

    private final StockBatchConsumptionService stockBatchConsumptionService;

    private final BatchStocktakeService batchStocktakeService;

    private final StockBatchClosureService stockBatchClosureService;

    /**
     * **按批次库存盘点**（最小录入式，V143 / issue #5865）：实盘为准，差异落批次分录 + SKU 库存同事务对齐。
     *
     * <p>POST /api/admin/batch-stock/stocktake
     * <pre>
     * {"productId":"prod-1","runId":"PD-20261001-0001",
     *  "lines":[{"batchId":7,"actualMeters":58.5},{"batchId":8,"actualMeters":8}]}
     * </pre>
     * 回执逐行给「盘前 / 实盘 / 差异 / 盘后 + status（applied|unchanged|replayed）」，
     * 前端据此做**差异预览的复核读数**（预览本身在提交前由页面按余量算，提交后以此为准）。</p>
     *
     * <p>四条 fail-closed（**状态码逐个核过**，2026-10-01 独立复核订正——原 javadoc 一律写 400，
     * 实测前三条是 422）：{@code runId} 缺 / 空明细 / 批次不属于该货号 ⇒ **422**
     * （{@code BusinessException.validationError} 的既有口径，同全仓其它入参校验）；
     * 实盘米数为负 ⇒ **400**（显式码 {@code STOCKTAKE_ACTUAL_NEGATIVE} + 可行动 suggestion）；
     * 超 1 位小数 ⇒ **422**（{@code StockQuantity.requireOneDecimal} 的准入口径）；
     * 盘亏会让 SKU 库存变负 ⇒ **422** {@code INSUFFICIENT_STOCK}。四条都发生在**任何写入之前**。</p>
     *
     * <p>HTTP 层判据 = {@code StockBatchControllerTest} 的四条 `is4xxClientError()` 用例
     * （原先只有 200 路径 ⇒ 注释写错没有任何东西会红）。</p>
     */
    @RequirePermission("product:create")
    @PostMapping("/stocktake")
    public ApiResponse<BatchStockViews.StocktakeResult> stocktake(
            @RequestBody BatchStocktakeRequest request) {
        Long tenantId = TenantContext.getTenantId();
        if (request == null) {
            throw BusinessException.validationError("盘点请求体不能为空");
        }
        log.info("按批次盘点: tenant={}, product={}, runId={}, lines={}", tenantId,
                request.getProductId(), request.getRunId(),
                request.getLines() == null ? 0 : request.getLines().size());
        return ApiResponse.success(batchStocktakeService.stocktake(tenantId, request.getProductId(),
                request.getRunId(), request.getLines()));
    }

    /**
     * 批次余量列表（派生）。
     *
     * GET /api/admin/batch-stock/batches?productId=xxx&skuId=12&onlyAvailable=true
     *
     * @param onlyAvailable true ⇒ 只回余量 &gt; 0 的批次（「还有哪些能用」）
     */
    @RequirePermission("product:list")
    @GetMapping("/batches")
    public ApiResponse<List<BatchStockViews.BatchRemaining>> batches(
            @RequestParam(required = false) String productId,
            @RequestParam(required = false) Long skuId,
            @RequestParam(defaultValue = "false") boolean onlyAvailable) {
        Long tenantId = TenantContext.getTenantId();
        return ApiResponse.success(
                stockBatchConsumptionService.remaining(tenantId, productId, skuId, onlyAvailable));
    }

    /**
     * 批次余量**分页**读面（issue #7604）—— 库存明细页「批次余量」视图的默认列表。
     *
     * GET /api/admin/batch-stock/batches/page?keyword=PC-20261001&page=1&size=20
     *
     * <p>与上面的 {@code /batches} **场景不同、口径相同**（都走
     * {@code StockBatchConsumptionService#remainingPage} / {@code #remaining} 的同一个派生点）：</p>
     * <ul>
     *   <li>{@code /batches}：按商品取它的**全部**批次 —— 派工候选 / 分布 / 对账 / Agent 工具用，
     *       调用方本来就有商品上下文；</li>
     *   <li>本端点：**可以不带 productId** 的分页浏览 —— 商家进页面先问「我有哪些布、各剩多少」，
     *       服务端分页（不选中商品也不再是"一次拉整个租户"）。</li>
     * </ul>
     *
     * <p>排序 = 收货日期倒序（未记收货日期的排最后）；{@code keyword} 命中批号 / 缸号 / 入库单号 / 货号。</p>
     *
     * @param keyword 批次关键字（服务端 LIKE；空白 = 不过滤）
     * @param page    页码（从 1 起；&lt;1 按 1）
     * @param size    每页条数（默认 20，上限 200）
     */
    @RequirePermission("product:list")
    @GetMapping("/batches/page")
    public ApiResponse<PageResponse<BatchStockViews.BatchRemaining>> batchesPage(
            @RequestParam(required = false) String productId,
            @RequestParam(required = false) Long skuId,
            @RequestParam(required = false) String keyword,
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "20") long size) {
        Long tenantId = TenantContext.getTenantId();
        return ApiResponse.success(stockBatchConsumptionService.remainingPage(
                tenantId, productId, skuId, keyword, page, size));
    }

    /**
     * **批次损耗统计**（V277 / issue #10745）：已结清批次（用尽 / 报废）的损耗汇总 + 逐批次行。
     *
     * GET /api/admin/batch-stock/loss-stats?productId=xxx&skuId=12
     *
     * <p>口径：<b>损耗 = 入库米数 − 累计裁出米数</b>（不拆分裁剪超耗与来料短米），
     * 在用尽/报废（库存修正实盘填 0）时结清定稿；负数损耗（溢余）如实返回，不 clamp。
     * 无已结清批次 ⇒ 合计/比率为 {@code null}（不冒充 0）。</p>
     */
    @RequirePermission("product:list")
    @GetMapping("/loss-stats")
    public ApiResponse<BatchLossViews.LossStats> lossStats(
            @RequestParam(required = false) String productId,
            @RequestParam(required = false) Long skuId) {
        Long tenantId = TenantContext.getTenantId();
        return ApiResponse.success(stockBatchClosureService.lossStats(tenantId, productId, skuId));
    }

    /**
     * 剩余量分布（四档 `≤0.2m / 0.2~0.5m / 0.5~1m / &gt;1m`，按批次数与占比）。
     *
     * GET /api/admin/batch-stock/distribution?productId=xxx
     */
    @RequirePermission("product:list")
    @GetMapping("/distribution")
    public ApiResponse<BatchStockViews.Distribution> distribution(
            @RequestParam(required = false) String productId) {
        Long tenantId = TenantContext.getTenantId();
        return ApiResponse.success(stockBatchConsumptionService.distribution(tenantId, productId));
    }

    /**
     * 对账读面：{@code Σ批次余量} 与 {@code product_skus.stock} 的差额（可读出、可解释）。
     *
     * GET /api/admin/batch-stock/reconcile?productId=xxx&skuId=12
     */
    @RequirePermission("product:list")
    @GetMapping("/reconcile")
    public ApiResponse<BatchStockViews.Reconcile> reconcile(
            @RequestParam(required = false) String productId,
            @RequestParam(required = false) Long skuId) {
        Long tenantId = TenantContext.getTenantId();
        return ApiResponse.success(stockBatchConsumptionService.reconcile(tenantId, productId, skuId));
    }

    /**
     * 派工候选批次 + 建议值（生成加工单界面用）。
     *
     * GET /api/admin/batch-stock/candidates?productId=xxx&skuId=12&meters=2.7&assignmentRule=best_fit
     *
     * @param meters         该行需要的米数（用于算 `enough` 与建议值；可空 ⇒ 只按先进先出给建议）
     * @param assignmentRule 指派规则（issue #5167）：`fifo`（**缺省**，入库日期早者优先）/
     *                       `best_fit`（余量最接近需求者优先，让批次被用尽）。未知取值 ⇒ **400 显式拒绝**
     *                       （不静默回落 fifo）；当前生效的规则由响应 `suggestionRule` 回口径。
     */
    @RequirePermission("product:list")
    @GetMapping("/candidates")
    public ApiResponse<BatchStockViews.Candidates> candidates(
            @RequestParam(required = false) String productId,
            @RequestParam(required = false) Long skuId,
            @RequestParam(required = false) BigDecimal meters,
            @RequestParam(required = false) String assignmentRule) {
        Long tenantId = TenantContext.getTenantId();
        return ApiResponse.success(stockBatchConsumptionService.candidates(
                tenantId, productId, skuId, meters, assignmentRule));
    }

    /**
     * 消耗台账分页（判据：按**批次 / 加工单 / 订单**查回来）。
     *
     * GET /api/admin/batch-stock/consumptions?batchNo=PC-20260923-0001&page=1&size=20
     */
    @RequirePermission("product:list")
    @GetMapping("/consumptions")
    public ApiResponse<PageResponse<StockBatchConsumption>> consumptions(
            @RequestParam(required = false) String batchNo,
            @RequestParam(required = false) String processingOrderNo,
            @RequestParam(required = false) String orderNo,
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "20") long size) {
        Long tenantId = TenantContext.getTenantId();
        log.info("查询批次消耗台账: batchNo={}, po={}, orderNo={}, page={}, size={}, tenantId={}",
                batchNo, processingOrderNo, orderNo, page, size, tenantId);
        return ApiResponse.success(stockBatchConsumptionService.consumptionPage(
                tenantId, batchNo, processingOrderNo, orderNo, page, size));
    }

    /**
     * **省料度量看板**（L2 批次结构性 + L1 汇总，issue #5159）。
     *
     * <p>聚合面 = <b>（时间桶 × 来源组 × 物料）</b>：分档 `≤0.2m / 0.2~0.5 / 0.5~1 / &gt;1`
     * 按批次**余量**四档统计；来源组 = {@code inbound_orders.source}。
     * 🔴 <b>存量导入（{@code opening}）恒为独立分组</b>：混进「切换后」的分子分母 ⇒
     * 历史包袱把改善吃掉，看板永远看不出变化。</p>
     *
     * GET /api/admin/batch-stock/saving-board?productId=xxx&amp;granularity=month
     *
     * @param granularity `month`（缺省，{@code YYYY-MM}）/ `week`（ISO 周，{@code YYYY-Www}）；
     *                    未知取值 ⇒ <b>400 显式拒绝</b>（不静默回落 month：静默回落会让看板显示的
     *                    口径与请求的不是一回事）
     */
    @RequirePermission("product:list")
    @GetMapping("/saving-board")
    public ApiResponse<SavingMetricViews.Board> savingBoard(
            @RequestParam(required = false) String productId,
            @RequestParam(required = false) String granularity) {
        Long tenantId = TenantContext.getTenantId();
        return ApiResponse.success(
                stockBatchConsumptionService.savingBoard(tenantId, productId, granularity));
    }

    /**
     * **省料趋势**（L3 采购/财务口径，issue #5159）：逐周/月的
     * 入库/采购总米数（**不含存量导入**）、存量导入入库米数（单列）、消耗米数、
     * 产出面积与**单位产出的面料消耗**（米/㎡）。
     *
     * GET /api/admin/batch-stock/saving-trend?granularity=month
     */
    @RequirePermission("product:list")
    @GetMapping("/saving-trend")
    public ApiResponse<SavingMetricViews.Trend> savingTrend(
            @RequestParam(required = false) String granularity) {
        Long tenantId = TenantContext.getTenantId();
        return ApiResponse.success(stockBatchConsumptionService.savingTrend(tenantId, granularity));
    }
}
