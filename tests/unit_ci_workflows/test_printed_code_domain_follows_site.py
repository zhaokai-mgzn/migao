# case_ids: MC-012
# （沿用 tests/unit_ci_workflows/** 的既有惯例：CI / 部署结构类 L0 不变式统一挂 MC-012。）
"""印刷品二维码的**基域**必须与站点域名同源（issue #9884）。

## 病根（2026-12-15 生产现场）

生产（cytda.com）打出来的水洗唛，扫码落在 `https://app.migaozn.com/s/<短码>` —— **测试域**。
链条三段：

1. 纸上的 URL 由 admin-api 拼（`/s/` 部位码·水洗唛、`/o/` 加工单纸、`/i/` 入库标签共用
   `migao.worker.short-link-base-url`）；
2. 该键在 `application.yml` 里**不存在**，缺省值只写在 Java 的 `@Value` 上 = `https://app.migaozn.com`；
3. `deploy/` + `.github/` 全仓 **0 处**设置它 ⇒ 生产照缺省值印码，**没有任何判据会变红**
   （事故面是工人手机：生产短码在测试库不存在 ⇒ `/s/<码>` 返回 404 空体且无 Content-Type
   ⇒ 微信 iOS 按「下载」处理 ⇒ 弹「下载：(null)」）。

同族缺口：`deploy/swas/deploy.sh` 对 **admin-web** 产物有「不得残留 migaozn.com」的 fail-closed
断言（issue #8966），对 **admin-api** 一直缺同一把尺子 —— 本文件补的是那半边。

## 判据四层（每层都会红，红证见 PR body）

- **F1 YAML 派生**：`migao.worker.short-link-base-url` 必须写成 `https://app.${migao.public-domain}`，
  而 `migao.public-domain` = `${MIGAO_PUBLIC_DOMAIN:migaozn.com}`。
  本判据按**同一套占位符规则**求值：`MIGAO_PUBLIC_DOMAIN=cytda.com` ⇒ `https://app.cytda.com`；
  **不带 env** ⇒ 逐字等于改前的 `https://app.migaozn.com`（测试环境行为不变）。
- **F2 compose 接线**：`docker-compose.yml` 的 `admin-api` 与 `docker-compose.bluegreen.yml` 的
  `admin-api-green` 都必须把 `MIGAO_PUBLIC_DOMAIN` 传进容器（缺省 `migaozn.com`）。
  少一个 ⇒ 绿容器（预验证）与正式容器的印刷域不同源，「预验证通过」不再代表上线正确。
- **F3 fail-closed 断言体**：从 `deploy/swas/deploy.sh` 的
  `# >>> printed-code-domain-assert` 块里**抽出来真跑**（临时 compose 文件 + 受控的 export 状态），
  三态必须分得清：`0` 同源 / `1` 键缺失·未 export·与站点域名不一致（各自具名读数）/ `3` compose 文件不在。
  **不许**只 grep 关键字（那正是「看着在、实际一个请求都不拦」的形态），也不靠 `docker compose config`
  （会让 59 条既有端到端 deploy 夹具一起红：它们只实现了自己用到的那几个 docker 子命令）。
- **F4 接线位置**：`deploy/swas/deploy.sh` 必须 `export MIGAO_PUBLIC_DOMAIN`（compose 的 `${VAR:-}`
  插值只读**进程环境**），且在**任何 `docker compose up` 之前**调用 F3 那个函数 —— 在 up 之后调用 = 不合格。
- **F5 类级守卫**：admin-api 源码里 `@Value` 的**内联缺省**只允许等于派生缺省
  （`https://app.migaozn.com`）；出现别的主机名（尤其生产域硬编码）⇒ 判红 ——
  印刷域只能有**一个**来源（站点域名），不许再长第二份。
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
APP_YML = ROOT / "backend" / "admin-api" / "src" / "main" / "resources" / "application.yml"
JAVA_MAIN = ROOT / "backend" / "admin-api" / "src" / "main" / "java"
COMPOSE = ROOT / "deploy" / "swas" / "docker-compose.yml"
COMPOSE_BG = ROOT / "deploy" / "swas" / "docker-compose.bluegreen.yml"
DEPLOY_SH = ROOT / "deploy" / "swas" / "deploy.sh"

PROD_DOMAIN = "cytda.com"
TEST_DOMAIN = "migaozn.com"
DERIVED_DEFAULT = f"https://app.{TEST_DOMAIN}"

BLOCK_START = "# >>> printed-code-domain-assert"
BLOCK_END = "# <<< printed-code-domain-assert"

PLACEHOLDER = re.compile(r"\$\{([A-Za-z0-9_.\-]+)(?::([^{}]*))?\}")
INLINE_DOMAIN = re.compile(
    # ① `@Value("${…:https://app.X}")` 形态：注解可以写全限定名（`@org.springframework…Value(`），
    #    2026-12-15 实测 `ProductionService` 就是全限定形态 ⇒ 只认 `@Value(` 的写法会**漏掉**它。
    r'@(?:[A-Za-z0-9_]+\.)*Value\(\s*"\$\{[^}]*:\s*(https?://app\.[A-Za-z0-9.\-]+)\s*\}"\s*\)'
    # ② 字段初始化器形态（`private String shortLinkBaseUrl = "https://app.X";`）—— 本仓同族缺陷就在这里。
    r'|\bString\s+shortLinkBaseUrl\s*=\s*"(https?://app\.[A-Za-z0-9.\-]+)"'
)


# ─────────────────────────── F1：YAML 派生（按 Spring 的占位符规则求值） ───────────────────────────


def _dig(cfg: dict, *keys: str):
    node = cfg
    for key in keys:
        assert isinstance(node, dict) and key in node, (
            f"application.yml 缺键：{'.'.join(keys)}（缺了就只能落回 Java 的内联缺省 = 测试域）"
        )
        node = node[key]
    return node


def _resolve(raw: str, env: dict[str, str], cfg: dict) -> str:
    """最小占位符求值器：`${KEY:default}` / `${a.b.c}`，够本仓的印刷域链路用。"""
    value = raw
    for _ in range(8):
        match = PLACEHOLDER.search(value)
        if match is None:
            return value
        key, default = match.group(1), match.group(2)
        if key == "MIGAO_PUBLIC_DOMAIN":
            replacement = env.get("MIGAO_PUBLIC_DOMAIN", default or "")
        elif key == "migao.public-domain":
            replacement = _resolve(str(_dig(cfg, "migao", "public-domain")), env, cfg)
        elif default is not None:
            replacement = default
        else:
            raise AssertionError(f"未知占位符 {key}：本判据只解析印刷域链路，出现别的引用说明接线方式变了")
        value = value[: match.start()] + replacement + value[match.end() :]
    raise AssertionError(f"占位符嵌套过深：{raw}")


def test_short_link_base_is_derived_from_site_domain() -> None:
    cfg = yaml.safe_load(APP_YML.read_text(encoding="utf-8"))
    public_domain = _dig(cfg, "migao", "public-domain")
    assert "MIGAO_PUBLIC_DOMAIN" in str(public_domain), (
        f"migao.public-domain 必须来自 MIGAO_PUBLIC_DOMAIN（现取 = {public_domain!r}）"
        " —— 硬编码域名 = 生产/测试只能有一个对"
    )

    raw = _dig(cfg, "migao", "worker", "short-link-base-url")
    assert "${" in str(raw), f"印刷品基域必须由站点域名派生（现取 = {raw!r}）—— 写成固定主机名就是本单的病根形态"
    assert _resolve(str(raw), {"MIGAO_PUBLIC_DOMAIN": PROD_DOMAIN}, cfg) == f"https://app.{PROD_DOMAIN}", (
        "生产（MIGAO_PUBLIC_DOMAIN=cytda.com）印出来的二维码必须指向 https://app.cytda.com"
    )
    assert _resolve(str(raw), {}, cfg) == DERIVED_DEFAULT, (
        "不带 MIGAO_PUBLIC_DOMAIN 时必须逐字等于改前的 https://app.migaozn.com（测试环境行为不变）"
    )


# ─────────────────────────── F2：compose 把域名传进容器 ───────────────────────────


@pytest.mark.parametrize(
    ("compose", "service"),
    [(COMPOSE, "admin-api"), (COMPOSE_BG, "admin-api-green")],
    ids=["prod-compose", "bluegreen-green"],
)
def test_compose_passes_public_domain(compose: Path, service: str) -> None:
    cfg = yaml.safe_load(compose.read_text(encoding="utf-8"))
    environment = (cfg.get("services", {}).get(service) or {}).get("environment") or {}
    assert isinstance(environment, dict), (
        f"{compose.name} 的 {service}.environment 应是映射（现取 {type(environment).__name__}）"
    )
    assert environment.get("MIGAO_PUBLIC_DOMAIN") == "${MIGAO_PUBLIC_DOMAIN:-migaozn.com}", (
        f"{compose.name} 的 {service} 没有把 MIGAO_PUBLIC_DOMAIN 传进容器"
        f"（现取 = {environment.get('MIGAO_PUBLIC_DOMAIN')!r}）⇒ 容器里只能落回 Java 内联缺省 = 测试域"
    )


# ─────────────────────── F3：断言体（从 deploy.sh 抽块真跑，三态 0/1/3） ───────────────────────


def _printed_domain_block() -> str:
    text = DEPLOY_SH.read_text(encoding="utf-8")
    assert BLOCK_START in text and BLOCK_END in text, (
        f"deploy/swas/deploy.sh 里缺印刷域断言块（标记 `{BLOCK_START}` / `{BLOCK_END}` 是判据的锚点，勿删）"
    )
    return text.split(BLOCK_START, 1)[1].split(BLOCK_END, 1)[0]


COMPOSE_SNIPPET = """services:
  admin-api:
    image: alpine:3.20
    environment:
      MIGAO_PUBLIC_DOMAIN: ${MIGAO_PUBLIC_DOMAIN:-migaozn.com}
