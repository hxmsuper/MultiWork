using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text.Json;

// A separate ephemeral hub for this authorization. No management credentials
// are provisioned on the remote machine or sent to the dashboard.
sealed class LocalHub : IDisposable
{
    public static readonly string Binary = Path.Combine(AppContext.BaseDirectory, OperatingSystem.IsWindows() ? "hapi.exe" : "hapi");
    readonly string home = Directory.CreateTempSubdirectory("mw-hub-").FullName;
    readonly HttpClient api = new(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false }) { Timeout = TimeSpan.FromSeconds(4) };
    Process? server;
    public void Configure(ProcessStartInfo info)
    {
        foreach (var key in info.Environment.Keys.Where(k => k.StartsWith("HAPI_", StringComparison.OrdinalIgnoreCase) || k == "CLI_API_TOKEN").ToArray()) info.Environment.Remove(key);
        info.Environment["HAPI_HOME"] = home;
        info.Environment["HAPI_LISTEN_HOST"] = "127.0.0.1";
        info.Environment["HAPI_LISTEN_PORT"] = api.BaseAddress!.Port.ToString();
        info.Environment["HAPI_API_URL"] = api.BaseAddress.GetLeftPart(UriPartial.Authority);
        info.Environment["HAPI_DISABLE_PEER_TOOLS"] = "1";
        info.Environment["HAPI_ANDROID_PUSH"] = "off";
        info.Environment["HAPI_IOS_PUSH"] = "off";
    }
    public async Task Start()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        api.BaseAddress = new Uri("http://127.0.0.1:" + ((IPEndPoint)listener.LocalEndpoint).Port);
        var info = new ProcessStartInfo(Binary, "hub") { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true };
        Configure(info);
        listener.Stop();
        server = Process.Start(info) ?? throw new IOException();
        server.StandardInput.Close();
        server.BeginOutputReadLine();
        server.BeginErrorReadLine();
        var settings = Path.Combine(home, "settings.json");
        for (int i = 0; i < 100 && !server.HasExited; i++)
        {
            await Task.Delay(150);
            if (!File.Exists(settings)) continue;
            try
            {
                using var file = JsonDocument.Parse(File.ReadAllText(settings));
                // The hub may write settings before it provisions the local token.
                if (!file.RootElement.TryGetProperty("cliApiToken", out var token) || token.ValueKind != JsonValueKind.String) continue;
                var accessToken = token.GetString();
                if (string.IsNullOrWhiteSpace(accessToken)) continue;
                using var r = await api.PostAsJsonAsync("api/auth", new { accessToken });
                if (!r.IsSuccessStatusCode) continue;
                var auth = await r.Content.ReadFromJsonAsync<JsonElement>();
                if (!auth.TryGetProperty("token", out var bearer) || bearer.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(bearer.GetString())) continue;
                api.DefaultRequestHeaders.Authorization = new("Bearer", bearer.GetString());
                Console.WriteLine("内置 HAPI 就绪，仅本机可访问。");
                return;
            }
            catch (Exception e) when (e is HttpRequestException or JsonException or IOException) { }
        }
        throw new IOException();
    }
    public async Task<bool> Send(string session, string text, string localId)
    {
        if (server?.HasExited != false) return false;
        using var response = await api.PostAsJsonAsync($"api/sessions/{session}/messages", new { text, localId });
        return response.IsSuccessStatusCode;
    }
    public void Dispose()
    {
        api.Dispose();
        try
        {
            if (server != null && !server.HasExited) { server.Kill(); server.WaitForExit(3000); }
            server?.Dispose();
            Directory.Delete(home, true);
        }
        catch (Exception) { Console.WriteLine("请检查临时 HAPI 目录和进程。"); }
    }
}
