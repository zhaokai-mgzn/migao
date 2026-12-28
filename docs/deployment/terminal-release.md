# 生意管家终端发布与回滚（Windows 一体机 / Android 手持机）

> 关联：issue #8195（本仓发布腿 + 官网下载页）、终端仓 `zhaokai-mgzn/migao-terminal` 的 `docs/release.md`（产物怎么构建）。
> 本文只讲**从终端仓 Release 到线上可用**这一段，不重复构建步骤。

## 1. 线上坐标（终端程序里写死的，不是本仓的自由选择）

**两套环境，域名与静态根都不同 —— 别搞混**（唯一真值 = 终端仓 `src/terminal/Env.cs`）：

| | 生产（正式渠道） | 测试（联调渠道） |
|---|---|---|
| 业务域 | `https://app.cytda.com` | `https://app.migaozn.com` |
| 官网 | `https://www.cytda.com` | `https://www.migaozn.com` |
| 发布目标 | `target=prod`（**必须显式点名**） | `target=test`（workflow 默认值） |
| 终端构建 | `Env.BaseUrl` 缺省即生产 | 仅联调时改 `Env.cs`（或构建覆盖） |

生产坐标：

| 件 | 地址 / 位置 | 出处 |
|---|---|---|
| Windows 更新清单 | `https://app.cytda.com/terminal/latest.json` | 终端 `src/terminal/Env.cs` 的 `WindowsManifestUrl`（由 `BaseUrl` 派生） |
| Android 更新清单 | `https://app.cytda.com/terminal/android/latest.json` | 终端 `android/.../Updater.java` 的 `DEFAULT_MANIFEST` |
| Android 裁高计算终端更新清单 | `https://app.cytda.com/terminal/compat/android/latest.json` | 兼容版仓 `migao-terminal-compat` 的 `Env.ANDROID_MANIFEST` |
| 安装包 | `https://app.cytda.com/terminal/<文件名>`（清单里的 `download_url`） | 发布腿生成 |
| 官网下载页 | `https://www.cytda.com/download`（`www` 308 到裸域） | 本仓 `frontend/admin-web/src/app/(corporate)/download/` |
| 静态根 | `/opt/migao-deploy/h5` 下的 `terminal/` 子树 | `deploy/swas/nginx.conf` 的 `root` + `location /terminal/` |

> ⚠️ **两个域是两套独立静态根**：只发 `target=prod` 时，`app.migaozn.com` 仍停在上一个版本
> （2026-12-10 实测：生产已 `1.0.20`、测试还停在 `1.0.19`，从测试域下载就拿不到新包）。
> 发版时按需各发一次；**下载页两条腿都读同源清单，所以「页面显示哪个版本」取决于你发了哪个域**。

nginx 口径（`deploy/swas/nginx.conf`）：`/terminal/` 有**自己的 location**，`try_files $uri =404`
⇒ 缺失文件是 404，**不回落**根 `index.html`（回落 = HTTP 200 的一页 C 端米宝 HTML，监控不红）；
清单 `application/json`、安装包 `application/octet-stream`；**不限流**（批量更新会误伤）。

### 1.0 Android 单独发布（2026-12-28，不与 Windows 联动）

- 终端仓用 `android-v<major>.<minor>.<patch>` 发布 Android-only Release（`android-release.yml`，资产仅 APK / latest-android.json / SHA256SUMS.txt）。
- 主仓 `terminal-publish.yml` 必须设置 **`android_only=true`**：只更新 Android 清单与 APK，**保留现有 Windows 清单、exe 逐字节不动**。
- 生产 / 测试同一套脚本；Android versionCode 仍必须单调递增。

### 1.1 Windows 单独发布（2026-12-28，不与 Android 联动）

- 终端仓用 `win-v<major>.<minor>.<patch>` 发布 Windows-only Release（`windows-release.yml`，资产仅 exe / latest.json / SHA256SUMS.txt）。
- 主仓 `terminal-publish.yml` 必须设置 **`windows_only=true`**：只更新 `terminal/latest.json` 与 exe，**保留现有 Android 清单、APK 与 android/ 子树逐字节不动**；
  这样 Windows 更新不会让标签机（Android）弹出升级提示。
- `windows_only=true` 不要求 `android_version_code`，测试与生产目标都走同一套脚本；生产仍受部署机机器闸门约束。
- Android 正式发布仍走 `v*` 的 `release.yml`（或兼容版 `terminal-compat-publish.yml`），不要用 win-v tag 更新 Android。

## 2. 发布源：终端仓的 GitHub Release

发布腿**不构建**产物，只搬运终端仓某个 Release 里的资产：

- 资产名：`*.exe`（Windows 安装包）与 `*.apk`（Android 安装包），**各自恰好一个**；
  名字可以显式指定（`--windows-asset` / `--android-asset`，workflow 走默认发现）。
- 可选：Release 里带 `latest-android.json` ⇒ 未显式给 `android_version_code` 时从中读 `versionCode`。
- 从 Release 的 tag 推导 Windows 版本（`terminal-v1.0.1` / `v1.0.1` ⇒ `1.0.1`），也可用 `version` 输入显式给出。

