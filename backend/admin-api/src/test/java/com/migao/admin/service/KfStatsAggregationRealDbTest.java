// case_ids: KF-038
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.migao.admin.dto.KfStatsResponse;
import com.migao.admin.mapper.KfStatsMapper;
import com.migao.admin.service.kf.KfStatsService;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.Statement;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.function.Function;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/**
 * 🔴 <b>微信客服指标的「真 PG」判据（issue #9376）。</b>
 *
 * <h2>为什么必须真跑 SQL（注解文本 / mock 看不见的三件事）</h2>
 * <ol>
 *   <li><b>租户隔离是 WHERE 谓词的行为</b>：mock 掉 mapper 就只剩「service 有没有把 tenantId 传下去」，
 *       而<b>漏写谓词的 SQL</b> 在 mock 下永远是绿的。这里把两个租户的数据真插进库，用同一个 mapper
 *       分别取数 —— A 的读数里出现 B 的任何一条，本条就红。</li>
 *   <li><b>「负样本剔除」是子查询 + 外层 WHERE 的语义</b>：把 {@code first_response_seconds >= 0}
 *       删掉，SQL 仍然合法、mock 单测仍然绿，但均值会被「发送早于建会话」的样本拉低。</li>
 *   <li><b>{@code LIMIT #{limit}} / {@code GROUP BY} / {@code EXTRACT(EPOCH …)} 真能执行</b>：
 *       注解 SQL 的拼写错误只会在真库上炸（与 {@code KfConcurrencyRealDbTest} 同因）。</li>
 * </ol>
 *
 * <p>装配与 {@code KfConcurrencyRealDbTest} 同款：一次性 {@code initdb} + {@code pg_ctl} 集群
 * （{@link PgCluster#startOrAbort()}；CI 注入 {@code MIGAO_REQUIRE_REALDB=1} ⇒ 缺 PG 判红、不 skip）。
 * 表结构按本判据用到的列<b>逐条抄</b> {@code V217__create_wechat_kf_tables.sql} 与
 * {@code schema.sql} 的 {@code agent_sessions}（省略与本判据无关的外键 / 列）。</p>
 *
 * <p><b>fixture 里所有时间戳都由同一条语句里的 {@code NOW()} 派生</b>：PG 的 {@code NOW()} =
 * 事务开始时刻，同一条多语句 {@code execute} 里恒定 ⇒ 「首响 = 36 秒」是逐字可复算的，不是抖动出来的。</p>
 */
@DisplayName("9376 真库：KF 指标聚合（租户隔离 / 首响负样本剔除 / 空租户 null）")
class KfStatsAggregationRealDbTest {

    /** 主租户（= 本 issue 号，便于从库里的行反查到判据）。 */
    private static final Long TENANT = 9376L;
    /** 干扰租户：它的会话 / 失败 / 原因一条都不许出现在 TENANT 的读数里。 */
    private static final Long OTHER_TENANT = 99376L;
    /** 无任何数据的租户（判「无数据 ⇒ null」）。 */
    private static final Long EMPTY_TENANT = 1L;

    private static PgCluster cluster;
    private static DataSource dataSource;
    private static SqlSessionFactory factory;

