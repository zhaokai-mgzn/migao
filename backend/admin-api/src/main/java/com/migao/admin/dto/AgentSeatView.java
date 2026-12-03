package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 工作台坐席视图（issue #9567）。
 *
 * <p>「坐席」= 有 {@code agent:session} 权限的登录用户，首次进入工作台时按
 * {@code (tenant_id, user_id)} 懒开通一行 {@code agent_employees}。字段刻意只给
 * 工作台需要的五项：状态要能驱动分配（在线才接单），接待量要能看到上限。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AgentSeatView {

    /** 坐席 id（= {@code agent_sessions.employee_id} 的真值）。 */
    private String id;

    /** 坐席显示名（昵称优先；没有昵称取手机号尾号）。 */
    private String name;

    /** 值班状态：online / busy / offline（只有 online 参与接单）。 */
    private String status;

    /** 当前接待中（status=active）的会话数。 */
    private Integer activeCount;

    /** 接待上限（{@code agent_employees.max_concurrent_sessions}，空值按 5）。 */
    private Integer maxConcurrent;
}