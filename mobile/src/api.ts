export type User = {
  id: string;
  username: string;
  displayName: string;
  role: "admin" | "user";
  forceChange: boolean;
};
export type Credentials = {
  accessToken: string;
  refreshToken: string;
  accessExpires: number;
  refreshExpires: number;
  deviceId: string;
  user: User;
};
export type Server = { origin: string; name: string };
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function normalizeOrigin(input: string): string {
  const value = input.trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw Error("请输入完整的 HTTPS 地址，例如 https://dsh.example.com");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw Error("服务器地址必须是 HTTPS 站点地址，不包含用户名、路径或参数");
  return url.origin;
}
export type SessionRow = {
  sessionId: string;
  updatedAt: number;
  running: boolean;
  cwd?: string;
  projections?: { values?: Record<string, unknown> };
};
export type ModelCatalog = {
  groups: {
    id: string;
    name: string;
    models: { id: string; name: string }[];
  }[];
  failures: { name: string; message: string }[];
  default: { provider: string; model: string };
};
export type Workspace = { workspaceId: string; path: string; title: string };
export type FileEntry = {
  name: string;
  path?: string;
  type: string;
  size?: number;
};
export type Directory = {
  path?: string;
  workspacePath?: string;
  entries: FileEntry[];
};
export class ApiClient {
  origin: string;
  credentials: Credentials | null = null;
  refreshing: Promise<void> | null = null;
  onCredentials: (credentials: Credentials | null) => Promise<void> =
    async () => {};
  private transport: typeof fetch;
  constructor(origin: string, transport: typeof fetch = fetch) {
    this.origin = normalizeOrigin(origin);
    this.transport = (input, init) => transport(input, init);
  }
  async raw<T>(
    path: string,
    options: RequestInit = {},
    timeoutMs = 60000,
  ): Promise<T> {
    const abort = new AbortController(),
      timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      let res: Response;
      try {
        res = await this.transport(this.origin + "/_mobile/v1" + path, {
          ...options,
          signal: abort.signal,
        });
      } catch (e) {
        throw Error(
          e instanceof Error && e.name === "AbortError"
            ? "连接超时，请检查服务器或稍后重试"
            : "连接失败，请检查网络、HTTPS 地址及证书信任设置",
        );
      }
      const content = res.headers.get("content-type") ?? "";
      if (!content.includes("application/json"))
        throw new ApiError(
          res.status,
          "服务器未提供原生 App 接口，请先升级账户网关",
        );
      const data = await res.json();
      if (!res.ok) throw new ApiError(res.status, data.error ?? "请求失败");
      return data as T;
    } finally {
      clearTimeout(timer);
    }
  }
  async info() {
    return this.raw<{
      apiVersion: number;
      name: string;
      capabilities: string[];
      maxUploadBytes: number;
    }>("/info", {}, 10000);
  }
  async login(username: string, password: string, deviceName: string) {
    const result = await this.raw<Credentials>("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, deviceName }),
    });
    this.credentials = result;
    await this.onCredentials(result);
    return result;
  }
  async token() {
    if (!this.credentials) throw new ApiError(401, "请先登录");
    if (this.credentials.accessExpires - Date.now() > 30000)
      return this.credentials.accessToken;
    if (!this.refreshing)
      this.refreshing = this.refresh().finally(() => {
        this.refreshing = null;
      });
    await this.refreshing;
    if (!this.credentials) throw new ApiError(401, "请重新登录");
    return this.credentials.accessToken;
  }
  private async refresh() {
    const current = this.credentials;
    if (!current) throw new ApiError(401, "请先登录");
    try {
      const result = await this.raw<Credentials>("/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
      if (this.credentials !== current) return;
      this.credentials = result;
      await this.onCredentials(result);
    } catch (e) {
      if (
        e instanceof ApiError &&
        e.status === 401 &&
        this.credentials === current
      ) {
        this.credentials = null;
        await this.onCredentials(null);
      }
      throw e;
    }
  }
  async call<T>(
    path: string,
    method = "GET",
    data?: unknown,
    retry = true,
  ): Promise<T> {
    const access = await this.token();
    try {
      return await this.raw<T>(path, {
        method,
        headers: {
          Authorization: "Bearer " + access,
          ...(data === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && retry) {
        await this.refresh();
        return this.call(path, method, data, false);
      }
      throw e;
    }
  }
  async logout() {
    try {
      await this.call("/auth/logout", "POST", {});
    } finally {
      this.credentials = null;
      await this.onCredentials(null);
    }
  }
  async updateUser(user: User) {
    if (this.credentials) {
      this.credentials = { ...this.credentials, user };
      await this.onCredentials(this.credentials);
    }
  }
}
export function sessionTitle(row: SessionRow): string {
  const value = row.projections?.values?.title;
  return typeof value === "string" && value.trim() ? value : "新对话";
}
