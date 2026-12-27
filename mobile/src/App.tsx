import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Pressable,
  Text,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import type { Server, SessionRow, User, Workspace } from "./api";
import { ApiClient, ApiError } from "./api";
import { Connect, Login, Password } from "./screens/Access";
import { Chat, Home } from "./screens/Conversations";
import { Files } from "./screens/Files";
import { Profile } from "./screens/Profile";
import {
  readCredentials,
  readServers,
  saveCredentials,
  saveServer,
} from "./storage";
import { C, s } from "./theme";
import { Icon, errorMessage } from "./ui";
export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Root />
    </SafeAreaProvider>
  );
}

function Root() {
  const [server, setServer] = useState<Server | null>(null),
    [client, setClient] = useState<ApiClient | null>(null),
    [user, setUser] = useState<User | null>(null),
    [recent, setRecent] = useState<Server[]>([]),
    [loading, setLoading] = useState(true);
  const active = useRef<ApiClient | null>(null);
  const connect = useCallback(async (next: Server) => {
    const api = new ApiClient(next.origin);
    const info = await api.info();
    if (info.apiVersion !== 1) throw Error("服务器的原生 API 版本不兼容");
    active.current = api;
    api.onCredentials = async (credentials) => {
      await saveCredentials(api.origin, credentials);
      if (active.current === api) setUser(credentials?.user ?? null);
    };
    setServer(next);
    setClient(api);
    setUser(null);
    await saveServer(next);
    setRecent(await readServers());
    const saved = await readCredentials(next.origin);
    if (saved) {
      api.credentials = saved;
      try {
        const me = await api.call<{ user: User }>("/me");
        await api.updateUser(me.user);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401))
          Alert.alert("暂时无法恢复登录", errorMessage(e));
      }
    }
  }, []);
  useEffect(() => {
    void readServers()
      .then(async (servers) => {
        setRecent(servers);
        const last = servers[0];
        if (last && (await readCredentials(last.origin))) {
          try {
            await connect(last);
          } catch {
            /* Recent servers remain selectable when offline. */
          }
        }
      })
      .catch(() => setRecent([]))
      .finally(() => setLoading(false));
  }, [connect]);
  const switchServer = () => {
    active.current = null;
    setClient(null);
    setUser(null);
    setServer(null);
  };
  if (loading)
    return (
      <SafeAreaView style={[s.safe, s.center]}>
        <ActivityIndicator color={C.green} />
      </SafeAreaView>
    );
  if (!client || !server)
    return <Connect recent={recent} onConnect={connect} />;
  if (!user)
    return <Login client={client} server={server} onBack={switchServer} />;
  if (user.forceChange)
    return (
      <Password
        client={client}
        required
        onDone={async (u) => client.updateUser(u)}
      />
    );
  return (
    <WorkspaceApp
      client={client}
      user={user}
      server={server}
      onSwitch={switchServer}
    />
  );
}

function WorkspaceApp({
  client,
  user,
  server,
  onSwitch,
}: {
  client: ApiClient;
  user: User;
  server: Server;
  onSwitch: () => void;
}) {
  const [tab, setTab] = useState<"chat" | "files" | "profile">("chat"),
    [selected, setSelected] = useState<SessionRow | null>(null),
    [rows, setRows] = useState<SessionRow[]>([]),
    [busy, setBusy] = useState(true),
    [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const r = await client.call<{ items: SessionRow[] }>("/sessions");
      setRows(r.items);
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [client]);
  useEffect(() => {
    let alive = true;
    void client
      .call("/launch", "POST", {})
      .then(() => {
        if (alive) void load();
      })
      .catch((e) => {
        if (alive) setError(errorMessage(e));
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void load();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, [client, load]);
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (selected && tab === "chat") {
        setSelected(null);
        return true;
      }
      if (tab !== "chat") {
        setTab("chat");
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [selected, tab]);
  const create = async () => {
    setBusy(true);
    setError("");
    try {
      const workspace = await client.call<{ workspace?: Workspace }>(
        "/workspaces/default",
        "POST",
        {},
      );
      const created = await client.call<{ sessionId: string }>(
        "/sessions",
        "POST",
        { workspaceId: workspace.workspace?.workspaceId },
      );
      const row = {
        sessionId: created.sessionId,
        updatedAt: Date.now(),
        running: false,
        cwd: workspace.workspace?.path,
      };
      setSelected(row);
      setTab("chat");
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SafeAreaView style={s.safe}>
      {tab === "chat" ? (
        selected ? (
          <Chat
            client={client}
            session={selected}
            onBack={() => {
              setSelected(null);
              void load();
            }}
          />
        ) : (
          <Home
            rows={rows}
            server={server}
            busy={busy}
            error={error}
            onNew={() => void create()}
            onRefresh={() => void load()}
            onSelect={setSelected}
          />
        )
      ) : tab === "files" ? (
        <Files client={client} rows={rows} initial={selected} />
      ) : (
        <Profile
          client={client}
          user={user}
          server={server}
          onSwitch={onSwitch}
        />
      )}
      <View style={s.tabbar}>
        {(
          [
            { key: "chat", label: "对话", icon: "chatbubbles-outline" },
            { key: "files", label: "文件", icon: "folder-open-outline" },
            { key: "profile", label: "我的", icon: "person-circle-outline" },
          ] as const
        ).map((item) => (
          <Pressable
            key={item.key}
            style={s.tab}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: tab === item.key }}
            onPress={() => setTab(item.key)}
          >
            <View
              style={[
                s.tabIcon,
                tab === item.key && { backgroundColor: C.soft },
              ]}
            >
              <Icon
                name={item.icon}
                color={tab === item.key ? C.green : C.muted}
              />
            </View>
            <Text
              style={[
                s.tabText,
                tab === item.key && { color: C.green, fontWeight: "700" },
              ]}
            >
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}
