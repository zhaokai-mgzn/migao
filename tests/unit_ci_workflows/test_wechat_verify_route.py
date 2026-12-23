# case_ids: MC-125
r"""根下 `.txt` **归属校验文件**的两张脸：微信小程序（`app.migaozn.com`，issue #8196）
+ 企微「可信域名」（apex `migaozn.com`，issue #9363）。

## 脸一：微信「扫普通链接二维码打开小程序」校验文件

微信后台要求把一个**根下随机的 `<一串字符>.txt`** 放在 `https://app.migaozn.com/<名字>.txt`。
两种坏形态都不会有任何东西变红：

1. **nginx 面漏了**：请求落进 `location /` 的 SPA fallback ⇒ **文件缺失也是 HTTP 200**，
   返回的是 C 端米宝的一页 HTML —— 与「校验文件内容对不上」在现场无法区分，人眼看状态码
   还会以为"文件已经在了"（同族实证：2026-09-27 线上 `/i/<任意码>` 与 `GET /` 逐字节同哈希）。
2. **落位语义错了**：发布脚本把静态根当自己家（删别的文件 / 拷了非 `.txt` / 不幂等）
   —— 那个静态根同时是 C 端 h5 的落地面（`index.html` / `js/` / `b/` / `w/` / `terminal/`）。

## 脸二：企微「可信域名」校验文件（正文 = 文件名里的随机串）

企微给**每个商户的自建应用**各生成一个 `WW_verify_<随机串>.txt`，且全部要放在**平台域名根**
（apex `migaozn.com`）。若按「把文件打进前端镜像」做，每加一个商户 = 一次构建 + 部署
⇒ 把 O(商户数) 的人工塞进交付链。实测事实：**body 恒等于文件名里的随机串**
（`WW_verify_mRPj5ZGvHWQrpeer.txt` 的 body 逐字节 = `mRPj5ZGvHWQrpeer`）⇒ 一条正则捕获即返回。

这条规则有过一次真实事故（2026-11-29 00:00，run 46161586321），**两个方向的错都踩过**：

| 写法 | 后果 |
|---|---|
| 正则**不加引号** | nginx 把 `{8,64}` 里的 `{` 当**块起始** ⇒ 正则在 `{` 处被截断 ⇒ `pcre2_compile()` 失败 ⇒ `nginx -t` 不通过 ⇒ **部署腿整腿回滚** |
| 正则**加引号** | nginx 侧没问题，但仓库里三份**朴素花括号计数**的解析器把引号里的 `{8,64}`（以及注释里提到的 `{`）当块起始 ⇒ `server { … }` 段切错 ⇒ **PR CI 假红**（#9364 因此被回退 #9367） |

⇒ 两张脸都要钉：**规则在 + 引号在（部署阻断类）+ 解析器认得出引号与注释**（`_nginx_conf.py`）。

## 判据（每条都能单独变红）

| # | 判据 | 红证（怎么让它单独变红） |
|---|---|---|
| 1 | `app.migaozn.com` 段有**唯一**一条正则 location，且是根下**单段** `.txt` 面：`try_files $uri =404`（无 proxy / 无 rewrite / 不回落任何 HTML） | 删掉该 location ⇒ 缺失文件变 `index.html`；把 `=404` 换成 `/index.html` ⇒ 直接回落；把正则放宽成 `^/.*\.txt$` ⇒ 劫持 `/b/…` |
| 2 | **nginx 语义模拟**：`/xxx.txt` 存在 ⇒ 200 该文件；**缺失 ⇒ 404**（**不是** `index.html`）；`/b/<子路由>` 仍回落 `b/index.html`；`/w/…` 不被劫持；根级 SPA 路由仍是 `index.html` | 同上三条注入，各自让对应断言变红 |
| 3 | **拷贝语义（真跑 deploy.sh 的那一段）**：只拷 `*.txt`；**只增/覆盖、不删**；**幂等**（连跑两次逐字节一致）；父目录 `index.html` 哈希不变 | 把 `cp -f` 换成 `rsync --delete` / 去掉 `*.txt` 过滤 ⇒ 红 |
| 4 | **跳过必须出声且不拖垮部署**：源目录不存在 / 为空 / 静态根不存在 ⇒ 退出码 `0` + 明确提示 | 静默 `exit 1` / 静默什么都不做 ⇒ 红 |
| 5 | **仓库不许编文件名/内容**：用户拿到的**真文件可以提交**（部署只从源码包取），但不许出现 `example/sample/…` 这类**伪造/占位**文件；README 必须写清「原样放进、别改名」 | 塞一个 `example.txt` / 内容写 TODO ⇒ 红 |
| 6 | **企微通用规则·语义**（apex）：`/WW_verify_<8–64 位字母数字>.txt` ⇒ `200` 且 body **逐字 = 文件名里的串**；`default_type text/plain`；**别的 `.txt` / 太短的码不命中**（照旧由 `location /` 应答） | 摘掉该 location ⇒ 请求落到 `location /`（admin-web），判据 6 具名红；把正则放宽成 `^/.*\.txt$` ⇒ 边界判据红 |
| 7 | **企微通用规则·部署阻断类**：该 location 的正则**必须被引号包住**（未引号 ⇒ nginx 在 `{8,64}` 处截断 ⇒ 部署回滚） | 去掉引号 ⇒ `quoted` 变假（且解析器同时读不出这条 location） |
| 8 | **解析器判据**：`_nginx_conf` 的切段 / location 头必须**跳过引号与注释里的花括号**（读全 `{8,64}`、body 不是 `8,64`、注释里加一行裸 `{` 不改切段结果） | 退回朴素计数 ⇒ 判据 8 具名红 |

## 边界（照实登记，§19.1）

- 判的是**配置形态 + 脚本语义**（nginx 语义模拟器只覆盖本段用到的全集：正则 location 优先 +
  前缀最长匹配 + `try_files` + `index` + `return <code> <target>`），**不是**真 nginx 二进制；
  语法合法性由 `test_nginx_config_parses.py` 在 PR 阶段**真跑 `nginx -t`**（docker）判；
  线上真值仍以部署后的 `curl` 三连为准。
- **不能自动化**：微信 / 企微后台的规则配置、校验文件的真实文件名与内容（用户侧生成）、真机扫码。
- 本文件**不改任何门禁的通过条件、不新增豁免**。
"""

