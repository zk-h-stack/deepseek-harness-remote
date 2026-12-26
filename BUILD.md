# DeepSeek Harness 镜像构建与发布指南

需要修改源码、自己打包镜像、上传 Docker Hub 或离线部署时使用本文。直接使用已发布镜像的用户，请按[新手部署指南](./README.md)操作。

本文中的构建机是你打包镜像的电脑，服务器是最终运行应用的 Linux 主机。两者都需要可用的 Docker，跨架构和双架构构建还需要 Buildx。

## 先区分三个文件包

| 文件 | 内容 | 如何使用 |
|---|---|---|
| `deepseek-harness-remote.tar.gz` | Dockerfile、应用源码、管理文件和文档 | `tar -xzf` 解压，用来构建镜像 |
| `deepseek-harness-deploy.tar.gz` | 管理脚本、gateway 账户中心源码和文档 | `tar -xzf` 解压，用来部署已准备好的镜像 |
| `deepseek-harness-images.tar` | `./dsh.sh save` 导出的 Docker 镜像 | `docker load` 导入目标 Docker 主机 |

下面每一节是一种操作路径，按目的选择。运行 `build` 后可直接部署或导出，运行 `--push` 后由服务器拉取已发布版本。

## 在当前架构上构建镜像

**在构建机上**打开完整源码包所在目录，执行以下命令。

```sh
tar -xzf deepseek-harness-remote.tar.gz
cd remote
chmod +x dsh.sh
docker info
./dsh.sh build
```

如果已经位于含 Dockerfile 的源码目录，从 `chmod` 开始即可。脚本默认执行的构建命令如下。

```sh
docker build -t yagnh1368/deepseek-harness:1.0.0 .
```

首次构建需要访问 Docker Hub 和 npm。构建会在本机使用上述名称保存镜像，不会自动上传。已经拉取过同名版本时，构建结果会替换本机这个标签指向的镜像。

检查结果。

```sh
docker image ls yagnh1368/deepseek-harness:1.0.0
docker run --rm --network none yagnh1368/deepseek-harness:1.0.0 \
  node -p 'process.arch + " " + require("/opt/dsh/node_modules/@deepseek-ai/dsh/package.json").version'
```

最后一条输出应类似 `arm64 0.3.0-rc.4` 或 `x64 0.3.0-rc.4`。在同一主机上部署时，继续新手指南的第 4 步即可，无需再拉取镜像。

## Mac 上构建 Linux AMD64 镜像

先在目标服务器执行 `uname -m`。`x86_64` 对应 `linux/amd64`，`aarch64` 或 `arm64` 对应 `linux/arm64`。Apple Silicon Mac 默认构建 ARM64，给 x86 服务器打包时应明确指定 AMD64。

**在构建机的源码目录执行**以下命令，用它替代上一节的 `./dsh.sh build`。

```sh
docker buildx inspect --bootstrap
docker buildx build --platform linux/amd64 --load \
  -t yagnh1368/deepseek-harness:1.0.0 .
docker image inspect yagnh1368/deepseek-harness:1.0.0 \
  --format '{{.Os}}/{{.Architecture}}'
```

最后应显示 `linux/amd64`。构建器的 Platforms 需要包含目标架构，跨架构构建需要对应模拟器或原生构建节点。`--load` 将构建结果放入本机镜像库，供后续导出使用。

如果使用本工作区之前创建的 Colima 环境，先执行以下命令。使用 Docker Desktop 的电脑无需这两条命令。

```sh
colima start -p dsh
export DOCKER_CONTEXT=colima-dsh
```

构建、检查和导出应使用相同 Docker 上下文。

## 将镜像打包并传到服务器

### 在构建机导出

先准备好符合服务器架构的镜像，可以使用前文的构建结果，也可以直接拉取已发布版本。下面是拉取 x86 版本后导出的示例。已有构建结果时跳过 `docker pull`。

**在构建机的 `remote` 目录执行**以下命令。将 SSH 账号 `deploy` 和 `SERVER_IP` 替换成自己的。

```sh
docker pull --platform linux/amd64 yagnh1368/deepseek-harness:1.0.0
./dsh.sh save
ls -lh deepseek-harness-images.tar
ssh deploy@SERVER_IP 'mkdir -p ~/dsh/remote'
scp deepseek-harness-images.tar deepseek-harness-deploy.tar.gz deploy@SERVER_IP:~/
```

导出命令等价于 `docker image save -o deepseek-harness-images.tar yagnh1368/deepseek-harness:1.0.0`。镜像归档可能包含本机已保存的多个架构。它不包含账号文件、用户数据卷或 Caddy。

### 在服务器导入并启动

**在服务器终端执行**以下命令。

```sh
mkdir -p ~/dsh
tar -xzf ~/deepseek-harness-deploy.tar.gz -C ~/dsh
cd ~/dsh/remote
mv ~/deepseek-harness-images.tar .
chmod +x dsh.sh
./dsh.sh load
docker image ls yagnh1368/deepseek-harness:1.0.0
```

