// case_ids: KF-057
package com.migao.admin.mapper;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 企微顾客绑定 Mapper（issue #9574）。
 *
 * <p>并发首绑必须靠唯一索引 + ON CONFLICT 收敛，不能「先查后插」（两个坐席同时点会 500）。</p>
 */
class KfCustomerBindingMapperTest {

    @Test
    @DisplayName("首绑幂等：ON CONFLICT 身份唯一索引 + 冲突静默")
    void insertIfAbsentIsIdempotent() throws Exception {
        Method m = KfCustomerBindingMapper.class.getMethod("insertIfAbsent",
                com.migao.admin.entity.KfCustomerBinding.class);
        String sql = String.join(" ", m.getAnnotation(Insert.class).value());

        assertThat(sql).contains("INSERT INTO kf_customer_bindings")
                .contains("ON CONFLICT (tenant_id, open_kfid, external_userid) DO NOTHING");
    }

    @Test
    @DisplayName("身份查询带 tenant，跨租户读不到")
    void selectIdentityIsTenantScoped() throws Exception {
        Method m = KfCustomerBindingMapper.class.getMethod("selectIdentity",
                Long.class, String.class, String.class);
        String sql = String.join(" ", m.getAnnotation(Select.class).value());

        assertThat(sql).contains("tenant_id = #{tenantId}")
                .contains("open_kfid = #{openKfid}")
                .contains("external_userid = #{externalUserid}");
    }
}