> **发布源已闭合**（terminal#12 之前的缺口已补）：终端仓 `.github/workflows/release.yml` 由 tag
> `v<major>.<minor>.<patch>` 触发，复用 `windows.yml` / `android.yml` 出包（Android 强制签名），
> 汇总资产后创建**已发布** Release。本仓发布腿只搬资产，缺资产时第一步就判红并列出实际资产。

## 3. 一次性前置（由人完成，缺了 workflow 会出声失败）

终端仓是 **private** ⇒ 本仓的 `GITHUB_TOKEN` 读不到它的 Release ⇒ 需要一个只读 PAT：

```bash
# fine-grained PAT：Repository access = 仅 zhaokai-mgzn/migao-terminal，Permissions = Contents: Read-only
gh secret set TERMINAL_REPO_TOKEN --repo zhaokai-mgzn/migao --body '<PAT>'

# 兼容版仓同样是 private，发布腿用另一个只读 token（仅 migao-terminal-compat，Contents: Read-only）
gh secret set TERMINAL_COMPAT_REPO_TOKEN --repo zhaokai-mgzn/migao --body '<PAT>'
```

其余凭据都是既有的（`ALIYUN_ACCESS_KEY_ID/SECRET` + `ACR_USERNAME/ACR_PASSWORD`），**不新增**。

## 4. 发布步骤（人工闸，必须点名 tag）

> 🔴 **非部署机不允许发布生产**（2026-12-22 用户裁定）：GitHub 上 `target=prod` 已关闭（机器闸门步骤直接 `exit 1`）；
> `target=test` 仍走 GitHub workflow 不受影响。terminal 的 prod 发布只能在部署机上执行（本地入口待补，见 issue #10433）。

```bash
# 1) 确认终端的 versionCode 大于**目标环境**线上（生产看 cytda，测试看 migaozn —— 别比错域）
curl -fsS https://app.cytda.com/terminal/android/latest.json | python3 -m json.tool

# 2) 触发（workflow_dispatch；失败在 run 上可见，不静默半成品）
gh workflow run terminal-publish.yml --ref main \
  -f release_tag=v1.0.20 \
  -f android_version_code=<大于线上> \
  -f version=1.0.20.0 \
  -f target=prod \
  -f notes='版本说明（会展示在下载页）'

# 3) 看结论（不要只看「有没有绿」——看最后两步的断言读数）
gh run watch $(gh run list --workflow terminal-publish.yml --limit 1 --json databaseId --jq '.[0].databaseId')
```

发布腿内部顺序（`deploy/scripts/terminal-publish-ci.sh` + `deploy/swas/terminal-publish-remote.sh`）：

1. `gh release download` 取资产（**跨仓**，用 `TERMINAL_REPO_TOKEN`）；
2. `prepare`：复制安装包 → 生成 `latest.json` / `latest-android.json`，**回读校验**字段与哈希；
3. 载荷装进 ACR 传输镜像并推送（`docker manifest inspect` 复验，推送有墙钟上界）；
4. SWAS `RunCommand` 执行远端脚本：**先** `assert_payload_complete`（清单 ⇄ 载荷的 `sha256` / `size` /
   `download_url` 逐条比对）**再**收敛 `<静态根>/terminal` 子树并整份拷入；
5. 断言：远端 `latest.json` / `android/latest.json` 的哈希 == 本地载荷、静态根 `index.html` 前后一致；
6. served 断言：两份清单元数据哈希一致 + `Content-Type: application/json` + 安装包
   `application/octet-stream` + 缺失文件 **404**。

**幂等**：远端先收敛目标子树再整份拷入 ⇒ 同一版连发两次逐字节一致；陈旧文件（上一版的安装包）会被收敛掉。
**失败可见**：任一步失败 ⇒ 非零退出；载荷与清单不一致时**什么都没改**（校验在写入之前）。

## 5. 回滚

| 场景 | 做法 |
|---|---|
| 新版本装坏了（还没扩散） | 重新触发 `terminal-publish.yml` 并 `release_tag` 指向**上一个正常版本**的 tag（这是唯一可靠的回滚：`terminal/` 子树被整份覆盖，不残留坏包）；Android 的 `versionCode` 必须**大于**线上才会被已装机器判定为更新 ⇒ 若上一版的 versionCode 更小，已升级的机器只能**手动重装**（登记到终端仓 terminal#12） |
| 只想让「检查更新」停止提示 | 把清单的 `version`（Windows）/ `versionCode`（Android）改回当前线上版本后重新发布 —— 仍走同一条腿（不要手改线上文件：手改没有哈希自证，下一次发布也会被覆盖） |
| 下载页要立刻变「暂未发布」 | 删除线上清单（`terminal/latest.json` / `terminal/android/latest.json`）⇒ 下载页读不到就显示「暂未发布」，不编造版本号；恢复 = 重新跑一次发布 |

## 6. 证书现状（如实登记）

