#!/bin/bash
# ══════════════════════════════════════════════════════════════════════════════
# 线上落地面**身份 + 不串端**断言（issue #5668 的验收判据；CI 发布后必跑，也可本地单跑）
#
# 🔴 为什么不能只看 `/b/` = 200、也不能只看「页面标题/文案」：
#    · 修复**前** `/b/` 就已经是 200 —— nginx 的 `location /` 是 `try_files $uri $uri/ /index.html`，
#      `/b/` 不存在时**静默回落**到根 index.html（C 端米宝）；
#    · 更隐蔽的是：bmini 与 C 端**同为 Taro h5 产物**，实测两者 `dist/index.html` 的
#      `<title>` 都是「观星台窗帘 · 米宝智能助手」、都带 `window.TARO_ENV = 'h5'`，连资源名
#      （`js/app.js` / `css/app.css`）都一样 ⇒ **标记法区分不了这两端**。
#    ⇒ 可判的只有两样：**字节哈希**（线上 body == 本仓库 `frontend/bmini-app/dist/index.html`）
#      与**资源命名空间**（index.html 的引用必须落在 `/b/` 内，不许引用根级 `/js/…`）。
#
# 判据（每条都能单独变红，红证见表）：
#   ① `GET /b/` 与 `GET /b/index.html` == 200 且 body 哈希 == 本仓库 `dist/index.html`；
#   ② **不串端**：`GET /b/<任意子路由>` 也返回 **bmini 的 index.html**（去掉 nginx 里 `/b/` 的
#      自己的 fallback ⇒ 它会回落到根 index.html = C 端 ⇒ 本条红）；
#   ③ **不劫持根**：`GET /` 与 `GET /<根级子路由>` 仍是 **C 端**页面（不得等于 bmini 产物）；
#   ④ **`/w/` 已退役**（issue #10043）：`/w/` 只允许 301 到 `/b/report/`（不再供应页面）；
#      `/s/<短码面>` 仍被代理（不是静态页）。
#   ⑤ **入库标签面不串端**（issue #5052 §7.1 的 nginx 面）：`GET /i/<不可能存在的短码>` **必须**走到
#      admin-api（未知短码 ⇒ 404），**不得**返回根页 —— 少了 nginx 的 `location /i/` 时它会静默
#      落到 `location /` 的 SPA fallback（200 + C 端米宝首页；2026-09-27 线上实测正是这一形态）。
#      ⚠️ 判据**不是**「状态码是 302」（未知短码本来就 404）—— 判据是「**到了 admin-api**」与
#      「**落到了 SPA**」可判：落 SPA 时 body 与 `GET /` 同哈希。
#   ⑥ **入口脚本的 MIME**（issue #6293）：`dist/index.html` 引用的入口脚本的 Content-Type 必须 ∈
#      **JS MIME 白名单**（`.mjs` 被发成 `application/octet-stream` ⇒ 浏览器拒绝执行 module script ⇒
#      白屏，而身份 / 串端 / 字节全对 ⇒ ①~⑤ 会全绿）。判据 = 「属于白名单」而**不是**等于某个字面量。
#
# 用法: bmini-h5-verify-served.sh [BASE_URL] [DIST_DIR]
#   默认 https://app.migaozn.com 与 frontend/bmini-app/dist
#   ⑧ **加工单级短码面**（issue #6867）：`GET /o/<不可能存在的短码>` **必须**走到 admin-api
#      （形态不合法 / 查不到 ⇒ 404、已撤销 ⇒ 410），**不得**落到 `location /` 的 SPA fallback
#      （那会 200 + C 端米宝首页）。与 ⑤ 同款判据、共用同一套等待窗口（同一个 nginx 生效前提）。
#      判定落在 `bmini_o_face_verdict`（纯函数）；`O_PROBE` 是 8 位 Crockford Base32 里一个固定串。
#      ⇒ 本腿覆盖的公开短码前缀：`/i/`（⑤）、`/o/`（⑧）；`/s/` 那一面由 ④ 直接断言。
#
# 环境变量: BMINI_NGINX_WAIT_SECONDS —— ② / ⑤ / ⑧ 的**共同等待窗口**（默认 900s，见下方 §为什么会有等待）
# 退出码：0 = 线上确实是本仓库的 bmini 产物、不串端、根仍是 C 端、`/w/` 已退役；非零 = 逐条打印哪条不成立。
#
# §为什么会有等待（不是「重试到绿」）
#   `/b/<子路由>` 的判定依赖 **nginx 配置里 `location /b/` 的 fallback**，而 nginx 配置由
#   `deploy/swas/deploy.sh` 的「`cp nginx.conf` + reload」随**下一次 deploy 腿**生效 ——
#   与本 job 是**两个并发 run**（同一次 push 触发）。因此首次探测若发现回落，本脚本在
#   **显式窗口内**等待配置生效，并把每次探测打印出来；窗口用完仍回落 ⇒ **判红并给出可行动原因**。
#   窗口内**只有这一条判据**会等：身份 / 根 / `/w/` 退役三条**立刻**判定（它们不依赖 nginx 改动）。
# ══════════════════════════════════════════════════════════════════════════════
set -uo pipefail

