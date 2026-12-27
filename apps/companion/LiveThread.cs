// AGPL-3.0-only. Windows transport port of loadedThreadIds and assertAttachableRoot
// from tiann/hapi v0.37.4, cli/src/codex/shared/attached.ts.
// We deliberately never resume, subscribe to approvals, spawn or stop the owner.
using System.Net.WebSockets;
using System.Text.Json;

sealed class LiveThread : IDisposable
{
    readonly ClientWebSocket socket = new();
    readonly Dictionary<string, string> roots = new();
    int sequence;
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
                if (part.MessageType != WebSocketMessageType.Text || bytes.Length + part.Count > 4194304) throw new IOException();
                bytes.Write(chunk, 0, part.Count);
            } while (!part.EndOfMessage);
            using var doc = JsonDocument.Parse(bytes.ToArray());
            var msg = doc.RootElement;
            if (msg.TryGetProperty("method", out _) || !msg.TryGetProperty("id", out var rid) || rid.ValueKind != JsonValueKind.Number || !rid.TryGetInt32(out var number) || number != id) continue;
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
    public async Task Connect(int port)
    {
        if (port is < 1 or > 65535) throw new IOException();
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        socket.Options.Proxy = null;
        socket.Options.KeepAliveInterval = TimeSpan.FromSeconds(5);
        socket.Options.CollectHttpResponseDetails = false;
        var token = Environment.GetEnvironmentVariable("MULTIWORK_CODEX_WS_TOKEN");
        if (!string.IsNullOrEmpty(token) && Environment.GetEnvironmentVariable("MULTIWORK_CODEX_WS_PORT") == port.ToString()) socket.Options.SetRequestHeader("Authorization", "Bearer " + token);
        await socket.ConnectAsync(new Uri($"ws://127.0.0.1:{port}/"), deadline.Token);
        await Call("initialize", new { clientInfo = new { name = "multiwork_attached", version = "0.6.0" }, capabilities = new { experimentalApi = true } });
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
        Console.WriteLine($"本机 Codex 端口 {port}。工作台可查看选中线程的最新助手回复并在空闲时发出任务，可能修改文件。审批留在原窗口。");
        Console.Write("仅连接指定编号（逗号分隔，最多 8 个，回车跳过）：");
        foreach (int n in (Console.ReadLine() ?? "").Split(',').Select(v => int.TryParse(v, out int i) ? i : 0).Distinct().Where(n => n > 0 && n <= choices.Count).Take(8))
        {
            roots.Add(Guid.NewGuid().ToString(), choices[n - 1]);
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
    public void Dispose() { socket.Dispose(); roots.Clear(); }
}
