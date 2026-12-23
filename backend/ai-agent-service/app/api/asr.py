"""
语音识别（ASR）API — 阿里云 MaaS 实时识别（qwen-audio 系列）

POST /api/chat/transcribe
  接收音频文件，返回转写文本。

端点与凭据（issue #7661，用户 2026-10-24 裁定）：语音面切到 MaaS（token-plan）host，
`ASR_API_KEY` 与 `ASR_WEBSOCKET_BASE_URL` 都由环境注入；**不再回落 PRIMARY_API_KEY**
（那是 DeepSeek 的 key，打到百炼只会 401 —— 缺 key 必须 fail-closed，不能静默拿错 key）。

两条通道（issue #8987，按 `ASR_MODE` 分派，默认 realtime 不改既有部署行为）：
  · `realtime` = WebSocket 实时流式识别（`Recognition`），既有通道，保留为回滚口；
  · `http`     = Token Plan **非实时**识别（`qwen-audio-3.0-asr-flash`），走与生图
                 **完全相同**的多模态端点。🔴 `parameters.format` 必填（见 `_transcribe_http`）。
"""

from __future__ import annotations

import base64
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Optional

import dashscope
import httpx
from dashscope.audio.asr.recognition import Recognition, RecognitionCallback
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from loguru import logger
from pydantic import BaseModel, Field

from app.utils.auth import get_current_user, verify_service_token, UserIdentity
from app.config import settings

router = APIRouter(tags=["ASR"])

# 支持的音频格式
SUPPORTED_MIME_TYPES = {
    "audio/wav", "audio/wave", "audio/x-wav",
    "audio/webm",
    "audio/mp4", "audio/mpeg",
    "audio/ogg", "audio/opus",
}

MAX_AUDIO_SIZE = 10 * 1024 * 1024  # 10 MB
MAX_AUDIO_DURATION_S = 60          # 最长 60 秒
# #2984：低于该大小视为无效/空录音（浏览器空口语录音的 webm 容器最小也有几 KB，
# 前置拦截避免空音频裸 500 与白白消耗 ASR 免费额度）
MIN_AUDIO_SIZE = 1024

# Token Plan 非实时识别的等待上限（issue #8987）：单次音频 ≤5 分钟，识别本身是秒级；
# 30s 已够长。**别照抄生图的 240s** —— 那是「生成」耗时，识别不是。
ASR_HTTP_TIMEOUT_S = 30.0

# 非实时通道的音频封装形态（`parameters.format` 必填，必须与实际载荷一致）
ASR_HTTP_FORMAT = "wav"
ASR_HTTP_SAMPLE_RATE = 16000


class ASRError(RuntimeError):
    """语音识别失败的**语义分类**基类（对外仍按 `transcribe_audio` 的既有口径映射）。

    全部继承 RuntimeError：端点层与既有调用方/测试都按 RuntimeError 处理。
    """


class ASRAuthError(ASRError):
    """凭证 / 权限失败（HTTP 401/403）—— **账号级**问题，重试永远不会好（换 Key 才会）。"""


class ASRQuotaError(ASRError):
    """配额 / 限流（HTTP 429）—— 等额度或换套餐才会好。"""


class ASRUnavailableError(ASRError):
    """上游暂时不可用（5xx / 网络失败 / 非 JSON 响应）—— 可以稍后重试。"""


class ASRNoSpeechError(ASRError):
    """没有识别出文本（静音 / 无有效语音）⇒ 端点映射 400「未识别到语音内容」。"""


def _log_reject(reason: str, tenant_id, size: int, filename: Optional[str], content_type: Optional[str]) -> None:
    """拒收必须**原因可读**（#7310：2026-10-19 生产 7 次 400 只记 `status=400`，
    真实原因「0 字节音频」只能靠 nginx 响应体字节数反解才定位到）
    """
    logger.warning(
        f"ASR 拒收：{reason} | tenant={tenant_id}, size={size} bytes, "
        f"filename={filename!r}, content_type={content_type!r}"
    )


class TranscribeResponse(BaseModel):
    """语音转文字响应"""
    text: str = Field(description="转写文本")
    language: str = Field(default="zh", description="识别语言")
    duration_ms: float = Field(default=0, description="音频时长（毫秒）")


