package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.InboundBatchView;
import com.migao.admin.dto.InboundOrderActionRequest;
import com.migao.admin.dto.InboundOrderCreateRequest;
import com.migao.admin.dto.InboundOrderLine;
import com.migao.admin.dto.InboundOrderResponse;
import com.migao.admin.dto.OpeningImportReport;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.InboundOrderService;
import com.migao.admin.service.OpeningRegisterImportService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

/**
 * 入库单 Controller（V111，issue #5034）
 *
 * <p>端点：建单 / 列表 / 详情 / 动作（过账·作废）/ 批次查询；V118（issue #5153）追加
 * <b>期初建账</b>的模板下载与 Excel 批量导入（{@code opening-import}）。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/inbound-orders")
@RequiredArgsConstructor
public class InboundOrderController {

    private final InboundOrderService inboundOrderService;
    private final OpeningRegisterImportService openingRegisterImportService;

    /** 操作人显示名解析（issue #10742）；字段注入不扩构造签名，旧单测缺它时跳过解析。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.migao.admin.service.OperatorNameResolver operatorNameResolver;

    /**
     * 入库单列表（权限 inbound:view）
     * GET /api/admin/inbound-orders?keyword=&status=&bizCategory=&warehouseId=
     *
     * <p>{@code bizCategory}（V196 / issue #7794）：{@code fabric} 原料仓入库 / {@code finished}
     * 成品仓入库；缺省 = 两类都返回（向后兼容，既有调用点与站内信深链行为不变）。</p>
     *
     * <p>{@code warehouseId}（issue #7807）：按仓库过滤；缺省 = 全部仓库（同上，向后兼容）。</p>
     */
    @GetMapping
    @RequirePermission("inbound:view")
    public ApiResponse<List<InboundOrderLine>> list(@RequestParam(required = false) String keyword,
                                                    @RequestParam(required = false) String status,
                                                    @RequestParam(required = false) String bizCategory,
                                                    @RequestParam(value = "warehouseId", required = false)
                                                    Long warehouseId) {
        Long tenantId = TenantContext.getTenantId();
        List<InboundOrderLine> lines = inboundOrderService.list(keyword, status, bizCategory, warehouseId, tenantId);
        if (operatorNameResolver != null && lines != null) {
            java.util.Map<String, String> names = operatorNameResolver.resolveAll(tenantId,
                    lines.stream().map(InboundOrderLine::getPostedBy).toList());
            for (InboundOrderLine line : lines) {
                if (line.getPostedBy() != null) {
                    line.setPostedByName(names.get(line.getPostedBy().trim()));
                }
            }
        }
        return ApiResponse.success(lines);
    }

    /**
     * 批次查询（权限 inbound:view）
     * GET /api/admin/inbound-orders/batches?skuId=&dyeLot=&inboundNo=&legacyBatchNo=
     *
     * <p>{@code legacyBatchNo}（V118 / issue #5153）：按**旧系统批次号**查回期初登记进来的批次
     * —— 迁移期最常见的问法是「旧系统那个号在 MIGAO 里是哪一批、还剩多少」。</p>
     */
    @GetMapping("/batches")
    @RequirePermission("inbound:view")
    public ApiResponse<List<InboundBatchView>> batches(@RequestParam(required = false) Long skuId,
                                                       @RequestParam(required = false) String dyeLot,
                                                       @RequestParam(required = false) String inboundNo,
                                                       @RequestParam(required = false) String legacyBatchNo) {
        return ApiResponse.success(
                inboundOrderService.batches(skuId, dyeLot, inboundNo, legacyBatchNo,
                        TenantContext.getTenantId()));
    }

    /**
     * 期初建账**模板**下载（权限 inbound:create）—— .xlsx，第 1 表只有表头 + 第 2 表填写说明。
     *
     * <p>模板**不放示例数据行**：示例行会和真数据一样被解析成批次 ⇒ 「下载模板原样上传」会建出
     * 一批假账（真库存 + 假批次，事后极难分辨）。</p>
     *
     * GET /api/admin/inbound-orders/opening-template
     */
    @GetMapping("/opening-template")
    @RequirePermission(value = "inbound:manage", legacy = {"inbound:create"})
    public ResponseEntity<byte[]> openingTemplate() {
        byte[] body = openingRegisterImportService.template();
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"opening-register-template.xlsx\"")
                .contentType(MediaType.parseMediaType(
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
                .body(body);
    }

    /**
     * 期初建账**批量导入**（权限 inbound:create）—— Excel → 一张 {@code source=opening} 的期初入库单
     * （建单 + 过账走服务层；**逐行校验报告**；全或无）。
     *
     * <p>🔴 {@code importRunId} 必填：没有幂等键就不许上批量导入 —— 重跑（网络重试 / 双击 /
     * 刷新后重交）会建出第二张单，两张都过账就是**库存加两次**。同一标识重跑 ⇒ 返回既有那张、
     * **不重复加库存**。</p>
     *
     * POST /api/admin/inbound-orders/opening-import  (multipart/form-data: file, importRunId)
     */
    @PostMapping("/opening-import")
    @RequirePermission(value = "inbound:manage", legacy = {"inbound:create"})
    public ApiResponse<OpeningImportReport> openingImport(@RequestParam("file") MultipartFile file,
                                                         @RequestParam("importRunId") String importRunId) {
        return ApiResponse.success(openingRegisterImportService.importOpening(
                file, importRunId, TenantContext.getTenantId(), currentOperator()));
    }

    /**
     * 建单（权限 inbound:create）—— **建单即过账**（V196 / issue #7750）。
     *
     * <p>POST /api/admin/inbound-orders</p>
     *
     * <p>用户 2026-10-25 逐字「做成入库即过账，不要单独再点击过账了」：商家建单一次请求内完成
     * 「建单 + 过账」（批次号生成、库存增加、台账、移动加权成本都在这一次里），响应 {@code status=posted}。
     * 想先核对再入账的商家不再有「草稿」这一站 —— 一次请求内的失败会整体回滚（不会留下孤立草稿）。</p>
     *
     * <p>⚠️ {@code PATCH /{id}} 的 {@code post} 动作**保留**：工人拍照入库先落识别草稿
     * （{@code source=photo}，见 {@code WorkerInboundService}），确认后才过账 —— 那张草稿是
     * **识别结果**而不是待办，与本端点的「建单即过账」不是同一条流程。</p>
     */
    @PostMapping
    @RequirePermission(value = "inbound:manage", legacy = {"inbound:create"})
    public ApiResponse<InboundOrderResponse> create(@RequestBody InboundOrderCreateRequest request) {
        return ApiResponse.success(withOperatorName(
                inboundOrderService.createAndPost(request, TenantContext.getTenantId(), currentOperator()),
                TenantContext.getTenantId()));
    }

    /**
     * 预生成批次号（issue #10468）：新增入库单页面的**默认批次号**（默认生成、可修改）。
     * GET /api/admin/inbound-orders/next-batch-nos?count=1
     *
     * <p>只预检不占号：真正占号仍在过账时由 {@code uk_stock_batches_no} 原子裁决；
     * 商家改成旧 ERP 批次号后提交的值同样走这条裁决（冲突显式 409）。</p>
     */
    @GetMapping("/next-batch-nos")
    @RequirePermission(value = "inbound:manage", legacy = {"inbound:create"})
    public ApiResponse<List<String>> nextBatchNos(
            @RequestParam(value = "count", defaultValue = "1") int count) {
        return ApiResponse.success(
                inboundOrderService.previewBatchNos(count, TenantContext.getTenantId()));
    }

    /**
     * 入库单详情（权限 inbound:view）
     * GET /api/admin/inbound-orders/{id}   id 可为 UUID / 入库单号 / 单号前缀
     */
    @GetMapping("/{id}")
    @RequirePermission("inbound:view")
    public ApiResponse<InboundOrderResponse> detail(@PathVariable String id) {
        Long tenantId = TenantContext.getTenantId();
        return ApiResponse.success(withOperatorName(inboundOrderService.detail(id, tenantId), tenantId));
    }

    /**
     * 过账 / 作废（权限 inbound:create）
     * PATCH /api/admin/inbound-orders/{id}   action: post | cancel
     */
    @PatchMapping("/{id}")
    @RequirePermission(value = "inbound:manage", legacy = {"inbound:create"})
    public ApiResponse<InboundOrderResponse> act(@PathVariable String id,
                                                 @RequestBody InboundOrderActionRequest request) {
        Long tenantId = TenantContext.getTenantId();
        String operator = currentOperator();
        String action = request == null ? null : request.getAction();
        if ("post".equalsIgnoreCase(action)) {
            return ApiResponse.success(withOperatorName(inboundOrderService.post(id, tenantId, operator), tenantId));
        }
        if ("cancel".equalsIgnoreCase(action)) {
            return ApiResponse.success(withOperatorName(
                    inboundOrderService.cancel(id, request.getReason(), tenantId, operator), tenantId));
        }
        throw BusinessException.validationError("action 只支持 post（过账）/ cancel（作废）");
    }

    /** 读面补「过账人显示名」（issue #10742）：登录账号/手机号 → 员工姓名；解析不到留 null，前端回落原值。 */
    private InboundOrderResponse withOperatorName(InboundOrderResponse resp, Long tenantId) {
        if (resp != null && resp.getPostedBy() != null && operatorNameResolver != null) {
            resp.setPostedByName(operatorNameResolver.resolve(tenantId, resp.getPostedBy()));
        }
        return resp;
    }

    /** 操作人：登录用户名（手机号）；无认证上下文 = system（同 StockLedgerService 口径） */
    private static String currentOperator() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof SecurityUser securityUser) {
            return StringUtils.hasText(securityUser.getUsername())
                    ? securityUser.getUsername() : securityUser.getUserId();
        }
        return "system";
    }
}
