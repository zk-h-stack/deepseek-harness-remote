# 架构说明

[中文](./ARCHITECTURE.md) | [English](./ARCHITECTURE.en.md)

本文对应 1.1.0 镜像集成版。[部署指南](./README.md)介绍如何启动服务，[维护指南](./OPERATIONS.md)介绍账户管理、升级与备份。

## 总体结构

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

实线表示 HTTP、WebSocket、模型调用或持久化数据访问，虚线表示 Docker 管理操作。图中用两个用户展示隔离关系；实际工作区数量随账号使用情况增加。每个用户网络连接自己的工作区和账户网关，用户工作区之间不直接共享网络或数据卷。

## 组件职责

| 组件 | 职责 | 部署和存储方式 |
|---|---|---|
| 浏览器 | 登录、聊天、文件管理及账户设置 | 所有用户使用同一站点地址 |
| Caddy | 终止 HTTPS，反向代理 HTTP 和 WebSocket | 独立部署在同一台 Linux 服务器，不包含在应用镜像内 |
| 账户网关 | 验证登录、管理用户与邀请、按会话转发请求 | 一个共享网关容器，`gateway` 模式 |
| 账户数据 | 保存账号、密码哈希、登录会话、邀请及内部配置 | 宿主机 `state/gateway` 挂载到网关 `/gateway-state` |
| Docker Engine | 按网关请求创建、启动、停止工作区 | 只有网关挂载 Docker socket |
| 用户工作区 | 运行 DSH、处理聊天与文件请求、调用模型渠道 | 每个用户一个容器，`workspace` 模式 |
| 用户数据卷 | 保存文件、DSH 会话、模型设置及个人插件配置 | 每个用户一个命名卷，挂载到自己的 `/home/node` |
| 外部模型渠道 | 按用户配置提供模型服务 | 由用户工作区发起连接，不经过账户网关转发 |

## 同一个镜像，多个独立容器

账户网关和用户工作区都使用 `yagnh1368/deepseek-harness:1.1.0`。镜像包含网关、工作区启动器、DSH 本体、OFM 3.2.7、文件管理插件 1.3.1、pnpm 和 Bun。不同启动模式决定容器承担的职责。

新安装的 `compose.yaml` 只启动共享网关。用户首次进入工作区时，网关通过 Docker API 创建该用户的容器、网络和命名卷；以后进入时复用原数据，必要时启动已有容器。由旧版迁移的部署会保留原管理员工作区的 Compose 定义和数据卷，迁移细节见维护指南。

工作区启动时从镜像模板离线初始化默认插件。用户自己的文件、账号授权、API Key 和设置写入个人卷，不写进公开镜像。已有 profile 保留用户选择的插件版本和禁用状态，仅补齐缺失的内置插件。

## 登录和访问流程

1. 浏览器通过 HTTPS 访问 Caddy，Caddy 把请求转发到账户网关。
2. 未登录用户跳转到 `/_account/login`；登录后浏览器获得网关的安全会话 Cookie。
3. `/_account/*` 由网关处理，提供个人设置、设备管理及管理员用户管理。管理员权限控制账户管理操作。
4. 对 DSH 页面、文件接口和 WebSocket 请求，网关从登录会话确定用户，检查对应工作区是否就绪，并通过内部桥接接口取得后端认证 Cookie。该 Cookie 由网关保管并注入上游请求，不交给浏览器。
5. 请求转发到该用户的 DSH 容器，文件和会话读写落在其个人卷中。模型调用由工作区使用该用户配置的渠道和授权发起。

账户数据库中的“登录会话”用于站点认证；用户卷中的“DSH 会话”指聊天和任务记录，两者是不同的数据。

## 网络与端口

| 连接 | 地址或端口 | 访问范围 |
|---|---|---|
| 浏览器 → Caddy | 站点 HTTPS，通常 TCP 443 | 对外入口；域名证书签发或重定向还可能需要 TCP 80 |
| Caddy → 网关 | 宿主机 `127.0.0.1:13090` → 网关 `8090` | 仅宿主机本地发布 |
| 网关 → DSH | 用户容器 `3080` | 用户私有 Docker 网络，承载 HTTP 和 WebSocket |
| 网关 → 内部桥接 | 用户容器 `3081` | 用户私有 Docker 网络，用于就绪检查和认证 Cookie 交换 |
| 网关 → Docker Engine | `/var/run/docker.sock` | 仅网关挂载，用于管理容器、网络和卷 |

用户工作区的 3080、3081 不发布到宿主机公网端口。Caddy 不需要为每个用户新增域名、端口或路由。独立 Caddy 若运行在 Docker 默认桥接网络中，容器自己的 `127.0.0.1` 不指向宿主机；README 提供 Linux host 网络方案。

## 持久化与隔离边界

| 数据 | 保存位置 | 归属 |
|---|---|---|
| 账号、密码哈希、网关登录会话和邀请 | `state/gateway/accounts.sqlite` | 共享账户网关 |
| 站点地址、工作区镜像及网关配置 | `state/gateway/config.json` | 共享账户网关 |
| 文件与默认工作区 | 用户卷内 `/home/node/workspace` | 对应用户 |
| DSH 会话、模型设置、插件和授权 | 用户卷内 `/home/node/.dsh` | 对应用户 |

新用户的初始工作区自动建立在 `/home/node/workspace/deepseek-harness/default-workspace`，原用户已经选择的工作区路径保持不变。新增用户卷按 UUID 命名为 `dsh-remote_home-UUID`；原管理员继续使用 `dsh-remote_home-admin`。

容器、网络和卷提供 Docker 层面的用户隔离，共享同一宿主机内核。只有网关具有 Docker 管理权限；这相当于主机管理权限，应保护网关、账户数据库和服务器登录账号。备份时需要分别保存账户数据和用户卷，单独保存镜像不能备份用户数据。

停用账号会撤销其登录并停止工作区，保留个人卷；恢复后可以重新进入。当前没有自动休眠和磁盘配额，资源限制与备份步骤见[维护指南](./OPERATIONS.md)。

## 实现入口

| 文件 | 对应功能 |
|---|---|
| [compose.yaml](./compose.yaml) | 共享网关、持久目录和 Docker socket 挂载 |
| [image/entrypoint.sh](./image/entrypoint.sh) | `gateway`、`workspace`、`init` 等启动模式 |
| [gateway/main.mjs](./gateway/main.mjs) | 账户 HTTP 接口、认证和 HTTP / WebSocket 转发 |
| [gateway/store.mjs](./gateway/store.mjs) | SQLite 账户、会话和邀请存储 |
| [gateway/docker.mjs](./gateway/docker.mjs) | 用户容器、私有网络和卷的生命周期 |
| [gateway/runtime.mjs](./gateway/runtime.mjs) | DSH 启动、就绪检测与内部认证桥接 |
| [image/bootstrap.mjs](./image/bootstrap.mjs) | 为个人 profile 初始化内置插件 |
