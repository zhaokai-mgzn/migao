# 官网页脚公安联网备案号 — 视觉证据（issue #9740）

- 采集日期：2026-12-07
- 基线：`origin/main` @ `20024a77b`（同一工作树内临时换回该版本页脚后采集，未改其它文件）
- 改后：本分支（`agent/footer-beian-codes-7a5002706e37`）
- 采集：Playwright（Chromium）对本地 `next dev` 的官网首页 `/`，**同一页面、视口、浅色主题**；
  截图对象 = 页脚底部合规区（备案号 / 版权 / 免责小字），桌面 `1440×900`、移动 `390×844`。
- 线上现状（2026-12-07 实访 `https://cytda.com/`，HTTP 200）：`浙ICP备2026096585号-2` / `beian.miit.gov.cn`
  各 2 处；`浙公网安备33019202003422号` / `beian.mps.gov.cn` **0 处** ⇒ 本 PR 即补这一处。

| 文件 | 说明 |
|---|---|
| `before-footer-desktop.png` / `after-footer-desktop.png` | 官网首页页脚合规区，桌面 1440×900 |
| `before-footer-mobile.png` / `after-footer-mobile.png` | 官网首页页脚合规区，移动 390×844 |

## 观测

- 改前：页脚只有 ICP 备案号「浙ICP备2026096585号-2」（链接工信部）。
- 改后：同一行追加「浙公网安备33019202003422号」，链接
  `https://beian.mps.gov.cn/#/query/webSearch?code=33019202003422`（新窗口）；ICP 展示与链接不变。
- 移动端 390 宽下两串备案号仍在同一行内，页面 `scrollWidth` = 390（无横向溢出）；桌面 `scrollWidth` = 1440。
- 页脚其余区块（品牌、快速链接、能力入口、免责小字、版权）在改前 / 改后逐像素位置不变。
