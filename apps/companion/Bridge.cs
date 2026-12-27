using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;

// The external engine remains owned by Codex. We track only the HAPI clients we start.
sealed class Bridge : IDisposable
{
    private readonly List<(Process Worker, string Session)> workers = new();
    private readonly string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    private string? machine;
    private string status = "off";
    public object State(string? anydesk, bool mesh)
    {
        var live = workers.Where(x => !x.Worker.HasExited).Select(x => x.Session).ToArray();
        return new { machineId = machine, attached = live, codex = status == "linked" && live.Length == 0 ? "failed" : status, anydesk, mesh };
    }

    private static Process Start(string exe, params string[] arguments)
    {
        var info = new ProcessStartInfo(exe)
        {
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardInput = true,
            RedirectStandardError = true
        };
        info.Environment["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + Environment.GetEnvironmentVariable("PATH");
        foreach (var arg in arguments) info.ArgumentList.Add(arg);
        var child = Process.Start(info) ?? throw new IOException();
        child.StandardInput.Close();
        child.BeginErrorReadLine();
        return child;
    }

    private static string? Id(JsonElement item, string name) =>
        item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String &&
        Guid.TryParseExact(value.GetString(), "D", out var id) ? id.ToString() : null;

    public async Task Connect()
    {
        status = "notConfigured";
        var path = Environment.GetEnvironmentVariable("HAPI_HOME") ?? Path.Combine(home, ".hapi");
        var settings = Path.Combine(path, "settings.json");
        try
        {
            if (!File.Exists(settings))
            {
                Console.WriteLine("未找到本机 HAPI 配置。请使用已有窗口的桌面共享，或先在本机登录同一 HAPI Hub。");
                return;
            }
            using var doc = JsonDocument.Parse(File.ReadAllText(settings));
            machine = Id(doc.RootElement, "machineId");
            status = machine == null ? "notConfigured" : "hub";
            if (!OperatingSystem.IsMacOS())
            {
                Console.WriteLine("已关联本机 HAPI 机器标识。当前平台的独立 Codex 窗口请用远程桌面管理。");
                return;
            }
            var codex = Environment.GetEnvironmentVariable("CODEX_HOME") ?? Path.Combine(home, ".codex");
            var socket = Environment.GetEnvironmentVariable("MULTIWORK_CODEX_SOCKET") ?? Path.Combine(codex, "app-server-control", "app-server-control.sock");
            if (!Path.IsPathFullyQualified(socket) || !File.Exists(socket))
            {
                if (machine == null) status = "noEndpoint";
                Console.WriteLine("未发现已有共享接口，保留原窗口。已受 HAPI 管理的会话仍可使用。");
                return;
            }
            var exe = new[] { Environment.GetEnvironmentVariable("MULTIWORK_HAPI_BIN"), "/opt/homebrew/bin/hapi", "/usr/local/bin/hapi", Path.Combine(home, ".local/bin/hapi") }
                .FirstOrDefault(x => !string.IsNullOrEmpty(x) && Path.IsPathFullyQualified(x) && File.Exists(x));
            if (exe == null) { status = "notConfigured"; Console.WriteLine("未找到 HAPI CLI。可设置 MULTIWORK_HAPI_BIN。"); return; }
            var api = Environment.GetEnvironmentVariable("HAPI_API_URL") ?? (doc.RootElement.TryGetProperty("apiUrl", out var target) ? target.GetString() : null) ?? "http://localhost:3006";
            if (!Uri.TryCreate(api, UriKind.Absolute, out var hub) || !(hub.Scheme == "https" || (hub.IsLoopback && hub.Scheme == "http"))) throw new InvalidDataException();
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
            if (roots.Count == 0) { status = "notLoaded"; Console.WriteLine("没有符合条件的已加载主线程。"); return; }
            Console.WriteLine($"选择后，该线程的历史、消息和审批会共享给已登录的 HAPI Hub {hub.Authority}。");
            Console.Write("仅连接指定编号（逗号分隔，最多 8 个，回车跳过）：");
            var selected = (Console.ReadLine() ?? "").Split(',').Select(v => int.TryParse(v, out var n) ? n : 0).Where(n => n > 0 && n <= roots.Count).Distinct().Take(8);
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
                        workers.Add((worker, id.ToString()));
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
    public void Dispose() { foreach (var w in workers) Stop(w.Worker); workers.Clear(); }
}
