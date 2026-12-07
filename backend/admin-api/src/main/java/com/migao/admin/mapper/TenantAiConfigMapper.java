package com.migao.admin.mapper;

import com.migao.admin.entity.TenantAiConfig;
import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/**
 * 租户AI配置Mapper接口
 */
@Mapper
public interface TenantAiConfigMapper extends BaseMapper<TenantAiConfig> {

    /**
     * 开闸开关（issue #9704）：**显式 tenant** 的只读查询、不吃自动租户条件 ——
     * KF 判定线程可能没有 TenantContext（与 {@code KfAiReplyLoop} 的 ThreadLocal 同族问题），
     * 而这里只读一个布尔位，带错租户比读不到更坏 ⇒ 显式谓词 + `@InterceptorIgnore`。
     */
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT ai_ordering_enabled FROM tenant_ai_configs "
            + "WHERE tenant_id = #{tenantId} AND COALESCE(deleted, 0) = 0 LIMIT 1")
    Boolean selectAiOrderingEnabled(@Param("tenantId") Long tenantId);

    /** 单笔金额上限（issue #9734）：与开关同一口径 —— 显式 tenant、只读、不吃租户拦截器。 */
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT ai_ordering_max_amount FROM tenant_ai_configs "
            + "WHERE tenant_id = #{tenantId} AND COALESCE(deleted, 0) = 0 LIMIT 1")
    java.math.BigDecimal selectAiOrderingMaxAmount(@Param("tenantId") Long tenantId);
}
