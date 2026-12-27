# Native client API · v1

[中文](./README.md) | [English](./README.en.md)

The development API at `/_mobile/v1` shares accounts and workspaces with the web service. It uses no browser cookies and does not require native clients to forge an Origin header. The gateway still validates the public Host; an Origin header, when supplied, must match the configured site.

Use HTTPS. Authenticated calls send `Authorization: Bearer ACCESS_TOKEN`; native WebSockets send the same header during the handshake. Do not place tokens in URLs.

## Device authentication

| Method | Path | Request or purpose |
|---|---|---|
| GET | `/info` | Public API version, capabilities, and upload limit |
| POST | `/auth/login` | JSON: `username`, `password`, `deviceName` |
| POST | `/auth/refresh` | JSON: `refreshToken`; rotates the refresh token |
| POST | `/auth/logout` | Revoke the current device |
| GET | `/auth/devices` | Current user's mobile devices |
| DELETE | `/auth/devices/:id` | Revoke a device belonging to the current user |
| GET | `/me` | Public user profile |
| PATCH | `/profile` | JSON: `displayName` |
| POST | `/password` | JSON: `currentPassword`, `newPassword` |

Login and refresh return `accessToken`, `refreshToken`, `accessExpires`, `refreshExpires`, `deviceId`, and a field-filtered `user`. Timestamps use milliseconds.

Access tokens last 15 minutes; refresh tokens last 30 days. Only token hashes are stored. Refresh tokens are single-use; reuse revokes the device. Clients must serialize refreshes and persist the replacement credentials. Web password changes, resets, account disabling, revocation of other devices, and console account recovery also revoke the applicable mobile logins.

## Conversations and models

| Method | Path | Request or purpose |
|---|---|---|
| POST | `/launch` | Ensure the user's workspace is ready |
| POST | `/workspaces/default` | Initialize or obtain the default workspace |
| GET | `/sessions` | List conversations |
| POST | `/sessions` | JSON: optional `workspaceId`, `agentPreset` |
| GET | `/sessions/:id/history` | Optional `beforeSeq`; a message budget of 60 per page |
| GET | `/sessions/:id/state` | Task state and pending input categories |
| POST | `/sessions/:id/messages` | JSON: `requestId`, `text`, optional `timeZone` |
| POST | `/sessions/:id/cancel` | Cancel the active task |
| POST | `/sessions/:id/model` | JSON: `provider`, `model` |
| PATCH | `/sessions/:id/title` | JSON: `title` |
| GET | `/models` | The workspace's model catalog |
| WebSocket | `/sessions/:id/events` | Initial snapshot, durable events, and live assistant text |

The client generates `requestId` once for a logical submission, and DSH records it. Keep that identifier when retrying an uncertain network result instead of creating a new one for the same submission.

WebSocket messages have the form `{ "type": "session", "frame": ... }`. The frame follows the pinned DSH `session/follow` protocol. Each connection starts with a complete window snapshot, followed by durable events and assistant presentation frames. Reconnect using a new snapshot rather than assuming a phone maintains background connections. Clients deduplicate durable events by `seq` and separately track assistant attempt / revision / index.

The gateway chooses the backend from the device's user identity. Clients cannot select a container or supply a backend cookie. The adapter exposes the operations above, not arbitrary DSH RPC forwarding.

## Files

| Method | Path | Request or purpose |
|---|---|---|
| GET | `/files` | Query `sessionId`, `path`; list workspace children |
| GET | `/files/text` | Query `sessionId`, `path`; text preview |
| POST | `/files/upload` | Query `sessionId`, `dir`, `name`; raw file bytes as the body |
| GET | `/files/download` | Query `sessionId`, `path`; streamed file or directory ZIP |
| POST | `/files/mkdir` | JSON: `sessionId`, `dir`, `name` |
| POST | `/files/delete` | JSON: `sessionId`, `path` |

Uploads are limited to 25 MiB and transfers are streamed. Text reads, uploads, downloads, and deletion use the existing file manager plugin's path and permission checks. Directory listings use DSH's workspace file service. Download tickets stay between the gateway and the user's backend; the App never receives a backend authentication cookie.

## Errors and compatibility

Errors use HTTP status codes and `{ "error": "description" }`. Typical cases are 401 for expired authentication, 403 for permission or Origin checks, 409 for mandatory password changes or operation conflicts, 413 for oversized files, 429 for login throttling, and 502 for an unavailable workspace.

The published `1.1.0` image does not contain this API. Clients check for `apiVersion: 1` through `/info`; update the gateway before connecting. Chat events currently depend on the pinned DSH 0.3.0-rc.4 protocol. Run real-backend integration checks when upgrading DSH.

```sh
npm test
npm run test:mobile-integration
```

The integration check starts a disposable DSH process and home without inherited model credentials. It exercises real session, file, catalog, WebSocket, submission, and cancellation protocols without calling a paid model.
