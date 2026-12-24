package com.migao.admin.mapper;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/**
 * 打印字段自定义存储（V263，issue #10475）。
 *
 * <p>单独建表（不往 tenants 加列）：真实库测试按冻结的 db/init/schema.sql 建库，
 * 给 tenants 加实体列会让 SELECT tenants 立刻报「字段不存在」。</p>
 */
@Mapper
public interface TenantPrintFieldsMapper {

    @Select("SELECT config FROM tenant_print_fields WHERE tenant_id = #{tenantId}")
    String selectConfig(@Param("tenantId") Long tenantId);

    /** 整份覆盖（单语句幂等 upsert，并发保存只有一个落库） */
    @Insert("INSERT INTO tenant_print_fields (tenant_id, config, updated_at) VALUES (#{tenantId}, #{config}, NOW()) "
            + "ON CONFLICT (tenant_id) DO UPDATE SET config = EXCLUDED.config, updated_at = NOW()")
    int upsert(@Param("tenantId") Long tenantId, @Param("config") String config);
}
