# LoveNest 图床一键部署器（CloudFlare-ImgBed 独立买家版）

> 可选高级组件，编号 **05**。它不替换主站的 `01`～`04` 脚本，也不是买家使用 LoveNest 的必需步骤。

## 1. 这是什么

`05-deploy-imgbed.bat` 在**买家自己的 GitHub 和 Cloudflare 账号**下部署一套独立的开源图床 CloudFlare-ImgBed，让买家拥有自己的图片上传后台和图片索引，不需要卖家账号、卖家域名、卖家 API Token，也不使用主站 Worker 的 `MEDIA_R2`。

默认流程：

1. 浏览器设备码登录买家的 GitHub（也可使用买家自己的 token / `gh` CLI）。
2. 在买家 GitHub 下创建或复用 CloudFlare-ImgBed 的 fork。
3. 登录买家的 Cloudflare 账号并确认身份。
4. 在买家 Cloudflare 下创建独立的 Workers KV 命名空间（默认）或 D1 数据库（`--backend d1`）。
5. 把买家的 Cloudflare 凭据加密写入买家 fork 的 GitHub Actions Secrets。
6. 触发买家 fork 里的官方 `deploy-worker.yml`，轮询到结束。
7. 打印买家自己的 `https://<worker>.<买家子域>.workers.dev`，并尝试访问核验。

**不需要卖家域名，也不需要买家先购买域名**；前提是买家的 Cloudflare 账号启用了 `workers.dev` 子域。首次部署的 KV/D1 **只保存文件索引元数据**，图片/视频二进制要登录后在图床后台配置实际存储渠道（例如 HuggingFace、S3、R2 等）。

CloudFlare-ImgBed 的公开上游为 `Bingak/CloudFlare-ImgBed`；脚本只把该公开仓库作为 fork 来源和发布来源，不表示它属于卖家，也不会把卖家当作固定仓库所有者。

## 2. 文件与改动范围

| 文件 | 作用 |
| --- | --- |
| `scripts/one-click/05-deploy-imgbed.bat` | Windows 双击入口，寻找 Node.js、调用部署器并透传退出码 |
| `scripts/one-click/lib/imgbed-deploy.mjs` | 自包含部署器（唯一第三方密码学代码是内嵌的公有领域 TweetNaCl，无 npm 安装步骤） |
| `scripts/one-click/IMGBED.md` | 本说明 |

本组件**没有修改**根 README、`deploy/worker/media.js`、`scripts/one-click/lib/cloudflare-deploy.mjs`、`02-build-apk.bat` 或其它编号脚本。主站自带的 R2 媒体适配（`MEDIA_R2`、`/media/r2/...`）与这里部署的第三方图床是两条独立路径，互不依赖。

## 3. 前置条件

- Windows 10/11，能访问 GitHub 与 Cloudflare。
- 建议安装 **Node.js 20 LTS 或更新版本**；脚本启动时会检查版本。
- 买家自己的 GitHub 账号；能创建仓库 fork，且 fork 的 Actions 可用。
- 买家自己的 Cloudflare 账号；建议已有 `workers.dev` 子域。
- 一台可打开浏览器完成 GitHub 设备码登录的电脑（或直接准备买家自己的 GitHub token）。

### 3.1 推荐的云凭据方式

**GitHub**：不设 token 时，脚本会在终端显示一次性设备码并尝试打开浏览器，买家登录自己的 GitHub 确认即可。也支持：

- 已安装并登录的 `gh` CLI；
- `IMGBED_GITHUB_TOKEN`、`GITHUB_TOKEN` 或 `GH_TOKEN`（经典 PAT 需要 `repo`、`workflow` 权限；细粒度 PAT 需允许访问 fork 并具备仓库内容、Actions、Secrets、Administration 所需权限）。

**Cloudflare API Token**：建议在买家 Cloudflare 控制台手工创建，权限按所选后端准备：

