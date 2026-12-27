# DeepSeek Harness Remote

[中文](./README.md) | [English](./README.en.md)

在 Linux 服务器上运行 DeepSeek Harness，用户通过同一个 HTTPS 网址登录，每个账号拥有独立的文件、会话、模型设置和插件环境。

**1.1.0 已把账户中心、Our Free Model 和文件管理插件集成到镜像。** 新用户第一次进入工作区时会从镜像离线初始化插件，无需复制源码或再执行插件安装命令。Caddy 仍由你单独部署。

镜像：`yagnh1368/deepseek-harness:1.1.0`，支持 Linux AMD64 和 ARM64。

## 架构概览

所有用户通过同一个 HTTPS 地址访问，账户网关根据登录会话把请求转发到各自的工作区。每个用户的工作区容器、网络和数据卷独立。

```mermaid
flowchart TB
    browser["浏览器<br/>用户 A / 用户 B / 管理员"]
    subgraph host["Linux 服务器"]
        caddy["独立 Caddy<br/>HTTPS 入口"]
        gateway["账户网关容器<br/>登录、账户管理、按会话分流"]
        accounts[("账户数据<br/>SQLite + 网关配置")]
        engine["Docker Engine"]
        subgraph user_a["用户 A 的独立环境"]
            work_a["DSH 工作区容器<br/>OFM + 文件管理插件"]
            data_a[("用户 A 数据卷<br/>文件、会话、个人配置")]
        end
        subgraph user_b["用户 B 的独立环境"]
            work_b["DSH 工作区容器<br/>OFM + 文件管理插件"]
            data_b[("用户 B 数据卷<br/>文件、会话、个人配置")]
        end
    end
    models["外部模型渠道 / API"]
    browser -->|HTTPS| caddy
    caddy -->|HTTP / WebSocket| gateway
    gateway --> accounts
    gateway -->|用户 A 请求| work_a
    gateway -->|用户 B 请求| work_b
    gateway -.->|Docker socket 管理| engine
    engine -.->|创建、启动、停止| work_a
    engine -.->|创建、启动、停止| work_b
    work_a --> data_a
    work_b --> data_b
    work_a -->|模型调用| models
    work_b -->|模型调用| models
    classDef entry fill:#eaf2ff,stroke:#4277c2,color:#17365c
    classDef account fill:#f2edff,stroke:#8064b2,color:#38265a
    classDef userA fill:#eaf7f0,stroke:#478f6a,color:#214c35
    classDef userB fill:#fff4e5,stroke:#bd873c,color:#654719
    style host fill:#f8fafc,stroke:#cbd5e1
    style user_a fill:#f0fdf4,stroke:#86a88e
    style user_b fill:#fffbeb,stroke:#c3a56e
    class browser,caddy,models entry
    class gateway,accounts,engine account
    class work_a,data_a userA
    class work_b,data_b userB
```

实线表示请求转发或数据访问，虚线表示容器管理。账户网关和用户工作区使用同一个 `yagnh1368/deepseek-harness:1.1.0` 镜像，分别以 `gateway` 和 `workspace` 模式运行；Caddy 独立部署。只有账户网关挂载 Docker socket，用户工作区不挂载它。

组件职责、登录流程、端口和持久化边界见[架构说明](./ARCHITECTURE.md)。首次部署按下面步骤操作，已有服务升级请看[维护指南](./OPERATIONS.md)。

## 原生手机客户端（开发预览）

仓库现已包含 React Native / Expo 原生客户端，以及基于设备令牌的 `/_mobile/v1` 接口。客户端提供服务器连接、登录、对话、文件与账户页面，不使用 WebView 加载网页。启动步骤与界面预览见[手机客户端文档](./mobile/README.md)。

当前发布镜像 `1.1.0` 不含新增移动端 API，需构建当前源码中的开发网关。App 开发不会自动修改现有服务器。

## 1. 准备服务器

需要 Docker Engine、Docker Compose v2，以及同机独立部署的 Caddy 2。登录服务器后检查：

```sh
docker info
docker compose version
caddy version
```

准备域名（例如 `dsh.example.com`）并把 A 记录指向服务器 IP，开放 TCP 80、443。没有域名可以使用公网 IP，第 5 步有对应配置。

下面命令都在服务器终端执行。选择安装目录并让当前 SSH 用户可以写入：

```sh
sudo install -d -o "$(id -u)" -g "$(id -g)" /usr/local/apps/deepseek-harness
cd /usr/local/apps/deepseek-harness
```

已有服务升级请看[维护指南](./OPERATIONS.md)，不要重复初始化原来的账户数据库。

## 2. 拉取镜像和部署配置

```sh
docker pull yagnh1368/deepseek-harness:1.1.0
curl -fsSLo compose.yaml https://raw.githubusercontent.com/zk-h-stack/deepseek-harness-remote/main/compose.yaml
```

