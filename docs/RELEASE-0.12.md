## MultiWork 0.12.0 Alpha 1

管理端和各台连接助手请一起升级。Windows x64 下载 Setup.exe，Apple 芯片 Mac 下载 PKG，安装前核对 SHA256SUMS。

### 流畅远控

- 选中一台电脑后默认尝试 30 帧/秒 WebRTC 直连，可切到 60 帧/秒。界面显示实际播放帧率。其他电脑保持低带宽预览。无法直连时自动切换为按画面大小调速的 JPEG，也可手动选择低频兼容模式。
- 原机授权后可开启「即时点击」，省去等待双击的 350 毫秒。此时双击也会发给目标电脑，请通过按钮放大。
- 同机浏览器合成 720p 动画的一次测试中，30 和 60 档分别测得 27.3 和 54.7 帧/秒，画面延迟中位数分别为 43 和 31 毫秒。即时点击到模拟输入端响应中位数为 33 毫秒。实际表现受设备、网络和内容影响，未在实体手机或跨机网络测量。

### 手机和平板扫码

1. 管理电脑展开「手机、平板或其他电脑访问同屏」，选择连接方式。已配置 Tailscale 的设备可以选择自动取证书。需要同一网络、MagicDNS、HTTPS 及本机权限，机器域名会进入公开证书透明度日志。普通局域网仍需访问设备信任本机证书。遇到证书警告请停止连接。
2. 5 分钟内用相机扫码，核对地址后打开浏览器。二维码和手输码仅可使用一次。核对两端显示的 6 位确认码后，在管理机批准 30 分钟访问。每台电脑只允许一个查看者，原机仍需单独授权共享和控制。

使用真实浏览器、隔离配对、合成画面与模拟输入验证。自动证书路径使用测试证书和模拟 CLI 验证，未进行真实签发。Windows 安装包无发行商签名，Mac 应用使用本地临时签名，安装包未经 Developer ID 签名和公证。

[配对与使用](https://github.com/hxmsuper/MultiWork/blob/v0.12.0-alpha.1/docs/PAIRING.md) · [测试范围](https://github.com/hxmsuper/MultiWork/blob/v0.12.0-alpha.1/docs/VALIDATION.md) · [Tailscale HTTPS](https://tailscale.com/docs/how-to/set-up-https-certificates) · [HAPI](https://github.com/tiann/hapi/tree/v0.37.4) · [RustDesk](https://github.com/rustdesk/rustdesk/tree/1.5.5) · [Node.js](https://github.com/nodejs/node/tree/v22.24.0)
