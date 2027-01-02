package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.service.ClientRequestIdService;
import com.migao.admin.service.FullRollOutboundService;
import com.migao.admin.service.ProductionCutBatchService;
import com.migao.admin.service.WorkerAdminService;
import com.migao.admin.worker.WorkerIdentity;
import com.migao.admin.worker.WorkerOperations;
import com.migao.admin.worker.WorkerSessionService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 工人端整单批量裁剪码（issue #10453）：`/api/worker/production/cut-batch/**`。
 *
 * <p>纸上的整单码是 `/s/b/&lt;加工单短码&gt;`。微信按 `/s/` 规则打开小程序页面后，页面把短码
 * 交给本控制器；身份仍只由 `X-Worker-Session-Id` 解（body 里的 worker 字段不读）。</p>
 */
@RestController
@RequestMapping("/api/worker/production/cut-batch")
@RequiredArgsConstructor
public class WorkerCutBatchController {

    private final ProductionCutBatchService cutBatchService;
    private final WorkerSessionService workerSessionService;
    private final WorkerAdminService workerAdminService;

    /** 读面：本单全部套 + 裁剪工序 + 批次候选；不自动报工。 */
    @GetMapping
    public ApiResponse<Map<String, Object>> read(
            @RequestParam("code") String code,
            @RequestHeader(value = WorkerSessionService.SESSION_HEADER, required = false) String sessionId) {
        WorkerIdentity identity = requireWorker(sessionId);
        return ApiResponse.success(cutBatchService.read(code, TenantContext.getTenantId(),
                boundOperationsOf(identity)));
    }

    /** 批量报工：只报所选套中当前工人可报、仍待做、属于裁剪工序（分组=裁剪或逻辑工序名=裁剪）的工序。 */
    @PostMapping("/report")
    public ApiResponse<Map<String, Object>> report(
            @RequestBody(required = false) Map<String, Object> body,
            @RequestHeader(value = WorkerSessionService.SESSION_HEADER, required = false) String sessionId,
            @RequestHeader(value = ClientRequestIdService.HEADER, required = false) String clientRequestId) {
        WorkerIdentity identity = requireWorker(sessionId);
        Object rawCode = body == null ? null : body.get("code");
        String code = rawCode == null ? null : String.valueOf(rawCode).trim();
        List<String> setIds = new ArrayList<>();
        Object rawSetIds = body == null ? null : body.get("set_ids");
        if (rawSetIds instanceof List<?> list) {
            for (Object value : list) {
                if (value != null) {
                    setIds.add(String.valueOf(value));
                }
            }
        }
        Map<String, String> batches = new LinkedHashMap<>();
        Object rawBatches = body == null ? null : body.get("batches");
        if (rawBatches instanceof Map<?, ?> map) {
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (entry.getKey() != null && entry.getValue() != null) {
                    batches.put(String.valueOf(entry.getKey()), String.valueOf(entry.getValue()));
                }
            }
        }
        return ApiResponse.success(cutBatchService.report(code, setIds, batches,
                TenantContext.getTenantId(), identity, boundOperationsOf(identity), clientRequestId));
    }

    /**
     * 整卷面料单扫码出库（issue #11062）：body {@code {code, rolls:[{order_item_id, batch_no}]}}；
     * 一行 = 一卷。扣批次账 + 生成原料出库单，订单仍待发货。
     */
    @PostMapping("/full-roll-outbound")
    public ApiResponse<Map<String, Object>> reportFullRoll(
            @RequestBody(required = false) Map<String, Object> body,
            @RequestHeader(value = WorkerSessionService.SESSION_HEADER, required = false) String sessionId,
            @RequestHeader(value = ClientRequestIdService.HEADER, required = false) String clientRequestId) {
        WorkerIdentity identity = requireWorker(sessionId);
        Object rawCode = body == null ? null : body.get("code");
        String code = rawCode == null ? null : String.valueOf(rawCode).trim();
        List<FullRollOutboundService.RollSelection> rolls = new ArrayList<>();
        Object rawRolls = body == null ? null : body.get("rolls");
        if (rawRolls instanceof List<?> list) {
            for (Object value : list) {
                if (!(value instanceof Map<?, ?> map)) {
                    continue;
                }
                Object itemId = map.get("order_item_id");
                Object batchNo = map.get("batch_no");
                rolls.add(new FullRollOutboundService.RollSelection(
                        itemId == null ? null : String.valueOf(itemId),
                        batchNo == null ? null : String.valueOf(batchNo)));
            }
        }
        return ApiResponse.success(cutBatchService.reportFullRoll(code, rolls,
                TenantContext.getTenantId(), identity, clientRequestId));
    }

    private WorkerIdentity requireWorker(String sessionId) {
        WorkerIdentity identity = workerSessionService.resolveIdentity(sessionId);
        if (identity == null) {
            throw BusinessException.authFailed("尚未登录工人身份，请先用工号 + PIN 登录");
        }
        return identity;
    }

    private List<String> boundOperationsOf(WorkerIdentity identity) {
        if (identity == null) {
            return List.of();
        }
        var worker = workerAdminService.findOwnedWorker(identity.workerId());
        return worker == null ? List.of() : WorkerOperations.storedList(worker.getWorkerOperations());
    }
}
