// case_ids: ST-015
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 打印站配对码的 SQL 契约（issue #9871）：跨租户全局查码 + 原子一次性消费。
 */
@DisplayName("PrintStationPairCodeMapper SQL 契约（issue #9871）")
class PrintStationPairCodeMapperTest {

    @Test
    void selectByCode_ignoresTenant() throws Exception {
        Method method = PrintStationPairCodeMapper.class.getMethod("selectByCode", String.class);
        String sql = String.join(" ", method.getAnnotation(Select.class).value());

        assertThat(sql).contains("WHERE code = #{code}");
        assertThat(method.getAnnotation(InterceptorIgnore.class).tenantLine()).isEqualTo("true");
    }

    @Test
    void consume_onlyUpdatesUnusedAndUnexpiredCode() throws Exception {
        Method method = PrintStationPairCodeMapper.class.getMethod("consume", String.class);
        String sql = String.join(" ", method.getAnnotation(Update.class).value());

        assertThat(sql).contains("SET used_at = NOW()");
        assertThat(sql).contains("used_at IS NULL");
        assertThat(sql).contains("expires_at > NOW()");
        assertThat(method.getAnnotation(InterceptorIgnore.class).tenantLine()).isEqualTo("true");
    }
}
