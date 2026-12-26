# LOVE NEST の小窝 · LikeGirl

正式发布版：一个由 Cloudflare Workers 托管的静态LOVE NEST。页面模板、静态资源与 API 数据快照全部随仓库提供，`npm run build` 即可生成完整部署包；构建不依赖外部归档、素材站下载或爬取。

部署架构、配置与排障见 [代码块.md](docs/代码块.md)；后台各板块的使用说明见 [后台使用说明.md](docs/后台使用说明.md)。

## 一键部署属于自己的站点 + 构建安卓 APK

面向 Windows 的完整部署工具链已整合到桌面目录 `%USERPROFILE%\Desktop\网站部署`（当前用户 `lonel` 即 `C:\Users\lonel\Desktop\网站部署`）：入口脚本、`base.apk`、构建工具、签名证书、输出成品都在同一目录。脚本不再位于仓库内；可把仓库保留在任意位置，默认操作 `D:\Programing\LikeGirl-copy`（可用 `LIKE_GIRL_PROJECT_ROOT` 覆盖）。它会把站点部署到你自己的 GitHub 仓库和 Cloudflare 账户，并把同一个域名写入重新签名、去除启动页原有署名文字后的安卓安装包。**完整图文步骤、输入含义与排障见 [一键部署教程](docs/一键部署教程.md)。**

### 入口脚本

| 入口 | 作用 |
| --- | --- |
| `01-deploy-likegirl.bat` | 仅部署网站：登录 GitHub / Cloudflare，创建资源、直连部署并把 `main` 推到你的仓库。它是调用 `lib/cloudflare-deploy.mjs` 的双击包装；也可在整合目录运行 `node lib\cloudflare-deploy.mjs --dry-run` 做无副作用的本地自检。 |
| `02-build-apk.bat` | 仅构建 APK（网站需已部署）。域名优先取参数 `--domain`，否则读根目录 `.likegirl-deploy.json` 的 `host`，两者都没有时提示手工输入。 |
| `03-apk-domain-build.bat` | 现有域名 / 原域名单独构建 APK，不调用部署。说明见同目录 `03-现有域名说明.md`。 |
| `04-one-click-all.bat` | **一键整套流程（推荐）**：启动 `01` 的 Node 脚本并等待其成功退出，再自动用状态文件里的域名运行 APK 构建；整条流程只在最后 `pause` 一次。 |
| `05-deploy-imgbed.bat` | **先部署自己的图床**：从公开仓库 `Bingak/CloudFlare-ImgBed` 创建/更新你自己的 fork，并用你的 GitHub 与 Cloudflare 账户部署 ImgBed（自动配置、构建、KV 或 D1 元数据后端）。主站后台上传可直接对接该图床，详见同目录 `IMGBED.md`。 |
| `06-clear-login.bat` | 清理本仓库脚本在本机保存的登录凭证；支持 `--dry-run` 先查看、`--allow-external` 清理自定义凭证路径；不注销远端 Token，也不修改环境变量。 |

