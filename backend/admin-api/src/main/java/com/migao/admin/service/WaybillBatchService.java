package com.migao.admin.service;

import com.migao.admin.entity.WaybillOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.waybill.WaybillCreateRequest;
import com.migao.admin.waybill.WaybillCreateResult;
import com.migao.admin.waybill.WaybillOrderStore;
import com.migao.admin.waybill.WaybillService;
import com.migao.admin.waybill.WaybillUnsupportedException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;

/**
 * **批量预绑定**（issue #9573 P1a）：一次给多张订单取号（不改变订单状态、不建发货单）。
 *
 * <p>🔴 <b>P1a 是同步的，且这是有意的</b>：</p>
 * <ul>
 *   <li>单批上限 {@value #MAX_BATCH} 单 —— 同步请求里跑 N 次 provider 调用，N 必须有上界
 *       （无界 = 一个请求跑几分钟、超时后商家不知道哪几张成了）；</li>
 *   <li><b>不建 batch 表、不引线程池</b>：P1a 没有持久化任务、没有「批次卡在 running」的运维面；
 *       每次调用返回逐单结果，商家当场看到哪几张失败、为什么；</li>
 *   <li>⚠️ <b>异步化的触发条件（P1b）</b>：真实 provider 的**单次取号延迟被量出来**之后
 *       （经验阈值：P95 &gt; 2s，或单批 20 单总耗时 &gt; 10s ⇒ 已超过页面可等待窗口），
 *       再把本类改成「先落批任务、后台执行、页面轮询」——那时才需要 batch/job 表。
 *       **现在就建表 = 一张永远不会有人查的空表**。</li>
 * </ul>
 *
 * <p><b>逐单分类</b>（都带具名 reason，前端能直接渲染）：</p>
 * <ul>
 *   <li>{@code created} —— 取号成功；</li>
 *   <li>{@code reused} —— 已有活跃运单，直接回放（不重复取号）；</li>
 *   <li>{@code skipped} —— 现在不适合取号（状态不可发货 / 地址不全 / 承运商不支持 / 未就绪）；</li>
 *   <li>{@code failed} —— 订单不存在 / 意外错误。</li>
 * </ul>
 *
 * <p>⚠️ 本类**只读**订单（经 {@link WaybillOrderContextService}），不写订单状态、不建发货单
 * —— 发货仍要商家逐单确认（或走 {@code ProductionController#ship} 的 {@code waybillOrderId} 绑定）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class WaybillBatchService {

    /** 单批上限（同步处理的上界；见类注释「异步化触发条件」）。 */
    public static final int MAX_BATCH = 20;

    /** 错误码：单批超过上限。 */
    public static final String BATCH_TOO_LARGE = "WAYBILL_BATCH_TOO_LARGE";

    private final WaybillOrderContextService contextService;
    private final WaybillService waybillService;
    private final WaybillOrderStore orderStore;

    /** 逐单结果。{@code reason} 只在非成功项上有值（成功为 null）。 */
    public record BatchItem(
            String orderId,
            String status,
            String trackingNo,
            String carrierCode,
            String waybillId,
            String reason,
            String message) {
    }

    /** 批量结果汇总（{@code total = succeeded + failed + skipped}）。 */
    public record BatchResult(int total, int succeeded, int failed, int skipped, List<BatchItem> items) {
    }

    /**
     * 批量取号（同步、单批 ≤{@value #MAX_BATCH}）。
     *
     * @param orderIds     订单 id 列表（重复项去重；空 ⇒ 422）
     * @param carrierCode  可选：统一指定承运商（空 ⇒ 每单用租户配置）
     * @param packageCount 可选：统一件数
     * @param weightKg     可选：统一重量
     */
    public BatchResult create(Long tenantId, List<String> orderIds, String carrierCode,
                              Integer packageCount, BigDecimal weightKg) {
        List<String> ids = normalize(orderIds);
        if (ids.isEmpty()) {
            throw BusinessException.validationError("请选择要取号的订单（orderIds 为空）");
        }
        if (ids.size() > MAX_BATCH) {
            throw new BusinessException(BATCH_TOO_LARGE,
                    "单批最多 " + MAX_BATCH + " 单（本次 " + ids.size() + " 单）",
                    422,
                    "请拆成多批提交（每批 ≤" + MAX_BATCH + " 单）；批量取号是同步处理，单批越大越容易超时。");
        }

        List<BatchItem> items = new ArrayList<>(ids.size());
        int succeeded = 0;
        int failed = 0;
        int skipped = 0;
        for (String orderId : ids) {
            BatchItem item = createOne(tenantId, orderId, carrierCode, packageCount, weightKg);
            items.add(item);
            switch (item.status()) {
                case "created", "reused" -> succeeded++;
                case "skipped" -> skipped++;
                default -> failed++;
            }
        }
        log.info("批量取号完成（同步，未改订单状态）: tenantId={}, total={}, succeeded={}, skipped={}, failed={}",
                tenantId, items.size(), succeeded, skipped, failed);
        return new BatchResult(items.size(), succeeded, failed, skipped, List.copyOf(items));
    }

    private BatchItem createOne(Long tenantId, String orderId, String carrierCode,
                                Integer packageCount, BigDecimal weightKg) {
        // ① 订单上下文（存在 / 租户 / 可发货）—— 只读，先判
        WaybillOrderContextService.OrderContext context;
        try {
            context = contextService.load(tenantId, orderId);
        } catch (BusinessException e) {
            if (WaybillOrderContextService.ORDER_NOT_SHIPPABLE.equals(e.getCode())) {
                return item(orderId, "skipped", null, null, null, e.getCode(), e.getMessage());
            }
            String code = e.getCode() == null || "NOT_FOUND".equals(e.getCode())
                    ? "ORDER_NOT_FOUND"
                    : e.getCode();
            return item(orderId, "failed", null, null, null, code, e.getMessage());
        }
        // ② 已有活跃运单 ⇒ 复用（重复取号 = 重复计费）；标记 reused 但走同一条回放实现
        WaybillOrder existing = orderStore.findActive(tenantId, orderId);
        try {
            WaybillCreateResult result = waybillService.create(tenantId, orderId, new WaybillCreateRequest(
                    orderId,
                    context.receiverName(),
                    context.receiverPhone(),
                    context.receiverAddress(),
                    packageCount,
                    weightKg,
                    carrierCode));
            String status = existing != null ? "reused" : "created";
            return item(orderId, status, result.trackingNo(), result.carrierCode(), result.waybillId(), null, null);
        } catch (WaybillUnsupportedException e) {
            // 承运商不支持 / 未就绪 ⇒ skipped（不是「系统坏了」，是「还差一步配置」）
            return item(orderId, "skipped", null, null, null, reasonOf(e), e.getMessage());
        } catch (BusinessException e) {
            String code = e.getCode() == null ? "UNEXPECTED_ERROR" : e.getCode();
            boolean addressIssue = code.startsWith("WAYBILL_ADDRESS") || code.startsWith("WAYBILL_RECEIVER")
                    || code.startsWith("WAYBILL_PHONE");
            return item(orderId, addressIssue ? "skipped" : "failed", null, null, null, code, e.getMessage());
        } catch (RuntimeException e) {
            log.warn("批量取号单条异常: tenantId={}, orderId={}", tenantId, orderId, e);
            return item(orderId, "failed", null, null, null, "UNEXPECTED_ERROR", e.getMessage());
        }
    }

    /** 就绪类异常优先用「原因枚举」（前端据此给下一步），其余统一记为承运商不支持。 */
    private static String reasonOf(WaybillUnsupportedException e) {
        if (e.getReason() != null && !e.getReason().isBlank()) {
            return e.getReason();
        }
        return "CARRIER_UNSUPPORTED";
    }

    private static BatchItem item(String orderId, String status, String trackingNo, String carrierCode,
                                  String waybillId, String reason, String message) {
        return new BatchItem(orderId, status, trackingNo, carrierCode, waybillId, reason, message);
    }

    /** 去重 + 保序 + 去空白（一次请求里同一单取两次号没有意义，而且会互相回放）。 */
    private static List<String> normalize(List<String> orderIds) {
        if (orderIds == null || orderIds.isEmpty()) {
            return List.of();
        }
        LinkedHashSet<String> unique = new LinkedHashSet<>();
        for (String raw : orderIds) {
            if (raw != null && !raw.isBlank()) {
                unique.add(raw.trim());
            }
        }
        return List.copyOf(unique);
    }
}
