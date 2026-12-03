package com.migao.admin.service.kf;

import com.migao.admin.dto.AgentSessionDetailResponse;
import com.migao.admin.dto.AgentSessionListResponse;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.mapper.KfOutboxMapper;
import com.migao.admin.mapper.KfSendBudgetMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.time.OffsetDateTime;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 工作台人工会话的微信客服状态装饰（issue #9198 / 母单 #9194 子项 2；详情面 #9375）。
 *
 * <p>补四项坐席可观察的状态：渠道标识（{@code wechat_kf}）、最新一条发送状态
 * （{@code kf_outbox.status}：pending/sending/accepted/failed/unknown）、48h/5 条预算余量、
 * 以及 48h 窗口截止时间（{@code window_start + 48h}）—— 坐席不必等到发送失败才知道额度/窗口没了。</p>
 *
 * <p><b>只装饰真有 {@code kf_session_remote} 镜像行的会话</b> —— 给普通人工会话伪造渠道标识
 * 比缺失更糟：坐席会以为客户在微信里，于是绕过站内消息直接等回复。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfSessionStatusProvider {

    /** 渠道标识（与前端 `wechat_kf` 常量对齐）。 */
    public static final String CHANNEL = "wechat_kf";
    /** 微信客服发送预算：48h 内最多 5 条（与 kf_send_budget 的 CHECK 约束同源）。 */
    public static final int BUDGET_LIMIT = 5;
    /** 预算窗口长度（与 kf_send_budget 的 SQL 同源：`INTERVAL '48 hours'`）。 */
    public static final int WINDOW_HOURS = 48;
    /** 无 outbox 记录（AI 尚未发过）时的保守状态。 */
    public static final String STATUS_UNKNOWN = "unknown";

    private final KfSessionRemoteMapper remoteMapper;
    private final KfOutboxMapper outboxMapper;
    private final KfSendBudgetMapper budgetMapper;

    /** 就地补给列表项；非微信客服会话的字段**逐字不变**。 */
    public void decorate(List<AgentSessionListResponse> rows) {
        if (rows == null || rows.isEmpty()) {
            return;
        }
        List<String> aiSessionIds = rows.stream()
                .map(AgentSessionListResponse::getAiSessionId)
                .filter(StringUtils::hasText)
                .distinct()
                .collect(Collectors.toList());
        if (aiSessionIds.isEmpty()) {
            return;
        }
        List<KfSessionRemote> remotes = remoteMapper.selectBySessionIds(aiSessionIds);
        if (remotes == null || remotes.isEmpty()) {
            return;
        }
        Set<String> kfSessionIds = new HashSet<>();
        for (KfSessionRemote remote : remotes) {
            if (remote != null && remote.getSessionId() != null) {
                kfSessionIds.add(remote.getSessionId());
            }
        }
        for (AgentSessionListResponse row : rows) {
            String aiSessionId = row.getAiSessionId();
            if (aiSessionId == null || !kfSessionIds.contains(aiSessionId)) {
                continue;
            }
            KfSessionRemote remote = remotes.stream()
                    .filter(r -> r != null && aiSessionId.equals(r.getSessionId()))
                    .findFirst().orElse(null);
            if (remote == null) {
                continue;
            }
            KfReading reading = read(aiSessionId, remote.getState());
            row.setChannel(CHANNEL);
            row.setSendStatus(reading.sendStatus());
            row.setSendFailType(reading.failType());
            row.setKfState(reading.state());
            row.setBudgetUsed(reading.usedInWindow());
            row.setBudgetLimit(BUDGET_LIMIT);
            row.setBudgetWindowExpiresAt(reading.windowExpiresAt());
            // 顾客标识（issue #9567）：微信客服不给昵称/手机号，至少让坐席能区分是谁
            row.setExternalUserid(remote.getExternalUserid());
            row.setOpenKfid(remote.getOpenKfid());
        }
    }

    /**
     * 就地补给**详情**响应（issue #9375）：与 {@link #decorate(List)} 同一套口径 ——
     * 只有真有 {@code kf_session_remote} 镜像行的会话才补，普通人工会话字段保持 null。
     *
     * <p>窗口截止 = {@code window_start + 48h}；无预算行 ⇒ null（**不编造**默认时间：
     * 编一个未来时间会让坐席以为还能发）。</p>
     */
    public void decorateDetail(AgentSessionDetailResponse detail) {
        if (detail == null || !StringUtils.hasText(detail.getAiSessionId())) {
            return;
        }
        String aiSessionId = detail.getAiSessionId();
        List<KfSessionRemote> remotes = remoteMapper.selectBySessionIds(List.of(aiSessionId));
        if (remotes == null || remotes.isEmpty()) {
            return;
        }
        boolean mirrored = remotes.stream()
                .anyMatch(remote -> remote != null && aiSessionId.equals(remote.getSessionId()));
        if (!mirrored) {
            return;
        }
        KfSessionRemote remote = remotes.stream()
                .filter(r -> r != null && aiSessionId.equals(r.getSessionId()))
                .findFirst().orElse(null);
        if (remote == null) {
            return;
        }
        KfReading reading = read(aiSessionId, remote.getState());
        detail.setChannel(CHANNEL);
        detail.setSendStatus(reading.sendStatus());
        detail.setSendFailType(reading.failType());
        detail.setKfState(reading.state());
        detail.setBudgetUsed(reading.usedInWindow());
        detail.setBudgetLimit(BUDGET_LIMIT);
        detail.setBudgetWindowExpiresAt(reading.windowExpiresAt());
        detail.setExternalUserid(remote.getExternalUserid());
        detail.setOpenKfid(remote.getOpenKfid());
    }

    /** 一次读全坐席可观察的读数（**只在已确认是 KF 会话之后**调用，避免白查别人的会话）。 */
    private KfReading read(String aiSessionId, Integer state) {
        String status = outboxMapper.selectLatestStatus(aiSessionId);
        Integer failType = outboxMapper.selectLatestFailType(aiSessionId);
        Integer used = budgetMapper.selectUsedInWindow(aiSessionId);
        OffsetDateTime windowStart = budgetMapper.selectWindowStart(aiSessionId);
        return new KfReading(
                state,
                StringUtils.hasText(status) ? status : STATUS_UNKNOWN,
                failType,
                used == null ? 0 : used,
                windowStart == null ? null : windowStart.plusHours(WINDOW_HOURS));
    }

    /** 会话级读数（{@code windowExpiresAt} 为 null = 没有预算行，不是「已过期」）。 */
    private record KfReading(Integer state, String sendStatus, Integer failType, int usedInWindow,
                             OffsetDateTime windowExpiresAt) {
    }
}
