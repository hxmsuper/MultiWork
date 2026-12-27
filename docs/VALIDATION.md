# 0.13.0-alpha.1 验收

- 延续前版桌面回归和 20 项单元与接口测试。安装版检查内置 cloudflared 版本、默认关闭、缺少同意时拒绝启动、切换服务商时清除勾选。跨网 JPEG 对原机持续上报的相同画面不重复传图。变化的画面只在当前窗口和授权有效时接受近期发出的帧，超过时限的输入会被拒绝。没有自动重放输入。
- 构建后运行 node --import tsx tests/internet.ts。在回环地址模拟 HTTPS 转发，检查错误密钥、重放、来源、主机、禁止明文访问、管理 API 隔离、待确认、单次授权、切换测试帧、触控、平板横屏、隧道中断和释放共享。
- 公网验证需主动执行 node --import tsx tests/internet.ts --external。它向 Tunnelmole 注册临时地址，使用 Chromium 正常验证证书。测试只连接合成画面和内存输入记录器，结束时关闭。加 --cloudflare 可测试备用线路，需先完成本平台图形打包。原仓库推送以 -public-smoke 结尾的测试分支会在 macOS CI 跑备用线路的隔离公网验证。常规主分支、标签和拉取请求只跑模拟线路。
- 本地网络无法连通 Cloudflare 边缘的 7844 端口。Tunnelmole 真实公网测试使用同机浏览器经公网服务往返，未用实体手机、平板、两条独立宽带或真实键鼠。公网回退延迟与带宽随线路而变化，不能据此保证帧率。

# 0.12.0-alpha.1 验收

- 延续上一版回归。19 项接口与单元测试增加单路视频协商、错误帧率、跨屏和跨窗口隔离、撤销等待、输入仅投递一次，以及 Tailscale CLI 模拟输出、临时证书与域名不匹配测试。
- 安装包测试 `node --import tsx tests/gui.ts` 运行两个隔离实例。浏览器使用合成媒体和测试权限，允许多网卡测试机枚举本地接口。产品不申请摄像头权限。1280 × 720 动画在画面上编码毫秒时间戳，接收端从视频像素读回，每档采样 60 次，约 3 秒。按浏览器总视频帧减丢帧计算帧率，以同机时钟估算画面年龄。即时点击从自动化点击发起计到模拟输入端响应，取 7 次中位数。
- 本机一次运行中，30 档测得 27.3 帧/秒，延迟中位数 43 ms，P95 为 76 ms。60 档为 54.7 帧/秒、31 ms、49 ms。即时点击中位数 33 ms。关闭 WebRTC 后 1.5 秒内发送 42 张不同 JPEG。直连测试要求实际连续播放，CI 虚拟机性能波动，因此帧率和延迟作为实测值报告，不保证满帧。
- 测试从安装版管理页面的 SVG 解码真实回环邀请，平板浏览器访问后检查地址清理、一次性凭据失效和确认流程。`tests/wall.ts` 继续覆盖手动访问码与触控。回环证书使用隔离测试上下文，未在真实 Tailscale 网络申请证书，也未使用实体手机、平板、物理键鼠或跨机网络测量。

# 0.11.0-alpha.1 验收

1. 执行 `npm run build`、`npm test`、`npm run test:browser` 和前版 Codex 回归。17 项单元与接口测试覆盖预览禁用输入、切换后清除待发操作、隐藏画面停止缓存、重新聚焦需获取新帧。
2. 构建连接助手后运行 `node --import tsx tests/wall.ts`。以 9 个独立配对身份生成互不相同的测试帧，检查画面归属、更新、4 种布局、翻页、AI 提示、单独撤销、双击拦截、焦点隔离、独立窗口及回收。HTTPS 移动入口使用 4 个独立画面，验证访问码、二次确认、来源限制、管理接口隔离、触控和关闭。覆盖宽度 360、390、820、844、1180 和 1440 像素。
3. `node --import tsx tests/gui.ts` 使用打包后的实际助手和合成视频源，校验接收端 JPEG 的自然宽度从 512 到 1280 再到 512。Windows CI 在安装后测试并卸载。Mac CI 先展开安装包并检查签名，再运行包内程序。标签工作流只在各平台通过后生成预发布草稿，比较校验清单和线上摘要后公开。
4. 测试浏览器仅对临时回环测试证书使用隔离上下文。没有验证实际手机证书信任、九台物理设备、真实屏幕、键鼠或公网链路。纯 stdio 会话无法自动感知原客户端待审批状态。