class _CollectorCallback(RecognitionCallback):
    """收集 ASR 识别结果（按 sentence_id 保留每句最新文本，拼接完整转写）

    缺陷修复（B 端语音「只能识别后半段」）：旧实现只取 sentences[-1]（最后一句），
    实时识别服务对带停顿的多句语音会逐句返回，
    用户说的前半句（如"你好"）被整段丢弃。现按 sentence_id 保留每句最新
    文本（partial 中间结果被同句后续事件自然覆盖），full_text 拼接全部句子。
    """

    def __init__(self):
        self._by_sentence: dict[int, str] = {}

    def on_event(self, result) -> None:
        sentence = result.get_sentence()
        if sentence and sentence.get("text"):
            text = sentence["text"].strip()
            if text:
                self._by_sentence[sentence.get("sentence_id", 0)] = text

    @property
    def full_text(self) -> str:
        """完整文本 = 拼接所有句子的最新结果（dict 保持句子首见顺序）"""
        return "".join(self._by_sentence.values())


def _convert_to_wav(audio_data: bytes, source_format: str) -> bytes:
    """用 ffmpeg 将任意音频格式转为 16kHz mono WAV（PCM）

    DashScope Recognition 只支持原始 PCM/WAV 或裸编码流（opus/aac），
    不支持 WebM/MP4 等容器格式，因此需要先转码。
    """
    if source_format == "wav":
        # 确保采样率和声道正确
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp_in:
            tmp_in.write(audio_data)
            tmp_in.flush()
            tmp_in_path = tmp_in.name

        tmp_out_path = tempfile.NamedTemporaryFile(suffix=".wav", delete=False).name
        try:
            subprocess.run(
                ["ffmpeg", "-y", "-i", tmp_in_path,
                 "-ar", "16000", "-ac", "1", "-f", "wav", tmp_out_path],
                capture_output=True, check=True, timeout=10,
            )
            return Path(tmp_out_path).read_bytes()
        finally:
            Path(tmp_in_path).unlink(missing_ok=True)
            Path(tmp_out_path).unlink(missing_ok=True)
    else:
        # WebM/MP3/opus → 统一转 WAV
        with tempfile.NamedTemporaryFile(suffix=f".{source_format}", delete=False) as tmp_in:
            tmp_in.write(audio_data)
            tmp_in.flush()
            tmp_in_path = tmp_in.name

        tmp_out_path = tempfile.NamedTemporaryFile(suffix=".wav", delete=False).name
        try:
            subprocess.run(
                ["ffmpeg", "-y", "-i", tmp_in_path,
                 "-ar", "16000", "-ac", "1", "-f", "wav", tmp_out_path],
                capture_output=True, check=True, timeout=10,
            )
            return Path(tmp_out_path).read_bytes()
        except subprocess.CalledProcessError as e:
            logger.error(f"ffmpeg 转码失败: {e.stderr.decode()[:200]}")
            raise RuntimeError("音频格式转换失败") from e
        finally:
            Path(tmp_in_path).unlink(missing_ok=True)
            Path(tmp_out_path).unlink(missing_ok=True)


def _apply_asr_endpoint() -> None:
    """把 dashscope SDK 的实时识别端点指到 MaaS host（issue #7661）。

    `Recognition` 没有实例级 endpoint 参数，只读模块级 `dashscope.base_websocket_api_url`
    （SDK 自己的 MaaS 形态见 dashscope/common/env.py）⇒ 在这里一处设置。
    `ASR_WEBSOCKET_BASE_URL` 为空则不覆盖（= 用 SDK 默认 dashscope.aliyuncs.com，留作回滚口）。
    """
    url = (settings.ASR_WEBSOCKET_BASE_URL or "").strip()
    if url:
        dashscope.base_websocket_api_url = url


def _extract_http_text(data: dict) -> str:
    """从 Token Plan 非实时响应里取识别文本（issue #8987）。

    主口径 = **`output.text`**（官方契约）；`output.sentence.text` 是句子级形态；
    2026-11-21 实测打印的响应里顶层也出现过 `text` ⇒ 三者按此顺序取，取不到再判「没识别到」。
    """
    output = data.get("output") if isinstance(data, dict) else None
    output = output if isinstance(output, dict) else {}
    sentence = output.get("sentence") if isinstance(output.get("sentence"), dict) else {}
    for candidate in (output.get("text"), sentence.get("text"), data.get("text")):
        text = str(candidate or "").strip()
        if text:
            return text
    return ""


