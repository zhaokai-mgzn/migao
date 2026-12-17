# 测试域泄漏审计（生产 vs 测试环境域名）

> 判据 = `tests/unit_ci_workflows/test_test_domain_leak_guard.py`（未登记即红 / 已登记文件不许长新命中 / 陈旧即红 / `open` 只许减少）
> 台账 = `tests/unit_ci_workflows/test_domain_ledger.json`
> 背景 = issue #9884（生产水洗唛印成测试域，工人扫码弹「下载：(null)」）→ issue #9894（类级审计与固化）

## 一句话

**已经发出去的生产产物是干净的**（线上 curl 逐面实测），问题全在「**缺省值 / 兜底值 = 测试域**」这一类：
生产靠环境变量或人工步骤覆盖，一旦那一环没覆盖就静默指向测试环境，而**不会有任何判据变红**。

## 一、线上实测读数（2026-12-15，只读）

| 面 | 命令（可复算） | 读数 | 结论 |
|---|---|---|---|
| B 端 H5 产物 | `curl -s https://app.cytda.com/b/js/app.js \| grep -c 'migaozn\.com'` | **0**（`app.cytda.com` 3 处） | 干净 |
| 工人端 H5 基址 | `curl -s https://app.cytda.com/b/report/src/api.mjs \| grep -E 'baseUrl\|origin'` | `SAME_ORIGIN`（同源） | 干净 |
| 商家端页面 | `curl -s https://merchant.cytda.com/login \| grep -c migaozn` | **0** | 干净 |
| 官网根 | `curl -s https://cytda.com/ \| grep -c migaozn` | **0** | 干净 |
| admin-web static chunk | `curl -s https://merchant.cytda.com/_next/static/chunks/<hash>.js \| grep -c migaozn` | **0**（抽样 2 个） | 干净 |
| 终端清单 | `curl -s https://app.cytda.com/terminal/latest.json` | `download_url = https://app.cytda.com/terminal/...` | 干净 |
| 生产 CORS 白名单 | `curl -X OPTIONS https://api.cytda.com/api/auth/sms-code -H 'Origin: https://merchant.cytda.com' -H 'Access-Control-Request-Method: POST'` | **200** + `access-control-allow-origin: https://merchant.cytda.com` | 生产已配 `CORS_ALLOWED_ORIGINS` |
| 生产是否仍信任测试域 Origin | 同上但 `-H 'Origin: https://app.migaozn.com'` | **403** | 不信任 ✓ |

> 结论：**当前没有「正在泄漏」的产物**；印刷品二维码是唯一已经流出的（#9884 修掉新打的、#9888 管已缝出去的）。

## 二、静态审计（51 个运行期文件 / 119 行非注释命中，逐条登记）

口径：全仓扫 `migaozn.com`，排除 `tests/` `docs/` `acceptance/` `.github/cases/`；再按「注释 / 运行期代码」分流
——**只有运行期代码行才算命中**（注释里的域名是举例）。分类：

| 类别 | 条数 | 含义 | 生产会不会用到 |
|---|---|---|---|
| `rendered` | 2 | 渲染源与渲染逻辑（`nginx.conf` / `deploy.sh`），按站点域名 sed 重渲染 + 渲染后自证 | 用到，但**每次部署重渲染**且失败即中止 |
| `derived` | 4 | 派生链上的缺省本身（`application.yml` / 两个 compose / `SecurityConfig` 兜底） | 用到，缺省是测试域但**派生自站点域名** |
| `enforced` | 8 | 缺省=测试域，但构建/部署期有判据保证生产覆盖（`Dockerfile` ARG、`site-domain.ts`、`next.config`、两个 `@Value`、`bmini-assert-dist`、`bmini-golive-watch`） | 用到，覆盖失败会**中止部署**或**上线看守 fail** |
| `test-env` | 23 | **只服务测试环境**的腿/脚本（评测、post-merge、nightly、三条 deploy-* 测试腿、双档发布腿的 test 分支、verify/probe 脚本） | 不用到 |
| `tooling` | 13 | 人跑的研发/运维工具缺省（`scripts/*`、`deploy/scripts/*probe*`、`.env.example`） | 不用到（见下面的假绿风险） |
| `governance` | 1 | 作者白名单里的 bot 邮箱 | 不用到 |
| `open` | **0** | 已确认缺口、尚未修（带 issue） | **可能用到** |

## 三、本次修掉的（都是「缺省 = 测试域 + 生产会用到」）

