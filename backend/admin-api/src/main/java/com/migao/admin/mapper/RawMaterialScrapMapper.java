package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.RawMaterialScrap;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/**
 * 报废原料台账 Mapper（V264 / issue #10469）。
 *
 * <p>写入走 {@link com.migao.admin.service.RawMaterialScrapService}，用
 * {@code ON CONFLICT DO NOTHING} 撞部分唯一索引
 * {@code uk_raw_material_scraps_source} 时返回 0（幂等重放），不抛异常、不污染事务。</p>
 */
@Mapper
public interface RawMaterialScrapMapper extends BaseMapper<RawMaterialScrap> {

    /**
     * 幂等落账：同一 (租户, 加工单, 订单行, 批次) 已存在 ⇒ 不插入（返回 0）。
     * 目标索引是部分唯一索引，ON CONFLICT 必须带同样的 WHERE 谓词。
     */
    @Insert("INSERT INTO raw_material_scraps (tenant_id, source_order_no, source_processing_order_no, "
            + "source_order_item_id, batch_id, batch_no, dye_lot, product_id, product_name, sku_id, "
            + "sku_code, scrap_meters, scrap_reason, created_by, created_at, deleted) "
            + "VALUES (#{s.tenantId}, #{s.sourceOrderNo}, #{s.sourceProcessingOrderNo}, "
            + "#{s.sourceOrderItemId}, #{s.batchId}, #{s.batchNo}, #{s.dyeLot}, #{s.productId}, "
            + "#{s.productName}, #{s.skuId}, #{s.skuCode}, #{s.scrapMeters}, #{s.scrapReason}, "
            + "#{s.createdBy}, #{s.createdAt}, 0) "
            + "ON CONFLICT (tenant_id, source_processing_order_no, source_order_item_id, batch_id) "
            + "WHERE deleted = 0 DO NOTHING")
    int insertIgnoreConflict(@Param("s") RawMaterialScrap scrap);
}
