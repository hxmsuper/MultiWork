# 配对与授权 · 0.4.0-alpha.1

在开机运行的管理电脑上先按 [部署说明](DEPLOY.md) 启动本版工作台。建议同一可信局域网。其他电脑只需要连接助手即可注册和预览画面，**可写的会话与键鼠权限由对应上游单独授权**。配对不分发管理员密钥、模型凭据或 HAPI Hub 令牌。

## 安装与配对

1. 管理电脑打开 http://127.0.0.1:4179，登录后选「局域网配对」中与目标电脑同网段的地址。确认后，在该地址的 TCP 4181 开放设备专用 HTTPS 入口。主机需要支持 req -addext 的 OpenSSL。已部署 publicOrigin 时直接用「添加电脑」。本机测试码不能跨机器使用。
2. 在目标电脑从 [GitHub Releases](https://github.com/hxmsuper/MultiWork/releases) 下载，核对 SHA256SUMS。Windows x64 解压 ZIP 后运行 Install.cmd，后续打开 %LOCALAPPDATA%\MultiWork\MultiWork.exe。Apple 芯片 Mac 安装 PKG 后打开 /Applications/MultiWork/Connect.command。自包含运行时，无需另装 .NET。预发布包没有开发者签名或公证，如系统限制请从可信源码构建，不需要关闭防护。
3. 在前台助手粘贴完整配对码，核对工作台地址后输入别名。配对码携带工作台地址、随机码，以及局域网证书指纹。通过可信渠道传递，每个码 5 分钟内只能使用一次。下一台电脑重新生成。连接助手不会自动开机启动。
4. 选择本次运行的授权。默认按回车跳过。确认后返回工作台的「已配对电脑」卡片操作。另有可选的最近 8 条记录更新时间提示，只为辅助判断本机活动。

## 四项授权

| 选项 | 一次性准备 | 实际操作 |
| --- | --- | --- |
| ① Codex | 目标机和工作台使用同一 HAPI Hub 与命名空间。让 HAPI 在本机完成登录和机器注册 | 关联已有 HAPI 会话。Mac 可选择已加载的原生线程编号，授权共享该线程历史、消息和审批。点击「管理」在 HAPI 原站登录后继续操作 |
| ② MeshCentral | 管理端配置 [Mesh 清单与邀请](DEPLOY.md)。目标电脑授权安装 MeshAgent 并开放所需系统权限 | 首次配对可打开同站 HTTPS 邀请。管理员在设备卡片核对并选择对应节点。清单刷新后点「控制」，由 MeshCentral 再次核验用户权限 |
| ③ AnyDesk | 双方安装支持标准 URL 的 AnyDesk 客户端 | 输入 y 后调用官方 --get-id，或直接填本机数字 ID。工作台点击连接，目标机确认请求并选择允许的操作。不要在 MultiWork 输入远程密码 |
| ④ 内置屏幕预览 | 目标机使用支持 getDisplayMedia 的浏览器，允许系统屏幕录制 | 在本机打开的页面选择共享窗口或屏幕，工作台点击「查看共享屏幕」。仅画面、无音频和键鼠控制。可用来查看未开放共享接口的 Codex 窗口 |

仅使用其中一个远控客户端即可。原有的第三方权限和策略保持不变。AnyDesk 是可选的第三方程序，未打包。官方资料见 [URL 处理](https://support.anydesk.com/docs/url-handler)、[Windows CLI](https://support.anydesk.com/docs/command-line-interface-for-windows)、[macOS CLI](https://support.anydesk.com/command-line-interface-for-macos)。

### 无中断接入的边界

- macOS 的 [HAPI 实验性 attach](https://hapi.run/docs/guide/codex-shared-sessions) 要求已有兼容的 Codex app-server、当前用户私有 Unix socket、持久化且已加载的主线程。助手只列举合格线程，逐项附加选中的编号，最多 8 个。不会启动外部引擎、冷恢复、导入历史、修改桌面登录环境、终止现有回合或自动批准。
- 默认读取当前用户的 HAPI_HOME/settings.json（默认 ~/.hapi），使用 HAPI_API_URL 或已有本地配置。CLI 在 /opt/homebrew/bin、/usr/local/bin 和 ~/.local/bin 中寻找，可用 MULTIWORK_HAPI_BIN 指定绝对路径。默认接口是 CODEX_HOME/app-server-control/app-server-control.sock，CODEX_HOME 缺省为 ~/.codex；可用 MULTIWORK_CODEX_SOCKET 指定本机既有私有 socket。不要使用他人提供的可执行文件或套接字。
- Windows 支持关联已经在 HAPI 中运行的会话。Windows 独立桌面会话、未开放接口的 Mac 线程和普通独立终端可通过授权远控继续操作原窗口。客户端不会扫描其他进程、恢复对话副本或强制重启。新任务可以使用 hapi codex 启动。

### 断开与隐私

- 控制台保持打开。约 8 秒一次心跳，原先的设备令牌留在当前用户目录。Ctrl+C 正常退出时分离本助手创建的桥接进程，不退出原有 Codex。异常退出时检查 HAPI 里的附加状态，必要时在原机执行 hapi detach 加 HAPI 会话 ID。
- 画面只在本机明确选定共享区域后向已登录的单个查看窗口提供。工作台内存短暂持有最新 JPEG，最大约 3 帧/秒。局域网通过 HTTPS 传输，本机回环可使用 HTTP。画面不写入磁盘、事件流、审计日志或设备文件。工作台本身能看到共享内容，请仅连接可信主机。
- 点击「停止共享」或「结束查看」清除画面。异常失联约 10–12 秒后清理。关闭共享页可随时停止本机采集。浏览器可见范围内的敏感信息也会传送，请优先选窗口。
- 工作台移除设备会撤销上报令牌和画面，助手收到拒绝后退出。已经启动的第三方远控连接、邀请和独立 HAPI 登录必须在原服务中另行撤销。使用 --forget 清除本地配对记录。
- 工作台重启后在原地址重新开启局域网上报。更换地址、证书或主机后请移除旧设备并重新配对。局域网证书有效期 180 天。只在受信网络开启入口。

## 构建和验证

Apple 芯片 Mac 上准备 .NET 10 SDK、Node.js 22、OpenSSL、pkgbuild、zip 和 Chrome。运行 npm ci、npm run build、bash scripts/package.sh，产物和校验清单位于 artifacts/。详见 [测试说明](VALIDATION.md)。
