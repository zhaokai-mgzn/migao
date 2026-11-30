package com.migao.admin.service.kf;

import java.util.regex.Pattern;

/**
 * 微信客服文本的**纯文本归一**（issue #9412）。
 *
 * <p><b>为什么需要它</b>：企业微信客服的 {@code text} 消息<b>没有富文本渲染</b> —— 只认纯文本；
 * 而回复内核（大模型）默认爱用 Markdown 分节（{@code **窗帘布帘**} / {@code ### 标题} / {@code - 列表}）。
 * 不归一的话顾客看到的是**字面星号**（2026-11-30 线上截图实证）。</p>
 *
 * <p><b>为什么是确定性代码而不是改提示词</b>：提示词只能降低概率，模型仍可能吐出标记；
 * 这里是出站口上的**唯一收敛点**（{@link KfOutboxSender} 与欢迎语直发都过它），
 * 可单测、可红证、不依赖 LLM 行为。</p>
 *
 * <p><b>边界</b>：只去标记字符，<b>不改写句子、不截断、不动数字</b>；
 * 幂等（同一输入连跑两次结果一致）。卡片消息（{@link KfCardRenderer}）不走这条链路。</p>
 */
public final class KfPlainText {

    /** 粗体：`**x**` → `x`（循环剥，防 `***x***` 残留）。 */
    private static final Pattern BOLD = Pattern.compile("\\*\\*(.+?)\\*\\*", Pattern.DOTALL);
    /** 下划线粗体：`__x__` → `x`。 */
    private static final Pattern BOLD_UNDERSCORE = Pattern.compile("__(.+?)__", Pattern.DOTALL);
    /** 行内代码：`` `x` `` → `x`。 */
    private static final Pattern CODE = Pattern.compile("`([^`]+)`");
    /** 链接：`[文字](链接)` → `文字（链接）`。 */
    private static final Pattern LINK = Pattern.compile("\\[([^\\]]+)]\\(([^)]+)\\)");
    /** 标题前缀：`### ` → 空。 */
    private static final Pattern HEADING = Pattern.compile("(?m)^[ \\t]{0,3}#{1,6}[ \\t]+");
    /** 无序列表：`- x` / `* x` / `+ x` → `· x`。 */
    private static final Pattern BULLET = Pattern.compile("(?m)^[ \\t]*[-*+][ \\t]+");
    /** 分隔线：`---` / `***` / `___` 独占一行 → 空。 */
    private static final Pattern RULE = Pattern.compile("(?m)^[ \\t]*(?:-{3,}|\\*{3,}|_{3,})[ \\t]*$");
    /** 三个以上换行 → 一个空行。 */
    private static final Pattern BLANK_RUN = Pattern.compile("\\n{3,}");

    private KfPlainText() {
    }

    /** 把 Markdown 风格的标记收敛成微信客服能读的纯文本；`null` 原样返回。 */
    public static String toPlain(String text) {
        if (text == null || text.isEmpty()) {
            return text;
        }
        String s = text;
        // 粗体可能要剥两层（`***x***` = 粗体 + 斜体），循环到稳定
        for (int i = 0; i < 3; i++) {
            String next = BOLD.matcher(s).replaceAll("$1");
            if (next.equals(s)) {
                break;
            }
            s = next;
        }
        s = BOLD_UNDERSCORE.matcher(s).replaceAll("$1");
        s = CODE.matcher(s).replaceAll("$1");
        s = LINK.matcher(s).replaceAll("$1（$2）");
        s = HEADING.matcher(s).replaceAll("");
        s = RULE.matcher(s).replaceAll("");
        s = BULLET.matcher(s).replaceAll("· ");
        s = BLANK_RUN.matcher(s).replaceAll("\n\n");
        return s.strip();
    }
}