from __future__ import annotations

import hashlib
import re
import shlex
import subprocess
from pathlib import Path

import pytest

from unit_ci_workflows._nginx_conf import location_blocks, server_blocks, split_head
from unit_ci_workflows.injection import inject  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[2]
NGINX_CONF = REPO_ROOT / "deploy" / "swas" / "nginx.conf"
DEPLOY_SH = REPO_ROOT / "deploy" / "swas" / "deploy.sh"
VERIFY_DIR = REPO_ROOT / "deploy" / "swas" / "wechat-verify"
README = VERIFY_DIR / "README.md"

SERVER_NAME = "app.migaozn.com"
STATIC_ROOT = "/opt/migao-deploy/h5"

# `location <修饰符?> <spec> {` 的切分 = `tests/unit_ci_workflows/_nginx_conf.py`（**引号 + 注释感知**，
# 全仓唯一一份）。原先这里有一份自己的 `LOCATION_RE`（`[^}]*` + 首个 `}` 收尾）：带引号的 nginx 正则
# （`"…{8,64}…"`）与注释里提到的 `{` 都会把它切错 ⇒ 把合法配置判成「conf 被改坏了」（issue #9363）。


# ── 坐标自证：读盘（缺失即判据失败，不静默）──────────────────────────────────

def _read(path: Path) -> str | None:
    return path.read_text(encoding="utf-8") if path.exists() else None


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _file_sha(path: Path) -> str:
    return _sha(path.read_bytes())


# ── nginx：切 server 段 / 取 location（真解析，不扫全文）────────────────────

def _server_blocks(conf: str) -> list[str]:
    """切出每个 `server { … }` 段（引号 / 注释里的花括号不算块边界，见 `_nginx_conf.py`）。"""
    return server_blocks(conf)


def _app_block(conf: str) -> str:
    for body in _server_blocks(conf):
        if re.search(rf"server_name[^;]*\b{re.escape(SERVER_NAME)}\b", body) and "listen 443" in body:
            return body
    raise AssertionError(f"nginx.conf 里找不到 {SERVER_NAME} 的 443 server 段")


def _locations(block: str) -> list[dict]:
    out = []
    for head in location_blocks(block):
        mod, spec = split_head(head["spec"])
        body = head["body"]
        tf = re.search(r"try_files\s+([^;]+);", body)
        out.append(
            {
                "mod": mod,
                "spec": spec,
                "try_files": tf.group(1).split() if tf else None,
                "proxy_pass": bool(re.search(r"proxy_pass\s+\S+;", body)),
                "rewrite": bool(re.search(r"\brewrite\s+", body)),
                "body": body,
            }
        )
    return out


#: 「根下任意**单段** `.txt`」——微信校验文件的名字由用户侧生成，仓库不可知，
#: 所以只能用正则 location（前缀 location 表达不了），且必须恰好这么窄。
WECHAT_TXT_RE = r"^/[^/]+\.txt$"
#: 「`/s/` 规则前缀目录下的单段 `.txt`」——扫码规则自己的校验文件（issue #10022）。
#: 与根下 `.txt` 是**两个 URL**；窄正则不吃 `/s/<短码>`（短码不带 `.txt`）。
SCAN_TXT_RE = r"^/s/[^/]+\.txt$"


def _txt_location(block: str) -> dict | None:
    hits = [loc for loc in _locations(block) if loc["mod"] in ("~", "~*") and loc["spec"] == WECHAT_TXT_RE]
    return hits[0] if len(hits) == 1 else None


def _scan_txt_location(block: str) -> dict | None:
    hits = [loc for loc in _locations(block) if loc["mod"] in ("~", "~*") and loc["spec"] == SCAN_TXT_RE]
    return hits[0] if len(hits) == 1 else None


# ── nginx 语义模拟（前缀 location 取最长者；正则 location 先于前缀；try_files + index）──

def _apply_try_files(loc: dict, files: set[str], uri: str) -> tuple[int, str | None]:
    tf = loc["try_files"]
    assert tf, f"location {loc['spec']} 没有 try_files —— 缺失文件会落进默认处理器（假 200/500）"
    for token in tf:
        if token.startswith("="):
            return int(token[1:]), None
        candidate = token.replace("$uri", uri)
        if token.endswith("/"):
            # 目录：本仓的静态面全是 `index` 兜底，目录里有 index.html 才算命中
            # ⚠️ 归一化必须 strip 掉**前导**斜杠：`/` 这个请求的 `$uri/` 会算成 `/index.html`，
            #    而 files 里的键是 `index.html`（无前导斜杠）⇒ 不归一化会把「根面能命中 index」
            #    算成 404（实测踩到：`/` 在模拟器里 404，线上却是 200）。
            name = (candidate.strip("/") + "/index.html").lstrip("/")
            if name in files:
                return 200, name
            continue
        name = candidate.lstrip("/")
        if name in files:
            return 200, name
    return 404, None


