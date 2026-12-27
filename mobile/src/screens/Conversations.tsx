import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import Markdown from "react-native-markdown-display";
import type { ModelCatalog, Server, SessionRow } from "../api";
import { ApiClient, sessionTitle } from "../api";
import type { Conversation, Message } from "../conversation";
import {
  emptyConversation,
  mergeHistory,
  messages,
  reduceFrame,
} from "../conversation";
import { C, s } from "../theme";
import {
  Button,
  errorMessage,
  Field,
  Header,
  Icon,
  IconButton,
  Notice,
  Sheet,
} from "../ui";
export function Home({
  rows,
  server,
  busy,
  error,
  onNew,
  onRefresh,
  onSelect,
}: {
  rows: SessionRow[];
  server: Server;
  busy: boolean;
  error: string;
  onNew: () => void;
  onRefresh: () => void;
  onSelect: (row: SessionRow) => void;
}) {
  const [query, setQuery] = useState("");
  const filtered = rows.filter((r) =>
    sessionTitle(r).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <View style={{ flex: 1 }}>
      <Header
        title="我的工作空间"
        subtitle={"● " + server.name}
        right={<IconButton name="add" label="新建对话" onPress={onNew} />}
      />
      <View style={s.pageTop}>
        <View style={s.search}>
          <Icon name="search-outline" color={C.muted} size={18} />
          <TextInput
            accessibilityLabel="搜索会话"
            value={query}
            onChangeText={setQuery}
            placeholder="搜索你的对话"
            style={{ flex: 1, color: C.ink }}
          />
        </View>
        <Notice text={error} />
        {busy ? (
          <View style={s.status}>
            <ActivityIndicator color={C.green} />
            <Text style={s.caption}>正在准备工作区…</Text>
          </View>
        ) : null}
      </View>
      <FlatList
        data={filtered}
        keyExtractor={(r) => r.sessionId}
        refreshing={busy}
        onRefresh={onRefresh}
        contentContainerStyle={s.list}
        ListHeaderComponent={
          <Text style={s.sectionLabel}>{query ? "搜索结果" : "最近对话"}</Text>
        }
        ListEmptyComponent={
          !busy ? (
            <View style={s.empty}>
              <View style={s.emptyIcon}>
                <Icon name="sparkles-outline" size={30} color={C.green} />
              </View>
              <Text style={s.emptyTitle}>从一个想法开始</Text>
              <Text style={s.bodyMuted}>
                写代码、整理文档，或继续你的项目。
              </Text>
              <View style={{ marginTop: 22 }}>
                <Button label="开始新对话" onPress={onNew} icon="add" />
              </View>
            </View>
          ) : null
        }
        renderItem={({ item }) => (
          <Pressable style={s.sessionCard} onPress={() => onSelect(item)}>
            <View
              style={[
                s.smallIcon,
                item.running && { backgroundColor: "#FFF3DB" },
              ]}
            >
              <Icon
                name={item.running ? "hourglass-outline" : "chatbubble-outline"}
                size={19}
                color={item.running ? C.gold : C.green}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={s.rowTitle}>
                {sessionTitle(item)}
              </Text>
              <Text numberOfLines={1} style={s.subtitle}>
                {item.running
                  ? "任务正在执行"
                  : (item.cwd?.split("/").filter(Boolean).pop() ??
                    "个人工作区")}
              </Text>
            </View>
            <Text style={s.caption}>
              {new Date(item.updatedAt).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
              })}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

export function Chat({
  client,
  session,
  onBack,
}: {
  client: ApiClient;
  session: SessionRow;
  onBack: () => void;
}) {
  const [conversation, setConversation] =
      useState<Conversation>(emptyConversation()),
    [draft, setDraft] = useState(""),
    [error, setError] = useState(""),
    [status, setStatus] = useState("连接中"),
    [sending, setSending] = useState(false),
    [state, setState] = useState<{
      running?: boolean;
      pendingInput?: string[];
    }>({}),
    [modelsOpen, setModelsOpen] = useState(false),
    [model, setModel] = useState("选择模型"),
    [pending, setPending] = useState<Message | null>(null);
  const scroll = useRef<ScrollView>(null),
    nearBottom = useRef(true),
    pendingRequest = useRef<{ id: string; text: string } | null>(null),
    scope = useRef(0);
  useEffect(() => {
    let disposed = false,
      socket: WebSocket | undefined,
      timer: ReturnType<typeof setTimeout> | undefined,
      attempt = 0;
    const generation = ++scope.current;
    setConversation(emptyConversation());
    setPending(null);
    setError("");
    const connect = async () => {
      if (disposed) return;
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
      try {
        const access = await client.token();
        if (disposed) return;
        setStatus(attempt ? "重新连接" : "连接中");
        const WS = WebSocket as unknown as {
          new (
            url: string,
            protocols: undefined,
            options: { headers: Record<string, string> },
          ): WebSocket;
        };
        socket = new WS(
          client.origin.replace("https:", "wss:") +
            "/_mobile/v1/sessions/" +
            encodeURIComponent(session.sessionId) +
            "/events",
          undefined,
          { headers: { Authorization: "Bearer " + access } },
        );
        socket.onopen = () => {
          attempt = 0;
          setStatus("已连接");
        };
        socket.onmessage = (e) => {
          if (disposed || scope.current !== generation) return;
          try {
            const data = JSON.parse(String(e.data));
            if (data.type === "session") {
              setConversation((previous) => reduceFrame(previous, data.frame));
              if (
                data.frame.type === "event" &&
                data.frame.event?.type === "user/message"
              )
                setPending(null);
            }
          } catch {
            setError("收到无法解析的事件");
          }
        };
        socket.onerror = () => setStatus("连接中断");
        socket.onclose = () => {
          if (disposed || AppState.currentState !== "active") return;
          setStatus("等待重连");
          timer = setTimeout(
            () => {
              void client
                .call("/me")
                .then(connect)
                .catch((e) => setError(errorMessage(e)));
            },
            Math.min(15000, 1000 * 2 ** Math.min(attempt++, 4)),
          );
        };
      } catch (e) {
        if (!disposed) setError(errorMessage(e));
      }
    };
    void connect();
    const sub = AppState.addEventListener("change", (value) => {
      if (value === "active" && !disposed) {
        if (timer) clearTimeout(timer);
        void connect();
      } else if (value !== "active") {
        if (socket) socket.onclose = null;
        socket?.close();
        if (timer) clearTimeout(timer);
      }
    });
    const poll = setInterval(() => {
      if (AppState.currentState === "active")
        void client
          .call<typeof state>("/sessions/" + session.sessionId + "/state")
          .then(setState)
          .catch(() => {});
    }, 2500);
    return () => {
      disposed = true;
      sub.remove();
      clearInterval(poll);
      if (timer) clearTimeout(timer);
      socket?.close();
    };
  }, [client, session.sessionId]);
  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setError("");
    setSending(true);
    const request =
      pendingRequest.current?.text === text
        ? pendingRequest.current
        : {
            text,
            id:
              "m-" +
              Date.now().toString(36) +
              "-" +
              Math.random().toString(36).slice(2, 12),
          };
    pendingRequest.current = request;
    try {
      await client.call(
        "/sessions/" + session.sessionId + "/messages",
        "POST",
        {
          requestId: request.id,
          text,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      );
      setDraft("");
      pendingRequest.current = null;
      setPending({ id: request.id, role: "user", text, pending: true });
      nearBottom.current = true;
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSending(false);
    }
  };
  const older = async () => {
    const first = conversation.records[0];
    if (!first) return;
    try {
      const page = await client.call<{ records: unknown[]; hasMore: boolean }>(
        "/sessions/" + session.sessionId + "/history?beforeSeq=" + first.seq,
      );
      nearBottom.current = false;
      setConversation((s) => mergeHistory(s, page.records, page.hasMore));
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const cancel = () =>
    Alert.alert("停止任务", "停止当前服务器任务？", [
      { text: "继续运行", style: "cancel" },
      {
        text: "停止",
        style: "destructive",
        onPress: () =>
          void client
            .call("/sessions/" + session.sessionId + "/cancel", "POST", {})
            .catch((e) => setError(errorMessage(e))),
      },
    ]);
  const visible = messages(conversation);
  if (
    pending &&
    !visible.some((m) => m.role === "user" && m.text === pending.text)
  )
    visible.push(pending);
  if (conversation.live)
    visible.push({ id: "live", role: "assistant", text: conversation.live });
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Header
        title={sessionTitle(session)}
        subtitle={
          status +
          " · " +
          (session.cwd?.split("/").filter(Boolean).pop() ?? "个人工作区")
        }
        left={
          <IconButton name="arrow-back" label="返回对话列表" onPress={onBack} />
        }
        right={
          <IconButton
            name="folder-outline"
            label="在浏览器打开工作区"
            onPress={() => void Linking.openURL(client.origin)}
          />
        }
      />
      <ScrollView
        ref={scroll}
        contentContainerStyle={s.messages}
        onScroll={(e) => {
          const { layoutMeasurement, contentOffset, contentSize } =
            e.nativeEvent;
          nearBottom.current =
            contentSize.height - layoutMeasurement.height - contentOffset.y <
            90;
        }}
        scrollEventThrottle={100}
        onContentSizeChange={() => {
          if (nearBottom.current)
            scroll.current?.scrollToEnd({ animated: true });
        }}
      >
        {conversation.hasMore ? (
          <Button secondary label="加载更早消息" onPress={() => void older()} />
        ) : null}
        {!visible.length ? (
          <View style={s.empty}>
            <Icon name="sparkles-outline" size={32} color={C.green} />
            <Text style={s.emptyTitle}>你想完成什么？</Text>
            <Text style={s.bodyMuted}>
              任务在服务器运行，手机随时可以回来继续。
            </Text>
          </View>
        ) : (
          visible.map((m) => <MessageBubble key={m.id} message={m} />)
        )}
        {state.running ? (
          <View style={s.task}>
            <ActivityIndicator color={C.green} />
            <View style={{ flex: 1 }}>
              <Text style={s.rowTitle}>任务正在执行</Text>
              <Text style={s.caption}>离开 App 后任务仍会继续</Text>
            </View>
            <Pressable onPress={cancel}>
              <Text style={{ color: C.red, fontWeight: "600" }}>停止</Text>
            </Pressable>
          </View>
        ) : null}
        {state.pendingInput?.length ? (
          <View style={s.card}>
            <Text style={s.rowTitle}>任务正在等待你的确认</Text>
            <Text style={s.bodyMuted}>
              此预览版暂不处理交互式审批，请打开网页版完成确认。
            </Text>
            <Button
              secondary
              label="打开网页版"
              onPress={() => void Linking.openURL(client.origin)}
            />
          </View>
        ) : null}
      </ScrollView>
      <View style={s.composer}>
        <Notice text={error} />
        <Pressable style={s.modelPicker} onPress={() => setModelsOpen(true)}>
          <Icon name="cube-outline" size={15} color={C.green} />
          <Text numberOfLines={1} style={s.modelLabel}>
            {model}
          </Text>
          <Icon name="chevron-down" size={13} color={C.muted} />
          <View style={{ flex: 1 }} />
          <Text style={s.caption}>服务器工作区</Text>
        </Pressable>
        <View style={s.composerBox}>
          <TextInput
            accessibilityLabel="消息"
            multiline
            value={draft}
            onChangeText={setDraft}
            placeholder="描述想法，开始协作…"
            placeholderTextColor="#929B91"
            style={s.messageInput}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="发送消息"
            disabled={!draft.trim() || sending}
            onPress={() => void send()}
            style={[s.send, (!draft.trim() || sending) && { opacity: 0.4 }]}
          >
            {sending ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Icon name="arrow-up" color="#fff" size={21} />
            )}
          </Pressable>
        </View>
      </View>
      <Models
        visible={modelsOpen}
        client={client}
        sessionId={session.sessionId}
        onClose={() => setModelsOpen(false)}
        onSelect={(label) => {
          setModel(label);
          setModelsOpen(false);
        }}
      />
    </KeyboardAvoidingView>
  );
}

function MessageBubble({ message }: { message: Message }) {
  const [expanded, setExpanded] = useState(false);
  if (message.role === "tool")
    return (
      <Pressable style={s.tool} onPress={() => setExpanded(!expanded)}>
        <View style={s.row}>
          <Icon name="terminal-outline" size={17} color={C.green} />
          <Text style={s.caption}>工具执行结果</Text>
          <View style={{ flex: 1 }} />
          <Icon name={expanded ? "chevron-up" : "chevron-down"} size={14} />
        </View>
        {expanded ? (
          <Text selectable style={s.code}>
            {message.text.slice(0, 12000)}
          </Text>
        ) : null}
      </Pressable>
    );
  return (
    <View style={message.role === "user" ? s.userBubble : s.assistantBubble}>
      {message.role === "assistant" ? (
        <Text style={s.assistantLabel}>HARNESS</Text>
      ) : null}
      {message.role === "user" ? (
        <Text selectable style={s.userText}>
          {message.text}
        </Text>
      ) : (
        <Markdown
          style={{
            body: { color: C.ink, fontSize: 15, lineHeight: 24 },
            code_block: {
              backgroundColor: "#EAEDE6",
              color: C.ink,
              fontSize: 12,
              borderRadius: 10,
              padding: 12,
            },
            fence: {
              backgroundColor: "#EAEDE6",
              color: C.ink,
              fontSize: 12,
              borderRadius: 10,
              padding: 12,
            },
          }}
          onLinkPress={(url) => {
            if (/^https?:\/\//i.test(url)) void Linking.openURL(url);
            return false;
          }}
        >
          {message.text}
        </Markdown>
      )}
      {message.pending ? <Text style={s.pending}>已发送，等待同步</Text> : null}
    </View>
  );
}

function Models({
  visible,
  client,
  sessionId,
  onClose,
  onSelect,
}: {
  visible: boolean;
  client: ApiClient;
  sessionId: string;
  onClose: () => void;
  onSelect: (label: string) => void;
}) {
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null),
    [query, setQuery] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (visible)
      void client
        .call<ModelCatalog>("/models")
        .then(setCatalog)
        .catch((e) => setError(errorMessage(e)));
  }, [visible, client]);
  const items =
    catalog?.groups
      .flatMap((g) =>
        g.models.map((m) => ({ ...m, provider: g.id, providerName: g.name })),
      )
      .filter((m) =>
        (m.name + " " + m.id + " " + m.providerName)
          .toLowerCase()
          .includes(query.toLowerCase()),
      ) ?? [];
  return (
    <Sheet visible={visible} title="选择模型" onClose={onClose}>
      <View style={s.pageTop}>
        <Field
          label="搜索模型"
          value={query}
          onChange={setQuery}
          placeholder="按模型或渠道名称搜索"
        />
        <Notice text={error} />
        {!catalog && !error ? <ActivityIndicator color={C.green} /> : null}
      </View>
      <FlatList
        data={items}
        keyExtractor={(m) => m.provider + "/" + m.id}
        contentContainerStyle={s.list}
        ListEmptyComponent={
          catalog ? (
            <Text style={s.bodyMuted}>
              暂无可用模型，请在网页版配置模型渠道。
            </Text>
          ) : null
        }
        renderItem={({ item }) => (
          <Pressable
            style={s.settingsRow}
            disabled={busy}
            onPress={() => {
              setBusy(true);
              void client
                .call("/sessions/" + sessionId + "/model", "POST", {
                  provider: item.provider,
                  model: item.id,
                })
                .then(() => onSelect(item.name))
                .catch((e) => setError(errorMessage(e)))
                .finally(() => setBusy(false));
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={s.rowTitle}>{item.name}</Text>
              <Text style={s.subtitle}>{item.providerName}</Text>
            </View>
            <Icon name="chevron-forward" size={17} color={C.muted} />
          </Pressable>
        )}
      />
    </Sheet>
  );
}