# 0.10.0-alpha.1 验收

- 执行前一版的完整回归，再运行 `node --import tsx tests/gui.ts`。可用 MW_GUI_EXE 指向已安装程序。测试在不同临时目录启动两个独立实例，以浏览器验证管理端和窄屏助手。覆盖一次性启动凭据、未登录拒绝、证书生成、配对码重放拒绝、中文设备名、列表排序变化、未选会话隔离、队列不可用时只读、屏幕授权入口、重新打开、断开重选和更换管理端。
- 执行 `node --import tsx tests/stdio-isolation.ts --gui-agent` 验证图形助手的授权输入。真实 Codex app-server 配合本地模拟模型验证排队发送、窗口审批交接、原任务和进程连续性。合成画面与模拟键鼠覆盖交互，不会操作用户桌面。
- Windows 工作流使用 Inno Setup 生成安装程序，在隔离 runner 中静默安装，检查开始菜单快捷方式并使用其目标执行上述测试，最后静默卸载。macOS 用 pkgutil 展开安装包，核对资源、Info.plist 和 codesign 深度校验结果，再启动包内程序测试。
- 本轮没有在实体 Windows、多显示器、手机和平板上操作，没有验证系统安装提示、公证、真实录屏或辅助功能授权。图形版默认使用本机工作台，跨设备浏览器管理仍需单独部署受信 HTTPS。

# 0.9.0-alpha.1 验收

新增仅 stdio 会话与浏览器远控审批的两种时序测试。步骤和验证边界见 [stdio 接入验证](STDIO.md)。Windows 测试使用原生 Codex app-server、独立 CODEX_HOME 和 Edge。自动化验证排队和原进程连续性，屏幕与系统输入由测试程序模拟。真实桌面安装路径和系统权限需另行验证。

运行 `npm run build`、`npm test`、`npm run test:browser`、`node --import tsx tests/companion.ts` 和下文的共享套接字、WebSocket、外部及内置 HAPI 流程。核对下载包的 SHA256SUMS、ZIP 内容及 PKG 解包后可执行文件。

# 0.8.0-alpha.1 验收

新增审批票据过期、跨线程和动作范围检查。测试命令沿用下文，另执行 dotnet build tests/socket-owner -c Release 和 MW_LOCAL=1 MW_OWNER=1 node --import tsx tests/flow.ts。Mac 需设置 MULTIWORK_HAPI_BIN，Windows CI 自动使用隔离的 Codex CLI。

私有套接字测试使用独立 CODEX_HOME，启动监听 unix:// 的真实 app-server，原客户端创建任务。助手未配置 TCP 端口，运行中接入后验证忙碌保护、对话文字、同线程后续任务和单次命令审批。模型由本地服务模拟，命令只输出固定测试标记。撤销后原客户端继续下一轮。测试客户端位于 tests/socket-owner，不进入安装包。该测试不代表所有桌面版都默认开放此接口。未验证实体 Windows 桌面应用。

# 0.7.0-alpha.1 验收

- 原有 13 项测试加上多屏切换、旧帧与未选线程拒绝测试，共 14 项。tests/companion.ts 用模拟记录检查无 WebSocket 时的授权、线程限制和撤销。不会触发操作系统协议处理程序。
- 三种 flow.ts 模式使用两路不同宽度的合成画面。验证切换至第二屏后拖动、滚轮和组合键的消息投递。Mac 生成 CoreGraphics 事件但不向桌面派发，Windows 使用模拟输入接收器。
- [实体设备验收](HARDWARE-0.7.md)单独记录。Windows 原生 app-server 测试不代表已验证桌面深层链接或真实键鼠。

# 0.6.0-alpha.1 验收

- 运行 npm run build、npm test、npm run test:browser 和 tests/companion.ts。桌面测试覆盖缺少授权、其他查看者、错误坐标、控制字符、过期帧、队列去重和撤销。
- 在既有 flow.ts 环境增加 MW_DIRECT=1，使用原生 Codex 回环 WebSocket。Windows CI 从固定版本官方 npm 包定位 codex.exe。测试在第一轮进行中附加，验证忙碌时拒绝发送，完成后在同一线程提交第二轮，撤销配对后原客户端完成第三轮。
- 浏览器使用 390 或 820 像素宽的触屏上下文、合成画面、模拟原生输入接收器。覆盖本机授权、点按、中文输入和撤销。未使用真实移动设备、物理鼠标键盘或用户桌面。模型响应来自本机测试服务。

