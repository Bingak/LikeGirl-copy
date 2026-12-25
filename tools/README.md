# tools 目录说明

本目录用于存放构建 APK 所需的 `apktool.jar`、`uber-apk-signer.jar` 以及发布签名证书 `likegirl-release.jks`。仓库不带 Android 构建工具二进制；若缺失，`scripts/one-click/lib/apk-build.mjs` 会尝试从 GitHub Releases 下载到工具目录，JDK 需自行安装（17+）。

## 工具查找顺序与参数

1. `--tools <目录>` 指定的目录。
2. 默认桌面工具包 `%USERPROFILE%\Desktop\LoveNest\tools`（存在 `apktool.jar`、`uber-apk-signer.jar` 或 `jdk\` 时优先）。
3. 仓库的 `tools\` 目录。

无论放在哪里，JDK 必须为 **17 或更高版本**。脚本依次检查 `JAVA_HOME`、工具目录下的 `jdk\`、系统常见 JDK 安装位置和 PATH。JDK 不会自动下载。

示例：

```bat
scripts\one-click\03-apk-domain-build.bat --domain love.example.com --apk "D:\packages\base.apk" --out "D:\packages\out" --tools "D:\android-tools"
```

## likegirl-release.jks（本地示例发布证书）

脚本首次运行发现证书不存在时，会用 JDK `keytool` 自动生成：

| 项目 | 值 |
| --- | --- |
| 文件名 | `tools/likegirl-release.jks` |
| 密钥库类型 | PKCS12 |
| 别名 | `likegirl` |
| 密钥库口令 / 密钥口令 | `abc123456` / `abc123456` |
| 证书主题 | `CN=LikeGirl, OU=LoveNest, O=LikeGirl, C=CN` |
| 签名算法 | SHA256withRSA（自签名，有效期约 100 年） |

**这组口令和随仓库/自动生成的私钥都是公开的示例凭据，只适合本机自用或内测。** 正式对外分发前，请用 `keytool` 生成由你私有保管的 keystore，并相应修改 `scripts/one-click/lib/apk-build.mjs` 顶部的证书配置常量。绝不要把正式私钥或口令提交到仓库。

- 保留同一签名身份：备份并持续使用同一个 keystore，后续新包才可覆盖安装。
- 删除并重置证书：脚本会生成新身份；手机会将其视为不同签名的应用，需先卸载旧版。
- `uber-apk-signer` 会对齐并签名（v1/v2/v3）；重打包后的包不会沿用底包的原签名。

## 合法使用

仅用于你本人拥有、自建或已获明确授权修改的网站与安装包。修改启动页署名、画面或域名不会让你成为原作者的官方发行者；不得用于仿冒官方、欺诈或侵害他人权益。
