## MultiWork 0.4.0 Alpha 1 · 授权配对

先按[部署说明](https://github.com/hxmsuper/MultiWork/blob/v0.4.0-alpha.1/docs/DEPLOY.md)更新管理电脑。每台目标电脑各生成一个 5 分钟有效的一次性配对码。安装助手，粘贴完整配对码，核对地址，输入别名，逐项授权。保持助手运行。

- Apple 芯片 Mac 安装 MultiWork-macOS-arm64.pkg，打开 /Applications/MultiWork/Connect.command。
- Windows x64 解压 MultiWork-Windows-x64.zip，运行 Install.cmd。
- 两个包均自带 .NET 10，未做开发者签名和 Apple 公证。请比对 SHA256SUMS。系统阻止运行时可从源码构建，请保持系统防护开启。

## 能力和限制

- 两端需事先接入同一 HAPI Hub 和命名空间。Mac 可选择兼容的 Codex app-server 已加载线程，无需中断当前任务。Windows 可关联 HAPI 已管理的会话。其他会话可通过远控操作原窗口。
- 浏览器内置预览由本机选择共享范围，只提供画面。键鼠控制需要另行安装并授权 MeshCentral 或 AnyDesk，仍由对应服务验证身份。配对不会开放无人值守控制。
- 测试覆盖原生 Codex 与 HAPI 的运行中附加、后续交互和断开，使用本地模拟模型响应和合成屏幕。外部远控仅验证绑定和入口，未实测跨机键鼠。

详见[配对指南](https://github.com/hxmsuper/MultiWork/blob/v0.4.0-alpha.1/docs/PAIRING.md)。