下表入口均位于整合目录。也可以在该目录运行 Node 脚本：`node one-click.mjs [--apk <底包> --out <输出目录> --tools <工具目录>]`。整套流程要求 Node.js、Git、Python 3（Windows 优先使用 `py -3`，其他系统使用 `python3` 或 `python`）、可访问 GitHub / Cloudflare / npm 的网络；首次运行 `01` 会在项目根目录自动 `npm ci`。构建 APK 另需 JDK 17+；默认使用整合目录下 `tools\` 中的工具（可用 `--tools` 覆盖；默认目录缺少所需 jar 时会尝试下载到该目录）。

### 登录、授权与密钥（重要）

- **GitHub 登录使用 OAuth Device Flow**：`01` 在终端显示验证网址和一次性验证码，并在有桌面环境时尝试自动打开验证页面；需要你本人在浏览器确认授权。授权范围用于创建/复用仓库、推送 `main` 和写入 Actions Secrets。脚本不索取 GitHub 账号密码。
- **Cloudflare 登录使用 Wrangler OAuth**：首次调用 `wrangler login --browser` 打开官方授权页（请以终端实际输出为准），脚本不索取你的 Cloudflare 密码；Wrangler 自己的登录缓存由 Wrangler 管理。
- **另需一个 Cloudflare API Token**（与 Wrangler OAuth 不同）：在 Cloudflare 控制台创建并粘贴给 `01`。它用于校验身份、DNS/Zone 相关 API，并作为 `CLOUDFLARE_API_TOKEN` 写入 GitHub Actions Secrets。权限范围以终端提示和 Cloudflare 实际报错为准；通常至少需要 Zone DNS Edit、Workers Scripts Edit，启用 D1 自动初始化时还需 D1 Edit，全新根域名自动接入还依赖相应 Zone 权限。创建链接与所需权限以 Cloudflare 当前页面和脚本输出为准。
- **输入错误不会让整个流程直接退出**：域名、子域名、IPv4、仓库名、仓库可见性、多账户序号、管理员等交互字段校验失败时会在当前终端重新提示；Cloudflare Token 粘贴错误也会重新询问。网络不可达、权限不足、EOF 或 Ctrl+C 与输入格式错误分别处理；非交互环境请使用文档列出的环境变量/参数。
- **登录凭证仅保存在本机、不进仓库**：主站部署与图床部署分别使用独立的本地凭证分区（`github` / `cloudflare` / `admin` 与 `imgbed-github` / `imgbed-cloudflare`），保存在桌面整合目录内的 `.likegirl-credentials.json`（默认即 `C:\Users\lonel\Desktop\网站部署\.likegirl-credentials.json`；可用 `LIKE_GIRL_CREDENTIALS_FILE` 覆盖，自定义路径的文件名仍必须匹配专用格式）。默认文件位于脚本目录内，不会进入仓库，并设置仅当前用户访问的权限（文件系统不支持时尽力而为）；它是明文 JSON，不是加密保险库，请勿把本机账号或该文件交给他人。验证通过的登录会供下次复用；失效的登录会被清除并重新询问或进入其他登录方式。要清理请双击整合目录内的 `06-clear-login.bat`（默认只清理该目录内的这个凭证文件及中断写入残留的临时文件），该操作不撤销服务端 Token，也不删除 `gh` / Wrangler 自己的登录缓存。
- **非敏感状态与运行时密钥分离**：`.likegirl-deploy.json` 保存部署标识（如域名、账户/资源 ID、仓库信息等），不保存 API Token、GitHub Token、管理员密码或会话密钥，并已加入 `.gitignore`。API Token / 管理员密码仍只发送到所需的 GitHub Actions Secrets 与 Cloudflare Worker Secrets；生成的初始管理员密码会保存在上述本机凭证文件里供复用和核对，请在首次部署时妥善保存，不要把凭证文件提交到 Git。

### 部署流程要点

1. `01` 询问 ImgBed 图床域名与上传 Token，并依次完成 GitHub 登录、Cloudflare（Wrangler OAuth）登录、创建/复用 GitHub 仓库、验证 API Token、配置区域与 DNS，并创建 D1、Turnstile 等资源。配置了 ImgBed 时不会再创建 R2 媒体桶。
2. **新域名的 NS 需你手工修改**：若根域名尚未接入 Cloudflare，脚本会输出 Cloudflare 分配的两个 NS，请到域名注册商处把 NS 改成它们；脚本会停在 `⏳ 域名尚未生效` 并按回车反复检查，直到区域状态变为 `active` 才会继续（DNS 生效可能要几分钟）。
3. 脚本自动创建/复用 D1 数据库与尝试创建 Turnstile。**图床上传走 ImgBed**：在 `6) ImgBed 图床域名` 粘贴你的图床源地址（如 `https://img.example.com`，也可直接输入域名，脚本自动补 `https://`），再粘贴图床后台创建的、带 `upload` 权限的 API Token（`imgbed_` + 64 位十六进制，输入不回显）。不配置 ImgBed 时留空跳过，才进入旧版 R2 兼容路径；Turnstile 创建失败只降级为管理员登录流程。
4. 生成 `wrangler.jsonc`，把图床源地址写入普通运行时变量 `vars.IMGBED_ORIGIN`、把上传 Token 仅写入加密 Worker Secret `IMGBED_TOKEN`（不进入 `wrangler.jsonc`、Git、状态文件或日志）。随后用你的 OAuth 登录**直接 `wrangler deploy` 上线**，初始化 D1 表结构并把管理员密码、会话密钥、GitHub Token 等写入 Worker Secrets，最后推送 `main` 并设置 Actions Secrets。
5. 推送 `main` 会触发 [`.github/workflows/deploy-likegirl.yml`](.github/workflows/deploy-likegirl.yml) **再次自动部署**（也支持在 Actions 页面手动 `workflow_dispatch`）：`npm ci` → Python 构建站点 → 初始化 D1 → `wrangler deploy`。以后每次向 `main` 推送都会自动更新线上站点。`01` 的直连部署与 Actions 的二次部署使用同一份配置，属于正常现象。

