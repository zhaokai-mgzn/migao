package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.WaybillOrder;
import org.apache.ibatis.annotations.Mapper;

/**
 * 运单生命周期（issue #9573 P1a）。对应表：{@code waybill_orders}。
 *
 * <p>⚠️ 类名是 {@code WaybillRecordMapper} 而不是 {@code WaybillOrderMapper}：
 * 取号路径的 P0 结构守卫（{@code tests/unit_ci_workflows/test_waybill_p0_guards.py}）
 * 用**子串**匹配订单写入口 {@code OrderMapper}，而 {@code waybill} 包里的
 * {@code WaybillOrderStore} 必须引用本接口 —— 名字里带 {@code OrderMapper}
 * 会让那条守卫对着**运单表**判红（假红会把守卫逼成「删掉正当实现」）。
 * 接口职责不变：只读写运单记录，不含任何订单写入口。</p>
 */
@Mapper
public interface WaybillRecordMapper extends BaseMapper<WaybillOrder> {

    /**
     * 本订单的**活跃**运单（{@code status = 'created'} + {@code deleted = 0}）。
     *
     * <p>与部分唯一索引 {@code uk_waybill_orders_active_order} 同口径：命中 ⇒ 已有活跃运单，
     * 调用方必须**回放**它（重复取号 = 重复计费）。</p>
     */
    default WaybillOrder selectActiveByOrder(Long tenantId, String orderId) {
        return selectOne(new LambdaQueryWrapper<WaybillOrder>()
                .eq(WaybillOrder::getTenantId, tenantId)
                .eq(WaybillOrder::getOrderId, orderId)
                .eq(WaybillOrder::getStatus, WaybillOrder.STATUS_CREATED)
                .eq(WaybillOrder::getDeleted, 0));
    }
}
