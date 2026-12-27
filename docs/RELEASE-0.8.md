## MultiWork 0.8.0 Alpha 1 · Codex 本机控制接口

管理端与助手均需更新。Windows x64 解压 ZIP 后运行 Install.cmd。Apple 芯片 Mac 安装 PKG 后打开 /Applications/MultiWork/Connect.command。请核对 SHA256SUMS。MultiWork 安装包未签名或公证。

Windows 选择 y，在已有 HAPI 配置的提示处回车使用隔离模式。若原进程已提供 Codex 默认私有控制套接字，助手自动连接，不必填写端口。按编号授权已加载主线程，可在工作台查看近期对话、空闲时发送后续任务。命令审批单独授权，支持符合条件的单次允许和原进程提供的拒绝。不会自动批准或更改持久策略。

仅使用私有标准输入输出、没有共享接口的桌面进程无法直接写入或处理审批。此时编号前加 + 可选择只读跟踪记录中的近期用户消息与助手回复。不会通过重启原进程来开启接口。此版本没有覆盖所有 Windows 桌面窗口。

测试使用隔离的原生 Codex app-server 和本地模型响应，未实际操作用户的桌面窗口。详见[配对说明](https://github.com/hxmsuper/MultiWork/blob/v0.8.0-alpha.1/docs/PAIRING.md)与[验证范围](https://github.com/hxmsuper/MultiWork/blob/v0.8.0-alpha.1/docs/VALIDATION.md)。随包上游源码 [HAPI](https://github.com/tiann/hapi/tree/v0.37.4) 和 [RustDesk](https://github.com/rustdesk/rustdesk/tree/1.5.5)。
