import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeOrigin, ApiClient } from "../src/api.ts";
import {
  emptyConversation,
  reduceFrame,
  messages,
  mergeHistory,
} from "../src/conversation.ts";
test("server selection permits HTTPS origins and normalizes ports without mixing servers", () => {
  assert.equal(
    normalizeOrigin(" https://DSH.example.com:443/ "),
    "https://dsh.example.com",
  );
  for (const s of [
    "http://example.com",
    "https://user:pass@example.com",
    "https://example.com/chat",
    "https://example.com/?token=x",
  ])
    assert.throws(() => normalizeOrigin(s));
});
test("refresh is serialized and the rotated token is persisted once", async () => {
  let refreshes = 0,
    saves = 0;
  const client: ApiClient = new ApiClient(
    "https://dsh.example.com",
    async (url): Promise<Response> => {
      if (String(url).endsWith("/auth/refresh")) {
        refreshes++;
        await new Promise((r) => setTimeout(r, 10));
        return Response.json({
          ...client.credentials,
          accessToken: "new",
          refreshToken: "rotated",
          accessExpires: Date.now() + 900000,
        });
      }
      return Response.json({ ok: true });
    },
  );
  client.credentials = {
    accessToken: "old",
    refreshToken: "first",
    accessExpires: 0,
    refreshExpires: Date.now() + 100000,
    deviceId: "d",
    user: {
      id: "u",
      username: "alice",
      displayName: "Alice",
      role: "user",
      forceChange: false,
    },
  };
  client.onCredentials = async () => {
    saves++;
  };
  assert.deepEqual(
    await Promise.all([client.token(), client.token(), client.token()]),
    ["new", "new", "new"],
  );
  assert.equal(refreshes, 1);
  assert.equal(saves, 1);
});
test("snapshot recovery, duplicate events and history pages preserve message order", () => {
  let s = reduceFrame(emptyConversation(), {
    type: "snapshot",
    cursor: 2,
    records: [
      {
        type: "event",
        event: {
          seq: 2,
          type: "user/message",
          data: { content: [{ type: "text", text: "Hello" }] },
        },
      },
    ],
    hasMore: true,
  });
  s = reduceFrame(s, {
    type: "event",
    event: { seq: 2, type: "user/message", data: {} },
  });
  assert.equal(s.records.length, 1);
  s = reduceFrame(s, {
    type: "assistant-stream",
    frame: { type: "start", attemptId: "a", revision: 1 },
  });
  s = reduceFrame(s, {
    type: "assistant-stream",
    frame: {
      type: "chunk",
      attemptId: "a",
      revision: 2,
      index: 0,
      chunk: { type: "text-delta", text: "World" },
    },
  });
  assert.equal(s.live, "World");
  s = reduceFrame(s, {
    type: "event",
    event: {
      seq: 3,
      type: "assistant/message",
      data: { message: { content: [{ type: "text", text: "World" }] } },
    },
  });
  assert.equal(s.live, "");
  assert.deepEqual(
    messages(s).map((m) => m.text),
    ["Hello", "World"],
  );
  s = mergeHistory(
    s,
    [
      {
        event: {
          seq: 1,
          type: "user/message",
          data: { content: [{ type: "text", text: "Earlier" }] },
        },
      },
    ],
    false,
  );
  assert.deepEqual(
    s.records.map((e) => e.seq),
    [1, 2, 3],
  );
});
test("surface replacements hide superseded messages from existing web-edited history", () => {
  const state = emptyConversation();
  state.records = [
    {
      seq: 1,
      type: "user/message",
      data: { content: [{ type: "text", text: "Old" }] },
    },
    {
      seq: 2,
      type: "assistant/message",
      data: { message: { content: [{ type: "text", text: "Old answer" }] } },
    },
    {
      seq: 3,
      type: "user/message",
      surfaceOp: { op: "replace", startSeq: 1, endSeq: 2 },
      data: { content: [{ type: "text", text: "Updated" }] },
    },
  ];
  assert.deepEqual(
    messages(state).map((m) => m.text),
    ["Updated"],
  );
});
test("a delayed refresh cannot replace a newer login", async () => {
  let finish: (value: Response) => void = () => {};
  const client = new ApiClient(
    "https://dsh.example.com",
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  const old = {
    accessToken: "old",
    refreshToken: "old-refresh",
    accessExpires: 0,
    refreshExpires: Date.now() + 100000,
    deviceId: "old-device",
    user: {
      id: "alice",
      username: "alice",
      displayName: "Alice",
      role: "user" as const,
      forceChange: false,
    },
  };
  client.credentials = old;
  const pending = client.token();
  client.credentials = {
    ...old,
    accessToken: "new-login",
    refreshToken: "new-refresh",
    accessExpires: Date.now() + 900000,
    user: { ...old.user, id: "bob", username: "bob" },
  };
  finish(
    Response.json({
      ...old,
      accessToken: "stale-refresh",
      accessExpires: Date.now() + 900000,
    }),
  );
  assert.equal(await pending, "new-login");
  assert.equal(client.credentials.user.id, "bob");
});