- **Windows 未签名**：已购的是 **TLS 域名证书**（DV，EKU=Server Authentication ——
  `migaozn.com` 与生产域 `cytda.com` 均在用），**不能**用于 Authenticode；
  代码签名需另买 OV/EV 且要云签名/HSM 形态（否则 CI 无法自动出包）。
- 因此 Windows 首次运行会出现 **SmartScreen** 提示（「Windows 已保护你的电脑」）⇒ 官网下载页只写**商家要做的动作**
  （「更多信息 → 仍要运行」）并公布 **SHA256**；安装程序启动时也会把自己的 SHA-256 写进日志/界面（终端仓实现）。
- 🔴 **本节是采购现状的唯一留档处，不上官网**（2026-11-24 用户裁定：「这种信息不适合放到官网」）：
  「尚未购买代码签名证书 / 不签名 / 由安装程序自证哈希」属于**采购进度 + 风控现状**，
  商家读不出要做什么，反而把内部资质现状摆到对外页面。判据 = `corporate-visual-copy-guards.test.ts` 的
  「不摆运营内部事实与内部路由」（`代码签名证书` / `未购买` / `证书补齐` / `自证哈希` / `发布清单` /
  `latest.json` / `/terminal/` 出现在官网对外面即红）。证书补齐后**改本节**，官网无需同步说明。
- **Android 签名**：keystore 只存终端仓 Secrets（`ANDROID_KEYSTORE_BASE64` 等）。**换 key = 已装机器无法升级**
  （必须卸载重装）⇒ 这把 key 是长期资产，不随发布流程变动。
- **不上架应用市场**：终端只从官网下载页面直发（企业内部工具、无市场审核流程）；
  安装需允许「未知来源应用」，下载页已写明。

## 7. 已知坑（终端仓侧，登记待办）

- **Windows 版本比较是字符串比较**（`string.Compare(latest, current) > 0`，`current` = `1.0.0.0`）
  ⇒ `1.0.10.0` 会被判成小于 `1.0.9.0`。**当前口径**：本仓发布时把版本写成 4 段（`x.y.z.0`），
  并在跨十位时人工确认；根治在终端仓（terminal#12：改成数值比较）。
- **Android `versionCode` 必须单调递增**：它由终端仓 CI 的 `github.run_number` 产生
  ⇒ 本仓发布时以 Release 里的 `latest-android.json`（或人工输入）为准，**不许猜**。

## 8. 未覆盖 / 重启条件

- 终端仓的「Release 自动出包」不在本仓射程（terminal#12）；本仓发布腿对缺失/命名不符的资产**判红**。
- `TERMINAL_REPO_TOKEN` 是人工前置；本仓判据**不验证**它是否已配置（需要一个真 token 才能验），
  只保证「缺它 ⇒ 第一步出声失败」。
- 线上 served 断言跑在发布腿里（`.github/workflows/terminal-publish.yml` 最后一步），本文**不代替**它。

## 9. 裁高计算终端（Android 原生裁高）独立发行线

标准版（Windows / Android 手持标签机）与裁高计算终端是**两条独立发行线**，不共用包名、更新清单与签名：

| | 标准版 | 裁高计算终端 |
|---|---|---|
| 仓库 | `zhaokai-mgzn/migao-terminal` | `zhaokai-mgzn/migao-terminal-compat`（private） |
| applicationId | `com.migao.terminal` | `com.migao.terminal.compat` |
| 应用名 | 生意管家终端 | 裁高计算终端 |
| 安装包 | `CytdaTerminal.apk`（随 Release 名） | `CytdaTerminalCompat.apk` |
| 更新清单 | `/terminal/android/latest.json` | `/terminal/compat/android/latest.json` |
| 功能 | WebView H5 完整版（Chrome 75+） | 原生裁高（不依赖 WebView）：登录 / 扫码 / 裁高 / 串口下发 / 完成报工 / 自动更新 |
| 签名 | 标准版 keystore | **独立的裁高计算终端 keystore**（两个 App 不共享签名） |

- 裁高计算终端从 `v1.0.0` 起独立编号；发布 workflow 为
  `.github/workflows/terminal-compat-publish.yml`（同样只允许 `workflow_dispatch`，prod 目标有机器闸门）。
  它将 Release 资产落到 `terminal/compat/` 子树（`payload/latest-android.json → compat/android/latest.json`）。
- 标准版仓库不再承载裁高计算终端代码；原 `v1.0.46` 已从标准版发布线撤回。两条线的码不得互相引用。
- 官网下载页同时读三份清单：Windows、Android 标准版、裁高计算终端；用「菜单 → 关于 → Chrome 版本」
  那一行判断该下哪个（< 75 用裁高计算终端）。任一份未发布只显示它自己的「暂未发布」。
- 裁高计算终端的跨仓读权限 = 主仓 secret `TERMINAL_COMPAT_REPO_TOKEN`；其自身的 `ANDROID_KEYSTORE_*`
  在 `migao-terminal-compat` 仓 Secrets 里，**换 key 同样会让已装终端无法升级**。
