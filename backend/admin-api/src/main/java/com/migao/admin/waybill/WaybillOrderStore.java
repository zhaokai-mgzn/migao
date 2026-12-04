package com.migao.admin.waybill;

import com.migao.admin.entity.WaybillOrder;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.WaybillRecordMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;

/**
 * 运单记录的**唯一写面**（issue #9573 P1a）。
 *
 * <p>它只做四件事，且都围绕「一单一条活跃运单」这条不变式：</p>
 * <ol>
 *   <li>{@link #findActive} —— 读活跃运单（回放入口）；</li>
 *   <li>{@link #create} —— 写新运单：<b>先查后写</b>；并发下撞唯一键
 *       （{@code uk_waybill_orders_active_order}）⇒ <b>回读既有行</b>返回，
 *       把「两个请求同时取号」变成「一张运单 + 两次相同的回放」（否则就是重复计费）；</li>
 *   <li>{@link #markShipped} —— 发货绑定把运单推进到 {@code shipped}（只由发货路径调用）；</li>
 *   <li>{@link #findById} —— 按 id 读（绑定前置校验）。</li>
 * </ol>
 *
 * <p>⚠️ 本类**不碰订单**：取号不改订单状态、发货绑定只读运单 —— 订单状态流转的唯一 owner
 * 仍是 {@code ProductionController#ship}（P0 守卫 {@code test_waybill_p0_guards.py} 盯着）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class WaybillOrderStore {

    private final WaybillRecordMapper mapper;

    /** 本订单的**活跃**运单（{@code status = created}）；无 ⇒ {@code null}。 */
    public WaybillOrder findActive(Long tenantId, String orderId) {
        return mapper.selectActiveByOrder(tenantId, orderId);
    }

    /** 按 id 读运单（含非活跃态 —— 绑定前置要能对「已发货」给出具名 422）。 */
    public WaybillOrder findById(Long tenantId, String waybillOrderId) {
        if (waybillOrderId == null || waybillOrderId.isBlank()) {
            return null;
        }
        WaybillOrder row = mapper.selectById(waybillOrderId);
        if (row == null || row.getDeleted() != null && row.getDeleted() != 0) {
            return null;
        }
        if (tenantId == null || !tenantId.equals(row.getTenantId())) {
            return null;
        }
        return row;
    }

    /**
     * 写一条**活跃**运单（幂等）：已有活跃运单 ⇒ 直接返回它（回放，不写）。
     *
     * <p>撞唯一键 ⇒ 回读后返回既有行；回读仍空（极窄窗口里被软删）⇒ 原样抛出 ——
     * 绝不吞成「成功」（否则页面拿到一个不存在的运单 id）。</p>
     */
    public WaybillOrder create(Long tenantId, String orderId, String carrierCode, String provider,
                               String trackingNo, Object requestSnapshot, Object responseSnapshot) {
        WaybillOrder existing = findActive(tenantId, orderId);
        if (existing != null) {
            log.info("取号回放：该订单已有活跃运单，直接返回既有运单 tenantId={}, orderId={}, waybillId={}",
                    tenantId, orderId, existing.getId());
            return existing;
        }
        OffsetDateTime now = OffsetDateTime.now();
        WaybillOrder row = WaybillOrder.builder()
                .tenantId(tenantId)
                .orderId(orderId)
                .carrierCode(carrierCode)
                .provider(provider)
                .trackingNo(trackingNo)
                .status(WaybillOrder.STATUS_CREATED)
                .requestSnapshot(requestSnapshot)
                .responseSnapshot(responseSnapshot)
                .createdAt(now)
                .updatedAt(now)
                .deleted(0)
                .build();
        try {
            mapper.insert(row);
        } catch (DuplicateKeyException e) {
            WaybillOrder raced = findActive(tenantId, orderId);
            if (raced == null) {
                throw e;
            }
            log.info("取号并发撞唯一键，回读既有运单：tenantId={}, orderId={}, waybillId={}",
                    tenantId, orderId, raced.getId());
            return raced;
        }
        log.info("运单已落库（订单状态不变，等待确认发货）: tenantId={}, orderId={}, waybillId={}, carrier={}",
                tenantId, orderId, row.getId(), carrierCode);
        return row;
    }

    /**
     * 发货绑定：{@code created} ⇒ {@code shipped}，并回填发货单 id。
     *
     * <p>不变式在这里再兜一层（调用方 {@code WaybillBindingService} 已判过）：非 {@code created}
     * 的运单不许再绑定 —— 两次绑定会把两张发货单挂到同一张运单上。</p>
     */
    public WaybillOrder markShipped(Long tenantId, String waybillOrderId, String shipmentId) {
        WaybillOrder row = findById(tenantId, waybillOrderId);
        if (row == null) {
            throw BusinessException.notFound("运单");
        }
        if (!WaybillOrder.STATUS_CREATED.equals(row.getStatus())) {
            throw new BusinessException("WAYBILL_STATE_INVALID",
                    "运单当前状态（" + row.getStatus() + "）不可绑定发货",
                    422,
                    "只有「已取号未发货」的运单可以绑定；请刷新发货页后重试。");
        }
        row.setStatus(WaybillOrder.STATUS_SHIPPED);
        row.setShipmentId(shipmentId);
        row.setUpdatedAt(OffsetDateTime.now());
        mapper.updateById(row);
        log.info("运单已绑定发货: tenantId={}, waybillId={}, shipmentId={}", tenantId, waybillOrderId, shipmentId);
        return row;
    }
}
