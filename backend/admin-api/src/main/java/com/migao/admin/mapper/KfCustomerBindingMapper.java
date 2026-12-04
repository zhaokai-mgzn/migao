package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.KfCustomerBinding;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

public interface KfCustomerBindingMapper extends BaseMapper<KfCustomerBinding> {

    /**
     * 幂等落绑定行：并发首绑时唯一索引兜底（后到者 0 行，回读已有行）。
     * 用 ON CONFLICT 而不是「先查后插」，避免两个坐席同时绑定同一个顾客时 500。
     */
    @Insert("""
            INSERT INTO kf_customer_bindings
                (id, tenant_id, open_kfid, external_userid, customer_id, status, source, bound_by,
                 bound_at, created_at, updated_at)
            VALUES
                (#{id}, #{tenantId}, #{openKfid}, #{externalUserid}, #{customerId}, #{status}, #{source},
                 #{boundBy}, #{boundAt}, NOW(), NOW())
            ON CONFLICT (tenant_id, open_kfid, external_userid) DO NOTHING
            """)
    int insertIfAbsent(KfCustomerBinding binding);

    @Select("""
            SELECT * FROM kf_customer_bindings
            WHERE tenant_id = #{tenantId} AND open_kfid = #{openKfid}
              AND external_userid = #{externalUserid}
            LIMIT 1
            """)
    KfCustomerBinding selectIdentity(@Param("tenantId") Long tenantId,
                                     @Param("openKfid") String openKfid,
                                     @Param("externalUserid") String externalUserid);

    /** 已绑定到某个客户的企微身份数（详情展示「同一客户还有 N 个微信」时用；当前保留）。 */
    @Select("SELECT COUNT(*) FROM kf_customer_bindings WHERE tenant_id = #{tenantId} AND customer_id = #{customerId}")
    int countByCustomer(@Param("tenantId") Long tenantId, @Param("customerId") String customerId);
}
