package com.migao.admin.mapper;

// case_ids: KF-020

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 租户 AI 配置的**开闸开关**查询守卫（issue #9704）。
 *
 * <p>读一个布尔位也要显式带租户：KF 判定线程可能没有 TenantContext，
 * 若依赖自动租户条件或漏谓词，就会把**别家**的开闸状态读成本家的（AI 多转/少转人工都静默错）。</p>
 */
class TenantAiConfigMapperTest {

    @Test
    @DisplayName("selectAiOrderingEnabled：显式 tenant_id + @InterceptorIgnore（防跨租户读错位）")
    void selectAiOrderingEnabledFiltersTenant() throws Exception {
        Method method = TenantAiConfigMapper.class.getMethod("selectAiOrderingEnabled", Long.class);
        Select select = method.getAnnotation(Select.class);

        assertThat(select).as("必须走 @Select 只读查询").isNotNull();
        String sql = String.join(" ", select.value());
        assertThat(sql).contains("tenant_ai_configs");
        assertThat(sql).as("必须显式带 tenant_id（不能依赖自动租户条件）").contains("tenant_id = #{tenantId}");
        assertThat(method.getAnnotation(InterceptorIgnore.class))
                .as("必须 @InterceptorIgnore(tenantLine=…)：KF 线程可能没有 TenantContext")
                .isNotNull();
    }
}
