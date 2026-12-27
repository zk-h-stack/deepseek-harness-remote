# Building and publishing images

[中文](./BUILD.md) | [English](./BUILD.en.md)

The default public image is `yagnh1368/deepseek-harness:1.1.0`. It includes DSH 0.3.0-rc.4, the account gateway, workspace launcher, Our Free Model 3.2.7, file manager 1.3.1, pnpm 10.34.10, and Bun 1.5.0. Caddy is deployed separately.

For deployment instructions, see the [README](./README.en.md). For the container and storage layout, see [Architecture](./ARCHITECTURE.en.md).

## Get the source and verify it

```sh
git clone https://github.com/zk-h-stack/deepseek-harness-remote.git
cd deepseek-harness-remote
node --test gateway/*-test.mjs image/*-test.mjs
```

Tests require Node.js 26.14. They cover account permissions, CSRF, invitations, initialization, migration, container recovery, and plugin profile separation. Real Docker, Caddy, WebSocket, and plugin UI behavior also require integration verification.

## Build for the current architecture

```sh
docker build -t yagnh1368/deepseek-harness:1.1.0 .
```

The build needs access to Docker Hub and npm. Application dependencies are locked in `package-lock.json`; plugin dependencies are locked in `image/pnpm-lock.yaml`. Plugins are downloaded during the image build. First workspace startup copies the image template without downloading plugin packages.

Check tool and plugin versions:

```sh
docker run --rm --network none yagnh1368/deepseek-harness:1.1.0 node --version
docker run --rm --network none yagnh1368/deepseek-harness:1.1.0 pnpm --version
docker run --rm --network none yagnh1368/deepseek-harness:1.1.0 bun --version
docker run --rm --network none yagnh1368/deepseek-harness:1.1.0 cat /opt/dsh/default-profile/package.json
```

When building on Apple Silicon for an x86 server, specify the target architecture:

```sh
docker buildx build --platform linux/amd64 --load -t yagnh1368/deepseek-harness:1.1.0 .
```

If you use Colima, start the intended environment and use the same Docker context for building, checking, and exporting the image. Cross-platform builds need an emulator or a native build node for the target architecture.

## Publish to Docker Hub

Avoid overwriting a published version. To publish your own release, use a repository you can write to and update the image name, tag, and deployment `DSH_IMAGE` consistently. The default version appears in Dockerfile, compose.yaml, dsh.sh, gateway/init.mjs, gateway/migrate.mjs, and gateway/upgrade.mjs.

```sh
docker login
docker buildx build --platform linux/amd64,linux/arm64 \
  --tag yagnh1368/deepseek-harness:1.1.0 --push .
docker buildx imagetools inspect yagnh1368/deepseek-harness:1.1.0
```

Confirm the manifest includes both AMD64 and ARM64. If the current builder cannot export multiple architectures, create one with `docker buildx create --name dsh-builder --driver docker-container --use`, then run `docker buildx inspect --bootstrap`.

## Transfer an image to an offline server

On a computer that can reach the registry, pull the correct architecture and export it:

```sh
docker pull --platform linux/amd64 yagnh1368/deepseek-harness:1.1.0
docker image save -o deepseek-harness-images.tar yagnh1368/deepseek-harness:1.1.0
scp deepseek-harness-images.tar compose.yaml deploy@SERVER_IP:~/
```

On the server, import it:

```sh
docker image load -i ~/deepseek-harness-images.tar
```

For a new installation, continue from [README step 3](./README.en.md#3-initialize-the-administrator). For an existing service, follow the [upgrade procedure](./OPERATIONS.en.md). The program and bundled plugin packages do not need a runtime installation download. Model requests, online plugin updates, and public certificate issuance still need access to their respective services.

## Release archives and data boundaries

`deepseek-harness-deploy.tar.gz` contains Compose configuration, optional management helpers, and documentation. `deepseek-harness-remote.tar.gz` also contains the Dockerfile, gateway, and plugin initialization source for building an image. Exported images are generated separately with `docker save`; they are not part of the source archive.

`.dockerignore` allows only files needed for the build. Account databases, model credentials, workspaces, certificate private keys, local node_modules, and connection credentials are excluded. The plugin template uses public npm packages and retains their included license files. It is not copied from an administrator's personal profile.

The default image mode is `gateway`. The entrypoint also supports `workspace`, `init`, `recover`, and explicit commands such as `node ...`. Source code lives at `/opt/dsh/gateway`, and the clean default plugin template is at `/opt/dsh/default-profile`. Persistent data is mounted separately at `/gateway-state` and each user's `/home/node`; an image update does not replace a data backup.

Public documentation and code examples use example domains such as `example.com` and RFC 5737 documentation addresses such as `203.0.113.10`. Keep real server addresses, SSH credentials, and personal deployment records outside the repository. The project's public GitHub and Docker Hub URLs remain usable release references.
