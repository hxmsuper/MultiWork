using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;

// The external engine remains owned by Codex. We track only the HAPI clients we start.
sealed class Bridge : IDisposable
{
    private readonly List<(Process Worker, string Session, string Thread)> workers = new();
    private readonly string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    private string? machine;
    private LocalHub? hub;
    private LiveThread? native;
    private readonly Follow follow = new();
    CodexQueue? queue;
    public bool CanQueue => queue?.Ids.Length > 0;
    public Task<bool> Enqueue(string session, string text, string id) => queue?.Add(session, text, id) ?? Task.FromResult(false);
    async Task SelectRecords(string home)
    {
        var exe = CodexQueue.Find();
        follow.Select(home, queue: exe != null);
        await GrantQueue(home, exe);
    }
    public async Task ConnectGui(Selection[] selections)
    {
        status = selections.Length > 0 ? "noEndpoint" : "off";
        follow.SelectGui(Gui.Home, selections);
        await GrantQueue(Gui.Home, CodexQueue.Find());
    }
    async Task GrantQueue(string home, string? exe)
    {
        if (exe == null || follow.Requested.Count == 0) return;
        queue = new CodexQueue(home, exe);
        await queue.Grant(follow.Requested);
        if (CanQueue) Console.WriteLine($"已授权 {queue.Ids.Length} 个线程排队接收任务。");
    }
    public string[] DesktopThreads => OperatingSystem.IsWindows() && native == null ? follow.Ids : [];
    public bool HasReplies => follow.Ids.Length > 0;
    public async Task<object[]> Replies() => native?.Rich == true && Embedded ? await native.Report() : follow.Read();
    public Task<bool> Decide(string session, string ticket, string decision) => native?.Decide(session, ticket, decision) ?? Task.FromResult(false);
    public bool Embedded => native?.Sessions.Length > 0 || hub != null && workers.Any(x => !x.Worker.HasExited);
    public async Task<bool> Send(string session, string text, string localId)
    {
        if (native != null) return await native.Send(session, text);
        if (hub == null || text.Length is < 1 or > 4000 || !Guid.TryParseExact(localId, "D", out _) || !workers.Any(x => x.Session == session && !x.Worker.HasExited)) return false;
        try { return await hub.Send(session, text, localId); } catch { return false; }
    }
    private string status = "off";
    public object State(string? anydesk, bool mesh, string? rustdesk)
    {
        var live = native?.Sessions ?? workers.Where(x => !x.Worker.HasExited).Select(x => x.Session).ToArray();
        return new { queued = queue?.Ids ?? [], direct = native != null, machineId = machine, attached = live, codex = status == "linked" && live.Length == 0 ? "failed" : status, anydesk, mesh, rustdesk, embedded = Embedded, following = native?.Rich == true ? live : follow.Ids };
    }

