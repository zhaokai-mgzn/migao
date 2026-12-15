"""
Tests for app/api/asr.py — ASR voice transcription endpoint
"""
# case_ids: API-012, KF-053
# 映射说明：#3944 新增用例沿用 API-012 域——非 RuntimeError 兜底 503（裸 500 回归防护）+ loguru 日志断言
import pytest
from unittest.mock import MagicMock, AsyncMock, patch


class TestGetAudioFormat:
    """音频格式推断"""

    def test_webm_from_content_type(self):
        from app.api.asr import _get_audio_format
        fmt, sr = _get_audio_format("recording.webm", "audio/webm")
        assert fmt == "opus"
        assert sr == 16000

    def test_webm_from_filename(self):
        from app.api.asr import _get_audio_format
        fmt, sr = _get_audio_format("recording.webm", None)
        assert fmt == "opus"
        assert sr == 16000

    def test_wav_from_content_type(self):
        from app.api.asr import _get_audio_format
        fmt, sr = _get_audio_format("audio.wav", "audio/wav")
        assert fmt == "wav"
        assert sr == 16000

    def test_wav_from_filename(self):
        from app.api.asr import _get_audio_format
        fmt, sr = _get_audio_format("audio.wav", None)
        assert fmt == "wav"
        assert sr == 16000

    def test_amr_from_content_type(self):
        """微信客服语音（issue #9557）：audio/amr ⇒ 源格式 amr（不再落到默认 wav）。"""
        from app.api.asr import _get_audio_format
        fmt, sr = _get_audio_format("voice.amr", "audio/amr")
        assert fmt == "amr"
        assert sr == 8000

    def test_amr_from_filename(self):
        from app.api.asr import _get_audio_format
        fmt, sr = _get_audio_format("voice.amr", None)
        assert fmt == "amr"
        assert sr == 8000

    def test_mp3_from_content_type(self):
        from app.api.asr import _get_audio_format
        fmt, sr = _get_audio_format("audio.mp3", "audio/mpeg")
        assert fmt == "mp3"
        assert sr == 16000

    def test_mp3_from_filename(self):
        from app.api.asr import _get_audio_format
        fmt, sr = _get_audio_format("audio.mp3", None)
        assert fmt == "mp3"
        assert sr == 16000

    def test_default_wav(self):
        from app.api.asr import _get_audio_format
        fmt, sr = _get_audio_format("", None)
        assert fmt == "wav"
        assert sr == 16000


class TestCollectorCallback:
    """回调收集器"""

    def test_full_text_empty_initially(self):
        from app.api.asr import _CollectorCallback
        cb = _CollectorCallback()
        assert cb.full_text == ""

    def test_full_text_joins_all_sentences(self):
        """缺陷修复后行为（旧行为只回最后一句 = B 端「只能识别后半段」根因）"""
        from app.api.asr import _CollectorCallback
        cb = _CollectorCallback()
        self._emit(cb, [
            {"text": "你好", "sid": 0},
            {"text": "帮我查订单", "sid": 1},
        ])
        assert cb.full_text == "你好帮我查订单"

    def test_on_event_skips_empty(self):
        from app.api.asr import _CollectorCallback
        cb = _CollectorCallback()
        mock_result = MagicMock()
        mock_result.get_sentence.return_value = None
        cb.on_event(mock_result)
        assert cb.full_text == ""

    def test_on_event_skips_whitespace(self):
        from app.api.asr import _CollectorCallback
        cb = _CollectorCallback()
        mock_result = MagicMock()
        mock_result.get_sentence.return_value = {"text": "   "}
        cb.on_event(mock_result)
        assert cb.full_text == ""

    @staticmethod
    def _emit(cb, events):
        """按 DashScope 流式事件序列喂入收集器（partial 中间结果 + final 句）"""
        for ev in events:
            mock_result = MagicMock()
            mock_result.get_sentence.return_value = {
                "text": ev["text"],
                "sentence_id": ev.get("sid", 0),
                **ev.get("meta", {}),
            }
            cb.on_event(mock_result)

    def test_multi_sentence_full_text_keeps_all_sentences(self):
        """缺陷实证（B 端语音「只能识别后半段」）：两句录音只回最后一句。

        DashScope paraformer-realtime 对带停顿的多句语音会逐句返回，
        收集器若只取最后一条事件，用户说的前半句（如"你好"）整段丢失。
        同句 partial 中间结果（"你"→"你好"）应被该句最终结果覆盖而非拼接。
        """
        from app.api.asr import _CollectorCallback
        cb = _CollectorCallback()
        self._emit(cb, [
            {"text": "你", "sid": 0},
            {"text": "你好", "sid": 0},
            {"text": "你好。", "sid": 0},
            {"text": "帮", "sid": 1},
            {"text": "帮我查", "sid": 1},
            {"text": "帮我查一下订", "sid": 1},
            {"text": "帮我查一下订单", "sid": 1},
        ])
        assert cb.full_text == "你好。帮我查一下订单"


