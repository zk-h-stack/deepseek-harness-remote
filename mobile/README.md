# Harness 原生手机客户端 · 开发预览版

[中文](./README.md) | [English](./README.en.md)

基于 React Native、Expo 和 TypeScript 的 Android / iOS 客户端。主要页面使用原生组件，未使用 WebView 加载服务器网页。它通过账户网关的 `/_mobile/v1` 接口访问用户自己的 DSH 工作区。

这是源码开发预览版。当前公开的服务器镜像 `1.1.0` **不包含新增的移动端 API**，需要构建本次源码中的网关才能连接；App 会在连接时检查 API 版本，不会把旧网页登录接口当作原生 API 使用。

## 已实现

- HTTPS 服务器地址检查、最近连接和按服务器隔离的凭据。
- 原生登录、首次强制改密、个人资料和设备登录管理。
- 会话列表、新建会话、模型选择、发送消息和取消任务。
- WebSocket 实时消息、工具结果展示、断线后的快照恢复和历史分页。
- 工作区文件浏览、系统文件选择上传、上传进度、文本预览、下载分享、新建目录和删除确认。
- 刷新令牌轮换、重复使用检测；在网页账户中心也可以撤销手机设备。

令牌使用 iOS Keychain / Android Keystore 支持的 SecureStore 保存，不存入 AsyncStorage 或明文配置。切换服务器保留各自登录，退出登录撤销当前设备并清理本机凭据。

## 启动客户端

在仓库根目录安装并验证服务端依赖，再进入客户端目录：

```sh
npm ci
npm test
npm run test:mobile-integration
cd mobile
npm ci
npm run typecheck
npm test
npm start
```

使用与 Expo SDK 54 匹配的 Expo Go，或使用原生开发构建打开应用。手机必须能访问配置的服务器 HTTPS 地址。预览版界面目前为中文。

真实原生调试：

```sh
npm run android
npm run ios
```

Android 需要 Android SDK 和 JDK；iOS 需要 macOS 和完整 Xcode。`expo run` 会在本机生成原生工程。原生工程、签名文件、构建产物和设备凭据不提交到仓库。

只验证 Android / iOS JavaScript 与 Hermes 打包，无需启动模拟器：

```sh
npm run export:android
npm run export:ios
```

这些命令生成运行时资源包，不是可直接安装的 APK 或 IPA。打包通过不能代替真机上的文件选择、系统分享和证书验证测试。

## 启动支持原生 API 的开发服务器

在仓库根目录构建开发镜像：

```sh
export DSH_IMAGE=yagnh1368/deepseek-harness:1.2.0-dev
docker build -t "$DSH_IMAGE" .
```

为开发服务准备独立的部署目录、`compose.yaml`、`.env` 和持久目录，按[主部署文档](../README.md)配置 UID、GID 和 Docker socket 组。首次初始化改用刚构建的镜像，并显式传递镜像名：

```sh
docker run --rm --network none \
  --user "$(id -u):$(id -g)" \
  -e DSH_IMAGE="$DSH_IMAGE" \
  -v "$PWD/state/gateway:/gateway-state" \
  "$DSH_IMAGE" init https://dsh.example.com admin

docker compose -f compose.yaml up -d
```

在运行 Compose 的终端保留 `DSH_IMAGE` 环境变量，或将同名配置加入开发部署的 `.env`。网关和新用户工作区应使用开发镜像。Caddy 继续独立部署，反向代理同一个网关端口，移动端接口不需要额外公开端口。

现有生产部署的升级应单独安排并先备份。本次开发不会自动更新已部署服务器或覆盖已发布镜像。

## HTTPS 与手机证书

推荐使用域名和受信任的 HTTPS 证书。使用 Caddy 内部 CA 时，需要在手机上通过可信渠道安装并信任对应根证书。

Android 发布构建中的配置插件会信任系统 CA 和用户安装的 CA，同时禁止明文 HTTP；调试构建仅为 Metro 开发传输允许 HTTP，App 的服务器地址仍强制使用 HTTPS。这一配置只在包含插件的原生构建中生效，不能改变 Expo Go 自身的证书策略。iOS 使用系统信任设置，手动安装的根证书需要按系统要求启用完全信任。App 没有跳过 TLS 证书验证的开关。

## 第一版范围

复杂插件设置、管理员用户管理和交互式任务审批暂时通过外部浏览器完成。App 会显示任务等待确认的状态，不会自动批准工具操作。文件 HTML 暂按文本预览，不执行页面脚本。

当前没有推送通知、生物识别应用锁、语音输入、自动更新和应用商店发布。消息实际生成仍需要用户在服务器上配置可用模型渠道和授权。

## 目录与接口

| 路径 | 内容 |
|---|---|
| `src/App.tsx` | 服务器、登录、对话、文件与账户页面 |
| `src/api.ts` | HTTPS API 客户端、令牌刷新及错误处理 |
| `src/storage.ts` | 按服务器隔离的安全存储 |
| `src/conversation.ts` | 会话事件归并、流式文本和断线快照恢复 |
| `plugins/withUserCertificates.cjs` | Android 用户 CA 信任配置 |
| `../gateway/mobile/` | 原生设备认证、DSH 协议适配和文件接口 |

接口说明见[原生 API 文档](../gateway/mobile/README.md)。所有公开示例使用示例域名，不包含真实服务器地址或登录凭据。

## 界面预览

以下图片由 React Native 的浏览器预览生成，用于布局检查，内容为自动化测试数据；它们不是手机真机截图。

| 服务器连接 | 对话列表 | 原生聊天界面 |
|---|---|---|
| ![连接服务器](./docs/connect.png) | ![对话列表](./docs/conversations.png) | ![聊天](./docs/chat.png) |

| 工作区文件 | 我的账户 |
|---|---|
| ![文件](./docs/files.png) | ![我的](./docs/profile.png) |
