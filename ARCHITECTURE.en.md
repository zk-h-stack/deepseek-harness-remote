# Architecture

[中文](./ARCHITECTURE.md) | [English](./ARCHITECTURE.en.md)

This document describes the integrated 1.1.0 image. See [Deployment](./README.en.md) to start the service, and [Operations](./OPERATIONS.en.md) for account management, upgrades, and backups.

## Overview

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

Solid arrows represent HTTP, WebSocket, model requests, or persistent data access. Dashed arrows represent Docker management operations. Two users illustrate the separation; more workspaces can be created as accounts are used. Each user's network connects their workspace to the gateway. Workspaces do not directly share networks or user data volumes with one another.

## Component responsibilities

| Component | Responsibility | Deployment and storage |
|---|---|---|
| Browser | Login, conversations, file management, and account settings | One site address for all users |
| Caddy | Terminate HTTPS and reverse proxy HTTP and WebSocket | Deployed separately on the same Linux host; not part of the application image |
| Account gateway | Authenticate users, manage accounts and invitations, route by session | One shared container in `gateway` mode |
| Account data | Accounts, password hashes, login sessions, invitations, and internal configuration | Host `state/gateway` mounted at `/gateway-state` |
| Docker Engine | Create, start, and stop workspaces at the gateway's request | Only the gateway mounts the Docker socket |
| User workspace | Run DSH, handle conversations and files, call model providers | One container per user in `workspace` mode |
| User volume | Files, DSH conversations, model settings, and personal plugin configuration | One named volume per user, mounted at their own `/home/node` |
| External model providers | Provide model services according to user configuration | Called by the workspace, not proxied through the account gateway |

## One image, multiple containers

The gateway and workspaces use `yagnh1368/deepseek-harness:1.1.0`. The image contains the gateway, workspace launcher, DSH, OFM 3.2.7, file manager 1.3.1, pnpm, and Bun. The startup mode determines the container's role.

For new installations, `compose.yaml` starts only the shared gateway. On a user's first workspace launch, the gateway uses the Docker API to create that user's container, network, and named volume. Later visits reuse the same data and start the existing container when necessary. Migrated installations retain the original administrator workspace's Compose definition and volume; see Operations for the migration procedure.

At startup, a workspace initializes its default plugins offline from the image template. Personal files, provider authorizations, API keys, and settings go into the user's volume, not the public image. Existing profiles retain their chosen plugin versions and disabled state; only missing bundled plugins are added.

## Login and request flow

1. The browser connects to Caddy over HTTPS. Caddy forwards requests to the gateway.
2. Unauthenticated users are redirected to `/_account/login`. A successful login issues a secure gateway session cookie to the browser.
3. The gateway handles `/_account/*`, including personal settings, device sessions, and administrator account management. Administrator permissions control account management operations.
4. For DSH pages, file APIs, and WebSocket connections, the gateway identifies the user from their session, ensures the workspace is ready, and obtains a backend authentication cookie through the internal bridge. The gateway keeps that cookie server-side and injects it into upstream requests; it is not sent to the browser.
5. Requests reach the user's DSH container. Files and DSH conversations are stored in that user's volume. Model requests originate from the workspace using the user's provider configuration and authorization.

A **login session** in the account database authenticates access to the site. A **DSH session** in a user volume holds conversation and task records. These are separate types of data.

## Network and ports

| Connection | Address or port | Scope |
|---|---|---|
| Browser → Caddy | Site HTTPS, normally TCP 443 | Public entry point; domain certificate issuance or redirects may also require TCP 80 |
| Caddy → gateway | Host `127.0.0.1:13090` → container `8090` | Published on host loopback only |
| Gateway → DSH | Workspace container `3080` | Private per-user Docker network, carrying HTTP and WebSocket |
| Gateway → internal bridge | Workspace container `3081` | Private per-user Docker network, for readiness checks and backend cookie exchange |
| Gateway → Docker Engine | `/var/run/docker.sock` | Mounted only in the gateway to manage containers, networks, and volumes |

Workspace ports 3080 and 3081 are not published on the host's public interfaces. Caddy does not need a domain, port, or route for each user. If Caddy uses Docker's default bridge network, its `127.0.0.1` is not the host; the README describes the Linux host-network option.

## Persistence and isolation boundaries

| Data | Location | Owner |
|---|---|---|
| Accounts, password hashes, gateway login sessions, and invitations | `state/gateway/accounts.sqlite` | Shared account gateway |
| Site address, workspace image, and gateway configuration | `state/gateway/config.json` | Shared account gateway |
| Files and workspace directories | `/home/node/workspace` in the user volume | Individual user |
| DSH conversations, model settings, plugins, and authorizations | `/home/node/.dsh` in the user volume | Individual user |

A new user's initial workspace is created at `/home/node/workspace/deepseek-harness/default-workspace`. Existing users keep their selected workspace paths. New volumes are named `dsh-remote_home-UUID`; the original administrator retains `dsh-remote_home-admin`.

Containers, networks, and volumes provide Docker-level separation; containers share the host kernel. Only the gateway has Docker management access, which grants host-level administrative power. Protect the gateway, account database, and server login accounts. Back up account data and user volumes separately: saving an image does not back up user data.

Disabling an account revokes its logins and stops its workspace while keeping its volume. Restoring the account lets the user enter again. Automatic idle shutdown and disk quotas are not implemented. See [Operations](./OPERATIONS.en.md) for resource limits and backups.

## Implementation map

| File | Function |
|---|---|
| [compose.yaml](./compose.yaml) | Shared gateway, persistent directory, and Docker socket mount |
| [image/entrypoint.sh](./image/entrypoint.sh) | Startup modes such as `gateway`, `workspace`, and `init` |
| [gateway/main.mjs](./gateway/main.mjs) | Account HTTP APIs, authentication, HTTP and WebSocket proxy |
| [gateway/store.mjs](./gateway/store.mjs) | SQLite account, session, and invitation storage |
| [gateway/docker.mjs](./gateway/docker.mjs) | User container, private network, and volume lifecycle |
| [gateway/runtime.mjs](./gateway/runtime.mjs) | DSH startup, readiness checks, and internal authentication bridge |
| [image/bootstrap.mjs](./image/bootstrap.mjs) | Initialize bundled plugins in a user's profile |
