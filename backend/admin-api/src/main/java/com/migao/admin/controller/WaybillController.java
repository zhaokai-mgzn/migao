package com.migao.admin.controller;

import com.migao.admin.audit.AuditLog;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.entity.TenantWaybillSettings;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.WaybillBatchService;
import com.migao.admin.service.WaybillOrderContextService;
import com.migao.admin.waybill.Carrier;
import com.migao.admin.waybill.CarrierRegistry;
import com.migao.admin.waybill.TenantLogisticsConfigService;
import com.migao.admin.waybill.TenantWaybillAccountService;
import com.migao.admin.waybill.TenantWaybillSettingsService;
import com.migao.admin.waybill.WaybillCreateRequest;
import com.migao.admin.waybill.WaybillCreateResult;
import com.migao.admin.waybill.WaybillFeatureGate;
import com.migao.admin.waybill.WaybillService;
import com.migao.admin.waybill.WaybillUnsupportedException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 物流取号端点（issue #8698 P0；P1a 扩授权 / 面单账号 / 批量预绑定，issue #9573）。
 *
 * <ul>
 *   <li>{@code GET  /carriers} —— 承运商注册表 + 能力位 + 本租户生效承运商 + **就绪门禁**
 *       （{@code tenantReady / readinessReason / verifiedCarriers / carrierReadiness}）。
 *       <b>设置页与发货页共用这一个读面</b>。</li>
 *   <li>{@code PUT  /carrier-config} —— 租户级承运商选择（{@code /settings?domain=logistics}）。</li>
 *   <li>{@code POST /orders/{orderId}/waybill} —— <b>取号</b>（不是发货）：先用订单补全收货信息。</li>
 *   <li>{@code POST /waybills/batch} —— <b>批量预绑定</b>（同步，单批 ≤20；不改订单状态）。</li>
 *   <li>{@code GET/PUT/DELETE /authorization} —— 租户级授权（读 / 签 / 撤销）。</li>
 *   <li>{@code GET /accounts}、{@code PUT/DELETE /accounts/{carrierCode}}、
 *       {@code POST /accounts/{carrierCode}/verify} —— 面单账号（**响应只含掩码摘要**）。</li>
 * </ul>
 *
 * <p>🔴 <b>取号端点不改变订单状态</b>（口径 §3-2）：它只返回运单号与 {@code waybillId}，
 * 落库与状态流转仍走既有 {@code POST /api/admin/production/orders/{orderId}/ship}
 * （P1a 给该端点加了**可选**的 {@code waybillOrderId} 绑定）。</p>
 *
 * <p><b>权限</b>：读面（carriers / authorization / accounts）= {@code production:view}；
 * 配置面（carrier-config / 授权写 / 账号写与验证）= {@code system:manage}；取号与批量 = {@code order:update}
 * （**写码**：取号落的是运单记录，动的是订单的物流面）。
 * ⚠️ 为什么**不**复用 {@code production:execute}：那个码被 I4 台账冻结为**恰好四个**端点
 * （{@code tests/unit_ci_workflows/test_rbac_endpoint_write_codes.py} 的零外溢判据）。</p>
 *
 * <p>🔑 <b>密钥面</b>：本控制器从不下发任何承运商凭据 —— 账号读面只给
 * {@code carrierCode/provider/accountKind/status/verifiedAt}；密文与明文都留在服务端
 * （判据 {@code tests/unit_ci_workflows/test_waybill_p0_guards.py} 的静态 grep 兜底）。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/logistics")
@RequiredArgsConstructor
public class WaybillController {

    private final WaybillService waybillService;
    private final TenantLogisticsConfigService configService;
    private final WaybillOrderContextService orderContextService;
    private final WaybillBatchService batchService;
    private final TenantWaybillSettingsService settingsService;
    private final TenantWaybillAccountService accountService;
    private final CarrierRegistry registry;
    private final WaybillFeatureGate featureGate;

    /** 承运商注册表 + 本租户生效承运商 + 就绪门禁（能力位的**唯一读面**）。 */
    @RequirePermission("production:view")
    @GetMapping("/carriers")
    public ApiResponse<Map<String, Object>> carriers() {
        return ApiResponse.success(capabilityPayload(TenantContext.getTenantId()));
    }