async def _transcribe_http(
    audio_data: bytes,
    format: str,
    language_hints: list[str],
    api_key: str,
) -> str:
    """Token Plan **非实时**识别（issue #8987）：端点与生图**完全相同**。

    形态（官方契约 + 2026-11-21 生产实测，见 docs/deployment/voice-asr-token-plan.md）：
      POST <ASR_HTTP_URL>
      {"model": "qwen-audio-3.0-asr-flash",
       "input": {"messages": [{"role": "user", "content": [
           {"type": "input_audio", "input_audio": {"data": "data:audio/wav;base64,…"}}]}]},
       "parameters": {"format": "wav", "sample_rate": 16000, "language_hints": ["zh"]}}

    🔴 **`parameters.format` 必填** —— 少了它网关直接回 `400 {}`（**空 body**，实测 ~90ms 拒单，
    没有 message 可读，极难排查）。判据 = tests/test_asr_http_mode.py 的请求体断言。
    """
    # 统一转 16kHz mono WAV：`parameters.format` 必须与实际载荷一致（不同格式会 400）
    wav_data = _convert_to_wav(audio_data, format)
    body = {
        "model": settings.ASR_HTTP_MODEL,
        "input": {"messages": [{"role": "user", "content": [
            {
                "type": "input_audio",
                "input_audio": {
                    "data": "data:audio/wav;base64," + base64.b64encode(wav_data).decode("ascii"),
                },
            },
        ]}]},
        "parameters": {
            "format": ASR_HTTP_FORMAT,
            "sample_rate": ASR_HTTP_SAMPLE_RATE,
            "language_hints": language_hints,
        },
    }

    try:
        async with httpx.AsyncClient(timeout=ASR_HTTP_TIMEOUT_S) as client:
            resp = await client.post(
                settings.ASR_HTTP_URL,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
            )
    except Exception as e:
        # 只记**异常类型**：httpx 的异常消息可能带完整请求（含 Bearer 头）
        logger.error(f"ASR HTTP 通道网络失败: {type(e).__name__}")
        raise ASRUnavailableError("语音识别服务暂时不可用，请稍后重试") from e

    if resp.status_code != 200:
        # 🔴 只记状态码：**不记 key、不记响应体**（响应体可能回显请求片段）
        logger.warning(f"ASR HTTP 通道失败: status={resp.status_code}")
        if resp.status_code in (401, 403):
            raise ASRAuthError(f"语音识别凭证无效（HTTP {resp.status_code}）")
        if resp.status_code == 429:
            raise ASRQuotaError("语音识别配额已用尽（HTTP 429），请稍后重试")
        if resp.status_code == 400:
            logger.warning("ASR HTTP 通道 400：先查 parameters.format 是否缺失（契约必填）")
        raise ASRUnavailableError(f"语音识别服务暂时不可用（HTTP {resp.status_code}）")

    try:
        data = resp.json()
    except Exception as e:
        logger.error(f"ASR HTTP 通道响应不是 JSON: {type(e).__name__}")
        raise ASRUnavailableError("语音识别服务暂时不可用，请稍后重试") from e

    text = _extract_http_text(data)
    if not text:
        raise ASRNoSpeechError("未识别到语音内容，请检查音频输入")
    return text


async def _transcribe_audio(
    audio_data: bytes,
    format: str,
    sample_rate: int = 16000,
    language_hints: Optional[list[str]] = None,
) -> str:
    """调用 DashScope ASR 转写音频

    Args:
        audio_data: 原始音频字节
        format: 音频格式 (wav, pcm, mp3 等)
        sample_rate: 采样率
        language_hints: 语言提示列表，如 ["zh"], ["yue"]

    Returns:
        转写文本
    """
    if language_hints is None:
        language_hints = [settings.ASR_LANGUAGE_HINTS]

    # 旧百炼 key 退役（issue #7661）：**不回落** PRIMARY_API_KEY（DeepSeek key），缺就 fail-closed
    api_key = settings.ASR_API_KEY
    if not api_key:
        raise ValueError("ASR_API_KEY 未配置")

    # 通道分派（issue #8987）：默认 realtime = 既有实时流式识别，行为**逐字不变**；
    # `http` = Token Plan 非实时通道（与生图同一个多模态端点）。实时通道保留为回滚口。
    if settings.ASR_MODE == "http":
        return await _transcribe_http(
            audio_data, format=format, language_hints=language_hints, api_key=api_key,
        )

    _apply_asr_endpoint()

    callback = _CollectorCallback()

    # 统一转为 16kHz mono WAV，兼容浏览器 WebM/MP4 容器格式
    wav_data = _convert_to_wav(audio_data, format)

    recognition = Recognition(
        model=settings.ASR_MODEL,
        format="wav",
        sample_rate=16000,
        language_hints=language_hints,
        callback=callback,
        api_key=api_key,
    )

    try:
        recognition.start()
        recognition.send_audio_frame(wav_data)
        recognition.stop()
    except Exception as e:
        logger.error(f"ASR 识别失败: {e}", exc_info=True)
        raise RuntimeError("语音识别服务暂时不可用，请稍后重试") from e

    text = callback.full_text
    if not text:
        raise RuntimeError("未识别到语音内容，请检查音频输入")

    return text


