# 测试域派生修复 · 测试环境验证记录（2026-12-15）

> 关联：#9884（印刷品二维码基域，PR #9887 已合并）、#9894（测试域泄漏审计 + 5 处派生，PR #9896 已合并）
> 遗留：#9888（已缝出去的纸）、#9892（租户子域基域）
> **本记录不涉及生产部署** —— 生产由用户统一发一次（见 §4）。

## 1. 一句话

两处修复都是「缺省值 = 测试域 → 改为由站点域名派生」，**在测试域（migaozn.com）下行为与改前逐字相同**；
因此测试环境的判定标准是 **「零变化 + 部署期自证上线」**，而不是「行为变了」。
生产域（cytda.com）那一半由 **部署期 fail-closed 断言** + **Java 解析判据** 证明（§3）。

## 2. 测试环境验证读数（2026-12-15）

### 2.1 部署身份（先证明「跑的是新代码」）

| 面 | 命令 | 读数 |
|---|---|---|
| admin-api | `curl -s https://api.migaozn.com/api/version` | `sha = 82f43b181d79e66cf84ab6a32fd846f785db549c`（tag `sha-82f43b1`）· `builtAt = 2026-12-15T09:03:28Z`（**17:03 +08**） |
| admin-web | `curl -s https://merchant.migaozn.com/version.json` | `sha = 2a573897b2bd1d3e88651ee7363154e5e2e63613`（tag `sha-2a57389`）· `builtAt = 2026-12-15T08:28:09Z`（**16:28 +08**） |

两个 sha 都 **≥ 本次两个合并提交**（`6c341eb8d` = #9887、`97aba47c7` = #9896）⇒ 测试环境跑的是修复后的代码。
部署腿：`deploy-admin-api` run `49500823722`（结论 success）、`deploy-frontend` 同一 HEAD 的 run（admin-web 版本读数已刷新）——**均未改动生产**。

### 2.2 行为面（改前 / 改后对照，必须一致）

| # | 判据 | 命令 | 改前（基线） | 改后 |
|---|---|---|---|---|
| ① | admin-web 的 `/terminal/*` 同源转发仍可用（#9894 第 4 处） | `curl -s -o /dev/null -w '%{http_code}' https://merchant.migaozn.com/terminal/latest.json` | **200**（manifest v1.0.20.0，`download_url` = `app.migaozn.com`） | **200**（同版本、同 `download_url`）✅ 一致 |
| ② | 测试页 → api 的 CORS 仍放行（#9894 第 5 处） | `curl -X OPTIONS https://api.migaozn.com/api/auth/sms/login -H 'Origin: https://merchant.migaozn.com' -H 'Access-Control-Request-Method: POST'` | **200** + `access-control-allow-origin: https://merchant.migaozn.com` | **200** + 同一 ACAO ✅ 一致 |
| ③ | 测试 B 端 H5 仍只含测试域（不得被生产域污染） | `curl -s https://app.migaozn.com/b/js/app.js \| grep -c migaozn` / `\| grep -c cytda` | `migaozn=3` · `cytda=0` | `migaozn=3` · `cytda=0` ✅ 一致 |
| ④ | **微信客服回调地址**（#9894 第 1/2/3 处）—— 部署后直接读**生效值** | 商户登录后 `GET https://api.migaozn.com/api/admin/kf/channels/setup-info` | `https://api.migaozn.com/api/kf/callback` | `https://api.migaozn.com/api/kf/callback` ✅ 一致（派生占位符在真实容器里解析正确） |
| ⑤ | 部署期印刷域自证（#9884 的 fail-closed 断言） | 部署日志 `✅ 印刷域自证：MIGAO_PUBLIC_DOMAIN=…` | ——（断言本次新增） | **未取到日志行**（Actions 日志接口当时被限流）⇒ 以**部署成功**推断：该断言 fail-closed 且位于任何 `compose up` **之前**，不通过会 `exit 1` 使整条腿红；`deploy-admin-api` run `49500823722` = **success** |

> ③ 的 `cytda=0` 是**测试环境的正确形态**：测试包只该含测试域。反向（生产包只含生产域）由
> `deploy/scripts/bmini-assert-dist.sh --env prod` 与 §3 的判据保证。

### 2.3 印刷品 `scan_url` 的读面为什么用「部署期自证」替代

