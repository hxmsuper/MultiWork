# MultiWork

在电脑、平板或手机上，查看多台开发机的 AI 任务，处理等待中的请求，验收工作成果。

MultiWork 是一个开源、可自托管的项目。控制端和执行端是两种角色，同一台电脑可以同时承担两者。核心功能不依赖 MultiWork 托管服务。模型服务及第三方客户端按各自条件使用。

| 文档 | 适合什么时候读 |
| --- | --- |
| [产品需求](PRD.md) | 确认用户场景、首版范围、界面和验收标准 |
| [技术开发计划](DEVELOPMENT.md) | 领取开发任务、设计接口、执行测试和发布 |
| [上游研究](RESEARCH.md) | 核对 HAPI、MeshCentral 的源码依据和限制 |

## 添加电脑

[下载安装包](https://github.com/hxmsuper/MultiWork/releases) · Windows x64 / macOS Apple 芯片

连接助手自带 HAPI 和 RustDesk。Mac 上兼容的已加载线程可以在授权后通过工作台发送任务。Windows 已经开放本机 WebSocket 的 Codex app-server 支持原线程接入。仅使用 stdio 的会话可授权查看近期对话。兼容的 Codex 版本还支持向原线程排队发送任务，审批通过浏览器远控原窗口处理。

[安装连接助手并使用一次性配对码](docs/PAIRING.md)。设备状态、Codex 会话控制和远程桌面分别授权。

## 接入真实 Codex 会话

0.9.0-alpha.1 预览版会优先检测 Windows 上已有的 Codex 本地控制套接字。可按线程授权查看对话、空闲时发消息和处理单次命令审批。仅有 stdio 时，按提示输入 `q1` 可为第一个会话授权对话和队列。点「远控处理审批」前，请在原机助手第 ③ 步选择共享整个屏幕。详见[授权步骤](docs/PAIRING.md)和[测试范围](docs/STDIO.md)。支持 HAPI 会话汇总、待办、搜索、多屏独立窗口、私网 HTTPS，以及可选 MeshCentral 清单与远程桌面跳转。管理电脑准备 Node.js 22 和 npm。外部 HAPI Hub 可选。

```sh
npm ci
node scripts/setup.mjs
npm run live
```

打开 [本机工作台](http://127.0.0.1:4179)，从本机 .multiwork/access.txt 获取工作台密钥。已有配置跳过 setup。默认不向其他设备开放。

[自托管、其他电脑和移动端配置](docs/DEPLOY.md) · [真实验证与限制](docs/VALIDATION.md) · [迭代范围](ROADMAP.md)

## 运行三机演示

需要 Node.js 22 和 npm。在仓库根目录执行以下命令。

```sh
npm ci
npm run dev
```

打开 [本地看板](http://127.0.0.1:4178)，用两个窗口分别观察同一组模拟设备。点击「模拟断线」，确认另一页的处理按钮已禁用。恢复连接并点击「模拟处理完成」，两页的待办都会清空。「重置演示」恢复初始场景。按 Ctrl+C 停止。修改前端后重新运行开发命令以构建。

演示与真实模式分开运行。演示只监听回环地址，无登录保护，禁止对外转发。

## 验证和贡献

```sh
npm test
npm run build
npm run test:browser
```

浏览器测试需本机安装 Google Chrome。提交改动时请说明对应需求、复现步骤和测试结果，只使用合成数据。安全问题请通过 GitHub 私密漏洞报告渠道联系维护者，切勿在公开 Issue 中上传凭据、会话或设备信息。

MultiWork 按 [AGPL-3.0-only](LICENSE) 开源。发布包包含独立上游程序 [HAPI](https://github.com/tiann/hapi/tree/v0.37.4) 和 [RustDesk](https://github.com/rustdesk/rustdesk/tree/1.5.5)。第三方依赖遵循各自许可证。
