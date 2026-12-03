// case_ids: KF-004, KF-037, KF-048
package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.KfChannel;
import com.migao.admin.mapper.KfChannelMapper;
import com.migao.admin.mapper.KfInboxMapper;
import com.migao.admin.mapper.KfSyncCursorMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class KfCallbackServiceTest {

    private static final String TOKEN = "test-token";
    private static byte[] key() {
        byte[] k = new byte[32];
        for (int i = 0; i < k.length; i++) {
            k[i] = (byte) ('a' + (i % 26));
        }
        return k;
    }

    private static String aesKey() {
        return Base64.getEncoder().encodeToString(key()).substring(0, 43);
    }

    private static final String RECEIVE_ID = "suite-1";

    private KfChannelMapper channelMapper;
    private KfInboxMapper inboxMapper;
    private KfSyncCursorMapper cursorMapper;
    private KfSyncWorker syncWorker;
    /** 假提交口：只把 Runnable 收起来，由测试决定何时跑（绝不让线程池参与判定）。 */
    private List<Runnable> submitted;
    private KfCallbackService service;

    @BeforeEach
    void setUp() {
        channelMapper = mock(KfChannelMapper.class);
        inboxMapper = mock(KfInboxMapper.class);
        cursorMapper = mock(KfSyncCursorMapper.class);
        syncWorker = mock(KfSyncWorker.class);
        submitted = new ArrayList<>();
        service = new KfCallbackService(channelMapper, inboxMapper, cursorMapper, syncWorker,
                submitted::add, TOKEN, aesKey(), RECEIVE_ID);
    }

    @Test
    @DisplayName("合法回调 ⇒ 落 inbox + 置 dirty")
    void handleOk() {
        KfChannel channel = KfChannel.builder().tenantId(7L).corpId("corp-1").openKfid("wk-1").build();
        when(channelMapper.selectByCorpAndOpenKfid("corp-1", "wk-1")).thenReturn(channel);
        when(inboxMapper.insertIgnore(anyString(), anyString(), anyLong(), anyString(), anyString())).thenReturn(1);

        String xml = "<xml><ToUserName><![CDATA[corp-1]]></ToUserName>"
                + "<OpenKfId><![CDATA[wk-1]]></OpenKfId></xml>";
        String encrypt = encrypt(xml);
        String ts = "1700000000";
        String nonce = "n1";
        String sig = sign(TOKEN, ts, nonce, encrypt);

        assertThat(service.handle(wrap(encrypt), sig, ts, nonce)).isTrue();
        verify(inboxMapper).insertIgnore(eq(sig), eq("corp-1"), eq(7L), eq("wk-1"), contains("corp-1"));
        verify(cursorMapper).markDirty(7L, "wk-1");
    }

    @Test
    @DisplayName("合法回调 ⇒ 置 dirty 后异步触发一次即时同步（回调线程不跑 sync）")
    void handleTriggersImmediateSync() {
        assertThat(deliver("1700000001", "n1")).isTrue();

        verify(cursorMapper).markDirty(7L, "wk-1");
        assertThat(submitted).as("回调必须提交且只提交一轮即时同步").hasSize(1);
        verify(syncWorker, never()).syncOnce(); // 提交 ≠ 执行：回调线程不等 sync

        submitted.get(0).run();
        verify(syncWorker).syncOnce();
    }

    @Test
    @DisplayName("合流：first 未完成前的连续回调只触发一次")
    void coalescesWhileInFlight() {
        deliver("1700000002", "n2");
        deliver("1700000003", "n3");
        deliver("1700000004", "n4");

        assertThat(submitted).as("同一时刻只跑一轮，绝不一个回调一个线程").hasSize(1);
        verify(syncWorker, never()).syncOnce();

        submitted.get(0).run();
        verify(syncWorker).syncOnce();
        assertThat(submitted).as("被合流的请求已由这一轮覆盖，不追加提交").hasSize(1);
    }

    @Test
    @DisplayName("在飞期间到达的回调不被丢弃：同一后台线程补一轮（welcome_code 只有 20s）")
    void inflightCallbackTriggersFollowUpRound() {
        AtomicInteger rounds = new AtomicInteger();
        doAnswer(inv -> {
            if (rounds.incrementAndGet() == 1) {
                deliver("1700000005", "n5"); // 模拟「claim 之后才落 inbox」的那条回调
            }
            return 1;
        }).when(syncWorker).syncOnce();

        assertThat(deliver("1700000006", "n6")).isTrue();
        assertThat(submitted).as("两条回调仍只提交一轮").hasSize(1);

        submitted.get(0).run();

        verify(syncWorker, times(2)).syncOnce();
        assertThat(submitted).as("补轮在同一个后台任务里完成，不新增提交").hasSize(1);
    }

    @Test
    @DisplayName("加速器抛异常 ⇒ 回调仍返回 true，且标志释放后下一条回调照常触发")
    void triggerFailureDoesNotBubble() {
        // 同步假件：让即时同步的异常发生在回调线程上，验证它不冒泡到 handle()
        service = new KfCallbackService(channelMapper, inboxMapper, cursorMapper, syncWorker,
                Runnable::run, TOKEN, aesKey(), RECEIVE_ID);
        doThrow(new IllegalStateException("sync 挂了")).when(syncWorker).syncOnce();

        assertThat(deliver("1700000007", "n7")).isTrue();
        verify(syncWorker).syncOnce();

        assertThat(deliver("1700000008", "n8")).isTrue();
        verify(syncWorker, times(2)).syncOnce(); // 异常后合流标志必须已释放
    }

    @Test
    @DisplayName("重复回调（inbox 返回 0）⇒ 仍置 dirty")
    void duplicateStillDirty() {
        when(channelMapper.selectByCorpAndOpenKfid("corp-1", "wk-1"))
                .thenReturn(KfChannel.builder().tenantId(7L).build());
        when(inboxMapper.insertIgnore(anyString(), anyString(), anyLong(), anyString(), anyString())).thenReturn(0);

        String encrypt = encrypt("<xml><ToUserName>corp-1</ToUserName><OpenKfId>wk-1</OpenKfId></xml>");
        String ts = "1";
        String nonce = "n";
        service.handle(wrap(encrypt), sign(TOKEN, ts, nonce, encrypt), ts, nonce);

        verify(cursorMapper).markDirty(7L, "wk-1");
    }

    @Test
    @DisplayName("签名不合法 ⇒ 拒绝且不落库")
    void badSignature() {
        assertThatThrownBy(() -> service.handle(wrap(encrypt("<xml/>")), "bad", "1", "n"))
                .isInstanceOf(IllegalArgumentException.class);
        verify(inboxMapper, never()).insertIgnore(anyString(), anyString(), anyLong(), anyString(), anyString());
        assertThat(submitted).as("坏签名不得触发同步").isEmpty();
    }

    @Test
    @DisplayName("未登记渠道 ⇒ 受理但不落库（避免平台重试风暴）")
    void unknownChannelAck() {
        when(channelMapper.selectByCorpAndOpenKfid(anyString(), anyString())).thenReturn(null);
        String encrypt = encrypt("<xml><ToUserName>unknown</ToUserName><OpenKfId>wk-x</OpenKfId></xml>");
        String ts = "1";
        String nonce = "n";
        assertThat(service.handle(wrap(encrypt), sign(TOKEN, ts, nonce, encrypt), ts, nonce)).isTrue();
        verify(inboxMapper, never()).insertIgnore(anyString(), anyString(), anyLong(), anyString(), anyString());
        verify(cursorMapper, never()).markDirty(anyLong(), anyString());
        assertThat(submitted).as("未登记渠道不得替陌生人烧同步轮次").isEmpty();
    }

    /** 一次合法回调（渠道 corp-1 / wk-1 已登记）；返回 handle 的受理结果。 */
    private boolean deliver(String ts, String nonce) {
        when(channelMapper.selectByCorpAndOpenKfid("corp-1", "wk-1"))
                .thenReturn(KfChannel.builder().tenantId(7L).corpId("corp-1").openKfid("wk-1").build());
        String xml = "<xml><ToUserName>corp-1</ToUserName><OpenKfId>wk-1</OpenKfId></xml>";
        String encrypt = encrypt(xml);
        return service.handle(wrap(encrypt), sign(TOKEN, ts, nonce, encrypt), ts, nonce);
    }

    private static String wrap(String encrypt) {
        return "<xml><Encrypt><![CDATA[" + encrypt + "]]></Encrypt></xml>";
    }

    private static String encrypt(String msg) {
        try {
            byte[] msgBytes = msg.getBytes(StandardCharsets.UTF_8);
            byte[] recv = RECEIVE_ID.getBytes(StandardCharsets.UTF_8);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            out.write(new byte[16]);
            out.write(ByteBuffer.allocate(4).putInt(msgBytes.length).array());
            out.write(msgBytes);
            out.write(recv);
            byte[] plain = out.toByteArray();
            int pad = 32 - (plain.length % 32);
            byte[] padded = Arrays.copyOf(plain, plain.length + pad);
            Arrays.fill(padded, plain.length, padded.length, (byte) pad);
            Cipher cipher = Cipher.getInstance("AES/CBC/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key(), "AES"),
                    new IvParameterSpec(Arrays.copyOfRange(key(), 0, 16)));
            return Base64.getEncoder().encodeToString(cipher.doFinal(padded));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static String sign(String token, String ts, String nonce, String encrypt) {
        String[] arr = {token, ts, nonce, encrypt};
        Arrays.sort(arr);
        try {
            byte[] d = MessageDigest.getInstance("SHA-1")
                    .digest(String.join("", arr).getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * issue #9535：{@code kf_inbox.payload} 是 jsonb，改前把解密后的 XML 直接
     * {@code CAST(? AS jsonb)} ⇒ 每次回调都 {@code invalid input syntax for type json}（Token "<" is invalid）
     * ⇒ 回调恒 500、企微反复重试。判据：落库的 payload 必须能被 Jackson 解析成 JSON 对象。
     */
    @Test
    @DisplayName("落 inbox 的 payload 必须是 JSON 对象（裸 XML 会让 jsonb 列 500，issue #9535）")
    void inboxPayloadIsJson() throws Exception {
        KfChannel channel = KfChannel.builder().tenantId(7L).corpId("corp-1").openKfid("wk-1").build();
        when(channelMapper.selectByCorpAndOpenKfid("corp-1", "wk-1")).thenReturn(channel);
        when(inboxMapper.insertIgnore(anyString(), anyString(), anyLong(), anyString(), anyString())).thenReturn(1);

        String xml = "<xml><ToUserName><![CDATA[corp-1]]></ToUserName>"
                + "<OpenKfId><![CDATA[wk-1]]></OpenKfId></xml>";
        String encrypt = encrypt(xml);
        String ts = "1700000000";
        String nonce = "n2";
        String sig = sign(TOKEN, ts, nonce, encrypt);

        assertThat(service.handle(wrap(encrypt), sig, ts, nonce)).isTrue();

        ArgumentCaptor<String> payload = ArgumentCaptor.forClass(String.class);
        verify(inboxMapper).insertIgnore(anyString(), eq("corp-1"), eq(7L), eq("wk-1"), payload.capture());
        // 裸 XML 走到这里就会抛 JsonParseException（= 线上 jsonb 列的同一个错）
        JsonNode node = new ObjectMapper().readTree(payload.getValue());
        assertThat(node.path("raw").asText()).isEqualTo(xml);
    }
}
