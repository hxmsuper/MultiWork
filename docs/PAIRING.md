# 配对与授权 · 0.5.0-alpha.1

在开机运行的管理电脑上先按 [部署说明](DEPLOY.md) 启动本版工作台。建议同一可信局域网。其他电脑只安装连接助手。首次使用 Codex 前需在目标电脑登录 Codex，系统录屏和辅助功能权限由本人授予。配对不分发管理员密钥、模型凭据或 HAPI Hub 令牌。

## 安装与配对

1. 管理电脑打开 http://127.0.0.1:4179，登录后选「局域网配对」中与目标电脑同网段的地址。确认后，在该地址的 TCP 4181 开放设备专用 HTTPS 入口。主机需要支持 req -addext 的 OpenSSL。已部署 publicOrigin 时直接用「添加电脑」。本机测试码不能跨机器使用。
2. 在目标电脑从 [GitHub Releases](https://github.com/hxmsuper/MultiWork/releases) 下载，核对 SHA256SUMS。Windows x64 解压 ZIP 后运行 Install.cmd，后续打开 %LOCALAPPDATA%\MultiWork\MultiWork.exe。Apple 芯片 Mac 安装 PKG 后打开 /Applications/MultiWork/Connect.command。自包含运行时，无需另装 .NET。预发布包没有开发者签名或公证，如系统限制请从可信源码构建，不需要关闭防护。
3. 在前台助手粘贴完整配对码，核对工作台地址后输入别名。配对码携带工作台地址、随机码，以及局域网证书指纹。通过可信渠道传递，每个码 5 分钟内只能使用一次。下一台电脑重新生成。连接助手不会自动开机启动。
4. 选择本次运行的授权。默认按回车跳过。确认后返回工作台的「已配对电脑」卡片操作。另有可选的最近 8 条记录更新时间提示，只为辅助判断本机活动。

## 授权步骤

1. **Codex**。输入 y 开始选择。发现已配置的 HAPI 时，输入 y 复用它，回车选择隔离模式。复用模式需要与管理电脑共用 Hub 和命名空间。无配置时默认隔离。支持的 Mac 线程按编号选择，工作台设备卡片点「内置 HAPI · 发送任务」。管理端确认后可发出任务，可能修改文件。审批留在原电脑。消息不自动重试，未确认时先检查原窗口。
2. **远程桌面**。输入 y 打开随包 RustDesk，自动获取数字 ID，失败时可填写本机 ID。使用 RustDesk 的网络和原有授权策略，检查本机权限设置后再批准对方。管理端点击 RustDesk 连接，若浏览器没有协议处理程序，直接打开同一包中的 RustDesk，输入卡片显示的数字 ID。Mac 在 /Applications/MultiWork/RustDesk.app，Windows 在 %LOCALAPPDATA%\MultiWork\RustDesk.exe。手机、平板要控制键鼠仍需兼容客户端。无需向 MultiWork 提供远程密码。退出助手或移除设备后应单独断开 RustDesk。
3. 输入 a 可改用已有的 MeshCentral、AnyDesk。[Mesh 清单与邀请](DEPLOY.md) 由管理端配置。授权绑定对应节点后在原站登录。AnyDesk 支持读取本机数字 ID，或手动填写。这两个客户端不随包分发。
4. **只看画面**。在最后一项输入 y，浏览器选择窗口或屏幕。工作台点击「查看共享屏幕」，不传音频和键鼠。

### Windows 和无共享接口的 Mac

授权跟踪时，仅从当前用户最近 12 个符合命名规则的 Codex 记录选择，最多 8 个。按修改时间和线程末 8 位核实。助手在所选记录最后 256 KiB 中提取最近一条可识别助手回复，最多 2000 字。敏感信息也可能包含在回复中。不会上传用户消息、工具结果或整个日志。只读模式不能证明进程仍在运行，未写入记录的内容不可见。可用 RustDesk 操作原窗口，不启动第二个会话。

设备授权期间约 1.8 秒上报一次跟踪结果。工作台在内存短暂保留最新回复，登录后的详情接口按需读取，失联 20 秒后过期，撤销时立即清除。任务按设备和当前附加会话校验，只交付一次，18 秒无确认即超时。内置 Hub 使用随机回环端口和独立临时目录，助手正常退出时关闭 Hub 并清理目录。异常终止时请检查遗留的 HAPI 进程及临时目录。

### 无中断接入的边界

- macOS 的 [HAPI 实验性 attach](https://hapi.run/docs/guide/codex-shared-sessions) 要求已有兼容的 Codex app-server、当前用户私有 Unix socket、持久化且已加载的主线程。助手只列举合格线程，逐项附加选中的编号，最多 8 个。不会启动外部引擎、冷恢复、导入历史、修改桌面登录环境、终止现有回合或自动批准。
- 默认读取当前用户的 HAPI_HOME/settings.json（默认 ~/.hapi），使用 HAPI_API_URL 或已有本地配置。优先选择随包 CLI，另在 /opt/homebrew/bin、/usr/local/bin 和 ~/.local/bin 中寻找，可用 MULTIWORK_HAPI_BIN 指定绝对路径。默认接口是 CODEX_HOME/app-server-control/app-server-control.sock，CODEX_HOME 缺省为 ~/.codex；可用 MULTIWORK_CODEX_SOCKET 指定本机既有私有 socket。不要使用他人提供的可执行文件或套接字。
- Windows 支持关联已经在 HAPI 中运行的会话。Windows 独立桌面会话、未开放接口的 Mac 线程和普通独立终端可通过授权远控继续操作原窗口。客户端不会扫描其他进程、恢复对话副本或强制重启。新任务可以使用 hapi codex 启动。

### 断开与隐私

- 控制台保持打开。无跟踪任务时约 8 秒一次心跳，原先的设备令牌留在当前用户目录。Ctrl+C 正常退出时分离本助手创建的桥接进程，不退出原有 Codex。异常退出时检查 HAPI 里的附加状态，必要时在原机执行 hapi detach 加 HAPI 会话 ID。
- 画面只在本机明确选定共享区域后向已登录的单个查看窗口提供。工作台内存短暂持有最新 JPEG，最大约 3 帧/秒。局域网通过 HTTPS 传输，本机回环可使用 HTTP。画面不写入磁盘、事件流、审计日志或设备文件。工作台本身能看到共享内容，请仅连接可信主机。
- 点击「停止共享」或「结束查看」清除画面。异常失联约 10–12 秒后清理。关闭共享页可随时停止本机采集。浏览器可见范围内的敏感信息也会传送，请优先选窗口。
- 工作台移除设备会撤销上报令牌和画面，助手收到拒绝后退出。已经启动的第三方远控连接、邀请和独立 HAPI 登录必须在原服务中另行撤销。使用 --forget 清除本地配对记录。
- 工作台重启后在原地址重新开启局域网上报。更换地址、证书或主机后请移除旧设备并重新配对。局域网证书有效期 180 天。只在受信网络开启入口。

## 构建和验证

Apple 芯片 Mac 上准备 .NET 10 SDK、Node.js 22、OpenSSL、pkgbuild、zip 和 Chrome。运行 npm ci、npm run build、bash scripts/package.sh，产物和校验清单位于 artifacts/。详见 [测试说明](VALIDATION.md)。
