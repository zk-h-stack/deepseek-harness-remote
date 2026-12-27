# Operations and upgrades

[中文](./OPERATIONS.md) | [English](./OPERATIONS.en.md)

See [Deployment](./README.en.md) for a new installation and [Architecture](./ARCHITECTURE.en.md) for routing, isolation, and storage boundaries.

## Example conventions

Replace the following generic examples with your own deployment settings:

| Setting | Example |
|---|---|
| Public address | `https://dsh.example.com` |
| IP-only address | `https://203.0.113.10`, reserved for documentation |
| Application directory | `/usr/local/apps/deepseek-harness` |
| Main Caddy configuration | `/etc/caddy/Caddyfile` |

`admin` is the example administrator name in the initialization command; use the account you actually created. A new installation saves initial credentials in `state/gateway/initial-login.txt`; older deployments may use `state/initial-login.txt`. These records are not updated when the password changes. Do not include real deployment addresses, credentials, deployment records, or `state/` in a public repository or deployment archive.

## Manage accounts in the browser

After signing in, click **Account (账户)** in the bottom-right corner. Users can change their display name and password and revoke device sessions. Administrators can create, edit, disable, and restore accounts and generate invitations or password reset links.

Invitations are single-use and can expire after 1, 3, or 7 days. Password reset links expire after 1 hour. Disabling an account revokes its sessions and stops its workspace while preserving its files. Restoring it allows the user to enter again. Changing a password revokes other device sessions without restarting the workspace. A regular login lasts 12 hours; selecting “remember me” extends it to 7 days.

Both bundled plugins initialize automatically in the user's own profile. Normally, `./dsh.sh files USER` is no longer needed. Users can still manage plugins independently through DSH's native Plugins page. An image upgrade preserves installed versions and disabled state and adds only missing bundled plugins. Before modifying an existing profile manifest, initialization saves `package.json.before-bundled-1.1.0`. Personal patches and settings are not overwritten.

## Start the gateway, inspect logs, and recover an administrator

New installations use `compose.yaml`:

```sh
cd /usr/local/apps/deepseek-harness
docker compose -f compose.yaml up -d
docker compose -f compose.yaml logs --tail 100 gateway
docker compose -f compose.yaml exec -T gateway node /opt/dsh/gateway/cli.mjs list
```

Migrated installations retain `gateway.compose.json` and `compose.json`. Use `-f gateway.compose.json` for the gateway commands above. The supplied `./dsh.sh up` and `./dsh.sh users` helpers also support those installations.

To recover an administrator on a new installation:

```sh
docker compose -f compose.yaml exec -T gateway node /opt/dsh/gateway/cli.mjs recover admin
```

On a migrated server, you can use `./dsh.sh recover admin`. Recovery generates a temporary password, enables the account, restores its administrator role, and revokes its old login sessions. The user must change the password on first login.

## Upgrade the unified account gateway from 1.0.0 to 1.1.0

Wait for active tasks to finish. **Keep the existing state, Compose files, user volumes, and separate Caddy configuration.** Do not run the first-time `init` command.

Pull the image and stop the old gateway so its database can be backed up consistently:

```sh
cd /usr/local/apps/deepseek-harness
docker pull yagnh1368/deepseek-harness:1.1.0
docker compose -f gateway.compose.json stop gateway
```

Run the upgrade tool included in the new image. It backs up account data and configuration, removes the old gateway source mounts, and switches the configuration to image-bundled code:

```sh
docker run --rm --network none \
  --user "$(id -u):$(id -g)" \
  -v "$PWD:/config" \
  yagnh1368/deepseek-harness:1.1.0 node /opt/dsh/gateway/upgrade.mjs
```

Validate and start the services. The original administrator container is recreated using its existing volume:

```sh
docker compose -f compose.json config --quiet
docker compose -f gateway.compose.json config --quiet
docker compose -f compose.json up -d --no-build
docker compose -f gateway.compose.json up -d --no-build
```

The public address and gateway port stay the same; no Caddy change is required. The old server-side `gateway/` directory may remain, but is no longer mounted into the new containers.

For dynamically created user workspaces, a running old container continues running. After its tasks finish, disable and restore that user in the account portal. On the next launch, the gateway recreates the stopped container with the new image and the same user volume. If the new container cannot start, the old container name is restored; the original volume is not deleted. Existing plugin versions are preserved.

If you still use the older per-user login deployment, the full source includes `gateway/migrate.mjs`. Back up first, then use `./dsh.sh gateway-init` to stage migration files. Validate `compose.next.json`, `gateway.compose.json`, and `dsh.next.caddy` before replacing configuration, starting services, and updating the separate Caddy site. Do not rerun migration on an existing account database.

## Data, permissions, and resources

| Data | Location |
|---|---|
| Accounts, password hashes, invitations, and login sessions | `state/gateway/accounts.sqlite` |
| Public address, image, and gateway configuration | `state/gateway/config.json` |
| Original administrator's files, conversations, and plugins | `dsh-remote_home-admin` volume |
| Data for users created through the portal | `dsh-remote_home-UUID` volume |
| Workspace directories | `/home/node/workspace` in the user's container |
| User profiles and model settings | `/home/node/.dsh` in the user's container |

Only the account gateway mounts the Docker socket. It needs that access to manage workspaces, and this grants host-level administrative power. User workspaces do not mount the socket. Protect server accounts and the account database. Gateway code comes from the image; user containers do not need a server source-code mount.

New workspace containers are limited to 512 MiB of memory, 1 CPU, and 256 processes. The gateway is limited to 256 MiB. The original administrator retains its previous resource settings. Automatic idle shutdown and disk quotas are not implemented. The account portal's storage figure counts the default workspace directory tree only. Monitor disk space and limit concurrent users according to server capacity.

## Backups and rollback

Stop the gateway before backing up its database. Save the entire `state/` directory, Compose files, `.env`, the separate Caddy configuration, and every user's volume. If SQLite WAL or SHM files exist, keep them with the database, or copy the whole `state/gateway` directory after shutdown. Wait for tasks to finish and stop the relevant workspace before backing up its volume.

The upgrade tool stores configuration and account database backups under `backups/image-1.1.0-TIMESTAMP/`. User volumes need separate backups; configuration backups do not include conversation files. **Do not run `docker compose down -v`.**

To roll back, stop the gateway and upgraded workspaces, restore the saved Compose and account configuration, and restart the previous version. Keep the old server-side source directory until the upgrade is stable, because the old image may need its source mounts restored. Preserve a copy of the current account database before restoring an older backup, so accounts, passwords, and sessions changed after the upgrade are not silently lost.
