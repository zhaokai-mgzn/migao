package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

/**
 * **运单生命周期**（issue #9573 P1a）。对应表：{@code waybill_orders}（V226）。
 *
 * <p>🔴 <b>取号 ≠ 发货</b>：{@link #STATUS_CREATED} 时订单仍是「待发货」，
 * 只有 {@code ProductionController#ship} 传 {@code waybillOrderId} 走发货绑定
 * （{@code WaybillBindingService}）才把这张运单推进到 {@link #STATUS_SHIPPED}。</p>
 *
 * <p><b>一单一条活跃运单</b>（部分唯一索引 {@code uk_waybill_orders_active_order}）：
 * 重复取号必须**回放**既有运单（{@code WaybillOrderStore#create} 先查后写、撞键回读），
 * 不许再取一张（重复计费）。</p>
 *
 * <p>⚠️ {@code request/responseSnapshot} 是**原始报文快照**（排障用）：含收货人 / 电话 / 地址，
 * <b>不得</b>进任何响应或日志。</p>
 */
@Data
@Builder(toBuilder = true)
@NoArgsConstructor
@AllArgsConstructor
@TableName(value = "waybill_orders", autoResultMap = true)
public class WaybillOrder {

    /** 已取号、未发货（**活跃**运单：发货绑定与回放只认它）。 */
    public static final String STATUS_CREATED = "created";
    /** 已发货（绑定发货单）。 */
    public static final String STATUS_SHIPPED = "shipped";
    /** 已取消（P1b 才写）。 */
    public static final String STATUS_CANCELLED = "cancelled";
    /** 取消失败（P1b 才写）。 */
    public static final String STATUS_CANCEL_FAILED = "cancel_failed";

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    private String orderId;

    private String carrierCode;

    /** 取号服务提供方标识（= 实际调用 provider 的 carrierCode）。 */
    private String provider;

    private String trackingNo;

    private String status;

    /** 调用方幂等键（可空；P1a 只记录，不据此去重 —— 去重靠活跃运单唯一键）。 */
    private String clientRequestId;

    /** 绑定到的发货单 id（发货成功后回填）。 */
    private String shipmentId;

    /** 原始取号请求快照（排障用；含 PII，不下发、不写日志）。 */
    @TableField(typeHandler = com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler.class)
    private Object requestSnapshot;

    /** 原始取号响应快照（排障用；不下发、不写日志）。 */
    @TableField(typeHandler = com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler.class)
    private Object responseSnapshot;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;

    private Integer deleted;
}
