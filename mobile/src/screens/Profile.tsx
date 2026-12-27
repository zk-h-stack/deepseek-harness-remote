import React, { useState } from "react";
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import type { Server, User } from "../api";
import { ApiClient } from "../api";
import { C, s } from "../theme";
import type { IconName } from "../ui";
import {
  Button,
  errorMessage,
  Field,
  Header,
  Icon,
  Notice,
  Sheet,
} from "../ui";
import { Password } from "./Access";
export function Profile({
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
  const [displayName, setDisplayName] = useState(user.displayName),
    [editing, setEditing] = useState(false),
    [password, setPassword] = useState(false),
    [devicesOpen, setDevicesOpen] = useState(false),
    [devices, setDevices] = useState<
      { id: string; name: string; lastSeen: number; current: boolean }[]
    >([]),
    [error, setError] = useState("");
  const deviceList = async () => {
    try {
      const result = await client.call<{ devices: typeof devices }>(
        "/auth/devices",
      );
      setDevices(result.devices);
      setDevicesOpen(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const row = (
    label: string,
    icon: IconName,
    action: () => void,
    detail?: string,
  ) => (
    <Pressable style={s.settingsRow} onPress={action}>
      <Icon name={icon} color={C.green} />
      <View style={{ flex: 1 }}>
        <Text style={s.rowTitle}>{label}</Text>
        {detail ? <Text style={s.subtitle}>{detail}</Text> : null}
      </View>
      <Icon name="chevron-forward" size={17} color={C.muted} />
    </Pressable>
  );
  return (
    <View style={{ flex: 1 }}>
      <Header title="我的" />
      <ScrollView contentContainerStyle={s.page}>
        <View style={s.identity}>
          <View style={s.avatar}>
            <Text style={{ fontSize: 30, color: C.green, fontWeight: "600" }}>
              {user.displayName.charAt(0).toUpperCase()}
            </Text>
          </View>
          <View>
            <Text style={s.identityName}>{user.displayName}</Text>
            <Text style={s.bodyMuted}>
              {user.username} · {user.role === "admin" ? "管理员" : "普通用户"}
            </Text>
          </View>
        </View>
        <Text style={s.sectionLabel}>当前连接</Text>
        <View style={s.card}>
          {row(
            server.name,
            "server-outline",
            () => void Linking.openURL(server.origin),
            server.origin,
          )}
          <Text style={s.caption}>
            数据保存在你的服务器。模型和插件配置按账号独立。
          </Text>
        </View>
        <Text style={s.sectionLabel}>账户与设备</Text>
        <View style={[s.card, { paddingVertical: 0 }]}>
          {row("个人资料", "person-outline", () => setEditing(true))}
          {row("修改密码", "lock-closed-outline", () => setPassword(true))}
          {row("登录设备", "phone-portrait-outline", () => void deviceList())}
          {row(
            "在浏览器打开账户中心",
            "open-outline",
            () => void Linking.openURL(client.origin + "/_account/settings"),
          )}
        </View>
        <Notice text={error} />
        <View style={{ gap: 12, marginTop: 16 }}>
          <Button secondary label="切换服务器" onPress={onSwitch} />
          <Button
            secondary
            label="退出登录"
            onPress={() =>
              Alert.alert("退出登录", "当前设备的登录凭据会被移除。", [
                { text: "取消", style: "cancel" },
                {
                  text: "退出",
                  style: "destructive",
                  onPress: () => void client.logout().catch(() => {}),
                },
              ])
            }
          />
        </View>
        <Text style={s.footerNote}>Harness Mobile · 原生预览版 0.1.0</Text>
      </ScrollView>
      <Sheet
        visible={editing}
        title="个人资料"
        onClose={() => setEditing(false)}
      >
        <View style={s.page}>
          <Field
            label="显示名称"
            value={displayName}
            onChange={setDisplayName}
          />
          <Button
            label="保存资料"
            onPress={() =>
              void client
                .call<{ user: User }>("/profile", "PATCH", { displayName })
                .then(async (r) => {
                  await client.updateUser(r.user);
                  setEditing(false);
                })
                .catch((e) => Alert.alert("保存失败", errorMessage(e)))
            }
          />
        </View>
      </Sheet>
      <Sheet
        visible={password}
        title="账户安全"
        onClose={() => setPassword(false)}
      >
        <Password
          client={client}
          onDone={async (u) => {
            await client.updateUser(u);
            setPassword(false);
          }}
        />
      </Sheet>
      <Sheet
        visible={devicesOpen}
        title="已登录的手机设备"
        onClose={() => setDevicesOpen(false)}
      >
        <ScrollView contentContainerStyle={s.page}>
          {devices.map((d) => (
            <View key={d.id} style={s.settingsRow}>
              <Icon name="phone-portrait-outline" color={C.green} />
              <View style={{ flex: 1 }}>
                <Text style={s.rowTitle}>
                  {d.name}
                  {d.current ? " · 当前设备" : ""}
                </Text>
                <Text style={s.caption}>
                  {new Date(d.lastSeen).toLocaleString()}
                </Text>
              </View>
              <Pressable
                onPress={() =>
                  Alert.alert("退出设备", d.name, [
                    { text: "取消", style: "cancel" },
                    {
                      text: "退出",
                      style: "destructive",
                      onPress: () => {
                        void client
                          .call("/auth/devices/" + d.id, "DELETE")
                          .then(async () => {
                            if (d.current) {
                              client.credentials = null;
                              await client.onCredentials(null);
                            } else await deviceList();
                          })
                          .catch((e) =>
                            Alert.alert("操作失败", errorMessage(e)),
                          );
                      },
                    },
                  ])
                }
              >
                <Text style={{ color: C.red }}>退出</Text>
              </Pressable>
            </View>
          ))}
        </ScrollView>
      </Sheet>
    </View>
  );
}
