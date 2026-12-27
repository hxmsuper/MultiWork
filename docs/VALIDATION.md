# 0.4.0-alpha.1 验收记录

- 构建后执行 `npm test`（11 项）、`npm run test:browser` 和已配置本机服务的 `MW_REAL=1 node --import tsx tests/live-browser.ts`，均通过。
- 在 Apple 芯片 Mac 运行 `bash scripts/package.sh` 后执行 `node --import tsx tests/companion.ts`。验证 HTTPS 配对、心跳、再次运行无需重新配对、授权和撤销。使用 pkgutil --expand-full 比对发布程序和声明文件，使用 unzip -t 检查 Windows 压缩包。
- macOS 上将 MULTIWORK_HAPI_BIN 指向 HAPI 原生程序，PATH 提供 Codex 和 Chrome 所需环境，运行 `node --import tsx tests/flow.ts`。HAPI 0.37.4 与 Codex 0.178.0-alpha.5 通过运行中附加、原线程继续交互、分离后继续工作，以及两个浏览器上下文之间 HTTPS 画面传输与停止测试。
- 模型响应来自本地测试服务，画面来自合成图像。未验证不同物理电脑间的外部远控、操作系统安装授权或真实键鼠输入。参见[配对边界](PAIRING.md)。

# 0.2.0-alpha.1 验收记录

2026-12-27。区分真实服务测试与协议夹具，禁止把本地测试数据放进仓库。

| 范围 | 证据 | 限制 |
| --- | --- | --- |
| HAPI 0.37.4 + Codex CLI 0.178.0-alpha.5 | 在 macOS 独立目录启动 Hub 与真实 ChatGPT 登录的 CLI 会话，收到模型回复。读取 /api/sessions、/api/machines 和事件流，观察到 thinking 从 false 到 true 再恢复。会话链接返回 HTTP 200 | 验证的是 HAPI 启动的会话，未接管官方桌面进程 |
| MeshCentral 1.3.1 | 独立回环实例认证成功，nodes 返回空清单 | 未安装远控代理。在线位、绑定及跳转地址由 WebSocket 夹具验证，未测真实画面或键鼠控制 |
| 多屏与小屏 | Chrome 独立页面、窗口固定、退出撤销、模拟断线恢复，320/390/768/1440 CSS 像素宽度无水平溢出 | 未做实体三机、平板、手机和不同操作系统实测 |
| 私网入口 | 本机 HTTPS 临时证书握手、域名匹配、登录、Secure Cookie、认证后快照和跨来源拒绝 | 未开放用户网络或在外网测试 |

## 复现

```sh
npm ci
npm run build
npm test
npm run test:browser
```

测试需要 Chrome 和支持 req -addext 的 OpenSSL。CI 使用合成数据与本机临时端口。真实验证在完成 [本地接入](DEPLOY.md) 且存在一个 Codex 会话后按需运行：

```sh
MW_REAL=1 node --import tsx tests/live-browser.ts
```

该测试读取 .multiwork/live.json，在临时回环端口创建独立实例，使用真实上游只读查询和新的浏览器上下文，不发送提示词或批准请求。若配置了 MeshCentral 也检查连接。测试结束关闭测试应用和浏览器。

实体验收仍需在已授权环境中完成。分别断开 Runner、Hub 和 MeshAgent，检查待办去重、过期状态和恢复。打开两台已绑定机器的同名项目，核对独立窗口与目标桌面，再在手机和平板验证触控与锁屏恢复。未完成这些检查前不声明生产环境可用。
