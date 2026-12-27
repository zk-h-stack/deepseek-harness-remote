import React, { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Server, User } from "../api";
import { ApiClient, normalizeOrigin } from "../api";
import { C, s } from "../theme";
import {
  Brand,
  Button,
  errorMessage,
  Field,
  Header,
  Icon,
  IconButton,
  Notice,
} from "../ui";
export function Connect({
  recent,
  onConnect,
}: {
  recent: Server[];
  onConnect: (s: Server) => Promise<void>;
}) {
  const [address, setAddress] = useState(""),
    [name, setName] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const run = async (server?: Server) => {
    setError("");
    setBusy(true);
    try {
      await onConnect(
        server ?? {
          origin: normalizeOrigin(address),
          name: name.trim() || "我的服务器",
        },
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SafeAreaView style={s.safe}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={s.connect}
          keyboardShouldPersistTaps="handled"
        >
          <Brand />
          <View style={s.sectionHeading}>
            <Text style={s.eyebrow}>开始连接</Text>
            <Text style={s.hero}>把工作空间{"\n"}带在身边。</Text>
            <Text style={s.bodyMuted}>
              连接你部署的 Harness 服务器，继续对话、{"\n"}
              查看任务和管理自己的文件。
            </Text>
          </View>
          <View style={s.card}>
            <Field
              label="服务器地址"
              value={address}
              onChange={setAddress}
              placeholder="https://dsh.example.com"
            />
            <Field
              label="连接名称 · 可选"
              value={name}
              onChange={setName}
              placeholder="我的服务器"
            />
            <Notice text={error} />
            <Button
              label="检查并连接"
              icon="arrow-forward"
              busy={busy}
              onPress={() => void run()}
            />
            <View style={s.privacy}>
              <Icon name="shield-checkmark-outline" size={15} color={C.muted} />
              <Text style={s.caption}>
                凭据保存在本机安全存储，数据属于你的服务器。
              </Text>
            </View>
          </View>
          {recent.length ? (
            <>
              <Text style={s.sectionLabel}>最近连接</Text>
              {recent.map((item) => (
                <Pressable
                  key={item.origin}
                  style={s.recent}
                  disabled={busy}
                  onPress={() => void run(item)}
                >
                  <View style={s.smallIcon}>
                    <Icon name="server-outline" color={C.green} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.rowTitle}>{item.name}</Text>
                    <Text style={s.subtitle}>{item.origin}</Text>
                  </View>
                  <Icon name="chevron-forward" size={18} color={C.muted} />
                </Pressable>
              ))}
            </>
          ) : null}
          <Text style={s.footerNote}>连接现有服务 · 原生客户端预览版 0.1</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Login({
  client,
  server,
  onBack,
}: {
  client: ApiClient;
  server: Server;
  onBack: () => void;
}) {
  const [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await client.login(
        username.trim(),
        password,
        Platform.OS === "ios" ? "iPhone / iPad" : "Android",
      );
      setPassword("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SafeAreaView style={s.safe}>
      <Header
        title="登录工作空间"
        left={
          <IconButton
            name="arrow-back"
            label="返回服务器列表"
            onPress={onBack}
          />
        }
      />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={s.connect}
          keyboardShouldPersistTaps="handled"
        >
          <Brand />
          <Text style={s.hero}>欢迎回来。</Text>
          <Text style={[s.bodyMuted, { marginBottom: 24 }]}>
            {server.name}
            {"\n"}
            {server.origin}
          </Text>
          <View style={s.card}>
            <Field
              label="账号"
              value={username}
              onChange={setUsername}
              placeholder="你的账号"
            />
            <Field
              label="密码"
              value={password}
              onChange={setPassword}
              secret
              placeholder="输入密码"
            />
            <Notice text={error} />
            <Button label="登录" busy={busy} onPress={() => void submit()} />
          </View>
          <Text style={s.footerNote}>
            忘记密码？请联系管理员获取一次性重置链接。
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Password({
  client,
  required = false,
  onDone,
}: {
  client: ApiClient;
  required?: boolean;
  onDone: (user: User) => Promise<void>;
}) {
  const [current, setCurrent] = useState(""),
    [next, setNext] = useState(""),
    [confirm, setConfirm] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const save = async () => {
    setError("");
    if (next.length < 10 || next !== confirm) {
      setError("新密码至少 10 位，且两次输入应一致");
      return;
    }
    setBusy(true);
    try {
      const r = await client.call<{ user: User }>("/password", "POST", {
        currentPassword: current,
        newPassword: next,
      });
      await onDone(r.user);
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.page}>
        <Text style={s.hero}>{required ? "设置自己的密码" : "修改密码"}</Text>
        <Text style={[s.bodyMuted, { marginBottom: 24 }]}>
          {required
            ? "首次进入前，请把临时密码修改为自己的密码。"
            : "保存后，其他设备的登录将被撤销。"}
        </Text>
        <View style={s.card}>
          <Field
            label="当前密码"
            value={current}
            onChange={setCurrent}
            secret
          />
          <Field label="新密码" value={next} onChange={setNext} secret />
          <Field
            label="再次输入新密码"
            value={confirm}
            onChange={setConfirm}
            secret
          />
          <Notice text={error} />
          <Button label="保存密码" busy={busy} onPress={() => void save()} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