    /** 写本租户承运商（{@code carrierCode} 空 / 缺键 ⇒ 清空 = 全 manual）。 */
    @RequirePermission("system:manage")
    @AuditLog(action = "update_carrier_config", resourceType = "waybill")
    @PutMapping("/carrier-config")
    public ApiResponse<Map<String, Object>> updateCarrierConfig(@RequestBody(required = false) Map<String, Object> body) {
        featureGate.requireEnabled();
        Long tenantId = TenantContext.getTenantId();
        Object raw = body == null ? null : body.get("carrierCode");
        configService.put(tenantId, raw == null ? null : String.valueOf(raw));
        return ApiResponse.success(capabilityPayload(tenantId));
    }

    /**
     * **取号**（不是发货）：先用订单上下文补全缺失的收货人 / 电话 / 地址，再交给取号编排。
     *
     * <p>承运商未接入 / 未就绪 / 地址不全 ⇒ 422 + 可行动文案，**不发生任何外呼**。</p>
     */
    @RequirePermission("order:update")
    @AuditLog(action = "create", resourceType = "waybill")
    @PostMapping("/orders/{orderId}/waybill")
    public ApiResponse<WaybillCreateResult> create(
            @PathVariable String orderId,
            @RequestBody(required = false) Map<String, Object> body) {
        featureGate.requireEnabled();
        Long tenantId = TenantContext.getTenantId();
        log.info("取号请求: tenantId={}, orderId={}", tenantId, orderId);
        WaybillOrderContextService.OrderContext context = orderContextService.load(tenantId, orderId);
        WaybillCreateRequest request = WaybillCreateRequest.from(orderId, body)
                .withReceiverFallback(context.receiverName(), context.receiverPhone(), context.receiverAddress());
        return ApiResponse.success(waybillService.create(tenantId, orderId, request));
    }

    /**
     * **批量预绑定**（同步、单批 ≤20）：逐单取号并返回分类结果；**不改订单状态、不建发货单**。
     *
     * <p>body：{@code {orderIds:[...], carrierCode?, packageCount?, weightKg?}}。</p>
     */
    @RequirePermission("order:update")
    @AuditLog(action = "batch_create", resourceType = "waybill")
    @PostMapping("/waybills/batch")
    public ApiResponse<WaybillBatchService.BatchResult> batchCreate(
            @RequestBody(required = false) Map<String, Object> body) {
        featureGate.requireEnabled();
        Long tenantId = TenantContext.getTenantId();
        List<String> orderIds = stringList(body == null ? null : body.get("orderIds"));
        log.info("批量取号请求: tenantId={}, orders={}", tenantId, orderIds.size());
        return ApiResponse.success(batchService.create(tenantId, orderIds,
                text(body, "carrierCode"),
                integer(body, "packageCount"),
                decimal(body, "weightKg")));
    }

    /** 本租户授权状态（读面；缺行 ⇒ 未授权，返回完整形状而不是 204）。 */
    @RequirePermission("production:view")
    @GetMapping("/authorization")
    public ApiResponse<Map<String, Object>> authorization() {
        featureGate.requireEnabled();
        return ApiResponse.success(authorizationPayload(TenantContext.getTenantId()));
    }

    /** 签授权（body：{@code {termsVersion}}）：记录签署人 / 时间 / 条款版本，并打开开关。 */
    @RequirePermission("system:manage")
    @AuditLog(action = "authorize", resourceType = "waybill")
    @PutMapping("/authorization")
    public ApiResponse<Map<String, Object>> authorize(@RequestBody(required = false) Map<String, Object> body) {
        featureGate.requireEnabled();
        Long tenantId = TenantContext.getTenantId();
        settingsService.authorize(tenantId, currentUserId(), text(body, "termsVersion"));
        return ApiResponse.success(authorizationPayload(tenantId));
    }

    /** 撤销授权（留痕不删行；面单账号与历史运单不受影响）。 */
    @RequirePermission("system:manage")
    @AuditLog(action = "revoke_authorization", resourceType = "waybill")
    @DeleteMapping("/authorization")
    public ApiResponse<Map<String, Object>> revokeAuthorization() {
        featureGate.requireEnabled();
        Long tenantId = TenantContext.getTenantId();
        settingsService.revoke(tenantId, currentUserId());
        return ApiResponse.success(authorizationPayload(tenantId));
    }

