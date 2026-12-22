package com.migao.admin.mapper;

import com.migao.admin.entity.ProcessingItem;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/**
 * 加工项Mapper接口
 */
@Mapper
public interface ProcessingItemMapper extends BaseMapper<ProcessingItem> {
    /**
     * 含软删的加工项（issue #10206 条件回填/同步用）：条件按 ID 引用加工项，旧路线规则可能引用
     * 后来被停用/软删的加工项；这里只做 name→id 映射，不复活任何行。
     */
    @Select("SELECT id, name FROM processing_items WHERE tenant_id = #{tenantId}")
    java.util.List<java.util.Map<String, Object>> selectIdNameIncludingDeletedByTenant(
            @Param("tenantId") Long tenantId);
}
