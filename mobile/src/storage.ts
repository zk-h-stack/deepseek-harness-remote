import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import type { Credentials, Server } from "./api";
const INDEX = "dsh.mobile.servers";
// Only server addresses and display names are kept in the non-secret index. Tokens stay in SecureStore.
const key = (origin: string) =>
  "dsh.auth." +
  Array.from(origin)
    .map((c) => c.charCodeAt(0).toString(16))
    .join("");
const available = () => Platform.OS !== "web";
export async function readServers(): Promise<Server[]> {
  if (!available()) return [];
  const raw = await SecureStore.getItemAsync(INDEX);
  try {
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}
export async function saveServer(server: Server) {
  if (!available()) return;
  const servers = await readServers();
  await SecureStore.setItemAsync(
    INDEX,
    JSON.stringify(
      [server, ...servers.filter((s) => s.origin !== server.origin)].slice(
        0,
        10,
      ),
    ),
  );
}
export async function readCredentials(
  origin: string,
): Promise<Credentials | null> {
  if (!available()) return null;
  const raw = await SecureStore.getItemAsync(key(origin));
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
export async function saveCredentials(
  origin: string,
  value: Credentials | null,
) {
  if (!available()) return;
  if (value)
    await SecureStore.setItemAsync(key(origin), JSON.stringify(value), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  else await SecureStore.deleteItemAsync(key(origin));
}
