export type RecordValue = Record<string, unknown>;
export type EventRecord = {
  seq: number;
  time?: number;
  type: string;
  data: RecordValue;
  surfaceOp?: "append" | { op: "replace"; startSeq: number; endSeq: number };
};
export type Message = {
  id: string;
  role: "user" | "assistant" | "tool";
  text: string;
  time?: number;
  pending?: boolean;
};
export type Conversation = {
  records: EventRecord[];
  cursor: number;
  live: string;
  attemptId?: string;
  nextIndex: number;
  revision: number;
  hasMore: boolean;
};
export const emptyConversation = (): Conversation => ({
  records: [],
  cursor: -1,
  live: "",
  nextIndex: 0,
  revision: 0,
  hasMore: false,
});
const obj = (x: unknown): RecordValue =>
  x && typeof x === "object" ? (x as RecordValue) : {};
function blockText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((raw) => {
      const b = obj(raw);
      if (b.type === "text") return String(b.text ?? "");
      if (b.type === "tool-call")
        return "工具调用：" + String(b.name ?? "tool");
      if (b.type === "file" || b.type === "image") return "[附件]";
      return "";
    })
    .filter(Boolean)
    .join("\n");
}
export function messages(state: Conversation): Message[] {
  const surface: EventRecord[] = [];
  for (const record of state.records) {
    const operation = record.surfaceOp;
    if (
      operation &&
      typeof operation === "object" &&
      operation.op === "replace"
    ) {
      const first = surface.findIndex(
        (e) => e.seq >= operation.startSeq && e.seq <= operation.endSeq,
      );
      for (let i = surface.length - 1; i >= 0; i--) {
        const event = surface[i];
        if (
          event &&
          event.seq >= operation.startSeq &&
          event.seq <= operation.endSeq
        )
          surface.splice(i, 1);
      }
      surface.splice(first >= 0 ? first : surface.length, 0, record);
    } else if (
      ["user/message", "assistant/message", "tool/result"].includes(record.type)
    )
      surface.push(record);
  }
  return surface.flatMap((e) => {
    if (!["user/message", "assistant/message", "tool/result"].includes(e.type))
      return [];
    const data = e.type === "user/message" ? e.data : obj(e.data.message);
    const text = blockText(data.content);
    return text
      ? [
          {
            id: String(e.seq),
            role:
              e.type === "user/message"
                ? ("user" as const)
                : e.type === "tool/result"
                  ? ("tool" as const)
                  : ("assistant" as const),
            text,
            time: e.time,
          },
        ]
      : [];
  });
}
function baselineText(stream: unknown): string {
  if (!Array.isArray(stream)) return "";
  return stream
    .map((value) => {
      const r = obj(value);
      if (r.type === "text-chunks")
        return Array.isArray(r.texts) ? r.texts.join("") : "";
      const chunk = obj(r.chunk);
      return chunk.type === "text-delta" ? String(chunk.text ?? "") : "";
    })
    .join("");
}
export function reduceFrame(
  previous: Conversation,
  input: unknown,
): Conversation {
  const f = obj(input);
  if (f.type === "snapshot") {
    const records = Array.isArray(f.records)
      ? (f.records
          .map((r) => obj(obj(r).event))
          .filter((r) => typeof r.seq === "number") as EventRecord[])
      : [];
    const stream = obj(f.assistantStream),
      attempt = obj(stream.activeAttempt);
    return {
      records,
      cursor: Number(f.cursor ?? -1),
      hasMore: Boolean(f.hasMore),
      live: baselineText(attempt.stream),
      attemptId:
        typeof attempt.attemptId === "string" ? attempt.attemptId : undefined,
      nextIndex: Number(attempt.nextIndex ?? 0),
      revision: Number(stream.revision ?? 0),
    };
  }
  if (f.type === "event") {
    const event = obj(f.event) as EventRecord;
    if (typeof event.seq !== "number" || event.seq <= previous.cursor)
      return previous;
    return {
      ...previous,
      cursor: event.seq,
      records: [...previous.records, event],
      ...(event.type === "assistant/message" ? { live: "" } : {}),
    };
  }
  if (f.type === "assistant-stream") {
    const frame = obj(f.frame),
      revision = Number(frame.revision ?? 0);
    if (revision <= previous.revision) return previous;
    if (frame.type === "start")
      return {
        ...previous,
        revision,
        live: "",
        attemptId: String(frame.attemptId),
        nextIndex: 0,
      };
    if (frame.type === "end")
      return {
        ...previous,
        revision,
        live: "",
        attemptId: undefined,
        nextIndex: 0,
      };
    if (
      frame.type === "chunk" &&
      frame.attemptId === previous.attemptId &&
      frame.index === previous.nextIndex
    ) {
      const chunk = obj(frame.chunk);
      return {
        ...previous,
        revision,
        nextIndex: previous.nextIndex + 1,
        live:
          previous.live +
          (chunk.type === "text-delta" ? String(chunk.text ?? "") : ""),
      };
    }
  }
  return previous;
}
export function mergeHistory(
  state: Conversation,
  records: unknown[],
  hasMore: boolean,
): Conversation {
  const all = new Map<number, EventRecord>();
  for (const r of records) {
    const e = obj(obj(r).event) as EventRecord;
    if (typeof e.seq === "number") all.set(e.seq, e);
  }
  for (const e of state.records) all.set(e.seq, e);
  return {
    ...state,
    records: [...all.values()].sort((a, b) => a.seq - b.seq),
    hasMore,
  };
}
