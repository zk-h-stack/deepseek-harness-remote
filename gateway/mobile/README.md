# 原生客户端 API · v1

[中文](./README.md) | [English](./README.en.md)

开发中的原生 API 位于 `/_mobile/v1`，与现有网页共用账户数据库和用户工作区。它不依赖浏览器 Cookie，也不要求原生客户端伪造 Origin。网关继续校验公共访问 Host；如请求携带 Origin，必须与配置的站点一致。

所有请求使用 HTTPS。认证后的请求通过 `Authorization: Bearer ACCESS_TOKEN` 传递访问令牌；WebSocket 使用原生客户端支持的握手 Header。令牌不能放进 URL。

## 设备认证

| 方法 | 路径 | 请求或用途 |
|---|---|---|
| GET | `/info` | 无需登录，返回 API 版本、能力和上传上限 |
| POST | `/auth/login` | JSON：`username`、`password`、`deviceName` |
| POST | `/auth/refresh` | JSON：`refreshToken`，轮换刷新令牌 |
| POST | `/auth/logout` | 撤销当前设备 |
| GET | `/auth/devices` | 当前用户的手机设备列表 |
| DELETE | `/auth/devices/:id` | 撤销属于当前用户的设备 |
| GET | `/me` | 当前用户的公开资料 |
| PATCH | `/profile` | JSON：`displayName` |
| POST | `/password` | JSON：`currentPassword`、`newPassword` |

登录和刷新响应包含 `accessToken`、`refreshToken`、`accessExpires`、`refreshExpires`、`deviceId` 和经过字段白名单过滤的 `user`。时间戳使用毫秒。

访问令牌有效 15 分钟，刷新令牌有效 30 天。数据库只保存令牌哈希。刷新令牌单次使用，重复使用会撤销该设备。客户端必须串行刷新，并先持久化新凭据。网页改密、密码恢复、停用账号、退出其他设备和控制台恢复均会撤销相关手机登录。

## 会话与模型

| 方法 | 路径 | 请求或用途 |
|---|---|---|
| POST | `/launch` | 确保用户工作区就绪 |
| POST | `/workspaces/default` | 初始化或获取默认工作区 |
| GET | `/sessions` | 会话列表 |
| POST | `/sessions` | JSON：可选 `workspaceId`、`agentPreset` |
| GET | `/sessions/:id/history` | 可选查询 `beforeSeq`，每页最多 60 条消息预算 |
| GET | `/sessions/:id/state` | 任务运行状态及等待输入类别 |
| POST | `/sessions/:id/messages` | JSON：`requestId`、`text`、可选 `timeZone` |
| POST | `/sessions/:id/cancel` | 取消当前任务 |
| POST | `/sessions/:id/model` | JSON：`provider`、`model` |
| PATCH | `/sessions/:id/title` | JSON：`title` |
| GET | `/models` | 用户工作区的模型目录 |
| WebSocket | `/sessions/:id/events` | 初始快照、持久事件、流式助手文本 |

`requestId` 由客户端为一次逻辑提交生成，并交给 DSH 记录。遇到不确定的网络结果时保留该标识，不为同一次重试生成新标识。

WebSocket 下行格式为 `{ "type": "session", "frame": ... }`，`frame` 使用当前固定版本 DSH 的 `session/follow` 协议。连接建立后先收到完整窗口快照，再收到事件与助手流式帧。重新连接以新的快照重新同步，不假设手机后台连接始终存活。客户端对持久事件按 `seq` 去重，并单独跟踪助手流的 attempt / revision / index。

网关根据设备令牌对应的用户选择后端。客户端不能指定用户容器或提供后端认证 Cookie。适配层只暴露列出的操作，不提供任意 DSH RPC 转发。

## 文件

| 方法 | 路径 | 请求或用途 |
|---|---|---|
| GET | `/files` | 查询 `sessionId`、`path`，列举工作区目录 |
| GET | `/files/text` | 查询 `sessionId`、`path`，读取文本预览 |
| POST | `/files/upload` | 查询 `sessionId`、`dir`、`name`；请求体为原始文件字节 |
| GET | `/files/download` | 查询 `sessionId`、`path`；流式下载文件或目录 ZIP |
| POST | `/files/mkdir` | JSON：`sessionId`、`dir`、`name` |
| POST | `/files/delete` | JSON：`sessionId`、`path` |

上传上限为 25 MiB，文件传输通过流式转发。文本读取、上传、下载和删除使用已有文件管理插件的路径与权限检查。工作区目录列表使用 DSH 的工作区文件接口。下载票据只在网关与用户后端之间使用，不把后端 Cookie 交给 App。

## 错误与版本

错误使用 HTTP 状态码及 `{ "error": "说明" }`。常见情况为 401 登录失效、403 权限或来源不匹配、409 必须修改初始密码或操作冲突、413 文件过大、429 登录限流、502 工作区暂不可用。

当前公共 `1.1.0` 镜像未包含此接口。客户端通过 `/info` 检查 `apiVersion: 1`；更新网关后才能使用。本版本的聊天事件仍依赖固定的 DSH 0.3.0-rc.4 协议，升级 DSH 时应运行真实后端集成检查。

```sh
npm test
npm run test:mobile-integration
```

集成检查启动临时 DSH、使用临时目录，并移除继承的模型凭据。它验证真实会话、文件、模型目录、WebSocket、提交和取消协议，不调用真实付费模型。
