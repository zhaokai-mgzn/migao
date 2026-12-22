// case_ids: PG-018, PG-020
package com.migao.admin.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🧱 <b>类级元守卫（issue #9826）：矩阵行 → 变体名的解析只能走共享入口
 * {@link ProductionOperationQueryService#variantNameForCell}</b>。
 *
 * <h2>为什么只修一处 = 没修</h2>
 * 缺陷本体不是「某个方法里少了一个 if」，而是<b>同一个解析写了两份</b>：
 * 读面 {@code ProductionRoutingReadService} 早已为 V102 的塌缩中性值「通用」回落布帘列
 * （issue #5008），写面 {@code ProductionOperationCommandService#matchingCells} 却直接拿
 * {@code row.getPosition()} 去查 ⇒ 命中 0 格 ⇒ 删工序摘不掉、级联删不掉，商家看到
 * 「删除之后在未分组里面」。只把 {@code matchingCells} 改一遍，下一个消费矩阵行的人
 * 照样可以再写一份「按 row.position 查」——没有任何东西会红。
 *
 * <h2>判据（每条都会红）</h2>
 * <ol>
 *   <li><b>扫描器非空跑自证</b>：现取 service 目录下的 {@code .java} 集必须非空（路径写歪 ⇒ 红，
 *       不是「0 个文件所以通过」）。</li>
 *   <li><b>共享入口必须真在</b>：{@code ProductionOperationQueryService} 里必须有
 *       {@code variantNameForCell}，且体内同时出现中性值常量与布帘列常量
 *       （删掉回落 = 退回 #9826 病根）。</li>
 *   <li><b>读面 / 写面都必须经共享入口</b>：{@code ProductionRoutingReadService} 与
 *       {@code ProductionOperationCommandService} 里不得再出现对 {@code variantNameOf} 的直接调用
 *       （矩阵行解析若另起一份 ⇒ 红）。</li>
 *   <li><b>全仓不得再有「按矩阵行的 position 直接查变体」</b>：任何
 *       {@code xxx.variantNameOf(a.getLogicalName(), a.getPosition(), …)} 形态 ⇒ 红
 *       （合成语料自证见 {@link #scannerHasDiscriminatingPower()}）。</li>
 * </ol>
 *
 * <p>⚠️ 本判据读<b>源码文本</b>（不做 AST，与 {@code ProductionOperationDeleteCasMetaGuardTest}
 * 同形态）。代价如实登记：换写法（先把 row.getPosition() 存进局部变量再传）可绕过；
 * 行为面由实例判据承担 —— {@code ProductionOperationDeleteGuardTest} 的三条 {@code #9826} 用例。</p>
 */
@DisplayName("🧱 类级元守卫（#9826）：矩阵行 → 变体名必须走共享入口")
class ProductionOperationMatrixCellVariantGuardTest {

    private static final Path SERVICE_DIR = Paths.get("src/main/java/com/migao/admin/service");
    private static final String QUERY_SERVICE = "ProductionOperationQueryService.java";
    private static final String READ_SERVICE = "ProductionRoutingReadService.java";
    private static final String COMMAND_SERVICE = "ProductionOperationCommandService.java";

    /** 现取「带修身的直接调用」：{@code xxx.variantNameOf(row.getLogicalName(), row.getPosition(), …)}。 */
    private static final Pattern DIRECT_ROW_LOOKUP = Pattern.compile(
            "\\.\\s*variantNameOf\\s*\\(\\s*[\\w.]+\\s*\\.\\s*getLogicalName\\s*\\(\\s*\\)\\s*,"
                    + "\\s*[\\w.]+\\s*\\.\\s*getPosition\\s*\\(\\s*\\)");

    /** 两个消费面里**任何**直接调用（它们只该用共享入口）。 */
    private static final Pattern ANY_DIRECT_CALL = Pattern.compile("\\bvariantNameOf\\s*\\(");

    @Test
    @DisplayName("#9826 判据 1+2：扫描器非空跑 + 共享入口存在且保留「通用 → 布帘」回落")
    void scannerIsNonVacuousAndHelperKeepsNeutralFallback() throws IOException {
        List<Path> files = serviceJavaFiles();
        assertThat(files).as("扫描器必须真的看到源码（路径写歪 ⇒ 红，不是通过）").isNotEmpty();

        String query = read(SERVICE_DIR.resolve(QUERY_SERVICE));
        assertThat(query).as("共享入口必须存在").contains("public String variantNameForCell(");
        assertThat(query).as("共享入口必须认中性值「通用」").contains("COLLAPSE_NEUTRAL_POSITION");
        assertThat(query).as("共享入口必须回落到取价同一行（布帘）").contains("COLLAPSE_PRICE_SOURCE_POSITION");
    }

    @Test
    @DisplayName("#9826 判据 3：读面 / 写面都经共享入口，不再直接调 variantNameOf")
    void readAndWriteFacesUseTheSharedEntryOnly() throws IOException {
        assertThat(ANY_DIRECT_CALL.matcher(read(SERVICE_DIR.resolve(READ_SERVICE))).find())
                .as("读面必须委托 variantNameForCell（另写一份回落 ⇒ 红）").isFalse();
        assertThat(ANY_DIRECT_CALL.matcher(read(SERVICE_DIR.resolve(COMMAND_SERVICE))).find())
                .as("写面（删工序命中格）必须经 variantNameForCell（直接传 row.getPosition() ⇒ #9826 病根）").isFalse();
    }

    @Test
    @DisplayName("#9826 判据 4：全仓不得再出现「按矩阵行 position 直接查变体」")
    void noMatrixRowLookupBypassesTheSharedEntry() throws IOException {
        List<String> offenders = serviceJavaFiles().stream()
                .filter(p -> DIRECT_ROW_LOOKUP.matcher(read(p)).find())
                .map(p -> p.getFileName().toString())
                .toList();
        assertThat(offenders)
                .as("矩阵行的「逻辑名 + 部位」必须经 variantNameForCell（「通用」不是部位，直接查必然落空）")
                .isEmpty();
    }

    @Test
    @DisplayName("#9826 判别力自证：坏形态判红、合规形态判绿（同一套判定本体）")
    void scannerHasDiscriminatingPower() {
        String bad = "query.variantNameOf(row.getLogicalName(), row.getPosition(), catalog)";
        String badMultiline = "query.variantNameOf(\n        row.getLogicalName(),\n        row.getPosition(), catalog)";
        String good = "query.variantNameForCell(row, catalog)";
        assertThat(DIRECT_ROW_LOOKUP.matcher(bad).find()).as("坏形态必须判红").isTrue();
        assertThat(DIRECT_ROW_LOOKUP.matcher(badMultiline).find()).as("跨行坏形态也必须判红").isTrue();
        assertThat(DIRECT_ROW_LOOKUP.matcher(good).find()).as("共享入口形态必须判绿").isFalse();
    }

    // ── 夹具 ──

    private static List<Path> serviceJavaFiles() throws IOException {
        try (Stream<Path> walk = Files.walk(SERVICE_DIR)) {
            return walk.filter(p -> p.toString().endsWith(".java")).toList();
        }
    }

    private static String read(Path path) {
        try {
            return Files.readString(path, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException("读不到判据对象：" + path, e);
        }
    }
}
