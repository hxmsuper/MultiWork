using System.Text.Json;
using System.Text.RegularExpressions;

// Follow only explicitly selected rollout files. Never parse tools, system
// messages, user prompts or reasoning. Incomplete trailing lines are ignored.
sealed class Follow
{
    string? rootPath;
    readonly Dictionary<string, FileInfo> files = new();
    public string[] Ids => files.Keys.ToArray();
    public object[] Read() => files.Select(entry => new { id = entry.Key, reply = Latest(entry.Value) }).ToArray();
    public void Select(string home, IEnumerable<(string Session, string Thread)>? linked = null)
    {
        try
        {
            var root = new DirectoryInfo(Path.Combine(home, "sessions"));
            rootPath = root.FullName;
            if (!root.Exists || root.Attributes.HasFlag(FileAttributes.ReparsePoint)) return;
            var records = root.EnumerateFiles("rollout-*.jsonl", new EnumerationOptions { RecurseSubdirectories = true, MaxRecursionDepth = 3, IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint })
              .Where(x => Regex.IsMatch(x.Name, @"-[a-fA-F0-9-]{36}\.jsonl$") && Guid.TryParseExact(x.Name[^42..^6], "D", out _)).OrderByDescending(x => x.LastWriteTimeUtc);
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
            Console.Write("只读跟踪最近记录，向工作台共享最新助手回复（可能含敏感信息，最多 2000 字）。输入编号，逗号分隔，回车跳过：");
            foreach (var item in (Console.ReadLine() ?? "").Split(',').Distinct().Take(8))
                if (int.TryParse(item, out int n) && n >= 1 && n <= recent.Length) files[recent[n - 1].Name[^42..^6]] = recent[n - 1];
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
    string? Latest(FileInfo file)
    {
        try
        {
            file.Refresh();
            for (FileSystemInfo? f = file; f != null; f = f is FileInfo fi ? fi.Directory : ((DirectoryInfo)f).Parent)
            {
                if (f.Attributes.HasFlag(FileAttributes.ReparsePoint)) return null;
                if (f.FullName == rootPath) break;
            }
            using var stream = new FileStream(file.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            long offset = Math.Max(0, stream.Length - 262144);
            stream.Position = offset;
            var bytes = new byte[stream.Length - offset > 262144 ? 262144 : Math.Max(0, stream.Length - offset)];
            var count = stream.ReadAtLeast(bytes, bytes.Length, false);
            var lines = System.Text.Encoding.UTF8.GetString(bytes, 0, count).Split('\n');
            for (int i = lines.Length - 2; i >= (offset == 0 ? 0 : 1); i--)
            {
                try
                {
                    using var doc = JsonDocument.Parse(lines[i]);
                    var row = doc.RootElement;
                    var kind = row.GetProperty("type").GetString();
                    var payload = row.GetProperty("payload");
                    var type = payload.GetProperty("type").GetString();
                    string? text;
                    if (kind == "response_item" && type == "message" && payload.GetProperty("role").GetString() == "assistant")
                        text = string.Join("\n", payload.GetProperty("content").EnumerateArray().Where(x => x.GetProperty("type").GetString() == "output_text").Select(x => x.GetProperty("text").GetString()));
                    else if (kind == "event_msg" && type == "agent_message") text = payload.GetProperty("message").GetString();
                    else continue;
                    if (string.IsNullOrWhiteSpace(text)) continue;
                    return text?.Length > 2000 ? text[..2000] + "…" : text;
                }
                catch (Exception e) when (e is JsonException or InvalidOperationException or KeyNotFoundException) { }
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        return null;
    }
}