`docker pull` 下载公开镜像，无需 Docker Hub 登录。出现 `Downloaded newer image` 或 `Image is up to date` 即表示成功。`compose.yaml` 只描述网关容器，工作区容器在用户进入时自动创建。

服务器无法访问 Docker Hub 时，可以在其他电脑下载并通过 `docker save` / `docker load` 离线导入，具体见[镜像构建与发布](./BUILD.md)。

## 3. 初始化管理员

先创建持久目录，并生成运行所需的本机用户和 Docker socket 组配置：

```sh
mkdir -p state/gateway
printf 'DSH_UID=%s\nDSH_GID=%s\nDOCKER_GID=%s\n' \
  "$(id -u)" "$(id -g)" "$(stat -c %g /var/run/docker.sock)" > .env
chmod 600 .env
```

将下一条命令里的地址换成自己的域名；只有 IP 时填写 `https://服务器公网IP`：

```sh
docker run --rm --network none \
  --user "$(id -u):$(id -g)" \
  -v "$PWD/state/gateway:/gateway-state" \
  yagnh1368/deepseek-harness:1.1.0 init https://dsh.example.com admin
```

终端会输出管理员账号和随机初始密码，请保存。凭据也保存在仅部署用户可读的 `state/gateway/initial-login.txt` 中。首次登录必须更换密码。初始化命令会拒绝覆盖已有账号。

账号数据库保存在 `state/gateway/`，用户文件保存在各自的 Docker 数据卷中，均不会写进公开镜像。

## 4. 启动服务

```sh
docker compose -f compose.yaml up -d
docker compose -f compose.yaml ps
docker compose -f compose.yaml logs --tail 30 gateway
```

成功标志：`dsh-account-gateway` 显示运行中，日志出现 `Account gateway ready on 8090`。网关仅发布到服务器本机 `127.0.0.1:13090`，无需把 13090 开放到公网。

## 5. 配置你独立部署的 Caddy

在现有 Caddy 配置中添加一个应用站点，保留其他站点。

有域名：

```caddyfile
dsh.example.com {
  reverse_proxy 127.0.0.1:13090
}
```

只有 IP：

```caddyfile
https://203.0.113.10 {
  tls internal
  reverse_proxy 127.0.0.1:13090
}
```

`203.0.113.10` 是文档专用示例地址，不是可访问的服务地址。请把示例域名或 IP 换成你自己的实际地址，必须与第 3 步初始化的地址一致。

IP 模式使用 Caddy 内部 CA，每台访问设备需要信任这台 Caddy 的根证书，浏览器才不会提示证书不受信任。通过可信渠道分发根证书，不要分发 CA 私钥。如果 IP 客户端未发送 SNI 且 TLS 握手失败，可在主配置已有的全局块中加入 `default_sni 你的IP`，不要创建重复的全局块。

以下以 Caddy 默认主配置 `/etc/caddy/Caddyfile` 为例。可以把应用站点另存为 `/etc/caddy/deepseek-harness.caddy`，并在主配置的站点大括号之外添加一次：

```caddyfile
import /etc/caddy/deepseek-harness.caddy
```

验证并重载：

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

如果使用自定义配置目录，请同步调整 systemd 的 `ExecStart` 和 `ExecReload`，让启动、配置校验和重载使用同一份 Caddyfile。如果独立 Caddy 运行在 Docker 中，Linux 可使用 `network_mode: host`，让 `127.0.0.1:13090` 指向宿主机。

## 6. 登录和使用

打开第 3 步填写的 HTTPS 地址，使用 `admin` 和初始密码登录，先修改密码，再进入工作区。

默认包含两个插件：

| 插件 | 版本 | 用途 |
|---|---|---|
| Our Free Model | 3.2.7 | 模型渠道与配置入口，用户自行配置渠道授权 |
| Better Workspace File Manager | 1.3.1 | 右侧 Workspace files 中上传、下载、预览和管理文件 |

登录后点击右下角 **账户**，可以修改资料、密码、查看和撤销设备登录。管理员还可以新建用户、停用和恢复账号、生成一次性邀请和密码重置链接。推荐发邀请，让用户自己设置密码。所有用户使用同一个网址。

插件默认提供功能，镜像不附带个人 API Key 或渠道账号。按所选渠道完成授权，再测试模型调用。文件上传可以直接使用，不需要模型密钥。

原来已有的用户配置和插件版本会保留，仅补齐未安装的内置插件；用户自己禁用的已有插件不会被自动重新启用。个人工作区里的 HTML 修复和上传文件继续保存在原数据卷中。

更多操作见[维护指南](./OPERATIONS.md)，自己打包和上传镜像见[构建指南](./BUILD.md)。
