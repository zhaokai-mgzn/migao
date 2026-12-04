package com.migao.admin.service.kf;

import com.migao.admin.entity.KfChannel;
import com.migao.admin.mapper.KfChannelMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * 渠道凭证低频复核（issue #9578）。
 *
 * <p><b>为什么需要它</b>：{@code expired} 此前有定义、有文案，但**全仓没有一个写入方** ——
 * Secret 被管理员重置 / 应用被停用 / 客服权限被收回之后，渠道仍是 {@code active}：接入页显示
 * 「已接通」，顾客消息不发也不回，运营能看到的只有某条 outbox 的 {@code fail_type=40001}。
 * 自建应用模式下「重置 Secret」是商户唯一的撤销授权手段 ⇒ 这个状态**必然发生**。</p>
 *
 * <p><b>为什么是低频（默认 10 分钟）且不动配置面</b>：凭证失效来自人工动作（换管理员 / 轮换密钥），
 * 不需要秒级发现；每次复核 = 一次 gettoken 出站。复用 {@code kfScheduler} 池，不新增调度器，
 * 间隔只作为 {@code @Scheduled} 的内联默认值（不新增配置文件项）。</p>
 *
 * <p><b>复核必须绕 token 缓存</b>：缓存命中时 {@code token()} 不出站 ⇒ 发现不了「secret 已被重置」，
 * 所以走 {@link KfAccessTokenService#refresh(KfChannel)}。</p>
 */
@Slf4j
@Component
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfChannelHealthCheck {

    private final KfChannelMapper channelMapper;
    private final KfAccessTokenService tokenService;

    public KfChannelHealthCheck(KfChannelMapper channelMapper, KfAccessTokenService tokenService) {
        this.channelMapper = channelMapper;
        this.tokenService = tokenService;
    }

    @Scheduled(fixedDelayString = "${wechat.kf.recheck-interval-ms:600000}", scheduler = "kfScheduler")
    public void poll() {
        try {
            int expired = recheckOnce();
            if (expired > 0) {
                log.warn("[kf-recheck] 本轮把 {} 个渠道置为 expired", expired);
            }
        } catch (Exception e) {
            log.error("[kf-recheck] 复核失败（下一轮再试）", e);
        }
    }

    /**
     * 可测入口：复核所有 active 渠道的凭证。
     *
     * @return 本轮真正从 active 翻到 expired 的渠道数
     */
    public int recheckOnce() {
        List<KfChannel> channels = channelMapper.selectActiveForRecheck();
        int expired = 0;
        for (KfChannel channel : channels) {
            try {
                tokenService.refresh(channel);
            } catch (KfApiException e) {
                if (!e.isCredentialFailure()) {
                    // 业务错（45009 频率超限 / 权限不足…）：凭证没坏 ⇒ **不动状态**
                    log.warn("[kf-recheck] 复核返回业务错，不改状态 openKfid={} errcode={}",
                            channel.getOpenKfid(), e.getErrcode());
                    continue;
                }
                int updated = channelMapper.markExpired(channel.getId(), channel.getTenantId());
                if (updated > 0) {
                    expired++;
                }
                log.warn("[kf-recheck] 渠道凭证已失效 ⇒ status=expired openKfid={} errcode={} updated={}",
                        channel.getOpenKfid(), e.getErrcode(), updated);
            } catch (Exception e) {
                // 网络抖动 / secret 解密失败：**复核失败 ≠ 授权失效**，不能凭一次失败改状态
                log.warn("[kf-recheck] 复核跳过 openKfid={} err={}", channel.getOpenKfid(), e.getMessage());
            }
        }
        return expired;
    }
}
