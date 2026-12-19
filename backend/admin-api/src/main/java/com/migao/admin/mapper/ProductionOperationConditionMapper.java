package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.ProductionOperationCondition;
import org.apache.ibatis.annotations.Mapper;

/** 工序适用条件（V252，issue #10206）。 */
@Mapper
public interface ProductionOperationConditionMapper extends BaseMapper<ProductionOperationCondition> {
}