"""


def _run_printed_domain_assert(
    exported: str | None,
    *,
    expected: str = PROD_DOMAIN,
    compose_text: str | None = COMPOSE_SNIPPET,
) -> subprocess.CompletedProcess:
    """抽块真跑：受控 export 状态 + 临时 compose 文件（不依赖 docker）。"""
    with tempfile.TemporaryDirectory() as tmp:
        workdir = Path(tmp)
        if compose_text is not None:
            (workdir / "docker-compose.yml").write_text(compose_text, encoding="utf-8")
        export_line = "" if exported is None else f"export MIGAO_PUBLIC_DOMAIN={exported}"
        script = f'{export_line}\n{_printed_domain_block()}\nprinted_code_domain_assert {expected!r} docker-compose.yml\n'
        return subprocess.run(
            ["bash", "-c", script],
            capture_output=True,
            text=True,
            cwd=workdir,
        )


def test_assert_passes_when_wired() -> None:
    result = _run_printed_domain_assert(PROD_DOMAIN)
    assert result.returncode == 0, (
        f"一致时应通过（rc={result.returncode}，stdout={result.stdout!r}，stderr={result.stderr!r}）"
    )
    assert PROD_DOMAIN in (result.stdout + result.stderr)


def test_assert_fails_when_domain_differs() -> None:
    result = _run_printed_domain_assert(TEST_DOMAIN)
    assert result.returncode == 1, f"生产域名与站点域名不一致必须判红（rc={result.returncode}）"
    combined = result.stdout + result.stderr
    assert TEST_DOMAIN in combined and PROD_DOMAIN in combined, "报错必须具名两侧读数（现值 + 期望值），否则排障要去猜"
    assert "https://app." in combined, "报错要说清后果（印刷品会指向哪个主机）"


def test_assert_fails_when_not_exported() -> None:
    """只赋值不 export：测试机看不出来（缺省恰好也是 migaozn.com），生产静默回落 —— 必须判红。"""
    result = _run_printed_domain_assert(None)
    assert result.returncode == 1, f"未 export 必须判红而不是静默通过（rc={result.returncode}）"
    assert "export" in (result.stdout + result.stderr)


def test_assert_fails_when_compose_misses_the_key() -> None:
    result = _run_printed_domain_assert(
        PROD_DOMAIN,
        compose_text="services:\n  admin-api:\n    image: alpine:3.20\n",
    )
    assert result.returncode == 1, f"compose 没传该键必须判红（rc={result.returncode}）"
    assert "MIGAO_PUBLIC_DOMAIN" in (result.stdout + result.stderr)


def test_assert_is_undeterminable_without_compose_file() -> None:
    result = _run_printed_domain_assert(PROD_DOMAIN, compose_text=None)
    assert result.returncode == 3, "compose 文件不在 = 无法判定（3），必须让调用点 fail-closed"


def test_assert_is_undeterminable_without_site_domain() -> None:
    result = _run_printed_domain_assert(PROD_DOMAIN, expected="")
    assert result.returncode == 3, "站点域名为空 = 无法判定（3），不得当 0 读"


# ─────────────────────────── F4：deploy.sh 在 up 之前调用 ───────────────────────────


def _first_code_line(text: str, needle: str) -> int | None:
    for index, line in enumerate(text.splitlines()):
        if line.lstrip().startswith("#"):
            continue
        if needle in line:
            return index
    return None


def test_deploy_exports_domain_and_asserts_before_compose_up() -> None:
    text = DEPLOY_SH.read_text(encoding="utf-8")
    assert re.search(r"^export MIGAO_PUBLIC_DOMAIN\b", text, re.M), (
        "deploy.sh 必须 export MIGAO_PUBLIC_DOMAIN —— compose 的 `${VAR:-}` 插值只读**进程环境**；"
        "不 export 时测试机看起来正常（缺省正好是 migaozn.com）而生产静默回落"
    )

    call = _first_code_line(text, "printed_code_domain_assert \"$MIGAO_PUBLIC_DOMAIN\"")
    up = _first_code_line(text, "docker compose up")
    assert call is not None, "deploy.sh 没有调用印刷域断言 printed_code_domain_assert"
    assert up is not None, "deploy.sh 里没找到 `docker compose up`（形态变了？本判据需要重新对齐）"
    assert call < up, (
        f"断言必须在 `docker compose up` **之前**（现取：断言第 {call + 1} 行 / up 第 {up + 1} 行）"
        " —— 之后调用等于错值已经进容器（印刷品不可重印）"
    )


# ─────────────────────────── F5：类级守卫（印刷域只有一个来源） ───────────────────────────


def test_no_inline_printed_domain_outside_the_single_source() -> None:
    offenders: list[str] = []
    for path in sorted(JAVA_MAIN.rglob("*.java")):
        text = path.read_text(encoding="utf-8")
        for match in INLINE_DOMAIN.finditer(text):
            found = next(group for group in match.groups() if group)
            if found != DERIVED_DEFAULT:
                offenders.append(f"{path.relative_to(ROOT)}: {found}")
    assert offenders == [], (
        f"印刷品基域的 `@Value` 内联缺省只允许是派生缺省 ({DERIVED_DEFAULT})；"
        "这些指向了别的主机 ⇒ 印刷域出现第二个来源：" + "; ".join(offenders)
    )
