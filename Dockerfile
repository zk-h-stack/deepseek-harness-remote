FROM node:26.14.0-bookworm
WORKDIR /opt/dsh
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --chmod=644 server.mjs login.html manage.mjs ./
ENV HOME=/home/node DSH_HOME=/home/node/.dsh
USER node
WORKDIR /home/node
RUN mkdir -m 700 .dsh workspace
EXPOSE 3080 3081
CMD ["node", "/opt/dsh/server.mjs"]
