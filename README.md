# DeepSeek Harness 部署与使用

部署后，所有人打开同一个 HTTPS 地址，用自己的账号登录。每个用户拥有独立的容器、会话、模型设置和存储卷。管理员通过网页创建用户或发邀请链接，普通用户可以自行修改密码。

应用镜像为 `yagnh1368/deepseek-harness:1.0.0`，**不包含 Caddy**。下面使用你单独安装在同一台 Linux 服务器上的 Caddy。网关直接使用这个镜像运行，无需额外下载网关镜像。

## 1. 准备服务器

需要 Docker Engine、Docker Compose v2 和独立的 Caddy 2。登录服务器后检查：

```sh
docker info
docker compose version
caddy version
```

准备一个域名，例如 `dsh.example.com`，将其 A 记录指向服务器公网 IP，并开放 TCP 80、443。没有域名也可以使用公网 IP，证书配置见第 5 步。

以下命令均在服务器上执行。示例安装目录为 `/usr/local/apps/deepseek-harness`，当前登录用户需要有该目录的写权限和 Docker 使用权限。

## 2. 上传并解压部署包

在你自己的电脑上上传下载好的文件包，将 `deploy`、`SERVER_IP` 换成实际值：

```sh
scp deepseek-harness-deploy.tar.gz deploy@SERVER_IP:~/
```

回到服务器终端，解压并将文件放进应用目录：

```sh
mkdir -p ~/dsh-unpack
tar -xzf ~/deepseek-harness-deploy.tar.gz -C ~/dsh-unpack
sudo mkdir -p /usr/local/apps/deepseek-harness
sudo cp -R ~/dsh-unpack/remote/. /usr/local/apps/deepseek-harness/
sudo chown -R "$(id -u):$(id -g)" /usr/local/apps/deepseek-harness
cd /usr/local/apps/deepseek-harness
chmod +x dsh.sh
```

后续重新 SSH 登录后，先执行 `cd /usr/local/apps/deepseek-harness`。已有旧部署时请按[维护指南的迁移步骤](./OPERATIONS.md)操作，保留原来的数据与配置。

## 3. 拉取 Docker 镜像

```sh
docker pull yagnh1368/deepseek-harness:1.0.0
```

这条命令从 Docker Hub 下载镜像，公开仓库无需登录。出现 `Downloaded newer image` 或 `Image is up to date` 都表示成功。无法访问 Docker Hub 时，参照[构建与离线部署说明](./BUILD.md)。

## 4. 初始化管理员并启动

将下面命令的 `dsh.example.com` 换成你的域名；没有域名时，直接换成服务器公网 IP，例如 `39.98.47.217`。

```sh
./dsh.sh add admin dsh.example.com
./dsh.sh gateway-init
```

第一条命令生成管理员初始密码，请立即保存。它可能显示旧模式的 `admin.` 子域名；完成下一步切换后，统一使用你填写的域名，不需要 `admin.` 前缀。`add` 只在首次初始化时使用，以后在网页管理用户。

第二条命令生成统一账户中心的数据库和待应用配置。接着执行：

```sh
cp compose.next.json compose.json
cp dsh.next.caddy dsh.caddy
docker compose -f compose.json up -d --no-build
./dsh.sh up
docker compose -f gateway.compose.json ps
```

`dsh-account-gateway` 应显示运行中。此时应用只监听本机，下一步通过 Caddy 开放 HTTPS。网关使用 `127.0.0.1:13090`，不要把这个端口公开到互联网。

## 5. 让独立 Caddy 转发请求

`dsh.caddy` 已经生成完整的站点配置。假设你的 Caddy 主配置为 `/etc/caddy/Caddyfile`：

```sh
sudo install -m 0644 dsh.caddy /etc/caddy/dsh.caddy
```

编辑 `/etc/caddy/Caddyfile`，在所有站点大括号外加一行，只添加一次：

```caddyfile
import /etc/caddy/dsh.caddy
```

验证并重载：

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

如果你的主配置位于 `/usr/local/soft/caddy/Caddyfile`，请按实际位置复制和导入站点文件，验证命令也使用这个路径，并确认 systemd 的 Caddy 服务加载的正是该主配置。不要覆盖已有的其他站点。

有域名时，生成的配置类似：

```caddyfile
https://dsh.example.com {
  reverse_proxy 127.0.0.1:13090
}
```

只有 IP 时，生成的配置带 `tls internal`：

```caddyfile
https://39.98.47.217 {
  tls internal
  reverse_proxy 127.0.0.1:13090
}
```

IP 模式使用 Caddy 内部 CA，**每台访问设备需要信任这台 Caddy 的根证书**，浏览器才不会提示证书不受信任。通过可信渠道分发根证书，不要分发 CA 私钥。旧版 Caddy 遇到 IP 客户端无 SNI 握手失败时，可在主配置已有的全局块中加入 `default_sni 39.98.47.217`，不要创建重复全局块。使用公网域名时通常无需手动安装根证书。

如果独立 Caddy 运行在 Docker 容器里，可在 Linux 使用 `network_mode: host`，使上述 `127.0.0.1:13090` 指向宿主机；默认桥接模式中它指向 Caddy 容器自身。

## 6. 登录和邀请其他人

浏览器打开 `https://dsh.example.com/`，IP 模式则打开 `https://服务器IP/`。使用 `admin` 和第 4 步保存的密码登录。

进入工作区后，点击右下角 **账户**：

- **个人设置**：修改显示名称和密码，查看工作区文件用量。
- **登录设备**：查看当前及其他登录，退出指定设备或其他所有设备。
- **用户管理**：管理员新建、编辑、停用和恢复用户，生成密码重置链接。
- **邀请与重置**：生成一次性邀请，用户自行设置账号密码。所有人使用同一个网址登录。

推荐使用邀请链接。管理员直接创建用户时，用户首次登录必须更换初始密码。普通登录有效期为 12 小时，勾选“记住登录”为 7 天。忘记密码时向管理员索取一次性重置链接，链接有效期为 1 小时。

在 DSH 原来的设置中配置模型和 API Key。镜像不附带可用模型密钥。每个用户的模型与插件需要在自己的环境配置。

需要网页文件上传和管理时，查看[维护指南](./OPERATIONS.md)。需要自己构建、发布镜像时，查看[镜像构建说明](./BUILD.md)。