    /** 本租户面单账号（**只含掩码摘要**，无密文 / 无明文）。 */
    @RequirePermission("production:view")
    @GetMapping("/accounts")
    public ApiResponse<Map<String, Object>> accounts() {
        featureGate.requireEnabled();
        Long tenantId = TenantContext.getTenantId();
        List<Map<String, Object>> rows = new ArrayList<>();
        for (TenantWaybillAccountService.AccountSummary summary : accountService.list(tenantId)) {
            rows.add(accountPayload(summary));
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("accounts", rows);
        return ApiResponse.success(out);
    }

    /**
     * 录入 / 更新某承运商面单账号（body：{@code {provider?, accountKind?, credentials:{...}}}）。
     *
     * <p>响应**只回掩码摘要**；凭据密文永不出服务端。主密钥未配置 ⇒ 422
     * {@code WAYBILL_SECRET_NOT_CONFIGURED}（不是 500）。</p>
     */
    @RequirePermission("system:manage")
    @AuditLog(action = "upsert_account", resourceType = "waybill")
    @PostMapping("/accounts")
    public ApiResponse<Map<String, Object>> upsertAccount(@RequestBody(required = false) Map<String, Object> body) {
        featureGate.requireEnabled();
        Long tenantId = TenantContext.getTenantId();
        TenantWaybillAccountService.AccountSummary summary = accountService.upsert(tenantId,
                text(body, "carrierCode"), text(body, "provider"), text(body, "accountKind"), credentials(body));
        return ApiResponse.success(accountPayload(summary));
    }

    /** 软删某承运商账号（可重新录入）。 */
    @RequirePermission("system:manage")
    @AuditLog(action = "delete_account", resourceType = "waybill")
    @DeleteMapping("/accounts/{carrierCode}")
    public ApiResponse<Map<String, Object>> deleteAccount(@PathVariable String carrierCode) {
        featureGate.requireEnabled();
        Long tenantId = TenantContext.getTenantId();
        accountService.delete(tenantId, carrierCode);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("carrierCode", carrierCode);
        out.put("deleted", true);
        return ApiResponse.success(out);
    }

    /**
     * 验证面单账号：P1a **只对「真的能取号」的承运商**放行（真实探测在 P1b）。
     *
     * <p>该承运商没有 provider / provider 不能取号 ⇒ 422 {@code WAYBILL_CARRIER_UNSUPPORTED}
     * —— 不许把「还没接入」标成「验证通过」（那是声称能做而实际不能）。</p>
     */
    @RequirePermission("system:manage")
    @AuditLog(action = "verify_account", resourceType = "waybill")
    @PostMapping("/accounts/{carrierCode}/verify")
    public ApiResponse<Map<String, Object>> verifyAccount(@PathVariable String carrierCode) {
        featureGate.requireEnabled();
        Long tenantId = TenantContext.getTenantId();
        String code = carrierCode == null ? "" : carrierCode.trim();
        Carrier carrier = registry.carrierOf(code);
        if (code.isEmpty() || carrier.isManual() || !code.equals(carrier.code()) || !carrier.canCreate()) {
            throw WaybillUnsupportedException.carrierUnsupported(carrierCode);
        }
        return ApiResponse.success(accountPayload(accountService.markVerified(tenantId, code)));
    }

    /** 能力面 → 响应体（记录 → 普通 Map，避免前端吃 Java 记录名）。 */
    private Map<String, Object> capabilityPayload(Long tenantId) {
        WaybillService.WaybillCapabilities caps = waybillService.capabilities(tenantId);
        List<Map<String, Object>> carriers = caps.carriers().stream().map(WaybillController::carrierPayload).toList();
        Map<String, Object> perCarrier = new LinkedHashMap<>();
        caps.carrierReadiness().forEach((code, readiness) -> {
            Map<String, Object> one = new LinkedHashMap<>();
            one.put("ready", readiness.ready());
            one.put("reason", readiness.reason());
            perCarrier.put(code, one);
        });
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("carriers", carriers);
        out.put("configuredCarrier", caps.configuredCarrier());
        out.put("effectiveCarrier", carrierPayload(caps.effectiveCarrier()));
        out.put("manualFallback", caps.manualFallback());
        // P1a 产品开关（已开发、暂不开放）：false ⇒ 前端隐藏取号 / 批量 / 设置入口
        out.put("featureEnabled", featureGate.isEnabled());
        // P1a 就绪面：设置页 / 发货页据此渲染「下一步做什么」，不自己拼三条前置
        out.put("tenantReady", caps.tenantReady());
        out.put("readinessReason", caps.readinessReason());
        out.put("verifiedCarriers", caps.verifiedCarriers());
        out.put("carrierReadiness", perCarrier);
        return out;
    }

    private Map<String, Object> authorizationPayload(Long tenantId) {
        TenantWaybillSettings settings = settingsService.get(tenantId);
        Map<String, Object> out = new LinkedHashMap<>();
        boolean authorized = settings != null && settings.getAuthorizedAt() != null && settings.getRevokedAt() == null;
        out.put("authorized", authorized);
        out.put("authorizedAt", settings == null ? null : settings.getAuthorizedAt());
        out.put("authorizedBy", settings == null ? null : settings.getAuthorizedBy());
        out.put("termsVersion", settings == null ? null : settings.getTermsVersion());
        out.put("enabled", settings != null && Boolean.TRUE.equals(settings.getEnabled()));
        out.put("revokedAt", settings == null ? null : settings.getRevokedAt());
        out.put("revokedBy", settings == null ? null : settings.getRevokedBy());
        return out;
    }

    /** 账号**掩码摘要**（🔴 绝不包含 credentialCiphertext / credentials / 任何明文）。 */
    private static Map<String, Object> accountPayload(TenantWaybillAccountService.AccountSummary summary) {
        Map<String, Object> one = new LinkedHashMap<>();
        one.put("carrierCode", summary.carrierCode());
        one.put("provider", summary.provider());
        one.put("accountKind", summary.accountKind());
        one.put("status", summary.status());
        one.put("verifiedAt", summary.verifiedAt());
        return one;
    }

    private static Map<String, Object> carrierPayload(Carrier carrier) {
        Map<String, Object> one = new LinkedHashMap<>();
        one.put("code", carrier.code());
        one.put("displayName", carrier.displayName());
        one.put("logisticsType", carrier.logisticsType());
        one.put("canCreate", carrier.canCreate());
        one.put("canCancel", carrier.canCancel());
        one.put("mode", carrier.mode());
        return one;
    }

    /** 当前登录用户 id；取不到记 {@code unknown}（授权留痕宁可标 unknown，也不编造）。 */
    private static String currentUserId() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication != null && authentication.getPrincipal() instanceof SecurityUser user
                && user.getUserId() != null && !user.getUserId().isBlank()) {
            return user.getUserId();
        }
        return "unknown";
    }

    private static String text(Map<String, Object> body, String key) {
        if (body == null) {
            return null;
        }
        Object value = body.get(key);
        return value == null ? null : String.valueOf(value);
    }

    private static Integer integer(Map<String, Object> body, String key) {
        String raw = text(body, key);
        return raw == null || raw.isBlank() ? null : Integer.valueOf(raw.trim());
    }

    private static BigDecimal decimal(Map<String, Object> body, String key) {
        String raw = text(body, key);
        return raw == null || raw.isBlank() ? null : new BigDecimal(raw.trim());
    }

    private static List<String> stringList(Object raw) {
        if (!(raw instanceof List<?> list)) {
            return List.of();
        }
        List<String> out = new ArrayList<>(list.size());
        for (Object one : list) {
            if (one != null) {
                out.add(String.valueOf(one));
            }
        }
        return List.copyOf(out);
    }

    /** 凭据体：只接受「键 → 值」映射（非映射 / 缺键 ⇒ 空 Map，由服务层 422 说清楚）。 */
    private static Map<String, Object> credentials(Map<String, Object> body) {
        Object raw = body == null ? null : body.get("credentials");
        if (!(raw instanceof Map<?, ?> map)) {
            // 空表必须是**可变** LinkedHashMap：本仓 #6219 守卫把「空不可变表」列为
            // get(null) NPE 的同族产出方（空 Map.of() 会被判「未登记产出方」）。
            return new LinkedHashMap<>();
        }
        Map<String, Object> out = new LinkedHashMap<>();
        map.forEach((key, value) -> out.put(String.valueOf(key), value));
        return out;
    }
}
