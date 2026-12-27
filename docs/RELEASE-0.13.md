## MultiWork 0.13.0 Alpha 1

手机和平板可以通过系统浏览器跨网访问同屏。管理电脑与手机均无需安装 Tailscale、注册中转服务账号、配置证书或设置路由器端口映射。跨网功能用于临时测试，管理电脑与被控电脑之间仍使用原有配对方式。

### 使用步骤

1. 管理端和助手建议同时升级。Windows x64 下载安装程序，Apple 芯片 Mac 下载 PKG，安装前核对 SHA256SUMS。
2. 管理电脑展开「手机、平板或其他电脑访问同屏」，阅读说明并同意本次使用 Tunnelmole 临时入口，点「生成跨网二维码」。
3. 5 分钟内扫码，核对浏览器地址。两端核对 6 位确认码，90 秒内在管理机确认。每次只允许一个浏览器访问，最多 30 分钟。
4. 在被控电脑授权共享，在手机或平板选择画面。键鼠操作仍需原机单独确认，最长 10 分钟。用完点「关闭访问入口」。

### 适用范围

- 临时入口默认关闭。默认使用 [Tunnelmole](https://tunnelmole.com/docs/)，也可以选择 Cloudflare，安装包内置 cloudflared 2026.12.2。所选服务商提供临时域名、网页和 HTTPS 转发，能看到连接信息。中转的画面、输入和设备状态另行加密。请在信任该服务并接受其条款时使用，不要转发二维码。
- 入口不提供管理设置、配对、会话文本或直接审批接口。屏幕内容可能包含敏感信息，请核对原机共享范围。
- 两条临时线路均依赖第三方服务，没有持续可用性保证。管理电脑连接 Tunnelmole 使用 TCP 8083，[Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) 使用 TCP 7844。切换服务需重新同意。WebRTC 无法直连时自动回退到加密 JPEG，跨网速度受线路影响。普通局域网和 Tailscale 仍可选择。
- Windows 安装包无发行商签名，Mac 应用使用本地临时签名，安装包未经 Developer ID 签名和公证。

[操作说明](https://github.com/hxmsuper/MultiWork/blob/v0.13.0-alpha.1/docs/PAIRING.md) · [测试范围](https://github.com/hxmsuper/MultiWork/blob/v0.13.0-alpha.1/docs/VALIDATION.md) · [cloudflared](https://github.com/cloudflare/cloudflared/tree/2026.12.2) · [HAPI](https://github.com/tiann/hapi/tree/v0.37.4) · [RustDesk](https://github.com/rustdesk/rustdesk/tree/1.5.5) · [Node.js](https://github.com/nodejs/node/tree/v22.24.0)
