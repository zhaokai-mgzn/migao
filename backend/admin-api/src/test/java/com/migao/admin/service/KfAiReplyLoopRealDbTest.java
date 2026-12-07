// case_ids: KF-047
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.MybatisPlusInterceptor;
import com.baomidou.mybatisplus.extension.plugins.handler.TenantLineHandler;
import com.baomidou.mybatisplus.extension.plugins.inner.TenantLineInnerInterceptor;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.entity.AgentSession;
import com.migao.admin.entity.Session;
import com.migao.admin.mapper.AgentSessionMapper;
import com.migao.admin.mapper.KfOutboxMapper;
import com.migao.admin.mapper.KfSendBudgetMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import com.migao.admin.mapper.SessionMapper;
import com.migao.admin.service.kf.KfAiReplyLoop;
import com.migao.admin.service.kf.KfDecisionService;
import com.migao.admin.service.kf.KfReplyClient;
import com.migao.admin.service.kf.KfSendService;
import com.migao.admin.service.kf.KfSessionAdminService;
import com.migao.admin.service.kf.KfStateRefresher;
import com.migao.admin.service.kf.KfTransferService;
import net.sf.jsqlparser.expression.Expression;
import net.sf.jsqlparser.expression.LongValue;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 🔴 <b>真库判据：AI_REPLY 一跳在「没有租户上下文的后台线程」里必须能跑通（issue #9534）。</b>
 *
 * <h2>为什么必须真库 + 真拦截器（既有单测结构上看不见）</h2>
 * <p>2026-12-03 生产现场：顾客发消息后 AI 一条都不回，日志是
 * {@code Tenant context not initialized - possible unauthenticated access} —
 * 这一跳由 {@code KfSyncWorker} 在 <b>kf-scheduler 线程</b>调用，而上一轮 ingest 已把
 * {@code TenantContext} 清掉；{@code KfAiReplyLoop#humanHandling} 第一条查库就被
 * <b>MyBatis-Plus 租户拦截器</b> fail-closed 抛错，整跳被 {@code replySafely} 吞成一行 ERROR。</p>
 *
 * <p>既有 {@code KfAiReplyLoopTest} 全是 Mockito 假 mapper ⇒ <b>拦截器根本不执行</b>，所以它一直是绿的。
 * 本类把生产同款的 {@link TenantLineInnerInterceptor} 挂上去（无上下文即抛同一句话），
 * 用真 PG 跑真 mapper：<b>改回不设上下文的实现，本类必红</b>。</p>
 *
 * <p>装配与 {@code KfConcurrencyRealDbTest} 同款：一次性 {@code initdb} + {@code pg_ctl}
 * （{@link PgCluster#startOrAbort()}；CI 注入 {@code MIGAO_REQUIRE_REALDB=1} ⇒ 缺 PG 判红、不 skip）。</p>
 */
@DisplayName("9534 真库：AI_REPLY 一跳在无租户上下文的调度线程里自动补上下文")
class KfAiReplyLoopRealDbTest {

    private static final Long TENANT = 9534L;
    private static final String SESSION = "kf-9534-session";
    private static final String OPEN_KFID = "wk-9534";
    private static final String EXTERNAL_USERID = "wm-9534-user";
    private static final String CUSTOMER_TEXT = "你好";

    private static PgCluster cluster;
    private static DataSource dataSource;
    private static SqlSessionFactory factory;
    private static SqlSession session;

    @BeforeAll
    static void startRealPostgres() throws Exception {
        cluster = PgCluster.startOrAbort();
        dataSource = cluster.dataSource();
        try (Connection conn = dataSource.getConnection(); Statement st = conn.createStatement()) {
            st.execute(schemaSql());
        }
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("kf-9534", new JdbcTransactionFactory(), dataSource));
        // 🔴 与 MybatisPlusConfig 同款：租户上下文缺失 ⇒ fail-closed 抛同一句话（这就是生产故障点）
        MybatisPlusInterceptor interceptor = new MybatisPlusInterceptor();
        interceptor.addInnerInterceptor(new TenantLineInnerInterceptor(new TenantLineHandler() {
            @Override
            public Expression getTenantId() {
                Long tenantId = TenantContext.getTenantId();
                if (tenantId == null) {
                    throw new RuntimeException("Tenant context not initialized - possible unauthenticated access");
                }
                return new LongValue(tenantId);
            }

            @Override
            public String getTenantIdColumn() {
                return "tenant_id";
            }

            @Override
            public boolean ignoreTable(String tableName) {
                return false;
            }
        }));
        configuration.addInterceptor(interceptor);
        configuration.addMapper(AgentSessionMapper.class);
        configuration.addMapper(KfSessionRemoteMapper.class);
        configuration.addMapper(KfSendBudgetMapper.class);
        configuration.addMapper(KfOutboxMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
        session = factory.openSession(true);
    }

    @AfterAll
    static void stopRealPostgres() {
        if (session != null) {
            session.close();
        }
        if (cluster != null) {
            cluster.stop();
        }
    }

    @BeforeEach
    void seedFixtures() throws Exception {
        execute("DELETE FROM agent_sessions; DELETE FROM kf_outbox; "
                + "DELETE FROM kf_send_budget; DELETE FROM kf_session_remote;");
        execute("INSERT INTO kf_session_remote (session_id, tenant_id, open_kfid, external_userid, state) "
                + "VALUES ('" + SESSION + "', " + TENANT + ", '" + OPEN_KFID + "', '"
                + EXTERNAL_USERID + "', 0)");
        TenantContext.clear();
    }

    @AfterEach
    void clearContext() {
        TenantContext.clear();
    }

    /** 生产同款装配：真的 KfSendService + 真 mapper；只有「判定 / 产文 / 转人工」这三跳用替身。 */
    private KfAiReplyLoop loop() {
        SessionMapper sessionMapper = mock(SessionMapper.class);
        when(sessionMapper.selectById(SESSION)).thenReturn(Session.builder()
                .id(SESSION).tenantId(TENANT).channel("wechat_kf").build());

        KfSendService sendService = new KfSendService(sessionMapper,
                session.getMapper(KfSessionRemoteMapper.class),
                session.getMapper(KfSendBudgetMapper.class),
                session.getMapper(KfOutboxMapper.class),
                new ObjectMapper(),
                mock(KfStateRefresher.class));

        KfDecisionService decisionService = mock(KfDecisionService.class);
        when(decisionService.decide(eq(TENANT), eq(SESSION), eq(0), eq(CUSTOMER_TEXT)))
                .thenReturn(new KfDecisionService.Decision("AI_REPLY", "stub"));

        KfReplyClient replyClient = mock(KfReplyClient.class);
        when(replyClient.generate(eq(TENANT), eq(SESSION), eq(CUSTOMER_TEXT), any(), any(), eq(false), any()))
                .thenReturn(Optional.of(new KfReplyClient.Generated("亲，这款雪尼尔有货，您把窗户尺寸发我～", 1)));

        KfSessionAdminService sessionAdminService = mock(KfSessionAdminService.class);
        when(sessionAdminService.messages(anyLong(), anyString(), anyInt())).thenReturn(List.of());

        return new KfAiReplyLoop(decisionService, replyClient, sendService,
                mock(KfTransferService.class), session.getMapper(AgentSessionMapper.class),
                sessionAdminService);
    }

    @Test
    @DisplayName("🔴 判据 1：调度线程进来时没有租户上下文 ⇒ 这一跳照样完成「判定→产文→入队」")
    void repliesWithoutAmbientTenantContext() throws Exception {
        assertThat(TenantContext.getTenantId()).as("前置：模拟 kf-scheduler 线程，进来时无上下文").isNull();

        KfAiReplyLoop.Outcome outcome = loop().onCustomerMessage(TENANT, SESSION, 0, CUSTOMER_TEXT, EXTERNAL_USERID);

        assertThat(outcome.replied())
                .as("改回不设上下文的实现时，这里会是 false（真拦截器抛 Tenant context not initialized）")
                .isTrue();
        assertThat(outboxTexts())
                .as("顾客消息进来 ⇒ kf_outbox 恰 1 条")
                .hasSize(1)
                .allSatisfy(text -> assertThat(text).contains("雪尼尔"));
        assertThat(TenantContext.getTenantId())
                .as("保存-恢复：不许把上下文漏给调度线程的后续任务")
                .isNull();
    }

    @Test
    @DisplayName("判据 2（自证装配）：没有上下文时真拦截器必须抛错 —— 否则判据 1 是假绿")
    void interceptorIsReallyWired() {
        LambdaQueryWrapper<AgentSession> query = new LambdaQueryWrapper<AgentSession>()
                .eq(AgentSession::getAiSessionId, SESSION)
                .in(AgentSession::getStatus, List.of("waiting", "active"));

        assertThatThrownBy(() -> session.getMapper(AgentSessionMapper.class).selectOne(query))
                .as("拦截器没挂上 ⇒ 判据 1 的绿没有意义")
                .hasMessageContaining("Tenant context not initialized");

        // 反向：同一查询在上下文就位时能正常执行（返回 0 行不算错）
        TenantContext.setTenantId(TENANT);
        assertThat(session.getMapper(AgentSessionMapper.class).selectOne(query)).isNull();
    }

    private static List<String> outboxTexts() throws Exception {
        try (Connection conn = dataSource.getConnection();
             Statement st = conn.createStatement();
             ResultSet rs = st.executeQuery(
                     "SELECT CAST(parts AS text) AS parts FROM kf_outbox WHERE session_id = '" + SESSION + "'")) {
            List<String> texts = new java.util.ArrayList<>();
            while (rs.next()) {
                texts.add(rs.getString("parts"));
            }
            return texts;
        }
    }

    private static void execute(String sql) throws Exception {
        try (Connection conn = dataSource.getConnection(); Statement st = conn.createStatement()) {
            st.execute(sql);
        }
    }

    /**
     * 只建本判据用到的表 / 列（逐条抄 {@code V217__create_wechat_kf_tables.sql} 与
     * {@code db/init/schema.sql} 的 {@code agent_sessions}，省略与本判据无关的外键）。
     */
    private static String schemaSql() {
        return """
                CREATE TABLE kf_send_budget (
                    session_id VARCHAR(64) PRIMARY KEY,
                    tenant_id BIGINT NOT NULL,
                    window_start TIMESTAMP WITH TIME ZONE NOT NULL,
                    used INTEGER NOT NULL DEFAULT 0,
                    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                    CONSTRAINT ck_kf_send_budget_used CHECK (used >= 0 AND used <= 5)
                );
                CREATE TABLE kf_outbox (
                    id BIGSERIAL PRIMARY KEY,
                    tenant_id BIGINT NOT NULL,
                    session_id VARCHAR(64) NOT NULL,
                    msgid VARCHAR(32) NOT NULL,
                    parts JSONB NOT NULL,
                    status VARCHAR(16) NOT NULL DEFAULT 'pending',
                    attempts INTEGER NOT NULL DEFAULT 0,
                    sent_msgid VARCHAR(128),
                    fail_type INTEGER,
                    sending_at TIMESTAMP WITH TIME ZONE,
                    lease_owner VARCHAR(64),
                    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                );
                CREATE UNIQUE INDEX uq_kf_outbox_msgid ON kf_outbox (msgid);
                CREATE TABLE kf_session_remote (
                    session_id VARCHAR(64) PRIMARY KEY,
                    tenant_id BIGINT NOT NULL,
                    open_kfid VARCHAR(128) NOT NULL,
                    external_userid VARCHAR(128) NOT NULL,
                    servicer_userid VARCHAR(128),
                    state SMALLINT NOT NULL DEFAULT 0,
                    version INTEGER NOT NULL DEFAULT 0,
                    epoch INTEGER NOT NULL DEFAULT 1,
                    last_msg_at TIMESTAMP WITH TIME ZONE,
                    last_sync_at TIMESTAMP WITH TIME ZONE,
                    closed_at TIMESTAMP WITH TIME ZONE,
                    close_reason VARCHAR(32),
                    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                );
                CREATE UNIQUE INDEX uq_kf_session_remote_current
                    ON kf_session_remote (open_kfid, external_userid) WHERE closed_at IS NULL;
                CREATE TABLE agent_sessions (
                    id VARCHAR(64) PRIMARY KEY,
                    tenant_id BIGINT NOT NULL,
                    customer_id VARCHAR(64),
                    employee_id VARCHAR(64),
                    ai_session_id VARCHAR(64),
                    status VARCHAR(32) DEFAULT 'waiting',
                    priority INTEGER DEFAULT 0,
                    reason TEXT,
                    ai_context_summary TEXT,
                    ai_context_messages JSONB NOT NULL DEFAULT '[]',
                    queue_position INTEGER,
                    started_at TIMESTAMP WITH TIME ZONE,
                    ended_at TIMESTAMP WITH TIME ZONE,
                    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
                    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
                    deleted INTEGER DEFAULT 0
                );
                """;
    }
}