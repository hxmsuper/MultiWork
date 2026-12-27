using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;

record Selection(string Id, bool Send);
record Plan(string Code, string Name, Selection[] Sessions, bool Remote, string? Origin);

static class Gui
{
    public static string Home => Environment.GetEnvironmentVariable("CODEX_HOME") ??
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".codex");

    public static void Certificate(string ip)
    {
        var address = IPAddress.Parse(ip);
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest("CN=" + address, rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        var san = new SubjectAlternativeNameBuilder();
        san.AddIpAddress(address);
        request.CertificateExtensions.Add(san.Build());
        request.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, true));
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection { new Oid("1.3.6.1.5.5.7.3.1") }, false));
        using var cert = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-5), DateTimeOffset.UtcNow.AddDays(180));
        Console.WriteLine(JsonSerializer.Serialize(new { key = rsa.ExportPkcs8PrivateKeyPem(), cert = cert.ExportCertificatePem() }));
    }

    public static string Resources => OperatingSystem.IsMacOS() && Path.GetFileName(Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory)) == "MacOS"
        ? Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "Resources")) : AppContext.BaseDirectory;

    static async Task<FileStream> Lock(string folder)
    {
        for (int i = 0; ; i++)
        {
            try { return new FileStream(Path.Combine(folder, "startup.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
            catch (IOException) when (i < 50) { await Task.Delay(100); }
        }
    }

    public static async Task Launch(string folder)
    {
        Directory.CreateDirectory(folder);
        // Serialize concurrent launches until the local server is ready.
        using var startup = await Lock(folder);
        var root = AppContext.BaseDirectory;
        var start = new ProcessStartInfo(Path.Combine(root, OperatingSystem.IsWindows() ? "node.exe" : "node"), "desktop.cjs")
        {
            WorkingDirectory = Resources, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true
        };
        start.Environment.Remove("NODE_OPTIONS");
        start.Environment.Remove("NODE_PATH");
        start.Environment["MW_COMPANION_EXE"] = Environment.ProcessPath!;
        start.Environment["MULTIWORK_DEVICE_HOME"] = folder;
        using var child = Process.Start(start) ?? throw new IOException();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var url = await child.StandardOutput.ReadLineAsync(timeout.Token);
        if (url == null || !System.Text.RegularExpressions.Regex.IsMatch(url, @"^http://127\.0\.0\.1:[0-9]+/\?desktop#[a-f0-9]{64}$"))
            throw new IOException("MultiWork startup failed");
        if (Environment.GetEnvironmentVariable("MULTIWORK_BROWSER_TEST") == "1") Console.WriteLine(url);
        else Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
    }

    public static void Catalog(string file)
    {
        var config = File.Exists(file) ? JsonSerializer.Deserialize<Registration>(File.ReadAllText(file)) : null;
        var sessions = Follow.Records(Home).Take(12).Select(f => new
        {
            id = f.Name[^42..^6], changed = f.LastWriteTimeUtc, project = Project(f)
        });
        Console.WriteLine(JsonSerializer.Serialize(new { name = Environment.MachineName, origin = config?.Origin, sessions, queue = CodexQueue.Find() != null }));
    }

    // Read just the project label for the local chooser. Never export conversation previews here.
    static string? Project(FileInfo f)
    {
        try
        {
            if (!Follow.Valid(f, Path.Combine(Home, "sessions"))) return null;
            using var stream = new FileStream(f.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            var bytes = new byte[65536];
            int n = Array.IndexOf(bytes, (byte)'\n', 0, stream.Read(bytes));
            if (n < 0) return null;
            using var doc = JsonDocument.Parse(bytes.AsMemory(0, n));
            var row = doc.RootElement;
            if (row.GetProperty("type").GetString() != "session_meta") return null;
            var path = row.GetProperty("payload").GetProperty("cwd").GetString();
            return Path.GetFileName(path);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or KeyNotFoundException) { return null; }
    }
}
