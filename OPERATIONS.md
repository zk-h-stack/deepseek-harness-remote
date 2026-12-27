# 日常维护和升级

[中文](./OPERATIONS.md) | [English](./OPERATIONS.en.md)

首次部署见[部署指南](./README.md)，请求分流和存储隔离见[架构说明](./ARCHITECTURE.md)。

## 示例约定

本文使用以下通用示例，请按自己的部署替换：

| 配置项 | 示例 |
|---|---|
| 公共访问地址 | `https://dsh.example.com` |
| 只有 IP 的访问地址 | `https://203.0.113.10`，文档专用示例地址 |
| 应用安装目录 | `/usr/local/apps/deepseek-harness` |
| Caddy 主配置 | `/etc/caddy/Caddyfile` |

`admin` 是初始化命令中的示例管理员名，以实际创建的账号为准。新安装的初始凭据保存在 `state/gateway/initial-login.txt`；旧版部署可能使用 `state/initial-login.txt`。修改密码后，初始凭据记录不会自动更新。真实地址、账号凭据、部署记录和 `state/` 不应加入公开仓库或部署包。

## 网页管理

登录后点击右下角“账户”。普通用户可以修改名称和密码、退出其他设备；管理员可以创建、编辑、停用和恢复账号、生成邀请与重置链接。

邀请仅使用一次，可选 1、3、7 天。密码重置链接有效期 1 小时。停用会退出用户登录并停止其工作区，保留文件，恢复后可重新进入。修改密码会退出其他设备，不重启工作区。普通会话为 12 小时，勾选记住登录为 7 天。

两个内置插件自动初始化到用户自己的 profile，默认无需 `./dsh.sh files USER`。每个用户仍可在原生 Plugins 页面独立管理插件。镜像升级保留已安装版本和禁用状态，只补齐缺失插件。已有 profile 修改前会留下 `package.json.before-bundled-1.1.0` 备份，个人补丁和配置不覆盖。

## 启动、日志和恢复密码

新安装使用 `compose.yaml`：

```sh
cd /usr/local/apps/deepseek-harness
docker compose -f compose.yaml up -d
docker compose -f compose.yaml logs --tail 100 gateway
docker compose -f compose.yaml exec -T gateway node /opt/dsh/gateway/cli.mjs list
```

由旧版升级的服务器保留 `gateway.compose.json` 与 `compose.json`，以上网关命令改用 `-f gateway.compose.json`，也可使用配套 `./dsh.sh up` 和 `./dsh.sh users`。

管理员忘记密码时，新安装执行：

```sh
docker compose -f compose.yaml exec -T gateway node /opt/dsh/gateway/cli.mjs recover admin
```

旧版升级服务器可以执行 `./dsh.sh recover admin`。它生成临时密码、启用账号并恢复管理员角色，撤销旧登录，首次登录必须修改密码。

## 从统一账户中心 1.0.0 升级到 1.1.0

先等待运行任务结束。**保留现有 state、Compose 配置、用户卷和独立 Caddy 配置**。不要使用首次部署的 `init` 命令。

拉取镜像并停止旧网关，让数据库备份一致：

```sh
cd /usr/local/apps/deepseek-harness
docker pull yagnh1368/deepseek-harness:1.1.0
docker compose -f gateway.compose.json stop gateway
```

用新镜像自带工具升级配置。它会先备份账号数据库和原配置，然后移除旧源码挂载，改为运行镜像内的代码：

```sh
docker run --rm --network none \
  --user "$(id -u):$(id -g)" \
  -v "$PWD:/config" \
  yagnh1368/deepseek-harness:1.1.0 node /opt/dsh/gateway/upgrade.mjs
```

验证和启动，原管理员容器会重建，原卷继续使用：

```sh
docker compose -f compose.json config --quiet
docker compose -f gateway.compose.json config --quiet
docker compose -f compose.json up -d --no-build
docker compose -f gateway.compose.json up -d --no-build
```

统一入口和端口保持原值，无需修改 Caddy。新版账户中心源码已在镜像内，服务器旧 `gateway/` 文件夹可以保留，但不再挂载运行。

网页创建的动态用户：正在运行的旧工作区继续运行；等待任务结束后，在账户中心停用再恢复该用户。下次进入时自动用新镜像重建容器，保留其原存储卷。新容器启动失败会恢复旧容器名称；原卷不删除。不同版本的已有插件继续保留。

若仍使用旧的逐用户登录模式，完整源码中 `gateway/migrate.mjs` 提供迁移工具，需先备份，再通过 `./dsh.sh gateway-init` 暂存迁移配置，校验 `compose.next.json`、`gateway.compose.json`、`dsh.next.caddy` 后再替换原配置、启动服务并更新独立 Caddy。不要在已有账户数据库上重复执行。

## 数据、权限与资源

| 数据 | 位置 |
|---|---|
| 账号、密码哈希、邀请和会话 | `state/gateway/accounts.sqlite` |
| 公共地址、镜像和内部配置 | `state/gateway/config.json` |
| 原 admin 的文件、会话和插件 | `dsh-remote_home-admin` 卷 |
| 网页创建用户的数据 | `dsh-remote_home-UUID` 卷 |
| 默认工作区 | 用户容器 `/home/node/workspace` |
| 用户 profile 与模型配置 | 用户容器 `/home/node/.dsh` |

只有账户网关挂载 Docker socket，以管理用户容器，这赋予网关主机管理权限；用户工作区没有该挂载。保护服务器账号和数据库。网关代码来自镜像，无需给用户容器挂载服务器源码目录。

新用户容器默认最多 512 MiB、1 CPU、256 进程；网关最多 256 MiB。旧管理员保留原资源设置。没有自动休眠和磁盘配额，默认用量只统计 workspace。服务器资源有限，需控制同时运行人数并关注磁盘。

## 备份与回退

备份账户数据库前先停止网关。保存整个 `state/`、Compose 配置、`.env`、独立 Caddy 配置及每个用户卷。复制数据库时一并保存 WAL/SHM 文件（若存在），或停机后复制整个 `state/gateway`。备份用户卷前等待任务结束并停止对应容器。

升级工具的配置和数据库备份在 `backups/image-1.1.0-时间戳/`。用户卷需要单独备份，配置备份不包含聊天文件。**不要运行 `docker compose down -v`**。

回退时停止网关与已升级的工作区，恢复备份的 Compose 和账户配置，重新启动旧版本。原服务器的旧源码目录应在确认升级稳定前保留，以便旧镜像恢复挂载。回退数据库前保留现有数据库副本，避免丢失升级后新增的账号、密码和会话变更。