### 可选增强项（按需配置，不是安装前提）

`01` 只自动创建基础资源，**不会读取或覆盖你现有的 Cloudflare 项目**。图床域名与上传 Token 可在交互式部署时直接输入；自动化可用下表的 `LIKE_GIRL_IMGBED_ORIGIN` + `LIKE_GIRL_IMGBED_TOKEN`（或别名 `IMGBED_ORIGIN` + `IMGBED_TOKEN`）。脚本只把值写入配置 / Worker Secrets / GitHub Secrets，日志只打印启用的功能名称，不打印任何密钥值。不设置时这些功能保持关闭或按原有方式工作。

| 环境变量 | 启用效果 | 写入位置 |
| --- | --- | --- |
| `LIKE_GIRL_IMGBED_ORIGIN` + `LIKE_GIRL_IMGBED_TOKEN` | **ImgBed 后台上传（推荐）**：图床源地址 + 有 `upload` 权限的 API Token；两项必须成对。交互式运行 `01`/`04` 会直接询问，不必预先设置；没有 ImgBed 时留空才走旧版 R2 | 域名写 `wrangler.jsonc` → `vars.IMGBED_ORIGIN`；Token 仅写 Worker Secret `IMGBED_TOKEN`；主站 Worker 服务端调用 `<图床>/upload`，Token 不下发浏览器、不进内容库 |
| `LIKE_GIRL_AMAP_WEB_KEY` + `LIKE_GIRL_AMAP_SECURITY_CODE` | 前台地图与后台选点/地点搜索；两项必须成对设置 | 构建时注入公开页面配置；同时写 Worker Secrets 与 GitHub Actions Secrets，保证以后 CI 重建仍保留地图 |
| `LIKE_GIRL_AMAP_WEB_SERVICE_KEY`（可选） | 后台高德 Web 服务 API（逆地理编码、地点搜索等） | 仅 Worker Secret `AMAP_WEB_SERVICE_KEY`；不进入浏览器构建 |
| `LIKE_GIRL_RESEND_API_KEY` | 留言/回复邮件通知 | 仅 Worker Secret `RESEND_API_KEY` |
| `LIKE_GIRL_IMGBED_KV_ID` | 把已有的 Workers KV 命名空间绑定到本站 Worker；必须到 Cloudflare 复制真实的 32 位十六进制 ID，名称 `img_url` 本身不是 ID | 生成 `wrangler.jsonc` 的 `kv_namespaces`（绑定名 `IMGBED_KV`） |

补充说明：

- **上传优先级：ImgBed 优先**。配置了 `IMGBED_ORIGIN` + `IMGBED_TOKEN` 后，主站上传统一由自己的 Worker 代理到 ImgBed 的 `/upload`，由 ImgBed 写入它自己的 KV/D1 元数据与渠道存储；无需把 ImgBed 的 KV 绑到主站，也不需要主站 R2。ImgBed 的存储渠道与上传 Token 的权限在 ImgBed 后台配置。未配置 ImgBed 时，Worker 仅为旧版本保留 R2/HF 兼容分支。
- **`IMGBED_KV` 旧绑定不再用于 ImgBed API 上传**。主站只保存 ImgBed 返回的公开文件地址；`LIKE_GIRL_IMGBED_KV_ID` 留作兼容，不是对接 ImgBed `/upload` 的必要条件。请先用 `05-deploy-imgbed.bat` 部署你的图床、在后台配置好实际存储渠道并创建 `upload` Token，再在 `01`/`04` 输入图床域名与 Token。
- **管理员 Secret 名称随模板变化**。本整合包的 Worker 读取 `ADMIN_BOY_PASS` / `ADMIN_GIRL_PASS`（后台入口使用男方/女方角色标识）；在旧版或定制版见过 `ADMIN_BING_PASS` / `ADMIN_YOREN_PASS` 的，不要在已改名的本包中漏配当前名称，脚本会为新 Worker 自动生成并保存。`AMAP_*` 服务端只在下发 SDK 配置或使用地点服务时需要；本脚本按已配置的成对前端 Key 一并写入，未设置不会伪造空凭据。
- **Workers Logs**：生成的配置已启用可观测性及调用日志持久化；Tracing / Issues 保持 Cloudflare 默认值，不擅自改动账户级设置。可选增强项各取所需，不要求每个买家申请同一套服务；脚本也不会删除你账号里未使用的绑定或密钥。

