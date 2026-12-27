## MultiWork 0.9.0 Alpha 1

仅使用 stdio 的 Codex 会话可以按线程授权查看近期对话，并在兼容版本上向原线程排队发送消息。运行中的任务先完成，已加载的空闲线程通常每 10 秒检查新消息。断开连接不会取消已入队的任务。

### 安装和使用

1. 管理端和连接助手一起升级。Windows x64 解压 ZIP 后运行 Install.cmd。Apple 芯片 Mac 安装 PKG 后运行 /Applications/MultiWork/Connect.command。请核对 SHA256SUMS。MultiWork 安装包未签名或公证。
2. 粘贴配对码后选择 Codex。仅使用 stdio 时，按提示输入 `q1` 为第一条记录授权近期对话和发送任务。`+1` 只读查看对话，`1` 只看最新回复。未检测到兼容的 CLI 或队列时保留只读。
3. 需要远控审批时，跳过 RustDesk，在第 ③ 步共享整个屏幕。手机、平板或电脑打开对应线程，点「远控处理审批」。原机核对显示器后允许控制。请核对画面中的命令和权限，再在原窗口批准或拒绝。授权可操作整台电脑，用完请撤销。

### 验证范围

自动化测试使用原生 Codex CLI、模拟模型、合成画面与模拟键鼠输入。未在实体 Windows 桌面和手机上验收。纯 stdio 会话没有独立的原生审批按钮。实际功能取决于已安装的 Codex 版本、桌面路径和系统授权。

详见[配对与授权](https://github.com/hxmsuper/MultiWork/blob/v0.9.0-alpha.1/docs/PAIRING.md)、[验证记录](https://github.com/hxmsuper/MultiWork/blob/v0.9.0-alpha.1/docs/STDIO.md)。随包项目源码见 [HAPI](https://github.com/tiann/hapi/tree/v0.37.4) 和 [RustDesk](https://github.com/rustdesk/rustdesk/tree/1.5.5)。