测试库现存加工单只有评测种子（`JG-EVAL-0007`，`short_code = null`）⇒ **没有可读的印刷码**。
而「派生是否生效」这件事，在测试域下的正确结果就是 **与原值相同**，读出来也无法区分「派生生效」与「仍走旧字面量」。
⇒ 改用两条**能区分**的判据：

1. **部署期**：`printed_code_domain_assert` 在 `compose up` 之前断言「compose 把 `MIGAO_PUBLIC_DOMAIN` 传进 admin-api、
   本进程已 export、且等于站点域名」——任一不满足即**中止部署**（日志里的 `✅ 印刷域自证` 就是它）；
2. **构建期**：`PrintedCodeBaseUrlConfigTest` / `KfCallbackUrlConfigTest` 用 Spring 真解析占位符，
   断言 `MIGAO_PUBLIC_DOMAIN=cytda.com` ⇒ `https://app.cytda.com/s/…` / `https://api.cytda.com/api/kf/callback`，
   且**不带该变量时逐字回到改前值**。

## 3. 生产域（cytda.com）那一半怎么被证明的

| 机制 | 在哪 | 判据 |
|---|---|---|
| 印刷品基域派生 | `application.yml` ← `MIGAO_PUBLIC_DOMAIN` | `PrintedCodeBaseUrlConfigTest`（2 条）+ `test_printed_code_domain_follows_site.py`（11 条，注入式红证 6 组） |
| 部署期 fail-closed | `deploy/swas/deploy.sh::printed_code_domain_assert` | 同上测试的 F3/F4（抽块真跑，三态 0/1/3）+ `test_swas_deploy_config_pinning.py` |
| 微信客服回调派生 | `application.yml` + `@Value` + `deploy.sh` 自愈 | `KfCallbackUrlConfigTest`（2 条） |
| 测试域「不许再长回来」 | `test_test_domain_leak_guard.py` + `test_domain_ledger.json` | 5 条：未登记 / 已登记文件长新命中 / 陈旧 / 自造分类 / `open` 洗白 |

## 4. 生产上线清单（用户手动执行一次）

```bash
# ① 发布线快进到 main（只允许快进；旁路即退出码 2）
./scripts/cut-release.sh

# ② 只部署本次改到的两个模块（code 面：backend/admin-api、frontend/admin-web；deploy/swas 随 admin-api）
gh workflow run deploy-prod.yml -f services=admin-api,admin-web
```

上线后**必须回读**的四条（任一条不符 = 上线未生效，别当成功）：

```bash
# ③ 身份：两个服务都该是新 sha
curl -s https://api.cytda.com/api/version
curl -s https://merchant.cytda.com/version.json

# ④ 印刷域自证（部署日志里应出现；等于空/缺行 ⇒ 中止过或断言没跑）
#    ✅ 印刷域自证：MIGAO_PUBLIC_DOMAIN=cytda.com（compose 已传进 admin-api）⇒ 纸上的码指向 https://app.cytda.com

# ⑤ 生产不该再出现测试域（抽样）
curl -s https://app.cytda.com/b/js/app.js | grep -c 'migaozn\.com'        # 期望 0
curl -s https://merchant.cytda.com/terminal/latest.json | head -5         # download_url 必须是 app.cytda.com

# ⑥ 生产不信任测试域来源
curl -s -o /dev/null -w '%{http_code}\n' -X OPTIONS https://api.cytda.com/api/auth/sms/login \
     -H 'Origin: https://app.migaozn.com' -H 'Access-Control-Request-Method: POST'   # 期望 403
```

> ⚠️ **回滚下限**：admin-api 回滚到引入断言之前的镜像 ⇒ 印刷品会重新印测试域（旧镜像没有这个键）。
> 详见 `docs/deployment/test-domain-audit.md` §四 与 `docs/deployment/production-release.md`。

## 5. 复算

```bash
python3 -m pytest tests/unit_ci_workflows/test_printed_code_domain_follows_site.py \
                 tests/unit_ci_workflows/test_test_domain_leak_guard.py \
                 tests/unit_ci_workflows/test_guard_ledger.py -q
cd backend/admin-api && ./mvnw -q -Dtest='PrintedCodeBaseUrlConfigTest+KfCallbackUrlConfigTest' test
```