| 权限（Account 范围） | 何时需要 |
| --- | --- |
| Workers Scripts: Edit | 检查/创建 Worker 发布所需状态 |
| Workers KV Storage: Edit | `--backend kv`（默认） |
| D1: Edit | `--backend d1` |
| Account Settings: Read | 便于读取账号列表/子域；读取失败时脚本可让用户手工输入或设置环境变量 |

不需要 Global API Key，不要把 token 发给卖家。脚本不创建 Cloudflare API Token，只使用买家提供（或终端隐藏输入）的 token。

## 4. 使用

### 4.1 双击

双击 `05-deploy-imgbed.bat`，按提示在浏览器确认 GitHub 登录，再在终端粘贴 Cloudflare API Token（输入时不回显）。完成后终端会显示：

- 图床地址：`https://<worker>.<买家子域>.workers.dev`
- 管理登录：`https://<worker>.<买家子域>.workers.dev/adminLogin`
- GitHub Actions 运行链接与数据库后端/资源 ID
- 非敏感进度文件位置

### 4.2 命令行

在 `scripts/one-click` 目录执行：

```bat
05-deploy-imgbed.bat
05-deploy-imgbed.bat --backend d1
05-deploy-imgbed.bat --redeploy
05-deploy-imgbed.bat --help
```

- 默认后端是 **KV**，适合大多数买家。
- `--backend d1`：创建/复用 D1 数据库，并从买家 fork 的 `database/init.sql` 初始化上游表结构。初始化语句是幂等的，不删除已有数据。
- `--redeploy`：上次已成功后，保留资源和 KV/D1 数据，再触发一次新的 GitHub Actions 构建。
- 不带 `--redeploy` 重跑：检测到同一后端已成功后只复验访问地址，不重复消耗构建；如果上次尚未结束，会继续等待同一次运行。
- 在同一份本机进度上切换 `kv` / `d1`：自动准备新后端资源、删除旧后端对应的 GitHub Secret，再触发部署。

常用环境变量（完整列表见 `--help`）：

| 变量 | 说明 |
| --- | --- |
| `IMGBED_CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_API_TOKEN` | 买家 Cloudflare API Token（不设则隐藏输入） |
| `IMGBED_CF_ACCOUNT_ID` / `CLOUDFLARE_ACCOUNT_ID` | 多账号时指定买家账号 ID |
| `IMGBED_GITHUB_TOKEN` / `GITHUB_TOKEN` / `GH_TOKEN` | 买家 GitHub token |
| `IMGBED_WORKER_NAME` | Worker 名称，默认 `love-imgbed`；必须是合法 Workers 名称 |
| `IMGBED_BACKEND` | 默认数据库后端 `kv` 或 `d1` |
| `IMGBED_WORKERS_SUBDOMAIN` | 当 Cloudflare API 读不到子域时手工指定买家自己的子域 |
| `IMGBED_STATE_DIR` | 进度目录，默认 `%LOCALAPPDATA%\LoveNestImgBed` |
| `IMGBED_NO_PAUSE=1` | 双击入口结束后不暂停（自动化用） |

云 API 地址若需走测试代理，可用 `IMGBED_GITHUB_API_BASE`、`IMGBED_CLOUDFLARE_API_BASE`；普通买家不要设置。

### 4.3 部署完成后必须做

1. 打开 `/adminLogin`。上游在**尚未配置管理员**时允许临时管理员凭据首次登录；进入后立刻到 `/systemConfig` 设置真正的管理员用户名和密码，不要保留临时值。
2. 在后台配置一个实际可用的存储渠道（如 HuggingFace、S3、Cloudflare R2 等）。KV/D1 只是元数据库，**不保存图片二进制**。
3. 打开首页上传一张小图片，确认返回的 `/file/<id>` 能展示。
4. 如果当前 Cloudflare API Token 是临时创建的，部署成功后可在买家控制台轮换或撤销。

## 5. KV 与 D1 后端

