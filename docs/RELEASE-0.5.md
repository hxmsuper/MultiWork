## MultiWork 0.5.0 Alpha 1

连接助手自带 .NET 10、[HAPI 0.37.4](https://github.com/tiann/hapi/tree/v0.37.4) 和 [RustDesk 1.5.5](https://github.com/rustdesk/rustdesk/tree/1.5.5)。上游源码和构建说明见链接。管理电脑先更新到本版本，外部 Hub 可选。

- Apple 芯片 Mac 安装 PKG，打开 /Applications/MultiWork/Connect.command。
- Windows x64 解压 ZIP，运行 Install.cmd。
- 核对 SHA256SUMS。MultiWork 安装包未签名或公证，系统限制时请从源码构建。
- 输入配对码、确认地址与别名，按需授权。兼容的 Mac 已加载线程支持直接接入和发送后续任务。Windows 独立线程支持只读跟踪最新助手回复，键鼠操作使用 RustDesk 原窗口。当前未提供 Windows 独立线程的原生写入。
- RustDesk 默认使用第三方网络。控制端需要兼容客户端，可直接使用包中程序。若数字 ID 无法自动获取或链接无法唤起客户端，请手动填写 ID。退出 MultiWork 不会关闭独立远控。请单独断开连接。

已测试原生 Codex 与 HAPI，使用本地模拟模型和合成画面。未实测跨两台物理电脑的远控键鼠。

[配对说明](https://github.com/hxmsuper/MultiWork/blob/v0.5.0-alpha.1/docs/PAIRING.md) · [管理端部署](https://github.com/hxmsuper/MultiWork/blob/v0.5.0-alpha.1/docs/DEPLOY.md)
