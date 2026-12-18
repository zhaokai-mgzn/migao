# `deploy/swas/wechat-verify/` —— 微信「扫普通链接二维码打开小程序」校验文件落位目录

> 🔴 **2026-12-17 补记（issue #10022）**：域名以**生产 `app.cytda.com`** 为准（旧文写的是测试域
> `app.migaozn.com`，照做在产线上不生效）。小程序内的全局悬浮「扫一扫」（2026-12-18 #10063 起；原顶部条已改）不需要本目录的校验文件；
> 本目录只服务「微信自带扫一扫 ⇒ 直接打开小程序」这一条外部入口。

本目录只放这份 README + **你从微信后台下载的真实校验文件**（`*.txt`，可入库 —— 部署只从仓库源码包取它）。它**不预置**任何示例/占位文件：微信后台生成的文件名与内容由**用户**下载后原样放进来。

同一个文件可能同时服务**两个 URL**（2026-12-17 实测：业务域名与 `/s/` 扫码规则给的是同一份 32 字节内容）：

| 用途 | 必须能访问的 URL | 落位 |
|---|---|---|
| 业务域名 | `https://app.cytda.com/<名字>.txt` | 静态根**根下** |
| 扫普通链接二维码（规则前缀 `/s/`） | `https://app.cytda.com/s/<名字>.txt` | 静态根的 **`s/` 子目录** |

`deploy/swas/deploy.sh` 会把本目录的 `*.txt` **同时**拷到根下和 `s/` 下；两个 URL 都要能取到才算配好。

## 怎么做（用户侧，3 步）

1. 微信公众平台 → 小程序后台 → **开发 → 开发管理 → 扫普通链接二维码打开小程序** →
   添加规则（生产 URL 前缀填 `https://app.cytda.com/s/`，页面填 `pages/worker/report/index`；
   建议同时加 `https://app.cytda.com/o/` 加工单级码，页面相同）→
   按后台提示**下载校验文件**（档名形如 `<一串字符>.txt`，每个小程序各自不同）。
   > 测试环境（`app.migaozn.com`）要用同一套，规则前缀改成测试域即可；校验文件同样放本目录。
2. 把下载到的那个 `.txt` **原样**放进本目录：
   ```bash
   cp ~/Downloads/<微信给的名字>.txt deploy/swas/wechat-verify/
   ```
3. 提交这个文件（它**不是**秘密：微信要能从公网取到，后台也能随时重新下载）。

🔴 **不要**改文件名、不要改内容、不要自己造一个 —— 校验是按「文件名 + 内容」逐字比对的；
仓库里也**不允许**出现伪造的样例文件（判据 = `tests/unit_ci_workflows/test_wechat_verify_route.py`
的「本目录不得出现**伪造 / 占位**的 `*.txt`（`example.txt` / 内容写 TODO / 空文件）—— 你从微信后台下载的**真文件可以提交**」）。

## 部署时会发生什么（仓库侧，已自动化）

- `deploy/swas/deploy.sh` 的 `1.3.1` 段把本目录下**所有 `*.txt`** **同时**拷到静态根根下与静态根 `s/` 子目录：
  - 只**增 / 覆盖** `.txt`；**不删**任何别的文件（那个静态根同时是 C 端 h5 的落地面）；
  - **幂等**：同一份输入连跑两次，结果逐字节一致；
  - 还没放文件 / 没有源码树 ⇒ **出声跳过**，**不拖垮部署**；
  - ⚠️ **首次部署**（静态根还没被创建）时本段会跳过 ⇒ 等 h5 落位后**再跑一次部署**即可。
- `deploy/swas/nginx.conf` 给两个面各一个**显式**的静态 location：
  - 根下 `.txt`：`location ~ ^/[^/]+\.txt$ { try_files $uri =404; }`（业务域名校验）；
  - `/s/*.txt`：`location ~ ^/s/[^/]+\.txt$ { try_files $uri =404; }`（扫码规则校验；窄正则，不劫持 `/s/<短码>` 的短链反代）。
  - 两个都是缺失 **404**，**绝不**回落 SPA 的 `index.html`（否则「校验文件不在」会伪装成 HTTP 200 的一页 HTML，与「内容对不上」无法区分）。

## 怎么自证（部署后在任意能上网的机器上）

```bash
# ① 校验文件真的在、内容逐字一致（把 <名字> 换成微信给的那个）
curl -s https://app.cytda.com/<名字>.txt | diff - deploy/swas/wechat-verify/<名字>.txt && echo ROOT-OK
curl -s https://app.cytda.com/s/<名字>.txt | diff - deploy/swas/wechat-verify/<名字>.txt && echo S-OK

# ② 响应头是文本，而不是一页 HTML
curl -sI https://app.cytda.com/<名字>.txt | grep -iE '^HTTP/|^content-type'
curl -sI https://app.cytda.com/s/<名字>.txt | grep -iE '^HTTP/|^content-type'

# ③ 反向：两个面缺失的 .txt 都必须是 404（不是 200 的 index.html，也不是短链代理）
curl -s -o /dev/null -w '%{http_code}\n' https://app.cytda.com/__missing__.txt        # 期望 404
curl -s -o /dev/null -w '%{http_code}\n' https://app.cytda.com/s/__missing__.txt      # 期望 404
```

## 与小程序的关系

校验通过 ⇒ 微信里扫纸上的 `https://app.cytda.com/s/<短码>` 会**直接打开小程序**
`pages/worker/report/index`（A 档），参数在 `q`。界面口径、appid / 上传私钥 / 提审步骤、回滚，
见 [`docs/deployment/wechat-mini-program-qr.md`](../../../docs/deployment/wechat-mini-program-qr.md)。

> 2026-12-17（issue #10022）起，工人日常扫码走**小程序内扫码**（2026-12-18 #10063 起为**右下角悬浮「扫一扫」**，不依赖本目录）；
> 微信自带扫一扫直开小程序仍依赖这里的规则与校验文件（生产域 `app.cytda.com`）。
