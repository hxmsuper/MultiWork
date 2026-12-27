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

从 0.10.0-alpha.1 起，两种角色共用一个图形安装包。Windows 双击 Setup.exe，Mac 安装 PKG。打开 MultiWork 后，默认浏览器会显示本机设备中心。

1. 管理电脑选择「管理电脑」，点击同网段的「局域网配对」，复制 5 分钟有效的一次性配对码。
2. 其他电脑选择「连接这台电脑」，粘贴配对码。勾选要共享的会话，按需允许排队发送和浏览器远控，确认授权。
3. 如需远控，再在被控电脑本机选择屏幕。管理端打开画面后，由被控电脑允许键鼠控制。审批在原窗口处理。

[安装、升级与授权](docs/PAIRING.md) · [测试范围](docs/VALIDATION.md)。安装包内置运行时、HAPI 和 RustDesk。查看对话需要已有的 Codex 记录，排队发送取决于原线程和本机 Codex 的兼容性。图形工作台默认只在本机开放。

## 实时同屏

0.13.0-alpha.1 支持多台电脑同时预览。选「全部同屏」后可切换 2、4、6、9 宫格。单击预览选中，双击放大，独立窗口可移至其他显示器。操作前由被控电脑单独授权。等待审批的设备会在有明确状态信号时高亮。

选中一台电脑后默认尝试 WebRTC 视频直连，目标 30 帧/秒，可选 60 帧/秒。实际帧率显示在画面上方。直连失败会自动切到 JPEG。需要快速响应时，在获得键鼠授权后开启「即时点击」。

### 手机和平板跨网扫码

升级图形管理端后，打开「手机、平板或其他电脑访问同屏」，同意本次使用 Tunnelmole 临时入口，点「生成跨网二维码」。在手机或平板用系统相机扫码，浏览器打开后核对 6 位确认码，在管理电脑允许访问。手机可使用移动网络，无需安装 Tailscale、导入证书或设置路由器。每台电脑只允许一个查看者，原机仍需分别授权屏幕共享和控制。

[跨网入口](docs/PAIRING.md#手机平板和其他电脑)默认关闭，默认使用 [Tunnelmole](https://tunnelmole.com/docs/)，可选 [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)，仅供临时测试。网页和 HTTPS 转发依赖所选服务商，服务不可用时仍可选普通局域网或已有的 Tailscale 网络。

## 自托管与高级接入

以下命令用于源码部署。手机、平板访问完整工作台需另配私网 HTTPS。需要外部 HAPI 汇总、MeshCentral 清单或私有套接字直连时，参阅[高级接入](docs/PAIRING.md)。准备 Node.js 22 和 npm。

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
