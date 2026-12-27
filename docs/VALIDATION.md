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
