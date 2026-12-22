// case_ids: PG-020, PG-039
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.ProductionOperationDefinition;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Field;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 工序定义表 / 实体契约（V249，#10174 / #10181）：三源收敛 + 单一价可空。 */
@DisplayName("工序定义表/实体契约（V249）")
class ProductionOperationDefinitionMapperTest {

    private static final String MIGRATION =
            "backend/admin-api/src/main/resources/db/migration/V249__expand_operation_definitions.sql";

    @Test
    @DisplayName("实体映射 production_operation_definitions 表")
    void entityMapsToTable() {
        TableName tableName = ProductionOperationDefinition.class.getAnnotation(TableName.class);
        assertThat(tableName).isNotNull();
        assertThat(tableName.value()).isEqualTo("production_operation_definitions");
    }

    @Test
    @DisplayName("实体字段 ↔ V249 迁移 ↔ schema.sql 三源收敛；无 position、单价可空")
    void entityFieldsMatchMigrationAndSchema() {
        List<String> fields = Arrays.stream(ProductionOperationDefinition.class.getDeclaredFields())
                .map(Field::getName).toList();
        assertThat(fields).contains("id", "tenantId", "name", "groupName", "unit", "scope",
                "unitPrice", "isStartMarker", "sortOrder", "status", "source", "createdAt",
                "updatedAt", "deleted");
        assertThat(fields).doesNotContain("position");
        ProductionMigrationSql.assertTableColumnsIn(MIGRATION, "production_operation_definitions",
                "id", "tenant_id", "name", "group_name", "unit", "scope", "unit_price",
                "is_start_marker", "sort_order", "status", "source", "created_at", "updated_at",
                "deleted");
        String sql = ProductionMigrationSql.read(MIGRATION);
        assertThat(sql).contains("unit_price NUMERIC(10,2),");
        assertThat(sql).contains("ON CONFLICT DO NOTHING");
    }

    @Test
    @DisplayName("Mapper 继承 BaseMapper（CRUD 能力）")
    void mapperExtendsBaseMapper() {
        assertThat(BaseMapper.class.isAssignableFrom(ProductionOperationDefinitionMapper.class)).isTrue();
    }
}
