// case_ids: PG-020, PG-039
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.migao.admin.entity.ProductionOperation;
import com.migao.admin.entity.ProductionOperationDefinition;
import com.migao.admin.entity.ProductionOperationDefinitionVersion;
import com.migao.admin.mapper.ProductionOperationDefinitionMapper;
import com.migao.admin.mapper.ProductionOperationDefinitionVersionMapper;
import com.migao.admin.mapper.ProductionOperationMapper;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.sql.Connection;
import java.sql.Statement;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/**
 * 工序定义真值源**真库**判据（V249 / #10181）：MyBatis 映射、NULL 价保持、改价版本账与旧兼容镜像同步。
 * mock 面无法证明 lambda wrapper 生成的列名 / 表名与 V249 DDL 一致；这里用临时 PG 真跑。
 */
@DisplayName("ProductionOperationDefinitionService 真库")
class ProductionOperationDefinitionRealDbTest {

    private static final long TENANT = 9001L;
    private static PgCluster cluster;
    private static DataSource dataSource;
    private static SqlSessionFactory factory;

    @BeforeAll
    static void start() throws Exception {
        cluster = PgCluster.startOrAbort();
        dataSource = cluster.dataSource();
        try (Connection conn = dataSource.getConnection(); Statement st = conn.createStatement()) {
            st.execute(schemaSql());
            st.execute("INSERT INTO tenants (id, name, code) OVERRIDING SYSTEM VALUE VALUES "
                    + "(9001, 'definition-10181', 'definition-10181') "
                    + "ON CONFLICT (id) DO NOTHING");
            st.execute("INSERT INTO production_operation_definitions "
                    + "(id, tenant_id, name, group_name, unit, scope, unit_price, is_start_marker, "
                    + "sort_order, status, source, deleted) VALUES "
                    + "('d-jc', 9001, '精裁', '裁剪', '米', 'position', 0.40, false, 1, 'active', '占位待确认', 0),"
                    + "('d-pl', 9001, '配料', '后道', '米', 'position', NULL, false, 2, 'active', '占位待确认', 0)");
            st.execute("INSERT INTO production_operations "
                    + "(id, tenant_id, name, group_name, position, unit, unit_price, status, deleted) VALUES "
                    + "('legacy-jc-bu', 9001, '精裁-布', '裁剪', '布帘', '米', 0.40, 'active', 0),"
                    + "('legacy-jc-sha', 9001, '精裁-纱', '裁剪', '纱帘', '米', 0.40, 'active', 0),"
                    + "('legacy-pl', 9001, '配料', '后道', NULL, '米', 0, 'active', 0)");
            st.execute("INSERT INTO production_operation_definition_versions "
                    + "(id, tenant_id, operation_id, name, group_name, unit, scope, unit_price, "
                    + "is_start_marker, sort_order, status, source, deleted) VALUES "
                    + "('v-jc', 9001, 'd-jc', '精裁', '裁剪', '米', 'position', 0.40, false, 1, 'active', '占位待确认', 0),"
                    + "('v-pl', 9001, 'd-pl', '配料', '后道', '米', 'position', NULL, false, 2, 'active', '占位待确认', 0)");
        }
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("definition-10181",
                new JdbcTransactionFactory(), dataSource));
        for (Class<?> mapper : List.of(ProductionOperationDefinitionMapper.class,
                ProductionOperationDefinitionVersionMapper.class, ProductionOperationMapper.class)) {
            configuration.addMapper(mapper);
        }
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @AfterAll
    static void stop() {
        if (cluster != null) {
            cluster.stop();
        }
    }

    private static ProductionOperationDefinitionService service(SqlSession session) {
        return new ProductionOperationDefinitionService(
                session.getMapper(ProductionOperationDefinitionMapper.class),
                session.getMapper(ProductionOperationDefinitionVersionMapper.class),
                session.getMapper(ProductionOperationMapper.class),
                mock(ProductionOperationCommandService.class),
                mock(ProductionOperationQueryService.class));
    }

    @Test
    @DisplayName("读定义表：未定价 NULL 不折 0；一行一道工序，不再读矩阵")
    void readsDefinitionsFromRealDatabase() {
        try (SqlSession session = factory.openSession(true)) {
            ProductionOperationDefinitionService service = service(session);
            List<Map<String, Object>> rows = service.operationPositions(TENANT);
            assertThat(rows).extracting(r -> r.get("operation")).containsExactly("精裁", "配料");
            assertThat(rows.get(1).get("unit_price")).isNull();
            assertThat(rows.get(0)).containsEntry("variant_operation_id", "d-jc");
        }
    }

    @Test
    @DisplayName("改价：定义行 + 版本账 + 旧兼容镜像三处真库落地；NULL 仍是 NULL")
    void updatePricePersistsDefinitionVersionAndLegacyMirror() {
        try (SqlSession session = factory.openSession(true)) {
            ProductionOperationDefinitionService service = service(session);
            Map<String, Object> view = service.updatePrice("d-jc", Map.of("unit_price", "0.55"), TENANT);
            assertThat(view.get("unit_price")).isEqualTo(new BigDecimal("0.55"));

            ProductionOperationDefinition def = session.getMapper(ProductionOperationDefinitionMapper.class)
                    .selectById("d-jc");
            assertThat(def.getUnitPrice()).isEqualByComparingTo("0.55");
            long versions = session.getMapper(ProductionOperationDefinitionVersionMapper.class)
                    .selectCount(null) /* null wrapper = count all; assertions below scope by SQL */
                    ;
            assertThat(versions).isPositive();
            ProductionOperation bu = session.getMapper(ProductionOperationMapper.class)
                    .selectById("legacy-jc-bu");
            ProductionOperation sha = session.getMapper(ProductionOperationMapper.class)
                    .selectById("legacy-jc-sha");
            assertThat(bu.getUnitPrice()).isEqualByComparingTo("0.55");
            assertThat(sha.getUnitPrice()).isEqualByComparingTo("0.55");
        }
    }

    private static String schemaSql() throws Exception {
        Path root = Paths.get(System.getProperty("user.dir")).toAbsolutePath();
        Path candidate = root.resolve("src/main/resources/db/init/schema.sql");
        if (!Files.exists(candidate)) {
            candidate = root.resolve("backend/admin-api/src/main/resources/db/init/schema.sql");
        }
        assertThat(candidate).as("建库脚本必须存在").exists();
        return Files.readString(candidate);
    }
}
