# MultiWork 二次开发可行性评估

2026-12-27 · 针对同一人管理三台开发机的场景。以下为静态源码审阅及官方资料对照，未部署服务、配对设备或连接真实会话。

## 决策

先做一个手机上能回答“现在轮到我处理什么”的页面。以 HAPI 作为任务来源，按需连接 MeshCentral。先试用原版 HAPI，再决定是否维护自己的界面。三个产品分别保留登录与授权，第一版只汇总状态，操作返回原应用。若只需要手机操作 Codex，先用 [Codex Remote](https://developers.openai.com/blog/mastering-codex-remote-for-engineering) 作对照。

## 设备侧

审阅 [MeshCentral ae70291](https://github.com/Ylianst/MeshCentral/tree/ae7029140d9c4785a166ad1785940be73c6264f8)。服务端管理设备组，每台机器另装 MeshAgent。只有需要远程桌面、终端或文件管理时才值得引入这个高权限组件。手机先用原站打开目标设备，验证触控、键盘、缩放及 macOS 屏幕录制和辅助功能权限。不要在第一版重写桌面传输或嵌入带登录凭据的 iframe。

| 入口 | 实现证据 | 对 MultiWork 的意义 |
|---|---|---|
| 设备清单 | [meshctrl.js 1441–1451](https://github.com/Ylianst/MeshCentral/blob/ae7029140d9c4785a166ad1785940be73c6264f8/meshctrl.js#L1441-L1451) | 先对照 ListDevices --json。长期适配可用 control.ashx 上的 WebSocket，按组请求 nodes，重连重新拉全量 |
| 设备详情 | [DeviceInfo](https://github.com/Ylianst/MeshCentral/blob/ae7029140d9c4785a166ad1785940be73c6264f8/meshctrl.js#L1779-L1786) | 组合 nodes、getnetworkinfo、lastconnect、getsysinfo。系统清单不能直接当实时 CPU 或 GPU 曲线 |
| 在线状态 | [原版界面](https://github.com/Ylianst/MeshCentral/blob/ae7029140d9c4785a166ad1785940be73c6264f8/views/default.handlebars#L3950-L3972) | conn 是位掩码，最低位表示 MeshAgent 连接。其他连接存在不能推出桌面可用 |
| 权限 | [meshuser.js](https://github.com/Ylianst/MeshCentral/blob/ae7029140d9c4785a166ad1785940be73c6264f8/meshuser.js#L43-L65) | 只给设备组清单读取权限，验证无远程执行、终端和文件操作能力。桌面只读权限与完全控制分开测试 |

[官方 CLI 连接配置](https://github.com/Ylianst/MeshCentral/blob/ae7029140d9c4785a166ad1785940be73c6264f8/meshctrl.js#L1368-L1382)设置了 rejectUnauthorized 为 false 并配置自定义检查。自建连接器应开启证书链和主机名验证，私有 CA 显式信任。只在私网验证，不向公网开放管理端口。

## 数据和权限边界

- 三台电脑无需各部署一个 Hub。选常在线主机集中部署，手机经私网访问。如果中心主机睡眠，界面显示“监控中断”，不能把全部设备标成离线。先用单用户，不做多人权限委托。
- 在后台手工绑定内部设备 ID、HAPI 实例与命名空间下的机器 ID、MeshCentral 域及 node ID。机器重装导致 ID 改变时重新确认。避免按主机名或 IP 自动合并。
- 每条任务用来源、命名空间和会话 ID 去重。保存最后观测时间、运行状态、待处理请求 ID 和成果索引。网络恢复后先取快照再核对积压事件，旧通知不得触发新审批。锁屏只显示项目别名和事件类型。
- 聚合端只对手机返回必要信息，不透传上游令牌。若上游凭据没有只读范围，独立隔离连接器，仅允许固定读取操作，承认凭据泄露仍可能造成写入。不要提供通用 API 转发。
- 项目测试程序主动输出带任务 ID、提交号、时间、通过数、失败数和可预览截图清单的 manifest。限制读取到配置的产物目录，检查真实路径和符号链接。没有报告就显示“未验收”。清理功能先做空间统计，保留数据库、会话、源码及未知归属文件。

## 许可与维护

[Apache 2.0 第 4 条](https://www.apache.org/licenses/LICENSE-2.0)要求分发时附许可证、标记修改、保留适用声明并处理上游 NOTICE。MeshCentral 主仓库许可不能代替对单独分发的 Agent、二进制及第三方依赖的核查。

[AGPL v3 第 13 条](https://opensource.org/license/agpl-v3)要求修改版在支持网络交互时，向远程交互用户显著提供免费获取该版本对应源码的机会。分发客户端还需检查分发义务。可以收费。自用试验、对外托管、捆绑发版要分别评估。不同进程和独立协议有助于维护边界，但不能单凭 HTTP 就断定独立代码不受影响。MultiWork 已明确整体开源，发版前核对各组件的许可、署名与对应源码交付。

## HAPI 接入路径

审阅 [HAPI 1845c3e](https://github.com/tiann/hapi/tree/1845c3e326b0237494a06fd066653de33a93b06c)。Hub、CLI 的 package.json 均标为 AGPL-3.0-only。建议先锁定同一提交的 Hub、Runner、CLI 和 Web，验证后再跟进发布版。主分支有功能不表示商店客户端已支持。

| 模式 | 可做 | 限制 |
|---|---|---|
| HAPI 启动新任务 | 每机 Runner 接同一 Hub，从手机指定机器和工程启动。Codex 0.154.0 起可通过同一 app-server 共享终端与手机交互 | 每次独立启动有独立执行上下文，不能由此接管其他进程 |
| macOS 桌面桥接 | 已加载的持久用户主线程可双向发消息，处理审批和提问。手动 attach 使用本机私有 Unix socket | 实验性，常规 Runner 不自动接管。自动 setup 会设置 GUI 环境变量、安装 LaunchAgent，带 --restart 会重启应用。不要先在工作机开启 |
| 历史导入 | 将原生会话记录复制到 Hub 后继续 | 原会话先关闭，避免两个写入端令历史分叉。导入涉及对话内容离开本机 |
| 其他平台已有桌面任务 | 优先保留原客户端或 Codex Remote | 未验证 Windows 桌面同等桥接。需要跨平台一致时，优先测试 Runner 启动的新任务 |

依据：[共享会话与上游验收边界](https://github.com/tiann/hapi/blob/1845c3e326b0237494a06fd066653de33a93b06c/docs/guide/codex-shared-sessions.md#L26-L142)、[附加逻辑](https://github.com/tiann/hapi/blob/1845c3e326b0237494a06fd066653de33a93b06c/cli/src/codex/shared/attached.ts#L73-L159)、[历史导入](https://github.com/tiann/hapi/blob/1845c3e326b0237494a06fd066653de33a93b06c/docs/guide/import-local-sessions.md#L25-L33)。

上游验收版本是 26.1111.21308 和 0.169.0-alpha.11.1，使用隔离配置和模拟模型，未验证真实账户长期使用。手动 detach 仅断开桥接，Stop 会中断任务。桥接线程不支持在 HAPI 中直接 fork、回退或终端附加。不要根据版本号直接判定兼容。

### 连接器契约

路径相对于 [Hub /api](https://github.com/tiann/hapi/blob/1845c3e326b0237494a06fd066653de33a93b06c/hub/src/web/server.ts#L481-L500)。以下均为当前源码的客户端接口，升级前做契约测试。

| 请求 | 用途和约束 |
|---|---|
| GET /machines | [只返回命名空间内在线机器](https://github.com/tiann/hapi/blob/1845c3e326b0237494a06fd066653de33a93b06c/hub/src/web/routes/machines.ts#L79-L89)，保留本地设备表，不能凭缺席删除设备 |
| GET /sessions | [快照](https://github.com/tiann/hapi/blob/1845c3e326b0237494a06fd066653de33a93b06c/hub/src/web/routes/sessions.ts#L228-L243)，active=true 会漏掉已结束待验收任务 |
| GET /events | [SSE](https://github.com/tiann/hapi/blob/1845c3e326b0237494a06fd066653de33a93b06c/hub/src/web/routes/events.ts#L43-L130)，保留 Last-Event-ID，回放窗口失效重取快照 |
| POST /machines/:id/spawn | [远程创建](https://github.com/tiann/hapi/blob/1845c3e326b0237494a06fd066653de33a93b06c/hub/src/web/routes/machines.ts#L223)，以后再开放，超时先查结果，避免重复创建 |
| POST /sessions/:id/permissions/:requestId/approve | [审批入口](https://github.com/tiann/hapi/blob/1845c3e326b0237494a06fd066653de33a93b06c/hub/src/web/routes/permissions.ts#L53)，初版使用 HAPI 原生交互，拒绝自动批准 |

## 三机试验和立项门槛

1. 空闲机用隔离测试账户、空仓库和原版 HAPI PWA。先测新会话，再测桌面桥接。验证来回各发一条、手机拒绝一次请求、桌面继续、断开桥接后原任务仍可运行、重连无重复。没有兼容 socket 时不改生产环境。
2. 另一台机器空闲后加入 Runner。让两台机器在同名仓库运行不同任务，分别制造等待输入、正常结束和失败。模拟手机断网、Runner 停止、Hub 重启。核对通知去重、跨机隔离及过期状态。若 HAPI 已解决，保留原界面。
3. 只有确需看游戏画面时在测试机加 MeshAgent。验证手机在外网经私网打开画面、只读账号不能执行命令、撤权后不可再访问。断开 MeshAgent 时 HAPI 任务仍应独立显示。不要直接安装到另外两台工作机。
4. 用 3 天记录至少 10 次需要人工介入的事件。比较原版 HAPI 与 Codex Remote 的处理时间、必须打开桌面的次数、漏报和误报。若至少 3 次需要跨应用找测试证据或定位机器，优先做成果收件箱。若主要是远程看屏幕，使用现成工具即可。误投、重复执行、未授权访问任一出现就暂停写操作。这些是建议判据，尚无实测数据。