| 项目 | KV（默认） | D1（`--backend d1`） |
| --- | --- | --- |
| 脚本创建资源名 | `<worker>-kv`（过长时截断前缀，保持名称合法） | `<worker>-d1` |
| 写入 GitHub Actions Secret | `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`KV_NAMESPACE_ID` | 前两项 + `D1_DATABASE_ID` |
| 上游生成的绑定 | `img_url` | `img_d1` |
| 初始化 | KV 命名空间即可，无需建表 | 读取 fork 的 `database/init.sql`，通过 D1 REST `/query` 执行 22 条语句 |
| 旧后端处理 | 删除旧 `D1_DATABASE_ID` Secret | 删除旧 `KV_NAMESPACE_ID` Secret |

上游 `deploy-worker.yml` 的生成器在同时看到 `KV_NAMESPACE_ID` 与 `D1_DATABASE_ID` 时会同时生成两个绑定，而 `databaseAdapter` **优先使用 KV**。因此切换后端时必须删除旧 Secret，脚本已处理；如果买家在 GitHub 网页手工保留了旧 Secret，也可能出现「以为在 D1、实际读 KV」的情况。

## 6. 上游上传 API 与认证（对接参考）

以下依据公开上游 `Bingak/CloudFlare-ImgBed` 当前仓库源码整理；上游后续版本可能调整，以买家 fork 的实际代码为准。

### 6.1 上传接口

```http
POST /upload
Authorization: Bearer imgbed_<64位十六进制>
Content-Type: multipart/form-data; boundary=...

