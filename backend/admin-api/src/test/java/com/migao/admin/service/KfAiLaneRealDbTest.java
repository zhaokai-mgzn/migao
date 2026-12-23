// case_ids: KF-061
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.migao.admin.dto.kf.KfAiSessionRow;
import com.migao.admin.mapper.KfSessionRemoteMapper;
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
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 <b>工作台分诊「一段会话只出现在一段」的真 PG 判据（issue #9730）。</b>
 *
 * <h2>病（2026-12-07 用户现场报告 + 生产读数复现）</h2>
 * 「刚结束了一个企业微信的会话，发现『已结束』和『AI 接待中』里同时存在这条会话」。
 *
 * <p>机制：转人工**刻意**不把企微 service_state 切到 3（#9432：切了坐席就发不出消息），
 * 所以接管后的会话一直停在 state=1；而结束人工接待只有一个联动（{@code KfSessionEndListener}）
 * 且**只对 state=3 生效** ⇒ 段没关（{@code closed_at IS NULL}）、state 仍是 1，
 * {@code selectAiHandled} 的既有两条谓词（{@code state <> 4}、无人工会话）都不挡它
 * ⇒ 同一段会话既在「已结束」（agent_sessions.status=ended）又挂在「AI 接待中」。
 * 生产实测（api.migaozn.com，租户 13900001025）：AI 行 2 条 ↔ 已结束 3 行，其中 **3 行**的
 * {@code ai_session_id} 就指向那 2 个仍开着的段。</p>
 *
 * <h2>口径（本条判据钉的就是它）</h2>
 * 「AI 接待中」= <b>这段会话此刻真由 AI 负责、且顾客那边有新动静</b>。人工接待结束之后顾客还没再说话
 * ⇒ 屏幕上不该再画一个「AI 接待中」徽标（AI 没在接待任何东西，坐席也无从判断「AI 答得对不对」）；
 * 会话交给「已结束」表达历史。顾客下一条消息会 {@code touch} 段 ⇒ 自动回到 AI 段（判据 2）。
 *
 * <h2>为什么必须真库（mock / 注解文本看不见的部分）</h2>
 * 本条主张整体落在<b>一条 SQL 的谓词</b>上（{@code KfSessionRemoteMapper#selectAiHandled} 里的
 * {@code NOT EXISTS … ended_at >= last_msg_at}）。mock 掉 mapper 就什么也判不到；只断言 SQL 文本
 * 又证不出「谓词在真行上求值正确」（写错列名 / 反了大小于号，文本断言照样绿）。
 * 装配与 {@code KfStatsAggregationRealDbTest} 同款：一次性 {@code initdb} + {@code pg_ctl}
 * （{@link PgCluster#startOrAbort()}；CI 注入 {@code MIGAO_REQUIRE_REALDB=1} ⇒ 缺 PG 判红、不 skip）。</p>
 */
@DisplayName("9730 真库：AI 接待段分诊（人工接待结束后无新消息 ⇒ 不再挂 AI 段）")
class KfAiLaneRealDbTest {

    private static final Long TENANT = 9730L;
    private static final Long OTHER_TENANT = 99730L;

    private static PgCluster cluster;
    private static DataSource dataSource;
    private static SqlSessionFactory factory;

    @BeforeAll
    static void startRealPostgres() throws Exception {
        cluster = PgCluster.startOrAbort();
        dataSource = cluster.dataSource();
        execute(schemaSql());
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("kf-9730", new JdbcTransactionFactory(), dataSource));
        configuration.addMapper(KfSessionRemoteMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @AfterAll
    static void stopRealPostgres() {
        if (cluster != null) {
            cluster.stop();
        }
    }

    /** 每条判据从空表起跑；时间戳全部由一条语句里的 {@code NOW()} 派生（可逐字复算）。 */
    @BeforeEach
    void resetFixtures() {
        execute("DELETE FROM agent_sessions; DELETE FROM kf_session_remote;");
    }

    // ───────────────────────────────────── 判据 1：用户报的那条（修前必红）

    @Test
    @DisplayName("🔴 判据 1：人工接待结束后顾客没再发消息 ⇒ 不再出现在「AI 接待中」")
    void justEndedReceptionLeavesAiLane() {
        // 现场同构：接管后企微 state 仍=1，人工会话已结束，段没关（closed_at IS NULL）
        seedRemote("kf-ended", TENANT, 1, null, "NOW() - INTERVAL '3 minutes'");
        seedHuman("as-ended", TENANT, "kf-ended", "ended", "NOW() - INTERVAL '1 minute'");

        List<KfAiSessionRow> rows = aiLane();

        assertThat(rows).as("这段会话的『当前状态』是「已结束的人工接待 + 之后无新消息」，"
                + "再挂一个「AI 接待中」= 同一段会话同时出现在两段（用户看到的自相矛盾）").isEmpty();
    }

    // ───────────────────────────────────── 判据 2：顾客又说话了 ⇒ 回到 AI 段

    @Test
    @DisplayName("判据 2：结束后顾客又发消息（last_msg_at 晚于结束时刻）⇒ 仍在「AI 接待中」")
    void newCustomerMessageAfterEndReturnsToAiLane() {
        seedRemote("kf-revived", TENANT, 1, null, "NOW() - INTERVAL '10 seconds'");
        seedHuman("as-older", TENANT, "kf-revived", "ended", "NOW() - INTERVAL '2 minutes'");

        assertThat(aiLane()).extracting(KfAiSessionRow::getSessionId)
                .as("顾客写了新消息（段被 touch）⇒ AI 真的在接待，必须回来；否则 AI 答了话坐席也看不见")
                .containsExactly("kf-revived");
    }

    // ───────────────────────────────────── 判据 3 / 4：既有口径不许被这条新谓词吃掉

    @Test
    @DisplayName("判据 3：待接待 / 接待中的人工会话 ⇒ 仍不在 AI 段（既有口径不回归）")
    void waitingOrActiveHumanSessionStillExcluded() {
        seedRemote("kf-waiting", TENANT, 1, null, "NOW() - INTERVAL '1 minute'");
        seedHuman("as-waiting", TENANT, "kf-waiting", "waiting", null);
        seedRemote("kf-active", TENANT, 1, null, "NOW() - INTERVAL '1 minute'");
        seedHuman("as-active", TENANT, "kf-active", "active", null);

        assertThat(aiLane()).as("有人正在接手 ⇒ 由「待接待 / 接待中」表达（#9414 的既有口径）").isEmpty();
    }

    @Test
    @DisplayName("判据 4：state=4 或段已关 ⇒ 仍不在 AI 段（既有口径不回归）")
    void closedSegmentStillExcluded() {
        seedRemote("kf-state4", TENANT, 4, null, "NOW() - INTERVAL '1 minute'");
        seedRemote("kf-closed", TENANT, 1, "NOW() - INTERVAL '1 minute'", "NOW() - INTERVAL '1 minute'");

        assertThat(aiLane()).as("企微已结束 / 段已关的会话本来就不该在 AI 段（#9414/#9541）").isEmpty();
    }

    // ───────────────────────────────────── 判据 5：多段人工接待 + 租户隔离

    @Test
    @DisplayName("判据 5：同一段会话多轮人工接待 —— 只看『最后一次结束 vs 最后一次顾客消息』")
    void multipleReceptionsUseTheLatestEnd() {
        // 段：顾客 5 分钟前说过话，之后两轮人工接待都在那之后结束 ⇒ 隐蔽
        seedRemote("kf-multi-hidden", TENANT, 1, null, "NOW() - INTERVAL '5 minutes'");
        seedHuman("as-m1", TENANT, "kf-multi-hidden", "ended", "NOW() - INTERVAL '4 minutes'");
        seedHuman("as-m2", TENANT, "kf-multi-hidden", "ended", "NOW() - INTERVAL '2 minutes'");

        // 段：最近一轮结束是 10 分钟前，顾客 1 分钟前又说话了 ⇒ 显示
        seedRemote("kf-multi-visible", TENANT, 1, null, "NOW() - INTERVAL '1 minute'");
        seedHuman("as-m3", TENANT, "kf-multi-visible", "ended", "NOW() - INTERVAL '10 minutes'");
        seedHuman("as-m4", TENANT, "kf-multi-visible", "ended", "NOW() - INTERVAL '8 minutes'");

        // 干扰租户：形态与 kf-multi-hidden 完全一样，但不许影响本租户读数
        seedRemote("kf-other", OTHER_TENANT, 1, null, "NOW() - INTERVAL '5 minutes'");
        seedHuman("as-other", OTHER_TENANT, "kf-other", "ended", "NOW() - INTERVAL '4 minutes'");

        assertThat(aiLane()).extracting(KfAiSessionRow::getSessionId)
                .as("取最后一次结束时刻参与比较；别家租户的段不出现")
                .containsExactly("kf-multi-visible");
        assertThat(aiLane(OTHER_TENANT)).as("干扰租户自己看也是同样的口径").isEmpty();
    }

    @Test
    @DisplayName("判据 6：last_msg_at 为空（段建了但一条客户消息都没回过库）⇒ 不被新谓词误伤")
    void nullLastMessageIsNotHidden() {
        seedRemote("kf-null-last", TENANT, 1, null, "NULL");
        seedHuman("as-null-last", TENANT, "kf-null-last", "ended", "NOW() - INTERVAL '1 minute'");

        assertThat(aiLane()).extracting(KfAiSessionRow::getSessionId)
                .as("缺时间不等于『顾客没再说话』：拿不到真值就当可见（宁可多显示，不许静默吞掉会话）")
                .containsExactly("kf-null-last");
    }

    // ───────────────────────────────────── 判据 7：类级元守卫（矩阵逐格）

    /**
     * 「一段会话落在哪一段」是**产品口径**，不是某一条 SQL 的副产物 ⇒ 把它写成一张**穷举矩阵**：
     * 企微 state（0..4）× 段是否已关（是/否）× 人工会话形态（无 / 待接待 / 接待中 / 结束于顾客消息之前 /
     * 结束于顾客消息之后），每一格的期望都逐字列出。
     *
     * <p>它是**类级**的：以后有人改 {@code selectAiHandled} 的任一条谓词、或加了新的人工状态却没处理，
     * 都会在某一格上红 —— 而不是像实例判据那样只钉「人工接待刚结束」这一种形态。
     * 期望表本身就是口径的单一真值源（改口径 = 改这张表 + 一起改 SQL，两处不一致就红）。</p>
     */
    @Test
    @DisplayName("判据 7（类级元守卫）：state × 段关闭 × 人工会话形态 的穷举矩阵逐格钉死")
    void laneAssignmentMatrixIsExhaustive() {
        String[] humanShapes = {"none", "waiting", "active", "endedBefore", "endedAfter"};
        java.util.Set<String> expectedInAiLane = new java.util.LinkedHashSet<>();
        java.util.List<String> rows = new java.util.ArrayList<>();
        for (int state = 0; state <= 4; state++) {
            for (boolean closed : new boolean[]{false, true}) {
                for (String human : humanShapes) {
                    String kfId = "m-" + state + "-" + (closed ? "closed" : "open") + "-" + human;
                    rows.add("INSERT INTO kf_session_remote (session_id, tenant_id, open_kfid, "
                            + "external_userid, state, closed_at, last_msg_at) VALUES ('" + kfId + "', "
                            + TENANT + ", 'wk', 'wm-" + kfId + "', " + state + ", "
                            + (closed ? "NOW() - INTERVAL '1 minute'" : "NULL")
                            + ", NOW() - INTERVAL '5 minutes')");
                    switch (human) {
                        case "waiting" -> rows.add(humanRow("h-" + kfId, kfId, "waiting", null));
                        case "active" -> rows.add(humanRow("h-" + kfId, kfId, "active", null));
                        case "endedBefore" -> rows.add(humanRow("h-" + kfId, kfId, "ended",
                                "NOW() - INTERVAL '10 minutes'"));
                        case "endedAfter" -> rows.add(humanRow("h-" + kfId, kfId, "ended",
                                "NOW() - INTERVAL '1 minute'"));
                        default -> { /* 无人工会话 */ }
                    }
                    // 期望口径（与 mapper 注释同一句）：未关 ∧ state≠4 ∧ 无待接待/接待中 ∧ 不是「结束于最后顾客消息之后」
                    boolean visible = !closed && state != 4
                            && !"waiting".equals(human) && !"active".equals(human)
                            && !"endedAfter".equals(human);
                    if (visible) {
                        expectedInAiLane.add(kfId);
                    }
                }
            }
        }
        execute(String.join("; ", rows));

        java.util.Set<String> actual = new java.util.LinkedHashSet<>(
                aiLane().stream().map(KfAiSessionRow::getSessionId).toList());
        System.out.println("[READING #9730 矩阵] 格子数=" + rows.size() + " 期望在 AI 段="
                + expectedInAiLane.size() + " 实际=" + actual.size());

        assertThat(actual)
                .as("矩阵每一格都要与口径一致（改 SQL 不改这张表、或改表不改 SQL ⇒ 这里必红）")
                .containsExactlyInAnyOrderElementsOf(expectedInAiLane);
    }

    private static String humanRow(String id, String kfSessionId, String status, String endedAtSql) {
        return "INSERT INTO agent_sessions (id, tenant_id, ai_session_id, status, ended_at) VALUES ('"
                + id + "', " + TENANT + ", '" + kfSessionId + "', '" + status + "', "
                + (endedAtSql == null ? "NULL" : endedAtSql) + ")";
    }

    // ────────────────────────────────────────────── 装配 / fixture

    private static List<KfAiSessionRow> aiLane() {
        return aiLane(TENANT);
    }

    private static List<KfAiSessionRow> aiLane(Long tenantId) {
        try (SqlSession session = factory.openSession(true)) {
            return session.getMapper(KfSessionRemoteMapper.class).selectAiHandled(tenantId, 50);
        }
    }

    private static void seedRemote(String sessionId, Long tenantId, int state, String closedAtSql,
                                   String lastMsgAtSql) {
        execute("INSERT INTO kf_session_remote (session_id, tenant_id, open_kfid, external_userid, "
                + "state, closed_at, last_msg_at) VALUES ('" + sessionId + "', " + tenantId
                + ", 'wk', 'wm-" + sessionId + "', " + state + ", "
                + (closedAtSql == null ? "NULL" : closedAtSql) + ", "
                + (lastMsgAtSql == null ? "NULL" : lastMsgAtSql) + ")");
    }

    private static void seedHuman(String id, Long tenantId, String kfSessionId, String status,
                                  String endedAtSql) {
        execute("INSERT INTO agent_sessions (id, tenant_id, ai_session_id, status, ended_at) VALUES ('"
                + id + "', " + tenantId + ", '" + kfSessionId + "', '" + status + "', "
                + (endedAtSql == null ? "NULL" : endedAtSql) + ")");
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
                DROP TABLE IF EXISTS agent_sessions;
                DROP TABLE IF EXISTS kf_session_remote;
                CREATE TABLE kf_session_remote (
                    session_id VARCHAR(64) PRIMARY KEY,
                    tenant_id BIGINT NOT NULL,
                    open_kfid VARCHAR(128) NOT NULL,
                    external_userid VARCHAR(128) NOT NULL,
                    state SMALLINT NOT NULL DEFAULT 4,
                    last_msg_at TIMESTAMP WITH TIME ZONE,
                    closed_at TIMESTAMP WITH TIME ZONE
                );
                CREATE TABLE agent_sessions (
                    id VARCHAR(64) PRIMARY KEY,
                    tenant_id BIGINT NOT NULL,
                    ai_session_id VARCHAR(64),
                    status VARCHAR(16) NOT NULL,
                    ended_at TIMESTAMP WITH TIME ZONE
                );
                """;
    }
}
