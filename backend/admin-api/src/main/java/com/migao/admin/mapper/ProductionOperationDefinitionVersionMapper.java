package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.ProductionOperationDefinitionVersion;
import org.apache.ibatis.annotations.Mapper;

/** 工序定义版本账 Mapper（V249，issue #10181）。 */
@Mapper
public interface ProductionOperationDefinitionVersionMapper
        extends BaseMapper<ProductionOperationDefinitionVersion> {
}
