// case_ids: DA-022
package com.migao.admin.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 类级守卫：JDBC {@code ResultSet.getObject(...)} 不得直接强转 Integer / Long / Short / Byte。
 *
 * <p>病根：PostgreSQL 的 {@code COUNT(*)} / {@code COUNT(DISTINCT …)} 返回 bigint，
 * {@code rs.getObject(...)} 是 {@code java.lang.Long}；写成 {@code (Integer) rs.getObject("c")}
 * 会抛 {@code ClassCastException} ⇒ 端点恒 500（用料缺口视图，issue #10151）。
 * 取整型计数用 {@code rs.getInt(...)}（JDBC 负责 bigint → int），别用「取 Object 再强转」。</p>
 *
 * <p>射程（照实登记）：扫描 admin-api {@code src/main/java} 下形如
 * {@code (Integer|Long|Short|Byte) <expr>.getObject(...)} 的强转；只看显式强转，
 * 经变量中转（先赋 Object 再强转）不在射程内。注释 / 字符串先剥掉，避免文案自喂红。</p>
 */
@DisplayName("类级守卫：ResultSet.getObject 的整型强转（PG bigint 是 Long）")
class ResultSetNumericCastGuardTest {

    private static final Pattern CAST = Pattern.compile(
            "\\(\\s*(?:Integer|Long|Short|Byte)\\s*\\)\\s*[A-Za-z_][\\w.]*\\s*\\.\\s*getObject\\s*\\(");

    @Test
    @DisplayName("admin-api src/main：不得出现 (Integer|Long|Short|Byte) <x>.getObject(...)")
    void noNumericCastOfGetObjectInMain() throws IOException {
        List<Path> files = new ArrayList<>();
        try (Stream<Path> walk = Files.walk(mainJavaRoot())) {
            walk.filter(p -> p.toString().endsWith(".java")).sorted().forEach(files::add);
        }
        assertThat(files).as("必须真的扫到 admin-api 源码（反空跑）").hasSizeGreaterThan(100);

        List<String> violations = new ArrayList<>();
        for (Path file : files) {
            String source = Files.readString(file, StandardCharsets.UTF_8);
            for (String hit : offendingCasts(source)) {
                violations.add(file.getFileName() + " → " + hit);
            }
        }
        assertThat(violations)
                .as("PG bigint 的 getObject 返回 Long，强转 Integer 会 ClassCastException（issue #10151）；"
                        + "改用 rs.getInt(...)")
                .isEmpty();
    }

    @Test
    @DisplayName("判别力自证：事故形态判红；rs.getInt 放行；注释 / 字符串里提及不误报")
    void ruleHasDiscriminatingPower() {
        assertThat(offendingCasts(
                "new DemandRow(rs.getString(\"p\"), (Integer) rs.getObject(\"demand_lines\"));"))
                .as("事故形态（#10151 改前）必须判红")
                .hasSize(1);
        assertThat(offendingCasts("new DemandRow(rs.getString(\"p\"), rs.getInt(\"demand_lines\"));"))
                .as("rs.getInt 读 COUNT ⇒ 放行")
                .isEmpty();
        assertThat(offendingCasts("// (Integer) rs.getObject(\"x\");\nString s = \"(Integer) rs.getObject(\\\"x\\\")\";"))
                .as("注释与字符串字面量里提及 ⇒ 不误报")
                .isEmpty();
    }

    static List<String> offendingCasts(String source) {
        String code = JdbcTemplateVarargsGuardTest.stripCommentsAndStrings(source);
        List<String> out = new ArrayList<>();
        Matcher m = CAST.matcher(code);
        while (m.find()) {
            out.add(m.group().trim());
        }
        return out;
    }

    private static Path mainJavaRoot() {
        Path root = Path.of("src/main/java");
        return Files.isDirectory(root) ? root : Path.of("backend/admin-api/src/main/java");
    }
}
