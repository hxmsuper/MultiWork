# 自托管与跨设备接入

本版本面向单个操作者。一个服务端可选连接一个 HAPI 命名空间和一个可选的 MeshCentral 实例。建议先在仅本机模式验证，再配置受信私网。演示服务不提供真实数据，不能作为远程入口。

## 1. 可选的外部 HAPI

只使用内置模式时，管理电脑准备 Node.js 22、npm 和 OpenSSL，直接从第 2 步开始。每台被管理电脑使用发布包，不需要 Node.js、单独安装 HAPI 或填写 Hub 连接信息。

使用 Node.js 22、npm、已登录的 Codex CLI 和 [HAPI CLI](https://hapi.run/docs/guide/installation)。本次实测 HAPI 0.37.4。以下命令分别在对应终端运行。已有 Hub 时复用现有实例。

```sh
# 终端 A，默认回环端口 3006
hapi hub
# 终端 B，在独立测试项目中建立会话
hapi codex
```

其他执行机通过 HAPI 自身支持的 HTTPS 地址和访问凭据连接同一个 Hub。为每台电脑使用独立的 HAPI 机器身份。Runner 可提供在线机器信息，开启前需了解它的远程启动权限。MultiWork 不要求启用远程启动。现有桌面应用中的线程不会自动出现。macOS 实验性桥接可能重启应用，参见 [研究记录](../RESEARCH.md)，请勿在未保存工作时切换。

## 2. 启动 MultiWork

在仓库根目录运行。已有配置时跳过 setup，脚本拒绝覆盖文件。

```sh
npm ci
node scripts/setup.mjs
npm run live
```

脚本读取 HAPI_HOME（默认 ~/.hapi）中的 settings.json，可用 HAPI_API_URL 和 CLI_API_TOKEN 覆盖连接参数。先核对地址与凭据属于同一个可信 Hub。打开 http://127.0.0.1:4179，使用本地 .multiwork/access.txt 的随机密钥登录。不要输入上游账号密码。登录有效期 8 小时，退出会使同一浏览器会话下的其他窗口失效。重启服务使全部登录失效。

配置文件为 .multiwork/live.json。可通过 MULTIWORK_CONFIG 指向项目外的私有文件。没有本机 settings.json 时可手动创建配置，只保留 key 和 hapi 即可。用密码管理器生成随机密钥（推荐 32 个随机字节转十六进制），保管好本地配置和访问密钥，禁止上传或贴到问题报告中。POSIX 下目录权限 700、文件权限 600。Windows 下用系统 ACL 限制读取。轮换密钥时更新 key 和保管的副本，重启服务。

## 3. 平板、手机和另一台电脑

以下是配置结构示例，所有值均需替换。JSON 不支持注释。配置后重启。控制端通过可解析且证书受信任的 publicOrigin 打开工作台。

```json
{
  "key": "REPLACE_WITH_RANDOM_SECRET",
  "publicOrigin": "https://workspace.example.test:8443",
  "tls": {
    "host": "192.168.1.20",
    "certFile": "/private/certs/fullchain.pem",
    "keyFile": "/private/certs/key.pem"
  },
  "hapi": {
    "api": "http://127.0.0.1:3006",
    "web": "https://hapi.example.test",
    "token": "REPLACE_WITH_HAPI_TOKEN"
  },
  "mesh": {
    "api": "https://mesh.example.test",
    "web": "https://mesh.example.test",
    "user": "inventory-reader",
    "password": "REPLACE_WITH_READER_PASSWORD",
    "bindings": {
      "MESH_NODE_ID_SUFFIX": "HAPI_MACHINE_ID"
    }
  }
}
```

- 直连模式只绑定指定的私有、回环或共享地址空间 IPv4。端口取 publicOrigin，省略为 443。证书需覆盖访问主机名。限制防火墙来源为受信任设备或 VPN。不要做公网端口映射。
- 使用已有反向代理时删去 tls，保留 HTTPS publicOrigin，代理到同机 127.0.0.1:4179，保留原始 Host（含非默认端口），对 /api/v1/events 禁用缓冲并允许长连接。不要转发演示端口。
- api 是服务端使用的地址，web 是浏览器能访问的来源站点。仅支持独立站点根路径。跨机时不要把 web 写为 localhost。私有 CA 可通过 NODE_EXTRA_CA_CERTS 指定，不关闭证书验证。MultiWork 不提供网络穿透，也不转发上游凭据。
- 先打开「多屏模式」并按项目筛选。选中一项后打开「独立窗口」，将标签拖到另一显示器。窗口按会话 ID 固定。另一屏切换任务不会改变当前窗口。多个浏览器分别登录后通过 SSE 接收更新。

## 4. 远程桌面

未部署 MeshCentral 时删除 mesh 整段。服务端使用受限清单账号向 control.ashx 发送 nodes 请求。需要额外认证或不支持该登录方式时不要为接入关闭 MFA。MultiWork 不管理 MeshAgent 安装。请先在 MeshCentral 原站验证授权和远控能力。

bindings 的键是 MeshCentral 完整设备 ID 的最后一段，值是任务详情显示的 HAPI 主机 ID。确认同一台物理机器后手工绑定，不能仅凭名称或 IP 猜测。没有绑定时仍可通过总览独立选择设备。每 30 秒刷新，MeshAgent 连接位有效时才提供桌面链接。点击后跳转到 MeshCentral 原站，需在原站独立登录并有目标设备权限。上游账号决定能查看或操作哪些显示器。MeshCentral 操作在原站完成。另有独立的浏览器画面预览，参见 [配对说明](PAIRING.md)。

## 5. 运行边界与排查

- HAPI 会话以 flavor=codex 筛选。只输出项目目录末级名、机器和会话标识、状态及请求数等摘要。项目名仍可能敏感。外部 Hub 汇总不传聊天、完整路径、原始 SSE 或上游密钥。配对助手单独授权的最新助手回复通过受登录保护的详情接口传输。
- SSE 触发合并刷新，约 3 秒一次快照兜底。网络恢复时取完整快照，极短状态可能未捕获。无持久事件历史。Hub 失联保留上一快照并标记过期。Mesh 失联单独降级。
- “会话在线”不保证有模型运行。“会话未连接”不代表任务成功。平台未知通常表示没有在线 Runner 或机器元数据不足。
- 认证失败先核对配置，登录过于频繁需等待一分钟。启动失败先检查端口、证书、私网地址和文件权限。关闭 MultiWork 不会终止上游任务。
- 本版没有团队隔离、远程写操作、历史审计、自动清理或无人值守调度。配置中的上游令牌本身可能拥有写权限，须保护宿主机。
