package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.User;
import com.migao.admin.mapper.UserMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 操作人显示名解析（读面，issue #10742）：把单据里存的登录账号解析成员工姓名。
 *
 * <p>单据（库存流水 / 入库单 / 出库单 / 财务流水…）的 {@code operator} / {@code postedBy} /
 * {@code createdBy} 落库时存的是登录用户名 —— 可能是手机号（短信登录的管理员）或员工登录名，
 * 直接上屏是把内部账号印给商家看。员工姓名 = {@code users.nickname}（与员工列表「姓名」同源），
 * 缺失回落登录名 / 手机号。</p>
 *
 * <p>匹配键：{@code users.id} / {@code users.username} / {@code users.phone}（租户内）；
 * 解析不到（{@code system} / {@code internal-service} / 工人姓名 / 已删除账号）原样返回，
 * 不伪造也不清空。只读、不改写库里的存量值。</p>
 */
@Service
@RequiredArgsConstructor
public class OperatorNameResolver {

    private final UserMapper userMapper;

    /** 单个操作人 → 员工姓名；解析不到返回原值（含 null / 空白）。 */
    public String resolve(Long tenantId, String operator) {
        if (!StringUtils.hasText(operator)) {
            return operator;
        }
        String key = operator.trim();
        String resolved = resolveAll(tenantId, List.of(key)).get(key);
        return resolved != null ? resolved : operator;
    }

    /** 批量解析：返回「入参值 → 员工姓名」的映射（仅含命中租户内员工的值）。 */
    public Map<String, String> resolveAll(Long tenantId, Collection<String> operators) {
        if (tenantId == null || operators == null || operators.isEmpty()) {
            return new HashMap<>();
        }
        Set<String> keys = new LinkedHashSet<>();
        for (String operator : operators) {
            if (StringUtils.hasText(operator)) {
                keys.add(operator.trim());
            }
        }
        if (keys.isEmpty()) {
            return new HashMap<>();
        }
        List<User> users = userMapper.selectList(new LambdaQueryWrapper<User>()
                .eq(User::getTenantId, tenantId)
                .and(w -> w.in(User::getUsername, keys)
                        .or().in(User::getPhone, keys)
                        .or().in(User::getId, keys)));
        Map<String, String> resolved = new HashMap<>();
        for (User user : users) {
            String name = displayNameOf(user);
            if (!StringUtils.hasText(name)) {
                continue;
            }
            putIfKey(user.getUsername(), keys, resolved, name);
            putIfKey(user.getPhone(), keys, resolved, name);
            putIfKey(user.getId(), keys, resolved, name);
        }
        return resolved;
    }

    private static String displayNameOf(User user) {
        if (StringUtils.hasText(user.getNickname())) {
            return user.getNickname().trim();
        }
        if (StringUtils.hasText(user.getUsername())) {
            return user.getUsername().trim();
        }
        return StringUtils.hasText(user.getPhone()) ? user.getPhone().trim() : null;
    }

    private static void putIfKey(String candidate, Set<String> keys, Map<String, String> resolved, String name) {
        if (candidate != null && keys.contains(candidate)) {
            resolved.putIfAbsent(candidate, name);
        }
    }
}