    @BeforeAll
    static void startRealPostgres() throws Exception {
        cluster = PgCluster.startOrAbort();
        dataSource = cluster.dataSource();
        try (Connection conn = dataSource.getConnection(); Statement st = conn.createStatement()) {
            st.execute(schemaSql());
        }
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("kf-9376", new JdbcTransactionFactory(), dataSource));
        configuration.addMapper(KfStatsMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @AfterAll
    static void stopRealPostgres() {
        if (cluster != null) {
            cluster.stop();
        }
    }

    @BeforeEach
    void seedFixtures() {
        // 一条语句执行全部 fixture：NOW() 在同一事务里恒定 ⇒ 时间差逐字可复算
        execute("""
                DELETE FROM kf_outbox;
                DELETE FROM agent_sessions;
                DELETE FROM kf_session_remote;
                INSERT INTO kf_session_remote (session_id, tenant_id, created_at) VALUES
                    ('a-s1',  9376,  NOW() - INTERVAL '10 minutes'),
                    ('a-s2',  9376,  NOW() - INTERVAL '20 minutes'),
                    ('a-old', 9376,  NOW() - INTERVAL '10 days'),
                    ('b-s1',  99376, NOW() - INTERVAL '10 minutes');
                INSERT INTO kf_outbox (tenant_id, session_id, status, created_at) VALUES
                    (9376,  'a-s1',  'accepted', NOW() - INTERVAL '10 minutes' + INTERVAL '36 seconds'),
                    (9376,  'a-s1',  'accepted', NOW() - INTERVAL '10 minutes' + INTERVAL '50 seconds'),
                    (9376,  'a-s1',  'failed',   NOW() - INTERVAL '10 minutes' + INTERVAL '60 seconds'),
                    (9376,  'a-s2',  'pending',  NOW() - INTERVAL '20 minutes' + INTERVAL '5 seconds'),
                    (9376,  'a-s2',  'accepted', NOW() - INTERVAL '20 minutes' - INTERVAL '5 seconds'),
                    (9376,  'a-old', 'failed',   NOW() - INTERVAL '9 days'),
                    (99376, 'b-s1',  'accepted', NOW() - INTERVAL '10 minutes' + INTERVAL '1 second'),
                    (99376, 'b-s1',  'failed',   NOW() - INTERVAL '10 minutes' + INTERVAL '2 seconds');
                INSERT INTO agent_sessions (id, tenant_id, ai_session_id, reason, deleted, created_at) VALUES
                    ('ag-1', 9376,  'a-s1',  '客户要人工',     0, NOW() - INTERVAL '9 minutes'),
                    ('ag-2', 9376,  'a-s1',  '客户要人工',     0, NOW() - INTERVAL '8 minutes'),
                    ('ag-3', 9376,  'a-s2',  NULL,            0, NOW() - INTERVAL '19 minutes'),
                    ('ag-4', 9376,  'a-s2',  '已删除的原因',   1, NOW() - INTERVAL '19 minutes'),
                    ('ag-5', 9376,  'a-old', '窗口外',         0, NOW() - INTERVAL '9 days'),
                    ('ag-6', 99376, 'b-s1',  '别家原因',       0, NOW() - INTERVAL '10 minutes');
                """);
    }

    @Test
    @DisplayName("🔴 判据 1：租户隔离 —— B 租户的会话 / 失败 / 转人工原因一条都不进 A 的读数")
    void everyQueryIsTenantIsolated() {
        OffsetDateTime since = OffsetDateTime.now().minusDays(7);

        Long sessionsA = read(m -> m.countSessions(TENANT, since));
        assertThat(sessionsA).as("A 窗口内 2 段会话（a-old 在 10 天前，已出窗）").isEqualTo(2L);
        Long sessionsB = read(m -> m.countSessions(OTHER_TENANT, since));
        assertThat(sessionsB).as("B 只有 1 段（同一条 SQL 换个租户参数就换一批行）").isEqualTo(1L);

        Long humanA = read(m -> m.countHumanSessions(TENANT, since));
        assertThat(humanA).as("去重会话：a-s1 两行人工 + a-s2 一行（软删的那行不算）⇒ 2").isEqualTo(2L);
        Long humanB = read(m -> m.countHumanSessions(OTHER_TENANT, since));
        assertThat(humanB).isEqualTo(1L);

        Long outboxA = read(m -> m.countOutbox(TENANT, since));
        assertThat(outboxA).as("A 窗口内 5 条出站（a-old 的 failed 在窗口外）").isEqualTo(5L);
        Long failuresA = read(m -> m.countSendFailures(TENANT, since));
        assertThat(failuresA).as("只有 a-s1 那条 failed：B 的 failed 与窗口外的 failed 都不算").isEqualTo(1L);
        Long failuresB = read(m -> m.countSendFailures(OTHER_TENANT, since));
        assertThat(failuresB).isEqualTo(1L);

        List<KfStatsResponse.HandoffReason> reasonsA =
                read(m -> m.selectHandoffReasons(TENANT, since, 5));
        assertThat(reasonsA)
                .as("A 的原因分布：客户要人工 ×2、未记录 ×1（软删行 / 窗口外行 / B 的行都不出现）")
                .extracting(KfStatsResponse.HandoffReason::getReason)
                .containsExactly("客户要人工", "未记录");
        assertThat(reasonsA).extracting(KfStatsResponse.HandoffReason::getCount).containsExactly(2L, 1L);

        List<KfStatsResponse.HandoffReason> reasonsB =
                read(m -> m.selectHandoffReasons(OTHER_TENANT, since, 5));
        assertThat(reasonsB)
                .extracting(KfStatsResponse.HandoffReason::getReason)
                .as("B 只会看到自己的原因（若漏了租户谓词，这里会混进 A 的两条）")
                .containsExactly("别家原因");
    }

    @Test
    @DisplayName("🔴 判据 2：平均首响只取 ≥0 的样本 —— a-s1 的 +36s 有效、a-s2 的 -5s 被剔除")
    void firstResponseIgnoresNegativeSamples() {
        OffsetDateTime since = OffsetDateTime.now().minusDays(7);

        Double avg = read(m -> m.avgFirstResponseSeconds(TENANT, since));
        assertThat(avg)
                .as("a-s1 首条 accepted = +36s；a-s2 只有「发送早于建会话」的样本 ⇒ 不参与均值")
                .isNotNull()
                .isCloseTo(36.0, within(0.5));

        // 端到端（真 mapper + 真 SQL + service 的四则运算）：service 的 6 次查询共用一个 session
        KfStatsResponse stats = statsOf(TENANT);
        assertThat(stats.getSessions()).isEqualTo(2L);
        assertThat(stats.getHumanSessions()).isEqualTo(2L);
        assertThat(stats.getAiResolvedRate())
                .as("2 段会话都进过人工 ⇒ 解决率是**真读数 0.0**，不是 null（0 与「无数据」必须可区分）")
                .isEqualTo(0.0);
        assertThat(stats.getAvgFirstResponseSeconds()).isEqualTo(36L);
        assertThat(stats.getAvgTurns()).as("窗口内 5 条出站 / 2 段会话").isEqualTo(2.5);
        assertThat(stats.getSendFailures()).isEqualTo(1L);
    }

    @Test
    @DisplayName("🔴 判据 3：无数据的租户 ⇒ 计数 0、均值 NULL（不是 0），原因分布空表")
    void emptyTenantYieldsNullAverages() {
        OffsetDateTime since = OffsetDateTime.now().minusDays(7);

        Long sessions = read(m -> m.countSessions(EMPTY_TENANT, since));
        assertThat(sessions).isZero();
        Long human = read(m -> m.countHumanSessions(EMPTY_TENANT, since));
        assertThat(human).isZero();
        Long outbox = read(m -> m.countOutbox(EMPTY_TENANT, since));
        assertThat(outbox).isZero();
        Long failures = read(m -> m.countSendFailures(EMPTY_TENANT, since));
        assertThat(failures).isZero();
        Double avg = read(m -> m.avgFirstResponseSeconds(EMPTY_TENANT, since));
        assertThat(avg).as("SQL 的 AVG 在空集上返回 NULL ⇒ Java null ⇒ 前端画「—」").isNull();
        List<KfStatsResponse.HandoffReason> reasons =
                read(m -> m.selectHandoffReasons(EMPTY_TENANT, since, 5));
        assertThat(reasons).isEmpty();

        KfStatsResponse stats = statsOf(EMPTY_TENANT);
        assertThat(stats.getAiResolvedRate()).isNull();
        assertThat(stats.getAvgTurns()).isNull();
        assertThat(stats.getAvgFirstResponseSeconds()).isNull();
    }

    @Test
    @DisplayName("判据 4：Top N 的 LIMIT 真的生效（limit=1 ⇒ 只回计数最高的那条）")
    void handoffReasonLimitApplies() {
        OffsetDateTime since = OffsetDateTime.now().minusDays(7);

        List<KfStatsResponse.HandoffReason> top1 = read(m -> m.selectHandoffReasons(TENANT, since, 1));
        assertThat(top1).containsExactly(new KfStatsResponse.HandoffReason("客户要人工", 2L));
        List<KfStatsResponse.HandoffReason> top5 = read(m -> m.selectHandoffReasons(TENANT, since, 5));
        assertThat(top5).hasSize(2);
    }

    // ────────────────────────────────────────────── 装配

    private static <T> T read(Function<KfStatsMapper, T> query) {
        try (SqlSession session = factory.openSession(true)) {
            return query.apply(session.getMapper(KfStatsMapper.class));
        }
    }

    /** 真 mapper 上的完整指标（service 的 6 次聚合共用同一个 session）。 */
    private static KfStatsResponse statsOf(Long tenantId) {
        try (SqlSession session = factory.openSession(true)) {
            return new KfStatsService(session.getMapper(KfStatsMapper.class)).stats(tenantId, 7);
        }
    }

    private static void execute(String sql) {
        try (Connection conn = dataSource.getConnection(); Statement st = conn.createStatement()) {
            st.execute(sql);
        } catch (Exception e) {
            throw new IllegalStateException("fixture 失败：" + sql, e);
        }
    }

    /** 只抄本判据用到的列（与 V217 / schema.sql 同名同类型；外键与 CHECK 省略）。 */
    private static String schemaSql() {
        return """
                DROP TABLE IF EXISTS kf_outbox;
                DROP TABLE IF EXISTS agent_sessions;
                DROP TABLE IF EXISTS kf_session_remote;
                CREATE TABLE kf_session_remote (
                    session_id VARCHAR(64) PRIMARY KEY,
                    tenant_id BIGINT NOT NULL,
                    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                );
                CREATE TABLE kf_outbox (
                    id BIGSERIAL PRIMARY KEY,
                    tenant_id BIGINT NOT NULL,
                    session_id VARCHAR(64) NOT NULL,
                    status VARCHAR(16) NOT NULL DEFAULT 'pending',
                    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                );
                CREATE TABLE agent_sessions (
                    id VARCHAR(64) PRIMARY KEY,
                    tenant_id BIGINT NOT NULL,
                    ai_session_id VARCHAR(64),
                    reason TEXT,
                    deleted INTEGER DEFAULT 0,
                    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                );
                """;
    }
}