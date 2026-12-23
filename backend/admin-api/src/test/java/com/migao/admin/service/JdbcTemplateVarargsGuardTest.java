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
 * 类级守卫：JdbcTemplate 的 varargs 调用里，数组（toArray() / new X[]{}）不得作为**多个实参之一**传入。
 *
 * <p>病根：Java 的 varargs 只在实参表里**只剩这一个**实参且它是数组时才整体展开；写成
 * {@code jdbc.query(sql, mapper, tenantId, statuses.toArray(), "米")} 会把数组当成**单个**参数，
 * {@code IN (?,?)} 的占位符实参个数对不上 / 类型不符 ⇒ PostgreSQL
 * {@code Cannot cast an instance of [Ljava.lang.Object; to type Types.ARRAY} ⇒ 端点恒 500
 * （生产 /api/admin/materials/shortage，issue #10127）。</p>
 *
 * <p>射程（照实登记）：扫描 admin-api {@code src/main/java} 下 receiver 为
 * {@code jdbc} / {@code jdbcTemplate} / {@code jdbc()} 的
 * {@code query / queryForObject / queryForList / queryForMap / update / execute} 调用；
 * 只看源码里**显式**的数组表达式（toArray() / new X[]{}）。变量名层面的 Object[] 实参（要类型推断）
 * 不在射程内 —— 那部分靠评审。注释与字符串字面量先剥掉，避免文案自喂红。</p>
 */
@DisplayName("类级守卫：JdbcTemplate varargs 调用不得把数组当成多个实参之一")
class JdbcTemplateVarargsGuardTest {

    private static final Pattern CALL = Pattern.compile(
            "\\b(?:jdbc|jdbcTemplate|jdbc\\s*\\(\\s*\\))\\s*\\.\\s*"
                    + "(query|queryForObject|queryForList|queryForMap|update|execute)\\s*\\(");
    private static final Pattern ARRAY_EXPR = Pattern.compile(
            "\\.toArray\\s*\\(|^\\s*new\\s+[\\w.]+\\s*\\[[^\\]]*\\]\\s*(?:\\{|$)");

    @Test
    @DisplayName("admin-api src/main：JdbcTemplate varargs 实参里不得出现数组整体传入")
    void noArrayAsOneOfSeveralVarargsArguments() throws IOException {
        Path root = mainJavaRoot();
        List<Path> files = new ArrayList<>();
        try (Stream<Path> walk = Files.walk(root)) {
            walk.filter(p -> p.toString().endsWith(".java")).sorted().forEach(files::add);
        }
        assertThat(files)
                .as("必须真的扫到 admin-api 源码（反空跑）")
                .hasSizeGreaterThan(100);

        List<String> violations = new ArrayList<>();
        for (Path file : files) {
            String source = Files.readString(file, StandardCharsets.UTF_8);
            for (String call : offendingCalls(source)) {
                violations.add(file.getFileName() + " → " + call);
            }
        }
        assertThat(violations)
                .as("以下 JdbcTemplate 调用把数组当成多个 varargs 实参之一 ⇒ PostgreSQL 报 "
                        + "Cannot cast an instance of [Ljava.lang.Object; to type Types.ARRAY（issue #10127）")
                .isEmpty();
    }

    @Test
    @DisplayName("判别力自证：事故形态判红；展开后的形态放行；注释 / 字符串里提及不误报")
    void ruleHasDiscriminatingPower() {
        assertThat(offendingCalls(
                "jdbc.query(sql, demandMapper, tenantId, tenantId, statuses.toArray(), COMPARABLE_UNIT);"))
                .as("事故形态（#10127 改前）必须判红")
                .hasSize(1);
        assertThat(offendingCalls(
                "jdbc.query(sql, demandMapper, args);"))
                .as("整体作为唯一 varargs 数组传入（展开形态）⇒ 放行")
                .isEmpty();
        assertThat(offendingCalls(
                "jdbc.queryForObject(sql, Integer.class, tenantId, tenantId, statuses.toArray(), COMPARABLE_UNIT);"))
                .as("queryForObject 同形态也必须判红")
                .hasSize(1);
        assertThat(offendingCalls(
                "jdbc.query(sql, mapper, tenantId, statuses.toArray());"))
                .as("数组在最后一个实参位置但前面还有 varargs 实参 ⇒ 仍判红")
                .hasSize(1);
        assertThat(offendingCalls(
                "jdbc.update(sql, tenantId, new Object[]{\"confirmed\"});"))
                .as("new Object[]{...} 作为多个实参之一 ⇒ 判红")
                .hasSize(1);
        assertThat(offendingCalls(
                "// jdbc.query(sql, mapper, tenantId, statuses.toArray(), COMPARABLE_UNIT);\n"
                        + "String note = \"jdbc.query(sql, mapper, statuses.toArray())\";"))
                .as("注释与字符串字面量里提及 ⇒ 不误报")
                .isEmpty();
    }

    // ── 规则 ────────────────────────────────────────────────────────────────

    /** 找出源码里把数组表达式放进多个 varargs 实参之一的 JdbcTemplate 调用（返回原文片段）。 */
    static List<String> offendingCalls(String source) {
        String code = stripCommentsAndStrings(source);
        List<String> out = new ArrayList<>();
        Matcher m = CALL.matcher(code);
        while (m.find()) {
            int open = code.indexOf('(', m.start());
            int close = matchingParen(code, open);
            if (close < 0) {
                continue;
            }
            List<String> args = splitTopLevel(code.substring(open + 1, close));
            int varargsStart = varargsStart(m.group(1), args);
            if (varargsStart < 0 || args.size() - varargsStart < 2) {
                continue;
            }
            boolean hasArray = args.subList(varargsStart, args.size()).stream()
                    .anyMatch(a -> ARRAY_EXPR.matcher(a).find());
            if (hasArray) {
                out.add(code.substring(m.start(), close + 1).replaceAll("\\s+", " ").trim());
            }
        }
        return out;
    }

    /** varargs 在实参表里的起始下标（-1 = 该重载没有 varargs）。 */
    private static int varargsStart(String method, List<String> args) {
        return switch (method) {
            case "query" -> args.size() > 2 ? 2 : -1;
            case "queryForObject" -> args.size() > 2 ? 2 : -1;
            case "queryForList" -> {
                if (args.size() >= 2 && args.get(1).trim().endsWith(".class")) {
                    yield args.size() > 2 ? 2 : -1;
                }
                yield args.size() > 1 ? 1 : -1;
            }
            case "queryForMap", "update", "execute" -> args.size() > 1 ? 1 : -1;
            default -> -1;
        };
    }

    private static int matchingParen(String s, int open) {
        int depth = 0;
        for (int i = open; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '(') {
                depth++;
            } else if (c == ')') {
                depth--;
                if (depth == 0) {
                    return i;
                }
            }
        }
        return -1;
    }

    private static List<String> splitTopLevel(String body) {
        List<String> args = new ArrayList<>();
        int depth = 0;
        int start = 0;
        for (int i = 0; i < body.length(); i++) {
            char c = body.charAt(i);
            if (c == '(' || c == '{' || c == '[') {
                depth++;
            } else if (c == ')' || c == '}' || c == ']') {
                depth--;
            } else if (c == ',' && depth == 0) {
                args.add(body.substring(start, i).trim());
                start = i + 1;
            }
        }
        String last = body.substring(start).trim();
        if (!last.isEmpty() || !args.isEmpty()) {
            args.add(last);
        }
        return args;
    }

    /** 剥掉注释与字符串字面量（保留引号占位），避免文案 / SQL 串被当代码扫。 */
    static String stripCommentsAndStrings(String source) {
        StringBuilder out = new StringBuilder(source.length());
        int i = 0;
        int n = source.length();
        while (i < n) {
            char c = source.charAt(i);
            if (c == '/' && i + 1 < n && source.charAt(i + 1) == '/') {
                while (i < n && source.charAt(i) != '\n') {
                    i++;
                }
            } else if (c == '/' && i + 1 < n && source.charAt(i + 1) == '*') {
                i += 2;
                while (i + 1 < n && !(source.charAt(i) == '*' && source.charAt(i + 1) == '/')) {
                    i++;
                }
                i = Math.min(n, i + 2);
            } else if (c == '"' || c == '\'') {
                char quote = c;
                out.append(quote);
                i++;
                while (i < n) {
                    char d = source.charAt(i++);
                    if (d == '\\' && i < n) {
                        i++;
                    } else if (d == quote) {
                        break;
                    }
                }
                out.append(quote);
            } else {
                out.append(c);
                i++;
            }
        }
        return out.toString();
    }

    private static Path mainJavaRoot() {
        Path root = Path.of("src/main/java");
        return Files.isDirectory(root) ? root : Path.of("backend/admin-api/src/main/java");
    }
}