BASE=${1:-https://app.migaozn.com}
BASE=${BASE%/}
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DIST_DIR=${2:-$ROOT/frontend/bmini-app/dist}
LOCAL_INDEX="$DIST_DIR/index.html"

SUBDIR=${H5_SUBDIR:-b}
# `/b/<子路由>`：刻意用一个**不存在**的深层路径（SPA 路由不需要真实目录；
# 若它返回根 index.html，说明 fallback 指向了别的应用）
SPA_PROBE="/${SUBDIR}/__bmini_spa_probe__/deep/route"
ROOT_PROBE="/__c_end_spa_probe__"
# `/i/` 探针：一个**不可能存在**的短码（8 位 Crockford 字母表之外）⇒ admin-api 回 404。
# 它证明的是「请求到了 admin-api」而不是「短码有效」—— 后者由 admin-api 的单测与线上日志负责。
I_PROBE="/i/__i_shortlink_probe__"
# `/o/` 探针（issue #6867）：加工单级短码。**形态合法但必然查不到** —— 8 位 Crockford Base32 里的
# 固定串 `ZZZZZZZZ`（全库随机撞上它的概率 ~2^-40）：它落到与真短码**同一条**查询路径（`resolve`
# 归一 → 查库 → 未命中）⇒ 证明的是「请求真的到了 admin-api」，而不是「短码有效」。
# （⚠️ 不像 `/i/` 那样用「形态非法」的串：JOIN 后看到 `/o/ZZZZZZZZ` 才能一眼认出这是探针。）
O_PROBE="/o/ZZZZZZZZ"
WAIT_SECONDS=${BMINI_NGINX_WAIT_SECONDS:-900}
POLL_SECONDS=${BMINI_NGINX_POLL_SECONDS:-20}
# ② 与 ⑤ 依赖**同一次** nginx 配置生效（同一份 nginx.conf）⇒ 共用一个 deadline：
# 总等待不超过 WAIT_SECONDS（不是各等一份，避免 2×900s 顶到 job 的 30min 超时）。
DEADLINE=$(( $(date +%s) + WAIT_SECONDS ))

TMPDIR_RUN="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_RUN"' EXIT

FAILURES=0
ok()   { echo "  ✅ $*"; }
bad()  { echo "  ❌ $*"; FAILURES=$(( FAILURES + 1 )); }

file_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

# 拉一个 URL：写文件 + 回显 HTTP 码（不跟随重定向 —— 302 到别处本身就是失败信号）
fetch() {
  local url=$1 out=$2
  curl -sS -m 20 -H 'Cache-Control: no-cache' -o "$out" -w '%{http_code}' "$url" 2>"$TMPDIR_RUN/curl.err"
}

# ── JS MIME 白名单判据（issue #6293）────────────────────────────────────────────
# 病灶（云测试环境实测 2026-10-04）：`.mjs` **不在** nginx 的 `mime.types` 里 ⇒ 落到 `default_type`
# （本镜像 = application/octet-stream）⇒ 浏览器按 HTML 规范**拒绝执行 module script**
# （Strict MIME type checking is enforced for module scripts）⇒ 页面**整页白屏**。
# 🔴 而**状态码 200 与字节哈希全部正确** ⇒ 本脚本 ①~⑤ 全绿（它们只判身份与串端，**一条都不判 MIME**）。
# 判据形态 = 「Content-Type **属于 JS MIME 白名单**」，**不是**等于某个字面量：
#   `text/javascript` 与 `application/javascript` 都是 WHATWG 认可的 JS MIME（不同 nginx / 发行版
#   给哪个都合法）⇒ 写死其一会在**正确**的部署上误红，逼人改判据而不是改配置（那是降门禁，不是修缺陷）。
JS_MIME_RE='^(application|text)/(x-)?(java|ecma)script([0-9.]+)?$'
# 本腿**依赖的** fail-closed 空集分支声明（issue #6306）：MIME 判据的「取不到就判红」锚在
# `ENTRY_REFS` 上（判据 = tests/unit_ci_workflows/test_served_leg_mime_guard.py）。
FAIL_CLOSED_VARS="ENTRY_REFS"
js_mime_ok() {   # $1 = Content-Type 原文（可带 `; charset=…`）
  local ct
  ct="$(printf '%s' "${1%%;*}" | tr 'A-Z' 'a-z' | tr -d '[:space:]')"
  [[ "$ct" =~ $JS_MIME_RE ]]
}
# 取一个 URL 的 Content-Type（与 issue #6293 的复现命令同形：GET + 丢弃 body；HEAD 不是同一回事）
content_type_of() {
  curl -sS -m 20 -H 'Cache-Control: no-cache' -o /dev/null -w '%{content_type}' "$1" 2>"$TMPDIR_RUN/curl.err" || true
}

# ── 加工单级短码面（`/o/`，issue #6867）的**纯函数判据** ─────────────────────────
# 判据必须落在这行代码上（§23 / `migao-acceptance` 的「每条断言都要有红证」）⇒ 判定**不写在
# `if` 里**，而是收进这个纯函数：给定「HTTP 码 / 探针 body 哈希 / 根页 body 哈希」三个输入，
# 它回三态之一。测试（tests/unit_ci_workflows/test_bmini_h5_hosting.py）从**现役脚本**里抽出
# 函数体**离线直跑**，因此不存在「测试测的是另一份实现」这个形态。
#
# 为什么「体与根页同哈希」是关键判据（而不是「状态码是 302」）：**未知短码本来就回 404**
# （设计 §11.6：短码未知 / 形态不合法 ⇒ 404），而落到 `location /` 的 SPA fallback 会回
# **200 + 根 index.html** ⇒ 可判的是「**body 是不是根页**」（= 串端）；5xx 单独判（代理坏了，
# 不是「短码不存在」—— 把它读成 404 会把运维故障当成设计行为）。
bmini_o_face_verdict() {   # $1=HTTP码  $2=探针body哈希（取不到传 `(空)`）  $3=根页body哈希
  local code=$1 got=$2 root=$3
  if [ "$got" = "$root" ]; then
    echo "spa-fallback:$code:$got"
  elif printf '%s' "$code" | grep -qE '^[0-9]+$' && [ "$code" -ge 500 ]; then
    echo "broken:$code"
  elif [ "$code" = "404" ] || [ "$code" = "410" ]; then
    echo "ok:$code"
  else
    echo "unexpected:$code:$got"
  fi
}

echo "== bmini h5 落地面身份 + 不串端断言 =="
echo "   BASE_URL=$BASE"
echo "   DIST_DIR=$DIST_DIR"
[ -f "$LOCAL_INDEX" ] || { echo "❌ 本仓库缺少 ${LOCAL_INDEX}（无法比对身份；请先 \`npm run build:h5\`）" >&2; exit 2; }
EXPECTED_INDEX_SHA="$(file_sha256 "$LOCAL_INDEX")"
echo "   本仓库 dist/index.html 哈希=$EXPECTED_INDEX_SHA"
echo ""

# ── ① /b/ 与 /b/index.html ──────────────────────────────────────────────────
echo "① GET $BASE/${SUBDIR}/ 与 /${SUBDIR}/index.html"
for path in "/${SUBDIR}/" "/${SUBDIR}/index.html"; do
  out="$TMPDIR_RUN/b-index.html"
  CODE=$(fetch "$BASE$path" "$out")
  if [ "$CODE" = "200" ] && [ -s "$out" ] && [ "$(file_sha256 "$out")" = "$EXPECTED_INDEX_SHA" ]; then
    ok "GET $path → 200，body 哈希 = 本仓库 dist/index.html"
  else
    bad "GET $path → HTTP ${CODE}，body 哈希 $( [ -s "$out" ] && file_sha256 "$out" || echo '(空)' ) ≠ 本仓库 ${EXPECTED_INDEX_SHA}（返回的不是这次构建的 bmini 产物）"
  fi
done
echo ""

# ── ② 不串端：/b/<子路由> 必须是 bmini 自己的 index.html ─────────────────────
echo "② GET $BASE${SPA_PROBE}（不存在的子路由 ⇒ 走 nginx 里 /${SUBDIR}/ 的 fallback）"
CODE=$(fetch "${BASE}${SPA_PROBE}" "$TMPDIR_RUN/spa.html")
if [ "$CODE" = "200" ] && [ -s "$TMPDIR_RUN/spa.html" ] && [ "$(file_sha256 "$TMPDIR_RUN/spa.html")" = "$EXPECTED_INDEX_SHA" ]; then
  ok "子路由返回 bmini 的 index.html（fallback 在自己的命名空间内，未串到别的应用）"
else
  GOT_SHA=$( [ -s "$TMPDIR_RUN/spa.html" ] && file_sha256 "$TMPDIR_RUN/spa.html" || echo '(空)' )
  if [ "$GOT_SHA" != "$EXPECTED_INDEX_SHA" ] && [ "$WAIT_SECONDS" -gt 0 ]; then
    echo "  ⏳ HTTP ${CODE}，body 哈希 $GOT_SHA ≠ bmini —— 可能是 nginx 配置（\`location /${SUBDIR}/\`）"
    echo "     还没随 deploy 腿生效（deploy.sh 会 \`cp nginx.conf\` + reload，与本次发布是两个并发 run）。"
    echo "     最多等待 ${WAIT_SECONDS}s（每 ${POLL_SECONDS}s 探测一次）："
    waited=0
    while [ "$(date +%s)" -lt "$DEADLINE" ]; do
      sleep "$POLL_SECONDS"
      waited=$(( waited + POLL_SECONDS ))
      CODE=$(fetch "${BASE}${SPA_PROBE}" "$TMPDIR_RUN/spa.html")
      GOT_SHA=$( [ -s "$TMPDIR_RUN/spa.html" ] && file_sha256 "$TMPDIR_RUN/spa.html" || echo '(空)' )
      if [ "$GOT_SHA" = "$EXPECTED_INDEX_SHA" ]; then
        ok "等 ${waited}s 后：子路由返回 bmini 的 index.html（nginx 配置已生效）"
        break
      fi
      echo "     … ${waited}s：HTTP ${CODE}，哈希 $GOT_SHA"
    done
  fi
  if [ "$( [ -s "$TMPDIR_RUN/spa.html" ] && file_sha256 "$TMPDIR_RUN/spa.html" || echo '(空)' )" != "$EXPECTED_INDEX_SHA" ]; then
    bad "GET $SPA_PROBE 没有返回 bmini 的 index.html（HTTP ${CODE}）—— nginx 的 \`location /${SUBDIR}/\` 缺少落在 /${SUBDIR}/index.html 的 fallback（会静默回落根 index.html = C 端米宝）"
    echo "     处置：确认 \`deploy/swas/nginx.conf\` 的 \`location /${SUBDIR}/\` 已在**本次合并的 commit** 上；"
    echo "           等 deploy-* 跑完（它才会 cp nginx.conf + reload）后用 \`gh run rerun <run-id>\` 重跑本 job。"
  fi
fi
echo ""

# ── ③ 不劫持根：根面只承一页退役占位，**且不再有 SPA 回落**（issue #9249）──────────
# 口径变更（2026-11-26，C 端随 #9233 下线）：根面从「C 端米宝 SPA」变成「一页退役占位」，
# `location /` 的 try_files 收成 `=404`（末位指向已删文件会把任意缺失路径变成 500）。
# ⇒ 本步拆成两条独立判据：
#   · `GET /`            → **200**，且 body 不是 bmini 产物（根被 /b/ 规则劫持 ⇒ 红）；
#   · `GET $ROOT_PROBE`  → **404**（根面无回落；若回 200 说明兜底被写回去了 ⇒ 红）。
echo "③ GET $BASE/（200，且不是 bmini）与 ${ROOT_PROBE}（404：根面无 SPA 回落）"
out="$TMPDIR_RUN/root.html"
CODE=$(fetch "$BASE/" "$out")
if [ "$CODE" != "200" ] || [ ! -s "$out" ]; then
  bad "GET / → HTTP ${CODE}（期望 200：根面是退役占位页；空白 = 静态根被人清空了）"
else
  GOT_SHA=$(file_sha256 "$out")
  if [ "$GOT_SHA" = "$EXPECTED_INDEX_SHA" ]; then
    bad "GET / 返回的是 **bmini 产物**（哈希 = ${EXPECTED_INDEX_SHA}）—— 根被 /${SUBDIR}/ 规则劫持了"
  else
    ok "GET / → 200，body 不是 bmini 产物（根面是退役占位）"
  fi
fi
CODE=$(fetch "$BASE$ROOT_PROBE" "$TMPDIR_RUN/root_probe.html" || true)
if [ "$CODE" != "404" ]; then
  bad "GET $ROOT_PROBE → HTTP ${CODE}（期望 **404**：根面已按 issue #9249 收掉 SPA 回落；"\
"回 200/500 说明兜底又被写回去了 ⇒ 任意缺失路径会变 500）"
else
  ok "GET $ROOT_PROBE → 404（根面无 SPA 回落）"
fi
echo ""

# ── ③b `/b/report/` 身份（issue #10043：工人端静态多页已搬进 bmini，随本发布腿落地）──────────
# 判据 = 每一页 `/b/report/<页>` 的 body 哈希 == 本仓 `frontend/bmini-app/report-h5/<页>`。
# 红证：删掉 nginx 的 `location /b/report/` ⇒ 落到 `location /b/` 的 SPA fallback（body = bmini 首页）⇒ 必红；
#       发布产物缺 `report/` 子树 ⇒ 页面 404 ⇒ 必红（这正是「发布腿漏了一页」的形态）。
# 🔴 逐页而**不是**只看首页：`机台 / 我的计件 / 拍照发货 / 返工记录` 是四个独立 HTML，
#    少一张 = 工人在那条动线上点进去白屏，而首页照样全绿。
REPORT_LOCAL="$ROOT/frontend/bmini-app/report-h5"
REPORT_MISSING=0
for page in index.html machine.html piecework.html shipment.html rework.html; do
  R_CODE=$(fetch "$BASE/b/report/$page" "$TMPDIR_RUN/br-$page")
  if [ "$R_CODE" != "200" ]; then
    bad "GET /b/report/$page → HTTP ${R_CODE}（期望 200：页面没随 bmini 发布腿落地）"; REPORT_MISSING=1; continue
  fi
  if [ ! -f "$REPORT_LOCAL/$page" ]; then
    bad "本仓缺 $REPORT_LOCAL/$page ⇒ 无法判定（不许把「没有对照物」当通过）"; REPORT_MISSING=1; continue
  fi
  if [ "$(file_sha256 "$TMPDIR_RUN/br-$page")" != "$(file_sha256 "$REPORT_LOCAL/$page")" ]; then
    bad "GET /b/report/$page 与本仓 report-h5/$page 不一致 —— 线上不是本次产物"
    REPORT_MISSING=1
  fi
done
[ "$REPORT_MISSING" -eq 0 ] && ok "GET /b/report/{index,machine,piecework,shipment,rework}.html 全部 200 且与本仓逐字节一致"
REPORT_MOD_CODE=$(fetch "$BASE/b/report/src/app.mjs" "$TMPDIR_RUN/b-report-app.mjs")
if [ "$REPORT_MOD_CODE" = "200" ]; then
  ok "GET /b/report/src/app.mjs → 200（子资源同样由本命名空间直出）"
else
  bad "GET /b/report/src/app.mjs → HTTP ${REPORT_MOD_CODE}（子资源不可读 ⇒ 页面白屏）"
fi
echo ""

# ── ④ `/w/` 已退役（issue #10043）────────────────────────────────────────────
# 页面全部迁到 `/b/report/`；`/w/` 只留一条 301（旧终端壳发版前 / 工人书签的出口），
# 不再供应任何页面。红证：把 nginx 的 `/w/` 块恢复成静态供应 ⇒ `/w/` 回 200 ⇒ 必红。
echo "④ /w/ 退役（只允许 301 到 /b/report/）"
W_LINE=$(curl -sS -o /dev/null -m 20 -w '%{http_code} %{redirect_url}' "$BASE/w/?t=__bmini_verify__" 2>"$TMPDIR_RUN/curl.err")
W_CODE=${W_LINE%% *}
W_LOC=${W_LINE#* }
case "$W_CODE" in
  301|302)
    case "$W_LOC" in
      */b/report/*) ok "GET /w/?t=… → ${W_CODE} ${W_LOC}（旧书签/旧终端壳的出口）" ;;
      *) bad "GET /w/?t=… → ${W_CODE} 但 Location=${W_LOC:-（空）}（应指向 /b/report/）" ;;
    esac
    ;;
  *) bad "GET /w/?t=… → HTTP ${W_CODE}（期望 301/302：/w/ 只保留跳转，不再供应页面）" ;;
esac
# `/s/<短码>` 必须仍由 admin-api 代理（不是静态面）。
# ⚠️ 边界（照实登记）：短码要查库、且真实短码是一次性的，本判据**只能**证明「这一面没有被静态化/
#    没被 /b/ 的规则吃掉」—— 它断言不了短码语义（那由 admin-api 的单测与线上日志负责）。
CODE=$(fetch "$BASE/s/__bmini_verify__" "$TMPDIR_RUN/s.html")
S_SHA=$( [ -s "$TMPDIR_RUN/s.html" ] && file_sha256 "$TMPDIR_RUN/s.html" || echo '(空)' )
if [ "$CODE" -ge 500 ] 2>/dev/null; then
  bad "GET /s/__bmini_verify__ → HTTP ${CODE}（5xx：代理面坏了，不是「短码不存在」）"
elif [ "$S_SHA" = "$EXPECTED_INDEX_SHA" ]; then
  bad "GET /s/__bmini_verify__ 返回了 bmini 产物 —— /s/ 面被静态化/被劫持了"
elif [ "$S_SHA" = "$(file_sha256 "$TMPDIR_RUN/root.html")" ]; then
  bad "GET /s/__bmini_verify__ 返回了根 C 端页面 —— /s/ 没有走到 admin-api 代理"
else
  ok "GET /s/__bmini_verify__ → HTTP ${CODE}（非静态页 ⇒ 仍由 admin-api 代理）"
fi
echo ""

# ── ⑤ 入库标签面：/i/<短码> 必须到 admin-api（不得落到 location / 的 SPA fallback）──────────
# 🔴 为什么不能只看「状态码是 302」：未知短码本来就回 **404**（设计 §5.2），而 SPA fallback 回的是
#    **200 + 根页** ⇒ 可判的是「body 是否等于根页」（= 串端）与「是不是 5xx」（= 代理坏了）。
#    根页 body 取自 ③（`GET /` 与根级子路由的落地面）。
echo "⑤ GET $BASE${I_PROBE}（不可能存在的短码 ⇒ admin-api 回 404；SPA fallback 会回根页）"
ROOT_SHA=$( [ -s "$TMPDIR_RUN/root.html" ] && file_sha256 "$TMPDIR_RUN/root.html" || echo '(空)' )
if [ "$ROOT_SHA" = "(空)" ]; then
  bad "拿不到根页 body（③ 未取到）⇒ ⑤ 无法判定 /i/ 是否串端（无法判定不得当通过）"
else
  CODE=$(fetch "${BASE}${I_PROBE}" "$TMPDIR_RUN/i.html")
  I_SHA=$( [ -s "$TMPDIR_RUN/i.html" ] && file_sha256 "$TMPDIR_RUN/i.html" || echo '(空)' )
  # 与 ② 同因：nginx 配置随 deploy 腿生效（两个并发 run）⇒ 有上界地等，且与 ② 共用同一个 deadline
  while [ "$I_SHA" = "$ROOT_SHA" ] && [ "$(date +%s)" -lt "$DEADLINE" ]; do
    echo "     ⏳ HTTP ${CODE}，body 与根页同哈希 ⇒ \`location /i/\` 还没随 nginx 配置生效，继续等…"
    sleep "$POLL_SECONDS"
    CODE=$(fetch "${BASE}${I_PROBE}" "$TMPDIR_RUN/i.html")
    I_SHA=$( [ -s "$TMPDIR_RUN/i.html" ] && file_sha256 "$TMPDIR_RUN/i.html" || echo '(空)' )
  done
  if [ "$I_SHA" = "$ROOT_SHA" ]; then
    bad "GET ${I_PROBE} → HTTP ${CODE} 且 body 与 \`GET /\` 同哈希 = 落到了 location / 的 SPA fallback（C 端米宝）：\`location /i/\` 没随 nginx 配置生效（扫标签会看到错页面；HTTP 200 不是错误码，监控不会红）"
    echo "     处置：确认 \`deploy/swas/nginx.conf\` 的 \`location /i/\` 已在**本次合并的 commit** 上；"
    echo "           等 deploy-* 跑完（它才会 cp nginx.conf + reload）后用 \`gh run rerun <run-id>\` 重跑本 job。"
  elif [ "$CODE" -ge 500 ] 2>/dev/null; then
    bad "GET ${I_PROBE} → HTTP ${CODE}（5xx：/i/ 的代理面坏了，不是「短码不存在」）"
  elif [ "$CODE" = "404" ] || [ "$CODE" = "410" ]; then
    ok "GET ${I_PROBE} → HTTP ${CODE}（到了 admin-api：未知短码 404 / 已撤销 410，符合设计 §5.2）"
  else
    bad "GET ${I_PROBE} → HTTP ${CODE}，且 body 既不是根页也不是预期的 404/410 ⇒ /i/ 面语义变了（先核端点语义，再改本判据 —— 不许直接把期望改成现状）"
  fi
fi
echo ""

# ── ⑥ 入口脚本的 MIME（issue #6293）────────────────────────────────────────────
# 判据对象 = 本地产物 `dist/index.html` 里 `<script src=…>` 引用的**入口脚本**（现取 ⇒ 产物从 `.js`
# 换成 `.mjs` 时判据自动跟上，不写死路径）。为什么必须单列一段：①~⑤ 判的是身份与串端，
# 而**字节全对也照样白屏** —— 浏览器对 module script 先做 MIME 检查（octet-stream ⇒ 拒绝执行）。
# 取不到任何入口引用 ⇒ 判红（fail-closed）：「没跑」必须长得像「没跑」，不许当通过。
echo "⑥ 入口脚本的 MIME（Content-Type 必须 ∈ JS MIME 白名单）"
ENTRY_REFS="$(grep -oE '<script[^>]*src="[^"]+"' "$LOCAL_INDEX" 2>/dev/null | sed -E 's/.*src="([^"]+)".*/\1/' | sort -u)"
if [ -z "$ENTRY_REFS" ]; then
  bad "本地产物 ${LOCAL_INDEX} 里取不到 <script src=…> —— MIME 判据会空跑（不许当通过）"
fi
while IFS= read -r ref; do
  [ -n "$ref" ] || continue
  case "$ref" in
    http*://*) url="$ref" ;;
    /*)        url="$BASE$ref" ;;
    *)         url="$BASE/${SUBDIR}/${ref#./}" ;;
  esac
  ct="$(content_type_of "$url")"
  if js_mime_ok "$ct"; then
    ok "GET $url → Content-Type ${ct}（∈ JS MIME 白名单）"
  else
    bad "GET $url → Content-Type ${ct:-（空）} 【∉ JS MIME 白名单】—— 浏览器会拒绝执行 module script ⇒ 页面整页白屏（HTTP 200 / 字节哈希一致都救不了）"
  fi
done <<< "$ENTRY_REFS"
echo ""

# ── ⑧ 加工单级短码面：/o/<短码> 必须到 admin-api（不得落到 location / 的 SPA fallback）────────
# issue #6867：`/o/<短码>`（加工单纸上的码）是**与 `/i/` 同族的第三个公开短码前缀**。
# 缺 `location /o/` 时它会落到 `location /` 的 `try_files … /index.html` ⇒ **200 + C 端米宝首页**
# （2026-09-27 在 `/i/` 上实测过的同款静默串端）：HTTP 200 不是错误码 ⇒ 监控不红、只有真机扫码才发现。
# 🔴 判据**不是**「状态码是 302」——探针用的是**不存在**的短码，按设计本来就回 404（§11.6）；
#    关键是 ① **body 不是根页**（落到 SPA 才会是）② 不是 5xx（那说明代理面坏了，不是「码不存在」）。
#    三态判定在纯函数 `bmini_o_face_verdict` 里（上面），这里只取数 + 打印。
echo "⑧ GET $BASE${O_PROBE}（加工单级短码：不存在的短码 ⇒ admin-api 回 404；SPA fallback 会回根页）"
ROOT_SHA=$( [ -s "$TMPDIR_RUN/root.html" ] && file_sha256 "$TMPDIR_RUN/root.html" || echo '(空)' )
if [ "$ROOT_SHA" = "(空)" ]; then
  bad "拿不到根页 body（③ 未取到）⇒ ⑧ 无法判定 /o/ 是否串端（无法判定不得当通过）"
else
  CODE=$(fetch "${BASE}${O_PROBE}" "$TMPDIR_RUN/o.html")
  O_SHA=$( [ -s "$TMPDIR_RUN/o.html" ] && file_sha256 "$TMPDIR_RUN/o.html" || echo '(空)' )
  # 与 ② / ⑤ 同因：nginx 配置随 deploy 腿生效（两个并发 run）⇒ 有上界地等，且与 ② 共用同一个 deadline
  while [ "$O_SHA" = "$ROOT_SHA" ] && [ "$(date +%s)" -lt "$DEADLINE" ]; do
    echo "     ⏳ HTTP ${CODE}，body 与根页同哈希 ⇒ \`location /o/\` 还没随 nginx 配置生效，继续等…"
    sleep "$POLL_SECONDS"
    CODE=$(fetch "${BASE}${O_PROBE}" "$TMPDIR_RUN/o.html")
    O_SHA=$( [ -s "$TMPDIR_RUN/o.html" ] && file_sha256 "$TMPDIR_RUN/o.html" || echo '(空)' )
  done
  case "$(bmini_o_face_verdict "$CODE" "$O_SHA" "$ROOT_SHA")" in
    ok:*)
      ok "GET ${O_PROBE} → HTTP ${CODE}（到了 admin-api：短码不存在 / 形态不合法 ⇒ 404，已撤销 ⇒ 410）"
      ;;
    spa-fallback:*)
      bad "GET ${O_PROBE} → HTTP ${CODE} 且 body 与 \`GET /\` 同哈希 = 落到了 location / 的 SPA fallback（C 端米宝）：\`location /o/\` 没随 nginx 配置生效（扫加工单纸会看到错页面；HTTP 200 不是错误码，监控不会红）"
      echo "     处置：确认 \`deploy/swas/nginx.conf\` 的 \`location /o/\` 已在**本次合并的 commit** 上；"
      echo "           等 deploy-* 跑完（它才会 cp nginx.conf + reload）后用 \`gh run rerun <run-id>\` 重跑本 job。"
      ;;
    broken:*)
      bad "GET ${O_PROBE} → HTTP ${CODE}（5xx：/o/ 的代理面坏了，不是「短码不存在」）"
      ;;
    *)
      bad "GET ${O_PROBE} → HTTP ${CODE}，且 body 既不是根页也不是预期的 404/410 ⇒ /o/ 面语义变了（先核端点语义，再改本判据 —— 不许直接把期望改成现状）"
      ;;
  esac
fi
echo ""

if [ "$FAILURES" -gt 0 ]; then
  echo "❌ bmini h5 落地面断言**失败 ${FAILURES} 条**：$BASE/${SUBDIR}/ 的落地面不符合本仓库产物 / 或串了端"
  exit 1
fi
echo "✅ 全部通过：$BASE/${SUBDIR}/ = 本仓库 frontend/bmini-app/dist（含子路由 fallback）、根仍是 C 端、/w/ 已退役、/i/ 面到了 admin-api、/o/ 面到了 admin-api、入口脚本 Content-Type ∈ JS MIME 白名单"
