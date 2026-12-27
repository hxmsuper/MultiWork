## MultiWork 0.7.0 Alpha 1 · 多屏浏览器控制

先更新管理端。Windows x64 解压 ZIP 运行 Install.cmd，Apple 芯片 Mac 安装 PKG，打开 /Applications/MultiWork/Connect.command。请核对 SHA256SUMS。MultiWork 安装包未做开发者签名或公证。

- Windows 未提前开启 WebSocket 时，选择 y 并选中会话记录，在授权的浏览器控制页点「定位 Codex」。通过 [Codex 深层链接](https://developers.openai.com/codex/app/commands#deeplinks) 请求桌面端打开对应会话，核对画面后操作原窗口。若未注册协议，仍可手动点选原窗口。此路径无法提供原生接口写入，无法保证桌面端始终复用同一进程。已有本机 WebSocket 时选 p。
- 手机和平板使用受信 HTTPS 工作台。被控端逐个添加整屏共享，核对画面和物理显示器的映射，再授权 10 分钟控制。支持最多 8 个画面、同屏拖动、滚轮和常用快捷键。拖动在松手后执行，复制粘贴使用远程电脑本地剪贴板。窗口分享只读。
- 自动化使用合成屏幕和测试输入接收器。未完成实体 Windows 桌面链接、真实双屏和手机键鼠验收。

[配对说明](https://github.com/hxmsuper/MultiWork/blob/v0.7.0-alpha.1/docs/PAIRING.md) · [测试范围](https://github.com/hxmsuper/MultiWork/blob/v0.7.0-alpha.1/docs/VALIDATION.md) · 随包上游源码 [HAPI](https://github.com/tiann/hapi/tree/v0.37.4) 和 [RustDesk](https://github.com/rustdesk/rustdesk/tree/1.5.5)
