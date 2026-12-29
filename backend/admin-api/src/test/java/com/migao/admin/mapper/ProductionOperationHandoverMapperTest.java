// case_ids: PG-102
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.ProductionOperationHandover;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Field;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** ProductionOperationHandoverMapper 契约测试（V279，issue #10813）。 */
@DisplayName("ProductionOperationHandoverMapper 表/字段契约（占工移交）")
class ProductionOperationHandoverMapperTest {

    @Test
    @DisplayName("实体映射 production_operation_handovers 表")
    void entityMapsToTable() {
        TableName tableName = ProductionOperationHandover.class.getAnnotation(TableName.class);
        assertThat(tableName).as("实体必须标注 @TableName").isNotNull();
        assertThat(tableName.value()).isEqualTo("production_operation_handovers");
    }

    @Test
    @DisplayName("实体字段与迁移 V279 列收敛")
    void entityFieldsMatchMigration() {
        List<String> fields = Arrays.stream(ProductionOperationHandover.class.getDeclaredFields())
                .map(Field::getName)
                .toList();
        assertThat(fields).contains(
                "tenantId", "processingOrderId", "operationId",
                "fromWorkerId", "fromWorkerName", "toWorkerId", "toWorkerName",
                "reason", "createdBy", "createdAt", "deleted");
        ProductionMigrationSql.assertTableColumnsIn(
                "backend/admin-api/src/main/resources/db/migration/V279__unify_work_report_adjustments.sql",
                "production_operation_handovers",
                "id", "tenant_id", "processing_order_id", "operation_id",
                "from_worker_id", "from_worker_name", "to_worker_id", "to_worker_name",
                "reason", "created_by", "created_at", "deleted");
    }

    @Test
    @DisplayName("Mapper 继承 BaseMapper（CRUD 能力）")
    void mapperExtendsBaseMapper() {
        assertThat(BaseMapper.class.isAssignableFrom(ProductionOperationHandoverMapper.class)).isTrue();
    }
}
