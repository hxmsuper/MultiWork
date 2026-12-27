using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Runtime.InteropServices;

// A secondary app-server can use the persisted submission queue. It never
// resumes a thread, starts a turn, or receives the original client's approvals.
sealed class CodexQueue(string home, string executable)
{
    readonly Dictionary<string, FileInfo> grants = new();
    public string[] Ids => grants.Keys.ToArray();

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern uint GetLongPathNameW(string shortPath, StringBuilder longPath, uint size);

    // A Windows temp/profile directory can have both an 8.3 alias and a
    // long name. Compare the full canonical paths, never just the filename.
    static string Canonical(string path)
    {
        if (!OperatingSystem.IsWindows()) return Path.GetFullPath(path);
        if (path.StartsWith(@"\\?\", StringComparison.Ordinal) &&
            path.Length > 6 && char.IsAsciiLetter(path[4]) && path[5] == ':') path = path[4..];
        path = Path.GetFullPath(path);
        if (!path.Contains('~')) return path;
        var buffer = new StringBuilder(32768);
        uint n = GetLongPathNameW(path, buffer, (uint)buffer.Capacity);
        return n > 0 && n < buffer.Capacity ? buffer.ToString() : path;
    }

    static bool SameRecord(string path, string file) =>
        Path.IsPathFullyQualified(path) && Canonical(path).Equals(Canonical(file),
            OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);

    public static string? Find()
    {
        var specified = Environment.GetEnvironmentVariable("MULTIWORK_CODEX_EXE");
        if (!string.IsNullOrEmpty(specified))
            return Path.IsPathFullyQualified(specified) && File.Exists(specified) ? specified : null;
        if (OperatingSystem.IsMacOS())
        {
            foreach (var path in new[] { "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex", "/Applications/Codex.app/Contents/Resources/codex" })
                if (File.Exists(path)) return path;
        }
        if (OperatingSystem.IsWindows())
        {
            // Use the installed Desktop package, never search the current directory or PATH.
            var programs = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            if (!Path.IsPathFullyQualified(programs)) return null;
            var apps = Path.Combine(programs, "WindowsApps");
            var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var p in Process.GetProcessesByName("codex"))
            {
                using (p)
                try
                {
                    var path = p.MainModule?.FileName;
                    if (path == null || !Path.IsPathFullyQualified(path)) continue;
                    if (!Path.GetFileName(path).Equals("codex.exe", StringComparison.OrdinalIgnoreCase)) continue;
                    var rel = Path.GetRelativePath(apps, path);
                    if (rel.StartsWith("OpenAI.Codex_", StringComparison.OrdinalIgnoreCase) ||
                        rel.StartsWith("OpenAI.ChatGPT-Desktop_", StringComparison.OrdinalIgnoreCase))
                        paths.Add(path);
                }
                catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or NotSupportedException) { }
            }
            if (paths.Count == 1) return paths.Single();
        }
        return null;
    }

    public async Task Grant(Dictionary<string, FileInfo> selected)
    {
        foreach (var (id, file) in selected)
        {
            if (await Request(id, file, null, null)) grants.Add(id, file);
            else Console.WriteLine($"线程 {id[^8..]} 未确认队列支持，保留只读。");
        }
    }

    public Task<bool> Add(string id, string text, string requestId) =>
        grants.TryGetValue(id, out var file) && text.Trim().Length > 0 && text.Length <= 4000 && Guid.TryParseExact(requestId, "D", out _)
            ? Request(id, file, text, requestId) : Task.FromResult(false);

    async Task<bool> Request(string threadId, FileInfo file, string? text, string? requestId)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        var ct = timeout.Token;
        string stage = "record";
        bool Reject(string reason)
        {
            Console.WriteLine($"Codex 队列不可用 [{stage} · {reason}]");
            return false;
        }
        try
        {
            file.Refresh();
            if (!Follow.Valid(file, Path.Combine(home, "sessions"))) return Reject("invalid record");
            stage = "launch";
            var start = new ProcessStartInfo(executable, "app-server --stdio")
            {
                UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = home,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardInputEncoding = new UTF8Encoding(false), StandardOutputEncoding = Encoding.UTF8
            };
            start.Environment["CODEX_HOME"] = home;
            using var child = Process.Start(start) ?? throw new IOException();
            try
            {
                child.BeginErrorReadLine();
                child.StandardInput.NewLine = "\n";
                int seq = 0;
                async Task Send(object data) => await child.StandardInput.WriteLineAsync(JsonSerializer.Serialize(data).AsMemory(), ct);
                async Task<JsonElement> Call(string method, object args)
                {
                    stage = method;
                    int id = ++seq;
                    await Send(new { id, method, @params = args });
                    while (await child.StandardOutput.ReadLineAsync(ct) is string line)
                    {
                        using var doc = JsonDocument.Parse(line);
                        var msg = doc.RootElement;
                        if (msg.TryGetProperty("method", out _)) continue;
                        if (msg.GetProperty("id").GetInt32() != id || !msg.TryGetProperty("result", out var result)) throw new IOException();
                        return result.Clone();
                    }
                    throw new EndOfStreamException();
                }
                await Call("initialize", new { clientInfo = new { name = "multiwork_queue", version = "1" }, capabilities = new { experimentalApi = true } });
                await Send(new { method = "initialized" });
                var row = (await Call("thread/read", new { threadId, includeTurns = false })).GetProperty("thread");
                stage = "identity";
                if (row.GetProperty("id").GetString() != threadId || row.GetProperty("ephemeral").GetBoolean() ||
                    row.GetProperty("source").GetString() is not ("appServer" or "vscode" or "cli") ||
                    row.GetProperty("parentThreadId").ValueKind != JsonValueKind.Null ||
                    row.TryGetProperty("attachedToThreadId", out var parent) && parent.ValueKind != JsonValueKind.Null ||
                    row.GetProperty("path").GetString() is not string path) return Reject("not a persistent root");
                stage = "path";
                if (!SameRecord(path, file.FullName)) return Reject("record mismatch");
                if (text == null)
                    return (await Call("thread/queue/list", new { threadId, limit = 1 })).GetProperty("data").ValueKind == JsonValueKind.Array;
                var result = await Call("thread/queue/add", new { threadId, clientUserMessageId = requestId, input = new[] { new { type = "text", text } } });
                var queued = result.GetProperty("queuedSubmission");
                return queued.GetProperty("clientUserMessageId").GetString() == requestId && !string.IsNullOrEmpty(queued.GetProperty("id").GetString());
            }
            finally
            {
                // Only this short-lived client belongs to MultiWork.
                try { child.StandardInput.Close(); } catch (IOException) { }
                if (!child.WaitForExit(750)) child.Kill();
            }
        }
        catch (Exception e) when (e is not OutOfMemoryException) { return Reject(e.GetType().Name); }
    }
}
