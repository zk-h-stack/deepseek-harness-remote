import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import WebSocket from "ws";
import sessions from "@deepseek-ai/dsh-api-session-controller/remote";
import workspaces from "@deepseek-ai/dsh-api-workspace-controller/remote";
import settings from "@deepseek-ai/dsh-api-settings-controller/remote";
import files from "@deepseek-ai/dsh-api-workspace-files/remote";
const specs = new Map(
  [sessions, workspaces, settings, files].flatMap((info) =>
    info.descriptors.map((d) => [d.namespace + "/" + d.method, d]),
  ),
);
export function rpcPayload(endpoint, values = {}) {
  const descriptor = specs.get(endpoint);
  if (!descriptor) throw Error("Unsupported DSH endpoint");
  const args = {};
  for (const p of descriptor.parameters) {
    const v = values[p.wire];
    if (v !== undefined) args[p.wire] = v;
  }
  return { args };
}
export class Backend {
  constructor({ origin, getCookie, port = 3080 }) {
    this.origin = origin;
    this.getCookie = getCookie;
    this.port = port;
  }
  async headers(session) {
    return {
      Host: new URL(this.origin).host,
      Origin: this.origin,
      Cookie: await this.getCookie(session),
    };
  }
  async json(session, path, { method = "GET", body, headers = {} } = {}) {
    const auth = await this.headers(session);
    return new Promise((resolve, reject) => {
      const req = request(
        {
          host: session.user.containerName,
          port: this.port,
          path,
          method,
          headers: { ...auth, ...headers },
        },
        (res) => {
          const chunks = [];
          let size = 0;
          res.on("data", (c) => {
            size += c.length;
            if (size > 16 * 1024 * 1024)
              res.destroy(Error("Response too large"));
            else chunks.push(c);
          });
          res.on("error", reject);
          res.on("end", () => {
            let data;
            try {
              data = JSON.parse(Buffer.concat(chunks));
            } catch {
              return reject(Error("Invalid workspace response"));
            }
            if (res.statusCode >= 400) {
              const e = Error(data.error ?? "Workspace request failed");
              e.status = res.statusCode;
              reject(e);
            } else resolve(data);
          });
        },
      );
      req.setTimeout(45000, () =>
        req.destroy(Error("Workspace request timed out")),
      );
      req.on("error", reject);
      req.end(body);
    });
  }
  async rpc(session, endpoint, values = {}) {
    const rpcId = randomUUID(),
      body = JSON.stringify({
        type: "client-request",
        rpcId,
        method: endpoint,
        payload: rpcPayload(endpoint, values),
      });
    const data = await this.json(session, "/api/" + endpoint, {
      method: "POST",
      body,
      headers: { "Content-Type": "application/json" },
    });
    if (data.rpcId !== rpcId || data.type !== "server-response")
      throw Error("Invalid workspace RPC response");
    if (!data.result?.ok) {
      const e = Error(
        data.result?.error?.message ??
          data.result?.message ??
          "Workspace operation failed",
      );
      e.code = data.result?.error?.code ?? data.result?.code;
      e.status = /not-found/.test(e.code ?? "")
        ? 404
        : /denied|forbidden/.test(e.code ?? "")
          ? 403
          : 409;
      throw e;
    }
    return data.result.value;
  }
  async form(session, action, fields) {
    return this.json(session, "/api/better-workspace-files/" + action, {
      method: "POST",
      body: new URLSearchParams(fields).toString(),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
  }
  async stream(session, path, res, incoming) {
    const headers = await this.headers(session),
      limit = 25 * 1024 * 1024;
    if (
      incoming?.headers["content-length"] &&
      Number(incoming.headers["content-length"]) > limit
    ) {
      const e = Error("Maximum upload size is 25 MiB");
      e.status = 413;
      throw e;
    }
    await new Promise((resolve, reject) => {
      const up = request(
        {
          host: session.user.containerName,
          port: this.port,
          path,
          method: incoming ? "POST" : "GET",
          headers: {
            ...headers,
            ...(incoming ? { "Content-Type": "application/octet-stream" } : {}),
          },
        },
        (response) => {
          const h = { ...response.headers };
          delete h["set-cookie"];
          h["cache-control"] = "no-store";
          res.writeHead(response.statusCode, h);
          pipeline(response, res).then(resolve, reject);
        },
      );
      up.on("error", reject);
      res.on("close", () => {
        if (!res.writableEnded) up.destroy();
      });
      if (incoming) {
        let size = 0;
        const cap = new Transform({
          transform(chunk, encoding, done) {
            size += chunk.length;
            done(
              size > limit ? Error("Maximum upload size is 25 MiB") : null,
              chunk,
            );
          },
        });
        pipeline(incoming, cap, up).catch(reject);
      } else up.end();
    });
  }
  async follow(session, sessionId, onFrame, onError) {
    const headers = await this.headers(session);
    const ws = new WebSocket(
      "ws://" +
        session.user.containerName +
        ":" +
        this.port +
        "/api/remote.mux",
      { headers, maxPayload: 16 * 1024 * 1024, handshakeTimeout: 15000 },
    );
    const streamId = randomUUID();
    let stopped = false;
    ws.on("open", () =>
      ws.send(
        JSON.stringify({
          type: "open",
          streamId,
          endpoint: "session/follow",
          payload: rpcPayload("session/follow", {
            request: {
              address: { kind: "session", sessionId },
              assistantStream: true,
              maxMessages: 60,
            },
          }),
        }),
      ),
    );
    ws.on("message", (raw) => {
      try {
        const frame = JSON.parse(raw);
        if (frame.streamId !== streamId) return;
        if (frame.type === "item") onFrame(frame.value);
        else if (frame.type === "error")
          onError(Error(frame.error?.message ?? "Workspace stream failed"));
      } catch (e) {
        onError(e);
      }
    });
    ws.on("error", onError);
    ws.on("close", () => {
      if (!stopped) onError(Error("Workspace stream disconnected"));
    });
    return () => {
      stopped = true;
      ws.close();
    };
  }
}
