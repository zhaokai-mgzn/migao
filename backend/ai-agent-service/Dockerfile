# AI Agent Service Dockerfile
# 构建: docker build -t ai-agent-service .

FROM python:3.11-slim

WORKDIR /app

# 安装系统依赖（含 ffmpeg 用于音频转码 + tzdata 保证容器时区可解析）
#
# ── APT_MIRROR 参数化（issue #5814：C′ 服务器侧构建）──────────────────────────
# 默认值 = **不改写 sources.list** ⇒ GitHub 托管 runner 上的行为**逐字不变**（双架构安全）。
# 只有服务器侧构建显式传 `--build-arg APT_MIRROR=mirrors.aliyun.com` 才换源。
#
# 为什么非参数化不可（**实测**，issue #5814 的施工单）：
# | 源 | 实测 |
# |---|---|
# | `deb.debian.org`（默认，从国内） | **4009 s（67 min）仍未下完 189 MB** —— 只下到第 164/≈240 个包 |
# | `mirrors.aliyun.com` | 吞吐 **855.6 KB/s**（vs 94.9 KB/s，≈9×；连接延迟 0.014s vs 0.346s）⇒ apt 步 **1100 s** |
# ⇒ 不换源时「服务器侧构建」光是 apt 就 >1 小时，比现状 40 分钟卡死更差 ⇒ 该方案不成立。
#
# ⚠️ 这一层**不打印** `sources.list` 内容：BuildKit 会把 apt 源写进层缓存元数据，
#    但那是 apt 自身行为，与本 ARG 无关；此处刻意不新增任何 `echo`/`cat`。
ARG APT_MIRROR=deb.debian.org
RUN if [ "$APT_MIRROR" != "deb.debian.org" ]; then \
      sed -i -e "s|deb.debian.org|${APT_MIRROR}|g" -e "s|security.debian.org|${APT_MIRROR}|g" \
          /etc/apt/sources.list.d/debian.sources 2>/dev/null \
       || sed -i -e "s|deb.debian.org|${APT_MIRROR}|g" -e "s|security.debian.org|${APT_MIRROR}|g" \
          /etc/apt/sources.list 2>/dev/null \
       || { echo "❌ APT_MIRROR=${APT_MIRROR} 换源失败：找不到可改写的 apt sources 文件（拒绝静默继续用默认源）" >&2; exit 1; }; \
    fi && \
    apt-get update && \
    apt-get install -y --no-install-recommends gcc libpq-dev ffmpeg tzdata && \
    rm -rf /var/lib/apt/lists/*

# 统一时区 UTC+8（所有系统/agent 业务时间均为北京时间）
ENV TZ=Asia/Shanghai

# 复制并安装 Python 依赖
#
# ⚠️ 同一族的口径（issue #5814 §四.2）：CI 现在传 `--build-arg PIP_INDEX_URL=https://pypi.org/simple/`
#    = **境外源**（在 GitHub 托管 runner 上是对的）；**服务器侧构建必须改传国内 PyPI 镜像**
#    （实测 pip 步 675 s @国内镜像），否则 pip 会成为下一个瓶颈。
#    本 Dockerfile 的默认值**保持原样**（阿里云镜像）⇒ 不改 CI 行为，只把选择权交给调用方。
ARG PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt -i ${PIP_INDEX_URL} --trusted-host mirrors.aliyun.com --trusted-host pypi.org --trusted-host files.pythonhosted.org

# 复制应用代码
COPY . .

# 创建非 root 用户
RUN addgroup --system app && adduser --system --ingroup app app

# 创建日志目录并赋权
RUN mkdir -p logs && chown -R app:app logs

# ── 构建身份（issue #8203；审计 P1-01）────────────────────────────────────────
# 与 `backend/admin-api/Dockerfile` **同名同口径**；值由 `deploy/swas/deploy.sh` 的
# `--build-arg MIGAO_BUILD_SHA=… --build-arg MIGAO_BUILT_AT=…` 注入（C′ 服务器侧构建同样传）。
# 🔴 `ARG` 只在构建期存在 ⇒ **必须 `ENV` 转成运行期环境变量**，否则容器里 `os.environ` 读不到、
#    `/version` 恒为空串（「探不到」看着像「没注入」，排查会走偏）。
# 默认空串（不是 `unknown`）：未注入时端点报空 = 探不到，**不伪造**。
# ⚠️ 位置必须在所有 RUN（apt / pip / adduser）**之后**（issue #10363）：每次部署 sha 都会变，
#    放在依赖层之前会把 pip 层一起打失效（测试环境实测每次重装 ~20min）。
ARG MIGAO_BUILD_SHA=""
ARG MIGAO_BUILT_AT=""
ENV MIGAO_BUILD_SHA=$MIGAO_BUILD_SHA
ENV MIGAO_BUILT_AT=$MIGAO_BUILT_AT

USER app:app

EXPOSE 8000

# 健康检查
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health')" || exit 1

# ── 优雅退出（M1-b，issue #9098）──────────────────────────────────────────────
# `--timeout-graceful-shutdown 200`：SIGTERM 后**先不再接新连接**，再把在途请求（含正在
# 生成的 SSE 流）做完，最多等 200s。取值 = SSE 最长流 180s
# （app/api/chat.py 的 `stream_timeout=180`）+ 20s 余量；必须 **≤** compose 的
# `stop_grace_period: 210s`（docker 从 SIGTERM 起算到那个值就 SIGKILL）。
# ⚠️ 本行是**唯一**生效位置：compose 里**没有** `command:` 覆盖它（覆盖了这里的参数就是死配置）。
# 判据（会红）：tests/unit_ci_workflows/test_zero_downtime_m1_cutover.py
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--timeout-keep-alive", "65", "--timeout-graceful-shutdown", "200"]
