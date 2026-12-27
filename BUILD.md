# 镜像构建与发布

[中文](./BUILD.md) | [English](./BUILD.en.md)

部署步骤见[使用指南](./README.md)，容器和存储布局见[架构说明](./ARCHITECTURE.md)。

默认公开镜像为 `yagnh1368/deepseek-harness:1.1.0`。它包含 DSH 0.3.0-rc.4、账户网关、用户工作区启动器、Our Free Model 3.2.7、文件管理插件 1.3.1、pnpm 10.34.10 和 Bun 1.5.0。Caddy 独立部署。

## 下载源码并验证

```sh
git clone https://github.com/zk-h-stack/deepseek-harness-remote.git
cd deepseek-harness-remote
node --test gateway/*-test.mjs image/*-test.mjs
```

测试需要 Node.js 26.14，覆盖账号权限、CSRF、邀请、初始化、迁移、用户容器恢复和插件 profile 隔离。真实 Docker、Caddy、WebSocket 与插件界面还需进行集成验证。

## 构建当前架构

```sh
docker build -t yagnh1368/deepseek-harness:1.1.0 .
```

构建需要访问 Docker Hub 和 npm。主程序依赖锁在 `package-lock.json`，插件锁在 `image/pnpm-lock.yaml`。镜像构建时下载插件，工作区首次启动直接复制镜像模板，不需要联网安装插件。

检查工具与插件版本：

```sh
docker run --rm --network none yagnh1368/deepseek-harness:1.1.0 node --version
docker run --rm --network none yagnh1368/deepseek-harness:1.1.0 pnpm --version
docker run --rm --network none yagnh1368/deepseek-harness:1.1.0 bun --version
docker run --rm --network none yagnh1368/deepseek-harness:1.1.0 cat /opt/dsh/default-profile/package.json
```

在 Apple Silicon 上给 x86 服务器构建时明确指定架构：

```sh
docker buildx build --platform linux/amd64 --load -t yagnh1368/deepseek-harness:1.1.0 .
```

使用 Colima 时先启动对应环境，再使用相同 Docker context 完成构建、检查和导出。跨架构需要模拟器或对应原生构建节点。

## 发布到 Docker Hub

已有镜像版本不要随意覆盖。发布自己的版本时，将示例仓库、标签及部署配置中的 `DSH_IMAGE` 改为你有写权限的名称。默认版本同时出现在 Dockerfile、compose.yaml、dsh.sh、gateway/init.mjs、gateway/migrate.mjs 和 gateway/upgrade.mjs 中，发布前保持一致。

```sh
docker login
docker buildx build --platform linux/amd64,linux/arm64 \
  --tag yagnh1368/deepseek-harness:1.1.0 --push .
docker buildx imagetools inspect yagnh1368/deepseek-harness:1.1.0
```

检查清单同时包含 AMD64 和 ARM64。构建器不支持多架构导出时，使用 `docker buildx create --name dsh-builder --driver docker-container --use` 创建构建器，再运行 `docker buildx inspect --bootstrap`。

## 离线导入服务器

在能访问仓库的电脑上，为目标服务器拉取对应架构并导出：

```sh
docker pull --platform linux/amd64 yagnh1368/deepseek-harness:1.1.0
docker image save -o deepseek-harness-images.tar yagnh1368/deepseek-harness:1.1.0
scp deepseek-harness-images.tar compose.yaml deploy@SERVER_IP:~/
```

服务器上导入：

```sh
docker image load -i ~/deepseek-harness-images.tar
```

首次部署从 [README 第 3 步](./README.md)继续；已有服务按[升级步骤](./OPERATIONS.md)处理。运行程序和内置插件不需要联网安装，模型调用、插件在线更新及公网证书签发仍需要对应网络。

## 交付文件与安全边界

`deepseek-harness-deploy.tar.gz` 包含 Compose、可选管理脚本和文档；`deepseek-harness-remote.tar.gz` 还包含 Dockerfile、网关和插件初始化源码，用于构建。镜像归档由 `docker save` 单独生成，不在源码包中。

`.dockerignore` 只允许构建所需文件。账号数据库、模型密钥、工作区文件、证书私钥、本地 node_modules 和连接凭据不进入镜像。插件模板来自公开 npm 包，保留插件随包提供的许可证文件，不使用管理员现有 profile 作为模板。

镜像默认运行 `gateway`。入口支持 `workspace`、`init`、`recover` 和显式命令（如 `node ...`）。源码位于 `/opt/dsh/gateway`，默认插件模板位于 `/opt/dsh/default-profile`。持久数据位于独立挂载的 `/gateway-state` 与各用户的 `/home/node`，镜像更新不替代数据备份。

公开文档和代码示例使用 `example.com` 等示例域名，以及 RFC 5737 保留的文档地址（如 `203.0.113.10`）。实际服务器地址、SSH 登录信息和个人部署记录应保存在仓库之外。项目公开的 GitHub 仓库和 Docker Hub 镜像地址用于获取发行内容，保留为可直接使用的链接。
