## MultiWork 0.10.0 Alpha 1

管理电脑和被连接的电脑都安装同一个 MultiWork。打开后会在默认浏览器显示本机设备中心。日常配对不需要命令行，也无需另装 Node.js、.NET、OpenSSL 或 RustDesk。

### 开始使用

1. Windows x64 双击 `MultiWork-Windows-x64-Setup.exe`，从开始菜单打开 MultiWork。Apple 芯片 Mac 双击 `MultiWork-macOS-arm64.pkg`，安装后打开「应用程序」中的 MultiWork。
2. 管理机选「管理电脑」，在可信网络上选「局域网配对」，复制完整配对码。每台电脑用一个码，5 分钟有效。
3. 另一台选「连接这台电脑」，粘贴配对码并核对地址。勾选要共享的 Codex 会话，按需另选「允许排队发送」和「启用浏览器远程控制」，点「确认授权并连接」。
4. 远控还需在本机点「打开屏幕授权」，选择整个屏幕。管理端打开画面后，在本机核对显示器并允许控制，最长 10 分钟。审批继续在原窗口处理。

### 范围与升级

- 图形版管理页面默认只对本机开放。手机和平板从其他设备访问管理端仍需[私网 HTTPS 部署](https://github.com/hxmsuper/MultiWork/blob/v0.10.0-alpha.1/docs/DEPLOY.md)。局域网 4181 端口仅供设备使用。
- 工作台从最近 12 条本机记录中接入最多 8 个勾选的会话。需要已有 Codex 和本机记录。发送依赖原线程队列支持，未通过检查时只读。断开不会取消已入队的任务。
- 保留设备中心页面，结束时点「退出应用」。升级前先退出旧助手。切换到新管理端时点「更换管理端」，原工作台另行移除设备。
- 请核对 SHA256SUMS。Windows 安装程序没有发行商签名，Mac 应用使用本地临时签名，安装包没有开发者签名或 Apple 公证。系统可能阻止安装，无需关闭安全防护。

### 验证

Windows CI 自动安装、调用开始菜单所指程序并卸载。macOS 解包检查应用、资源与签名，运行包内程序。浏览器测试使用隔离数据、原生 Codex CLI、模拟模型、合成桌面和模拟输入。未在实体 Windows 桌面、手机或平板上验收。

[配对说明](https://github.com/hxmsuper/MultiWork/blob/v0.10.0-alpha.1/docs/PAIRING.md) · [验证记录](https://github.com/hxmsuper/MultiWork/blob/v0.10.0-alpha.1/docs/VALIDATION.md) · [HAPI 源码](https://github.com/tiann/hapi/tree/v0.37.4) · [RustDesk 源码](https://github.com/rustdesk/rustdesk/tree/1.5.5) · [Node.js 源码](https://github.com/nodejs/node/tree/v22.24.0)
