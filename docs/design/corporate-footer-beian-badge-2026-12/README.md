# 官网页脚「公网安备」标识图标 — 视觉证据（issue #9802）

- 采集日期：2026-12-12（Asia/Shanghai 11:01）
- 改前 = **线上真身** `https://cytda.com/`（部署自 `origin/release`，页脚只有两串纯文字链接）
- 改后 = 本分支 `frontend/admin-web` 本地 `next dev`（`http://127.0.0.1:3101/`）
- 采集：Playwright（Chromium），同一页面 `/`、同一浅色主题；截图对象 = `<footer>`，
  桌面 `1440×900`、移动 `390×844`；读取 `img.naturalWidth/Height` 与 `document.documentElement.scrollWidth`

| 文件 | 说明 |
|---|---|
| `before-live-cytda-footer-desktop.png` / `-mobile.png` | 线上现状：`浙公网安备33019202003422号` 前后**无 `<img>`**（`beian.img = null`） |
| `after-local-footer-desktop.png` / `-mobile.png` | 改后：编号前有官方标识，`src=/beian/ghs.png`、自然尺寸 20×20、实测渲染 20px、`complete=true` |

## 观测读数（脚本原样输出）

```json
{"url":"https://cytda.com/","viewport":"1440x900","scrollWidth":1440,"beian":{"found":true,"href":"https://beian.mps.gov.cn/#/query/webSearch?code=33019202003422","img":null}}
{"url":"http://127.0.0.1:3101/","viewport":"1440x900","scrollWidth":1440,"beian":{"found":true,"href":"https://beian.mps.gov.cn/#/query/webSearch?code=33019202003422","img":{"src":"/beian/ghs.png","w":20,"h":20,"complete":true,"renderedW":20}}}
{"url":"http://127.0.0.1:3101/","viewport":"390x844","scrollWidth":390,"beian":{"found":true,"href":"https://beian.mps.gov.cn/#/query/webSearch?code=33019202003422","img":{"src":"/beian/ghs.png","w":20,"h":20,"complete":true,"renderedW":20}}}
```

## AI 读图判定（本会话实看，非推断）

- 桌面 1440：末行「浙ICP备2026096585号-2 · ㊣ 浙公网安备33019202003422号」—— 标识**在编号左侧、与文字同一行、同一垂直中线**，
  未挤压「·」分隔符；页脚其余区块（品牌 / 快速链接 / 产品能力 / 开始使用 / 免责小字 / 版权）位置与改前一致。
- 移动 390：末行未换行（`scrollWidth = 390`，无横向溢出）；18 位编号与 20px 标识同排可读。
- 与阿里云页脚对比：同类「图标 + 编号」形态；阿里云左侧另一枚图标是**电子营业执照亮照**（`zzlz.gsxt.gov.cn` 带签名串，
  需市场监管下发），本页不展示也不自造。

## 资产来源

- 原件：`https://beian.mps.gov.cn/img/ghs.png`（2026-12-12 实测 `200 image/png`，20×20 RGBA，19,256 字节）
- 入库：`frontend/admin-web/public/beian/ghs.png`（同字节，SHA-256 `a20583c81805fe64f7fa210851ce29754af9d25fd6aa5a3225a9557529602513`）
  —— 本地化，不热链（免 CSP `img-src` 放行与外站失效牵连）。
