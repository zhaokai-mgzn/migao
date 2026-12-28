// case_ids: FN-009
package com.migao.admin.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 应收对账取数口径的**类级守卫**（issue #10778）：应收/实收不得再退回「直接读订单字段」的旧形态。
 *
 * <p>旧形态把 {@code orders.actual_amount}（建单时的优惠后金额）当作实收、把优惠前的
 * {@code total_amount} 当作应收 ⇒ 优惠被算成「少收」、待付款单被当成「已对平」。
 * 单点行为由 {@link FinanceServiceTest} 钉住；本类防的是同一形态在 {@code FinanceService}
 * 其余读面（列表 / 导出 / 收支汇总待收款）被重新引入，以及真值模板与新口径重新分叉。</p>
 */
@DisplayName("#10778 类级守卫：应收对账不读订单 actual_amount 当实收、真值模板差额方向不倒退")
class FinanceReconciliationSemanticsGuardTest {

    private static final Path SERVICE_SOURCE =
            Path.of("src", "main", "java", "com", "migao", "admin", "service", "FinanceService.java");
    private static final Path FINANCE_TEMPLATE = Path.of(".github", "templates", "finance.yml");

    /** 旧病形态：从订单 actual_amount 取「实收」。 */
    static boolean readsOrderActualAmount(String source) {
        return source.contains("getActualAmount()");
    }

    /** 旧病形态：真值模板按订单 actual_amount 取实收，或把差额方向写成「实收 - 应收」。 */
    static boolean templateHasOldSemantics(String template) {
        return template.contains("实收(actualAmount)")
                || template.contains("receivedAmount - receivableAmount")
                || template.contains("差额=实收(actualAmount)-应收(totalAmount)");
    }

    @Test
    @DisplayName("FinanceService 的应收对账读面不再引用订单 actual_amount，并统一走收款流水/优惠后应收 helper")
    void financeServiceUsesReceiptFlowAndDiscountedReceivable() throws IOException {
        String source = Files.readString(SERVICE_SOURCE, StandardCharsets.UTF_8);
        assertThat(readsOrderActualAmount(source))
                .as("FinanceService 不得再把订单 actual_amount 当实收（见 #10778）")
                .isFalse();
        assertThat(source)
                .as("实收/已退唯一取数入口 = sumMoneyByOrder；应收唯一取数入口 = receivableOf")
                .contains("sumMoneyByOrder(")
                .contains("receivableOf(")
                .contains("getDiscountAmount()");
    }

    @Test
    @DisplayName("判别力自证：守卫能认出旧代码/旧模板的坏形态（不会退化成恒真）")
    void guardDetectsOldShape() {
        assertThat(readsOrderActualAmount(
                "BigDecimal received = o.getActualAmount() != null ? o.getActualAmount() : receivable;"))
                .isTrue();
        assertThat(readsOrderActualAmount("BigDecimal received = sumMoneyByOrder(id);")).isFalse();

        assertThat(templateHasOldSemantics(
                "  - [finance.reconcile] 应收对账口径：差额=实收(actualAmount)-应收(totalAmount)"))
                .isTrue();
        assertThat(templateHasOldSemantics(
                "    expect: 每条 difference = receivedAmount - receivableAmount"))
                .isTrue();
        assertThat(templateHasOldSemantics(
                "    expect: 每条 difference = receivableAmount - receivedAmount + refundAmount"))
                .isFalse();
    }

    @Test
    @DisplayName("真值模板 finance.reconcile / reviewer_asserts 与接口口径一致（优惠后应收、收款流水实收、差额方向）")
    void truthTemplateMatchesReconciliationContract() throws IOException {
        String template = Files.readString(repoRoot().resolve(FINANCE_TEMPLATE), StandardCharsets.UTF_8);
        assertThat(templateHasOldSemantics(template))
                .as("真值模板不得退回 actualAmount 取实收 / 差额方向写反的版本")
                .isFalse();
        assertThat(template).contains("实收=该订单成功收入流水合计");
        assertThat(template).contains("receivableAmount - receivedAmount + refundAmount");
    }

    /** Surefire 工作目录 = {@code backend/admin-api}，向上定位仓根。 */
    private static Path repoRoot() {
        Path root = Paths.get(System.getProperty("user.dir")).toAbsolutePath();
        while (root != null && !Files.exists(root.resolve(FINANCE_TEMPLATE))) {
            root = root.getParent();
        }
        assertThat(root).as("必须能定位仓库根（含 " + FINANCE_TEMPLATE + "）").isNotNull();
        return root;
    }
}