    private Process Start(string exe, params string[] arguments)
    {
        var info = new ProcessStartInfo(exe)
        {
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardInput = true,
            RedirectStandardError = true
        };
        info.Environment["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + Environment.GetEnvironmentVariable("PATH");
        if (hub != null) hub.Configure(info);
        foreach (var arg in arguments) info.ArgumentList.Add(arg);
        var child = Process.Start(info) ?? throw new IOException();
        child.StandardInput.Close();
        child.BeginErrorReadLine();
        return child;
    }

    private static string? Id(JsonElement item, string name) =>
        item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String &&
        Guid.TryParseExact(value.GetString(), "D", out var id) ? id.ToString() : null;

    public async Task Connect(bool manualPort = false)
    {
        status = "notConfigured";
        var path = Environment.GetEnvironmentVariable("HAPI_HOME") ?? Path.Combine(home, ".hapi");
        var settings = Path.Combine(path, "settings.json");
        try
        {
            var codex = Environment.GetEnvironmentVariable("CODEX_HOME") ?? Path.Combine(home, ".codex");
            bool embedded = true;
            if (File.Exists(settings))
            {
                Console.Write("发现已有 HAPI。输入 y 复用原 Hub，回车使用隔离模式（Windows 可跟踪原窗口）：");
                embedded = !string.Equals(Console.ReadLine()?.Trim(), "y", StringComparison.OrdinalIgnoreCase);
            }
            string api = "http://localhost:3006";
            if (!embedded)
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(settings));
                machine = Id(doc.RootElement, "machineId");
                api = Environment.GetEnvironmentVariable("HAPI_API_URL") ?? (doc.RootElement.TryGetProperty("apiUrl", out var target) ? target.GetString() : null) ?? api;
            }
            status = machine == null ? "noEndpoint" : "hub";
            var portText = Environment.GetEnvironmentVariable("MULTIWORK_CODEX_WS_PORT");
            if (manualPort && embedded && string.IsNullOrEmpty(portText))
            {
                Console.Write("已有本机 Codex WebSocket？仅输入可信 app-server 的 127.0.0.1 端口，普通窗口直接回车，选中记录后可通过授权桌面定位原会话：");
                portText = Console.ReadLine();
            }
            var socketDir = Path.Combine(codex, "app-server-control");
            if (embedded && !manualPort && string.IsNullOrWhiteSpace(portText) && (OperatingSystem.IsWindows() || Environment.GetEnvironmentVariable("MULTIWORK_LOCAL_CONTROL") == "1") && Directory.Exists(socketDir))
            {
                try
                {
                    var local = Path.Combine(socketDir, "app-server-control.sock");
                    if (!Path.IsPathFullyQualified(local) || new DirectoryInfo(socketDir).Attributes.HasFlag(FileAttributes.ReparsePoint)) throw new IOException();
                    native = new LiveThread();
                    await native.Connect(0, local);
                    if (native.Sessions.Length > 0) { status = "linked"; return; }
                }
                catch { Console.WriteLine("原进程未提供兼容的本机控制接口，保留原任务。"); }
                native?.Dispose(); native = null;
            }
            if (embedded && !string.IsNullOrWhiteSpace(portText))
            {
                try
                {
                    native = new LiveThread();
                    await native.Connect(int.Parse(portText));
                    if (native.Sessions.Length > 0)
                    {
                        follow.Select(codex, native.Links);
                        status = "linked";
                        return;
                    }
                }
                catch { Console.WriteLine("未连接到兼容的原进程，未重启或恢复会话。"); }
                native?.Dispose(); native = null;
                follow.Select(codex); return;
            }
            if (!OperatingSystem.IsMacOS())
            {
                Console.WriteLine("授权浏览器控制后可定位选中会话并操作原窗口。");
                await SelectRecords(codex);
                return;
            }
            var socket = Environment.GetEnvironmentVariable("MULTIWORK_CODEX_SOCKET") ?? Path.Combine(codex, "app-server-control", "app-server-control.sock");
            if (!Path.IsPathFullyQualified(socket) || !File.Exists(socket))
            {
                if (machine == null) status = "noEndpoint";
                await SelectRecords(codex); Console.WriteLine("原窗口保持运行。已受 HAPI 管理的会话仍可使用。");
                return;
            }
            var exe = new[] { Environment.GetEnvironmentVariable("MULTIWORK_HAPI_BIN"), LocalHub.Binary, "/opt/homebrew/bin/hapi", "/usr/local/bin/hapi", Path.Combine(home, ".local/bin/hapi") }
                .FirstOrDefault(x => !string.IsNullOrEmpty(x) && Path.IsPathFullyQualified(x) && File.Exists(x));
            if (exe == null) { status = "notConfigured"; Console.WriteLine("未找到 HAPI CLI。可设置 MULTIWORK_HAPI_BIN。"); return; }
            if (!Uri.TryCreate(api, UriKind.Absolute, out var endpoint) || !(endpoint.Scheme == "https" || (endpoint.IsLoopback && endpoint.Scheme == "http"))) throw new InvalidDataException();
            var roots = new List<string>();
            using (var list = Start(exe, "attach", "--socket", socket, "--list"))
            {
                try
                {
                    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
                    while (await list.StandardOutput.ReadLineAsync(timeout.Token) is string line)
                    {
                        if (!line.StartsWith('{')) continue;
                        using var row = JsonDocument.Parse(line);
                        var id = Id(row.RootElement, "threadId");
                        if (id == null || roots.Count >= 32) continue;
                        roots.Add(id);
                        var project = Path.GetFileName(row.RootElement.GetProperty("cwd").GetString());
                        Console.WriteLine($"{roots.Count}. {Regex.Replace(project ?? "", @"\p{C}", "")} · {id[^8..]}");
                    }
                    await list.WaitForExitAsync(timeout.Token);
                    if (list.ExitCode != 0) throw new IOException();
                }
                finally { if (!list.HasExited) list.Kill(); }
            }
            if (roots.Count == 0) { follow.Select(codex); status = "notLoaded"; Console.WriteLine("没有符合条件的已加载主线程。"); return; }
            Console.WriteLine(embedded ? "选择后，内置 HAPI 在本机临时运行。工作台可查看所选线程最新回复并发送任务，可能触发文件修改等操作。仅授权可信工作台。" : $"选择后，该线程的历史、消息和审批会共享给已登录的 HAPI Hub {endpoint.Authority}。");
            Console.Write("仅连接指定编号（逗号分隔，最多 8 个，回车跳过）：");
            var selected = (Console.ReadLine() ?? "").Split(',').Select(v => int.TryParse(v, out var n) ? n : 0).Where(n => n > 0 && n <= roots.Count).Distinct().Take(8).ToArray();
            if (embedded && selected.Length > 0) { hub = new LocalHub(); await hub.Start(); }
            foreach (var n in selected)
            {
                var worker = Start(exe, "attach", roots[n - 1], "--socket", socket);
                try
                {
                    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(25));
                    while (await worker.StandardOutput.ReadLineAsync(timeout.Token) is string line)
                    {
                        var match = Regex.Match(line, @"Attached HAPI session: ([a-fA-F0-9-]{36})");
                        if (!match.Success || !Guid.TryParse(match.Groups[1].Value, out var id)) continue;
                        workers.Add((worker, id.ToString(), roots[n - 1]));
                        _ = worker.StandardOutput.BaseStream.CopyToAsync(Stream.Null);
                        Console.WriteLine($"已附加第 {n} 个线程，原进程继续运行。");
                        break;
                    }
                }
                finally
                {
                    if (!workers.Any(w => w.Worker == worker)) { Stop(worker); status = "failed"; Console.WriteLine("连接未完成，未尝试恢复或重启线程。"); }
                }
            }
            if (workers.Count > 0) status = "linked";
            if (hub != null) follow.Select(codex, workers.Select(x => (x.Session, x.Thread)));
        }
        catch (Exception e) when (e is not OutOfMemoryException)
        {
            status = workers.Count > 0 ? "linked" : "failed";
            Console.WriteLine("未能连接全部共享线程。请检查 HAPI 版本和本机接口。不会自动重启或恢复会话。");
        }
    }
    [DllImport("libc")] private static extern int kill(int pid, int signal);
    private static void Stop(Process worker)
    {
        try
        {
            if (!worker.HasExited && OperatingSystem.IsMacOS())
            {
                kill(worker.Id, 15);
                if (!worker.WaitForExit(3500) && !worker.HasExited) worker.Kill();
            }
        }
        catch (InvalidOperationException) { }
        finally { worker.Dispose(); }
    }
    public void Dispose() { foreach (var w in workers) Stop(w.Worker); workers.Clear(); native?.Dispose(); hub?.Dispose(); }
}
