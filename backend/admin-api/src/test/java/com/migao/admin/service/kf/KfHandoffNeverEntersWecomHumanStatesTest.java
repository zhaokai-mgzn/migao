// case_ids: KF-041
package com.migao.admin.service.kf;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 类级固化：**转人工只在我们平台发生，绝不把企微会话推向「待接入池(2)」或「由人工接待(3)」**。
 *
 * <h2>产品裁定（2026-12-01，用户）</h2>
 * 「不能遵循微信客服的转人工规则，只能由我们平台上转人工，由人来替代 AI 回复」。
 *
 * <h2>为什么必须固化</h2>
 * 企微的 {@code kf/send_msg} **只在 0/1 可用**。会话一旦到 2/3：
 * <ul>
 *   <li>我们工作台**发不出任何消息**（95018）—— 坐席的工作界面等于失效；</li>
 *   <li>顾客在微信里再也收不到我们的回复，只能等 48h 过期；</li>
 *   <li>而 2→1 企微**不允许**，没有回头路。</li>
 * </ul>
 * 也就是说：**一次"按企微规则转人工"就等于把这条会话从我们平台手里夺走**。
 * 我们的转人工是本地概念（建 {@code agent_sessions}、AI 让位），企微状态保持 1。
 *
 * <h2>唯一允许的 2→3</h2>
 * {@link KfTransferService#returnToAi} 的**恢复路径**：顾客已经被企微推进池子时，
 * 用它结束本段（{@code 2→3→4}，因为 {@code 2→4} 非法），把会话还给下一条消息。这不是转人工。
 *
 * <h2>边界</h2>
 * 静态扫描（正则 + 方法体切片），不做完整语法分析：它拦得住"直接调用"，拦不住"把目标状态
 * 藏在变量里绕过去"。后者的兜底是 code review 与本文件里点名的常量用法。
 */
class KfHandoffNeverEntersWecomHumanStatesTest {

    /** 主源码目录（测试运行目录 = `backend/admin-api`）。 */
    private static final Path KF_DIR = Path.of("src/main/java/com/migao/admin/service/kf");

    private static List<Path> kfSources() throws IOException {
        List<Path> files = new ArrayList<>();
        try (Stream<Path> stream = Files.list(KF_DIR)) {
            stream.filter(p -> p.toString().endsWith(".java")).sorted().forEach(files::add);
        }
        return files;
    }

    private static String read(Path path) throws IOException {
        return Files.readString(path, StandardCharsets.UTF_8);
    }

    /** 取某个方法体（从签名行到下一个同缩进的 `}`），找不到返回空串。 */
    private static String methodBody(String source, String signatureFragment) {
        int start = source.indexOf(signatureFragment);
        if (start < 0) {
            return "";
        }
        int depth = 0;
        int i = source.indexOf('{', start);
        if (i < 0) {
            return "";
        }
        for (int j = i; j < source.length(); j++) {
            char c = source.charAt(j);
            if (c == '{') {
                depth++;
            } else if (c == '}') {
                depth--;
                if (depth == 0) {
                    return source.substring(i, j + 1);
                }
            }
        }
        return source.substring(i);
    }

    @Test
    @DisplayName("转人工（transferToHuman）绝不调用企微状态变更 —— 否则坐席界面当场失效")
    void transferToHumanNeverTouchesWecomState() throws IOException {
        String source = read(KF_DIR.resolve("KfTransferService.java"));
        String body = methodBody(source, "public String transferToHuman(");
        assertThat(body).as("方法存在（锚点漂移会让本判据变成空断言）").isNotEmpty();
        assertThat(body)
                .as("transferToHuman 里不得出现任何 transServiceState 调用："
                        + "企微 send_msg 只在 0/1 可用，切到 2/3 会让我们工作台发不出消息（95018）"
                        + "（产品裁定 2026-12-01：转人工只在本平台发生）")
                .doesNotContain("transServiceState");
    }

    @Test
    @DisplayName("全仓没有把会话推到「待接入池(2)」的调用点")
    void noCodePushesSessionsIntoThePool() throws IOException {
        List<String> offenders = new ArrayList<>();
        for (Path file : kfSources()) {
            // ⚠️ 逐行判：`STATE_POOL` 也出现在**比较**里（`if (state == STATE_POOL)`），
            // 文件级包含判断会把恢复路径误判成违规。违规形态 = 同一行里既调状态变更、
            // 又把 2 当**目标**传进去。
            read(file).lines()
                    .filter(line -> line.contains("transServiceState"))
                    .filter(line -> line.contains("STATE_POOL") || line.matches(".*,\\s*2\\s*[,)].*"))
                    .forEach(line -> offenders.add(file.getFileName() + " :: " + line.trim()));
        }
        assertThat(offenders)
                .as("企微「待接入池」是**企微侧**的排队概念：进池后我们既发不出消息、也无法拉回 1。"
                        + "任何代码都不得把会话推进去。")
                .isEmpty();
    }

    @Test
    @DisplayName("STATE_HUMAN(3) 只允许出现在 returnToAi 的恢复路径里")
    void humanStateIsOnlyUsedForPoolRecovery() throws IOException {
        String source = read(KF_DIR.resolve("KfTransferService.java"));
        String recovery = methodBody(source, "public java.util.Map<String, Object> returnToAi(");
        assertThat(recovery).as("returnToAi 方法存在").isNotEmpty();
        assertThat(recovery)
                .as("恢复路径必须走 2→3→4（企微不允许 2→4）")
                .contains("STATE_HUMAN");

        // 除 returnToAi 之外，文件里不得再有把 STATE_HUMAN 当目标状态的调用
        String outside = source.replace(recovery, "");
        long offenders = outside.lines()
                .filter(line -> line.contains("transServiceState") && line.contains("STATE_HUMAN"))
                .count();
        assertThat(offenders)
                .as("STATE_HUMAN 只能作为**恢复**路径的目标：正常转人工一旦切到 3，"
                        + "企微侧接待人员接手，我们工作台彻底发不出消息")
                .isZero();
    }

    @Test
    @DisplayName("AI 让位靠本地人工会话判断，而不是把企微状态切走")
    void aiYieldsViaLocalHumanSessionNotWecomState() throws IOException {
        String loop = read(KF_DIR.resolve("KfAiReplyLoop.java"));
        assertThat(loop)
                .as("KfAiReplyLoop 必须依据**本地** agent_sessions（waiting/active）让位 —— "
                        + "这是「转人工只在本平台」的落点")
                .containsAnyOf("humanHandling", "waiting", "active");
    }
}
