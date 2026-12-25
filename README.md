# LOVE NEST の小窝 · LikeGirl

正式发布版：一个由 Cloudflare Workers 托管的静态LOVE NEST。页面模板、静态资源与 API 数据快照全部随仓库提供，`npm run build` 即可生成完整部署包；构建不依赖外部归档、素材站下载或爬取。

部署架构、配置与排障见 [代码块.md](docs/代码块.md)；后台各板块的使用说明见 [后台使用说明.md](docs/后台使用说明.md)。

## 一键部署属于自己的站点 + 构建安卓 APK

本仓库的 `scripts/one-click/` 提供面向 Windows 的完整工具链：把站点部署到你自己的 GitHub 仓库和 Cloudflare 账户，并把同一个域名写入重新签名、去除启动页原有署名文字后的安卓安装包。**完整图文步骤、输入含义与排障见 [一键部署教程](docs/一键部署教程.md)。**

### 入口脚本

| 入口 | 作用 |
| --- | --- |
| `scripts/one-click/01-deploy-likegirl.bat` | 仅部署网站：登录 GitHub / Cloudflare，创建资源、直连部署并把 `main` 推到你的仓库。它是调用 `lib/cloudflare-deploy.mjs` 的双击包装；也可运行 `node scripts/one-click/lib/cloudflare-deploy.mjs --dry-run` 做无副作用的本地自检。 |
| `scripts/one-click/02-build-apk.bat` | 仅构建 APK（网站需已部署）。域名优先取参数 `--domain`，否则读根目录 `.likegirl-deploy.json` 的 `host`，两者都没有时提示手工输入。 |
| `scripts/one-click/03-apk-domain-build.bat` | 现有域名 / 原域名单独构建 APK，不调用部署。说明见 [`03-现有域名说明.md`](scripts/one-click/03-现有域名说明.md)。 |
| `scripts/one-click/04-one-click-all.bat` | **一键整套流程（推荐）**：启动 `01` 的 Node 脚本并等待其成功退出，再自动用状态文件里的域名运行 APK 构建；整条流程只在最后 `pause` 一次。 |
| `scripts/one-click/05-deploy-imgbed.bat` | **可选独立图床**：在你自己的 GitHub 与 Cloudflare 账户下部署 CloudFlare-ImgBed（fork 上游、自动配置与构建、KV 或 D1 后端），详见 [`图床一键部署说明`](scripts/one-click/IMGBED.md)。 |

也可以直接运行 Node 脚本：`node scripts/one-click/one-click.mjs [--apk <底包> --out <输出目录> --tools <工具目录>]`。整套流程要求 Node.js 22+、Git、Python 3（Windows 优先使用 `py -3`，其他系统使用 `python3` 或 `python`）、可访问 GitHub / Cloudflare / npm 的网络；首次运行 `01` 会自动 `npm ci`。构建 APK 另需 JDK 17+，脚本会优先使用 `Desktop\LoveNest\tools` 下随底包提供的工具，否则使用仓库 `tools` 并尝试自动下载 `apktool.jar`、`uber-apk-signer.jar`。

### 登录、授权与密钥（重要）

- **GitHub 登录使用 OAuth Device Flow**：`01` 在终端显示验证网址和一次性验证码，你在浏览器打开并授权即可，不需要把 GitHub 密码输入脚本；授权范围用于创建/复用仓库、推送 `main` 和写入 Actions Secrets。
- **Cloudflare 登录使用 Wrangler OAuth**：首次会打开浏览器完成 Wrangler 登录授权，脚本不接触你的 Cloudflare 密码。
- **另需一个 Cloudflare API Token**（与上面的 Wrangler OAuth 不同）：在 Cloudflare 控制台的 API Tokens 页面创建并粘贴给 `01`。至少授予 **Zone → DNS → Edit** 与 **Account → Workers Scripts → Edit**；GitHub Actions 还要执行 `wrangler d1 execute` 初始化表结构，建议同时授予 **Account → D1 → Edit**（全新根域名由脚本自动添加时还需相应 Zone 权限，或先在控制台手工接入该域名）。该 Token 会用于 DNS/Zone 相关 API，并作为 `CLOUDFLARE_API_TOKEN` 写入 GitHub Actions Secrets 供自动部署使用。
- **密钥不落仓库**：`.likegirl-deploy.json` 只保存 `zone/host/originIp/accountId/workerName/d1Name/d1Id/r2Bucket/turnstileSiteKey/repoOwner/repoName/repoUrl/updatedAt` 等部署标识，不含 API Token、GitHub Token、管理员密码或会话密钥，并已加入 `.gitignore`。Tokens/密钥只在本次进程内存中使用，随后写入 GitHub Secrets / Cloudflare Worker Secrets。
- **管理员初始密码只在首次成功部署的终端输出一次、不落盘**：请立即把男方与女方两组初始密码保存到密码管理器；脚本不会把它写入仓库或状态文件。