def _get_audio_format(filename: str, content_type: Optional[str]) -> tuple[str, int]:
    """从文件名和 Content-Type 推断音频格式和采样率"""
    # WebM 格式（浏览器 MediaRecorder 默认，Opus 编码 → DashScope 用 opus）
    if content_type and "webm" in content_type:
        return "opus", 16000
    if filename and filename.lower().endswith(".webm"):
        return "opus", 16000

    # WAV 格式
    if content_type and "wav" in content_type:
        return "wav", 16000
    if filename and filename.lower().endswith(".wav"):
        return "wav", 16000

    # MP3 格式
    if content_type and "mpeg" in content_type:
        return "mp3", 16000
    if filename and filename.lower().endswith((".mp3", ".mpeg")):
        return "mp3", 16000

    # 微信客服语音（issue #9557）：mime 常为 `audio/amr`、文件 `voice.amr` —— 必须把源格式给对
    # （`_convert_to_wav` 的临时文件后缀跟着它；ffmpeg 再按内容解码成 16k mono wav）。
    if content_type and "amr" in content_type:
        return "amr", 8000
    if filename and filename.lower().endswith(".amr"):
        return "amr", 8000

    # 默认 WAV
    return "wav", 16000


@router.post("/chat/transcribe", response_model=TranscribeResponse)
async def transcribe_audio(
    audio: UploadFile = File(..., description="音频文件（WAV/WebM/MP3）"),
    language: Optional[str] = None,
    current_user: UserIdentity = Depends(get_current_user),
) -> TranscribeResponse:
    """语音转文字

    接收音频文件，调用 DashScope ASR 进行语音识别，返回转写文本。

    - **audio**: 音频文件，支持 WAV/WebM/MP3，最大 10MB，最长 60 秒
    - **language**: 语言提示，如 zh（中文）、yue（粤语）、wuu（吴语），默认 zh
    """
    # 校验文件大小与有效性（#2984：空/极小音频给友好 400，不再裸 500）
    audio_data = await audio.read()
    if len(audio_data) == 0:
        _log_reject("音频为空", current_user.tenant_id, len(audio_data), audio.filename, audio.content_type)
        raise HTTPException(status_code=400, detail="音频文件为空，未检测到声音")
    if len(audio_data) < MIN_AUDIO_SIZE:
        # 极小文件 = 空口录音/误触录音，ASR 无法识别，前置拦截省一次外部调用
        _log_reject("音频过小", current_user.tenant_id, len(audio_data), audio.filename, audio.content_type)
        raise HTTPException(status_code=400, detail="未检测到有效音频内容，录音可能过短或麦克风未开启")
    if len(audio_data) > MAX_AUDIO_SIZE:
        _log_reject("音频过大", current_user.tenant_id, len(audio_data), audio.filename, audio.content_type)
        raise HTTPException(status_code=400, detail=f"音频文件过大，最大 {MAX_AUDIO_SIZE // 1024 // 1024}MB")

    # 推断格式
    audio_format, sample_rate = _get_audio_format(
        audio.filename or "", audio.content_type
    )

    # 校验音频时长：根据格式估算，防止绕过前端 60s 限制
    if audio_format == "wav":
        # WAV PCM: 字节 / (采样率 * 2字节/sample * 1声道)
        estimated_s = len(audio_data) / (sample_rate * 2)
    else:
        # WebM/MP3 有损压缩，按较高码率 128kbps 估算
        estimated_s = len(audio_data) / (128 * 1024 / 8)
    if estimated_s > MAX_AUDIO_DURATION_S + 5:  # 5s 容差
        _log_reject(
            f"时长超限（约 {int(estimated_s)}s）",
            current_user.tenant_id,
            len(audio_data),
            audio.filename,
            audio.content_type,
        )
        raise HTTPException(
            status_code=400,
            detail=f"音频时长约 {int(estimated_s)}s，超过上限 {MAX_AUDIO_DURATION_S}s",
        )

    # 语言提示
    language_hints = [language] if language else [settings.ASR_LANGUAGE_HINTS]

    # 调用 ASR（#2984/#3944：识别失败/服务不可用 → 友好 4xx/5xx，不向客户端泄漏裸 500；
    # 兜底捕获全部 Exception——dashscope 的 InputRequired/InvalidParameter/NetworkError 等
    # 非 RuntimeError 异常此前直接裸 500）
    start_ts = time.monotonic()
    try:
        text = await _transcribe_audio(
            audio_data,
            format=audio_format,
            sample_rate=sample_rate,
            language_hints=language_hints,
        )
    except Exception as e:
        logger.error(f"ASR failed for tenant {current_user.tenant_id}: {type(e).__name__}: {e}")
        message = str(e)
        if "未识别到语音内容" in message:
            # 静音/无有效语音 → 用户可理解的重试提示（400）
            raise HTTPException(status_code=400, detail="未识别到语音内容，请靠近麦克风重新录音") from e
        if "ASR_API_KEY" in message:
            raise HTTPException(status_code=503, detail="语音识别服务未配置，请联系管理员") from e
        # 上游（DashScope/网络）异常 → 503 表示服务暂时不可用
        raise HTTPException(status_code=503, detail="语音识别服务暂时不可用，请稍后重试") from e

    logger.info(
        f"ASR transcribe: tenant={current_user.tenant_id}, "
        f"format={audio_format}, size={len(audio_data)} bytes, "
        f"language={language_hints[0]}, text_len={len(text)}, "
        f"elapsed_ms={(time.monotonic() - start_ts) * 1000:.1f}"
    )

    # 估算音频时长（WAV: 字节 / (采样率 * 2字节/采样 * 1声道)）
    duration_ms = len(audio_data) / (sample_rate * 2) * 1000

    return TranscribeResponse(
        text=text,
        language=language_hints[0],
        duration_ms=round(duration_ms),
    )

