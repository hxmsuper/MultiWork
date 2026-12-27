using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

// Follow only explicitly selected rollout files. Never forward tool output or reasoning. User events require separate consent. Incomplete trailing lines are ignored.
sealed class Follow
{
    string? rootPath;
    readonly Dictionary<string, FileInfo> files = new();
    public string[] Ids => files.Keys.ToArray();
    public readonly Dictionary<string, FileInfo> Requested = new();
    readonly HashSet<string> shared = new();
    public object[] Read() => files.Select(entry =>
    {
        var history = new List<object>();
        var reply = Latest(entry.Value, shared.Contains(entry.Key) ? history : null);
        history.Reverse();
        return new { id = entry.Key, reply, history };
    }).ToArray();
    public static IEnumerable<FileInfo> Records(string home)
    {
        var root = new DirectoryInfo(Path.Combine(home, "sessions"));
        if (!root.Exists || root.Attributes.HasFlag(FileAttributes.ReparsePoint)) return [];
        return root.EnumerateFiles("rollout-*.jsonl", new EnumerationOptions { RecurseSubdirectories = true, MaxRecursionDepth = 3, IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint })
          .Where(x => Regex.IsMatch(x.Name, @"-[a-fA-F0-9-]{36}\.jsonl$") && Guid.TryParseExact(x.Name[^42..^6], "D", out _)).OrderByDescending(x => x.LastWriteTimeUtc);
    }

