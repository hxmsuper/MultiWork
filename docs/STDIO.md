# 仅 stdio 的会话接入验证

0.9.0-alpha.1 的审批采用浏览器远控原窗口。Windows x64 连接助手编译成功。运行环境为 macOS arm64，使用原生 Codex CLI 0.178.0-alpha.5、0.180.0 和 0.181.0-alpha.29、临时工作目录、模拟 Responses 服务与 390 × 844 的 Chrome 触控视口。原桌面客户端由测试程序模拟。Windows 自动化使用固定版本的原生 CLI 和 Edge。自动发现桌面安装路径、真实系统输入及物理设备尚未实测。

## 观察结果

| 检查 | 结果 |
| --- | --- |
| 原进程已开始第二轮，随后配对 | 进程和线程不变。撤权后原客户端仍可继续发起任务 |
| 近期对话 | 按授权读取指定记录中的用户和助手消息。验证新版 item_completed、旧版事件、工具输出过滤和未授权提示词隔离 |
| 原线程正在等命令审批 | 浏览器加入后续消息，原进程的队列可见。测试程序在原连接批准固定 echo 后，该轮完成，原进程自动执行后续消息一次 |
| 空闲线程 | 三版均由浏览器提交新消息，原进程自动取走并执行一次，工作台收到回复。期间未调用 turn/start、queue/start 或 resume |
| 其他进程的实时控制 | thread/read 有历史，状态 notLoaded。thread/loaded/list 为空。turn/steer 返回 thread not found。thread/resume 报已有活动写入者 |
| 浏览器远控审批 | 共享前没有操作入口。只读画面不能发送键鼠。单独授权后，手机视口点击模拟原窗口的批准按钮，原客户端收到对应坐标并提交一次决定，随后撤销控制 |
| 已开启控制套接字的对照组 | 既有测试可在原连接上发送后续任务并逐条审批，不能用于证明纯 stdio 支持 |

### 空闲线程为何也能接收消息

最初只观察了 5 秒，未见自动启动。复查[上游队列监听器](https://github.com/openai/codex/blob/1febf8ac6c58811497013493c99c1983bc0ab2e7/codex-rs/ext/queue/src/service.rs#L155-L229)后，把观测窗口延长到 26 秒。运行中的 Codex 约每 10 秒检查一次跨进程的队列变化。测试脚本核对原客户端的状态确实为 idle，并以唯一消息文本核对新轮次、相同线程、完成次数和页面回显。原客户端未收到额外的启动指令。

| CLI 版本 | 一次实测中从浏览器发起提交到原线程完成模拟响应 |
| --- | --- |
| 0.178.0-alpha.5 | 4.103 秒 |
| 0.180.0 | 4.102 秒 |
| 0.181.0-alpha.29 | 3.923 秒 |

独立测试中，两版较早的 CLI 在约 9.7 秒后才取走消息。时间取决于轮询时点，模拟模型的耗时也不能代表实际服务。已关闭、未加载或被中断的线程可能继续积压。入队确认只表示消息被 Codex 保存。

用户授权 q1 后，助手通过本机 Codex 的 thread/queue/list 检测能力，用 thread/queue/add 提交文本并核对确认标识，不直接修改日志或数据库。仅在测试中对独立临时线程探测恢复与即时发送的限制。产品不执行这两项探测。当前仅有队列确认，尚无对原进程存活或实际执行的保证。

### 浏览器审批和原生接口的边界

三个版本均核对过原生审批归属。默认在配对授权后触发审批。增加 `--approval-before-pairing` 时，先等待原客户端收到请求，再启动第二进程和配对助手。两种顺序下都只有原客户端收到一条请求。

远控测试在原客户端的合成屏幕上绘制实际的测试命令，用第二个浏览器上下文打开工作台，经共享、授权、触控、坐标换算和模拟输入接收器，核对点击落在「Allow once」按钮范围内。测试程序仅对隔离模型固定的 echo 请求作答。核对原会话输出、授权撤销、排队消息消费和原进程连续性。测试没有捕获用户桌面或发送真实系统输入。Windows 还会检查定位请求匹配目标线程，不实际唤起协议处理程序。

三版在当前命令等待确认期间，原客户端查询的线程带有 waitingOnApproval，另一个进程读取同一 ID 只得到 notLoaded。工作台入队后再次检查，原审批仍挂起。测试只通过原客户端响应固定测试命令。查看 0.180.0 和 0.181.0-alpha.29 生成的实验性 ClientRequest 定义，两者方法名集合一致，均有 200 项。

[上游的待审批请求重发](https://github.com/openai/codex/blob/1febf8ac6c58811497013493c99c1983bc0ab2e7/codex-rs/app-server/src/request_processors/thread_lifecycle.rs#L1415-L1427)使用原服务的待处理请求表。[审批响应校验](https://github.com/openai/codex/blob/1febf8ac6c58811497013493c99c1983bc0ab2e7/codex-rs/app-server/src/outgoing_message.rs#L809-L853)会确认当前连接属于该请求的接收方，消息队列没有对应的审批回传能力。

[App Server 协议](https://developers.openai.com/codex/app-server/)要求由收到请求的客户端响应审批。独立客户端不能用历史文件回答另一条连接的请求。[PermissionRequest 钩子](https://developers.openai.com/codex/hooks/)在发起审批前触发，本地钩子需单独审阅信任，无法转交已发出的请求。本版没有修改信任配置。纯 stdio 会话使用原窗口处理审批，原生审批按钮仅用于已开放兼容控制接口并单独授权的会话。

## 复现

安装项目依赖并构建 Web 后，用 .NET 10 将连接助手发布到独立测试目录。测试只使用新建的临时 CODEX_HOME。浏览器测试只捕获合成的审批窗口，使用模拟输入接收器。

macOS 使用 Chrome。MW_CODEX_EXE 可指向可信的原生 Codex 绝对路径。

```sh
npm ci
npm run build
dotnet publish apps/companion -c Release -r osx-arm64 -o artifacts/stdio-test/osx-arm64
MW_TEST_ARTIFACTS=artifacts/stdio-test node --import tsx tests/stdio-isolation.ts
node --import tsx tests/stdio-isolation.ts --approval-before-pairing
```

Windows 使用 Edge，在项目根目录的 PowerShell 中执行以下命令。测试变量只用于指定临时安装的 CLI，不验证桌面程序自动发现。

```powershell
npm ci
npm run build
dotnet publish apps/companion -c Release -r win-x64 -o artifacts/stdio-test/win-x64
$testRoot = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
npm install --prefix $testRoot --ignore-scripts --no-audit --no-fund @openai/codex@0.180.0
$env:MW_CODEX_EXE = (Get-ChildItem $testRoot -Filter codex.exe -Recurse | Select-Object -First 1).FullName
if (!$env:MW_CODEX_EXE) { throw "Missing native Codex executable" }
$env:MW_TEST_ARTIFACTS = "artifacts/stdio-test"
node --import tsx tests/stdio-isolation.ts
node --import tsx tests/stdio-isolation.ts --approval-before-pairing
```
