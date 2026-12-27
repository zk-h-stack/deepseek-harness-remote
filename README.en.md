# DeepSeek Harness Remote

[中文](./README.md) | [English](./README.en.md)

Run DeepSeek Harness on a Linux server with one HTTPS address for all users. Each account has its own container, files, conversations, model settings, and plugin environment.

**Version 1.1.0 bundles the account portal, Our Free Model, and the file manager plugin in the image.** A new workspace initializes its plugins offline from the image on first launch. There is no need to mount gateway source code or install these plugins manually. Deploy Caddy separately.

Image: `yagnh1368/deepseek-harness:1.1.0`, supporting Linux AMD64 and ARM64.

## Architecture overview

The account gateway routes requests to each user's workspace based on their login session. Workspace containers, networks, and data volumes are separate for each user.

```mermaid
flowchart TB
    browser["Browsers<br/>User A / User B / administrator"]
    subgraph host["Linux server"]
        caddy["Separate Caddy deployment<br/>HTTPS entry point"]
        gateway["Account gateway container<br/>Login, accounts, session-based routing"]
        accounts[("Account data<br/>SQLite + gateway configuration")]
        engine["Docker Engine"]
        subgraph user_a["User A environment"]
            work_a["DSH workspace container<br/>OFM + file manager plugin"]
            data_a[("User A volume<br/>Files, sessions, personal settings")]
        end
        subgraph user_b["User B environment"]
            work_b["DSH workspace container<br/>OFM + file manager plugin"]
            data_b[("User B volume<br/>Files, sessions, personal settings")]
        end
    end
    models["External model providers / APIs"]
    browser -->|HTTPS| caddy
    caddy -->|HTTP / WebSocket| gateway
    gateway --> accounts
    gateway -->|User A requests| work_a
    gateway -->|User B requests| work_b
    gateway -.->|Docker socket management| engine
    engine -.->|Create, start, stop| work_a
    engine -.->|Create, start, stop| work_b
    work_a --> data_a
    work_b --> data_b
    work_a -->|Model requests| models
    work_b -->|Model requests| models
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

Solid arrows represent requests or data access; dashed arrows represent container management. The gateway and workspaces use the same `yagnh1368/deepseek-harness:1.1.0` image, running in `gateway` and `workspace` modes respectively. Caddy is a separate deployment. Only the gateway mounts the Docker socket.

See [Architecture](./ARCHITECTURE.en.md) for component responsibilities, login flow, ports, and persistence boundaries. For an existing installation, follow [Operations](./OPERATIONS.en.md) instead of initializing it again.

## Native mobile client (development preview)

The repository now includes a native React Native / Expo client and device-token APIs at `/_mobile/v1`. The client provides connection, login, conversation, file, and account screens without embedding the website in a WebView. See the [mobile guide](./mobile/README.en.md) for setup and UI previews.

The published `1.1.0` image does not include the new mobile API. Build the development gateway from current source. App development does not automatically modify existing deployments.

## 1. Prepare the server

Install Docker Engine, Docker Compose v2, and a separate Caddy 2 instance on the same Linux server. Check them after connecting over SSH:

```sh
docker info
docker compose version
caddy version
```

For a domain such as `dsh.example.com`, point its A record to the server's public IP and allow inbound TCP 80 and 443. An IP-only setup is also supported; see step 5.

Run the following commands on the server. Create the application directory and grant your current SSH user write access:

```sh
sudo install -d -o "$(id -u)" -g "$(id -g)" /usr/local/apps/deepseek-harness
cd /usr/local/apps/deepseek-harness
```

For an existing service, follow the [upgrade guide](./OPERATIONS.en.md). Do not initialize its account database again.

## 2. Pull the image and deployment configuration

```sh
docker pull yagnh1368/deepseek-harness:1.1.0
curl -fsSLo compose.yaml https://raw.githubusercontent.com/zk-h-stack/deepseek-harness-remote/main/compose.yaml
```

The image is public; Docker Hub login is not required to pull it. Either `Downloaded newer image` or `Image is up to date` indicates success. The Compose file starts the gateway; user workspace containers are created when users enter them.

If the server cannot reach Docker Hub, download the image on another computer and transfer it using `docker save` / `docker load`. See [Building and publishing](./BUILD.en.md).

## 3. Initialize the administrator

Create the persistent directory and record your host UID, GID, and Docker socket group:

```sh
mkdir -p state/gateway
printf 'DSH_UID=%s\nDSH_GID=%s\nDOCKER_GID=%s\n' \
  "$(id -u)" "$(id -g)" "$(stat -c %g /var/run/docker.sock)" > .env
