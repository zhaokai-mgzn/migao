package com.migao.admin.service;

import com.migao.admin.entity.WaybillOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.waybill.CarrierCatalogue;
import com.migao.admin.waybill.WaybillOrderStore;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * **发货绑定**（issue #9573 P1a）：把「取号时落下的运单」与「这次发货」对上。
 *
 * <p>🔴 <b>只做本地写，不外呼</b>：本服务不调任何承运商、不打印面单、不改订单状态
 * —— 订单状态流转的唯一 owner 仍是 {@code ProductionController#ship}（本服务由它
 * 在 {@code recordMerchantShipment} 之后、同事务内调用）。</p>
 *
 * <p>五条前置（全部 422 且具名，任何一个不成立都**不写库**）：</p>
 * <ol>
 *   <li>运单存在且属于本租户（否则 404 —— 不泄露「这个 id 存在」）；</li>
 *   <li>运单属于**这张订单**（防止把 A 单的运单号记到 B 单）；</li>
 *   <li>运单状态是 {@code created}（已发货 / 已取消的不能再绑）；</li>
 *   <li>提交的运单号与运单记录**逐字一致**（防止手改了单号却绑定了别的运单）；</li>
 *   <li>承运商显示名与运单承运商一致（用 {@link CarrierCatalogue#entryOf} 映射，
 *       防止「顺丰的运单号记成中通」）。</li>
 * </ol>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class WaybillBindingService {

    private final WaybillOrderStore orderStore;

    /**
     * 绑定发货。
     *
     * @param waybillOrderId 取号返回的 {@code waybillId}（发货页回传）
     * @param trackingNo     本次发货提交的运单号（必须与运单记录一致）
     * @param logisticsCompany 本次发货提交的承运商显示名（为空则跳过显示名校验，
     *                        但运单号一致性仍然强校验 —— 空值不是「一致」，只是「没断言」）
     * @param shipmentId     刚落库的发货单 id（同一事务内）
     */
    public WaybillOrder bind(Long tenantId, String waybillOrderId, String orderId, String trackingNo,
                             String logisticsCompany, String shipmentId) {
        if (waybillOrderId == null || waybillOrderId.isBlank()) {
            throw BusinessException.validationError("取号运单 id（waybillOrderId）不能为空");
        }
        WaybillOrder row = orderStore.findById(tenantId, waybillOrderId);
        if (row == null) {
            throw BusinessException.notFound("运单",
                    "这张运单不存在或不属于本店；请重新取号，或清空 waybillOrderId 走手填单号发货。");
        }
        if (orderId == null || !orderId.equals(row.getOrderId())) {
            throw new BusinessException("WAYBILL_ORDER_MISMATCH",
                    "这张运单属于订单 " + row.getOrderId() + "，与本次发货的订单 " + orderId + " 不一致",
                    422,
                    "请核对发货页的运单号：不要把一张订单的运单号记到另一张订单上。");
        }
        if (!WaybillOrder.STATUS_CREATED.equals(row.getStatus())) {
            throw new BusinessException("WAYBILL_STATE_INVALID",
                    "运单当前状态（" + row.getStatus() + "）不可绑定发货",
                    422,
                    "该运单已经绑定过发货（或已取消）。请刷新订单后查看发货记录，不要重复绑定。");
        }
        String submitted = trackingNo == null ? "" : trackingNo.trim();
        if (!submitted.equals(row.getTrackingNo())) {
            throw new BusinessException("WAYBILL_TRACKING_MISMATCH",
                    "提交的运单号与取号结果不一致（取号：" + row.getTrackingNo() + "，提交：" + submitted + "）",
                    422,
                    "请直接用取号返回的运单号发货；手改运单号时请清空 waybillOrderId 走手填路径。");
        }
        String submittedCompany = logisticsCompany == null ? "" : logisticsCompany.trim();
        if (!submittedCompany.isEmpty() && !submittedCompany.equals(expectedCompany(row.getCarrierCode()))) {
            throw new BusinessException("WAYBILL_CARRIER_MISMATCH",
                    "提交的承运商（" + submittedCompany + "）与取号的承运商（"
                            + expectedCompany(row.getCarrierCode()) + "）不一致",
                    422,
                    "请用取号时选择的承运商发货；要换承运商请重新取号。");
        }
        WaybillOrder bound = orderStore.markShipped(tenantId, waybillOrderId, shipmentId);
        log.info("运单已绑定本次发货: tenantId={}, waybillId={}, orderId={}, shipmentId={}",
                tenantId, waybillOrderId, orderId, shipmentId);
        return bound;
    }

    /** 承运商显示名（登记表映射；未登记 code 原样回显，不编名字）。 */
    private static String expectedCompany(String carrierCode) {
        CarrierCatalogue.Entry entry = CarrierCatalogue.entryOf(carrierCode);
        return entry != null ? entry.displayName() : String.valueOf(carrierCode);
    }
}
