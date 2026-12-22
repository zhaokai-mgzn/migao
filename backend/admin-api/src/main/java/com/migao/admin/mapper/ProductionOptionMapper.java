package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.ProductionOption;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 特殊选项目录 + 对客价（V252，issue #10206）。 */
@Mapper
public interface ProductionOptionMapper extends BaseMapper<ProductionOption> {

    /**
     * 按落库键查**软删行**（issue #10435）：全局 logic-delete 会把普通 select 自动过滤 deleted=1，
     * 新增同名选项时需要找到旧行复活（沿用原 id，避免与路线规则/条件引用脱钩）。
     */
    @Select("SELECT * FROM production_special_options "
            + "WHERE tenant_id = #{tenantId} AND name = #{name} AND deleted = 1 "
            + "ORDER BY updated_at DESC LIMIT 1")
    ProductionOption selectDeletedByName(@Param("tenantId") Long tenantId, @Param("name") String name);

    /** 复活一条已软删的选项行（自定义 SQL 才能绕过 logic-delete 自动加的 deleted=0 条件）。 */
    @Update("UPDATE production_special_options SET unit = #{option.unit}, "
            + "customer_unit_price = #{option.customerUnitPrice}, status = #{option.status}, "
            + "sort_order = #{option.sortOrder}, order_enabled = #{option.orderEnabled}, "
            + "wash_label_print = #{option.washLabelPrint}, source = #{option.source}, "
            + "deleted = 0, updated_at = #{option.updatedAt} "
            + "WHERE id = #{option.id} AND tenant_id = #{option.tenantId}")
    int revive(@Param("option") ProductionOption option);
}