def _serve(block: str, files: set[str], uri: str) -> tuple[int, str | None]:
    """按 nginx 语义算 (状态码, 被伺候的文件)：**正则先于前缀**，前缀取最长者。"""
    locs = _locations(block)
    for loc in locs:
        if loc["mod"] in ("~", "~*") and re.search(loc["spec"], uri):
            return _apply_try_files(loc, files, uri)
    best = None
    for loc in locs:
        if loc["mod"]:
            continue
        if uri == loc["spec"] or uri.startswith(loc["spec"]):
            if best is None or len(loc["spec"]) > len(best["spec"]):
                best = loc
    if best is None:
        raise AssertionError(f"{SERVER_NAME} 段没有匹配 {uri} 的 location")
    return _apply_try_files(best, files, uri)


#: 探针用的**虚拟静态根**（线上静态根 `/opt/migao-deploy/h5` 的预期形态）
def _static_fs() -> set[str]:
    return {
        "index.html",
        "js/app.js",
        "css/app.css",
        "b/index.html",
        "b/js/app.js",
        "w/index.html",
        "b/report/src/render.mjs",
        "terminal/latest.json",
    }


# ── 判据 1 + 2：nginx 面 ───────────────────────────────────────────────────

def test_nginx_conf_exists_and_app_server_is_parseable():
    """坐标自证：能取到 app.migaozn.com 的 443 段与它的 location 集（判据本体没跑空）。"""
    conf = _read(NGINX_CONF)
    assert conf, f"缺 {NGINX_CONF.relative_to(REPO_ROOT)} —— 静态面没有真值"
    block = _app_block(conf)
    locs = _locations(block)
    assert any(loc["spec"] == "/" for loc in locs), "app 段连 `location /` 都没解析到 ⇒ 解析器或配置结构变了"


def test_wechat_txt_face_is_exactly_one_narrow_regex_location():
    """判据 1：根下 `.txt` 有**显式**面，且它不回落任何 HTML、不放宽到别的命名空间。"""
    block = _app_block(_read(NGINX_CONF))
    loc = _txt_location(block)
    if loc is None:
        raise AssertionError(
        f"{SERVER_NAME} 段缺少根下 .txt 的显式面（`location ~ {WECHAT_TXT_RE}`）——"
        "微信校验文件缺失时会落进 SPA fallback：**HTTP 200 的一页 HTML**，与「内容对不上」无法区分"
    )
    assert loc["try_files"] == ["$uri", "=404"], (
        f"根下 .txt 的 try_files 必须是 `$uri =404`（缺失即 404、绝不回落 HTML），现取 {loc['try_files']}"
    )
    assert not loc["proxy_pass"], "根下 .txt 是静态文件，不该反代到服务端"
    assert not loc["rewrite"], "根下 .txt 不该被 rewrite（会掩盖「文件不在」）"


def test_root_has_no_spa_fallback():
    """反向钉住：`location /` **不再是** SPA 回落（issue #9249，2026-11-26）。

    原先它回落 `/index.html`（C 端米宝）；C 端产物清走之后，那个末位目标不存在 ⇒ nginx 内部重定向
    又落回本块 ⇒ `internal redirection cycle` ⇒ **任意缺失路径 500**（实测 `/` 403、`/js/app.js` 500）。
    ⇒ 现在必须是 `=404`：缺失就是缺失，**绝不**把请求重定向到别的文件。
    """
    block = _app_block(_read(NGINX_CONF))
    root = [loc for loc in _locations(block) if loc["spec"] == "/" and not loc["mod"]]
    assert root, "app 段缺 `location /`"
    assert root[0]["try_files"] == ["$uri", "$uri/", "=404"], (
        f"`location /` 的 try_files 变了（现取 {root[0]['try_files']}）—— 末位指向文件会重新制造 "
        "internal redirection cycle（issue #9249）"
    )


def test_serve_root_txt_present_and_missing():
    """判据 2：文件在 ⇒ 200 该文件；**不在 ⇒ 404**（不是 index.html）。"""
    block = _app_block(_read(NGINX_CONF))
    files = _static_fs() | {"a1b2c3d4e5.txt"}

    assert _serve(block, files, "/a1b2c3d4e5.txt") == (200, "a1b2c3d4e5.txt")
    assert _serve(block, files, "/__missing__.txt") == (404, None), (
        "根下缺失的 .txt 必须 404 —— 回落 index.html 会让「校验文件不在」伪装成 200"
    )


def test_scan_txt_face_is_exactly_one_narrow_regex_location():
    """判据 1b：`/s/` 规则前缀目录的 `.txt` 也有显式静态面（issue #10022）。"""
    block = _app_block(_read(NGINX_CONF))
    loc = _scan_txt_location(block)
    if loc is None:
        raise AssertionError(
            f"{SERVER_NAME} 段缺少 `location ~ {SCAN_TXT_RE}` —— "
            "扫码规则的校验文件会被 `/s/` 短链反代接走，后台校验 404"
        )
    assert loc["try_files"] == ["$uri", "=404"], (
        f"`/s/` 下 .txt 的 try_files 必须是 `$uri =404`（缺失即 404、绝不回落代理/HTML），现取 {loc['try_files']}"
    )
    assert not loc["proxy_pass"], "`/s/` 下 .txt 是静态文件，不该反代到短链服务"
    assert not loc["rewrite"], "`/s/` 下 .txt 不该被 rewrite"


def test_serve_scan_txt_present_and_missing():
    """判据 2b：`/s/<名字>.txt` 文件在 ⇒ 200；不在 ⇒ 404；短码 `/s/<短码>` 不被这条正则命中。"""
    block = _app_block(_read(NGINX_CONF))
    files = _static_fs() | {"s/a1b2c3d4e5.txt"}

    assert _serve(block, files, "/s/a1b2c3d4e5.txt") == (200, "s/a1b2c3d4e5.txt")
    assert _serve(block, files, "/s/__missing__.txt") == (404, None), (
        "`/s/` 下缺失的 .txt 必须 404 —— 回落短链代理/HTML 会让「校验文件不在」伪装成 200"
    )
    assert not re.search(SCAN_TXT_RE, "/s/a1b2c3d4e5"), "窄正则不得命中短码（短码不带 .txt）"


