// case_ids: KF-016
package com.migao.admin.service.kf;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 微信客服纯文本归一（issue #9412）：顾客侧<b>不渲染 Markdown</b>，出站前必须把标记收敛掉。
 *
 * <p>夹具取自 2026-11-30 线上真实回复（顾客截图里看到的是字面 `**窗帘布帘**`）。</p>
 */
class KfPlainTextTest {

    /** 线上原样片段（只截取前几行，保留 `**` 分节 + 编号列表 + 价格）。 */
    private static final String REAL_REPLY = """
            亲，目前店里上架的有这几款，我按用途给您理一下~

            **窗帘布帘**

            1. 奶油风纯色遮光窗帘 · 桂月白露系列 —— ¥30.8/米 · 16 款低饱和配色（有货）
            2. 遮光提花布帘 —— ¥168 · 提花工艺，遮光性好（有货）

            **纱帘 / 卷帘 / 帘头**

            3. 雪纺纱帘 —— ¥88 · 轻薄透光（暂时缺货）
            """;

    @Test
    @DisplayName("真实回复：去掉 `**`，正文、编号、价格一字不动")
    void stripsBoldFromRealReply() {
        String plain = KfPlainText.toPlain(REAL_REPLY);

        assertThat(plain).doesNotContain("**");
        assertThat(plain).contains("窗帘布帘");
        assertThat(plain).contains("纱帘 / 卷帘 / 帘头");
        assertThat(plain).contains("1. 奶油风纯色遮光窗帘 · 桂月白露系列 —— ¥30.8/米");
        assertThat(plain).contains("3. 雪纺纱帘 —— ¥88 · 轻薄透光（暂时缺货）");
    }

    @Test
    @DisplayName("标题 / 无序列表 / 行内代码 / 链接 / 分隔线")
    void stripsOtherMarkers() {
        assertThat(KfPlainText.toPlain("### 标题")).isEqualTo("标题");
        assertThat(KfPlainText.toPlain("- 甲\n- 乙")).isEqualTo("· 甲\n· 乙");
        assertThat(KfPlainText.toPlain("用 `kfc…` 开头")).isEqualTo("用 kfc… 开头");
        assertThat(KfPlainText.toPlain("见[接入说明](https://x.test/a)")).isEqualTo("见接入说明（https://x.test/a）");
        assertThat(KfPlainText.toPlain("上面\n\n---\n\n下面")).isEqualTo("上面\n\n下面");
        assertThat(KfPlainText.toPlain("__粗体__")).isEqualTo("粗体");
    }

    @Test
    @DisplayName("幂等：连跑两次结果一致")
    void idempotent() {
        String once = KfPlainText.toPlain(REAL_REPLY);
        assertThat(KfPlainText.toPlain(once)).isEqualTo(once);
    }

    @Test
    @DisplayName("空值原样返回（不编造空串）")
    void nullAndEmpty() {
        assertThat(KfPlainText.toPlain(null)).isNull();
        assertThat(KfPlainText.toPlain("")).isEmpty();
    }
}