`load` 等价于 `docker image load -i deepseek-harness-images.tar`。看到 `Loaded image` 并能在镜像列表中找到版本后，继续[新手指南](./README.md)的第 4 步创建用户，第 5 步接入独立 Caddy，第 6 步登录。

导入镜像可以省去下载应用，公网证书签发和云端模型调用仍需要联网。迁移已有用户还需按[维护指南](./OPERATIONS.md)单独备份和恢复账号文件及数据卷。

## 使用自己的镜像名称或版本

默认的 `dsh.sh`、`manage.mjs` 和 `gateway/migrate.mjs` 都使用 `yagnh1368/deepseek-harness:1.0.0`。

如果你要发布自己的修改，请选一个有写权限的仓库和未使用的版本号。例如 `yourname/deepseek-harness:1.0.1` 中，`yourname` 需要替换成自己的 Docker Hub 用户名或组织名，`1.0.1` 只是示例。

先在源码目录修改这三个文件中的镜像名称，使它们保持一致。

| 文件 | 修改的位置 |
|---|---|
| `dsh.sh` | 文件开头的 `image=...` |
| `manage.mjs` | 生成服务配置时的 `image: '...'` |
| `gateway/migrate.mjs` | 统一网关配置中的 `image: '...'` |

然后再构建或发布。当前管理脚本实际运行部署目录中的 `manage.mjs`，因此交付时需要同时提供配套的 `dsh.sh` 和 `manage.mjs`。1.0.0 已发布镜像内的旧管理文件不用于当前部署流程。

## 构建双架构镜像并发布到 Docker Hub

先在 Docker Hub 创建目标仓库。**在构建机的源码目录执行**以下命令，并将 `IMAGE` 的值换成与管理文件一致的名称。

```sh
IMAGE=yourname/deepseek-harness:1.0.1
docker login
docker buildx version
docker buildx inspect --bootstrap
docker buildx build --platform linux/amd64,linux/arm64 \
  --tag "$IMAGE" --push .
docker buildx imagetools inspect "$IMAGE"
```

看到推送完成后，检查清单同时包含 `linux/amd64` 和 `linux/arm64`。如果当前构建器不支持多平台导出，可创建专用构建器再重试。

```sh
docker buildx create --name dsh-builder --driver docker-container --use
docker buildx inspect --bootstrap
```

如果已有同名构建器，用 `docker buildx use dsh-builder` 选择它即可。跨架构构建仍需要相应模拟器或原生节点。

`--push` 直接上传到仓库，不保证生成可供 `./dsh.sh save` 使用的本地镜像。如果只发布一个架构，可在准备好上述 `IMAGE` 变量后执行 `docker build -t "$IMAGE" .` 和 `docker push "$IMAGE"`。

发布前确认版本号，避免覆盖已发布的 `1.0.0`。发布完成后，交付配套管理文件。**在服务器上**拉取实际发布的版本，进入应用目录后按新手流程创建用户或按维护指南升级。

```sh
docker pull yourname/deepseek-harness:1.0.1
```

私有仓库需先在服务器执行 `docker login`。源码修改和镜像构建都不会自动更新远程用户正在运行的服务。

## 构建内容与开发验证

Dockerfile 使用 Node.js 基础镜像和 `package-lock.json` 安装锁定依赖，复制应用文件，再以非 root 用户运行。`.dockerignore` 限制了构建内容，账号文件、聊天记录、模型密钥和本地 `node_modules` 不随镜像发布。Caddy 独立部署。

新增用户或修改密码无需重新构建镜像。修改应用源码后需要构建新版本，再按[维护指南](./OPERATIONS.md)更新服务。

开发验证需要 Node.js 26.14 和 Caddy 2。**在源码目录执行**以下命令。

```sh
npm ci
node smoke.mjs
```

Caddy 不在 PATH 时可以执行 `CADDY=/path/to/caddy node smoke.mjs`。测试使用临时主目录、回环端口 19390–19393 和 19443、本地证书和两个 DSH Web 进程，覆盖错误密码、正常登录、跨账号访问、WebSocket、退出和账号配置。它不验证外部 DNS、公网证书或真实模型调用。

## 统一账户中心的交付方式

账户中心代码在部署包的 `gateway/` 目录，通过只读挂载运行在现有 1.0.0 镜像的 Node.js 中。只拉取镜像不足以启用新版账户中心，必须同时上传配套部署包。更新 `gateway/` 代码后执行 `docker compose -f gateway.compose.json restart gateway`；若修改了后端 `runtime.mjs`，还需在任务结束后重启相应用户容器。账户中心代码不要求重新发布 1.0.0 镜像。

验证账户数据库与 HTTP 账号流程：

```sh
node --test gateway/*-test.mjs
```

原来的 `smoke.mjs` 测试针对旧版每用户登录服务；新版部署还应验证真实 Docker 用户容器、统一 Caddy 入口和 WebSocket。