def test_serve_does_not_hijack_namespaces():
    """判据 2：正则只吃根下单段 ⇒ `/b/…` `/b/report/…` `/terminal/…` 的语义不因这条面而变。"""
    block = _app_block(_read(NGINX_CONF))
    files = _static_fs()

    # 根级子路由**不再**回落任何 HTML（C 端下线 + issue #9249）⇒ 正则没劫持，根面也没兜底
    assert _serve(block, files, "/some/c-end/route") == (404, None)
    # 根面 `/` 仍由 `index index.html` 兜住（剩下那一页是退役占位，不是应用入口）
    assert _serve(block, files, "/") == (200, "index.html")
    # `/b/` 里的 .txt 仍按 bmini 自己的 fallback（不是根 index.html，也不是 404）
    assert _serve(block, files, "/b/orders/x.txt") == (200, "b/index.html")
    # 工人端静态资源不受影响
    assert _serve(block, files, "/b/report/src/render.mjs") == (200, "b/report/src/render.mjs")
    assert _serve(block, files, "/terminal/latest.json") == (200, "terminal/latest.json")


def test_nginx_mutations_are_all_detected():
    """判别力自证：三种坏形态**在内存里**各自判红（判据没退化成恒真）。"""
    conf = _read(NGINX_CONF)
    block = _app_block(conf)
    files = _static_fs() | {"a1b2c3d4e5.txt"}

    # ① 把根面兜底写回去（`=404` → `/index.html`）⇒ 任意缺失路径变 200 HTML（issue #9249 的病灶）
    #    ⚠️ 原先这里注入的是「删掉整条 txt 面 ⇒ 缺失 .txt 回落 index.html」—— 根面改成 `=404` 之后
    #    那条变异**不再可观察**（删不删都得 404），留着就是一条恒绿的假判据。
    root_fallback = inject(
        block,
        "try_files $uri $uri/ =404;",
        "try_files $uri $uri/ /index.html;",
        where="deploy/swas/nginx.conf::location / try_files",
    )
    # 非 .txt 的缺失路径立刻暴露根面回归（200 HTML = 又回到「什么都像存在」）
    assert _serve(root_fallback, files, "/some/c-end/route") == (200, "index.html")
    # 而 `.txt` 仍被**本面**的 `=404` 拦住 ⇒ 这也正是这条 txt 面不能删的理由：
    # 它对「根面兜底被写回去」这种回归是**独立**的一道闸（删了它，微信校验文件的 404 就只剩根面一条命）
    assert _serve(root_fallback, files, "/__missing__.txt") == (404, None)

    # ② 把 =404 换成 index.html ⇒ 缺失也 200 HTML
    fallback = block.replace("try_files $uri =404;", "try_files $uri /index.html;", 1)
    assert fallback != block
    assert _serve(fallback, files, "/__missing__.txt") == (200, "index.html")

    # ③ 把正则放宽成多段 ⇒ 劫持 /b/ 命名空间
    #    锚到 **location 行**（注释里也出现过同一个正则串 ⇒ 裸 replace 会打错对象、变异变空跑）
    widened = re.sub(
        rf"location ~ {re.escape(WECHAT_TXT_RE)}",
        r"location ~ ^/.*\.txt$",
        block,
        count=1,
    )
    assert widened != block
    assert _serve(widened, files, "/b/orders/x.txt") == (404, None), (
        "正则放宽到多段会让 `/b/…` 的 .txt 落到根 .txt 面 ⇒ 把 bmini 的命名空间吃掉"
    )


# ── 判据 3 + 4：落位拷贝语义（真跑 deploy.sh 的那一段）──────────────────────

BLOCK_START = "# >>> wechat-verify"
BLOCK_END = "# <<< wechat-verify"


def _deploy_block() -> str:
    text = _read(DEPLOY_SH)
    assert text, f"缺 {DEPLOY_SH.relative_to(REPO_ROOT)}"
    assert BLOCK_START in text and BLOCK_END in text, (
        f"deploy.sh 里找不到微信校验文件落位段的标记（{BLOCK_START} / {BLOCK_END}）——"
        "本判据要真跑那一段，标记是唯一锚点"
    )
    return text.split(BLOCK_START, 1)[1].split(BLOCK_END, 1)[0]


def _run_block(
    static_root: Path,
    src_dir: Path | None = None,
    cwd: Path | None = None,
) -> subprocess.CompletedProcess:
    """真跑 deploy.sh 的落位段。

    `src_dir=None` ⇒ **不注入** `MIGAO_WECHAT_VERIFY_DIR`（判默认解析：优先 `src/deploy/swas/wechat-verify`，
    那是线上部署形态 —— 配置包解到 `src/` 后**只在那儿**存在）；`cwd` 用来造那个形态的沙箱。
    """
    script = "set -euo pipefail\n" + f"export MIGAO_STATIC_ROOT={shlex.quote(str(static_root))}\n"
    if src_dir is not None:
        script += f"export MIGAO_WECHAT_VERIFY_DIR={shlex.quote(str(src_dir))}\n"
    script += _deploy_block()
    return subprocess.run(["bash", "-c", script], capture_output=True, text=True, cwd=cwd)


def _snapshot(root: Path) -> dict[str, str]:
    return {
        str(p.relative_to(root)): _file_sha(p)
        for p in sorted(root.rglob("*"))
        if p.is_file()
    }


