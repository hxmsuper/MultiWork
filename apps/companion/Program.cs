using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

var folder = Environment.GetEnvironmentVariable("MULTIWORK_DEVICE_HOME") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MultiWork");
var file = Path.Combine(folder, "device.json");
if (args.Contains("--gui") || (args.Length == 0 && File.Exists(Path.Combine(Gui.Resources, "desktop.cjs")) && Environment.GetEnvironmentVariable("MULTIWORK_BROWSER_TEST") != "1"))
{
    await Gui.Launch(folder);
    return;
}
Console.OutputEncoding = new UTF8Encoding(false);
if (args is ["--lan-cert", var address]) { Gui.Certificate(address); return; }
if (args is ["--gui-catalog"]) { Gui.Catalog(file); return; }
Console.WriteLine("MultiWork · 设备连接助手");
if (args.Contains("--check-displays"))
{
    Console.WriteLine($"Displays: {Pointer.Layout().Length}, input permission: {Pointer.Ready()}"); return;
}
if (args.Contains("--check-hub"))
{
    using var check = new LocalHub();
    await check.Start();
    return;
}
if (args.Contains("--forget"))
{
    File.Delete(file);
    Console.WriteLine("本机连接信息已删除。请在管理端移除该设备。");
    return;
}
string? pin = null;
using var client = new HttpClient(new HttpClientHandler
{
    AllowAutoRedirect = false,
    ServerCertificateCustomValidationCallback = (_, cert, _, errors) =>
    {
        if (pin == null) return errors == System.Net.Security.SslPolicyErrors.None;
        if (cert == null || (errors & ~System.Net.Security.SslPolicyErrors.RemoteCertificateChainErrors) != 0) return false;
        return cert.GetCertHashString(HashAlgorithmName.SHA256) == pin &&
            cert.NotBefore <= DateTime.Now && DateTime.Now <= cert.NotAfter;
    }
})
{ Timeout = TimeSpan.FromSeconds(12) };
try
{
    var config = File.Exists(file) ? JsonSerializer.Deserialize<Registration>(File.ReadAllText(file)) : null;
    Plan? plan = null;
    if (args is ["--gui-agent"])
    {
        Console.InputEncoding = new UTF8Encoding(false);
        plan = JsonSerializer.Deserialize<Plan>(Console.ReadLine() ?? "", JsonSerializerOptions.Web) ?? throw new InvalidDataException();
        if (plan.Origin != config?.Origin || (config != null && plan.Code != "")) throw new InvalidDataException();
    }
    pin = config?.Pin;
    string? invitation = null;
    bool first = config == null;
    if (config == null)
    {
        Console.Write("粘贴工作台生成的一次性配对码：");
        var parts = (plan?.Code ?? Console.ReadLine() ?? "").Trim().Split('#');
        if ((parts.Length != 2 && parts.Length != 3) || !Regex.IsMatch(parts[1], "^[A-Za-z0-9_-]{24}$") ||
            !Uri.TryCreate(parts[0], UriKind.Absolute, out var url) || url.UserInfo != "" ||
            url.AbsolutePath != "/" || url.Query != "" ||
            !(url.Scheme == "https" || (url.Scheme == "http" && url.IsLoopback)))
        {
            throw new InvalidDataException();
        }
        if (parts.Length == 3)
        {
            if (url.Scheme != "https" || !Regex.IsMatch(parts[2], "^[A-F0-9]{64}$")) throw new InvalidDataException();
            pin = parts[2];
        }
        Console.WriteLine($"目标工作台 {url.Authority}。仅发送设备别名、系统类型和在线状态。");
        Console.Write("输入设备别名确认连接（直接回车取消）：");
        var name = plan?.Name ?? Console.ReadLine()?.Trim();
        if (String.IsNullOrEmpty(name)) return;
        Console.Write("是否分享最近 8 个 Codex 记录文件的匿名标识和修改时间？不读取对话内容。[y/N] ");
        bool share = plan == null && String.Equals(Console.ReadLine()?.Trim(), "y", StringComparison.OrdinalIgnoreCase);
        var os = OperatingSystem.IsWindows() ? "Windows" : OperatingSystem.IsMacOS() ? "macOS" : "Linux";
        var origin = url.GetLeftPart(UriPartial.Authority);
        using var reply = await client.PostAsJsonAsync(origin + "/agent/enroll", new { name, os, code = parts[1] });
        reply.EnsureSuccessStatusCode();
        var result = await reply.Content.ReadFromJsonAsync<Credential>() ?? throw new InvalidDataException();
        config = new Registration(origin, result.Token, share, pin);
        Directory.CreateDirectory(folder);
        var options = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write };
        if (!OperatingSystem.IsWindows()) options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        using (var output = new FileStream(file, options)) JsonSerializer.Serialize(output, config);
        invitation = result.Invite;
    }
    bool once = args.Contains("--once");
    bool Accept(string question)
    {
        Console.Write(question + " [y/N] ");
        return String.Equals(Console.ReadLine()?.Trim(), "y", StringComparison.OrdinalIgnoreCase);
    }
    Console.WriteLine($"已配对 {config.Origin} · 仅本次运行授权。Ctrl+C 停止连接助手。");
    if (!first) config = config with { Share = plan == null && Accept("是否仅本次分享最近 8 个 Codex 文件的匿名标识和修改时间？") };
    client.DefaultRequestHeaders.Add("Authorization", config.Token);
    using var bridge = new Bridge();
    await using var screen = new Share();
    using var exit = new CancellationTokenSource();
    Console.CancelKeyPress += (_, e) => { e.Cancel = true; exit.Cancel(); };
    using var terminate = OperatingSystem.IsMacOS() ? System.Runtime.InteropServices.PosixSignalRegistration.Create(System.Runtime.InteropServices.PosixSignal.SIGTERM, ctx => { ctx.Cancel = true; exit.Cancel(); }) : null;
    using var hangup = OperatingSystem.IsMacOS() ? System.Runtime.InteropServices.PosixSignalRegistration.Create(System.Runtime.InteropServices.PosixSignal.SIGHUP, ctx => { ctx.Cancel = true; exit.Cancel(); }) : null;
    bool mesh = false;
    string? anydesk = null, rustdesk = null;
    object? ack = null;
    async Task<bool> Beat()
    {
        var recent = config.Share ? Recent(config.Token) : null;
        var replies = await bridge.Replies();
        var capabilities = bridge.State(anydesk, mesh, rustdesk);
        using var result = await client.PostAsJsonAsync(config.Origin + "/agent/heartbeat", new { recent, capabilities, replies, ack }, exit.Token);
        if (result.StatusCode == HttpStatusCode.Unauthorized)
        {
            File.Delete(file);
            Console.WriteLine("授权失效，请重新配对。");
            return false;
        }
        result.EnsureSuccessStatusCode();
        ack = null;
        if (result.StatusCode == HttpStatusCode.OK && (bridge.Embedded || bridge.CanQueue))
        {
            var msg = await result.Content.ReadFromJsonAsync<JsonElement>();
            string id = msg.GetProperty("id").GetString()!;
            var session = msg.GetProperty("session").GetString()!;
            bool accepted = msg.TryGetProperty("ticket", out var ticket)
                ? await bridge.Decide(session, ticket.GetString()!, msg.GetProperty("decision").GetString()!)
                : msg.TryGetProperty("queue", out var queue) && queue.ValueKind == JsonValueKind.True
                    ? await bridge.Enqueue(session, msg.GetProperty("text").GetString()!, id)
                    : await bridge.Send(session, msg.GetProperty("text").GetString()!, id);
            ack = new { id, accepted };
        }
        return true;
    }
    while (true)
    {
        try { if (!await Beat()) return; break; }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            if (plan != null || once || exit.IsCancellationRequested) throw;
            Console.WriteLine("暂时无法连接，请核对主机是否已开启原配对地址。8 秒后重试。");
            await Task.Delay(8000, exit.Token);
        }
    }
    if (!once)
    {
        if (plan != null)
        {
            _ = Task.Run(() => { Console.ReadLine(); exit.Cancel(); });
            await bridge.ConnectGui(plan.Sessions);
            if (!await Beat()) return;
            string? url = plan.Remote ? await screen.Open(client, config.Origin, bridge.DesktopThreads, true) : null;
            Console.WriteLine("\n@@mw" + JsonSerializer.Serialize(new { url, origin = config.Origin, grants = bridge.State(null, false, null) }));
        }
        else
        {
            if (OperatingSystem.IsWindows())
            {
                Console.Write("① 接入 Codex：y 检测本机控制接口或选择已有记录，p 使用已开放的本机 WebSocket，回车跳过：");
                var choice = Console.ReadLine()?.Trim().ToLowerInvariant();
                if (choice is "y" or "p") await bridge.Connect(choice == "p");
            }
            else if (Accept("① 接入 Codex？自动使用已有或内置 HAPI，独立窗口可授权跟踪或排队发送。")) await bridge.Connect();
            if (!await Beat()) return;
            Console.Write("② 远程桌面：y 启动随包 RustDesk 并共享数字 ID（使用第三方网络，每次请在原机核准键鼠权限，退出助手不会关闭 RustDesk），a 使用已有 MeshCentral / AnyDesk，回车跳过：");
            var desktop = Console.ReadLine()?.Trim().ToLowerInvariant();
            if (desktop == "y") rustdesk = await RemoteId.RustDesk();
            if (desktop == "a")
            {
                mesh = Accept("② 允许工作台为本机绑定 MeshCentral 远程桌面？需要目标机已授权的 MeshAgent。");
                if (mesh && invitation != null && Uri.TryCreate(invitation, UriKind.Absolute, out var invite) && invite.Scheme == "https" && invite.UserInfo == ""
                  && Accept($"打开 {invite.Authority} 的官方邀请页面以授权安装远控客户端？"))
                {
                    try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(invite.AbsoluteUri) { UseShellExecute = true }); }
                    catch (System.ComponentModel.Win32Exception) { Console.WriteLine("请在 MeshCentral 原站打开邀请。"); }
                }
                anydesk = await RemoteId.Select();
            }
            if (!await Beat()) return;
            if (Accept("③ 通过浏览器共享屏幕？远控处理 Codex 审批需选择整个屏幕，工作台打开画面后在本机另行允许控制。"))
            {
                try { await screen.Open(client, config.Origin, bridge.DesktopThreads); }
                catch { Console.WriteLine("无法启动本机浏览器共享。其他连接不受影响。"); }
            }
        }
        while (!exit.IsCancellationRequested)
        {
            try
            {
                if (!await Beat()) break;
                Console.WriteLine(plan == null ? $"{DateTime.Now:T} 连接正常" : "@@online");
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
            {
                Console.WriteLine(plan == null ? "工作台暂不可用，稍后重试。" : "@@retry");
            }
            try { await Task.Delay(bridge.Embedded || bridge.HasReplies ? 1800 : 8000, exit.Token); } catch (OperationCanceledException) { break; }
        }
    }
}
catch (OperationCanceledException e) when (e is not TaskCanceledException) { return; }
catch (Exception e) when (e is IOException or InvalidDataException or UnauthorizedAccessException or JsonException or HttpRequestException or TaskCanceledException)
{
    Console.Error.WriteLine(e.GetType().Name + (e is HttpRequestException http ? $" {http.StatusCode} {http.HttpRequestError}" : ""));
    Console.Error.WriteLine("连接失败，请检查网络、证书、配对码及本地配置权限。");
    Environment.ExitCode = 1;
    if (!Console.IsInputRedirected) Console.ReadLine();
}

static object[]? Recent(string salt)
{
    string home = Environment.GetEnvironmentVariable("CODEX_HOME") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".codex");
    try
    {
        var root = new DirectoryInfo(Path.Combine(home, "sessions"));
        if (!root.Exists || root.Attributes.HasFlag(FileAttributes.ReparsePoint)) return null;
        return root.EnumerateFiles("rollout-*.jsonl", new EnumerationOptions { RecurseSubdirectories = true, MaxRecursionDepth = 3, IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint })
            .OrderByDescending(f => f.LastWriteTimeUtc).Take(8)
            .Select(f => new
            {
                label = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(salt + f.Name)))[..12].ToLowerInvariant(),
                time = new DateTimeOffset(f.LastWriteTimeUtc).ToUnixTimeMilliseconds()
            }).ToArray();
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return null; }
}
record Credential(string Token, string? Invite);
record Registration(string Origin, string Token, bool Share, string? Pin);
