package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.JsonNode;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.mapper.KfChannelMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * 把企微的**真实** `service_state` 拉回来并回写本地（issue #9494）。
 *
 * <p>为什么需要它：`kf_session_remote.state` 只在建段（0）与结束（4）被写；企微侧
 * 「顾客进待接入池(2)」「接待人员接管(3)」**没有回调**（见 `docs/wechat-kf-runtime-rules.md` 第三节）
 * ⇒ 本地列会一直停在旧值。后果有两层：</p>
 *
 * <ol>
 *   <li>界面以为能发，坐席写完才收到 `95018`（且额度已经扣掉一条）；</li>
 *   <li>{@link KfSessionIngestService} 的「池中自动拉回」读的也是这一列 ⇒ 读到 0，永远不触发。</li>
 * </ol>
 *
 * <p><b>fail-open</b>：探测不可用（无渠道 / 无 token / 企微报错）⇒ 返回本地旧值并记一行日志。
 * 探测是**增强**，不能因为企微抖动把坐席挡死（那会把「偶尔探测失败」变成「客服整体不可用」）。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfStateRefresher {

    private final KfSessionRemoteMapper remoteMapper;
    private final KfChannelMapper channelMapper;
    private final KfAccessTokenService tokenService;
    private final WechatKfClient client;

    /** @return 企微侧当前状态（0..4）；探测不可用 ⇒ 本地旧值（缺省 0） */
    public int refresh(KfSessionRemote remote) {
        int local = remote == null || remote.getState() == null ? 0 : remote.getState();
        if (remote == null || remote.getOpenKfid() == null || remote.getExternalUserid() == null) {
            return local;
        }
        try {
            KfChannel channel = channelMapper.selectByOpenKfid(remote.getOpenKfid());
            String token = channel == null ? null : tokenService.token(channel);
            if (token == null) {
                return local;
            }
            JsonNode node = client.getServiceState(token, remote.getOpenKfid(), remote.getExternalUserid());
            int state = node.path("service_state").asInt(local);
            if (state != local) {
                remoteMapper.updateState(remote.getSessionId(), state);
            }
            return state;
        } catch (RuntimeException e) {
            log.warn("[kf-state] 取企微会话状态失败（按本地旧值 {} 继续）session={} err={}",
                    local, remote.getSessionId(), e.getMessage());
            return local;
        }
    }
}
