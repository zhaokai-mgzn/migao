package com.migao.admin.service.kf;

import com.migao.admin.entity.KfChannel;
import com.migao.admin.mapper.KfChannelMapper;
import com.migao.admin.mapper.KfInboxMapper;
import com.migao.admin.mapper.KfSyncCursorMapper;
import com.migao.admin.service.BatchJobLauncher;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 微信客服回调：验签 → 解密 → 落 {@code kf_inbox}（msg_signature 唯一）→ 置 sync dirty → 异步触发一次同步。
 *
 * <p>回调在 5 秒内必须应答；这里只做短事务，不做会话归并/租户解析之外的业务。</p>
 *
 * <p>回调既当加速器（置 dirty 后立刻推一轮同步，见 {@link #triggerSync()}），也是兜底链的一环：
 * 30s 轮询（{@code wechat.kf.sync-interval-ms}）保持不变，回调丢包/未配置回调时仍能拉到。</p>
 */
@Slf4j
@Service
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfCallbackService {

    private static final Pattern ENCRYPT = Pattern.compile(
            "<Encrypt>(?:<!\\[CDATA\\[)?(.*?)(?:\\]\\]>)?</Encrypt>", Pattern.DOTALL);

    private final KfChannelMapper channelMapper;
    private final KfInboxMapper inboxMapper;
    private final KfSyncCursorMapper cursorMapper;
    private final KfSyncWorker syncWorker;
    /**
     * 后台提交口：复用 {@link BatchJobLauncher}（issue #8283）自带的专用池 + 停机同步退化，
     * 不新造线程池、也不把 {@code TaskExecutor} 注册成 bean（那会让既有 {@code @Async} 改用别的池）。
     */
    private final BatchJobLauncher launcher;
    /** 合流标志（issue #9398）：同一时刻只跑一轮同步。 */
    private final AtomicBoolean syncing = new AtomicBoolean();
    /** 在飞期间又来了回调 ⇒ 跑完补一轮（不能丢，理由见 {@link #triggerSync()}）。 */
    private final AtomicBoolean pending = new AtomicBoolean();
    private final String token;
    private final String aesKey;
    private final String receiveId;
    private volatile WeChatKfCrypto crypto;

    public KfCallbackService(KfChannelMapper channelMapper,
                             KfInboxMapper inboxMapper,
                             KfSyncCursorMapper cursorMapper,
                             KfSyncWorker syncWorker,
                             BatchJobLauncher launcher,
                             @Value("${wechat.kf.token:}") String token,
                             @Value("${wechat.kf.encoding-aes-key:}") String aesKey,
                             @Value("${wechat.kf.receive-id:}") String receiveId) {
        this.channelMapper = channelMapper;
        this.inboxMapper = inboxMapper;
        this.cursorMapper = cursorMapper;
        this.syncWorker = syncWorker;
        this.launcher = launcher;
        this.token = token;
        this.aesKey = aesKey;
        this.receiveId = receiveId;
    }

    /** kf_inbox.payload 是 jsonb（issue #9535）：回调原文是 XML，必须包成 JSON 才能落库。 */
    private static final com.fasterxml.jackson.databind.ObjectMapper JSON =
            new com.fasterxml.jackson.databind.ObjectMapper();

    /**
     * 回调原文（XML）→ jsonb 可存的 JSON 对象（{@code {"raw": "<xml…>"}}）。
     *
     * <p>改前直接把 XML 塞进 {@code CAST(? AS jsonb)} ⇒ 每次回调都
     * {@code invalid input syntax for type json}（Token "&lt;" is invalid）⇒ 回调恒 500、企微反复重试。
     * 列类型不动、不新增迁移；{@code kf_inbox} 目前只写不读，改归档格式无兼容面。</p>
     */
    static String inboxPayload(String xml) {
        try {
            return JSON.writeValueAsString(java.util.Map.of("raw", xml));
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            // 序列化一个字符串不该失败；真失败也绝不退回裸 XML（那必然 500 且收不到消息）
            throw new IllegalStateException("回调原文序列化失败", e);
        }
    }

    public boolean isConfigured() {
        return token != null && !token.isBlank() && aesKey != null && aesKey.length() == 43;
    }

    private WeChatKfCrypto crypto() {
        WeChatKfCrypto c = crypto;
        if (c == null) {
            synchronized (this) {
                c = crypto;
                if (c == null) {
                    c = new WeChatKfCrypto(token, aesKey, receiveId);
                    crypto = c;
                }
            }
        }
        return c;
    }

    /** URL 验证：企业微信要求 1 秒内返回明文 echostr。 */
    public String verifyUrl(String signature, String timestamp, String nonce, String echostr) {
        return crypto().decryptEchostr(signature, timestamp, nonce, echostr);
    }

    /** POST 回调：返回 true 表示已受理（含重复回调）；异常由控制器转 4xx/5xx。 */
    public boolean handle(String rawBody, String signature, String timestamp, String nonce) {
        String encrypt = extract(rawBody, ENCRYPT);
        if (encrypt == null || !crypto().verifySignature(signature, timestamp, nonce, encrypt)) {
            throw new IllegalArgumentException("回调签名不合法");
        }
        String xml = crypto().decrypt(encrypt).message();
        String corpId = tag(xml, "ToUserName");
        String openKfid = tag(xml, "OpenKfId");
        if (openKfid == null) {
            openKfid = tag(xml, "OpenKfid");
        }
        if (corpId == null || openKfid == null) {
            log.warn("[kf-callback] 报文缺少 corpId/openKfid，已忽略");
            return true;
        }
        KfChannel channel = channelMapper.selectByCorpAndOpenKfid(corpId, openKfid);
        if (channel == null) {
            log.warn("[kf-callback] 未登记的渠道 corpId={} openKfid={}，已忽略", corpId, openKfid);
            return true;
        }
        try {
            inboxMapper.insertIgnore(signature, corpId, channel.getTenantId(), openKfid, inboxPayload(xml));
        } catch (Exception e) {
            log.error("[kf-callback] 落 inbox 失败 corpId={} openKfid={}", corpId, openKfid, e);
            throw e;
        }
        // 重复回调也必须置 dirty（回调只当加速器，真实消息以 sync_msg 为准）
        cursorMapper.markDirty(channel.getTenantId(), openKfid);
        triggerSync();
        return true;
    }

    /**
     * 回调即触发一次即时同步（issue #9398）—— 30s 轮询只当兜底。
     *
     * <p><b>为什么必须异步</b>：企微要求回调 1s 内应答，而一轮 sync 含 sync_msg 往返 + 落库 + AI 一跳，
     * 是秒级的；回调线程绝不能等它。</p>
     *
     * <p><b>为什么合流</b>：一次 {@link KfSyncWorker#syncOnce()} 已经领走全部 due 游标（上限 20），
     * 高频回调只需要「有人在跑」这一条信息 ⇒ 全局单一在飞轮次，绝不一个回调一个线程（那会把池打爆）。</p>
     *
     * <p><b>为什么合流的请求不能丢弃</b>：欢迎语的 {@code welcome_code} 只有 20s（企微文档 96428）。
     * 新消息若在在飞轮次 claim 之后才进 inbox，那一轮可能已经越过它 ⇒ 把请求丢掉就退化成「等 30s 轮询」，
     * 正是本单要修的缺陷本身。故在飞期间的请求只置 {@link #pending}，由**同一个后台线程**补一轮
     * （不新增线程、不新增排队）。</p>
     *
     * <p><b>失败只记日志</b>：回调已受理（inbox 已落、dirty 已置），加速器失败不得把 5xx 打回企微
     * （那会触发平台重试风暴）；dirty 保留 ⇒ 下一轮 30s 轮询兜底。</p>
     */
    private void triggerSync() {
        pending.set(true);
        if (!syncing.compareAndSet(false, true)) {
            return; // 已有轮次在飞 ⇒ 合流（pending 已置，跑完补一轮）
        }
        submit();
    }

    /** 提交一轮；提交本身失败同样只记日志（退化为「等 30s 轮询」）。 */
    private void submit() {
        try {
            launcher.launch(this::drainSync);
        } catch (RuntimeException e) {
            syncing.set(false);
            log.warn("[kf-callback] 即时同步提交失败（30s 轮询兜底）", e);
        }
    }

    /** 后台线程：一直跑到没有待补请求为止（见 {@link #triggerSync()}）。 */
    private void drainSync() {
        try {
            do {
                pending.set(false);
                try {
                    syncWorker.syncOnce();
                } catch (RuntimeException e) {
                    log.warn("[kf-callback] 即时同步失败（dirty 保留，30s 轮询兜底）", e);
                }
            } while (pending.get());
        } finally {
            syncing.set(false);
        }
        // 收口：释放标志与「新请求看到 syncing=true 就只置 pending」之间存在一个窄窗。
        // 补一次提交，避免刚好落在这条缝里的回调要等 30s —— 那正是本单要修的时间尺度。
        if (pending.get()) {
            triggerSync();
        }
    }

    private static String extract(String xml, Pattern p) {
        Matcher m = p.matcher(xml == null ? "" : xml);
        return m.find() ? m.group(1).trim() : null;
    }

    private static String tag(String xml, String name) {
        Pattern p = Pattern.compile("<" + name + ">(?:<!\\[CDATA\\[)?(.*?)(?:\\]\\]>)?</" + name + ">",
                Pattern.DOTALL);
        return extract(xml, p);
    }
}