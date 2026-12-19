package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.ProductionSpecialOption;
import org.apache.ibatis.annotations.Mapper;

/** 特殊选项目录 + 对客价（V252，issue #10206）。 */
@Mapper
public interface ProductionSpecialOptionMapper extends BaseMapper<ProductionSpecialOption> {
}
