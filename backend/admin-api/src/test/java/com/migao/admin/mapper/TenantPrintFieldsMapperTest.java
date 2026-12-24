// case_ids: UI-189
package com.migao.admin.mapper;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 打印字段 Mapper 存储契约（issue #10475）。
 *
 * <p>钉住会静默坏掉的三件事：① 表名 / 列名与 V264 迁移一致；
 * ② 保存是单语句幂等 upsert（并发保存只有一个落库）；③ 表不依赖 bootstrap schema（冻结面）。</p>
 */
@DisplayName("打印字段 Mapper 存储契约（issue #10475）")
class TenantPrintFieldsMapperTest {

    private static final Path MIGRATION =
            Path.of("src/main/resources/db/migration/V264__add_tenant_print_fields.sql");
    private static final Path MAPPER =
            Path.of("src/main/java/com/migao/admin/mapper/TenantPrintFieldsMapper.java");

    @Test
    @DisplayName("V264 建表：tenant_print_fields（tenant_id PK / config / updated_at），不往 tenants 加列")
    void migrationCreatesDedicatedTable() throws Exception {
        String sql = Files.readString(MIGRATION);
        assertThat(sql).contains("CREATE TABLE IF NOT EXISTS tenant_print_fields");
        assertThat(sql).contains("tenant_id BIGINT PRIMARY KEY REFERENCES tenants(id)");
        assertThat(sql).contains("config TEXT NOT NULL DEFAULT '{}'");
        assertThat(sql).contains("updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()");
        assertThat(sql).doesNotContain("ALTER TABLE tenants");
    }

    @Test
    @DisplayName("Mapper 读写口：按租户取 config + 单语句幂等 upsert")
    void mapperExposesReadAndIdempotentUpsert() throws Exception {
        String source = Files.readString(MAPPER);
        assertThat(source).contains("SELECT config FROM tenant_print_fields WHERE tenant_id = #{tenantId}");
        assertThat(source).contains("String selectConfig(");
        assertThat(source).contains("INSERT INTO tenant_print_fields (tenant_id, config, updated_at)");
        assertThat(source).contains("ON CONFLICT (tenant_id) DO UPDATE SET config = EXCLUDED.config");
        assertThat(source).contains("int upsert(");
    }
}
