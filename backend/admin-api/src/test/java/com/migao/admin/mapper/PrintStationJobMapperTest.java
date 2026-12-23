// case_ids: ST-020
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 打印站任务的 SQL 契约（issue #9871）：按打印页 token 哈希查任务 + 原子消费一次性 token。
 */
@DisplayName("PrintStationJobMapper SQL 契约（issue #9871）")
class PrintStationJobMapperTest {

    @Test
    void selectByTokenHash_matchesHashAndNotDeleted() throws Exception {
        Method method = PrintStationJobMapper.class.getMethod("selectByTokenHash", String.class);
        String sql = String.join(" ", method.getAnnotation(Select.class).value());

        assertThat(sql).contains("print_token_hash = #{tokenHash}");
        assertThat(sql).contains("deleted = 0");
        assertThat(method.getAnnotation(InterceptorIgnore.class).tenantLine()).isEqualTo("true");
    }

    @Test
    void consumePrintToken_isSingleUseAndUnexpired() throws Exception {
        Method method = PrintStationJobMapper.class.getMethod("consumePrintToken", String.class);
        String sql = String.join(" ", method.getAnnotation(Update.class).value());

        assertThat(sql).contains("print_token_used_at IS NULL");
        assertThat(sql).contains("print_token_expires_at > NOW()");
        assertThat(sql).contains("deleted = 0");
        assertThat(method.getAnnotation(InterceptorIgnore.class).tenantLine()).isEqualTo("true");
    }
}