def test_deploy_block_has_no_destructive_actions():
    """源码层红线：落位段只许 `cp -f`，不许删除 / 同步镜像（静态根不是本段所有）。"""
    block = _deploy_block()
    code = "\n".join(line for line in block.splitlines() if not line.lstrip().startswith("#"))
    for forbidden in ("rm ", "rsync", "mv ", "--delete", "find "):
        assert forbidden not in code, f"落位段出现破坏性/范围外动作「{forbidden}」—— 静态根同时是 C 端 h5 的落地面"
    assert "cp -f" in code
    assert "*.txt" in code


def test_copy_block_copies_only_txt_and_preserves_parent(tmp_path):
    """判据 3：只拷 `.txt`、只增/覆盖、父目录 `index.html` 与别的文件逐字节不变、幂等。"""
    static_root = tmp_path / "h5"
    (static_root / "js").mkdir(parents=True)
    (static_root / "b").mkdir()
    (static_root / "index.html").write_text("<!doctype html><html>C-END</html>", encoding="utf-8")
    (static_root / "js" / "app.js").write_text("console.log(1)", encoding="utf-8")
    (static_root / "b" / "index.html").write_text("bmini", encoding="utf-8")
    # 静态根里本来就有的 .txt（不归源目录所有）——不许被删
    (static_root / "keep.txt").write_text("keep", encoding="utf-8")

    src = tmp_path / "wechat-verify"
    src.mkdir()
    (src / "a1b2c3d4e5.txt").write_text("wechat-verify-fixture\n", encoding="utf-8")
    (src / "notes.md").write_text("不该被部署", encoding="utf-8")

    before = _snapshot(static_root)
    first = _run_block(static_root, src)
    assert first.returncode == 0, first.stderr
    assert "a1b2c3d4e5.txt" in first.stdout
    after_first = _snapshot(static_root)

    # 两个落位都齐（根下 = 业务域名；`s/` = 扫码规则），内容逐字一致，别的文件哈希一格未变
    assert (static_root / "a1b2c3d4e5.txt").read_text(encoding="utf-8") == "wechat-verify-fixture\n"
    assert (static_root / "s" / "a1b2c3d4e5.txt").read_text(encoding="utf-8") == "wechat-verify-fixture\n"
    assert "notes.md" not in after_first, "非 .txt 不许被拷到静态根"
    assert "s/notes.md" not in after_first, "非 .txt 不许被拷到 s/ 子目录"
    assert "index.html" not in (set(after_first) - set(before)), "父目录 index.html 不许被写"
    for name in before:
        assert after_first[name] == before[name], f"{name} 被改动了（落位段越界）"

    # 幂等：同一输入连跑两次结果逐字节一致
    second = _run_block(static_root, src)
    assert second.returncode == 0, second.stderr
    assert _snapshot(static_root) == after_first, "连跑两次结果不一致 ⇒ 不幂等"


def test_copy_block_overwrites_same_name(tmp_path):
    """覆盖语义：同名文件以源为准（微信重新生成校验文件时不会留下旧的）。"""
    static_root = tmp_path / "h5"
    static_root.mkdir()
    (static_root / "a1b2c3d4e5.txt").write_text("old", encoding="utf-8")
    src = tmp_path / "wechat-verify"
    src.mkdir()
    (src / "a1b2c3d4e5.txt").write_text("new", encoding="utf-8")

    result = _run_block(static_root, src)
    assert result.returncode == 0, result.stderr
    assert (static_root / "a1b2c3d4e5.txt").read_text(encoding="utf-8") == "new"
    assert (static_root / "s" / "a1b2c3d4e5.txt").read_text(encoding="utf-8") == "new"


def test_copy_block_skips_loudly_when_nothing_to_copy(tmp_path):
    """判据 4：源为空 / 源不存在 / 静态根不存在 ⇒ 退出码 0 + 出声（**不**拖垮部署）。"""
    static_root = tmp_path / "h5"
    static_root.mkdir()
    (static_root / "index.html").write_text("c-end", encoding="utf-8")
    src = tmp_path / "wechat-verify"
    src.mkdir()

    empty = _run_block(static_root, src)
    assert empty.returncode == 0, empty.stderr
    assert "还没有 *.txt" in empty.stdout
    assert _snapshot(static_root) == {"index.html": _file_sha(static_root / "index.html")}

    missing_src = _run_block(static_root, tmp_path / "nope")
    assert missing_src.returncode == 0, missing_src.stderr
    assert "跳过微信校验文件" in missing_src.stdout

    missing_root = _run_block(tmp_path / "nope-static", src)
    assert missing_root.returncode == 0, missing_root.stderr
    assert "跳过微信校验文件" in missing_root.stdout


def test_block_defaults_to_the_extracted_source_tree(tmp_path):
    """🔴 部署形态：配置包解到 `src/`（`deploy/swas/deploy.sh` 的 1.3 段）⇒ 默认必须从 `src/…` 取。

    改前这条段被放在 2.6：C′ 构建成功后 `src/` 已被删 ⇒ 永远「跳过」= **静默不落位**
    （判据会在没有 `MIGAO_WECHAT_VERIFY_DIR` 注入时把两个目录都放上、并断言只落 `src/` 那一份）。
    """
    server = tmp_path / "srv"
    extracted = server / "src" / "deploy" / "swas" / "wechat-verify"
    extracted.mkdir(parents=True)
    (extracted / "a1b2c3d4e5.txt").write_text("from-extracted-tree", encoding="utf-8")
    checkout = server / "deploy" / "swas" / "wechat-verify"
    checkout.mkdir(parents=True)
    (checkout / "from-checkout.txt").write_text("from-repo-checkout", encoding="utf-8")

    static_root = tmp_path / "h5"
    static_root.mkdir()
    result = _run_block(static_root, src_dir=None, cwd=server)

    assert result.returncode == 0, result.stderr
    assert (static_root / "a1b2c3d4e5.txt").read_text(encoding="utf-8") == "from-extracted-tree"
    assert (static_root / "s" / "a1b2c3d4e5.txt").read_text(encoding="utf-8") == "from-extracted-tree"
    assert not (static_root / "from-checkout.txt").exists(), "部署形态取的是 `src/`，不是仓检出那份（同名文件会打架）"
    assert not (static_root / "s" / "from-checkout.txt").exists(), "`s/` 落位也必须取 `src/` 那份"


