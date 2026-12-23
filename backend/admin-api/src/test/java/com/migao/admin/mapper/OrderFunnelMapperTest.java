package com.migao.admin.mapper;

// case_ids: OR-001

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 下单漏斗聚合 SQL 的租户谓词守卫（issue #9692）。
 *
 * <p>为什么需要它：聚合读数是**比值**，漏掉 {@code tenant_id} 不会 404、不会报错，只会把别家
 * 商家的单算进本家比率 —— 页面看起来完全正常。故用反射逐条钉住：每条 {@code @Select}
 * 都显式带 {@code tenant_id = #{tenantId}} 且方法上有 {@code @InterceptorIgnore}。</p>
 */
class OrderFunnelMapperTest {

    @Test
    @DisplayName("每条聚合 SQL 都显式带 tenant_id + @InterceptorIgnore（防跨租户读数）")
    void everyQueryFiltersTenant() {
        Method[] methods = OrderFunnelMapper.class.getDeclaredMethods();
        assertThat(methods).as("mapper 不得为空（判据会空转）").isNotEmpty();

        for (Method method : methods) {
            Select select = method.getAnnotation(Select.class);
            assertThat(select).as("%s 必须有 @Select", method.getName()).isNotNull();
            String sql = String.join(" ", select.value());

            assertThat(sql)
                    .as("%s 的 SQL 必须显式带 tenant_id", method.getName())
                    .contains("tenant_id = #{tenantId}");
            assertThat(method.getAnnotation(InterceptorIgnore.class))
                    .as("%s 必须 @InterceptorIgnore(tenantLine=…)：聚合是跨会话读数，不能吃自动租户条件",
                            method.getName())
                    .isNotNull();
        }
    }
}
