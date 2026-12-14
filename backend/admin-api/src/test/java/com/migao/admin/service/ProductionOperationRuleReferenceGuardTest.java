// case_ids: PG-020, PG-035
package com.migao.admin.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🧱 <b>类级元守卫（issue #9847）：删除工序的「活跃规则引用」判定与一键清理只能有一份</b>。
 *
 * <h2>为什么只修一处 = 没修</h2>
 * 缺陷本体不是「少删了一条规则」，而是<b>规则引用判定（operation / after_operation）在删除入口之间
 * 各写了一份</b>：两参删除仍用严格护栏、一键删除要在同一事务里自动清理引用规则 —— 若有人再写一份
 * 「只查 operation」「换个循环读 routeRules」的判定，就会出现「一个入口拦得对、另一个入口删不干净 /
 * 误删无关规则」的两把尺，而没有任何行为断言会先红。
 *
 * <h2>判据（每条都会红）</h2>
 * <ol>
 *   <li><b>扫描器非空跑自证</b>：判据对象必须存在且非空（路径写歪 ⇒ 红，不是「0 个文件所以通过」）。</li>
 *   <li><b>规则只允许从共享入口读一次</b>：{@code ProductionOperationCommandService} 里对
 *       {@code productionOperationQueryService.routeRules(...)} 的调用必须恰好 1 处 = {@code referencingRules}；
 *       别处再写一份引用判定 ⇒ 红。</li>
 *   <li><b>共享判定同时看目标工序与锚点</b>：{@code referencingRules} 必须同时用
 *       {@code hitsOperation(rule.getOperation(), …)} 与 {@code hitsOperation(rule.getAfterOperation(), …)}
 *       （少一条 ⇒ 悬空规则 / 漏删）。</li>
 *   <li><b>一键删除必须调用共享清理</b>：{@code deleteDetaching} 必须取 {@code referencingRules(...)}
 *       并用 {@code productionRouteRuleMapper.markDeletedByIdAndTenant(...)} 软删（只判不删 = 改前病根）。</li>
 *   <li><b>判别力自证</b>：在合成语料上注入第二处循环 / 去掉锚点判定 / 只判不删 ⇒ 同一套判定各自判红。</li>
 * </ol>
 *
 * <p>⚠️ 本判据读<b>源码文本</b>（不做 AST，与 {@code ProductionOperationDeleteCasMetaGuardTest} /
 * {@code ProductionOperationMatrixCellVariantGuardTest} 同形态）。行为面由
 * {@code ProductionOperationDeleteGuardTest} 的 {@code #9847} 用例承担。</p>
 */
@DisplayName("🧱 类级元守卫（#9847）：规则引用共用判定 + 一键删除自动清理")
class ProductionOperationRuleReferenceGuardTest {

    private static final Path COMMAND_SERVICE = Paths.get(
            "src/main/java/com/migao/admin/service/ProductionOperationCommandService.java");

    private static final Pattern ROUTE_RULES_LOOP = Pattern.compile(
            "productionOperationQueryService\\s*\\.\\s*routeRules\\s*\\(");

    @Test
    @DisplayName("#9847 判据 1+2：扫描器非空跑 + 规则只从共享入口读一次")
    void ruleReferencesAreReadOnlyFromTheSharedEntry() throws IOException {
        String source = read();
        assertThat(source).as("判据对象必须存在且非空（路径写歪 ⇒ 红，不是通过）")
                .contains("class ProductionOperationCommandService");
        assertThat(count(source, ROUTE_RULES_LOOP))
                .as("活跃规则只允许在 referencingRules 里读一次（别处再写一份判定 ⇒ 两把尺）")
                .isEqualTo(1);
    }

    @Test
    @DisplayName("#9847 判据 3：共享判定同时看目标工序与锚点")
    void referencingRulesChecksTargetAndAnchor() throws IOException {
        String body = methodBody(read(), "private List<ProductionRouteRule> referencingRules(");
        assertThat(checksTargetAndAnchor(body))
                .as("必须同时命中 operation 与 after_operation（少一条 ⇒ 悬空规则 / 漏删）")
                .isTrue();
    }

    @Test
    @DisplayName("#9847 判据 4：一键删除必须取共享规则集并软删它们")
    void oneClickDeleteUsesTheSharedCleanup() throws IOException {
        String body = methodBody(read(), "public Map<String, Object> deleteDetaching(");
        assertThat(body)
                .as("一键删除必须按共享判据取引用规则")
                .contains("referencingRules(tenantId, logicalName, variantName)");
        assertThat(body)
                .as("一键删除必须在同一事务里软删引用规则（只判不删 ⇒ 改前病根）")
                .contains("productionRouteRuleMapper.markDeletedByIdAndTenant(");
    }

    @Test
    @DisplayName("#9847 判别力自证：第二处循环 / 去掉锚点 / 只判不删 均判红")
    void scannerHasDiscriminatingPower() {
        String goodLoop = "for (ProductionRouteRule rule : productionOperationQueryService.routeRules(tenantId)) {}";
        String secondLoop = goodLoop + "\nfor (ProductionRouteRule r : productionOperationQueryService.routeRules(tenantId)) {}";
        assertThat(count(goodLoop, ROUTE_RULES_LOOP)).isEqualTo(1);
        assertThat(count(secondLoop, ROUTE_RULES_LOOP)).as("第二处循环必须被计数出来").isEqualTo(2);

        String targetOnly = "hitsOperation(rule.getOperation(), logicalName, variantName)";
        String targetAndAnchor = targetOnly
                + "\n&& hitsOperation(rule.getAfterOperation(), logicalName, variantName)";
        assertThat(checksTargetAndAnchor(targetOnly)).as("只查目标工序必须判红").isFalse();
        assertThat(checksTargetAndAnchor(targetAndAnchor)).as("目标 + 锚点都查必须判绿").isTrue();

        String judgeOnly = "List<ProductionRouteRule> rulesToDelete = referencingRules(tenantId, logicalName, variantName);";
        String judgeAndDelete = judgeOnly
                + "\ndeletedRules += productionRouteRuleMapper.markDeletedByIdAndTenant(rule.getId(), tenantId);";
        assertThat(judgeAndDelete).contains("productionRouteRuleMapper.markDeletedByIdAndTenant(");
        assertThat(judgeOnly).doesNotContain("productionRouteRuleMapper.markDeletedByIdAndTenant(");
    }

    // ── 夹具 / 判定本体 ──

    private static String read() throws IOException {
        return Files.readString(COMMAND_SERVICE, StandardCharsets.UTF_8);
    }

    private static boolean checksTargetAndAnchor(String body) {
        return body.contains("hitsOperation(rule.getOperation()")
                && body.contains("hitsOperation(rule.getAfterOperation()");
    }

    private static int count(String source, Pattern pattern) {
        Matcher matcher = pattern.matcher(source);
        int n = 0;
        while (matcher.find()) {
            n++;
        }
        return n;
    }

    /** 从签名锚点取到方法体的配对 `{…}`（跨行/嵌套花括号都按深度计）。 */
    private static String methodBody(String source, String signature) {
        int start = source.indexOf(signature);
        assertThat(start).as("找不到方法签名：" + signature).isGreaterThanOrEqualTo(0);
        int brace = source.indexOf('{', start);
        int depth = 0;
        for (int i = brace; i < source.length(); i++) {
            char c = source.charAt(i);
            if (c == '{') {
                depth++;
            } else if (c == '}') {
                depth--;
                if (depth == 0) {
                    return source.substring(brace, i + 1);
                }
            }
        }
        throw new IllegalStateException("方法体未闭合：" + signature);
    }
}