def test_block_skips_loudly_when_source_tree_absent(tmp_path):
    """配置复用（同 ref 重部署、盘上没有 `src/`）⇒ 出声跳过、退出 0（不拖垮部署）。"""
    server = tmp_path / "srv"
    server.mkdir()
    static_root = tmp_path / "h5"
    static_root.mkdir()

    result = _run_block(static_root, src_dir=None, cwd=server)
    assert result.returncode == 0, result.stderr
    assert "跳过微信校验文件" in result.stdout
    assert list(static_root.iterdir()) == []


# ── 判据 5：仓库不许编文件名 / 内容 ────────────────────────────────────────

FABRICATED_NAME_WORDS = ("example", "sample", "demo", "placeholder", "fake", "dummy", "changeme", "your")
FABRICATED_CONTENT_WORDS = ("todo", "fixme", "placeholder", "your_", "changeme", "example", "sample", "fake")


def fabricated_verify_file_problems(name: str, content: str) -> list[str]:
    """这份 `*.txt` 像不像**编出来的**（空清单 = 通过）。

    🔴 **真文件必须能提交**：部署链路只从**仓库源码包**（`src/deploy/swas/wechat-verify/`）取文件
    （`deploy.sh` 的 1.3.1 段），用户在微信后台生成后不提交 ⇒ 服务器永远取不到。所以本判据只禁
    **伪造 / 占位**（`example.txt` / 内容写 TODO / 空文件），**不**禁微信给的真文件
    —— 早先那版「本目录不许出现任何 .txt」会把用户唯一的合法路径也堵死（自查改判）。
    """
    problems: list[str] = []
    low = name.lower()
    for word in FABRICATED_NAME_WORDS:
        if word in low:
            problems.append(
                f"文件名「{name}」含占位词「{word}」：真文件名由微信生成（一串随机字符），不是人起的"
            )
    if content.strip() == "":
        problems.append(f"文件「{name}」是空的：空文件骗不过微信校验，属假绿")
    else:
        low_c = content.lower()
        for word in FABRICATED_CONTENT_WORDS:
            if word in low_c:
                problems.append(f"文件「{name}」内容含占位词「{word}」：内容必须逐字来自微信后台，不许手写")
    return problems


def test_repo_ships_no_fabricated_verification_file():
    """仓库**可以**有用户拿到的真文件，但不许伪造 / 占位（判据 = 上面那份纯函数）。"""
    assert VERIFY_DIR.is_dir(), "缺 deploy/swas/wechat-verify/ 目录（承接位）"
    problems: list[str] = []
    for path in sorted(VERIFY_DIR.glob("*.txt")):
        problems += fabricated_verify_file_problems(
            path.name, path.read_text(encoding="utf-8", errors="replace")
        )
    assert problems == [], "\n".join(problems)

    # 判别力自证（否则「空清单」= 判据恒真）：三种典型伪造形态必须被判红，真形态必须通过
    assert fabricated_verify_file_problems("example.txt", "hello")
    assert fabricated_verify_file_problems("abc123.txt", "TODO: paste wechat content here")
    assert fabricated_verify_file_problems("abc123.txt", "")
    assert fabricated_verify_file_problems("d41d8cd98f00b204.txt", "a1b2c3d4e5f60718") == []


def test_readme_tells_user_to_drop_the_file_verbatim():
    """README 必须写清「原样放进来、别改名/改内容」，并给出部署后的自证命令。"""
    text = _read(README)
    assert text, "缺 deploy/swas/wechat-verify/README.md —— 用户不知道该放什么"
    for must in ("原样", "不要", "deploy.sh", "404", "扫普通链接二维码"):
        assert must in text, f"README 少了关键说明「{must}」"


# ── 判据 6~8：企微「可信域名」通用规则（apex 段，issue #9363）──────────────────
# 与脸一的差别：apex 段没有静态根，`location /` 是 proxy 到 admin-web ⇒ 语义模拟要能判
# 「由 `return 200 $1` 应答」还是「交给前缀 location」，以及捕获组当 body 的形态。

APEX_SERVER_NAME = "migaozn.com"

#: 企微校验文件的**模式**（引号是 nginx 语法、不是模式的一部分 ⇒ 比较用剥引号后的形态）
WW_VERIFY_RE = r"^/WW_verify_([A-Za-z0-9]{8,64})\.txt$"

#: conf 里那条规则的**原文**（红证锚点，唯一）—— 与 `deploy/swas/nginx.conf` 逐字节一致
WW_VERIFY_HEAD = 'location ~ "^/WW_verify_([A-Za-z0-9]{8,64})\\.txt$" {'
WW_VERIFY_BLOCK = (
    '    location ~ "^/WW_verify_([A-Za-z0-9]{8,64})\\.txt$" {\n'
    "        default_type text/plain;\n"
    "        return 200 $1;\n"
    "    }\n"
)


def _apex_block(conf: str) -> str:
    for body in _server_blocks(conf):
        names = re.search(r"server_name\s+([^;]+);", body)
        if not names or "listen 443" not in body:
            continue
        if APEX_SERVER_NAME in names.group(1).split():
            return body
    raise AssertionError(f"nginx.conf 里找不到 {APEX_SERVER_NAME} 的 443 server 段（企微可信域名的落地面）")


def _default_type_of(body: str) -> str | None:
    m = re.search(r"default_type\s+(\S+);", body)
    return m.group(1) if m else None


