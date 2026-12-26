# 日常维护与旧版迁移

## 当前服务器

已部署目录为 `/usr/local/apps/deepseek-harness`，统一入口为 `https://39.98.47.217/`，账户中心为 `https://39.98.47.217/_account/settings`。独立 Caddy 主配置位于 `/usr/local/soft/caddy/Caddyfile`，导入 `deepseek-harness.caddy`。IP 模式使用 Caddy 内部 CA。

管理员用户名为 `admin`，密码保留原值。初始凭据只保存在受限文件 `state/initial-login.txt`，请妥善保管，不要加入部署包或公开仓库。

## 网页管理账号

登录工作区，点击右下角“账户”。管理员可以创建用户、生成邀请、调整角色、停用和恢复用户；普通用户可以修改显示名称、密码和撤销设备登录。

邀请仅可使用一次，可选 1、3、7 天有效。重置密码链接有效期为 1 小时。链接只在生成时展示，请通过可信渠道发送给对应用户。系统没有公开注册或邮件发送服务。

停用会立即撤销登录并停止该用户容器，保留数据。恢复后，用户重新进入时启动工作区。至少保留一个启用的管理员。不提供网页删除用户或存储卷的功能。

修改密码会退出其他设备，当前登录保留，工作区无需重启。账号名不随显示名称变化，从而保持文件归属稳定。

## 启动、日志与应急恢复

```sh
cd /usr/local/apps/deepseek-harness
./dsh.sh up
./dsh.sh users
docker compose -f gateway.compose.json logs --tail 100 gateway
docker logs --tail 100 dsh-remote-dsh-admin-1
```

`up` 启动网关并检查已启用的旧版用户容器；新用户工作区在首次进入时自动创建。不应通过旧版 `add/reset/render` 修改账户。脚本会阻止这些操作，以免覆盖统一账户配置。

所有管理员都无法登录时，服务器管理员可以执行：

```sh
./dsh.sh recover admin
```

这会启用该账号、恢复管理员角色并输出随机临时密码，同时撤销原有登录。首次登录需要设置自己的密码。拥有服务器 Docker 权限的人可以访问服务数据，请限制服务器账号权限。

## 在网页上传和管理文件

原管理员已安装 `dsh-better-workspace-file-manager@1.3.1`，在聊天右侧 **Workspace files / 工作区文件** 中上传、下载、预览、编辑、创建目录、移动和删除文件。

其他用户先登录并进入自己的工作区，再由服务器管理员安装：

```sh
./dsh.sh files 用户名
```

命令会在对应用户的持久目录安装 pnpm 与插件，并重启该用户容器，因此应在没有运行任务时执行。插件按用户独立安装。模型、OFM 和其他插件也在每个用户自己的环境配置。原管理员已有 OFM 与文件插件保持不变。

## 数据和资源

网关配置位于 `state/gateway/config.json`，账号、密码哈希、邀请与会话位于 `state/gateway/accounts.sqlite`。配置含内部桥接密钥，保持该目录仅部署用户可读，不要公开。

原管理员保留 `dsh-remote_home-admin` 卷。新增用户按 UUID 创建独立的 `dsh-remote_home-UUID` 卷、网络和 `dsh-user-UUID` 容器。`/home/node/workspace` 保存默认工作区，`/home/node/.dsh` 保存模型设置、插件和会话。容器不应挂载其他用户的卷。

网关拥有 Docker socket，用于创建、启动和停止用户容器，**只有网关挂载 socket**。这相当于授予网关主机管理权限，维护时务必保护源文件和账户数据库。用户工作区没有该挂载。网关代码从 `gateway/` 只读挂载，修改后重启网关才会生效。

新用户容器默认上限 512 MiB 内存、1 CPU、256 进程，网关上限 256 MiB；旧用户保留原资源限制。容器运行后不会自动休眠，停用账号会停止其工作区。没有实现磁盘配额，账户中心用量仅统计默认 workspace，不包含插件和其他目录。小内存服务器需控制同时运行的用户数量。

## 备份

需要备份：`compose.json`、`gateway.compose.json`、`dsh.sh`、`gateway/`、整个 `state/`、Caddy 配置和用户卷。镜像文件不是用户数据备份。

备份 SQLite 前短暂停止网关，避免直接复制活动数据库造成不一致；备份用户卷前等待任务结束并停止对应用户容器。备份数据库时一起保留 `accounts.sqlite-wal`、`accounts.sqlite-shm`（如果存在），或停机后复制整个 `state/gateway` 目录。备份完成后启动原来启用的容器及网关。

恢复时保持部署绝对路径与 `config.json` 中的 `hostRoot` 一致，保留卷名、容器名、网络名和源文件挂载。不要运行 `docker compose down -v`，它可能删除用户数据。普通 `docker compose down` 也会影响网关连接的网络，不适合直接套用于迁移后的双 Compose 项目。

## 从旧版每用户入口迁移

已有统一账户中心的服务器不需要再次迁移。首次迁移时先保存旧应用配置、`state/`、用户卷及 Caddy 站点文件，再将新版部署包里的脚本与 `gateway/` 放进原目录。不要覆盖旧 `state` 或现有卷。

```sh
./dsh.sh gateway-init
docker compose -f compose.next.json config --quiet
docker compose -f gateway.compose.json config --quiet
caddy validate --config dsh.next.caddy --adapter caddyfile
```

确认校验通过后应用：

```sh
cp compose.next.json compose.json
cp dsh.next.caddy dsh.caddy
docker compose -f compose.json up -d --no-build
./dsh.sh up
```

将新的 `dsh.caddy` 安装到独立 Caddy 的应用站点文件，验证主配置再 reload，步骤见 README。迁移会重启旧应用容器，安排在无运行任务时操作。原有启用用户保留密码、卷、插件和会话；`admin`（若不存在则首个启用用户）成为管理员。原停用账号导入为停用状态并保留旧卷名，恢复后需要管理员发重置密码链接。

迁移后所有人使用原配置中的基础域名或 IP 访问，原先的用户子域名不再作为独立入口。首次统一登录会清除本浏览器的 localStorage/sessionStorage 中旧界面缓存，服务器文件保留。

当前服务器迁移前的配置备份路径记录在 `state/gateway-backup-path.txt`。若回滚，先停止网关，用备份恢复旧 `compose.json`、脚本和 Caddy 应用站点文件，再启动旧 Compose 并验证重载 Caddy。保留新账户数据库和新用户卷，避免丢失迁移后产生的数据；旧账号文件不会自动包含迁移后新增或修改的账户。
