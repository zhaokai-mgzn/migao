package com.migao.admin.mapper;

// case_ids: OR-001

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 会话阶段列表 SQL 的租户谓词守卫（issue #9708，父单 #9682）。
 *
 * <p>列表不像单对象接口会 404：漏掉 {@code tenant_id} 只会把**别家会话**列进本家工作台，
 * 页面完全正常。故反射钉住：显式带 {@code tenant_id = #{tenantId}} + {@code @InterceptorIgnore}。</p>
 */
class OrderSessionStageMapperTest {

    @Test
    @DisplayName("会话阶段 SQL 显式带 tenant_id + @InterceptorIgnore（防跨租户列会话）")
    void sessionStagesQueryFiltersTenant() throws Exception {
        Method method = OrderSessionStageMapper.class.getMethod(
                "selectSessionStages", Long.class, java.time.OffsetDateTime.class, int.class);
        Select select = method.getAnnotation(Select.class);
        assertThat(select).as("必须走 @Select 只读查询").isNotNull();
        String sql = String.join(" ", select.value());

        assertThat(sql).contains("kf_session_remote");
        assertThat(sql).as("必须显式带 tenant_id（不能依赖自动租户条件）").contains("tenant_id = #{tenantId}");
        assertThat(method.getAnnotation(InterceptorIgnore.class))
                .as("必须 @InterceptorIgnore(tenantLine=…)：KF 线程可能没有 TenantContext")
                .isNotNull();
    }
}
