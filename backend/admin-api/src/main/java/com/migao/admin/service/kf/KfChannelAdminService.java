package com.migao.admin.service.kf;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.mapper.KfChannelMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

import java.util.Arrays;
import java.util.Map;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.StreamSupport;

/**
 * 微信客服渠道自助接入（issue #9230）。
 *
 * <p>产品面只暴露「商户自己的 corp_id / open_kfid / secret」；secret 加密落库，
 * 任何读面都不回传 secret / cipher / callback token。接入自检 = gettoken + 客服账号列表
 * 必须包含该 open_kfid（把「填错账号」与「消息发送失败」分开）。</p>
 *
 * <p>回调 Token / EncodingAESKey 仍是部署级配置（`wechat.kf.token` / `encoding-aes-key`），
 * 本服务不伪造每租户独立回调密钥；{@link #setupInfo()} 把它们只读地提供给接入页复制
 * （权限 = `system:manage`，且不返回任何商户 Secret）。</p>
 */
@Service
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfChannelAdminService {

    private final KfChannelMapper channelMapper;
    private final KfSessionRemoteMapper sessionRemoteMapper;
    private final SecretCipher secretCipher;
    private final WechatKfClient client;
    private final String callbackUrl;
    private final String callbackToken;
    private final String encodingAesKey;
    private final String trustedIps;

    public KfChannelAdminService(
            KfChannelMapper channelMapper,
            SecretCipher secretCipher,
            WechatKfClient client,
            @Value("${wechat.kf.callback-url:https://api.migaozn.com/api/kf/callback}") String callbackUrl,
            @Value("${wechat.kf.token:}") String callbackToken,
            @Value("${wechat.kf.encoding-aes-key:}") String encodingAesKey,
            @Value("${wechat.kf.trusted-ips:}") String trustedIps,
            KfSessionRemoteMapper sessionRemoteMapper) {
        this.channelMapper = channelMapper;
        this.secretCipher = secretCipher;
        this.client = client;
        this.callbackUrl = callbackUrl;
        this.callbackToken = callbackToken;
        this.encodingAesKey = encodingAesKey;
        this.trustedIps = trustedIps;
        this.sessionRemoteMapper = sessionRemoteMapper;
    }

    /** 接入页要客户粘到企微后台的值（部署级；不含任何商户 Secret）。 */
    public SetupInfo setupInfo() {
        return new SetupInfo(callbackUrl, blankToNull(callbackToken), blankToNull(encodingAesKey),
                parseIps(trustedIps));
    }

    public List<ChannelView> list(Long tenantId) {
        return channelMapper.selectList(new LambdaQueryWrapper<KfChannel>()
                        .eq(KfChannel::getTenantId, tenantId)
                        .orderByDesc(KfChannel::getCreatedAt))
                .stream().map(c -> view(c, servicerCount(c))).toList();
    }

    /**
     * 该客服账号当前绑了几名接待人员（issue #9509）。
     *
     * <p>为什么需要：客服账号一旦绑了接待人员，顾客可能被企微侧接走 ⇒ 本平台 `kf/send_msg`
     * 被拒（95018），AI 与坐席都发不出消息。运行态必须能看见，不能只靠接入页文案。</p>
     *
     * <p><b>fail-open</b>：接口失败 / 无权限 ⇒ 返回 {@code null}（未知），**不是 0** ——
     * 读不到 ≠ 没有接待人员。非 active 渠道不查（secret 已失效，查也只会失败）。</p>
     */
    private Integer servicerCount(KfChannel channel) {
        if (!KfChannel.STATUS_ACTIVE.equals(channel.getStatus())) {
            return null;
        }
        try {
            String secret = secretCipher.decrypt(channel.getSecretEnc());
            String token = client.getAccessToken(channel.getCorpId(), secret);
            List<String> servicers = client.listServicers(token, channel.getOpenKfid());
            return servicers == null ? null : servicers.size();
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * 绑定接待人员（issue #9555）。**应用托管**的客服账号，企微后台禁用接待人员编辑
     * （弹窗「正通过自建应用管理此账号，无法在此编辑接待人员」）⇒ 只有本接口能加人。
     *
     * <p>为什么必须有人：池中会话（state=2）只有 `2→3→4` 一条出口，`2→3` 需要
     * `servicer_userid`；一个接待人员都没有时，这段会话谁也结束不了（实测 `2→4` 被拒 95016）。</p>
     */
    public void bindServicer(Long tenantId, String channelId, String userid) {
        if (userid == null || userid.isBlank()) {
            throw new BusinessException("VALIDATION_ERROR", "userid 不能为空");
        }
        KfChannel channel = channelMapper.selectOne(new LambdaQueryWrapper<KfChannel>()
                .eq(KfChannel::getTenantId, tenantId)
                .eq(KfChannel::getId, channelId)
                .last("LIMIT 1"));
        if (channel == null) {
            throw new BusinessException("NOT_FOUND", "渠道不存在");
        }
        if (!KfChannel.STATUS_ACTIVE.equals(channel.getStatus())) {
            throw new BusinessException("VALIDATION_ERROR", "渠道未接通，先完成接入自检");
        }
        String secret = secretCipher.decrypt(channel.getSecretEnc());
        String token = client.getAccessToken(channel.getCorpId(), secret);
        client.addServicers(token, channel.getOpenKfid(), List.of(userid));
    }

    /** 应用可见范围内的成员（选人用）；读不到就抛出可执行原因，不返回空列表冒充「没有人」。 */
    public List<Map<String, String>> servicerCandidates(Long tenantId, String channelId) {
        KfChannel channel = channelMapper.selectOne(new LambdaQueryWrapper<KfChannel>()
                .eq(KfChannel::getTenantId, tenantId)
                .eq(KfChannel::getId, channelId)
                .last("LIMIT 1"));
        if (channel == null) {
            throw new BusinessException("NOT_FOUND", "渠道不存在");
        }
        String secret = secretCipher.decrypt(channel.getSecretEnc());
        String token = client.getAccessToken(channel.getCorpId(), secret);
        return client.listCorpUsers(token);
    }

    /** 先落 unauthorized 再自检；自检失败仍保留渠道，返回 verified=false + 可执行原因。 */
    /**
     * 拉取该企业微信下的**客服账号列表**（名称 + open_kfid），供接入页让商户**勾选**。
     *
     * <p>为什么要有这个端点（2026-11-30 用户实测）：`open_kfid` 在企微后台界面**根本不显示**
     * ——商户能看到的只有客服链接里的 `kf…`（那是另一个值），手填必然失败。所以正确的产品面是：
     * 商户只填「企业ID + Secret」，平台拉列表、商户勾名字，ID 全程不经人手。</p>
     *
     * <p>Secret **不落库**：只用于本次 `gettoken`；调用方拿到的只有名字与 ID。</p>
     */
    public List<AccountOption> discover(Long tenantId, String corpId, String secret) {
        String corp = trim(corpId);
        String sec = trim(secret);
        if (corp.isEmpty() || sec.isEmpty()) {
            throw BusinessException.validationError("企业 ID 与 Secret 都要填写，才能拉取客服账号");
        }
        String token = client.getAccessToken(corp, sec);
        JsonNode accounts = client.listAccounts(token);
        List<AccountOption> out = new ArrayList<>();
        for (JsonNode a : accounts.path("account_list")) {
            out.add(new AccountOption(a.path("open_kfid").asText(), a.path("name").asText("(未命名)")));
        }
        if (out.isEmpty()) {
            throw new BusinessException("VALIDATION_ERROR",
                    "该企业微信下还没有客服账号",
                    422,
                    "先到「企业微信管理后台 → 应用管理 → 微信客服 → 客服账号」添加，再回来刷新");
        }
        List<String> existing = channelMapper.selectList(new LambdaQueryWrapper<KfChannel>()
                        .eq(KfChannel::getTenantId, tenantId).eq(KfChannel::getCorpId, corp))
                .stream().map(KfChannel::getOpenKfid).toList();
        return out.stream()
                .map(o -> new AccountOption(o.openKfid(), o.name(), existing.contains(o.openKfid())))
                .toList();
    }

    /**
     * 批量接入：勾了几个账号就建几条渠道。单条失败**不整体回滚**，但要把失败说清楚。
     */
    public ListResult createMany(Long tenantId, String corpId, String secret, List<String> openKfids) {
        if (openKfids == null || openKfids.isEmpty()) {
            throw BusinessException.validationError("至少选择一个客服账号");
        }
        List<CreateResult> created = new ArrayList<>();
        List<String> failed = new ArrayList<>();
        for (String kfid : openKfids) {
            try {
                created.add(create(tenantId, new CreateCommand(corpId, kfid, secret)));
            } catch (BusinessException e) {
                failed.add(kfid + "：" + e.getMessage());
            }
        }
        return new ListResult(created, failed);
    }

    public CreateResult create(Long tenantId, CreateCommand command) {
        String corpId = trim(command.corpId());
        String openKfid = trim(command.openKfid());
        String secret = trim(command.secret());
        if (corpId.isEmpty() || openKfid.isEmpty() || secret.isEmpty()) {
            throw BusinessException.validationError("corp_id / open_kfid / secret 都必须填写");
        }
        KfChannel existing = channelMapper.selectOne(new LambdaQueryWrapper<KfChannel>()
                .eq(KfChannel::getCorpId, corpId).eq(KfChannel::getOpenKfid, openKfid).last("LIMIT 1"));
        if (existing != null) {
            throw BusinessException.conflict("该企业微信客服账号已接入", "换一个 open_kfid，或先在列表里停用旧渠道");
        }
        KfChannel channel = KfChannel.builder()
                .tenantId(tenantId)
                .corpId(corpId)
                .openKfid(openKfid)
                .authMode("self_built")
                .secretEnc(secretCipher.encrypt(secret))
                .secretKeyId("default")
                .status(KfChannel.STATUS_UNAUTHORIZED)
                .build();
        try {
            channelMapper.insert(channel);
        } catch (DuplicateKeyException e) {
            throw BusinessException.conflict("该企业微信客服账号已接入",
                    "同一 corp_id + open_kfid 只能有一条渠道；刷新列表确认");
        }
        try {
            return new CreateResult(verify(tenantId, channel.getId()), true, "接入成功，客服账号已在线");
        } catch (BusinessException e) {
            KfChannel saved = require(tenantId, channel.getId());
            return new CreateResult(view(saved), false, e.getMessage());
        }
    }

    public ChannelView verify(Long tenantId, String id) {
        KfChannel channel = require(tenantId, id);
        try {
            String secret = secretCipher.decrypt(channel.getSecretEnc());
            String token = client.getAccessToken(channel.getCorpId(), secret);
            JsonNode accounts = client.listAccounts(token);
            boolean matched = StreamSupport.stream(accounts.path("account_list").spliterator(), false)
                    .anyMatch(a -> channel.getOpenKfid().equals(a.path("open_kfid").asText()));
            if (!matched) {
                // 2026-11-30 用户实测：商户分不清「客服链接里的 kfid」与 API 的 `open_kfid`
                // （kfc58342d11c668c74f 是前者）⇒ 报「不在列表里」等于让人干瞪眼。
                // 把**真实列表**（名称 + open_kfid）原样打出来，商户复制即用，零猜谜。
                String available = StreamSupport.stream(accounts.path("account_list").spliterator(), false)
                        .map(a -> a.path("name").asText("(未命名)") + " = " + a.path("open_kfid").asText())
                        .collect(Collectors.joining("；"));
                throw new BusinessException("VALIDATION_ERROR",
                        "自检失败：这个 open_kfid 不在该企业微信的客服账号列表里。"
                                + (available.isEmpty()
                                    ? "该企业微信下没有任何客服账号 —— 请先在「微信客服 → 客服账号」里添加。"
                                    : "可用的客服账号（复制等号后面的值填进来）：" + available),
                        422,
                        "客服链接里的 kfid 与 API 的 open_kfid 不是同一个值；请用上面列表里的 open_kfid");
            }
            channel.setStatus(KfChannel.STATUS_ACTIVE);
            channelMapper.updateById(channel);
            return view(channel, servicerCount(channel));
        } catch (BusinessException e) {
            markUnauthorized(channel);
            throw e;
        } catch (RuntimeException e) {
            markUnauthorized(channel);
            throw new BusinessException("VALIDATION_ERROR",
                    "自检失败：" + e.getMessage(), 422,
                    "检查 corp_id / secret 是否正确、该应用是否已开通微信客服 API 权限");
        }
    }

    public ChannelView disable(Long tenantId, String id) {
        KfChannel channel = require(tenantId, id);
        channel.setStatus(KfChannel.STATUS_REVOKED);
        channelMapper.updateById(channel);
        return view(channel);
    }

    /**
     * 删除渠道（2026-11-30 用户实测：列表会永久攒垃圾行 —— 拼错的 ID、测坏的一次接入）。
     *
     * <p><b>与「停用」分工</b>：停用 = 不再接新会话、**历史会话保留**；删除 = 从列表彻底移除、不可恢复。
     * 所以这里有两条硬约束：</p>
     * <ol>
     *   <li><b>已接通的渠道不许删</b> —— 必须先停用（防误触把在用的账号删掉）；</li>
     *   <li><b>有过会话的渠道不许删</b> —— 否则历史会话失去归属、审计断链（返回 422 说明会话数）。</li>
     * </ol>
     * <p>删除用**物理删除**：唯一索引是 (corp_id, open_kfid)，软删后仍占位 ⇒ 那个客服账号再也接不回来。</p>
     */
    public void delete(Long tenantId, String id) {
        KfChannel channel = require(tenantId, id);
        if (KfChannel.STATUS_ACTIVE.equals(channel.getStatus())) {
            throw BusinessException.conflict("已接通的渠道不能直接删除", "先点「停用」，再删除；停用后历史会话仍保留");
        }
        // ⚠️ KfSessionRemoteMapper 是**注解式** mapper（不继承 BaseMapper）⇒ 没有 selectCount，
        //    用它的 @Select count 方法（同文件内已有统计口径，避免另写 SQL）。
        long sessions = sessionRemoteMapper.countByChannel(tenantId, channel.getOpenKfid());
        if (sessions > 0) {
            throw new BusinessException("VALIDATION_ERROR",
                    "该渠道已有 " + sessions + " 个会话，不能删除",
                    422,
                    "改用「停用」——它不再接收新会话，但历史会话与会话记录都会保留");
        }
        channelMapper.deleteById(channel.getId());
    }

    /** 生成客服链接（scene_param 用于一店一码归因；≤128B）。 */
    public String link(Long tenantId, String id, String sceneParam) {
        String scene = trim(sceneParam);
        if (scene.length() > 128) {
            throw BusinessException.validationError("scene_param 不能超过 128 字节");
        }
        KfChannel channel = require(tenantId, id);
        String secret = secretCipher.decrypt(channel.getSecretEnc());
        String token = client.getAccessToken(channel.getCorpId(), secret);
        return client.createContactWay(token, channel.getOpenKfid(), scene);
    }

    private KfChannel require(Long tenantId, String id) {
        KfChannel channel = channelMapper.selectOne(new LambdaQueryWrapper<KfChannel>()
                .eq(KfChannel::getId, id).eq(KfChannel::getTenantId, tenantId).last("LIMIT 1"));
        if (channel == null) {
            throw BusinessException.notFound("微信客服渠道");
        }
        return channel;
    }

    private void markUnauthorized(KfChannel channel) {
        channel.setStatus(KfChannel.STATUS_UNAUTHORIZED);
        channelMapper.updateById(channel);
    }

    private static ChannelView view(KfChannel c) {
        return view(c, null);
    }

    private static ChannelView view(KfChannel c, Integer servicerCount) {
        return new ChannelView(c.getId(), c.getCorpId(), c.getOpenKfid(), c.getAuthMode(),
                c.getStatus(), c.getCreatedAt() == null ? null : c.getCreatedAt().toString(),
                c.getUpdatedAt() == null ? null : c.getUpdatedAt().toString(), servicerCount);
    }

    private static String trim(String value) {
        return value == null ? "" : value.trim();
    }

    private static String blankToNull(String value) {
        String v = trim(value);
        return v.isEmpty() ? null : v;
    }

    private static List<String> parseIps(String value) {
        if (value == null || value.isBlank()) {
            return List.of();
        }
        return Arrays.stream(value.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList();
    }

    public record AccountOption(String openKfid, String name, boolean alreadyBound) {
        public AccountOption(String openKfid, String name) {
            this(openKfid, name, false);
        }
    }

    public record ListResult(List<CreateResult> created, List<String> failed) {
    }

    public record CreateCommand(String corpId, String openKfid, String secret) {
    }

    public record CreateResult(ChannelView channel, boolean verified, String message) {
    }

    public record ChannelView(String id, String corpId, String openKfid, String authMode,
                              String status, String createdAt, String updatedAt,
                              Integer servicerCount) {
    }

    /** 接入页的部署级配置（客户复制到企微后台；不含商户 Secret）。 */
    public record SetupInfo(String callbackUrl, String callbackToken, String encodingAesKey,
                            List<String> trustedIps) {
    }
}
