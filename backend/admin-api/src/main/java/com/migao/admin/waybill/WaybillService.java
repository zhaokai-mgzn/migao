package com.migao.admin.waybill;

import com.migao.admin.entity.WaybillOrder;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 取号编排（issue #8698 P0；P1a 增加**就绪门禁**与**运单落库/回放**，issue #9573）。
 *
 * <p>🔴 <b>本类与订单状态完全无关</b>（口径文档 §3-2「取号 ≠ 发货」）：</p>
 * <ul>
 *   <li>不注入任何订单写入口 —— <b>结构上写不到订单状态</b>（判据 {@code WaybillServiceTest}
 *       的字段类型判据 + Python 守卫 {@code test_waybill_p0_guards.py}）；</li>
 *   <li>不写 {@code order_logistics} / {@code order_shipments}：取号只把运单号**回给页面**，
 *       由商家点「确认发货」走既有 {@code ProductionController#ship}；</li>
 *   <li>取号成功的订单仍「待发货」—— 这是产品口径，不是实现细节。</li>
 * </ul>
 *
 * <p>P1a 的四道前置（**顺序即安全顺序**，全部在任何外呼之前）：</p>
 * <ol>
 *   <li><b>回放优先</b>：该订单已有活跃运单 ⇒ 直接返回既有运单（重复取号 = 重复计费；
 *       回放也不需要重新判能力 —— 运单已经在手上了）；</li>
 *   <li><b>承运商解析</b>：请求里的 {@code carrierCode} 优先，否则用租户配置；
 *       manual / 未接入 ⇒ 422 {@link WaybillUnsupportedException#manualFallback}（零外呼）；</li>
 *   <li><b>就绪门禁</b>：租户授权 + 开关 + 该承运商已验证账号，缺一 ⇒ 422 具名原因
 *       （{@link WaybillUnsupportedException#notReady}）；</li>
 *   <li><b>请求体 fail-closed</b>：{@link WaybillCreateRequest#assertCreatable()} 在 provider 之前
 *       （脏地址不许下单）。</li>
 * </ol>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class WaybillService {

    private final CarrierRegistry registry;
    private final TenantLogisticsConfigService configService;
    private final TenantWaybillReadinessService readinessService;
    private final WaybillOrderStore orderStore;

    /** 本租户的承运商能力面（设置页 + 发货页共用的**唯一读面**）。 */
    public WaybillCapabilities capabilities(Long tenantId) {
        String configured = configService.configuredCarrierCode(tenantId);
        Carrier effective = registry.carrierOf(configured);
        TenantWaybillReadinessService.Readiness readiness = readinessService.readiness(tenantId);
        List<Carrier> carriers = registry.carriers();
        Map<String, CarrierReadiness> perCarrier = new LinkedHashMap<>();
        for (Carrier carrier : carriers) {
            boolean verified = readiness.verifiedCarriers().contains(carrier.code());
            perCarrier.put(carrier.code(), new CarrierReadiness(
                    readiness.ready() && verified,
                    !readiness.ready()
                            ? readiness.reason()
                            : (verified ? null : TenantWaybillReadinessService.CARRIER_NOT_VERIFIED)));
        }
        return new WaybillCapabilities(carriers, configured, effective,
                readiness.ready(), readiness.reason(), readiness.verifiedCarriers(),
                Map.copyOf(perCarrier));
    }

    /**
     * 取号。**成功后订单状态不变**（本方法不碰订单）。
     *
     * @throws WaybillUnsupportedException 承运商未接入 / 未就绪（具名原因），均无外呼
     * @throws com.migao.admin.exception.BusinessException 请求数据不完整（fail-closed，无外呼）
     */
    public WaybillCreateResult create(Long tenantId, String orderId, WaybillCreateRequest request) {
        // ① 回放优先：已有活跃运单 ⇒ 直接返回（不重新判能力，不再取号）
        WaybillOrder existing = orderStore.findActive(tenantId, orderId);
        if (existing != null) {
            log.info("取号回放（订单状态不变）: tenantId={}, orderId={}, waybillId={}",
                    tenantId, orderId, existing.getId());
            return replay(existing);
        }
        // ② 承运商解析：请求覆盖租户配置；manual / 未接入 ⇒ 零外呼
        Carrier carrier = resolveCarrier(tenantId, request);
        if (carrier.isManual() && CarrierCatalogue.MANUAL_CODE.equals(carrier.code())) {
            // 没配 / 配的是 manual ⇒ 给「手填」这条行动出口，不发外呼
            throw WaybillUnsupportedException.manualFallback(carrier.displayName());
        }
        if (!carrier.canCreate()) {
            // 配了某家但没接入（P1a 的生产目录全部如此）⇒ 同一出口，但显示商家选的那家名字
            throw WaybillUnsupportedException.manualFallback(carrier.displayName());
        }
        // ③ 就绪门禁：授权 / 开关 / 已验证账号（具名原因，前端能给出下一步动作）
        String notReadyReason = readinessService.reasonFor(tenantId, carrier.code());
        if (notReadyReason != null) {
            log.info("取号被就绪门禁拦下: tenantId={}, orderId={}, carrier={}, reason={}",
                    tenantId, orderId, carrier.code(), notReadyReason);
            throw WaybillUnsupportedException.notReady(notReadyReason);
        }
        // ④ fail-closed 在**调 provider 之前**：脏地址不许下单（面单打歪比报错贵，口径 §6-1）
        request.assertCreatable();
        WaybillProvider provider = registry.providerOf(carrier);
        WaybillCreateResult providerResult = provider.create(request);
        WaybillOrder row = orderStore.create(tenantId, orderId, carrier.code(), provider.carrierCode(),
                providerResult.trackingNo(), request, providerResult);
        log.info("取号成功（订单状态不变，等待人工确认发货）: tenantId={}, orderId={}, carrier={}, waybillId={}",
                tenantId, orderId, carrier.code(), row.getId());
        return new WaybillCreateResult(providerResult.trackingNo(), carrier.code(),
                carrier.displayName(), row.getId());
    }

    /** 请求里的 carrierCode 优先（P1a 允许单次指定），否则落到租户配置。 */
    private Carrier resolveCarrier(Long tenantId, WaybillCreateRequest request) {
        String requested = request.carrierCode() == null ? null : request.carrierCode().trim();
        String code = requested == null || requested.isEmpty()
                ? configService.configuredCarrierCode(tenantId)
                : requested;
        if (code != null && !code.isBlank() && !registry.isKnown(code)) {
            // 显式指定了一个未登记的 code：不许静默落到 manual（商家会以为取号成功了）
            throw WaybillUnsupportedException.carrierUnsupported(code);
        }
        return registry.carrierOf(code);
    }

    /** 活跃运单回放：运单号 / 承运商 / 运单 id 都取既有行（不重新调 provider）。 */
    private WaybillCreateResult replay(WaybillOrder row) {
        Carrier carrier = registry.carrierOf(row.getCarrierCode());
        String displayName = carrier != null && !CarrierCatalogue.MANUAL_CODE.equals(carrier.code())
                ? carrier.displayName()
                : row.getCarrierCode();
        return new WaybillCreateResult(row.getTrackingNo(), row.getCarrierCode(), displayName, row.getId());
    }

    /**
     * 能力面（对外形状）。{@code configuredCarrier} = 库里存的原值（可能为 {@code null}）；
     * {@code effectiveCarrier} = 解析后的生效承运商（未登记 ⇒ manual）。
     *
     * <p>P1a 追加就绪面：{@code tenantReady} / {@code readinessReason} / {@code verifiedCarriers} /
     * {@code carrierReadiness}（逐承运商的 {@code {ready, reason}}）—— 设置页与发货页都只看这一个读面，
     * 不各自复制「授权 + 账号 + 开关」的判定。</p>
     */
    public record WaybillCapabilities(
            List<Carrier> carriers,
            String configuredCarrier,
            Carrier effectiveCarrier,
            boolean tenantReady,
            String readinessReason,
            List<String> verifiedCarriers,
            Map<String, CarrierReadiness> carrierReadiness) {

        /** 是否处于 manual 兜底（= 今天不能自动取号）。前端按钮可用性**只看这个**。 */
        public boolean manualFallback() {
            return !effectiveCarrier.canCreate();
        }
    }

    /** 单承运商的取号就绪位；{@code reason} 为 null ⇒ 该承运商可自动取号。 */
    public record CarrierReadiness(boolean ready, String reason) {
    }
}