class TestTranscribeResponse:
    """响应模型"""

    def test_defaults(self):
        from app.api.asr import TranscribeResponse
        r = TranscribeResponse(text="测试")
        assert r.text == "测试"
        assert r.language == "zh"
        assert r.duration_ms == 0

    def test_full_fields(self):
        from app.api.asr import TranscribeResponse
        r = TranscribeResponse(text="hello", language="en", duration_ms=3000)
        assert r.text == "hello"
        assert r.language == "en"
        assert r.duration_ms == 3000


class TestSupportedMimeTypes:
    """支持的格式常量"""

    def test_webm_supported(self):
        from app.api.asr import SUPPORTED_MIME_TYPES
        assert "audio/webm" in SUPPORTED_MIME_TYPES

    def test_wav_supported(self):
        from app.api.asr import SUPPORTED_MIME_TYPES
        assert "audio/wav" in SUPPORTED_MIME_TYPES

    def test_mp3_supported(self):
        from app.api.asr import SUPPORTED_MIME_TYPES
        assert "audio/mpeg" in SUPPORTED_MIME_TYPES


def _mock_file(data: bytes, filename: str = "recording.webm", content_type: str = "audio/webm"):
    """构造 mock UploadFile：read() 返回 data，格式信息齐全"""
    f = MagicMock()
    f.read = AsyncMock(return_value=data)
    f.filename = filename
    f.content_type = content_type
    return f


class TestTranscribeAudioFriendlyErrors:
    """#2984 语音容错：空/极小/静音音频返回友好 4xx/5xx，不裸 500
    （生产实证：无声音停止 → 空/极小 webm → 后端裸 500 → 前端 Failed to fetch）"""

    @patch("app.api.asr._transcribe_audio", new_callable=AsyncMock)
    async def test_empty_audio_returns_400(self, mock_transcribe):
        from app.api.asr import transcribe_audio
        from fastapi import HTTPException

        with pytest.raises(HTTPException) as exc:
            await transcribe_audio(
                audio=_mock_file(b""),
                current_user=MagicMock(tenant_id=1),
            )
        assert exc.value.status_code == 400
        assert "音频文件为空" in exc.value.detail
        mock_transcribe.assert_not_called()

    @patch("app.api.asr._transcribe_audio", new_callable=AsyncMock)
    async def test_tiny_audio_returns_400(self, mock_transcribe):
        from app.api.asr import transcribe_audio
        from fastapi import HTTPException

        with pytest.raises(HTTPException) as exc:
            await transcribe_audio(
                audio=_mock_file(b"\x00" * 120),
                current_user=MagicMock(tenant_id=1),
            )
        assert exc.value.status_code == 400
        assert "有效音频" in exc.value.detail
        mock_transcribe.assert_not_called()

    @patch("app.api.asr._transcribe_audio", new_callable=AsyncMock)
    async def test_oversize_audio_returns_400(self, mock_transcribe):
        from app.api.asr import transcribe_audio
        from fastapi import HTTPException

        with pytest.raises(HTTPException) as exc:
            await transcribe_audio(
                audio=_mock_file(b"\x00" * (11 * 1024 * 1024)),
                current_user=MagicMock(tenant_id=1),
            )
        assert exc.value.status_code == 400
        assert "过大" in exc.value.detail
        mock_transcribe.assert_not_called()

    @patch("app.api.asr._convert_to_wav", return_value=b"fake-wav-16000hz" * 2000)
    @patch("app.api.asr._transcribe_audio", new_callable=AsyncMock)
    async def test_silent_audio_returns_400(self, mock_transcribe, mock_convert):
        from app.api.asr import transcribe_audio
        from fastapi import HTTPException

        mock_transcribe.side_effect = RuntimeError("未识别到语音内容，请检查音频输入")
        with pytest.raises(HTTPException) as exc:
            await transcribe_audio(
                audio=_mock_file(b"\x00" * 64 * 1024),
                current_user=MagicMock(tenant_id=1),
            )
        assert exc.value.status_code == 400
        assert "未识别到语音内容" in exc.value.detail

    @patch("app.api.asr._convert_to_wav", return_value=b"fake-wav-16000hz" * 2000)
    @patch("app.api.asr._transcribe_audio", new_callable=AsyncMock)
    async def test_asr_service_down_returns_503(self, mock_transcribe, mock_convert):
        from app.api.asr import transcribe_audio
        from fastapi import HTTPException

        mock_transcribe.side_effect = RuntimeError("ASR 识别失败: 上游超时")
        with pytest.raises(HTTPException) as exc:
            await transcribe_audio(
                audio=_mock_file(b"\x00" * 64 * 1024),
                current_user=MagicMock(tenant_id=1),
            )
        assert exc.value.status_code == 503
        assert "暂时不可用" in exc.value.detail

    @patch("app.api.asr._convert_to_wav", return_value=b"fake-wav-16000hz" * 2000)
    @patch("app.api.asr._transcribe_audio", new_callable=AsyncMock)
    async def test_valid_audio_returns_text(self, mock_transcribe, mock_convert):
        from app.api.asr import transcribe_audio

        mock_transcribe.return_value = "帮我查一下订单"
        resp = await transcribe_audio(
            audio=_mock_file(b"\x00" * 64 * 1024),
            current_user=MagicMock(tenant_id=1),
        )
        assert resp.text == "帮我查一下订单"
        assert resp.duration_ms > 0

    @patch("app.api.asr._convert_to_wav", return_value=b"fake-wav-16000hz" * 2000)
    @patch("app.api.asr._transcribe_audio", new_callable=AsyncMock)
    async def test_non_runtime_error_returns_503_not_500(self, mock_transcribe, mock_convert):
        """#3944 非 RuntimeError（dashscope InputRequired/InvalidParameter/NetworkError 等）
        此前裸 500；兜底后返回友好 503「语音识别服务暂时不可用，请稍后重试」，绝不是 500"""
        from app.api.asr import transcribe_audio
        from fastapi import HTTPException

        mock_transcribe.side_effect = ValueError("dashscope InvalidParameter: params invalid")
        with pytest.raises(HTTPException) as exc:
            await transcribe_audio(
                audio=_mock_file(b"\x00" * 64 * 1024),
                current_user=MagicMock(tenant_id=1),
            )
        assert exc.value.status_code == 503
        assert exc.value.status_code != 500
        assert "暂时不可用" in exc.value.detail


