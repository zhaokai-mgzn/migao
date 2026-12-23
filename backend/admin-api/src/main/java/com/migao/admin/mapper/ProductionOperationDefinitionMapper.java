package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.ProductionOperationDefinition;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/** 工序定义 Mapper（V249，issue #10181）。 */
@Mapper
public interface ProductionOperationDefinitionMapper extends BaseMapper<ProductionOperationDefinition> {

    /** 改价前锁行（同旧工序库 #6238 口径）：先锁后读，避免并发重复记版本账。 */
    @Select("SELECT id FROM production_operation_definitions WHERE id = #{id} AND deleted = 0 FOR UPDATE")
    String lockById(@Param("id") String id);
}
