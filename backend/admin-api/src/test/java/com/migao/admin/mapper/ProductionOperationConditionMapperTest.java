// case_ids: PG-020, PG-039
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.ProductionOperationCondition;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Field;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 工序适用条件表/实体契约（V252，#10206）：三源收敛 + 触发维 ID 列。 */
@DisplayName("工序适用条件表/实体契约（V252）")
class ProductionOperationConditionMapperTest {

    private static final String MIGRATION =
            "backend/admin-api/src/main/resources/db/migration/V252__expand_operation_conditions_special_options.sql";

    @Test
    @DisplayName("实体映射 production_operation_conditions 表")
    void entityMapsToTable() {
        TableName tableName = ProductionOperationCondition.class.getAnnotation(TableName.class);
        assertThat(tableName).isNotNull();
        assertThat(tableName.value()).isEqualTo("production_operation_conditions");
    }

    @Test
    @DisplayName("实体字段 ↔ V252 迁移 ↔ schema.sql 三源收敛；触发维用 ID、无 trigger_value")
    void entityFieldsMatchMigrationAndSchema() {
        List<String> fields = Arrays.stream(ProductionOperationCondition.class.getDeclaredFields())
                .map(Field::getName).toList();
        assertThat(fields).contains("id", "tenantId", "operationId", "triggerKind", "craftId",
                "processingItemId", "specialOptionId", "salesForm", "position", "action", "status",
                "createdAt", "updatedAt", "deleted");
        assertThat(fields).doesNotContain("triggerValue", "operation");
        ProductionMigrationSql.assertTableColumnsIn(MIGRATION, "production_operation_conditions",
                "id", "tenant_id", "operation_id", "trigger_kind", "craft_id", "processing_item_id",
                "special_option_id", "sales_form", "position", "action", "status", "created_at",
                "updated_at", "deleted");
        String sql = ProductionMigrationSql.read(MIGRATION);
        assertThat(sql).contains("REFERENCES production_operation_definitions(id)");
        assertThat(sql).contains("CREATE INDEX IF NOT EXISTS idx_operation_conditions_tenant_operation");
        assertThat(sql).contains("CHECK (action IN ('insert', 'remove'))");
    }

    @Test
    @DisplayName("Mapper 继承 BaseMapper（CRUD 能力）")
    void mapperExtendsBaseMapper() {
        assertThat(BaseMapper.class.isAssignableFrom(ProductionOperationConditionMapper.class)).isTrue();
    }
}