    public void SelectGui(string home, Selection[] selections)
    {
        rootPath = Path.GetFullPath(Path.Combine(home, "sessions"));
        if (selections.Length > 8) throw new InvalidDataException();
        var records = Records(home).Take(12).ToArray();
        foreach (var choice in selections)
        {
            var matches = records.Where(x => x.Name[^42..^6] == choice.Id).ToArray();
            if (matches.Length != 1 || !Valid(matches[0], rootPath) || !shared.Add(choice.Id)) throw new InvalidDataException();
            files[choice.Id] = matches[0];
            if (choice.Send) Requested[choice.Id] = matches[0];
        }
    }
    public void Select(string home, IEnumerable<(string Session, string Thread)>? linked = null, bool queue = false)
    {
        try
        {
            rootPath = Path.GetFullPath(Path.Combine(home, "sessions"));
            var records = Records(home);
            if (linked != null)
            {
                foreach (var row in linked)
                {
                    var match = records.FirstOrDefault(x => x.Name.EndsWith("-" + row.Thread + ".jsonl", StringComparison.OrdinalIgnoreCase));
                    if (match != null) files[row.Session] = match;
                }
                return;
            }
            var recent = records.Take(12).ToArray();
            if (recent.Length == 0) return;
            for (int i = 0; i < recent.Length; i++) Console.WriteLine($"{i + 1}. {recent[i].LastWriteTime:g} · {recent[i].Name[^14..^6]}");
            Console.WriteLine("仅编号共享最新助手回复。+ 加编号（如 +1）共享近期用户和助手文字，可能包含敏感信息。");
            if (queue) Console.WriteLine("q 加编号（如 q1）同时共享近期对话并允许工作台排队提交任务，可能修改文件。任务可能稍后执行，断开连接不会取消已排队任务。审批仍在原窗口。");
            Console.Write("按编号授权，逗号分隔，最多 8 个，回车跳过：");
            foreach (var item in (Console.ReadLine() ?? "").Split(',', StringSplitOptions.TrimEntries).Distinct().Take(8))
            {
                bool enqueue = queue && item.StartsWith('q');
                bool history = item.StartsWith('+') || enqueue;
                var number = history ? item[1..] : item;
                if (!int.TryParse(number, System.Globalization.NumberStyles.None, null, out int n) || n < 1 || n > recent.Length) continue;
                var key = recent[n - 1].Name[^42..^6];
                files[key] = recent[n - 1];
                if (enqueue) Requested[key] = recent[n - 1];
                if (history) shared.Add(key);
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
    // Read only completed chat events. Raw user input can include the entire
    // environment and instructions, even when its role is "user".
    static (string role, string? text)? ChatEvent(JsonElement payload, string? type, string threadId)
    {
        if (type is "agent_message" or "user_message")
            return (type == "user_message" ? "user" : "assistant", payload.GetProperty("message").GetString());
        if (type != "item_completed" || payload.GetProperty("thread_id").GetString() != threadId) return null;
        var item = payload.GetProperty("item");
        var kind = item.GetProperty("type").GetString();
        if (kind is not ("UserMessage" or "AgentMessage")) return null;
        bool user = kind == "UserMessage";
        var parts = item.GetProperty("content").EnumerateArray()
            .Where(x => x.GetProperty("type").GetString() == (user ? "text" : "Text"))
            .Select(x => x.GetProperty("text").GetString());
        return (user ? "user" : "assistant", string.Join("\n", parts));
    }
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

    public static bool SamePath(string path, string file) =>
        Path.IsPathFullyQualified(path) && Canonical(path).Equals(Canonical(file),
            OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);

    public static bool Valid(FileInfo file, string? root)
    {
        if (root == null || !file.Exists) return false;
        for (FileSystemInfo? f = file; f != null; f = f is FileInfo fi ? fi.Directory : ((DirectoryInfo)f).Parent)
        {
            if (f.Attributes.HasFlag(FileAttributes.ReparsePoint)) return false;
            if (f is DirectoryInfo && SamePath(f.FullName, root)) return true;
        }
        return false;
    }
    string? Latest(FileInfo file, List<object>? history)
    {
        try
        {
            file.Refresh();
            if (!Valid(file, rootPath)) return null;
            using var stream = new FileStream(file.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            long offset = Math.Max(0, stream.Length - 262144);
            stream.Position = offset;
            var bytes = new byte[stream.Length - offset > 262144 ? 262144 : Math.Max(0, stream.Length - offset)];
            var count = stream.ReadAtLeast(bytes, bytes.Length, false);
            var lines = System.Text.Encoding.UTF8.GetString(bytes, 0, count).Split('\n');
            string? latest = null;
            int remaining = 4800;
            for (int i = lines.Length - 2; i >= (offset == 0 ? 0 : 1); i--)
            {
                try
                {
                    using var doc = JsonDocument.Parse(lines[i]);
                    var row = doc.RootElement;
                    var kind = row.GetProperty("type").GetString();
                    var payload = row.GetProperty("payload");
                    var type = payload.GetProperty("type").GetString();
                    if (kind == "event_msg" && ChatEvent(payload, type, file.Name[^42..^6]) is { } chat)
                    {
                        var value = chat.text;
                        if (string.IsNullOrWhiteSpace(value)) continue;
                        if (chat.role == "assistant") latest ??= value.Length > 2000 ? value[..2000] + "…" : value;
                        if (history != null)
                        {
                            int limit = Math.Min(2000, remaining);
                            if (value.Length > limit) value = value[..(limit - 1)] + "…";
                            history.Add(new { chat.role, text = value });
                            remaining -= value.Length;
                            if (history.Count >= 16 || remaining < 2) break;
                        }
                    }
                    else if (latest == null && kind == "response_item" && type == "message" && payload.GetProperty("role").GetString() == "assistant")
                    {
                        var text = string.Join("\n", payload.GetProperty("content").EnumerateArray().Where(x => x.GetProperty("type").GetString() == "output_text").Select(x => x.GetProperty("text").GetString()));
                        if (!string.IsNullOrWhiteSpace(text)) latest = text.Length > 2000 ? text[..2000] + "…" : text;
                    }
                    if (history == null && latest != null) return latest;
                }
                catch (Exception e) when (e is JsonException or InvalidOperationException or KeyNotFoundException) { }
            }
            return latest;
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        return null;
    }
}
