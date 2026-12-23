package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.OffsetDateTime;

/**
 * 下单漏斗的订单侧聚合（issue #9692，父单 #9682）。
 *
 * <p>会话侧复用 {@link KfStatsMapper}（同一份分母口径），本 mapper 只查 {@code orders} 的
 * 来源归因（V228）。每条 SQL 显式带 {@code tenant_id} 且 {@code @InterceptorIgnore} ——
 * 聚合读数漏租户谓词 = 把别家的单算进本家比率，页面看不出来。</p>
 */
@Mapper
public interface OrderFunnelMapper {

    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT COUNT(*) FROM orders "
            + "WHERE tenant_id = #{tenantId} AND created_at >= #{since} "
            + "AND COALESCE(deleted, 0) = 0 AND voided_at IS NULL AND source = 'ai'")
    long countAiOrders(@Param("tenantId") Long tenantId, @Param("since") OffsetDateTime since);

    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT COUNT(*) FROM orders "
            + "WHERE tenant_id = #{tenantId} AND created_at >= #{since} "
            + "AND COALESCE(deleted, 0) = 0 AND voided_at IS NULL AND source = 'ai' AND paid_at IS NOT NULL")
    long countAiPaidOrders(@Param("tenantId") Long tenantId, @Param("since") OffsetDateTime since);

    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT COUNT(*) FROM orders "
            + "WHERE tenant_id = #{tenantId} AND created_at >= #{since} "
            + "AND COALESCE(deleted, 0) = 0 AND voided_at IS NULL AND source IS NULL")
    long countUnattributedOrders(@Param("tenantId") Long tenantId, @Param("since") OffsetDateTime since);
}
