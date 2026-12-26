package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.time.BusinessClock;
import org.springframework.util.StringUtils;

import java.util.Set;

/**
 * 裁剪报工 ⇢ 订单行材料消耗标记（V261 / issue #10463）。
 *
 * <p>独立成件（而不是长在 {@link ProductionService} 里）：ProductionService 是冻结行数文件
 * （loc-ratchet），这里只做一件事 + 便于单测直接驱动。</p>
 */
final class ProductionMaterialConsumptionMarker {

    /** 会实际消耗材料的逻辑工序（裁剪 / 精裁）。 */
    private static final Set<String> CUTTING_OPERATIONS =
            Set.of(ProductionService.OPERATION_CUTTING, "精裁");

    private ProductionMaterialConsumptionMarker() {
    }

    /**
     * 裁剪/精裁报工后把订单行的 {@code material_consumed_at} 置为当前业务时刻（幂等：只填空值）。
     * 非裁剪类报工不写；`op` 无订单行 id 时跳过。
     */
    static void markIfCutting(OrderItemMapper orderItemMapper, ProcessingPositionOperation op,
                             Long tenantId, BusinessClock businessClock) {
        if (orderItemMapper == null || op == null || !StringUtils.hasText(op.getOrderItemId())) {
            return;
        }
        String logical = ProductionOperationQueryService.logicalOperationName(op.getOperationName());
        if (!CUTTING_OPERATIONS.contains(logical)) {
            return;
        }
        // 字符串列名：Standalone 单测没有 MyBatis-Plus 的 Lambda 列名缓存（同 ProductionService 其它 query 注释）
        orderItemMapper.update(null, new UpdateWrapper<OrderItem>()
                .eq("tenant_id", tenantId)
                .eq("id", op.getOrderItemId())
                .isNull("material_consumed_at")
                .set("material_consumed_at", businessClock.nowOffset()));
    }
}
