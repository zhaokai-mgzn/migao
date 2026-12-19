// case_ids: PG-020, PG-039
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.ProductionSpecialOption;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Field;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 特殊选项目录/实体契约（V252，#10206）：对客价可空（未定价 ≠ 0）。 */
@DisplayName("特殊选项目录表/实体契约（V252）")
class ProductionSpecialOptionMapperTest {

    private static final String MIGRATION =
            "backend/admin-api/src/main/resources/db/migration/V252__expand_operation_conditions_special_options.sql";

    @Test
    @DisplayName("实体映射 production_special_options 表")
    void entityMapsToTable() {
        TableName tableName = ProductionSpecialOption.class.getAnnotation(TableName.class);
        assertThat(tableName).isNotNull();
        assertThat(tableName.value()).isEqualTo("production_special_options");
    }

    @Test
    @DisplayName("实体字段 ↔ V252 迁移 ↔ schema.sql 三源收敛；customer_unit_price 可空")
    void entityFieldsMatchMigrationAndSchema() {
        List<String> fields = Arrays.stream(ProductionSpecialOption.class.getDeclaredFields())
                .map(Field::getName).toList();
        assertThat(fields).contains("id", "tenantId", "name", "unit", "customerUnitPrice",
                "status", "sortOrder", "source", "createdAt", "updatedAt", "deleted");
        ProductionMigrationSql.assertTableColumnsIn(MIGRATION, "production_special_options",
                "id", "tenant_id", "name", "unit", "customer_unit_price", "status", "sort_order",
                "source", "created_at", "updated_at", "deleted");
        String sql = ProductionMigrationSql.read(MIGRATION);
        assertThat(sql).contains("customer_unit_price NUMERIC(12,2),");
        assertThat(sql).contains("CREATE UNIQUE INDEX IF NOT EXISTS uk_production_special_options_tenant_name");
        assertThat(sql).contains("WHERE deleted = 0");
    }

    @Test
    @DisplayName("Mapper 继承 BaseMapper（CRUD 能力）")
    void mapperExtendsBaseMapper() {
        assertThat(BaseMapper.class.isAssignableFrom(ProductionSpecialOptionMapper.class)).isTrue();
    }
}
