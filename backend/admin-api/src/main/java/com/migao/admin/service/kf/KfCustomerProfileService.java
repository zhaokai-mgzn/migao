package com.migao.admin.service.kf;

import com.migao.admin.dto.AgentSessionDetailResponse;
import com.migao.admin.dto.AgentSessionListResponse;
import com.migao.admin.dto.kf.KfAiSessionRow;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.mapper.KfChannelMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 微信顾客昵称 / 头像（issue #9574，P1「顾客是谁」）。
 *
 * <p>微信客服只给 {@code external_userid}（会话表里也没有昵称），坐席看到的只能是
 * 「微信顾客 · 尾号」。企微 {@code /cgi-bin/kf/customer/batchget} 能补 {@code nickname} /
 * {@code avatar} —— 注意它**不返回手机号**：手机号仍只能来自本平台已知客户（CRM），
 * 拿不到就如实显示「未留」，不伪造。</p>
 *
 * <p>口径：只补空缺（CRM 真名优先，绝不覆盖）；按 {@code open_kfid} 分组、每批 ≤100；
 * 进程内缓存 10 分钟；任一渠道失败只记日志 —— 列表可用性优先于装饰。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfCustomerProfileService {

    /** 企微 batchget 单次上限。 */
    static final int CHUNK_SIZE = 100;
    /** 昵称/头像缓存时长：顾客改昵称不频繁，10 分钟足够，且避免列表 5s 轮询打爆企微配额。 */
    static final long CACHE_TTL_MILLIS = 10 * 60 * 1000L;
    /** 缓存上限：超过就整体清空（单店量级，不做 LRU）。 */
    static final int CACHE_MAX = 5000;

    private final KfChannelMapper channelMapper;
    private final KfAccessTokenService tokenService;
    private final WechatKfClient client;
    private final ConcurrentHashMap<String, Cached> cache = new ConcurrentHashMap<>();

    /** 一条待补的顾客引用。 */
    public record Ref(String openKfid, String externalUserid) {
    }

    /** 昵称/头像（都可能为 null：企微对部分访客不返回）。 */
    public record Profile(String nickname, String avatar) {
    }

    private record Cached(Profile profile, long expiresAtMillis) {
    }

    /** 列表：给 customerName 为空的 KF 行补企微昵称。 */
    public void decorateNames(List<AgentSessionListResponse> rows) {
        if (rows == null || rows.isEmpty()) {
            return;
        }
        Map<String, Ref> wanted = new LinkedHashMap<>();
        for (AgentSessionListResponse row : rows) {
            if (needsName(row.getCustomerName(), row.getOpenKfid(), row.getExternalUserid())) {
                wanted.put(key(row.getOpenKfid(), row.getExternalUserid()),
                        new Ref(row.getOpenKfid(), row.getExternalUserid()));
            }
        }
        if (wanted.isEmpty()) {
            return;
        }
        Map<String, Profile> profiles = resolve(wanted.values());
        for (AgentSessionListResponse row : rows) {
            if (!needsName(row.getCustomerName(), row.getOpenKfid(), row.getExternalUserid())) {
                continue;
            }
            Profile profile = profiles.get(key(row.getOpenKfid(), row.getExternalUserid()));
            if (profile != null && StringUtils.hasText(profile.nickname())) {
                row.setCustomerName(profile.nickname());
            }
        }
    }

    /** 详情：补昵称与头像（头像只在为空时补）。 */
    public void decorateDetail(AgentSessionDetailResponse detail) {
        if (detail == null
                || !StringUtils.hasText(detail.getExternalUserid())
                || !StringUtils.hasText(detail.getOpenKfid())) {
            return;
        }
        boolean needName = !StringUtils.hasText(detail.getCustomerName());
        boolean needAvatar = !StringUtils.hasText(detail.getCustomerAvatarUrl());
        if (!needName && !needAvatar) {
            return;
        }
        Profile profile = resolve(List.of(new Ref(detail.getOpenKfid(), detail.getExternalUserid())))
                .get(key(detail.getOpenKfid(), detail.getExternalUserid()));
        if (profile == null) {
            return;
        }
        if (needName && StringUtils.hasText(profile.nickname())) {
            detail.setCustomerName(profile.nickname());
        }
        if (needAvatar && StringUtils.hasText(profile.avatar())) {
            detail.setCustomerAvatarUrl(profile.avatar());
        }
    }

    /** AI 段行：补企微昵称（前端优先用它，拿不到回落尾号）。 */
    public void decorateAiRows(List<KfAiSessionRow> rows) {
        if (rows == null || rows.isEmpty()) {
            return;
        }
        Map<String, Ref> wanted = new LinkedHashMap<>();
        for (KfAiSessionRow row : rows) {
            if (needsName(row.getExternalName(), row.getOpenKfid(), row.getExternalUserid())) {
                wanted.put(key(row.getOpenKfid(), row.getExternalUserid()),
                        new Ref(row.getOpenKfid(), row.getExternalUserid()));
            }
        }
        if (wanted.isEmpty()) {
            return;
        }
        Map<String, Profile> profiles = resolve(wanted.values());
        for (KfAiSessionRow row : rows) {
            if (!needsName(row.getExternalName(), row.getOpenKfid(), row.getExternalUserid())) {
                continue;
            }
            Profile profile = profiles.get(key(row.getOpenKfid(), row.getExternalUserid()));
            if (profile != null && StringUtils.hasText(profile.nickname())) {
                row.setExternalName(profile.nickname());
            }
        }
    }

    /**
     * 缓存优先，缺失的按 {@code open_kfid} 分组批量拉；失败只记日志（返回已拿到的部分）。
     *
     * <p>包可见是为了单测能直接验缓存命中/失败降级，不经过 DTO。</p>
     */
    Map<String, Profile> resolve(Collection<Ref> refs) {
        Map<String, Profile> out = new HashMap<>();
        Map<String, List<String>> byOpenKfid = new LinkedHashMap<>();
        long now = System.currentTimeMillis();
        for (Ref ref : refs) {
            String key = key(ref.openKfid(), ref.externalUserid());
            Cached cached = cache.get(key);
            if (cached != null && cached.expiresAtMillis() > now) {
                out.put(key, cached.profile());
                continue;
            }
            byOpenKfid.computeIfAbsent(ref.openKfid(), ignored -> new ArrayList<>())
                    .add(ref.externalUserid());
        }
        for (Map.Entry<String, List<String>> entry : byOpenKfid.entrySet()) {
            KfChannel channel = channelMapper.selectByOpenKfid(entry.getKey());
            if (channel == null) {
                log.debug("[kf-name] 未知客服账号 open_kfid={}，跳过昵称拉取", entry.getKey());
                continue;
            }
            String token;
            try {
                token = tokenService.token(channel);
            } catch (RuntimeException e) {
                log.warn("[kf-name] 取 access_token 失败 open_kfid={}: {}", entry.getKey(), e.getMessage());
                continue;
            }
            if (!StringUtils.hasText(token)) {
                continue;
            }
            List<String> ids = entry.getValue();
            for (int i = 0; i < ids.size(); i += CHUNK_SIZE) {
                List<String> chunk = ids.subList(i, Math.min(i + CHUNK_SIZE, ids.size()));
                try {
                    Map<String, WechatKfClient.KfCustomer> found = client.batchGetCustomers(token, chunk);
                    for (String externalUserid : chunk) {
                        WechatKfClient.KfCustomer customer = found.get(externalUserid);
                        Profile profile = customer == null
                                ? new Profile(null, null)
                                : new Profile(customer.nickname(), customer.avatar());
                        String key = key(entry.getKey(), externalUserid);
                        cache.put(key, new Cached(profile, System.currentTimeMillis() + CACHE_TTL_MILLIS));
                        out.put(key, profile);
                    }
                } catch (RuntimeException e) {
                    // 企微抖动/配额/错码：不把列表打成 500，也不缓存失败结果
                    log.warn("[kf-name] 拉取顾客昵称失败 open_kfid={}: {}", entry.getKey(), e.getMessage());
                }
            }
        }
        if (cache.size() > CACHE_MAX) {
            cache.clear();
        }
        return out;
    }

    private static boolean needsName(String name, String openKfid, String externalUserid) {
        return !StringUtils.hasText(name)
                && StringUtils.hasText(openKfid)
                && StringUtils.hasText(externalUserid);
    }

    private static String key(String openKfid, String externalUserid) {
        return openKfid + "|" + externalUserid;
    }
}