class TestAsrLogger:
    """#3944 日志统一走 loguru（全项目规范）；标准库默认 handler 生产会丢弃 info 日志"""

    def test_logger_is_loguru_singleton(self):
        from app.api import asr
        from loguru import logger as loguru_logger
        assert asr.logger is loguru_logger


class TestAsrRejectLogging:
    """#7310 生产排查教训：拒收必须把**原因 + 读数**打进日志

    2026-10-19 生产：7 次 400 在 ai-agent 日志里只留 `status=400 | duration=3ms`，
    真实原因（0 字节音频）只能靠 **nginx 响应体字节数反解**才定位到 ⇒ 四个拒收分支
    各补一条带 `size` / `filename` / `content_type` 的 warning。

    判据覆盖**全部四条**拒收分支；新增一条拒收分支却不记日志时这里不会自动红
    （PR body 已按 §8 登记「未固化项」，不粉饰）。
    """

    @pytest.mark.parametrize(
        "data,expect",
        [
            (b"", "音频为空"),
            (b"\x00" * 120, "音频过小"),
            (b"\x00" * (11 * 1024 * 1024), "音频过大"),
            (b"\x00" * (2 * 1024 * 1024), "时长超限"),
        ],
        ids=["empty", "tiny", "oversize", "too-long"],
    )
    @patch("app.api.asr._transcribe_audio", new_callable=AsyncMock)
    async def test_each_reject_branch_logs_reason_and_size(self, mock_transcribe, data, expect):
        from app.api.asr import transcribe_audio
        from fastapi import HTTPException

        with patch("app.api.asr.logger") as mock_logger:
            with pytest.raises(HTTPException):
                await transcribe_audio(
                    audio=_mock_file(data),
                    current_user=MagicMock(tenant_id=1),
                )

        logged = " ".join(str(call.args[0]) for call in mock_logger.warning.call_args_list)
        assert expect in logged, f"拒收日志缺少原因「{expect}」：{logged}"
        assert f"size={len(data)}" in logged, f"拒收日志缺少读数 size={len(data)}：{logged}"
        mock_transcribe.assert_not_called()


