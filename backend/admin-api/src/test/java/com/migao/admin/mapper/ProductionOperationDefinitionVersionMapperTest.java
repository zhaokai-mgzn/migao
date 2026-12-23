// case_ids: PG-020, PG-039
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.ProductionOperationDefinitionVersion;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Field;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 工序定义版本账契约（V249）：挂定义行、只增不改、当前值以定义表为准。 */
@DisplayName("工序定义版本表/实体契约（V249）")
class ProductionOperationDefinitionVersionMapperTest {

    private static final String MIGRATION =
            "backend/admin-api/src/main/resources/db/migration/V249__expand_operation_definitions.sql";

    @Test
    @DisplayName("实体映射 production_operation_definition_versions 表")
    void entityMapsToTable() {
        TableName tableName = ProductionOperationDefinitionVersion.class.getAnnotation(TableName.class);
        assertThat(tableName).isNotNull();
        assertThat(tableName.value()).isEqualTo("production_operation_definition_versions");
    }

    @Test
    @DisplayName("实体字段 ↔ V249 迁移 ↔ schema.sql 三源收敛；外键挂定义行")
    void entityFieldsMatchMigrationAndSchema() {
        List<String> fields = Arrays.stream(ProductionOperationDefinitionVersion.class.getDeclaredFields())
                .map(Field::getName).toList();
        assertThat(fields).contains("id", "tenantId", "operationId", "name", "groupName", "unit",
                "scope", "unitPrice", "isStartMarker", "sortOrder", "status", "source",
                "createdAt", "deleted");
        ProductionMigrationSql.assertTableColumnsIn(MIGRATION,
                "production_operation_definition_versions",
                "id", "tenant_id", "operation_id", "name", "group_name", "unit", "scope",
                "unit_price", "is_start_marker", "sort_order", "status", "source", "created_at",
                "deleted");
        String sql = ProductionMigrationSql.read(MIGRATION);
        assertThat(sql).contains("REFERENCES production_operation_definitions(id)");
        assertThat(sql).contains("CREATE INDEX IF NOT EXISTS idx_operation_def_versions_operation");
        assertThat(sql).contains("NOT EXISTS");
    }

    @Test
    @DisplayName("Mapper 继承 BaseMapper（CRUD 能力）")
    void mapperExtendsBaseMapper() {
        assertThat(BaseMapper.class.isAssignableFrom(
                ProductionOperationDefinitionVersionMapper.class)).isTrue();
    }
}
