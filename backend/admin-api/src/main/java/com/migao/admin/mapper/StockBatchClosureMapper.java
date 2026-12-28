package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.StockBatchClosure;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.Collection;
import java.util.List;

/**
 * 批次损耗结清台账 Mapper（V277 / issue #10745）。
 *
 * <p>写入走 {@code StockBatchClosureService}：{@code ON CONFLICT DO NOTHING} 撞唯一索引
 * {@code uk_stock_batch_closures_batch} 时返回 0（幂等重放 / 并发），不抛异常、不污染事务。</p>
 */
@Mapper
public interface StockBatchClosureMapper extends BaseMapper<StockBatchClosure> {

    /** 幂等落账：同一 (租户, 批次) 已存在 ⇒ 不插入（返回 0）。 */
    @Insert("INSERT INTO stock_batch_closures (tenant_id, batch_id, batch_no, product_id, sku_id, "
            + "sku_code, inbound_meters, cut_meters, loss_meters, unit_cost, close_reason, "
            + "stocktake_run_id, closed_by, note, closed_at) "
            + "VALUES (#{c.tenantId}, #{c.batchId}, #{c.batchNo}, #{c.productId}, #{c.skuId}, "
            + "#{c.skuCode}, #{c.inboundMeters}, #{c.cutMeters}, #{c.lossMeters}, #{c.unitCost}, "
            + "#{c.closeReason}, #{c.stocktakeRunId}, #{c.closedBy}, #{c.note}, #{c.closedAt}) "
            + "ON CONFLICT (tenant_id, batch_id) DO NOTHING")
    int insertIgnoreConflict(@Param("c") StockBatchClosure closure);

    @Select("<script>"
            + "SELECT * FROM stock_batch_closures WHERE tenant_id = #{tenantId} "
            + "AND batch_id IN <foreach collection='batchIds' item='id' open='(' separator=',' close=')'>#{id}</foreach>"
            + "</script>")
    List<StockBatchClosure> selectByBatchIds(@Param("tenantId") Long tenantId,
                                             @Param("batchIds") Collection<Long> batchIds);
}
