# `frontend/bmini-app/report-h5`（线上 `/b/report/`）

> 2026-12-17 用户裁定「仅仅更改路径，都统一合并到 bmini 方便维护」（issue #10043）：
> 本目录原为 `frontend/worker-h5`（线上 `/w/`），**页面与行为一字未改**，只把落地面换成
> `/b/report/`，并随 bmini 的 h5 发布腿一起发布（`scripts/copy-report-h5.mjs` → `dist/report/`）。
>
> 2026-12-27 用户裁定「兼容式一步到位」（issue #10657）：本目录**冻结为旧终端兼容层**；
> 工人端新的 H5 功能 / 页头 / 文案只做在 Taro（`frontend/bmini-app/src/pages/worker/**`），
> 本目录不再双写。只允许旧 APK 兼容性最小修复（例如 F7 姓名折行，必须保留
> `#wh5-current-worker` 的 textContent 契约）。`/s/` 短链仍落本目录；服务端切到 Taro
> `/b/?t=` 必须等最低终端版本基线确认，旧页保留回退；不要直接删除本目录或改原生启动 URL。

## 它是什么

工人端的**静态多页**（零构建纯 ESM）：报工 `index.html`、机台 `machine.html`、计件
`piecework.html`、发货 `shipment.html`、返工 `rework.html`。终端（Windows 一体机 / Android
手持机）用 WebView 打开这里的页面；工人手机扫纸上的码（`/s/<短码>`）由服务端 302 到
`/b/report/?t=<token>`。

## 边界（两条，改这个目录前先读）

| # | 口径 | 落点 |
|---|---|---|
| 1 | **旧终端兼容层，停止双写**：新工人端 H5 功能只做在 `frontend/bmini-app/src/pages/worker/**`；本目录只做旧 APK 兼容性最小修复，不再做功能重写或跨端页头统一 | 兼容修复需保留旧终端依赖的 DOM 契约（如 `#wh5-current-worker`）；见 #10657 |
| 2 | **不做第二套入口**：bmini（商家端 / 小程序 / 工人工作台）里没有指向本目录的跳转；唯一的到达方式是纸码 302 与终端地址 | 判据 `tests/unit_ci_workflows/test_w_retired.py` |

> **桌面导航入口（2026-12-17，issue #10010，用户明确要求）**：登录卡在 Windows / Mac 桌面端显示一个
> 「企业员工登录 → 生意管家商家后台」的**导航入口**（`target=_blank` 打开同环境 `merchant.<域>/login`；
> Android / iOS 不渲染）。它不是新工人面、不改登录 / 报工流程，只是桌面终端把员工引到商家后台的出口。

## 构建与发布

`npm run build:h5` 的 `postbuild:h5` 会跑 `scripts/copy-report-h5.mjs`，把本目录拷进
`dist/report/`（`tests/` 与 `README.md` 不发布）⇒ 随 `bmini-h5-publish` 腿落到
`<静态根>/b/report/`。nginx 的 `location /b/report/` 直出这一份（`.mjs` 的 MIME 与
本命名空间内的 fallback，见 `deploy/swas/nginx.conf`）。

## 判据

- `tests/unit_ci_workflows/test_w_retired.py`（`/w/` 只 301、不供应页面；`/b/report/` 直出本目录；生产代码不再引用 `/w/`）；
- 本目录 `tests/*.test.mjs`（`node --test`，由 `.github/workflows/worker-h5-tests.yml` 跑，路径已指向本目录）；
- 线上身份断言：`deploy/scripts/bmini-h5-verify-served.sh` 的 `/b/report/` body 哈希。

退役背景 = issue #7806 / #7813 / #7906；本目录的搬迁 = issue #10043。
