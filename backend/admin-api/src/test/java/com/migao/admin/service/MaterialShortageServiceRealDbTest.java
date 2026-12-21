// case_ids: DA-022
package com.migao.admin.service;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.MaterialShortageViews.MaterialShortageRow;
import com.migao.admin.dto.MaterialShortageViews.MaterialShortageView;
import com.migao.admin.time.BusinessClock;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;

import javax.sql.DataSource;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.sql.Connection;
import java.sql.Statement;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 真库判据：用料缺口视图的取数面在**真 PostgreSQL** 上能跑通（issue #10151）。
 *
 * <p>修复前：{@code COUNT(*)} / {@code COUNT(DISTINCT …)} 是 bigint，JDBC {@code getObject}
 * 返回 {@code java.lang.Long}，RowMapper 里 {@code (Integer) rs.getObject(...)} 抛
 * {@code ClassCastException} ⇒ 端点恒 500；Mockito 单测绕开了 RowMapper，所以 CI 绿而线上 500。</p>
 *
 * <p>缺 PG 二进制 ⇒ {@link PgCluster#startOrAbort()}：CI（{@code MIGAO_REQUIRE_REALDB=1}）判红，
 * 本机未设标记 ⇒ 显式 skip（「没跑」长得像「没跑」，不是通过）。</p>
 */
@DisplayName("真库：用料缺口视图取数面（PG bigint COUNT 经 RowMapper 不再 ClassCastException，issue #10151）")
class MaterialShortageServiceRealDbTest {

    private static final long TENANT = 10151L;
    private static PgCluster cluster;
    private static MaterialShortageService service;

    @BeforeAll
    static void startRealPostgresAndFixtures() throws Exception {
        cluster = PgCluster.startOrAbort();
        DataSource dataSource = cluster.dataSource();
        try (Connection conn = dataSource.getConnection(); Statement st = conn.createStatement()) {
            st.execute(schemaSql());
            st.execute("INSERT INTO tenants (id, name, code) OVERRIDING SYSTEM VALUE VALUES ("
                    + TENANT + ", 'acc-10151', 'acc-10151')");
            st.execute("INSERT INTO products (id, tenant_id, name, unit) VALUES ('acc-10151-p1', "
                    + TENANT + ", '布艺遮光帘-缺口', '米')");
            st.execute("INSERT INTO product_skus (id, tenant_id, product_id, door_width, price, stock,"
                    + " sku_code) OVERRIDING SYSTEM VALUE VALUES (10151, " + TENANT
                    + ", 'acc-10151-p1', '2.8米', 100, 5, 'SKU-10151')");
            st.execute("INSERT INTO orders (id, tenant_id, order_no, customer_name, status,"
                    + " required_delivery_date) VALUES ('acc-10151-o1', " + TENANT
                    + ", 'ORD-10151', '验收客户', 'confirmed', DATE '2026-12-30')");
            st.execute("INSERT INTO order_items (id, tenant_id, order_id, product_id, quantity,"
                    + " unit_price) VALUES ('acc-10151-i1', " + TENANT
                    + ", 'acc-10151-o1', 'acc-10151-p1', 10, 100)");
            // 历史深度查询：有 reason='order' 的台账行 ⇒ active_weeks 走 COUNT(DISTINCT …)（bigint）
            st.execute("INSERT INTO stock_ledger_entries (id, tenant_id, product_id, delta, before_qty,"
                    + " after_qty, reason, operator) OVERRIDING SYSTEM VALUE VALUES (10151, " + TENANT
                    + ", 'acc-10151-p1', 5, 0, 5, 'order', 'acc-10151')");
        }
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        service = new MaterialShortageService(new ObjectProvider<>() {
            @Override
            public JdbcTemplate getObject() {
                return jdbc;
            }

            @Override
            public JdbcTemplate getObject(Object... args) {
                return jdbc;
            }
        }, new BusinessClock(Clock.fixed(Instant.parse("2026-12-19T00:00:00Z"), ZoneOffset.UTC)));
    }

    @AfterAll
    static void stopRealPostgres() {
        if (cluster != null) {
            cluster.stop();
        }
    }

    @AfterEach
    void clearTenant() {
        TenantContext.clear();
    }

    @Test
    @DisplayName("有需求/供给/台账行：shortage() 正常返回（修复前 (Integer) 强转 Long ⇒ ClassCastException）")
    void shortageReadsRealPgRows() {
        TenantContext.setTenantId(TENANT);
        MaterialShortageView view = service.shortage(null, null, "2026-12-19");

        assertThat(view.rowsTotal()).isEqualTo(1);
        assertThat(view.rows()).hasSize(1);
        MaterialShortageRow row = view.rows().get(0);
        assertThat(row.productId()).isEqualTo("acc-10151-p1");
        assertThat(row.demandQty()).isEqualByComparingTo(new BigDecimal("10"));
        assertThat(row.demandLines()).isEqualTo(1);
        assertThat(row.orderCount()).isEqualTo(1);
        assertThat(row.stockMeters()).isEqualByComparingTo(new BigDecimal("5"));
        assertThat(view.historyDepth().activeWeeks()).isEqualTo(1);
    }

    /** bootstrap 终态 schema（**不手抄列清单** ⇒ 列名 / 约束漂移会被抓）。 */
    private static String schemaSql() throws IOException {
        Path root = Paths.get(System.getProperty("user.dir")).toAbsolutePath();
        while (root != null && !Files.exists(root.resolve(
                "backend/admin-api/src/main/resources/db/init/schema.sql"))) {
            root = root.getParent();
        }
        assertThat(root).as("必须能定位 backend/admin-api/src/main/resources/db/init/schema.sql").isNotNull();
        return Files.readString(root.resolve("backend/admin-api/src/main/resources/db/init/schema.sql"));
    }
}