### 部署流程要点

1. `01` 依次完成 GitHub 登录、Cloudflare（Wrangler OAuth）登录、创建/复用 GitHub 仓库、验证 API Token、配置区域与 DNS，并创建 D1、R2、Turnstile 等资源。
2. **新域名的 NS 需你手工修改**：若根域名尚未接入 Cloudflare，脚本会输出 Cloudflare 分配的两个 NS，请到域名注册商处把 NS 改成它们；脚本会停在 `⏳ 域名尚未生效` 并按回车反复检查，直到区域状态变为 `active` 才会继续（DNS 生效可能要几分钟）。
3. 脚本自动创建/复用 D1 数据库，尝试创建 R2 媒体桶与 Turnstile。**R2 自动创建失败是非致命的**：脚本只告警并继续，站点文本与管理台仍可部署，但后台上传图片/视频所需的媒体存储不可用；不推荐带着该告警长期使用，请先在 Cloudflare 开通 R2 后重跑，或自行配置 Hugging Face 存储。Turnstile 创建失败同样只降级为管理员密码登录。
4. 生成 `wrangler.jsonc`，用你的 OAuth 登录**直接 `wrangler deploy` 上线**，初始化 D1 表结构并把管理员密码、会话密钥、GitHub Token 等写入 Worker Secrets；随后把 `main` 推送到你的 GitHub 仓库并设置 Actions Secrets。
5. 推送 `main` 会触发 [`.github/workflows/deploy-likegirl.yml`](.github/workflows/deploy-likegirl.yml) **再次自动部署**（也支持在 Actions 页面手动 `workflow_dispatch`）：`npm ci` → Python 构建站点 → 初始化 D1 → `wrangler deploy`。以后每次向 `main` 推送都会自动更新线上站点。`01` 的直连部署与 Actions 的二次部署使用同一份配置，属于正常现象。

### APK 成品位置与构建内容

- **成品位置**：默认 `%USERPROFILE%\Desktop\LoveNest\输出apk\LoveNest-<域名>.apk`（可用 `--out` 修改），以本次运行终端输出为准。
- **底包位置**：默认 `%USERPROFILE%\Desktop\LoveNest\base.apk`。若该文件不存在，脚本会报错 `找不到底包 APK：… 请用 --apk 指定正确的 base.apk 路径`；此时请用命令行把 `--apk "D:\你的目录\base.apk"` 传给 `02-build-apk.bat` / `03-apk-domain-build.bat` / `04-one-click-all.bat`（或直接传给 `one-click.mjs` / `apk-build.mjs`）。同理，输出目录与工具目录分别可用 `--out`、`--tools` 指定。
- 引擎位于 `scripts/one-click/lib/apk-build.mjs`：`apktool` 解码 → 清除启动页原有署名文字区域（其余像素零改动）→ AES-256-GCM 解密并修改/重新加密 `assets/app_config.json.enc` 与明文备份 → 改写旧域名、Manifest、深链和白名单字节码 → 重打包 → ZipAlign + `uber-apk-signer` 用 `tools/likegirl-release.jks` 自有证书签名 → `jarsigner` 与内容回扫校验 → 输出。
- 新包签名与底包不同，手机上安装前需先卸载旧版；证书口令/指纹、备份与重置见 [`tools/README.md`](tools/README.md)。
- **合法使用**：仅为你本人拥有、自建或已获明确授权修改的网站与安装包进行部署/重打包；不得仿冒官方、侵犯他人权利或用于违法用途。替换域名/启动页不代表原应用作者或任何品牌的官方发行。

