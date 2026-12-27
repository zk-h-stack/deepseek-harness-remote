import { WebSocketServer } from "ws";
import { MobileSessions } from "./sessions.mjs";
import { Backend } from "./backend.mjs";
import {
  hashPassword,
  verifyPassword,
  checkPassword,
  publicUser,
} from "../store.mjs";
const PREFIX = "/_mobile/v1",
  ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new ApiError(status, message);
};
const send = (res, status, data) => {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(data));
};
async function read(req) {
  let size = 0,
    chunks = [];
  if (!(req.headers["content-type"] ?? "").startsWith("application/json"))
    fail(415, "JSON required");
  for await (const c of req) {
    size += c.length;
    if (size > 65536) fail(413, "Request too large");
    chunks.push(c);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks));
    if (!v || typeof v !== "object" || Array.isArray(v)) throw Error();
    return v;
  } catch {
    fail(400, "Invalid JSON");
  }
}
function id(value) {
  if (typeof value !== "string" || !ID.test(value))
    fail(400, "Invalid session identifier");
  return value;
}
function text(v, max = 10000) {
  if (typeof v !== "string" || !v.trim() || v.length > max)
    fail(400, "Invalid text");
  return v.trim();
}
export class MobileApi {
  constructor({
    store,
    runtime,
    origin,
    getCookie,
    revokeWeb,
    attempts = new Map(),
    backend,
    dummyHash,
  }) {
    this.store = store;
    this.runtime = runtime;
    this.origin = origin;
    this.sessions = new MobileSessions(store);
    store.mobileSessions = this.sessions;
    this.backend = backend ?? new Backend({ origin, getCookie });
    this.revokeWeb = revokeWeb;
    this.attempts = attempts;
    this.dummyHash = dummyHash ?? "0".repeat(32) + ":" + "0".repeat(128);
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 16384 });
    this.connections = new Map();
    this.sessions.onRevoke = (id) => this.closeDevice(id);
    this.timer = setInterval(() => {
      for (const [ws, entry] of this.connections) {
        if (!this.sessions.authenticate(entry.authorization)) {
          ws.close(4001, "Session expired or revoked");
          entry.stop?.();
        }
      }
    }, 5000);
    this.timer.unref();
  }
  async handle(req, res, url) {
    try {
      if (req.headers.origin && req.headers.origin !== this.origin)
        fail(403, "Origin mismatch");
      const path = url.pathname.slice(PREFIX.length);
      if (path === "/info" && req.method === "GET") {
        send(res, 200, {
          apiVersion: 1,
          name: "DeepSeek Harness",
          capabilities: [
            "device-auth",
            "sessions",
            "live-events",
            "models",
            "files",
          ],
          maxUploadBytes: 25 * 1024 * 1024,
        });
        return;
      }
      if (path === "/auth/login" && req.method === "POST") {
        const data = await read(req),
          username = text(data.username, 32).toLowerCase();
        if (typeof data.password !== "string" || data.password.length > 1024)
          fail(400, "Invalid password");
        const now = Date.now(),
          tried = (this.attempts.get(username) ?? []).filter(
            (t) => now - t < 60000,
          );
        if (tried.length >= 10)
          fail(429, "Too many attempts; try again in one minute");
        if (this.attempts.size > 10000) this.attempts.clear();
        const user = this.store.byName(username),
          valid = await verifyPassword(
            data.password,
            user?.passwordHash ?? this.dummyHash,
          );
        if (
          !valid ||
          !user?.enabled ||
          this.store.user(user.id).passwordHash !== user.passwordHash
        ) {
          tried.push(now);
          this.attempts.set(username, tried);
          fail(401, "Invalid credentials or account disabled");
        }
        this.attempts.delete(username);
        const tokens = this.sessions.issue(
          user,
          text(data.deviceName ?? "Mobile device", 80),
        );
        this.store.audit("mobile-login", user.id, tokens.deviceId);
        send(res, 200, { ...tokens, user: publicUser(user) });
        return;
      }
      if (path === "/auth/refresh" && req.method === "POST") {
        const data = await read(req),
          result = this.sessions.rotate(data.refreshToken);
        if (!result) fail(401, "Device session expired; sign in again");
        send(res, 200, { ...result, user: publicUser(result.user) });
        return;
      }
      const session = this.sessions.authenticate(req.headers.authorization);
      if (!session) fail(401, "Sign in required");
      const user = session.user;
      if (path === "/me" && req.method === "GET") {
        send(res, 200, { user: publicUser(user) });
        return;
      }
      if (path === "/auth/logout" && req.method === "POST") {
        this.sessions.revoke(session.deviceId);
        send(res, 200, { ok: true });
        return;
      }
      if (path === "/auth/devices" && req.method === "GET") {
        send(res, 200, {
          devices: this.sessions
            .devices(user.id)
            .map((d) => ({ ...d, current: d.id === session.deviceId })),
        });
        return;
      }
      if (path.startsWith("/auth/devices/") && req.method === "DELETE") {
        const device = this.sessions
          .devices(user.id)
          .find((d) => d.id === path.slice("/auth/devices/".length));
        if (!device) fail(404, "Device not found");
        this.sessions.revoke(device.id);
        send(res, 200, { ok: true });
        return;
      }
      if (path === "/profile" && req.method === "PATCH") {
        const data = await read(req);
        this.store.db
          .prepare("UPDATE users SET displayName=? WHERE id=?")
          .run(text(data.displayName, 80), user.id);
        send(res, 200, { user: publicUser(this.store.user(user.id)) });
        return;
      }
      if (path === "/password" && req.method === "POST") {
        const data = await read(req);
        if (
          typeof data.currentPassword !== "string" ||
          !(await verifyPassword(data.currentPassword, user.passwordHash))
        )
          fail(400, "Current password is incorrect");
        try {
          checkPassword(data.newPassword);
        } catch (e) {
          fail(400, e.message);
        }
        const encoded = await hashPassword(data.newPassword);
        if (this.store.user(user.id).passwordHash !== user.passwordHash)
          fail(409, "Account changed; sign in again");
        this.store.db
          .prepare("UPDATE users SET passwordHash=?,forceChange=0 WHERE id=?")
          .run(encoded, user.id);
        this.revokeWeb(user, session.deviceId);
        send(res, 200, { user: publicUser(this.store.user(user.id)) });
        return;
      }
      if (user.forceChange)
        fail(
          409,
          "Change your temporary password before entering the workspace",
        );
      if (path === "/launch" && req.method === "POST") {
        await this.runtime.ensure(user);
        send(res, 200, { ok: true });
        return;
      }
      if (path === "/models" && req.method === "GET") {
        send(res, 200, await this.backend.rpc(session, "models/catalog"));
        return;
      }
      if (path === "/workspaces/default" && req.method === "POST") {
        send(
          res,
          200,
          await this.backend.rpc(session, "workspace/initializeDefault"),
        );
        return;
      }
      if (path === "/sessions" && req.method === "GET") {
        send(
          res,
          200,
          await this.backend.rpc(session, "session/list", { _request: {} }),
        );
        return;
      }
      if (path === "/sessions" && req.method === "POST") {
        const data = await read(req);
        const values = {};
        if (data.workspaceId) values.workspaceId = id(data.workspaceId);
        if (data.agentPreset) values.agentPreset = text(data.agentPreset, 128);
        send(
          res,
          201,
          await this.backend.rpc(session, "session/create", {
            request: values,
          }),
        );
        return;
      }
      const match = path.match(
        /^\/sessions\/([^/]+)\/(history|state|messages|cancel|model|title)$/,
      );
      if (match) {
        const sessionId = id(match[1]),
          action = match[2];
        if (action === "history" && req.method === "GET") {
          const before = url.searchParams.get("beforeSeq");
          const request = {
            address: { kind: "session", sessionId },
            maxMessages: 60,
          };
          if (before !== null) {
            const n = Number(before);
            if (!Number.isSafeInteger(n) || n < 0)
              fail(400, "Invalid history cursor");
            request.beforeSeq = n;
          }
          send(
            res,
            200,
            await this.backend.rpc(session, "session/events", { request }),
          );
          return;
        }
        if (action === "state" && req.method === "GET") {
          send(
            res,
            200,
            await this.backend.rpc(session, "session/state", {
              request: { sessionId },
            }),
          );
          return;
        }
        if (action === "cancel" && req.method === "POST") {
          send(
            res,
            200,
            await this.backend.rpc(session, "session/cancel", {
              request: { sessionId },
            }),
          );
          return;
        }
        if (action === "messages" && req.method === "POST") {
          const data = await read(req),
            requestId = id(data.requestId),
            content = text(data.text, 30000);
          const request = {
            sessionId,
            requestId,
            content: [{ type: "text", text: content }],
            mode: "queue",
          };
          if (data.timeZone) request.clientTimeZone = text(data.timeZone, 100);
          send(
            res,
            202,
            await this.backend.rpc(session, "session/prompt", { request }),
          );
          return;
        }
        if (action === "model" && req.method === "POST") {
          const data = await read(req);
          send(
            res,
            200,
            await this.backend.rpc(session, "session/selectModel", {
              request: {
                sessionId,
                provider: text(data.provider, 128),
                model: text(data.model, 256),
              },
            }),
          );
          return;
        }
        if (action === "title" && req.method === "PATCH") {
          const data = await read(req);
          send(
            res,
            200,
            await this.backend.rpc(session, "session/rename", {
              request: { sessionId, title: text(data.title, 200) },
            }),
          );
          return;
        }
      }
      if (path === "/files" && req.method === "GET") {
        send(
          res,
          200,
          await this.backend.rpc(session, "workspaceFiles/list", {
            workspaceFileScopeId: id(url.searchParams.get("sessionId")),
            path: url.searchParams.get("path") ?? ".",
          }),
        );
        return;
      }
      if (path === "/files/text" && req.method === "GET") {
        const q = new URLSearchParams({
          sessionId: id(url.searchParams.get("sessionId")),
          path: text(url.searchParams.get("path"), 4096),
        });
        send(
          res,
          200,
          await this.backend.json(
            session,
            "/api/better-workspace-files/text?" + q,
          ),
        );
        return;
      }
      if (path === "/files/upload" && req.method === "POST") {
        const q = new URLSearchParams({
          sessionId: id(url.searchParams.get("sessionId")),
          dir: text(url.searchParams.get("dir"), 4096),
          name: text(url.searchParams.get("name"), 255),
        });
        await this.backend.stream(
          session,
          "/api/better-workspace-files/upload?" + q,
          res,
          req,
        );
        return;
      }
      if (path === "/files/download" && req.method === "GET") {
        const ticket = await this.backend.form(session, "selection", {
          sessionId: id(url.searchParams.get("sessionId")),
          path: text(url.searchParams.get("path"), 4096),
        });
        await this.backend.stream(
          session,
          "/api/better-workspace-files/download?" +
            new URLSearchParams({ ticket: ticket.ticket }),
          res,
        );
        return;
      }
      if (
        ["/files/mkdir", "/files/delete"].includes(path) &&
        req.method === "POST"
      ) {
        const data = await read(req),
          fields = { sessionId: id(data.sessionId) };
        if (path.endsWith("mkdir")) {
          fields.dir = text(data.dir, 4096);
          fields.name = text(data.name, 255);
        } else fields.path = text(data.path, 4096);
        send(
          res,
          200,
          await this.backend.form(
            session,
            path.endsWith("mkdir") ? "mkdir" : "delete",
            fields,
          ),
        );
        return;
      }
      fail(404, "Mobile endpoint not found");
    } catch (e) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const status = e.status >= 400 && e.status <= 599 ? e.status : 502;
      send(res, status, {
        error: status === 502 ? "Workspace temporarily unavailable" : e.message,
      });
    }
  }
  async upgrade(req, socket, head, url) {
    const match = url.pathname.match(
        /^\/_mobile\/v1\/sessions\/([^/]+)\/events$/,
      ),
      session = this.sessions.authenticate(req.headers.authorization);
    if (
      !match ||
      !session ||
      session.user.forceChange ||
      !ID.test(match[1]) ||
      (req.headers.origin && req.headers.origin !== this.origin)
    ) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return;
    }
    this.wss.handleUpgrade(req, socket, head, async (ws) => {
      const entry = {
        authorization: req.headers.authorization,
        deviceId: session.deviceId,
        stop: null,
      };
      this.connections.set(ws, entry);
      ws.on("error", () => ws.close());
      ws.on("close", () => {
        entry.stop?.();
        this.connections.delete(ws);
      });
      try {
        entry.stop = await this.backend.follow(
          session,
          match[1],
          (frame) => {
            if (ws.readyState === 1) {
              if (ws.bufferedAmount > 4 * 1024 * 1024) {
                ws.close(4008, "Reconnect to resynchronize");
                return;
              }
              ws.send(JSON.stringify({ type: "session", frame }));
            }
          },
          () => ws.close(1011, "Workspace stream unavailable"),
        );
        if (ws.readyState !== 1) entry.stop?.();
      } catch {
        ws.close(1011, "Workspace unavailable");
      }
    });
  }
  closeDevice(id) {
    for (const [ws, e] of this.connections)
      if (e.deviceId === id) {
        e.stop?.();
        ws.close(4001, "Device revoked");
      }
  }
  close() {
    clearInterval(this.timer);
    for (const [ws, e] of this.connections) {
      e.stop?.();
      ws.terminate();
    }
    this.wss.close();
  }
}
