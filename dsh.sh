#!/bin/sh
set -eu
cd "$(dirname "$0")"
image=${DSH_IMAGE:-yagnh1368/deepseek-harness:1.1.0}
gateway_compose=compose.yaml
if [ -f gateway.compose.json ]; then gateway_compose=gateway.compose.json; fi
gateway_cli() {
    docker compose -f "$gateway_compose" exec -T gateway node /opt/dsh/gateway/cli.mjs "$@"
}
if [ -f state/gateway/accounts.sqlite ]; then
    case "${1:-}" in
      add|reset|disable|restore|render)
        echo "已启用统一账户中心，请在网页右下角‘账户’管理。管理员无法登录时使用 ./dsh.sh recover admin" >&2
        exit 2 ;;
      up)
        docker compose -f "$gateway_compose" up -d --no-build
        gateway_cli start-legacy
        exit ;;
      recover)
        gateway_cli recover "${2:-admin}"
        exit ;;
      users)
        gateway_cli list
        exit ;;
      files)
        echo "1.1.0 已内置文件管理插件；用户进入工作区时会自动初始化。"
        exit ;;
    esac
fi
case "${1:-}" in
  init)
    site=${2:?请指定 HTTPS 地址，例如 ./dsh.sh init https://dsh.example.com}
    mkdir -p state/gateway
    docker run --rm --network none --user "$(id -u):$(id -g)" \
      --mount "type=bind,src=$PWD/state/gateway,dst=/gateway-state" \
      "$image" init "$site" "${3:-admin}"
    if [ ! -f .env ]; then
      printf 'DSH_UID=%s\nDSH_GID=%s\nDOCKER_GID=%s\n' "$(id -u)" "$(id -g)" "$(stat -c %g /var/run/docker.sock)" > .env
      chmod 600 .env
    fi
    ;;
  gateway-init)
    docker_gid=$(stat -c %g /var/run/docker.sock)
    docker run --rm --network none --user "$(id -u):$(id -g)" \
      --mount "type=bind,src=$PWD,dst=/config" -e DSH_CONFIG_DIR=/config \
      "$image" node /opt/dsh/gateway/migrate.mjs "$PWD" "$docker_gid"
    echo "迁移配置已暂存，请按 OPERATIONS.md 中的迁移步骤验证并切换。"
    ;;
  build)
    docker build -t "$image" .
    ;;
  add|reset|disable|restore|render)
    test -f manage.mjs || { echo "缺少同目录的 manage.mjs" >&2; exit 1; }
    docker run --rm --network none --user "$(id -u):$(id -g)" \
      --mount "type=bind,src=$PWD,dst=/config" -e DSH_CONFIG_DIR=/config \
      "$image" node /config/manage.mjs "$@"
    ;;
  up)
    docker compose -f compose.json config --quiet
    services=$(docker compose -f compose.json config --services)
    if printf '%s\n' "$services" | grep -qx caddy; then
      echo "检测到旧配置，请先运行 ./dsh.sh render" >&2
      exit 1
    fi
    if [ -n "$services" ]; then
      docker compose -f compose.json up -d --no-build --remove-orphans
    else
      docker compose -f compose.json down --remove-orphans
    fi
    ;;
  files)
    account=${2:-}
    case "$account" in ''|*[!a-z0-9-]*) echo "请指定用户名，例如 ./dsh.sh files admin" >&2; exit 2;; esac
    service=dsh-$account
    docker compose -f compose.json config --services | grep -qx "$service" || { echo "用户服务不存在，请先创建并启动该用户" >&2; exit 1; }
    docker compose -f compose.json exec -T "$service" sh -c \
      'export PATH=/home/node/.local/bin:$PATH; command -v pnpm >/dev/null || npm install --global --prefix /home/node/.local pnpm@10.34.10'
    docker compose -f compose.json exec -T \
      -e PATH=/home/node/.local/bin:/usr/local/bin:/usr/bin:/bin "$service" \
      node /opt/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js plugin --profile web add \
      dsh-better-workspace-file-manager@1.3.1
    docker compose -f compose.json restart "$service"
    ;;
  save)
    docker image save -o deepseek-harness-images.tar "$image"
    ;;
  load)
    docker image load -i deepseek-harness-images.tar
    ;;
  *)
    echo "Usage: $0 build | add USER [DOMAIN] | reset USER | disable USER | restore USER | render | up | files USER | save | load" >&2
    exit 2
    ;;
esac
