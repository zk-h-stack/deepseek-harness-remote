# Harness native mobile client · Development preview

[中文](./README.md) | [English](./README.en.md)

An Android / iOS client built with React Native, Expo, and TypeScript. Its main screens use native components, without embedding the server website in a WebView. It connects to a user's DSH workspace through the account gateway's `/_mobile/v1` API.

This is a source development preview. The published server image `1.1.0` **does not contain the new mobile API**. Build the gateway from the current source before connecting. The client checks API compatibility instead of treating the existing website login as a native API.

## Implemented

- HTTPS server validation, recent connections, and credentials isolated by server.
- Native login, mandatory initial password changes, profile editing, and device sessions.
- Conversation lists, session creation, model selection, message submission, and cancellation.
- WebSocket updates, tool results, reconnect snapshots, and paginated history.
- Workspace file browsing, system document uploads, progress, text previews, download/share, folder creation, and deletion confirmation.
- Rotating refresh tokens with reuse detection; mobile devices can also be revoked from the web account portal.

Tokens use SecureStore backed by iOS Keychain / Android Keystore, not AsyncStorage or plaintext configuration. Switching servers retains separate logins. Logging out revokes the current device and removes its local credentials.

## Start the client

Install and verify gateway dependencies from the repository root, then enter the client directory:

```sh
npm ci
npm test
npm run test:mobile-integration
cd mobile
npm ci
npm run typecheck
npm test
npm start
```

Open the app using an Expo Go version compatible with Expo SDK 54, or a native development build. The phone must be able to reach the configured HTTPS server. The preview UI currently uses Chinese labels.

For native development:

```sh
npm run android
npm run ios
```

Android requires the Android SDK and a JDK. iOS requires macOS and full Xcode. `expo run` generates native projects locally. Native project directories, signing files, build outputs, and device credentials are not committed.

Verify Android / iOS JavaScript and Hermes exports without launching an emulator:

```sh
npm run export:android
npm run export:ios
```

These exports are runtime resource bundles, not installable APK or IPA files. Successful exports do not replace device testing of document selection, system sharing, or certificate trust.

## Start a development gateway with the native API

Build a development image from the repository root:

```sh
export DSH_IMAGE=yagnh1368/deepseek-harness:1.2.0-dev
docker build -t "$DSH_IMAGE" .
```

Use a separate deployment directory, `compose.yaml`, `.env`, and persistent state. Follow the [main deployment guide](../README.en.md) to configure UID, GID, and the Docker socket group. For initialization, use the development image and explicitly pass the image name:

```sh
docker run --rm --network none \
  --user "$(id -u):$(id -g)" \
  -e DSH_IMAGE="$DSH_IMAGE" \
  -v "$PWD/state/gateway:/gateway-state" \
  "$DSH_IMAGE" init https://dsh.example.com admin

docker compose -f compose.yaml up -d
```

Keep `DSH_IMAGE` exported in the terminal running Compose, or set it in the development deployment's `.env`. The gateway and new workspaces should use the development image. Caddy stays separate and proxies the same gateway port; no additional public port is needed for the mobile API.

Plan and back up any production upgrade separately. This development work does not automatically update deployed servers or overwrite published images.

## HTTPS and device certificates

A domain with a trusted HTTPS certificate is recommended. For Caddy's internal CA, install and trust the matching root certificate on the phone through a trusted channel.

The Android release configuration trusts system and user-installed CAs while disallowing plaintext HTTP. Debug builds allow HTTP for Metro development transport, while App server addresses still require HTTPS. It takes effect in a native build containing the plugin and cannot change Expo Go's own certificate policy. iOS uses system trust settings; manually installed roots may require full trust to be enabled. The client does not provide a TLS verification bypass.

## Initial scope

Complex plugin settings, administrator user management, and interactive task approvals currently open in an external browser. The app displays pending approval state and never approves tool operations automatically. HTML files are previewed as text; page scripts are not executed.

Push notifications, biometric app locking, voice input, automatic updates, and app store publication are not included. Actual model output requires the user to configure a working provider and authorization on the server.

## Source map and API

| Path | Purpose |
|---|---|
| `src/App.tsx` | Server, login, conversations, files, and account screens |
| `src/api.ts` | HTTPS API client, token refresh, and errors |
| `src/storage.ts` | Secure per-server storage |
| `src/conversation.ts` | Session event folding, live text, and reconnect snapshots |
| `plugins/withUserCertificates.cjs` | Android user CA trust configuration |
| `../gateway/mobile/` | Native device authentication, DSH adaptation, and file APIs |

See the [native API reference](../gateway/mobile/README.en.md). Public examples use documentation domains, never real server addresses or credentials.

## UI previews

These images come from the React Native browser preview and use automated test fixtures for layout checks. They are not screenshots from a physical phone.

| Server connection | Conversations | Chat |
|---|---|---|
| ![Connect](./docs/connect.png) | ![Conversations](./docs/conversations.png) | ![Chat](./docs/chat.png) |

| Workspace files | Account |
|---|---|
| ![Files](./docs/files.png) | ![Profile](./docs/profile.png) |