## 仓库结构

- `site/public/`：站点页面模板与静态资源，构建后作为部署根目录。
- `site/data/`：`site/data/content/` 是后台逐板块同步的 13 份规范内容 JSON；顶层只保留内置聊天记录 `chat-data.json` 与一言池 `random_quote.json` 两份非投影输入。其余接口由构建从规范内容生成，本地预览也读取同一份规范内容。
- `site/src/`：构建时注入页面的前端脚本（内容水合、互动统计等）。
- `site/manifest.json`：资源 URL 与本地文件映射，供预览与构建重写使用。
- `site/serve.py`：零依赖本地预览服务器，同时被构建脚本复用作 URL 重写器。
- `site/map-credentials.json`：构建时注入页面的高德 Web Key 与安全码（前端可见，请勿放服务端密钥）。
- `site/data/content/`：唯一入库的规范内容源；线上读取 D1 中的同结构板块，构建时投影为 `api-data.generated.js`。
- `assets/emoji/`：OwO 表情清单与图片，构建直接使用。
- `deploy/worker/`：Cloudflare Worker 入口与路由逻辑；`wrangler.jsonc` 在仓库根目录。
- `deploy/admin-ui/`：后台管理界面静态资源，构建时复制到 `/admin/`。
- `scripts/`：构建与校验脚本（仅保留发布所需脚本，测试已归档到 `Old/test/`）。
- `docs/`：后台使用说明与常用代码片段；历史修复记录、缺陷清单已归档到 `Old/docs/`。
- `Old/`：仅供本机存档的历史文件，已加入忽略规则，不会上传 GitHub；`Old/legacy-cleanup-2026-12-20/` 是首轮目录精简移出的失效占位、废弃功能和无引用素材，`Old/site-data/` 是 2026-12-20 第二轮数据目录审计移出的 16 份旧响应快照，清单见各自目录的 `README.md`。

## 构建与本地预览

```bash
pnpm install
npm run build     # 生成 deploy/worker/assets 与 worker/src/*.generated.js
npm run preview   # 本地启动 wrangler dev（需先 build）
```

构建只需要 Python 3，不读取任何外部压缩包。地图默认关闭；需要展示地图时，在构建环境中提供 `AMAP_WEB_KEY` 与 `AMAP_SECURITY_CODE`，构建会把两者写入模板，否则保持脱敏后的空值。构建产物（`deploy/worker/assets/`、`deploy/worker/src/*.generated.js`、`.build/`）不纳入 Git。

## 内容发布

`/admin/boy/` 和 `/admin/girl/` 使用独立密码。保存时，Worker 写入 D1 数据库 `likegirl-content` 的 13 个板块（`site`、`location`、`status`、`moments`、`albums`、`photos`、`messages`、`events`、`milestones`、`commentSettings`、`timeline`、`articles`、`loveDays`），并通过 GitHub Git Data API 把本次所有变化的板块合并为**同一个提交**写入 `site/data/content/<section>.json`（一次保存只产生一个 commit）；公开页面直接读取 D1，后台保存即时生效，提交 main 后触发自动部署更新静态资源。遇到并发修改时，后台保留草稿，避免覆盖其他人的更新。受 Worker CPU 时间限制，后台编辑数据大小设有 512 KiB 上限；上传图片/视频请先放到受控静态资源仓库并在内容中引用 URL。

在 Worker 设置以下 **运行时 Secrets**：`ADMIN_BOY_PASS`、`ADMIN_GIRL_PASS`、`ADMIN_SESSION_SECRET`（至少 32 字节随机值）、`GITHUB_TOKEN`、`TURNSTILE_SECRET_KEY`。使用限定到本仓库、仅授予 Contents 读写权限的 fine-grained token。不要复用曾公开的旧密码或将 token 放入前端、Git 或构建日志。目标仓库和分支由 Wrangler 的 `GITHUB_REPO` 与 `GITHUB_BRANCH` 指定，需与 Workers Builds 所监听的仓库和生产分支一致。

后台登录使用 Cloudflare Turnstile 人机验证：公开的 `TURNSTILE_SITE_KEY` 写在 `wrangler.jsonc` 的 `vars`，密钥 `TURNSTILE_SECRET_KEY` 只放在 Worker Secrets。登录页从 `/api/admin/captcha` 获取站点密钥，由 Worker 调用 Siteverify 校验一次性令牌（并核对 `admin_login` action），校验通过前登录按钮保持禁用。