def _ww_verify_location(block: str) -> dict | None:
    """段里那条「企微可信域名」正则 location（模式剥引号后 == `WW_VERIFY_RE`）。"""
    hits = [loc for loc in _locations(block) if loc["mod"] in ("~", "~*") and loc["spec"] == WW_VERIFY_RE]
    return hits[0] if len(hits) == 1 else None


def _apex_route(block: str, uri: str) -> dict:
    """按 nginx 语义算 apex 这条请求**由谁应答**：正则 location 按书写顺序、先匹配者胜；否则前缀最长者。

    返回 `{"kind": "return", "code": …, "body": …, "content_type": …}` 或
    `{"kind": "prefix", "spec": …, "proxy_pass": bool}`。
    """
    locs = _locations(block)
    for loc in locs:
        if loc["mod"] not in ("~", "~*"):
            continue
        m = re.search(loc["spec"], uri)
        if not m:
            continue
        ret = re.search(r"return\s+(\d{3})\s+(\S+);", loc["body"])
        assert ret, f"正则 location {loc['spec']} 没有 `return` —— 本判据只覆盖「直接应答」的形态"
        code, target = int(ret.group(1)), ret.group(2)
        return {
            "kind": "return",
            "code": code,
            "body": m.group(1) if target == "$1" else target,
            "spec": loc["spec"],
            "content_type": _default_type_of(loc["body"]),
        }
    best = None
    for loc in locs:
        if loc["mod"]:
            continue
        if uri == loc["spec"] or uri.startswith(loc["spec"]):
            if best is None or len(loc["spec"]) > len(best["spec"]):
                best = loc
    if best is None:
        raise AssertionError(f"apex 段没有匹配 {uri} 的 location")
    return {"kind": "prefix", "spec": best["spec"], "proxy_pass": best["proxy_pass"]}


def test_ww_verify_rule_serves_any_merchant_code():
    """判据 6：apex 段那条通用规则把**文件名里的随机串**当 body 返回（任意商户零操作、零部署）。"""
    block = _apex_block(_read(NGINX_CONF))
    loc = _ww_verify_location(block)
    if loc is None:
        raise AssertionError(
            f"{APEX_SERVER_NAME}（企微可信域名的落地面）段缺 `location ~ \"{WW_VERIFY_RE}\"` ⇒ "
            "每个商户的校验文件都得手工放进镜像再部署（issue #9358 的原始形态：O(商户数) 的人工进交付链）"
        )
    assert _default_type_of(loc["body"]) == "text/plain", (
        f"通用规则缺 `default_type text/plain`（现取 {_default_type_of(loc['body'])!r}）—— "
        "浏览器会把没有类型的 body 当下载"
    )
    # 实测的那个商户：文件名里的串逐字等于 body
    served = _apex_route(block, "/WW_verify_mRPj5ZGvHWQrpeer.txt")
    assert (served["kind"], served["code"], served["body"]) == ("return", 200, "mRPj5ZGvHWQrpeer"), (
        f"/WW_verify_mRPj5ZGvHWQrpeer.txt 没被通用规则应答（现取 {served}）—— 企微校验会失败"
    )
    # 另一个商户（16 位、大小写混合）：同样逐字返回 ⇒ 新增商户零操作
    served = _apex_route(block, "/WW_verify_D41d8Cd98F00b204.txt")
    assert (served["kind"], served["code"], served["body"]) == ("return", 200, "D41d8Cd98F00b204"), (
        f"换一个商户的码就不成立了（现取 {served}）"
    )


def test_ww_verify_rule_is_narrow_and_other_txt_is_untouched():
    """判据 6（边界）：只认 `WW_verify_` + 8–64 位字母数字 + `.txt`；别的 `.txt` / 太短的码照旧走 `location /`。"""
    block = _apex_block(_read(NGINX_CONF))
    assert _ww_verify_location(block) is not None, "通用规则不在（判据 6 已另行具名），边界判据无处可判"

    for uri in (
        "/favicon.txt",  # 别的 .txt：不许吃掉（apex 的静态/页面面交给 admin-web）
        "/WW_verify_abc.txt",  # 太短（3 位 < 8）
        "/WW_verify_ABCDEFG.txt",  # 7 位，差一位
        "/WW_verify_" + "a" * 65 + ".txt",  # 太长（65 位 > 64）
        "/WW_verify_中文甲乙丙丁戊己庚.txt",  # 非字母数字
        "/sub/WW_verify_mRPj5ZGvHWQrpeer.txt",  # 非根下（本规则锚 `^/`）
    ):
        served = _apex_route(block, uri)
        assert served["kind"] == "prefix" and served["spec"] == "/", (
            f"{uri} 被通用规则劫持了（应交给 apex 的 `location /`）：{served}"
        )
        assert served["proxy_pass"], f"{uri} 落到 `location /` 却不是 proxy 到 admin-web（现取 {served}）"

    # 边界正面：恰好 8 位 / 恰好 64 位都命中
    for code in ("abcdefgh", "a" * 64):
        served = _apex_route(block, f"/WW_verify_{code}.txt")
        assert (served["kind"], served["body"]) == ("return", code), f"边界值 {len(code)} 位没命中：{served}"


def test_ww_verify_rule_does_not_leak_into_the_app_txt_face():
    """两张脸互不干扰：`app.migaozn.com` 的 `.txt` 面仍只做 `try_files $uri =404`（企微规则不吃它）。"""
    app = _app_block(_read(NGINX_CONF))
    assert _ww_verify_location(app) is None, (
        "企微通用规则出现在 app 段 —— 两张脸混了：apex 才是「可信域名」的落地面，"
        "app 段的 `.txt` 面是微信小程序扫码校验文件（文件必须真在静态根里）"
    )
    assert _serve(app, _static_fs(), "/WW_verify_mRPj5ZGvHWQrpeer.txt") == (404, None), (
        "app 段的 WW_verify 形态必须仍按 `try_files $uri =404`（文件不在 ⇒ 404）—— 动态返回会把"
        "「小程序校验文件漏落位」变成假绿"
    )


