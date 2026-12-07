package com.migao.admin.service;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 管理端 AI 记忆查看 / 删除（issue #9725 F2）。
 *
 * <p>表 {@code user_memories} 由 ai-agent 写入（#2815），管理端此前**没有任何产品面**
 * （「记得住、看不见、删不掉」）。这里补管理端的读/删，租户隔离由 SQL 的 {@code tenant_id} 谓词强制；
 * 删除动作由控制器的 {@code @AuditLog} 留痕。</p>
 *
 * <p>为什么不复用 ai-agent 的 {@code UserMemoryManager}：那是 C 端顾客自助面，身份来自顾客本人；
 * 管理端要按企业 + 指定 user_id 查删，且必须写审计 —— 走 admin-api 的租户上下文更直接。</p>
 */
@Service
@RequiredArgsConstructor
public class MemoryAdminService {

    /** 单次最多返回 200 条：管理端是抽查/清删，不做全量导出。 */
    static final int MAX_ROWS = 200;

    private final JdbcTemplate jdbcTemplate;

    /**
     * 按租户 + 用户列出记忆（可按 agent 维度过滤）。
     *
     * @param userId C 端 = external_userid；B 端 = 员工用户 ID
     */
    public List<Map<String, Object>> list(long tenantId, String userId, String agentType) {
        StringBuilder sql = new StringBuilder(
                "SELECT id, user_id, agent_type, type, key, value, importance, created_at, updated_at "
                        + "FROM user_memories WHERE tenant_id = ? AND user_id = ?");
        boolean filterAgent = agentType != null && !agentType.isBlank();
        if (filterAgent) {
            sql.append(" AND agent_type = ?");
        }
        sql.append(" ORDER BY updated_at DESC LIMIT ").append(MAX_ROWS);

        Object[] args = filterAgent
                ? new Object[]{tenantId, userId, agentType}
                : new Object[]{tenantId, userId};
        return jdbcTemplate.query(sql.toString(), (rs, rowNum) -> {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", rs.getString("id"));
            row.put("userId", rs.getString("user_id"));
            row.put("agentType", rs.getString("agent_type"));
            row.put("type", rs.getString("type"));
            row.put("key", rs.getString("key"));
            row.put("value", rs.getString("value"));
            row.put("importance", rs.getBigDecimal("importance"));
            row.put("createdAt", rs.getObject("created_at"));
            row.put("updatedAt", rs.getObject("updated_at"));
            return row;
        }, args);
    }

    /** 删除单条；返回 false = 不存在或不属于本租户（不泄露跨租户存在性）。 */
    public boolean delete(long tenantId, String id) {
        Integer affected = jdbcTemplate.update(
                "DELETE FROM user_memories WHERE id = ? AND tenant_id = ?", id, tenantId);
        return affected != null && affected > 0;
    }
}
