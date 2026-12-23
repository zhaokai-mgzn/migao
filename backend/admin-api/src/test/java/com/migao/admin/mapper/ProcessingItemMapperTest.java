// case_ids: PG-020, PG-039
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 加工项映射查询契约（V252，#10206）：条件同步只需 id + name（含软删），不得把 JSONB options 带出。 */
@DisplayName("加工项映射查询契约（条件同步用，#10206）")
class ProcessingItemMapperTest {

    @Test
    @DisplayName("selectIdNameIncludingDeletedByTenant 只取 id/name 且按租户过滤")
    void idNameProjectionIsTenantScopedAndAvoidsJsonb() throws Exception {
        Method method = ProcessingItemMapper.class.getMethod(
                "selectIdNameIncludingDeletedByTenant", Long.class);
        Select select = method.getAnnotation(Select.class);
        assertThat(select).as("必须用 @Select 显式投影，不返回含 JacksonTypeHandler 的实体").isNotNull();
        String sql = String.join(" ", select.value());
        assertThat(sql).contains("SELECT id, name FROM processing_items");
        assertThat(sql).contains("WHERE tenant_id = #{tenantId}");
        assertThat(sql).doesNotContain("options");
        assertThat(method.getReturnType()).isEqualTo(List.class);
        assertThat(BaseMapper.class.isAssignableFrom(ProcessingItemMapper.class)).isTrue();
    }
}