file=<二进制文件>
```

- 表单字段名：`file`。
- 常用查询参数：
  - `uploadChannel`：`telegram`、`cfr2`、`s3`、`discord`、`huggingface`、`webdav`、`external`；不传时上游默认走 `TelegramNew` 并受后台渠道配置约束。
  - `channelName`：指定多个同类型渠道中的某个名称。
  - `uploadFolder`：上传目录前缀（上游会清理不安全字符）。
  - `uploadNameType`：`default`、`index`、`origin`、`short`。
  - `returnFormat=full`：返回绝对 `src`；否则默认是相对 `/file/<fullId>`。
  - `responseFormat=object`：把默认数组响应改为单对象，便于直接 `data.src`。
- 成功响应默认是 JSON 数组：

```json
[{"src":"/file/<fullId>"}]
```

传 `returnFormat=full&responseFormat=object` 时通常是：

```json
{"src":"https://<图床域名>/file/<fullId>"}
```

若后台配置了 `publicUrl`，对象还会带 `publicUrl`；启用文件有效期时会带 `expiresAt`。失败可能是非 2xx 的纯文本或 JSON 错误，需要检查 HTTP 状态。

### 6.2 认证方式

上游 `/upload` 调用 `userAuthCheck(env, url, request, 'upload')`，其统一认证层 `authenticate()` 接受：

- **API Token**：`Authorization: Bearer <token>`，或直接 `Authorization: <token>`（源码兼容无 `Bearer ` 前缀）；token 需要包含 `upload` 权限。
- 管理员/用户会话或 `authCode`（浏览器登录使用；第三方 Worker 集成应优先用 API Token，不要抓取或复用管理员 Cookie）。

API Token 形态为 `imgbed_` 加 64 位十六进制随机串。管理员登录后可在安全设置/API Tokens 管理界面创建；对应管理接口是 `/api/manage/apiTokens`（`GET` 列表只返回脱敏 token，`POST` 创建时返回一次完整 token，`DELETE ?id=` 删除，`PUT` 更新）。该管理路由需要管理员会话或带 `manage` 权限的 token；**普通 `upload` token 不能管理 token**。推荐由管理员在网页里创建一条仅勾选 `upload` 的 token。

`/file/<fullId>` 是取文件/展示路由，不是上传入口：它按 `fullId` 查询元数据，再根据渠道取回二进制；是否允许访问受上游文件访问设置、来源域名、有效期等约束。路径含目录时按编码后的完整 `fullId` 请求（源码支持逗号替代目录分隔符，但正常客户端只需按 `/file/<fullId>` 处理）。

### 6.3 KV / D1 元数据格式

**KV**（`env.img_url`）：

- key：完整文件 ID `fullId`，如 `<folder>/<unique>_<originalName>` 或 `<folder>/<timestamp>.<ext>`。
- value：空字符串 `""`。
- KV `metadata`：对象。公共字段包括：

```json
{
  "FileName": "example.png",
  "FileType": "image/png",
  "FileSize": "0.12",
  "FileSizeBytes": 123456,
  "UploadIP": "<client ip>",
  "UploadAddress": "未知",
  "ListType": "None",
  "TimeStamp": 1730000000000,
  "Label": "None",
  "Directory": "folder/",
  "Tags": []
}
```

渠道还会补充 `Channel`、`ChannelName` 等字段。HuggingFace 渠道会记录 `HfFilePath`；主站 `media.js` 的 `registerPublicMedia(env, filePath, metadata)` 额外带 `HfRepo`、`HfIsPrivate` 等字段，用于自己的文件代理。

**D1**（`env.img_d1`）：

- 表 `files`，`id TEXT PRIMARY KEY` 等于 `fullId`。
- `value` 存空字符串，`metadata TEXT NOT NULL` 存上述元数据对象的 JSON 序列化字符串。
- 另把 `file_name`、`file_type`、`file_size`、`upload_ip`、`upload_address`、`list_type`、`timestamp`、`label`、`directory`、`channel`、`channel_name` 等拆成查询列，供列表/过滤使用。
- 对 D1 不能通过 `KV.put` 写入；要么调用上游上传流程让它自己写，要么由服务端按 D1 表结构执行 SQL。

上游 `databaseAdapter` 的优先级是 **先 KV `env.img_url`，没有才用 D1 `env.img_d1`**。上游生成器创建的是这两个绑定名，而主站 Worker 用的是 `IMGBED_KV` / `MEDIA_R2`，两者不是同一组名字。

### 6.4 与主站 `media.js` 的兼容结论

- **KV key 与 `/file/<path>` 的路径语义兼容**：`registerPublicMedia` 写 `env.IMGBED_KV.put(filePath, "", { metadata })`，与上游 KV 版本「key = fullId、value 空串、metadata 对象」一致；主站生成 URL `/file/<按段编码的 filePath>`，上游文件路由解码后拿同一个 `filePath` 查元数据。基础元数据字段也一致，`registerPublicMedia` 的额外 HF 字段属于附加属性。
- **但绑定名不是自动打通的**：默认 05 脚本部署的 ImgBed Worker 绑定是 `img_url`（KV）或 `img_d1`（D1），主站 Worker 绑定是 `IMGBED_KV`。只有把**同一个 KV 命名空间**分别绑定到两边（ImgBed 用 `img_url`，主站用自己的 `IMGBED_KV`）时，`registerPublicMedia` 的写入才可能被 ImgBed 的 `/file/<path>` 读到。默认一键脚本不配置这种跨 Worker 绑定。
- **主站 Worker 当前没有 `/file/<path>` 读取路由**：`deploy/worker/media.js` 只负责写入 `IMGBED_KV` 和提供 `/api/media/upload`、`/media/r2/...`；要展示 `registerPublicMedia` 生成的 `/file/<path>`，请求实际要由独立 ImgBed Worker（或另外实现的上游兼容文件网关）处理。不要把 `MEDIA_ORIGIN` 指向只有主站 Worker、却没有 `/file/*` 路由的地址还期望它能展示图床记录。
- **D1 不兼容 `registerPublicMedia` 的直接写入**：该函数只调用 `env.IMGBED_KV.put`，不会写 D1 的 `files` 表。若买家选 D1，应让 ImgBed 的 `/upload` 自己写元数据，或由集成方显式写 D1 SQL。
- **HuggingFace 私有代理字段存在差异**：`registerPublicMedia` 额外写 `HfRepo`、`HfIsPrivate`，并注释说明主站自己的文件代理据此读取私有数据集；上游官方 `/file` 是否直接使用这些附加字段取决于其当前版本和后台渠道配置。使用「ImgBed 自己上传、ImgBed 自己 `/file` 展示」最稳；要让主站 `media.js` 上传的记录由 ImgBed 展示，应先在一套测试账号/测试 KV 上验证实际取图结果。

### 6.5 跨 Worker 集成建议

**推荐：服务端代传，ImgBed 自己写元数据，主站只拿返回 URL。** 这样不必让两套 Worker 共用绑定，也不受 KV/D1 后端差异影响。

1. 在 ImgBed 后台创建仅有 `upload` 权限的 API Token。
2. 在主站 Worker 添加 Secret `IMGBED_API_TOKEN`，以及普通变量 `IMGBED_ORIGIN=https://<买家图床域名>`（建议用买家自己的自定义域或固定 workers.dev 地址）。
3. 主站 Worker 的受保护上传路由接收浏览器上传，用 Secret 向 `${IMGBED_ORIGIN}/upload` 发起服务端 `fetch`，把返回的 `src` 解析成绝对 URL 展示。不要在前端 JS 暴露 `IMGBED_API_TOKEN`。

以下是最小 Cloudflare Worker 示例（放到**主站 Worker** 或独立代理 Worker；示例省略你自己的登录校验、大小/类型限制、CORS 策略）：

```js
// env.IMGBED_ORIGIN：如 https://img.example.com
// env.IMGBED_API_TOKEN：ImgBed 后台创建的 upload 权限 API Token（Secret）
export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== "/api/media/imgbed-upload") {
      return new Response("Not found", { status: 404 });
    }
    // 这里先加你自己的管理员/用户鉴权，再读取表单。
    const input = await request.formData();
    const file = input.get("file");
    if (!(file instanceof File)) {
      return Response.json({ error: "缺少 file 字段" }, { status: 400 });
    }
    const form = new FormData();
    form.append("file", file, file.name);
    // 去掉 uploadChannel 则使用图床后台默认渠道；按需显式指定，例如 huggingface。
    const endpoint = `${env.IMGBED_ORIGIN.replace(/\/+$/, "")}/upload?returnFormat=full&responseFormat=object`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.IMGBED_API_TOKEN}` },
      body: form,
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 300);
      return Response.json({ error: "图床上传失败", status: response.status, detail }, { status: 502 });
    }
    const data = await response.json();
    const url = new URL(data.src, env.IMGBED_ORIGIN).href;
    return Response.json({ url });
  },
};
```

**可选：共享 KV 直写。** 若坚持由 `registerPublicMedia` 直接产生记录，把 ImgBed 使用的同一个 KV 命名空间同时绑定给主站 Worker 的 `IMGBED_KV`，让两边看到同一命名空间；`MEDIA_ORIGIN` 指向真正的 ImgBed `/file` 提供方。这个方案需要显式配置绑定并实测读取，且只适用于 KV，不适用于 D1。

**ImgBed 内置渠道不是主站 R2。** 若买家只要主站自己的零外部账号路径，应使用主站 Worker 的 `MEDIA_R2` + `/media/r2/...`；若选择本组件，则登录买家自己的 ImgBed 后台配置其存储渠道。两条路线都只使用买家自己的 Cloudflare/GitHub，不需要卖家账号或域名。

## 7. 凭据、隐私与进度文件

- 脚本不会写入卖家真实 GitHub 用户名、域名、邮箱或账号；默认 Worker 名 `love-imgbed` 是通用名称，实际仓库来自登录买家的身份。
- Cloudflare API Token 写入**买家 fork** 的 GitHub Actions encrypted secret：使用 GitHub 提供的 RSA 公钥 + libsodium sealed box（`crypto_box_seal`）加密；明文不进入请求体。
- GitHub/Cloudflare token 仅存在于本次进程内存与发往官方 API 的请求中，**不写入本机进度文件**；终端错误输出会对已知凭据做脱敏。
- 进度文件（默认 `%LOCALAPPDATA%\LoveNestImgBed\state.json`）只含非敏感信息：买家 GitHub 登录名/仓库、Cloudflare 账号 ID/子域、Worker 名与 URL、KV 命名空间 ID 或 D1 数据库 ID、Actions 运行 ID/状态、时间戳。它用于断点续跑，不保存明文 token、密码或管理员凭据。
- 终端仍可能显示仓库名、账号 ID、运行链接等普通部署信息；公开贴日志前请自行确认。
- 请只从可信位置获取本脚本；不要在第三方网页输入 Cloudflare Token 或 GitHub 密码。

## 8. 常见问题与恢复

| 现象 | 处理 |
| --- | --- |
| 找不到 Node.js / 版本过旧 | 安装 Node.js 20 LTS 或更新版本，重新打开终端或双击脚本 |
| GitHub 设备码过期或登录失败 | 重新运行脚本；或设置买家自己的 `IMGBED_GITHUB_TOKEN` |
| fork 已有旧版但没有部署工作流 | 在 GitHub 网页 Sync fork 到公开上游 `main` 后重跑，或删除旧 fork 再重跑 |
| Cloudflare API 401/403 | 确认 token 是买家账号的、未过期，并具备 Workers Scripts Edit 与所选后端 KV/D1 Edit 权限 |
| 无法读取账号列表或子域 | 多账号设 `IMGBED_CF_ACCOUNT_ID`；读不到子域时设 `IMGBED_WORKERS_SUBDOMAIN` 为买家自己的子域；也可到 Cloudflare 控制台确认并手工访问 |
| Actions 失败 | 打开脚本打印的运行链接看失败步骤；常见是 Cloudflare 权限不足、Actions 被禁用或上游工作流变化；修正后重跑 |
| 等待 Actions 超时 | 进度已保存；稍后直接重跑，会继续查询同一次运行，不重复创建资源或重复部署 |
| 地址暂时未验证通过 | 首次 `workers.dev` 可能延迟生效；等待几分钟后重跑（已完成时只复验地址），仍失败再检查 Cloudflare 控制台 |
| 想换 KV/D1 或强制重新构建 | 直接加 `--backend d1` 切换（自动清旧 Secret）或加 `--redeploy`；不要同时手工保留两套后端 Secret |
| Cloudflare 账号换了 | 脚本检测到账号 ID 不同会清空上次资源/状态并重新部署；旧账号资源需自行到控制台清理 |

## 9. 验证记录

- 纯 JS BLAKE2b 与 Python `hashlib.blake2b` 对比（输出长度 1/24/32/64，空输入、长输入等）通过。
- sealed box 与 PyNaCl/libsodium `crypto_box_seal_open` 互操作通过；模拟 GitHub API 收到的 `encrypted_value` 经 libsodium 解密后与预期 token/资源 ID 一致。
- 上游 `init.sql` 拆分得到 22 条语句（5 表、18 索引、4 触发器），在临时 SQLite 数据库执行通过；再次执行同语句幂等。
- 模拟 GitHub + Cloudflare API 的完整流程通过：KV 首次部署；同后端幂等重跑不重复构建；`--redeploy` 新建运行；D1 创建 + 22 条建表/索引/触发器初始化；D1 幂等重跑；同一进度 KV→D1→KV 切换并清理旧 Secret；无效后端返回退出码 1。
- 重命名后的 `05-deploy-imgbed.bat` 经 `cmd.exe` 运行 `--help` 与错误参数退出码透传测试通过。
- **尚未**用真实买家的 GitHub/Cloudflare 账号执行过线上部署；真实环境仍以首次实际运行结果为准。
