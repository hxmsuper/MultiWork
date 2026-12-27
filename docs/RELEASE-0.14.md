## MultiWork 0.14.0 Alpha 1

扫码和原机授权流程保持不变。选中一台电脑后优先使用 WebRTC 传输画面和已授权的操作。跨网模式默认即时点击，画面上方显示播放帧率、直连或中继、网络往返时间。需要双击放大时可以关闭即时点击。管理机与被控电脑的配对方式不变。

### 实测结果

公网扫码入口通过 Tunnelmole，两个同机浏览器间的媒体连接用 10 Mbps 网络模拟。720p 合成画面，30 帧档，实测 RTT 83 毫秒时平均 31.1 帧/秒，画面延迟中位数 76 毫秒、P95 为 103 毫秒，8 次点击至模拟接收端为 43–45 毫秒。从点开画面到显示快速控制约 11.8 秒。上述数据未覆盖实体手机和两条独立宽带，也不包括实际应用对输入的响应。

另一组隔离测试中，RTT 152 毫秒时平均 31.6 帧，画面延迟 P95 为 135 毫秒。RTT 323 毫秒时 P95 达到 218 毫秒。无法保证任意网络下都有 30 帧与低于 200 毫秒的延迟。

### 使用步骤

1. 请同时升级管理端和连接助手。Windows x64 下载安装程序，Apple 芯片 Mac 下载 PKG，安装前核对 SHA256SUMS。
2. 管理电脑展开「手机、平板或其他电脑访问同屏」，阅读说明并同意本次使用 Tunnelmole 临时入口，点「生成跨网二维码」。
3. 5 分钟内扫码，核对浏览器地址。两端核对 6 位确认码，90 秒内在管理机确认。每次只允许一个浏览器访问，最多 30 分钟。
4. 在被控电脑授权共享，在手机或平板选择画面。键鼠操作仍需原机单独确认，最长 10 分钟。用完点「关闭访问入口」。

### 适用范围

- 临时入口默认关闭。使用 [Tunnelmole](https://tunnelmole.com/docs/)。服务商提供临时域名、网页和 HTTPS 转发，能看到连接信息。中转的画面、输入和设备状态另行加密。请在信任该服务并接受其条款时使用，不要转发二维码。
- 入口不提供管理设置、配对、会话文本或直接审批接口。屏幕内容可能包含敏感信息，请核对原机共享范围。
- 临时线路依赖第三方服务，没有持续可用性保证。管理电脑连接 Tunnelmole 使用 TCP 8083。跨网连接会向对端和 [Cloudflare STUN](https://developers.cloudflare.com/realtime/turn/faq/) 透露网络地址。严格 NAT 环境可由管理员选配自管 TURN 中继，无内置付费账号。WebRTC 无法建立时自动回退到加密 JPEG，仍可能出现秒级延迟。普通局域网和 Tailscale 入口仍可选择。
- Windows 安装包无发行商签名，Mac 应用使用本地临时签名，安装包未经 Developer ID 签名和公证。

[操作说明](https://github.com/hxmsuper/MultiWork/blob/v0.14.0-alpha.1/docs/PAIRING.md) · [测试范围](https://github.com/hxmsuper/MultiWork/blob/v0.14.0-alpha.1/docs/VALIDATION.md) · [HAPI](https://github.com/tiann/hapi/tree/v0.37.4) · [RustDesk](https://github.com/rustdesk/rustdesk/tree/1.5.5) · [Node.js](https://github.com/nodejs/node/tree/v22.24.0)
