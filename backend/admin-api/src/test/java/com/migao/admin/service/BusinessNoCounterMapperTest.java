// case_ids: OR-001
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.migao.admin.mapper.BusinessNoCounterMapper;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import javax.sql.DataSource;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.sql.Connection;
import java.sql.Statement;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 单号当日序号计数器（issue #10466）的真库判据。
 *
 * <p>SQL 是 {@code INSERT ... ON CONFLICT DO UPDATE ... RETURNING} 的「写语义 SELECT」——
 * 两条坑只有真库能照出来：① 同一 SqlSession 连续两次取同一桶，若没关 MyBatis 一级缓存会拿到同一个号；
 * ② 分两次 SqlSession 取号必须从库里的 {@code next_val} 继续，不能从内存状态起步。</p>
 */
@DisplayName("真库：business_no_counters 原子递增（跨 session）")
class BusinessNoCounterMapperTest {

    private static final long TENANT_ID = 10466L;

    private static PgCluster cluster;
    private static SqlSessionFactory factory;
    private static SqlSession session;

    @BeforeAll
    static void startRealPostgres() throws Exception {
        cluster = PgCluster.startOrAbort();
        DataSource dataSource = cluster.dataSource();
        try (Connection conn = dataSource.getConnection(); Statement st = conn.createStatement()) {
            st.execute(schemaSql());
        }
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setEnvironment(new Environment("biz-no-counter", new JdbcTransactionFactory(), dataSource));
        configuration.addMapper(BusinessNoCounterMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
        session = factory.openSession(true);
    }

    @AfterAll
    static void stop() {
        if (session != null) {
            session.close();
        }
        if (cluster != null) {
            cluster.stop();
        }
    }

    @Test
    @DisplayName("同一 session 连续三次取同一桶 ⇒ 1 / 2 / 3（无 MyBatis 缓存假值）")
    void incrementsWithinOneSession() {
        BusinessNoCounterMapper counter = session.getMapper(BusinessNoCounterMapper.class);
        String bucket = "test|" + java.util.UUID.randomUUID() + "|261224";
        long tenantId = TENANT_ID;
        assertThat(counter.nextVal(tenantId, bucket)).isEqualTo(1L);
        assertThat(counter.nextVal(tenantId, bucket)).isEqualTo(2L);
        assertThat(counter.nextVal(tenantId, bucket)).isEqualTo(3L);
    }

    @Test
    @DisplayName("换一个 session 继续取同一桶 ⇒ 从 4 起（计数状态落库，不是在内存）")
    void continuesAcrossSessions() {
        String bucket = "test|" + java.util.UUID.randomUUID() + "|261224";
        long tenantId = TENANT_ID;
        try (SqlSession first = factory.openSession(true)) {
            assertThat(first.getMapper(BusinessNoCounterMapper.class).nextVal(tenantId, bucket)).isEqualTo(1L);
        }
        try (SqlSession second = factory.openSession(true)) {
            assertThat(second.getMapper(BusinessNoCounterMapper.class).nextVal(tenantId, bucket)).isEqualTo(2L);
        }
    }

    private static String schemaSql() throws Exception {
        Path root = Paths.get(System.getProperty("user.dir")).toAbsolutePath();
        Path candidate = root.resolve("src/main/resources/db/init/schema.sql");
        if (!Files.exists(candidate)) {
            candidate = root.resolve("backend/admin-api/src/main/resources/db/init/schema.sql");
        }
        assertThat(candidate).as("建库脚本必须存在（否则本判据在测空气）").exists();
        return Files.readString(candidate);
    }
}