def test_ww_verify_regex_is_quoted_so_nginx_can_parse():
    """判据 7（部署阻断类）：该正则**必须**被引号包住。

    未加引号 ⇒ nginx 把 `{8,64}` 里的 `{` 当块起始 ⇒ 正则在 `{` 处截断 ⇒ `pcre2_compile() failed`
    ⇒ `nginx -t` 不通过 ⇒ `Deploy to SWAS` 整腿失败并**自动回滚**（2026-11-29 实测 run 46161586321）。
    """
    block = _apex_block(_read(NGINX_CONF))
    raw = [head["spec"] for head in location_blocks(block) if "WW_verify_" in head["spec"]]
    assert len(raw) == 1, f"apex 段应恰有一条 WW_verify 规则，现取 {raw}"
    assert raw[0].startswith('~ "') and raw[0].endswith('"'), (
        f"企微校验规则的正则**没有加引号**（现取 `{raw[0]}`）—— 这不是风格问题：未引号的 `{{8,64}}` "
        "会被 nginx 当成块起始、正则在 `{` 处截断，`nginx -t` 直接失败 ⇒ 部署腿整腿回滚"
    )
    assert "{8,64}" in raw[0], (
        f"location 头里读不到完整的 `{{8,64}}`（现取 `{raw[0]}`）—— 头被 `{{` 截断了，正是未加引号的形态"
    )


def test_conf_parser_ignores_braces_in_quotes_and_comments():
    """判据 8（解析器）：切段 / location 头必须**跳过引号与注释里的花括号** —— 这是本单真正的工程量。

    病根：三处判据各有一份朴素实现，把引号里的 `{8,64}`（和注释里提到的 `{`）当块起始
    ⇒ `server { … }` 段切错 ⇒ 报「花括号不配平 —— conf 被改坏了」/「`location /` 没有 try_files」，
    **症状指向配置、病灶在解析器**。统一实现 = `tests/unit_ci_workflows/_nginx_conf.py`。
    """
    conf = _read(NGINX_CONF)
    heads = [head for head in location_blocks(_apex_block(conf)) if "WW_verify_" in head["spec"]]
    assert len(heads) == 1, f"apex 段应恰有一条 WW_verify 规则，现取 {[h['spec'] for h in heads]}"

    # ① 头读全了：`{8,64}` 在头里（朴素解析器会在 `{` 处把它截成 `^/WW_verify_([A-Za-z0-9]`）
    assert "{8,64}" in heads[0]["spec"]
    # ② 正文读对了：是真正文，不是被截断后的 `8,64`
    assert "return 200 $1;" in heads[0]["body"], (
        f"location 正文读错了（现取 {heads[0]['body']!r}）—— 头在 `{{` 处被截断的典型症状"
    )
    # ③ 注释里的一行裸花括号不动摇切段与 location 集（conf 与本文件的注释都会提到 `{8,64}`）
    noisy = inject(
        conf,
        "    # ── 企微「可信域名」归属校验",
        "    # 变异自证：`{` 与 `{8,64}` 写在注释里不是块边界\n    # ── 企微「可信域名」归属校验",
        where="deploy/swas/nginx.conf::注释里的花括号",
    )
    before = [head["spec"] for head in location_blocks(_apex_block(conf))]
    after = [head["spec"] for head in location_blocks(_apex_block(noisy))]
    assert after == before, f"注释里出现 `{{` 就让 location 集变了 ⇒ 解析器还在把注释当代码：{after} != {before}"


def test_red_proof_removing_the_rule_is_named():
    """红证（判据 6）：整段摘掉该 location ⇒ 通用规则不再应答（请求落回 `location /`）。"""
    conf = _read(NGINX_CONF)
    assert WW_VERIFY_BLOCK in conf, "红证锚点漂了：conf 里找不到那条规则的原文（锚点见 WW_VERIFY_BLOCK）"
    broken = inject(conf, WW_VERIFY_BLOCK, "", where="deploy/swas/nginx.conf::企微校验规则整段")
    assert _ww_verify_location(_apex_block(broken)) is None
    assert _apex_route(_apex_block(broken), "/WW_verify_mRPj5ZGvHWQrpeer.txt")["kind"] == "prefix", (
        "摘掉规则后该请求竟然还被 `return` 应答 ⇒ 判据 6 咬不住"
    )


def test_red_proof_unquoted_regex_is_named():
    """红证（判据 7 + 8）：去掉引号（2026-11-29 真实事故形态）⇒ 引号判据**与**解析器同时咬住。"""
    conf = _read(NGINX_CONF)
    unquoted = inject(
        conf,
        WW_VERIFY_HEAD,
        "location ~ ^/WW_verify_([A-Za-z0-9]{8,64})\\.txt$ {",
        where="deploy/swas/nginx.conf::正则引号",
    )
    raw = [head["spec"] for head in location_blocks(_apex_block(unquoted)) if "WW_verify_" in head["spec"]]
    assert len(raw) == 1, f"去引号后应仍能定位到那条（被截断的）location，现取 {raw}"
    assert not raw[0].startswith('~ "'), (
        f"去掉引号后引号判据竟仍认为「已加引号」（现取 `{raw[0]}`）⇒ 判据 7 是空断言"
    )
    assert split_head(raw[0]) != ("~", WW_VERIFY_RE), (
        f"去掉引号后解析器仍读出完整模式（现取 `{raw[0]}`）⇒ 判据 8 咬不住「引号缺失」这个形态"
    )
