import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import React, { useCallback, useEffect, useState } from "react";
import {
  Alert,
  FlatList,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import type { Directory, FileEntry, SessionRow } from "../api";
import { ApiClient, sessionTitle } from "../api";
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
export function Files({
  client,
  rows,
  initial,
}: {
  client: ApiClient;
  rows: SessionRow[];
  initial: SessionRow | null;
}) {
  const [selected, setSelected] = useState<SessionRow | null>(
      initial ?? rows[0] ?? null,
    ),
    [directory, setDirectory] = useState<Directory>({ entries: [] }),
    [path, setPath] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [chooser, setChooser] = useState(false),
    [preview, setPreview] = useState<{ name: string; text: string } | null>(
      null,
    ),
    [createFolder, setCreateFolder] = useState(false),
    [folder, setFolder] = useState(""),
    [progress, setProgress] = useState<number | null>(null);
  useEffect(() => {
    if (!selected && rows[0]) setSelected(rows[0]);
  }, [rows, selected]);
  const load = useCallback(async () => {
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      setDirectory(
        await client.call<Directory>(
          "/files?" +
            new URLSearchParams({
              sessionId: selected.sessionId,
              path: path || ".",
            }),
        ),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, [client, selected, path]);
  useEffect(() => {
    void load();
  }, [load]);
  const root = selected?.cwd ?? "/home/node/workspace",
    absolute = (name?: string) =>
      [root.replace(/\/$/, ""), path, name].filter(Boolean).join("/");
  const upload = async () => {
    if (!selected) return;
    setError("");
    try {
      const pick = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (pick.canceled) return;
      const file = pick.assets[0];
      if (!file) return;
      if ((file.size ?? 0) > 25 * 1024 * 1024)
        throw Error("单个文件最大 25 MiB");
      const access = await client.token();
      setProgress(0);
      const task = FileSystem.createUploadTask(
        client.origin +
          "/_mobile/v1/files/upload?" +
          new URLSearchParams({
            sessionId: selected.sessionId,
            dir: absolute(),
            name: file.name,
          }),
        file.uri,
        {
          httpMethod: "POST",
          uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          headers: { Authorization: "Bearer " + access },
        },
        (p) =>
          setProgress(
            p.totalBytesExpectedToSend
              ? Math.round(
                  (100 * p.totalBytesSent) / p.totalBytesExpectedToSend,
                )
              : 0,
          ),
      );
      const result = await task.uploadAsync();
      if (!result || result.status >= 400)
        throw Error(
          result?.body ? JSON.parse(result.body).error : "上传未完成",
        );
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProgress(null);
    }
  };
  const download = async (entry: FileEntry) => {
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      const access = await client.token(),
        base = FileSystem.cacheDirectory;
      if (!base) throw Error("本机缓存目录不可用");
      const name = entry.name.replace(/[^\p{L}\p{N}._-]/gu, "_") || "download";
      const file =
        base +
        Date.now() +
        "-" +
        name +
        (entry.type === "directory" ? ".zip" : "");
      const response = await FileSystem.downloadAsync(
        client.origin +
          "/_mobile/v1/files/download?" +
          new URLSearchParams({
            sessionId: selected.sessionId,
            path: absolute(entry.name),
          }),
        file,
        { headers: { Authorization: "Bearer " + access } },
      );
      if (response.status >= 400) {
        await FileSystem.deleteAsync(file, { idempotent: true });
        throw Error("下载失败，请重新登录或稍后重试");
      }
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file);
      else Alert.alert("下载完成", "文件已保存到应用缓存");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const view = async (entry: FileEntry) => {
    if (entry.type === "directory") {
      setPath([path, entry.name].filter(Boolean).join("/"));
      return;
    }
    if (!selected) return;
    if ((entry.size ?? 0) > 1024 * 1024) {
      setError("文本预览最大 1 MiB，请下载后查看。");
      return;
    }
    setBusy(true);
    try {
      const value = await client.call<{ text: string }>(
        "/files/text?" +
          new URLSearchParams({
            sessionId: selected.sessionId,
            path: absolute(entry.name),
          }),
      );
      setPreview({ name: entry.name, text: value.text });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = (entry: FileEntry) =>
    Alert.alert("删除文件", "将永久删除 " + entry.name + "。继续？", [
      { text: "取消", style: "cancel" },
      {
        text: "删除",
        style: "destructive",
        onPress: () =>
          void client
            .call("/files/delete", "POST", {
              sessionId: selected?.sessionId,
              path: absolute(entry.name),
            })
            .then(load)
            .catch((e) => setError(errorMessage(e))),
      },
    ]);
  const chooseAction = (entry: FileEntry) =>
    Alert.alert(entry.name, "选择操作", [
      {
        text: entry.type === "directory" ? "下载为 ZIP" : "下载并分享",
        onPress: () => void download(entry),
      },
      { text: "删除", style: "destructive", onPress: () => remove(entry) },
      { text: "取消", style: "cancel" },
    ]);
  return (
    <View style={{ flex: 1 }}>
      <Header
        title="工作区文件"
        subtitle="上传、预览和分享你的文件"
        right={
          <IconButton
            name="add"
            label="上传文件"
            onPress={() => void upload()}
          />
        }
      />
      <View style={s.pageTop}>
        <Pressable style={s.workspacePicker} onPress={() => setChooser(true)}>
          <Icon name="folder-outline" size={18} color={C.green} />
          <Text numberOfLines={1} style={[s.rowTitle, { flex: 1 }]}>
            {selected ? sessionTitle(selected) : "选择一个会话工作区"}
          </Text>
          <Icon name="chevron-down" size={16} />
        </Pressable>
        <View style={s.breadcrumb}>
          <Pressable
            onPress={() => setPath(path.split("/").slice(0, -1).join("/"))}
            disabled={!path}
          >
            <Icon name="arrow-up" size={18} color={path ? C.green : C.line} />
          </Pressable>
          <Text numberOfLines={1} style={[s.caption, { flex: 1 }]}>
            工作区 / {path}
          </Text>
          <IconButton
            name="folder-open-outline"
            label="新建文件夹"
            onPress={() => setCreateFolder(true)}
          />
        </View>
        <Notice text={error} />
        {progress !== null ? (
          <View style={s.card}>
            <Text style={s.caption}>正在上传 · {progress}%</Text>
            <View style={s.progress}>
              <View
                style={{
                  height: 4,
                  width: `${progress}%`,
                  backgroundColor: C.green,
                }}
              />
            </View>
          </View>
        ) : null}
      </View>
      <FlatList
        data={directory.entries}
        keyExtractor={(e) => e.name}
        refreshing={busy}
        onRefresh={() => void load()}
        contentContainerStyle={s.list}
        ListEmptyComponent={
          <View style={s.empty}>
            <Icon name="folder-open-outline" color={C.muted} size={34} />
            <Text style={s.emptyTitle}>
              {selected ? "这里还没有文件" : "还没有工作区"}
            </Text>
            <Text style={s.bodyMuted}>
              {selected
                ? "点击右上角，把本机文件上传到服务器。"
                : "先在对话页面创建一个会话。"}
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            style={s.settingsRow}
            onPress={() => void view(item)}
            onLongPress={() => chooseAction(item)}
          >
            <View style={s.smallIcon}>
              <Icon
                name={
                  item.type === "directory"
                    ? "folder-outline"
                    : "document-text-outline"
                }
                color={item.type === "directory" ? C.gold : C.green}
                size={22}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.rowTitle} numberOfLines={1}>
                {item.name}
              </Text>
              <Text style={s.caption}>
                {item.type === "directory" ? "文件夹" : formatBytes(item.size)}
              </Text>
            </View>
            <IconButton
              name="ellipsis-horizontal"
              label={"操作 " + item.name}
              onPress={() => chooseAction(item)}
            />
          </Pressable>
        )}
      />
      <Sheet
        visible={chooser}
        title="选择会话工作区"
        onClose={() => setChooser(false)}
      >
        <FlatList
          data={rows}
          keyExtractor={(r) => r.sessionId}
          renderItem={({ item }) => (
            <Pressable
              style={s.settingsRow}
              onPress={() => {
                setSelected(item);
                setPath("");
                setChooser(false);
              }}
            >
              <Icon name="chatbubble-outline" color={C.green} />
              <View style={{ flex: 1 }}>
                <Text style={s.rowTitle}>{sessionTitle(item)}</Text>
                <Text numberOfLines={1} style={s.caption}>
                  {item.cwd}
                </Text>
              </View>
            </Pressable>
          )}
        />
      </Sheet>
      <Sheet
        visible={!!preview}
        title={preview?.name ?? "文件预览"}
        onClose={() => setPreview(null)}
      >
        <ScrollView contentContainerStyle={s.page}>
          <Text selectable style={s.code}>
            {preview?.text}
          </Text>
        </ScrollView>
      </Sheet>
      <Sheet
        visible={createFolder}
        title="新建文件夹"
        onClose={() => setCreateFolder(false)}
      >
        <View style={s.page}>
          <Field label="文件夹名称" value={folder} onChange={setFolder} />
          <Button
            label="创建"
            onPress={() => {
              void client
                .call("/files/mkdir", "POST", {
                  sessionId: selected?.sessionId,
                  dir: absolute(),
                  name: folder,
                })
                .then(() => {
                  setFolder("");
                  setCreateFolder(false);
                  void load();
                })
                .catch((e) => Alert.alert("创建失败", errorMessage(e)));
            }}
          />
        </View>
      </Sheet>
    </View>
  );
}

function formatBytes(value?: number) {
  if (value === undefined) return "文件";
  if (value < 1024) return value + " B";
  if (value < 1048576) return (value / 1024).toFixed(1) + " KB";
  return (value / 1048576).toFixed(1) + " MB";
}
