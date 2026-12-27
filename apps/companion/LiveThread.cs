// AGPL-3.0-only. Windows transport port of loadedThreadIds and assertAttachableRoot
// from tiann/hapi v0.37.4, cli/src/codex/shared/attached.ts.
// Subscribe only to verified loaded roots. Never spawn or terminate the owner.
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text.Json;

sealed class LiveThread : IDisposable
{
    readonly ClientWebSocket socket = new();
    readonly Dictionary<string, string> roots = new();
    int sequence;
    HttpMessageInvoker? transport;
    public bool Rich { get; private set; }
    bool approvals;
    readonly Dictionary<string, (string session, JsonElement request, string command, string cwd, string reason, bool decline)> asks = new();
    static string? Str(JsonElement row, string name) => row.ValueKind == JsonValueKind.Object && row.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
    void Observe(JsonElement msg)
    {
        if (!approvals || !msg.TryGetProperty("params", out var data)) return;
        var method = Str(msg, "method");
        if (method == "serverRequest/resolved" && data.TryGetProperty("requestId", out var resolved))
        {
            foreach (var key in asks.Where(a => a.Value.request.GetRawText() == resolved.GetRawText()).Select(a => a.Key).ToArray()) asks.Remove(key);
            return;
        }
        if (method != "item/commandExecution/requestApproval" || !msg.TryGetProperty("id", out var id) || id.ValueKind is not (JsonValueKind.Number or JsonValueKind.String)) return;
        var session = roots.FirstOrDefault(k => k.Value == Str(data, "threadId")).Key;
        var command = Str(data, "command"); var cwd = Str(data, "cwd"); var reason = Str(data, "reason") ?? "";
        if (session == null || string.IsNullOrWhiteSpace(command) || string.IsNullOrWhiteSpace(cwd) || command.Length > 3000 || cwd.Length > 512 || reason.Length > 500 || asks.Count >= 16) return;
        bool decline = false;
        if (command.Any(c => char.IsControl(c) && c != '\n' && c != '\t') || command.Any(c => char.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.Format)) return;
        if (data.TryGetProperty("availableDecisions", out var decisions) && decisions.ValueKind == JsonValueKind.Array)
        {
            var opts = decisions.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()).ToArray();
            if (!opts.Contains("accept")) return; decline = opts.Contains("decline");
        }
        if (new[] { "additionalPermissions", "networkApprovalContext" }.Any(k => data.TryGetProperty(k, out var val) && val.ValueKind != JsonValueKind.Null)) return;
        if (asks.Values.Any(x => x.request.GetRawText() == id.GetRawText())) return;
        asks[Guid.NewGuid().ToString()] = (session, id.Clone(), command, cwd, reason, decline);
    }
    public async Task<bool> Decide(string session, string ticket, string decision)
    {
        if (!approvals || decision is not ("accept" or "decline") || !roots.TryGetValue(session, out var thread)) return false;
        try
        {
            if (!(await Loaded()).Contains(thread) || !asks.TryGetValue(ticket, out var item) || item.session != session || (decision == "decline" && !item.decline)) return false;
            asks.Remove(ticket);
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(4));
            await socket.SendAsync(JsonSerializer.SerializeToUtf8Bytes(new { id = item.request, result = new { decision } }), WebSocketMessageType.Text, true, timeout.Token);
            return true;
        }
        catch { Dispose(); return false; }
    }
    static object[] Messages(JsonElement row)
    {
        var messages = new List<object>();
        if (!row.TryGetProperty("turns", out var turns)) return [];
        int budget = 4800;
        foreach (var turn in turns.EnumerateArray().Reverse())
        {
            if (!turn.TryGetProperty("items", out var items)) continue;
            foreach (var item in items.EnumerateArray().Reverse())
            {
                string? text = null;
                var type = Str(item, "type");
                if (type == "agentMessage") text = Str(item, "text");
                if (type == "userMessage" && item.TryGetProperty("content", out var content))
                    text = string.Join("\n", content.EnumerateArray().Where(x => Str(x, "type") == "text").Select(x => Str(x, "text")));
                if (string.IsNullOrWhiteSpace(text)) continue;
                int n = Math.Min(2000, budget);
                if (text.Length > n) text = text[..(n - 1)] + "…";
                messages.Add(new { role = type == "userMessage" ? "user" : "assistant", text });
                budget -= text.Length;
                if (messages.Count == 16 || budget < 2) break;
            }
            if (messages.Count == 16 || budget < 2) break;
        }
        messages.Reverse(); return messages.ToArray();
    }
    public async Task<object[]> Report()
    {
        var rows = new List<object>();
        try
        {
            var loaded = await Loaded();
            foreach (var (session, id) in roots.ToArray())
            {
                if (!loaded.Contains(id)) { roots.Remove(session); continue; }
                var thread = (await Call("thread/read", new { threadId = id, includeTurns = true })).GetProperty("thread");
                if (Str(thread, "id") != id) continue;
                var history = Messages(thread);
                var pending = asks.Where(k => k.Value.session == session).Take(3).Select(k => new { ticket = k.Key, k.Value.command, k.Value.cwd, k.Value.reason, k.Value.decline }).ToArray();
                rows.Add(new { id = session, history, reply = (string?)null, pending, activity = thread.GetProperty("status").TryGetProperty("activeFlags", out var flags) && flags.ValueKind == JsonValueKind.Array && flags.EnumerateArray().Any(f => f.ValueKind == JsonValueKind.String && f.GetString() == "waitingOnApproval") ? "waitingOnApproval" : Str(thread.GetProperty("status"), "type") });
            }
        }
        catch { Dispose(); return []; }
        return rows.ToArray();
    }
    public string[] Sessions => socket.State == WebSocketState.Open ? roots.Keys.ToArray() : [];
    public IEnumerable<(string, string)> Links => roots.Select(x => (x.Key, x.Value));
    async Task<JsonElement> Call(string method, object parameters)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        int id = ++sequence;
        await socket.SendAsync(JsonSerializer.SerializeToUtf8Bytes(new { id, method, @params = parameters }), WebSocketMessageType.Text, true, timeout.Token);
        var chunk = new byte[16384];
        while (true)
        {
            using var bytes = new MemoryStream();
            WebSocketReceiveResult part;
            do
            {
                part = await socket.ReceiveAsync(new ArraySegment<byte>(chunk), timeout.Token);
                if (part.MessageType != WebSocketMessageType.Text || bytes.Length + part.Count > 16777216) throw new IOException();
                bytes.Write(chunk, 0, part.Count);
            } while (!part.EndOfMessage);
            using var doc = JsonDocument.Parse(bytes.ToArray());
            var msg = doc.RootElement;
            if (msg.TryGetProperty("method", out _)) { Observe(msg); continue; }
            if (!msg.TryGetProperty("id", out var rid) || rid.ValueKind != JsonValueKind.Number || !rid.TryGetInt32(out var number) || number != id) continue;
            if (!msg.TryGetProperty("result", out var result)) throw new InvalidDataException();
            return result.Clone();
        }
    }
    async Task<HashSet<string>> Loaded()
    {
        var ids = new HashSet<string>();
        var seen = new HashSet<string>();
        string? cursor = null;
        do
        {
            var page = await Call("thread/loaded/list", new { cursor });
            foreach (var entry in page.GetProperty("data").EnumerateArray())
            {
                if (Guid.TryParseExact(entry.GetString(), "D", out var id)) ids.Add(id.ToString());
            }
            cursor = page.TryGetProperty("nextCursor", out var next) ? next.GetString() : null;
            if (cursor != null && (!seen.Add(cursor) || seen.Count > 32)) throw new IOException();
        } while (!string.IsNullOrEmpty(cursor));
        return ids;
    }
    async Task<JsonElement?> Root(string id)
    {
        var thread = (await Call("thread/read", new { threadId = id, includeTurns = false })).GetProperty("thread");
        if (thread.GetProperty("id").GetString() != id ||
           (thread.TryGetProperty("ephemeral", out var e) && e.ValueKind == JsonValueKind.True) ||
           (thread.TryGetProperty("parentThreadId", out var p) && p.ValueKind != JsonValueKind.Null) ||
           !thread.TryGetProperty("source", out var source) || source.ValueKind != JsonValueKind.String ||
           source.GetString()!.Contains("subagent", StringComparison.OrdinalIgnoreCase) ||
           !Path.IsPathFullyQualified(thread.GetProperty("cwd").GetString()!)) return null;
        return thread;
    }
    public async Task Connect(int port, string? local = null)
    {
        if (local == null && (port is < 1 or > 65535)) throw new IOException();
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        socket.Options.Proxy = null;
        socket.Options.KeepAliveInterval = TimeSpan.FromSeconds(5);
        socket.Options.CollectHttpResponseDetails = false;
        if (local != null)
        {
            Rich = true;
            transport = new HttpMessageInvoker(new SocketsHttpHandler
            {
                UseProxy = false,
                AllowAutoRedirect = false,
                ConnectCallback = async (_, ct) =>
                {
                    var stream = new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified);
                    try { await stream.ConnectAsync(new UnixDomainSocketEndPoint(local), ct); return new NetworkStream(stream, true); }
                    catch { stream.Dispose(); throw; }
                }
            });
            await socket.ConnectAsync(new Uri("ws://localhost/"), transport, deadline.Token);
        }
        else
        {
            var token = Environment.GetEnvironmentVariable("MULTIWORK_CODEX_WS_TOKEN");
            if (!string.IsNullOrEmpty(token) && Environment.GetEnvironmentVariable("MULTIWORK_CODEX_WS_PORT") == port.ToString()) socket.Options.SetRequestHeader("Authorization", "Bearer " + token);
            await socket.ConnectAsync(new Uri($"ws://127.0.0.1:{port}/"), deadline.Token);
        }
        await Call("initialize", new { clientInfo = new { name = "multiwork_attached", version = "0.14.0" }, capabilities = new { experimentalApi = true } });
        await socket.SendAsync("{\"method\":\"initialized\"}"u8.ToArray(), WebSocketMessageType.Text, true, deadline.Token);
        var choices = new List<string>();
        foreach (var id in (await Loaded()).Take(32))
        {
            if (await Root(id) is not JsonElement row) continue;
            choices.Add(id);
            var name = Path.GetFileName(row.GetProperty("cwd").GetString());
            Console.WriteLine($"{choices.Count}. {System.Text.RegularExpressions.Regex.Replace(name ?? "", @"\p{C}", "")} · {id[^8..]}");
        }
        if (choices.Count == 0) return;
        if (Rich)
        {
            Console.WriteLine("检测到本机 Codex 私有控制接口。仅选中会话的近期用户与助手文字会发送至工作台（可能包含敏感信息），允许在空闲时发任务和修改文件。");
            Console.Write("额外允许工作台查看命令、目录与原因，并逐条批准或拒绝执行？仅授权可信工作台 [y/N] ");
            approvals = Console.ReadLine()?.Trim().ToLowerInvariant() == "y";
        }
        else Console.WriteLine($"本机 Codex 端口 {port}。工作台可查看选中线程的最新助手回复并在空闲时发出任务，可能修改文件。审批留在原窗口。");
        Console.Write("仅连接指定编号（逗号分隔，最多 8 个，回车跳过）：");
        foreach (int n in (Console.ReadLine() ?? "").Split(',').Select(v => int.TryParse(v, out int i) ? i : 0).Distinct().Where(n => n > 0 && n <= choices.Count).Take(8))
        {
            var thread = choices[n - 1];
            if (!(await Loaded()).Contains(thread) || await Root(thread) == null) continue;
            roots.Add(Guid.NewGuid().ToString(), thread);
            if (approvals)
            {
                var joined = await Call("thread/resume", new { threadId = thread, excludeTurns = true });
                if (Str(joined.GetProperty("thread"), "id") != thread) throw new IOException();
            }
            Console.WriteLine($"已附加第 {n} 个线程，原进程继续运行。");
        }
    }
    public async Task<bool> Send(string session, string text)
    {
        if (!roots.TryGetValue(session, out var id) || text.Length is < 1 or > 4000) return false;
        try
        {
            if (!(await Loaded()).Contains(id) || await Root(id) is not JsonElement row) { roots.Remove(session); return false; }
            if (row.GetProperty("status").GetProperty("type").GetString() != "idle") return false;
            var result = await Call("turn/start", new { threadId = id, input = new[] { new { type = "text", text } } });
            return result.TryGetProperty("turn", out _);
        }
        catch { Dispose(); return false; }
    }
    public void Dispose() { socket.Dispose(); transport?.Dispose(); roots.Clear(); asks.Clear(); }
}
