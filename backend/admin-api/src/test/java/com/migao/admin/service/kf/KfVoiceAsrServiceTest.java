// case_ids: KF-053
package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 语音转写：成功 / 失败降级 / 断路器（issue #9558）。 */
class KfVoiceAsrServiceTest {

    private final ObjectMapper mapper = new ObjectMapper();

    private com.fasterxml.jackson.databind.JsonNode voiceMsg() throws Exception {
        return mapper.readTree("""
                {"origin":3,"msgid":"v1","external_userid":"wm","msgtype":"voice",
                 "voice":{"media_id":"mid-1"}}
                """);
    }

    @Test
    @DisplayName("转写成功 ⇒ 返回文本")
    void returnsTranscript() throws Exception {
        WechatKfClient client = mock(WechatKfClient.class);
        KfAsrClient asr = mock(KfAsrClient.class);
        when(client.getMedia("tok", "mid-1"))
                .thenReturn(new WechatKfClient.MediaFile(new byte[]{1, 2, 3}, "audio/amr"));
        when(asr.transcribe(any(), anyString(), anyString())).thenReturn(Optional.of("你好"));

        KfVoiceAsrService service = new KfVoiceAsrService(client, asr, true);

        assertThat(service.transcribe("tok", voiceMsg())).contains("你好");
    }

    @Test
    @DisplayName("ASR 不可用 ⇒ 返回空（调用方退回「[语音]」）；连续 3 次后断路器打开，不再打网络")
    void degradesAndOpensCircuit() throws Exception {
        WechatKfClient client = mock(WechatKfClient.class);
        KfAsrClient asr = mock(KfAsrClient.class);
        when(client.getMedia(anyString(), anyString()))
                .thenReturn(new WechatKfClient.MediaFile(new byte[]{1, 2, 3}, "audio/amr"));
        when(asr.transcribe(any(), anyString(), anyString())).thenReturn(Optional.empty());

        KfVoiceAsrService service = new KfVoiceAsrService(client, asr, true);
        for (int i = 0; i < 3; i++) {
            assertThat(service.transcribe("tok", voiceMsg())).isEmpty();
        }
        // 断路器打开：第 4 次直接空手返回，不再调用 getMedia / ASR
        assertThat(service.transcribe("tok", voiceMsg())).isEmpty();
        verify(client, times(3)).getMedia(anyString(), anyString());
    }

    @Test
    @DisplayName("开关关闭 ⇒ 直接空，不下载也不调 ASR")
    void disabledDoesNothing() throws Exception {
        WechatKfClient client = mock(WechatKfClient.class);
        KfAsrClient asr = mock(KfAsrClient.class);

        KfVoiceAsrService service = new KfVoiceAsrService(client, asr, false);

        assertThat(service.transcribe("tok", voiceMsg())).isEmpty();
        verify(client, times(0)).getMedia(anyString(), anyString());
    }
}
