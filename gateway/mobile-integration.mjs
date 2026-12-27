// Local DSH integration, using a disposable home and no model credentials.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request, createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { Backend } from "./mobile/backend.mjs";
const require = createRequire(import.meta.url),
  root = mkdtempSync(join(tmpdir(), "dsh-native-integration-")),
  origin = "https://dsh.example.com";
const probe = createServer();
await new Promise((r) => probe.listen(0, "127.0.0.1", r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const profile = root + "/.dsh/profiles/web";
mkdirSync(profile + "/node_modules", { recursive: true });
mkdirSync(root + "/workspace");
writeFileSync(
  profile + "/package.json",
  JSON.stringify({
    private: true,
    dependencies: { "dsh-better-workspace-file-manager": "1.3.1" },
    dsh: {
      profile: {
        bundles: [
          "@deepseek-ai/dsh-base",
          "@deepseek-ai/dsh-web-app",
          "dsh-better-workspace-file-manager",
        ],
      },
    },
  }),
);
symlinkSync(
  dirname(require.resolve("dsh-better-workspace-file-manager")),
  profile + "/node_modules/dsh-better-workspace-file-manager",
  "dir",
);
writeFileSync(
  root + "/remote.yml",
  JSON.stringify([
    {
      id: "workspace-controller",
      name: "@deepseek-ai/dsh-api-workspace-controller",
      config: { documentsDirectory: root + "/workspace" },
    },
  ]),
);
const cli = join(
  dirname(require.resolve("@deepseek-ai/dsh/package.json")),
  "lib/bin.js",
);
const child = spawn(
  process.execPath,
  [
    cli,
    "--profile",
    "web",
    "--patch",
    root + "/remote.yml",
    "--no-open",
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--trusted-host",
    "dsh.example.com",
    "--public-url",
    origin + "/",
  ],
  {
    env: {
      PATH: process.env.PATH,
      HOME: root,
      DSH_HOME: root + "/.dsh",
      LANG: "en_US.UTF-8",
    },
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let output = "",
  launch,
  stop;
const ready = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error("DSH startup timeout")), 60000);
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (c) => {
      output += c.toString();
      const found = output.match(
        /dsh web: https:\/\/dsh\.example\.com\/\?token=([^\s]+)/,
      );
      if (found) {
        launch = found[1];
        clearTimeout(timer);
        resolve();
      }
    });
  child.once("exit", (code) => {
    clearTimeout(timer);
    reject(
      Error(
        "DSH exited " +
          code +
          ": " +
          output.replace(/token=\S+/g, "token=[redacted]").slice(-1200),
      ),
    );
  });
});
try {
  await ready;
  const cookie = await new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/?token=" + launch,
        headers: { Host: "dsh.example.com" },
      },
      (res) => {
        res.resume();
        const cookie = res.headers["set-cookie"]?.find((x) =>
          x.startsWith("dsh-auth-"),
        );
        if (!cookie) reject(Error("No backend authentication cookie"));
        else resolve(cookie.split(";")[0]);
      },
    );
    req.on("error", reject);
    req.end();
  });
  const backend = new Backend({ origin, port, getCookie: async () => cookie }),
    session = { user: { containerName: "127.0.0.1" } };
  const workspace = await backend.rpc(session, "workspace/initializeDefault");
  assert(workspace.workspace.workspaceId);
  const created = await backend.rpc(session, "session/create", {
    request: { workspaceId: workspace.workspace.workspaceId },
  });
  assert(created.sessionId);
  const list = await backend.rpc(session, "session/list", { _request: {} });
  assert(list.items.some((s) => s.sessionId === created.sessionId));
  assert.equal(
    list.items.find((s) => s.sessionId === created.sessionId).cwd,
    workspace.workspace.path,
  );
  const dir = await backend.rpc(session, "workspaceFiles/list", {
    workspaceFileScopeId: created.sessionId,
    path: ".",
  });
  assert(Array.isArray(dir.entries));
  const path = workspace.workspace.path + "/native-check.txt";
  const query = new URLSearchParams({
    sessionId: created.sessionId,
    dir: workspace.workspace.path,
    name: "native-check.txt",
  });
  await backend.json(session, "/api/better-workspace-files/upload?" + query, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: "Native upload check",
  });
  const content = await backend.json(
    session,
    "/api/better-workspace-files/text?" +
      new URLSearchParams({ sessionId: created.sessionId, path }),
  );
  assert.equal(content.text, "Native upload check");
  const ticket = await backend.form(session, "selection", {
    sessionId: created.sessionId,
    path,
  });
  const transfer = createHttpServer((req, res) => {
    const target =
      req.method === "POST"
        ? "/api/better-workspace-files/upload?" +
          new URLSearchParams({
            sessionId: created.sessionId,
            dir: workspace.workspace.path,
            name: "stream-check.txt",
          })
        : "/api/better-workspace-files/download?" +
          new URLSearchParams({ ticket: ticket.ticket });
    void backend
      .stream(session, target, res, req.method === "POST" ? req : undefined)
      .catch(() => res.destroy());
  });
  transfer.listen(0, "127.0.0.1");
  await new Promise((r) => transfer.once("listening", r));
  try {
    const endpoint = "http://127.0.0.1:" + transfer.address().port;
    const downloaded = await fetch(endpoint);
    assert.equal(await downloaded.text(), "Native upload check");
    const uploaded = await fetch(endpoint, {
      method: "POST",
      body: "Streamed native upload",
    });
    assert.equal(uploaded.status, 200);
    await uploaded.arrayBuffer();
  } finally {
    transfer.closeAllConnections();
    await new Promise((r) => transfer.close(r));
  }

  const models = await backend.rpc(session, "models/catalog");
  assert(Array.isArray(models.groups));
  const first = await new Promise(async (resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error("No live follow snapshot")),
      10000,
    );
    stop = await backend.follow(
      session,
      created.sessionId,
      (frame) => {
        if (frame.type === "snapshot") {
          clearTimeout(timer);
          resolve(frame);
        }
      },
      reject,
    );
  });
  assert(Array.isArray(first.records));
  const accepted = await backend.rpc(session, "session/prompt", {
    request: {
      sessionId: created.sessionId,
      requestId: "native-check-1",
      content: [{ type: "text", text: "Local native API integration check." }],
      mode: "queue",
    },
  });
  assert(accepted.accepted);
  const state = await backend.rpc(session, "session/state", {
    request: { sessionId: created.sessionId },
  });
  assert.equal(typeof state.running, "boolean");
  await backend.rpc(session, "session/cancel", {
    request: { sessionId: created.sessionId },
  });
  console.log(
    "PASS real DSH: workspace, session creation/listing, model catalog, native file upload/read, follow WebSocket, prompt and cancellation",
  );
} finally {
  stop?.();
  child.kill("SIGTERM");
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 8000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  rmSync(root, { recursive: true, force: true });
}
