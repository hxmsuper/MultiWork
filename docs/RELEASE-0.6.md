## MultiWork 0.6.0 Alpha 1 · Windows 原线程与浏览器控制

先更新管理端。Windows x64 解压 ZIP 运行 Install.cmd，Apple 芯片 Mac 安装 PKG 后打开 /Applications/MultiWork/Connect.command。请核对 SHA256SUMS，MultiWork 安装包尚未签名或公证。

### Windows 上的 Codex

移植 [HAPI 0.37.4 的附加检查](https://github.com/tiann/hapi/blob/v0.37.4/cli/src/codex/shared/attached.ts)，通过原 Codex app-server 已开放的本机 WebSocket 接入。选择隔离模式，输入该进程的回环端口，再选择已加载主线程。可以在运行中连接，空闲后发送后续任务。审批保留在原窗口。

普通桌面和终端没有开放接口时，不会尝试重启、载入历史副本或中断任务。此时可选只读跟踪或浏览器控制。

### 手机和平板

控制端只需浏览器和可访问的 HTTPS 工作台。被控电脑跳过 RustDesk，打开本机共享页，选择整个单显示器。控制端打开画面后，由本机确认「允许控制 10 分钟」。支持点击、输入文字、回车、退格。窗口和多显示器仅预览。Mac 需授予系统录屏和辅助功能权限。授权期间查看者能操作整台电脑，请仅授权可信操作者。

自动化测试使用本地模型响应和模拟桌面输入接收器，尚未进行真机跨设备键鼠验收。

[配对指南](https://github.com/hxmsuper/MultiWork/blob/v0.6.0-alpha.1/docs/PAIRING.md) · [移动端 HTTPS 部署](https://github.com/hxmsuper/MultiWork/blob/v0.6.0-alpha.1/docs/DEPLOY.md) · 随包上游源码 [HAPI](https://github.com/tiann/hapi/tree/v0.37.4) 与 [RustDesk](https://github.com/rustdesk/rustdesk/tree/1.5.5)
