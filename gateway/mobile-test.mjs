import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { once } from "node:events";
import WebSocket from "ws";
import { Store, hashPassword } from "./store.mjs";
import { MobileSessions } from "./mobile/sessions.mjs";
import { MobileApi } from "./mobile/api.mjs";
import { rpcPayload } from "./mobile/backend.mjs";
test("mobile tokens are hashed, refresh rotation detects replay, and account revocation covers mobile sessions", async () => {
  const dir = mkdtempSync(tmpdir() + "/dsh-mobile-auth-"),
    store = new Store(dir + "/db.sqlite");
  try {
    const user = store.add({
      username: "alice",
      passwordHash: await hashPassword("Alice-private-password"),
    });
    const mobile = new MobileSessions(store);
    store.mobileSessions = mobile;
    const issued = mobile.issue(user, "Test device");
    assert(mobile.authenticate("Bearer " + issued.accessToken));
    assert.equal(mobile.authenticate(issued.accessToken), undefined);
    assert(
      !store.db
        .prepare("SELECT hash FROM mobile_access")
        .all()
        .some((r) => r.hash === issued.accessToken),
    );
    assert(
      !store.db
        .prepare("SELECT hash FROM mobile_refresh")
        .all()
        .some((r) => r.hash === issued.refreshToken),
    );
    const next = mobile.rotate(issued.refreshToken);
    assert(next);
    assert.notEqual(next.refreshToken, issued.refreshToken);
    assert.equal(mobile.rotate(issued.refreshToken), undefined);
    assert.equal(mobile.authenticate("Bearer " + next.accessToken), undefined);
    const current = mobile.issue(user, "Another device");
    store.revoke(user.id);
    assert.equal(
      mobile.authenticate("Bearer " + current.accessToken),
      undefined,
    );
    const recovery = mobile.issue(user, "Console recovery check");
    const consoleStore = new Store(dir + "/db.sqlite");
    consoleStore.revoke(user.id);
    consoleStore.close();
    assert.equal(
      mobile.authenticate("Bearer " + recovery.accessToken),
      undefined,
    );
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("native API authenticates without cookies or Origin, scopes DSH routing and revokes live connections", async () => {
  const dir = mkdtempSync(tmpdir() + "/dsh-mobile-api-"),
    store = new Store(dir + "/db.sqlite"),
    calls = [];
  const user = store.add({
    username: "alice",
    passwordHash: await hashPassword("Alice-private-password"),
  });
  const other = store.add({
    username: "bob",
    passwordHash: await hashPassword("Bob-private-password"),
  });
  const origin = "https://dsh.example.com";
  let followed = false,
    stopped = false;
  const backend = {
    rpc: async (s, endpoint, values) => {
      calls.push({ userId: s.user.id, endpoint, values });
      return { items: [], accepted: true };
    },
    follow: async (s, id, frame) => {
      followed = true;
      frame({ type: "snapshot", cursor: 0, records: [] });
      return () => {
        stopped = true;
      };
    },
  };
  const api = new MobileApi({
    store,
    origin,
    runtime: { ensure: async () => {} },
    getCookie: async () => "",
    backend,
    revokeWeb: (u, device) => store.revoke(u.id, "", device),
  });
  const server = createServer(
    (req, res) => void api.handle(req, res, new URL(req.url, origin)),
  );
  server.on(
    "upgrade",
    (req, socket, head) =>
      void api.upgrade(req, socket, head, new URL(req.url, origin)),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  let token = "";
  async function call(path, method = "GET", data, headers = {}) {
    const r = await fetch(base + "/_mobile/v1" + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
        ...headers,
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    return { status: r.status, data: await r.json() };
  }
  try {
    assert.equal((await call("/info")).status, 200);
    assert.equal((await call("/sessions")).status, 401);
    assert.equal(
      (
        await call(
          "/auth/login",
          "POST",
          { username: "alice", password: "Alice-private-password" },
          { Origin: "https://other.example.com" },
        )
      ).status,
      403,
    );
    const login = await call("/auth/login", "POST", {
      username: "alice",
      password: "Alice-private-password",
      deviceName: "Test phone",
    });
    assert.equal(login.status, 200);
    token = login.data.accessToken;
    assert.equal((await call("/sessions")).status, 200);
    assert.equal(calls.at(-1).userId, user.id);
    assert.equal(
      (
        await call("/sessions/session-test/messages", "POST", {
          requestId: "request-test",
          text: "Hello",
        })
      ).status,
      202,
    );
    assert.equal(calls.at(-1).endpoint, "session/prompt");
    assert.equal(calls.at(-1).values.request.requestId, "request-test");
    assert.equal(
      (await call("/sessions/session-test/messages", "POST", { text: "Hello" }))
        .status,
      400,
    );
    assert.equal(
      (await call("/files?sessionId=session-test&path=.")).status,
      200,
    );
    assert.equal(calls.at(-1).values.workspaceFileScopeId, "session-test");
    const foreign = api.sessions.issue(other, "Other phone");
    assert.equal(
      (await call("/auth/devices/" + foreign.deviceId, "DELETE")).status,
      404,
    );
    const socket = new WebSocket(
      base.replace("http:", "ws:") + "/_mobile/v1/sessions/session-test/events",
      { headers: { Authorization: "Bearer " + token } },
    );
    const frame = once(socket, "message");
    await once(socket, "open");
    await frame;
    assert(followed);
    const closed = once(socket, "close");
    assert.equal(
      (await call("/auth/devices/" + login.data.deviceId, "DELETE")).status,
      200,
    );
    await closed;
    assert(stopped);
    assert.equal((await call("/me")).status, 401);
    const temp = store.add({
      username: "temp",
      passwordHash: await hashPassword("Temporary-password"),
      forceChange: 1,
    });
    const cred = api.sessions.issue(temp, "Temporary phone");
    token = cred.accessToken;
    assert.equal((await call("/launch", "POST", {})).status, 409);
    assert.equal(
      (
        await call("/password", "POST", {
          currentPassword: "Temporary-password",
          newPassword: "Changed-password",
        })
      ).status,
      200,
    );
    assert.equal((await call("/launch", "POST", {})).status, 200);
  } finally {
    api.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("DSH payloads use descriptor wire names including the workspace scope lookup", () => {
  assert.deepEqual(rpcPayload("session/list", { _request: {} }), {
    args: { _request: {} },
  });
  assert.deepEqual(
    rpcPayload("workspaceFiles/list", {
      workspaceFileScopeId: "session-test",
      path: ".",
    }),
    { args: { workspaceFileScopeId: "session-test", path: "." } },
  );
  assert.deepEqual(rpcPayload("workspace/initializeDefault"), { args: {} });
});