### APK 成品位置与构建内容

- **成品位置**：默认直接输出到整合目录 `%USERPROFILE%\Desktop\网站部署\`，文件名为 `LoveNest-<域名>.apk`（当前用户为 `lonel` 时即 `C:\Users\lonel\Desktop\网站部署\LoveNest-<域名>.apk`；可用 `--out` 修改），以本次运行终端输出为准。
- **底包位置**：默认是整合目录内的 `%USERPROFILE%\Desktop\网站部署\base.apk`（当前用户为 `lonel` 时即 `C:\Users\lonel\Desktop\网站部署\base.apk`）。若该文件不存在，脚本会报错 `找不到底包 APK：… 请用 --apk 指定正确的 base.apk 路径`；此时请把 `--apk "D:\你的目录\base.apk"` 传给整合目录中的 `02-build-apk.bat` / `03-apk-domain-build.bat` / `04-one-click-all.bat`（或直接传给 `one-click.mjs` / `lib\apk-build.mjs`）。同理，输出目录与工具目录分别可用 `--out`、`--tools` 指定。
- 引擎位于整合目录的 `lib\apk-build.mjs`：`apktool` 解码 → 清除启动页原有署名文字区域（其余像素零改动）→ AES-256-GCM 解密并修改/重新加密 `assets/app_config.json.enc` 与明文备份 → 改写旧域名、Manifest、深链和白名单字节码 → 重打包 → ZipAlign + `uber-apk-signer` 用 `tools\likegirl-release.jks` 自有证书签名 → `jarsigner` 与内容回扫校验 → 输出。由于 Windows 上 apktool 调用 aapt2 对中文路径支持不稳定，解包/重签名临时工作目录使用系统 `%TEMP%\lovenest-apk-build\run-*`（纯 ASCII），构建完成后自动清理；最终 APK 仍直接输出到整合目录。
- 新包签名与底包不同，手机上安装前需先卸载旧版；证书口令/指纹、备份与重置见同目录 `tools\README.md`。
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

手动配置 Worker 时，必需 **运行时 Secrets** 为 `ADMIN_BOY_PASS`、`ADMIN_GIRL_PASS`、`ADMIN_SESSION_SECRET`（至少 32 字节随机值）、`GITHUB_TOKEN`、`TURNSTILE_SECRET_KEY`。要启用后台上传 ImgBed，再加普通运行时变量 `IMGBED_ORIGIN`（图床源地址，不含 `/upload`）和 Secret `IMGBED_TOKEN`（有 `upload` 权限）。可选增加 `RESEND_API_KEY`、`AMAP_WEB_KEY`、`AMAP_SECURITY_CODE`、`AMAP_WEB_SERVICE_KEY`。不要把任何 Token 写进前端、Git 或构建日志。

后台登录使用 Cloudflare Turnstile 人机验证：公开的 `TURNSTILE_SITE_KEY` 写在 `wrangler.jsonc` 的 `vars`，密钥 `TURNSTILE_SECRET_KEY` 只放在 Worker Secrets。登录页从 `/api/admin/captcha` 获取站点密钥，由 Worker 调用 Siteverify 校验一次性令牌（并核对 `admin_login` action），校验通过前登录按钮保持禁用。

留言与回复通知通过 Resend 发送；在 Worker 设置 `RESEND_API_KEY`，或部署前设置 `LIKE_GIRL_RESEND_API_KEY`。收件邮箱在后台右上角设置中维护。开启留言审核后，新留言或回复进入待审核状态会立即向管理员发送蜂蜜色审核提醒（按钮直达后台），审核通过后再发出玉色公开通知；直接公开的留言与回复使用珊瑚色通知。公开通知的按钮直达具体留言 `messages.php#comment_<id>` 或具体回复 `messages.php#reply_<parentId>_<replyId>`，邮件发送失败不会阻塞留言提交或审核。各类通知与连通性测试邮件共用暖色响应式卡片版式，并保留纯文本兜底。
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