class TestMaasEndpointAndCredential:
    """issue #7661：语音切到阿里云 MaaS（token-plan）+ 旧百炼 key 退役。

    这两条都是「静默错」形态：端点没拨过去 ⇒ SDK 照旧打 dashscope.aliyuncs.com（新 key → 401）；
    key 回落 PRIMARY ⇒ 缺 ASR_API_KEY 时拿 DeepSeek key 去请求（也 401，但错因不可见）。
    """

    def test_recognition_uses_maas_model_endpoint_and_key(self, monkeypatch):
        import asyncio

        import dashscope

        from app.api import asr

        monkeypatch.setattr(asr.settings, "ASR_API_KEY", "sk-maas-test")
        monkeypatch.setattr(asr.settings, "ASR_MODEL", "qwen-audio-3.0-realtime-plus")
        monkeypatch.setattr(
            asr.settings,
            "ASR_WEBSOCKET_BASE_URL",
            "wss://token-plan.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference",
        )
        # 默认值来自 SDK（dashscope.aliyuncs.com）；monkeypatch 负责测试后复原，避免污染其它用例
        monkeypatch.setattr(
            dashscope, "base_websocket_api_url",
            "wss://dashscope.aliyuncs.com/api-ws/v1/inference", raising=False,
        )
        monkeypatch.setattr(asr, "_convert_to_wav", lambda data, fmt: b"wav-bytes")

        captured = {}
        built = []

        class _Sentence:
            def get_sentence(self):
                return {"sentence_id": 1, "text": "帮我查订单"}

        class _FakeRecognition:
            def __init__(self, **kwargs):
                captured.update(kwargs)
                self._cb = kwargs["callback"]
                self.frames = []
                self.stopped = False
                built.append(self)

            def start(self):
                self._cb.on_event(_Sentence())

            def send_audio_frame(self, data):
                self.frames.append(data)

            def stop(self):
                self.stopped = True

        monkeypatch.setattr(asr, "Recognition", _FakeRecognition)

        text = asyncio.run(asr._transcribe_audio(b"audio", format="wav", sample_rate=16000))

        assert captured["model"] == "qwen-audio-3.0-realtime-plus"
        assert captured["api_key"] == "sk-maas-test"
        assert dashscope.base_websocket_api_url == (
            "wss://token-plan.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference"
        )
        assert text == "帮我查订单"
        # 送帧/收尾确实发生（否则「识别成功」可能只是一次空跑）
        assert built[0].frames == [b"wav-bytes"]
        assert built[0].stopped

    def test_missing_key_fails_closed_and_never_uses_primary(self, monkeypatch):
        import asyncio

        from app.api import asr

        monkeypatch.setattr(asr.settings, "ASR_API_KEY", "")
        monkeypatch.setattr(asr.settings, "PRIMARY_API_KEY", "sk-deepseek-primary")
        built = []
        monkeypatch.setattr(asr, "Recognition", lambda **kw: built.append(kw))

        with pytest.raises(ValueError) as excinfo:
            asyncio.run(asr._transcribe_audio(b"audio", format="wav", sample_rate=16000))

        assert "ASR_API_KEY" in str(excinfo.value)
        assert built == [], "缺 ASR_API_KEY 时不得构造 Recognition（更不得用 PRIMARY key 顶）"

class TestInternalTranscribe:
    """微信客服内部转写（issue #9558）：失败一律 success=false，绝不给同步轮 5xx。"""

    def _post(self, test_client, data=b"x" * 2048):
        return test_client.post(
            "/api/internal/asr/transcribe",
            files={"audio": ("voice.amr", data, "audio/amr")},
        )

    def test_requires_service_token(self, test_client):
        r = self._post(test_client)
        assert r.status_code in (401, 403)

    def test_failure_is_soft(self, test_client):
        from app.utils.auth import verify_service_token

        test_client.app.dependency_overrides[verify_service_token] = lambda: True
        try:
            with patch("app.api.asr._transcribe_audio",
                       new=AsyncMock(side_effect=RuntimeError("ASR_API_KEY 未配置"))):
                r = self._post(test_client)
        finally:
            test_client.app.dependency_overrides.clear()
        assert r.status_code == 200
        body = r.json()
        assert body["success"] is False
        assert "ASR_API_KEY" in (body["error"] or "")

    def test_success_returns_text(self, test_client):
        from app.utils.auth import verify_service_token

        test_client.app.dependency_overrides[verify_service_token] = lambda: True
        try:
            with patch("app.api.asr._transcribe_audio", new=AsyncMock(return_value="我想订一套客厅窗帘")):
                r = self._post(test_client)
        finally:
            test_client.app.dependency_overrides.clear()
        body = r.json()
        assert body["success"] is True
        assert body["text"] == "我想订一套客厅窗帘"

    def test_tiny_audio_is_rejected_without_calling_asr(self, test_client):
        from app.utils.auth import verify_service_token

        test_client.app.dependency_overrides[verify_service_token] = lambda: True
        try:
            with patch("app.api.asr._transcribe_audio", new=AsyncMock()) as fake:
                r = self._post(test_client, data=b"x" * 10)
        finally:
            test_client.app.dependency_overrides.clear()
        assert r.json()["success"] is False
        fake.assert_not_called()
