// case_ids: PG-096
package com.migao.admin.worker;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 工人档案绑定的**逻辑工序集合**的存储/读侧形态（V235，issue #9822；反向 #7749 的单值口径）。
 *
 * <p>本类只钉 {@link WorkerOperations} 这一份归并实现（写侧编码 / 读侧宽容），因为它是
 * 「扫码面 / {@code /api/worker/me} / 档案视图」三处**共用**的唯一解析入口 —— 这里错，
 * 三处一起错且不会互相报红。</p>
 *
 * <p><b>每条判据都会红</b>：</p>
 * <ol>
 *   <li>空集合 ⇒ 库里 NULL（不是 {@code []}）—— 否则同一种「没有」会在一张表里长成两种形态；</li>
 *   <li>写侧保持顺序 + trim + 去空 + 去重（顺序 = 管理员勾选顺序，工人屏上「你的工序：A / B」读它）；</li>
 *   <li>读侧**坏值兜底 = 空集**（不是抛异常、也不是「全开」）：脏数据只能退回「不设工序 ⇒ 扫码后自己选」，
 *       绝不能把工人挡在活外面，更不能据此拒绝报工；</li>
 *   <li>集合判据（{@link WorkerOperations#contains}）对 null / 缺失一律 false（不看一个人的活去猜别人的）。</li>
 * </ol>
 */
@DisplayName("WorkerOperations 多道工序集合的编码 / 读侧宽容（V235 / #9822）")
class WorkerOperationsTest {

    @Test
    @DisplayName("空集合 / null ⇒ 库里 NULL（不写空 JSON 数组）")
    void emptySetIsStoredAsNull() {
        assertThat(WorkerOperations.storedJson(null)).isNull();
        assertThat(WorkerOperations.storedJson(List.of())).isNull();
    }

    @Test
    @DisplayName("写侧保持顺序：[\"韩褶\",\"打孔\"] ⇒ 逐字 JSON（顺序即工人屏上的显示顺序）")
    void storedJsonKeepsOrder() {
        assertThat(WorkerOperations.storedJson(List.of("韩褶", "打孔")))
                .isEqualTo("[\"韩褶\",\"打孔\"]");
    }

    @Test
    @DisplayName("读侧：JSON 数组 ⇒ 有序列表；trim + 丢空项 + 去重")
    void storedListNormalizes() {
        assertThat(WorkerOperations.storedList("[\" 韩褶 \",\"打孔\",\"韩褶\",\"  \"]"))
                .containsExactly("韩褶", "打孔");
    }

    @Test
    @DisplayName("🔴 读侧坏值兜底 = 空集（不是异常、不是全开）：脏数据只退回「不设工序」")
    void brokenStoredValueFallsBackToEmptySet() {
        assertThat(WorkerOperations.storedList(null)).isEmpty();
        assertThat(WorkerOperations.storedList("")).isEmpty();
        assertThat(WorkerOperations.storedList("韩褶")).isEmpty();          // 不是数组
        assertThat(WorkerOperations.storedList("{\"a\":1}")).isEmpty();     // 不是数组
        assertThat(WorkerOperations.storedList("[\"韩褶\"")).isEmpty();      // 截断
        assertThat(WorkerOperations.storedList("[]")).isEmpty();            // 空数组
    }

    @Test
    @DisplayName("集合判据：null / 空白 / 不在集合 ⇒ false（只认他真绑定的那几道）")
    void containsOnlyMatchesBoundNames() {
        List<String> bound = List.of("复烫", "打孔");

        assertThat(WorkerOperations.contains(bound, "复烫")).isTrue();
        assertThat(WorkerOperations.contains(bound, "打孔")).isTrue();
        assertThat(WorkerOperations.contains(bound, "定型")).isFalse();
        assertThat(WorkerOperations.contains(bound, null)).isFalse();
        assertThat(WorkerOperations.contains(List.of(), "复烫")).isFalse();
        assertThat(WorkerOperations.contains(null, "复烫")).isFalse();
    }

    @Test
    @DisplayName("人话拼接只有一处：A / B（报错文案与工人屏共用，不各自 join）")
    void describeJoinsWithSlash() {
        assertThat(WorkerOperations.describe(List.of("韩褶", "打孔"))).isEqualTo("韩褶 / 打孔");
        assertThat(WorkerOperations.describe(List.of())).isEmpty();
        assertThat(WorkerOperations.describe(null)).isEmpty();
    }
}