| # | 位置 | 病（生产会怎样） | 改法 | 判据 |
|---|---|---|---|---|
| 1 | `backend/admin-api/src/main/resources/application.yml` 的 `wechat.kf.callback-url` | 生产缺该键 ⇒ 接入页把 `api.migaozn.com` 的回调地址**显示给客户照抄** ⇒ 顾客消息投到测试服 | 由 `migao.public-domain` 派生 | `KfCallbackUrlConfigTest`（prod ⇒ `api.cytda.com`；缺省逐字不变） |
| 2 | `deploy/swas/deploy.sh` 的 1.5b 自愈 | 同键缺失时脚本**主动写入**测试域值（静默完成） | 写入 `https://api.${MIGAO_PUBLIC_DOMAIN}/...` | 同上 + 泄漏守卫台账 |
| 3 | `backend/admin-api/src/main/java/com/migao/admin/service/kf/KfChannelAdminService.java` | 同上（`@Value` 内联缺省） | 同一派生占位符 | 同上 |
| 4 | `frontend/admin-web/next.config.mjs` 的 `rewrites()` | 生产缺 `TERMINAL_MANIFEST_ORIGIN` ⇒ `/terminal/*` 被服务端转发到**测试**落地面（跨环境发清单/二进制） | `https://app.${siteDomain()}` | 泄漏守卫（该文件不再有非注释测试域） |
| 5 | `backend/admin-api/src/main/java/com/migao/admin/controller/AuthController.java` | 生产用户看到的报错文案写着 `*.app.migaozn.com` | 文案去域名（基域参数化见 #9892） | 泄漏守卫 |
| 6 | `backend/admin-api/src/main/java/com/migao/admin/security/SecurityConfig.java` | `CORS_ALLOWED_ORIGINS` 漏配时兜底白名单是**测试域**（排障绕远） | https 三项由 `public-domain` 派生（缺省域下逐字不变） | 泄漏守卫 + `test_cors_custom_headers_contract.py` |

## 四、未修 / 观察项（如实登记，都有出口）

1. **`prod-*` 巡检脚本的假绿风险**（`deploy/scripts/prod-security-headers.sh`、`prod-5xx-window.sh`）：
   名字带 prod、缺省 URL 却是测试域。当前它们只被**测试实例腿**（`deploy-admin-api.yml` / `post-merge-verify.yml`）调用，
   所以没有泄漏；但将来若接到生产腿而忘记传 `PROD_HEADERS_*` / `PROD_5XX_URLS`，就会「测了测试机却报生产 OK」。
   **出口**：接线时显式传参（两个脚本都已支持注入），并在 PR 里写明目标环境。
2. **B 端 H5 `/b/` 的生产发布**（issue #10012）：
   原只有测试域发布腿，生产靠人工构建 + 断言。**2026-12-17 已补 `target=prod`**：
   `.github/workflows/bmini-h5-publish.yml` 的 `workflow_dispatch` 可选 `target=prod`，走 production 环境保护 +
   `PROD_*` 凭据 + 生产实例/域名/身份断言；`push` / `schedule` 仍缺省 test。
   仍须显式 `gh workflow run bmini-h5-publish.yml -f target=prod` 发布并复验（本审计只登记发布面存在，不代替线上复验）。
3. **已缝出去的纸**：见 #9888（测试域把未知生产短码 302 到生产）。
4. **租户子域基域写死**：见 #9892（`TenantDomainResolver`）。
5. **仓库外、但生产真的会用到**（本审计看不到，只能点名要人核一次）：
   - **微信小程序后台「服务器域名」白名单**：仓库里只有 `deploy/scripts/wx-mini-test-env-setup.sh`（**测试环境**用），
     生产 B 端小程序的合法域名必须在微信后台人工确认指向 `app.cytda.com`；
   - **企微后台「接收事件服务器」URL**：修复后接入页会显示 `https://api.<站点域>/api/kf/callback`，
     但**已注册的旧值不会自动改** ⇒ 生产需人工核一次填的是 `api.cytda.com`（否则客户消息仍走旧地址）；
   - **微信客服「企业可信 IP」**：`trustedIps` 是 IP，不涉域名，但同一次接入要一起核；
   - **终端（Windows 一体机 / Android 手持机）的更新检查地址写在客户端里**（`Env.cs` 的 `BaseUrl` 派生、
     `Updater.java` 的 `DEFAULT_MANIFEST`，见 `docs/deployment/terminal-release.md` 的对照表）：
     仓库只能**发布**到 `app.cytda.com/terminal/`，**证不了**装在车间里的那份客户端是拿生产 BaseUrl 构的
     ⇒ 生产首装/换机时要核一次；拿测试 BaseUrl 的客户端会静默从测试域拉更新。

## 五、复算

```bash
python3 -m pytest tests/unit_ci_workflows/test_test_domain_leak_guard.py -q      # 5 条判据
curl -s https://app.cytda.com/b/js/app.js | grep -c 'migaozn\.com'               # 期望 0
curl -s -o /dev/null -w '%{http_code}\n' -X OPTIONS https://api.cytda.com/api/auth/sms-code \
     -H 'Origin: https://app.migaozn.com' -H 'Access-Control-Request-Method: POST'  # 期望 403
```
