// case_ids: ST-015
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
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
        assertThat(sql).doesNotContain("printers"); // JSONB 列由 BaseMapper 的 autoResultMap 映射
        InterceptorIgnore ignore = method.getAnnotation(InterceptorIgnore.class);
        assertThat(ignore).isNotNull();
        assertThat(ignore.tenantLine()).isEqualTo("true");
    }
}
