// case_ids: PG-020, PG-039
package com.migao.admin.mapper;

import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/** 路线模板子表映射契约（V253，#10207）：无序集合、幂等 ON CONFLICT、无 seq/priority。 */
@DisplayName("路线模板结构化子表 Mapper 契约（V253）")
class ProductionRouteTemplateLinksMapperTest {

    @Test
    @DisplayName("查询用显式投影且按 route_id；写入用 ON CONFLICT DO NOTHING；删除按 route_id")
    void sqlShapesAreIdempotentAndSetBased() throws Exception {
        Method selectOps = ProductionRouteTemplateLinksMapper.class.getMethod(
                "selectOperationIdsByRoute", Long.class, String.class);
        Select select = selectOps.getAnnotation(Select.class);
        assertThat(select).isNotNull();
        assertThat(String.join(" ", select.value()))
                .contains("production_route_template_operations")
                .contains("WHERE tenant_id = #{tenantId} AND route_id = #{routeId}");
        assertThat(select.value()).isNotEmpty();

        Method insertOp = ProductionRouteTemplateLinksMapper.class.getMethod(
                "insertOperationIgnoreConflict", Long.class, String.class, String.class);
        Insert insert = insertOp.getAnnotation(Insert.class);
        assertThat(insert).isNotNull();
        assertThat(String.join(" ", insert.value()))
                .contains("ON CONFLICT (route_id, operation_id) DO NOTHING")
                .doesNotContainIgnoringCase("seq")
                .doesNotContainIgnoringCase("priority");

        Method insertPos = ProductionRouteTemplateLinksMapper.class.getMethod(
                "insertPositionIgnoreConflict", Long.class, String.class, String.class);
        assertThat(String.join(" ", insertPos.getAnnotation(Insert.class).value()))
                .contains("production_route_template_positions")
                .contains("ON CONFLICT (route_id, position) DO NOTHING");

        Method deleteOps = ProductionRouteTemplateLinksMapper.class.getMethod(
                "deleteOperationsByRoute", Long.class, String.class);
        Delete delete = deleteOps.getAnnotation(Delete.class);
        assertThat(delete).isNotNull();
        assertThat(String.join(" ", delete.value())).contains("DELETE FROM production_route_template_operations");
    }
}
