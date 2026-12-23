package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.TenantDocHeader;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/**
 * 单据抬头 Mapper（V255，issue #10373）。
 */
@Mapper
public interface TenantDocHeaderMapper extends BaseMapper<TenantDocHeader> {

    /**
     * 兜底补齐默认抬头（惰性）：只有「该租户一条有效抬头都没有」时才插入。
     *
     * <p>用 {@code INSERT … SELECT … WHERE NOT EXISTS} + {@code ON CONFLICT DO NOTHING} 做成单语句幂等
     * —— 并发两个首次读请求同时进来时，只有一个真正插入，另一个静默跳过（不抛 500）。</p>
     */
    @Insert("INSERT INTO tenant_doc_headers (tenant_id, company_name, is_default, created_at, updated_at, deleted) "
            + "SELECT #{tenantId}, #{companyName}, TRUE, NOW(), NOW(), 0 "
            + "WHERE NOT EXISTS (SELECT 1 FROM tenant_doc_headers WHERE tenant_id = #{tenantId} AND deleted = 0) "
            + "ON CONFLICT DO NOTHING")
    int insertDefaultIfAbsent(@Param("tenantId") Long tenantId, @Param("companyName") String companyName);
}