class InternalTranscribeResponse(BaseModel):
    """内部（微信客服）转写结果：**永不抛 5xx** —— 调用方是同步 worker，失败必须能降级。"""

    success: bool
    text: Optional[str] = None
    error: Optional[str] = None


@router.post("/internal/asr/transcribe", response_model=InternalTranscribeResponse)
async def internal_transcribe(
    audio: UploadFile = File(..., description="音频文件（微信客服语音：silk/amr，或转码后的 wav）"),
    language: Optional[str] = None,
    authorized: bool = Depends(verify_service_token),
) -> InternalTranscribeResponse:
    """微信客服内部转写（issue #9558）。

    与 `/api/chat/transcribe` 同一套识别内核（`_transcribe_audio`），差别只有两条：

    1. 鉴权走 **Service Token**（admin-api 调，没有用户态）；
    2. 失败**不抛 HTTP 错误**，一律 `success=false` + `error` —— 调用方据此降级成「请用文字」，
       绝不允许因为 ASR 不可用把微信客服的同步轮打死。
    """
    data = await audio.read()
    if len(data) < MIN_AUDIO_SIZE:
        return InternalTranscribeResponse(success=False, error="音频过小或为空")
    if len(data) > MAX_AUDIO_SIZE:
        return InternalTranscribeResponse(success=False, error=f"音频过大（>{MAX_AUDIO_SIZE} 字节）")

    audio_format, sample_rate = _get_audio_format(audio.filename or "", audio.content_type)
    hints = [language] if language else [settings.ASR_LANGUAGE_HINTS]
    try:
        text = await _transcribe_audio(
            data, format=audio_format, sample_rate=sample_rate, language_hints=hints
        )
    except Exception as e:  # noqa: BLE001 —— 内部面：失败必须可降级，不能冒泡
        logger.warning(f"[kf-asr] 转写失败：{type(e).__name__}: {e}")
        return InternalTranscribeResponse(success=False, error=f"{type(e).__name__}: {e}"[:200])
    if not text or not text.strip():
        return InternalTranscribeResponse(success=False, error="空转写结果")
    logger.info(f"[kf-asr] 转写成功 format={audio_format} size={len(data)} text_len={len(text)}")
    return InternalTranscribeResponse(success=True, text=text.strip())