留言与回复通知通过 Resend 发送，需在 Worker 设置 `RESEND_API_KEY`；收件邮箱在后台右上角设置中维护。开启留言审核后，新留言或回复进入待审核状态会立即向管理员发送蜂蜜色审核提醒（按钮直达后台），审核通过后再发出玉色公开通知；直接公开的留言与回复使用珊瑚色通知。公开通知的按钮直达具体留言 `messages.php#comment_<id>` 或具体回复 `messages.php#reply_<parentId>_<replyId>`，邮件发送失败不会阻塞留言提交或审核。各类通知与连通性测试邮件共用暖色响应式卡片版式，并保留纯文本兜底。
留言审核开关保存在 Durable Object 的 `settings` 表中：保存使用原子替换并在写入后回读校验；失败时后台会显示服务返回的具体原因，而不是误报为 GitHub 故障。后台 `loadModeration()` 返回加载 Promise，确保保存或审核后的提示不会被重新加载页面覆盖。

## Workers Builds

连接 GitHub 仓库，根目录使用本仓库根目录，构建命令用 `npm run build`，部署命令用 `npx wrangler deploy`。构建环境需提供 Python 3。部署包从仓库的 `assets/emoji/` 读取 OwO 清单和图像，不依赖表情缓存或运行时从素材站下载。13 个规范内容板块 `site/data/content/*.json` 纳入 Git，构建时由 `static_content.apply_snapshot()` 投影成静态 API 回退数据并随部署更新；线上编辑的即时生效来源是 D1。

测试脚本已归档到 `Old/test/`（见 `Old/test/README.md`）：`node --test Old/test/*.test.js Old/test/worker/*.test.js` 覆盖 Worker 路由、后台会话、GitHub 写入、留言通知与前端模块；`py -3 Old/test/*.test.py` 逐个校验后台契约、内容 schema、构建脚本和静态内容。测试均不写真实仓库或线上数据。

## 位置、地图和留言

修改两人的地点与 `[经度, 纬度]` 后，下一次部署的主页距离和地图位置使用同一套坐标。天气从 Open-Meteo 读取。地点会公开，建议填写学校或城市，不填写私人住址。若使用高德 Web JS API，确保 Key 对实际访问域名授权，并按高德要求配置安全模式；前端模式的安全码可被浏览器看到。

静态站点的留言由后台维护；公开留言表单提交后进入审核或通知流程，不会直接写 GitHub，避免匿名请求触发任意次数的发布。

## 测试清单

| 命令 | 覆盖 |
| --- | --- |
| `py -3 Old/test/admin-ui-contract.test.py` | 后台板块与字段契约 |
| `py -3 Old/test/build_site.test.py` | 构建脚本与产物 |
| `py -3 Old/test/content_schema.test.py` | 内容数据结构 |
| `py -3 Old/test/media_upload_contract.test.py` | 批量上传与图片字段 |
| `py -3 Old/test/rich_editor_contract.test.py` | 富文本编辑器 |
| `py -3 Old/test/static_content.test.py` | 静态内容快照 |
| `node --test Old/test/worker/*.test.js` | Worker 全量单元测试（14 份） |
| `node --test Old/test/*.test.js` | 前端模块与浏览器冒烟（5 份） |

`Old/test/` 覆盖 25 份脚本、187 个用例（Python 62 + Node 125），相对路径已按新位置修正，可直接从仓库根目录运行；涉及规范内容的测试夹具统一从 `site/data/content/` 组装。当前工作区实测 186/187 通过（全部 Node 测试通过，Python 61/62）；唯一剩余失败是既有问题，与结构清理无关：

- `static_content.test.py :: test_baked_pages_use_the_canonical_romance_start_time`：`site/public/head.php` 烘焙值为 `2026-11-08T13:20:00+08:00`，规范 `site.json` 的相恋开始时间为 `2026-11-08T09:00:00+08:00`；构建会重新盖章部署副本，但源模板尚未同步。
发布前请确认上述测试全部通过，并确认 `npm run build` 成功。
