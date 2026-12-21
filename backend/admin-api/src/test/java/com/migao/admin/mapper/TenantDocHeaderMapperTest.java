// case_ids: ST-026
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableFieldInfo;
import com.baomidou.mybatisplus.core.metadata.TableInfo;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.entity.TenantDocHeader;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 单据抬头 Mapper 映射一致性（issue #10373）。
 *
 * <p>钉两件会静默坏掉的事：① 实体字段 ↔ 列 ↔ V255 / bootstrap schema 三方一致；
 * ② 惰性补齐默认抬头的单语句幂等闸（WHERE NOT EXISTS + ON CONFLICT DO NOTHING）仍在。</p>
 */
@DisplayName("单据抬头 Mapper 映射一致性（issue #10373）")
class TenantDocHeaderMapperTest {

    private static final Path MIGRATION =
            Path.of("src/main/resources/db/migration/V255__create_tenant_doc_headers.sql");
    private static final Path MAPPER =
            Path.of("src/main/java/com/migao/admin/mapper/TenantDocHeaderMapper.java");

    private TableInfo tableInfo() {
        return TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), TenantDocHeader.class);
    }

    @Test
    @DisplayName("表名与主键")
    void table_name_and_key() {
        TableInfo info = tableInfo();
        assertThat(info.getTableName()).isEqualTo("tenant_doc_headers");
        assertThat(info.getKeyProperty()).isEqualTo("id");
        assertThat(info.getKeyColumn()).isEqualTo("id");
    }

    @Test
    @DisplayName("每个实体字段都有对应列，且列在 V255 迁移与 bootstrap schema 里都存在")
    void every_column_exists_in_migration_and_schema() throws Exception {
        List<String> columns = tableInfo().getFieldList().stream()
                .map(TableFieldInfo::getColumn)
                .toList();
        String migration = Files.readString(MIGRATION);
        String schema = Files.readString(Path.of("src/main/resources/db/init/schema.sql"));

        assertThat(columns).contains(
                "tenant_id", "company_name", "address", "phone", "is_default",
                "created_at", "updated_at", "deleted");
        for (String column : columns) {
            assertThat(migration)
                    .as("实体字段映射到列 %s，但 V255 迁移里没有它 —— 上线会报「列不存在」", column)
                    .contains(column);
            assertThat(schema)
                    .as("bootstrap schema 缺列 %s（新建库不跑迁移链）", column)
                    .contains(column);
        }
        assertThat(schema).contains("CREATE TABLE IF NOT EXISTS tenant_doc_headers");
        assertThat(schema).contains("uk_tenant_doc_headers_default");
        assertThat(schema).contains("doc_header_id");
    }

    @Test
    @DisplayName("惰性补齐默认抬头是单语句幂等（WHERE NOT EXISTS + ON CONFLICT DO NOTHING）")
    void lazy_default_insert_is_idempotent_sql() throws Exception {
        String source = Files.readString(MAPPER);
        assertThat(source).contains("insertDefaultIfAbsent");
        assertThat(source).contains("WHERE NOT EXISTS");
        assertThat(source).contains("ON CONFLICT DO NOTHING");
    }
}
