FROM node:26.14.0-bookworm
WORKDIR /opt/dsh
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
# Tools are image-owned; empty user volumes do not hide them.
RUN npm install --global pnpm@10.34.10 bun@1.5.0 && npm cache clean --force
COPY image/profile.json /opt/dsh/default-profile/package.json
COPY image/pnpm-lock.yaml /opt/dsh/default-profile/pnpm-lock.yaml
RUN printf 'autoInstallPeers: false\nstrictPeerDependencies: false\n' > /opt/dsh/default-profile/pnpm-workspace.yaml \
 && cd /opt/dsh/default-profile \
 && pnpm install --frozen-lockfile --ignore-scripts \
 && printf '[]\n' > cordis.yml \
 && printf '# Personal profile overrides.\n[]\n' > cordis.patch.yml \
 && rm -rf /root/.local/share/pnpm/store /root/.cache
COPY --chmod=644 server.mjs login.html manage.mjs ./
COPY gateway/ /opt/dsh/gateway/
COPY image/bootstrap.mjs image/remote.patch.yml /opt/dsh/image/
COPY --chmod=755 image/entrypoint.sh /usr/local/bin/dsh-entrypoint
ENV HOME=/home/node DSH_HOME=/home/node/.dsh \
    GATEWAY_CONFIG=/gateway-state/config.json GATEWAY_DB=/gateway-state/accounts.sqlite \
    DSH_IMAGE=yagnh1368/deepseek-harness:1.1.0
LABEL org.opencontainers.image.title="DeepSeek Harness Remote" \
      org.opencontainers.image.version="1.1.0" \
      org.opencontainers.image.source="https://github.com/zk-h-stack/deepseek-harness-remote"
USER node
WORKDIR /home/node
RUN mkdir -m 700 .dsh workspace
EXPOSE 8090
ENTRYPOINT ["dsh-entrypoint"]
CMD ["gateway"]