# 0.5.0-alpha.1 验收

沿用以下构建与测试命令。新增 1 项服务端测试，验证按设备和线程限制投递、拒绝伪造 ID、单次交付、回复不进入快照以及撤销。给 flow.ts 加 MW_EMBEDDED=1 时，助手使用空 HAPI 目录和随包二进制，在工作台直接发出后续任务，使用本地模型响应验证原线程。两种模式均已在 Mac 验证。

tests/companion.ts 使用合成的 Codex 追加日志，覆盖用户输入过滤、半行忽略、最新回复更新和只读限制。MultiWork --check-hub 验证随包 Hub 的回环启动、认证与清理。未执行物理 Windows Codex 桌面接管或跨电脑 RustDesk 键鼠测试。

# 0.4.0-alpha.1 验收记录

- 构建后执行 `npm test`（11 项）、`npm run test:browser` 和已配置本机服务的 `MW_REAL=1 node --import tsx tests/live-browser.ts`，均通过。
- 在 Apple 芯片 Mac 运行 `bash scripts/package.sh` 后执行 `node --import tsx tests/companion.ts`。验证 HTTPS 配对、心跳、再次运行无需重新配对、授权和撤销。使用 pkgutil --expand-full 比对发布程序和声明文件，使用 unzip -t 检查 Windows 压缩包。
- macOS 上将 MULTIWORK_HAPI_BIN 指向 HAPI 原生程序，PATH 提供 Codex 和 Chrome 所需环境，运行 `node --import tsx tests/flow.ts`。HAPI 0.37.4 与 Codex 0.178.0-alpha.5 通过运行中附加、原线程继续交互、分离后继续工作，以及两个浏览器上下文之间 HTTPS 画面传输与停止测试。
- 模型响应来自本地测试服务，画面来自合成图像。未验证不同物理电脑间的外部远控、操作系统安装授权或真实键鼠输入。参见[配对边界](PAIRING.md)。

# 0.2.0-alpha.1 验收记录

2026-12-27。区分真实服务测试与协议夹具，禁止把本地测试数据放进仓库。

| 范围 | 证据 | 限制 |
| --- | --- | --- |
| HAPI 0.37.4 + Codex CLI 0.178.0-alpha.5 | 在 macOS 独立目录启动 Hub 与真实 ChatGPT 登录的 CLI 会话，收到模型回复。读取 /api/sessions、/api/machines 和事件流，观察到 thinking 从 false 到 true 再恢复。会话链接返回 HTTP 200 | 验证的是 HAPI 启动的会话，未接管官方桌面进程 |
| MeshCentral 1.3.1 | 独立回环实例认证成功，nodes 返回空清单 | 未安装远控代理。在线位、绑定及跳转地址由 WebSocket 夹具验证，未测真实画面或键鼠控制 |
| 多屏与小屏 | Chrome 独立页面、窗口固定、退出撤销、模拟断线恢复，320/390/768/1440 CSS 像素宽度无水平溢出 | 未做实体三机、平板、手机和不同操作系统实测 |
| 私网入口 | 本机 HTTPS 临时证书握手、域名匹配、登录、Secure Cookie、认证后快照和跨来源拒绝 | 未开放用户网络或在外网测试 |

## 复现

```sh
npm ci
npm run build
npm test
npm run test:browser
```

测试需要 Chrome 和支持 req -addext 的 OpenSSL。CI 使用合成数据与本机临时端口。真实验证在完成 [本地接入](DEPLOY.md) 且存在一个 Codex 会话后按需运行：

```sh
MW_REAL=1 node --import tsx tests/live-browser.ts
```

该测试读取 .multiwork/live.json，在临时回环端口创建独立实例，使用真实上游只读查询和新的浏览器上下文，不发送提示词或批准请求。若配置了 MeshCentral 也检查连接。测试结束关闭测试应用和浏览器。

实体验收仍需在已授权环境中完成。分别断开 Runner、Hub 和 MeshAgent，检查待办去重、过期状态和恢复。打开两台已绑定机器的同名项目，核对独立窗口与目标桌面，再在手机和平板验证触控与锁屏恢复。未完成这些检查前不声明生产环境可用。