chmod 600 .env
```

Replace the HTTPS address below with your domain. For an IP-only installation, use `https://YOUR_PUBLIC_IP`:

```sh
docker run --rm --network none \
  --user "$(id -u):$(id -g)" \
  -v "$PWD/state/gateway:/gateway-state" \
  yagnh1368/deepseek-harness:1.1.0 init https://dsh.example.com admin
```

Save the randomly generated password printed in the terminal. The credentials are also saved in `state/gateway/initial-login.txt`, readable only by the deployment user. The administrator must change the password on first login. Initialization refuses to overwrite existing accounts.

Account data lives in `state/gateway/`. User files live in separate Docker volumes. Neither is included in the public image.

## 4. Start the service

```sh
docker compose -f compose.yaml up -d
docker compose -f compose.yaml ps
docker compose -f compose.yaml logs --tail 30 gateway
```

The `dsh-account-gateway` container should be running, with `Account gateway ready on 8090` in its logs. The gateway is published only on `127.0.0.1:13090`; do not expose port 13090 to the internet.

## 5. Configure your separate Caddy deployment

Add one application site to your existing Caddy configuration, keeping any other sites.

With a domain:

```caddyfile
dsh.example.com {
  reverse_proxy 127.0.0.1:13090
}
```

With only an IP address:

```caddyfile
https://203.0.113.10 {
  tls internal
  reverse_proxy 127.0.0.1:13090
}
```

`203.0.113.10` is reserved for documentation; it is not a live service address. Replace the example domain or IP with your own. It must match the address used in step 3.

IP-only deployments use Caddy's internal CA. Install and trust that Caddy instance's root certificate on each client device to avoid browser trust errors. Distribute the root certificate through a trusted channel; do not distribute the CA private key. If an IP client does not send SNI and the TLS handshake fails, add `default_sni YOUR_IP` inside the main configuration's existing global options block. Do not add a second global block.

The following example uses Caddy's default main configuration, `/etc/caddy/Caddyfile`. Save the application site as `/etc/caddy/deepseek-harness.caddy` and add this import once, outside all site blocks:

```caddyfile
import /etc/caddy/deepseek-harness.caddy
```

Validate and reload:

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

If you use a custom configuration directory, update the systemd `ExecStart` and `ExecReload` settings so startup, validation, and reload use the same Caddyfile. If Caddy runs in Docker on Linux, `network_mode: host` allows `127.0.0.1:13090` to reach the host. In the default bridge network, that address refers to the Caddy container itself.

## 6. Sign in and start using the service

Open the HTTPS address from step 3. Sign in as `admin`, change the initial password, and enter your workspace.

The following plugins are included:

| Plugin | Version | Purpose |
|---|---|---|
| Our Free Model | 3.2.7 | Model provider configuration; users supply their own provider authorization |
| Better Workspace File Manager | 1.3.1 | Upload, download, preview, and manage files in the right-hand Workspace files panel |

Click **Account (账户)** in the bottom-right corner to edit your profile, change your password, or review and revoke device sessions. Administrators can also create, disable, and restore users, and generate one-time invitations or password reset links. Invitations let users choose their own credentials. All users sign in through the same address.

The account portal currently uses Chinese labels. Its main sections are **Personal settings (个人设置)**, **Login devices (登录设备)**, **User management (用户管理)**, and **Invitations and resets (邀请与重置)**.

The image does not include personal API keys or provider accounts. Complete the authorization required by your selected provider before making model requests. File uploads do not require model credentials.

Existing user settings and plugin versions are preserved. Initialization adds only missing bundled plugins; it does not re-enable an existing plugin that the user disabled. Uploaded files and previous HTML fixes stay in the original user volumes.

See [Operations](./OPERATIONS.en.md) for maintenance and upgrades, and [Building and publishing](./BUILD.en.md) to build or distribute your own image.
