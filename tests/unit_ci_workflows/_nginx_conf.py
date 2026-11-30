# case_ids: MC-012
# （沿用 tests/unit_ci_workflows/** 既有惯例：CI/流程结构类 L0 不变式统一挂 MC-012 ——
#   见同目录 `_source_parsing.py` / `injection.py` 的同款声明。本包不新建用例族。）
"""`deploy/swas/nginx.conf` 的 **block 级扫描**：引号 / 注释感知（全仓唯一实现，issue #9363）。

## 病根（一份缺陷的两张脸：2026-11-29 部署阻断 + 判据假红）

nginx 的配置解析器把**未加引号**正则里的 `{` 当成**块起始** ⇒ 含 `{8,64}` 的正则会被截断，
`nginx -t` 报 `pcre2_compile() failed: missing closing parenthesis` ⇒ 部署腿整腿失败并回滚
（run 46161586321）。所以这类正则**必须带引号**：

    location ~ "^/WW_verify_([A-Za-z0-9]{8,64})\\.txt$" { … }

而加上引号之后，判据面里三份「正则找 location 头 + 数花括号」的朴素实现同时假红：
它们把**引号里的 `{8,64}`** 和**注释里提到的 `{`**（conf 与本文件都会提到）都当块起始
⇒ `server { … }` 段被切错 ⇒ 报「花括号不配平 —— conf 被改坏了」/「`location /` 没有 try_files」。
**症状指向配置，病灶在解析器** —— 故本模块修的是**解析能力**，一条断言都不放宽。

调用点：`tests/unit_ci_workflows/test_terminal_release_leg.py`、
`test_bmini_h5_hosting.py`、`test_wechat_verify_route.py`（原先各自实现了一份）。

## 做法：抹字面量 → 在掩码文本上定位 → 从原文取正文

`mask_literals()` 把「引号内」与「`#` 到行尾」抹成**等长空格**（换行保留 ⇒ 下标与行号不变）。
花括号配平、location 头定位都在掩码文本上做（那里不存在假花括号），切出来的 body 仍取**原文**
（引号里的正则、注释原文都不丢）。

## 边界（照实登记）

- 只做**词法**：不校验 nginx 语法、不解释 `map` / `types` 的语义、不判断某条正则是否合法
  —— 合法性与否由 `test_nginx_config_parses.py` 在 PR 阶段**真跑 `nginx -t`** 判。
- 引号只覆盖 nginx 认的 `"…"` / `'…'`（`"` 内的 `\\"` 按词法跳过）；变量插值不展开（本面不需要）。
- 本模块**不**判断「正则有没有加引号」：那是另一条判据（`test_wechat_verify_route.py` 的
  `test_ww_verify_regex_is_quoted_so_nginx_can_parse`）。遇到未加引号的坏形态，本扫描器只会像
  nginx 一样在 `{` 处停下 —— 那是**如实反映**，不是它的缺陷。
"""
from __future__ import annotations

import re

__all__ = ["brace_body", "location_blocks", "mask_literals", "server_blocks", "split_head"]

_QUOTES = "\"'"

#: `location <头> {` —— 头里**允许**任何字符（含引号里的 `{`）：本正则只在**掩码文本**上跑，
#: 掩码之后引号内一律是空格 ⇒ 这里遇见的 `{` 一定是真的块起始。
_LOCATION_HEAD_RE = re.compile(r"(?m)^[ \t]*location\s+(?P<spec>[^\n]*?)\s*\{")

_SERVER_HEAD_RE = re.compile(r"\bserver\s*\{")


def mask_literals(text: str) -> str:
    """引号内 / `#` 到行尾 → 等长空格（换行保留）。**下标与行号不变**，可安全用于原文切片。"""
    out = list(text)
    quote = ""
    i, n = 0, len(text)
    while i < n:
        char = text[i]
        if quote:
            if char == "\\" and i + 1 < n and text[i + 1] != "\n":
                out[i] = out[i + 1] = " "  # 转义对（`\"`）整对抹掉，别让被转义的引号提前收尾
                i += 2
                continue
            if char == quote:
                quote = ""
            elif char != "\n":
                out[i] = " "
            i += 1
            continue
        if char in _QUOTES:
            quote = char
        elif char == "#":
            while i < n and text[i] != "\n":
                out[i] = " "
                i += 1
            continue
        i += 1
    return "".join(out)


def brace_body(text: str, open_brace_index: int, masked: str | None = None) -> str:
    """从 `open_brace_index` 的 `{` 起按**掩码文本**配平，返回**原文**里的块内正文。"""
    masked = mask_literals(text) if masked is None else masked
    depth = 0
    for i in range(open_brace_index, len(masked)):
        char = masked[i]
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return text[open_brace_index + 1:i]
    raise AssertionError(
        "花括号不配平 —— conf 被改坏了，或块头定位漏了一处（解析器 = tests/unit_ci_workflows/_nginx_conf.py）")


def location_blocks(text: str) -> list[dict]:
    """→ `[{"spec": <原文里的 location 头（不含 `location` 关键字与结尾 `{`，引号保留）>, "body": <原文正文>}]`。"""
    masked = mask_literals(text)
    out: list[dict] = []
    for m in _LOCATION_HEAD_RE.finditer(masked):
        out.append(
            {
                "spec": text[m.start("spec"):m.end("spec")].strip(),
                "body": brace_body(text, m.end() - 1, masked),
            }
        )
    return out


def server_blocks(text: str) -> list[str]:
    """→ 每个 `server { … }` 段的**原文**正文（引号 / 注释里的花括号不算块边界）。"""
    masked = mask_literals(text)
    return [brace_body(text, m.end() - 1, masked) for m in _SERVER_HEAD_RE.finditer(masked)]


def split_head(spec: str) -> tuple[str, str]:
    """location 头 → `(修饰符, 模式/前缀)`。**引号是 nginx 的语法、不是模式的一部分** ⇒ 一并剥掉。"""
    spec = spec.strip()
    mod = ""
    for prefix in ("^~", "~*", "~", "="):
        if spec.startswith(prefix):
            mod, spec = prefix, spec[len(prefix):].strip()
            break
    if len(spec) >= 2 and spec[0] == spec[-1] and spec[0] in _QUOTES:
        spec = spec[1:-1]
    return mod, spec