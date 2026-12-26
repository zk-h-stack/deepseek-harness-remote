#!/bin/sh
set -eu
case "${1:-gateway}" in
  gateway) shift || true; exec node /opt/dsh/gateway/main.mjs "$@" ;;
  workspace) shift; exec node /opt/dsh/gateway/runtime.mjs "$@" ;;
  init) shift; exec node /opt/dsh/gateway/init.mjs "$@" ;;
  recover) shift; exec node /opt/dsh/gateway/cli.mjs recover "$@" ;;
  *) exec "$@" ;;
esac
