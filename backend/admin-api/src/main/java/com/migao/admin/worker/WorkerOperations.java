package com.migao.admin.worker;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;

/**
 * 工人档案绑定的**逻辑工序集合**的读侧归并与存储形态 —— 全仓唯一一份（V235，issue #9822）。
 *
 * <h3>为什么需要它</h3>
 * <p>改前是单值列 {@code users.worker_operation}（V195 / issue #7749「一个工人对应一个工序」）。
 * 多值口径（2026-12-14 用户逐字「工人档案中允许设置多个工序，这个现在落地」）落在
 * {@code users.worker_operations}（JSONB），本类是**唯一**的解析/编码实现：</p>
 * <ul>
 *   <li>写侧（{@code WorkerAdminService}）→ {@link #storedJson(List)}（空集 = 库里 NULL）；</li>
 *   <li>读侧（扫码面 / {@code /api/worker/me} / 档案视图）→ {@link #storedList(String)}。</li>
 * </ul>
 * <p>JSON 编解码复用 {@link WorkerPages} 的极简实现（同类数据形态，避免两处手写 JSON 迟早漂移）。</p>
 *
 * <h3>读侧宽容（fail-open 到「不设工序」，与 V195 的读侧口径一致）</h3>
 * <p>坏值（不是数组 / 截断 / 非字符串元素）⇒ 空列表 = **不设工序** ⇒ 调用方保持改前的
 * 「系统推断 + 工序选择器」行为。绝不因为存储脏值把工人挡在活外面，也绝不据此拒绝报工。</p>
 *
 * <h3>顺序</h3>
 * <p>数组顺序 = 管理员勾选的顺序（展示用「你的工序：A / B」、下拉候选顺序都取它），
 * 所以用 {@link ArrayList} 而不是 {@code Set}。</p>
 */
public final class WorkerOperations {

    /**
     * 一个工人最多绑定的工序数（issue #9822）。
     *
     * <p>取值理由：车间工人实际跨 1~3 道（与岗位默认菜单「最多 3 项」同量级），
     * 10 是**防呆上限**而不是业务期望值 —— 再多就不可能靠肉眼在车间屏上选对，
     * 且写面 422 会给出可行动文案（不是静默截断）。</p>
     */
    public static final int MAX_OPERATIONS = 10;

    private WorkerOperations() {
    }

    /**
     * 写侧存储形态：有序去重后的列表 → JSON 文本；**空集 ⇒ {@code null}**（= 不设工序）。
     *
     * <p>空集落 NULL 而不是 {@code []}：读侧把两者都读成「不设工序」，但 NULL 与存量行、
     * 与 {@code worker_pages} 的「未收窄」形态一致，避免同一种「没有」在库里长成两种样子。</p>
     */
    public static String storedJson(List<String> operations) {
        return operations == null || operations.isEmpty() ? null : WorkerPages.toJson(operations);
    }

    /**
     * 库里的原样 JSON 文本 → 有序列表（trim、去空、去重；坏值 ⇒ 空列表）。
     *
     * @return 永不为 {@code null}（未绑定 / 脏值 ⇒ 空列表），调用方只判 {@code isEmpty()}
     */
    public static List<String> storedList(String storedJson) {
        List<String> parsed = WorkerPages.parseJsonArray(storedJson);
        if (parsed == null) {
            return List.of();
        }
        LinkedHashSet<String> normalized = new LinkedHashSet<>();
        for (String raw : parsed) {
            String name = raw == null ? "" : raw.trim();
            if (!name.isEmpty()) {
                normalized.add(name);
            }
        }
        return List.copyOf(normalized);
    }

    /** 集合判据（读面过滤用）：{@code worker_operations} 里有没有这道逻辑工序。 */
    public static boolean contains(List<String> operations, String logicalName) {
        return operations != null && logicalName != null && operations.contains(logicalName);
    }

    /** 人话拼接（工人端「你的工序：A / B」、报错文案共用的唯一一处）。 */
    public static String describe(List<String> operations) {
        return operations == null ? "" : String.join(" / ", operations);
    }
}
