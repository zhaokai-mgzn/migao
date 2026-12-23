// case_ids: ST-015
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import org.apache.ibatis.annotations.ResultMap;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 打印站认证查询的 SQL 契约（issue #9871）：按 token 哈希 + 只查活着的站 + 跳过租户插件。
 */
@DisplayName("PrintStationMapper SQL 契约（issue #9871）")
class PrintStationMapperTest {

    @Test
    void selectActiveByTokenHash_matchesHashOnlyActiveAndIgnoresTenant() throws Exception {
        Method method = PrintStationMapper.class.getMethod("selectActiveByTokenHash", String.class);
        String sql = String.join(" ", method.getAnnotation(Select.class).value());

        assertThat(sql).contains("token_hash = #{tokenHash}");
        assertThat(sql).contains("deleted = 0");
        assertThat(sql).contains("revoked_at IS NULL");
        assertThat(sql).contains("printers"); // JSONB 列：必须随 resultMap 一起映射
        // 手写 select 必须绑 autoResultMap（否则 JacksonTypeHandler 不生效，issue #3340 / #4865 同根因）
        ResultMap resultMap = method.getAnnotation(ResultMap.class);
        assertThat(resultMap).isNotNull();
        assertThat(String.join("", resultMap.value())).isEqualTo("mybatis-plus_PrintStation");
        InterceptorIgnore ignore = method.getAnnotation(InterceptorIgnore.class);
        assertThat(ignore).isNotNull();
        assertThat(ignore.tenantLine()).isEqualTo("true");
    }
}
